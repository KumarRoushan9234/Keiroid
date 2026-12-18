// Memory and CPU of a fresh Keiroid: idle, then with five pages open. Run before and after a change to compare.
// Windows only (reads the process tree with PowerShell). Starts its own browser on throwaway folders and closes it.
//
//   node scripts/measure.mjs [label]
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const label = process.argv[2] || 'run';
const SETTLE_MS = 20_000;
const IDLE_MS = 60_000;
const PAGE_SETTLE_MS = 15_000;
const PAGES = [
  'https://example.com/',
  'https://en.wikipedia.org/wiki/Web_browser',
  'https://news.ycombinator.com/',
  'https://github.com/electron/electron',
  'https://www.theverge.com/',
];
const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'keiro-measure-'));
const dirs = Object.fromEntries(['data', 'profiles', 'connect', 'downloads'].map((d) => [d, path.join(temp, d)]));
for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dirs.data, 'settings.json'), JSON.stringify({ setupDone: true, startup: 'newtab', autoUpdate: false }));
const env = { ...process.env, KEIRO_DATA_DIR: dirs.data, KEIRO_PROFILES_ROOT: dirs.profiles, KEIRO_CONNECT_HOME: dirs.connect, KEIRO_DOWNLOADS_DIR: dirs.downloads, KEIRO_NO_LAUNCH: '1' };

/** Private memory (MB) and total CPU seconds of a process and everything it started. @param {number} pid */
function tree(pid) {
  const script = `$all = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,PrivatePageCount,KernelModeTime,UserModeTime; $all | ConvertTo-Json -Compress`;
  const all = /** @type {{ ProcessId: number, ParentProcessId: number, PrivatePageCount: number, KernelModeTime: number, UserModeTime: number }[]} */ (
    JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })));
  const ids = new Set([pid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of all) if (ids.has(p.ParentProcessId) && !ids.has(p.ProcessId)) { ids.add(p.ProcessId); grew = true; }
  }
  const mine = all.filter((p) => ids.has(p.ProcessId));
  return {
    processes: mine.length,
    memoryMB: Math.round(mine.reduce((sum, p) => sum + Number(p.PrivatePageCount), 0) / 1024 / 1024),
    // Win32_Process times are in 100 ns units.
    cpuSeconds: mine.reduce((sum, p) => sum + Number(p.KernelModeTime) + Number(p.UserModeTime), 0) / 1e7,
  };
}

const electron = /** @type {string} */ (createRequire(import.meta.url)('electron'));
const browser = spawn(electron, [root], { env, stdio: 'ignore' });
const result = { label, idle: {}, pages: {} };
try {
  for (let i = 0; i < 60 && !fs.existsSync(path.join(dirs.data, 'agent.json')); i++) await wait(500);
  await wait(SETTLE_MS);
  const before = tree(/** @type {number} */ (browser.pid));
  await wait(IDLE_MS);
  const after = tree(/** @type {number} */ (browser.pid));
  result.idle = { processes: after.processes, memoryMB: after.memoryMB, cpuPercent: +((after.cpuSeconds - before.cpuSeconds) / (IDLE_MS / 1000) * 100).toFixed(1) };

  const client = new Client({ name: 'keiro-measure', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bin', 'keiro-mcp.js')], env }));
  for (const url of PAGES) await client.callTool({ name: 'open', arguments: { url } }).catch(() => undefined);
  await wait(PAGE_SETTLE_MS);
  const loaded = tree(/** @type {number} */ (browser.pid));
  await wait(IDLE_MS);
  const later = tree(/** @type {number} */ (browser.pid));
  result.pages = { processes: later.processes, memoryMB: later.memoryMB, cpuPercent: +((later.cpuSeconds - loaded.cpuSeconds) / (IDLE_MS / 1000) * 100).toFixed(1) };
  await client.close();
} finally {
  browser.kill();
  await wait(2000);
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
console.log(JSON.stringify(result));

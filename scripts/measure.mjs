// Memory and CPU of a fresh Keiroid: idle, one awake agent tab, then five pages open. Run before and after a change.
// Windows only (reads the process tree with PowerShell). Starts its own browser on throwaway folders and closes it.
//
//   node scripts/measure.mjs [label] [--write] [--fast]
//   --write  also saves docs/bench/memory.json (the README charts read it)
//   --fast   shorter settle periods for a quick check
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appExe } from './app.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const label = args.find((a) => !a.startsWith('--')) || 'run';
const write = args.includes('--write');
const fast = args.includes('--fast');
const outIndex = args.indexOf('--out');
const outFile = outIndex >= 0 ? args[outIndex + 1] : '';
const SETTLE_MS = fast ? 6_000 : 20_000;
const IDLE_MS = fast ? 10_000 : 60_000;
const PAGE_SETTLE_MS = fast ? 5_000 : 15_000;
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
fs.writeFileSync(path.join(dirs.data, 'settings.json'), JSON.stringify({ setupDone: true, startup: 'newtab', autoUpdate: false, toolbar: [] }));
const env = { ...process.env, KEIRO_DATA_DIR: dirs.data, KEIRO_PROFILES_ROOT: dirs.profiles, KEIRO_CONNECT_HOME: dirs.connect, KEIRO_DOWNLOADS_DIR: dirs.downloads, KEIRO_NO_LAUNCH: '1' };

/**
 * Every process in the browser's tree with private memory (MB), CPU seconds and name.
 * @param {number} pid
 */
function tree(pid) {
  const script = `$all = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,PrivatePageCount,KernelModeTime,UserModeTime; $all | ConvertTo-Json -Compress`;
  const all = /** @type {{ ProcessId: number, ParentProcessId: number, Name: string, CommandLine?: string, PrivatePageCount: number, KernelModeTime: number, UserModeTime: number }[]} */ (
    JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })));
  const ids = new Set([pid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of all) if (ids.has(p.ParentProcessId) && !ids.has(p.ProcessId)) { ids.add(p.ProcessId); grew = true; }
  }
  const mine = all.filter((p) => ids.has(p.ProcessId));
  const kinds = {};
  for (const p of mine) {
    // Electron names every child after the exe; its --type= argument says what each one is.
    const type = /--type=([a-z-]+)/.exec(String(p.CommandLine ?? ''))?.[1] ?? (p.ProcessId === pid ? 'browser' : 'other');
    kinds[type] = (kinds[type] ?? 0) + 1;
  }
  return {
    processes: mine.length,
    memoryMB: Math.round(mine.reduce((sum, p) => sum + Number(p.PrivatePageCount), 0) / 1024 / 1024),
    // Win32_Process times are in 100 ns units.
    cpuSeconds: mine.reduce((sum, p) => sum + Number(p.KernelModeTime) + Number(p.UserModeTime), 0) / 1e7,
    byType: kinds,
  };
}

/** @param {ReturnType<typeof tree>} a @param {ReturnType<typeof tree>} b @param {number} ms */
const sample = (a, b, ms) => ({ processes: b.processes, memoryMB: b.memoryMB, cpuPercent: +(((b.cpuSeconds - a.cpuSeconds) / (ms / 1000)) * 100).toFixed(1), byType: b.byType });

const electron = await appExe();
const browser = spawn(electron, [root, '--background'], { env, stdio: 'ignore' });
const empty = { processes: 0, memoryMB: 0, cpuPercent: 0, byType: {} };
/** @type {{ label: string, date: string, idle: ReturnType<typeof sample>, oneAgentTab: ReturnType<typeof sample>, fivePages: ReturnType<typeof sample> }} */
const result = { label, date: new Date().toISOString().slice(0, 10), idle: empty, oneAgentTab: empty, fivePages: empty };
try {
  for (let i = 0; i < 90 && !fs.existsSync(path.join(dirs.data, 'agent.json')); i++) await wait(500);
  await wait(SETTLE_MS);
  const before = tree(/** @type {number} */ (browser.pid));
  await wait(IDLE_MS);
  const after = tree(/** @type {number} */ (browser.pid));
  result.idle = sample(before, after, IDLE_MS);

  const client = new Client({ name: 'keiro-measure', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bin', 'keiroid-mcp.js')], env }));

  // One awake agent tab on a light page.
  const opened = await client.callTool({ name: 'open', arguments: { url: 'https://example.com/' } }).catch(() => undefined);
  const tabId = /Tab (\d+)/.exec(opened?.content?.map((/** @type {any} */ c) => c.text).join(' ') ?? '')?.[1];
  await wait(PAGE_SETTLE_MS);
  const oneBefore = tree(/** @type {number} */ (browser.pid));
  await wait(IDLE_MS);
  const oneAfter = tree(/** @type {number} */ (browser.pid));
  result.oneAgentTab = sample(oneBefore, oneAfter, IDLE_MS);

  // Close the single tab, then open five.
  if (tabId) await client.callTool({ name: 'close', arguments: { tab: Number(tabId) } }).catch(() => undefined);
  await wait(1500);
  for (const url of PAGES) await client.callTool({ name: 'open', arguments: { url } }).catch(() => undefined);
  await wait(PAGE_SETTLE_MS);
  const loaded = tree(/** @type {number} */ (browser.pid));
  await wait(IDLE_MS);
  const later = tree(/** @type {number} */ (browser.pid));
  result.fivePages = sample(loaded, later, IDLE_MS);
  await client.close();
} finally {
  browser.kill();
  await wait(2000);
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
console.log(JSON.stringify(result, null, 2));
if (write) {
  const out = path.join(root, 'docs', 'bench', 'memory.json');
  fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`Wrote ${path.relative(root, out)}`);
}
if (outFile) {
  fs.writeFileSync(path.resolve(outFile), `${JSON.stringify(result, null, 2)}\n`);
  console.log(`Wrote ${outFile}`);
}

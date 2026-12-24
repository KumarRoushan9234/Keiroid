// The built app as an installer would leave it: it installs its native bridge, an agent starts it from cold, and an
// uninstall takes both away. Windows. First: npm run bridge && npm run dist:dir, then npm run e2e:installed
// Never touches an installed Keiroid: throwaway folders, and only processes of dist\win-unpacked are stopped.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { root, wait } from '../scripts/demo/drive.mjs';

const exe = path.join(root, 'dist', 'win-unpacked', 'Keiroid.exe');
assert.ok(fs.existsSync(exe), 'build it first: npm run dist:dir');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-installed-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data);
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ setupDone: true, autoUpdate: false }));
const env = /** @type {Record<string, string>} */ ({ ...process.env, KEIRO_DATA_DIR: data, KEIRO_PROFILES_ROOT: path.join(dir, 'profiles'), KEIRO_CONNECT_HOME: path.join(dir, 'connect'), KEIRO_DOWNLOADS_DIR: path.join(dir, 'dl'), KEIRO_NO_LAUNCH: '' });
const bridge = path.join(data, 'bridge', 'keiroid-mcp.exe');
const pids = () => execFileSync('powershell', ['-NoProfile', '-Command', `Get-Process Keiroid -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${exe}' } | ForEach-Object { $_.Id }`]).toString().split(/\s+/).filter(Boolean);
const stop = async () => { for (const pid of pids()) spawnSync('taskkill', ['/F', '/PID', pid]); await wait(1000); };
const until = async (/** @type {() => boolean} */ done, ms = 20_000) => { for (const end = Date.now() + ms; !done() && Date.now() < end;) await wait(200); return done(); };
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<void>} */ fn) => {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).message.slice(0, 900)); }
};

try {
  await check('the first start installs the native bridge', async () => {
    spawn(exe, [], { env, stdio: 'ignore' });
    assert.ok(await until(() => fs.existsSync(bridge) && fs.existsSync(path.join(data, 'agent.json'))));
    assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'bridge', 'bridge.json'), 'utf8')).browser, exe);
  });
  if (process.argv.includes('--full')) {
    await check('the whole agent test passes through it', async () => {
      const r = spawnSync(process.execPath, [path.join(root, 'test', 'e2e.js')], { env: { ...env, KEIRO_E2E_EXE: exe, KEIRO_E2E_BRIDGE: bridge }, encoding: 'utf8' });
      const failures = r.stdout.match(/^FAIL.*/gm) ?? [];
      console.log(`     ${(r.stdout.match(/^PASS/gm) ?? []).length} passed, ${failures.length} failed`);
      assert.equal(r.status, 0, failures.join('\n') || r.stderr.slice(0, 800));
    });
  }
  await stop();
  await check('an agent starts Keiroid from cold through it', async () => {
    const client = new Client({ name: 'installed-e2e', version: '1.0.0' });
    await client.connect(new StdioClientTransport({ command: bridge, args: [], env }));
    const began = Date.now();
    const r = /** @type {any} */ (await client.callTool({ name: 'tabs', arguments: {} }));
    assert.ok(!r.isError, JSON.stringify(r.content));
    console.log(`     answered after ${Date.now() - began} ms`);
    await client.close();
    await wait(500);
    assert.ok(pids().length, 'the browser stays when the agent leaves');
  });
  await stop();
  await check('an uninstall disconnects apps and removes it', async () => {
    const config = path.join(dir, 'connect', '.cursor', 'mcp.json');
    fs.mkdirSync(path.dirname(config), { recursive: true });
    fs.writeFileSync(config, JSON.stringify({ mcpServers: { other: { command: 'x' }, keiroid: { command: bridge, args: [] } } }));
    const r = spawnSync(exe, [path.join(path.dirname(exe), 'resources', 'app.asar', 'src', 'main', 'uninstall.js')], { env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' });
    assert.match(r.stdout, /Disconnected Cursor/, r.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(config, 'utf8')), { mcpServers: { other: { command: 'x' } } });
    assert.equal(fs.existsSync(path.dirname(bridge)), false);
  });
} finally {
  await stop();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
process.exit(failed ? 1 : 0);

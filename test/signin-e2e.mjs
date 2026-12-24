// Drives a built Keiroid (KEIRO_E2E_EXE) on throwaway folders: an agent tab opened with signed_in gets the user's cookie for that site only.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const exe = process.env.KEIRO_E2E_EXE;
if (!exe) { console.error('Set KEIRO_E2E_EXE to a built Keiroid.exe (dist\\win-unpacked).'); process.exit(2); }

const site = http.createServer((req, res) => {
  if (req.url === '/login') return void res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'session=ada-secret; Path=/' }).end('<title>Login</title><p>Signed in as Ada.</p>');
  const who = /session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
  res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<title>Who</title><p>${who ? `Hello ${who}` : 'Signed out'}</p>`);
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
const base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (site.address()).port}`;
const other = `http://localhost:${/** @type {import('node:net').AddressInfo} */ (site.address()).port}`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-signin-'));
for (const d of ['data', 'profiles', 'connect', 'downloads']) fs.mkdirSync(path.join(dir, d));
fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ setupDone: true, agentsEnabled: true, agentControl: 'full', agentLaunch: 'tray', signInSites: ['127.0.0.1'] }));
/** Copies of the built app that are running. */
const running = () => execFileSync('powershell', ['-NoProfile', '-Command', `Get-Process Keiroid -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${path.resolve(exe)}' } | ForEach-Object { $_.Id }`]).toString().split(/\s+/).filter(Boolean);
const before = new Set(running());
const client = new Client({ name: 'signin-e2e', version: '1.0.0' });
await client.connect(new StdioClientTransport({
  command: exe, args: [path.join(path.dirname(exe), 'resources', 'app.asar', 'bin', 'keiroid-mcp.js')],
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', KEIRO_DATA_DIR: path.join(dir, 'data'), KEIRO_PROFILES_ROOT: path.join(dir, 'profiles'), KEIRO_CONNECT_HOME: path.join(dir, 'connect'), KEIRO_DOWNLOADS_DIR: path.join(dir, 'downloads') },
}));
const call = async (name, args = {}) => { const r = /** @type {any} */ (await client.callTool({ name, arguments: args })); return { error: Boolean(r.isError), text: r.content.map((c) => c.text ?? '').join('\n') }; };
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', e.message); } };

try {
  // The user signs in, in one of their own tabs.
  const userTab = Number(/^(\d+)\*?\s+user/m.exec((await call('tabs')).text)?.[1]);
  assert.ok(userTab, `no user tab to sign in with: ${(await call('tabs')).text}`);
  const login = await call('navigate', { tab: userTab, to: `${base}/login` });
  assert.ok(!login.error, login.text);
  await check('an agent tab does not have the sign-in by default', async () => {
    const r = await call('open', { url: `${base}/who` });
    assert.match(r.text, /Signed out/);
    await call('close', { tab: Number(/^Tab (\d+)/.exec(r.text)?.[1]) });
  });
  await check('signed_in on a shared site brings the sign-in', async () => {
    const r = await call('open', { url: `${base}/who`, signed_in: true });
    assert.match(r.text, /Hello ada-secret/, r.text);
    await call('close', { tab: Number(/^Tab (\d+)/.exec(r.text)?.[1]) });
  });
  await check('a site that is not shared asks the user first', async () => {
    const asked = await Promise.race([call('open', { url: `${other}/who`, signed_in: true }), new Promise((resolve) => setTimeout(() => resolve('waiting'), 6000))]);
    assert.equal(asked, 'waiting', `it opened without asking: ${JSON.stringify(asked).slice(0, 400)}`);
  });
} finally {
  await client.close().catch(() => {});
  site.close();
  // The bridge started it in the tray, where it would stay.
  for (const pid of running()) if (!before.has(pid)) spawnSync('taskkill', ['/F', '/PID', pid]);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);

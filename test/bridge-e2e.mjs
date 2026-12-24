// The native bridge (native/bridge) against a real Keiroid, next to the script it replaces: npm run bridge && npm run e2e:bridge
// Starts Keiroid from the project on throwaway folders, with a local page.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { PROGRAM, installBridge } from '../src/main/bridge.js';
import { escapeHtml } from '../src/main/pages.js';
import { launch, root, wait } from '../scripts/demo/drive.mjs';

const site = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  const where = escapeHtml(req.url ?? '');
  setTimeout(() => res.end(`<title>Page ${where}</title><h1>नमस्ते ${where}</h1><button onclick="this.n=(this.n||0)+1;document.title='Count '+this.n">Count</button>`), req.url === '/slow' ? 1500 : 0);
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
const url = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (site.address()).port}`;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-bridge-e2e-'));
const source = path.join(root, 'native', 'bridge', 'dist', PROGRAM);
const installed = installBridge({ source, dataDir: temp, browser: '' });
assert.ok(installed, 'build it first: npm run bridge');
const native = installed.command;

const app = await launch({ shields: false, httpsUpgrade: false, closeAgentTabs: false });
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<void>} */ fn) => {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).message.slice(0, 900)); }
};
const start = async (/** @type {string} */ command, /** @type {string[]} */ args, env = app.env) => {
  const client = new Client({ name: 'bridge-e2e', version: '1.0.0' });
  const transport = new StdioClientTransport({ command, args, env: /** @type {Record<string, string>} */ (env) });
  await client.connect(transport);
  const call = async (/** @type {string} */ name, a = {}) => {
    const r = /** @type {any} */ (await client.callTool({ name, arguments: a }, undefined, { timeout: 15_000 }));
    return { error: Boolean(r.isError), text: r.content.map((/** @type {{ text?: string }} */ c) => c.text ?? '').join('\n') };
  };
  return { client, call, pid: transport.pid };
};
const memory = (/** @type {number | null} */ pid) => Math.round(Number(execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${pid}).PrivateMemorySize64`]).toString()) / 104857.6) / 10;
const connected = async () => /** @type {string[]} */ (await app.ui.evaluate('__state.agents.connected'));

try {
  await app.ui.evaluate(`window.__state = null; keiroid.on('state', (s) => { window.__state = s; }); 0`);
  const script = await start(process.execPath, [path.join(root, 'bin', 'keiroid-mcp.js')]);
  const rust = await start(native, []);
  let tab = 0;
  await check('the same tools and instructions as the script', async () => {
    assert.deepEqual(await rust.client.listTools(), await script.client.listTools());
    assert.equal(rust.client.getInstructions(), script.client.getInstructions());
  });
  await check('opens, reads (any language) and clicks once', async () => {
    const opened = await rust.call('open', { url: `${url}/a` });
    tab = Number(/^Tab (\d+)/m.exec(opened.text)?.[1]);
    assert.match(opened.text, /नमस्ते \/a/);
    assert.match((await rust.call('click', { tab, ref: 'e1' })).text, /Count 1/);
  });
  await check('a slow call does not hold up another', async () => {
    const slow = rust.call('open', { url: `${url}/slow` });
    const began = Date.now();
    await rust.call('tabs');
    assert.ok(Date.now() - began < 700, `tabs took ${Date.now() - began} ms`);
    assert.match((await slow).text, /slow/);
  });
  await check('a refused call is an error the agent can read', async () => {
    const r = await rust.call('read', { tab: 9999 });
    assert.ok(r.error);
    assert.match(r.text, /No tab 9999/);
  });
  await check('is told when tools are switched on', async () => {
    let told = 0;
    rust.client.setNotificationHandler(ToolListChangedNotificationSchema, () => { told++; });
    await rust.call('more', { tools: ['console'] });
    await wait(500);
    assert.ok(told > 0);
    assert.ok((await rust.client.listTools()).tools.some((t) => t.name === 'console'));
  });
  if (process.platform === 'win32') {
    const [before, after] = [memory(script.pid), memory(rust.pid)];
    console.log(`     memory per connected app: script ${before} MB, native ${after} MB`);
    await check('takes a few MB at most', async () => assert.ok(after < 5));
  }
  await check('finds the agent server again after it restarts', async () => {
    await app.ui.evaluate(`keiroid.invoke('settings:set', { agentsEnabled: false })`);
    await wait(500);
    const off = await rust.call('tabs');
    assert.ok(off.error);
    assert.match(off.text, /is not running, or its agent server is off/);
    await app.ui.evaluate(`keiroid.invoke('settings:set', { agentsEnabled: true })`);
    await wait(1000);
    assert.equal((await rust.call('tabs')).error, false);
  });
  await check('closing the app ends its session', async () => {
    await script.client.close();
    await wait(2500);
    const before = (await connected()).length;
    await rust.client.close();
    await wait(2500);
    assert.deepEqual([before, (await connected()).length], [1, 0]);
  });
  await check('starts the browser it was told to, once', async () => {
    if (process.platform !== 'win32') return;
    const log = path.join(temp, 'started.txt');
    const browser = path.join(temp, 'browser.cmd');
    fs.writeFileSync(browser, `@echo %1 [%ELECTRON_RUN_AS_NODE%]>> "${log}"\r\n`);
    installBridge({ source, dataDir: temp, browser });
    const env = { ...app.env, KEIRO_DATA_DIR: path.join(temp, 'nobody'), KEIRO_NO_LAUNCH: '', ELECTRON_RUN_AS_NODE: '1' };
    const cold = await start(native, [], env);
    void cold.call('tabs').catch(() => {});
    void cold.call('tabs').catch(() => {});
    await wait(2500);
    await cold.client.close();
    assert.equal(fs.readFileSync(log, 'utf8').trim(), '--agent-launch []');
  });
} finally {
  await app.stop();
  site.close();
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(failed ? 1 : 0);

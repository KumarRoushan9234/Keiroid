// Windows draws nothing in a minimised window. An agent must get its pictures there as fast as ever, and the window must
// stay as the user left it. Windows. Starts Keiroid from the project on throwaway folders: npm run e2e:minimised
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { launch, root, wait } from '../scripts/demo/drive.mjs';

const PICTURE_LIMIT_MS = 3000;
const [MAXIMISE, MINIMISE, RESTORE] = [3, 6, 9];
const site = http.createServer((_, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<title>Shop</title><h1>Shop</h1>'); });
await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
const url = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (site.address()).port}`;
const app = await launch({ shields: false, httpsUpgrade: false, closeAgentTabs: false });
const client = new Client({ name: 'minimised-e2e', version: '1.0.0' });
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<void>} */ fn) => {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).message.slice(0, 600)); }
};
const call = async (/** @type {string} */ name, args = {}) => /** @type {any} */ (await client.callTool({ name, arguments: args })).content;
const powershell = (/** @type {string} */ script) => execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim();
// Asked for once: while a picture is taken, Windows may name the unseen window it is drawn in instead.
const handle = powershell(`$p = Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.CommandLine -notmatch '--type=' -and $_.ExecutablePath -eq '${app.electron}' } | Select-Object -First 1; (Get-Process -Id $p.ProcessId).MainWindowHandle`);
/** Runs on the test window ($h). @param {string} script */
const onWindow = (script) => powershell(`
  Add-Type 'using System;using System.Runtime.InteropServices;public class W{[DllImport("user32.dll")]public static extern bool ShowWindow(IntPtr h,int c);[DllImport("user32.dll")]public static extern bool IsIconic(IntPtr h);[DllImport("user32.dll")]public static extern bool IsZoomed(IntPtr h);}'
  $h = [IntPtr]${handle}; ${script}`);
const show = (/** @type {number} */ how) => onWindow(`[void][W]::ShowWindow($h, ${how})`);

try {
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bin', 'keiroid-mcp.js')], env: app.env }));
  show(MAXIMISE);
  await wait(800);
  show(MINIMISE);
  await wait(800);
  const tab = Number(/^Tab (\d+)/m.exec((await call('open', { url }))[0].text)?.[1]);
  await check('a picture of a tab in a minimised window comes at once', async () => {
    for (let i = 0; i < 3; i++) {
      const from = Date.now();
      const [image] = await call('screenshot', { tab });
      assert.equal(image.type, 'image', image.text);
      assert.ok(Date.now() - from < PICTURE_LIMIT_MS, `${Date.now() - from} ms`);
    }
  });
  await check('two at once, too', async () => {
    const both = await Promise.all([call('screenshot', { tab }), call('screenshot', { tab })]);
    assert.deepEqual(both.map(([image]) => image.type), ['image', 'image']);
  });
  await check('the window stays minimised, and comes back maximised with the page in it', async () => {
    assert.equal(onWindow('[W]::IsIconic($h)'), 'True', 'still minimised');
    show(RESTORE);
    await wait(800);
    assert.equal(onWindow('[W]::IsZoomed($h)'), 'True', 'maximised again');
    assert.match((await call('read', { tab }))[0].text, /Shop/);
    assert.equal((await call('screenshot', { tab }))[0].type, 'image');
  });
} finally {
  await client.close().catch(() => {});
  await app.stop();
  site.close();
}
process.exit(failed ? 1 : 0);

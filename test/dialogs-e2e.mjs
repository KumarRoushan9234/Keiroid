// Alerts, confirms and prompts: a page can't run anything while one is open, so an agent must be told at once instead of
// waiting on the frozen page. Starts Keiroid from the project on throwaway folders, with a local page: npm run e2e:dialogs
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { launch, root, wait } from '../scripts/demo/drive.mjs';

const CALL_LIMIT_MS = 6000;
const site = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(req.url === '/loads' ? '<title>Loads</title><h1>Loads</h1><script>addEventListener("load", () => setTimeout(() => alert("On load"), 20))</script>'
    : `<title>Dialogs</title><button onclick="alert('Now')">Now</button><button onclick="setTimeout(() => alert('Soon'), 50)">Soon</button>
       <button onclick="setTimeout(() => { document.title = 'Answer ' + confirm('Sure?'); }, 900)">Late</button>`);
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
const url = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (site.address()).port}`;
const app = await launch({ shields: false, httpsUpgrade: false, closeAgentTabs: false });
const client = new Client({ name: 'dialogs-e2e', version: '1.0.0' });
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<void>} */ fn) => {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).message.slice(0, 600)); }
};
const call = async (/** @type {string} */ name, args = {}) => /** @type {any} */ (await client.callTool({ name, arguments: args }, undefined, { timeout: CALL_LIMIT_MS })).content.map((/** @type {{ text?: string }} */ c) => c.text ?? '').join('\n');

try {
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bin', 'keiroid-mcp.js')], env: app.env }));
  const tab = Number(/^Tab (\d+)/m.exec(await call('open', { url }))?.[1]);
  for (const [ref, says] of [['e1', 'Now'], ['e2', 'Soon']]) {
    await check(`a click that opens an alert (${says}) reports it`, async () => {
      assert.match(await call('click', { tab, ref }), new RegExp(`alert.*"${says}"`));
      assert.match(await call('read', { tab }), new RegExp(`alert.*"${says}"`), 'other tools say so too');
      assert.match(await call('dialog', { tab, accept: true }), /Accepted the alert/);
    });
  }
  await check('a dialog that opens while a tool is waiting ends the wait', async () => {
    await call('click', { tab, ref: 'e3' });
    const waited = await call('wait', { tab, text: 'never there', timeout_ms: 5000 });
    assert.match(waited, /confirm.*"Sure\?"/);
    await call('dialog', { tab, accept: false });
    await wait(300);
    assert.match(await call('read', { tab }), /Answer false/);
  });
  await check('a page that opens a dialog as it loads reports it', async () => {
    const opened = await call('open', { url: `${url}/loads` });
    assert.match(opened, /alert.*"On load"/);
    assert.match(await call('dialog', { tab: Number(/tab (\d+)/i.exec(opened)?.[1]), accept: true }), /Accepted the alert/);
  });
} finally {
  await client.close().catch(() => {});
  await app.stop();
  site.close();
}
process.exit(failed ? 1 : 0);

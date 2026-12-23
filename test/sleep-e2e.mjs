// Tabs that go to sleep: only the ones nobody needs, and an agent still sees a page's dialogs after its tab has slept.
// Starts Keiroid from the project on throwaway folders, with local pages only. Takes two minutes (the shortest sleep
// setting is one): npm run e2e:sleep
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { launch, root, wait } from '../scripts/demo/drive.mjs';

const site = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(`<!doctype html><title>${req.headers.host?.split('.')[0]}</title><h1>Page</h1><textarea></textarea><button onclick="setTimeout(() => alert('Still here?'), 50)">Ask</button>`);
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
const { port } = /** @type {import('node:net').AddressInfo} */ (site.address());
const app = await launch({ shields: false, httpsUpgrade: false, sleepAfterMin: 1, closeAgentTabs: false }, ['--host-resolver-rules=MAP *.example 127.0.0.1']);
const client = new Client({ name: 'sleep-e2e', version: '1.0.0' });
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<void>} */ fn) => {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).message.slice(0, 900)); }
};
const call = async (/** @type {string} */ name, args = {}) => /** @type {any} */ (await client.callTool({ name, arguments: args })).content.map((/** @type {{ text?: string }} */ c) => c.text ?? '').join('\n');
const invoke = (/** @type {string} */ channel, /** @type {unknown[]} */ ...args) => app.ui.evaluate(`keiroid.invoke(${[channel, ...args].map((a) => JSON.stringify(a)).join(', ')})`);

try {
  await app.ui.evaluate(`window.__state = null; keiroid.on('state', (s) => { window.__state = s; }); 0`);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bin', 'keiroid-mcp.js')], env: app.env }));
  const agentTab = Number(/^Tab (\d+)/m.exec(await call('open', { url: `http://agent.example:${port}/` }))?.[1]);
  for (const name of ['typed', 'plain', 'left', 'right']) {
    await invoke('tab:new');
    await invoke('nav:go', `http://${name}.example:${port}/`);
    await wait(1200);
  }
  const page = await app.connect((/** @type {{ url: string }} */ t) => t.url.startsWith('http://typed.example'));
  await page.evaluate(`document.querySelector('textarea').value = 'half a letter'`);
  page.close();
  const tabs = async () => Object.fromEntries((await app.ui.evaluate('__state.tabs')).map((/** @type {any} */ t) => [t.title, t]));
  const before = await tabs();
  await invoke('split:open', before.left.id, before.right.id);
  /** @returns {Promise<number>} */
  const active = () => app.ui.evaluate('__state.activeId');
  await wait(500);
  const watching = await active();
  await wait(100_000);
  const after = await tabs();
  // Someone clicking in the test window would change what may sleep.
  assert.equal(await active(), watching, 'the window was used during the test: run it again');
  await check('a tab nobody needs sleeps', async () => assert.equal(after.plain.sleeping, true));
  await check('a tab with something typed in it stays awake', async () => assert.equal(after.typed.sleeping, false));
  await check('both halves of a split view stay awake', async () => assert.deepEqual([after.left.sleeping, after.right.sleeping], [false, false]));
  await check('reloading a sleeping tab wakes it', async () => {
    await invoke('tab:activate', after.plain.id);
    await wait(1500);
    assert.equal((await tabs()).plain.sleeping, false);
  });
  await check('an agent still sees a dialog after its tab has slept', async () => {
    assert.equal(after.agent.sleeping, true, 'the agent tab slept');
    const ref = /\[(e\d+)\] button "?Ask/.exec(await call('read', { tab: agentTab }))?.[1];
    assert.match(await call('click', { tab: agentTab, ref }), /alert.*"Still here\?"/);
    await call('dialog', { tab: agentTab, accept: true });
  });
} finally {
  await client.close().catch(() => {});
  await app.stop();
  site.close();
}
process.exit(failed ? 1 : 0);

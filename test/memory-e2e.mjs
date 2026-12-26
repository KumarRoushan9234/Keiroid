// Light mode and the memory limit, on a real browser: how much it uses, that pages still draw, and which tab gives way.
// Starts Keiroid from the project on throwaway folders, with local pages only. Takes about a minute and a half: npm run e2e:memory
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { launch, root, wait } from '../scripts/demo/drive.mjs';

const TARGET_MB = 350;
const site = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(`<!doctype html><title>${(req.headers.host ?? '').split('.')[0]}</title>${req.url === '/heavy' ? '<script>window.kept = new Uint8Array(500e6).fill(7)</script>' : ''}<h1 style="background:#c00;height:400px">Page</h1>`);
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
const { port } = /** @type {import('node:net').AddressInfo} */ (site.address());
const app = await launch({ shields: false, httpsUpgrade: false, lightMode: true, memoryLimit: 1024, sleepAfterMin: 0 }, ['--host-resolver-rules=MAP *.example 127.0.0.1']);
const client = new Client({ name: 'memory-e2e', version: '1.0.0' });
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<void>} */ fn) => {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).message.slice(0, 900)); }
};
const call = async (/** @type {string} */ name, args = {}) => /** @type {any} */ (await client.callTool({ name, arguments: args })).content;
const invoke = (/** @type {string} */ channel, /** @type {unknown[]} */ ...args) => app.ui.evaluate(`keiroid.invoke(${[channel, ...args].map((a) => JSON.stringify(a)).join(', ')})`);
const visit = async (/** @type {string} */ name, page = '') => {
  await invoke('tab:new');
  await invoke('nav:go', `http://${name}.example:${port}/${page}`);
  await wait(1500);
};

try {
  await app.ui.evaluate(`window.__state = null; keiroid.on('state', (s) => { window.__state = s; }); 0`);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bin', 'keiroid-mcp.js')], env: app.env }));
  await call('more', { tools: ['usage'] });
  const memory = async () => Number(/Keiroid: (\d+) MB/.exec((await call('usage'))[0].text)?.[1]);
  const asleep = async () => Object.fromEntries((await app.ui.evaluate('__state.tabs')).map((/** @type {any} */ t) => [t.title, t.sleeping]));
  await check(`light mode: three open pages stay under ${TARGET_MB} MB`, async () => {
    for (const name of ['one', 'two', 'three']) await visit(name);
    await wait(6000);
    const mb = await memory();
    console.log(`     ${mb} MB`);
    assert.ok(mb < TARGET_MB, `${mb} MB`);
  });
  await check('light mode: a background page still gives an agent a picture', async () => {
    const tab = Number(/^Tab (\d+)/m.exec((await call('open', { url: `http://agent.example:${port}/` }))[0].text)?.[1]);
    const image = (await call('screenshot', { tab })).find((/** @type {{ type: string }} */ c) => c.type === 'image');
    assert.ok(image?.data.length > 1000, 'no picture');
    await call('close', { tab });
  });
  await check('over the limit, the page unused for longest sleeps and the one in front stays', async () => {
    for (const name of ['old', 'middle', 'front']) await visit(name, 'heavy');
    assert.ok(await memory() > 1024, 'the pages are not heavy enough to test with');
    for (let i = 0; i < 80 && !(await asleep()).old; i++) await wait(1000);
    await wait(1500);
    const now = await asleep();
    assert.deepEqual([now.old, now.front], [true, false]);
    for (let i = 0; i < 20 && await memory() > 1200; i++) await wait(1500); // Chromium takes a while to hand memory back
    console.log(`     ${await memory()} MB`);
  });
} finally {
  await client.close().catch(() => {});
  await app.stop();
  site.close();
}
process.exit(failed ? 1 : 0);

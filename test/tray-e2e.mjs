// Agents at work while Keiroid is in the tray: a heavy page left open gives its memory back and returns with the window,
// and what a session used can be read by the agent and seen by the user. Starts Keiroid from the project on throwaway
// folders, with local pages only. Uses over 1 GB for a minute and a half: npm run e2e:tray
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { launch, root, wait } from '../scripts/demo/drive.mjs';

const site = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(`<!doctype html><title>${req.headers.host?.split('.')[0]}</title><h1>Page</h1>${req.url === '/heavy' ? '<script>window.kept = Array.from({ length: 12 }, () => new Uint8Array(100 * 1024 * 1024).fill(7));</script>' : ''}`);
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
const { port } = /** @type {import('node:net').AddressInfo} */ (site.address());
const app = await launch({ httpsUpgrade: false, agentControl: 'full', sleepAfterMin: 5, toolbar: ['stats', 'agents'], systemNotifications: 'off' }, ['--host-resolver-rules=MAP *.example 127.0.0.1']);
const client = new Client({ name: 'tray-e2e', version: '1.0.0' });
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<void>} */ fn) => {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).message.slice(0, 900)); }
};
const call = async (/** @type {string} */ name, args = {}) => /** @type {any} */ (await client.callTool({ name, arguments: args })).content.map((/** @type {{ text?: string }} */ c) => c.text ?? '').join('\n');
const invoke = (/** @type {string} */ channel, /** @type {unknown[]} */ ...args) => app.ui.evaluate(`keiroid.invoke(${[channel, ...args].map((a) => JSON.stringify(a)).join(', ')})`);
const total = async () => Number(/^Keiroid: (\d+) MB/m.exec(await call('usage'))?.[1]);
const shot = async (/** @type {string} */ name) => {
  if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, `${name}.png`), Buffer.from((await app.ui.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
};

try {
  await app.ui.evaluate(`window.__state = null; keiroid.on('state', (s) => { window.__state = s; }); 0`);
  const open = () => app.ui.evaluate(`__state.tabs.find((t) => t.id === __state.activeId)`);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bin', 'keiroid-mcp.js')], env: app.env }));
  await call('more', { tools: ['usage', 'browser'] });
  await invoke('tab:new');
  await invoke('nav:go', `http://heavy.example:${port}/heavy`);
  await wait(3000);
  await call('open', { url: `http://agent.example:${port}/` });
  const full = await total();
  await check('the agent can read what the computer, Keiroid and its session use', async () => {
    const usage = await call('usage');
    assert.match(usage, /^Computer: \d+ of \d+ MB memory in use, \d+% CPU \(\d+ cores\)$/m);
    assert.match(usage, /^Your session since \S+: at most \d+ MB, [\d.]+% of one core; answers added about \d+k? tokens$/m);
    assert.ok(full > 1200, `${full} MB`);
    console.log(usage.split('\n').slice(0, 4).map((l) => `     ${l}`).join('\n'));
  });
  await check('the user sees it on the session and in Usage', async () => {
    await invoke('panel', 'agents');
    await wait(800);
    assert.match(await app.ui.evaluate(`document.querySelector('.session .meta').textContent`), / · [\d.]+ (GB|MB) · \d+k? tokens$/);
    await shot('panel-session');
    await invoke('panel', 'stats');
    await wait(5500);
    assert.match(await app.ui.evaluate(`document.querySelector('#panel .stats').innerText`), /GB\s+of [\d.]+ GB on this computer\s+\d+%\s+computer CPU/);
    await shot('panel-usage');
    await invoke('panel', '');
  });
  await check('on screen, the heavy page stays', async () => assert.equal((await open()).sleeping, false));
  await call('browser', { action: 'hide' });
  await wait(97_000);
  await check('in the tray, it gives its memory back', async () => {
    const after = await total();
    console.log(`     ${full} MB before, ${after} MB after`);
    assert.ok(after < full - 1000, `${after} MB`);
  });
  await check('it comes back with the window', async () => {
    await call('browser', { action: 'show' });
    await wait(2500);
    const tab = await open();
    assert.deepEqual([tab.sleeping, tab.title], [false, 'heavy']);
  });
} finally {
  await client.close().catch(() => {});
  await app.stop();
  site.close();
}
process.exit(failed ? 1 : 0);

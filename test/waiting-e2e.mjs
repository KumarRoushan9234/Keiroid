// When an agent waits for you: a request that ran out of time stays open and its answer reaches the agent later, also in a new
// session, and with the browser hidden only a small window with that page opens. On throwaway folders: npm run e2e:waiting
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { launch, root, wait } from '../scripts/demo/drive.mjs';
import { escapeHtml } from '../src/main/pages.js';

const site = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(`<title>Page ${escapeHtml(req.url ?? '')}</title><h1>Sign in</h1><label>Name <input id="name"></label><button onclick="window.open('/popup')">Sign in with Popup</button><button onclick="window.close()">Finish</button>`);
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
const base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (site.address()).port}`;

process.env.KEIRO_HANDOFF_MS = '2000';
const app = await launch({ shields: false, httpsUpgrade: false, agentTools: 'all', keepRunning: true, agentControl: 'full' });
const connect = async () => {
  const client = new Client({ name: 'waiting-e2e', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bin', 'keiroid-mcp.js')], env: app.env }));
  return client;
};
let client = await connect();
const call = async (/** @type {string} */ name, args = {}) => {
  const r = /** @type {any} */ (await client.callTool({ name, arguments: args }));
  return { error: Boolean(r.isError), content: r.content, text: r.content.map((/** @type {{ text?: string }} */ c) => c.text ?? '').join('\n') };
};
const open = async (/** @type {string} */ url) => Number(/^Tab (\d+)/m.exec((await call('open', { url: base + url })).text)?.[1]);
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<unknown>} */ fn) => {
  try { await Promise.race([fn(), wait(30_000).then(() => { throw new Error('took too long'); })]); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).stack?.slice(0, 900), (await app.targets()).map((/** @type {{ url: string }} */ t) => t.url)); }
};
/** Clicks a button by its words. @param {{ evaluate: (code: string) => Promise<any> }} view @param {string} where @param {string} label */
const press = async (view, where, label) => {
  for (let i = 0; i < 50; i++, await wait(100)) if (await view.evaluate(`(() => { const b = [...document.querySelectorAll('${where} button')].find((x) => x.textContent === '${label}'); b?.click(); return Boolean(b); })()`)) return;
  throw new Error(`no ${label} in ${where}: ${await view.evaluate(`document.querySelector('${where}')?.innerText + ' | ' + document.querySelector('.needs')?.innerText`)}`);
};
const small = async () => (await app.targets()).find((/** @type {{ url: string }} */ t) => t.url.endsWith('/small.html'));

try {
  await check('out of time: the agent goes on, the request stays in the Agents panel, and the answer comes with a later call', async () => {
    const tab = await open('/one');
    const late = await call('handoff', { tab, task: 'sign in to One' });
    assert.match(late.text, /stays open/);
    assert.match((await call('read', { tab })).text, /busy/);
    await app.ui.evaluate("keiroid.invoke('tab:new').then(() => keiroid.invoke('panel', 'agents'))");
    await wait(500);
    assert.equal(await app.ui.evaluate("document.getElementById('agent-bar').hidden"), true, 'a parked request leaves the bar');
    assert.match(await app.ui.evaluate("document.querySelector('.needs').innerText"), /Sign in to One/);
    if (process.env.KEIRO_SHOTS) fs.writeFileSync(path.join(process.env.KEIRO_SHOTS, 'needs.png'), Buffer.from((await app.ui.send('Page.captureScreenshot')).data, 'base64'));
    await press(app.ui, '.needs', 'Show');
    await press(app.ui, '#agent-bar', 'Done');
    const next = await call('tabs');
    assert.match(next.text, new RegExp(`has done what you asked earlier: sign in to One.*tab ${tab}`));
    assert.ok(!(await call('read', { tab })).error);
    assert.doesNotMatch((await call('tabs')).text, /asked earlier/, 'said twice');
  });

  await check('a new session of the same app hears the answer and gets the tab', async () => {
    const tab = await open('/two');
    assert.match((await call('handoff', { tab, task: 'sign in to Two' })).text, /stays open/);
    await client.close();
    await wait(500);
    await press(app.ui, '.needs', 'Show');
    await press(app.ui, '#agent-bar', 'Done');
    client = await connect();
    assert.match((await call('tabs')).text, /sign in to Two/);
    assert.match((await call('read', { tab })).text, /Page \/two/);
  });

  await check('hidden: only a small window with the page opens, popups open in it, and Done closes it', async () => {
    const tab = await open('/three');
    const hidden = await call('browser', { action: 'hide' });
    assert.ok(!hidden.error, hidden.text);
    const working = call('handoff', { tab, task: 'sign in to Three' });
    for (let i = 0; i < 50 && !(await small()); i++) await wait(100);
    const bar = await app.connect((/** @type {{ url: string }} */ t) => t.url.endsWith('/small.html'), 5000);
    for (let i = 0; i < 30 && (await bar.evaluate("document.getElementById('agent-bar').hidden")); i++) await wait(100);
    assert.match(await bar.evaluate("document.getElementById('agent-bar').innerText"), /Sign in to Three/);
    assert.match((await call('browser', { action: 'status' })).text, /hidden/);
    const page = await app.connect((/** @type {{ url: string }} */ t) => t.url === `${base}/three`);
    assert.equal(await page.evaluate('document.visibilityState'), 'visible');
    const width = await page.evaluate('innerWidth');
    assert.ok(width > 700, `the page is ${width} wide`);
    await page.send('Runtime.evaluate', { expression: "document.querySelector('button').click()", userGesture: true });
    const popup = await app.connect((/** @type {{ url: string }} */ t) => t.url === `${base}/popup`, 5000);
    await wait(300);
    assert.equal(await popup.evaluate('innerWidth'), width, 'the popup is not in the small window');
    await popup.evaluate('setTimeout(() => window.close(), 50)');
    await wait(500);
    assert.equal(await page.evaluate('document.visibilityState'), 'visible');
    if (process.env.KEIRO_SHOTS) fs.writeFileSync(path.join(process.env.KEIRO_SHOTS, 'small.png'), Buffer.from((await bar.send('Page.captureScreenshot')).data, 'base64'));
    await press(bar, '#agent-bar', 'Done');
    assert.match((await working).text, /The user is done|has done|stays open/);
    for (let i = 0; i < 30 && (await small()); i++) await wait(100);
    assert.equal(await small(), undefined);
    await wait(300);
    const shot = await call('screenshot', { tab });
    assert.ok(!shot.error, shot.text);
    assert.ok(shot.content[0].data.length > 1000);
    await call('browser', { action: 'show' });
  });
} finally {
  await client.close().catch(() => {});
  await app.stop();
  site.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);

// Tabs that go to sleep: only the ones nobody needs, and an agent still sees a page's dialogs after its tab has slept.
// Starts Keiroid from the project on throwaway folders, with local pages only. Takes two minutes (the shortest sleep
// setting is one): npm run e2e:sleep
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { escapeHtml } from '../src/main/pages.js';
import { launch, root, wait } from '../scripts/demo/drive.mjs';

const site = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  const name = req.url === '/' ? req.headers.host?.split('.')[0] : req.url?.slice(1);
  const extra = { '/heavy': '<link rel="icon" href="data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22/>"><div style="height:9000px"></div><script>window.kept = new Uint8Array(400e6).fill(7)</script>',
    '/guarded': '<script>addEventListener("beforeunload", (e) => e.preventDefault())</script>' }[req.url ?? ''] ?? '';
  res.end(`<!doctype html><title>${escapeHtml(name ?? '')}</title>${extra}<h1>Page</h1><textarea></textarea><button onclick="setTimeout(() => alert('Still here?'), 50)">Ask</button>`);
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
  // Tabs of the site in the left half, which share its page process: that one can't be stopped.
  const open = async (/** @type {string[]} */ ...paths) => {
    await invoke('tab:new');
    for (const p of paths) { await invoke('nav:go', `http://left.example:${port}/${p}`); await wait(1200); }
    return app.connect((/** @type {{ url: string }} */ t) => t.url.endsWith(`/${paths.at(-1)}`));
  };
  const heavy = await open('first', 'heavy');
  await heavy.evaluate('scrollTo(0, 3000)');
  heavy.close();
  const guarded = await open('guarded');
  // Chromium only lets a page ask "Leave?" once you have clicked in it.
  for (const type of ['mousePressed', 'mouseReleased']) await guarded.send('Input.dispatchMouseEvent', { type, x: 5, y: 5, button: 'left', clickCount: 1 });
  guarded.close();
  const back = await open('earlier', 'later');
  back.close();
  await invoke('nav:back');
  await wait(800);
  await invoke('tab:new');
  await invoke('nav:go', `http://right.example:${port}/second-right`);
  await wait(1200);
  const popup = await open('popup');
  await popup.send('Runtime.evaluate', { expression: `window.child = open('/child', '', 'width=300,height=300'); 0`, userGesture: true });
  popup.close();
  const page = await app.connect((/** @type {{ url: string }} */ t) => t.url === `http://typed.example:${port}/`);
  await page.evaluate(`document.querySelector('textarea').value = 'half a letter'`);
  page.close();
  const tabs = async () => Object.fromEntries((await app.ui.evaluate('__state.tabs')).map((/** @type {any} */ t) => [t.title, t]));
  const before = await tabs();
  await invoke('split:open', before.left.id, before.right.id);
  /** @returns {Promise<number>} */
  const active = () => app.ui.evaluate('__state.activeId');
  await wait(500);
  const watching = await active();
  await call('more', { tools: ['usage'] });
  /** MB used by all of Keiroid. */
  const memory = async () => Number(/Keiroid: (\d+) MB/.exec(await call('usage'))?.[1]);
  const full = await memory();
  await wait(100_000);
  const after = await tabs();
  // Someone clicking in the test window would change what may sleep.
  assert.equal(await active(), watching, 'the window was used during the test: run it again');
  await check('a tab nobody needs sleeps', async () => assert.equal(after.plain.sleeping, true));
  await check('a tab with something typed in it stays awake', async () => assert.equal(after.typed.sleeping, false));
  await check('both halves of a split view stay awake', async () => assert.deepEqual([after.left.sleeping, after.right.sleeping], [false, false]));
  await check('a tab sleeps although its site is open in another, and gives its memory back', async () => {
    const { heavy: tab } = after;
    assert.equal(tab.sleeping, true);
    assert.deepEqual([tab.url, tab.canGoBack, tab.canGoForward], [`http://left.example:${port}/heavy`, true, false]);
    assert.match(tab.favicon, /^data:/);
    let now = await memory();
    for (let i = 0; i < 20 && full - now <= 300; i++) { await wait(2000); now = await memory(); } // Chromium takes up to half a minute
    console.log(`     ${full} MB before, ${now} MB after`);
    assert.ok(full - now > 300, 'the page was let go');
  });
  await check('one that would ask before leaving, has pages to go forward to, or waits for its popup stays awake', async () => {
    assert.deepEqual([after.guarded.sleeping, after.earlier.sleeping, after.popup.sleeping], [false, false, false]);
  });
  await check('it comes back where it was, and nothing else is in its history', async () => {
    await invoke('tab:activate', after.heavy.id);
    await wait(2500);
    const tab = (await tabs()).heavy;
    assert.deepEqual([tab.sleeping, tab.url, tab.canGoBack, tab.canGoForward], [false, `http://left.example:${port}/heavy`, true, false]);
    const again = await app.connect((/** @type {{ url: string }} */ t) => t.url.endsWith('/heavy'));
    assert.equal(await again.evaluate('scrollY'), 3000);
    again.close();
    await invoke('nav:back');
    await wait(1200);
    assert.ok((await tabs()).first, 'back works');
    const library = new DatabaseSync(path.join(app.dir, 'data', 'library.sqlite'), { readOnly: true });
    const visits = library.prepare('SELECT url FROM history').all().map((r) => String(r.url));
    library.close();
    assert.ok(visits.some((u) => u.endsWith('/heavy')), 'the page is in the history');
    assert.ok(!visits.includes('about:blank'), 'the empty page is not');
  });
  await check('a tab that sleeps in a process that dies still comes back', async () => {
    const tab = (await tabs())['second-right'];
    assert.equal(tab.sleeping, true);
    const neighbour = await app.connect((/** @type {{ url: string }} */ t) => t.url === `http://right.example:${port}/`);
    void neighbour.send('Page.crash').catch(() => {});
    await wait(800);
    await invoke('tab:activate', tab.id);
    await wait(1500);
    const again = (await tabs())['second-right'];
    assert.deepEqual([again.sleeping, again.url], [false, `http://right.example:${port}/second-right`]);
  });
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

// Peek, links from other apps and Boosts tried for real. Starts Keiroid from the project on throwaway folders, with local
// pages only: npm run e2e:peek (SHOTS=<folder> keeps pictures)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { launch, root, wait } from '../scripts/demo/drive.mjs';
import { escapeHtml } from '../src/main/pages.js';

const site = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  const name = escapeHtml(req.url?.slice(1) || 'home');
  res.end(`<title>${name}</title><body style="margin:0"><h1 style="margin:0;height:60px">${name}</h1><a id="go" href="/linked" style="display:block;width:300px;height:40px">Linked page</a>
    <a href="http://other.example:${port}/away" style="display:block;width:300px;height:40px">Away</a><button onclick="location.href='http://other.example:${port}/moved'" style="display:block;width:300px;height:40px">Move</button>
    <div id="ad" style="height:80px;background:#ddd">Buy things</div><button onclick="window.open('/popup', 'x', 'width=300,height=300')" style="display:block;width:300px;height:40px">Popup</button>`);
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
const port = /** @type {import('node:net').AddressInfo} */ (site.address()).port;
const at = (/** @type {string} */ name, host = 'shop.example') => `http://${host}:${port}/${name}`;

const app = await launch({ shields: false, httpsUpgrade: false, systemNotifications: 'off', spaces: [{ id: 'main', name: 'Personal' }, { id: 's1', name: 'Work' }],
  linkRules: [{ site: 'work.example', to: 's1' }, { site: 'quick.example', to: 'little' }] }, ['--host-resolver-rules=MAP *.example 127.0.0.1']);
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<void>} */ fn) => {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).message); }
};
const invoke = (/** @type {string} */ channel, /** @type {any[]} */ ...args) => app.ui.evaluate(`keiroid.invoke(${[channel, ...args].map((a) => JSON.stringify(a)).join(', ')})`);
const strip = () => app.ui.evaluate(`[...document.querySelectorAll('#tabs .tab')].map((t) => t.textContent + (t.classList.contains('active') ? '*' : ''))`);
const until = async (/** @type {() => Promise<any>} */ fn, /** @type {string} */ what) => {
  for (const end = Date.now() + 8000; Date.now() < end; await wait(150)) { const v = await fn().catch(() => null); if (v) return v; }
  throw new Error(`never: ${what}`);
};
const pageAt = (/** @type {string} */ url) => app.connect((/** @type {any} */ t) => t.url === url, 8000);
const gone = (/** @type {string} */ url) => until(async () => !(await app.targets()).some((/** @type {any} */ t) => t.url === url), `${url} closed`);
const click = async (/** @type {any} */ page, /** @type {number} */ y, extra = {}) => {
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: 50, y, button: 'left', clickCount: 1, ...extra });
};
const SHIFT = { modifiers: 8 };
const address = () => app.ui.evaluate(`document.getElementById('address').value`);
const hidden = (/** @type {string} */ id) => app.ui.evaluate(`document.getElementById('${id}').hidden`);
/** Another app opens a link: a second start of Keiroid that hands it over. @param {string} url */
const outside = (url) => spawn(app.electron, ['.', url], { cwd: root, env: app.env, stdio: 'ignore' });
const snap = async (/** @type {any} */ page, /** @type {string} */ name, size = [0, 0]) => {
  if (!process.env.SHOTS) return;
  if (size[0]) await page.send('Emulation.setDeviceMetricsOverride', { width: size[0], height: size[1], deviceScaleFactor: 1, mobile: false });
  await wait(400);
  fs.writeFileSync(path.join(process.env.SHOTS, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  if (size[0]) await page.send('Emulation.clearDeviceMetricsOverride');
};

try {
  await invoke('nav:go', at('list'));
  let list = await pageAt(at('list'));
  await app.ui.evaluate(`(() => { let s; keiroid.on('state', (x) => { s = x; }); window.__pinned = () => s?.tabs.find((t) => t.pinned)?.id; })()`);
  await until(async () => (await strip()).includes('list*'), 'the page');
  await wait(1200); // a page takes clicks once it has drawn
  await check('shift+click shows the link over the page; Esc goes back', async () => {
    await click(list, 80, SHIFT);
    const peek = await pageAt(at('linked'));
    await until(async () => /linked$/.test(await address()), 'its address');
    assert.deepEqual(await strip(), ['list*'], 'it became a tab');
    assert.equal(await hidden('peek-keep'), false);
    const [outer, inner] = [await list.evaluate('innerWidth'), await peek.evaluate('innerWidth')];
    assert.ok(inner < outer - 20 && inner > outer * 0.7, `${inner} of ${outer}`);
    await snap(app.ui, 'peek-bar', [1280, 120]);
    await peek.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await gone(at('linked'));
    await until(async () => /list$/.test(await address()), 'back on the page');
    assert.equal(await hidden('peek-keep'), true);
  });
  await check('a click beside it closes it, and it can be kept as a tab', async () => {
    await click(list, 80, SHIFT);
    await pageAt(at('linked'));
    await wait(500);
    await click(list, 30);
    await gone(at('linked'));
    await click(list, 80, SHIFT);
    await pageAt(at('linked'));
    await wait(300);
    await invoke('peek:keep');
    await until(async () => (await strip()).join() === 'list,linked*', 'the tab beside its page');
    await invoke('command', 'close-tab');
    await until(async () => (await strip()).join() === 'list*', 'one tab');
  });
  await check('in a pinned tab a link to another site opens over it; its own links and its own moves don’t', async () => {
    await invoke('nav:go', at('desk'));
    let desk = await pageAt(at('desk'));
    await invoke('command', 'pin-tab');
    await wait(1200);
    await click(desk, 120);
    await gone(at('desk')).then(() => assert.fail('it left the pinned tab'), () => {});
    await pageAt(at('away', 'other.example'));
    assert.equal(await hidden('peek-keep'), false);
    await invoke('tab:activate', (await app.ui.evaluate('window.__pinned?.()')) ?? 0);
    await gone(at('away', 'other.example'));
    await click(desk, 80);
    await pageAt(at('linked'));
    await invoke('nav:go', at('desk'));
    desk = await pageAt(at('desk'));
    await wait(1200);
    await click(desk, 160);
    await pageAt(at('moved', 'other.example'));
    assert.equal(await hidden('peek-keep'), true, 'a page’s own move opened over it');
    await invoke('command', 'pin-tab');
    await invoke('nav:go', at('list'));
    list = await pageAt(at('list'));
    await wait(1200);
  });
  await check('a popup a page asks for is still a popup', async () => {
    await click(list, 285);
    const popup = await pageAt(at('popup'));
    assert.ok(await popup.evaluate('Boolean(window.opener)'));
    assert.equal(await hidden('peek-keep'), true);
    await popup.evaluate('window.close()').catch(() => {});
  });
  await check('a link from another app opens in the space of its site', async () => {
    outside(at('job', 'work.example'));
    await until(async () => (await strip()).join() === 'job*', 'the tab in Work');
    assert.equal(await app.ui.evaluate(`document.querySelector('#space .name').textContent`), 'Work');
    await invoke('space:show', 'main');
  });
  await check('or in the small window: closed with it, or kept as a tab', async () => {
    outside(at('note', 'quick.example'));
    await pageAt(at('note', 'quick.example'));
    const bar = await app.connect((/** @type {any} */ t) => t.url.endsWith('/small.html'));
    await until(() => bar.evaluate(`document.querySelector('.btn')?.textContent === 'Open in Personal'`), 'its button');
    assert.deepEqual(await strip(), ['list*']);
    await snap(bar, 'little');
    await bar.evaluate(`document.querySelector('.btn').click()`);
    await until(async () => (await strip()).join().includes('note*'), 'the tab');
    await invoke('command', 'close-tab');
  });
  await check('Boosts hide a part and change the look, at once and after a reload, and only on their site', async () => {
    const look = () => list.evaluate(`[getComputedStyle(document.getElementById('ad')).display, getComputedStyle(document.body).backgroundColor].join()`);
    assert.equal(await look(), 'block,rgba(0, 0, 0, 0)');
    const boost = { site: 'shop.example', on: true, hide: ['#ad'], font: '', background: '#102030', text: '', css: 'h1 { letter-spacing: 3px }' };
    await invoke('settings:set', { boosts: [boost] });
    await until(async () => await look() === 'none,rgb(16, 32, 48)', 'the new look');
    await list.send('Page.reload');
    await until(async () => await look() === 'none,rgb(16, 32, 48)', 'the look after a reload');
    await invoke('settings:set', { boosts: [{ ...boost, on: false }] });
    await until(async () => await look() === 'block,rgba(0, 0, 0, 0)', 'the site as it was');
    if (process.env.SHOTS) {
      await invoke('settings:set', { boosts: [{ ...boost, site: 'shop.example' }, { ...boost, site: 'news.example', on: false }] });
      await invoke('settings:open', 'boosts');
      const page = await app.connect((/** @type {any} */ t) => t.url.includes('settings.html'));
      await wait(800);
      await page.evaluate(`document.querySelector('details').open = true`);
      for (const w of [375, 768, 1280, 1920]) await snap(page, `boosts-${w}`, [w, 800]);
    }
  });
} finally {
  await app.stop();
  site.close();
}
process.exit(failed ? 1 : 0);

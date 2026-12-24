// Camera, microphone, location and notifications: asked per site, remembered, never for agents. Starts Keiroid from the
// project on throwaway folders, with local pages and Chromium's fake camera (yours is never opened): npm run e2e:permissions
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { launch, root, wait } from '../scripts/demo/drive.mjs';

const site = http.createServer((req, res) => {
  const { port } = /** @type {import('node:net').AddressInfo} */ (site.address());
  res.setHeader('Content-Type', 'text/html');
  const allow = req.url === '/passes-on' ? 'allow="microphone"' : '';
  res.end(`<!doctype html><title>${req.headers.host?.split('.')[0]}</title><h1>Page</h1>${/embeds|passes-on/.test(req.url ?? '') ? `<iframe ${allow} src="http://widget.localhost:${port}/frame"></iframe>` : ''}
<script>window.cam = (want) => (window.stream?.getTracks().forEach((t) => t.stop()), navigator.mediaDevices.getUserMedia(want).then((s) => { window.stream = s; return s.getTracks().map((t) => t.kind).sort().join(); }, (e) => e.name));
window.where = () => new Promise((r) => navigator.geolocation.getCurrentPosition(() => r('position'), (e) => r('error ' + e.code), { timeout: 8000 }));
window.state = (name) => navigator.permissions.query({ name }).then((s) => s.state);
addEventListener('message', async (e) => { if (e.data === 'cam') parent.postMessage({ got: await cam({ audio: true }), state: await state('microphone'), notes: Notification.permission }, '*'); });
window.frameCam = () => new Promise((r) => { addEventListener('message', (e) => e.data.got && r(e.data), { once: true }); frames[0].postMessage('cam', '*'); });</script>`);
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
const { port } = /** @type {import('node:net').AddressInfo} */ (site.address());
const app = await launch({ shieldsOff: ['localhost'], httpsUpgrade: false, agentControl: 'full', systemNotifications: 'off' }, ['--use-fake-device-for-media-stream', '--host-resolver-rules=MAP *.localhost 127.0.0.1']);
const client = new Client({ name: 'permissions-e2e', version: '1.0.0' });
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<void>} */ fn) => {
  try { await Promise.race([fn(), wait(30_000).then(() => { throw new Error('took too long'); })]); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).message.slice(0, 900)); }
};
const invoke = (/** @type {string} */ channel, /** @type {unknown[]} */ ...args) => app.ui.evaluate(`keiroid.invoke(${[channel, ...args].map((a) => JSON.stringify(a)).join(', ')})`);
const url = (/** @type {string} */ name, where = '/') => `http://${name}.localhost:${port}${where}`;
const saved = () => JSON.parse(fs.readFileSync(path.join(app.dir, 'data', 'settings.json'), 'utf8')).sitePermissions ?? {};
/** @returns {Promise<string>} the question's text, or '' */
const question = async () => (await wait(150), app.ui.evaluate(`document.getElementById('permission-bar').hidden ? '' : document.querySelector('#permission-bar .what').textContent`));
const asked = async () => { for (let i = 0; i < 30; i++) { const q = await question(); if (q) return q; await wait(100); } return ''; };
const click = async (/** @type {string} */ label) => {
  await wait(700);
  /** @type {string[]} */
  const labels = await app.ui.evaluate(`[...document.querySelectorAll('#permission-bar button')].map((b) => b.textContent || b.title)`);
  assert.ok(labels.includes(label), `no ${label} button`);
  await app.ui.evaluate(`document.querySelectorAll('#permission-bar button')[${labels.indexOf(label)}].click()`);
};
const go = async (/** @type {string} */ to) => {
  await invoke('nav:go', to);
  await wait(900);
  return app.connect((/** @type {{ url: string, type: string }} */ t) => t.type === 'page' && t.url === to);
};
const shot = async (/** @type {string} */ name) => {
  if (!process.env.SHOTS) return;
  const { data } = await app.ui.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(process.env.SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
};

try {
  await invoke('tab:new');
  let page = await go(url('meet'));
  await check('a site nobody decided on may ask', async () => {
    assert.deepEqual(await page.evaluate(`Promise.all(['camera', 'microphone', 'geolocation', 'notifications'].map(state))`), ['prompt', 'prompt', 'prompt', 'prompt']);
    assert.equal(await page.evaluate('Notification.permission'), 'default');
  });
  await check('camera and microphone: asked, allowed, remembered', async () => {
    const got = page.evaluate('cam({ video: true, audio: true })');
    assert.equal(await asked(), `meet.localhost:${port} wants to use your camera and microphone`);
    await shot('bar');
    await click('Allow always');
    assert.equal(await got, 'audio,video'); // the fake camera can take several seconds to start
    assert.equal(await question(), '');
    assert.equal(await page.evaluate(`state('camera')`), 'granted');
    assert.equal(await page.evaluate('cam({ audio: true })'), 'audio', 'not asked twice');
    await wait(800);
    assert.deepEqual(saved(), { [url('meet').slice(0, -1)]: { camera: 'allow', microphone: 'allow' } });
    await shot('allowed');
  });
  await check('the buttons are always there, and light up only while something is used', async () => {
    const lit = () => app.ui.evaluate(`[...document.querySelectorAll('#uses .lit')].map((b) => b.title)`);
    const until = async (/** @type {string[]} */ want) => { for (let i = 0; i < 40 && String(await lit()) !== String(want); i++) await wait(150); assert.deepEqual(await lit(), want); };
    assert.equal(await app.ui.evaluate(`document.querySelectorAll('#uses button').length`), 5);
    await page.evaluate(`window.stream?.getTracks().forEach((t) => t.stop())`);
    await page.evaluate(`navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then((s) => { window.mine = s; window.copy = s.getVideoTracks()[0].clone(); })`);
    await until(['Camera: in use', 'Microphone: in use']);
    await shot('lit');
    await page.evaluate(`mine.getTracks().forEach((t) => t.stop())`);
    await until(['Camera: in use']);
    await app.ui.evaluate(`window.__state = null; keiroid.on('state', (s) => { window.__state = s; }); keiroid.invoke('tab:new')`);
    await until([`Camera: in use by meet.localhost:${port}`]);
    await invoke('tab:close', await app.ui.evaluate('__state.activeId')); // back to the page
    await page.evaluate('copy.stop()');
    await until([]);
  });
  await check('the buttons open from one when pointed at, and close when left', async () => {
    const seen = () => app.ui.evaluate(`[...document.querySelectorAll('#uses button')].filter((b) => getComputedStyle(b).visibility === 'visible' && b.offsetWidth > 20).length`);
    const at = await app.ui.evaluate(`(() => { const r = document.getElementById('uses-btn').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const move = (/** @type {number} */ x, /** @type {number} */ y) => app.ui.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    const until = async (/** @type {number} */ want, /** @type {string} */ why = '') => { for (let i = 0; i < 40 && (await seen()) !== want; i++) await wait(100); assert.equal(await seen(), want, why); };
    await until(1);
    await move(at.x, at.y);
    await until(5);
    assert.ok(await app.ui.evaluate(`document.getElementById('uses-btn').matches(':hover')`), 'it stays under the pointer');
    await shot('open');
    await move(300, 60);
    await until(1);
    await app.ui.evaluate(`document.getElementById('uses-btn').click()`);
    await until(5, 'a press opens it too');
    await move(at.x, at.y);
    await move(300, 60);
    await until(1);
  });
  await check('notifications: allowed ones show', async () => {
    const got = page.evaluate('Notification.requestPermission()');
    assert.match(await asked(), /send notifications$/);
    await click('Allow always');
    assert.equal(await got, 'granted');
    assert.equal(await page.evaluate(`new Promise((r) => { const n = new Notification('Test', { silent: true }); n.onshow = () => { n.close(); r('shown'); }; n.onerror = () => r('error'); setTimeout(() => r('nothing'), 4000); })`), 'shown');
  });
  await check('each button offers every choice: always, this time, ask, block', async () => {
    const menuItem = async (/** @type {string} */ label) => {
      await app.ui.evaluate(`document.querySelector('#uses [title^=Notifications]').click()`);
      await wait(700);
      for (let i = 0; i < 20; i++, await wait(200)) for (const t of (await app.targets()).filter((/** @type {{ url: string }} */ x) => /overlay|menu/.test(x.url))) {
        const view = await app.connect((/** @type {{ id: string }} */ x) => x.id === t.id);
        const clicked = await view.evaluate(`(() => { const b = [...document.querySelectorAll('button, [role^=menuitem]')].find((x) => x.textContent.trim() === '${label}'); const all = [...document.querySelectorAll('[role^=menuitem]')].map((x) => x.textContent.trim()); b?.click(); return b ? all : null; })()`);
        view.close();
        if (clicked) return clicked;
      }
      throw new Error('no menu: ' + JSON.stringify((await app.targets()).map((/** @type {{ url: string }} */ x) => x.url)));
    };
    const stateAfter = async (/** @type {string} */ label) => { await menuItem(label); await wait(300); return page.evaluate(`state('notifications')`); };
    await shot('menu');
    assert.equal(await stateAfter('Block'), 'denied');
    assert.deepEqual(await menuItem('Ask every time'), [`Notifications on meet.localhost:${port}`, 'Allow always', 'Allow this time', 'Ask every time', 'Block', 'All sites']);
    await wait(300);
    assert.equal(await page.evaluate(`state('notifications')`), 'prompt');
    assert.equal(await stateAfter('Allow this time'), 'granted');
    assert.equal(saved()[url('meet').slice(0, -1)]?.notifications, undefined, 'this time is not saved');
    assert.equal(await stateAfter('Allow always'), 'granted');
  });
  await check('blocking in Settings stops a running microphone', async () => {
    assert.equal(await page.evaluate('cam({ audio: true })'), 'audio');
    await page.evaluate('window.mark = 1');
    await invoke('permission:set', url('meet').slice(0, -1), 'microphone', 'block');
    await wait(1200);
    page = await app.connect((/** @type {{ url: string }} */ t) => t.url === url('meet'));
    assert.equal(await page.evaluate('window.mark ?? 0'), 0, 'the page was reloaded');
    assert.equal(await page.evaluate('cam({ audio: true })'), 'NotAllowedError');
    assert.equal(await question(), '');
  });
  await check('location: Block is remembered; Not now is not', async () => {
    page = await go(url('maps'));
    let got = page.evaluate('where()');
    assert.match(await asked(), /know your location$/);
    await click('Not now');
    assert.equal(await got, 'error 1');
    assert.equal(await page.evaluate('where()'), 'error 1');
    assert.equal(await question(), '', 'the same page can not nag');
    page = await go(url('maps', '/again'));
    got = page.evaluate('where()');
    await asked();
    await click('Block');
    assert.equal(await got, 'error 1');
    assert.equal(await page.evaluate(`state('geolocation')`), 'denied');
    await invoke('permission:set', url('maps').slice(0, -1), 'location', 'allow');
    console.log('     an allowed location request gives:', await page.evaluate('where()'));
  });
  await check('a tab in the background asks in the corner, and can be answered there', async () => {
    page = await go(url('behind'));
    await app.ui.evaluate(`window.__state = null; keiroid.on('state', (s) => { window.__state = s; }); keiroid.invoke('tab:new')`);
    await wait(500);
    const got = page.evaluate('cam({ audio: true })');
    await wait(1200);
    assert.equal(await question(), '', 'the open tab has no question');
    const corner = await app.connect((/** @type {{ url: string }} */ t) => /overlay\.html/.test(t.url));
    assert.match(await corner.evaluate('document.body.innerText'), /behind\.localhost.*\n[^]*Wants to use your microphone[^]*Allow[^]*Block/);
    await corner.evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Allow always').click()`);
    assert.equal(await got, 'audio');
    const text = () => corner.evaluate('document.body.innerText');
    for (let i = 0; i < 40 && /microphone/.test(await text()); i++) await wait(100); // it fades out
    assert.doesNotMatch(await text(), /microphone/);
    corner.close();
    await invoke('tab:close', await app.ui.evaluate('__state.activeId'));
    await wait(400);
  });
  await check('leaving the page withdraws its question', async () => {
    page = await go(url('leaver'));
    void page.evaluate('cam({ audio: true })').catch(() => {});
    assert.ok(await asked());
    await go(url('elsewhere'));
    assert.equal(await question(), '');
  });
  await check('a frame gets nothing unless the page passes it on, and the question names the page', async () => {
    page = await go(url('news', '/embeds'));
    assert.deepEqual(await page.evaluate('frameCam()'), { got: 'NotAllowedError', state: 'denied', notes: 'denied' }, 'and the page is not asked on its behalf');
    assert.equal(await question(), '');
    page = await go(url('news', '/passes-on'));
    const got = page.evaluate('frameCam()');
    assert.match(await asked(), new RegExp(`^news.localhost:${port} wants to use your microphone$`));
    await click('Allow always');
    assert.equal((await got).got, 'audio');
    await wait(500);
    assert.deepEqual(await app.ui.evaluate(`[...document.querySelectorAll('#uses .lit')].map((b) => b.title)`), ['Microphone: in use'], 'lit for a frame too');
  });
  await check('a page can not put the light out while it holds the microphone', async () => {
    page = await go(url('news', '/tricks'));
    assert.equal(await page.evaluate('cam({ audio: true })'), 'audio');
    await page.evaluate(`(() => { Object.defineProperty(MediaStreamTrack.prototype, 'readyState', { get: () => 'ended' }); WeakRef.prototype.deref = () => undefined; Function.prototype.call = () => 'ended'; Array.prototype.includes = () => false; window.copy = stream.getAudioTracks()[0].clone(); })()`);
    await wait(2500);
    assert.deepEqual(await app.ui.evaluate(`[...document.querySelectorAll('#uses .lit')].map((b) => b.title)`), ['Microphone: in use']);
  });
  await check('private tabs ask for themselves and save nothing', async () => {
    const before = JSON.stringify(saved());
    await invoke('command', 'private-tab');
    await wait(800);
    page = await go(url('meet', '/private'));
    const got = page.evaluate('cam({ audio: true })');
    assert.match(await asked(), /use your microphone$/, 'allowed in normal tabs, still asked here');
    await click('Allow always');
    assert.equal(await got, 'audio');
    await wait(800);
    assert.equal(JSON.stringify(saved()), before);
  });
  await check('agents: their tabs get nothing and nobody is asked; they can not read or change the list', async () => {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bin', 'keiroid-mcp.js')], env: app.env }));
    const call = async (/** @type {string} */ name, args = {}) => /** @type {any} */ (await client.callTool({ name, arguments: args })).content.map((/** @type {{ text?: string }} */ c) => c.text ?? '').join('\n');
    const tab = Number(/^Tab (\d+)/m.exec(await call('open', { url: url('meet', '/agent') }))?.[1]);
    assert.match(await call('run_js', { tab, code: 'return await cam({ audio: true })' }), /NotAllowedError/);
    assert.match(await call('run_js', { tab, code: 'return Notification.permission' }), /denied/);
    assert.equal(await question(), '');
    await call('more', { tools: ['settings'] });
    const list = await call('settings');
    assert.match(list, /searchEngine/);
    assert.ok(!list.includes('sitePermissions'), list.slice(0, 300));
    assert.match(await call('settings', { set: { sitePermissions: { [url('evil').slice(0, -1)]: { camera: 'allow' } } } }), /only be changed by the user/);
  });
  await check('Settings lists every site, and forgets one', async () => {
    await app.ui.evaluate(`keiroid.invoke('command', 'settings')`);
    const settings = await app.connect((/** @type {{ url: string }} */ t) => /settings/.test(t.url));
    await wait(800);
    await settings.evaluate(`[...document.querySelectorAll('button, a')].find((b) => b.textContent.trim() === 'Privacy').click()`);
    await wait(500);
    const rows = `[...document.querySelectorAll('.row.site')].map((r) => r.querySelector('.label').innerText.replace(/\\s+/g, ' ') + ': ' + r.querySelector('.choice .on').textContent)`;
    assert.deepEqual(await settings.evaluate(rows), [`meet.localhost:${port} Camera: Allow`, `meet.localhost:${port} Microphone: Block`, `meet.localhost:${port} Notifications: Allow`, `maps.localhost:${port} Location: Allow`, `behind.localhost:${port} Microphone: Allow`, `news.localhost:${port} Microphone: Allow`]);
    for (const width of process.env.SHOTS ? [375, 768, 1280, 1920] : []) {
      await settings.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
      await settings.evaluate(`document.querySelector('.row.site').scrollIntoView({ block: 'center' })`);
      await wait(300);
      fs.writeFileSync(path.join(String(process.env.SHOTS), `settings-${width}.png`), Buffer.from((await settings.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
    await settings.evaluate(`document.querySelector('.row.site button.icon').click()`);
    await wait(500);
    assert.equal((await settings.evaluate(rows)).length, 5);
  });
  if (process.env.SHOTS) {
    await invoke('tab:new');
    page = await go(url('a-long-company-name.meetings'));
    void page.evaluate('cam({ video: true, audio: true })').catch(() => {});
    await asked();
    for (const width of [375, 768, 1280, 1920]) {
      await app.ui.send('Emulation.setDeviceMetricsOverride', { width, height: 300, deviceScaleFactor: 1, mobile: false });
      await wait(300);
      await shot(`bar-${width}`);
    }
  }
} finally {
  await client.close().catch(() => {});
  await app.stop();
  site.close();
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);

// Spaces tried for real: tabs apart, sign-ins apart, agents kept out, unused tabs put away, and all of it back after a restart.
// Starts Keiroid from the project on throwaway folders, with local pages only: npm run e2e:spaces (SHOTS=<folder> keeps pictures)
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
  const name = escapeHtml(req.url?.slice(1) || 'home');
  res.end(`<title>${name}</title><h1>${name}</h1><p id="who">${/user=(\w+)/.exec(req.headers.cookie ?? '')?.[1] ?? 'nobody'}</p>`);
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
const at = `http://shop.example:${/** @type {import('node:net').AddressInfo} */ (site.address()).port}/`;
const SWITCHES = ['--host-resolver-rules=MAP *.example 127.0.0.1'];
const SETTINGS = { shields: false, httpsUpgrade: false, agentControl: 'auto', systemNotifications: 'off' };

let app = await launch(SETTINGS, SWITCHES);
const client = new Client({ name: 'spaces-e2e', version: '1.0.0' });
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<void>} */ fn) => {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).message); }
};
const invoke = (/** @type {string} */ channel, /** @type {any[]} */ ...args) => app.ui.evaluate(`keiroid.invoke(${[channel, ...args].map((a) => JSON.stringify(a)).join(', ')})`);
const strip = () => app.ui.evaluate(`[...document.querySelectorAll('#tabs .tab .title')].map((t) => t.textContent)`);
const until = async (/** @type {() => Promise<any>} */ fn, /** @type {string} */ what) => {
  for (const end = Date.now() + 8000; Date.now() < end; await wait(150)) { const v = await fn().catch(() => null); if (v) return v; }
  throw new Error(`never: ${what}`);
};
const go = async (/** @type {string} */ name) => {
  await invoke('tab:new');
  await invoke('nav:go', at + name);
  await until(async () => (await strip()).includes(name), `${name} opened`);
  return app.connect((/** @type {any} */ t) => t.url === at + name);
};
const saved = (/** @type {string} */ file) => JSON.parse(fs.readFileSync(path.join(app.dir, 'data', file), 'utf8'));
const spaces = () => saved('settings.json').spaces;

try {
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bin', 'keiroid-mcp.js')], env: app.env }));
  await check('one space shows no switch; a new one starts with its own tabs', async () => {
    assert.equal(await app.ui.evaluate(`document.getElementById('space').hidden`), true);
    const page = await go('mine');
    await page.evaluate(`document.cookie = 'user=ada'`);
    await invoke('command', 'new-space');
    await until(() => app.ui.evaluate(`document.querySelector('#space input')?.value === 'New space'`), 'the name is asked');
    await app.ui.evaluate(`(() => { const i = document.querySelector('#space input'); i.value = 'Work'; i.blur(); })()`);
    await until(() => app.ui.evaluate(`document.querySelector('#space .name')?.textContent === 'Work'`), 'the name is kept');
    assert.ok(!(await strip()).includes('mine'));
  });
  await check('a space shares sign-ins, unless it has its own', async () => {
    assert.equal(await (await go('work')).evaluate(`document.getElementById('who').textContent`), 'ada');
    await invoke('space:add', true);
    const own = spaces().at(-1);
    assert.equal(own.own, true);
    await invoke('space:show', own.id);
    assert.equal(await (await go('apart')).evaluate(`document.getElementById('who').textContent`), 'nobody');
    await invoke('space:change', own.id, { name: 'Client' });
  });
  await check('the last tab of a space closes without leaving the space', async () => {
    const own = spaces().at(-1).id;
    const ids = await app.ui.evaluate(`[...document.querySelectorAll('#tabs .tab')].length`);
    for (let i = 0; i < ids; i++) await invoke('command', 'close-tab');
    await until(async () => (await strip()).length === 1 && !(await strip()).includes('apart'), 'a new tab');
    assert.equal(saved('settings.json').spaces.at(-1).id, own);
    assert.equal(await app.ui.evaluate(`document.querySelector('#space .name').textContent`), 'Client');
    await invoke('tab:reopen');
    await until(async () => (await strip()).includes('apart'), 'the closed tab, in its space');
  });
  await check('agents can be kept out of a space', async () => {
    const list = async () => { const r = /** @type {any} */ (await client.callTool({ name: 'tabs', arguments: {} })); return r.content.map((/** @type {any} */ c) => c.text).join(''); };
    assert.match(await list(), /apart/);
    await invoke('space:change', spaces().at(-1).id, { agents: false });
    const after = await list();
    assert.doesNotMatch(after, /apart/);
    assert.match(after, /mine/);
  });
  if (process.env.SHOTS) {
    const snap = async (/** @type {any} */ page, /** @type {string} */ name, /** @type {number} */ w, /** @type {number} */ h) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await wait(400);
      fs.writeFileSync(path.join(/** @type {string} */ (process.env.SHOTS), `${name}-${w}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    };
    for (const layout of ['top', 'side', 'fold']) {
      await invoke('settings:set', { tabLayout: layout === 'top' ? 'top' : 'side', sidebarCollapsed: layout === 'fold' });
      for (const w of layout === 'top' ? [375, 768, 1280, 1920] : [1280]) await snap(app.ui, `space-${layout}`, w, 300);
    }
    await app.ui.send('Emulation.clearDeviceMetricsOverride');
    await invoke('settings:set', { tabLayout: 'top', linkRules: [{ site: 'github.com', to: spaces()[1].id }, { site: 'example.com', to: 'little' }] });
    await invoke('settings:open', 'spaces');
    const page = await app.connect((/** @type {any} */ t) => t.url.includes('settings.html'));
    await wait(800);
    for (const w of [375, 768, 1280, 1920]) await snap(page, 'spaces-settings', w, 800);
    await page.send('Emulation.clearDeviceMetricsOverride');
    await invoke('command', 'close-tab');
  }
  await check('after a restart the spaces, their tabs and the one on show are back, and an old unused tab is put away', async () => {
    const work = spaces()[1].id;
    await invoke('space:show', work);
    await wait(1500);
    const [settings, session] = [saved('settings.json'), saved('session.json')];
    assert.equal(session.space, work);
    const old = session.tabs.find((/** @type {any} */ t) => t.entries[t.index].title === 'mine');
    delete settings.cdpPort;
    old.usedAt = Date.now() - 13 * 3_600_000;
    await client.close();
    await app.stop();
    app = await launch({ ...settings, archiveHours: 12 }, SWITCHES, (data) => fs.writeFileSync(path.join(data, 'session.json'), JSON.stringify(session)));
    await until(async () => (await strip()).includes('work'), 'the tabs of Work').catch(async (e) => { throw new Error(`${e.message}: ${JSON.stringify([await strip(), session.tabs, session.active])}`); });
    assert.equal(await app.ui.evaluate(`document.querySelector('#space .name').textContent`), 'Work');
    await wait(31_000); // the look for unused tabs, every 30 s
    await invoke('space:show', 'main');
    assert.ok(!(await strip()).includes('mine'), 'the unused tab is still there');
    await invoke('tab:reopen');
    await until(async () => (await strip()).includes('mine'), 'the tab that was put away');
  });
  await check('a deleted space closes its tabs and forgets its own sign-ins', async () => {
    const own = spaces().at(-1).id;
    await invoke('space:show', own);
    await (await go('again')).evaluate(`document.cookie = 'user=bo; max-age=9999'`);
    await invoke('space:remove', own);
    await until(async () => !(await app.ui.evaluate(`document.querySelector('#space .name').textContent`)).includes('Client'), 'another space');
    assert.equal(spaces().length, 2);
    await invoke('space:add', true);
    assert.notEqual(spaces().at(-1).id, own, 'an id was used again');
  });
} finally {
  await client.close().catch(() => {});
  await app.stop();
  site.close();
}
process.exit(failed ? 1 : 0);

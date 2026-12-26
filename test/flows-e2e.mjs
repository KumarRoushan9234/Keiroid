// Flows for real: an agent does a job once, it is saved, and Keiroid repeats it without an AI, also after the page has
// changed; a step that can't be done stops the run and says why; and the Flows page in Settings runs and shows it all.
// Starts Keiroid from the project on throwaway folders, with local pages only: npm run e2e:flows
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { launch, root, wait } from '../scripts/demo/drive.mjs';
import { escapeHtml } from '../src/main/pages.js';

/** What the shop shows now: the tests change it between runs. */
const shop = { price: 40, cart: 2, buy: true, extra: '', swapped: false };
const site = http.createServer((req, res) => {
  const at = new URL(req.url ?? '/', 'http://x');
  res.setHeader('Content-Type', 'text/html');
  const q = escapeHtml(at.searchParams.get('q') ?? '');
  if (at.pathname === '/twins') {
    const twins = ['one\\', 'two\\'].map((id) => `<p><button data-testid="${id}" onclick="document.body.append('Picked ${id.slice(0, 3)}')">Pick</button></p>`);
    return res.end(`<!doctype html><title>Twins</title><h1>Twins</h1>${(shop.swapped ? twins.reverse() : twins).join('')}`);
  }
  if (at.pathname === '/item') return res.end(`<!doctype html><title>Item</title><h1>Red shoes</h1><p>Price: ${shop.price} coins</p><button onclick="document.body.append('In the cart')">Add</button>`);
  res.end(`<!doctype html><title>Shop</title><h1>Shop</h1>${shop.extra}<form><input name="q" aria-label="Search the shop"></form><button>Cart (${shop.cart})</button>
    ${q ? `<ul><li>Blue ${q} <button onclick="document.title='wrong'">Open</button></li><li>Red ${q} ${shop.buy ? '<button onclick="window.open(\'/item\')">Open</button>' : ''}</li></ul>` : ''}`);
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
const { port } = /** @type {import('node:net').AddressInfo} */ (site.address());
const app = await launch({ shields: false, httpsUpgrade: false, agentTools: 'all', agentControl: 'auto', systemNotifications: 'off' }, ['--host-resolver-rules=MAP *.example 127.0.0.1']);
const client = new Client({ name: 'flows-e2e', version: '1.0.0' });
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<unknown>} */ fn) => {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).message.slice(0, 900)); }
};
const call = async (/** @type {string} */ name, args = {}) => {
  const r = /** @type {any} */ (await client.callTool({ name, arguments: args }));
  return { error: Boolean(r.isError), text: r.content.map((/** @type {{ text?: string }} */ c) => c.text ?? '').join('\n') };
};
const invoke = (/** @type {string} */ channel, /** @type {unknown[]} */ ...args) => app.ui.evaluate(`window.keiroid.invoke(${JSON.stringify(channel)}, ...${JSON.stringify(args)})`);
/** The nth control with this label. */
const act = async (/** @type {string} */ tool, /** @type {number} */ tab, /** @type {string} */ label, args = {}, nth = 0) => {
  const { text } = await call('read', { tab });
  const ref = [...text.matchAll(new RegExp(`\\[(e\\d+)\\][^\\n]*${label}`, 'g'))][nth]?.[1];
  assert.ok(ref, `no "${label}" in: ${text.slice(0, 600)}`);
  const r = await call(tool, { tab, ref, ...args });
  assert.ok(!r.error, r.text);
  return r.text;
};

try {
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bin', 'keiroid-mcp.js')], env: app.env }));
  await check('an agent does a job once and saves it, without the detours', async () => {
    const tab = Number(/^Tab (\d+)/.exec((await call('open', { url: `http://shop.example:${port}/` })).text)?.[1]);
    await act('hover', tab, 'Cart');
    await act('type', tab, 'Search the shop', { text: 'shoes', submit: true });
    const said = await act('click', tab, 'Open', {}, 1);
    const popup = Number(/tab (\d+), shop\.example/.exec(said)?.[1]);
    assert.ok(popup, said);
    await act('click', popup, 'Add');
    await call('wait', { tab: popup, text: 'In the cart' });
    await call('read', { tab: popup });
    const steps = (await call('flow', { do: 'steps' })).text.split('\n');
    assert.deepEqual(steps, [`1. Open http://shop.example:${port}/`, '2. Point at “Cart (2)”', '3. Type “shoes” in “Search the shop” and press Enter', '4. Click “Open”', '5. Click “Add”', '6. Wait for “In the cart”', '7. Read the page']);
    assert.match((await call('flow', { do: 'save', name: 'Red shoes', keep: [1, 3, 4, 5, 6, 7] })).text, /6 steps/);
  });
  await check('Keiroid repeats it without the agent’s help, after the shop has changed', async () => {
    Object.assign(shop, { price: 35, cart: 11, extra: '<nav><a href="/a">Sale</a> <a href="/b">New</a></nav>' });
    const r = await call('flow', { do: 'run', name: 'red shoes' });
    assert.ok(!r.error, r.text);
    assert.match(r.text, /Price: 35 coins[\s\S]*In the cart/);
  });
  await check('a step that can’t be done stops it, and says which and why', async () => {
    shop.buy = false;
    const r = await call('flow', { do: 'run', name: 'Red shoes' });
    shop.buy = true;
    assert.ok(r.error);
    assert.match(r.text, /Stopped at step 3 of 6 \(Click “Open”\): Could not find “Open”/);
  });
  await check('as a Playwright test', async () => {
    const { text } = await call('flow', { do: 'playwright', name: 'Red shoes' });
    assert.match(text, /getByRole\("searchbox"|getByRole\("textbox", \{ name: "Search the shop", exact: true \}\)\.fill\("shoes"\)/);
    assert.match(text, /nth\(1\)\.click\(\)/);
  });
  await check('the agent does that one step its own way, and the flow learns it', async () => {
    shop.buy = false;
    shop.extra = '<a href="/item" target="_blank">Red shoes here</a>';
    const stuck = await call('flow', { do: 'run', name: 'Red shoes' });
    const tab = Number(/in tab (\d+), then call flow do=fix/.exec(stuck.text)?.[1]);
    assert.ok(tab, stuck.text);
    assert.ok((await call('flow', { do: 'fix' })).error, 'nothing was done yet');
    await act('click', tab, 'Red shoes here');
    const fixed = await call('flow', { do: 'fix' });
    assert.ok(!fixed.error, fixed.text);
    assert.match(fixed.text, /Price: 35 coins/);
    const again = await call('flow', { do: 'run', name: 'Red shoes' });
    assert.ok(!again.error, again.text);
  });
  await check('a schedule runs it, tells only a changed result, and catches up once after being closed', async () => {
    const [{ id }] = (await invoke('flows:list')).flows;
    await invoke('flows:plan', id, { every: 'day', at: '03:00', tell: 'change', minutes: 2 });
    const flow = await invoke('flows:get', id);
    assert.ok(flow.next > Date.now() && new Date(flow.next).getHours() === 3);
    assert.deepEqual(flow.sites, ['shop.example']);
    // As if the last three nights had been missed.
    const db = new DatabaseSync(path.join(app.dir, 'data', 'library.sqlite'));
    db.prepare('UPDATE flows SET next = ?').run(Date.now() - 3 * 86_400_000);
    db.close();
    shop.price = 20;
    const before = flow.runs.length;
    for (let i = 0; i < 350 && (await invoke('flows:get', id)).runs[0].by !== 'Schedule'; i++) await wait(100);
    for (let i = 0; i < 200 && (await invoke('flows:get', id)).runs[0].result === 'running'; i++) await wait(100);
    const after = await invoke('flows:get', id);
    if (after.runs[0].result !== 'ok') console.log(after.runs[0], (await invoke('flows:steps', after.runs[0].id)).map((/** @type {any} */ s) => [s.says, s.ms, s.note, s.shot.length]));
    assert.deepEqual([after.runs[0].by, after.runs[0].result, after.runs.length], ['Schedule', 'ok', before + 1]);
    assert.ok(after.next > Date.now());
    const notices = await app.connect((/** @type {{ url: string }} */ t) => t.url.includes('overlay.html'));
    for (let i = 0; i < 50 && !(await notices.evaluate('document.body.innerText')).includes('changed'); i++) await wait(100);
    assert.match(await notices.evaluate('document.body.innerText'), /Red shoes changed[\s\S]*20 coins/);
    notices.close();
    await invoke('flows:plan', id, { every: '' });
    assert.equal((await invoke('flows:get', id)).next, 0);
  });
  await check('it never gets stuck between two pages, ten times over', async () => {
    const [{ id }] = (await invoke('flows:list')).flows;
    for (let n = 0; n < 10; n++) {
      const started = Date.now();
      const r = await call('flow', { do: 'run', name: 'Red shoes' });
      const { runs } = await invoke('flows:get', id);
      const slow = (await invoke('flows:steps', runs[0].id)).filter((/** @type {any} */ s) => s.ms > 4000 || !s.shot).map((/** @type {any} */ s) => [s.says, s.ms, s.shot.length]);
      assert.ok(!r.error && Date.now() - started < 20_000, `run ${n + 1}: ${Date.now() - started} ms, ${JSON.stringify(slow)} ${r.text.slice(0, 300)}`);
    }
  });
  await check('it stops on a site it was not made on', async () => {
    shop.extra = `<script>if (location.search) location.href = 'http://elsewhere.example:${port}/'</script>`;
    const r = await call('flow', { do: 'run', name: 'Red shoes' });
    shop.extra = '<a href="/item" target="_blank">Red shoes here</a>';
    assert.ok(r.error);
    assert.match(r.text, /elsewhere\.example, a site this flow was not made on/);
  });
  await check('its page runs it again and shows each step with a picture', async () => {
    const [flow] = (await invoke('flows:list')).flows;
    assert.equal(flow.last.result, 'failed');
    await invoke('flows:plan', flow.id, { every: 'week', day: 1, at: '09:00' });
    await invoke('settings:open', 'flows');
    const page = await app.connect((/** @type {{ url: string }} */ t) => t.url.includes('/settings.html'));
    const until = async (/** @type {string} */ test, what = test) => {
      for (let i = 0; i < 150; i++, await wait(100)) if (await page.evaluate(test)) return;
      throw new Error(`never: ${what}. Page: ${(await page.evaluate('document.body.innerText')).slice(0, 500)}`);
    };
    const shot = async (/** @type {string} */ name) => {
      if (!process.env.SHOTS) return;
      for (const width of [375, 768, 1280, 1920]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
        await wait(300);
        fs.writeFileSync(path.join(process.env.SHOTS, `${name}-${width}.png`), Buffer.from((await page.send('Page.captureScreenshot')).data, 'base64'));
      }
      await page.send('Emulation.clearDeviceMetricsOverride');
    };
    await until(`document.body?.innerText.includes('Red shoes')`);
    await shot('flows-list');
    await page.evaluate(`document.querySelector('.label.open').click()`);
    await until(`document.querySelectorAll('.flow-head').length === 1`);
    await page.evaluate(`document.querySelector('.flow-head .btn.primary').click()`);
    await until(`document.querySelector('.badge')?.textContent === 'Worked'`);
    await page.evaluate(`[...document.querySelectorAll('details.app')][0].open || document.querySelector('details.app summary').click()`);
    await until(`document.querySelector('details.app').querySelectorAll('.ran.ok img').length === 6`, 'six steps with a picture');
    assert.match(await page.evaluate(`document.querySelector('details.app .output').textContent`), /Price: 20 coins/);
    await shot('flows-one');
    page.close();
  });
  await check('a flow that is deleted leaves nothing behind', async () => {
    const [flow] = (await invoke('flows:list')).flows;
    const { runs } = await invoke('flows:get', flow.id);
    await invoke('flows:remove', flow.id);
    assert.deepEqual((await invoke('flows:list')).flows, []);
    assert.deepEqual(await invoke('flows:steps', runs[0].id), []);
  });
  await check('of two alike it presses the same one after they swap places, whatever their test names hold', async () => {
    const tab = Number(/^Tab (\d+)/.exec((await call('open', { url: `http://shop.example:${port}/twins` })).text)?.[1]);
    await act('click', tab, 'Pick', {}, 1);
    await call('wait', { tab, text: 'Picked two' });
    const steps = (await call('flow', { do: 'steps' })).text.split('\n');
    const from = steps.findIndex((s) => s.includes('/twins')) + 1;
    const saved = await call('flow', { do: 'save', name: 'Twins', keep: [from, from + 1, from + 2] });
    assert.match(saved.text, /3 steps/, steps.join(' / '));
    shop.swapped = true;
    // Its last step waits for "Picked two", so pressing the other one stops it.
    const r = await call('flow', { do: 'run', name: 'Twins' });
    assert.ok(!r.error, r.text);
  });
} finally {
  await client.close().catch(() => {});
  await app.stop();
  site.close();
}
process.exit(failed ? 1 : 0);

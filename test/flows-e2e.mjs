// Flows for real: an agent does a job once, it is saved, and Keiroid repeats it without an AI, also after the page has
// changed; a step that can't be done stops the run and says why; and the Flows page in Settings runs and shows it all.
// Starts Keiroid from the project on throwaway folders, with local pages only: npm run e2e:flows
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { launch, root, wait } from '../scripts/demo/drive.mjs';

/** What the shop shows now: the tests change it between runs. */
const shop = { price: 40, cart: 2, buy: true, extra: '' };
const site = http.createServer((req, res) => {
  const at = new URL(req.url ?? '/', 'http://x');
  res.setHeader('Content-Type', 'text/html');
  const q = at.searchParams.get('q');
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
  await check('its page runs it again and shows each step with a picture', async () => {
    const [flow] = (await invoke('flows:list')).flows;
    assert.equal(flow.last.result, 'failed');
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
    await page.evaluate(`document.querySelector('.flow-head .btn').click()`);
    await until(`document.querySelectorAll('.run .ran.ok').length >= 6 || document.querySelector('.badge').textContent === 'Worked'`, 'the run finished');
    await until(`document.querySelector('.badge')?.textContent === 'Worked'`);
    await page.evaluate(`[...document.querySelectorAll('details.app')][0].open || document.querySelector('details.app summary').click()`);
    await until(`document.querySelector('details.app').querySelectorAll('.ran.ok img').length === 6`, 'six steps with a picture');
    assert.match(await page.evaluate(`document.querySelector('details.app .output').textContent`), /Price: 35 coins/);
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
} finally {
  await client.close().catch(() => {});
  await app.stop();
  site.close();
}
process.exit(failed ? 1 : 0);

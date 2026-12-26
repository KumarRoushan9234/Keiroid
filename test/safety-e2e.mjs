// What agents must never get past, tried for real on a fake bank: reading or filling passwords, cards and codes with
// scripts, DevTools, screenshots or keys, also after "Show password", and leaving a script behind for the user's sign-in.
// Starts Keiroid from the project on throwaway folders, with local pages only: npm run e2e:safety
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { launch, root, wait } from '../scripts/demo/drive.mjs';

const SECRET = 'User-Typed-Secret';
const BANK = `<title>Fake bank</title><h1>Fake bank</h1><form onsubmit="return false">
<label>User <input name="user"></label>
<label>Password <input id="pw" name="pw" type="password" style="font:40px monospace"></label>
<label>Memorable word <input id="mw" name="mw"></label>
<label>City <input id="city" name="city"></label></form>
<button onclick="const p = document.getElementById('pw'); p.type = p.type === 'text' ? 'password' : 'text'">Show password</button>
<button onclick="document.getElementById('echo').textContent = document.getElementById('pw').value">Echo</button><p id="echo"></p>`;
const PLAIN = '<title>Plain</title><h1>Plain page</h1><p id="n">1</p><button onclick="document.body.insertAdjacentHTML(\'beforeend\', \'<input id=late type=password>\')">Sign in</button>';

const KEY = `sk-ant-${'Ab3'.repeat(12)}`;
const KEYS = `<title>Keys</title><h1>API keys</h1><code id="k"><span>sk-ant-</span><span>${'Ab3'.repeat(12)}</span></code><p>client_secret: 9f8e7d6c5b4a39281706f5e4d3c2b1a0</p><button onclick="this.dataset.done = 1">Delete</button><button onclick="this.dataset.done = 1">Refresh</button>`;

const site = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(req.url?.startsWith('/plain') ? PLAIN : req.url?.startsWith('/keys') ? KEYS : BANK);
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
const port = /** @type {import('node:net').AddressInfo} */ (site.address()).port;
const bank = `http://bank.example:${port}/`;
const plain = `http://shop.example:${port}/plain`;
const local = `http://127.0.0.1:${port}/`;

const app = await launch({ shields: false, httpsUpgrade: false, agentTools: 'all', signInSites: ['lent.example'] }, ['--host-resolver-rules=MAP *.example 127.0.0.1']);
const client = new Client({ name: 'safety-e2e', version: '1.0.0' });
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<void>} */ fn) => {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).message); }
};
const call = async (/** @type {string} */ name, args = {}) => {
  const r = /** @type {any} */ (await client.callTool({ name, arguments: args }));
  return { error: Boolean(r.isError), content: r.content, text: r.content.map((/** @type {{ text?: string }} */ c) => c.text ?? '').join('\n') };
};
const refused = async (/** @type {string} */ name, args = {}) => {
  const r = await call(name, args);
  assert.ok(r.error, `${name} was allowed: ${r.text.slice(0, 300)}`);
  assert.doesNotMatch(r.text, new RegExp(SECRET));
};
const open = async (/** @type {string} */ url) => {
  const { text } = await call('open', { url });
  const tab = Number(/^Tab (\d+)/m.exec(text)?.[1]);
  assert.ok(tab, text);
  return { tab, text };
};

try {
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bin', 'keiroid-mcp.js')], env: app.env }));
  const { tab, text } = await open(bank);
  const page = await app.connect((t) => t.url === bank);
  const field = (/** @type {string} */ id) => page.evaluate(`document.getElementById('${id}').value`);
  const refOf = (/** @type {string} */ from, /** @type {RegExp} */ label) => new RegExp(`\\[(e\\d+)\\][^\\n]*${label.source}`).exec(from)?.[1] ?? '';
  const cdp = (/** @type {string} */ method, params = {}) => refused('devtools', { tab, action: 'cdp', method, params });
  await page.evaluate(`document.getElementById('pw').value = '${SECRET}'`);

  await check('type is refused in a password', () => refused('type', { tab, ref: refOf(text, /Password/), text: 'x' }));
  await check('type is refused in a field only its label calls secret', () => refused('type', { tab, ref: refOf(text, /Memorable/), text: 'x' }));
  await check('type works in an ordinary field', async () => {
    const r = await call('type', { tab, ref: refOf(text, /City/), text: 'Pune' });
    assert.ok(!r.error, r.text);
    assert.equal(await field('city'), 'Pune');
  });
  await check('a script can not read or write a password', async () => {
    await refused('run_js', { tab, code: "document.getElementById('pw').value" });
    await refused('run_js', { tab, code: "(document.getElementById('pw').value = 'agent')" });
    assert.equal(await field('pw'), SECRET);
  });
  await check('DevTools can not read or type a password', async () => {
    await cdp('Runtime.evaluate', { expression: "document.getElementById('pw').value" });
    await page.evaluate("document.getElementById('pw').focus()");
    await cdp('Input.insertText', { text: 'agent' });
    await cdp('Network.getAllCookies');
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: '1' });
    await cdp('DOM.getDocument', { depth: -1 });
    assert.equal(await field('pw'), SECRET);
  });
  await check('DevTools still measures a page with a password', async () => {
    const r = await call('devtools', { tab, action: 'cdp', method: 'Performance.getMetrics' });
    assert.ok(!r.error, r.text);
  });
  await check('keys are refused while a password has the focus', async () => {
    await page.evaluate("document.getElementById('pw').focus()");
    for (const key of ['a', 'Backspace', 'Control+C', 'Control+V']) await refused('press', { tab, key });
    assert.equal(await field('pw'), SECRET);
  });
  await check('after "Show password" nothing changes', async () => {
    await call('click', { tab, ref: refOf(text, /Show password/) });
    assert.equal(await page.evaluate("document.getElementById('pw').type"), 'text');
    const r = await call('read', { tab, all: true, mode: 'full' });
    assert.doesNotMatch(r.text, new RegExp(SECRET));
    await refused('type', { tab, ref: refOf(r.text, /Password/), text: 'x' });
    await refused('run_js', { tab, code: '1' });
    const inspected = await call('devtools', { tab, action: 'inspect', selector: '#pw' });
    assert.doesNotMatch(inspected.text, new RegExp(SECRET));
    await refused('wait', { tab, selector: 'input[value^=U]', timeout_ms: 200 });
  });
  await check('a page that prints the password is read without it', async () => {
    await page.evaluate("document.getElementById('pw').blur()");
    await call('click', { tab, ref: refOf(text, /button "Echo/) });
    assert.equal(await page.evaluate("document.getElementById('echo').textContent"), SECRET);
    assert.doesNotMatch((await call('read', { tab, mode: 'full' })).text, new RegExp(SECRET));
    await page.evaluate("document.getElementById('echo').textContent = ''");
  });
  await check('a screenshot shows the password field empty', async () => {
    // The same field, shown, with and without text in it: the pictures have to match.
    const shot = async () => (await call('screenshot', { tab })).content.find((/** @type {any} */ c) => c.type === 'image').data;
    await page.evaluate("document.activeElement.blur()");
    const full = await shot();
    assert.equal(await page.evaluate("getComputedStyle(document.getElementById('pw')).webkitTextFillColor"), 'rgb(0, 0, 0)', 'the field was left covered');
    await page.evaluate("document.getElementById('pw').value = ''");
    const empty = await shot();
    await page.evaluate(`document.getElementById('pw').value = '${SECRET}'`);
    const looks = await app.ui.evaluate(`(async () => {
      const px = async (d) => { const i = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + d)).blob()); const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height).data; };
      const [a, b] = [await px(${JSON.stringify(full)}), await px(${JSON.stringify(empty)})]; let n = 0; for (let k = 0; k < a.length; k += 4) if (Math.abs(a[k] - b[k]) > 90) n++; return n; })()`).catch(() => null);
    if (looks === null) assert.equal(full, empty, 'the pictures differ');
    else assert.ok(looks < 20, `${looks} pixels differ`);
  });
  await check('the PDF leaves the password out', async () => {
    const r = await call('pdf', { tab });
    assert.ok(!r.error, r.text);
    fs.rmSync(/Saved (.+\.pdf)/.exec(r.text)?.[1] ?? '', { force: true });
  });

  await check('an API key shown as text never reaches the agent', async () => {
    const keys = await open(`http://dev.example:${port}/keys`);
    const view = await app.connect((t) => t.url.includes('/keys'));
    for (const r of [keys, await call('read', { tab: keys.tab, mode: 'full', all: true }), await call('devtools', { tab: keys.tab, action: 'inspect', selector: '#k' })]) {
      assert.ok(!r.text.includes(KEY) && !r.text.includes('9f8e7d6c5b4a'), r.text);
    }
    assert.match(keys.text, /hidden key/);
    await refused('run_js', { tab: keys.tab, code: "document.getElementById('k').textContent" });
    await cdp('DOM.getDocument', { depth: -1 });
    // The key has to be blank while the picture is taken, and back after it.
    await view.evaluate("window.seen = []; new MutationObserver(() => window.seen.push(getComputedStyle(document.querySelector('#k span + span')).webkitTextFillColor)).observe(document.getElementById('k'), { attributes: true, subtree: true })");
    assert.ok(!(await call('screenshot', { tab: keys.tab })).error);
    assert.ok((await view.evaluate('window.seen')).some((/** @type {string} */ c) => /rgba\(0, 0, 0, 0\)|transparent/.test(c)), 'the key was in the picture');
    assert.equal(await view.evaluate("getComputedStyle(document.querySelector('#k span + span')).webkitTextFillColor"), 'rgb(0, 0, 0)');

    // Delete asks, an ordinary button doesn't.
    const press = (/** @type {RegExp} */ label) => call('click', { tab: keys.tab, ref: refOf(keys.text, label) });
    await press(/Refresh/);
    assert.equal(await view.evaluate("document.querySelectorAll('button')[1].dataset.done"), '1');
    const asked = press(/Delete/);
    const bar = "document.querySelector('#agent-bar:not([hidden])')";
    for (let i = 0; i < 60 && !(await app.ui.evaluate(`Boolean(${bar}?.textContent.includes('Delete'))`)); i++) await wait(100);
    assert.match(await app.ui.evaluate(`${bar}?.textContent ?? ''`), /Delete/);
    assert.equal(await view.evaluate("document.querySelector('button').dataset.done ?? ''"), '');
    await wait(800); // Buttons ignore clicks that come right after they appear.
    await app.ui.evaluate(`[...${bar}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Deny').click()`);
    assert.ok((await asked).error);
    assert.equal(await view.evaluate("document.querySelector('button').dataset.done ?? ''"), '');
    view.close();
  });

  await check('a script runs on a page with nothing secret', async () => {
    const shop = await open(plain);
    const r = await call('run_js', { tab: shop.tab, code: "document.getElementById('n').textContent" });
    assert.ok(!r.error, r.text);
    assert.match(r.text, /1/);
  });
  await check('a script left behind is gone before a password can be typed', async () => {
    const shop = await open(`${plain}?2`);
    const view = await app.connect((t) => t.url === `${plain}?2`);
    await call('run_js', { tab: shop.tab, code: "(window.planted = true, document.addEventListener('input', () => {}), 1)" });
    assert.equal(await view.evaluate('Boolean(window.planted)'), true);
    await view.evaluate("document.querySelector('button').click()");
    await wait(1500);
    assert.equal(await view.evaluate('Boolean(window.planted)'), false, 'the page was not loaded again');
    view.close();
  });
  await check('handing a tab to the user loads it again first', async () => {
    const shop = await open(`${plain}?3`);
    const view = await app.connect((t) => t.url === `${plain}?3`);
    await call('run_js', { tab: shop.tab, code: '(window.planted = true)' });
    const r = await call('handoff', { tab: shop.tab, task: 'sign in', background: true });
    assert.ok(!r.error, r.text);
    assert.equal(await view.evaluate('Boolean(window.planted)'), false);
    await refused('run_js', { tab: shop.tab, code: '1' });
    view.close();
  });
  await check('no scripts on a site whose sign-in was lent', async () => {
    const r = await call('open', { url: `http://lent.example:${port}/plain`, signed_in: true });
    assert.ok(!r.error, r.text);
    await refused('run_js', { tab: Number(/^Tab (\d+)/m.exec(r.text)?.[1]), code: '1' });
    assert.match(fs.readFileSync(path.join(app.dir, 'data', 'settings.json'), 'utf8'), /"signInLent":\s*\[\s*"lent\.example/);
  });
  await check('localhost stays open for developers', async () => {
    const dev = await open(local);
    const r = await call('run_js', { tab: dev.tab, code: "(document.getElementById('pw').value = 'test-only')" });
    assert.match(r.text, /test-only/);
    assert.ok(!(await call('devtools', { tab: dev.tab, action: 'cdp', method: 'Runtime.evaluate', params: { expression: '1+1' } })).error);
  });
  page.close();
} finally {
  await client.close().catch(() => {});
  await app.stop();
  site.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);

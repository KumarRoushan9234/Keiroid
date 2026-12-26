// Questions answered on the system notification alone: Allow, Always and Deny do their work, the window stays minimised and no
// tab opens. The notifications are caught inside the app, so none reaches the screen: npm run e2e:notify
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { launch, root, wait } from '../scripts/demo/drive.mjs';

const site = http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<!doctype html><title>Asks</title><h1>Page</h1><button onclick="count.textContent = Number(count.textContent) + 1">Add one</button><p>Total <b id="count">0</b></p>');
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
const { port } = /** @type {net.AddressInfo} */ (site.address());
const keys = fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test', '-keyout', path.join(keys, 'k.pem'), '-out', path.join(keys, 'c.pem')], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
const safe = https.createServer({ key: fs.readFileSync(path.join(keys, 'k.pem')), cert: fs.readFileSync(path.join(keys, 'c.pem')) }, (_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<!doctype html><title>Code</title><h1>Check your phone</h1><label>Verification code <input id="code"></label>');
});
await new Promise((resolve) => safe.listen(0, '127.0.0.1', () => resolve(undefined)));
const safePort = /** @type {net.AddressInfo} */ (safe.address()).port;
const inspectPort = await new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = /** @type {net.AddressInfo} */ (s.address()); s.close(() => resolve(p)); }); });

process.env.KEIRO_SYSTEM_NOTIFICATIONS = '1';
const app = await launch({ shields: false, httpsUpgrade: false, agentTools: 'all', agentControl: 'auto', handsOff: true, siteRules: { 'asks.localhost': 'ask' } },
  [`--inspect=127.0.0.1:${inspectPort}`, `--host-resolver-rules=MAP *.localhost 127.0.0.1, MAP shop.example:443 127.0.0.1:${safePort}`, '--ignore-certificate-errors', '--use-fake-device-for-media-stream']);
const client = new Client({ name: 'notify-e2e', version: '1.0.0' });
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<unknown>} */ fn) => {
  try { await Promise.race([fn(), wait(30_000).then(() => { throw new Error('took too long'); })]); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).message.slice(0, 900)); }
};

const [{ webSocketDebuggerUrl }] = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json();
const ws = new WebSocket(webSocketDebuggerUrl);
await new Promise((resolve) => ws.addEventListener('open', resolve));
let sent = 0;
/** Runs code in the main process, with `electron` in reach. @param {string} code @returns {Promise<any>} */
const main = (code) => new Promise((resolve, reject) => {
  const id = ++sent;
  const heard = (/** @type {MessageEvent} */ m) => {
    const d = JSON.parse(String(m.data));
    if (d.id !== id) return;
    ws.removeEventListener('message', heard);
    if (d.result?.exceptionDetails) reject(new Error(d.result.exceptionDetails.exception?.description));
    else resolve(d.result?.result?.value);
  };
  ws.addEventListener('message', heard);
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { returnByValue: true, awaitPromise: true, expression: `(() => { const electron = process.getBuiltinModule('module').createRequire(process.cwd() + '/x.js')('electron'); ${code} })()` } }));
});
// Kept from the start: later there may also be the unseen window a picture is taken in.
await main('globalThis.mainWindow = electron.BaseWindow.getAllWindows()[0]; return true');
const invoke = (/** @type {string} */ channel, /** @type {unknown[]} */ ...args) => app.ui.evaluate(`window.keiroid.invoke(${JSON.stringify(channel)}, ...${JSON.stringify(args)})`);
const call = async (/** @type {string} */ name, args = {}) => {
  const r = /** @type {any} */ (await client.callTool({ name, arguments: args }));
  return { error: Boolean(r.isError), text: r.content.map((/** @type {{ text?: string }} */ c) => c.text ?? '').join('\n') };
};
/** What the window looks like: it must not change while a question is answered. */
const view = async () => ({ minimised: await main('return mainWindow.isMinimized()'), tab: await app.ui.evaluate('window.__state?.activeId') });
/** Waits for the next notification and presses one of its buttons. @param {string} button */
const press = async (button) => {
  for (let i = 0; i < 80 && !(await main('return globalThis.shown.length')); i++) await wait(100);
  const seen = await main('const n = shown[0]; return n && { title: n.title, body: n.body, buttons: n.actions.map((a) => a.text) }');
  assert.ok(seen, 'no notification came');
  assert.ok(seen.buttons.includes(button), `no ${button} in ${seen.buttons}`);
  await wait(700); // a press this soon after it appears is taken for a misclick
  await main(`shown.shift().emit('action', { actionIndex: ${seen.buttons.indexOf(button)} })`);
  return seen;
};
/** Does something that asks, answers on the notification, and checks nothing moved. @param {string} button @param {() => Promise<any>} ask */
const answered = async (button, ask) => {
  const before = await view();
  assert.equal(before.minimised, true);
  const working = ask();
  const seen = await press(button);
  const result = await working;
  assert.deepEqual(await view(), before, 'the window or its tab changed');
  return { seen, result };
};

try {
  await main('globalThis.shown = []; electron.Notification.prototype.show = function () { shown.push(this); }; electron.Notification.prototype.close = function () { const i = shown.indexOf(this); if (i >= 0) shown.splice(i, 1); };');
  await app.ui.evaluate(`keiroid.on('state', (s) => { window.__state = s; }); keiroid.invoke('tab:new')`);
  await wait(500);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bin', 'keiroid-mcp.js')], env: app.env }));
  await main('mainWindow.minimize()');
  await wait(500);
  const url = `http://asks.localhost:${port}/`;
  let tab = 0;
  const ref = async () => /\[(e\d+)\][^\n]*Add one/.exec((await call('read', { tab })).text)?.[1];
  const total = async () => (await page.evaluate('count.textContent'));
  /** @type {any} */
  let page;

  await check('Deny on the notification stops the agent', async () => {
    tab = Number(/Tab (\d+)/i.exec((await call('open', { url })).text)?.[1]);
    page = await app.connect((/** @type {{ url: string, type: string }} */ t) => t.type === 'page' && t.url === url);
    const at = await ref();
    const { seen, result } = await answered('Deny', () => call('click', { tab, ref: at }));
    assert.deepEqual(seen.buttons, ['Allow', 'Always', 'Deny']);
    assert.match(`${seen.title} ${seen.body}`, /asks\.localhost/);
    assert.ok(result.error);
    assert.equal(await total(), '0');
  });
  await check('Allow lets this one go on, and the next one asks again', async () => {
    const at = await ref();
    for (const n of ['1', '2']) {
      const { result } = await answered('Allow', () => call('click', { tab, ref: at }));
      assert.ok(!result.error, result.text);
      assert.equal(await total(), n);
    }
  });
  await check('Always lets it go on and does not ask again', async () => {
    const at = await ref();
    const { result } = await answered('Always', () => call('click', { tab, ref: at }));
    assert.ok(!result.error, result.text);
    assert.ok(!(await call('click', { tab, ref: at })).error);
    assert.equal(await total(), '4');
    assert.equal(await main('return shown.length'), 0, 'asked again');
  });
  await check('a sign-in code is typed on the notification', async () => {
    const at = Number(/Tab (\d+)/i.exec((await call('open', { url: 'https://shop.example/' })).text)?.[1]);
    const before = await view();
    const working = call('account', { tab: at, do: 'code', from: 'phone' });
    for (let i = 0; i < 80 && !(await main('return shown.length')); i++) await wait(100);
    assert.deepEqual(await main('const n = shown[0]; return [n.hasReply, n.replyPlaceholder, n.actions.map((a) => a.text)]'), [true, 'Code', ['Can’t']]);
    await main("shown.shift().emit('reply', { reply: '739 184' })");
    const result = await working;
    assert.ok(!result.error, result.text);
    assert.deepEqual(await view(), before, 'the window or its tab changed');
    const shop = await app.connect((/** @type {{ url: string }} */ t) => t.url === 'https://shop.example/');
    assert.equal(await shop.evaluate('code.value'), '739184');
    assert.ok(!result.text.includes('739'));
  });
  await check('a site asking for the camera: This time, on the notification', async () => {
    await main('mainWindow.restore()');
    await invoke('nav:go', `http://meet.localhost:${port}/`);
    await wait(900);
    const meet = await app.connect((/** @type {{ url: string }} */ t) => t.url === `http://meet.localhost:${port}/`);
    await main('mainWindow.minimize()');
    await wait(400);
    const { seen, result } = await answered('This time', () => meet.evaluate(`navigator.mediaDevices.getUserMedia({ video: true }).then((s) => { s.getTracks()[0].stop(); return 'given'; }, (e) => e.name)`));
    assert.deepEqual(seen.buttons, ['Allow always', 'This time', 'Block']);
    assert.equal(result, 'given');
  });
} finally {
  await client.close().catch(() => {});
  ws.close();
  await app.stop();
  site.close();
  safe.close();
  fs.rmSync(keys, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);

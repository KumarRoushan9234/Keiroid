// Sign-in popups keep their link to the page that opened them (window.opener), so "Sign in with Google" can finish:
// in the user's tab, in the user's tab while an agent has full control, and in an agent's own tab.
// Starts Keiroid from the project on throwaway folders, with local pages only: npm run e2e:popups
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { launch, root, wait } from '../scripts/demo/drive.mjs';

const LOGIN = `<title>Login</title><p id="result">-</p>
<button onclick="window.open('/auth', 'auth', 'width=500,height=600')">Popup sign in</button>
<button onclick="window.open('/auth', '_blank')">Tab sign in</button>
<a href="/plain" target="_blank">Plain link</a>
<form action="/post" method="post" target="_blank"><input name="a" value="b"><button>Post form</button></form>
<script>addEventListener('message', (e) => { document.getElementById('result').textContent = 'Signed in ' + e.data; });</script>`;
// What Google's page does: report to the opener, then close itself. Without an opener it stays blank.
const AUTH = '<title>Auth</title><script>setTimeout(() => { if (window.opener) { opener.postMessage("ok", "*"); window.close(); } }, 700)</script>';
const PLAIN = '<title>Plain</title><p id="opener"></p><script>document.getElementById("opener").textContent = String(Boolean(window.opener))</script>';

/** @type {string[]} */
const posted = [];
const site = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  if (req.url === '/post') {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => { posted.push(body); res.end('<title>Posted</title>'); });
    return;
  }
  res.end(req.url === '/auth' ? AUTH : req.url === '/plain' ? PLAIN : LOGIN);
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
const base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (site.address()).port}`;

const app = await launch({ agentControl: 'full', shields: false });
const client = new Client({ name: 'popups-e2e', version: '1.0.0' });
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<void>} */ fn) => {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).message); }
};
const call = async (/** @type {string} */ name, args = {}) => {
  const r = /** @type {any} */ (await client.callTool({ name, arguments: args }));
  return r.content.map((/** @type {{ text?: string }} */ c) => c.text ?? '').join('\n');
};

try {
  await app.ui.evaluate(`window.keiroid.invoke('nav:go', ${JSON.stringify(base)})`);
  const page = await app.connect((t) => t.url.startsWith(base));
  await wait(500);
  const click = (/** @type {string} */ label) => page.send('Runtime.evaluate', { expression: `[...document.querySelectorAll('button, a')].find((b) => b.textContent === ${JSON.stringify(label)}).click()`, userGesture: true });
  const open = async (/** @type {string} */ end) => (await app.targets()).some((t) => t.url.endsWith(end));
  const signIn = async (/** @type {string} */ label) => {
    await page.evaluate(`document.getElementById('result').textContent = '-'`);
    await click(label);
    await wait(1800);
    assert.equal(await page.evaluate(`document.getElementById('result').textContent`), 'Signed in ok');
    assert.equal(await open('/auth'), false, 'the finished sign-in page is still open');
  };

  await check('a sign-in popup reports back', () => signIn('Popup sign in'));
  await check('a sign-in tab reports back', () => signIn('Tab sign in'));
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bin', 'keiroid-mcp.js')], env: app.env }));
  await call('tabs');
  await check('a sign-in popup reports back while an agent has full control', () => signIn('Popup sign in'));
  await check('a plain link gets no hold on the page', async () => {
    await click('Plain link');
    const plain = await app.connect((t) => t.url.endsWith('/plain'), 5000);
    await wait(300);
    assert.equal(await plain.evaluate(`document.getElementById('opener').textContent`), 'false');
    plain.close();
  });
  await check('a form sent to a new tab keeps its data', async () => {
    await click('Post form');
    await wait(800);
    assert.deepEqual(posted, ['a=b']);
  });
  await check('a sign-in popup reports back in an agent tab', async () => {
    const text = await call('open', { url: base });
    const tab = Number(/tab[ :#]*(\d+)/i.exec(text)?.[1]);
    const ref = /\[(e\d+)\] button "?Popup/.exec(text)?.[1];
    assert.ok(tab && ref, text);
    await call('click', { tab, ref });
    await wait(1800);
    assert.match(await call('read', { tab, mode: 'full' }), /Signed in ok/);
  });
} finally {
  await client.close().catch(() => {});
  await app.stop();
  site.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);

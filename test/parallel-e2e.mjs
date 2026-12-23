// Agents that do several things at once: every screenshot has the size it asked for, a read leaves nothing visible out,
// and one file that never arrives doesn't hold a page up.
// Starts Keiroid from the project on throwaway folders, with local pages only: npm run e2e:parallel
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { launch, root } from '../scripts/demo/drive.mjs';

const WORDS = 'Each provider answers the same questions and is scored on how many it gets right, with the full method described further down this page. ';
const RANKING = `<!doctype html><meta name="viewport" content="width=device-width"><title>Bench</title>
<style>@keyframes in { from { opacity: 0 } } h1 { animation: in 600ms both } #wide { width: 100% }</style>
<header><h1>Which extraction API reads pages best?</h1></header>
<nav><a href="/a">Home</a></nav>
<main><div class="article-body">${`<p>${WORDS.repeat(3)}</p>`.repeat(6)}</div>
<section><h2>Ranking</h2>${['Alpha', 'Beta', 'Gamma'].map((n, i) => `<button><span>${i + 1}</span> <b>${n} Search</b> <span>scored ${91 - i * 7}.5% on accuracy with a median of ${300 + i} ms per request</span></button>`).join('')}</section>
<form><h3>Pick a plan</h3><p>The Starter plan costs 19 dollars a month.</p><input name="q" value="typed"><button>Go</button></form></main>`;

const site = http.createServer((req, res) => {
  if (req.url?.startsWith('/never')) return; // a tracker or an advert that never answers
  res.setHeader('Content-Type', 'text/html');
  res.end(req.url?.startsWith('/slow') ? `<title>Slow</title><h1>Slow page ${req.url.slice(-1)}</h1><p>${WORDS}</p><img src="/never.png"><script async src="/never.js"></script>` : RANKING);
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
const base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (site.address()).port}`;

const port = new URL(base).port;
const app = await launch({ shields: false, httpsUpgrade: false }, ['--host-resolver-rules=MAP *.example 127.0.0.1']);
const client = new Client({ name: 'parallel-e2e', version: '1.0.0' });
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<void>} */ fn) => {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).message.slice(0, 900)); }
};
const call = async (/** @type {string} */ name, args = {}) => {
  const r = /** @type {any} */ (await client.callTool({ name, arguments: args }));
  return { error: Boolean(r.isError), content: r.content, text: r.content.map((/** @type {{ text?: string }} */ c) => c.text ?? '').join('\n') };
};
const tabOf = (/** @type {string} */ text) => Number(/^Tab (\d+)/m.exec(text)?.[1]);
/** The width written in a JPEG itself. @param {string} data */
function jpegWidth(data) {
  const b = Buffer.from(data, 'base64');
  for (let i = 2; i < b.length;) {
    if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2) return b.readUInt16BE(i + 7);
    i += 2 + b.readUInt16BE(i + 2);
  }
  return 0;
}

try {
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bin', 'keiroid-mcp.js')], env: app.env }));
  const opened = await call('open', { url: base });
  const tab = tabOf(opened.text);

  await check('screenshots of one tab at once each keep their own size', async () => {
    const wanted = [375, 768, 375, 1024, 390];
    const shots = await Promise.all(wanted.map((width) => call('screenshot', { tab, viewport: { width, height: 700, mobile: width < 500 } })));
    assert.deepEqual(shots.map((s) => (s.error ? s.text : jpegWidth(s.content[0].data))), wanted);
  });
  await check('screenshots of several tabs at once each keep their own size', async () => {
    const tabs = await Promise.all([1, 2, 3].map(async (n) => tabOf((await call('open', { url: `${base}/?${n}` })).text)));
    const shots = await Promise.all(tabs.map((id) => call('screenshot', { tab: id, viewport: { width: 375, height: 812, mobile: true } })));
    assert.deepEqual(shots.map((s) => (s.error ? s.text : jpegWidth(s.content[0].data))), [375, 375, 375]);
    await Promise.all(tabs.map((id) => call('close', { tab: id })));
  });
  await check('a read has the heading, the rows made of buttons and the text in a form', async () => {
    for (const mode of ['auto', 'full']) {
      const page = (await call('read', { tab, mode })).text.split('</untrusted_page>')[0];
      assert.match(page, /Which extraction API reads pages best/, mode);
      assert.match(page, /Gamma Search.*77\.5%.*302 ms/, mode);
      assert.match(page, /Starter plan costs 19 dollars/, mode);
      assert.doesNotMatch(page, /typed/, mode);
    }
  });
  await check('pages with a file that never arrives open in a few seconds, six at once', async () => {
    const started = Date.now();
    const pages = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => call('open', { url: `http://site${n}.example:${port}/slow${n}` })));
    const took = Date.now() - started;
    console.log(`     six pages in ${(took / 1000).toFixed(1)} s`);
    pages.forEach((p, i) => assert.match(p.text, new RegExp(`Slow page ${i + 1}`)));
    assert.ok(took < 10_000, `took ${Math.round(took / 1000)} s`);
  });
} finally {
  await client.close().catch(() => {});
  await app.stop();
  site.closeAllConnections();
  site.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);

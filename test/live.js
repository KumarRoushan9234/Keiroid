// Live checks that need the internet: search engine redirects and shields. Start the browser first, then: npm run live.
// @ts-nocheck: a quick live script, not part of the typed app.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import http from 'node:http';
if (!process.env.KEIRO_DATA_DIR) throw new Error('Set KEIRO_DATA_DIR to the test browser profile, so this never drives your own browser.');
const repo = process.cwd();
const client = new Client({ name: 'keiro-live', version: '1.0.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [`${repo}/bin/keiro-mcp.js`], env: { ...process.env } }));
const tool = async (name, args) => { const r = await client.callTool({ name, arguments: args }); return { text: r.content.map((c) => c.text ?? '').join('\n'), error: r.isError }; };
const tabOf = (text) => Number(/tab[^0-9]*(\d+)/i.exec(text)?.[1]);
const js = async (tab, code) => JSON.parse((await tool('run_js', { tab, code })).text);
const urlOf = (tab) => js(tab, 'return location.href');
const report = (name, ok, extra = '') => console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);

// Third-party cookie test: page on 127.0.0.1 loads an image from localhost (a different site).
const seen = [];
const third = http.createServer((req, res) => { seen.push(req.headers.cookie ?? ''); res.writeHead(200, { 'Set-Cookie': 'tp=1; Path=/; SameSite=None; Secure', 'Content-Type': 'image/gif' }).end(); });
await new Promise((r) => third.listen(0, '127.0.0.1', r));
const tp = third.address().port;
const page = http.createServer((req, res) => res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'fp=1; Path=/' }).end(
  `<title>fp</title><img src="http://localhost:${tp}/a.gif"><img src="http://localhost:${tp}/b.gif?x=${Date.now()}"><canvas id=c width=50 height=20></canvas>`));
await new Promise((r) => page.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${page.address().port}`;

let r = await tool('open', { url: 'https://example.com/?id=1&utm_source=news&fbclid=abc' });
let tab = tabOf(r.text);
report('tracking params removed', /^https:\/\/example\.com\/\?id=1$/.test(await urlOf(tab)), await urlOf(tab));
await tool('close', { tab });

r = await tool('open', { url: 'http://example.com/' });
tab = tabOf(r.text);
report('http upgraded to https', (await urlOf(tab)).startsWith('https://example.com'), await urlOf(tab));
await tool('close', { tab });

r = await tool('open', { url: 'keiroid://search?q=electron&e=github' });
tab = tabOf(r.text);
report('new tab chip redirects to the engine', (await urlOf(tab)).startsWith('https://github.com/search?q=electron'), await urlOf(tab));
await tool('close', { tab });

r = await tool('open', { url: `${base}/` });
tab = tabOf(r.text);
await tool('navigate', { tab, to: `${base}/again` });
await new Promise((res) => setTimeout(res, 800));
report('third-party cookie not sent back', seen.length >= 2 && seen.every((c) => !c.includes('tp=1')), JSON.stringify(seen));
const canvas = 'const c=document.createElement("canvas");c.width=50;c.height=20;c.getContext("2d").fillText("hi",2,12);return c.toDataURL()';
const [one, two] = [await js(tab, canvas), await js(tab, canvas)];
const cores = await js(tab, 'return navigator.hardwareConcurrency');
// Run with "Block fingerprinting" on: hardware hints are masked and canvas reads differ from the real pixels.
console.log(`INFO fingerprint shield: cores=${cores}, stable per site=${one === two}`);
await tool('close', { tab });
third.close(); page.close();
await client.close();

// Live checks for the coding tools: crawl, har, the Dev report and connect. Start the browser first
// (with KEIRO_CONNECT_HOME set to an empty test folder), then: node test/live-tools.js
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
const report = (name, ok, extra = '') => console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);

const article = `<html><head><title>Guide</title></head><body><nav>Menu</nav><main><h1>Guide</h1>${'<p>Plain words for reading over HTTP. </p>'.repeat(40)}</main></body></html>`;
const server = http.createServer((req, res) => {
  if (req.url === '/llms.txt') return res.writeHead(200, { 'Content-Type': 'text/plain' }).end('# Test site\n\nThis is the llms.txt for the test site, written for AI tools.');
  if (req.url === '/docs') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(article);
  if (req.url === '/app') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>app</title><div id="root"></div><script>console.error("boom from app"); fetch("/missing")</script>');
  res.writeHead(404).end('nope');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

let r = await tool('crawl', { url: `${base}/` });
report('crawl uses llms.txt at a site root', r.text.includes('llms.txt for the test site'), r.text.slice(0, 60).replace(/\n/g, ' '));
r = await tool('crawl', { url: `${base}/docs` });
report('crawl reads over HTTP without a tab', r.text.startsWith('Read over HTTP') && r.text.includes('# Guide') && !r.text.includes('Menu'));
r = await tool('crawl', { url: `${base}/app` });
report('crawl falls back to a tab for JS shells', !r.error && !r.text.startsWith('Read over HTTP'), r.text.slice(0, 60).replace(/\n/g, ' '));

r = await tool('open', { url: `${base}/app` });
const tab = tabOf(r.text);
await new Promise((res) => setTimeout(res, 800));
r = await tool('har', { tab });
if (r.error) console.log("har error:", r.text);
const har = JSON.parse(r.text);
const urls = har.log.entries.map((e) => `${e.response.status} ${new URL(e.request.url).pathname}`);
report('har lists the page and its failed request', har.log.version === '1.2' && urls.includes('200 /app') && urls.includes('404 /missing'), urls.join(', '));
await tool('close', { tab });
server.close();
await client.close();

// Real tasks on real sites, driven through Keiroid's MCP tools by a fixed script (no model), as if from New York, USA.
// Records a screenshot after every step, how long it took and how much the tools returned, then writes docs/demo/stats.json.
// One task needs a person (a password and a code): the script plays the person through the page and the real Done button.
//
//   npm run dist:dir && node scripts/demo/run.mjs [task ids]
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const exe = process.env.KEIRO_E2E_EXE ?? path.join(root, 'dist', 'win-unpacked', 'Keiroid.exe');
const outDir = path.join(root, 'docs', 'demo');
const only = process.argv.slice(2);
const NEW_YORK = { latitude: 40.7128, longitude: -74.006, timezone: 'America/New_York', locale: 'en-US' };
const approxTokens = (chars) => Math.round(chars / 4);
// What a model would be billed for the same calls: every call re-sends the tool list (the everyday set, about 2,950 tokens) and everything returned so far.
const TOOL_LIST_TOKENS = 2953, TASK_TOKENS = 100, PRICE = { input: 2, output: 10 }; // dollars per million tokens, Sonnet 5.5 list price, no caching
function cost(calls, returnedTokens) {
  const perCall = returnedTokens / Math.max(calls, 1) + 40;
  let input = 0, held = 0;
  for (let i = 0; i <= calls; i++) { input += TOOL_LIST_TOKENS + TASK_TOKENS + held; held += perCall; }
  const output = calls * 40 + 30;
  return { inputTokens: Math.round(input), outputTokens: output, dollars: Math.round((input * PRICE.input + output * PRICE.output) / 1e4) / 100 };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- a bank-like site that needs a person: username, password, then a code ----------
const PASSWORD = 'correct-horse', CODE = '482913';
const STYLE = '<meta name="viewport" content="width=device-width"><style>body{font:18px system-ui,sans-serif;margin:0;background:#eef2f7;color:#14202e}main{max-width:460px;margin:70px auto;background:#fff;padding:36px;border-radius:14px;box-shadow:0 8px 30px #0001}h1{margin:0 0 22px;font-size:28px}label{display:block;margin:14px 0}input{display:block;width:100%;box-sizing:border-box;margin-top:6px;padding:11px;font-size:18px;border:1px solid #b8c4d4;border-radius:8px}button{margin-top:18px;padding:12px 22px;font-size:18px;border:0;border-radius:8px;background:#1d4ed8;color:#fff}td{padding:10px 24px 10px 0;font-size:20px}</style>';
const page = (title, body) => `<!doctype html><title>${title}</title>${STYLE}<main>${body}</main>`;
const bank = http.createServer((req, res) => {
  const send = (html, headers = {}) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...headers }).end(html);
  const signedIn = /bank=ok/.test(req.headers.cookie ?? '');
  if (req.method === 'POST') {
    let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
      const f = Object.fromEntries(new URLSearchParams(body));
      if (req.url === '/login') return f.password === PASSWORD ? send(page('Code', '<h1>Enter the code from your phone</h1><form method="post" action="/code"><input name="code" autocomplete="off" aria-label="Code"><button>Verify</button></form>')) : send(page('Login', '<p>Wrong password.</p>'));
      if (req.url === '/code') return f.code === CODE ? send('<title>Accounts</title><meta http-equiv="refresh" content="0;url=/accounts">', { 'Set-Cookie': 'bank=ok; Path=/' }) : send(page('Code', '<p>Wrong code.</p>'));
      send('no');
    });
    return;
  }
  if (req.url === '/accounts') return signedIn ? send(page('Accounts', '<h1>Accounts</h1><table><tr><td>Checking</td><td>$2,418.07</td></tr><tr><td>Savings</td><td>$11,900.00</td></tr></table>')) : send('<title>Login</title><meta http-equiv="refresh" content="0;url=/">');
  send(page('Northside Bank', '<h1>Northside Bank</h1><form method="post" action="/login"><label>Username <input name="username"></label><label>Password <input name="password" type="password"></label><button>Sign in</button></form>'));
});
await new Promise((r) => bank.listen(0, '127.0.0.1', () => r(undefined)));
const bankUrl = `http://127.0.0.1:${/** @type {net.AddressInfo} */ (bank.address()).port}`;

// ---------- the browser, on throwaway folders ----------
const cdpPort = await new Promise((r) => { const s = net.createServer().listen(0, () => { const p = /** @type {net.AddressInfo} */ (s.address()).port; s.close(() => r(p)); }); });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-demo-'));
for (const d of ['data', 'profiles', 'connect', 'downloads']) fs.mkdirSync(path.join(dir, d));
fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ setupDone: true, agentsEnabled: true, agentControl: 'full', agentLiberal: true, agentLaunch: 'tray', cdpPort, autoUpdate: false }));
const client = new Client({ name: 'keiroid-demo', version: '1.0.0' });
await client.connect(new StdioClientTransport({
  command: exe, args: [path.join(path.dirname(exe), 'resources', 'app.asar', 'bin', 'keiroid-mcp.js')],
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', KEIRO_DATA_DIR: path.join(dir, 'data'), KEIRO_PROFILES_ROOT: path.join(dir, 'profiles'), KEIRO_CONNECT_HOME: path.join(dir, 'connect'), KEIRO_DOWNLOADS_DIR: path.join(dir, 'downloads') },
}));

let current = null;
/** One tool call: its text, and the size of what came back. */
/** quiet: setup and recording, which are not the agent's work and don't count. */
async function call(name, args = {}, { quiet = false } = {}) {
  const started = Date.now();
  const r = /** @type {any} */ (await client.callTool({ name, arguments: args }));
  const text = r.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n');
  if (current && !quiet) { current.calls++; current.chars += text.length + JSON.stringify(args).length; current.toolMs += Date.now() - started; }
  if (process.env.DEMO_DEBUG && name === 'read') console.log(`--- ${name} ${JSON.stringify(args)}\n${text.slice(0, 2500)}`);
  if (r.isError) throw new Error(`${name}: ${text.slice(0, 300)}`);
  return { text, content: r.content };
}
const tabOf = (text) => Number(/^Tab (\d+)/m.exec(text)?.[1]);
const refOf = (text, pattern) => /^\[(e\d+)\]/.exec(text.split('\n').find((l) => pattern.test(l)) ?? '')?.[1];

await call('more', { tools: ['devtools'] }, { quiet: true });
/** A tab that browses as if from New York: time zone, place and language. */
async function newYorkTab() {
  const tab = tabOf((await call('open', { url: `${bankUrl}/blank` }, { quiet: true })).text);
  const cdp = (method, params) => call('devtools', { tab, action: 'cdp', method, params }, { quiet: true });
  await cdp('Emulation.setTimezoneOverride', { timezoneId: NEW_YORK.timezone });
  await cdp('Emulation.setGeolocationOverride', { latitude: NEW_YORK.latitude, longitude: NEW_YORK.longitude, accuracy: 50 });
  await cdp('Emulation.setLocaleOverride', { locale: NEW_YORK.locale });
  await cdp('Network.setExtraHTTPHeaders', { headers: { 'Accept-Language': 'en-US,en;q=0.9' } });
  return tab;
}

/** The person's side of a handoff: a page on the DevTools port, and the real Done button in the browser's own window. */
async function target(match) {
  const t = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()).find(match);
  if (!t) throw new Error('target not found');
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((ok, bad) => { ws.addEventListener('open', ok); ws.addEventListener('error', bad); });
  let id = 0; const waiting = new Map();
  ws.addEventListener('message', (m) => { const d = JSON.parse(String(m.data)); waiting.get(d.id)?.(d); waiting.delete(d.id); });
  const send = (method, params = {}) => new Promise((ok) => { const n = ++id; waiting.set(n, ok); ws.send(JSON.stringify({ id: n, method, params })); });
  return { send, eval: (expression) => send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }), close: () => ws.close() };
}

/** The browser window as a person sees it, over the DevTools port. */
async function windowShot() {
  const ui = await target((t) => t.url.endsWith('/src/ui/index.html'));
  const r = await ui.send('Page.captureScreenshot', { format: 'jpeg', quality: 70 });
  ui.close();
  return r.result?.data ? { data: r.result.data } : null;
}

// ---------- the tasks ----------
const TASKS = [
  {
    id: 'nyc-weather', title: 'Weather for New York City', human: false,
    async run(step) {
      const tab = await newYorkTab();
      await step('Open the National Weather Service forecast for Manhattan', () => call('navigate', { tab, to: 'https://forecast.weather.gov/MapClick.php?lat=40.7128&lon=-74.0060' }), tab);
      const page = await step('Read the forecast', () => call('read', { tab }), tab);
      const first = /\*\*([^*]+)\*\*\s+([^\n]+)/.exec(page.text);
      return { answer: first ? `${first[1]}: ${first[2].split('. ').slice(0, 2).join('. ')}` : '', tab };
    },
  },
  {
    id: 'nyc-population', title: 'A fact from a long article', human: false,
    async run(step) {
      const tab = await newYorkTab();
      await step('Open the New York City article on Wikipedia', () => call('navigate', { tab, to: 'https://en.wikipedia.org/wiki/New_York_City' }), tab);
      const page = await step('Ask the page for the passages about population', () => call('read', { tab, find: 'population of' }), tab);
      const number = /(\d{1,2}(?:,\d{3}){2,})/.exec(page.text)?.[1] ?? '';
      return { answer: number ? `${number} people` : '', tab };
    },
  },
  {
    id: 'bookstore', title: 'Find the cheapest well-rated book in a category', human: false,
    async run(step) {
      const tab = await newYorkTab();
      const home = await step('Open the bookstore', () => call('navigate', { tab, to: 'https://books.toscrape.com/' }), tab);
      const travel = refOf((await call('read', { tab, find: 'Travel' })).text, /link "Travel"/);
      await step('Open the Travel category', () => call('click', { tab, ref: travel }), tab);
      const list = await step('Read the whole category', () => call('read', { tab, mode: 'full', max_chars: 60_000 }), tab);
      // A book's title links to its own page three folders up; the price comes after it.
      const books = [...list.text.matchAll(/\[([^\]]+)\]\((?:\.\.\/){3}[^)]+\)[\s\S]{0,300}?£(\d+\.\d\d)/g)].map((m) => ({ title: m[1], price: Number(m[2]) }));
      const best = books.sort((a, b) => a.price - b.price)[0];
      return { answer: best ? `${best.title}, £${best.price.toFixed(2)}` : '', tab, note: home.text.length ? '' : '' };
    },
  },
  {
    id: 'bank-handoff', title: 'A sign-in that needs a person (password and a code)', human: true,
    async run(step) {
      const tab = await newYorkTab();
      const login = await step('Open the bank sign-in page', () => call('navigate', { tab, to: bankUrl }), tab);
      const read = (await call('read', { tab })).text;
      await step('Type the username (allowed)', () => call('type', { tab, ref: refOf(read, /Username|username/), text: 'ada' }), tab);
      const refused = await step('Try the password field: refused, it is protected', () => call('type', { tab, ref: refOf(read, /password/i), text: 'anything' }).catch((e) => ({ text: String(e.message) })), tab);
      if (!/protected/i.test(refused.text)) throw new Error('the password field should be refused');
      // The agent asks for a person, and the person signs in.
      const waiting = call('handoff', { tab, task: 'Sign in to Northside Bank: password, then the code from your phone', background: true });
      const handoffId = /handoff (\w+)/.exec((await waiting).text)?.[1];
      await step('Ask the person to sign in: the browser shows the tab and waits', async () => ({ text: `handoff ${handoffId}` }), tab, { ui: true });
      const page = await target((t) => t.type === 'page' && t.url.startsWith(bankUrl));
      await page.eval(`document.querySelector('[name=password]').value = ${JSON.stringify(PASSWORD)}; document.querySelector('form').submit()`);
      await wait(1500);
      await page.eval(`document.querySelector('[name=code]').value = ${JSON.stringify(CODE)}; document.querySelector('form').submit()`);
      await wait(2500);
      page.close();
      const ui = await target((t) => t.url.endsWith('/src/ui/index.html'));
      await ui.eval(`document.querySelector('.btn.primary.go')?.click()`);
      ui.close();
      const done = await step('The person clicks Done; the agent carries on', () => call('wait', { tab, handoff: handoffId, timeout_ms: 15_000 }), tab);
      const accounts = await step('Read the accounts', () => call('read', { tab, mode: 'full' }), tab);
      return { answer: /Checking[\s\S]*?(\$[\d,.]+)/.exec(accounts.text)?.[0]?.replace(/\s+/g, ' ') ?? '', tab, note: done.text.slice(0, 80), login: login.text.length };
    },
  },
];

fs.mkdirSync(outDir, { recursive: true });
const results = [];
for (const task of TASKS.filter((t) => !only.length || only.includes(t.id))) {
  const frames = path.join(outDir, task.id);
  fs.rmSync(frames, { recursive: true, force: true });
  fs.mkdirSync(frames, { recursive: true });
  current = { calls: 0, chars: 0, toolMs: 0 };
  const captions = [];
  const started = Date.now();
  /** Runs one step, then takes a picture of the tab. */
  const step = async (caption, fn, tab, opts = {}) => {
    const result = await fn();
    await wait(opts.ui ? 900 : 400);
    // The window of the browser itself (the bar that asks a person for help), or the tab.
    const image = opts.ui ? await windowShot() : (await call('screenshot', { tab, scale: 0.7 }, { quiet: true }).catch(() => null))?.content.find((c) => c.type === 'image');
    if (image) {
      const n = String(captions.length + 1).padStart(2, '0');
      fs.writeFileSync(path.join(frames, `${n}.jpg`), Buffer.from(image.data, 'base64'));
      captions.push(caption);
    }
    return result;
  };
  let outcome = { answer: '', tab: 0 }, error = '';
  try { outcome = await task.run(step); } catch (e) { error = String(e.message ?? e).slice(0, 300); }
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  const tokens = approxTokens(current.chars);
  const row = { id: task.id, title: task.title, human: task.human, ok: !error && Boolean(outcome.answer), answer: outcome.answer, error, steps: captions.length, toolCalls: current.calls, seconds, returnedTokens: tokens, ...cost(current.calls, tokens), captions };
  results.push(row);
  fs.writeFileSync(path.join(frames, 'captions.json'), JSON.stringify(captions));
  console.log(`${row.ok ? 'ok  ' : 'FAIL'} ${task.id.padEnd(16)} ${String(row.toolCalls).padStart(3)} calls ${String(tokens).padStart(6)} tokens ${seconds}s  ${row.answer}${error ? `  ${error}` : ''}`);
  if (outcome.tab) await call('close', { tab: outcome.tab }, { quiet: true }).catch(() => {});
}
fs.writeFileSync(path.join(outDir, 'stats.json'), JSON.stringify({ at: new Date().toISOString().slice(0, 10), location: 'New York, USA', results }, null, 2));
await client.close().catch(() => {});
bank.close();
process.exit(0);

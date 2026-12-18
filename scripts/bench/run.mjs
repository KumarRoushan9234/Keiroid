// Benchmark: the same tasks, the same model and the same prompt through Keiroid and Playwright MCP.
//   npm run bench -- --dry                    what each tool returns on first contact with each page (no model, free)
//   npm run bench -- --model claude-sonnet-5-5 --servers keiroid,playwright --runs 1
// Needs for a real run: Claude credentials (ANTHROPIC_API_KEY, or `ant auth login`), a built Keiroid (dist/win-unpacked),
// and Edge or Chrome for Playwright. It uses throwaway data folders and never touches your own Keiroid profile.
import Anthropic from '@anthropic-ai/sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS, startSite } from './site.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const argv = process.argv.slice(2);
const flag = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i < 0 ? fallback : argv[i + 1] ?? true; };
const DRY = argv.includes('--dry');
const MODEL = String(flag('model', 'claude-sonnet-5-5'));
const SERVERS = String(flag('servers', 'keiroid,playwright')).split(',');
const RUNS = Number(flag('runs', 1));
const MAX_STEPS = Number(flag('max-steps', 25));
const ONLY = flag('tasks', '') ? String(flag('tasks', '')).split(',') : TASKS.map((t) => t.id);
const SYSTEM = 'You control a web browser through tools. Do the task you are given, then reply with one short sentence saying what you did or found. Stop as soon as the task is done.';

/** The browser tool servers, each started fresh in its own throwaway folder. */
const SERVER_SPECS = {
  keiroid() {
    const exe = process.env.KEIRO_E2E_EXE ?? path.join(root, 'dist', 'win-unpacked', 'Keiroid.exe');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-bench-'));
    for (const d of ['data', 'profiles', 'connect', 'downloads']) fs.mkdirSync(path.join(dir, d));
    fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ agentsEnabled: true, agentControl: 'ask', agentLiberal: true, agentLaunch: 'tray' }));
    return {
      open: 'open',
      transport: new StdioClientTransport({
        command: exe, args: [path.join(path.dirname(exe), 'resources', 'app.asar', 'bin', 'keiroid-mcp.js')],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', KEIRO_DATA_DIR: path.join(dir, 'data'), KEIRO_PROFILES_ROOT: path.join(dir, 'profiles'), KEIRO_CONNECT_HOME: path.join(dir, 'connect'), KEIRO_DOWNLOADS_DIR: path.join(dir, 'downloads') },
      }),
    };
  },
  playwright() {
    const browser = process.env.BENCH_PLAYWRIGHT_BROWSER ?? 'msedge';
    return { open: 'browser_navigate', read: 'browser_snapshot', transport: new StdioClientTransport({ command: process.platform === 'win32' ? 'npx.cmd' : 'npx', args: ['-y', '@playwright/mcp@latest', '--headless', '--isolated', '--browser', browser], env: /** @type {any} */ (process.env) }) };
  },
};

const textOf = (result) => (result.content ?? []).map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');
const approxTokens = (chars) => Math.round(chars / 4);

async function connect(name) {
  const spec = SERVER_SPECS[name]();
  const client = new Client({ name: 'keiroid-bench', version: '1.0.0' });
  await client.connect(spec.transport);
  const { tools } = await client.listTools();
  return { client, open: spec.open, read: spec.read, tools };
}

async function dry(site) {
  const rows = [];
  for (const name of SERVERS) {
    const { client, open, read, tools } = await connect(name);
    const toolChars = tools.reduce((n, t) => n + (t.description?.length ?? 0) + JSON.stringify(t.inputSchema).length, 0);
    const sizes = {};
    for (const task of TASKS.filter((t) => ONLY.includes(t.id))) {
      const result = /** @type {any} */ (await client.callTool({ name: open, arguments: { url: site.base + task.path } }));
      // Where opening a page doesn't return it (Playwright), the snapshot that follows is part of first contact.
      const snapshot = read ? /** @type {any} */ (await client.callTool({ name: read, arguments: {} })) : null;
      sizes[task.id] = textOf(result).length + (snapshot ? textOf(snapshot).length : 0);
    }
    rows.push({ server: name, tools: tools.length, toolDefinitionTokens: approxTokens(toolChars), firstContactTokens: Object.fromEntries(Object.entries(sizes).map(([k, v]) => [k, approxTokens(v)])) });
    await client.close().catch(() => {});
  }
  return rows;
}

async function runTask(anthropic, name, task, site) {
  Object.assign(site.state, { order: null, cart: [], resolved: [] });
  const { client, tools } = await connect(name);
  const defs = tools.map((t) => ({ name: t.name, description: t.description ?? '', input_schema: t.inputSchema }));
  const messages = [{ role: 'user', content: task.prompt(site.base) }];
  const started = Date.now();
  let inputTokens = 0, outputTokens = 0, calls = 0, answer = '', error = '';
  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const response = await anthropic.messages.create({ model: MODEL, max_tokens: 4096, system: SYSTEM, tools: defs, messages });
      inputTokens += response.usage.input_tokens + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0);
      outputTokens += response.usage.output_tokens;
      messages.push({ role: 'assistant', content: response.content });
      const uses = response.content.filter((b) => b.type === 'tool_use');
      if (!uses.length) { answer = response.content.filter((b) => b.type === 'text').map((b) => b.text).join(' '); break; }
      const results = [];
      for (const use of uses) {
        calls++;
        const out = /** @type {any} */ (await client.callTool({ name: use.name, arguments: use.input }).catch((e) => ({ isError: true, content: [{ type: 'text', text: String(e.message) }] })));
        results.push({ type: 'tool_result', tool_use_id: use.id, is_error: Boolean(out.isError), content: (out.content ?? []).map((c) => (c.type === 'image' ? { type: 'image', source: { type: 'base64', media_type: c.mimeType, data: c.data } } : { type: 'text', text: c.type === 'text' ? c.text : `[${c.type}]` })) });
      }
      messages.push({ role: 'user', content: results });
    }
  } catch (e) {
    error = String(e.message ?? e).slice(0, 200);
  }
  await client.close().catch(() => {});
  return { server: name, task: task.id, ok: !error && task.ok(site.state, answer), calls, inputTokens, outputTokens, seconds: Math.round((Date.now() - started) / 100) / 10, error };
}

const site = await startSite();
try {
  if (DRY) {
    const rows = await dry(site);
    console.log('\nTokens (about 4 characters each) a model reads before and when it first opens each page:\n');
    console.table(rows.map((r) => ({ server: r.server, tools: r.tools, 'tool definitions': r.toolDefinitionTokens, ...r.firstContactTokens })));
  } else {
    const anthropic = new Anthropic();
    const results = [];
    for (const name of SERVERS) for (const task of TASKS.filter((t) => ONLY.includes(t.id))) for (let i = 0; i < RUNS; i++) {
      const r = await runTask(anthropic, name, task, site);
      results.push(r);
      console.log(`${r.server.padEnd(10)} ${r.task.padEnd(10)} ${r.ok ? 'ok  ' : 'FAIL'} calls ${String(r.calls).padStart(2)}  in ${String(r.inputTokens).padStart(7)}  out ${String(r.outputTokens).padStart(5)}  ${r.seconds}s ${r.error}`);
    }
    const summary = SERVERS.map((s) => {
      const rs = results.filter((r) => r.server === s);
      const sum = (k) => rs.reduce((n, r) => n + r[k], 0);
      return { server: s, success: `${rs.filter((r) => r.ok).length}/${rs.length}`, calls: sum('calls'), 'input tokens': sum('inputTokens'), 'output tokens': sum('outputTokens'), seconds: Math.round(sum('seconds')) };
    });
    console.log(`\nModel ${MODEL}, ${RUNS} run(s) per task\n`);
    console.table(summary);
    const out = path.join(root, 'test-results', `bench-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({ model: MODEL, runs: RUNS, results, summary }, null, 2));
    console.log(`Saved ${out}`);
  }
} finally {
  site.close();
}
process.exit(0);

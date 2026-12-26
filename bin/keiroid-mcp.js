#!/usr/bin/env node
// stdio bridge to Keiroid's agent server, for MCP apps that launch a command (Claude Code, Claude Desktop, Cursor).
// It finds the running browser through agent.json in the browser's data folder, so no token goes into any app config.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ElicitRequestSchema, ListToolsRequestSchema, ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { INSTRUCTIONS } from '../src/shared/agent-rules.js';
import { NAME, SERVER } from '../src/shared/brand.js';
import { runCommand } from './terminal.js';

const NOT_RUNNING = `${NAME} is not running, or its agent server is off. Open ${NAME} and try again.`;
const LEGACY_FOLDERS = ['Keiro', 'Wayline', 'Keiro Browser'];

function dataDir() {
  if (process.env.KEIRO_DATA_DIR) return process.env.KEIRO_DATA_DIR;
  const root = process.platform === 'win32' ? process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming')
    : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support') : process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config');
  // The browser moves an old folder on its first start under the new name; until then, use whichever exists.
  return [NAME, ...LEGACY_FOLDERS].map((n) => path.join(root, n)).find((p) => fs.existsSync(p)) ?? path.join(root, NAME);
}

/** @returns {{ url: string, token: string } | null} */
function discover() {
  try {
    const { url, token } = JSON.parse(fs.readFileSync(path.join(dataDir(), 'agent.json'), 'utf8'));
    if (typeof url !== 'string' || typeof token !== 'string') return null;
    // Only talk to Keiroid's own loopback endpoint, so a tampered discovery file can't point the token at another host.
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) || parsed.pathname !== '/mcp') return null;
    return { url, token };
  } catch {
    return null;
  }
}

const server = new Server({ name: SERVER, version: '0.1.0' }, { capabilities: { tools: { listChanged: true } }, instructions: INSTRUCTIONS });

/** @type {Client | null} */
let browser = null;

const LAUNCH_WAIT_MS = 30_000;
const QUESTION_MS = 120_000;
/** Given on the command line: one tool call instead of a server (see terminal.js). */
const words = process.argv.slice(2);
let launched = false;

/**
 * Start Keiroid when an agent needs it, the way a coding app expects a tool to "just work". Keiroid decides from the user's
 * agentLaunch setting whether the window shows or it stays in the tray. Installed builds run this
 * bridge as Keiroid.exe with ELECTRON_RUN_AS_NODE, so the same exe starts the browser; in a checkout, Electron does.
 * KEIRO_NO_LAUNCH=1 (or the old WAYLINE_NO_LAUNCH=1) turns this off.
 */
async function launch() {
  if (launched || process.env.KEIRO_NO_LAUNCH === '1' || process.env.WAYLINE_NO_LAUNCH === '1') return false;
  launched = true;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  let command = process.execPath;
  let args = ['--agent-launch'];
  if (!process.env.ELECTRON_RUN_AS_NODE) {
    const { createRequire } = await import('node:module');
    command = /** @type {string} */ (createRequire(import.meta.url)('electron'));
    args = [path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), '--agent-launch'];
  }
  spawn(command, args, { env, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  return true;
}

/** @param {{ url: string, token: string }} found */
async function tryConnect(found) {
  const caller = server.getClientVersion();
  // An app that can show questions in its chat gets the ones Keiroid asks, if the user wants that.
  const elicitation = server.getClientCapabilities()?.elicitation;
  const client = new Client({ name: words.length ? 'Terminal' : caller?.name ?? 'keiroid-mcp', version: caller?.version ?? '0.1.0' }, { capabilities: elicitation ? { elicitation: {} } : {} });
  if (elicitation) client.setRequestHandler(ElicitRequestSchema, (request, { signal }) => server.elicitInput(/** @type {any} */ (request.params), { signal, timeout: QUESTION_MS }));
  const transport = new StreamableHTTPClientTransport(new URL(found.url), {
    requestInit: { headers: { Authorization: `Bearer ${found.token}` } },
  });
  await client.connect(transport);
  return client;
}

/** Connect on first use, and again after the browser restarts. Starts Keiroid in the background if it isn't running. */
async function connect() {
  if (browser) return browser;
  let client = null;
  const found = discover();
  if (found) client = await tryConnect(found).catch(() => null);
  if (!client && (await launch())) {
    const until = Date.now() + LAUNCH_WAIT_MS;
    while (!client && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 500));
      const now = discover();
      if (now) client = await tryConnect(now).catch(() => null);
    }
  }
  if (!client) throw new Error(NOT_RUNNING);
  // `more` switches tools on in the browser: tell the app that is listing them.
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => server.sendToolListChanged().catch(() => {}));
  client.onclose = () => {
    browser = null;
  };
  browser = client;
  return client;
}

/** Forget a dead connection so the next call reconnects. */
async function reset() {
  if (!browser) return;
  await browser.close().catch(() => {});
  browser = null;
}

/** Read-only calls can safely be retried after a reconnect (the browser may have restarted). @template T @param {(client: Client) => Promise<T>} fn */
async function withBrowser(fn) {
  try {
    return await fn(await connect());
  } catch (error) {
    if (!browser) throw error;
    await reset();
    return fn(await connect());
  }
}

server.setRequestHandler(ListToolsRequestSchema, async () => withBrowser((c) => c.listTools()));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    // A tool call is never retried automatically: a click, submit or act step that ran but lost its answer must not run twice.
    // Only the connection is (re)established; if the call itself fails, the error goes back to the client.
    const client = await connect();
    try {
      return await client.callTool(request.params);
    } catch (error) {
      await reset();
      throw error;
    }
  } catch (error) {
    return { content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], isError: true };
  }
});

if (words.length) process.exit(await runCommand(words, connect));
await server.connect(new StdioServerTransport());

// The app closed us: end the session in Keiroid, or it stays listed there as connected.
let leaving = false;
async function leave() {
  if (leaving) return;
  leaving = true;
  await Promise.race([
    /** @type {StreamableHTTPClientTransport | undefined} */ (browser?.transport)?.terminateSession().catch(() => {}),
    new Promise((r) => setTimeout(r, 1500)),
  ]);
  process.exit(0);
}
process.stdin.on('end', leave);
process.stdin.on('close', leave);

// The agent server: MCP over HTTP on 127.0.0.1 for Claude Code, Claude Desktop, Cursor and any MCP client.
// Agents work in their own tabs (agent profile). Your tabs are off limits unless you share one, and then each action asks you.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { z } from 'zod';
import { isLocalDev, toUrl } from '../shared/address.js';
import { SERVER } from '../shared/brand.js';
import { CDP_RESULT_LIMIT, INSTRUCTIONS, agentName, cdpRefusal, formatRead, humanCheck, parseKey, requestAllowed } from '../shared/agent-rules.js';
import * as cdp from './cdp.js';
import { crawl } from './crawl.js';
import * as keiro from './keiro.js';
import * as lake from './lake.js';
import { asContext, pageCall, readPage } from './reader.js';

const MAX_BODY_BYTES = 1_000_000;
const APPROVAL_TIMEOUT_MS = 120_000;
const LOAD_TIMEOUT_MS = 30_000;
const HANDOFF_TIMEOUT_MS = 180_000;
// Many Cloudflare checks pass by themselves within a few seconds; only hand over the ones that don't.
const CHECK_SETTLE_MS = 6000;
const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));
const LOG_LIMIT = 300;

/**
 * @typedef {object} LogEntry
 * @property {number} at
 * @property {string} agent
 * @property {string} tool
 * @property {string} detail
 * @property {'ok' | 'denied' | 'error'} result
 */

/** @param {string} text */
const text = (text) => ({ content: [{ type: /** @type {const} */ ('text'), text }] });
/** @param {string} message */
const fail = (message) => ({ content: [{ type: /** @type {const} */ ('text'), text: message }], isError: true });

class Refused extends Error {}

/**
 * What main lets agents do to the browser itself.
 * @typedef {object} BrowserControl
 * @property {() => object} status          Window, tabs, memory, mode.
 * @property {(visible: boolean) => void} setVisible  Show the window, or keep running invisibly (pages still render).
 * @property {(changes: Record<string, unknown>) => object} setSettings  Returns the settings after the change.
 * @property {() => import('../shared/stats.js').Stats} stats
 * @property {(query: string) => { title: string, url: string }[]} history
 * @property {() => { name: string, url: string, state: string, file: string }[]} downloads
 * @property {(tabId: number, message: string) => void} attention  Bring the window up on this tab and tell the user why.
 */

/** Settings agents may never change: their own permissions and ports. */
const LOCKED_SETTINGS = new Set(['agentControl', 'agentsEnabled', 'agentPort', 'askBeforeActing', 'cdpPort', 'setupDone']);

/** Agents may only load web pages and Keiro pages: never file://, so a page can't talk an agent into reading local files. @param {string} input */
function agentUrl(input) {
  const url = toUrl(input);
  if (!/^(https?|keiro):/.test(url)) throw new Refused('Agents can only open http(s) pages.');
  return url;
}

/** @param {Electron.WebContents} wc @param {number} timeout */
function settled(wc, timeout = LOAD_TIMEOUT_MS) {
  return new Promise((resolve) => {
    setTimeout(() => {
      if (!wc.isLoading()) return resolve(undefined);
      const done = () => {
        clearTimeout(timer);
        resolve(undefined);
      };
      const timer = setTimeout(() => {
        wc.off('did-stop-loading', done);
        resolve(undefined);
      }, timeout);
      wc.once('did-stop-loading', done);
    }, 350);
  });
}

export class Agents extends EventEmitter {
  /**
   * @param {{ tabs: import('./tabs.js').Tabs, store: import('./store.js').Store, shields: import('./shields.js').Shields, dir: string, control?: BrowserControl }} deps
   */
  constructor({ tabs, store, shields, dir, control }) {
    super();
    /** Window, settings and usage hooks from main, for the browser tools. */
    this.control = control;
    this.tabs = tabs;
    this.store = store;
    this.shields = shields;
    this.discoveryFile = path.join(dir, 'agent.json');
    this.token = '';
    this.port = 0;
    this.paused = false;
    /** @type {http.Server | null} */
    this.server = null;
    /** @type {Map<string, { transport: StreamableHTTPServerTransport, mcp: McpServer }>} */
    this.sessions = new Map();
    /** @type {LogEntry[]} */
    this.log = [];
    /** approve: Allow / Deny. handoff: the user does something in the tab, then Done. @type {Map<string, { id: string, tabId: number, agent: string, action: string, kind: 'approve' | 'handoff', resolve: (allowed: boolean) => void }>} */
    this.pending = new Map();
  }

  get url() {
    return this.port ? `http://127.0.0.1:${this.port}/mcp` : '';
  }

  connectedAgents() {
    return [...new Set([...this.sessions.values()].map((s) => agentName(s.mcp.server.getClientVersion()?.name)))];
  }

  async start() {
    if (this.server) return;
    this.token = this.loadToken();
    this.port = this.store.settings.agentPort;
    const server = http.createServer((req, res) => void this.handle(req, res));
    /** @param {number} port */
    const listen = (port) => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => resolve(undefined));
    });
    // Another profile may hold the usual port: take any free one. The bridge finds it through the discovery file.
    await listen(this.port).catch((/** @type {NodeJS.ErrnoException} */ error) => {
      if (error.code !== 'EADDRINUSE') throw error;
      return listen(0);
    });
    const address = server.address();
    if (address && typeof address === 'object') this.port = address.port;
    this.server = server;
    fs.writeFileSync(this.discoveryFile, JSON.stringify({ url: this.url, token: this.token }), { mode: 0o600 });
    this.changed();
  }

  async stop() {
    for (const { transport } of this.sessions.values()) await transport.close();
    this.sessions.clear();
    this.denyAll();
    await new Promise((resolve) => (this.server ? this.server.close(() => resolve(undefined)) : resolve(undefined)));
    this.server = null;
    this.port = 0;
    fs.rmSync(this.discoveryFile, { force: true });
    this.changed();
  }

  /** The token survives restarts so MCP client configs keep working. */
  loadToken() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.discoveryFile, 'utf8')).token;
      if (typeof saved === 'string' && /^[a-f0-9]{64}$/.test(saved)) return saved;
    } catch {
      // first run, or the file was removed: make a new token
    }
    return crypto.randomBytes(32).toString('hex');
  }

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res */
  async handle(req, res) {
    const headers = { host: req.headers.host, origin: req.headers.origin, authorization: req.headers.authorization };
    if (!requestAllowed(headers, this.port, this.token)) return void res.writeHead(403).end();
    if (new URL(req.url ?? '/', 'http://x').pathname !== '/mcp') return void res.writeHead(404).end();
    try {
      const body = req.method === 'POST' ? await this.readBody(req) : undefined;
      const sessionId = req.headers['mcp-session-id'];
      let entry = typeof sessionId === 'string' ? this.sessions.get(sessionId) : undefined;
      if (!entry) {
        if (req.method !== 'POST' || !isInitializeRequest(body)) {
          res.writeHead(sessionId ? 404 : 400, { 'Content-Type': 'application/json' });
          return void res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Session not found: initialize again' }, id: null }));
        }
        const mcp = this.buildServer();
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => crypto.randomUUID(),
          onsessioninitialized: (id) => {
            this.sessions.set(id, { transport, mcp });
            this.changed();
          },
        });
        transport.onclose = () => {
          if (transport.sessionId) this.sessions.delete(transport.sessionId);
          this.changed();
        };
        await mcp.connect(transport);
        entry = { transport, mcp };
      }
      await entry.transport.handleRequest(req, res, body);
    } catch (error) {
      console.error('Agent request failed:', error);
      if (!res.headersSent) res.writeHead(400).end();
    }
  }

  /** @param {http.IncomingMessage} req */
  readBody(req) {
    return new Promise((resolve, reject) => {
      /** @type {Buffer[]} */
      const chunks = [];
      let size = 0;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          reject(new Error('Request too large'));
          req.destroy();
        } else chunks.push(chunk);
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (error) {
          reject(error);
        }
      });
      req.on('error', reject);
    });
  }

  // ---------- permissions ----------

  /** Full control: agents may use the user's tabs (never private tabs or Settings) without asking. */
  get full() {
    return this.store.settings.agentControl !== 'ask';
  }

  /** @param {import('./tabs.js').Tab} tab */
  reachable(tab) {
    if (tab.owner === 'agent' || tab.shared) return true;
    return this.full && tab.owner === 'user' && !tab.private && !tab.internal;
  }

  /** @param {number} tabId */
  async usableTab(tabId) {
    const tab = this.tabs.get(tabId);
    if (!tab || !this.reachable(tab)) throw new Refused(`No tab ${tabId} you can use. Call tabs to list yours, or open one.`);
    tab.lastUsed = Date.now();
    if (tab.owner === 'agent') this.tabs.raise(tab);
    if (tab.sleeping) await this.tabs.wake(tab);
    return tab;
  }

  /**
   * Ask the user before acting on a tab they shared. Agent tabs need no approval.
   * @param {import('./tabs.js').Tab} tab @param {string} agent @param {string} action
   */
  async approve(tab, agent, action) {
    if (tab.owner === 'agent' || this.full || !this.store.settings.askBeforeActing) return;
    const id = crypto.randomUUID();
    const allowed = await new Promise((resolve) => {
      const timer = setTimeout(() => this.answer(id, false), APPROVAL_TIMEOUT_MS);
      this.pending.set(id, {
        id, tabId: tab.id, agent, action, kind: 'approve',
        resolve: (/** @type {boolean} */ ok) => {
          clearTimeout(timer);
          resolve(ok);
        },
      });
      this.tabs.activate(tab.id);
      this.changed();
    });
    if (!allowed) throw new Refused('The user said no to this action.');
  }

  /**
   * Hand a tab to the user for something only a person should do. Resolves true when they click Done (or `cleared`
   * reports the job done by itself), false if they cancel, agents are stopped, or it times out.
   * @param {import('./tabs.js').Tab} tab @param {string} agent @param {string} action @param {() => Promise<boolean>} [cleared]
   */
  handoff(tab, agent, action, cleared) {
    const id = crypto.randomUUID();
    return new Promise((resolve) => {
      /** @type {NodeJS.Timeout | undefined} */
      let poll;
      const timer = setTimeout(() => this.answer(id, false), HANDOFF_TIMEOUT_MS);
      this.pending.set(id, { id, tabId: tab.id, agent, action, kind: 'handoff', resolve: (ok) => { clearTimeout(timer); clearInterval(poll); resolve(ok); } });
      if (cleared) poll = setInterval(() => void cleared().then((done) => done && this.answer(id, true), () => {}), 1000);
      if (this.control) this.control.attention(tab.id, `${agent} needs you: ${action}`);
      else this.tabs.activate(tab.id);
      this.changed();
    });
  }

  /** The page as the human-check detector sees it. @param {import('./tabs.js').Tab} t */
  async pageCheck(t) {
    if (t.wc.isDestroyed()) return null;
    const frames = t.wc.mainFrame.framesInSubtree.map((f) => f.url);
    const length = await t.wc.executeJavaScriptInIsolatedWorld(1001, [{ code: 'document.body ? document.body.innerText.length : 0' }]).catch(() => 0);
    return humanCheck({ title: t.wc.getTitle(), url: t.wc.getURL(), frames, textLength: Number(length) || 0 });
  }

  /**
   * After a page loads: a blocking human check that doesn't pass by itself goes to the user, and the call waits.
   * @param {import('./tabs.js').Tab} t @param {string} agent @returns {Promise<string>} a note for the agent, or ''
   */
  async passCheck(t, agent) {
    let check = await this.pageCheck(t);
    if (check && !check.blocking) return `\nThis page has a ${check.provider} human check. If it stops you, call handoff.`;
    const until = Date.now() + CHECK_SETTLE_MS;
    while (check?.blocking && Date.now() < until) {
      await sleep(500);
      check = await this.pageCheck(t);
    }
    if (!check?.blocking) return '';
    const provider = check.provider;
    const done = await this.handoff(t, agent, `complete the ${provider} check`, async () => !(await this.pageCheck(t))?.blocking);
    await settled(t.wc);
    return done ? `\nA ${provider} human check came up; the user completed it.` : `\nA ${provider} human check is still waiting for the user. Call read later.`;
  }

  /** The user's answer from the agent bar. @param {string} id @param {boolean} allowed */
  answer(id, allowed) {
    const request = this.pending.get(id);
    if (!request) return;
    this.pending.delete(id);
    request.resolve(allowed);
    this.changed();
  }

  denyAll() {
    for (const id of [...this.pending.keys()]) this.answer(id, false);
  }

  /** Stop button: refuse every agent call until resumed. @param {boolean} paused */
  setPaused(paused) {
    this.paused = paused;
    if (paused) this.denyAll();
    this.changed();
  }

  changed() {
    this.emit('change');
  }

  /** @param {Omit<LogEntry, 'at'>} entry */
  record(entry) {
    this.log.push({ ...entry, at: Date.now() });
    if (this.log.length > LOG_LIMIT) this.log.splice(0, this.log.length - LOG_LIMIT);
    this.changed();
  }

  // ---------- tools ----------

  buildServer() {
    const mcp = new McpServer({ name: SERVER, version: '0.1.0' }, { instructions: INSTRUCTIONS });
    const who = () => agentName(mcp.server.getClientVersion()?.name);

    /**
     * Wrap a tool: pause check, activity bar, action log, errors as tool errors.
     * @template {Record<string, unknown>} A
     * @param {string} tool
     * @param {(args: A) => string} describe
     * @param {(args: A, agent: string) => Promise<any>} run
     */
    const guarded = (tool, describe, run) => async (/** @type {A} */ args) => {
      const agent = who();
      const detail = describe(args).slice(0, 200);
      if (this.paused) return fail('The user paused agents in Keiro. Ask them to resume.');
      const tabId = typeof args.tab === 'number' ? args.tab : undefined;
      const tab = tabId === undefined ? undefined : this.tabs.get(tabId);
      if (tab) {
        tab.activity = { agent, text: `${tool} ${detail}`.trim(), at: Date.now() };
        this.tabs.changed();
      }
      try {
        const result = await run(args, agent);
        this.record({ agent, tool, detail, result: 'ok' });
        return result;
      } catch (error) {
        const refused = error instanceof Refused || error instanceof keiro.KeiroError;
        this.record({ agent, tool, detail, result: refused ? 'denied' : 'error' });
        if (!refused) console.error(`Agent tool ${tool} failed:`, error);
        return fail(error instanceof Error ? error.message : String(error));
      }
    };

    const tab = z.number().int().describe('Tab id from open or tabs');
    const ref = z.string().regex(/^e\d+$/).describe('Control ref from read, like e12');

    mcp.registerTool('search', {
      description: 'Search the web with KeiroLabs. deep=true reads the top pages in full and ranks them by how well they answer (15-50 s).',
      inputSchema: { query: z.string().min(1).max(500), deep: z.boolean().optional() },
      annotations: { readOnlyHint: true, openWorldHint: true },
    }, guarded('search', (a) => a.query, async ({ query, deep }) => {
      const key = this.store.secret('keiroKey');
      const results = deep ? await keiro.deep(key, query) : await keiro.search(key, query);
      return text(results.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet.slice(0, 500)}`).join('\n') || 'No results.');
    }));

    mcp.registerTool('extract', {
      description: 'Get a page as clean markdown through KeiroLabs, without opening a tab.',
      inputSchema: { url: z.string().url() },
      annotations: { readOnlyHint: true, openWorldHint: true },
    }, guarded('extract', (a) => a.url, async ({ url }) => {
      const page = await keiro.extract(this.store.secret('keiroKey'), url);
      return text(formatRead({ title: page.title, url: page.url, markdown: page.content ?? '', elements: [], warnings: [], hiddenCount: 0 }));
    }));

    mcp.registerTool('crawl', {
      description: 'Read a page the cheap way: plain HTTP first (fast, no tab), the site’s llms.txt at a site root, then KeiroLabs extract or a browser tab only if the page needs JavaScript. Best for reading many pages.',
      inputSchema: { url: z.string().url(), max_chars: z.number().int().min(1000).max(200_000).optional() },
      annotations: { readOnlyHint: true, openWorldHint: true },
    }, guarded('crawl', (a) => a.url, async ({ url, max_chars }, agent) => {
      agentUrl(url);
      const fetched = await crawl(url).catch(() => null);
      if (fetched) {
        const note = fetched.via === 'llms.txt' ? 'From the site’s llms.txt.' : 'Read over HTTP without a browser: text hidden by stylesheets may be included.';
        return text(`${note}
${formatRead({ title: fetched.title, url: fetched.url, markdown: fetched.markdown, elements: [], warnings: [], hiddenCount: 0 }, max_chars)}`);
      }
      const key = this.store.secret('keiroKey');
      if (key) {
        const page = await keiro.extract(key, url);
        return text(`Read with KeiroLabs extract.
${formatRead({ title: page.title, url: page.url, markdown: page.content ?? '', elements: [], warnings: [], hiddenCount: 0 }, max_chars)}`);
      }
      const opened = this.tabs.create(agentUrl(url), { owner: 'agent', agent, activate: false });
      try {
        await settled(opened.wc);
        return text(`Needed a browser tab.
${formatRead(await readPage(opened.wc), max_chars)}`);
      } finally {
        this.tabs.close(opened.id);
      }
    }));

    mcp.registerTool('tabs', {
      description: 'List the tabs you can use: your agent tabs, tabs the user shared, and with full control every user tab. The active tab is marked *.',
      annotations: { readOnlyHint: true },
    }, guarded('tabs', () => '', async () => {
      const rows = [...this.tabs.all.values()].filter((t) => this.reachable(t));
      const kind = (/** @type {import('./tabs.js').Tab} */ t) => (t.owner === 'agent' ? 'agent ' : t.shared ? 'shared' : 'user  ');
      return text(rows.map((t) => `${t.id}${t.id === this.tabs.activeId ? '*' : ' '} ${kind(t)}  ${t.restore?.entries[t.restore.index]?.title ?? t.wc.getTitle()}  ${t.restore?.entries[t.restore.index]?.url ?? t.wc.getURL()}`).join('\n') || 'No tabs yet. Use open.');
    }));

    mcp.registerTool('open', {
      description: 'Open a URL (or search words) in a new agent tab and return the page as read would.',
      inputSchema: { url: z.string().min(1).max(4000), max_chars: z.number().int().min(1000).max(200_000).optional() },
    }, guarded('open', (a) => a.url, async ({ url, max_chars }, agent) => {
      const opened = this.tabs.create(agentUrl(url), { owner: 'agent', agent, activate: false });
      opened.activity = { agent, text: `open ${url}`, at: Date.now() };
      await settled(opened.wc);
      const note = await this.passCheck(opened, agent);
      return text(`Tab ${opened.id}${note}\n${formatRead(await readPage(opened.wc), max_chars)}`);
    }));

    mcp.registerTool('read', {
      description: 'Read a tab as a person sees it: clean markdown plus a list of controls with refs. Hidden text is removed and reported.',
      inputSchema: { tab, mode: z.enum(['auto', 'article', 'full']).optional(), max_chars: z.number().int().min(1000).max(200_000).optional() },
      annotations: { readOnlyHint: true },
    }, guarded('read', (a) => `tab ${a.tab}`, async ({ tab: id, mode, max_chars }) => {
      const t = await this.usableTab(id);
      return text(formatRead(await readPage(t.wc, mode), max_chars));
    }));

    mcp.registerTool('click', {
      description: 'Click a control with a real mouse click.',
      inputSchema: { tab, ref },
    }, guarded('click', (a) => a.ref, async ({ tab: id, ref: r }, agent) => {
      const t = await this.usableTab(id);
      const target = await pageCall(t.wc, 'target', r);
      if (!target) throw new Refused(`No control ${r} on this page. Call read again.`);
      await this.approve(t, agent, `click "${target.label}"`);
      await cdp.click(t.wc, target.x, target.y);
      await settled(t.wc);
      const note = target.covered ? ' (something was covering it; the click went to the top element)' : '';
      const check = await this.passCheck(t, agent);
      return text(`Clicked "${target.label}"${note}. Now: ${t.wc.getTitle()} ${t.wc.getURL()}${check}`);
    }));

    mcp.registerTool('type', {
      description: 'Replace the text in a field. submit=true presses Enter after.',
      inputSchema: { tab, ref, text: z.string().max(20_000), submit: z.boolean().optional() },
    }, guarded('type', (a) => a.ref, async ({ tab: id, ref: r, text: value, submit }, agent) => {
      const t = await this.usableTab(id);
      const focus = await pageCall(t.wc, 'focus', r);
      if (!focus) throw new Refused(`No control ${r} on this page. Call read again.`);
      if (focus.protected) throw new Refused(`"${focus.label}" is a protected field (password, card or code). Ask the user to fill it in.`);
      await this.approve(t, agent, `type into "${focus.label}"`);
      await cdp.insertText(t.wc, value);
      if (submit) await cdp.key(t.wc, parseKey('Enter'));
      await settled(t.wc);
      const check = submit ? await this.passCheck(t, agent) : '';
      return text(`Typed into "${focus.label}".${submit ? ` Now: ${t.wc.getTitle()} ${t.wc.getURL()}` : ''}${check}`);
    }));

    mcp.registerTool('choose', {
      description: 'Pick an option in a select control by its visible text.',
      inputSchema: { tab, ref, option: z.string().max(500) },
    }, guarded('choose', (a) => `${a.ref} ${a.option}`, async ({ tab: id, ref: r, option }, agent) => {
      const t = await this.usableTab(id);
      await this.approve(t, agent, `choose "${option}"`);
      const result = await pageCall(t.wc, 'choose', r, option);
      if (!result) throw new Refused(`${r} is not a select control.`);
      if (!result.ok) throw new Refused(`No option "${option}". Options: ${result.options.join(' | ')}`);
      return text(`Chose "${option}".`);
    }));

    mcp.registerTool('press', {
      description: 'Press a key or combination in the focused element, like Enter, Escape, Tab, ArrowDown or Control+A.',
      inputSchema: { tab, key: z.string().min(1).max(40) },
    }, guarded('press', (a) => a.key, async ({ tab: id, key }, agent) => {
      const t = await this.usableTab(id);
      const parsed = parseKey(key);
      if (parsed.text.trim() && (await pageCall(t.wc, 'activeIsProtected'))) {
        throw new Refused('The focused field is protected. Ask the user to fill it in.');
      }
      await this.approve(t, agent, `press ${key}`);
      await cdp.key(t.wc, parsed);
      await settled(t.wc);
      return text(`Pressed ${key}.${await this.passCheck(t, agent)}`);
    }));

    mcp.registerTool('scroll', {
      description: 'Scroll the page up or down (pixels, default one screen).',
      inputSchema: { tab, direction: z.enum(['up', 'down']), pixels: z.number().int().min(1).max(100_000).optional() },
    }, guarded('scroll', (a) => a.direction, async ({ tab: id, direction, pixels }) => {
      const t = await this.usableTab(id);
      const amount = pixels ?? Math.round(t.view.getBounds().height * 0.85);
      const pos = await pageCall(t.wc, 'scroll', direction === 'down' ? amount : -amount);
      return text(`At ${pos.y} of ${Math.max(0, pos.height - pos.viewport)} px.`);
    }));

    mcp.registerTool('handoff', {
      description: 'Ask the user to do something only a person should do in a tab: sign in, enter a code, a human check. Shows them the tab and waits (up to 3 minutes) until they click Done.',
      inputSchema: { tab, task: z.string().min(1).max(200).describe('What the user should do, like "sign in to GitHub"') },
    }, guarded('handoff', (a) => a.task, async ({ tab: id, task }, agent) => {
      const t = await this.usableTab(id);
      const done = await this.handoff(t, agent, task);
      await settled(t.wc);
      return text(done ? `The user is done. Now: ${t.wc.getTitle()} ${t.wc.getURL()}` : 'The user didn’t finish (cancelled, or 3 minutes passed).');
    }));

    mcp.registerTool('navigate', {
      description: 'Go to a URL in a tab, or back / forward / reload.',
      inputSchema: { tab, to: z.string().min(1).max(4000).describe('A URL, search words, or back | forward | reload') },
    }, guarded('navigate', (a) => a.to, async ({ tab: id, to }, agent) => {
      const t = await this.usableTab(id);
      const target = ['back', 'forward', 'reload'].includes(to) ? '' : agentUrl(to);
      await this.approve(t, agent, `go to ${to}`);
      const history = t.wc.navigationHistory;
      if (to === 'back') history.goBack();
      else if (to === 'forward') history.goForward();
      else if (to === 'reload') t.wc.reload();
      else void t.wc.loadURL(target).catch(() => {});
      await settled(t.wc);
      const check = await this.passCheck(t, agent);
      return text(`Now: ${t.wc.getTitle()} ${t.wc.getURL()}${check}`);
    }));

    mcp.registerTool('screenshot', {
      description: 'See the visible part of a tab.',
      inputSchema: { tab },
      annotations: { readOnlyHint: true },
    }, guarded('screenshot', (a) => `tab ${a.tab}`, async ({ tab: id }) => {
      const t = await this.usableTab(id);
      return { content: [{ type: 'image', data: await cdp.screenshot(t.wc), mimeType: 'image/jpeg' }] };
    }));

    mcp.registerTool('console', {
      description: 'Console messages from a tab since it last loaded a page: errors, warnings, logs.',
      inputSchema: { tab, errors_only: z.boolean().optional() },
      annotations: { readOnlyHint: true },
    }, guarded('console', (a) => `tab ${a.tab}`, async ({ tab: id, errors_only }) => {
      const t = await this.usableTab(id);
      const rows = t.console.filter((c) => !errors_only || c.level === 'error').slice(-100);
      return text(rows.map((c) => `[${c.level}] ${c.text}${c.source ? `  (${c.source})` : ''}`).join('\n') || 'No console messages.');
    }));

    mcp.registerTool('network', {
      description: 'Requests a tab made since it last loaded a page, with status codes.',
      inputSchema: { tab, failed_only: z.boolean().optional() },
      annotations: { readOnlyHint: true },
    }, guarded('network', (a) => `tab ${a.tab}`, async ({ tab: id, failed_only }) => {
      const t = await this.usableTab(id);
      const rows = t.network.filter((n) => !failed_only || n.error || n.status >= 400).slice(-100);
      return text(rows.map((n) => `${n.method} ${n.error || n.status} ${n.type} ${n.url.slice(0, 300)}`).join('\n') || 'No requests.');
    }));

    mcp.registerTool('har', {
      description: 'Requests a tab made since it last loaded a page, as HAR 1.2 JSON (method, URL, status, type, time).',
      inputSchema: { tab },
      annotations: { readOnlyHint: true },
    }, guarded('har', (a) => `tab ${a.tab}`, async ({ tab: id }) => {
      const t = await this.usableTab(id);
      const entries = t.network.slice(-500).map((n) => ({
        startedDateTime: new Date(n.at).toISOString(), time: 0,
        request: { method: n.method, url: n.url, httpVersion: '', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: -1 },
        response: { status: n.status, statusText: n.error, httpVersion: '', headers: [], cookies: [], content: { size: -1, mimeType: '' }, redirectURL: '', headersSize: -1, bodySize: -1 },
        cache: {}, timings: { send: 0, wait: 0, receive: 0 }, _resourceType: n.type,
      }));
      const har = { log: { version: '1.2', creator: { name: 'Keiro', version: '0.1' }, pages: [{ startedDateTime: entries[0]?.startedDateTime ?? new Date().toISOString(), id: 'page', title: t.wc.getURL(), pageTimings: {} }], entries } };
      return text(JSON.stringify(har));
    }));

    mcp.registerTool('run_js', {
      description: 'Run JavaScript in the page and get the result as JSON. Agent tabs: any page. Shared tabs: localhost pages only, with the user\'s OK.',
      inputSchema: { tab, code: z.string().min(1).max(50_000) },
    }, guarded('run_js', (a) => a.code.slice(0, 80), async ({ tab: id, code }, agent) => {
      const t = await this.usableTab(id);
      if (t.owner !== 'agent' && !this.full && !isLocalDev(t.wc.getURL())) throw new Refused('On shared tabs, scripts only run on localhost pages.');
      await this.approve(t, agent, 'run a script');
      const wrapped = `(async () => { const __r = await (async () => { ${code}\n })(); try { return JSON.stringify(__r) } catch { return String(__r) } })()`;
      const result = await Promise.race([t.wc.executeJavaScript(wrapped, true), new Promise((_, reject) => setTimeout(() => reject(new Error('Script took over 10 s')), 10_000))]);
      return text(String(result ?? 'undefined').slice(0, 50_000));
    }));

    mcp.registerTool('devtools', {
      description: 'Chrome DevTools for a tab. cdp: send any DevTools protocol method (a few that reach past the tab, or touch the user\'s cookies, are refused). inspect: an element\'s HTML, box, computed styles and matching CSS rules (by ref from read, or CSS selector). performance: page metrics and load timing. coverage: how much of each script and stylesheet ran (optionally across a reload). open: show DevTools to the user in a tab.',
      inputSchema: {
        tab,
        action: z.enum(['cdp', 'inspect', 'performance', 'coverage', 'open']),
        method: z.string().max(100).optional().describe('For cdp, like DOM.getDocument'),
        params: z.record(z.string(), z.unknown()).optional().describe('For cdp'),
        ref: ref.optional().describe('For inspect'),
        selector: z.string().max(500).optional().describe('For inspect, instead of ref'),
        reload: z.boolean().optional().describe('For coverage: reload first, to cover page load'),
        ms: z.number().int().min(500).max(15_000).optional().describe('For coverage: how long to record (default 3000)'),
      },
    }, guarded('devtools', (/** @type {any} */ a) => `${a.action}${a.method ? ` ${a.method}` : ''} tab ${a.tab}`, async (/** @type {any} */ { tab: id, action, method, params, ref: elementRef, selector, reload, ms }, /** @type {string} */ agent) => {
      const t = await this.usableTab(id);
      const userTab = t.owner !== 'agent';
      await this.approve(t, agent, action === 'open' ? 'show DevTools' : `use DevTools (${action}${method ? ` ${method}` : ''})`);
      const wc = t.wc;
      const send = (/** @type {string} */ m, /** @type {Record<string, unknown>} */ p = {}) => cdp.send(wc, m, p);
      const cap = (/** @type {unknown} */ v) => {
        const out = typeof v === 'string' ? v : JSON.stringify(v, null, 1) ?? 'undefined';
        return text(out.length > CDP_RESULT_LIMIT ? `${out.slice(0, CDP_RESULT_LIMIT)}\n…cut at ${CDP_RESULT_LIMIT} characters` : out);
      };
      if (action === 'open') {
        if (!t.wc.isDevToolsOpened()) this.tabs.openDevTools(t);
        return text(`DevTools is open beside the page in tab ${id}.`);
      }
      if (action === 'cdp') {
        if (!method) throw new Refused('cdp needs a method, like DOM.getDocument.');
        const why = cdpRefusal(method, params ?? {}, { userTab });
        if (why) throw new Refused(why);
        return cap(await send(method, params ?? {}));
      }
      if (action === 'inspect') {
        const css = elementRef ? `[data-keiro-ref="${elementRef}"]` : selector;
        if (!css) throw new Refused('inspect needs a ref from read, or a CSS selector.');
        await send('DOM.enable');
        await send('CSS.enable');
        const doc = await send('DOM.getDocument', { depth: 0 });
        const { nodeId } = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: css }).catch(() => ({ nodeId: 0 }));
        if (!nodeId) throw new Refused(`Nothing matches ${elementRef ?? selector}.${elementRef ? ' Refs change when the page changes: read again.' : ''}`);
        const [outer, box, computed, matched] = await Promise.all([
          send('DOM.getOuterHTML', { nodeId }),
          send('DOM.getBoxModel', { nodeId }).catch(() => null),
          send('CSS.getComputedStyleForNode', { nodeId }),
          send('CSS.getMatchedStylesForNode', { nodeId }).catch(() => null),
        ]);
        const KEEP = /^(display|position|top|right|bottom|left|width|height|min-|max-|margin|padding|border|box-sizing|overflow|z-index|opacity|visibility|color|background|font|line-height|letter-spacing|text-|white-space|flex|grid|gap|align|justify|order|transform|transition|animation|cursor|pointer-events|outline|box-shadow|filter|content$)/;
        const rules = (matched?.matchedCSSRules ?? []).map((/** @type {any} */ m) => ({
          selector: m.rule.selectorList?.text, origin: m.rule.origin,
          css: (m.rule.style?.cssProperties ?? []).filter((/** @type {any} */ p) => p.value && !p.disabled).map((/** @type {any} */ p) => `${p.name}: ${p.value}${p.important ? ' !important' : ''}`).join('; '),
        })).reverse();
        return cap({
          html: String(outer.outerHTML).slice(0, 3000),
          box: box ? { width: box.model.width, height: box.model.height, content: box.model.content, padding: box.model.padding, border: box.model.border, margin: box.model.margin } : null,
          inline: (matched?.inlineStyle?.cssProperties ?? []).filter((/** @type {any} */ p) => p.value).map((/** @type {any} */ p) => `${p.name}: ${p.value}`).join('; '),
          rules: rules.slice(0, 60),
          computed: Object.fromEntries(computed.computedStyle.filter((/** @type {any} */ p) => KEEP.test(p.name)).map((/** @type {any} */ p) => [p.name, p.value])),
        });
      }
      if (action === 'performance') {
        await send('Performance.enable');
        const { metrics } = await send('Performance.getMetrics');
        const timing = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
          const n = performance.getEntriesByType('navigation')[0];
          const paint = Object.fromEntries(performance.getEntriesByType('paint').map((p) => [p.name, Math.round(p.startTime)]));
          const lcp = performance.getEntriesByType('largest-contentful-paint').at(-1);
          return n ? { ttfb: Math.round(n.responseStart), domContentLoaded: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), transferKB: Math.round(n.transferSize / 1024), ...paint, lcp: lcp ? Math.round(lcp.startTime) : undefined, resources: performance.getEntriesByType('resource').length } : null;
        })()` });
        return cap({ metrics: Object.fromEntries(metrics.map((/** @type {any} */ m) => [m.name, Math.round(m.value * 1000) / 1000])), timingMs: timing.result?.value ?? null });
      }
      // coverage
      /** @type {Map<string, string>} */
      const sheets = new Map();
      const onMessage = (/** @type {any} */ _e, /** @type {string} */ m, /** @type {any} */ p) => {
        if (m === 'CSS.styleSheetAdded') sheets.set(p.header.styleSheetId, p.header.sourceURL || (p.header.isInline ? 'inline <style>' : 'stylesheet'));
      };
      wc.debugger.on('message', onMessage);
      try {
        await send('DOM.enable');
        await send('CSS.disable').catch(() => {});
        await send('CSS.enable');
        await send('Profiler.enable');
        await send('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
        await send('CSS.startRuleUsageTracking');
        if (reload) {
          const loaded = new Promise((resolve) => { wc.once('did-stop-loading', () => resolve(undefined)); setTimeout(resolve, 15_000); });
          wc.reload();
          await loaded;
        }
        await new Promise((resolve) => setTimeout(resolve, ms ?? 3000));
        const js = await send('Profiler.takePreciseCoverage');
        const usage = await send('CSS.stopRuleUsageTracking');
        await send('Profiler.stopPreciseCoverage').catch(() => {});
        const scripts = js.result.filter((/** @type {any} */ r) => /^https?:/.test(r.url)).map((/** @type {any} */ r) => {
          const total = Math.max(0, ...r.functions.flatMap((/** @type {any} */ f) => f.ranges.map((/** @type {any} */ g) => g.endOffset)));
          const unused = r.functions.flatMap((/** @type {any} */ f) => f.ranges).filter((/** @type {any} */ g) => g.count === 0).reduce((/** @type {number} */ n, /** @type {any} */ g) => n + g.endOffset - g.startOffset, 0);
          return { url: r.url.slice(0, 300), totalKB: Math.round(total / 1024), usedPercent: total ? Math.max(0, Math.round(100 - (unused / total) * 100)) : 0 };
        }).sort((/** @type {any} */ a, /** @type {any} */ b) => b.totalKB - a.totalKB).slice(0, 50);
        /** @type {Map<string, { used: number, total: number }>} */
        const bySheet = new Map();
        for (const r of usage.ruleUsage) {
          const entry = bySheet.get(r.styleSheetId) ?? { used: 0, total: 0 };
          entry.total += r.endOffset - r.startOffset;
          if (r.used) entry.used += r.endOffset - r.startOffset;
          bySheet.set(r.styleSheetId, entry);
        }
        const styles = [...bySheet].map(([sheet, u]) => ({ sheet: sheets.get(sheet) ?? sheet, ruleKB: Math.round(u.total / 1024), usedPercent: u.total ? Math.round((u.used / u.total) * 100) : 0 })).sort((a, b) => b.ruleKB - a.ruleKB).slice(0, 50);
        return cap({ note: 'JavaScript is measured per function, so usedPercent is approximate.', scripts, styles });
      } finally {
        wc.debugger.removeListener('message', onMessage);
      }
    }));

    mcp.registerTool('close', {
      description: 'Close one of your agent tabs (with full control, any user tab).',
      inputSchema: { tab },
      annotations: { destructiveHint: true },
    }, guarded('close', (a) => `tab ${a.tab}`, async ({ tab: id }) => {
      const t = await this.usableTab(id);
      if (t.owner !== 'agent' && !this.full) throw new Refused('You can only close agent tabs.');
      this.tabs.close(id);
      return text(`Closed tab ${id}.`);
    }));

    mcp.registerTool('save', {
      description: "Save a tab's text into the user's KeiroLake collection.",
      inputSchema: { tab, title: z.string().max(300).optional() },
    }, guarded('save', (a) => `tab ${a.tab}`, async ({ tab: id, title }) => {
      const t = await this.usableTab(id);
      const page = await readPage(t.wc, 'article');
      const { lakeUrl, lakeKb } = this.store.settings;
      await lake.save(lakeUrl, this.store.secret('lakeKey'), lakeKb, title || page.title, asContext(page));
      return text(`Saved "${title || page.title}" to KeiroLake.`);
    }));

    mcp.registerTool('shields', {
      description: 'Turn ad and tracker blocking on or off for a site, or see the blocked count for a tab.',
      inputSchema: { tab, enabled: z.boolean().optional() },
    }, guarded('shields', (a) => `tab ${a.tab}${a.enabled === undefined ? '' : a.enabled ? ' on' : ' off'}`, async ({ tab: id, enabled }) => {
      const t = await this.usableTab(id);
      const state = this.shields.stateFor(t.id, t.wc.getURL());
      if (enabled !== undefined && state.host) {
        const off = new Set(this.store.settings.shieldsOff);
        if (enabled) off.delete(state.host);
        else off.add(state.host);
        this.store.update({ shieldsOff: [...off] });
        t.wc.reload();
      }
      const now = this.shields.stateFor(t.id, t.wc.getURL());
      return text(`Shields ${now.off ? 'off' : 'on'} for ${now.host || 'this page'}. ${now.blocked} blocked on this page.`);
    }));

    this.browserTools(mcp, guarded, tab);
    return mcp;
  }

  /**
   * Tools for the browser itself: status and usage for everyone; window, settings, the user's tabs, history and
   * downloads only with full control.
   * @param {McpServer} mcp @param {any} guarded @param {z.ZodNumber} tab
   */
  browserTools(mcp, guarded, tab) {
    const control = this.control;
    if (!control) return;
    const needFull = () => {
      if (!this.full) throw new Refused('This needs full control. The user can turn it on in Keiro: Settings > Agents & MCP.');
    };
    const json = (/** @type {unknown} */ v) => text(JSON.stringify(v, null, 2));

    mcp.registerTool('browser', {
      description: 'Keiro itself: status (window, tabs, memory, control level), show or hide the window (hidden keeps running and pages still render, for working without a screen), switch to a user tab, or open a URL in a user tab.',
      inputSchema: {
        action: z.enum(['status', 'show', 'hide', 'activate', 'open']),
        tab: tab.optional().describe('For activate'),
        url: z.string().min(1).max(4000).optional().describe('For open'),
      },
    }, guarded('browser', (/** @type {any} */ a) => `${a.action}${a.tab ? ` ${a.tab}` : ''}${a.url ? ` ${a.url}` : ''}`, async (/** @type {any} */ { action, tab: id, url }) => {
      if (action === 'status') return json(control.status());
      needFull();
      if (action === 'show' || action === 'hide') {
        control.setVisible(action === 'show');
        return text(action === 'show' ? 'Window shown.' : 'Window hidden. Keiro keeps running; pages still render, so read, click and screenshot work.');
      }
      if (action === 'activate') {
        const t = await this.usableTab(Number(id));
        this.tabs.activate(t.id);
        return text(`Tab ${t.id} is now the active tab.`);
      }
      if (!url) throw new Refused('Give a url to open.');
      const opened = this.tabs.create(agentUrl(url));
      await settled(opened.wc);
      return text(`Opened user tab ${opened.id}: ${opened.wc.getTitle()} ${opened.wc.getURL()}`);
    }));

    mcp.registerTool('settings', {
      description: 'Read Keiro settings, or change them with full control (theme, accent, background, searchEngine, shieldsLevel, toolbar, startup, …). Agent permissions, ports and API keys can\'t be changed this way.',
      inputSchema: { set: z.record(z.string(), z.unknown()).optional() },
    }, guarded('settings', (/** @type {any} */ a) => (a.set ? Object.keys(a.set).join(', ') : 'get'), async (/** @type {any} */ { set }) => {
      if (!set) return json(this.store.settings);
      needFull();
      const locked = Object.keys(set).filter((k) => LOCKED_SETTINGS.has(k));
      if (locked.length) throw new Refused(`These can only be changed by the user: ${locked.join(', ')}`);
      const before = this.store.settings;
      const after = /** @type {Record<string, unknown>} */ (control.setSettings(set));
      const changed = Object.keys(set).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(/** @type {any} */ (before)[k]));
      const ignored = Object.keys(set).filter((k) => !changed.includes(k));
      return text(`Changed: ${changed.join(', ') || 'nothing'}${ignored.length ? `. Not changed (unknown or invalid value): ${ignored.join(', ')}` : ''}`);
    }));

    mcp.registerTool('usage', {
      description: 'Memory and CPU used by Keiro, per process, with the tabs each page process serves.',
      annotations: { readOnlyHint: true },
    }, guarded('usage', () => '', async () => {
      const s = control.stats();
      // Without full control, the user's own tabs stay anonymous: memory only, no titles or ids.
      const visible = (/** @type {number} */ id) => { const t = this.tabs.get(id); return Boolean(t && this.reachable(t)); };
      const line = (/** @type {typeof s.processes[number]} */ p) => {
        const hidden = p.tabs.length > 0 && !p.tabs.every(visible);
        const name = hidden ? 'Your tab' : `${p.name}${p.tabs.length ? ` (tab ${p.tabs.join(', ')})` : ''}`;
        return `${p.type.padEnd(8)} ${String(p.memory).padStart(5)} MB ${String(p.cpu).padStart(5)}%  ${name}`;
      };
      return text([`Total: ${s.memory} MB, ${s.cpu}% CPU`, ...s.processes.map(line)].join('\n'));
    }));

    mcp.registerTool('history', {
      description: 'Search the user\'s history and bookmarks (full control only).',
      inputSchema: { query: z.string().max(200) },
      annotations: { readOnlyHint: true },
    }, guarded('history', (/** @type {any} */ a) => a.query, async (/** @type {any} */ { query }) => {
      needFull();
      return text(control.history(query).map((h) => `${h.title}  ${h.url}`).join('\n') || 'Nothing found.');
    }));

    mcp.registerTool('downloads', {
      description: 'List the user\'s downloads (full control only). Agents can\'t download files themselves.',
      annotations: { readOnlyHint: true },
    }, guarded('downloads', () => '', async () => {
      needFull();
      return text(control.downloads().map((d) => `${d.state.padEnd(11)} ${d.name}  ${d.url}`).join('\n') || 'No downloads.');
    }));
  }

  state() {
    return {
      enabled: Boolean(this.server),
      paused: this.paused,
      url: this.url,
      token: this.token,
      discoveryFile: this.discoveryFile,
      connected: this.connectedAgents(),
      pending: [...this.pending.values()].map(({ id, tabId, agent, action, kind }) => ({ id, tabId, agent, action, kind })),
      log: this.log.slice(-60).reverse(),
    };
  }
}

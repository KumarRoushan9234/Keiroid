// The agent server: MCP over HTTP on 127.0.0.1 for Claude Code, Claude Desktop, Cursor and any MCP client.
// Agents work in their own tabs (agent profile). Your tabs are off limits unless you share one, and then each action asks you.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { z } from 'zod';
import { isLocalDev, toUrl } from '../shared/address.js';
import { SERVER } from '../shared/brand.js';
import { CDP_RESULT_LIMIT, HANDS_OFF_NOTE, INSTRUCTIONS, agentName, agentTabFinished, cdpRefusal, describeChanges, selectorReadsValues, withoutSecrets, formatRead, signInShared, passagesWith, snapshotOf, humanCheck, isCheckControl, parseKey, requestAllowed, siteOf, siteRuleFor } from '../shared/agent-rules.js';
import * as cdp from './cdp.js';
import { DEVICES, DEVICE_IDS, THROTTLE, VISION, isPlainScreen, screenSize } from '../shared/devices.js';
import { PrivateAddressError, crawl } from './crawl.js';
import { lockToUser } from './private-file.js';
import { isMetadataHost, isPrivateHost } from '../shared/net.js';
import { viewportFor } from '../shared/screenshot.js';
import * as keiro from './keiro.js';
import * as lake from './lake.js';
import { documentReady, runInPage } from './in-page.js';
import { GUARD_WORLD, hasSecrets, markScripted, secretValues, showsKeys, wasScripted } from './secrets.js';
import { clearSignIn, copySignIn, googleSignedIn, unreadMail } from './signins.js';
import { AccountError } from './accounts.js';
import { ScriptWatch } from './script-watch.js';
import { withoutKeys } from '../shared/api-keys.js';
import { KEY_PEEK_BYTES, isSecretFile } from '../shared/secret-files.js';
import { CheckPace, checkWorking } from '../shared/checks.js';
import { MAX_STEPS, isStep, playwright, refArgs, sayStep } from '../shared/flows.js';
import { cleanCode, codeMail, confirmMail } from '../shared/codes.js';
import { cleanDetails, extraGoogleAccess, googlePrivate, isFinal, isPayment, isSensitiveSite } from '../shared/hands-off.js';
import { isGoogleAccounts, isHumanCheckHost, siteOf as wholeSite } from '../shared/privacy.js';
import { asContext, pageCall, readPage } from './reader.js';
import { answerTokens, cleanLog, duration, matches, sessions, tokenText } from '../shared/timeline.js';
import { AGENT_SETTINGS } from '../shared/settings.js';
import { RISKY, safeName, uniquePath } from '../shared/downloads.js';
import { BACKGROUNDS } from '../shared/backgrounds.js';
import { allEngines, usableEngines } from '../shared/engines.js';

const MAX_BODY_BYTES = 1_000_000;
const APPROVAL_TIMEOUT_MS = 120_000;
/** The name commands from a terminal connect with (native/bridge/src/terminal.rs, bin/terminal.js). */
const TERMINAL = 'Terminal';
/** A site, with people who share a host told apart. @param {string} url */
const ownSite = (url) => wholeSite(url, true);
/** Most questions about missing details for one form. */
const DETAILS_ASKED = 4;
const TERMINAL_IDLE_MS = 15 * 60_000;
/** Most agent tabs left awake at once: older unused ones sleep, so a long task can't pile up renderers. */
const AGENT_TAB_CAP = 6;
/** Most wall time one `act` call may take, so a long batch can't run forever. */
const ACT_DEADLINE_MS = 120_000;
const LOAD_TIMEOUT_MS = 30_000;
const LOAD_GRACE_MS = 3000;
const HANDOFF_TIMEOUT_MS = Number(process.env.KEIRO_HANDOFF_MS) || 180_000;
/** What an agent hears when the user is away. */
const LATER = 'The user hasn’t come to it yet. It stays open for them: leave this tab alone, go on with anything else, and tell them what is waiting. You will be told with a later call once it is done, also in a new session.';
const ANSWERED_MAX = 50;
/** A dialog open this long into a tool's work ends the call: the page is frozen until someone answers it. */
const DIALOG_GRACE_MS = 300;
/** These don't end when a dialog opens: they answer it, wait for the person, or run other tools that report it. */
const DIALOG_PROOF_TOOLS = new Set(['dialog', 'handoff', 'act']);
/** "More time" adds this much, up to HANDOFF_MAX_MS from the start. */
const HANDOFF_EXTEND_MS = 180_000;
const HANDOFF_MAX_MS = 15 * 60_000;
const HANDOFF_NOTE_CHARS = 500;
// Many Cloudflare checks pass by themselves within a few seconds; only hand over the ones that don't.
const CHECK_LOOK_MS = 500;
/** A page that doesn't say in this long which control a ref is, is left out of flows. */
const SPOT_MS = 1000;
const PICTURE_MS = 4000;
const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));
const LOG_LIMIT = 1000;
/** Screenshots after page actions, kept in memory only (never written to disk). */
const SHOT_LIMIT = 150;
const SHOT_TOOLS = new Set(['open', 'click', 'type', 'choose', 'press', 'scroll', 'navigate', 'handoff']);

/** @typedef {import('../shared/timeline.js').LogEntry} LogEntry */

/** First letter up. @param {string} words */
const sentence = (words) => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
/** @param {string} text */
const text = (text) => ({ content: [{ type: /** @type {const} */ ('text'), text }] });
/** @param {string} message */
const fail = (message) => ({ content: [{ type: /** @type {const} */ ('text'), text: message }], isError: true });

class Refused extends Error {}

/** Where a Google sign-in lives, as signInLent keeps it. */
const GOOGLE_SIGN_IN = 'accounts.google.com';
/** Passwords filled for agents, kept out of everything they read after that. */
const FILLED_KEPT = 50;
/** How long to look for a code in the mail before asking the user for it, and how often. */
const MAIL_WAIT_MS = 40_000;
const MAIL_EVERY_MS = 3000;

const AsyncFunction = /** @type {FunctionConstructor} */ (Object.getPrototypeOf(async () => {}).constructor);
/** The first part of a file, as text; '' for one that can't be read, which can't be uploaded either. @param {string} file */
function startOf(file) {
  let fd = -1;
  try {
    fd = fs.openSync(file, 'r');
    const bytes = Buffer.alloc(KEY_PEEK_BYTES);
    return bytes.toString('latin1', 0, fs.readSync(fd, bytes, 0, KEY_PEEK_BYTES, 0));
  } catch {
    return '';
  } finally {
    if (fd >= 0) fs.closeSync(fd);
  }
}

/** Whether a script is one expression, so run_js can return it. Only parsed here, never run. @param {string} code */
function asExpression(code) {
  try {
    void new AsyncFunction(`return (${code}\n)`);
    return true;
  } catch {
    return false;
  }
}

/**
 * What main lets agents do to the browser itself.
 * @typedef {object} BrowserControl
 * @property {() => object} status          Window, tabs, memory, mode.
 * @property {(visible: boolean) => void} setVisible  Show the window, or keep running invisibly (pages still render).
 * @property {(changes: Record<string, unknown>) => object} setSettings  Returns the settings after the change.
 * @property {(file: string) => void} setBackgroundImage  Use a picture file as the new tab background.
 * @property {() => import('../shared/computer.js').Computer} computer
 * @property {() => { mb: number, cpu: number }} load  What Keiroid uses now, for the timeline.
 * @property {() => import('../shared/stats.js').Stats} stats
 * @property {(query: string) => { title: string, url: string }[]} history
 * @property {(del: { urls?: string[], host?: string, range?: string }) => number} deleteHistory  Full control only; returns how many entries went.
 * @property {() => { name: string, url: string, state: string, file: string, agent?: string }[]} downloads
 * @property {(site: string) => boolean} [knows]  Whether the user has been to a site.
 * @property {(id: string) => Promise<string>} [always]  Allow that request, and its site from now on.
 * @property {(tabId: number, message: string, id: string, title?: string, answers?: 'once' | 'always' | 'code', asks?: string) => void} attention  Tell the user an agent needs them. With answers it is a question, answered on the notification without the window or tab opening ('always' offers Always too, 'code' a box to type a code in); without, only they can do it, so the window comes up on this tab.
 * @property {(id: string) => void} [resolved]  That request was answered: take its notification down.
 */

/** Settings agents may never change: their own permissions and ports. */
/** Tools most tasks never need. Agents start without them (each listed tool costs tokens on every call) and ask with `more`. */
const ADVANCED_TOOLS = ['devtools', 'newtab', 'har', 'network', 'console', 'shields', 'settings', 'history', 'downloads', 'usage', 'browser', 'drag', 'upload', 'pdf', 'save', 'flow'];

/** Agents may only load web pages and Keiroid pages: never file:// or cloud metadata endpoints. @param {string} input */
function agentUrl(input) {
  const url = toUrl(input);
  if (!/^(https?|keiroid):/.test(url)) throw new Refused('Agents can only open http(s) pages.');
  const parsed = new URL(url);
  if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && isMetadataHost(parsed.hostname)) {
    throw new Refused('That address is a cloud metadata endpoint, which agents never reach.');
  }
  return url;
}

/**
 * After a load or action: the page has stopped loading, its network has gone quiet and its DOM has stopped changing.
 * Network quiet is skipped when it cannot be tracked; DOM quiet is capped so busy pages still come back.
 * @param {Electron.WebContents} wc
 * @param {{ netIdleMs?: number, netCapMs?: number, quietMs?: number, quietCapMs?: number }} [opts]
 */
async function ready(wc, { netIdleMs = 250, netCapMs = 2500, quietMs = 300, quietCapMs = 2000 } = {}) {
  await settled(wc);
  await cdp.networkIdle(wc, netIdleMs, netCapMs).catch(() => false);
  await pageCall(wc, 'quiet', quietMs, quietCapMs).catch(() => {});
}

/**
 * Wait for a page to load. Once its document is there, its last files get LOAD_GRACE_MS more: a tracker that never answers
 * doesn't hold up a page that is ready to use.
 * @param {Electron.WebContents} wc @param {number} [timeout] @param {number} [grace]
 */
async function settled(wc, timeout = LOAD_TIMEOUT_MS, grace = LOAD_GRACE_MS) {
  await new Promise((resolve) => { setTimeout(resolve, 350); });
  const started = Date.now();
  let usable = 0;
  while (!wc.isDestroyed() && wc.isLoading() && Date.now() - started < timeout) {
    if (!documentReady(wc)) usable = 0;
    else if (Date.now() - (usable ||= Date.now()) >= grace) return;
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
}

/** @param {import('./cdp.js').OpenDialog} open */
const dialogText = (open) => `${open.type === 'alert' ? 'an' : 'a'} ${open.type} dialog: "${open.message}".`;

export class Agents extends EventEmitter {
  /**
   * @param {{ tabs: import('./tabs.js').Tabs, store: import('./store.js').Store, accounts: import('./accounts.js').Accounts, shields: import('./shields.js').Shields, dir: string, control?: BrowserControl, downloadsDir?: () => string, privateDirs?: string[] }} deps
   *   downloadsDir: where `pdf` saves. privateDirs: Keiroid's own data (profiles, secrets), never uploaded.
   */
  constructor({ tabs, store, accounts, shields, dir, control, downloadsDir = () => dir, privateDirs = [] }) {
    super();
    this.downloadsDir = downloadsDir;
    /** True inside a tool call from a restricted session (a model on this computer): no full control there. */
    this.restricted = new AsyncLocalStorage();
    /** Folders `upload` never sends from. */
    this.privateDirs = [dir, ...privateDirs].map((d) => path.resolve(d));
    /** Window, settings and usage hooks from main, for the browser tools. */
    this.control = control;
    this.tabs = tabs;
    this.store = store;
    this.accounts = accounts;
    this.shields = shields;
    this.discoveryFile = path.join(dir, 'agent.json');
    this.token = '';
    this.port = 0;
    this.paused = false;
    /** Handoffs an agent started without waiting, by short id: wait with handoff=id collects the answer. Only its own connection may collect it. @type {Map<string, { asked: Promise<{ done: boolean, note: string }>, connId: string }>} */
    this.handoffs = new Map();
    /** Handoffs the user finished after their agent stopped waiting. @type {{ agent: string, connId: string, tabId: number, action: string, done: boolean, note: string }[]} */
    this.answered = [];
    /** Set by main once flows exist. @type {import('./flows.js').Flows | null} */
    this.flows = null;
    /** The human checks sites have shown lately. */
    this.pace = new CheckPace();
    /** Names agents gave their tabs: open name=..., then use the name wherever a tab id goes. @type {Map<string, number>} */
    this.tabNames = new Map();
    /** What the agent last read of each tab, to say what changed after an action. @type {Map<number, ReturnType<typeof snapshotOf>>} */
    this.seen = new Map();
    /** @type {http.Server | null} */
    this.server = null;
    /** @type {Map<string, { transport: StreamableHTTPServerTransport, mcp: McpServer }>} */
    this.sessions = new Map();
    /** The tabs each agent connection used, so they can be closed once it disconnects. @type {WeakMap<McpServer, Set<number>>} */
    this.used = new WeakMap();
    /** What to tell the agent about files its tabs downloaded, per tab. @type {Map<number, string[]>} */
    this.fileNotes = new Map();
    /** Per connection: the sites it was on, and the last of the user's own pages it saw. @type {Map<string, { sites: Set<string>, own: { site: string, tab: number, sensitive: boolean } | null }>} */
    this.been = new Map();
    this.scripts = new ScriptWatch({
      tabs, siteOf: ownSite, known: (site, url) => this.visited(site, url.replace(/^ws/, 'http')), on: () => store.settings.askNewSites,
      ask: (tab, agent, action, site) => this.ask(tab, agent, action, { site }),
    });
    /** Each connection's own id. @type {WeakMap<McpServer, string>} */
    this.connections = new WeakMap();
    /** Each connection's tools, to switch `account` with the hands-off setting. @type {WeakMap<McpServer, Map<string, import('@modelcontextprotocol/sdk/server/mcp.js').RegisteredTool>>} */
    this.tools = new WeakMap();
    /** Each connection's tools as plain functions, for flows. @type {WeakMap<McpServer, Map<string, (args: any) => Promise<any>>>} */
    this.handlers = new WeakMap();
    /** @type {Set<string>} */
    this.filled = new Set();
    /** The MCP connection whose tool call is running: agent tabs belong to their connection, and names are per connection. */
    this.conn = new AsyncLocalStorage();
    this.logFile = path.join(dir, 'agent-log.json');
    /** @type {LogEntry[]} */
    this.log = this.loadLog();
    this.nextLogId = Math.max(0, ...this.log.map((e) => e.id)) + 1;
    /** @type {Map<number, string>} entry id → JPEG data URL */
    this.shots = new Map();
    /** @type {NodeJS.Timeout | undefined} */
    this.saveTimer = undefined;
    /**
     * approve: Allow / Deny. handoff: the user does something in the tab, then Done (with an optional note for the agent). code: they type a sign-in code.
     * once: asked every time, so there is no Always. until: when a handoff stops being waited for (parked: it still stands, see park()); auto: Keiroid notices by itself when it's done (a human check).
     * @type {Map<string, { id: string, tabId: number, agent: string, action: string, kind: 'approve' | 'handoff' | 'code', site?: string, signin?: boolean, once?: boolean, started?: number, until?: number, asks?: string, auto?: boolean, parked?: boolean, extend?: () => void, stop?: () => void, resolve: (allowed: boolean, note?: string) => void }>}
     */
    this.pending = new Map();
    /** Mails whose code was used, or turned down. @type {Set<string>} */
    this.usedMails = new Set();
  }

  /**
   * The account tool: sign in, sign up or fill a form in a tab, with what the agent is told about it.
   * @param {import('./tabs.js').Tab} t @param {string} agent @param {'login' | 'signup' | 'fill' | 'google'} what @param {string} [username]
   */
  async account(t, agent, what, username) {
    const url = t.wc.getURL();
    if (!/^https:/.test(url) || isLocalDev(url)) throw new Refused('account works on https sites only: anyone on the way could read what is filled in here.');
    const site = siteOf(url);
    const action = { login: `sign in to ${site}`, signup: `make an account on ${site}`, fill: `fill in your details on ${site}`, google: `sign in to ${site} with your Google account` }[what];
    await this.approve(t, agent, action);
    // A site set to Ask was asked about just now.
    if (this.siteRule(url) !== 'ask') await this.permitSignIn(t, agent, site, action);
    if (what === 'google') return this.googleSignIn(t, agent);
    if (what === 'signup' && this.accounts.busyDay() && !(await this.ask(t, agent, `make one more account today, on ${site}`, { once: true }))) throw new Refused('The user said no to another account today.');
    // The page may have moved on while the user decided, and nothing an agent's script left there may see what is filled in.
    if (siteOf(t.wc.getURL()) !== site) throw new Refused('The page went to another site while waiting. Call read again.');
    await this.cleanForUser(t);
    if (what === 'signup' || what === 'fill') await this.askDetails(t, agent);
    try {
      const { said, secret } = await (what === 'login' ? this.accounts.login(t.wc, agent, username) : what === 'signup' ? this.accounts.signup(t.wc, agent) : this.accounts.form(t.wc));
      if (secret) this.filled.add(secret);
      if (this.filled.size > FILLED_KEPT) this.filled.delete(/** @type {string} */ (this.filled.values().next().value));
      return said;
    } catch (error) {
      throw error instanceof AccountError ? new Refused(error.message) : error;
    }
  }

  /**
   * A form needs something the user never gave: they type it once, and Keiroid keeps it with their details for every form
   * after. "Can't" leaves the field empty, and it isn't asked again until Keiroid restarts.
   * @param {import('./tabs.js').Tab} t @param {string} agent
   */
  async askDetails(t, agent) {
    const { origin } = new URL(t.wc.getURL());
    for (const [key, label] of (await this.accounts.needed(t.wc)).filter(([k]) => !this.withheld.has(k)).slice(0, DETAILS_ASKED)) {
      const { done, note } = await this.askUser(t, agent, `give your ${label.toLowerCase()} for ${siteOf(origin)}`, 'code', undefined, label);
      const { [key]: value } = cleanDetails({ [key]: note });
      if (done && value) this.store.setDetails({ ...this.store.details(), [key]: value });
      else this.withheld.add(key);
    }
    if (t.wc.isDestroyed() || new URL(t.wc.getURL()).origin !== origin) throw new Refused('The page went to another site while waiting. Call read again.');
  }

  /** Details the user would not give. @type {Set<string>} */
  withheld = new Set();

  /**
   * Fill in the code a site sent: from the user's Gmail when they allow that, otherwise they type it on the notification or
   * in the bar. The agent only hears that it is in. @param {import('./tabs.js').Tab} t @param {string} agent @param {'email' | 'phone' | 'app'} from
   */
  async signInCode(t, agent, from) {
    const url = t.wc.getURL();
    if (!/^https:/.test(url) || isLocalDev(url)) throw new Refused('account works on https sites only: anyone on the way could read what is filled in here.');
    const site = siteOf(url);
    await this.approve(t, agent, `fill in the code from ${site}`);
    await this.cleanForUser(t);
    try {
      const { length } = await this.accounts.codeSpot(t.wc);
      let code = from === 'email' && this.store.settings.mailCodes && !isSensitiveSite(site) ? await this.mailedCode(t, agent, site, length) : '';
      while (!code) {
        const { done, note } = await this.askUser(t, agent, `type the code ${site} sent${{ email: ' by email', phone: ' to your phone', app: '. It is in your authenticator app' }[from]}`, 'code');
        if (!done) throw new Refused('The user did not give the code (they cancelled, or time ran out). Ask them in your reply how to go on.');
        code = cleanCode(note);
        if (length && code.length !== length) code = '';
      }
      const { origin } = new URL(url);
      if (new URL(t.wc.getURL()).origin !== origin) throw new Refused('The page went to another site while waiting. Call read again.');
      await this.accounts.putCode(t.wc, origin, code);
      return 'The code is filled in; you never see it. If the page does not go on by itself, click its button. If the site says the code is wrong, make it send a new one and call this again.';
    } catch (error) {
      throw error instanceof AccountError ? new Refused(error.message) : error;
    }
  }

  /**
   * The code this site just mailed the user, or ''. Only a mail the site itself sent is used without a question.
   * @param {import('./tabs.js').Tab} t @param {string} agent @param {string} site @param {number} length
   */
  async mailedCode(t, agent, site, length) {
    if (!(await googleSignedIn())) return '';
    for (const until = Date.now() + MAIL_WAIT_MS; Date.now() < until && !this.paused && !t.wc.isDestroyed(); await sleep(MAIL_EVERY_MS)) {
      const mails = await unreadMail();
      if (!mails) return '';
      const found = codeMail(mails, site, { now: Date.now(), length, used: (id) => this.usedMails.has(id) });
      if (!found) continue;
      this.usedMails.add(found.mail.id);
      if (found.sure || await this.ask(t, agent, `use the code that ${found.mail.email} mailed you, on ${site}`, { once: true })) return found.code;
      return '';
    }
    return '';
  }

  /**
   * The link a site mails to confirm an address: the user clicks it. With their yes to reading Gmail the mail is opened for
   * them; the agent never sees it. @param {import('./tabs.js').Tab} t @param {string} agent
   */
  async confirmAddress(t, agent) {
    const url = t.wc.getURL();
    if (!/^https:/.test(url)) throw new Refused('account works on https sites only.');
    const site = siteOf(url);
    const mail = this.store.settings.mailCodes && !isSensitiveSite(site) && await googleSignedIn() ? await this.siteMail(site) : null;
    const from = mail?.link ? this.tabs.create(mail.link, { activate: false }) : t;
    if (from !== t) from.sealed = true;
    const answer = await this.handoff(from, agent, from === t ? `open the mail from ${site} and click its link` : `click the link in this mail from ${site}`);
    if (from !== t && answer.done && this.tabs.get(from.id)) this.tabs.close(from.id);
    if (answer.later) return LATER;
    if (!answer.done) return 'The user did not confirm the address. Ask them in your reply how to go on.';
    t.wc.reload();
    await settled(t.wc);
    return `The user clicked the link in the mail. This tab was loaded again: ${t.wc.getTitle()} ${t.wc.getURL()}`;
  }

  /** The mail where the site asks to confirm the address, once it is there. @param {string} site */
  async siteMail(site) {
    for (const until = Date.now() + MAIL_WAIT_MS; Date.now() < until && !this.paused; await sleep(MAIL_EVERY_MS)) {
      const mails = await unreadMail();
      if (!mails) return null;
      const found = confirmMail(mails, site, Date.now());
      if (found) return found;
    }
    return null;
  }

  /** Lends the agent profile the user's Google sign-in, for "Continue with Google" only (see googleClosed). @param {import('./tabs.js').Tab} t @param {string} agent */
  async googleSignIn(t, agent) {
    const ready = 'Google is signed in here. Click the site’s Google button, pick the account in the tab that opens, and continue. Then come back to this tab.';
    if (this.store.settings.googleForAgents === 'own' && t.owner === 'agent') {
      if (await googleSignedIn('persist:agent')) return ready;
      throw new Refused('Agents have a Google account of their own here, and it is not signed in. Ask the user to sign in to it under Settings, Agents.');
    }
    if (!(await googleSignedIn())) throw new Refused('The user is not signed in to Google in Keiroid. Ask them to sign in under Settings, Accounts.');
    if (t.owner === 'agent') {
      this.lend(GOOGLE_SIGN_IN);
      this.accounts.note(`https://${GOOGLE_SIGN_IN}`, '', agent, false);
      this.accounts.note(t.wc.getURL(), '', agent, false);
      await copySignIn(GOOGLE_SIGN_IN);
      // Google's page was opened before the sign-in was there.
      if (isGoogleAccounts(t.wc.getURL())) {
        t.wc.reload();
        await settled(t.wc);
      }
    }
    return ready;
  }

  /** An agent disconnected: its tabs start their short wait before closing. @param {McpServer} mcp */
  finished(mcp) {
    // Nobody is left to collect the handoffs it started in the background.
    for (const [short, { connId }] of this.handoffs) if (connId === this.connections.get(mcp)) this.handoffs.delete(short);
    this.been.delete(this.connections.get(mcp) ?? '');
    for (const id of this.used.get(mcp) ?? []) {
      const tab = this.tabs.get(id);
      if (tab?.owner === 'agent') tab.agentDone = Date.now();
    }
  }

  /** Close agent tabs that are done (see agentTabFinished). Returns how many closed. */
  closeFinished(now = Date.now()) {
    const waiting = new Set([...this.pending.values()].map((p) => p.tabId));
    let closed = 0;
    for (const tab of [...this.tabs.all.values()]) {
      if (!agentTabFinished({ owner: tab.owner, active: tab.id === this.tabs.activeId, waiting: waiting.has(tab.id), lastUsed: tab.lastUsed, agentDone: tab.agentDone }, now)) continue;
      this.tabs.close(tab.id);
      closed++;
    }
    return closed;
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
    // Created empty and locked to this user before the token goes in, so it is never readable by anyone else.
    fs.writeFileSync(this.discoveryFile, '', { mode: 0o600 });
    await lockToUser(this.discoveryFile);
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
          this.finished(mcp);
          // The last agent left: drop its HTTP and code caches so the next task starts lean (cookies and storage stay).
          if (!this.sessions.size) {
            const agentSession = this.tabs.sessions?.agent;
            void agentSession?.clearCache().catch(() => {});
            void agentSession?.clearCodeCaches({}).catch(() => {});
          }
          this.changed();
        };
        await mcp.connect(transport);
        entry = { transport, mcp };
      }
      this.keepTerminal(entry);
      await entry.transport.handleRequest(req, res, body);
    } catch (error) {
      console.error('Agent request failed:', error);
      if (!res.headersSent) res.writeHead(400).end();
    }
  }

  /** Commands from a terminal share a session that nobody closes: it ends some minutes after the last one. @param {{ transport: StreamableHTTPServerTransport, mcp: McpServer, end?: NodeJS.Timeout }} entry */
  keepTerminal(entry) {
    clearTimeout(entry.end);
    if (entry.mcp.server.getClientVersion()?.name === TERMINAL) entry.end = setTimeout(() => void entry.transport.close(), TERMINAL_IDLE_MS);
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
    return !this.restricted.getStore() && this.store.settings.agentControl !== 'ask';
  }

  /** @param {import('./tabs.js').Tab} tab */
  reachable(tab) {
    if (tab.sealed) return false;
    const conn = this.conn.getStore();
    // Agent tabs belong to the MCP connection that opened them: another connected agent can't list or use them.
    if (tab.owner === 'agent') return !conn || tab.agentId === conn;
    if (tab.shared) return true;
    return this.full && tab.owner === 'user' && !tab.private && !tab.internal && this.tabs.spaces().find((s) => s.id === tab.space)?.agents !== false;
  }

  /** Drop what an agent tab left behind when it closes. @param {number} id */
  forgetTab(id) {
    for (const [key, request] of this.pending) if (request.tabId === id) this.answer(key, false);
    this.seen.delete(id);
    for (const [key, tabId] of this.tabNames) if (tabId === id) this.tabNames.delete(key);
  }

  /** The user's rule for a URL (Settings → Agents & MCP → Sites). @param {string} url */
  siteRule(url) {
    return siteRuleFor(this.store.settings.siteRules, url);
  }

  /** Refuse a URL on a site the user blocked agents from. Returns the URL. @param {string} url */
  checkSite(url) {
    if (this.siteRule(url) === 'block') throw new Refused(`The user blocked agents on ${siteOf(url)}.`);
    return url;
  }

  /** A URL an agent may load: web or Keiroid pages only, not on a blocked site. @param {string} input */
  allowedUrl(input) {
    return this.checkSite(agentUrl(input));
  }

  /** @param {import('./tabs.js').Tab} tab */
  urlOf(tab) {
    return tab.restore?.entries[tab.restore.index]?.url ?? tab.wc.getURL();
  }

  /**
   * A file an agent may upload: an absolute path to an existing file, outside Keiroid's own data (profiles, passwords,
   * keys) and without keys or passwords in it. Returns the resolved path. @param {string} file
   */
  uploadable(file) {
    if (!path.isAbsolute(file)) throw new Refused(`Give an absolute path: ${file}`);
    let real = '';
    try {
      real = fs.realpathSync.native(file); // the long name, too: ENV~1 is .env
    } catch {
      throw new Refused(`No file at ${file}`);
    }
    if (!fs.statSync(real).isFile()) throw new Refused(`${file} is not a file.`);
    const inside = (/** @type {string} */ dir) => { const rel = path.relative(dir, real); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
    if (this.privateDirs.some((dir) => inside(dir) || (fs.existsSync(dir) && inside(fs.realpathSync.native(dir))))) throw new Refused(`${file} is in Keiroid's own data and can't be uploaded.`);
    if (isSecretFile(real, startOf(real)) || isSecretFile(file)) throw new Refused(`${path.basename(file)} holds keys or passwords, so agents can't upload it, and the user isn't asked. If it is needed, tell them to add it themselves.`);
    return real;
  }

  /**
   * Starts a session with the everyday tools only. `more` lists the rest and switches on the ones asked for.
   * @param {McpServer} mcp @param {Map<string, import('@modelcontextprotocol/sdk/server/mcp.js').RegisteredTool>} registered
   */
  hideAdvanced(mcp, registered) {
    const hidden = ADVANCED_TOOLS.filter((name) => registered.has(name));
    for (const name of hidden) registered.get(name)?.disable();
    mcp.registerTool('more', {
      description: 'More tools, off by default. With no names, lists them; with names, switches them on and they appear in your tool list.',
      inputSchema: { tools: z.array(z.string().max(30)).max(20).optional() },
    }, async ({ tools }) => {
      const summary = (/** @type {string} */ name) => `${name}: ${(registered.get(name)?.description ?? '').split(/[.:]/)[0]}`;
      if (!tools?.length) return text(hidden.filter((n) => !registered.get(n)?.enabled).map(summary).join('\n') || 'Every tool is already on.');
      const wanted = tools.filter((n) => hidden.includes(n));
      for (const name of wanted) registered.get(name)?.enable();
      const unknown = tools.filter((n) => !hidden.includes(n));
      return text(`${wanted.length ? `Now on: ${wanted.join(', ')}. ` : ''}${unknown.length ? `No such optional tool: ${unknown.join(', ')}.` : ''}`.trim());
    });
  }

  /** Keeps what the agent has seen of a tab (a few hundred tabs at most). @param {number} id @param {import('./reader.js').PageRead} page */
  remember(id, page) {
    this.seen.delete(id);
    this.seen.set(id, snapshotOf(page));
    if (this.seen.size > 100) this.seen.delete(/** @type {number} */ (this.seen.keys().next().value));
  }

  /** A few lines on what an action changed, or nothing when the agent hasn't read the page or it is another page now. @param {import('./tabs.js').Tab} t */
  async afterAction(t) {
    const before = this.seen.get(t.id);
    if (!before) return '';
    try {
      const page = await readPage(t.wc);
      const result = describeChanges(before, page, 4);
      this.remember(t.id, page);
      return result ? `\n${result.text.slice(0, 900)}` : '';
    } catch {
      return '';
    }
  }

  /**
   * A tab the agent may use, awake. While the page shows an alert, confirm or prompt it can't run anything, so every tool
   * but `dialog` refuses with what the dialog says.
   * @param {number} tabId @param {{ dialog?: boolean, handed?: boolean }} [opts]  handed: also while it is with the user, to ask whether they are done.
   */
  async usableTab(tabId, opts = {}) {
    const tab = this.tabs.get(tabId);
    if (!tab || !this.reachable(tab)) throw new Refused(`No tab ${tabId} you can use. Call tabs to list yours, or open one.`);
    this.checkSite(this.urlOf(tab));
    // Nothing moves, reads or photographs the page while a person signs in or solves a check there.
    if (!opts.handed && this.withUser(tab.id)) throw new Refused(`The user is busy in tab ${tab.id}. Leave it alone until they are done; the handoff tells you.`);
    tab.lastUsed = Date.now();
    if (tab.owner === 'agent') this.tabs.raise(tab);
    if (tab.sleeping) await this.tabs.wake(tab);
    await this.tabs.thaw(tab);
    // A page whose process died gets loaded again, so the next action works instead of failing on a dead page.
    if (tab.wc.isCrashed()) {
      tab.wc.reload();
      await settled(tab.wc);
    }
    await cdp.watchDialogs(tab.wc).catch(() => {});
    if (this.googleClosed(tab)) await this.leaveBlocked(tab);
    const open = cdp.openDialog(tab.wc);
    if (open && !opts.dialog) throw new Refused(`The page shows ${dialogText(open)} Answer it with the dialog tool first.`);
    return tab;
  }

  /** Whether a tab was handed to the user and they aren't done. @param {number} tabId */
  withUser(tabId) {
    return [...this.pending.values()].some((p) => p.kind === 'handoff' && p.tabId === tabId);
  }

  /** @param {string} label */
  notACheck(label) {
    if (isCheckControl(label)) throw new Refused(`"${label}" is a human check, which only the user may answer. Fill in everything else first, then call handoff and leave the tab alone until they are done.`);
  }

  /**
   * Ask the user before acting on a tab they shared. Agent tabs need no approval. `always` asks whatever the tab, site
   * rule or control level (sending the user's files to a site); so does `says`, the words on the control, when they mean paying. Words that send or delete ask until the user says Always for the site.
   * @param {import('./tabs.js').Tab} tab @param {string} agent @param {string} action @param {{ always?: boolean, says?: string[] }} [opts]
   */
  async approve(tab, agent, action, opts = {}) {
    const url = tab.wc.getURL();
    const rule = this.siteRule(url);
    this.checkSite(url);
    // Actions marked "always asked" (uploads) and sites the user set to Ask are never skipped, even for liberal agents.
    await this.approveGoogle(tab, agent);
    const pay = this.paying(url, opts.says);
    const once = Boolean(opts.always || pay);
    const final = pay || rule === 'allow' ? '' : this.final(url, opts.says);
    const forced = once || final || rule === 'ask';
    if (!forced) {
      // Liberal agents (the default) are never asked about anything else; "Allow" sites and full control never ask either.
      if (this.store.settings.agentLiberal || rule === 'allow' || tab.owner === 'agent' || this.full || !this.store.settings.askBeforeActing) return;
    }
    // The words that mean paying, even when the control is named something else.
    const words = pay || final;
    if (!(await this.ask(tab, agent, words && !action.includes(words) ? `${action} ("${words}")` : action, { once }))) throw new Refused('The user said no to this action.');
  }

  /** The words that mean paying, or '' (test shops on localhost take no money). @param {string} url @param {string[]} [says] */
  paying(url, says = []) {
    return isLocalDev(url) ? '' : says.find(isPayment) ?? '';
  }

  /** The words that mean sending or deleting, or ''. @param {string} url @param {string[]} [says] */
  final(url, says = []) {
    return isLocalDev(url) || !this.store.settings.askFinal ? '' : says.find(isFinal) ?? '';
  }

  /**
   * Ask the user yes or no. They can answer on the notification or in the window; no tab opens for it.
   * @param {import('./tabs.js').Tab} tab @param {string} agent @param {string} action
   * @param {{ once?: boolean, signin?: boolean, site?: string }} [opts]  once: no Always, this is asked every time. signin: Always is about sign-ins.
   * @returns {Promise<boolean>}
   */
  ask(tab, agent, action, { once = false, signin = false, site = siteOf(tab.wc.getURL()) || undefined } = {}) {
    const id = crypto.randomUUID();
    const started = Date.now();
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.answer(id, false), APPROVAL_TIMEOUT_MS);
      const question = `${sentence(action)}${site && !action.includes(site) ? ` on ${site}` : ''}.`;
      const always = Boolean(site && !once);
      const stopChat = once ? undefined : this.askInChat(id, question, always);
      this.pending.set(id, {
        id, tabId: tab.id, agent, action, kind: 'approve', site, signin, once, started, until: started + APPROVAL_TIMEOUT_MS,
        resolve: (/** @type {boolean} */ ok) => {
          clearTimeout(timer);
          stopChat?.();
          resolve(ok);
        },
      });
      this.control?.attention(tab.id, question, id, `${agent} is asking`, always ? 'always' : 'once');
      this.changed();
    });
  }

  /**
   * The same question in the chat of the agent's app, when the user switched that on and the app can show it. The first
   * answer counts. Off by default: an app could answer by itself. @param {string} id @param {string} message @param {boolean} always
   * @returns {(() => void) | undefined} takes the question back
   */
  askInChat(id, message, always) {
    const conn = this.conn.getStore();
    if (!conn || !this.store.settings.chatAnswers) return undefined;
    const mcp = [...this.sessions.values()].find((s) => this.connections.get(s.mcp) === conn)?.mcp;
    if (!mcp?.server.getClientCapabilities()?.elicitation) return undefined;
    const stop = new AbortController();
    const choices = always ? ['Yes', 'No', 'Always'] : ['Yes', 'No'];
    mcp.server.elicitInput({
      message: `Keiroid: ${message}`,
      requestedSchema: { type: 'object', properties: { answer: { type: 'string', title: 'Allow it?', enum: choices } }, required: ['answer'] },
    }, { signal: stop.signal, timeout: APPROVAL_TIMEOUT_MS }).then((reply) => {
      // Closed without an answer: the question in Keiroid is still open.
      if (reply.action === 'cancel' || !this.pending.has(id)) return;
      const answer = reply.action === 'accept' ? reply.content?.answer : 'No';
      if (answer === 'Always' && always) void this.control?.always?.(id);
      else this.answer(id, answer === 'Yes');
    }).catch(() => {}); // taken back, or the app can't show it after all: the question in Keiroid is still open
    return () => stop.abort();
  }

  /**
   * A file starts to download in an agent's tab: it waits until the user allows the site.
   * @param {Electron.WebContents} wc @param {import('../shared/downloads.js').DownloadEntry} entry
   */
  async allowDownload(wc, entry) {
    const tab = [...this.tabs.all.values()].find((t) => t.wc === wc);
    if (tab?.owner !== 'agent') return false;
    entry.agent = tab.agent || 'Agent';
    const tell = (/** @type {string} */ note) => this.fileNotes.set(tab.id, [...(this.fileNotes.get(tab.id) ?? []), `\nThe file ${entry.name} ${note}`]);
    if (!this.store.settings.agentDownloads) return tell('was not downloaded: the user has downloads by agents switched off.'), false;
    if (RISKY.test(entry.name)) return tell('was not downloaded: agents never download programs.'), false;
    const site = siteOf(tab.wc.getURL()) || siteOf(entry.url.replace(/^blob:/, ''));
    const rule = siteRuleFor(this.store.settings.siteRules, `https://${site}`);
    if (rule === 'block') return tell('was not downloaded: the user blocked agents on this site.'), false;
    if (rule === 'allow') return tell('is downloading. The downloads tool says when it is there (call more for it first).'), true;
    tell('waits for the user to allow the download. The downloads tool says when it is there (call more for it first).');
    const size = entry.total ? ` (${entry.total < 1e6 ? `${Math.ceil(entry.total / 1000)} KB` : `${Math.round(entry.total / 1e6)} MB`})` : '';
    return this.ask(tab, entry.agent, `download ${entry.name}${size}`, { site: site || undefined });
  }

  /** Remember where an agent has been, and the last of the user's own pages it saw. @param {string} connId @param {number | undefined} tabId */
  beenTo(connId, tabId) {
    const tab = tabId === undefined ? undefined : this.tabs.get(tabId);
    const url = tab && !tab.internal && !tab.wc.isDestroyed() ? tab.wc.getURL() : '';
    const site = ownSite(url);
    if (!tab || !site) return;
    const been = this.been.get(connId) ?? { sites: new Set(), own: null };
    been.sites.add(site);
    const lent = [...this.store.settings.signInLent, ...this.store.settings.signInSites].some((s) => ownSite(`https://${s}`) === site);
    const own = tab.owner !== 'agent' || lent;
    // Signing in with Google passes through its account pages: nothing of the user's is read there.
    if (own && !isLocalDev(url) && !isGoogleAccounts(url)) been.own = { site, tab: tab.id, sensitive: Boolean(been.own?.sensitive) || this.offLimits(url) };
    this.been.set(connId, been);
  }

  /** Sites hands-off leaves out: banks, mail and the like, and the ones the user set to Ask. Allow takes a site off the list. @param {string} url */
  offLimits(url) {
    const rule = this.siteRule(url);
    return rule === 'ask' || (rule !== 'allow' && isSensitiveSite(siteOf(url)));
  }

  /** Whether the user has been to a site, or lets agents go there. @param {string} site @param {string} url */
  visited(site, url) {
    return this.siteRule(url) === 'allow' || site === ownSite(this.allowedUrl('two words')) || Boolean(this.control?.knows?.(site));
  }

  /** Before an agent's script runs in a tab: from here on the page can't take what the agent read to a new site by itself. @param {import('./tabs.js').Tab} tab @param {string} agent @param {string} connId */
  watchScript(tab, agent, connId) {
    this.beenTo(connId, tab.id);
    const been = this.been.get(connId) ?? { sites: new Set(), own: null };
    this.been.set(connId, been);
    this.scripts.start(tab, { been, agent, handsOff: this.handsOff(agent) });
  }

  /** Whether a page's request may go out (shields ask for every one). @param {Electron.OnBeforeRequestListenerDetails} details @returns {boolean | Promise<boolean>} */
  allowsRequest(details) {
    if (!this.store.settings.agentPictures && ['image', 'media', 'font'].includes(details.resourceType) && !isHumanCheckHost(details.url)) {
      const tab = details.webContentsId === undefined ? undefined : this.tabs.get(details.webContentsId);
      // A person looking at the tab sees all of it.
      if (tab?.owner === 'agent' && tab.id !== this.tabs.activeId && !this.withUser(tab.id)) return false;
    }
    return this.scripts.allows(details);
  }

  /**
   * An address can carry what an agent has read. Once it has seen one of the user's own pages, going to a site neither of
   * them has been to needs a yes. @param {string} url @param {string} agent @param {string} connId
   */
  async takeAlong(url, agent, connId) {
    const been = this.been.get(connId);
    const site = ownSite(url);
    if (!been?.own || !site || !this.store.settings.askNewSites || isLocalDev(url) || been.sites.has(site)) return;
    // Hands-off already covers new sites, except with what a bank or mailbox showed.
    if (this.handsOff(agent) && !been.own.sensitive) return;
    if (this.visited(site, url)) return;
    const tab = this.tabs.get(been.own.tab) ?? this.tabs.active;
    if (!tab || !(await this.ask(tab, agent, `go from your ${been.own.site} page to ${site}, a site you have never visited`, { site }))) {
      throw new Refused(`The user said no to opening ${site} after reading their ${been.own.site} page.`);
    }
    been.sites.add(site);
  }

  /** Hands-off: the user allowed sign-ins, sign-ups and forms on any site, once for all. Never for a model on this computer, nor an agent they left out. @param {string} agent */
  handsOff(agent) {
    return !this.restricted.getStore() && this.store.settings.handsOff && !this.store.settings.handsOffNot.includes(agent);
  }

  /**
   * Before an agent signs in somewhere as the user: fine where they said Always, and with hands-off on any site but banks,
   * governments, payments and mailboxes. Otherwise they are asked.
   * @param {import('./tabs.js').Tab} tab @param {string} agent @param {string} site @param {string} action
   */
  async permitSignIn(tab, agent, site, action) {
    if (signInShared(this.store.settings.signInSites, site)) return;
    const rule = siteRuleFor(this.store.settings.siteRules, `https://${site}`);
    if (this.handsOff(agent) && rule !== 'ask' && (rule === 'allow' || !isSensitiveSite(site))) return;
    if (!(await this.ask(tab, agent, action, { signin: true, site }))) throw new Refused('The user said no to using their sign-in.');
  }

  /**
   * On Google's own pages: an app that asks for more than name, email and picture (reading mail, files) needs a yes before an
   * agent touches the page. @param {import('./tabs.js').Tab} tab @param {string} agent
   */
  async approveGoogle(tab, agent) {
    const url = tab.wc.getURL();
    if (!isGoogleAccounts(url)) return;
    const wants = extraGoogleAccess(tab.googleScope);
    const consent = new URL(url).pathname.startsWith('/signin/oauth');
    if (!wants.length && (tab.googleScope || !consent)) return;
    const key = tab.googleScope || 'unknown';
    if (tab.googleAllowed === key) return;
    if (!(await this.ask(tab, agent, `give this app more of your Google account: ${wants.join(', ') || 'Google does not say what'}`, { once: true }))) throw new Refused('The user said no to giving this app more of their Google account.');
    tab.googleAllowed = key;
  }

  /**
   * An agent tab on the user's Gmail, Drive or account page, when their Google sign-in was only lent to sign in elsewhere.
   * @param {import('./tabs.js').Tab} tab
   */
  googleClosed(tab) {
    const url = tab.wc.getURL();
    const { signInLent, signInSites } = this.store.settings;
    if (tab.owner !== 'agent' || !googlePrivate(url) || !signInLent.some((s) => s === GOOGLE_SIGN_IN) || this.siteRule(url) === 'allow') return false;
    return !signInShared([...signInSites, ...signInLent.filter((s) => s !== GOOGLE_SIGN_IN)], siteOf(url));
  }

  /** @param {string} site */
  lend(site) {
    if (!this.store.settings.signInLent.includes(site)) this.store.update({ signInLent: [...this.store.settings.signInLent, site] });
  }

  /** Agents change Google accounts: the one in their profile goes. */
  async dropGoogle() {
    for (const host of ['google.com', 'youtube.com']) await clearSignIn(`https://${host}`);
    this.store.update({ signInLent: this.store.settings.signInLent.filter((s) => s !== GOOGLE_SIGN_IN) });
  }

  /** The hands-off setting changed: show or hide the tool, and when it went off sign agents out everywhere it signed them in. */
  async handsOffChanged() {
    const on = this.store.settings.handsOff;
    for (const { mcp } of this.sessions.values()) {
      const tool = this.tools.get(mcp)?.get('account');
      if (tool && tool.enabled !== on) tool.update({ enabled: on });
    }
    if (on) return;
    for (const origin of this.accounts.takeBack()) await clearSignIn(origin);
  }

  /**
   * Lets an agent tab use the user's sign-in on a site. Asked the first time, even for liberal agents: this is the one thing
   * that gives an agent more than the web gives anyone. "Always" remembers the site (Settings → Agents & MCP), and hands-off
   * covers most sites at once.
   * @param {import('./tabs.js').Tab} tab @param {string} agent @param {string} site
   */
  async shareSignIn(tab, agent, site) {
    await this.permitSignIn(tab, agent, site, `use your signed-in ${site} session`);
    // Remembered for good: the copied cookies stay in the agent profile too.
    this.lend(site);
    if (this.handsOff(agent)) this.accounts.note(`https://${site}`, '', agent, false);
    return copySignIn(site);
  }

  /** This tab, the tab that opened it and the tabs it opened: pages that can hold on to each other. @param {import('./tabs.js').Tab} tab */
  family(tab) {
    return [...this.tabs.all.values()].filter((t) => !t.wc.isDestroyed() && !t.sleeping && (t === tab || t.id === tab.opener || t.opener === tab.id));
  }

  /** @param {import('./tabs.js').Tab} tab */
  noGoogleScript(tab) {
    if (isGoogleAccounts(tab.wc.getURL())) throw new Refused('Scripts are off on Google’s sign-in pages. Use read and click.');
  }

  /**
   * Before an agent's script runs on a page outside localhost: refused where it could read or fill a secret, or use a
   * sign-in the user lent. From here on the page counts as scripted (see markScripted).
   * @param {import('./tabs.js').Tab} tab
   */
  async allowScript(tab) {
    if (this.withUser(tab.id)) throw new Refused('The user is busy in this tab. Wait until they are done.');
    this.noGoogleScript(tab);
    const site = wholeSite(tab.wc.getURL());
    if (!this.full && [...this.store.settings.signInLent, ...this.store.settings.signInSites].some((lent) => wholeSite(`https://${lent}`) === site)) {
      throw new Refused(`Scripts are off on ${site}: the user lent you their sign-in there. Use read, click and type.`);
    }
    const family = this.family(tab);
    for (const t of family) {
      if (await hasSecrets(t.wc)) throw new Refused('This page has, or had, a password, card or code field, so scripts are off here. Use read, click, type and screenshot; for the field itself, call handoff.');
      if (await showsKeys(t.wc)) throw new Refused('This page shows an API key, so scripts are off here. Use read, click, type and screenshot; the key itself stays hidden.');
    }
    for (const t of family) await this.scripted(t);
  }

  /** @param {import('./tabs.js').Tab} tab */
  async scripted(tab) {
    tab.scripted = true;
    await markScripted(tab.wc);
  }

  /**
   * Before a person types into a tab: load it again if an agent's script ran there, so nothing it left behind is listening.
   * @param {import('./tabs.js').Tab} tab
   */
  async cleanForUser(tab) {
    for (const t of this.family(tab)) {
      if (!t.scripted && !(await wasScripted(t.wc))) continue;
      t.wc.reload();
      await settled(t.wc);
    }
  }

  /** The names of the user's keys for this page. @param {import('./tabs.js').Tab} t */
  keysHere(t) {
    const names = this.accounts.vault.keysFor(t.wc.getURL());
    return names.length ? `The user's keys for this site: ${names.join(', ')}. For one of those, call type with key instead of text. ` : '';
  }

  /**
   * Type one of the user's API keys, by name. It only goes into the sites they saved it for, and no answer ever shows it.
   * @param {import('./tabs.js').Tab} t @param {string} agent @param {string} ref @param {string} name @param {{ target?: string }} ctx
   */
  async typeKey(t, agent, ref, name, ctx) {
    const url = t.wc.getURL();
    if (this.restricted.getStore()) throw new Refused('Keys are not for models on this computer.');
    if (!/^https:/.test(url) && !isLocalDev(url)) throw new Refused('Keys go into https pages only: anyone on the way could read them.');
    if (!this.accounts.vault.keysFor(url).some((k) => k.toLowerCase() === name.toLowerCase())) throw new Refused(`No key "${name}" for ${siteOf(url)}. ${this.keysHere(t)}The user saves keys in Settings, Passwords.`);
    if (t.scripted || await wasScripted(t.wc)) throw new Refused('A script of yours ran on this page and could see the key. Reload the page, then try again without scripts.');
    const target = await pageCall(t.wc, 'target', ref);
    if (!target) throw new Refused(`No control ${ref} on this page. Call read again.`);
    ctx.target = target.label;
    const action = `type your key "${name}" into "${target.label}"`;
    await this.approve(t, agent, action);
    // A plain field may be a comment or a message that others read.
    if (!target.protected && !(await this.ask(t, agent, action, { once: true }))) throw new Refused('The user said no.');
    const { origin } = new URL(url);
    const field = await pageCall(t.wc, 'focus', ref, true).catch(() => null);
    if (!field || !t.wc.getURL().startsWith(`${origin}/`)) throw new Refused('The page changed while waiting. Call read again.');
    const value = this.accounts.vault.useKey(name, url);
    this.filled.add(value);
    await cdp.insertText(t.wc, value);
    await ready(t.wc);
    return text(`The key "${name}" is in "${field.label}"; you never see it.`);
  }

  /** Who fills a protected field in. */
  whoFills() {
    return !this.restricted.getStore() && this.store.settings.handsOff ? 'Use the account tool: it fills passwords in without showing them. For a sign-in code, use do=code. For a card, call handoff.' : 'Ask the user to fill it in.';
  }

  /** Take what is in a page's secret fields out of a tool's answer. @param {number | undefined} tabId @param {any} result */
  async hideSecrets(tabId, result) {
    const tab = tabId === undefined ? undefined : this.tabs.get(tabId);
    const texts = Array.isArray(result?.content) ? result.content.filter((/** @type {any} */ c) => c.type === 'text') : [];
    // A site can show a new password again on a later page ("Your password is ...").
    if (this.filled.size) for (const part of texts) part.text = withoutSecrets(part.text, [...this.filled]);
    // A developer working on their own page sees everything; anywhere else a key shown as text stays with the user.
    if (!tab || tab.wc.isDestroyed() || !isLocalDev(tab.wc.getURL())) for (const part of texts) part.text = withoutKeys(part.text);
    // While a dialog is open the page can't answer, and no tool can read it either.
    if (!tab || tab.sleeping || tab.wc.isDestroyed() || tab.wc.isCrashed() || !tab.wc.getURL() || isLocalDev(tab.wc.getURL()) || cdp.openDialog(tab.wc)) return;
    if (!texts.length) return;
    const secrets = await secretValues(tab.wc);
    if (secrets.length) for (const part of texts) part.text = withoutSecrets(part.text, secrets);
  }

  /**
   * A click or key that opened a popup (a "Sign in with Google" window): tell the agent which tab it is.
   * @param {number | undefined} tabId @param {any} result
   */
  announcePopups(tabId, result) {
    if (tabId === undefined || !Array.isArray(result?.content)) return;
    for (const note of this.fileNotes.get(tabId) ?? []) result.content.push({ type: 'text', text: note });
    this.fileNotes.delete(tabId);
    for (const popup of this.tabs.all.values()) {
      if (popup.opener !== tabId || popup.announced) continue;
      popup.announced = true;
      result.content.push({ type: 'text', text: `\nA new tab opened from tab ${tabId} (a link or a sign-in popup): tab ${popup.id}, ${siteOf(this.urlOf(popup)) || 'loading'}. Read it and act there; for a login only the user can do, call handoff with tab ${popup.id}, then come back to tab ${tabId}.` });
    }
  }

  /**
   * Hand a tab to the user for something only a person should do. Resolves when they click Done (or `cleared`
   * reports the job done by itself), with their note for the agent; `done` is false if they cancel or agents are stopped.
   * They can ask for more time, up to HANDOFF_MAX_MS. When time runs out the agent goes on without the answer (`later`),
   * and the request stays open: see tellLater.
   * @param {import('./tabs.js').Tab} tab @param {string} agent @param {string} action @param {() => Promise<boolean>} [cleared]
   * @returns {Promise<{ done: boolean, note: string, later?: boolean }> & { id: string }}
   */
  handoff(tab, agent, action, cleared) {
    return this.askUser(tab, agent, action, 'handoff', cleared);
  }

  /**
   * Out of time: the agent stops waiting, the user doesn't have to hurry. The tab stays theirs until they answer, and the
   * agent hears about it with its next call, also after it connected again.
   * @param {string} id @param {(answer: { done: boolean, note: string, later?: boolean }) => void} release
   */
  park(id, release) {
    const request = this.pending.get(id);
    if (!request) return;
    const connId = this.conn.getStore() ?? this.tabs.get(request.tabId)?.agentId ?? '';
    Object.assign(request, { parked: true, until: 0, resolve: (/** @type {boolean} */ done, note = '') => {
      request.stop?.();
      this.answered.push({ agent: request.agent, connId, tabId: request.tabId, action: request.action, done, note });
      if (this.answered.length > ANSWERED_MAX) this.answered.shift();
    } });
    release({ done: false, note: '', later: true });
    this.changed();
  }

  /**
   * Answers that came after their agent stopped waiting: said with the next result of the agent that asked, or of a new
   * connection of the same app once that one is gone, which then gets the tab. @param {string} agent @param {string} connId @param {any} result
   */
  tellLater(agent, connId, result) {
    if (!this.answered.length || !Array.isArray(result?.content)) return;
    const alive = new Set([...this.sessions.values()].map(({ mcp }) => this.connections.get(mcp)));
    const mine = this.answered.filter((a) => a.connId === connId || (a.agent === agent && !alive.has(a.connId)));
    if (!mine.length) return;
    this.answered = this.answered.filter((a) => !mine.includes(a));
    for (const { tabId, action, done, note } of mine) {
      const tab = this.tabs.get(tabId);
      if (tab?.owner === 'agent') Object.assign(tab, { agentId: connId, agentDone: 0, lastUsed: Date.now() });
      result.content.push({ type: 'text', text: `\nThe user ${done ? 'has done' : 'can’t do'} what you asked earlier: ${action}.${note ? ` Their note: ${note}` : ''}${tab?.owner === 'agent' ? ` It is in tab ${tabId}, which is yours again.` : ''}` });
    }
  }

  /**
   * Wait for the user to do something: in the tab (a handoff, which leaves the tab to them), or type a code, which comes back as the note.
   * @param {import('./tabs.js').Tab} tab @param {string} agent @param {string} action @param {'handoff' | 'code'} kind @param {() => Promise<boolean>} [cleared] @param {string} [asks]  What to type, when it isn't a code.
   * @returns {Promise<{ done: boolean, note: string, later?: boolean }> & { id: string }}
   */
  askUser(tab, agent, action, kind, cleared, asks) {
    const id = crypto.randomUUID();
    const started = Date.now();
    const answered = new Promise((resolve) => {
      /** @type {NodeJS.Timeout | undefined} */
      let poll;
      const late = () => (kind === 'handoff' ? this.park(id, resolve) : this.answer(id, false));
      let timer = setTimeout(late, HANDOFF_TIMEOUT_MS);
      const request = {
        id, tabId: tab.id, agent, action, kind, site: siteOf(tab.wc.getURL()) || undefined, started, until: started + HANDOFF_TIMEOUT_MS, auto: Boolean(cleared), asks,
        extend: () => {
          request.until = Math.min(request.until + HANDOFF_EXTEND_MS, started + HANDOFF_MAX_MS);
          clearTimeout(timer);
          timer = setTimeout(late, request.until - Date.now());
        },
        stop: () => { clearTimeout(timer); clearInterval(poll); },
        resolve: (/** @type {boolean} */ ok, note = '') => { request.stop(); resolve({ done: ok, note }); },
      };
      this.pending.set(id, request);
      if (cleared) poll = setInterval(() => void cleared().then((done) => done && this.answer(id, true), () => {}), 1000);
      if (this.control) this.control.attention(tab.id, sentence(action), id, `${agent} needs you`, kind === 'code' ? 'code' : undefined, asks);
      else this.tabs.activate(tab.id);
      // The person gets the pictures the agent did without.
      if (kind === 'handoff' && !this.store.settings.agentPictures) void runInPage(tab.wc, GUARD_WORLD, 'for (const i of document.images) if (!i.naturalWidth) i.src = i.src').catch(() => {});
      this.changed();
    });
    // The tab stays awake while you are at it, however long that takes.
    tab.busy++;
    void answered.then(() => { tab.busy--; });
    return Object.assign(answered, { id });
  }

  /** What an agent is told when a handoff ends. @param {import('./tabs.js').Tab} t @param {{ done: boolean, note: string, later?: boolean }} answer */
  async handoffResult(t, { done, note, later }) {
    if (later) return LATER;
    await settled(t.wc);
    const said = note ? `\nThe user's note: ${note}` : '';
    return done ? `The user is done. Now: ${t.wc.getTitle()} ${t.wc.getURL()}${said}` : `The user didn’t finish (they cancelled).${said}`;
  }

  /** "More time" on a handoff or a code. @param {string} id */
  extend(id) {
    const request = this.pending.get(id);
    if (!request?.extend) return;
    request.extend();
    this.changed();
  }

  /** After a load: if the page ended up on a blocked site (a redirect), leave it. @param {import('./tabs.js').Tab} t */
  async leaveBlocked(t) {
    const url = t.wc.getURL();
    const closed = this.googleClosed(t);
    if (this.siteRule(url) !== 'block' && !closed) return;
    await t.wc.loadURL('about:blank').catch(() => {});
    if (closed) throw new Refused(`The user's Google sign-in was lent to sign in to other sites, not to open ${siteOf(url)}.`);
    throw new Refused(`The page went to ${siteOf(url)}, where the user blocked agents.`);
  }

  /** Before another page of a site that keeps showing human checks: wait, so agents don't hurry it. @param {string} url */
  async slowDown(url) {
    const ms = this.pace.wait(siteOf(url), Date.now());
    if (ms) await sleep(ms);
  }

  /** The page as the human-check detector sees it. @param {import('./tabs.js').Tab} t */
  async pageCheck(t) {
    if (t.wc.isDestroyed()) return null;
    const frames = t.wc.mainFrame.framesInSubtree.map((f) => f.url);
    const length = await runInPage(t.wc, 1001, 'document.body ? document.body.innerText.length : 0').catch(() => 0);
    return humanCheck({ title: t.wc.getTitle(), url: t.wc.getURL(), frames, textLength: Number(length) || 0 });
  }

  /**
   * After a page loads: a blocking human check that doesn't pass by itself goes to the user, and the call waits.
   * @param {import('./tabs.js').Tab} t @param {string} agent @returns {Promise<string>} a note for the agent, or ''
   */
  async passCheck(t, agent) {
    // A dialog stops the page: report it instead of reading the page (which would wait for the dialog).
    const open = cdp.openDialog(t.wc);
    if (open) return `\nThe page opened ${dialogText(open)} Answer it with the dialog tool.`;
    let check = await this.pageCheck(t);
    if (check && !check.blocking) return `\nThis page has a ${check.provider} human check. Don't touch it: fill in everything else, then call handoff and leave the tab alone until the user is done.`;
    // Many pass by themselves: nothing touches the page as long as it is still working.
    const look = () => (t.wc.isDestroyed() ? '' : JSON.stringify([t.wc.getTitle(), t.wc.getURL(), t.wc.isLoading(), t.wc.mainFrame.framesInSubtree.length]));
    const seen = { started: Date.now(), moved: Date.now() };
    for (let last = look(); check?.blocking && checkWorking(seen, Date.now()); check = await this.pageCheck(t)) {
      await sleep(CHECK_LOOK_MS);
      const now = look();
      if (now !== last) seen.moved = Date.now();
      last = now;
    }
    if (!check?.blocking) return '';
    const provider = check.provider;
    const site = siteOf(t.wc.getURL());
    if (this.pace.giveUp(site, Date.now())) return `\n${site} keeps showing a ${provider} human check, also after the user passed it. Don't try this site again now: use another source, or tell the user.`;
    this.pace.add(site, Date.now());
    await this.cleanForUser(t);
    const { done, later } = await this.handoff(t, agent, `complete the ${provider} check`, async () => !(await this.pageCheck(t))?.blocking);
    if (later) return `\nA ${provider} human check came up. ${LATER}`;
    await settled(t.wc);
    return done ? `\nA ${provider} human check came up; the user completed it.` : `\nA ${provider} human check is still waiting for the user. Call read later.`;
  }

  /** The user's answer from the agent bar, with their note for the agent on a handoff. @param {string} id @param {boolean} allowed @param {string} [note] */
  answer(id, allowed, note = '') {
    const request = this.pending.get(id);
    if (!request) return;
    this.pending.delete(id);
    request.resolve(allowed, note.trim().slice(0, HANDOFF_NOTE_CHARS));
    this.control?.resolved?.(id);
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

  /** @param {Omit<LogEntry, 'at' | 'id'>} entry @returns {LogEntry} */
  record(entry) {
    const saved = { ...entry, id: this.nextLogId++, at: Date.now() };
    this.log.push(saved);
    if (this.log.length > LOG_LIMIT) {
      for (const gone of this.log.splice(0, this.log.length - LOG_LIMIT)) this.shots.delete(gone.id);
    }
    this.saveLog();
    this.emit('recorded', saved);
    this.changed();
    return saved;
  }

  /** @returns {LogEntry[]} */
  loadLog() {
    try {
      return cleanLog(JSON.parse(fs.readFileSync(this.logFile, 'utf8')), LOG_LIMIT);
    } catch {
      return [];
    }
  }

  /** Write the log a moment after the last change (screenshots stay in memory). */
  saveLog() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      const data = JSON.stringify(this.log.map(({ shot, ...rest }) => rest));
      fs.promises.writeFile(this.logFile, data, { mode: 0o600 }).catch((error) => console.error('Saving the agent log failed:', error));
    }, 1000);
  }

  /** Forget what agents did: all of it, or one agent's or a stretch of time. @param {import('../shared/timeline.js').Which} [which] */
  clearLog(which = {}) {
    for (const e of this.log) if (matches(e, which)) this.shots.delete(e.id);
    this.log = this.log.filter((e) => !matches(e, which));
    this.saveLog();
    this.emit('cleared', which);
    this.changed();
  }

  // ---------- flows ----------

  /** What a flow works with: every tool as a function, under the flow's name, with the same checks and questions as for an agent. @param {string} name @param {{ restricted: boolean }} opts */
  hands(name, { restricted }) {
    const mcp = this.buildServer({ name, restricted });
    const conn = /** @type {string} */ (this.connections.get(mcp));
    return {
      conn,
      /** @param {string} tool @param {Record<string, unknown>} args */
      call: async (tool, args) => {
        const r = await /** @type {(args: any) => Promise<any>} */ (this.handlers.get(mcp)?.get(tool))(args);
        return { error: Boolean(r.isError), text: r.content.map((/** @type {{ text?: string }} */ c) => c.text ?? '').join('\n') };
      },
      /** The ref of a control, or '' while it isn't there. @param {number} tab @param {import('../shared/flows.js').Spot} spot @returns {Promise<string>} */
      // A page that is just going away never answers: ask the next one.
      find: (tab, spot) => Promise.race([this.conn.run(conn, async () => pageCall((await this.usableTab(tab)).wc, 'seek', spot)), sleep(SPOT_MS).then(() => '')]),
      done: () => this.finished(mcp),
    };
  }

  /** An agent tab changes hands, between a flow and the agent that runs or fixes it. @param {number} id @param {string} conn */
  give(id, conn) {
    const tab = this.tabs.get(id);
    if (tab?.owner !== 'agent') return;
    tab.agentId = conn;
    tab.agentDone = 0;
    tab.lastUsed = Date.now();
  }

  /** How to find the controls of a call again, for a flow. Asked before the click, which may take the page away. @param {string} tool @param {Record<string, unknown>} args @returns {Promise<Record<string, import('../shared/flows.js').Spot>>} */
  async spots(tool, args) {
    const tab = typeof args.tab === 'number' ? this.tabs.get(args.tab) : undefined;
    if (!isStep(tool) || !tab || !this.reachable(tab) || tab.sleeping || tab.wc.isDestroyed() || tab.wc.isCrashed() || this.withUser(tab.id) || cdp.openDialog(tab.wc)) return {};
    /** @type {Record<string, import('../shared/flows.js').Spot>} */
    const spots = {};
    for (const key of refArgs(args)) {
      const spot = await Promise.race([pageCall(tab.wc, 'spotOf', args[key]).catch(() => null), sleep(SPOT_MS)]);
      if (spot) spots[key] = { ...spot, name: withoutKeys(spot.name), ...(spot.row ? { row: withoutKeys(spot.row) } : {}) };
    }
    return spots;
  }

  /** Tells whoever keeps flows what an agent just did. What is typed goes on without keys and filled-in secrets. @param {{ conn: string, agent: string, tool: string, tab?: number, args: Record<string, unknown>, spots: Record<string, import('../shared/flows.js').Spot> }} what */
  did(what) {
    const tab = what.tab === undefined ? undefined : this.tabs.get(what.tab);
    if (!tab || tab.wc.isDestroyed() || refArgs(what.args).some((k) => !what.spots[k])) return;
    const clean = (/** @type {unknown} */ v) => (typeof v === 'string' ? withoutKeys(withoutSecrets(v, [...this.filled])) : v);
    this.emit('did', { ...what, args: Object.fromEntries(Object.entries(what.args).map(([k, v]) => [k, clean(v)])), url: withoutKeys(tab.wc.getURL()), mine: tab.owner === 'user' });
  }

  /** A small picture of a tab as a data URL, or '' for pages nobody should keep one of. @param {number} tabId */
  picture(tabId) {
    // A page that is just going away never answers, and one another tab covers may not draw.
    return Promise.race([this.keepsake(tabId), sleep(PICTURE_MS).then(() => '')]);
  }

  /** @param {number} tabId */
  async keepsake(tabId) {
    const tab = this.tabs.get(tabId);
    if (!tab || tab.private || tab.internal || tab.sleeping || tab.wc.isDestroyed() || this.withUser(tabId) || cdp.openDialog(tab.wc) || (!isLocalDev(tab.wc.getURL()) && await hasSecrets(tab.wc))) return '';
    if (tab.owner === 'agent') this.tabs.raise(tab);
    return this.shoot(tab);
  }

  /** Through the DevTools protocol, not capturePage: it works for tabs that aren't on screen, at a small size. @param {import('./tabs.js').Tab} tab */
  async shoot(tab) {
    const restoreWindow = this.tabs.beginCapture(tab);
    const image = await cdp.screenshot(tab.wc, { maxWidth: 480, quality: 55 }).catch(() => null).finally(restoreWindow);
    return image?.data ? `data:image/jpeg;base64,${image.data}` : '';
  }

  /**
   * Keep a small screenshot of the tab after an action, for the timeline.
   * @param {LogEntry} entry @param {number} tabId
   */
  async snap(entry, tabId) {
    const tab = this.tabs.get(tabId);
    if (!tab || tab.private || tab.internal || tab.wc.isDestroyed() || this.withUser(tabId)) return;
    const image = await this.shoot(tab);
    if (!image) return;
    this.shots.set(entry.id, image);
    entry.shot = true;
    for (const id of this.shots.keys()) {
      if (this.shots.size <= SHOT_LIMIT) break;
      this.shots.delete(id);
      const old = this.log.find((e) => e.id === id);
      if (old) delete old.shot;
    }
    this.changed();
  }

  // ---------- tools ----------

  /** @param {{ restricted?: boolean, name?: string }} [opts]  name: what the user sees it as, when no app is behind it (a flow). */
  buildServer(opts = {}) {
    const mcp = new McpServer({ name: SERVER, version: '0.1.0' }, { instructions: `${INSTRUCTIONS}${this.store.settings.handsOff && !opts.restricted ? HANDS_OFF_NOTE : ''}`, capabilities: { logging: {} } });
    // The handlers of the single-step tools, so `act` runs each step through exactly the same checks as calling it alone.
    /** @type {Map<string, (args: any) => Promise<any>>} */
    const handlers = new Map();
    /** @type {Map<string, import('@modelcontextprotocol/sdk/server/mcp.js').RegisteredTool>} */
    const registered = new Map();
    this.tools.set(mcp, registered);
    this.handlers.set(mcp, handlers);
    const register = mcp.registerTool.bind(mcp);
    /** @type {any} */ (mcp).registerTool = (/** @type {string} */ name, /** @type {any} */ config, /** @type {any} */ handler) => {
      handlers.set(name, handler);
      const tool = register(name, config, handler);
      registered.set(name, tool);
      return tool;
    };
    const who = () => opts.name ?? agentName(mcp.server.getClientVersion()?.name);
    // One MCP connection: its tabs, names and background handoffs stay its own.
    const connId = crypto.randomUUID();
    this.connections.set(mcp, connId);

    /**
     * Wrap a tool: pause check, activity bar, action log, errors as tool errors.
     * @template {Record<string, unknown>} A
     * @param {string} tool
     * @param {(args: A) => string} describe
     * @param {(args: A, agent: string, ctx: { tab?: number, target?: string, note?: string, hold: (tab: import('./tabs.js').Tab) => void }) => Promise<any>} run
     */
    const guarded = (tool, describe, run) => async (/** @type {A} */ args) => {
      const agent = who();
      const detail = describe(args).slice(0, 200);
      if (this.paused) return fail('The user paused agents in Keiroid. Ask them to resume.');
      const tabId = typeof args.tab === 'number' ? args.tab : undefined;
      const tab = tabId === undefined ? undefined : this.tabs.get(tabId);
      if (tab) {
        tab.activity = { agent, text: `${tool} ${detail}`.trim(), at: Date.now() };
        this.tabs.changed();
      }
      const started = Date.now();
      /** Tabs this call works in: they stay awake until it ends. @type {Set<import('./tabs.js').Tab>} */
      const held = new Set();
      /** @type {(() => void)[]} */
      const stops = [];
      /** @type {(answer: any) => void} */
      let interrupt = () => {};
      const frozen = new Promise((resolve) => { interrupt = resolve; });
      const hold = (/** @type {import('./tabs.js').Tab} */ t) => {
        if (held.has(t)) return;
        held.add(t);
        t.busy++;
        if (DIALOG_PROOF_TOOLS.has(tool) || args.handoff) return;
        stops.push(cdp.onDialog(t.wc, () => setTimeout(() => {
          const open = t.wc.isDestroyed() ? null : cdp.openDialog(t.wc);
          if (open) interrupt(text(`Tab ${t.id} opened ${dialogText(open)} Answer it with the dialog tool.`));
        }, DIALOG_GRACE_MS)));
      };
      if (tab) hold(tab);
      /** For the timeline: tools say here which tab they opened, which control they used, and how it ended. @type {{ tab?: number, target?: string, note?: string, hold: typeof hold }} */
      const ctx = { tab: tabId, hold };
      const where = () => {
        const t = ctx.tab === undefined ? undefined : this.tabs.get(ctx.tab);
        const url = t && !t.wc.isDestroyed() && !t.private && !t.internal ? this.urlOf(t) : '';
        const site = siteOf(url);
        return {
          ...(ctx.tab === undefined ? {} : { tab: ctx.tab }), ...(site && t ? { site, url: withoutKeys(withoutSecrets(url, [...this.filled])).slice(0, 2000), title: withoutKeys(withoutSecrets(t.wc.getTitle(), [...this.filled])).slice(0, 200) } : {}),
          ...(ctx.target ? { target: ctx.target.slice(0, 120) } : {}), ...(ctx.note ? { note: ctx.note.slice(0, 300) } : {}),
        };
      };
      const used = () => {
        const t = ctx.tab === undefined ? undefined : this.tabs.get(ctx.tab);
        if (t?.owner !== 'agent') return;
        t.agentDone = 0;
        const set = this.used.get(mcp) ?? new Set();
        set.add(t.id);
        this.used.set(mcp, set);
      };
      try {
        const spots = opts.name ? {} : await this.conn.run(connId, () => this.spots(tool, args));
        const result = await this.conn.run(connId, () => this.restricted.run(Boolean(opts.restricted), () => Promise.race([run(args, agent, ctx), frozen])));
        used();
        if (!opts.name && !result.isError) this.did({ conn: connId, agent, tool, tab: ctx.tab, args, spots });
        await this.hideSecrets(ctx.tab, result);
        this.announcePopups(ctx.tab, result);
        this.tellLater(agent, connId, result);
        // A flow only does what the user saved.
        if (!opts.name) this.beenTo(connId, ctx.tab);
        const entry = this.record({ agent, tool, detail, result: 'ok', ms: Date.now() - started, tokens: answerTokens(result), ...where(), ...this.control?.load?.() });
        if (SHOT_TOOLS.has(tool) && ctx.tab !== undefined) void this.snap(entry, ctx.tab);
        return result;
      } catch (error) {
        used();
        const refused = error instanceof Refused || error instanceof keiro.KeiroError;
        ctx.note = (error instanceof Error ? error.message : String(error)).split('\n')[0];
        this.record({ agent, tool, detail, result: refused ? 'denied' : 'error', ms: Date.now() - started, ...where(), ...this.control?.load?.() });
        if (!refused) console.error(`Agent tool ${tool} failed:`, error);
        return fail(withoutKeys(error instanceof Error ? error.message : String(error)));
      } finally {
        for (const t of held) t.busy--;
        for (const stop of stops) stop();
      }
    };

    const tab = z.union([
      z.number().int(),
      z.string().min(1).max(30).transform((name, ctx) => {
        const id = this.tabNames.get(`${connId}:${name}`);
        const found = id === undefined ? undefined : this.tabs.get(id);
        if (id === undefined || !found || !this.reachable(found)) {
          ctx.issues.push({ code: 'custom', message: `No tab named "${name}". Use the id from open or tabs.`, input: name });
          return z.NEVER;
        }
        return id;
      }),
    ]).describe('Tab id from open or tabs, or the name given to open');
    const ref = z.string().regex(/^e\d+$/).describe('Control ref from read, like e12');

    mcp.registerTool('search', {
      description: 'Search the web with KeiroLabs.',
      inputSchema: { query: z.string().min(1).max(500) },
      annotations: { readOnlyHint: true, openWorldHint: true },
    }, guarded('search', (a) => a.query, async ({ query }) => {
      const key = this.store.secret('keiroKey');
      // No key: Keiro Free (keyless Lite, a few a day).
      const zdr = this.store.settings.keiroZdr;
      const results = key ? await (this.store.settings.keiroSearch === 'lite' ? keiro.lite : keiro.search)(key, query, zdr) : await keiro.lite('', query);
      return text(results.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet.slice(0, 500)}`).join('\n') || 'No results.');
    }));

    mcp.registerTool('extract', {
      description: 'Get a page as clean markdown through KeiroLabs, without opening a tab.',
      inputSchema: { url: z.string().url() },
      annotations: { readOnlyHint: true, openWorldHint: true },
    }, guarded('extract', (a) => a.url, async ({ url }, agent) => {
      this.checkSite(url);
      await this.takeAlong(url, agent, connId);
      if (isPrivateHost(new URL(url).hostname)) throw new Refused('That page is on this computer or its own network. Open it in a tab instead.');
      const page = await keiro.extract(this.store.secret('keiroKey'), url, this.store.settings.keiroZdr);
      return text(formatRead({ title: page.title, url: page.url, markdown: page.content ?? '', elements: [], warnings: [], hiddenCount: 0 }));
    }));

    mcp.registerTool('crawl', {
      description: 'Read a page the cheap way: plain HTTP first (fast, no tab), the site’s llms.txt at a site root, then KeiroLabs extract or a browser tab only if the page needs JavaScript. Best for reading many pages.',
      inputSchema: { url: z.string().url(), max_chars: z.number().int().min(1000).max(200_000).optional() },
      annotations: { readOnlyHint: true, openWorldHint: true },
    }, guarded('crawl', (a) => a.url, async ({ url, max_chars }, agent) => {
      await this.takeAlong(this.allowedUrl(url), agent, connId);
      let privateTarget = false;
      const fetched = await crawl(url).catch((error) => { privateTarget = error instanceof PrivateAddressError; return null; });
      if (fetched) {
        this.checkSite(fetched.url);
        const note = fetched.via === 'llms.txt' ? 'From the site’s llms.txt.' : 'Read over HTTP without a browser: text hidden by stylesheets may be included.';
        return text(`${note}
${formatRead({ title: fetched.title, url: fetched.url, markdown: fetched.markdown, elements: [], warnings: [], hiddenCount: 0 }, max_chars)}`);
      }
      // A browser tab has no private-address guard of its own: a plain-HTTP refusal on localhost is a dev server
      // (fine to open in a tab), but cloud metadata endpoints are refused outright.
      if (privateTarget) {
        const host = new URL(url).hostname;
        if (isMetadataHost(host)) throw new Refused(`${host} is a cloud metadata endpoint, which agents never reach.`);
      }
      const key = this.store.secret('keiroKey');
      // A page on this computer or its own network is never sent to KeiroLabs: its address would leave the computer.
      if (key && !privateTarget) {
        const page = await keiro.extract(key, url, this.store.settings.keiroZdr);
        this.checkSite(page.url || url);
        return text(`Read with KeiroLabs extract.
${formatRead({ title: page.title, url: page.url, markdown: page.content ?? '', elements: [], warnings: [], hiddenCount: 0 }, max_chars)}`);
      }
      this.tabs.capAgentTabs(AGENT_TAB_CAP);
      const opened = this.tabs.create(this.allowedUrl(url), { owner: 'agent', agent, agentId: connId, activate: false });
      try {
        await ready(opened.wc);
        await this.leaveBlocked(opened);
        const page = await readPage(opened.wc);
        this.remember(opened.id, page);
        return text(`Needed a browser tab.
${formatRead(page, max_chars)}`);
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
      const names = (/** @type {number} */ id) => [...this.tabNames]
        .filter(([key, tabId]) => tabId === id && key.startsWith(`${connId}:`))
        .map(([key]) => `  [${key.slice(connId.length + 1)}]`).join('');
      return text(rows.map((t) => `${t.id}${t.id === this.tabs.activeId ? '*' : ' '} ${kind(t)}  ${t.restore?.entries[t.restore.index]?.title ?? t.wc.getTitle()}  ${t.restore?.entries[t.restore.index]?.url ?? t.wc.getURL()}${names(t.id)}`).join('\n') || 'No tabs yet. Use open.');
    }));

    mcp.registerTool('open', {
      description: 'Open a URL (or search words) in a new agent tab and return the page as read would.',
      inputSchema: {
        url: z.string().min(1).max(4000), max_chars: z.number().int().min(1000).max(200_000).optional(),
        name: z.string().regex(/^[a-z][\w-]{0,29}$/i).optional().describe('A name to use for this tab instead of its id'),
        signed_in: z.boolean().optional().describe("Use the user's sign-in on this site. They are asked first; passwords stay off limits"),
      },
    }, guarded('open', (a) => a.url, async ({ url, max_chars, name, signed_in }, agent, ctx) => {
      const target = this.allowedUrl(url);
      await this.takeAlong(target, agent, connId);
      await this.slowDown(target);
      this.tabs.capAgentTabs(AGENT_TAB_CAP);
      const opened = this.tabs.create(signed_in ? 'about:blank' : target, { owner: 'agent', agent, agentId: connId, activate: false });
      ctx.hold(opened);
      ctx.tab = opened.id;
      // Before the page can open one: an alert as it loads would freeze the read below.
      await cdp.watchDialogs(opened.wc).catch(() => {});
      if (signed_in) {
        try {
          const site = siteOf(target);
          if (!site) throw new Refused('Signed-in tabs need an http(s) page.');
          this.checkSite(target);
          await this.shareSignIn(opened, agent, site);
        } catch (error) {
          this.tabs.close(opened.id);
          throw error;
        }
        void opened.wc.loadURL(target).catch(() => {});
      }
      ctx.tab = opened.id;
      if (name) this.tabNames.set(`${connId}:${name}`, opened.id);
      opened.activity = { agent, text: `open ${url}`, at: Date.now() };
      await ready(opened.wc);
      await this.leaveBlocked(opened).catch((error) => { this.tabs.close(opened.id); throw error; });
      const note = await this.passCheck(opened, agent);
      const page = await readPage(opened.wc);
      this.remember(opened.id, page);
      return text(`Tab ${opened.id}${note}\n${formatRead(page, max_chars)}`);
    }));

    mcp.registerTool('read', {
      description: 'Read a tab as a person sees it: clean markdown plus controls with refs, the ones on screen and one screen below. Hidden text is removed and reported. all=true lists every control; find="text" returns only the controls and the passages of text containing it, anywhere on the page. Refs stay the same while the control stays on the page. mode="changes" returns only what changed since your last read of this tab.',
      inputSchema: { tab, mode: z.enum(['auto', 'article', 'full', 'changes']).optional(), max_chars: z.number().int().min(1000).max(200_000).optional(), all: z.boolean().optional(), find: z.string().max(100).optional() },
      annotations: { readOnlyHint: true },
    }, guarded('read', (a) => `tab ${a.tab}`, async ({ tab: id, mode, max_chars, all, find }) => {
      const t = await this.usableTab(id);
      // A short, capped settle so a read taken right after data starts loading doesn't catch placeholders.
      await ready(t.wc, { netIdleMs: 150, netCapMs: 1000, quietMs: 150, quietCapMs: 800 });
      const page = await readPage(t.wc, mode === 'changes' ? 'auto' : mode, { all, find });
      const before = this.seen.get(t.id);
      if (!find) this.remember(t.id, page);
      if (mode === 'changes' && before && !find) {
        const result = describeChanges(before, page);
        if (result) return text(result.text);
      }
      if (find) page.markdown = passagesWith(page.markdown, find);
      return text(formatRead(page, max_chars));
    }));

    mcp.registerTool('click', {
      description: 'Click a control with a real mouse click.',
      inputSchema: { tab, ref },
    }, guarded('click', (a) => a.ref, async ({ tab: id, ref: r }, agent, ctx) => {
      const t = await this.usableTab(id);
      const target = await pageCall(t.wc, 'target', r);
      if (!target) throw new Refused(`No control ${r} on this page. Call read again.`);
      ctx.target = target.label;
      this.notACheck(target.label);
      await this.approve(t, agent, `click "${target.label}"`, { says: target.says });
      // The page can move while the user decides: find the control again, and refuse to click through an overlay.
      const fresh = await pageCall(t.wc, 'target', r).catch(() => null);
      if (!fresh) throw new Refused(`Control ${r} went off the page while waiting. Call read again.`);
      if ((this.paying(t.wc.getURL(), fresh.says) || this.final(t.wc.getURL(), fresh.says)) && fresh.says.join() !== target.says.join()) throw new Refused(`"${fresh.label}" changed while waiting. Call read again.`);
      if (fresh.covered) throw new Refused(`Something is covering "${fresh.label}" (an overlay or popup), so the click could land on the wrong element. Close it or call read again.`);
      await cdp.click(t.wc, fresh.x, fresh.y);
      await ready(t.wc);
      const check = await this.passCheck(t, agent);
      return text(`Clicked "${fresh.label}". Now: ${t.wc.getTitle()} ${t.wc.getURL()}${check}${await this.afterAction(t)}`);
    }));

    mcp.registerTool('type', {
      description: 'Replace the text in a field. submit=true presses Enter after. key: instead of text, the name of an API key the user saved for this site; it goes in without you seeing it.',
      inputSchema: { tab, ref, text: z.string().max(20_000).optional(), key: z.string().min(1).max(60).optional(), submit: z.boolean().optional() },
    }, guarded('type', (a) => a.ref, async ({ tab: id, ref: r, text: value, key, submit }, agent, ctx) => {
      const t = await this.usableTab(id);
      if (key) return this.typeKey(t, agent, r, key, ctx);
      if (value === undefined) throw new Refused('Give the text to type.');
      const focus = await pageCall(t.wc, 'focus', r);
      if (!focus) throw new Refused(`No control ${r} on this page. Call read again.`);
      ctx.target = focus.label;
      this.notACheck(focus.label);
      if (focus.protected) throw new Refused(`"${focus.label}" is a protected field (password, card or code). ${this.keysHere(t)}${this.whoFills()}`);
      await this.approve(t, agent, `type into "${focus.label}"`, { says: submit ? await pageCall(t.wc, 'pressSays') : [] });
      // Re-focus after approval: the page may have scrolled or moved focus while the user decided.
      const again = await pageCall(t.wc, 'focus', r).catch(() => null);
      if (!again) throw new Refused(`Control ${r} went off the page while waiting. Call read again.`);
      if (again.protected) throw new Refused(`"${again.label}" is a protected field (password, card or code). ${this.whoFills()}`);
      await cdp.insertText(t.wc, value);
      if (submit) await cdp.key(t.wc, parseKey('Enter'));
      await ready(t.wc);
      const check = submit ? await this.passCheck(t, agent) : '';
      return text(`Typed into "${again.label}".${submit ? ` Now: ${t.wc.getTitle()} ${t.wc.getURL()}` : ''}${check}${submit ? await this.afterAction(t) : ''}`);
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
      // Copying a shown password, or pasting what the user copied, would hand it over: only keys that leave the field.
      if (!['Enter', 'Tab', 'Escape'].includes(parsed.key) && (await pageCall(t.wc, 'activeIsProtected'))) {
        throw new Refused(`The focused field is protected. ${this.whoFills()}`);
      }
      if (parsed.modifiers & 6 && parsed.key.toLowerCase() === 'v' && !isLocalDev(t.wc.getURL())) throw new Refused("Agents can't paste: the clipboard is the user's. Use type.");
      await this.approve(t, agent, `press ${key}`, { says: ['Enter', ' '].includes(parsed.key) ? await pageCall(t.wc, 'pressSays') : [] });
      await cdp.key(t.wc, parsed);
      await ready(t.wc);
      return text(`Pressed ${key}.${await this.passCheck(t, agent)}${await this.afterAction(t)}`);
    }));

    mcp.registerTool('account', {
      description: 'Sign in, sign up or fill a form for the user; you never see passwords. login: fill the saved login into the sign-in form on this page. signup: fill a new account form with the user\'s details and a new saved password. fill: put the user\'s details in any form. google: call it before you click a site\'s "Continue with Google" button. code: fill in the one-time code the site just sent the user. confirm: the site mailed a link to confirm the address.',
      inputSchema: { tab, do: z.enum(['login', 'signup', 'fill', 'google', 'code', 'confirm']), username: z.string().max(200).optional().describe('login: which saved login, when there are several'), from: z.enum(['email', 'phone', 'app']).optional().describe('code: where the site sent it (default email); app is an authenticator app') },
    }, guarded('account', (a) => a.do, async ({ tab: id, do: what, username, from }, agent, ctx) => {
      const t = await this.usableTab(id);
      if (!this.handsOff(agent)) throw new Refused('The user has hands-off turned off for you. Call handoff for sign-ins.');
      const said = what === 'code' ? await this.signInCode(t, agent, from ?? 'email') : what === 'confirm' ? await this.confirmAddress(t, agent) : await this.account(t, agent, what, username);
      ctx.target = siteOf(t.wc.getURL());
      return text(said);
    }));

    const stepShapes = z.discriminatedUnion('do', [
      z.object({ do: z.literal('click'), ref }),
      z.object({ do: z.literal('type'), ref, text: z.string().max(20_000), submit: z.boolean().optional() }),
      z.object({ do: z.literal('choose'), ref, option: z.string().max(500) }),
      z.object({ do: z.literal('press'), key: z.string().min(1).max(40) }),
      z.object({ do: z.literal('hover'), ref }),
      z.object({ do: z.literal('wait'), text: z.string().max(500).optional(), selector: z.string().max(500).optional(), gone: z.boolean().optional(), timeout_ms: z.number().int().min(100).max(60_000).optional() }),
    ]);
    mcp.registerTool('act', {
      description: 'Do up to 20 steps in one call, like filling a form: click, type, choose, press, hover or wait, in order. Each step is checked exactly as if called alone. Stops at the first step that fails, and says which. Up to 2 minutes in total.',
      inputSchema: { tab, steps: z.array(stepShapes).min(1).max(20) },
    }, async ({ tab: id, steps }) => {
      const lines = [];
      const started = Date.now();
      for (const [i, step] of steps.entries()) {
        if (Date.now() - started > ACT_DEADLINE_MS) {
          return fail(`${lines.join('\n')}\nStopped before step ${i + 1} of ${steps.length}: the 2 minute limit for one act call ran out.`);
        }
        const { do: name, ...rest } = step;
        const result = await /** @type {NonNullable<ReturnType<typeof handlers.get>>} */ (handlers.get(name))({ tab: id, ...rest });
        const whole = (result.content ?? []).map((/** @type {any} */ c) => (c.type === 'text' ? c.text : '')).join(' ').trim();
        const said = whole.split('\n')[0];
        lines.push(`${i + 1}. ${name}: ${said}`);
        if (result.isError) return fail(`${lines.join('\n')}\nStopped at step ${i + 1} of ${steps.length}${whole ? `: ${whole}` : '.'}`);
        // Carry popup announcements and change notes from the step to the agent.
        if (result.content?.some?.((/** @type {any} */ c) => c.type === 'text' && c.text.startsWith('\nA new tab opened'))) lines.push(whole.split('\n').slice(1).join('\n'));
      }
      return text(lines.join('\n'));
    });

    mcp.registerTool('scroll', {
      description: 'Scroll the page up or down (pixels, default one screen).',
      inputSchema: { tab, direction: z.enum(['up', 'down']), pixels: z.number().int().min(1).max(100_000).optional() },
    }, guarded('scroll', (a) => a.direction, async ({ tab: id, direction, pixels }) => {
      const t = await this.usableTab(id);
      const amount = pixels ?? Math.round(t.view.getBounds().height * 0.85);
      const pos = await pageCall(t.wc, 'scroll', direction === 'down' ? amount : -amount);
      return text(`At ${pos.y} of ${Math.max(0, pos.height - pos.viewport)} px.`);
    }));

    mcp.registerTool('hover', {
      description: 'Move the mouse over a control, for menus and tooltips that open on hover.',
      inputSchema: { tab, ref },
    }, guarded('hover', (a) => a.ref, async ({ tab: id, ref: r }, agent, ctx) => {
      const t = await this.usableTab(id);
      const target = await pageCall(t.wc, 'target', r);
      if (!target) throw new Refused(`No control ${r} on this page. Call read again.`);
      await this.approve(t, agent, `hover "${target.label}"`);
      await cdp.hover(t.wc, target.x, target.y);
      ctx.target = target.label;
      return text(`Hovering "${target.label}". Call read to see what opened.`);
    }));

    mcp.registerTool('drag', {
      description: 'Drag one control onto another with the mouse (sortable lists, sliders, drag and drop).',
      inputSchema: { tab, from: ref, to: ref },
    }, guarded('drag', (a) => `${a.from} → ${a.to}`, async ({ tab: id, from, to }, agent) => {
      const t = await this.usableTab(id);
      const start = await pageCall(t.wc, 'target', from);
      if (!start) throw new Refused(`No control ${from} on this page. Call read again.`);
      if (start.protected) throw new Refused(`"${start.label}" is a protected field (password, card or code).`);
      const end = await pageCall(t.wc, 'target', to);
      if (!end) throw new Refused(`No control ${to} on this page. Call read again.`);
      for (const { label } of [start, end]) this.notACheck(label);
      await this.approve(t, agent, `drag "${start.label}" onto "${end.label}"`);
      // Scrolling the second into view can move the first: measure it again.
      const again = await pageCall(t.wc, 'target', from);
      const kind = await cdp.drag(t.wc, again ?? start, end);
      await settled(t.wc);
      return text(`Dragged "${start.label}" onto "${end.label}"${kind === 'html5' ? ' (drag and drop)' : ''}.`);
    }));

    mcp.registerTool('upload', {
      description: 'Choose files for a file input, by absolute path on this computer. The user is always asked first, with the file names. Files with keys or passwords are refused.',
      inputSchema: { tab, ref, files: z.array(z.string().min(1).max(1000)).min(1).max(10) },
    }, guarded('upload', (a) => `${a.ref} ${a.files.map((f) => path.basename(f)).join(', ')}`, async ({ tab: id, ref: r, files }, agent) => {
      const t = await this.usableTab(id);
      const paths = files.map((f) => this.uploadable(f));
      const input = await pageCall(t.wc, 'fileInput', r);
      if (!input) throw new Refused(`No control ${r} on this page. Call read again.`);
      if (!input.ok) throw new Refused(`"${input.label}" is not a file input.`);
      if (paths.length > 1 && !input.multiple) throw new Refused(`"${input.label}" takes one file.`);
      await this.approve(t, agent, `upload ${paths.join(', ')} to ${siteOf(t.wc.getURL()) || 'this page'}`, { always: true });
      // The user may have taken a while: still the files they said yes to.
      if (files.some((f, i) => this.uploadable(f) !== paths[i])) throw new Refused('A file changed while the user decided. Call upload again.');
      await cdp.setFiles(t.wc, r, paths);
      await ready(t.wc);
      return text(`Chose ${paths.length === 1 ? path.basename(paths[0]) : `${paths.length} files`} for "${input.label}".`);
    }));

    mcp.registerTool('dialog', {
      description: 'See or answer an alert, confirm or prompt the page opened. accept=false dismisses (Cancel); text fills a prompt.',
      inputSchema: { tab, accept: z.boolean().optional().describe('Leave out to only see the dialog'), text: z.string().max(2000).optional() },
    }, guarded('dialog', (a) => (a.accept === undefined ? 'status' : a.accept ? 'accept' : 'dismiss'), async ({ tab: id, accept, text: value }, agent) => {
      const t = await this.usableTab(id, { dialog: true });
      const open = cdp.openDialog(t.wc);
      if (!open) return text('No dialog is open.');
      if (accept === undefined) return text(`${open.type}: "${open.message}"${open.type === 'prompt' ? ` (default "${open.defaultPrompt}")` : ''}`);
      await this.approve(t, agent, `${accept ? 'accept' : 'dismiss'} the ${open.type} "${open.message.slice(0, 80)}"`, { says: accept ? [open.message] : [] });
      await cdp.answerDialog(t.wc, accept, open.type === 'prompt' && accept ? value ?? open.defaultPrompt : undefined);
      await settled(t.wc);
      return text(`${accept ? 'Accepted' : 'Dismissed'} the ${open.type}. Now: ${t.wc.getTitle()} ${t.wc.getURL()}`);
    }));

    mcp.registerTool('wait', {
      description: 'Wait until text or a CSS selector appears on the page (gone=true: until it disappears), until the network goes quiet (network_idle=true), or for the page to finish loading (none of those). A wait that times out is an error, so act stops on it.',
      inputSchema: {
        tab, text: z.string().max(500).optional(), selector: z.string().max(500).optional(), gone: z.boolean().optional(),
        network_idle: z.boolean().optional().describe('Wait until no request is in flight for a moment (data finished loading)'),
        handoff: z.string().max(20).optional().describe('Wait for the user to finish a background handoff'),
        timeout_ms: z.number().int().min(100).max(60_000).optional().describe('Default 10000'),
      },
      annotations: { readOnlyHint: true },
    }, guarded('wait', (a) => a.handoff ? `handoff ${a.handoff}` : a.text ?? a.selector ?? (a.network_idle ? 'network idle' : 'load'), async ({ tab: id, text: needle, selector, gone, network_idle, handoff, timeout_ms }) => {
      const t = await this.usableTab(id, { dialog: Boolean(handoff), handed: Boolean(handoff) });
      const timeout = timeout_ms ?? 10_000;
      const started = Date.now();
      if (handoff) {
        const entry = this.handoffs.get(handoff);
        if (!entry || entry.connId !== connId) throw new Refused(`No background handoff ${handoff}. It may already have been collected.`);
        const answer = await Promise.race([entry.asked, new Promise((resolve) => setTimeout(resolve, timeout, null))]);
        if (!answer) return text(`Still waiting for the user (handoff ${handoff}). Call wait with this handoff again.`);
        this.handoffs.delete(handoff);
        return text(await this.handoffResult(t, /** @type {{ done: boolean, note: string }} */ (answer)));
      }
      if (network_idle) {
        const quiet = await cdp.networkIdle(t.wc, 400, timeout);
        return quiet ? text(`Network quiet after ${Date.now() - started} ms.`) : fail(`Waited ${timeout} ms and requests were still in flight. Call wait network_idle=true again.`);
      }
      if (!needle && !selector) {
        await settled(t.wc, timeout, timeout);
        await cdp.networkIdle(t.wc, 300, Math.min(2500, timeout)).catch(() => false);
        return text(`${t.wc.isLoading() ? 'Still loading' : 'Loaded'} after ${Date.now() - started} ms: ${t.wc.getTitle()} ${t.wc.getURL()}`);
      }
      if (selector && selectorReadsValues(selector) && !isLocalDev(t.wc.getURL()) && await hasSecrets(t.wc)) throw new Refused("A selector can't test what is in a field on this page.");
      const met = await pageCall(t.wc, 'waitFor', needle ?? '', selector ?? '', Boolean(gone), timeout);
      const what = [needle && `"${needle}"`, selector].filter(Boolean).join(' and ');
      return met ? text(`${what} ${gone ? 'gone' : 'there'} after ${Date.now() - started} ms.`) : fail(`Gave up after ${timeout} ms: ${what} ${gone ? 'still there' : 'not there'}.`);
    }));

    mcp.registerTool('pdf', {
      description: 'Save a tab as a PDF in the downloads folder and return its path.',
      inputSchema: { tab, landscape: z.boolean().optional() },
    }, guarded('pdf', (a) => `tab ${a.tab}`, async ({ tab: id, landscape }) => {
      const t = await this.usableTab(id);
      const data = await cdp.pictureOf(t.wc, () => t.wc.printToPDF({ landscape: Boolean(landscape), printBackground: true }));
      const folder = this.downloadsDir();
      fs.mkdirSync(folder, { recursive: true });
      const file = uniquePath(folder, `${safeName(t.wc.getTitle() || siteOf(t.wc.getURL()) || 'page')}.pdf`);
      fs.writeFileSync(file, data);
      return text(`Saved ${file} (${Math.round(data.length / 1024)} KB).`);
    }));

    mcp.registerTool('handoff', {
      description: 'Ask the user to do something only a person should do in a tab: sign in, enter a code, a human check. Tell the user in your reply what you need first. Keiroid shows them the tab, notifies them, and waits until they click Done (3 minutes, longer if they ask for more time). They may leave you a note. If they are away, it stays open and you are told once it is done.',
      inputSchema: {
        tab, task: z.string().min(1).max(200).describe('What the user should do, like "sign in to GitHub"'),
        background: z.boolean().optional().describe('Return at once with an id, so you can keep working; collect the answer with wait handoff=id'),
      },
    }, guarded('handoff', (a) => a.task, async ({ tab: id, task, background }, agent, ctx) => {
      const t = await this.usableTab(id);
      // The agent's client shows this as a log line in its chat; the user also gets Keiroid's own notification.
      void mcp.server.sendLoggingMessage({ level: 'warning', logger: SERVER, data: `Waiting for you in Keiroid: ${task}. Open the tab, then click Done (or leave a note).` }).catch(() => {});
      await this.cleanForUser(t);
      const asked = this.handoff(t, agent, task);
      const started = Date.now();
      if (background) {
        const short = asked.id.slice(0, 8);
        this.handoffs.set(short, { asked, connId });
        ctx.note = 'Asked in the background';
        return text(`Waiting for the user in tab ${id} (handoff ${short}). Keep working elsewhere, and call wait with handoff="${short}" when you need the answer.`);
      }
      const answer = await asked;
      ctx.note = answer.done ? `You finished in ${duration(Date.now() - started)}` : `Not finished after ${duration(Date.now() - started)}`;
      return text(await this.handoffResult(t, answer));
    }));

    mcp.registerTool('navigate', {
      description: 'Go to a URL in a tab, or back / forward / reload. hard=true ignores the browser cache (a fresh copy from the server): use it when a normal reload shows an old page.',
      inputSchema: { tab, to: z.string().min(1).max(4000).describe('A URL, search words, or back | forward | reload'), hard: z.boolean().optional().describe('Bypass the browser cache') },
    }, guarded('navigate', (a) => a.to, async ({ tab: id, to, hard }, agent) => {
      const t = await this.usableTab(id);
      const target = ['back', 'forward', 'reload'].includes(to) ? '' : this.allowedUrl(to);
      if (target) await this.takeAlong(target, agent, connId);
      await this.approve(t, agent, `go to ${to}`);
      await this.slowDown(target || t.wc.getURL());
      const history = t.wc.navigationHistory;
      if (target && hard) {
        await cdp.send(t.wc, 'Network.enable').catch(() => {});
        await cdp.send(t.wc, 'Network.setCacheDisabled', { cacheDisabled: true }).catch(() => {});
      }
      try {
        if (to === 'back') history.goBack();
        else if (to === 'forward') history.goForward();
        else if (to === 'reload') { if (hard) t.wc.reloadIgnoringCache(); else t.wc.reload(); }
        else void t.wc.loadURL(target).catch(() => {});
        await settled(t.wc);
      } finally {
        if (target && hard) await cdp.send(t.wc, 'Network.setCacheDisabled', { cacheDisabled: false }).catch(() => {});
      }
      await ready(t.wc);
      await this.leaveBlocked(t);
      const check = await this.passCheck(t, agent);
      return text(`Now: ${t.wc.getTitle()} ${t.wc.getURL()}${hard ? ' (cache bypassed)' : ''}${check}`);
    }));

    mcp.registerTool('screenshot', {
      description: 'See a tab as an image, in CSS pixels at most 1280 wide. full=true takes the whole page (up to 8000 px tall); scale shrinks the image. Set viewport { width, height, mobile, dpr } or a device name to see the page at an exact width, like 375 or 768 for a phone or tablet: the layout really is that size, and the tab is put back afterwards.',
      inputSchema: {
        tab, full: z.boolean().optional(), scale: z.number().min(0.1).max(1).optional(),
        device: z.string().max(40).optional().describe('A device preset id, like iphone-15 or ipad-air'),
        viewport: z.object({
          width: z.number().int().min(200).max(4096).optional(),
          height: z.number().int().min(200).max(4096).optional(),
          mobile: z.boolean().optional(),
          dpr: z.number().min(1).max(4).optional(),
        }).optional().describe('An exact CSS viewport for this shot'),
      },
      annotations: { readOnlyHint: true },
    }, guarded('screenshot', (a) => `tab ${a.tab}${a.device ? ` ${a.device}` : a.viewport?.width ? ` ${a.viewport.width}px` : ''}`, async ({ tab: id, full, scale, device, viewport }) => {
      const t = await this.usableTab(id);
      const preset = device ? DEVICES.find((d) => d.id === device && d.id !== 'responsive') : undefined;
      if (device && !preset) throw new Refused(`Unknown device "${device}". Options: ${DEVICES.filter((d) => d.id !== 'responsive').map((d) => d.id).join(', ')}.`);
      const sized = viewport ? { width: viewport.width ?? viewport.height ?? 1024, height: viewport.height ?? (viewport.width && viewport.width <= 500 ? 812 : 1024), mobile: viewport.mobile, dpr: viewport.dpr } : undefined;
      let wanted = viewportFor(sized, /** @type {any} */ (preset));
      // A tab already emulating a device through DevTools keeps that screen; don't replace it behind the user's back.
      if (wanted && t.devtools && !isPlainScreen(t.screen)) {
        wanted = null;
      }
      if ((viewport || device) && !wanted) {
        return fail(device && t.devtools ? 'This tab is using a DevTools screen mode; close it or the screenshot will keep that screen.' : 'Give a viewport width and height between 200 and 4096.');
      }
      // A hidden window draws no frames: show it transparent for this capture, then hide it again.
      const restoreWindow = this.tabs.beginCapture(t);
      let shot;
      try {
        shot = await cdp.screenshotAt(t.wc, { viewport: wanted, full: Boolean(full), scale: scale ?? 1 });
      } finally {
        restoreWindow();
      }
      const view = shot.viewport;
      const note = `Screenshot ${shot.outWidth}×${shot.outHeight} px (CSS ${shot.width}×${shot.height}${view ? `, viewport ${view.width}×${view.height} at ${view.dpr}x${view.mobile ? ', mobile, touch' : ''}` : ''}).`;
      return { content: [{ type: 'image', data: shot.data, mimeType: 'image/jpeg' }, { type: 'text', text: note }] };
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
      const har = { log: { version: '1.2', creator: { name: 'Keiroid', version: '0.1' }, pages: [{ startedDateTime: entries[0]?.startedDateTime ?? new Date().toISOString(), id: 'page', title: t.wc.getURL(), pageTimings: {} }], entries } };
      return text(JSON.stringify(har));
    }));

    mcp.registerTool('run_js', {
      description: 'Run JavaScript in the page and get the result as JSON. A single expression returns its value ("document.title"); otherwise write statements and return. Agent tabs: any page without a password, card or code field. Shared tabs: localhost pages only, with the user\'s OK.',
      inputSchema: { tab, code: z.string().min(1).max(50_000) },
    }, guarded('run_js', (a) => a.code.slice(0, 80), async ({ tab: id, code }, agent) => {
      const t = await this.usableTab(id);
      if (t.owner !== 'agent' && !this.full && !isLocalDev(t.wc.getURL())) throw new Refused('On shared tabs, scripts only run on localhost pages.');
      this.noGoogleScript(t); // before a question about it
      await this.approve(t, agent, 'run a script');
      const url = t.wc.getURL();
      if (!isLocalDev(url)) await this.allowScript(t);
      this.watchScript(t, agent, connId);
      const origin = new URL(url).origin;
      const body = asExpression(code) ? `return (${code}\n)` : code;
      // The page may have moved on since it was checked.
      const wrapped = `(async () => { if (location.origin !== ${JSON.stringify(origin)}) throw new Error('The page changed. Try again.'); const __r = await (async () => { ${body}\n })(); try { return JSON.stringify(__r) } catch { return String(__r) } })()`;
      const result = await Promise.race([runInPage(t.wc, 0, wrapped, true), new Promise((_, reject) => setTimeout(() => reject(new Error(this.scripts.waits(t.id) ? 'The script waits for the user to allow a site they have never visited. Ask them, then run it again.' : 'Script took over 10 s')), 10_000))]);
      return text(String(result ?? 'undefined').slice(0, 50_000));
    }));

    mcp.registerTool('devtools', {
      description: 'Chrome DevTools for a tab. cdp: send any DevTools protocol method (a few that reach past the tab, or touch the user\'s cookies, are refused). inspect: an element\'s HTML, box, computed styles and matching CSS rules (by ref from read, or CSS selector). performance: page metrics and load timing. coverage: how much of each script and stylesheet ran (optionally across a reload). open: show DevTools to the user in a tab. screen: emulate a device or size, colour scheme, print media, reduced motion, vision deficiency, network throttling, and where DevTools dock (opens DevTools; closing them resets the screen).',
      inputSchema: {
        tab,
        action: z.enum(['cdp', 'inspect', 'performance', 'coverage', 'open', 'screen']),
        method: z.string().max(100).optional().describe('For cdp, like DOM.getDocument'),
        params: z.record(z.string(), z.unknown()).optional().describe('For cdp'),
        ref: ref.optional().describe('For inspect'),
        selector: z.string().max(500).optional().describe('For inspect, instead of ref'),
        reload: z.boolean().optional().describe('For coverage: reload first, to cover page load'),
        ms: z.number().int().min(500).max(15_000).optional().describe('For coverage: how long to record (default 3000)'),
        screen: z.object({
          device: z.enum(/** @type {[string, ...string[]]} */ (DEVICE_IDS)).optional(),
          width: z.number().int().min(200).max(4096).optional(),
          height: z.number().int().min(200).max(4096).optional(),
          rotate: z.boolean().optional(),
          scheme: z.enum(['auto', 'light', 'dark']).optional(),
          media: z.enum(['', 'print']).optional(),
          reducedMotion: z.boolean().optional(),
          vision: z.enum(/** @type {[string, ...string[]]} */ ([...VISION])).optional(),
          throttle: z.enum(/** @type {[string, ...string[]]} */ (Object.keys(THROTTLE))).optional(),
          dock: z.enum(['auto', 'right', 'bottom', 'left']).optional(),
        }).optional().describe('For screen'),
      },
    }, guarded('devtools', (/** @type {any} */ a) => `${a.action}${a.method ? ` ${a.method}` : ''} tab ${a.tab}`, async (/** @type {any} */ { tab: id, action, method, params, ref: elementRef, selector, reload, ms, screen }, /** @type {string} */ agent) => {
      const t = await this.usableTab(id);
      const userTab = t.owner !== 'agent';
      await this.approve(t, agent, action === 'open' ? 'show DevTools' : action === 'screen' ? 'change the screen mode' : `use DevTools (${action}${method ? ` ${method}` : ''})`);
      const wc = t.wc;
      if (action === 'cdp') this.watchScript(t, agent, connId);
      const send = (/** @type {string} */ m, /** @type {Record<string, unknown>} */ p = {}) => cdp.send(wc, m, p);
      const cap = (/** @type {unknown} */ v) => {
        const out = typeof v === 'string' ? v : JSON.stringify(v, null, 1) ?? 'undefined';
        return text(out.length > CDP_RESULT_LIMIT ? `${out.slice(0, CDP_RESULT_LIMIT)}\n…cut at ${CDP_RESULT_LIMIT} characters` : out);
      };
      if (action === 'screen') {
        if (!t.devtools) this.tabs.openDevTools(t);
        await this.tabs.setScreen(t.id, screen ?? {});
        const size = screenSize(t.screen);
        const viewport = await send('Runtime.evaluate', { expression: 'JSON.stringify([innerWidth, innerHeight, devicePixelRatio])', returnByValue: true }).catch(() => null);
        return text(`Screen: ${size ? `${size.width}×${size.height} at ${size.dpr}x${size.mobile ? ', mobile, touch' : ''}` : 'responsive'}; scheme ${t.screen.scheme}; network ${t.screen.throttle}; vision ${t.screen.vision}${t.screen.media ? `; media ${t.screen.media}` : ''}${t.screen.reducedMotion ? '; reduced motion' : ''}. Page viewport ${viewport?.result?.value ?? 'unknown'}.`);
      }
      if (action === 'open') {
        if (!t.wc.isDevToolsOpened()) this.tabs.openDevTools(t);
        return text(`DevTools is open beside the page in tab ${id}.`);
      }
      if (action === 'cdp') {
        if (!method) throw new Refused('cdp needs a method, like DOM.getDocument.');
        const local = isLocalDev(wc.getURL());
        const secrets = !local && (await hasSecrets(wc) || await showsKeys(wc));
        const why = cdpRefusal(method, params ?? {}, { userTab, local, secrets });
        if (why) throw new Refused(why);
        // Raw navigation goes through the same site and metadata rules as navigate.
        if (method === 'Page.navigate') this.allowedUrl(String(params?.url ?? ''));
        const answer = () => send(method, params ?? {});
        return cap(await (/^Page\.(captureScreenshot|printToPDF)$/.test(method) ? cdp.pictureOf(wc, answer) : answer()));
      }
      if (action === 'inspect') {
        if (!elementRef && !selector) throw new Refused('inspect needs a ref from read, or a CSS selector.');
        const secret = !isLocalDev(wc.getURL()) && await hasSecrets(wc);
        if (secret && selector && selectorReadsValues(selector)) throw new Refused("A selector can't test what is in a field on this page.");
        await send('DOM.enable');
        await send('CSS.enable');
        const doc = await send('DOM.getDocument', { depth: 0 });
        const nodeId = elementRef
          ? await cdp.refNode(t.wc, elementRef).catch(() => 0)
          : (await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector }).catch(() => ({ nodeId: 0 }))).nodeId;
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
          html: (secret ? String(outer.outerHTML).replace(/\svalue=("[^"]*"|'[^']*'|[^\s>]+)/gi, '') : String(outer.outerHTML)).slice(0, 3000),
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
      await lake.save(lakeUrl, this.store.secret('lakeKey'), lakeKb, title || page.title, withoutSecrets(asContext(page), await secretValues(t.wc)));
      return text(`Saved "${title || page.title}" to KeiroLake.`);
    }));

    mcp.registerTool('shields', {
      description: 'See the blocked count for a tab, or turn ad and tracker blocking back on for its site. Only the user turns it off.',
      inputSchema: { tab, enabled: z.boolean().optional() },
    }, guarded('shields', (a) => `tab ${a.tab}${a.enabled === undefined ? '' : a.enabled ? ' on' : ' off'}`, async ({ tab: id, enabled }) => {
      if (enabled === false) throw new Refused('Only the user can turn Shields off: the shield in the toolbar.');
      const t = await this.usableTab(id);
      const state = this.shields.stateFor(t.id, t.wc.getURL());
      if (enabled && state.host) {
        const off = new Set(this.store.settings.shieldsOff);
        off.delete(state.host);
        this.store.update({ shieldsOff: [...off] });
        t.wc.reload();
      }
      const now = this.shields.stateFor(t.id, t.wc.getURL());
      return text(`Shields ${now.off ? 'off' : 'on'} for ${now.host || 'this page'}. ${now.blocked} blocked on this page.`);
    }));

    const { flows } = this;
    if (flows && !opts.name) {
      mcp.registerTool('flow', {
        description: 'Flows repeat steps without an AI, so a job done once costs nothing the next time. steps: what you did so far, numbered. save: keep it under a name (keep=[1,3,4] leaves the detours out). list. run: do one again and get what it read at the end. When a step fails, its tab is yours: do that step yourself, then call fix, which puts your way in its place and goes on. playwright: one as a Playwright test.',
        inputSchema: { do: z.enum(['steps', 'save', 'list', 'run', 'fix', 'playwright']), name: z.string().min(1).max(60).optional(), keep: z.array(z.number().int().min(1).max(MAX_STEPS)).max(MAX_STEPS).optional() },
      }, guarded('flow', (a) => `${a.do} ${a.name ?? ''}`.trim(), async ({ do: what, name, keep }, agent) => {
        if (what === 'steps') return text(flows.recent().find((r) => r.conn === connId)?.steps.map((s, i) => `${i + 1}. ${s}`).join('\n') || 'Nothing yet.');
        if (what === 'list') return text(flows.list().map((f) => `${f.name}: ${f.steps.length} steps`).join('\n') || 'No flows yet.');
        const result = (/** @type {import('./flows.js').Run} */ run) => {
          if (run.result === 'ok') return text(`Done: ${run.of} steps in ${Math.round(run.ms / 1000)} s.${run.output ? `\n\n${run.output}` : ''}`);
          const at = flows.broken.get(connId);
          const step = flows.get(run.flow).steps[run.done];
          return fail(`Stopped at step ${run.done + 1} of ${run.of} (${sayStep(step)}): ${run.note}${at ? `\nTo fix it, do that step yourself in tab ${at.tabs.get(step.tab) ?? [...at.tabs.values()].at(-1)}, then call flow do=fix.` : ''}`);
        };
        try {
          if (what === 'fix') return result(await flows.fix(connId, { by: agent, restricted: Boolean(opts.restricted) }));
          if (!name) throw new Refused('Give the name of the flow.');
          if (what === 'save') {
            const flow = flows.save({ conn: connId, name, keep });
            return text(`Saved "${flow.name}": ${flow.steps.length} steps.`);
          }
          const flow = flows.get(name);
          if (what === 'playwright') return text(playwright(flow.name, flow.steps));
          // Signing in through a flow needs the same yes as signing in.
          if (flow.steps.some((s) => s.do === 'account') && !this.handsOff(agent)) throw new Refused('This flow signs in, and the user has hands-off turned off for you.');
          return result(await flows.run(flow.id, { by: agent, restricted: Boolean(opts.restricted), conn: connId }));
        } catch (error) {
          throw error instanceof Refused ? error : new Refused(error instanceof Error ? error.message : String(error));
        }
      }));
    }

    this.browserTools(mcp, guarded, tab);
    if (!this.store.settings.handsOff || opts.restricted) registered.get('account')?.disable();
    if (this.store.settings.agentTools === 'core') this.hideAdvanced(mcp, registered);
    return mcp;
  }

  /**
   * Tools for the browser itself: status and usage for everyone; window, settings, the user's tabs, history and
   * downloads only with full control.
   * @param {McpServer} mcp @param {any} guarded @param {z.ZodType<number>} tab
   */
  browserTools(mcp, guarded, tab) {
    const control = this.control;
    if (!control) return;
    const needFull = () => {
      if (!this.full) throw new Refused('This needs full control. The user can turn it on in Keiroid: Settings > Agents & MCP.');
    };
    const json = (/** @type {unknown} */ v) => text(JSON.stringify(v, null, 2));

    mcp.registerTool('browser', {
      description: 'Keiroid itself: status (window, tabs, memory, control level), show or hide the window (headed / headless: hidden keeps running and pages still render, for working without a screen), switch to a user tab, or open a URL in a user tab.',
      inputSchema: {
        action: z.enum(['status', 'show', 'hide', 'headed', 'headless', 'activate', 'open']),
        tab: tab.optional().describe('For activate'),
        url: z.string().min(1).max(4000).optional().describe('For open'),
      },
    }, guarded('browser', (/** @type {any} */ a) => `${a.action}${a.tab ? ` ${a.tab}` : ''}${a.url ? ` ${a.url}` : ''}`, async (/** @type {any} */ { action, tab: id, url }) => {
      if (action === 'status') return json(control.status());
      needFull();
      if (['show', 'hide', 'headed', 'headless'].includes(action)) {
        const show = action === 'show' || action === 'headed';
        control.setVisible(show);
        return text(show ? 'Window shown (headed).' : 'Window hidden (headless). Keiroid keeps running; pages still render, so read, click and screenshot work.');
      }
      if (action === 'activate') {
        const t = await this.usableTab(Number(id));
        this.tabs.activate(t.id);
        return text(`Tab ${t.id} is now the active tab.`);
      }
      if (!url) throw new Refused('Give a url to open.');
      const opened = this.tabs.create(this.allowedUrl(url));
      await settled(opened.wc);
      await this.leaveBlocked(opened);
      return text(`Opened user tab ${opened.id}: ${opened.wc.getTitle()} ${opened.wc.getURL()}`);
    }));

    mcp.registerTool('settings', {
      description: 'Read Keiroid settings, or change them with full control (theme, accent, background, searchEngine, toolbar, startup, …). Only the user changes protection, passwords, updates, notifications, AI and agent permissions.',
      inputSchema: { set: z.record(z.string(), z.unknown()).optional() },
    }, guarded('settings', (/** @type {any} */ a) => (a.set ? Object.keys(a.set).join(', ') : 'get'), async (/** @type {any} */ { set }) => {
      if (!set) {
        const { sitePermissions: _sites, linkRules: _rules, boosts: _boosts, ...settings } = this.store.settings; // which sites you use is yours
        return json(settings);
      }
      needFull();
      const locked = Object.keys(set).filter((k) => !AGENT_SETTINGS.has(k) && k in this.store.settings);
      if (locked.length) throw new Refused(`These can only be changed by the user: ${locked.join(', ')}`);
      const before = this.store.settings;
      const after = /** @type {Record<string, unknown>} */ (control.setSettings(set));
      const changed = Object.keys(set).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(/** @type {any} */ (before)[k]));
      const ignored = Object.keys(set).filter((k) => !changed.includes(k));
      return text(`Changed: ${changed.join(', ') || 'nothing'}${ignored.length ? `. Not changed (unknown or invalid value): ${ignored.join(', ')}` : ''}`);
    }));

    mcp.registerTool('newtab', {
      description: 'The new tab page: list the backgrounds, widgets and search engines; set a background, a gradient (2-3 colours) or a picture (an absolute path to a PNG, JPEG, WebP, GIF or SVG you made or found); add, update or remove widgets (note, tasks, list with links, countdown, clock, calendar, system, working now and more); set the search engine. Changing them needs full control.',
      inputSchema: {
        action: z.enum(['list', 'background', 'image', 'gradient', 'engine', 'widgets', 'add-widget', 'remove-widget']),
        id: z.string().max(80).optional().describe('For background: a background id. For engine: a search engine id. For remove-widget: the widget id.'),
        file: z.string().max(1000).optional().describe('For image: absolute path of the picture'),
        colors: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/)).min(2).max(3).optional().describe('For gradient: 2 or 3 colours like #1f2a44'),
        angle: z.number().min(0).max(360).optional().describe('For gradient: direction in degrees'),
        widget: z.object({
          id: z.string().max(20).optional().describe('An existing widget id updates it; leave out to add one'),
          type: z.enum(['stats', 'clock', 'calendar', 'countdown', 'note', 'tasks', 'list', 'bookmarks', 'recent', 'system', 'working']),
          slot: z.enum(['tl', 'tc', 'tr', 'ml', 'under', 'mr', 'bl', 'bc', 'br']).optional(), look: z.enum(['card', 'plain']).optional(), size: z.enum(['small', 'medium', 'large']).optional(),
          text: z.string().max(600).optional().describe('Note, tasks (one per line, [x] = done) or list lines (Name | https://address)'),
          label: z.string().max(40).optional().describe('Countdown label or list title'), until: z.string().max(10).optional().describe('Countdown day, YYYY-MM-DD'),
          items: z.array(z.string().max(20)).max(5).optional().describe('Today: blocked, saved, upgrades, cookies, links'),
          hour12: z.boolean().optional(), seconds: z.boolean().optional(), date: z.boolean().optional(), count: z.number().int().min(1).max(10).optional(),
        }).optional().describe('For add-widget'),
      },
    }, guarded('newtab', (/** @type {any} */ a) => `${a.action} ${a.id ?? a.file ?? a.widget?.type ?? ''}`.trim(), async (/** @type {any} */ { action, id, file, colors, angle, widget }) => {
      const s = this.store.settings;
      if (action === 'list') {
        const engines = usableEngines(allEngines(s.customEngines), Boolean(this.store.secret('keiroKey')));
        return text([
          `Background: ${s.background}. Options: ${BACKGROUNDS.map((b) => `${b.id} (${b.name})`).join(', ')}.`,
          `Custom background: gradient with 2-3 colours and an angle. Widgets: ${s.widgets.length} (newtab widgets lists them; add-widget adds or updates; types stats, clock, calendar, countdown, note, tasks, list, bookmarks, recent, system, working; places tl tc tr ml under mr bl bc br).`,
          `Search engine: ${s.searchEngine}. Options: ${engines.map((e) => e.id).join(', ')}.`,
        ].join('\n'));
      }
      if (action === 'widgets') return text(s.widgets.map((w) => `${w.id}: ${w.type} at ${w.slot}, ${w.look}, ${w.size}${w.label ? `, "${w.label}"` : ''}`).join('\n') || 'No widgets.');
      needFull();
      if (action === 'gradient') {
        if (!colors || colors.length < 2) throw new Refused('Give 2 or 3 colours like #1f2a44.');
        control.setSettings({ background: 'custom', bgColors: colors, ...(angle === undefined ? {} : { bgAngle: angle }) });
        return text(`The new tab now has a ${colors.length}-colour gradient.`);
      }
      if (action === 'add-widget') {
        if (!widget) throw new Refused('Give a widget.');
        const existing = widget.id ? s.widgets.find((w) => w.id === widget.id) : undefined;
        const next = existing ? s.widgets.map((w) => (w.id === existing.id ? { ...w, ...widget } : w)) : [...s.widgets, { ...widget, id: `w-${Math.random().toString(36).slice(2, 8)}` }];
        control.setSettings({ widgets: next });
        const saved = this.store.settings.widgets;
        return text(saved.length === next.length ? `${existing ? 'Updated' : 'Added'} the ${widget.type} widget (${existing?.id ?? saved[saved.length - 1]?.id}). Up to 12 widgets.` : 'Could not add it: up to 12 widgets.');
      }
      if (action === 'remove-widget') {
        if (!id || !s.widgets.some((w) => w.id === id)) throw new Refused('Unknown widget id. Call newtab widgets.');
        control.setSettings({ widgets: s.widgets.filter((w) => w.id !== id) });
        return text(`Removed widget ${id}.`);
      }
      if (action === 'image') {
        if (!file || !path.isAbsolute(file)) throw new Refused('Give the absolute path of a picture file.');
        const real = this.uploadable(file);
        this.control?.setBackgroundImage(real);
        return text('The new tab now shows that picture.');
      }
      if (action === 'background') {
        if (!id || !BACKGROUNDS.some((b) => b.id === id)) throw new Refused(`Unknown background. Options: ${BACKGROUNDS.map((b) => b.id).join(', ')}`);
        if (id === 'image') throw new Refused('Use action image with a file.');
        control.setSettings({ background: id });
        return text(`Background: ${id}.`);
      }
      if (!id || !usableEngines(allEngines(s.customEngines), Boolean(this.store.secret('keiroKey'))).some((e) => e.id === id)) throw new Refused('Unknown search engine. Call newtab list for the ids.');
      control.setSettings({ searchEngine: id });
      return text(`Search engine: ${id}.`);
    }));

    mcp.registerTool('usage', {
      description: 'Memory and CPU: the whole computer, Keiroid per process with its tabs, and the most your session used. Close heavy tabs you are done with.',
      annotations: { readOnlyHint: true },
    }, guarded('usage', () => '', async (/** @type {any} */ _args, /** @type {string} */ agent) => {
      const s = control.stats();
      // Without full control, the user's own tabs stay anonymous: memory only, no titles or ids.
      const visible = (/** @type {number} */ id) => { const t = this.tabs.get(id); return Boolean(t && this.reachable(t)); };
      const line = (/** @type {typeof s.processes[number]} */ p) => {
        const hidden = p.tabs.length > 0 && !p.tabs.every(visible);
        const name = hidden ? 'Your tab' : `${p.name}${p.tabs.length ? ` (tab ${p.tabs.join(', ')})` : ''}`;
        return `${p.type.padEnd(8)} ${String(p.memory).padStart(5)} MB ${String(p.cpu).padStart(5)}%  ${name}`;
      };
      const pc = control.computer();
      const mine = sessions(this.log.filter((e) => e.agent === agent))[0];
      return text([
        `Computer: ${pc.memoryMB} of ${pc.totalMB} MB memory in use, ${pc.cpu}% CPU (${pc.cores} cores)`,
        `Keiroid: ${s.memory} MB, ${s.cpu}% of one core`,
        ...(mine?.peakMB ? [`Your session since ${new Date(mine.start).toISOString()}: at most ${mine.peakMB} MB, ${mine.peakCpu}% of one core${mine.tokens ? `; answers added about ${tokenText(mine.tokens)}` : ''}`] : []),
        ...s.processes.map(line),
      ].join('\n'));
    }));

    mcp.registerTool('history', {
      description: 'Search the user\'s history and bookmarks, or delete history (full control only). delete takes urls, a host (whole site), or a range.',
      inputSchema: {
        query: z.string().max(200).optional(),
        delete: z.object({
          urls: z.array(z.string().max(4000)).max(500).optional(),
          host: z.string().max(253).optional(),
          range: z.enum(['hour', 'today', 'week', 'month', 'all']).optional(),
        }).optional(),
      },
      annotations: { destructiveHint: true },
    }, guarded('history', (/** @type {any} */ a) => a.query ?? (a.delete ? 'delete' : ''), async (/** @type {any} */ { query = '', delete: del }) => {
      needFull();
      if (del) {
        const removed = control.deleteHistory(del);
        return text(`Deleted ${removed} ${removed === 1 ? 'entry' : 'entries'}.`);
      }
      return text(control.history(query).map((h) => `${h.title}  ${h.url}`).join('\n') || 'Nothing found.');
    }));

    mcp.registerTool('downloads', {
      description: 'Files you downloaded: click a link to one, the user allows it, and it is saved. With full control, the user\'s downloads too.',
      annotations: { readOnlyHint: true },
    }, guarded('downloads', () => '', async (/** @type {any} */ _args, /** @type {string} */ agent) => text(control.downloads().filter((d) => this.full || d.agent === agent)
      .map((d) => `${d.state.padEnd(11)} ${d.name}  ${d.agent === agent && d.state === 'completed' ? d.file : d.url}`).join('\n') || 'No downloads.')));
  }

  /** @param {boolean} [withLog] The timeline is sent only while a panel shows it: it is the largest part of the state. */
  state(withLog = false) {
    return {
      enabled: Boolean(this.server),
      paused: this.paused,
      url: this.url,
      token: this.token,
      discoveryFile: this.discoveryFile,
      connected: this.connectedAgents(),
      pending: [...this.pending.values()].map(({ id, tabId, agent, action, kind, site, once, started, until, auto, parked, asks }) => ({ id, tabId, agent, action, kind, site, once, started, until, auto, parked, asks })),
      log: withLog ? this.log.slice(-200) : [],
    };
  }
}

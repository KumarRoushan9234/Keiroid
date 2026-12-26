// Brave-style shields on Ghostery's engine (EasyList, EasyPrivacy, cookie notices; "strict" adds other annoyances),
// plus tracking-parameter stripping, HTTPS upgrade, third-party cookie blocking, referrer trimming and a fingerprinting shield.
// Per-site off works by wrapping the engine's request handlers, so one engine serves every session.
import { fetchLists, fetchResources } from '@ghostery/adblocker';
import { ElectronBlocker, adsAndTrackingLists, fullLists } from '@ghostery/adblocker-electron';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ipcMain, webContents } from 'electron';
import { hostOf } from '../shared/address.js';
import { listFetch } from '../shared/list-fetch.js';
import { chromeBrands, httpsUpgrade, isGoogleAccounts, isHumanCheckHost, isSignInHost, isThirdParty, originOnly, stripTracking } from '../shared/privacy.js';
import { ruleLines } from '../shared/settings.js';
import { buildEngine } from './build-engine.js';

const fetchList = listFetch(fetch);
/** With nothing to block with yet, start with the lists that have arrived, this often. */
const PARTIAL_EVERY_MS = 4000;
const MAX_COUNTED_PER_PAGE = 10_000;
const STATS_SAVE_MS = 30_000;
/** Filter lists change daily; the cached engine is rebuilt from fresh lists once it is this old. */
const LISTS_MAX_AGE_MS = 4 * 24 * 60 * 60 * 1000;
const LISTS_CHECK_MS = 6 * 60 * 60 * 1000;
/** With no lists at all, try again after these waits, then keep to the last: until they load nothing is blocked. */
const RETRY_MS = [5_000, 15_000, 60_000, 5 * 60_000];
/** "Continue on http" links work for this long. */
const HTTP_TOKEN_MS = 10 * 60_000;
const PRELOADS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'preload');
const FP_PRELOAD = path.join(PRELOADS, 'fp-preload.cjs');
const GOOGLE_PRELOAD = path.join(PRELOADS, 'google-preload.cjs');
const PASSKEY_PRELOAD = path.join(PRELOADS, 'passkey-preload.cjs');
/** Standard = ads and trackers plus cookie notices. */
const STANDARD_LISTS = [...adsAndTrackingLists, ...fullLists.filter((u) => /cookie/.test(u))];

/** @typedef {{ day: string, blocked: number, params: number, upgrades: number, cookies: number }} DayStats */
const today = () => new Date().toISOString().slice(0, 10);
/** Cloudflare marks the pages it serves as a challenge. @param {Record<string, string[]> | undefined} headers */
const isChallenge = (headers) => Object.entries(headers ?? {}).some(([k, v]) => k.toLowerCase() === 'cf-mitigated' && v.some((x) => x.trim() === 'challenge'));
const IPC_CHANNELS = ['@ghostery/adblocker/inject-cosmetic-filters', '@ghostery/adblocker/is-mutation-observer-enabled'];

export class Shields extends EventEmitter {
  /**
   * @param {string} cacheDir
   * @param {{ settings: import('../shared/settings.js').Settings }} store
   */
  constructor(cacheDir, store) {
    super();
    this.cacheDir = cacheDir;
    this.store = store;
    /** @type {ElectronBlocker | null} */
    this.blocker = null;
    /** @type {Electron.Session[]} */
    this.sessions = [];
    /** Distinct blocked URLs per tab (webContents id), reset when the tab loads a new page.
     * Distinct, because some sites retry blocked requests in a loop. @type {Map<number, Set<string>>} */
    this.blocked = new Map();
    /** Filter lists downloaded so far, until all are in. @type {Map<string, string>} */
    this.arrived = new Map();
    this.complete = false;
    this.totalBlocked = 0;
    /** Sites that served a Cloudflare challenge this run: no fingerprint noise there. @type {Set<string>} */
    this.challenged = new Set();
    /** @type {string[]} */
    this.appliedRules = [];
    /** @type {DayStats} */
    this.stats = { day: today(), blocked: 0, params: 0, upgrades: 0, cookies: 0 };
    this.statsFile = path.join(cacheDir, 'shields-stats.json');
    this.statsDirty = false;
    /** Hosts the user chose to keep on http this run. @type {Set<string>} */
    this.allowedHttp = new Set();
    /** https URLs we upgraded to, so a failed load can offer the http page. @type {Set<string>} */
    this.upgraded = new Set();
    /** One-time tokens for the "continue on http" link. @type {Map<string, { url: string, at: number }>} */
    this.httpTokens = new Map();
    /** Secret for per-site fingerprint seeds, new each run. */
    this.fpSecret = crypto.randomBytes(16);
    /** Fingerprint preload registrations, one per session, while the shield is on. @type {Map<Electron.Session, string>} */
    this.fpPreloads = new Map();
  }

  /**
   * Run the fingerprint preload in pages only while the shield is on: off (the default), pages pay nothing for it,
   * not even the seed request each frame would make. Pages loaded after the change follow it.
   */
  applyFingerprinting() {
    const on = this.store.settings.blockFingerprinting;
    for (const s of this.sessions) {
      const id = this.fpPreloads.get(s);
      if (on && !id) this.fpPreloads.set(s, s.registerPreloadScript({ type: 'frame', filePath: FP_PRELOAD }));
      if (!on && id) {
        s.unregisterPreloadScript(id);
        this.fpPreloads.delete(s);
      }
    }
  }

  /** @param {Electron.Session[]} sessions */
  async start(sessions) {
    this.sessions = sessions;
    await this.loadStats();
    ipcMain.removeAllListeners('keiroid:fp-seed');
    ipcMain.on('keiroid:fp-seed', (event, url) => {
      event.returnValue = this.fingerprintSeed(typeof url === 'string' ? url : '');
    });
    for (const s of sessions) this.prepare(s);
    this.applyFingerprinting();
    const timer = setInterval(() => void this.saveStats(), STATS_SAVE_MS);
    timer.unref();
    await this.startWithSaved();
    this.startPartly();
    void this.buildUntilReady();
    // A browser left running for days (tray, agents) still picks up new lists.
    const refresh = setInterval(() => void this.listsStale().then((stale) => (stale ? this.build() : undefined)).catch((error) => console.error('Shields refresh failed:', error)), LISTS_CHECK_MS);
    refresh.unref();
  }

  /** @param {Electron.Session} s */
  prepare(s) {
    for (const filePath of [GOOGLE_PRELOAD, PASSKEY_PRELOAD]) s.registerPreloadScript({ type: 'frame', filePath });
    s.webRequest.onBeforeSendHeaders((details, callback) => callback(this.onSendHeaders(details)));
    this.listen(s);
  }

  /**
   * Whether a request the shields let through may go out. Set by main: agents' scripts and light agent tabs.
   * @type {(details: Electron.OnBeforeRequestListenerDetails) => boolean | Promise<boolean>}
   */
  allows = () => true;

  /** @param {Electron.Session} s */
  listen(s) {
    s.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
      const last = (/** @type {Electron.CallbackResponse} */ response) => {
        if (response.cancel || response.redirectURL) return callback(response);
        const allowed = this.allows(details);
        if (typeof allowed === 'boolean') return callback(allowed ? response : { cancel: true });
        void allowed.then((ok) => callback(ok ? response : { cancel: true }), () => callback({ cancel: true }));
      };
      if (this.blocker) this.blocker.onBeforeRequest(details, last);
      else last({});
    });
  }

  /** A profile that came later (a new space with its own sign-ins). @param {Electron.Session} s */
  add(s) {
    if (!this.sessions.length || this.sessions.includes(s)) return; // before start(): it is in that list
    this.sessions.push(s);
    this.prepare(s);
    this.applyFingerprinting();
    if (this.blocker) this.blockIn(this.blocker, s);
  }

  /** Saved lists that are due for a refresh still block while the fresh ones download. */
  async startWithSaved() {
    if (!(await this.listsStale())) return;
    const saved = await fs.readFile(this.cacheFile()).catch(() => null);
    if (!saved) return;
    try {
      const blocker = ElectronBlocker.deserialize(saved);
      if (!this.blocker) this.use(blocker);
    } catch {
      // saved by an older engine version: the fresh lists replace it
    }
  }

  /** A list, kept until every one is in: a retry only asks for what is missing. @param {string} url */
  async fetchKept(url) {
    const kept = this.arrived.get(url) ?? await (await fetchList(url)).text();
    this.arrived.set(url, kept);
    return new Response(kept);
  }

  /** On a slow connection, block with the lists that are here already instead of waiting for the last one. */
  startPartly() {
    let used = 0;
    const timer = setInterval(() => {
      if (this.complete) return clearInterval(timer);
      const texts = [...this.arrived].filter(([url]) => url.endsWith('.txt')).map(([, text]) => text);
      // An engine from an earlier run is already complete: nothing partial is better than it.
      if (texts.length === used || (this.blocker && !used)) return;
      used = texts.length;
      void buildEngine({ texts, compress: true }).then((bytes) => {
        if (!this.complete) this.use(ElectronBlocker.deserialize(bytes));
      }).catch((error) => console.error('Shields could not start with the first lists:', error));
    }, PARTIAL_EVERY_MS);
    timer.unref();
  }

  /** Build from the lists, trying again while the network says no. */
  async buildUntilReady() {
    for (let tries = 0; ; tries++) {
      try {
        return await this.build();
      } catch (error) {
        console.error('Shields could not load filter lists, trying again:', error);
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]).unref());
    }
  }

  /** The cached engine file for the current level. */
  cacheFile() {
    return path.join(this.cacheDir, this.store.settings.shieldsLevel === 'strict' ? 'shields-strict.bin' : 'shields-standard-cookies.bin');
  }

  /** True when the cached engine is missing or older than LISTS_MAX_AGE_MS. */
  async listsStale() {
    const stat = await fs.stat(this.cacheFile()).catch(() => null);
    return !stat || Date.now() - stat.mtimeMs > LISTS_MAX_AGE_MS;
  }

  async loadStats() {
    try {
      const saved = JSON.parse(await fs.readFile(this.statsFile, 'utf8'));
      if (saved?.day === today()) {
        for (const k of /** @type {const} */ (['blocked', 'params', 'upgrades', 'cookies'])) {
          if (Number.isInteger(saved[k]) && saved[k] >= 0) this.stats[k] = saved[k];
        }
      }
    } catch {
      // first run or unreadable: start from zero
    }
  }

  async saveStats() {
    if (!this.statsDirty) return;
    this.statsDirty = false;
    await fs.writeFile(this.statsFile, JSON.stringify(this.stats)).catch(() => {});
  }

  /** @param {'blocked' | 'params' | 'upgrades' | 'cookies'} kind */
  bump(kind) {
    if (this.stats.day !== today()) this.stats = { day: today(), blocked: 0, params: 0, upgrades: 0, cookies: 0 };
    this.stats[kind]++;
    this.statsDirty = true;
  }

  /** Per-site seed for the fingerprint shield, or 0 when it's off for that page. @param {string} url */
  fingerprintSeed(url) {
    const host = hostOf(url);
    // Google's sign-in checks look for noise like this and refuse the browser, so its account pages never get it.
    if (!host || !this.store.settings.blockFingerprinting || this.isOff(host) || isGoogleAccounts(url)) return 0;
    // Human checks fail a real person whose fingerprint looks altered: never on the check itself or a site that just showed one.
    if (isHumanCheckHost(url) || this.challenged.has(host)) return 0;
    return crypto.createHmac('sha256', this.fpSecret).update(host).digest().readUInt32BE(0) || 1;
  }

  /** The page a request belongs to: the request itself for top-level pages. @param {Electron.OnBeforeSendHeadersListenerDetails | Electron.OnHeadersReceivedListenerDetails | Electron.OnBeforeRequestListenerDetails} details */
  pageUrl(details) {
    if (details.resourceType === 'mainFrame') return details.url;
    const wc = details.webContentsId === undefined ? null : webContents.fromId(details.webContentsId);
    return wc ? wc.getURL() : '';
  }

  /**
   * Drop cookies on third-party requests and trim cross-site referrers. On Google's sign-in pages, send Chrome's
   * client hint brands so Google lets you sign in.
   * @param {Electron.OnBeforeSendHeadersListenerDetails} details
   */
  onSendHeaders(details) {
    const headers = { ...details.requestHeaders };
    let changed = false;
    if (this.store.settings.googleSignIn && isGoogleAccounts(details.url)) {
      for (const name of Object.keys(headers)) if (/^sec-ch-ua(-full-version-list)?$/i.test(name)) delete headers[name];
      headers['sec-ch-ua'] = chromeBrands(process.versions.chrome.split('.')[0]);
      changed = true;
    }
    const page = this.pageUrl(details);
    const { blockThirdPartyCookies, trimReferrers } = this.store.settings;
    if (!page || this.isOff(hostOf(page)) || !isThirdParty(page, details.url)) return changed ? { requestHeaders: headers } : {};
    for (const name of Object.keys(headers)) {
      const lower = name.toLowerCase();
      if (lower === 'cookie' && blockThirdPartyCookies && !isSignInHost(details.url)) {
        delete headers[name];
        this.bump('cookies');
        changed = true;
      } else if (lower === 'referer' && trimReferrers) {
        const origin = originOnly(headers[name]);
        if (origin && origin !== headers[name]) {
          headers[name] = origin;
          changed = true;
        }
      }
    }
    return changed ? { requestHeaders: headers } : {};
  }

  /** A one-time link token for continuing to an http page that has no https. @param {string} httpUrl */
  httpToken(httpUrl) {
    const now = Date.now();
    for (const [old, { at }] of this.httpTokens) if (now - at > HTTP_TOKEN_MS) this.httpTokens.delete(old);
    const token = crypto.randomBytes(12).toString('hex');
    this.httpTokens.set(token, { url: httpUrl, at: now });
    return token;
  }

  /** Spend a token: remember the host as http-only for this run and return the URL. @param {string} token */
  continueHttp(token) {
    const saved = this.httpTokens.get(token);
    this.httpTokens.delete(token);
    if (!saved || Date.now() - saved.at > HTTP_TOKEN_MS) return null;
    const url = saved.url;
    this.allowedHttp.add(new URL(url).hostname);
    return url;
  }

  async build() {
    const level = this.store.settings.shieldsLevel;
    const file = this.cacheFile();
    // The older shields-standard.bin is never read again.
    void fs.rm(path.join(this.cacheDir, 'shields-standard.bin'), { force: true }).catch(() => {});
    const lists = /** @type {typeof fetch} */ (/** @type {unknown} */ ((/** @type {string} */ url) => this.fetchKept(url)));
    const saved = async () => ElectronBlocker.deserialize(await fs.readFile(file));
    const fresh = async () => {
      const strict = level === 'strict';
      const [texts, resources] = await Promise.all([fetchLists(lists, strict ? fullLists : STANDARD_LISTS), fetchResources(lists)]);
      const bytes = await buildEngine({ texts, resources, compress: !strict });
      await fs.writeFile(`${file}.tmp`, bytes);
      await fs.rename(`${file}.tmp`, file);
      return ElectronBlocker.deserialize(bytes);
    };
    // Once the saved engine is old, fetch fresh lists; offline, keep blocking with the old one. A saved engine that can't
    // be read (an older version of the blocker, a damaged file) is built again.
    const blocker = (await this.listsStale())
      ? await fresh().catch((error) => {
        console.error('Could not fetch fresh filter lists, using the saved ones:', error);
        return saved();
      })
      : await saved().catch(fresh);
    // The level was changed while these lists were on their way: the build for the new one replaces this.
    if (level !== this.store.settings.shieldsLevel) return;
    this.complete = true;
    this.arrived.clear();
    this.use(blocker);
  }

  /** Block with this engine from now on. @param {ElectronBlocker} blocker */
  use(blocker) {
    this.wrap(blocker);
    if (this.blocker) for (const s of this.sessions) this.blocker.disableBlockingInSession(s);
    this.blocker = blocker;
    this.appliedRules = [];
    this.applyCustomRules();
    for (const s of this.sessions) this.blockIn(blocker, s);
    this.emit('change');
  }

  /** @param {ElectronBlocker} blocker @param {Electron.Session} s */
  blockIn(blocker, s) {
    // Ghostery registers its cosmetic-filter IPC handlers globally, once per session. All sessions share one
    // engine, so the handlers are identical: clear the previous registration before each session adds its own.
    for (const channel of IPC_CHANNELS) ipcMain.removeHandler(channel);
    blocker.enableBlockingInSession(s);
    this.listen(s); // a session has one listener: the blocker runs inside ours
  }

  /** @param {ElectronBlocker} blocker */
  wrap(blocker) {
    const onBeforeRequest = blocker.onBeforeRequest;
    const onHeadersReceived = blocker.onHeadersReceived;
    const onInjectCosmeticFilters = blocker.onInjectCosmeticFilters;
    blocker.onBeforeRequest = (details, callback) => {
      const page = this.pageUrl(details);
      if (this.isOff(hostOf(page))) return callback({});
      if (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame') {
        const { httpsUpgrade: upgrade, stripParams } = this.store.settings;
        const secure = upgrade ? httpsUpgrade(details.url, this.allowedHttp) : null;
        if (secure) {
          if (details.resourceType === 'mainFrame') this.upgraded.add(secure);
          this.bump('upgrades');
          return callback({ redirectURL: secure });
        }
        const clean = stripParams ? stripTracking(details.url) : null;
        if (clean) {
          this.bump('params');
          return callback({ redirectURL: clean });
        }
      }
      return onBeforeRequest(details, callback);
    };
    blocker.onHeadersReceived = (details, callback) => {
      const page = this.pageUrl(details);
      if (this.isOff(hostOf(page))) return callback({});
      if (details.resourceType === 'mainFrame' && isChallenge(details.responseHeaders)) this.challenged.add(hostOf(details.url));
      const thirdParty = this.store.settings.blockThirdPartyCookies && isThirdParty(page, details.url) && !isSignInHost(details.url) && !isHumanCheckHost(details.url);
      if (!thirdParty) return onHeadersReceived(details, callback);
      // Let the engine do its part, then drop Set-Cookie from what it hands back.
      return onHeadersReceived(details, (response) => {
        const headers = { ...(response.responseHeaders ?? details.responseHeaders ?? {}) };
        let dropped = false;
        for (const name of Object.keys(headers)) {
          if (name.toLowerCase() === 'set-cookie') {
            delete headers[name];
            dropped = true;
          }
        }
        if (dropped) this.bump('cookies');
        callback(dropped ? { ...response, responseHeaders: headers } : response);
      });
    };
    blocker.onInjectCosmeticFilters = async (event, url, msg) => {
      if (this.isOff(hostOf(event.sender.getURL()))) return;
      return onInjectCosmeticFilters(event, url, msg);
    };
    const count = (/** @type {{ tabId: number, url: string }} */ request) => {
      const seen = this.blocked.get(request.tabId) ?? new Set();
      if (seen.has(request.url) || seen.size >= MAX_COUNTED_PER_PAGE) return;
      seen.add(request.url);
      this.blocked.set(request.tabId, seen);
      this.totalBlocked++;
      this.bump('blocked');
      this.emit('blocked', request.tabId);
    };
    blocker.on('request-blocked', count);
    blocker.on('request-redirected', count);
  }

  /** @param {string} host */
  isOff(host) {
    return Boolean(host) && this.store.settings.shieldsOff.includes(host);
  }

  applyCustomRules() {
    if (!this.blocker) return;
    const wanted = ruleLines(this.store.settings.customRules);
    const added = wanted.filter((r) => !this.appliedRules.includes(r));
    const removed = this.appliedRules.filter((r) => !wanted.includes(r));
    if (added.length || removed.length) this.blocker.updateFromDiff({ added, removed });
    this.appliedRules = wanted;
  }

  /** @param {number} tabId */
  resetCount(tabId) {
    this.blocked.delete(tabId);
  }

  /** @param {number} tabId @param {string} url */
  stateFor(tabId, url) {
    const host = hostOf(url);
    return { host, off: this.isOff(host), blocked: this.blocked.get(tabId)?.size ?? 0, total: this.totalBlocked, today: { ...this.stats }, ready: Boolean(this.blocker) };
  }

  /** What was blocked on a tab's page, by host, most first. @param {number} tabId @returns {{ host: string, count: number }[]} */
  blockedHosts(tabId) {
    /** @type {Map<string, number>} */
    const hosts = new Map();
    for (const url of this.blocked.get(tabId) ?? []) {
      const host = hostOf(url);
      if (host) hosts.set(host, (hosts.get(host) ?? 0) + 1);
    }
    return [...hosts].map(([host, count]) => ({ host, count })).sort((a, b) => b.count - a.count || a.host.localeCompare(b.host));
  }
}

// Brave-style shields on Ghostery's engine (EasyList, EasyPrivacy, cookie notices; "strict" adds other annoyances),
// plus tracking-parameter stripping, HTTPS upgrade, third-party cookie blocking, referrer trimming and a fingerprinting shield.
// Per-site off works by wrapping the engine's request handlers, so one engine serves every session.
import { ElectronBlocker, adsAndTrackingLists, fullLists } from '@ghostery/adblocker-electron';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ipcMain, webContents } from 'electron';
import { hostOf } from '../shared/address.js';
import { chromeBrands, httpsUpgrade, isGoogleAccounts, isHumanCheckHost, isSignInHost, isThirdParty, originOnly, stripTracking } from '../shared/privacy.js';
import { ruleLines } from '../shared/settings.js';

const MAX_COUNTED_PER_PAGE = 10_000;
const STATS_SAVE_MS = 30_000;
const FP_PRELOAD = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'preload', 'fp-preload.cjs');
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
    /** One-time tokens for the "continue on http" link. @type {Map<string, string>} */
    this.httpTokens = new Map();
    /** Secret for per-site fingerprint seeds, new each run. */
    this.fpSecret = crypto.randomBytes(16);
  }

  /** @param {Electron.Session[]} sessions */
  async start(sessions) {
    this.sessions = sessions;
    await this.loadStats();
    ipcMain.removeAllListeners('keiro:fp-seed');
    ipcMain.on('keiro:fp-seed', (event, url) => {
      event.returnValue = this.fingerprintSeed(typeof url === 'string' ? url : '');
    });
    for (const s of sessions) {
      s.registerPreloadScript({ type: 'frame', filePath: FP_PRELOAD });
      s.webRequest.onBeforeSendHeaders((details, callback) => callback(this.onSendHeaders(details)));
    }
    const timer = setInterval(() => void this.saveStats(), STATS_SAVE_MS);
    timer.unref();
    await this.build();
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
    const token = crypto.randomBytes(12).toString('hex');
    this.httpTokens.set(token, httpUrl);
    return token;
  }

  /** Spend a token: remember the host as http-only for this run and return the URL. @param {string} token */
  continueHttp(token) {
    const url = this.httpTokens.get(token);
    if (!url) return null;
    this.httpTokens.delete(token);
    this.allowedHttp.add(new URL(url).hostname);
    return url;
  }

  async build() {
    const level = this.store.settings.shieldsLevel;
    const file = path.join(this.cacheDir, `shields-${level}.bin`);
    const caching = { path: file, read: fs.readFile, write: fs.writeFile };
    // Standard lists live in shields-standard-cookies.bin; the older shields-standard.bin is never read again.
    void fs.rm(path.join(this.cacheDir, 'shields-standard.bin'), { force: true }).catch(() => {});
    const blocker = level === 'strict'
      ? await ElectronBlocker.fromPrebuiltFull(fetch, caching)
      : await ElectronBlocker.fromLists(fetch, STANDARD_LISTS, { enableCompression: true }, { ...caching, path: path.join(this.cacheDir, 'shields-standard-cookies.bin') });
    this.wrap(blocker);
    if (this.blocker) for (const s of this.sessions) this.blocker.disableBlockingInSession(s);
    this.blocker = blocker;
    this.appliedRules = [];
    this.applyCustomRules();
    for (const s of this.sessions) {
      // Ghostery registers its cosmetic-filter IPC handlers globally, once per session. Both sessions share one
      // engine, so the handlers are identical: clear the previous registration before each session adds its own.
      for (const channel of IPC_CHANNELS) ipcMain.removeHandler(channel);
      blocker.enableBlockingInSession(s);
    }
    this.emit('change');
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
}

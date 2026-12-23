// Sign in to Google through the user's installed Chrome, Edge or Brave, then bring the Google cookies into Keiroid.
// Google trusts those browsers. They run on a fresh, throwaway profile that is deleted afterwards, and Keiroid talks to
// them over a private pipe (no network port). The password is typed into Google's own page; Keiroid never sees it.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SIGN_IN_URL = 'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmyaccount.google.com%2F';
const DONE_URL = 'https://myaccount.google.com/';
const POLL_MS = 1500;
const TIMEOUT_MS = 10 * 60_000;

/** @typedef {{ id: string, name: string, exe: string }} SystemBrowser */
/** @typedef {{ name: string, value: string, domain: string, path: string, expires: number, httpOnly: boolean, secure: boolean, session: boolean, sameSite?: string, partitionKey?: unknown }} CdpCookie */

/**
 * Chrome-family browsers installed on this computer.
 * @param {NodeJS.Platform} [platform] @param {NodeJS.ProcessEnv} [env] @param {(p: string) => boolean} [exists]
 * @returns {SystemBrowser[]}
 */
export function installedBrowsers(platform = process.platform, env = process.env, exists = fs.existsSync) {
  /** @type {[string, string, string[]][]} */
  let candidates;
  if (platform === 'win32') {
    const roots = [env.LOCALAPPDATA, env.PROGRAMFILES, env['PROGRAMFILES(X86)']].filter((r) => typeof r === 'string' && r);
    const under = (/** @type {string} */ rel) => roots.map((r) => path.win32.join(/** @type {string} */ (r), rel));
    candidates = [
      ['chrome', 'Chrome', under('Google\\Chrome\\Application\\chrome.exe')],
      ['edge', 'Edge', under('Microsoft\\Edge\\Application\\msedge.exe')],
      ['brave', 'Brave', under('BraveSoftware\\Brave-Browser\\Application\\brave.exe')],
    ];
  } else if (platform === 'darwin') {
    candidates = [
      ['chrome', 'Chrome', ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']],
      ['edge', 'Edge', ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']],
      ['brave', 'Brave', ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser']],
    ];
  } else {
    candidates = [
      ['chrome', 'Chrome', ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable']],
      ['edge', 'Edge', ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable']],
      ['brave', 'Brave', ['/usr/bin/brave-browser', '/usr/bin/brave']],
    ];
  }
  /** @type {SystemBrowser[]} */
  const found = [];
  for (const [id, name, paths] of candidates) {
    const exe = paths.find((p) => exists(p));
    if (exe) found.push({ id, name, exe });
  }
  return found;
}

/** Cookies that belong to a Google sign-in. @param {string} domain */
export function isGoogleCookieDomain(domain) {
  return /^\.?(?:[\w-]+\.)*(?:google(?:\.[a-z]{2,3}){1,2}|youtube\.com|gmail\.com)$/i.test(domain);
}

/** Signed in once Google has set its session cookie. @param {CdpCookie[]} cookies */
export function hasGoogleSession(cookies) {
  return cookies.some((c) => (c.name === 'SID' || c.name === '__Secure-1PSID') && /(^|\.)google\.com$/i.test(c.domain));
}

/**
 * A DevTools cookie as Electron's cookies.set wants it. Host-only cookies (no leading dot) and __Host- cookies keep no domain.
 * @param {CdpCookie} c
 * @returns {Electron.CookiesSetDetails}
 */
export function toElectronCookie(c) {
  const host = c.domain.replace(/^\./, '');
  const sameSite = { Strict: 'strict', Lax: 'lax', None: 'no_restriction' }[c.sameSite ?? ''] ?? 'unspecified';
  return {
    url: `https://${host}${c.path || '/'}`,
    name: c.name,
    value: c.value,
    ...(c.domain.startsWith('.') && !c.name.startsWith('__Host-') ? { domain: c.domain } : {}),
    path: c.path || '/',
    secure: c.secure,
    httpOnly: c.httpOnly,
    sameSite: /** @type {Electron.CookiesSetDetails['sameSite']} */ (sameSite),
    ...(c.session || !(c.expires > 0) ? {} : { expirationDate: c.expires }),
  };
}

/** DevTools protocol over --remote-debugging-pipe: fd 3 in, fd 4 out, NUL between messages. */
class Pipe {
  /** @param {import('node:stream').Writable} input @param {import('node:stream').Readable} output */
  constructor(input, output) {
    this.input = input;
    this.closed = false;
    this.next = 1;
    /** @type {Map<number, { resolve: (v: any) => void, reject: (e: Error) => void }>} */
    this.waiting = new Map();
    let buffer = '';
    output.setEncoding('utf8');
    output.on('data', (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\0')) !== -1) {
        const text = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        try {
          const message = JSON.parse(text);
          const waiter = this.waiting.get(message.id);
          if (!waiter) continue;
          this.waiting.delete(message.id);
          if (message.error) waiter.reject(new Error(message.error.message));
          else waiter.resolve(message.result);
        } catch {
          // Ignore anything that isn't a reply.
        }
      }
    });
    // The browser went away: nothing asked of it will be answered.
    output.on('close', () => this.fail());
    output.on('error', () => {});
    input.on('error', () => {});
  }

  fail() {
    this.closed = true;
    for (const waiter of this.waiting.values()) waiter.reject(new Error('The browser was closed'));
    this.waiting.clear();
  }

  /** @param {string} method @param {object} [params] @returns {Promise<any>} */
  send(method, params = {}) {
    if (this.closed) return Promise.reject(new Error('The browser was closed'));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.input.write(`${JSON.stringify({ id, method, params })}\0`);
    });
  }
}

/**
 * Open the browser on a throwaway profile at Google's sign-in page and wait until the user is signed in.
 * Resolves with the Google cookies; the browser closes and its profile is deleted either way.
 * @param {SystemBrowser} browser
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<CdpCookie[]>}
 */
export async function signInWith(browser, { timeoutMs = TIMEOUT_MS } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'keiro-signin-'));
  const child = spawn(browser.exe, [
    '--remote-debugging-pipe',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-sync',
    // Device-bound sessions tie Google's cookies to this browser's key, so they would stop working once moved.
    '--disable-features=DeviceBoundSessions,EnableBoundSessionCredentials',
    SIGN_IN_URL,
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: false });
  const pipe = new Pipe(/** @type {any} */ (child.stdio[3]), /** @type {any} */ (child.stdio[4]));
  let exited = false;
  const gone = new Promise((resolve) => child.once('exit', () => { exited = true; resolve(undefined); }));
  child.once('error', () => { exited = true; });
  try {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await Promise.race([new Promise((r) => setTimeout(r, POLL_MS)), gone]);
      if (exited) throw new Error(`${browser.name} was closed before sign-in finished`);
      const [{ cookies }, { targetInfos }] = await Promise.all([pipe.send('Storage.getCookies'), pipe.send('Target.getTargets')]);
      const onAccount = targetInfos.some((/** @type {{ type: string, url: string }} */ t) => t.type === 'page' && t.url.startsWith(DONE_URL));
      if (onAccount && hasGoogleSession(cookies)) return cookies.filter((/** @type {CdpCookie} */ c) => isGoogleCookieDomain(c.domain) && !c.partitionKey);
    }
    throw new Error('Sign-in timed out');
  } finally {
    if (!exited) {
      await Promise.race([pipe.send('Browser.close').catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
      await Promise.race([gone, new Promise((r) => setTimeout(r, 3000))]);
      if (!exited) child.kill();
    }
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

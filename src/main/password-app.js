// Logins from the password app the user already has, through its own command line: 1Password (op) and Bitwarden (bw).
// Keiroid keeps none of them. 1Password asks the user itself (Windows Hello, Touch ID); Bitwarden needs the session key
// its `bw unlock` prints, kept encrypted like every other secret.
import { execFile } from 'node:child_process';
import { findProgram } from './runners.js';

/** @typedef {{ id: string, username: string }} OutsideLogin */
/** @typedef {(args: string[], env?: Record<string, string>) => Promise<string>} Run */

/** Waits for the user to unlock the app. */
const TIMEOUT_MS = 60_000;
const MAX_OUTPUT = 20_000_000;
const ID = /^[A-Za-z0-9-]{8,64}$/;
export const PASSWORD_APPS = /** @type {const} */ ({ '1password': { name: '1Password', program: 'op' }, bitwarden: { name: 'Bitwarden', program: 'bw' } });

/** The same site as the page: its host, with or without www. A login for one subdomain is never offered on another. @param {string} href @param {string} page */
export function sameHost(href, page) {
  const host = (/** @type {string} */ s) => { try { return new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`).hostname.replace(/^www\./, ''); } catch { return ''; } };
  return host(href) !== '' && host(href) === host(page);
}

/** @param {string} program @returns {Run} */
const runner = (program) => (args, env = {}) => new Promise((resolve, reject) => {
  const found = findProgram(program);
  if (!found) return reject(new Error(`Install the ${program} command line first.`));
  execFile(found.command, [...found.args, ...args], { env: { ...process.env, ...found.env, ...env }, timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, windowsHide: true },
    // Its own words can hold part of an item: only the first line, and never what it printed.
    (error, stdout, stderr) => (error ? reject(new Error(String(stderr).trim().split('\n')[0].slice(0, 200) || 'It did not answer.')) : resolve(stdout)));
});

/** @param {string} text @returns {any[]} */
const list = (text) => { const v = JSON.parse(text || '[]'); return Array.isArray(v) ? v : []; };

export class PasswordApp {
  /** @param {{ which: () => string, session: () => string, run?: (program: string) => Run }} deps  which: the app in Settings, or ''. session: Bitwarden's. */
  constructor({ which, session, run = runner }) {
    this.which = which;
    this.session = session;
    this.run = run;
  }

  /** @returns {{ name: string, program: string } | null} */
  get app() {
    return PASSWORD_APPS[/** @type {keyof typeof PASSWORD_APPS} */ (this.which())] ?? null;
  }

  /** @param {string[]} args */
  async ask(args) {
    const { app } = this;
    if (!app) return '';
    const env = /** @type {Record<string, string>} */ (app.program === 'bw' ? { BW_SESSION: this.session(), BW_NOINTERACTION: 'true' } : {});
    try {
      return await this.run(app.program)(args, env);
    } catch (error) {
      throw new Error(`${app.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** The logins saved for this page, without passwords. @param {string} url @returns {Promise<OutsideLogin[]>} */
  async forPage(url) {
    if (!this.app || !/^https:/.test(url)) return [];
    if (this.app.program === 'op') {
      return list(await this.ask(['item', 'list', '--categories', 'Login', '--format', 'json']))
        .filter((i) => ID.test(i.id) && (i.urls ?? []).some((/** @type {any} */ u) => sameHost(String(u.href ?? ''), url)))
        .map((i) => ({ id: String(i.id), username: String(i.additional_information ?? '') }));
    }
    return list(await this.ask(['list', 'items', '--url', new URL(url).origin]))
      .filter((i) => i.type === 1 && ID.test(i.id) && (i.login?.uris ?? []).some((/** @type {any} */ u) => sameHost(String(u.uri ?? ''), url)))
      .map((i) => ({ id: String(i.id), username: String(i.login?.username ?? '') }));
  }

  /** @param {string} id @returns {Promise<{ username: string, password: string }>} */
  async reveal(id) {
    if (!ID.test(id)) throw new Error('Unknown login');
    if (this.app?.program === 'op') {
      const { fields = [] } = JSON.parse(await this.ask(['item', 'get', id, '--format', 'json', '--reveal']));
      const of = (/** @type {string} */ purpose) => String(fields.find((/** @type {any} */ f) => f.purpose === purpose)?.value ?? '');
      return { username: of('USERNAME'), password: of('PASSWORD') };
    }
    const { login } = JSON.parse(await this.ask(['get', 'item', id]));
    return { username: String(login?.username ?? ''), password: String(login?.password ?? '') };
  }
}

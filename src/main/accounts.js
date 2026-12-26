// Hands-off sign-ins: fills saved logins, the user's details and new passwords into pages for agents, and keeps the list of
// accounts they made. An agent learns that a form was filled, never the password. The rules are in shared/hands-off.js.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { codePlan } from '../shared/codes.js';
import { detailsPlan, loginPlan, makePassword, neededDetails, signupPlan } from '../shared/hands-off.js';
import { runInPage } from './in-page.js';
import { GUARD_FILE, GUARD_WORLD } from './secrets.js';
import { loginOrigin } from './vault.js';

/** @typedef {{ id: number, origin: string, username: string, agent: string, at: number }} MadeAccount */

const FORM_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'page', 'form-fill.js');
/** A sign-up sent back with an error is filled again with the same password for this long. */
export const RETRY_MS = 30 * 60_000;
/** More new accounts than this in a day needs a yes: no task a person gives needs a pile of them. */
export const SIGNUPS_A_DAY = 10;
const DAY_MS = 24 * 3_600_000;

/** What to tell the agent instead of filling. */
export class AccountError extends Error {}

/** A field's number, what goes in it, and what that is. @typedef {[number, string, 'text' | 'password' | 'code']} Value */

/** @type {string | undefined} */
let code;

/** @param {Electron.WebContents} wc @param {string} call */
function onForms(wc, call) {
  code ??= [GUARD_FILE, FORM_FILE].map((file) => fs.readFileSync(file, 'utf8')).join(';\n');
  return runInPage(wc, GUARD_WORLD, `${code}\n;window.__keiroForms.${call}`);
}

/** @param {Electron.WebContents} wc @returns {Promise<import('../shared/hands-off.js').FormField[]>} */
const fieldsOf = (wc) => onForms(wc, 'fields()');

/**
 * @param {Electron.WebContents} wc @param {string} origin @param {Value[]} values
 * @returns {Promise<number[]>} the fields that took their value
 */
async function fill(wc, origin, values) {
  const done = await onForms(wc, `fill(...${JSON.stringify([origin, values])})`);
  if (!done) throw new AccountError('The page went to another site while it was being filled. Read it again.');
  return done;
}

export class Accounts {
  /**
   * @param {import('node:sqlite').DatabaseSync} db @param {import('./vault.js').Vault} vault
   * @param {() => import('../shared/hands-off.js').Details} details @param {import('./password-app.js').PasswordApp} [outside]  The user's own password app.
   */
  constructor(db, vault, details, outside) {
    this.outside = outside;
    this.db = db;
    this.vault = vault;
    this.details = details;
    // made: an account an agent created here. 0: only a sign-in agents used, remembered so it can be taken back.
    db.exec(`CREATE TABLE IF NOT EXISTS agent_accounts (id INTEGER PRIMARY KEY, origin TEXT NOT NULL, username TEXT NOT NULL, agent TEXT NOT NULL,
      made INTEGER NOT NULL, at INTEGER NOT NULL, UNIQUE(origin, username))`);
  }

  /** @param {string} url @param {string} username @param {string} agent @param {boolean} made */
  note(url, username, agent, made, now = Date.now()) {
    this.db.prepare(`INSERT INTO agent_accounts (origin, username, agent, made, at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(origin, username) DO UPDATE SET made = max(made, excluded.made)`).run(loginOrigin(url), username, agent, made ? 1 : 0, now);
  }

  /** Accounts agents made, newest first. @returns {MadeAccount[]} */
  made() {
    return this.db.prepare('SELECT id, origin, username, agent, at FROM agent_accounts WHERE made = 1 ORDER BY at DESC, id DESC').all()
      .map((r) => ({ id: Number(r.id), origin: String(r.origin), username: String(r.username), agent: String(r.agent), at: Number(r.at) }));
  }

  /** Whether agents made enough accounts today that the next one should be asked about. */
  busyDay(now = Date.now()) {
    return Number(this.db.prepare('SELECT count(*) AS n FROM agent_accounts WHERE made = 1 AND at > ?').get(now - DAY_MS)?.n) >= SIGNUPS_A_DAY;
  }

  /** Every site agents signed in to through hands-off, which are then forgotten (accounts they made stay listed). */
  takeBack() {
    const sites = this.db.prepare('SELECT DISTINCT origin FROM agent_accounts').all().map((r) => String(r.origin));
    this.db.exec('DELETE FROM agent_accounts WHERE made = 0');
    return sites;
  }

  /** Take an account off the list, with its saved password. The account itself stays on the site. @param {number} id */
  forget(id) {
    const row = this.db.prepare('SELECT origin, username FROM agent_accounts WHERE id = ?').get(id);
    if (!row) return;
    this.db.prepare('DELETE FROM agent_accounts WHERE id = ?').run(id);
    const login = this.vault.forPage(String(row.origin)).find((l) => l.username === row.username);
    if (login) this.vault.remove(login.id);
  }

  /**
   * Fill a saved login into a sign-in form. @param {Electron.WebContents} wc @param {string} agent @param {string} [username]
   * @returns {Promise<{ said: string, secret: string }>}  secret: what must never show up in an agent's answer
   */
  async login(wc, agent, username) {
    const url = wc.getURL();
    const saved = this.vault.forPage(url);
    const logins = saved.length ? saved : await this.outside?.forPage(url).catch((error) => { throw new AccountError(error.message); }) ?? [];
    if (!logins.length) throw new AccountError('No saved login for this site. Use do=signup for a new account, or do=google if the site offers it.');
    const login = username ? logins.find((l) => l.username === username) : logins[0];
    if (!login) throw new AccountError(`No saved login for "${username}" here. Saved: ${logins.map((l) => l.username || '(no username)').join(', ')}`);
    const plan = loginPlan(await fieldsOf(wc));
    if (!plan) throw new AccountError('There is no sign-in form on this page. Open the sign-in page first.');
    const { password } = typeof login.id === 'number' ? this.vault.reveal(login.id) : await /** @type {import('./password-app.js').PasswordApp} */ (this.outside).reveal(login.id).catch((error) => { throw new AccountError(error.message); });
    if (!password) throw new AccountError('That login has no password.');
    /** @type {Value[]} */
    const values = [];
    if (plan.user !== null && login.username) values.push([plan.user, login.username, 'text']);
    if (plan.password !== null) values.push([plan.password, password, 'password']);
    const done = await fill(wc, loginOrigin(url), values);
    if (plan.password !== null && !done.includes(plan.password)) throw new AccountError('The password field did not take the password. Ask the user with handoff.');
    this.note(url, login.username, agent, false);
    const others = logins.length > 1 && !username ? ` Other saved logins here: ${logins.slice(1).map((l) => l.username || '(no username)').join(', ')}.` : '';
    const filled = plan.password === null ? `Filled in ${login.username}. Go to the next step, then call account do=login again for the password.` : `Filled in the login of ${login.username || 'this site'}. Now click the sign-in button.`;
    return { said: `${filled}${others}`, secret: password };
  }

  /** Whether signing up on this page would make a second account, and for whom the first is. @param {string} url @returns {string | null} */
  existing(url, now = Date.now()) {
    const logins = this.vault.forPage(url);
    const recent = this.db.prepare('SELECT username FROM agent_accounts WHERE origin = ? AND made = 1 AND at > ?').all(loginOrigin(url), now - RETRY_MS).map((r) => String(r.username));
    return logins.find((l) => !recent.includes(l.username))?.username ?? null;
  }

  /**
   * Fill a sign-up form with the user's details and a new password, which is saved first so it is never lost.
   * @param {Electron.WebContents} wc @param {string} agent @returns {Promise<{ said: string, secret: string }>}
   */
  async signup(wc, agent) {
    const url = wc.getURL();
    const had = this.existing(url);
    if (had !== null) throw new AccountError(`The user already has an account here (${had || 'no username'}). Use do=login.`);
    const details = this.details();
    if (!details.email) throw new AccountError('The user has not filled in their email in Settings, Agents & MCP. Ask them to.');
    const plan = signupPlan(await fieldsOf(wc), details);
    if (!plan) throw new AccountError('This form changes the password of an account that exists. Ask the user with handoff.');
    if (!plan.values.length && !plan.passwords.length) throw new AccountError('There is no sign-up form on this page. Open the sign-up page first.');
    /** @type {Value[]} */
    const values = plan.values.map(([i, value]) => [i, value, 'text']);
    let password = '';
    if (plan.passwords.length) {
      const username = plan.username || details.email;
      // The form came back with an error, or the password is on the second page: the same account, so the same password.
      const again = this.vault.forPage(url)[0];
      try {
        password = again ? this.vault.reveal(again.id).password : makePassword(plan.maxLength);
      } catch (error) {
        throw new AccountError(`${error instanceof Error ? error.message : error} Ask the user with handoff.`);
      }
      if (!again) this.vault.save(url, username, password);
      this.note(url, again?.username ?? username, agent, true);
      for (const i of plan.passwords) values.push([i, password, 'password']);
    }
    const done = await fill(wc, loginOrigin(url), values);
    if (plan.passwords.some((i) => !done.includes(i))) throw new AccountError('A password field did not take the new password. Read the page, then call do=signup again.');
    return { said: `${filledText(plan)}${plan.passwords.length ? ' A new password is filled in and saved in the user’s passwords; you never see it.' : ' There is no password field on this step.'} Fill in what is left yourself, then send the form.`, secret: password };
  }

  /**
   * Where a one-time code goes on this page, closed to agents from here on. @param {Electron.WebContents} wc
   */
  async codeSpot(wc) {
    const plan = codePlan(await fieldsOf(wc));
    if (!plan) throw new AccountError('There is no field for a code on this page. Make the site send one first. For a card, call handoff.');
    await onForms(wc, `protect(${JSON.stringify(plan.into)})`);
    return plan;
  }

  /** Put a code in. The page may have drawn itself again since it was looked at. @param {Electron.WebContents} wc @param {string} origin @param {string} code */
  async putCode(wc, origin, code) {
    const { into, length } = await this.codeSpot(wc);
    if (length && code.length !== length) throw new AccountError(`The site wants a code of ${length} characters. Call this again.`);
    const done = await fill(wc, origin, into.map((i, at) => [i, length ? code[at] : code, 'code']));
    if (!done.length) throw new AccountError('The field did not take the code. Read the page, then call this again.');
  }

  /** What this form needs that the user hasn't given. @param {Electron.WebContents} wc */
  async needed(wc) {
    return neededDetails(await fieldsOf(wc), this.details());
  }

  /** Fill any form with the user's details. @param {Electron.WebContents} wc @returns {Promise<{ said: string, secret: string }>} */
  async form(wc) {
    const plan = detailsPlan(await fieldsOf(wc), this.details());
    if (!plan.values.length) throw new AccountError(plan.missing.length ? `The user has not given: ${plan.missing.join(', ')}. Ask them.` : 'No field here asks for the user’s details.');
    await fill(wc, loginOrigin(wc.getURL()), plan.values.map(([i, value]) => [i, value, 'text']));
    return { said: `${filledText(plan)} Fill in what is left yourself.`, secret: '' };
  }
}

/** Labels come from the page: quoted, so they can't pass for Keiroid's own words. @param {{ filled: string[], missing: string[] }} plan */
const filledText = ({ filled, missing }) => `Filled in: ${filled.map((l) => JSON.stringify(l)).join(', ') || 'nothing'}.${missing.length ? ` The user has not given: ${missing.map((l) => JSON.stringify(l)).join(', ')}.` : ''}`;

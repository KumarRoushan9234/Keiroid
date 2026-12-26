// Saved passwords for one profile. Each password is encrypted on its own with the OS keychain (DPAPI on Windows,
// Keychain on macOS, libsecret on Linux) before it touches disk. Passwords never go to the UI or to agents:
// main decrypts one only to fill a page the user clicked, or to put it on the clipboard.

import { homeOf } from '../shared/privacy.js';

/** @typedef {{ encrypt(text: string): Buffer, decrypt(data: Buffer): string, available(): boolean }} Cipher */
/** @typedef {{ id: number, origin: string, username: string, usedAt: number }} Login */

const MAX_FIELD = 1000;
const MAX_KEY = 10_000;

/** The origin a password belongs to, or '' for pages that can't have one. @param {string} url */
export function loginOrigin(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : '';
  } catch {
    return '';
  }
}

/** www.example.com and example.com share passwords; nothing else does. @param {string} origin */
const sameSite = (origin) => {
  try {
    const u = new URL(origin);
    const bare = u.hostname.replace(/^www\./, '');
    return [`${u.protocol}//${bare}${u.port ? `:${u.port}` : ''}`, `${u.protocol}//www.${bare}${u.port ? `:${u.port}` : ''}`];
  } catch {
    return [origin];
  }
};

/**
 * Parse a password CSV exported by Chrome, Edge, Brave, Firefox, Bitwarden or 1Password.
 * Needs url, username and password columns (names vary a little between apps).
 * @param {string} text
 * @returns {{ origin: string, username: string, password: string }[]}
 */
export function parsePasswordCsv(text) {
  /** @type {string[][]} */
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const header = (rows.shift() ?? []).map((h) => h.trim().toLowerCase().replace(/^﻿/, ''));
  const col = (/** @type {string[]} */ names) => header.findIndex((h) => names.includes(h));
  const url = col(['url', 'login_uri', 'website', 'origin', 'login url']);
  const user = col(['username', 'login_username', 'user', 'login', 'email']);
  const pass = col(['password', 'login_password']);
  if (url === -1 || pass === -1) throw new Error('The file needs url and password columns.');
  return rows
    .map((r) => ({ origin: loginOrigin((r[url] ?? '').trim()), username: user === -1 ? '' : (r[user] ?? '').trim(), password: r[pass] ?? '' }))
    .filter((r) => r.origin && r.password && r.password.length <= MAX_FIELD && r.username.length <= MAX_FIELD);
}

export class Vault {
  /** @param {import('node:sqlite').DatabaseSync} db @param {Cipher} cipher */
  constructor(db, cipher) {
    this.db = db;
    this.cipher = cipher;
    db.exec(`
      CREATE TABLE IF NOT EXISTS logins (id INTEGER PRIMARY KEY, origin TEXT NOT NULL, username TEXT NOT NULL, secret BLOB NOT NULL,
        created_at INTEGER NOT NULL, used_at INTEGER NOT NULL, UNIQUE(origin, username));
      CREATE TABLE IF NOT EXISTS never_save (origin TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS keys (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, sites TEXT NOT NULL, secret BLOB NOT NULL, used_at INTEGER NOT NULL DEFAULT 0);
    `);
  }

  get available() {
    return this.cipher.available();
  }

  /** Saved logins for a page (no passwords). @param {string} url @returns {Login[]} */
  forPage(url) {
    const origin = loginOrigin(url);
    if (!origin) return [];
    const [a, b] = sameSite(origin);
    return this.db.prepare('SELECT id, origin, username, used_at FROM logins WHERE origin IN (?, ?) ORDER BY used_at DESC').all(a, b ?? a).map(toLogin);
  }

  /** Every saved login (no passwords). @returns {Login[]} */
  all() {
    return this.db.prepare('SELECT id, origin, username, used_at FROM logins ORDER BY origin, username').all().map(toLogin);
  }

  /**
   * What to ask after a login form was sent: nothing, save it, or update the saved password.
   * @param {string} url @param {string} username @param {string} password
   * @returns {'none' | 'save' | 'update'}
   */
  offerFor(url, username, password) {
    const origin = loginOrigin(url);
    if (!origin || !password || !this.available || this.isNever(origin)) return 'none';
    const row = this.db.prepare('SELECT id, secret FROM logins WHERE origin = ? AND username = ?').get(origin, username);
    if (!row) return 'save';
    if (this.cipher.decrypt(Buffer.from(/** @type {Uint8Array} */ (row.secret))) === password) {
      this.db.prepare('UPDATE logins SET used_at = ? WHERE id = ?').run(Date.now(), row.id);
      return 'none';
    }
    return 'update';
  }

  /** Save or replace. @param {string} url @param {string} username @param {string} password */
  save(url, username, password) {
    const origin = loginOrigin(url);
    if (!origin || !password) throw new Error('Nothing to save');
    if (!this.available) throw new Error('This system has no secure storage for passwords');
    const now = Date.now();
    this.db.prepare(`INSERT INTO logins (origin, username, secret, created_at, used_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(origin, username) DO UPDATE SET secret = excluded.secret, used_at = excluded.used_at`)
      .run(origin, username.slice(0, MAX_FIELD), this.cipher.encrypt(password.slice(0, MAX_FIELD)), now, now);
  }

  /** Decrypt one password, for filling or copying. @param {number} id */
  reveal(id) {
    const row = this.db.prepare('SELECT origin, username, secret FROM logins WHERE id = ?').get(id);
    if (!row) throw new Error('Not found');
    this.db.prepare('UPDATE logins SET used_at = ? WHERE id = ?').run(Date.now(), id);
    return { origin: String(row.origin), username: String(row.username), password: this.cipher.decrypt(Buffer.from(/** @type {Uint8Array} */ (row.secret))) };
  }

  /** @param {number} id */
  remove(id) {
    this.db.prepare('DELETE FROM logins WHERE id = ?').run(id);
  }

  // ---------- keys agents use by name ----------

  /** Every key, without its value. @returns {{ id: number, name: string, sites: string[], usedAt: number }[]} */
  keys() {
    return this.db.prepare('SELECT id, name, sites, used_at FROM keys ORDER BY name COLLATE NOCASE').all()
      .map((r) => ({ id: Number(r.id), name: String(r.name), sites: JSON.parse(String(r.sites)), usedAt: Number(r.used_at) }));
  }

  /** The names of the keys that may go into this page. @param {string} url */
  keysFor(url) {
    const home = homeOf(url);
    return home ? this.keys().filter((k) => k.sites.includes(home)).map((k) => k.name) : [];
  }

  /** Save a key; the same name again replaces it. @param {string} name @param {string[]} sites @param {string} value */
  saveKey(name, sites, value) {
    const label = name.replace(/\s+/g, ' ').trim();
    if (!label || label.length > 60) throw new Error('Give the key a name.');
    const homes = [...new Set(sites.map((s) => homeOf(/^https?:\/\//.test(s) ? s : `https://${s}`)))];
    if (!homes.length || homes.includes('')) throw new Error('Enter a site like example.com');
    if (!value.trim() || value.length > MAX_KEY) throw new Error('Paste the key.');
    if (!this.available) throw new Error('This system has no secure storage for keys');
    this.db.prepare('INSERT INTO keys (name, sites, secret) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET name = excluded.name, sites = excluded.sites, secret = excluded.secret')
      .run(label, JSON.stringify(homes), this.cipher.encrypt(value.trim()));
  }

  /** A key's value, for one of its own sites only. @param {string} name @param {string} url */
  useKey(name, url) {
    const row = this.db.prepare('SELECT id, sites, secret FROM keys WHERE name = ?').get(name);
    if (!row || !JSON.parse(String(row.sites)).includes(homeOf(url))) return '';
    this.db.prepare('UPDATE keys SET used_at = ? WHERE id = ?').run(Date.now(), row.id);
    return this.cipher.decrypt(Buffer.from(/** @type {Uint8Array} */ (row.secret)));
  }

  /** @param {number} id */
  removeKey(id) {
    this.db.prepare('DELETE FROM keys WHERE id = ?').run(id);
  }

  /** @param {string} url */
  never(url) {
    const origin = loginOrigin(url);
    if (origin) this.db.prepare('INSERT OR IGNORE INTO never_save (origin) VALUES (?)').run(origin);
  }

  /** @param {string} origin */
  isNever(origin) {
    return Boolean(this.db.prepare('SELECT 1 FROM never_save WHERE origin = ?').get(origin));
  }

  neverList() {
    return this.db.prepare('SELECT origin FROM never_save ORDER BY origin').all().map((r) => String(r.origin));
  }

  /** @param {string} origin */
  allowAgain(origin) {
    this.db.prepare('DELETE FROM never_save WHERE origin = ?').run(origin);
  }

  /** Import parsed CSV rows; existing logins keep their password. @param {{ origin: string, username: string, password: string }[]} rows */
  import(rows) {
    if (!this.available) throw new Error('This system has no secure storage for passwords');
    const insert = this.db.prepare(`INSERT INTO logins (origin, username, secret, created_at, used_at) VALUES (?, ?, ?, ?, 0) ON CONFLICT(origin, username) DO NOTHING`);
    let added = 0;
    this.db.exec('BEGIN');
    try {
      for (const r of rows) added += Number(insert.run(r.origin, r.username, this.cipher.encrypt(r.password), Date.now()).changes);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return added;
  }
}

/** @param {Record<string, unknown>} r @returns {Login} */
const toLogin = (r) => ({ id: Number(r.id), origin: String(r.origin), username: String(r.username), usedAt: Number(r.used_at) });

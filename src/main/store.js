// Settings and secrets on disk. Secrets are encrypted with the OS keychain (DPAPI on Windows) via safeStorage.
import { safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { cleanDetails } from '../shared/hands-off.js';
import { DEFAULTS, SECRET_NAMES, cleanSettings } from '../shared/settings.js';

/** @typedef {import('../shared/settings.js').Settings} Settings */
/** @typedef {import('../shared/settings.js').SecretName} SecretName */

/** The user's details are personal, so they are kept encrypted beside the secrets. */
const DETAILS_KEY = 'details';

/** @param {string} file */
function readJson(file) {
  try {
    // Notepad and PowerShell may add a byte-order mark, which JSON.parse rejects.
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') console.error(`Could not read ${file}:`, error);
    return {};
  }
}

/** Write via a temp file so a crash never leaves half a file. @param {string} file @param {unknown} data */
function writeJson(file, data) {
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(data, null, 2));
  fs.renameSync(temp, file);
}

export class Store {
  /** @param {string} dir */
  constructor(dir) {
    fs.mkdirSync(dir, { recursive: true });
    this.dir = dir;
    this.settingsFile = path.join(dir, 'settings.json');
    this.secretsFile = path.join(dir, 'secrets.json');
    /** @type {Settings} */
    this.settings = cleanSettings(readJson(this.settingsFile), DEFAULTS);
    /** Decrypted secrets, read from disk once: the UI asks which are set on every state update. @type {Map<string, string> | null} */
    this.secretCache = null;
  }

  /** @param {Partial<Record<keyof Settings, unknown>>} changes */
  update(changes) {
    this.settings = cleanSettings(changes, this.settings);
    writeJson(this.settingsFile, this.settings);
    return this.settings;
  }

  /** Env vars win, so a developer can run with KEIRO_API_KEY etc. without saving anything. @param {SecretName} name */
  secret(name) {
    const env = { keiroKey: 'KEIRO_API_KEY', anthropicKey: 'ANTHROPIC_API_KEY', openaiKey: 'OPENAI_API_KEY', lakeKey: 'KEIROLAKE_API_KEY', bitwardenSession: 'BW_SESSION' }[name];
    if (process.env[env]) return /** @type {string} */ (process.env[env]);
    return this.decrypted().get(name) ?? '';
  }

  /** Every saved secret, decrypted on first use and kept in memory (main process only). */
  decrypted() {
    if (this.secretCache) return this.secretCache;
    /** @type {Map<string, string>} */
    const cache = new Map();
    if (safeStorage.isEncryptionAvailable()) {
      for (const [name, stored] of Object.entries(readJson(this.secretsFile))) {
        if (typeof stored !== 'string') continue;
        try {
          cache.set(name, safeStorage.decryptString(Buffer.from(stored, 'base64')));
        } catch (error) {
          console.error(`Could not decrypt the saved ${name}:`, error);
        }
      }
    }
    this.secretCache = cache;
    return cache;
  }

  /** @param {string} name @param {string} value Empty clears it. */
  setSecret(name, value) {
    if (!SECRET_NAMES.includes(/** @type {SecretName} */ (name))) throw new Error('Unknown secret');
    this.encrypt(name, value);
  }

  /** The user's name, address and so on, for hands-off forms. @returns {import('../shared/hands-off.js').Details} */
  details() {
    try {
      return cleanDetails(JSON.parse(this.decrypted().get(DETAILS_KEY) ?? '{}'));
    } catch {
      return {};
    }
  }

  /** @param {unknown} details */
  setDetails(details) {
    const clean = cleanDetails(details);
    this.encrypt(DETAILS_KEY, Object.keys(clean).length ? JSON.stringify(clean) : '');
  }

  /** @param {string} name @param {string} value Empty clears it. */
  encrypt(name, value) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('This system has no secure storage for keys');
    const all = readJson(this.secretsFile);
    const clean = value.trim();
    if (clean) all[name] = safeStorage.encryptString(clean).toString('base64');
    else delete all[name];
    writeJson(this.secretsFile, all);
    if (clean) this.decrypted().set(name, clean);
    else this.decrypted().delete(name);
  }

  /** Which secrets are set, never their values. */
  secretsSet() {
    return Object.fromEntries(SECRET_NAMES.map((name) => [name, Boolean(this.secret(name))]));
  }
}

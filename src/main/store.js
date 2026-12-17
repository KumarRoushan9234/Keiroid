// Settings and secrets on disk. Secrets are encrypted with the OS keychain (DPAPI on Windows) via safeStorage.
import { safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULTS, SECRET_NAMES, cleanSettings } from '../shared/settings.js';

/** @typedef {import('../shared/settings.js').Settings} Settings */
/** @typedef {import('../shared/settings.js').SecretName} SecretName */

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
  }

  /** @param {Partial<Record<keyof Settings, unknown>>} changes */
  update(changes) {
    this.settings = cleanSettings(changes, this.settings);
    writeJson(this.settingsFile, this.settings);
    return this.settings;
  }

  /** Env vars win, so a developer can run with KEIRO_API_KEY etc. without saving anything. @param {SecretName} name */
  secret(name) {
    const env = { keiroKey: 'KEIRO_API_KEY', anthropicKey: 'ANTHROPIC_API_KEY', openaiKey: 'OPENAI_API_KEY', lakeKey: 'KEIROLAKE_API_KEY' }[name];
    if (process.env[env]) return /** @type {string} */ (process.env[env]);
    const stored = readJson(this.secretsFile)[name];
    if (typeof stored !== 'string' || !safeStorage.isEncryptionAvailable()) return '';
    try {
      return safeStorage.decryptString(Buffer.from(stored, 'base64'));
    } catch (error) {
      console.error(`Could not decrypt the saved ${name}:`, error);
      return '';
    }
  }

  /** @param {string} name @param {string} value Empty clears it. */
  setSecret(name, value) {
    if (!SECRET_NAMES.includes(/** @type {SecretName} */ (name))) throw new Error('Unknown secret');
    if (!safeStorage.isEncryptionAvailable()) throw new Error('This system has no secure storage for keys');
    const all = readJson(this.secretsFile);
    if (value.trim()) all[name] = safeStorage.encryptString(value.trim()).toString('base64');
    else delete all[name];
    writeJson(this.secretsFile, all);
  }

  /** Which secrets are set, never their values. */
  secretsSet() {
    return Object.fromEntries(SECRET_NAMES.map((name) => [name, Boolean(this.secret(name))]));
  }
}

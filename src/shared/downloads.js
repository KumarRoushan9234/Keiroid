// Downloads: saved to the Downloads folder (or wherever you choose), listed in the side panel, kept across restarts.
// Agent tabs download only what the user allows. Private downloads still save, but are never written to the list on disk.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_KEPT = 100;
const MAX_NAME = 180;

/** @typedef {'progressing' | 'completed' | 'cancelled' | 'interrupted'} DownloadState */
/**
 * @typedef {object} DownloadEntry
 * @property {number} id
 * @property {string} name
 * @property {string} file
 * @property {string} url
 * @property {number} received
 * @property {number} total
 * @property {DownloadState} state
 * @property {boolean} paused
 * @property {number} at
 * @property {boolean} [private]
 * @property {string} [agent]  The agent whose tab it came from.
 */
/** Whether an agent may have this file; also says whose it is (entry.agent). @typedef {(wc: Electron.WebContents, entry: DownloadEntry) => Promise<boolean>} AskAgentDownload */

/** Files that can run programs. */
export const RISKY = /\.(exe|msi|msix|appx|bat|cmd|com|scr|pif|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|jar|reg|cpl|dll|sh|command|app|dmg|pkg|deb|rpm|appimage)$/i;

/** A file name that is safe on every OS. @param {string} name */
export function safeName(name) {
  // Both separators on every OS: path.basename only knows the current one, so a Windows path would survive on Linux.
  const last = String(name || '').split(/[\\/]/).pop() ?? '';
  const base = last.replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '');
  const clean = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(base) ? `_${base}` : base;
  if (!clean) return 'download';
  if (clean.length <= MAX_NAME) return clean;
  const ext = path.extname(clean).slice(0, 20);
  return clean.slice(0, MAX_NAME - ext.length) + ext;
}

/** `name.pdf`, then `name (1).pdf`, `name (2).pdf`, … whichever doesn't exist yet. @param {string} dir @param {string} name @param {(p: string) => boolean} [exists] */
export function uniquePath(dir, name, exists = fs.existsSync) {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let i = 0; i < 10_000; i++) {
    const candidate = path.join(dir, i ? `${stem} (${i})${ext}` : name);
    if (!exists(candidate)) return candidate;
  }
  return path.join(dir, `${stem} (${Date.now()})${ext}`);
}

/** Move a file, also to another drive. @param {string} from @param {string} to */
function move(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
  fs.rmSync(from, { force: true });
}

export class Downloads extends EventEmitter {
  /**
   * @param {{ file: string, folder: () => string, ask: () => boolean, choose: (suggested: string) => string | undefined, allowed?: AskAgentDownload }} options
   */
  constructor({ file, folder, ask, choose, allowed }) {
    super();
    this.file = file;
    this.folder = folder;
    this.ask = ask;
    this.choose = choose;
    this.allowed = allowed ?? (async () => false);
    /** @type {DownloadEntry[]} */
    this.entries = [];
    /** @type {Map<number, Electron.DownloadItem>} */
    this.items = new Map();
    this.nextId = 1;
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(saved)) {
        this.entries = saved.filter((e) => e && typeof e.file === 'string' && typeof e.name === 'string').slice(-MAX_KEPT)
          .map((e) => ({ ...e, state: e.state === 'progressing' ? 'interrupted' : e.state, paused: false }));
        this.nextId = Math.max(0, ...this.entries.map((e) => Number(e.id) || 0)) + 1;
      }
    } catch {
      // no list yet
    }
  }

  /** Watch a session. An agent's file waits in a temporary folder until the user allows it. @param {Electron.Session} s @param {'user' | 'private' | 'agent'} kind */
  attach(s, kind) {
    s.on('will-download', (_event, item, wc) => {
      const name = safeName(item.getFilename());
      // A file being downloaded isn't always on disk yet, so its name counts as taken too.
      const taken = new Set(this.entries.filter((e) => e.state === 'progressing').map((e) => e.file));
      let target = uniquePath(this.folder(), name, (p) => taken.has(p) || fs.existsSync(p));
      if (this.ask() && kind !== 'agent') {
        const chosen = this.choose(target);
        if (!chosen) return item.cancel();
        target = chosen;
      }
      const held = kind === 'agent' ? path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-file-')), name) : '';
      item.setSavePath(held || target);
      if (held) item.pause(); // a small file may be there already
      /** @type {DownloadEntry} */
      const entry = { id: this.nextId++, name: path.basename(target), file: target, url: item.getURL().slice(0, 2000), received: 0, total: item.getTotalBytes(), state: 'progressing', paused: false, at: Date.now(), ...(kind === 'private' ? { private: true } : {}) };
      this.entries.push(entry);
      if (this.entries.length > MAX_KEPT) {
        const oldest = this.entries.findIndex((e) => e.state !== 'progressing');
        if (oldest !== -1) this.entries.splice(oldest, 1);
      }
      this.items.set(entry.id, item);
      const update = () => {
        entry.received = item.getReceivedBytes();
        entry.total = item.getTotalBytes();
        entry.paused = item.isPaused();
        this.emit('change');
      };
      item.on('updated', (_e, state) => {
        entry.state = state === 'interrupted' ? 'interrupted' : 'progressing';
        update();
      });
      const finish = (/** @type {DownloadState} */ state) => {
        this.items.delete(entry.id);
        entry.state = state;
        update();
        this.save();
        if (state === 'completed') this.emit('done', entry);
      };
      const begin = () => { this.emit('started', entry); update(); };
      if (!held) {
        item.once('done', (_e, state) => finish(state));
        return begin();
      }
      const got = new Promise((resolve) => item.once('done', (_e, state) => resolve(state)));
      void this.allowed(wc, entry).catch(() => false).then(async (ok) => {
        if (ok) {
          if (item.isPaused()) item.resume();
          begin();
        } else item.cancel();
        const state = await got;
        if (ok && state === 'completed') move(held, target);
        finish(ok ? state : 'cancelled');
      }).catch((error) => {
        console.error('Could not save an agent’s file:', error);
        finish('interrupted');
      }).finally(() => fs.rmSync(path.dirname(held), { recursive: true, force: true }));
    });
  }

  /** For the UI: newest first, with whether the file is still there. */
  list() {
    return [...this.entries].reverse().map((e) => ({ ...e, exists: e.state !== 'completed' || fs.existsSync(e.file) }));
  }

  get active() {
    return this.entries.filter((e) => e.state === 'progressing').length;
  }

  /** @param {number} id */
  get(id) {
    return this.entries.find((e) => e.id === id);
  }

  /** @param {number} id */
  cancel(id) {
    this.items.get(id)?.cancel();
  }

  /** @param {number} id */
  togglePause(id) {
    const item = this.items.get(id);
    if (!item) return;
    if (item.isPaused()) item.resume();
    else item.pause();
    this.emit('change');
  }

  /** Forget finished downloads (the files stay). */
  clear() {
    this.entries = this.entries.filter((e) => e.state === 'progressing');
    this.save();
    this.emit('change');
  }

  /** @param {number} id */
  remove(id) {
    this.entries = this.entries.filter((e) => e.id !== id || e.state === 'progressing');
    this.save();
    this.emit('change');
  }

  save() {
    try {
      const keep = this.entries.filter((e) => !e.private && e.state !== 'progressing');
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(keep));
      fs.renameSync(`${this.file}.tmp`, this.file);
    } catch (error) {
      console.error('Could not save downloads:', /** @type {Error} */ (error).message);
    }
  }
}

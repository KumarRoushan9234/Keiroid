// Import bookmarks and history from Chromium browsers on this computer. Never passwords, cookies or cards.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MAX_HISTORY_ROWS = 50_000;
/** Chromium counts microseconds from 1601-01-01. */
const CHROME_EPOCH_OFFSET_MS = 11_644_473_600_000;

/** @typedef {{ id: string, name: string, dir: string }} Source */

/** @param {number | bigint | string} t Chromium time. */
export const chromeTime = (t) => {
  const ms = Number(BigInt(t || 0) / 1000n) - CHROME_EPOCH_OFFSET_MS;
  return ms > 0 ? ms : 0;
};

/** The "Default" profile folder of each browser, where it is installed. @returns {Source[]} */
export function sources() {
  const home = os.homedir();
  const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const roots = process.platform === 'win32'
    ? { chrome: [local, 'Google', 'Chrome', 'User Data'], edge: [local, 'Microsoft', 'Edge', 'User Data'], brave: [local, 'BraveSoftware', 'Brave-Browser', 'User Data'] }
    : process.platform === 'darwin'
      ? { chrome: [home, 'Library', 'Application Support', 'Google', 'Chrome'], edge: [home, 'Library', 'Application Support', 'Microsoft Edge'], brave: [home, 'Library', 'Application Support', 'BraveSoftware', 'Brave-Browser'] }
      : { chrome: [home, '.config', 'google-chrome'], edge: [home, '.config', 'microsoft-edge'], brave: [home, '.config', 'BraveSoftware', 'Brave-Browser'] };
  const names = { chrome: 'Chrome', edge: 'Edge', brave: 'Brave' };
  return Object.entries(roots)
    .map(([id, parts]) => ({ id, name: names[/** @type {keyof typeof names} */ (id)], dir: path.join(...parts, 'Default') }))
    .filter((s) => fs.existsSync(s.dir));
}

/**
 * Flatten Chromium's Bookmarks JSON into a list with folder paths.
 * @param {string} json
 * @returns {{ url: string, title: string, folder: string, addedAt: number }[]}
 */
export function parseBookmarks(json) {
  const data = JSON.parse(json);
  /** @type {{ url: string, title: string, folder: string, addedAt: number }[]} */
  const out = [];
  /** @param {any} node @param {string} folder */
  const walk = (node, folder) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'url' && typeof node.url === 'string') {
      out.push({ url: node.url, title: String(node.name ?? ''), folder, addedAt: chromeTime(node.date_added ?? 0) || Date.now() });
    }
    if (Array.isArray(node.children)) {
      const name = node.type === 'folder' ? String(node.name ?? '') : '';
      const inside = name ? (folder ? `${folder}/${name}` : name) : folder;
      for (const child of node.children) walk(child, inside);
    }
  };
  const roots = data?.roots ?? {};
  // Root folders become the top level: "Bookmarks bar", "Other bookmarks", ...
  for (const key of ['bookmark_bar', 'other', 'synced']) {
    const root = roots[key];
    if (root) for (const child of root.children ?? []) walk(child, String(root.name ?? ''));
  }
  return out;
}

/** Read history from a copy, since the browser keeps its own file locked. @param {string} file */
export function readHistory(file) {
  const copy = path.join(os.tmpdir(), `keiro-import-${process.pid}-${Date.now()}.sqlite`);
  fs.copyFileSync(file, copy);
  try {
    const db = new DatabaseSync(copy, { readOnly: true });
    try {
      const query = db.prepare(`SELECT url, title, visit_count, last_visit_time FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC LIMIT ?`);
      query.setReadBigInts(true); // Chromium times don't fit in a JavaScript number
      return query.all(MAX_HISTORY_ROWS)
        .map((r) => ({ url: String(r.url), title: String(r.title ?? ''), visits: Number(r.visit_count ?? 1), lastAt: chromeTime(/** @type {bigint} */ (r.last_visit_time)) }))
        .filter((r) => r.lastAt > 0);
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(copy, { force: true });
  }
}

/** Everything we take from one browser. @param {string} id */
export function readSource(id) {
  const source = sources().find((s) => s.id === id);
  if (!source) throw new Error('That browser is not on this computer.');
  const bookmarksFile = path.join(source.dir, 'Bookmarks');
  const historyFile = path.join(source.dir, 'History');
  const bookmarks = fs.existsSync(bookmarksFile) ? parseBookmarks(fs.readFileSync(bookmarksFile, 'utf8')).map((b) => ({ ...b, folder: b.folder ? `${source.name}/${b.folder}` : source.name })) : [];
  const history = fs.existsSync(historyFile) ? readHistory(historyFile) : [];
  return { name: source.name, bookmarks, history };
}

// Import bookmarks and history from Chromium browsers on this computer. Never passwords, cookies or cards.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { arcSpaces, parseArcSidebar } from '../shared/arc-sidebar.js';

const MAX_HISTORY_ROWS = 50_000;
/** Chromium counts microseconds from 1601-01-01. */
const CHROME_EPOCH_OFFSET_MS = 11_644_473_600_000;

/** @typedef {{ id: string, name: string, dir: string }} Source */
/** Where to look: the real folders by default, a fake home in tests. @typedef {{ home?: string, local?: string, platform?: NodeJS.Platform }} Where */

/** @param {number | bigint | string} t Chromium time. */
export const chromeTime = (t) => {
  const ms = Number(BigInt(t || 0) / 1000n) - CHROME_EPOCH_OFFSET_MS;
  return ms > 0 ? ms : 0;
};

const BROWSERS = /** @type {const} */ ({ chrome: 'Chrome', edge: 'Edge', brave: 'Brave', arc: 'Arc' });
/** Arc's spaces, folders and pinned tabs, beside its profiles folder. */
const ARC_SIDEBAR = 'StorableSidebar.json';

/** Windows keeps Arc's files in its Store package, whose name ends in a publisher code. @param {string} local */
function arcOnWindows(local) {
  const packages = path.join(local, 'Packages');
  const name = fs.existsSync(packages) ? fs.readdirSync(packages).find((n) => n.startsWith('TheBrowserCompany.Arc_')) : undefined;
  return [packages, name ?? 'TheBrowserCompany.Arc', 'LocalCache', 'Local', 'Arc', 'User Data'];
}

/** The folder that holds each browser's profiles. @param {Where} where */
function roots({ home = os.homedir(), local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), platform = process.platform } = {}) {
  if (platform === 'win32') return { chrome: [local, 'Google', 'Chrome', 'User Data'], edge: [local, 'Microsoft', 'Edge', 'User Data'], brave: [local, 'BraveSoftware', 'Brave-Browser', 'User Data'], arc: arcOnWindows(local) };
  if (platform === 'darwin') return { chrome: [home, 'Library', 'Application Support', 'Google', 'Chrome'], edge: [home, 'Library', 'Application Support', 'Microsoft Edge'], brave: [home, 'Library', 'Application Support', 'BraveSoftware', 'Brave-Browser'], arc: [home, 'Library', 'Application Support', 'Arc', 'User Data'] };
  return { chrome: [home, '.config', 'google-chrome'], edge: [home, '.config', 'microsoft-edge'], brave: [home, '.config', 'BraveSoftware', 'Brave-Browser'] };
}

/** The names people gave their profiles ("Work"), from the browser's Local State. @param {string} root @returns {Record<string, string>} */
function profileNames(root) {
  try {
    const cache = JSON.parse(fs.readFileSync(path.join(root, 'Local State'), 'utf8').replace(/^\uFEFF/, ''))?.profile?.info_cache ?? {};
    return Object.fromEntries(Object.entries(cache).map(([dir, info]) => [dir, String(/** @type {any} */ (info)?.name ?? '')]));
  } catch {
    return {};
  }
}

/** Every profile of each browser that is installed and has history or bookmarks. @param {Where} [where] @returns {Source[]} */
export function sources(where = {}) {
  /** @type {Source[]} */
  const found = [];
  for (const [id, parts] of Object.entries(roots(where))) {
    const root = path.join(...parts);
    if (!fs.existsSync(root)) continue;
    const label = BROWSERS[/** @type {keyof typeof BROWSERS} */ (id)];
    const names = profileNames(root);
    const dirs = fs.readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^(Default|Profile \d+)$/.test(d.name))
      .filter((d) => fs.existsSync(path.join(root, d.name, 'History')) || fs.existsSync(path.join(root, d.name, 'Bookmarks')))
      .map((d) => d.name)
      .sort((x, y) => (x === 'Default' ? -1 : y === 'Default' ? 1 : x.localeCompare(y, undefined, { numeric: true })));
    // One profile: just "Chrome". Several: "Chrome (Work)", the folder name when it has no name, and both when two share a name.
    const given = dirs.map((dir) => names[dir] || dir);
    dirs.forEach((dir, i) => {
      const twin = given.filter((g) => g === given[i]).length > 1;
      const name = dirs.length === 1 ? label : `${label} (${twin && given[i] !== dir ? `${given[i]}, ${dir}` : given[i]})`;
      found.push({ id: `${id}:${dir}`, name, dir: path.join(root, dir) });
    });
  }
  return found;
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
  try {
    fs.copyFileSync(file, copy);
  } catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code;
    if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') throw new Error('The browser has its history locked. Close it and try again.');
    throw error;
  }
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

/** Everything we take from one browser profile. @param {string} id @param {Where} [where] */
export function readSource(id, where = {}) {
  const source = sources(where).find((s) => s.id === id);
  if (!source) throw new Error('That browser is not on this computer.');
  const bookmarksFile = path.join(source.dir, 'Bookmarks');
  const historyFile = path.join(source.dir, 'History');
  const bookmarks = fs.existsSync(bookmarksFile) ? parseBookmarks(fs.readFileSync(bookmarksFile, 'utf8')).map((b) => ({ ...b, folder: b.folder ? `${source.name}/${b.folder}` : source.name })) : [];
  /** @type {ReturnType<typeof arcSpaces>} */
  let spaces = [];
  // One sidebar for all of Arc's profiles: it comes with the first.
  if (id.startsWith('arc:') && sources(where).find((s) => s.id.startsWith('arc:'))?.id === id) {
    const sidebar = path.join(source.dir, '..', '..', ARC_SIDEBAR);
    const tabs = fs.existsSync(sidebar) ? parseArcSidebar(fs.readFileSync(sidebar, 'utf8')) : [];
    bookmarks.push(...tabs.map((b) => ({ ...b, folder: `${source.name}/${b.folder}`, addedAt: Date.now() })));
    spaces = arcSpaces(tabs);
  }
  const history = fs.existsSync(historyFile) ? readHistory(historyFile) : [];
  return { name: source.name, bookmarks, history, spaces };
}

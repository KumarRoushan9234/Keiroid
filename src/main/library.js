// History and bookmarks for one profile, in one SQLite file (Node's built-in node:sqlite, no native module).
import { DatabaseSync } from 'node:sqlite';

const MAX_HISTORY = 100_000;
const DAY_MS = 86_400_000;

/** @typedef {{ url: string, title: string, visits: number, lastAt: number }} HistoryEntry */
/** @typedef {{ id: number, url: string, title: string, folder: string, addedAt: number }} Bookmark */
/** @typedef {{ url: string, title: string, kind: 'bookmark' | 'history' }} Suggestion */

/** Only real web pages are worth remembering. @param {string} url */
export const rememberable = (url) => /^https?:\/\//i.test(url) && url.length <= 4096;

/** Escape LIKE wildcards so a typed % or _ matches itself. @param {string} s */
const like = (s) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export class Library {
  /** @param {string} file  Path to the database, or ':memory:' for tests. */
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS history (url TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', visits INTEGER NOT NULL DEFAULT 1, last_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS history_last ON history(last_at);
      CREATE TABLE IF NOT EXISTS bookmarks (id INTEGER PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL DEFAULT '', folder TEXT NOT NULL DEFAULT '', added_at INTEGER NOT NULL);
    `);
    this.visitStmt = this.db.prepare(`INSERT INTO history (url, title, visits, last_at) VALUES (?, ?, 1, ?)
      ON CONFLICT(url) DO UPDATE SET visits = visits + 1, last_at = excluded.last_at, title = CASE WHEN excluded.title = '' THEN title ELSE excluded.title END`);
  }

  /** @param {string} url @param {string} title @param {number} [at] */
  visit(url, title, at = Date.now()) {
    if (!rememberable(url)) return;
    this.visitStmt.run(url, title.slice(0, 500), at);
  }

  /** Pages change their title after loading. @param {string} url @param {string} title */
  setTitle(url, title) {
    if (title) this.db.prepare('UPDATE history SET title = ? WHERE url = ?').run(title.slice(0, 500), url);
  }

  /** @param {string} query @param {number} [limit] @returns {HistoryEntry[]} */
  history(query = '', limit = 200) {
    const q = query.trim();
    const rows = q
      ? this.db.prepare(`SELECT url, title, visits, last_at FROM history WHERE url LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\' ORDER BY last_at DESC LIMIT ?`).all(like(q), like(q), limit)
      : this.db.prepare('SELECT url, title, visits, last_at FROM history ORDER BY last_at DESC LIMIT ?').all(limit);
    return rows.map((r) => ({ url: String(r.url), title: String(r.title), visits: Number(r.visits), lastAt: Number(r.last_at) }));
  }

  /** Most visited pages, for the new tab. @param {number} limit */
  top(limit = 8) {
    return this.db.prepare(`SELECT url, title FROM history WHERE last_at > ? ORDER BY visits DESC, last_at DESC LIMIT ?`)
      .all(Date.now() - 90 * DAY_MS, limit).map((r) => ({ url: String(r.url), title: String(r.title) }));
  }

  /**
   * Address bar suggestions: bookmarks first, then history, ranked by visits and how recently.
   * Matching the start of the host counts most, so "git" finds github.com before a page that mentions git.
   * @param {string} query @param {number} [limit] @returns {Suggestion[]}
   */
  suggest(query, limit = 6) {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const host = `%://${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const hostWww = `%://www.${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const marks = this.db.prepare(`SELECT url, title FROM bookmarks WHERE url LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\'
      ORDER BY (url LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\') DESC, added_at DESC LIMIT ?`).all(like(q), like(q), host, hostWww, limit);
    const seen = new Set(marks.map((r) => String(r.url)));
    const visited = this.db.prepare(`SELECT url, title FROM history WHERE url LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\'
      ORDER BY (url LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\') DESC, visits * 1.0 / (1 + (? - last_at) / ${DAY_MS}.0) DESC LIMIT ?`)
      .all(like(q), like(q), host, hostWww, Date.now(), limit * 2);
    /** @type {Suggestion[]} */
    const out = marks.map((r) => ({ url: String(r.url), title: String(r.title), kind: 'bookmark' }));
    for (const r of visited) {
      if (out.length >= limit) break;
      if (!seen.has(String(r.url))) out.push({ url: String(r.url), title: String(r.title), kind: 'history' });
    }
    return out.slice(0, limit);
  }

  /** @param {number} [since] Forget visits after this time (0 = all). */
  clearHistory(since = 0) {
    this.db.prepare('DELETE FROM history WHERE last_at >= ?').run(since);
  }

  /** @param {string} url */
  forget(url) {
    this.db.prepare('DELETE FROM history WHERE url = ?').run(url);
  }

  /** Keep the newest entries only. */
  prune() {
    this.db.prepare(`DELETE FROM history WHERE url IN (SELECT url FROM history ORDER BY last_at DESC LIMIT -1 OFFSET ?)`).run(MAX_HISTORY);
  }

  /** @returns {Bookmark[]} */
  bookmarks() {
    return this.db.prepare('SELECT id, url, title, folder, added_at FROM bookmarks ORDER BY folder, added_at').all()
      .map((r) => ({ id: Number(r.id), url: String(r.url), title: String(r.title), folder: String(r.folder), addedAt: Number(r.added_at) }));
  }

  /** @param {string} url */
  isBookmarked(url) {
    return Boolean(this.db.prepare('SELECT 1 FROM bookmarks WHERE url = ?').get(url));
  }

  /** @param {string} url @param {string} title @param {string} [folder] */
  addBookmark(url, title, folder = '') {
    if (!rememberable(url)) return false;
    this.db.prepare('INSERT INTO bookmarks (url, title, folder, added_at) VALUES (?, ?, ?, ?) ON CONFLICT(url) DO NOTHING')
      .run(url, title.slice(0, 500), folder.slice(0, 200), Date.now());
    return true;
  }

  /** @param {string} url */
  removeBookmark(url) {
    this.db.prepare('DELETE FROM bookmarks WHERE url = ?').run(url);
  }

  /**
   * Bring in another browser's data in one transaction. Existing entries keep the higher visit count.
   * @param {{ history?: HistoryEntry[], bookmarks?: Omit<Bookmark, 'id'>[] }} data
   */
  import({ history = [], bookmarks = [] }) {
    const h = this.db.prepare(`INSERT INTO history (url, title, visits, last_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(url) DO UPDATE SET visits = max(visits, excluded.visits), last_at = max(last_at, excluded.last_at), title = CASE WHEN title = '' THEN excluded.title ELSE title END`);
    const b = this.db.prepare('INSERT INTO bookmarks (url, title, folder, added_at) VALUES (?, ?, ?, ?) ON CONFLICT(url) DO NOTHING');
    const added = { history: 0, bookmarks: 0 };
    this.db.exec('BEGIN');
    try {
      for (const e of history) if (rememberable(e.url)) added.history += Number(h.run(e.url, e.title.slice(0, 500), Math.max(1, e.visits), e.lastAt).changes);
      for (const e of bookmarks) if (rememberable(e.url)) added.bookmarks += Number(b.run(e.url, e.title.slice(0, 500), e.folder.slice(0, 200), e.addedAt).changes);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.prune();
    return added;
  }

  close() {
    this.db.close();
  }
}

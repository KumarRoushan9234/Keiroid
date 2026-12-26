// History and bookmarks for one profile, in one SQLite file (Node's built-in node:sqlite, no native module).
import { DatabaseSync } from 'node:sqlite';

const MAX_HISTORY = 100_000;
/** Visits between trims back to MAX_HISTORY. */
const PRUNE_EVERY = 200;
/** Agent visits kept: newest first, the rest dropped. */
export const MAX_AGENT_VISITS = 5000;
const VISIT_LEAD_MS = 30_000;
/** Actions kept in agent history. */
const MAX_AGENT_ACTIONS = 20_000;
const DAY_MS = 86_400_000;

/** @typedef {{ url: string, title: string, visits: number, lastAt: number }} HistoryEntry */
/** @typedef {{ id: number, url: string, title: string, folder: string, addedAt: number }} Bookmark */
/** @typedef {{ id: number, url: string, title: string, agent: string, at: number }} AgentVisit */
/** @typedef {{ url: string, title: string, kind: 'bookmark' | 'history' }} Suggestion */

/** Only real web pages are worth remembering. @param {string} url */
export const rememberable = (url) => /^https?:\/\//i.test(url) && url.length <= 4096;

/** Escape LIKE wildcards so a typed % or _ matches itself. @param {string} s */
const like = (s) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** The host part of history.url, in SQL (scheme://host[:port]/...). */
const AFTER = "substr(url, instr(url, '://') + 3)";
const HOST = `CASE WHEN instr(${AFTER}, '/') > 0 THEN substr(${AFTER}, 1, instr(${AFTER}, '/') - 1) ELSE ${AFTER} END`;

/** @typedef {{ q?: string, from?: number, to?: number, host?: string }} HistoryFilter */

/** WHERE clause and parameters for a history filter; empty when it matches everything. @param {HistoryFilter} f */
function historyWhere(f) {
  /** @type {string[]} */
  const parts = [];
  /** @type {(string | number)[]} */
  const params = [];
  const q = (f.q ?? '').trim();
  if (q) {
    parts.push(`(url LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\')`);
    params.push(like(q), like(q));
  }
  if (f.from) { parts.push('last_at >= ?'); params.push(f.from); }
  if (f.to && Number.isFinite(f.to)) { parts.push('last_at < ?'); params.push(f.to); }
  if (f.host) { parts.push(`${HOST} = ?`); params.push(f.host.toLowerCase()); }
  return { where: parts.length ? `WHERE ${parts.join(' AND ')}` : '', params };
}

export class Library {
  /** @param {string} file  Path to the database, or ':memory:' for tests. @param {{ maxHistory?: number }} [options] */
  constructor(file, { maxHistory = MAX_HISTORY } = {}) {
    this.maxHistory = maxHistory;
    this.visitsSincePrune = 0;
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS history (url TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', visits INTEGER NOT NULL DEFAULT 1, last_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS history_last ON history(last_at);
      CREATE TABLE IF NOT EXISTS bookmarks (id INTEGER PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL DEFAULT '', folder TEXT NOT NULL DEFAULT '', added_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS icons (host TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS agent_visits (id INTEGER PRIMARY KEY, url TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', agent TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS agent_visits_at ON agent_visits(at);
      CREATE TABLE IF NOT EXISTS agent_actions (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, agent TEXT NOT NULL, tool TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '',
        target TEXT NOT NULL DEFAULT '', result TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', ms INTEGER, site TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '');
      CREATE INDEX IF NOT EXISTS agent_actions_at ON agent_actions(at);
    `);
    /** @type {import('node:sqlite').StatementSync | undefined} */
    this.actionStmt = undefined;
    this.visitStmt = this.db.prepare(`INSERT INTO history (url, title, visits, last_at) VALUES (?, ?, 1, ?)
      ON CONFLICT(url) DO UPDATE SET visits = visits + 1, last_at = excluded.last_at, title = CASE WHEN excluded.title = '' THEN title ELSE excluded.title END`);
  }

  /** @param {string} url @param {string} title @param {number} [at] */
  visit(url, title, at = Date.now()) {
    if (!rememberable(url)) return;
    this.visitStmt.run(url, title.slice(0, 500), at);
    if (++this.visitsSincePrune >= PRUNE_EVERY) this.prune();
  }

  /**
   * A page an agent's tab went to. Kept apart from the user's history: it never feeds suggestions, the new tab or
   * the agents' own `history` tool, and every visit is its own row (when, and which agent).
   * @param {string} url @param {string} title @param {string} agent @param {number} [at]
   */
  agentVisit(url, title, agent, at = Date.now()) {
    if (!rememberable(url)) return;
    this.db.prepare('INSERT INTO agent_visits (url, title, agent, at) VALUES (?, ?, ?, ?)').run(url, title.slice(0, 500), agent.slice(0, 80), at);
    this.db.prepare('DELETE FROM agent_visits WHERE id IN (SELECT id FROM agent_visits ORDER BY at DESC LIMIT -1 OFFSET ?)').run(MAX_AGENT_VISITS);
  }

  /** The newest visit to this page by an agent gets the title the page settled on. @param {string} url @param {string} title */
  setAgentTitle(url, title) {
    if (title) this.db.prepare('UPDATE agent_visits SET title = ? WHERE id = (SELECT id FROM agent_visits WHERE url = ? ORDER BY at DESC LIMIT 1)').run(title.slice(0, 500), url);
  }

  /** Agent visits, newest first. @param {string} [query] @param {number} [limit] @returns {AgentVisit[]} */
  agentVisits(query = '', limit = 300) {
    const q = query.trim();
    const rows = q
      ? this.db.prepare(`SELECT id, url, title, agent, at FROM agent_visits WHERE url LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\' OR agent LIKE ? ESCAPE '\\' ORDER BY at DESC LIMIT ?`).all(like(q), like(q), like(q), limit)
      : this.db.prepare('SELECT id, url, title, agent, at FROM agent_visits ORDER BY at DESC LIMIT ?').all(limit);
    return rows.map((r) => ({ id: Number(r.id), url: String(r.url), title: String(r.title), agent: String(r.agent), at: Number(r.at) }));
  }

  /** Everything an agent did, kept with the pages it saw (agent history). @param {import('../shared/timeline.js').LogEntry} e */
  agentAction(e) {
    this.actionStmt ??= this.db.prepare('INSERT INTO agent_actions (at, agent, tool, detail, target, result, note, ms, site, url, title) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const id = Number(this.actionStmt.run(e.at, e.agent.slice(0, 80), e.tool, e.detail, e.target ?? '', e.result, e.note ?? '', e.ms ?? null, e.site ?? '', e.url ?? '', e.title ?? '').lastInsertRowid);
    // Row ids only go up, so trimming now and then is enough.
    if (id % 200 === 0) this.db.prepare('DELETE FROM agent_actions WHERE id <= ?').run(id - MAX_AGENT_ACTIONS);
  }

  /**
   * Agent actions, newest first. @param {{ q?: string, agent?: string, problems?: boolean }} [f] @param {number} [offset] @param {number} [limit]
   * @returns {{ entries: import('../shared/timeline.js').LogEntry[], total: number }}
   */
  agentActions(f = {}, offset = 0, limit = 300) {
    /** @type {string[]} */
    const parts = [];
    /** @type {string[]} */
    const params = [];
    const q = (f.q ?? '').trim();
    if (q) {
      const columns = ['tool', 'detail', 'target', 'note', 'url', 'title', 'agent'];
      parts.push(`(${columns.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ')})`);
      params.push(...columns.map(() => like(q)));
    }
    if (f.agent) { parts.push('agent = ?'); params.push(f.agent); }
    if (f.problems) parts.push("result <> 'ok'");
    const where = parts.length ? `WHERE ${parts.join(' AND ')}` : '';
    const total = Number(this.db.prepare(`SELECT count(*) AS n FROM agent_actions ${where}`).get(...params)?.n ?? 0);
    const rows = this.db.prepare(`SELECT * FROM agent_actions ${where} ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);
    return {
      total,
      entries: rows.map((r) => ({
        id: Number(r.id), at: Number(r.at), agent: String(r.agent), tool: String(r.tool), detail: String(r.detail), result: /** @type {'ok' | 'denied' | 'error'} */ (r.result),
        target: String(r.target), note: String(r.note), site: String(r.site), url: String(r.url), title: String(r.title), ...(r.ms === null ? {} : { ms: Number(r.ms) }),
      })),
    };
  }

  /** Each agent with how much it did and how much went wrong, busiest first. @returns {{ agent: string, actions: number, problems: number, sites: number }[]} */
  agentTotals() {
    return this.db.prepare("SELECT agent, count(*) AS actions, sum(result <> 'ok') AS problems, count(DISTINCT nullif(site, '')) AS sites FROM agent_actions GROUP BY agent ORDER BY actions DESC").all()
      .map((r) => ({ agent: String(r.agent), actions: Number(r.actions), problems: Number(r.problems), sites: Number(r.sites) }));
  }

  /**
   * Forget what agents did and where they went: all of it, or one agent's or a stretch of time.
   * @param {import('../shared/timeline.js').Which} [which] @returns {number} how many actions went
   */
  clearAgentHistory({ agent = '', from = 0, to = Number.MAX_SAFE_INTEGER } = {}) {
    // A page is visited a moment before the action that opened it is written down.
    const lead = from ? VISIT_LEAD_MS : 0;
    this.db.prepare("DELETE FROM agent_visits WHERE (? = '' OR agent = ?) AND at BETWEEN ? AND ?").run(agent, agent, from - lead, to);
    return Number(this.db.prepare("DELETE FROM agent_actions WHERE (? = '' OR agent = ?) AND at BETWEEN ? AND ?").run(agent, agent, from, to).changes);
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
   * Most visited sites for the new tab: one per host, linking to the page visited most there, with the site's saved icon.
   * @param {number} [limit] @returns {{ url: string, title: string, host: string, icon: string }[]}
   */
  sites(limit = 8) {
    return this.db.prepare(`SELECT h.host, h.url, h.title, h.visits, i.data AS icon FROM (
        SELECT ${HOST} AS host, url, title, SUM(visits) OVER (PARTITION BY ${HOST}) AS visits, last_at,
          ROW_NUMBER() OVER (PARTITION BY ${HOST} ORDER BY visits DESC, last_at DESC) AS rank
        FROM history WHERE last_at > ?) h
      LEFT JOIN icons i ON i.host = h.host
      WHERE h.rank = 1 AND h.host != '' ORDER BY h.visits DESC, h.last_at DESC LIMIT ?`)
      .all(Date.now() - 90 * DAY_MS, limit)
      .map((r) => ({ url: String(r.url), title: String(r.title), host: String(r.host), icon: r.icon ? String(r.icon) : '' }));
  }

  /** Whether a host's icon is missing or a day old. @param {string} host */
  iconStale(host) {
    const row = this.db.prepare('SELECT updated_at FROM icons WHERE host = ?').get(host);
    return !row || Number(row.updated_at) < Date.now() - DAY_MS;
  }

  /** A site's saved icon (image data: URL), or ''. @param {string} host */
  icon(host) {
    const row = this.db.prepare('SELECT data FROM icons WHERE host = ?').get(host);
    return row ? String(row.data) : '';
  }

  /** Save a site's icon (an image data: URL), only for a site in history. @param {string} host @param {string} data */
  setIcon(host, data) {
    if (!/^data:image\/(png|x-icon|vnd\.microsoft\.icon|jpeg|webp|gif|svg\+xml);base64,[a-z0-9+/=]+$/i.test(data) || data.length > 64_000) return;
    this.db.prepare(`INSERT INTO icons (host, data, updated_at) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM history WHERE ${HOST} = ?)
      ON CONFLICT(host) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`).run(host, data, Date.now(), host);
  }

  /** Icons go with the last of a site's history. */
  pruneIcons() {
    this.db.prepare(`DELETE FROM icons WHERE host NOT IN (SELECT DISTINCT ${HOST} FROM history)`).run();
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

  /**
   * One page of history for keiroid://history, newest first, with the number of matches.
   * @param {HistoryFilter} filter @param {number} [offset] @param {number} [limit]
   * @returns {{ entries: HistoryEntry[], total: number }}
   */
  browse(filter, offset = 0, limit = 100) {
    const { where, params } = historyWhere(filter);
    const total = Number(this.db.prepare(`SELECT COUNT(*) AS n FROM history ${where}`).get(...params)?.n ?? 0);
    const rows = this.db.prepare(`SELECT url, title, visits, last_at FROM history ${where} ORDER BY last_at DESC LIMIT ? OFFSET ?`)
      .all(...params, Math.min(500, Math.max(1, limit)), Math.max(0, offset));
    return { entries: rows.map((r) => ({ url: String(r.url), title: String(r.title), visits: Number(r.visits), lastAt: Number(r.last_at) })), total };
  }

  /** Most visited sites in the filter, for the history page rail. @param {HistoryFilter} filter @param {number} [limit] */
  hosts(filter, limit = 12) {
    const { where, params } = historyWhere({ ...filter, host: '' });
    return this.db.prepare(`SELECT ${HOST} AS host, SUM(visits) AS visits FROM history ${where} GROUP BY host ORDER BY visits DESC LIMIT ?`)
      .all(...params, limit).map((r) => ({ host: String(r.host), visits: Number(r.visits) })).filter((r) => r.host);
  }

  /** Delete the entries matching a filter (a site, a time range, a search). Returns how many went. @param {HistoryFilter} filter */
  deleteWhere(filter) {
    const { where, params } = historyWhere(filter);
    if (!where) return 0;
    const n = Number(this.db.prepare(`DELETE FROM history ${where}`).run(...params).changes);
    this.pruneIcons();
    return n;
  }

  /** @param {string[]} urls @returns {number} */
  deleteUrls(urls) {
    const stmt = this.db.prepare('DELETE FROM history WHERE url = ?');
    let n = 0;
    for (const url of urls.slice(0, 500)) n += Number(stmt.run(url).changes);
    this.pruneIcons();
    return n;
  }

  /** @param {number} [since] Forget visits after this time (0 = all). */
  clearHistory(since = 0) {
    this.db.prepare('DELETE FROM history WHERE last_at >= ?').run(since);
    this.pruneIcons();
  }

  /** @param {string} url */
  forget(url) {
    this.db.prepare('DELETE FROM history WHERE url = ?').run(url);
    this.pruneIcons();
  }

  /** Keep the newest entries only. */
  prune() {
    this.visitsSincePrune = 0;
    this.db.prepare(`DELETE FROM history WHERE url IN (SELECT url FROM history ORDER BY last_at DESC LIMIT -1 OFFSET ?)`).run(this.maxHistory);
  }

  /** Told before bookmarks change or go, with how they were. @type {(what: string, before: Bookmark[]) => void} */
  bookmarksChanged = () => {};

  /** Whether the user has been to a site or bookmarked it. @param {string} site @param {(url: string) => string} siteOf */
  knows(site, siteOf) {
    const like = `%${site.replace(/[\\%_]/g, '\\$&')}%`;
    const rows = this.db.prepare("SELECT url FROM (SELECT url FROM history WHERE url LIKE ? ESCAPE '\\' LIMIT 500) UNION SELECT url FROM bookmarks WHERE url LIKE ? ESCAPE '\\'").all(like, like);
    return rows.some((r) => siteOf(String(r.url)) === site);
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
    this.deleteBookmarks(this.bookmarks().filter((b) => b.url === url).map((b) => b.id));
  }

  /** Put bookmarks back as they were. @param {Bookmark[]} list */
  restoreBookmarks(list) {
    const put = this.db.prepare('INSERT OR REPLACE INTO bookmarks (id, url, title, folder, added_at) VALUES (?, ?, ?, ?, ?)');
    for (const b of list) put.run(b.id, b.url, b.title, b.folder, b.addedAt);
  }

  /** Rename a bookmark or move it to another folder ('' is the top level). @param {number} id @param {{ title: string, folder: string }} change */
  editBookmark(id, { title, folder }) {
    const clean = folder.split('/').map((part) => part.trim()).filter(Boolean).join('/').slice(0, 200);
    this.bookmarksChanged('bookmark change', this.bookmarks().filter((b) => b.id === id));
    return Number(this.db.prepare('UPDATE bookmarks SET title = ?, folder = ? WHERE id = ?').run(title.trim().slice(0, 500), clean, id).changes) > 0;
  }

  /** @param {number[]} ids */
  deleteBookmarks(ids) {
    this.bookmarksChanged(ids.length === 1 ? 'removed bookmark' : 'removed bookmarks', this.bookmarks().filter((b) => ids.includes(b.id)));
    const del = this.db.prepare('DELETE FROM bookmarks WHERE id = ?');
    let removed = 0;
    for (const id of ids) removed += Number(del.run(id).changes);
    return removed;
  }

  /**
   * Bring in another browser's data in one transaction. Existing entries keep the higher visit count.
   * @param {{ history?: HistoryEntry[], bookmarks?: Omit<Bookmark, 'id'>[] }} data
   */
  import({ history = [], bookmarks = [] }) {
    const h = this.db.prepare(`INSERT INTO history (url, title, visits, last_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(url) DO UPDATE SET visits = max(visits, excluded.visits), last_at = max(last_at, excluded.last_at), title = CASE WHEN title = '' THEN excluded.title ELSE title END`);
    const b = this.db.prepare('INSERT INTO bookmarks (url, title, folder, added_at) VALUES (?, ?, ?, ?) ON CONFLICT(url) DO NOTHING');
    const seen = this.db.prepare('SELECT 1 FROM history WHERE url = ?');
    const added = { history: 0, bookmarks: 0 };
    this.db.exec('BEGIN');
    try {
      for (const e of history) {
        if (!rememberable(e.url)) continue;
        const isNew = !seen.get(e.url);
        h.run(e.url, e.title.slice(0, 500), Math.max(1, e.visits), e.lastAt);
        if (isNew) added.history++; // a page already in the history is merged, not counted
      }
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

// Open tabs saved to disk so they come back after a restart, and recently closed tabs for Ctrl+Shift+T.
// Everything read from the file is checked by cleanSession, so a damaged or edited file can't open file: pages.
import fs from 'node:fs';
import { renamedUrl } from '../shared/address.js';
import { GROUP_ID, MAX_GROUPS, cleanGroup } from '../shared/groups.js';

export const MAX_TABS = 300;
export const MAX_ENTRIES = 25;
export const MAX_CLOSED = 100;
const MAX_URL = 4096;
const MAX_TITLE = 300;

/** @typedef {{ url: string, title: string }} Entry */
/** @typedef {{ entries: Entry[], index: number, pinned?: boolean, group?: string, space?: string, usedAt?: number }} TabState */
/** @typedef {{ tabs: TabState[], active: number, closed: TabState[], groups: import('../shared/groups.js').Group[], space: string }} Session */

/** Pages worth bringing back: the web and keiroid:// pages. Never file:, and not one-time pages (reader mode, the http warning). @param {unknown} url */
export const restorable = (url) => typeof url === 'string' && url.length <= MAX_URL && /^(https?|keiroid):/i.test(url) && !/^keiroid:\/\/(reader|insecure)/i.test(url);

/**
 * One tab's history, kept to at most MAX_ENTRIES around the current page. Returns null when nothing is restorable.
 * @param {unknown} raw
 * @returns {TabState | null}
 */
export function cleanTab(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const r = /** @type {{ entries?: unknown, index?: unknown, pinned?: unknown, group?: unknown, space?: unknown, usedAt?: unknown }} */ (raw);
  if (!Array.isArray(r.entries)) return null;
  const all = r.entries.map((e) => (e && typeof e === 'object' ? /** @type {{ url?: unknown, title?: unknown }} */ (e) : {}));
  let index = Number.isInteger(r.index) ? Math.min(Math.max(Number(r.index), 0), all.length - 1) : all.length - 1;
  /** @type {Entry[]} */
  const entries = [];
  all.forEach((e, i) => {
    const url = typeof e.url === 'string' ? renamedUrl(e.url) : e.url;
    if (!restorable(url)) {
      if (i < index) index--;
      return;
    }
    entries.push({ url: String(url), title: typeof e.title === 'string' ? e.title.slice(0, MAX_TITLE) : '' });
  });
  if (!entries.length) return null;
  index = Math.min(Math.max(index, 0), entries.length - 1);
  const start = Math.max(0, Math.min(index - Math.floor(MAX_ENTRIES / 2), entries.length - MAX_ENTRIES));
  /** @type {TabState} */
  const tab = { entries: entries.slice(start, start + MAX_ENTRIES), index: index - start };
  if (r.pinned === true) tab.pinned = true;
  else if (typeof r.group === 'string' && GROUP_ID.test(r.group)) tab.group = r.group;
  if (typeof r.space === 'string' && r.space.length <= 10) tab.space = r.space;
  if (Number.isSafeInteger(r.usedAt) && Number(r.usedAt) > 0) tab.usedAt = Number(r.usedAt);
  return tab;
}

/** A tab that is only a new tab page has nothing to bring back. @param {TabState} tab */
export const isBlank = (tab) => tab.entries.every((e) => e.url.startsWith('keiroid://newtab'));

/**
 * Check a session read from disk (or about to be written). Drops anything unknown or unsafe.
 * @param {unknown} raw
 * @returns {Session}
 */
export function cleanSession(raw) {
  const r = raw && typeof raw === 'object' ? /** @type {{ tabs?: unknown, active?: unknown, closed?: unknown, groups?: unknown, space?: unknown }} */ (raw) : {};
  const list = (/** @type {unknown} */ v, /** @type {number} */ max) => (Array.isArray(v) ? v : []).map(cleanTab).filter((t) => t !== null).slice(-max);
  const rawTabs = Array.isArray(r.tabs) ? r.tabs : [];
  let active = Number.isInteger(r.active) ? Number(r.active) : 0;
  /** @type {TabState[]} */
  const tabs = [];
  rawTabs.forEach((t, i) => {
    const clean = cleanTab(t);
    if (!clean || isBlank(clean)) {
      if (i < active) active--;
      return;
    }
    tabs.push(clean);
  });
  const kept = tabs.slice(0, MAX_TABS);
  // Groups that still have a tab; tabs pointing at a missing group are ungrouped.
  const used = new Set(kept.map((t) => t.group));
  const groups = (Array.isArray(r.groups) ? r.groups : []).slice(0, MAX_GROUPS).map(cleanGroup).filter((g) => g !== null && used.has(g.id));
  const known = new Set(groups.map((g) => g?.id));
  for (const t of kept) if (t.group && !known.has(t.group)) delete t.group;
  return {
    tabs: kept, active: Math.min(Math.max(active, 0), Math.max(kept.length - 1, 0)), closed: list(r.closed, MAX_CLOSED),
    groups: /** @type {import('../shared/groups.js').Group[]} */ (groups), space: typeof r.space === 'string' ? r.space.slice(0, 10) : '',
  };
}

/** Read the session file; a missing or damaged file is an empty session. @param {string} file @returns {Session} */
export function loadSession(file) {
  try {
    return cleanSession(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return cleanSession(null);
  }
}

/** Write atomically (temp file, then rename) so a crash mid-write never leaves half a file. @param {string} file @param {unknown} session */
export function saveSession(file, session) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cleanSession(session)), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

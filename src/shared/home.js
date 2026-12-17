// The new tab's layout: shortcut tiles and widgets. Pure (no Electron, no DOM), shared by main, Settings and tests.

/** Where a widget sits: eight places around the page, or `under` the search box. Row by row, as Settings draws them. */
export const SLOTS = /** @type {const} */ (['tl', 'tc', 'tr', 'ml', 'under', 'mr', 'bl', 'bc', 'br']);
export const SLOT_NAMES = /** @type {Record<string, string>} */ ({
  tl: 'Top left', tc: 'Top', tr: 'Top right', ml: 'Left', under: 'Under the search', mr: 'Right', bl: 'Bottom left', bc: 'Bottom', br: 'Bottom right',
});

/** @typedef {'stats' | 'clock' | 'note' | 'tasks' | 'list' | 'bookmarks' | 'recent' | 'system' | 'working' | 'calendar' | 'countdown'} WidgetType */
export const WIDGET_TYPES = /** @type {Record<WidgetType, string>} */ ({
  stats: 'Today', clock: 'Clock', calendar: 'Calendar', countdown: 'Countdown', note: 'Note', tasks: 'Tasks', list: 'List', bookmarks: 'Bookmarks', recent: 'Recent pages',
  system: 'System', working: 'Working now',
});
/** The numbers the Today widget can show, in order. */
export const STAT_ITEMS = /** @type {Record<string, string>} */ ({
  blocked: 'blocked today', saved: 'saved', upgrades: 'upgraded to HTTPS', cookies: 'cookies stopped', links: 'links cleaned',
});

export const LOOKS = /** @type {const} */ (['card', 'plain']);
export const SIZES = /** @type {const} */ (['small', 'medium', 'large']);
export const MAX_WIDGETS = 12;
export const MAX_SHORTCUTS = 24;
export const MAX_HIDDEN = 200;
export const MAX_NOTE_CHARS = 600;
export const MAX_LIST = 10;

/**
 * @typedef {object} Widget
 * @property {string} id
 * @property {WidgetType} type
 * @property {typeof SLOTS[number]} slot
 * @property {typeof LOOKS[number]} look  A card with a border, or plain text on the background.
 * @property {typeof SIZES[number]} size
 * @property {string[]} items   Today: which numbers.
 * @property {string} text      Note, Tasks, List: the text (one per line; Tasks: "[x] " marks one done; List: "Name | https://address" makes a link).
 * @property {string} label     Countdown: what it counts down to. List: its title.
 * @property {string} until     Countdown: the day, YYYY-MM-DD.
 * @property {boolean} hour12   Clock: 12-hour.
 * @property {boolean} seconds  Clock: show seconds.
 * @property {boolean} date     Clock: show the date.
 * @property {number} count     Bookmarks, Recent pages: how many.
 */

/** @typedef {{ url: string, name: string }} Shortcut */

/** What a new widget of each type starts as. @param {WidgetType} type @param {string} id @returns {Widget} */
export function newWidget(type, id) {
  return {
    id, type, slot: 'under', look: 'card', size: 'medium',
    items: type === 'stats' ? ['blocked', 'saved', 'upgrades'] : [], text: '', label: '', until: '', hour12: false, seconds: false, date: true, count: 5,
  };
}

/** @type {Widget[]} */
export const DEFAULT_WIDGETS = [newWidget('stats', 'w-today')];

/** @param {unknown} input @returns {Shortcut[]} Only web pages, no duplicates. */
export function cleanShortcuts(input) {
  if (!Array.isArray(input)) return [];
  /** @type {Shortcut[]} */
  const out = [];
  const seen = new Set();
  for (const raw of input) {
    const url = typeof raw?.url === 'string' ? shortcutUrl(raw.url) : '';
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const name = typeof raw?.name === 'string' ? raw.name.trim().slice(0, 40) : '';
    out.push({ url, name });
    if (out.length >= MAX_SHORTCUTS) break;
  }
  return out;
}

/** What someone typed as a shortcut address ("example.com") as an http(s) URL, or ''. @param {string} text */
export function shortcutUrl(text) {
  const typed = text.trim();
  if (!typed || typed.length > 2000) return '';
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.') ? url.toString() : '';
  } catch {
    return '';
  }
}

/** @param {unknown} input @returns {Widget[]} Valid widgets only, with their own ids. */
export function cleanWidgets(input) {
  if (!Array.isArray(input)) return DEFAULT_WIDGETS;
  /** @type {Widget[]} */
  const out = [];
  const ids = new Set();
  for (const raw of input) {
    const type = /** @type {WidgetType} */ (typeof raw?.type === 'string' && Object.hasOwn(WIDGET_TYPES, raw.type) ? raw.type : '');
    if (!type) continue;
    let id = typeof raw.id === 'string' && /^w-[a-z0-9]{1,12}$/.test(raw.id) ? raw.id : '';
    if (!id || ids.has(id)) id = `w-${Math.random().toString(36).slice(2, 8)}`;
    ids.add(id);
    const base = newWidget(type, id);
    const items = Array.isArray(raw.items) ? Object.keys(STAT_ITEMS).filter((k) => raw.items.includes(k)) : base.items;
    out.push({
      ...base,
      slot: SLOTS.includes(raw.slot) ? raw.slot : base.slot,
      look: LOOKS.includes(raw.look) ? raw.look : base.look,
      size: SIZES.includes(raw.size) ? raw.size : base.size,
      items: type === 'stats' ? items : [],
      text: (type === 'note' || type === 'tasks' || type === 'list') && typeof raw.text === 'string' ? raw.text.slice(0, MAX_NOTE_CHARS) : '',
      label: (type === 'countdown' || type === 'list') && typeof raw.label === 'string' ? raw.label.trim().slice(0, 40) : '',
      until: type === 'countdown' && typeof raw.until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.until) ? raw.until : '',
      hour12: raw.hour12 === true, seconds: raw.seconds === true, date: raw.date !== false,
      count: Number.isInteger(raw.count) ? Math.min(MAX_LIST, Math.max(1, raw.count)) : base.count,
    });
    if (out.length >= MAX_WIDGETS) break;
  }
  return out;
}

/**
 * The tiles on the new tab: the shortcuts you pinned, then your most visited sites (unless you turned that off or removed
 * them), up to `count`.
 * @param {{ shortcuts: Shortcut[], hiddenSites: string[], topSites: boolean, shortcutCount: number }} home
 * @param {{ url: string, title: string, host: string, icon: string }[]} sites  Most visited, best first.
 * @returns {{ url: string, title: string, host: string, icon: string, pinned: boolean }[]}
 */
export function homeTiles(home, sites) {
  const byHost = new Map(sites.map((s) => [plainHost(s.host), s]));
  /** @type {{ url: string, title: string, host: string, icon: string, pinned: boolean }[]} */
  const tiles = home.shortcuts.map((s) => {
    const host = hostOf(s.url);
    const seen = byHost.get(plainHost(host));
    return { url: s.url, title: s.name || seen?.title || '', host, icon: seen?.icon ?? '', pinned: true };
  });
  if (home.topSites) {
    const taken = new Set(tiles.map((t) => plainHost(t.host)));
    for (const s of sites) {
      if (home.hiddenSites.includes(plainHost(s.host)) || taken.has(plainHost(s.host))) continue;
      tiles.push({ ...s, pinned: false });
    }
  }
  return tiles.slice(0, home.shortcutCount);
}

/** A host without www and in lower case, how hidden sites are kept. @param {string} host */
export const plainHost = (host) => host.replace(/^www\./, '').toLowerCase();

/** @param {string} url */
export function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

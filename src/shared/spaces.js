// Spaces: named sets of tabs (Work, Personal), each with a colour, and its own sign-ins if you want them. Also which space a
// link from another app opens in, and when an unused tab is put away. Pure: main, the UI and tests use it.
import { GROUP_COLORS, cleanName, nextColor } from './groups.js';

/** The space every profile starts with. It uses the browser's own sign-ins and can't be deleted. */
export const MAIN_SPACE = 'main';
export const MAX_SPACES = 12;
const SPACE_ID = /^(main|s\d{1,6})$/;
const MAX_RULES = 100;
const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

/**
 * own: its sign-ins are kept apart from every other space's, for good. agents: false keeps agents out of its tabs, also with full control.
 * @typedef {{ id: string, name: string, color: import('./groups.js').GroupColor, own: boolean, agents: boolean }} Space
 */
/** Where a site's links open: a space, or the small window ('little'). @typedef {{ site: string, to: string }} LinkRule */

/** @param {unknown} raw @returns {Space[]} */
export function cleanSpaces(raw) {
  /** @type {Map<string, Space>} */
  const out = new Map([[MAIN_SPACE, { id: MAIN_SPACE, name: 'Personal', color: 'accent', own: false, agents: true }]]);
  for (const r of Array.isArray(raw) ? raw : []) {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !SPACE_ID.test(r.id) || (out.size >= MAX_SPACES && !out.has(r.id))) continue;
    out.set(r.id, {
      id: r.id, name: cleanName(r.name) || (r.id === MAIN_SPACE ? 'Personal' : 'Space'), color: GROUP_COLORS.includes(r.color) ? r.color : 'accent',
      own: r.own === true && r.id !== MAIN_SPACE, agents: r.agents !== false,
    });
  }
  return [...out.values()];
}

/**
 * The list with a new space at the end. An id is never used twice: an old space's sign-ins must not turn up in a new one.
 * @param {Space[]} spaces @param {{ name?: string, own?: boolean }} wanted @param {number} [after]  The highest number ever used.
 */
export function addSpace(spaces, { name = '', own = false }, after = 0) {
  if (spaces.length >= MAX_SPACES) throw new Error(`Up to ${MAX_SPACES} spaces.`);
  const n = Math.max(after, 0, ...spaces.map((s) => Number(s.id.slice(1)) || 0)) + 1;
  /** @type {Space} */
  const space = { id: `s${n}`, name: cleanName(name) || 'New space', color: nextColor(/** @type {any} */ (spaces)), own, agents: true };
  return { spaces: [...spaces, space], space, number: n };
}

/** Rules for sites that make sense, one per site. @param {unknown} raw @param {Space[]} spaces @returns {LinkRule[]} */
export function cleanLinkRules(raw, spaces) {
  /** @type {Map<string, LinkRule>} */
  const out = new Map();
  for (const r of Array.isArray(raw) ? raw : []) {
    const site = typeof r?.site === 'string' ? siteOfRule(r.site) : '';
    if (site && out.size < MAX_RULES && (r.to === 'little' || spaces.some((s) => s.id === r.to))) out.set(site, { site, to: r.to });
  }
  return [...out.values()];
}

/** What someone typed for a site, as the host the rule is about. @param {string} typed */
export function siteOfRule(typed) {
  try {
    const { hostname } = new URL(/^https?:\/\//.test(typed.trim()) ? typed.trim() : `https://${typed.trim()}`);
    return HOST.test(hostname) ? hostname.replace(/^www\./, '') : '';
  } catch {
    return '';
  }
}

/** The entry whose site is closest to a page's host. @template {{ site: string }} T @param {string} url @param {T[]} list @returns {T | undefined} */
export function closest(url, list) {
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return undefined; }
  return list.filter((r) => host === r.site || host.endsWith(`.${r.site}`)).sort((a, b) => b.site.length - a.site.length)[0];
}

/** Where a link opens, or ''. @param {string} url @param {LinkRule[]} rules */
export const ruleFor = (url, rules) => closest(url, rules)?.to ?? '';

/** Hours a tab may lie unused before it is put away. 0: never. */
export const ARCHIVE_HOURS = /** @type {const} */ ([0, 12, 24, 168, 720]);

/**
 * Whether a tab may be put away now.
 * @param {{ mine: boolean, onScreen: boolean, pinned: boolean, private: boolean, internal: boolean, shared: boolean, busy: boolean, lastUsed: number }} tab
 * @param {number} hours
 */
export const archiveDue = (tab, hours, now = Date.now()) => hours > 0 && tab.mine && !tab.onScreen && !tab.pinned && !tab.private && !tab.internal && !tab.shared && !tab.busy
  && now - tab.lastUsed >= hours * 3_600_000;

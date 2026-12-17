// Tab groups: a name, a colour and collapsed or not. Colours are theme variables, so groups follow the theme.
// Pure: main, the UI and tests use it.

export const GROUP_COLORS = /** @type {const} */ (['accent', 'agent', 'good', 'danger', 'muted']);
/** @typedef {typeof GROUP_COLORS[number]} GroupColor */
/** @typedef {{ id: string, name: string, color: GroupColor, collapsed: boolean }} Group */

export const MAX_GROUPS = 50;
const MAX_NAME = 40;
export const GROUP_ID = /^g\d{1,6}$/;

/** @param {unknown} name */
export const cleanName = (name) => (typeof name === 'string' ? name.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_NAME) : '');

/** @param {unknown} raw @returns {Group | null} */
export function cleanGroup(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const r = /** @type {Record<string, unknown>} */ (raw);
  if (typeof r.id !== 'string' || !GROUP_ID.test(r.id)) return null;
  const color = GROUP_COLORS.includes(/** @type {any} */ (r.color)) ? /** @type {GroupColor} */ (r.color) : 'accent';
  return { id: r.id, name: cleanName(r.name), color, collapsed: r.collapsed === true };
}

/** The colour a new group gets: the first not in use, else round the list. @param {Group[]} groups */
export function nextColor(groups) {
  const used = new Set(groups.map((g) => g.color));
  return GROUP_COLORS.find((c) => !used.has(c)) ?? GROUP_COLORS[groups.length % GROUP_COLORS.length];
}

/**
 * Strip order with each group's tabs together, where its first tab is. Pinned tabs come first and are never grouped.
 * @template {{ id: number, pinned: boolean, group: string | null }} T
 * @param {T[]} tabs @returns {T[]}
 */
export function stripOrder(tabs) {
  const pinned = tabs.filter((t) => t.pinned);
  const rest = tabs.filter((t) => !t.pinned);
  /** @type {T[]} */
  const out = [];
  const placed = new Set();
  for (const t of rest) {
    if (placed.has(t.id)) continue;
    if (t.group === null) {
      out.push(t);
      placed.add(t.id);
      continue;
    }
    for (const member of rest) {
      if (member.group === t.group && !placed.has(member.id)) {
        out.push(member);
        placed.add(member.id);
      }
    }
  }
  return [...pinned, ...out];
}

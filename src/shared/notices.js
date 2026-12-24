// Notification rules shared by the main process and tests: how notices stack, merge and expire.

/** @typedef {'info' | 'success' | 'error' | 'attention'} NoticeKind */

/**
 * What the corner stack shows. Actions are labels only; main keeps what they run.
 * @typedef {object} Notice
 * @property {number} id
 * @property {NoticeKind} kind
 * @property {string} title
 * @property {string} body
 * @property {string} key  Notices with the same key replace each other instead of stacking.
 * @property {string[]} actions
 * @property {number} count  How many times it came up in a row.
 * @property {number} ms  How long it stays; 0 stays until closed.
 */

/** How long each kind stays. Attention waits for the user. */
export const NOTICE_MS = { info: 4000, success: 3000, error: 7000, attention: 0 };
/** The most notices on screen at once. */
export const MAX_NOTICES = 4;
const KINDS = new Set(Object.keys(NOTICE_MS));

/**
 * Add a notice. The same key (or the same text, when there's no key) updates the one already showing and
 * counts it, instead of stacking duplicates. Past the limit the oldest notice that will close by itself goes first.
 * @param {Notice[]} list
 * @param {{ body: string, title?: string, kind?: string, key?: string, actions?: string[], sticky?: boolean }} input
 * @param {number} id
 * @returns {{ list: Notice[], notice: Notice, replaced: number | null }}
 */
export function addNotice(list, input, id) {
  const kind = /** @type {NoticeKind} */ (KINDS.has(input.kind ?? '') ? input.kind : 'info');
  const body = String(input.body ?? '').trim().slice(0, 300);
  const title = String(input.title ?? '').trim().slice(0, 80);
  const key = String(input.key ?? `${kind}:${title}:${body}`).slice(0, 400);
  const actions = (input.actions ?? []).map((a) => String(a).slice(0, 24)).slice(0, 3);
  const ms = input.sticky ? 0 : NOTICE_MS[kind];
  const old = list.find((n) => n.key === key);
  const notice = { id, kind, title, body, key, actions, ms, count: old && old.body === body ? old.count + 1 : 1 };
  let next = [...list.filter((n) => n !== old), notice];
  while (next.length > MAX_NOTICES) {
    const drop = next.find((n) => n.ms > 0) ?? next[0];
    next = next.filter((n) => n !== drop);
  }
  return { list: next, notice, replaced: old ? old.id : null };
}

/**
 * Whether a notice should also become a system notification, which only happens when the window isn't in view.
 * @param {NoticeKind} kind
 * @param {'all' | 'important' | 'off'} setting
 * @param {boolean} forced  The caller marked it as worth interrupting for.
 */
export function wantsSystem(kind, setting, forced) {
  if (setting === 'off') return false;
  if (setting === 'all') return true;
  return forced || kind === 'attention' || kind === 'error';
}

/** Whether a yes-or-no question can be answered on its system notification, so the window can stay where it is. */
export function answeredOutside(/** @type {{ system: boolean, setting: 'all' | 'important' | 'off' }} */ { system, setting }) {
  return system && wantsSystem('attention', setting, false);
}

/** Whether to send a system notification now. Someone being waited for hears about it even with the window in front. */
export function sendSystem(/** @type {NoticeKind} */ kind, /** @type {'all' | 'important' | 'off'} */ setting, /** @type {{ inView: boolean, forced: boolean }} */ state) {
  return (kind === 'attention' || !state.inView) && wantsSystem(kind, setting, state.forced);
}

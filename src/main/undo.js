// Undo for closed tabs, settings and bookmarks: the last few changes, newest first. Kept in memory only.

const MAX_KEPT = 30;
/** Changes to the same setting closer together than this are one step (dragging a colour, typing a name). */
const SAME_STEP_MS = 2000;
/** Undoing these would start or stop something the user did not ask about again: they stay as they are. */
const NOT_SETTINGS = new Set(['setupDone', 'spaces', 'spaceCount']);

/** @typedef {{ label: string, run: () => unknown, at: number, keys?: string, before?: Record<string, unknown> }} Step */

export class Undo {
  constructor() {
    /** @type {Step[]} */
    this.steps = [];
  }

  /** What the next undo takes back, or ''. */
  get next() {
    return this.steps.at(-1)?.label ?? '';
  }

  /** @param {string} label @param {() => unknown} run */
  add(label, run) {
    this.push({ label, run, at: Date.now() });
  }

  /** @param {Step} step */
  push(step) {
    this.steps.push(step);
    if (this.steps.length > MAX_KEPT) this.steps.shift();
  }

  /**
   * Settings were changed. @param {Record<string, any>} before @param {Record<string, any>} after
   * @param {string[]} asked  The settings that were set. @param {(changes: Record<string, unknown>) => unknown} apply @param {number} [now]
   */
  settings(before, after, asked, apply, now = Date.now()) {
    const changed = asked.filter((k) => k in before && !NOT_SETTINGS.has(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    if (!changed.length) return;
    const keys = changed.join();
    const last = this.steps.at(-1);
    if (last?.keys === keys && now - last.at < SAME_STEP_MS) { last.at = now; return; }
    const old = Object.fromEntries(changed.map((k) => [k, before[k]]));
    this.push({ label: 'settings change', run: () => apply(old), at: now, keys });
  }

  /** Take the last change back. @returns {Promise<string>} what it was, or '' */
  async undo() {
    const step = this.steps.pop();
    if (!step) return '';
    await step.run();
    return step.label;
  }
}

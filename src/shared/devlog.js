// The Dev panel's log: repeated messages folded into one row with a count, long ones cut to their first line.
// Pure, so it is tested directly.

/** Characters of a message shown before it folds. */
export const SHORT_CHARS = 160;

/** @typedef {{ level: string, text: string, source?: string }} ConsoleEntry */
/** @typedef {{ level: string, short: string, full: string, source: string, count: number }} LogRow */

/**
 * Pages log the same error many times with only a line number or a timestamp changing. Rows are keyed by the message
 * with numbers taken out, so those fold together; newest first.
 * @param {ConsoleEntry[]} entries  oldest first
 * @returns {LogRow[]}
 */
export function foldConsole(entries) {
  /** @type {Map<string, LogRow>} */
  const rows = new Map();
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    const source = (e.source ?? '').replace(/:\d+$/, '');
    const key = `${e.level}\n${source}\n${e.text.replace(/\d+/g, '#')}`;
    const row = rows.get(key);
    if (row) row.count++;
    else {
      const first = e.text.split('\n')[0].trim();
      const short = first.length > SHORT_CHARS ? `${first.slice(0, SHORT_CHARS - 1)}…` : first;
      rows.set(key, { level: e.level, short, full: e.text, source: e.source ?? '', count: 1 });
    }
  }
  return [...rows.values()];
}

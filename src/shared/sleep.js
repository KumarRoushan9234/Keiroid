// Which background tabs may go to sleep, and which page processes can be stopped without taking anything else down.
// Pure: tabs.js gathers the facts.

/**
 * @typedef {object} TabFacts
 * @property {boolean} sleeping
 * @property {boolean} onScreen   The tab you are looking at, or the other half of a split view.
 * @property {boolean} waiting    A sign-in it opened reports back to it, or it waits for you to finish something.
 * @property {boolean} busy       An agent's tool is working in it.
 * @property {number} lastUsed
 * @property {string} url
 * @property {boolean} loading
 * @property {boolean} audible
 * @property {boolean} inspected  DevTools are open on it.
 */

/** @param {TabFacts} t @param {number} idleMs @param {number} now */
export function idleEnough(t, idleMs, now) {
  return !t.sleeping && !t.onScreen && !t.waiting && !t.busy && !t.loading && !t.audible && !t.inspected
    && now - t.lastUsed >= idleMs && /^https?:/.test(t.url);
}

/**
 * Tabs that can sleep, together, one group per process to stop. A process also draws frames inside other tabs and popup
 * windows, so it stays unless every tab with anything in it is wanted.
 * @param {{ id: number, pids: number[] }[]} awake  Every awake tab: its page's process first, then its frames'.
 * @param {Set<number>} wanted  Tabs that may sleep.
 * @param {Set<number>} kept    Processes used by something that isn't a tab.
 * @returns {number[][]}
 */
export function stoppable(awake, wanted, kept) {
  const needed = new Set(kept);
  for (const t of awake) if (!wanted.has(t.id)) for (const pid of t.pids) needed.add(pid);
  /** @type {Map<number, number[]>} */
  const byProcess = new Map();
  for (const t of awake) {
    if (!wanted.has(t.id) || !t.pids.length || needed.has(t.pids[0])) continue;
    byProcess.set(t.pids[0], [...(byProcess.get(t.pids[0]) ?? []), t.id]);
  }
  return [...byProcess.values()];
}

// How Keiroid waits at a human check, and how agents slow down on a site that keeps showing one. Pure, tested directly.
// Keiroid never solves a check: it leaves the page alone while it verifies by itself, then hands it to the user.

/** Verifying by itself moves the page: titles, addresses and frames change, and it loads. Still for this long, it waits for a person. */
export const CHECK_STILL_MS = 4000;
/** However busy it looks, the user is asked after this long. */
export const CHECK_MOST_MS = 20_000;

/** Whether a check may still pass by itself. @param {{ started: number, moved: number }} seen  moved: when the page last changed. @param {number} now */
export const checkWorking = ({ started, moved }, now) => now - started < CHECK_MOST_MS && now - moved < CHECK_STILL_MS;

const REMEMBER_MS = 30 * 60_000;
const SLOW_FROM = 2;
const SLOW_STEP_MS = 3000;
const SLOW_MOST_MS = 15_000;
/** Solved this often within half an hour and shown again: asking the user once more won't help. */
const GIVE_UP_AT = 3;

/** The checks each site has shown lately. */
export class CheckPace {
  /** @type {Map<string, number[]>} */
  shown = new Map();

  /** @param {string} site @param {number} now */
  recent(site, now) {
    const kept = (this.shown.get(site) ?? []).filter((at) => now - at < REMEMBER_MS);
    if (kept.length) this.shown.set(site, kept);
    else this.shown.delete(site);
    return kept.length;
  }

  /** A site showed a check a person has to pass. @param {string} site @param {number} now */
  add(site, now) {
    this.recent(site, now);
    this.shown.set(site, [...(this.shown.get(site) ?? []), now]);
  }

  /** How long to wait before the next page there: agents hurrying is what brings checks back. @param {string} site @param {number} now */
  wait(site, now) {
    const n = this.recent(site, now);
    return n < SLOW_FROM ? 0 : Math.min(SLOW_MOST_MS, (n - SLOW_FROM + 1) * SLOW_STEP_MS);
  }

  /** @param {string} site @param {number} now */
  giveUp(site, now) {
    return this.recent(site, now) >= GIVE_UP_AT;
  }
}

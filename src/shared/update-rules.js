// Update rules without Electron, so tests can check them: when to try again, and whether an update went in.

const MINUTE = 60_000;
/** Between checks when all is well. */
export const CHECK_EVERY_MS = 6 * 60 * MINUTE;
/** After a failure (no network, GitHub down): soon, then less often, never more than CHECK_EVERY_MS apart. */
const RETRY_MS = [5 * MINUTE, 20 * MINUTE, 60 * MINUTE];

/** How long to wait before the next check. @param {number} failures  In a row. */
export function nextCheckIn(failures) {
  return failures > 0 ? RETRY_MS[failures - 1] ?? CHECK_EVERY_MS : CHECK_EVERY_MS;
}

/** -1, 0 or 1 for plain x.y.z versions. Anything else counts as equal, so nothing is claimed about it. @param {string} a @param {string} b */
export function compareVersions(a, b) {
  const parts = [a, b].map((v) => /^v?(\d+)\.(\d+)\.(\d+)/.exec(v)?.slice(1).map(Number));
  const [x, y] = parts;
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/**
 * What happened to the update that was about to install when the browser last closed.
 * @param {{ version?: unknown, tries?: unknown } | null} pending @param {string} current
 * @returns {'none' | 'installed' | 'failed'}
 */
export function updateOutcome(pending, current) {
  if (!pending || typeof pending.version !== 'string' || !pending.version) return 'none';
  return compareVersions(current, pending.version) >= 0 ? 'installed' : 'failed';
}

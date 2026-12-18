// "Delete all my data". Windows won't delete files a running program has open, so the button only leaves a marker in the
// data folder and restarts; the next start deletes everything before anything opens it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APP_NAME, LEGACY_NAMES } from './identity.js';

export const WIPE_MARKER = 'wipe-requested';

/**
 * What "all my data" means. When a test sets KEIRO_DATA_DIR or KEIRO_PROFILES_ROOT it is that folder and nothing else.
 * Otherwise it is the profiles root, which holds every profile, and the old-name folders beside it: Keiroid moves one of
 * those into place when it finds no Keiroid folder, so leaving one behind would bring the old data back.
 * @param {{ appData: string, baseDir: string, testDir?: string }} where
 */
export function wipeTargets({ appData, baseDir, testDir = '' }) {
  const names = [APP_NAME, ...LEGACY_NAMES];
  const list = testDir ? [testDir] : [baseDir, ...names.map((name) => path.join(appData, name))];
  return [...new Set(list.map((p) => path.resolve(p)))].filter((p) => isSafeToDelete(p, appData, Boolean(testDir)));
}

/** Never a drive root, the home folder or appData itself. Outside tests, only a folder directly inside appData that is named like ours. */
function isSafeToDelete(/** @type {string} */ target, /** @type {string} */ appData, /** @type {boolean} */ isTest) {
  if (target === path.parse(target).root || target === path.resolve(os.homedir()) || target === path.resolve(appData)) return false;
  if (isTest) return target.split(path.sep).filter(Boolean).length >= 3;
  return path.dirname(target) === path.resolve(appData) && [APP_NAME, ...LEGACY_NAMES].includes(path.basename(target));
}

/** Leave the marker. @param {string} userData */
export function requestWipe(userData) {
  fs.writeFileSync(path.join(userData, WIPE_MARKER), String(Date.now()));
}

/** Chromium's single-instance lock files. This process already holds them when the wipe runs, so they stay (Chromium recreates what it needs). */
const LOCK_FILES = ['lockfile', 'SingletonLock', 'SingletonCookie', 'SingletonSocket'];

/**
 * Delete the folders if the marker is there, except the lock files of the running process. The old process may still be
 * letting go of its files, so each removal retries.
 * @param {string} userData @param {string[]} targets
 * @param {{ rm?: (p: string) => void }} [fsOps]
 */
export function wipeIfRequested(userData, targets, fsOps = {}) {
  if (!fs.existsSync(path.join(userData, WIPE_MARKER))) return false;
  const rm = fsOps.rm ?? ((p) => fs.rmSync(p, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }));
  const keep = new Set(LOCK_FILES.map((name) => path.join(userData, name)).filter((p) => fs.existsSync(p)));
  const holdsKept = (/** @type {string} */ dir) => [...keep].some((k) => k.startsWith(dir + path.sep));
  /** @param {string} dir */
  const empty = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (keep.has(p)) continue;
      if (entry.isDirectory() && holdsKept(p)) empty(p);
      else rm(p);
    }
  };
  for (const target of targets) {
    try {
      if (holdsKept(target)) empty(target);
      else rm(target);
    } catch (error) {
      console.error(`Could not delete ${target}:`, error);
    }
  }
  return true;
}

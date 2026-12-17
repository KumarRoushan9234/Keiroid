// Where the product's data lives. The browser was called Keiro Browser, Wayline, then Keiro; the old data folder moves over once.
import fs from 'node:fs';
import path from 'node:path';
import { NAME, SERVER } from '../shared/brand.js';

export const APP_NAME = NAME;
/** Old folder names, newest first. */
export const LEGACY_NAMES = ['Keiro', 'Wayline', 'Keiro Browser'];
/** MCP server name apps see. The old names are removed from configs when connecting again. */
export const SERVER_NAME = SERVER;
export const LEGACY_SERVER_NAMES = ['keiro', 'wayline', 'keiro-browser'];

/**
 * The profiles folder under appData. Moves the newest old folder to the current name the first time;
 * if it can't be moved (in use, permissions) the old folder keeps working.
 * @param {string} appData
 * @param {{ exists?: (p: string) => boolean, rename?: (a: string, b: string) => void }} [fsOps]
 */
export function profilesRoot(appData, fsOps = {}) {
  const exists = fsOps.exists ?? fs.existsSync;
  const rename = fsOps.rename ?? fs.renameSync;
  const current = path.join(appData, APP_NAME);
  if (exists(current)) return current;
  const legacy = LEGACY_NAMES.map((n) => path.join(appData, n)).find((p) => exists(p));
  if (!legacy) return current;
  try {
    rename(legacy, current);
    return current;
  } catch {
    return legacy;
  }
}

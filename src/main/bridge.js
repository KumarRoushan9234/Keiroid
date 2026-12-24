// How coding apps reach Keiroid: the command each one starts. Installed builds ship a small native program for it
// (native/bridge), because one runs per connected app for as long as that app is open. It is copied to the data folder:
// a running program can't be replaced, so one inside the install folder would block updates.
// Without it (runs from source, a build made without Rust) the same job is done by bin/keiroid-mcp.js.
import fs from 'node:fs';
import path from 'node:path';
import { INSTRUCTIONS } from '../shared/agent-rules.js';
import { NAME, SERVER } from '../shared/brand.js';

/** @typedef {import('./connect.js').Bridge} Bridge */

export const PROGRAM = process.platform === 'win32' ? 'keiroid-mcp.exe' : 'keiroid-mcp';
const FOLDER = 'bridge';

/** @param {string} file @param {string | Buffer} content */
function same(file, content) {
  try {
    return fs.readFileSync(file).equals(Buffer.from(content));
  } catch {
    return false;
  }
}

/** Put a new file in place in one step, so an app starting it never sees half of one. @param {string} file @param {string | Buffer} content @param {number} [mode] */
function replace(file, content, mode = 0o644) {
  if (same(file, content)) return;
  const fresh = `${file}.new`;
  fs.writeFileSync(fresh, content, { mode });
  // Windows lets a running program be renamed but not replaced: the old one steps aside until nothing runs it.
  if (fs.existsSync(file)) fs.renameSync(file, `${file}.old-${Date.now()}`);
  fs.renameSync(fresh, file);
}

/** Remove the copies that stepped aside. One still running stays for next time. @param {string} dir */
function clearOld(dir) {
  for (const name of fs.readdirSync(dir).filter((n) => n.includes('.old-'))) {
    try { fs.unlinkSync(path.join(dir, name)); } catch { /* still running */ }
  }
}

/** @param {string} dataDir */
export const nativeBridge = (dataDir) => /** @type {Bridge} */ ({ command: path.join(dataDir, FOLDER, PROGRAM), args: [], env: {} });

/**
 * Copy the native program into the data folder and tell it what to start.
 * @param {{ source: string, dataDir: string, browser: string }} from  source: the program as shipped. browser: what it starts when Keiroid isn't running.
 * @returns {Bridge | null} null when this build has no native program, or it can't be copied.
 */
export function installBridge({ source, dataDir, browser }) {
  if (!fs.existsSync(source)) return null;
  const bridge = nativeBridge(dataDir);
  const dir = path.dirname(bridge.command);
  try {
    fs.mkdirSync(dir, { recursive: true });
    replace(path.join(dir, 'bridge.json'), JSON.stringify({ name: NAME, server: SERVER, browser, instructions: INSTRUCTIONS }));
    replace(bridge.command, fs.readFileSync(source), 0o755);
    clearOld(dir);
    return bridge;
  } catch (error) {
    console.error('Could not install the native bridge:', error);
    return null;
  }
}

/** On uninstall. @param {string} dataDir */
export function removeBridge(dataDir) {
  try {
    fs.rmSync(path.join(dataDir, FOLDER), { recursive: true, force: true });
  } catch (error) {
    console.error('Could not remove the native bridge:', error); // a coding app is still running it
  }
}

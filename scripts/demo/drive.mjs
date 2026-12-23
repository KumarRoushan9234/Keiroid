// Starts Keiroid from the project on throwaway folders and drives it over its debugging port.
// Shared by the demo scripts. Only the processes it started are stopped.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appExe } from '../app.mjs';

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const electronPids = () => new Set(spawnSync('tasklist', ['/FO', 'CSV', '/NH']).stdout.toString().split('\n')
  .filter((l) => /electron\.exe/i.test(l)).map((l) => l.split('","')[1]));

/** @returns {Promise<number>} a free port */
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, () => { const p = /** @type {net.AddressInfo} */ (s.address()).port; s.close(() => r(p)); }); });

/** Where Shields keeps its built lists (cacheFile() in shields.js). */
const LISTS_FILE = 'shields-standard-cookies.bin';

/** Launches the app; `stop()` ends it and removes its folders. @param {any} [settings] @param {string[]} [switches]  Extra Chromium switches. @param {(data: string) => void} [prepare]  Fills the data folder before the app starts. */
export async function launch(settings = {}, switches = [], prepare = () => {}) {
  const electron = await appExe();
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-drive-'));
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ cdpPort: port, setupDone: true, ...settings, savedLists: undefined }));
  // Lists from an earlier film today: no need to download them again.
  const lists = path.join(os.tmpdir(), 'keiroid-demo-lists');
  if (settings.savedLists && fs.existsSync(lists) && Date.now() - fs.statSync(lists).mtimeMs < 24 * 3_600_000) fs.copyFileSync(lists, path.join(dir, 'data', LISTS_FILE));
  prepare(path.join(dir, 'data'));
  const env = { ...process.env, KEIRO_DATA_DIR: path.join(dir, 'data'), KEIRO_PROFILES_ROOT: path.join(dir, 'profiles'), KEIRO_CONNECT_HOME: path.join(dir, 'connect'), KEIRO_DOWNLOADS_DIR: path.join(dir, 'dl'), KEIRO_NO_LAUNCH: '1' };
  const before = electronPids();
  spawn(electron, [...switches, '.'], { cwd: root, env, stdio: 'ignore' });
  const targets = async () => { try { return await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { return []; } };
  /** A debugging session on the first target that matches. */
  async function connect(match, timeout = 25000) {
    const end = Date.now() + timeout;
    let target;
    while (!target && Date.now() < end) { target = (await targets()).find(match); if (!target) await wait(300); }
    if (!target) throw new Error('no matching window');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((ok, bad) => { ws.addEventListener('open', ok); ws.addEventListener('error', bad); });
    let id = 0; const waiting = new Map(); const listeners = new Map();
    ws.addEventListener('message', (m) => {
      const d = JSON.parse(String(m.data));
      if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } else if (d.method) listeners.get(d.method)?.(d.params);
    });
    const send = (method, params = {}) => new Promise((ok, bad) => { const n = ++id; waiting.set(n, (d) => (d.error ? bad(new Error(d.error.message)) : ok(d.result))); ws.send(JSON.stringify({ id: n, method, params })); });
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    return { send, evaluate, on: (method, fn) => listeners.set(method, fn), close: () => ws.close(), target };
  }
  const stop = async () => {
    for (const pid of electronPids()) if (!before.has(pid)) spawnSync('taskkill', ['/F', '/T', '/PID', pid]);
    await wait(800);
    fs.rmSync(dir, { recursive: true, force: true });
  };
  const ui = await connect((t) => t.url.endsWith('/src/ui/index.html'));
  await wait(2500);
  /** Waits until Shields has all its filter lists (a new profile downloads them), so a film shows it working. */
  const shieldsReady = async (ms = 180_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(500)) {
      if (fs.readdirSync(path.join(dir, 'data'), { recursive: true }).some((f) => String(f) === LISTS_FILE)) return fs.copyFileSync(path.join(dir, 'data', LISTS_FILE), lists);
    }
    await stop();
    throw new Error('Filter lists did not arrive: film again.');
  };
  return { ui, connect, targets, stop, shieldsReady, dir, env, electron };
}

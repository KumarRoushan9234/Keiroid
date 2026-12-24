// Screenshots of every surface, for looking at UI changes before reporting them (docs/design-system.md).
// Talks to a running test browser over its DevTools port and captures each view on its own with
// Page.captureScreenshot at emulated sizes. It never captures, moves or resizes an OS window.
//
//   KEIRO_DATA_DIR=<test profile> npm start            (with cdpPort set in that profile)
//   KEIRO_DATA_DIR=<test profile> npm run shots [out folder]
//
// It refuses to run without KEIRO_DATA_DIR, so it can't change the theme of a real profile. The theme is put back after.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = process.env.KEIRO_DATA_DIR;
if (!dataDir) {
  console.error('Set KEIRO_DATA_DIR to the test profile the browser is running with.');
  process.exit(1);
}
const settings = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));
const PORT = Number(process.env.KEIRO_CDP_PORT || settings.cdpPort || 9333);
const out = process.argv[2] || path.join(os.tmpdir(), `keiro-shots-${Date.now()}`);
fs.mkdirSync(out, { recursive: true });

const SIZES = [[375, 812], [768, 1024], [1280, 800], [1920, 1080]];
const THEMES = ['dark', 'light'];
const PANELS = ['agents', 'shields', 'dev', 'stats'];
const SECTIONS = ['general', 'appearance', 'agents', 'about'];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function list() {
  return (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
}

/** @param {(t: any) => boolean} match */
async function connect(match) {
  const t = (await list()).find(match);
  if (!t) return null;
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((ok, bad) => { ws.addEventListener('open', ok); ws.addEventListener('error', bad); });
  let id = 0;
  const waiting = new Map();
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(String(m.data));
    if (waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
  });
  /** @param {string} method @param {object} [params] @returns {Promise<any>} */
  const send = (method, params = {}) => new Promise((ok, bad) => {
    const n = ++id;
    waiting.set(n, (d) => (d.error ? bad(new Error(`${method}: ${d.error.message}`)) : ok(d.result)));
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  /** @param {string} expression */
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'eval failed');
    return r.result.value;
  };
  /** @param {number} width @param {number} height */
  const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const reset = () => send('Emulation.clearDeviceMetricsOverride').catch(() => {});
  /** @param {string} name */
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(r.data, 'base64'));
  };
  return { send, evaluate, size, reset, shot, close: () => ws.close() };
}

const ui = await connect((t) => t.url.endsWith('/src/ui/index.html'));
if (!ui) throw new Error(`No Keiroid UI on port ${PORT}. Start the test browser first.`);
const invoke = (/** @type {string} */ channel, /** @type {unknown[]} */ ...args) => ui.evaluate(`window.keiroid.invoke(${JSON.stringify(channel)}, ...${JSON.stringify(args)})`);

let count = 0;
try {
  for (const theme of THEMES) {
    await invoke('settings:set', { theme });
    await wait(1200);
    const tag = theme;

    // New tab page
    await invoke('tab:new');
    await wait(1200);
    const newtab = await connect((t) => t.url.startsWith('keiroid://newtab'));
    for (const [w, h] of SIZES) {
      if (!newtab) break;
      await newtab.size(w, h);
      await wait(400);
      await newtab.shot(`newtab-${tag}-${w}`);
      count++;
    }
    await newtab?.reset();
    newtab?.close();

    // Agent history (run an agent first to have something in it)
    await invoke('tab:new');
    await invoke('nav:go', 'keiroid://history/agents');
    await wait(1000);
    const history = await connect((t) => t.url.startsWith('keiroid://history/agents'));
    for (const [w, h] of SIZES) {
      if (!history) break;
      await history.size(w, h);
      await wait(300);
      await history.shot(`agent-history-${tag}-${w}`);
      count++;
    }
    await history?.reset();
    history?.close();

    // Toolbar with each panel open, and the main menu (menus draw in the shared overlay view, made on first use)
    for (const [w, h] of SIZES) {
      await ui.size(w, h);
      await invoke('panel', '');
      await wait(300);
      await ui.shot(`toolbar-${tag}-${w}`);
      await ui.evaluate(`document.getElementById('uses-btn').click()`);
      await wait(500);
      await ui.shot(`site-permissions-${tag}-${w}`);
      await ui.evaluate(`document.getElementById('uses').dispatchEvent(new MouseEvent('mouseleave'))`);
      count += 2;
      for (const panel of PANELS) {
        await invoke('panel', panel);
        await wait(450);
        await ui.shot(`panel-${panel}-${tag}-${w}`);
        count++;
      }
      await invoke('panel', '');
      await ui.evaluate(`document.getElementById('menu-btn').click()`);
      await wait(700);
      const menu = await connect((t) => t.url.endsWith('/src/ui/overlay.html'));
      if (menu) {
        await menu.size(w, h);
        await wait(250);
        await menu.shot(`menu-main-${tag}-${w}`);
        count++;
        await menu.evaluate(`window.keiroid.invoke('menu:close')`);
        await menu.reset();
        menu.close();
      }
    }
    await ui.reset();

    // Settings sections and first-run setup
    await invoke('settings:open', 'general');
    await wait(1200);
    const st = await connect((t) => t.url.includes('/src/ui/settings.html'));
    if (st) {
      for (const [w, h] of SIZES) {
        await st.size(w, h);
        for (const section of SECTIONS) {
          await st.evaluate(`location.hash = ${JSON.stringify(section)}`);
          await wait(450);
          await st.shot(`settings-${section}-${tag}-${w}`);
          count++;
        }
        await st.evaluate(`location.hash = 'setup'`);
        await wait(500);
        await st.shot(`setup-${tag}-${w}`);
        count++;
      }
      await st.evaluate(`location.hash = 'general'`);
      await st.reset();
      st.close();
    }

    // A notice
    await invoke('notify', { body: 'Saved', title: 'Shot', kind: 'success' });
    await wait(600);
    const notices = await connect((t) => t.url.endsWith('/src/ui/overlay.html'));
    if (notices) {
      await notices.shot(`notice-${tag}`);
      count++;
      notices.close();
    }
  }
} finally {
  await invoke('settings:set', { theme: settings.theme ?? 'system' }).catch(() => {});
  await ui.reset();
  ui.close();
}
console.log(`${count} screenshots in ${out}`);

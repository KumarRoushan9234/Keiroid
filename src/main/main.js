// Keiro: the window, the UI's IPC, keyboard shortcuts. Everything else lives in its own module.
import { spawn } from 'node:child_process';
import { BaseWindow, Menu, Tray, WebContentsView, app, clipboard, dialog, ipcMain, nativeTheme, protocol, safeStorage, session, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEW_TAB, hostOf, isFile } from '../shared/address.js';
import { Agents } from './agents.js';
import { registerFeatures } from './features.js';
import * as ai from './ai.js';
import * as lake from './lake.js';
import * as pages from './pages.js';
import * as connect from './connect.js';
import { readSource, sources as importSources } from './import.js';
import { Library } from './library.js';
import { Menus } from './menus.js';
import { Notices } from './notices.js';
import { installedBrowsers, signInWith, toElectronCookie } from './google-signin.js';
import { APP_NAME, profilesRoot } from './identity.js';
import { chromiumUserAgent, isGoogleAccounts } from '../shared/privacy.js';
import { asContext, pageCall, readPage } from './reader.js';
import { MAX_CLOSED, cleanTab, loadSession, saveSession } from './session.js';
import { SECRET_NAMES } from '../shared/settings.js';
import { Shields } from './shields.js';
import { Store } from './store.js';
import { Tabs, isFailed } from './tabs.js';
import { Updater } from './updater.js';
import { Vault, loginOrigin, parsePasswordCsv } from './vault.js';
import { FALLBACK_ID } from '../shared/engines.js';
import { resolveTheme } from '../shared/themes.js';
import { summarize } from '../shared/stats.js';
import { chromiumSwitches } from '../shared/switches.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(here, '..');
const ALLOWED_PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']);
const STATE_THROTTLE_MS = 50;
const SESSION_SAVE_MS = 1000;
// Mica and Acrylic need Windows 11 22H2 (build 22621); macOS has vibrancy; Linux stays solid.
const CAN_GLASS = process.platform === 'darwin' || (process.platform === 'win32' && Number(os.release().split('.')[2]) >= 22621);

app.setName(APP_NAME);
// Profiles are separate folders, each run by its own browser process. KEIRO_DATA_DIR picks one folder directly;
// KEIRO_PROFILES_ROOT moves all of them (tests use both, so they never touch real profiles).
const BASE_DIR = process.env.KEIRO_PROFILES_ROOT || profilesRoot(app.getPath('appData'));
const PROFILES_DIR = path.join(BASE_DIR, 'Profiles');
const PROFILE_NAME = /^[\w -]{1,32}$/;
const profileArg = process.argv.find((a) => a.startsWith('--profile='))?.slice('--profile='.length) ?? '';
const PROFILE = PROFILE_NAME.test(profileArg) ? profileArg : 'Default';
app.setPath('userData', process.env.KEIRO_DATA_DIR || (PROFILE === 'Default' ? BASE_DIR : path.join(PROFILES_DIR, PROFILE)));
protocol.registerSchemesAsPrivileged([{ scheme: 'keiro', privileges: { standard: true, secure: true } }]);

if (!app.requestSingleInstanceLock()) app.quit();

const store = new Store(app.getPath('userData'));
for (const [name, value] of chromiumSwitches(store.settings)) app.commandLine.appendSwitch(name, value);
const library = new Library(path.join(app.getPath('userData'), 'library.sqlite'));
const vault = new Vault(library.db, {
  encrypt: (text) => safeStorage.encryptString(text),
  decrypt: (data) => safeStorage.decryptString(data),
  available: () => safeStorage.isEncryptionAvailable(),
});
const LOGIN_PRELOAD = path.join(SRC, 'preload', 'login-preload.cjs');
const OFFER_TTL_MS = 10 * 60_000;
const CLIPBOARD_CLEAR_MS = 30_000;
app.on('will-quit', () => library.close());
// How MCP apps start the stdio bridge. Installed builds have no Node, so the browser exe runs it as Node.
const bridgeScript = path.join(SRC, '..', 'bin', 'keiro-mcp.js');
/** @type {import('./connect.js').Bridge} */
const bridge = app.isPackaged
  ? { command: process.execPath, args: [bridgeScript], env: { ELECTRON_RUN_AS_NODE: '1' } }
  : { command: 'node', args: [bridgeScript], env: {} };
// A browser on its own profile needs a bridge that finds that profile.
if (process.env.KEIRO_DATA_DIR) bridge.env.KEIRO_DATA_DIR = process.env.KEIRO_DATA_DIR;

/**
 * @param {Electron.Session} s
 * @param {'user' | 'private' | 'agent'} kind  Only the user's session sees history and bookmarks on keiro:// pages; agents never see reader articles.
 */
function prepareSession(s, kind) {
  const own = kind === 'user';
  // Sites treat the default Electron user agent as an unknown browser; present as the Chromium it is.
  s.setUserAgent(chromiumUserAgent(s.getUserAgent()));
  s.setPermissionRequestHandler((_wc, permission, callback) => callback(ALLOWED_PERMISSIONS.has(permission)));
  s.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission));
  s.protocol.handle('keiro', (request) => pages.handle(request, { keiroKey: () => store.secret('keiroKey'), theme: currentTheme, blocked: () => blockedTotal(), search: searchOptions, ...shieldPages, background: featurePages.background, backgroundImage: featurePages.backgroundImage, ...(kind !== 'agent' ? { article: featurePages.article } : {}), ...(own ? { library } : {}) }));
  return s;
}

/** Default engine for typed searches. Keiro needs a KeiroLabs key, so without one searches go to the fallback. */
function searchOptions() {
  const { searchEngine, customEngines } = store.settings;
  const needsKey = searchEngine === 'keiro' || searchEngine === 'keiro-deep';
  return { engine: needsKey && !store.secret('keiroKey') ? FALLBACK_ID : searchEngine, custom: customEngines };
}

/** Set once shields exist; the new tab page shows it. */
let blockedTotal = () => 0;
/** Shields hooks for keiro:// pages (today's counts, the https fallback page); set once shields exist. @type {Partial<import('./pages.js').PageContext>} */
const shieldPages = {};
/** Feature hooks for keiro:// pages (reader articles, the new tab background); set once features exist. @type {Partial<import('./pages.js').PageContext>} */
const featurePages = {};

/** The theme in effect, with transparency dropped where the OS can't do it. */
function currentTheme() {
  const theme = resolveTheme(store.settings, nativeTheme.shouldUseDarkColors);
  return { ...theme, glass: CAN_GLASS ? theme.transparency : /** @type {const} */ ('off') };
}

async function start() {
  const userSession = prepareSession(session.fromPartition('persist:main'), 'user');
  // The password manager's page script runs in the user's own tabs only, never in agent tabs.
  userSession.registerPreloadScript({ type: 'frame', filePath: LOGIN_PRELOAD });
  const agentSession = prepareSession(session.fromPartition('persist:agent'), 'agent');
  // Private tabs: an in-memory profile (no "persist:"), no password capture, nothing kept.
  const privateSession = prepareSession(session.fromPartition('keiro-private'), 'private');

  const win = new BaseWindow({
    width: 1320,
    height: 860,
    minWidth: 360,
    minHeight: 360,
    title: PROFILE === 'Default' ? APP_NAME : `${APP_NAME} - ${PROFILE}`,
    backgroundColor: currentTheme().vars.bg,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: currentTheme().vars.bg, symbolColor: currentTheme().vars.fg, height: 40 },
    icon: path.join(SRC, 'ui', 'assets', 'icon.png'),
  });
  const ui = new WebContentsView({
    webPreferences: { preload: path.join(SRC, 'preload', 'ui-preload.cjs'), spellcheck: false, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.contentView.addChildView(ui);
  ui.setBackgroundColor('#00000000');
  const fitUi = () => {
    const { width, height } = win.getContentBounds();
    ui.setBounds({ x: 0, y: 0, width, height });
  };
  fitUi();
  win.on('resize', fitUi);
  // The UI draws a thin outline around a window that isn't maximised; it needs to know which one it is.
  for (const event of /** @type {const} */ (['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'restore'])) win.on(/** @type {any} */ (event), () => push());
  const applyTheme = () => {
    const theme = currentTheme();
    // Pages follow the browser theme; `system` leaves it to the OS.
    const source = store.settings.theme === 'system' ? 'system' : theme.scheme;
    if (nativeTheme.themeSource !== source) nativeTheme.themeSource = source;
    const clear = theme.glass !== 'off';
    win.setBackgroundColor(clear ? '#00000000' : theme.vars.bg);
    if (process.platform === 'win32') {
      win.setBackgroundMaterial(theme.glass === 'subtle' ? 'mica' : theme.glass === 'full' ? 'acrylic' : 'none');
    }
    if (process.platform === 'darwin') win.setVibrancy(clear ? 'under-window' : null);
    else win.setTitleBarOverlay({ color: clear ? '#00000000' : theme.vars.bg, symbolColor: theme.vars.fg, height: 40 });
  };
  applyTheme();
  nativeTheme.on('updated', () => {
    applyTheme();
    push();
  });
  ui.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  ui.webContents.on('will-navigate', (e) => e.preventDefault());

  const tabs = new Tabs(win, { user: userSession, agent: agentSession, private: privateSession });
  tabs.searchOptions = searchOptions;
  // Every message to the user goes through here: a corner stack above the tabs, and a system notification when
  // the window isn't in view (hidden for agents, minimised, or another app in front).
  const notices = new Notices(win, {
    page: path.join(SRC, 'ui', 'notices.html'), preload: path.join(SRC, 'preload', 'ui-preload.cjs'), appName: APP_NAME,
    icon: path.join(SRC, 'ui', 'assets', 'icon.png'),
    inView: () => !background && win.isVisible() && !win.isMinimized() && win.isFocused(),
    setting: () => store.settings.systemNotifications,
    bringBack: () => showWindow(),
    theme: () => currentTheme().vars,
  });
  // Menus are drawn by Keiro too, in a view above the tabs and notices (the tray menu stays native).
  const menus = new Menus(win, {
    page: path.join(SRC, 'ui', 'menu.html'), preload: path.join(SRC, 'preload', 'ui-preload.cjs'),
    theme: () => currentTheme().vars,
    focusUi: () => { if (!ui.webContents.isDestroyed()) ui.webContents.focus(); },
  });
  tabs.showMenu = (items, at, options) => menus.show(items, at, options);
  // DevTools and Inspect dock beside the page. Settings has a trusted preload, so it's inspectable only from a checkout.
  tabs.inspect = (tab, at) => {
    if (tab.internal && app.isPackaged) return notices.show({ body: 'Settings can’t be inspected' });
    tabs.openDevTools(tab, at);
  };
  tabs.on('change', () => {
    notices.raise();
    menus.raise();
  });
  /** @param {string} message @param {import('../shared/notices.js').NoticeKind} [kind] */
  const toast = (message, kind = 'info') => notices.show({ body: message, kind });
  reportCrash = (message) => notices.show({ body: message, kind: 'error', key: 'crash' });
  // Settings open as a tab (keiro://settings): a local page with the UI bridge, never a web page.
  tabs.internalPage = { file: path.join(SRC, 'ui', 'settings.html'), preload: path.join(SRC, 'preload', 'ui-preload.cjs') };
  const settingsTab = () => [...tabs.all.values()].find((t) => t.internal);
  /** @param {unknown} section */
  const openSettings = (section = '') => {
    const name = typeof section === 'string' && /^[a-z]{0,20}$/.test(section) ? section : '';
    const open = settingsTab();
    if (open) {
      tabs.activate(open.id);
      if (name) open.wc.send('open-section', name);
    } else tabs.create(undefined, { internal: name });
  };
  tabs.on('open-settings', openSettings);
  /** @param {Electron.WebContents} wc */
  const isSettings = (wc) => [...tabs.all.values()].some((t) => t.internal && t.wc === wc) && isFile(wc.getURL(), tabs.internalPage?.file ?? '');
  const shields = new Shields(app.getPath('userData'), store);
  blockedTotal = () => shields.totalBlocked;
  shieldPages.stats = () => shields.stats;
  shieldPages.httpToken = (httpUrl) => shields.httpToken(httpUrl);
  shieldPages.continueHttp = (token) => shields.continueHttp(token);
  // An upgraded page with no https: offer the http page instead of an error.
  app.on('web-contents-created', (_e, wc) => {
    wc.on('did-fail-load', (_ev, code, _desc, url, isMainFrame) => {
      if (!isMainFrame || code === -3 || !shields.upgraded.delete(url)) return;
      void wc.loadURL(`keiro://insecure?url=${encodeURIComponent(url.replace(/^https:/, 'http:'))}`).catch(() => {});
    });
    wc.on('did-navigate', (_ev, url) => shields.upgraded.delete(url));
  });
  ipcMain.on('keiro:google-compat', (event) => {
    event.returnValue = store.settings.googleSignIn && isGoogleAccounts(event.sender.getURL() || '');
  });
  // ---------- running without a window (background mode) ----------
  // Hidden means invisible, click-through and off the taskbar, but still "shown" to Chromium, so pages keep painting and
  // agents can read, click and screenshot. Linux can't make a window transparent, so there it really hides.
  let background = false;
  let quitting = false;
  /** @type {Electron.Tray | null} */
  let tray = null;
  const syncTray = () => {
    const want = background || keepsRunning();
    if (want && !tray) {
      tray = new Tray(path.join(SRC, 'ui', 'assets', 'icon.png'));
      tray.setToolTip('Keiro');
      tray.on('click', () => setBackground(false, 'tray click'));
    }
    if (!want && tray) {
      tray.destroy();
      tray = null;
    }
    tray?.setContextMenu(Menu.buildFromTemplate([
      { label: background ? 'Show Keiro' : 'Hide Keiro', click: () => setBackground(!background, 'tray menu') },
      { label: agents.paused ? 'Resume agents' : 'Pause agents', click: () => agents.setPaused(!agents.paused) },
      { type: 'separator' },
      { label: 'Quit', click: () => { quitting = true; app.quit(); } },
    ]));
  };
  /** @param {boolean} on @param {string} why  Logged, so a window that comes back on its own can be traced. */
  const setBackground = (on, why) => {
    if (on !== background) console.log(`Window ${on ? 'hidden' : 'shown'}: ${why}`);
    background = on;
    if (process.platform === 'linux') {
      if (on) win.hide();
      else win.show();
    } else {
      win.setOpacity(on ? 0 : 1);
      win.setIgnoreMouseEvents(on);
      win.setSkipTaskbar(on);
      if (!on) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      } else if (win.isMinimized()) win.restore();
    }
    syncTray();
    push();
  };
  const showWindow = () => {
    if (background) setBackground(false, 'showWindow');
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };
  // Autonomous mode, or "keep running": closing the window hides it, and agents keep the browser.
  const keepsRunning = () => store.settings.keepRunning || store.settings.agentControl === 'auto';
  let toldHidden = false;
  app.on('before-quit', () => (quitting = true));
  win.on('close', (e) => {
    if (quitting || !keepsRunning()) return;
    e.preventDefault();
    setBackground(true, 'window closed');
    if (!toldHidden) {
      toldHidden = true;
      notices.show({ title: 'Still running', body: 'Agents can keep using Keiro. Quit from the tray icon.', system: true });
    }
  });

  const agents = new Agents({
    tabs, store, shields, dir: app.getPath('userData'),
    control: {
      status: () => ({
        app: 'Keiro', version: app.getVersion(), profile: PROFILE, window: background ? 'hidden' : win.isMinimized() ? 'minimized' : 'shown',
        control: store.settings.agentControl, activeTab: tabs.activeId,
        tabs: { user: [...tabs.all.values()].filter((t) => t.owner === 'user').length, agent: [...tabs.all.values()].filter((t) => t.owner === 'agent').length },
        memoryMB: stats.memory, cpu: stats.cpu,
      }),
      setVisible: (visible) => setBackground(!visible, 'agent browser tool'),
      attention: (tabId, message) => {
        // A person is needed: show the window on that tab, and say why if they're looking elsewhere.
        const away = background || win.isMinimized() || !win.isFocused();
        tabs.activate(tabId);
        if (away) {
          // Say so first (the system notification only shows while the window is out of view), then bring it back.
          notices.show({ kind: 'attention', title: 'An agent needs you', body: message, key: `attention:${tabId}`, sticky: true,
            actions: [{ label: 'Show', run: () => { showWindow(); tabs.activate(tabId); } }] });
          if (background) setBackground(false, 'attention: Show');
          if (win.isMinimized()) win.restore();
          win.flashFrame(true);
          win.once('focus', () => win.flashFrame(false));
        }
      },
      setSettings: (changes) => {
        void applySettings(changes);
        return store.settings;
      },
      stats: () => {
        const awake = [...tabs.all.values()].filter((t) => !t.sleeping && !t.wc.isDestroyed());
        stats = measure();
        return stats;
      },
      history: (query) => library.suggest(query, 30).map((r) => ({ title: r.title, url: r.url })),
      downloads: () => features.downloads.list().filter((d) => !d.private).map((d) => ({ name: d.name, url: d.url, state: d.state, file: d.file })),
    },
  });
  const updater = new Updater();
  let panel = '';
  // Memory and CPU, sampled every 2 s while the toolbar shows them or the task manager is open.
  let stats = summarize([], []);
  /** Every process, with tab titles for page processes and plain names for Keiro's own. */
  function measure() {
    const awake = [...tabs.all.values()].filter((t) => !t.sleeping && !t.wc.isDestroyed());
    return summarize(app.getAppMetrics(), awake.map((t) => ({ id: t.id, title: t.internal ? 'Settings' : t.wc.getTitle(), pid: t.wc.getOSProcessId() })),
      { [ui.webContents.getOSProcessId()]: 'Toolbar and tabs' });
  }
  const STATS_MS = 2000;
  const sampleStats = () => {
    if (!store.settings.toolbar.includes('stats') && panel !== 'stats') return;
    if (win.isMinimized() || !win.isVisible()) return;
    stats = measure();
    push();
  };
  const statsTimer = setInterval(sampleStats, STATS_MS);
  win.on('closed', () => clearInterval(statsTimer));

  // ---------- state to the UI ----------
  let timer = /** @type {NodeJS.Timeout | null} */ (null);
  const push = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (ui.webContents.isDestroyed()) return;
      if (notices.list.length) notices.send();
      const active = tabs.active;
      const snapshot = {
        tabs: tabs.snapshot(),
        activeId: tabs.activeId,
        panel,
        shields: { ...shields.stateFor(active?.id ?? -1, active?.wc.getURL() ?? ''), level: store.settings.shieldsLevel },
        agents: agents.state(),
        settings: store.settings,
        secrets: store.secretsSet(),
        platform: process.platform,
        bridge,
        theme: currentTheme(),
        bookmarked: active ? library.isBookmarked(active.wc.getURL()) : false,
        logins: active?.owner === 'user' ? vault.forPage(active.wc.getURL()).length : 0,
        loginOffer: active ? offerView(active.id) : null,
        profile: PROFILE,
        version: app.getVersion(),
        update: updater.ready,
        downloads: { active: features.downloads.active, count: features.downloads.entries.length },
        fullscreen: tabs.fullscreenId !== null,
        background,
        framed: process.platform !== 'darwin' && !win.isMaximized() && !win.isFullScreen(),
        stats: { memory: stats.memory, cpu: stats.cpu, processes: panel === 'stats' ? stats.processes : [] },
      };
      ui.webContents.send('state', snapshot);
      const st = settingsTab();
      if (st && !st.wc.isDestroyed()) st.wc.send('state', snapshot);
    }, STATE_THROTTLE_MS);
  };
  tabs.on('change', push);

  // Session: open tabs are saved a second after they change, and once more as the window closes.
  const sessionFile = path.join(app.getPath('userData'), 'session.json');
  const lastSession = loadSession(sessionFile);
  /** @type {import('./session.js').TabState[]} */
  const closedTabs = lastSession.closed;
  let closing = false;
  /** @type {NodeJS.Timeout | undefined} */
  let saveTimer;
  const saveNow = () => {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    try {
      saveSession(sessionFile, { ...tabs.sessionState(), closed: closedTabs });
    } catch (error) {
      console.error('Could not save the session:', /** @type {Error} */ (error).message);
    }
  };
  tabs.on('change', () => {
    if (!closing && !saveTimer) saveTimer = setTimeout(saveNow, SESSION_SAVE_MS);
  });
  tabs.on('closed', (/** @type {import('./session.js').TabState} */ state) => {
    const clean = cleanTab(state);
    if (!clean || closing) return;
    closedTabs.push(clean);
    if (closedTabs.length > MAX_CLOSED) closedTabs.shift();
  });
  const reopenClosed = () => {
    const state = closedTabs.pop();
    if (state) tabs.create(undefined, { restore: state });
  };
  win.on('close', () => {
    saveNow();
    if (quitting || !keepsRunning()) closing = true;
  });
  tabs.on('visited', (/** @type {import('./tabs.js').Tab} */ tab) => {
    if (tab.owner === 'user' && !tab.private) library.visit(tab.wc.getURL(), tab.wc.getTitle());
  });
  tabs.on('titled', (/** @type {import('./tabs.js').Tab} */ tab) => {
    if (tab.owner === 'user' && !tab.private) library.setTitle(tab.wc.getURL(), tab.wc.getTitle());
  });
  tabs.on('navigated', (/** @type {import('./tabs.js').Tab} */ tab) => {
    shields.resetCount(tab.id);
    push();
  });
  shields.on('change', push);
  shields.on('blocked', (id) => id === tabs.activeId && push());
  agents.on('change', push);
  updater.on('change', push);
  ui.webContents.on('did-finish-load', push);
  tabs.on('internal-ready', push);

  // ---------- IPC from the UI ----------
  /** @param {string} channel @param {(...args: any[]) => unknown} fn */
  const handle = (channel, fn) =>
    ipcMain.handle(channel, (event, ...args) => {
      if (event.sender !== ui.webContents && event.sender !== notices.wc && event.sender !== menus.wc && !isSettings(event.sender)) throw new Error('Not allowed');
      return fn(...args);
    });

  const activeTab = () => {
    const tab = tabs.active;
    if (!tab) throw new Error('No tab');
    return tab;
  };
  const num = (/** @type {unknown} */ v) => {
    if (typeof v !== 'number' || !Number.isInteger(v)) throw new Error('Bad tab id');
    return v;
  };
  const str = (/** @type {unknown} */ v, max = 10_000) => {
    if (typeof v !== 'string' || v.length > max) throw new Error('Bad text');
    return v;
  };

  handle('tab:new', () => tabs.create(NEW_TAB).id);
  // Links from Settings (About, KeiroLabs): web pages only, in a new tab of the main window.
  handle('open-url', (url) => {
    if (typeof url !== 'string' || !/^https:\/\//.test(url) || url.length > 2000) throw new Error('Not a web address');
    tabs.create(url);
    win.focus();
  });
  handle('tab:reopen', reopenClosed);
  handle('tab:close', (id) => tabs.close(num(id)));
  handle('tab:activate', (id) => tabs.activate(num(id)));
  handle('tab:share', (id, shared) => {
    const tab = tabs.get(num(id));
    if (tab && tab.owner === 'user' && !tab.private && !tab.internal) tab.shared = Boolean(shared);
    push();
  });
  handle('nav:go', (input) => tabs.navigate(activeTab().id, str(input, 8000)));
  handle('nav:back', () => activeTab().wc.navigationHistory.goBack());
  handle('nav:forward', () => activeTab().wc.navigationHistory.goForward());
  handle('nav:reload', () => (activeTab().wc.isLoading() ? activeTab().wc.stop() : activeTab().wc.reload()));
  handle('layout', (bounds) => {
    const n = (/** @type {string} */ k) => Math.max(0, Math.round(Number(bounds?.[k]) || 0));
    tabs.setBounds({ x: n('x'), y: n('y'), width: n('width'), height: n('height') });
  });
  handle('panel', (name) => {
    if (name === 'settings') return openSettings();
    panel = ['', 'ask', 'shields', 'agents', 'dev', 'downloads', 'stats'].includes(name) ? name : '';
    if (panel === 'stats') sampleStats();
    push();
  });
  handle('settings:open', openSettings);
  handle('notify', (input) => {
    const o = /** @type {Record<string, unknown>} */ (input && typeof input === 'object' ? input : { body: input });
    return notices.show({ body: str(o.body, 300), title: typeof o.title === 'string' ? o.title.slice(0, 80) : undefined, kind: /** @type {any} */ (o.kind) });
  });
  handle('notice:close', (id) => notices.close(num(id)));
  handle('notice:act', (id, index) => notices.act(num(id), num(index)));
  handle('menu:choose', (id) => menus.choose(num(id)));
  handle('menu:close', () => menus.close());
  handle('notice:size', (height) => notices.resize(typeof height === 'number' && Number.isFinite(height) ? height : 0));
  handle('setup:done', () => {
    store.update({ setupDone: true });
    const st = settingsTab();
    if (st) tabs.close(st.id);
  });

  handle('shields:site', (on) => {
    const tab = activeTab();
    const host = hostOf(tab.wc.getURL());
    if (!host) return;
    const off = new Set(store.settings.shieldsOff);
    if (on) off.delete(host);
    else off.add(host);
    store.update({ shieldsOff: [...off] });
    tab.wc.reload();
    push();
  });

  /** Apply a settings change from the UI or an agent with full control. @param {Record<string, unknown>} changes */
  const applySettings = async (changes) => {
    const before = store.settings;
    const after = store.update(changes ?? {});
    if (after.shieldsLevel !== before.shieldsLevel) await shields.build();
    if (after.customRules !== before.customRules) shields.applyCustomRules();
    if (after.background !== before.background) features.reloadKeiroPages();
    if (after.memorySaver !== before.memorySaver || after.cdpPort !== before.cdpPort) toast('Restart Keiro to apply this');
    if (after.theme !== before.theme || after.accent !== before.accent || after.transparency !== before.transparency) {
      applyTheme();
      for (const tab of tabs.all.values()) if (tab.wc.getURL().startsWith('keiro:')) tab.wc.reload();
    }
    if (after.agentsEnabled !== before.agentsEnabled || after.agentPort !== before.agentPort) {
      await agents.stop();
      if (after.agentsEnabled) await agents.start().catch((e) => console.error('Agent server failed to start:', e));
    }
    if (after.autoUpdate !== before.autoUpdate) updater.setEnabled(after.autoUpdate);
    if (after.keepRunning !== before.keepRunning || after.agentControl !== before.agentControl) syncTray();
    push();
    return after;
  };
  handle('settings:set', applySettings);
  handle('secret:set', (name, value) => {
    if (!SECRET_NAMES.includes(name)) throw new Error('Unknown key');
    store.setSecret(name, str(value, 4000));
    push();
  });

  // ---------- dev tools for localhost pages ----------
  const shotDir = path.join(os.tmpdir(), 'keiro-browser');
  /** Save a PNG for a coding agent to look at; returns its path. @param {Electron.NativeImage} image @param {string} name */
  const saveShot = (image, name) => {
    fs.mkdirSync(shotDir, { recursive: true });
    const file = path.join(shotDir, `${name}-${Date.now()}.png`);
    fs.writeFileSync(file, image.toPNG());
    return file;
  };
  handle('dev:report', () => {
    const tab = activeTab();
    return {
      console: tab.console.filter((c) => c.level === 'error' || c.level === 'warning').slice(-50),
      network: tab.network.filter(isFailed).slice(-50),
    };
  });
  handle('dev:copy', async () => {
    const tab = activeTab();
    const shot = saveShot(await tab.wc.capturePage(), 'page');
    const errors = tab.console.filter((c) => c.level === 'error').slice(-30);
    const failed = tab.network.filter(isFailed).slice(-30);
    clipboard.writeText([
      `Page: ${tab.wc.getURL()}`,
      `Screenshot: ${shot}`,
      '', `Console errors (${errors.length}):`, ...errors.map((c) => `- ${c.text}${c.source ? `  (${c.source})` : ''}`),
      '', `Failed requests (${failed.length}):`, ...failed.map((n) => `- ${n.method} ${n.error || n.status} ${n.url}`),
    ].join('\n'));
    return shot;
  });
  handle('dev:pick', async () => {
    const tab = activeTab();
    tab.wc.focus();
    const picked = await pageCall(tab.wc, 'pick');
    if (!picked) return null;
    const { rect } = picked;
    const shot = rect.width && rect.height ? saveShot(await tab.wc.capturePage(rect), 'element') : '';
    clipboard.writeText([
      `Element on ${tab.wc.getURL()}`,
      `Selector: ${picked.selector}`,
      shot ? `Screenshot: ${shot}` : '',
      picked.text ? `Text: ${picked.text}` : '',
      '', 'Styles:', ...Object.entries(picked.styles).map(([k, v]) => `  ${k}: ${v}`),
      '', 'HTML:', '```html', picked.html, '```',
    ].filter((l) => l !== '').join('\n'));
    return picked.selector;
  });

  // ---------- history, bookmarks, import, profiles ----------
  handle('suggest', (q) => library.suggest(str(q, 500)));
  // The suggestion list hangs over the page, so the UI view goes on top while it is open.
  handle('suggest:open', (open) => win.contentView.addChildView(ui, open ? undefined : 0));
  const toggleBookmark = () => {
    const tab = tabs.active;
    if (!tab) return false;
    const url = tab.wc.getURL();
    const on = library.isBookmarked(url) ? (library.removeBookmark(url), false) : library.addBookmark(url, tab.wc.getTitle());
    push();
    return on;
  };
  handle('bookmark:toggle', toggleBookmark);
  handle('history:clear', () => {
    library.clearHistory();
    void userSession.clearCache();
  });
  handle('import:sources', () => importSources().map(({ id, name }) => ({ id, name })));
  handle('import:run', (id) => {
    const data = readSource(str(id, 20));
    const added = library.import(data);
    return `${data.name}: ${added.bookmarks} bookmarks, ${added.history} pages`;
  });
  // ---------- passwords ----------
  /** @type {Map<number, { url: string, username: string, password: string, kind: 'save' | 'update', at: number }>} */
  const offers = new Map();
  /** First step of two-step logins: the name typed before the password page. @type {Map<number, { origin: string, name: string, at: number }>} */
  const names = new Map();
  /** What the UI may know about an offer: never the password. @param {number} tabId */
  function offerView(tabId) {
    const offer = offers.get(tabId);
    if (!offer || Date.now() - offer.at > OFFER_TTL_MS) return offers.delete(tabId) && null;
    return { host: hostOf(offer.url), username: offer.username, kind: offer.kind };
  }
  /** A message from the login page script, accepted only from the main frame of a user tab. @param {Electron.IpcMainEvent} event */
  const loginTab = (event) => {
    const tab = tabs.all.get(event.sender.id);
    if (!tab || tab.owner !== 'user' || event.sender.session !== userSession || event.senderFrame !== event.sender.mainFrame) return null;
    return tab;
  };
  ipcMain.on('keiro:login-name', (event, name) => {
    const tab = loginTab(event);
    if (tab && typeof name === 'string' && name.length <= 1000) names.set(tab.id, { origin: loginOrigin(event.senderFrame?.url ?? ''), name, at: Date.now() });
  });
  ipcMain.on('keiro:login-sent', (event, data) => {
    const tab = loginTab(event);
    if (!tab || !store.settings.savePasswords || typeof data?.password !== 'string' || typeof data?.username !== 'string') return;
    if (data.password.length > 1000 || data.username.length > 1000) return;
    const url = event.senderFrame?.url ?? '';
    const earlier = names.get(tab.id);
    const username = data.username || (earlier && earlier.origin === loginOrigin(url) && Date.now() - earlier.at < OFFER_TTL_MS ? earlier.name : '');
    const kind = vault.offerFor(url, username, data.password);
    if (kind === 'none') return;
    offers.set(tab.id, { url, username, password: data.password, kind, at: Date.now() });
    push();
  });
  handle('logins:answer', (choice) => {
    const tab = activeTab();
    const offer = offers.get(tab.id);
    offers.delete(tab.id);
    if (offer && choice === 'save') vault.save(offer.url, offer.username, offer.password);
    if (offer && choice === 'never') vault.never(offer.url);
    push();
  });
  /** Fill a saved login into the active tab, only if the tab is still on that login's site. @param {number} id */
  const fillLogin = (id) => {
    const tab = tabs.active;
    if (!tab || tab.owner !== 'user') return;
    const login = vault.reveal(id);
    if (!vault.forPage(tab.wc.getURL()).some((l) => l.id === id)) return;
    tab.wc.focus();
    tab.wc.send('keiro:fill', login);
  };
  handle('logins:menu', (at) => {
    const tab = activeTab();
    const list = tab.owner === 'user' ? vault.forPage(tab.wc.getURL()) : [];
    menus.show([
      ...list.map((l) => ({ label: l.username || '(no username)', icon: 'user', click: () => fillLogin(l.id) })),
      { type: 'separator' },
      { label: 'Manage passwords', icon: 'key', click: () => openSettings('passwords') },
    ], { x: Number(at?.x) || 0, y: Number(at?.y) || 0 });
  });
  handle('logins:fill', (id) => fillLogin(num(id)));
  handle('logins:list', () => ({ available: vault.available, logins: vault.all(), never: vault.neverList() }));
  handle('logins:copy', (id) => {
    const { password } = vault.reveal(num(id));
    clipboard.writeText(password);
    // Don't leave it on the clipboard: clear it unless something else was copied since.
    setTimeout(() => void Promise.resolve(clipboard.readText()).then((now) => now === password && clipboard.clear()), CLIPBOARD_CLEAR_MS);
  });
  handle('logins:remove', (id) => vault.remove(num(id)));
  handle('logins:allow', (origin) => vault.allowAgain(str(origin, 300)));
  handle('logins:import', async () => {
    const picked = await dialog.showOpenDialog({ title: 'Import passwords', filters: [{ name: 'CSV', extensions: ['csv'] }], properties: ['openFile'] });
    const file = picked.filePaths[0];
    if (picked.canceled || !file) return '';
    if (fs.statSync(file).size > 5_000_000) throw new Error('That file is too large.');
    const added = vault.import(parsePasswordCsv(fs.readFileSync(file, 'utf8')));
    return `Imported ${added} passwords. Delete the CSV file now: it has your passwords in plain text.`;
  });

  // ---------- accounts ----------
  const GOOGLE_SIGN_IN = 'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmyaccount.google.com%2F';
  handle('accounts:google', async () => {
    const cookies = await userSession.cookies.get({ domain: 'google.com' });
    return { signedIn: cookies.some((c) => c.name === 'SID' || c.name === '__Secure-3PSID') };
  });
  handle('accounts:google-sign-in', () => tabs.create(GOOGLE_SIGN_IN).id);
  // Google refuses some browsers it doesn't know. Signing in through the installed Chrome/Edge/Brave always works.
  let signingIn = false;
  handle('accounts:google-browsers', () => installedBrowsers().map(({ id, name }) => ({ id, name })));
  handle('accounts:google-sign-in-with', async (id) => {
    const browser = installedBrowsers().find((b) => b.id === id);
    if (!browser) throw new Error('That browser is not installed');
    if (signingIn) throw new Error('A sign-in window is already open');
    signingIn = true;
    try {
      toast(`Sign in to Google in the ${browser.name} window`);
      const cookies = await signInWith(browser);
      let copied = 0;
      for (const c of cookies) {
        try {
          await userSession.cookies.set(toElectronCookie(c));
          copied++;
        } catch {
          // A cookie Electron won't take is skipped; the session cookies are what matter.
        }
      }
      await userSession.cookies.flushStore();
      if (!copied) throw new Error('Google sign-in did not finish');
      for (const tab of tabs.all.values()) if (tab.owner === 'user' && /^https:\/\/([\w-]+\.)*(google\.com|youtube\.com)\//.test(tab.wc.getURL())) tab.wc.reload();
      if (win.isMinimized()) win.restore();
      win.focus();
      toast('Signed in to Google');
      return true;
    } finally {
      signingIn = false;
    }
  });
  handle('accounts:google-sign-out', () => tabs.create('https://accounts.google.com/Logout').id);
  handle('update:install', () => updater.install());
  handle('profiles:list', () => {
    const others = fs.existsSync(PROFILES_DIR) ? fs.readdirSync(PROFILES_DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && PROFILE_NAME.test(d.name)).map((d) => d.name) : [];
    return { current: PROFILE, all: ['Default', ...others.filter((n) => n !== 'Default').sort()] };
  });
  handle('profiles:open', (name) => {
    const profile = str(name, 32).trim();
    if (!PROFILE_NAME.test(profile)) throw new Error('Use letters, numbers, spaces, - or _');
    if (profile === PROFILE) return;
    const dir = profile === 'Default' ? BASE_DIR : path.join(PROFILES_DIR, profile);
    fs.mkdirSync(dir, { recursive: true });
    const env = { ...process.env };
    delete env.KEIRO_DATA_DIR;
    const args = [...(app.isPackaged ? [] : [app.getAppPath()]), ...(profile === 'Default' ? [] : [`--profile=${profile}`])];
    spawn(process.execPath, args, { detached: true, stdio: 'ignore', env }).unref();
  });

  // ---------- connect coding and AI apps ----------
  handle('connect:status', () => connect.status(bridge));
  handle('connect:write', (id) => connect.connect(str(id, 40), bridge));

  handle('agents:pause', (paused) => agents.setPaused(Boolean(paused)));
  handle('agents:answer', (id, allowed) => agents.answer(str(id, 100), Boolean(allowed)));
  handle('copy', (text) => clipboard.writeText(str(text, 10_000)));

  const pageContext = async () => asContext(await readPage(activeTab().wc));
  handle('context:copy', async (all) => {
    const list = all ? [...tabs.all.values()].filter((t) => t.owner === 'user' && /^https?:/.test(t.wc.getURL())) : [activeTab()];
    const parts = await Promise.all(list.map(async (t) => asContext(await readPage(t.wc)).trim()));
    clipboard.writeText(parts.join('\n\n---\n\n'));
    return parts.length;
  });

  handle('lake:collections', () => lake.collections(store.settings.lakeUrl, store.secret('lakeKey')));
  handle('lake:save', async () => {
    const tab = activeTab();
    const page = await readPage(tab.wc, 'article');
    await lake.save(store.settings.lakeUrl, store.secret('lakeKey'), store.settings.lakeKb, page.title, asContext(page));
    return page.title;
  });

  /** @type {AbortController | null} */
  let asking = null;
  handle('ai:ask', async (turns) => {
    asking?.abort();
    const controller = new AbortController();
    asking = controller;
    const cleanTurns = (Array.isArray(turns) ? turns : []).slice(-40).map((t) => ({
      role: t?.role === 'assistant' ? /** @type {const} */ ('assistant') : /** @type {const} */ ('user'),
      content: str(t?.content ?? '', 100_000),
    }));
    const page = /^(https?|file):/.test(activeTab().wc.getURL()) ? await pageContext() : '';
    const key = store.settings.aiProvider === 'anthropic' ? store.secret('anthropicKey') : store.secret('openaiKey');
    try {
      return await ai.ask({
        settings: store.settings, key, page, turns: cleanTurns, signal: controller.signal,
        onText: (piece) => !ui.webContents.isDestroyed() && ui.webContents.send('ai:text', piece),
      });
    } finally {
      if (asking === controller) asking = null;
    }
  });
  handle('ai:stop', () => asking?.abort());

  // ---------- keyboard shortcuts (they work while a page has focus) ----------
  const focusAddress = () => {
    ui.webContents.focus();
    ui.webContents.send('focus-address');
  };
  const togglePanel = (/** @type {string} */ name) => {
    panel = panel === name ? '' : name;
    push();
  };
  const features = registerFeatures({
    win, ui, tabs, store, handle, push, toast, notify: (o) => notices.show(o), menu: (items, at) => menus.show(items, at),
    agentsRunning: () => !agents.paused && agents.connectedAgents().length > 0, stopAgents: () => agents.setPaused(true), togglePanel, focusAddress, reopenClosed, toggleBookmark, openSettings,
    sessions: { user: userSession, private: privateSession, agent: agentSession },
  });
  Object.assign(featurePages, features.pages);
  const run = features.commands;
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Keiro',
        submenu: [
          { label: 'New tab', accelerator: 'CmdOrCtrl+T', click: run['new-tab'] },
          { label: 'New private tab', accelerator: 'CmdOrCtrl+Shift+N', click: run['private-tab'] },
          { label: 'Close tab', accelerator: 'CmdOrCtrl+W', click: run['close-tab'] },
          { label: 'Reopen closed tab', accelerator: 'CmdOrCtrl+Shift+T', click: reopenClosed },
          { label: 'Command palette', accelerator: 'CmdOrCtrl+K', click: run.palette },
          { label: 'Address bar', accelerator: 'CmdOrCtrl+L', click: focusAddress },
          { label: 'Find in page', accelerator: 'CmdOrCtrl+F', click: run.find },
          { label: 'Print', accelerator: 'CmdOrCtrl+P', click: run.print },
          { label: 'Reader mode', accelerator: 'Alt+R', click: run.reader },
          { label: 'Downloads', accelerator: 'CmdOrCtrl+Shift+J', click: run.downloads },
          { label: 'Full screen', accelerator: 'F11', click: run.fullscreen },
          { label: 'Bookmark this page', accelerator: 'CmdOrCtrl+D', click: run.bookmark },
          { label: 'History', accelerator: 'CmdOrCtrl+H', click: run.history },
          { label: 'Bookmarks', accelerator: 'CmdOrCtrl+Shift+O', click: run.bookmarks },
          { label: 'Next tab', accelerator: 'Ctrl+Tab', click: () => tabs.cycle(1) },
          { label: 'Previous tab', accelerator: 'Ctrl+Shift+Tab', click: () => tabs.cycle(-1) },
          { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => tabs.active?.wc.reload() },
          { label: 'Back', accelerator: 'Alt+Left', click: () => tabs.active?.wc.navigationHistory.goBack() },
          { label: 'Forward', accelerator: 'Alt+Right', click: () => tabs.active?.wc.navigationHistory.goForward() },
          { label: 'Ask', accelerator: 'CmdOrCtrl+J', click: run.ask },
          { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: run.settings },
          { label: 'Task manager', accelerator: 'Shift+Escape', click: run['task-manager'] },
          {
            label: 'Copy page as context', accelerator: 'CmdOrCtrl+Shift+C',
            click: async () => {
              try {
                clipboard.writeText(await pageContext());
                toast('Copied page as markdown');
              } catch {
                toast('This page can’t be copied');
              }
            },
          },
          {
            label: 'Save to KeiroLake', accelerator: 'CmdOrCtrl+Shift+S',
            click: async () => {
              try {
                const tab = activeTab();
                const page = await readPage(tab.wc, 'article');
                await lake.save(store.settings.lakeUrl, store.secret('lakeKey'), store.settings.lakeKb, page.title, asContext(page));
                toast('Saved to KeiroLake');
              } catch (error) {
                toast(error instanceof Error ? error.message : 'Could not save', 'error');
              }
            },
          },
          { label: 'Developer tools', accelerator: 'F12', click: run.devtools },
          { label: 'Zoom in', accelerator: 'CmdOrCtrl+=', click: run['zoom-in'] },
          { label: 'Zoom out', accelerator: 'CmdOrCtrl+-', click: run['zoom-out'] },
          { label: 'Actual size', accelerator: 'CmdOrCtrl+0', click: run['zoom-reset'] },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    ]),
  );

  await ui.webContents.loadFile(path.join(SRC, 'ui', 'index.html'));
  const firstUrl = process.argv.slice(app.isPackaged ? 1 : 2).find((a) => /^(https?|keiro):/.test(a));
  const restoring = store.settings.startup === 'restore' ? lastSession.tabs : [];
  restoring.forEach((state, i) => tabs.create(undefined, { restore: state, activate: !firstUrl && i === lastSession.active }));
  if (firstUrl || !restoring.length) tabs.create(firstUrl ?? NEW_TAB);
  if (!store.settings.setupDone) openSettings('setup');

  shields.start([userSession, agentSession, privateSession]).catch((error) => console.error('Shields failed to load filter lists:', error));
  const sleepTimer = setInterval(() => {
    if (store.settings.sleepAfterMin) tabs.sleepIdle(store.settings.sleepAfterMin * 60_000);
  }, 30_000);
  win.on('closed', () => clearInterval(sleepTimer));
  updater.setEnabled(store.settings.autoUpdate);
  if (store.settings.agentsEnabled) agents.start().catch((error) => console.error('Agent server failed to start:', error));

  app.on('second-instance', (_e, argv) => {
    const url = argv.find((a) => /^https?:/.test(a));
    if (url) tabs.create(url);
    // A second "--background" launch (an MCP app starting Keiro again) leaves it as it is.
    if (argv.includes('--background') && !url) return;
    if (background) setBackground(false, 'opened again (second launch)');
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  // Started by an MCP app or with --background: run without showing a window.
  if (process.argv.includes('--background')) setBackground(true, 'started with --background');
  syncTray();
  win.on('closed', () => {
    void agents.stop();
    app.quit();
  });
}

app.on('web-contents-created', (_e, wc) => {
  // Links to other apps (mailto:, etc.) go to the OS; nothing else may open new native windows.
  wc.on('will-navigate', (event, url) => {
    if (/^(mailto|tel):/.test(url)) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });
});

// A slip in one handler must not take the browser down or put a dialog in front of the user: log it and carry on.
// Errors still fail tests (e2e watches the log) and show in the terminal during development.
/** @type {((message: string) => void) | null} */
let reportCrash = null;
process.on('uncaughtException', (error) => {
  console.error('Uncaught error in the main process:', error);
  reportCrash?.('Something went wrong. Keiro kept running.');
});
process.on('unhandledRejection', (error) => console.error('Unhandled rejection in the main process:', error));

app.whenReady().then(start).catch((error) => {
  console.error('Keiro failed to start:', error);
  app.quit();
});
app.on('window-all-closed', () => app.quit());

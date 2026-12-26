// Keiroid: the window, the UI's IPC, keyboard shortcuts. Everything else lives in its own module.
import { execFile, spawn } from 'node:child_process';
import { BaseWindow, Menu, Notification, Tray, WebContentsView, app, clipboard, dialog, ipcMain, nativeTheme, protocol, safeStorage, session, shell, systemPreferences } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { plainHost } from '../shared/home.js';
import { NEW_TAB, fileUrlOf, hostOf, isFile, launchTarget } from '../shared/address.js';
import { Agents } from './agents.js';
import { registerFeatures } from './features.js';
import { Chats } from './chats.js';
import { Flows } from './flows.js';
import { PasswordApp } from './password-app.js';
import { Runners } from './runners.js';
import { MAIN_SPACE, ruleFor } from '../shared/spaces.js';
import { CLAUDE_MODELS } from '../shared/runners.js';
import * as lake from './lake.js';
import * as pages from './pages.js';
import * as connect from './connect.js';
import { PROGRAM, installBridge } from './bridge.js';
import { readSource, sources as importSources } from './import.js';
import { Library } from './library.js';
import { Undo } from './undo.js';
import { Menus } from './menus.js';
import { Overlay } from './overlay.js';
import { FULL_NAME, REPO } from '../shared/brand.js';
import { timelineMarkdown } from '../shared/timeline.js';
import { Notices } from './notices.js';
import { installedBrowsers, signInWith, toElectronCookie } from './google-signin.js';
import { APP_NAME, profilesRoot } from './identity.js';
import { requestWipe, wipeIfRequested, wipeTargets } from './wipe.js';
import { chromiumUserAgent, isGoogleAccounts, siteOf } from '../shared/privacy.js';
import { asContext, pageCall, readPage } from './reader.js';
import { MAX_CLOSED, cleanTab, isBlank, loadSession, saveSession } from './session.js';
import { SECRET_NAMES } from '../shared/settings.js';
import { PANEL, clampPanel } from '../shared/panel.js';
import { DETAILS } from '../shared/hands-off.js';
import { answeredOutside } from '../shared/notices.js';
import { Shields } from './shields.js';
import { SmallWindow } from './small-window.js';
import { SitePermissions } from './site-permissions.js';
import { cpuLoad } from '../shared/computer.js';
import { HEAVY_MB } from '../shared/sleep.js';
import { KINDS, KIND_NAMES, inUse, kindsOf, siteOrigin, wantsText } from '../shared/permissions.js';
import { Store } from './store.js';
import { NO_USE, Tabs, isFailed } from './tabs.js';
import { Updater } from './updater.js';
import { Accounts } from './accounts.js';
import { googleSignedIn } from './signins.js';
import { Vault, loginOrigin, parsePasswordCsv } from './vault.js';
import { FALLBACK_ID, engineById } from '../shared/engines.js';
import { TEXT_ZOOM, resolveTheme } from '../shared/themes.js';
import { answerOf, playwright, sayStep } from '../shared/flows.js';
import { summarize } from '../shared/stats.js';
import { GUARD_FILE } from './secrets.js';
import { chromiumSwitches } from '../shared/switches.js';
import { EXTRA_SHORTCUTS, tabForNumber } from '../shared/shortcuts.js';
import { PAGE_SCROLLBAR_CSS, wantsPageScrollbar } from '../shared/scrollbar.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(here, '..');
/** Every page has these; camera, microphone, location and notifications are asked for (SitePermissions); the rest is refused. */
const ALLOWED_PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']);
const STATE_THROTTLE_MS = 50;
/** Settings that change how the new tab looks: its pages reload. */
const HOME_KEYS = /** @type {const} */ (['bgColors', 'bgAngle', 'widgets', 'shortcuts', 'hiddenSites', 'topSites', 'showShortcuts', 'showSearch', 'shortcutCount', 'shortcutSize']);
/** Settings that change colours, fonts or corners everywhere. */
const LOOK_KEYS = /** @type {const} */ (['theme', 'accent', 'textSize', 'fontStyle', 'fontCustom', 'corners']);
const SESSION_SAVE_MS = 1000;
const USER_SWITCH_WINS_MS = 2000;
/** The tab strip's height (`--strip-h` in ui.css); the window buttons drawn by the OS match it. */
const TITLE_BAR_HEIGHT = 40;
/** From a dragged point to the panel's side: half its grip and its margin (`#panel` in ui.css). */
const PANEL_INSET = 8;

app.setName(APP_NAME);
/** The id the installer gives the Start menu shortcut: Windows groups the taskbar and names notifications by it. Runs from source get their own. */
const APP_ID = app.isPackaged ? 'cloud.keirolabs.browser' : 'cloud.keirolabs.browser.dev';
/** Fixed for good, so a click on a notification from an earlier run still finds Keiroid (build/installer.nsh removes it). */
const TOAST_ID = app.isPackaged ? '{6F0D7C52-3B0E-4C57-9E53-2A6B1C1F8E41}' : '{B2A4E9D7-58C1-4F0B-8D36-7E90C4A5D213}';
if (process.platform === 'win32') {
  app.setAppUserModelId(APP_ID);
  app.setToastActivatorCLSID(TOAST_ID);
}
/** The KeiroLabs logo. Windows picks the sharpest size out of the .ico; elsewhere one large image. */
const APP_ICON = path.join(SRC, 'ui', 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
// Profiles are separate folders, each run by its own browser process. KEIRO_DATA_DIR picks one folder directly;
// KEIRO_PROFILES_ROOT moves all of them (tests use both, so they never touch real profiles).
const BASE_DIR = process.env.KEIRO_PROFILES_ROOT || profilesRoot(app.getPath('appData'));
const PROFILES_DIR = path.join(BASE_DIR, 'Profiles');
const PROFILE_NAME = /^[\w -]{1,32}$/;
/** Below this share of free memory, idle tabs sleep after LOW_MEMORY_IDLE_MS. */
const LOW_MEMORY_SHARE = 0.15;
const LOW_MEMORY_IDLE_MS = 60_000;
const profileArg = process.argv.find((a) => a.startsWith('--profile='))?.slice('--profile='.length) ?? '';
const PROFILE = PROFILE_NAME.test(profileArg) ? profileArg : 'Default';
app.setPath('userData', process.env.KEIRO_DATA_DIR || (PROFILE === 'Default' ? BASE_DIR : path.join(PROFILES_DIR, PROFILE)));
protocol.registerSchemesAsPrivileged([{ scheme: 'keiroid', privileges: { standard: true, secure: true } }]);

/** False in a second launch: it hands its arguments to the running Keiroid (second-instance) and quits without starting. */
const firstInstance = app.requestSingleInstanceLock();
if (!firstInstance) app.quit();

// Links and files the OS hands over: on macOS through events (they can come before the window exists), elsewhere as
// launch arguments. Kept until the tabs are ready.
/** @type {string[]} */
const osOpened = [];
let openFromOs = (/** @type {string} */ url) => void osOpened.push(url);
app.on('open-url', (e, url) => {
  e.preventDefault();
  if (/^https?:\/\//i.test(url)) openFromOs(url);
});
app.on('open-file', (e, file) => {
  e.preventDefault();
  const target = launchTarget([file], fs.existsSync);
  if (target) openFromOs(target);
});

// "Delete all my data" left a marker and restarted: delete before anything opens the folder.
if (firstInstance) {
  const testDir = process.env.KEIRO_DATA_DIR || process.env.KEIRO_PROFILES_ROOT || '';
  wipeIfRequested(app.getPath('userData'), wipeTargets({ appData: app.getPath('appData'), baseDir: BASE_DIR, testDir }));
}
const store = new Store(app.getPath('userData'));
for (const [name, value] of chromiumSwitches(store.settings)) app.commandLine.appendSwitch(name, value);
const library = new Library(path.join(app.getPath('userData'), 'library.sqlite'));
const vault = new Vault(library.db, {
  encrypt: (text) => safeStorage.encryptString(text),
  decrypt: (data) => safeStorage.decryptString(data),
  available: () => safeStorage.isEncryptionAvailable(),
});
const passwordApp = new PasswordApp({ which: () => store.settings.passwordApp, session: () => store.secret('bitwardenSession') });
const accounts = new Accounts(library.db, vault, () => store.details(), passwordApp);
const sitePermissions = new SitePermissions({ rules: () => store.settings.sitePermissions, save: (rules) => store.update({ sitePermissions: rules }) });
/** The tab a page belongs to; set once there are tabs. @type {(wc: Electron.WebContents) => import('./tabs.js').Tab | undefined} */
let tabOf = () => undefined;
const PERMISSION_PRELOAD = path.join(SRC, 'preload', 'permission-preload.cjs');
const LOGIN_PRELOAD = path.join(SRC, 'preload', 'login-preload.cjs');
const OFFER_TTL_MS = 10 * 60_000;
const CLIPBOARD_CLEAR_MS = 30_000;
app.on('will-quit', () => library.close());
// How MCP apps start the stdio bridge: the native program, or without it a script. Installed builds have no Node, so the
// browser exe runs that as Node.
const bridgeScript = path.join(SRC, '..', 'bin', 'keiroid-mcp.js');
/** @type {import('./connect.js').Bridge} */
const scriptBridge = app.isPackaged
  ? { command: process.execPath, args: [bridgeScript], env: { ELECTRON_RUN_AS_NODE: '1' } }
  : { command: 'node', args: [bridgeScript], env: {} };
const bridge = (app.isPackaged && firstInstance && installBridge({
  source: path.join(process.resourcesPath, 'bridge', PROGRAM), dataDir: process.env.KEIRO_DATA_DIR || BASE_DIR,
  browser: process.env.APPIMAGE || process.execPath, // an AppImage's own exe has a new path on every start
})) || scriptBridge;
// A browser on its own profile needs a bridge that finds that profile.
if (process.env.KEIRO_DATA_DIR) bridge.env.KEIRO_DATA_DIR = process.env.KEIRO_DATA_DIR;

/**
 * @param {Electron.Session} s
 * @param {'user' | 'private' | 'agent'} kind  Only the user's session sees history and bookmarks on keiroid:// pages; agents never see reader articles.
 */
function prepareSession(s, kind) {
  const own = kind === 'user';
  // Sites treat the default Electron user agent as an unknown browser; present as the Chromium it is.
  s.setUserAgent(chromiumUserAgent(s.getUserAgent()));
  const isPrivate = kind === 'private';
  s.setPermissionRequestHandler(async (wc, permission, callback, details) => {
    if (ALLOWED_PERMISSIONS.has(permission)) return callback(true);
    const kinds = kind === 'agent' ? null : kindsOf(permission, 'mediaTypes' in details ? details.mediaTypes : undefined);
    if (!kinds) return callback(false);
    const url = wc.getURL();
    // A frame may use the camera, microphone or location only if the page around it passes that on, so the question is
    // about the page. Notifications can't be passed on.
    if (permission === 'notifications' && siteOrigin(details.requestingUrl) !== siteOrigin(url)) return callback(false);
    if (!details.isMainFrame && !(await passedOn(wc, details.requestingUrl, kinds))) return callback(false);
    const tab = tabOf(wc);
    if (!tab) return callback(sitePermissions.state(url, kinds, isPrivate) === 'allow'); // a popup window has nowhere to ask
    sitePermissions.request({ tabId: tab.id, url, kinds, isPrivate }, (allowed) => void grant(tab, kinds, allowed, !details.isMainFrame).then(callback));
  });
  s.setPermissionCheckHandler((wc, permission, origin, details) => {
    if (ALLOWED_PERMISSIONS.has(permission)) return true;
    const kinds = kind === 'agent' ? null : kindsOf(permission, details.mediaType ? [details.mediaType] : undefined);
    if (!kinds || (permission === 'notifications' && details.embeddingOrigin && siteOrigin(details.embeddingOrigin) !== siteOrigin(origin))) return false;
    return sitePermissions.state(wc?.getURL() || origin, kinds, isPrivate, wc ? tabOf(wc)?.id : undefined) === 'allow';
  });
  s.protocol.handle('keiroid', (request) => pages.handle(request, { keiroKey: () => store.secret('keiroKey'), keiroZdr: () => store.settings.keiroZdr, backgroundCustom: () => ({ colors: store.settings.bgColors, angle: store.settings.bgAngle }), keiroKind: () => store.settings.keiroSearch, theme: currentTheme, blocked: () => blockedTotal(), search: searchOptions, ...shieldPages, background: featurePages.background, backgroundTune: featurePages.backgroundTune, ...(kind !== 'agent' ? { article: featurePages.article } : {}), ...(own ? { backgroundImage: featurePages.backgroundImage, library, agentsCleared: (which) => featurePages.agentsCleared?.(which), home: () => store.settings, system: () => featurePages.system?.() ?? { memoryMB: 0, cpu: 0, tabs: 0, asleep: 0 }, working: () => featurePages.working?.() ?? { agents: [], tabs: 0, recent: [] }, removeTile: (/** @type {string} */ url) => featurePages.removeTile?.(url), clearData: async (/** @type {number} */ _since, /** @type {{ cookies: boolean, cache: boolean }} */ what) => {
    // Chromium clears cookies and cache for all time only; the history page labels them that way.
    await clearUserProfiles(what);
  } } : {}) }));
  return s;
}

/** @param {Electron.Session} s @param {{ cookies?: boolean, cache?: boolean }} what */
async function clearProfile(s, what) {
  if (what.cookies) await s.clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers', 'cachestorage', 'filesystem', 'shadercache'] });
  if (what.cache) await s.clearCache();
}
/** Set by start(): clears every one of the user's profiles. @type {(what: { cookies?: boolean, cache?: boolean }) => Promise<void>} */
let clearUserProfiles = async () => {};

/**
 * Whether the page lets the frame at this address use these. Chromium refuses the others too, but only after the
 * question: an ad could make every page ask. @param {Electron.WebContents} wc @param {string} url @param {import('../shared/permissions.js').Kind[]} kinds
 */
async function passedOn(wc, url, kinds) {
  const features = kinds.map((k) => (k === 'location' ? 'geolocation' : k));
  const allows = `${JSON.stringify(features)}.every((f) => document.featurePolicy.allowsFeature(f))`;
  const frames = wc.mainFrame.framesInSubtree.filter((f) => f !== wc.mainFrame && f.url === url);
  const answers = await Promise.all(frames.map((f) => f.executeJavaScript(allows).catch(() => false)));
  return answers.includes(true) && !wc.isDestroyed();
}

/** An allowed request, once the system agrees too: a Mac asks for each app. @param {import('./tabs.js').Tab} tab @param {import('../shared/permissions.js').Kind[]} kinds @param {boolean} allowed @param {boolean} inFrame  A frame asked, not the page itself. */
async function grant(tab, kinds, allowed, inFrame) {
  const media = kinds.filter((k) => k === 'camera' || k === 'microphone');
  if (!allowed) return false;
  if (process.platform === 'darwin') for (const k of media) if (!(await systemPreferences.askForMediaAccess(k))) return false;
  if (inFrame) tab.use.frames.push(...kinds);
  else if (media.length) {
    tab.use.given.push(...media);
    tab.use.fresh = true;
  }
  usingNow(tab);
  return true;
}

/** Set once the window exists: redraws the toolbar. */
let useChanged = () => {};

/** Work out again what a tab is using. @param {import('./tabs.js').Tab} tab */
function usingNow(tab) {
  tab.using = inUse({ ...tab.use, locationAllowed: sitePermissions.state(tab.wc.getURL(), ['location'], tab.private, tab.id) === 'allow' });
  tab.capturing = tab.using.some((k) => k !== 'location');
  useChanged();
}

/** Default engine for typed searches. Keiroid needs a KeiroLabs key, so without one searches go to the fallback. */
function searchOptions() {
  const { searchEngine, customEngines } = store.settings;
  const needsKey = Boolean(engineById(searchEngine, customEngines)?.needsKey);
  return { engine: needsKey && !store.secret('keiroKey') ? FALLBACK_ID : searchEngine, custom: customEngines };
}

/** Set once shields exist; the new tab page shows it. */
let blockedTotal = () => 0;
/** Shields hooks for keiroid:// pages (today's counts, the https fallback page); set once shields exist. @type {Partial<import('./pages.js').PageContext>} */
const shieldPages = {};
/** Feature hooks for keiroid:// pages (reader articles, the new tab background); set once features exist. @type {Partial<import('./pages.js').PageContext>} */
const featurePages = {};

/** The theme in effect: dark or light, `system` following the OS. */
function currentTheme() {
  return resolveTheme(store.settings, nativeTheme.shouldUseDarkColors);
}

async function start() {
  const userSession = prepareSession(session.fromPartition('persist:main'), 'user');
  // The password manager's page script runs in the user's own tabs only, never in agent tabs.
  userSession.registerPreloadScript({ type: 'frame', filePath: LOGIN_PRELOAD });
  /** The user's profiles: their main one, and one for each space with its own sign-ins. @type {Map<string, Electron.Session>} */
  const userSessions = new Map([[MAIN_SPACE, userSession]]);
  const isUserSession = (/** @type {Electron.Session} */ s) => [...userSessions.values()].includes(s);
  const agentSession = prepareSession(session.fromPartition('persist:agent'), 'agent');
  // Remembers which fields are secret, wherever an agent may work.
  for (const s of [userSession, agentSession]) s.registerPreloadScript({ type: 'frame', filePath: GUARD_FILE });
  // Private tabs: an in-memory profile (no "persist:"), no password capture, nothing kept.
  const privateSession = prepareSession(session.fromPartition('keiro-private'), 'private');
  for (const s of [userSession, privateSession]) s.registerPreloadScript({ type: 'frame', filePath: PERMISSION_PRELOAD });

  const win = new BaseWindow({
    width: 1320,
    height: 860,
    minWidth: 360,
    minHeight: 360,
    title: PROFILE === 'Default' ? APP_NAME : `${APP_NAME} - ${PROFILE}`,
    backgroundColor: currentTheme().vars.bg,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: currentTheme().vars.strip, symbolColor: currentTheme().vars.fg, height: TITLE_BAR_HEIGHT },
    icon: APP_ICON,
  });
  // The taskbar button, and what pinning it keeps: our icon and name, whatever program file is running.
  if (process.platform === 'win32') win.setAppDetails({ appId: APP_ID, appIconPath: app.isPackaged ? process.execPath : APP_ICON, appIconIndex: 0, relaunchDisplayName: APP_NAME, relaunchCommand: app.isPackaged ? `"${process.execPath}"` : `"${process.execPath}" "${app.getAppPath()}"` });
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
    win.setBackgroundColor(theme.vars.bg);
    if (process.platform !== 'darwin') win.setTitleBarOverlay({ color: theme.vars.strip, symbolColor: theme.vars.fg, height: TITLE_BAR_HEIGHT });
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
  tabs.spaces = () => store.settings.spaces;
  tabs.sessionFor = (id) => {
    const known = userSessions.get(id);
    if (known || !store.settings.spaces.some((s) => s.id === id && s.own)) return known ?? userSession;
    const s = prepareSession(session.fromPartition(`persist:space-${id}`), 'user');
    for (const filePath of [LOGIN_PRELOAD, GUARD_FILE, PERMISSION_PRELOAD]) s.registerPreloadScript({ type: 'frame', filePath });
    userSessions.set(id, s);
    tabs.watchNetwork(s);
    features.downloads.attach(s, 'user');
    shields.add(s);
    return s;
  };
  clearUserProfiles = async (what) => {
    for (const { id } of store.settings.spaces) tabs.sessionFor(id);
    await Promise.all([...userSessions.values()].map((s) => clearProfile(s, what)));
  };
  tabOf = (wc) => [...tabs.all.values()].find((t) => t.wc === wc);
  tabs.peekPinned = () => store.settings.peekPinned;
  tabs.notifies = (tab) => sitePermissions.state(tab.wc.getURL(), ['notifications'], tab.private, tab.id) === 'allow';
  ipcMain.on('keiroid:permission', (event, name) => {
    const kinds = kindsOf(name) ?? KINDS.filter((k) => k === name);
    const known = kinds.length && (isUserSession(event.sender.session) || event.sender.session === privateSession);
    const state = known ? sitePermissions.state(event.sender.getURL(), kinds, event.sender.session === privateSession, tabOf(event.sender)?.id) : 'block';
    event.returnValue = { allow: 'granted', block: 'denied', ask: 'prompt' }[state];
  });
  ipcMain.on('keiroid:using', (event, kinds) => {
    const tab = tabOf(event.sender);
    if (!tab || event.senderFrame !== event.sender.mainFrame || !Array.isArray(kinds)) return;
    tab.use.fresh = false;
    tab.use.said = KINDS.filter((k) => kinds.includes(k));
    usingNow(tab);
  });
  tabs.popupBackground = () => currentTheme().vars.bg;
  // Notices and menus share one transparent view above the tabs (one renderer process for both).
  const overlay = new Overlay(win, { page: path.join(SRC, 'ui', 'overlay.html'), preload: path.join(SRC, 'preload', 'ui-preload.cjs') });
  win.on('resize', () => overlay.layout());
  // Every message to the user goes through here: a corner stack above the tabs, and a system notification when
  // the window isn't in view (hidden for agents, minimised, or another app in front).
  const notices = new Notices(win, overlay, {
    appName: APP_NAME,
    icon: path.join(SRC, 'ui', 'assets', 'icon.png'),
    inView: () => !background && win.isVisible() && !win.isMinimized() && win.isFocused(),
    setting: () => store.settings.systemNotifications,
    bringBack: () => showWindow(),
    theme: () => currentTheme().vars,
    // A test run's notifications would outlive it, and clicking one would start Keiroid on the real data. test/notify-e2e.mjs catches them itself.
    system: process.env.KEIRO_SYSTEM_NOTIFICATIONS === '1' || (!process.env.KEIRO_DATA_DIR && !process.env.KEIRO_PROFILES_ROOT),
  });
  // Menus are drawn by Keiroid too (the tray menu stays native).
  const menus = new Menus(win, overlay, {
    theme: () => currentTheme().vars,
    focusUi: () => { if (!ui.webContents.isDestroyed()) ui.webContents.focus(); },
  });
  tabs.showMenu = (items, at, options) => menus.show(items, at, options);
  // DevTools and Inspect dock beside the page. Settings has a trusted preload, so it's inspectable only from a checkout.
  tabs.inspect = (tab, at) => {
    if (tab.internal && app.isPackaged) return notices.show({ body: 'Settings can’t be inspected' });
    tabs.openDevTools(tab, at);
  };
  tabs.on('change', () => overlay.raise());
  /** @param {string} message @param {import('../shared/notices.js').NoticeKind} [kind] */
  const toast = (message, kind = 'info') => notices.show({ body: message, kind });
  reportCrash = (message) => notices.show({ body: message, kind: 'error', key: 'crash' });
  // Settings open as a tab (keiroid://settings): a local page with the UI bridge, never a web page.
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
      void wc.loadURL(`keiroid://insecure?url=${encodeURIComponent(url.replace(/^https:/, 'http:'))}`).catch(() => {});
    });
    wc.on('did-navigate', (_ev, url) => shields.upgraded.delete(url));
  });
  ipcMain.on('keiroid:google-compat', (event) => {
    event.returnValue = store.settings.googleSignIn && isGoogleAccounts(event.sender.getURL() || '');
  });
  // ---------- running without a window (background mode) ----------
  // The window is hidden (off the taskbar, no focus). A hidden window draws no frames, which keeps CPU near zero, and
  // agents still read, click and type through the DevTools protocol. Screenshots briefly show the window transparent
  // (Tabs.beginCapture) so a frame is drawn, then hide it again.
  let background = false;
  let quitting = false;
  /** @type {Electron.Tray | null} */
  let tray = null;
  const syncTray = () => {
    const want = background || keepsRunning();
    if (want && !tray) {
      tray = new Tray(APP_ICON);
      tray.setToolTip('Keiroid');
      tray.on('click', () => setBackground(false, 'tray click'));
    }
    if (!want && tray) {
      tray.destroy();
      tray = null;
    }
    tray?.setContextMenu(Menu.buildFromTemplate([
      { label: background ? 'Show Keiroid' : 'Hide Keiroid', click: () => setBackground(!background, 'tray menu') },
      { label: agents.paused ? 'Resume agents' : 'Pause agents', click: () => agents.setPaused(!agents.paused) },
      { type: 'separator' },
      { label: 'Quit', click: () => { quitting = true; app.quit(); } },
    ]));
  };
  /** @param {boolean} on @param {string} why  Logged, so a window that comes back on its own can be traced. */
  const setBackground = (on, why) => {
    if (on !== background) console.log(`Window ${on ? 'hidden' : 'shown'}: ${why}`);
    background = on;
    // Invisible window: agent tabs stop painting shortly after each tool call (they were burning CPU compositing).
    tabs.backgroundMode = on;
    tabs.setUnseen(on || win.isMinimized());
    tabs.layout(false);
    tabs.schedulePaintIdle();
    if (on) {
      win.hide();
    } else {
      // Back from hidden: undo what a capture left on the window, then show it normally.
      tabs.captureDepth = 0;
      win.setOpacity(1);
      win.setIgnoreMouseEvents(false);
      win.setSkipTaskbar(false);
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
    syncTray();
    push();
  };
  win.on('minimize', () => tabs.setUnseen(true));
  for (const event of /** @type {const} */ (['restore', 'show', 'focus'])) win.on(/** @type {any} */ (event), () => { if (!background) tabs.setUnseen(false); });
  const showWindow = () => {
    if (background) setBackground(false, 'showWindow');
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };
  // A notification left in Windows' list from before: its own click handler is gone, so just show the window. Its buttons answer without it.
  if (process.platform === 'win32') Notification.handleActivation(({ type }) => { if (type !== 'action') showWindow(); });
  // Autonomous mode, or "keep running": closing the window hides it, and agents keep the browser.
  const keepsRunning = () => store.settings.keepRunning || store.settings.agentControl === 'auto' || Boolean(agents.flows?.scheduled);
  let toldHidden = false;
  app.on('before-quit', () => (quitting = true));
  win.on('close', (e) => {
    if (quitting || !keepsRunning()) return;
    e.preventDefault();
    setBackground(true, 'window closed');
    if (!toldHidden) {
      toldHidden = true;
      notices.show({ title: 'Still running', body: 'Agents can keep using Keiroid. Quit from the tray icon.', system: true });
    }
  });

  const agents = new Agents({
    tabs, store, accounts, shields, dir: app.getPath('userData'),
    downloadsDir: () => process.env.KEIRO_DOWNLOADS_DIR || app.getPath('downloads'), privateDirs: [BASE_DIR],
    control: {
      status: () => ({
        app: 'Keiroid', version: app.getVersion(), profile: PROFILE, window: background ? 'hidden' : win.isMinimized() ? 'minimized' : 'shown',
        control: store.settings.agentControl, activeTab: tabs.activeId,
        tabs: { user: [...tabs.all.values()].filter((t) => t.owner === 'user').length, agent: [...tabs.all.values()].filter((t) => t.owner === 'agent').length },
        memoryMB: stats.memory, cpu: stats.cpu,
      }),
      setVisible: (visible) => setBackground(!visible, 'agent browser tool'),
      resolved: (id) => {
        notices.closeKey(`attention:${id}`);
        small.close(id);
        win.flashFrame(false);
      },
      always: (id) => alwaysAllow(id),
      knows: (site) => library.knows(site, (url) => siteOf(url, true)),
      attention: (tabId, message, id, title, answers, asks) => {
        const out = background || win.isMinimized();
        const away = out || !win.isFocused();
        const page = tabs.get(tabId);
        // A question is answered on the notification, or in the bar of whatever tab is open. Something only a person can do in the page brings the page up:
        // in the browser, or in a window of its own while the browser is out of the way.
        if (!answers && out && page && page.id !== tabs.activeId) small.open(page, id);
        else if (!answers) tabs.activate(tabId);
        // The bar under the toolbar says it in the window; the system notification says it everywhere else.
        notices.show({ kind: 'attention', title: title ?? 'An agent needs you', body: message, key: `attention:${id}`, sticky: true, quiet: true,
          ...(answers === 'code' ? { reply: { hint: asks ?? 'Code', run: (text) => agents.answer(id, true, text) } } : {}),
          answers: answers === 'code' ? [{ label: 'Can’t', run: () => agents.answer(id, false) }] : answers ? [
            { label: 'Allow', run: () => agents.answer(id, true) },
            ...(answers === 'always' ? [{ label: 'Always', run: () => void alwaysAllow(id) }] : []),
            { label: 'Deny', run: () => agents.answer(id, false) },
          ] : [],
          actions: [{ label: 'Show', run: () => {
            if (small.id === id && small.focus()) return;
            showWindow();
            // Windows can report a toast click as the user switches tabs; a switch just made wins.
            if (Date.now() - tabs.switchedAt > USER_SWITCH_WINS_MS) tabs.activate(tabId);
          } }] });
        if (!away) return;
        // Linux notifications have no box to type in.
        const onNotice = answers && !(answers === 'code' && process.platform === 'linux');
        if (small.id === id) return;
        if (!(onNotice && answeredOutside({ system: notices.canNotify, setting: store.settings.systemNotifications }))) {
          if (background) setBackground(false, 'attention: Show');
          if (win.isMinimized()) win.restore();
        }
        win.flashFrame(true);
        win.once('focus', () => win.flashFrame(false));
      },
      setSettings: (changes) => {
        void changeSettings(changes);
        return store.settings;
      },
      setBackgroundImage: (file) => features.setBackgroundImage(file),
      stats: () => {
        stats = measure();
        return stats;
      },
      computer,
      load: () => {
        // Agents can make many calls a second; one look at a time is enough.
        if (Date.now() - loadAt > LOAD_MS) {
          loadAt = Date.now();
          stats = measure();
        }
        return { mb: stats.memory, cpu: stats.cpu };
      },
      history: (query) => library.suggest(query, 30).map((r) => ({ title: r.title, url: r.url })),
      deleteHistory: (/** @type {{ urls?: string[], host?: string, range?: string }} */ del) => {
        if (del.urls?.length) return library.deleteUrls(del.urls);
        if (del.host) return library.deleteWhere({ host: del.host.trim().toLowerCase() });
        if (del.range) return library.deleteWhere({ from: del.range === 'all' ? 1 : pages.rangeBounds(del.range).from });
        return 0;
      },
      downloads: () => features.downloads.list().filter((d) => !d.private).map((d) => ({ name: d.name, url: d.url, state: d.state, file: d.file, agent: d.agent })),
    },
  });
  const small = new SmallWindow(tabs, {
    page: path.join(SRC, 'ui', 'small.html'), preload: path.join(SRC, 'preload', 'ui-preload.cjs'), icon: path.join(SRC, 'ui', 'assets', 'icon.png'),
    theme: currentTheme, request: (id) => agents.state().pending.find((p) => p.id === id),
  });
  agents.on('change', () => small.send());
  // Links from other apps, when Settings or a rule for their site says so.
  const little = new SmallWindow(tabs, {
    page: path.join(SRC, 'ui', 'small.html'), preload: path.join(SRC, 'preload', 'ui-preload.cjs'), icon: path.join(SRC, 'ui', 'assets', 'icon.png'), links: true,
    theme: currentTheme, request: () => {
      const tab = [...little.pages.values()].pop();
      const { spaces } = store.settings;
      return tab && { link: true, title: tab.wc.getTitle() || hostOf(tab.wc.getURL()), display: hostOf(tab.wc.getURL()), space: spaces.length > 1 ? spaces.find((s) => s.id === tab.space)?.name : '' };
    },
  });
  /** A link another app opened: in the space its site has, in the small window, or in a tab here. @param {string} url */
  const openOutside = (url) => {
    const { linkRules, outsideLinks } = store.settings;
    const to = ruleFor(url, linkRules) || (/^https?:/.test(url) && outsideLinks === 'little' ? 'little' : '');
    if (to === 'little') return little.open(tabs.create(url, { activate: false }), 'link');
    tabs.create(url, to ? { space: to } : {});
    showWindow();
  };
  const flows = new Flows({ db: library.db, agents, tabs, memoryOf: (ids) => measure().processes.filter((p) => p.tabs.some((t) => ids.includes(t))).reduce((sum, p) => sum + p.memory, 0) });
  agents.flows = flows;
  const updater = new Updater();
  let panel = '';
  /** The panel's width while its edge is dragged; saved when let go. @type {number | null} */
  let panelDrag = null;
  // Memory and CPU, sampled every 5 s while the toolbar shows them or the task manager is open.
  let stats = summarize([], []);
  /** Every process, with tab titles for page processes and plain names for Keiroid's own. */
  function measure() {
    const awake = [...tabs.all.values()].filter((t) => !t.sleeping && !t.wc.isDestroyed());
    return summarize(app.getAppMetrics(), awake.map((t) => ({ id: t.id, title: t.internal ? 'Settings' : t.wc.getTitle(), pid: t.wc.getOSProcessId() })),
      { [ui.webContents.getOSProcessId()]: 'Toolbar and tabs' });
  }
  const LOAD_MS = 1000;
  let loadAt = 0;
  let cpusBefore = os.cpus();
  /** Everything running on this computer, not only Keiroid; the processor since the last look. @returns {import('../shared/computer.js').Computer} */
  function computer() {
    const cpus = os.cpus();
    const cpu = cpuLoad(cpusBefore, cpus);
    cpusBefore = cpus;
    const mb = (/** @type {number} */ bytes) => Math.round(bytes / 1024 / 1024);
    return { cpu, cores: cpus.length, memoryMB: mb(os.totalmem() - os.freemem()), totalMB: mb(os.totalmem()) };
  }
  /** @type {import('../shared/computer.js').Computer | null} */
  let pc = null;
  const STATS_MS = 5000;
  const sampleStats = () => {
    if (!store.settings.toolbar.includes('stats') && panel !== 'stats') return;
    if (background || win.isMinimized() || !win.isVisible()) return;
    stats = measure();
    if (panel === 'stats') pc = computer();
    push();
  };
  const statsTimer = setInterval(sampleStats, STATS_MS);
  win.on('closed', () => clearInterval(statsTimer));

  // ---------- state to the UI ----------
  // Sleeping tabs (restored, not loaded yet) have no favicon of their own: show the one saved for their site.
  // Looked up once per host, not on every state update; a newly saved icon replaces it.
  /** @type {Map<string, string>} */
  const savedIcons = new Map();
  const withSavedIcon = (/** @type {ReturnType<typeof tabs.snapshot>[number]} */ t) => {
    if (t.favicon || t.owner !== 'user' || t.private || !/^https?:/.test(t.url)) return t;
    let host = '';
    try { host = new URL(t.url).host; } catch { return t; }
    if (!savedIcons.has(host)) savedIcons.set(host, library.icon(host) || '');
    const favicon = savedIcons.get(host);
    return favicon ? { ...t, favicon } : t;
  };
  let timer = /** @type {NodeJS.Timeout | null} */ (null);
  const push = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (ui.webContents.isDestroyed()) return;
      if (notices.list.length) notices.send();
      const active = tabs.active;
      const snapshot = {
        tabs: tabs.snapshot().map(withSavedIcon),
        groups: [...tabs.groups.values()],
        space: tabs.space,
        split: tabs.split && tabs.splitShown() ? { ...tabs.split } : null,
        dividers: tabs.dividers(),
        activeId: tabs.activeId,
        panel,
        panelWidth: panelDrag ?? store.settings[panel === 'ask' ? 'askWidth' : 'panelWidth'],
        shields: { ...shields.stateFor(active?.id ?? -1, active?.wc.getURL() ?? ''), level: store.settings.shieldsLevel },
        agents: agents.state(panel === 'agents'),
        flows: { rev: flows.rev, running: [...flows.active.keys()] },
        settings: store.settings,
        secrets: store.secretsSet(),
        platform: process.platform,
        bridge,
        theme: currentTheme(),
        bookmarked: active ? library.isBookmarked(active.wc.getURL()) : false,
        logins: active?.owner === 'user' ? vault.forPage(active.wc.getURL()).length || Number(Boolean(store.settings.passwordApp) && /^https:/.test(active.wc.getURL())) : 0,
        permission: active ? { question: sitePermissions.question(active.id), decided: sitePermissions.decided(active.wc.getURL(), active.private, active.id), using: active.using } : null,
        // Another tab with the camera on shows too.
        using: [...tabs.all.values()].filter((t) => t !== active && t.using.length).map((t) => ({ host: t.private ? '' : hostOf(t.wc.getURL()), kinds: t.using })),
        loginOffer: active ? offerView(active.id) : null,
        profile: PROFILE,
        version: app.getVersion(),
        update: updater.ready,
        updating: updater.downloading ? { version: updater.downloading, percent: updater.percent } : null,
        downloads: { active: features.downloads.active, count: features.downloads.entries.length },
        fullscreen: tabs.fullscreenId !== null,
        background,
        framed: process.platform !== 'darwin' && !win.isMaximized() && !win.isFullScreen(),
        stats: { memory: stats.memory, cpu: stats.cpu, processes: panel === 'stats' ? stats.processes : [], computer: panel === 'stats' ? pc : null },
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
  const undo = new Undo();
  library.bookmarksChanged = (what, before) => { if (before.length) undo.add(what, () => library.restoreBookmarks(before)); };
  const undoLast = async () => {
    const what = await undo.undo();
    if (what.includes('bookmark')) features.reloadKeiroPages();
    toast(what ? `Undone: ${what}` : 'Nothing to undo');
    push();
  };
  tabs.on('closed', (/** @type {import('./session.js').TabState} */ state) => {
    const clean = cleanTab(state);
    if (!clean || isBlank(clean) || closing) return;
    closedTabs.push(clean);
    if (closedTabs.length > MAX_CLOSED) closedTabs.shift();
    undo.add('closed tab', () => reopenClosed(clean));
  });
  const ICON_TYPES = ['image/png', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'];
  /** An icon URL as a small data: URL, or '' if it isn't a small image. @param {string} url */
  const siteIcon = async (url) => {
    if (url.startsWith('data:')) return url.length <= 64_000 ? url : '';
    if (!url.startsWith('https://')) return '';
    const res = await userSession.fetch(url, { credentials: 'omit', redirect: 'follow', signal: AbortSignal.timeout(8000) });
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!res.ok || !ICON_TYPES.includes(type)) return '';
    const bytes = Buffer.from(await res.arrayBuffer());
    return bytes.length && bytes.length <= 46_000 ? `data:${type};base64,${bytes.toString('base64')}` : '';
  };
  /** @param {import('./session.js').TabState} [which]  The last one when left out. */
  const reopenClosed = (which) => {
    const at = which ? closedTabs.indexOf(which) : closedTabs.length - 1;
    const [state] = at < 0 ? [] : closedTabs.splice(at, 1);
    if (state) tabs.create(undefined, { restore: { ...state, usedAt: Date.now() } });
  };
  win.on('close', () => {
    saveNow();
    if (quitting || !keepsRunning()) closing = true;
  });
  tabs.on('visited', (/** @type {import('./tabs.js').Tab} */ tab) => {
    sitePermissions.arrived(tab.id, tab.wc.getURL());
    if (tab.owner === 'user' && !tab.private) library.visit(tab.wc.getURL(), tab.wc.getTitle());
    else if (tab.owner === 'agent') library.agentVisit(tab.wc.getURL(), tab.wc.getTitle(), tab.agent || 'Agent');
  });
  // Site icons for the new tab: saved per host for the user's own tabs only, fetched through their session (its cache).
  tabs.on('favicon', (/** @type {import('./tabs.js').Tab} */ tab) => {
    if (tab.owner !== 'user' || tab.private) return;
    let host = '';
    try { host = new URL(tab.wc.getURL()).host; } catch { return; }
    if (!host || !library.iconStale(host)) return;
    void siteIcon(tab.favicon).then((data) => { if (data) { library.setIcon(host, data); savedIcons.set(host, data); } }).catch(() => {});
  });
  tabs.on('titled', (/** @type {import('./tabs.js').Tab} */ tab) => {
    if (tab.owner === 'user' && !tab.private) library.setTitle(tab.wc.getURL(), tab.wc.getTitle());
    else if (tab.owner === 'agent') library.setAgentTitle(tab.wc.getURL(), tab.wc.getTitle());
  });
  tabs.on('navigated', (/** @type {import('./tabs.js').Tab} */ tab) => {
    shields.resetCount(tab.id);
    tab.capturing = false;
    tab.using = [];
    tab.use = NO_USE();
    sitePermissions.leave(tab.id);
    push();
  });
  tabs.on('removed', (/** @type {number} */ id) => {
    shields.resetCount(id);
    agents.forgetTab(id);
    offers.delete(id);
    names.delete(id);
    sitePermissions.closed(id);
    if (![...tabs.all.values()].some((t) => t.private)) sitePermissions.forgetPrivate();
  });
  shields.on('change', push);
  shields.allows = (details) => agents.allowsRequest(details);
  shields.on('blocked', (id) => id === tabs.activeId && push());
  agents.on('change', push);
  flows.on('change', push);
  win.on('closed', flows.start());
  flows.on('scheduled', (/** @type {import('./flows.js').Flow} */ flow, /** @type {import('./flows.js').Run} */ run, /** @type {boolean} */ changed) => {
    const { tell, fix } = flow.plan;
    const look = { label: 'Look', run: () => { showWindow(); openSettings('flows'); } };
    if (run.result === 'failed') {
      notices.show({ kind: 'error', title: `${flow.name} failed`, body: run.note, key: `flow:${flow.id}`, sticky: true, system: true, actions: [look, ...(fix ? [] : [{ label: 'Fix with AI', run: () => fixFlow(flow.id) }])] });
      if (fix) fixFlow(flow.id);
    } else if (run.result === 'ok' && (tell === 'always' || (tell === 'change' && changed))) {
      notices.show({ kind: 'success', title: changed ? `${flow.name} changed` : flow.name, body: answerOf(run.output).slice(0, 200) || 'Done', key: `flow:${flow.id}`, system: true, actions: [look] });
    }
  });
  sitePermissions.on('change', push);
  useChanged = push;
  // The bar above the page asks. Looking at another tab, or at another app: a notice asks too, and can be answered there.
  sitePermissions.on('ask', (/** @type {import('./site-permissions.js').Ask} */ ask) => {
    sitePermissions.question(ask.tabId);
    const answers = [{ label: 'Allow always', run: () => sitePermissions.answer(ask.id, 'allow') }, { label: 'This time', run: () => sitePermissions.answer(ask.id, 'once') }, { label: 'Block', run: () => sitePermissions.answer(ask.id, 'block') }];
    notices.show({ kind: 'info', title: new URL(ask.origin).host, body: `${wantsText(ask.kinds).replace(/^w/, 'W')}`, key: `permission:${ask.id}`, sticky: true, system: true,
      quiet: ask.tabId === tabs.activeId, actions: answers, answers, open: () => { showWindow(); tabs.activate(ask.tabId); } });
  });
  sitePermissions.on('settled', (/** @type {import('./site-permissions.js').Ask} */ ask) => notices.closeKey(`permission:${ask.id}`));
  // Agent history: every action, kept in the library after the panel's own timeline has moved on.
  if (!library.agentActions({}, 0, 1).total) for (const e of agents.log) library.agentAction(e);
  agents.on('recorded', (/** @type {import('../shared/timeline.js').LogEntry} */ e) => library.agentAction(e));
  agents.on('cleared', (which) => library.clearAgentHistory(which));
  featurePages.agentsCleared = (which) => agents.clearLog(which);
  updater.on('change', push);
  updater.on('ready', (version) => notices.show({ kind: 'success', title: `Keiroid ${version} is ready`, body: 'It installs when you close Keiroid.', key: 'update', sticky: true, actions: [{ label: 'Restart now', run: () => updater.install() }] }));
  ui.webContents.on('did-finish-load', push);
  tabs.on('internal-ready', push);

  // ---------- IPC from the UI ----------
  /** @param {string} channel @param {(...args: any[]) => unknown} fn */
  const handle = (channel, fn) =>
    ipcMain.handle(channel, (event, ...args) => {
      if (event.sender !== ui.webContents && !overlay.owns(event.sender) && !small.owns(event.sender) && !little.owns(event.sender) && !isSettings(event.sender)) throw new Error('Not allowed');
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
  // Default browser. Windows only lets the user choose, in Settings → Default apps (the installer registers Keiroid there).
  /** A registry value as `reg query` prints it, or '' if it isn't there. @param {string} key @param {string} value */
  const registry = (key, value) => new Promise((resolve) =>
    execFile('reg', ['query', key, '/v', value], { windowsHide: true }, (error, out) => resolve(error ? '' : String(out))));
  // Windows keeps the user's choice under UserChoice; Electron's own check doesn't look there.
  handle('notice:test', () => notices.show({ kind: 'attention', title: 'Keiroid test notification', body: 'This is how Keiroid tells you an agent needs you.', key: 'attention:test' }));
  handle('browser:is-default', async () => (process.platform === 'win32'
    ? /\sKeiroURL\s/.test(await registry('HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', 'ProgId'))
    : app.isDefaultProtocolClient('https')));
  handle('browser:make-default', async () => {
    if (process.platform === 'win32') {
      // An install for all users registers for the machine, not the user: Windows needs the matching name to open Keiroid's page.
      const forUser = await registry('HKCU\\Software\\RegisteredApplications', 'Keiroid');
      await shell.openExternal(`ms-settings:defaultapps?registeredApp${forUser ? 'User' : 'Machine'}=Keiroid`);
      return false;
    }
    return app.setAsDefaultProtocolClient('http') && app.setAsDefaultProtocolClient('https');
  });
  handle('open-url', (url) => {
    if (typeof url !== 'string' || !/^https:\/\//.test(url) || url.length > 2000) throw new Error('Not a web address');
    tabs.create(url);
    win.focus();
  });
  handle('little:keep', () => {
    const tab = [...little.pages.values()].pop();
    if (!tab) return;
    little.close('link');
    tabs.activate(tab.id);
    showWindow();
  });
  handle('tab:reopen', () => reopenClosed());
  handle('tab:close', (id) => tabs.close(num(id)));
  handle('tab:activate', (id) => tabs.activate(num(id)));
  // Dragging: a tab to a new place, and a link or text dropped on the strip opens in a new tab.
  handle('tab:move', (id, before) => tabs.move(num(id), before === null ? null : num(before)));
  handle('tab:drop', (text) => {
    const first = str(text, 8000).split(/\r?\n/).find((l) => l.trim() && !l.startsWith('#'))?.trim() ?? '';
    if (!first) return;
    tabs.navigate(tabs.create().id, first);
  });
  // Files dropped on the strip or the sidebar: the UI passes paths (webUtils), main keeps only files that exist.
  handle('tab:drop-files', (paths) => {
    if (!Array.isArray(paths)) return;
    for (const file of paths.slice(0, 20)) {
      const target = str(file, 1000);
      if (path.isAbsolute(target) && fs.existsSync(target) && fs.statSync(target).isFile()) tabs.create(fileUrlOf(target));
    }
  });
  handle('tab:share', (id, shared) => {
    const tab = tabs.get(num(id));
    if (tab && tab.owner === 'user' && !tab.private && !tab.internal) tab.shared = Boolean(shared);
    push();
  });
  handle('nav:go', (input) => tabs.navigate(activeTab().id, str(input, 8000)));
  handle('nav:back', () => activeTab().wc.navigationHistory.goBack());
  handle('nav:forward', () => activeTab().wc.navigationHistory.goForward());
  handle('nav:reload', () => (activeTab().wc.isLoading() ? activeTab().wc.stop() : tabs.reload(activeTab())));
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
  handle('notice:clear', () => notices.clear());
  handle('notice:act', (id, index) => notices.act(num(id), num(index)));
  handle('menu:choose', (id) => menus.choose(num(id)));
  handle('menu:close', () => menus.close());
  handle('notice:size', (height) => notices.resize(typeof height === 'number' && Number.isFinite(height) ? height : 0));
  handle('setup:done', () => {
    store.update({ setupDone: true });
    const st = settingsTab();
    if (st) tabs.close(st.id);
  });

  handle('shields:blocked', () => { const t = tabs.active; return t ? shields.blockedHosts(t.id) : []; });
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

  // Keiroid's own pages and Settings are zoomed by the text size; the browser's chrome sizes its text with --fs instead,
  // because its heights are fixed.
  const applyTextZoom = (/** @type {Electron.WebContents} */ wc) => {
    if (wc.isDestroyed() || !(wc.getURL().startsWith('keiroid:') || isSettings(wc))) return;
    wc.setZoomFactor(TEXT_ZOOM[store.settings.textSize] ?? 1);
  };
  // Web pages get one thin scrollbar, whatever the site or Chromium's Windows default draws.
  const thinScrollbar = (/** @type {Electron.WebContents} */ wc) => {
    if (wc.isDestroyed() || !wantsPageScrollbar(wc.getURL())) return;
    wc.insertCSS(PAGE_SCROLLBAR_CSS, { cssOrigin: 'user' }).catch(() => {});
  };
  app.on('web-contents-created', (_e, wc) => wc.on('dom-ready', () => { applyTextZoom(wc); thinScrollbar(wc); }));
  /** Apply a settings change from the UI or an agent with full control. @param {Record<string, unknown>} changes */
  const applySettings = async (changes) => {
    const before = store.settings;
    const after = store.update(changes ?? {});
    // The lists may take a while to arrive, or be out of reach for now: the setting is saved either way.
    if (after.shieldsLevel !== before.shieldsLevel) void shields.buildUntilReady();
    if (after.customRules !== before.customRules) shields.applyCustomRules();
    if (after.blockFingerprinting !== before.blockFingerprinting) shields.applyFingerprinting();
    if (after.background !== before.background || HOME_KEYS.some((k) => after[k] !== before[k])) features.reloadKeiroPages();
    if (after.boosts !== before.boosts) features.boosts.refresh();
    if (after.textSize !== before.textSize) for (const tab of tabs.all.values()) applyTextZoom(tab.wc);
    // Switches are read at launch. Turning agents on needs it too: covered windows keep painting only from then.
    const needsRestart = after.memorySaver !== before.memorySaver || after.lightMode !== before.lightMode || after.cdpPort !== before.cdpPort || (after.agentsEnabled && !before.agentsEnabled);
    if (needsRestart) toast('Restart Keiroid to apply this');
    if (LOOK_KEYS.some((k) => after[k] !== before[k])) {
      applyTheme();
      for (const tab of tabs.all.values()) if (tab.wc.getURL().startsWith('keiroid:')) tab.wc.reload();
    }
    if (after.agentsEnabled !== before.agentsEnabled || after.agentPort !== before.agentPort) {
      await agents.stop();
      if (after.agentsEnabled) await agents.start().catch((e) => console.error('Agent server failed to start:', e));
    }
    if (after.handsOff !== before.handsOff) await agents.handsOffChanged();
    // The account agents used until now signs out of their profile; the user's own profile is not touched.
    if (after.googleForAgents !== before.googleForAgents) await agents.dropGoogle();
    if (after.autoUpdate !== before.autoUpdate) updater.setEnabled(after.autoUpdate);
    if (after.keepRunning !== before.keepRunning || after.agentControl !== before.agentControl) syncTray();
    push();
    return after;
  };
  /** A change someone asked for, which undo can take back. @param {Partial<import('../shared/settings.js').Settings>} changes */
  const changeSettings = async (changes) => {
    const before = store.settings;
    const after = await applySettings(changes);
    undo.settings(before, after, Object.keys(changes ?? {}), applySettings);
    return after;
  };
  handle('settings:set', changeSettings);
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
      console: tab.console.filter((c) => c.level === 'error' || c.level === 'warning').slice(-200),
      network: tab.network.filter(isFailed).slice(-50),
      blocked: tab.network.filter((n) => n.error === 'net::ERR_BLOCKED_BY_CLIENT').length,
    };
  });
  handle('dev:clear', () => {
    const tab = activeTab();
    tab.console = [];
    tab.network = [];
    tabs.changed();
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
    savedIcons.clear();
    for (const s of userSessions.values()) void s.clearCache();
  });
  handle('import:sources', () => importSources().map(({ id, name }) => ({ id, name })));
  handle('import:run', (id) => {
    const data = readSource(str(id, 60));
    const added = library.import(data);
    const spaces = features.spaces.bring(data.spaces);
    return `${data.name}: ${added.bookmarks} bookmarks, ${added.history} pages${spaces ? `, ${spaces} spaces` : ''}`;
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
    if (!tab || tab.owner !== 'user' || !isUserSession(event.sender.session) || event.senderFrame !== event.sender.mainFrame) return null;
    return tab;
  };
  ipcMain.on('keiroid:login-name', (event, name) => {
    const tab = loginTab(event);
    if (tab && typeof name === 'string' && name.length <= 1000) names.set(tab.id, { origin: loginOrigin(event.senderFrame?.url ?? ''), name, at: Date.now() });
  });
  ipcMain.on('keiroid:login-sent', (event, data) => {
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
    tab.wc.send('keiroid:fill', login);
  };
  /** Fill a login from the user's password app, unless the tab has moved on meanwhile. @param {import('./tabs.js').Tab} tab @param {string} url @param {string} id */
  const fillOutside = async (tab, url, id) => {
    const { username, password } = await passwordApp.reveal(id);
    const { origin } = new URL(url);
    if (tabs.active !== tab || new URL(tab.wc.getURL()).origin !== origin) return;
    tab.wc.focus();
    tab.wc.send('keiroid:fill', { origin, username, password });
  };
  handle('logins:menu', async (at) => {
    const tab = activeTab();
    const url = tab.wc.getURL();
    const list = tab.owner === 'user' ? vault.forPage(url) : [];
    const outside = tab.owner === 'user' ? await passwordApp.forPage(url).catch((error) => { toast(error.message, 'error'); return []; }) : [];
    menus.show([
      ...outside.map((l) => ({ label: `${l.username || '(no username)'} · ${passwordApp.app?.name}`, icon: 'key', click: () => void fillOutside(tab, url, l.id).catch((error) => toast(error.message, 'error')) })),
      ...list.map((l) => ({ label: l.username || '(no username)', icon: 'user', click: () => fillLogin(l.id) })),
      { type: 'separator' },
      { label: 'Manage passwords', icon: 'key', click: () => openSettings('passwords') },
    ], { x: Number(at?.x) || 0, y: Number(at?.y) || 0 });
  });
  handle('keys:list', () => vault.keys());
  handle('keys:save', (name, sites, value) => vault.saveKey(str(name, 200), str(sites, 2000).split(/[\s,]+/).filter(Boolean), str(value, 10_000)));
  handle('keys:remove', (id) => vault.removeKey(num(id)));
  handle('logins:fill', (id) => fillLogin(num(id)));
  handle('details:get', () => DETAILS.map(([key, label]) => ({ key, label, value: store.details()[key] ?? '' })));
  handle('details:set', (details) => store.setDetails(details));
  handle('accounts:made', () => accounts.made());
  handle('accounts:forget', (id) => accounts.forget(num(id)));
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

  // ---------- what sites may use ----------
  handle('permission:answer', (id, choice) => {
    if (['allow', 'once', 'block', 'dismiss'].includes(choice)) sitePermissions.answer(num(id), choice);
  });
  /** @param {string} origin @param {import('../shared/permissions.js').Kind} kind @param {import('../shared/permissions.js').Choice | null} choice @param {boolean} isPrivate */
  const changePermission = (origin, kind, choice, isPrivate) => {
    sitePermissions.decide(origin, [kind], choice, isPrivate);
    if (choice === 'allow' || choice === 'ask' || (kind !== 'camera' && kind !== 'microphone')) return;
    // A page keeps a camera it already has until it is loaded again.
    for (const tab of tabs.all.values()) if (tab.capturing && tab.private === isPrivate && siteOrigin(tab.wc.getURL()) === origin) tabs.reload(tab);
  };
  handle('permission:set', (origin, kind, choice) => {
    if (!siteOrigin(str(origin, 300)) || !KINDS.includes(kind) || ![null, 'allow', 'ask', 'block'].includes(choice)) throw new Error('Bad permission');
    changePermission(origin, kind, choice, false);
  });
  /** Allow, Ask or Block one thing for the open site, and the way to the tabs using it. */
  handle('permission:menu', (kind, at) => {
    if (!KINDS.includes(kind)) throw new Error('Bad permission');
    const tab = activeTab();
    const origin = tab.owner === 'user' && !tab.internal ? siteOrigin(tab.wc.getURL()) : '';
    const now = sitePermissions.decided(tab.wc.getURL(), tab.private, tab.id)[/** @type {import('../shared/permissions.js').Kind} */ (kind)] ?? 'ask';
    const choices = /** @type {[string, import('../shared/permissions.js').Choice | 'once'][]} */ ([['Allow always', 'allow'], ['Allow this time', 'once'], ['Ask every time', 'ask'], ['Block', 'block']]);
    const choose = (/** @type {import('../shared/permissions.js').Choice | 'once'} */ choice) => {
      sitePermissions.visits.get(tab.id)?.kinds.delete(kind);
      if (choice !== 'once') return changePermission(origin, kind, choice, tab.private);
      sitePermissions.decide(origin, [kind], null, tab.private);
      sitePermissions.allowOnce(tab.id, origin, [kind]);
    };
    const others = [...tabs.all.values()].filter((t) => t !== tab && t.using.includes(kind));
    return new Promise((closed) => menus.show([
      { label: `${KIND_NAMES[/** @type {import('../shared/permissions.js').Kind} */ (kind)]}${origin ? ` on ${new URL(origin).host}` : ''}`, enabled: false },
      ...(origin ? choices.map(([label, choice]) => ({ label, type: /** @type {const} */ ('checkbox'), checked: now === choice, click: () => choose(choice) })) : []),
      ...others.map((t) => ({ label: `Go to ${hostOf(t.wc.getURL())}`, icon: 'external', click: () => tabs.activate(t.id) })),
      { type: 'separator' },
      { label: 'All sites', icon: 'sliders', click: () => openSettings('privacy') },
    ], { x: Number(at?.x) || 0, y: Number(at?.y) || 0 }, { onClose: () => closed(null) }));
  });

  // ---------- accounts ----------
  const GOOGLE_SIGN_IN = 'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmyaccount.google.com%2F';
  handle('accounts:google', async (forAgents) => ({ signedIn: await googleSignedIn(forAgents ? 'persist:agent' : 'persist:main') }));
  // For agents: a tab in their profile, which the user signs in to. No agent owns it, so none can read or use it.
  handle('accounts:google-sign-in', (forAgents) => tabs.create(GOOGLE_SIGN_IN, forAgents ? { owner: 'agent', agent: 'You' } : {}).id);
  // Google refuses some browsers it doesn't know. Signing in through the installed Chrome/Edge/Brave always works.
  let signingIn = false;
  handle('accounts:google-browsers', () => installedBrowsers().map(({ id, name }) => ({ id, name })));
  handle('accounts:google-sign-in-with', async (id, forAgents) => {
    const into = forAgents ? agentSession : userSession;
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
          await into.cookies.set(toElectronCookie(c));
          copied++;
        } catch {
          // A cookie Electron won't take is skipped; the session cookies are what matter.
        }
      }
      await into.cookies.flushStore();
      if (!copied) throw new Error('Google sign-in did not finish');
      for (const tab of tabs.all.values()) if (tab.owner === (forAgents ? 'agent' : 'user') && !tab.sleeping && /^https:\/\/([\w-]+\.)*(google\.com|youtube\.com)\//.test(tab.wc.getURL())) tab.wc.reload();
      if (win.isMinimized()) win.restore();
      win.focus();
      toast('Signed in to Google');
      return true;
    } finally {
      signingIn = false;
    }
  });
  handle('accounts:google-sign-out', (forAgents) => tabs.create('https://accounts.google.com/Logout', forAgents ? { owner: 'agent', agent: 'You' } : {}).id);
  handle('agents:known', () => [...new Set([...agents.connectedAgents(), ...library.agentTotals().map((t) => t.agent), ...store.settings.handsOffNot])].slice(0, 20));
  handle('update:install', () => updater.install());
  handle('update:check', () => updater.check());
  handle('data:wipe', () => {
    requestWipe(app.getPath('userData'));
    app.relaunch();
    app.quit();
  });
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
  handle('connect:status', () => connect.status(bridge, scriptBridge));
  handle('connect:write', (id) => connect.connect(str(id, 40), bridge));

  handle('agents:pause', (paused) => agents.setPaused(Boolean(paused)));
  handle('agents:answer', (id, allowed, note) => agents.answer(str(id, 100), Boolean(allowed), typeof note === 'string' ? note.slice(0, 2000) : ''));
  handle('agents:extend', (id) => agents.extend(str(id, 100)));
  // The agent timeline: screenshots on demand (they stay in main), export, clear.
  // Dragging a divider (split view, or a page's DevTools): the overlay covers the window so the drag keeps going
  // over the pages, and main remembers which divider moves.
  /** @type {{ kind: 'split' | 'devtools', id: number } | { kind: 'panel' } | null} */
  let dragging = null;
  /** @type {string | false} */
  let dragAxis = false;
  const sendDrag = () => {
    const view = overlay.instance;
    if (view && !view.webContents.isDestroyed()) view.webContents.send('split-drag', dragAxis);
  };
  // The first drag makes the overlay: it hears about it once loaded.
  overlay.onLoad.push(sendDrag);
  /** @param {number} width */
  const setPanelWidth = (width) => applySettings({ [panel === 'ask' ? 'askWidth' : 'panelWidth']: clampPanel(width, win.getContentBounds().width) });
  handle('panel:width', (width) => (Number.isFinite(width) ? setPanelWidth(width) : setPanelWidth(PANEL.normal)));
  handle('divider:drag', (kind, id) => {
    if (dragging?.kind === 'panel' && panelDrag !== null) {
      const width = panelDrag;
      panelDrag = null;
      void setPanelWidth(width);
    }
    const found = kind === 'panel' ? (panel ? { kind: /** @type {const} */ ('panel'), axis: 'x', id: 0 } : undefined) : kind ? tabs.dividers().find((d) => d.kind === kind && d.kind !== 'screen' && d.id === num(id)) : undefined;
    dragging = !found || found.kind === 'screen' ? null : found.kind === 'panel' ? { kind: 'panel' } : { kind: found.kind, id: found.id };
    dragAxis = found ? found.axis : false;
    overlay.dragging = Boolean(dragging);
    if (overlay.dragging) overlay.ensure();
    overlay.layout();
    sendDrag();
  });
  handle('divider:move', (x, y) => {
    if (!dragging || !Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) return;
    if (dragging.kind !== 'panel') return tabs.moveDivider(dragging, Number(x), Number(y));
    const { width } = win.getContentBounds();
    const left = panel === 'ask' && store.settings.askSide === 'left';
    panelDrag = clampPanel((left ? Number(x) : width - Number(x)) - PANEL_INSET, width);
    push();
  });
  handle('devtools:share', (share) => tabs.setDevtoolsShare(Number(share)));
  handle('devtools:close', (id) => {
    const tab = tabs.get(num(id));
    if (tab) tabs.closeDevTools(tab);
  });
  // Screen modes for a tab with DevTools open (the screen bar, the palette): device, size, scheme, throttling, dock.
  handle('screen:set', (id, changes) => (changes && typeof changes === 'object' ? tabs.setScreen(num(id), /** @type {Record<string, unknown>} */ (changes)) : false));
  handle('agents:shot', (id) => agents.shots.get(num(id)) ?? '');
  handle('agents:clear-log', (agent, from, to) => agents.clearLog({ agent: str(agent, 80), from: num(from), to: num(to) }));
  handle('agents:clear-menu', (at) => {
    const p = /** @type {{ x?: unknown, y?: unknown }} */ (at ?? {});
    const since = (/** @type {number} */ hours) => () => agents.clearLog({ from: Date.now() - hours * 3_600_000 });
    menus.show([
      { label: 'Delete last hour', click: since(1) },
      { label: 'Delete last 24 hours', click: since(24) },
      { label: 'Delete last 7 days', click: since(24 * 7) },
      { type: 'separator' },
      { label: 'Delete all agent history', icon: 'trash', danger: true, click: () => agents.clearLog() },
    ], { x: num(p.x), y: num(p.y), align: 'right' });
  });
  /** @param {unknown} format */
  const exportTimeline = async (format) => {
    const asJson = format === 'json';
    const stamp = new Date().toISOString().slice(0, 10);
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('downloads'), `keiro-agent-timeline-${stamp}.${asJson ? 'json' : 'md'}`),
      filters: [asJson ? { name: 'JSON', extensions: ['json'] } : { name: 'Markdown', extensions: ['md'] }],
    });
    if (canceled || !filePath) return;
    const body = asJson ? JSON.stringify(agents.log.map(({ shot, ...rest }) => rest), null, 2) : timelineMarkdown(agents.log, FULL_NAME);
    await fs.promises.writeFile(filePath, body);
    toast('Timeline saved', 'success');
  };
  handle('agents:export', exportTimeline);
  handle('flows:list', () => ({ flows: flows.list().map((f) => ({ id: f.id, name: f.name, steps: f.steps.length, next: f.next, last: flows.runs(f.id, 1)[0] ?? null })), recent: flows.recent().slice(0, 3) }));
  handle('flows:get', (id) => {
    const flow = flows.get(str(id, 60));
    return { ...flow, steps: flow.steps.map(sayStep), runs: flows.runs(flow.id) };
  });
  handle('flows:steps', (run) => flows.steps(num(run)));
  handle('flows:save', (conn, name) => flows.save({ conn: str(conn, 60), name: str(name, 200) }).id);
  handle('flows:rename', (id, name) => flows.rename(str(id, 60), str(name, 200)));
  handle('flows:remove', (id) => flows.remove(str(id, 60)));
  // Its page shows how it went; only a run that can't start is an error here.
  handle('flows:run', (id) => { const flow = flows.get(str(id, 60)); void flows.run(flow.id, { by: 'You' }).catch((error) => toast(error.message, 'error')); });
  handle('flows:plan', (id, changes) => { flows.plan(str(id, 60), changes); syncTray(); });
  handle('flows:fix', (id) => fixFlow(str(id, 60)));
  handle('flows:stop', (id) => flows.stop(str(id, 60)));
  handle('flows:playwright', (id) => { const flow = flows.get(str(id, 60)); clipboard.writeText(playwright(flow.name, flow.steps)); });
  handle('agents:export-menu', (at) => {
    const p = /** @type {{ x?: unknown, y?: unknown }} */ (at ?? {});
    menus.show([
      { label: 'Agent history', icon: 'history', click: () => tabs.create('keiroid://history/agents') },
      { label: 'Flows', icon: 'play', click: () => openSettings('flows') },
      { type: 'separator' },
      { label: 'Export as Markdown', icon: 'download', click: () => void exportTimeline('md') },
      { label: 'Export as JSON', icon: 'download', click: () => void exportTimeline('json') },
    ], { x: num(p.x), y: num(p.y), align: 'right' });
  });
  // "Always allow on <site>": remember it, then allow this request.
  const alwaysAllow = async (/** @type {string} */ id) => {
    const request = agents.pending.get(id);
    if (!request?.site || request.once) return '';
    await applySettings(request.signin
      ? { signInSites: [...store.settings.signInSites, request.site] }
      : { siteRules: { ...store.settings.siteRules, [request.site]: 'allow' } });
    agents.answer(request.id, true);
    return request.site;
  };
  handle('agents:always', (id) => alwaysAllow(str(id, 100)));
  handle('copy', (text) => clipboard.writeText(str(text, 10_000)));

  const pageContext = async () => asContext(await readPage(activeTab().wc));
  handle('context:copy', async (all) => {
    const read = async (/** @type {import('./tabs.js').Tab} */ t) => asContext(await readPage(t.wc)).trim();
    if (!all) return clipboard.writeText(await read(activeTab()));
    // Sleeping tabs have no page to read, private ones stay private, and one page that can't be read doesn't lose the rest.
    const open = [...tabs.all.values()].filter((t) => t.owner === 'user' && !t.private && !t.internal && (t.restore || /^https?:/.test(t.wc.getURL())));
    const parts = (await Promise.allSettled(open.filter((t) => !t.sleeping).map(read))).flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    if (!parts.length) throw new Error('No tabs to copy');
    clipboard.writeText(parts.join('\n\n---\n\n'));
    return parts.length === open.length ? `Copied ${parts.length} tabs` : `Copied ${parts.length} of ${open.length} tabs`;
  });

  handle('lake:collections', () => lake.collections(store.settings.lakeUrl, store.secret('lakeKey')));
  /** Save the active page's article to KeiroLake; returns its title. */
  const saveToLake = async () => {
    const page = await readPage(activeTab().wc, 'article');
    await lake.save(store.settings.lakeUrl, store.secret('lakeKey'), store.settings.lakeKb, page.title, asContext(page));
    return page.title;
  };
  handle('lake:save', saveToLake);

  // The Ask panel: saved chats, each run by the model or an installed command-line agent; several can work at once.
  const runners = new Runners({
    store, agents, dir: path.join(app.getPath('userData'), 'runs'),
    bridge: { ...bridge, env: { ...bridge.env, KEIRO_DATA_DIR: app.getPath('userData') } },
  });
  const chats = new Chats(path.join(app.getPath('userData'), 'chats.json'));
  let chatId = chats.list[0]?.id ?? chats.create(store.settings.agentRunner).id;
  app.on('will-quit', () => {
    runners.stop();
    chats.flush();
  });
  const toUi = (/** @type {string} */ channel, /** @type {unknown[]} */ ...args) => {
    if (!ui.webContents.isDestroyed()) ui.webContents.send(channel, ...args);
  };
  const aiState = () => {
    const chat = chats.get(chatId) ?? chats.create(store.settings.agentRunner);
    chatId = chat.id;
    const { agentRunner, claudeModel, aiModel } = store.settings;
    return {
      chat: { id: chat.id, items: chat.items, running: runners.running(chat.id) },
      chats: chats.list.filter((c) => c.items.length).map((c) => ({ id: c.id, title: c.title, at: c.at, running: runners.running(c.id) })),
      agent: agentRunner === 'claude-code' ? `Claude Code${claudeModel ? ` · ${claudeModel}` : ''}` : runners.list().find((r) => r.id === agentRunner)?.name ?? aiModel,
      voice: process.platform === 'win32',
    };
  };
  const changed = () => toUi('ai:changed', aiState());
  /** Models the Model runner can use: Claude's, or what the OpenAI-compatible server lists. */
  const listModels = async () => {
    const { aiProvider, aiBaseUrl } = store.settings;
    if (aiProvider === 'anthropic') return ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'];
    try {
      const reply = await fetch(`${aiBaseUrl}/models`, { signal: AbortSignal.timeout(1500), headers: store.secret('openaiKey') ? { Authorization: `Bearer ${store.secret('openaiKey')}` } : {} });
      const data = /** @type {any} */ (await reply.json()).data;
      return Array.isArray(data) ? data.map((/** @type {any} */ m) => String(m.id)).filter((id) => !/embed/i.test(id)).slice(0, 30) : [];
    } catch {
      return [];
    }
  };
  const choose = (/** @type {Record<string, unknown>} */ changes) => {
    void applySettings(changes).then(changed);
  };
  handle('ai:state', aiState);
  handle('ai:picker', async (at) => {
    const { agentRunner, claudeModel, aiModel } = store.settings;
    const models = await listModels();
    menus.show([
      ...runners.list().map((r) => ({ label: r.id === 'model' ? `Model: ${r.name}` : r.name, type: /** @type {const} */ ('checkbox'), checked: r.id === agentRunner, click: () => choose({ agentRunner: r.id }) })),
      { type: /** @type {const} */ ('separator') },
      { label: 'Claude Code model', submenu: CLAUDE_MODELS.map((m) => ({ label: m || 'Default', type: /** @type {const} */ ('checkbox'), checked: m === claudeModel, click: () => choose({ claudeModel: m, agentRunner: 'claude-code' }) })) },
      { label: 'Model', enabled: models.length > 0, submenu: models.map((m) => ({ label: m, type: /** @type {const} */ ('checkbox'), checked: m === aiModel, click: () => choose({ aiModel: m, agentRunner: 'model' }) })) },
      { label: 'AI settings', icon: 'settings', click: () => openSettings('ai') },
    ], at);
  });
  handle('ai:layout', (at) => {
    const { askWidth, askSide } = store.settings;
    const option = (/** @type {string} */ label, /** @type {Record<string, string | number>} */ change, /** @type {boolean} */ on) => ({ label, type: /** @type {const} */ ('checkbox'), checked: on, click: () => choose(change) });
    menus.show([
      ...[['Normal width', PANEL.normal], ['Wide', 480], ['Large', 640]].map(([label, px]) => option(String(label), { askWidth: px }, askWidth === px)),
      { type: /** @type {const} */ ('separator') },
      option('On the right', { askSide: 'right' }, askSide === 'right'),
      option('On the left', { askSide: 'left' }, askSide === 'left'),
    ], at);
  });
  handle('ai:new', () => {
    chatId = chats.create(store.settings.agentRunner).id;
    changed();
  });
  handle('ai:open', (id) => {
    if (chats.get(str(id, 60))) chatId = str(id, 60);
    changed();
  });
  handle('ai:delete', (id) => {
    runners.forget(str(id, 60));
    chats.remove(str(id, 60));
    changed();
  });
  handle('ai:ask', async (task, withPage) => {
    const prompt = str(task ?? '', 100_000).trim();
    const chat = chats.get(chatId);
    if (!prompt || !chat) return;
    if (runners.running(chat.id)) throw new Error('This chat is still working.');
    const wc = activeTab().wc;
    await askAgent(chat, prompt, withPage && /^(https?|file):/.test(wc.getURL()) ? { url: wc.getURL(), text: await pageContext() } : null);
  });
  /** The agent of the Ask panel runs a flow and mends the step that fails, in a chat of its own. @param {string} id */
  const fixFlow = (id) => {
    const flow = flows.get(id);
    const chat = chats.create(store.settings.agentRunner);
    chatId = chat.id;
    if (panel !== 'ask') togglePanel('ask');
    void askAgent(chat, `Run the Keiroid flow ${JSON.stringify(flow.name)} with the flow tool (switch it on with "more" if you don't see it). If a step fails, do that one step yourself in the tab it names, then call flow do=fix. Repeat until it finishes. Do only what the flow does, nothing else.`, null)
      .catch((error) => toast(error.message, 'error'));
  };
  /** @param {NonNullable<ReturnType<typeof chats.get>>} chat @param {string} prompt @param {{ url: string, text: string } | null} page */
  const askAgent = async (chat, prompt, page) => {
    const emit = (/** @type {any} */ event) => {
      if (event.type === 'session') {
        chat.session = event.id;
        return chats.save();
      }
      chats.apply(chat.id, event);
      toUi('ai:event', chat.id, event);
    };
    const id = store.settings.agentRunner;
    // A command-line agent can only continue a conversation it started itself.
    if (chat.runner !== id) chat.session = undefined;
    chat.runner = id;
    emit({ type: 'user', text: prompt });
    const done = runners.run({ chat: chat.id, id, task: prompt, session: chat.session, page, onEvent: emit });
    changed();
    await done;
    changed();
  };
  handle('ai:stop', () => runners.stop(chatId));
  // Voice typing is Windows' own (Win+H): it types into whatever has focus, here the question box.
  handle('ai:voice', () => {
    if (process.platform !== 'win32') return false;
    ui.webContents.focus();
    const keys = "Add-Type -Name K -Namespace W -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void keybd_event(byte k, byte s, uint f, int e);'; [W.K]::keybd_event(0x5B,0,0,0); [W.K]::keybd_event(0x48,0,0,0); [W.K]::keybd_event(0x48,0,2,0); [W.K]::keybd_event(0x5B,0,2,0)";
    // Encoded, so the quotes inside reach PowerShell as written.
    execFile('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(keys, 'utf16le').toString('base64')], { windowsHide: true }, (error) => { if (error) console.error('Voice typing did not start:', error.message); });
    return true;
  });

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
    agentsRunning: () => !agents.paused && agents.connectedAgents().length > 0, stopAgents: () => agents.setPaused(true), togglePanel, focusAddress, reopenClosed, undoLast, undoNext: () => undo.next, allowDownload: (wc, entry) => agents.allowDownload(wc, entry), closedTabs, toggleBookmark, openSettings,
    saveSettings: (changes) => void applySettings(changes),
    forgetSpace: (id) => {
      userSessions.delete(id);
      return clearProfile(session.fromPartition(`persist:space-${id}`), { cookies: true, cache: true });
    },
    sessions: { user: userSession, private: privateSession, agent: agentSession },
  });
  tabs.popupAsTab = (tab) => tab.owner === 'user' && agents.full && agents.connectedAgents().length > 0;
  Object.assign(featurePages, features.pages);
  // The × on a new tab tile: unpin a shortcut you added, or hide a most-visited site.
  featurePages.system = () => {
    const all = [...tabs.all.values()].filter((t) => !t.internal);
    // The same numbers as the toolbar and the task manager.
    const { memory, cpu } = measure();
    return { memoryMB: memory, cpu, tabs: all.filter((t) => t.owner === 'user').length, asleep: all.filter((t) => t.sleeping).length };
  };
  featurePages.working = () => ({
    agents: agents.connectedAgents(),
    tabs: [...tabs.all.values()].filter((t) => t.owner === 'agent').length,
    recent: agents.log.slice(-3).reverse().map((e) => ({ agent: e.agent, text: `${e.tool} ${e.detail}`.trim().slice(0, 60) })),
  });
  featurePages.removeTile = (url) => {
    const s = store.settings;
    if (s.shortcuts.some((x) => x.url === url)) void applySettings({ shortcuts: s.shortcuts.filter((x) => x.url !== url) });
    else if (plainHost(hostOf(url))) void applySettings({ hiddenSites: [...s.hiddenSites, plainHost(hostOf(url))] });
  };
  const run = features.commands;
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Keiroid',
        submenu: [
          { label: 'New tab', accelerator: 'CmdOrCtrl+T', click: run['new-tab'] },
          { label: 'New private tab', accelerator: 'CmdOrCtrl+Shift+N', click: run['private-tab'] },
          { label: 'Close tab', accelerator: 'CmdOrCtrl+W', click: run['close-tab'] },
          { label: 'Reopen closed tab', accelerator: 'CmdOrCtrl+Shift+T', click: () => reopenClosed() },
          { label: 'Undo last change', click: () => void undoLast() },
          { label: 'Open file', accelerator: 'CmdOrCtrl+O', click: run['open-file'] },
          { label: 'Command palette', accelerator: 'CmdOrCtrl+K', click: run.palette },
          { label: 'Address bar', accelerator: 'CmdOrCtrl+L', click: focusAddress },
          { label: 'Find in page', accelerator: 'CmdOrCtrl+F', click: run.find },
          { label: 'Print', accelerator: 'CmdOrCtrl+P', click: run.print },
          { label: 'Save page as…', click: run['save-page'] },
          { label: 'View page source', accelerator: 'CmdOrCtrl+U', click: run['view-source'] },
          { label: 'Reader mode', accelerator: 'Alt+R', click: run.reader },
          { label: 'Downloads', accelerator: 'CmdOrCtrl+Shift+J', click: run.downloads },
          { label: 'Full screen', accelerator: 'F11', click: run.fullscreen },
          { label: 'Bookmark this page', accelerator: 'CmdOrCtrl+D', click: run.bookmark },
          { label: 'History', accelerator: 'CmdOrCtrl+H', click: run.history },
          { label: 'Bookmarks', accelerator: 'CmdOrCtrl+Shift+O', click: run.bookmarks },
          { label: 'Sidebar', accelerator: 'CmdOrCtrl+Shift+B', click: run.sidebar },
          { label: 'Next tab', accelerator: 'Ctrl+Tab', click: () => tabs.cycle(1) },
          { label: 'Previous tab', accelerator: 'Ctrl+Shift+Tab', click: () => tabs.cycle(-1) },
          { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => { if (tabs.active) tabs.reload(tabs.active); } },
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
                await saveToLake();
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
      {
        // The keys every browser has, with no menu entry of their own (hidden items still answer their keys).
        label: 'Shortcuts',
        visible: false,
        submenu: [
          ...EXTRA_SHORTCUTS.map(({ accelerator, action }) => ({
            label: action, accelerator,
            click: () => {
              const tab = tabs.active;
              if (action === 'reload' && tab) tabs.reload(tab);
              else if (action === 'hard-reload') tab?.wc.reloadIgnoringCache();
              else if (action === 'address') focusAddress();
              else if (action === 'next-tab') tabs.cycle(1);
              else if (action === 'previous-tab') tabs.cycle(-1);
              else if (action === 'close-tab') run['close-tab']();
              else if (action === 'zoom-in') run['zoom-in']();
              else if (action === 'clear-data') tabs.create('keiroid://history');
              else if (action === 'home') void tab?.wc.loadURL(NEW_TAB);
            },
          })),
          ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
            label: `space ${n}`, accelerator: `CmdOrCtrl+Shift+${n}`,
            click: () => { const space = store.settings.spaces[n - 1]; if (space) tabs.showSpace(space.id); },
          })),
          ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
            label: `tab ${n}`, accelerator: `CmdOrCtrl+${n}`,
            click: () => { const id = tabForNumber(tabs.ordered().map((t) => t.id), n); if (id !== undefined) tabs.activate(id); },
          })),
        ],
      },
      { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    ]),
  );

  await ui.webContents.loadFile(path.join(SRC, 'ui', 'index.html'));
  const firstUrl = launchTarget(process.argv.slice(app.isPackaged ? 1 : 2), fs.existsSync) || osOpened.shift();
  const restoring = store.settings.startup === 'restore' ? lastSession.tabs : [];
  if (store.settings.spaces.some((s) => s.id === lastSession.space)) tabs.space = lastSession.space;
  if (restoring.length) tabs.restoreGroups(lastSession.groups);
  // The tab on show may have been an empty one, which isn't kept: then the space's most recent.
  const inSpace = (/** @type {import('./session.js').TabState | undefined} */ t) => Boolean(t) && (t?.space ?? MAIN_SPACE) === tabs.space;
  const shown = inSpace(restoring[lastSession.active]) ? restoring[lastSession.active] : restoring.filter(inSpace).sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0))[0];
  for (const state of restoring) tabs.create(undefined, { restore: state, activate: !firstUrl && state === shown });
  if (firstUrl || !shown) tabs.create(firstUrl ?? NEW_TAB);
  openFromOs = openOutside;
  for (const url of osOpened.splice(0)) openOutside(url);
  if (!store.settings.setupDone) openSettings('setup');

  shields.start([...userSessions.values(), agentSession, privateSession]).catch((error) => console.error('Shields failed to load filter lists:', error));
  const sleepTimer = setInterval(() => {
    // Short on memory: sleep idle tabs after a minute instead of waiting for the setting.
    const low = os.freemem() / os.totalmem() < LOW_MEMORY_SHARE;
    if (store.settings.sleepAfterMin || low) void tabs.sleepIdle(low ? LOW_MEMORY_IDLE_MS : store.settings.sleepAfterMin * 60_000, new Set(measure().processes.filter((p) => p.memory >= HEAVY_MB).map((p) => p.pid)));
    if (store.settings.memoryLimit) {
      const { memory, processes } = measure();
      if (memory > store.settings.memoryLimit) void tabs.sleepOver(memory - store.settings.memoryLimit, new Map(processes.map((p) => [p.pid, p.memory])));
    }
    if (store.settings.archiveHours) void features.spaces.archive();
    if (store.settings.closeAgentTabs) agents.closeFinished();
    void tabs.freezeIdle();
    tabs.layout(false);
  }, 30_000);
  win.on('closed', () => clearInterval(sleepTimer));
  const last = updater.lastOutcome();
  if (last.outcome === 'installed') notices.show({ kind: 'success', title: `Updated to ${app.getVersion()}`, body: 'Keiroid is up to date.', actions: [{ label: 'What’s new', run: () => tabs.create(`${REPO}/releases/tag/v${app.getVersion()}`) }] });
  if (last.outcome === 'failed') notices.show({ kind: 'error', title: `Keiroid ${last.version} didn’t install`, body: 'It downloads again by itself, or get it from the site.', sticky: true, actions: [{ label: 'Download', run: () => tabs.create(`${REPO}/releases/latest`) }] });
  updater.setEnabled(store.settings.autoUpdate);
  if (store.settings.agentsEnabled) agents.start().catch((error) => console.error('Agent server failed to start:', error));
  // Coding apps connected under the old name now point at a program that isn't there. Test runs have their own data
  // folder and must never reach real configs.
  if (app.isPackaged && (!process.env.KEIRO_DATA_DIR || process.env.KEIRO_CONNECT_HOME)) {
    void connect.upgradeRenamed(bridge).then((apps) => {
      if (apps.length) notices.show({ title: `${APP_NAME} is connected again`, body: `Updated ${apps.join(', ')}. Restart them to use it.`, sticky: true });
    });
  }

  app.on('second-instance', (_e, argv) => {
    const url = launchTarget(argv.slice(1), fs.existsSync);
    if (url) return openOutside(url);
    // A second "--background" or "--agent-launch" (an MCP app starting Keiroid again) leaves it as it is.
    if ((argv.includes('--background') || argv.includes('--headless') || argv.includes('--agent-launch'))) return;
    if (background) setBackground(false, 'opened again (second launch)');
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  // --headless (or --background): run without a window; pages still render and agents work as usual. Started by an
  // agent's app: the user's agentLaunch setting decides.
  if (process.argv.includes('--headless') || process.argv.includes('--background')) setBackground(true, 'started headless');
  else if (process.argv.includes('--agent-launch') && store.settings.agentLaunch === 'tray') setBackground(true, 'started by an agent (stay in tray)');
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
  reportCrash?.('Something went wrong. Keiroid kept running.');
});
process.on('unhandledRejection', (error) => console.error('Unhandled rejection in the main process:', error));

if (firstInstance) app.whenReady().then(start).catch((error) => {
  console.error('Keiroid failed to start:', error);
  app.quit();
});
app.on('window-all-closed', () => app.quit());

// Tabs: one WebContentsView each. User tabs use your profile; agent tabs use the separate agent profile.
import { BaseWindow, WebContentsView, clipboard, webContents } from 'electron';
import { EventEmitter } from 'node:events';
import { isGoogleAccounts, leavesSite } from '../shared/privacy.js';
import { NEW_TAB, displayUrl, isFile, isLocalDev, searchFor, toUrl } from '../shared/address.js';
import { MAX_ENTRIES } from './session.js';
import { GROUP_COLORS, MAX_GROUPS, cleanGroup, cleanName, nextColor, stripOrder } from '../shared/groups.js';
import { PEEK_RADIUS, peekRect, splitRects, devtoolsRects, screenRects, DEVTOOLS_MAX } from '../shared/split.js';
import { OVER_IDLE_MS, idleEnough, idleFor, letGo, stoppable } from '../shared/sleep.js';
import { DEFAULT_SCREEN, DOCKS, THROTTLE, cleanScreen, isPlainScreen, screenSize } from '../shared/devices.js';
import * as cdp from './cdp.js';
import { runInPage, watchDocument } from './in-page.js';
import { GUARD_WORLD } from './secrets.js';
import { MAIN_SPACE } from '../shared/spaces.js';

/** @typedef {import('../shared/menu.js').MenuItem} MenuItem */


/**
 * Agent tabs are drawn (under the active tab) while an agent works in them, so input and screenshots work, and for
 * this long after. Then they stop drawing, which frees graphics memory and CPU; the next tool call draws them again.
 */
export const AGENT_PAINT_MS = 10_000;
/**
 * In background mode (the window is invisible) an agent tab kept drawn still makes Chromium composite frames, about a
 * full core of CPU for a static page. There they stop drawing a moment after the last tool call, and wake on the next.
 */
export const AGENT_PAINT_BACKGROUND_MS = 1_500;

/** A request that went wrong. Requests shields blocked on purpose don't count. @param {{ status: number, error: string }} n */
export const isFailed = (n) => (n.error ? n.error !== 'net::ERR_BLOCKED_BY_CLIENT' && n.error !== 'net::ERR_ABORTED' : n.status >= 400);

const LOG_LIMIT = 300;
/** A script world of our own: the page can't see or change what runs there. */
const LINK_WORLD = 1207;
/** A page that goes on this soon after a press on a link was sent there by it. */
const PRESS_MS = 3000;
const BLANK = 'about:blank';
const WAKE_TIMEOUT_MS = 15_000;
/** A page that doesn't answer in this long is left awake. */
const UNSAVED_CHECK_MS = 1500;
/** An agent's tab unused this long stands still. */
const FREEZE_IDLE_MS = Number(process.env.KEIRO_FREEZE_MS) || 60_000;
/** Runs in a page: something typed that a reload would lose, or a picture-in-picture window. Search boxes don't count. */
const UNSAVED = `(() => {
  if (document.pictureInPictureElement) return true;
  const skip = /^(hidden|search|submit|button|reset|image|checkbox|radio|range|color)$/;
  for (const el of document.querySelectorAll('input, textarea')) {
    if (skip.test(el.type) || el.disabled || el.readOnly || /^(searchbox|combobox)$/.test(el.getAttribute('role') ?? '') || el.closest('[role=search]')) continue;
    if (el.value.trim() && el.value !== el.defaultValue) return true;
  }
  const editing = document.activeElement;
  return Boolean(editing?.isContentEditable && editing.textContent.trim());
})()`;
/** Space between the two pages in split view, where the divider is. */
const SPLIT_GAP = 8;
/** The gap between a page and its DevTools, where the UI draws the divider. */
const DEVTOOLS_GAP = 6;

/** @typedef {'user' | 'agent'} Owner */
/** @typedef {{ level: string, text: string, source: string, at: number }} ConsoleEntry */
/** @typedef {{ method: string, url: string, status: number, type: string, error: string, at: number }} NetworkEntry */

/** @template T @param {T[]} list @param {T} item */
function pushCapped(list, item) {
  list.push(item);
  if (list.length > LOG_LIMIT) list.splice(0, list.length - LOG_LIMIT);
}

/** The processes a page is drawn by: its own first, then those of the frames inside it. @param {Electron.WebContents} wc @returns {number[]} */
function processesOf(wc) {
  const main = wc.getOSProcessId();
  return main ? [main, ...wc.mainFrame.framesInSubtree.map((f) => f.osProcessId)] : [];
}

/** What a page was given and says it uses, from its start. @returns {{ given: import('../shared/permissions.js').Kind[], frames: import('../shared/permissions.js').Kind[], fresh: boolean, said: string[] }} */
export const NO_USE = () => ({ given: [], frames: [], fresh: false, said: [] });

/** @param {Tab} tab @param {string} url */
function noteGoogleScope(tab, url) {
  if (!isGoogleAccounts(url)) return;
  const { pathname, searchParams } = new URL(url);
  // Google's own button (gsi) only ever says who you are.
  const scope = pathname.startsWith('/gsi/') ? 'openid email profile' : searchParams.get('scope');
  if (scope !== null) tab.googleScope = scope;
}

export class Tab {
  /** @param {WebContentsView} view @param {Owner} owner @param {string} agent @param {boolean} [incognito] */
  constructor(view, owner, agent, incognito = false) {
    this.view = view;
    this.owner = owner;
    /** A private tab: in-memory profile, never in history or the session file, wiped when the last one closes. */
    this.private = incognito;
    this.pinned = false;
    /** The Settings page (keiroid://settings): a local page with the UI bridge, in its own in-memory session. */
    this.internal = false;
    /** The space it is in (shared/spaces.js); user tabs only. */
    this.space = '';
    /** Which agent opened this tab (agent tabs only). */
    this.agent = agent;
    /** The MCP connection that owns this agent tab: another agent can't list or use it. */
    this.agentId = '';
    /** The tab whose link or window.open made this one (a sign-in popup), so the agent can be told. @type {number | null} */
    this.opener = null;
    /** An agent's script ran on the page shown now (outside localhost). */
    this.scripted = false;
    /** When the mouse or a key was last pressed in it, and when it was last sent somewhere from the address bar. */
    this.pressedAt = 0;
    this.sentAt = 0;
    /** The link under the last press, in a pinned tab. */
    this.pressedLink = '';
    /** Its page stands still until it is used again (freezeIdle). */
    this.frozen = false;
    /** Agent tool calls working in this tab right now. It isn't put to sleep under them. */
    this.busy = 0;
    /** What an app last asked Google for in this tab (an OAuth scope list), and what the user said yes to. */
    this.googleScope = '';
    this.googleAllowed = '';
    /** The agent has been told about this popup. */
    this.announced = false;
    /** Opened for the user alone (a mail with a sign-in link): agents never list or use it, also with full control. */
    this.sealed = false;
    /** A user tab the user has shared with agents. */
    this.shared = false;
    this.favicon = '';
    /** @type {ConsoleEntry[]} */
    this.console = [];
    /** @type {NetworkEntry[]} */
    this.network = [];
    /** The last thing an agent did here, shown in the agent bar. @type {{ agent: string, text: string, at: number } | null} */
    this.activity = null;
    /** Asleep: its page process was shut down to free memory. It reloads when you or an agent come back. */
    this.sleeping = false;
    /** Asleep in a page process that other tabs still use: its page was swapped for an empty one, and `restore` says what it was. */
    this.emptied = false;
    /** Settles once the page is gone (true), or wouldn't go (false). @type {Promise<boolean> | null} */
    this.emptying = null;
    /** Where the empty page is in the tab's history, until it is taken out again; -1 for none. */
    this.blankAt = -1;
    /** Shown over or beside your tabs, and not one of them yet: a preview of a link over the tab `peekOf`, or a page in the small window. @type {'' | 'peek' | 'little'} */
    this.aside = '';
    this.peekOf = 0;
    /** In the small window instead of this one (small-window.js). @type {Electron.BaseWindow | null} */
    this.apart = null;
    /** Popup windows this page has open. */
    this.popups = 0;
    /** Given the camera or microphone since the page opened. */
    this.capturing = false;
    /** The camera, microphone or location it is using now (inUse() in shared/permissions.js). @type {import('../shared/permissions.js').Kind[]} */
    this.using = [];
    this.use = NO_USE();
    this.lastUsed = Date.now();
    /** When the agent that used this tab disconnected (0 while it's still connected). */
    this.agentDone = 0;
    /** History from the last session, not loaded yet: loads when the tab is first shown. @type {import('./session.js').TabState | null} */
    this.restore = null;
    /** The tab group it belongs to (user tabs only). @type {string | null} */
    this.group = null;
    /** DevTools for this page, docked beside it in the same tab. @type {WebContentsView | null} */
    this.devtools = null;
    /** Screen mode while DevTools are open (device, scheme, throttling). @type {import('../shared/devices.js').Screen} */
    this.screen = { ...DEFAULT_SCREEN };
    /** The device scale last sent to the page, so layout changes resend it only when it moves. */
    this.screenScale = 0;
  }
  get wc() {
    return this.view.webContents;
  }
  get id() {
    return this.view.webContents.id;
  }
}

export class Tabs extends EventEmitter {
  /**
   * @param {Electron.BaseWindow} win
   * @param {{ user: Electron.Session, agent: Electron.Session, private: Electron.Session }} sessions
   */
  constructor(win, sessions) {
    super();
    this.win = win;
    this.sessions = sessions;
    /** Default engine and custom engines for typed searches; main sets this. @type {() => import('../shared/address.js').SearchOptions} */
    this.searchOptions = () => ({});
    /** Background for sign-in popups before their page paints (main sets it to the theme's). @type {() => string} */
    this.popupBackground = () => '#ffffff';
    /** Set by main: the Settings page and the preload that gives it the UI bridge. @type {{ file: string, preload: string } | null} */
    this.internalPage = null;
    /** @type {Map<number, Tab>} */
    this.all = new Map();
    /** Tab groups by id. @type {Map<string, import('../shared/groups.js').Group>} */
    this.groups = new Map();
    this.nextGroup = 1;
    /** The space on show. */
    this.space = MAIN_SPACE;
    /** Every space, and the profile a space's pages use: main sets both. @type {() => import('../shared/spaces.js').Space[]} */
    this.spaces = () => [];
    /** @type {(space: string) => Electron.Session} */
    this.sessionFor = () => sessions.user;
    /** @type {number | null} */
    this.activeId = null;
    /** When a tab was last switched to. */
    this.switchedAt = 0;
    /** A preview to close now that another tab is on show. */
    this.dropped = 0;
    /** Where web content goes, measured by the UI. */
    this.bounds = { x: 0, y: 80, width: 800, height: 600 };
    /** @type {NodeJS.Timeout | undefined} */
    this.changeTimer = undefined;
    for (const s of [sessions.user, sessions.agent, sessions.private]) this.watchNetwork(s);
    /** The tab showing a page in fullscreen (a video, say), which then covers the whole window. @type {number | null} */
    this.fullscreenId = null;
    /** Split view: two tabs side by side, shown while either is the active tab. @type {{ left: number, right: number, ratio: number } | null} */
    this.split = null;
    /** DevTools' share of a tab's area, the same for every tab. */
    this.devtoolsShare = 0.36;
    /** Where DevTools dock in every tab. @type {'auto' | 'right' | 'bottom' | 'left'} */
    this.devtoolsDock = 'auto';
    /** Extra right-click items main adds (reader mode and the like). @type {(tab: Tab, params: Electron.ContextMenuParams) => MenuItem[]} */
    this.pageMenu = () => [];
    /** Draws a menu (main sets this to Keiroid's own menus). @type {(items: MenuItem[], at: { x: number, y: number }, options?: { returnTo?: Electron.WebContents }) => void} */
    this.showMenu = () => {};
    /** The window is running without a screen (tray/headless): agent tabs stop painting sooner. */
    this.backgroundMode = false;
    /** @type {NodeJS.Timeout | undefined} */
    this.paintTimer = undefined;
    /** Screenshots in hidden-window mode that have briefly shown the window to draw a frame. */
    this.captureDepth = 0;
    /** Whether a popup from this (user) tab should become a tab: set by main while an agent with full control is connected. @type {(tab: Tab) => boolean} */
    this.popupAsTab = () => false;
    /** Opens DevTools docked beside the page (main sets this). @type {(tab: Tab, at?: { x: number, y: number }) => void} */
    this.inspect = () => {};
    win.on('resize', () => {
      const tab = this.fullscreenId === null ? undefined : this.all.get(this.fullscreenId);
      if (tab) tab.view.setBounds(this.fullBounds());
    });
  }

  /** @param {Electron.Session} s */
  watchNetwork(s) {
    /** @param {Electron.OnCompletedListenerDetails | Electron.OnErrorOccurredListenerDetails} d @param {string} error */
    const log = (d, error) => {
      const tab = d.webContentsId === undefined ? undefined : this.all.get(d.webContentsId);
      if (!tab) return;
      const status = 'statusCode' in d ? d.statusCode : 0;
      const entry = { method: d.method, url: d.url, status, type: d.resourceType, error, at: Date.now() };
      pushCapped(tab.network, entry);
      if (isFailed(entry)) this.changedSoon();
    };
    s.webRequest.onCompleted((d) => log(d, ''));
    s.webRequest.onErrorOccurred((d) => log(d, d.error));
  }

  /**
   * @param {string} url
   * @param {{ owner?: Owner, agent?: string, agentId?: string, activate?: boolean, restore?: import('./session.js').TabState, incognito?: boolean, internal?: string, adopt?: Electron.WebContents, space?: string }} [options]  adopt: a page Chromium already made for a popup, which keeps its link to the page that opened it. internal: open the Settings page at this #section. agentId: the MCP connection that owns an agent tab.
   */
  create(url = NEW_TAB, { owner = 'user', agent = '', agentId = '', activate = true, restore, incognito = false, internal, adopt, space } = {}) {
    const isPrivate = owner === 'user' && incognito;
    const place = [restore?.space, space, this.space].find((id) => id && this.spaces().some((s) => s.id === id)) ?? MAIN_SPACE;
    if (internal !== undefined && !this.internalPage) throw new Error('No settings page');
    const view = adopt ? new WebContentsView({ webContents: adopt }) : new WebContentsView({
      webPreferences: internal !== undefined ? { partition: 'keiro-internal', preload: this.internalPage?.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false } : {
        // No "persist:" prefix: the private profile lives in memory only.
        session: owner === 'agent' ? this.sessions.agent : isPrivate ? this.sessions.private : this.sessionFor(place),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // Agent tabs keep running at full speed in the background.
        backgroundThrottling: true,
        // Agent tabs don't start media by themselves: they cost decoders and memory for nothing an agent asked for.
        autoplayPolicy: owner === 'agent' ? 'document-user-activation-required' : 'no-user-gesture-required',
        // Spellcheck downloads dictionaries from Google and keeps them in memory.
        spellcheck: false,
      },
    });
    const tab = new Tab(view, owner, agent, isPrivate);
    tab.agentId = agentId;
    if (owner === 'user') tab.space = place;
    tab.internal = internal !== undefined;
    this.all.set(tab.id, tab);
    // Agent tabs stay "visible" underneath the active tab: hidden pages get no input and no paint, so agents
    // couldn't click or screenshot them. They sit just above the UI (index 1), below the tab you're looking at.
    view.setVisible(owner === 'agent');
    view.setBounds(this.bounds);
    this.win.contentView.addChildView(view, owner === 'agent' ? this.belowActive() : undefined);
    this.wire(tab);
    if (restore) {
      // Restored tabs wait asleep until shown, so a restart with many tabs doesn't load them all at once.
      tab.restore = restore;
      tab.pinned = restore.pinned === true;
      if (restore.usedAt) tab.lastUsed = Math.min(restore.usedAt, Date.now());
      if (owner === 'user' && !tab.pinned && restore.group && this.groups.has(restore.group)) tab.group = restore.group;
      tab.sleeping = true;
    } else if (tab.internal && this.internalPage) {
      // It stays on its own page: no links, no popups, only #section changes.
      tab.wc.on('will-navigate', (e) => e.preventDefault());
      // Loads started from main (back, reload, a future feature) bypass will-navigate: never stay on another page.
      const page = this.internalPage.file;
      tab.wc.on('did-navigate', (_e, url) => {
        if (!isFile(url, page)) void tab.wc.loadFile(page).catch(() => {});
      });
      tab.wc.setWindowOpenHandler(() => ({ action: 'deny' }));
      tab.wc.on('did-finish-load', () => this.emit('internal-ready', tab));
      void tab.wc.loadFile(this.internalPage.file, { hash: internal || '' }).catch(() => {});
    } else if (!adopt) void tab.wc.loadURL(url).catch(() => {}); // Chromium loads an adopted page itself.
    if (activate) this.activate(tab.id);
    else this.changed();
    return tab;
  }

  /** @param {Tab} tab */
  wire(tab) {
    const { wc, id } = tab;
    const changed = () => this.changed();
    watchDocument(wc);
    wc.on('page-title-updated', () => {
      if (tab.emptied) return;
      this.emit('titled', tab);
      changed();
    });
    wc.on('did-start-loading', changed);
    wc.on('audio-state-changed', changed);
    wc.on('found-in-page', (_e, result) => this.emit('found', tab, result));
    // keiroid://settings/<section> from Keiroid's own pages (the new tab's Customize gear) opens the Settings tab.
    // Only keiroid:// pages may: a web page linking there does nothing.
    wc.on('will-navigate', (e) => {
      if (!e.url.startsWith('keiroid://settings')) return;
      e.preventDefault();
      if (tab.owner === 'user' && e.initiator?.url.startsWith('keiroid://')) this.emit('open-settings', new URL(e.url).pathname.slice(1));
    });
    // In split view, clicking or focusing a page makes it the active tab (the address bar follows).
    const takeFocus = () => {
      if (this.active?.aside === 'peek' && this.active.peekOf === tab.id) return this.activate(tab.id);
      if (this.splitShown() && this.inSplit(tab) && this.activeId !== tab.id) {
        this.activeId = tab.id;
        tab.lastUsed = Date.now();
        this.changed();
      }
    };
    wc.on('focus', takeFocus);
    wc.on('input-event', (_e, input) => {
      if (input.type !== 'mouseDown' && !/keydown/i.test(input.type)) return;
      tab.pressedAt = Date.now();
      tab.pressedLink = '';
      if (input.type !== 'mouseDown') return;
      if (tab.pinned && this.peekPinned()) void this.linkUnder(tab, /** @type {Electron.MouseInputEvent} */ (input));
      takeFocus();
    });
    wc.on('will-navigate', (e) => {
      if (!e.isMainFrame || !this.leavesPinned(tab, e.url)) return;
      e.preventDefault();
      this.peek(tab, e.url);
    });
    wc.on('enter-html-full-screen', () => this.setFullscreen(tab, true));
    wc.on('leave-html-full-screen', () => this.setFullscreen(tab, false));
    wc.on('did-stop-loading', () => {
      if (!tab.emptied) this.dropBlank(tab);
      changed();
    });
    wc.on('page-favicon-updated', (_e, favicons) => {
      tab.favicon = favicons.find((f) => /^(https|data):/.test(f)) ?? '';
      if (tab.favicon) this.emit('favicon', tab);
      changed();
    });
    wc.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) {
        if (!tab.emptied) {
          tab.console = [];
          tab.network = [];
          tab.favicon = '';
        }
        this.emit('navigated', tab);
      }
    });
    // An app's request to Google is only in the first address: the pages after it, where someone clicks Continue, don't say.
    wc.on('did-start-navigation', (d) => { if (d.isMainFrame) noteGoogleScope(tab, d.url); });
    wc.on('did-redirect-navigation', (d) => { if (d.isMainFrame) noteGoogleScope(tab, d.url); });
    const visited = () => {
      if (tab.emptied) return;
      this.dropBlank(tab);
      this.emit('visited', tab);
      changed();
    };
    wc.on('did-navigate', () => { tab.scripted = false; if (!tab.emptied) this.emit('document', tab); });
    wc.on('did-navigate', visited);
    wc.on('did-navigate-in-page', (_e, _url, isMainFrame) => (isMainFrame ? visited() : changed()));
    wc.on('console-message', (event) => {
      if (event.message.startsWith('%cElectron Security Warning') || event.message.startsWith('Electron Security Warning')) return; // dev builds only, not the page's
      pushCapped(tab.console, { level: event.level, text: event.message.slice(0, 2000), source: `${event.sourceId}:${event.lineNumber}`, at: Date.now() });
      if (event.level === 'error') this.changedSoon();
    });
    wc.on('render-process-gone', (_e, details) => {
      if (tab.sleeping) return changed();
      pushCapped(tab.console, { level: 'error', text: `The page crashed (${details.reason})`, source: '', at: Date.now() });
      changed();
    });
    wc.on('input-event', (_e, input) => {
      if (tab.aside === 'peek' && /keydown/i.test(input.type) && /** @type {any} */ (input).key === 'Escape' && tab.id !== this.fullscreenId) setImmediate(() => this.close(tab.id));
    });
    wc.setWindowOpenHandler(({ url, disposition, features }) => {
      const web = /^https?:/.test(url);
      // Shift+click on a link: only a script asks for a window with a size or a name of its own.
      if (web && tab.owner === 'user' && disposition === 'new-window' && !features && !tab.apart) {
        this.peek(tab, url);
        return { action: 'deny' };
      }
      if (web && disposition === 'foreground-tab' && this.leavesPinned(tab, url)) {
        this.peek(tab, url);
        return { action: 'deny' };
      }
      // Real popups (window.open with a size) from the user's tabs open as popups. While an agent drives this tab (full
      // control) a popup becomes a tab instead, which the agent can reach.
      if (web && tab.owner === 'user' && disposition === 'new-window' && !tab.scripted && !this.popupAsTab(tab)) {
        return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 720, autoHideMenuBar: true, backgroundColor: this.popupBackground() } };
      }
      const open = (/** @type {Electron.WebContents | undefined} */ adopt) => {
        const child = this.create(url, { ...this.lineage(tab), activate: tab.owner === 'user' && disposition !== 'background-tab', adopt });
        child.opener = tab.id;
        if (tab.apart) this.emit('popup', child);
        return child.wc;
      };
      // The new tab stays linked to this page (window.opener): "Sign in with Google / GitHub / Apple" reports back through it.
      // Not after an agent's script ran here: it could keep hold of the new page and read what is typed there.
      if (web && disposition !== 'background-tab' && !tab.scripted) {
        return { action: 'allow', outlivesOpener: true, createWindow: (options) => open(/** @type {{ webContents?: Electron.WebContents }} */ (options).webContents) };
      }
      if (web || url.startsWith('keiroid:')) open(undefined);
      return { action: 'deny' };
    });
    // A page that closes itself (a finished sign-in) takes its tab with it, and you are back where you started it.
    wc.once('destroyed', () => {
      if (this.all.get(id) !== tab || this.win.isDestroyed()) return;
      const back = this.activeId === id && tab.opener !== null && this.all.has(tab.opener) ? tab.opener : null;
      this.close(id);
      if (back !== null) this.activate(back);
    });
    wc.on('context-menu', (_e, params) => this.contextMenu(tab, params));
    // A sign-in popup stays a popup: anything it opens goes to a normal tab.
    wc.on('did-create-window', (popup) => {
      tab.popups++;
      popup.once('closed', () => { tab.popups--; });
      popup.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https?:/.test(url)) this.create(url, { incognito: tab.private });
        return { action: 'deny' };
      });
    });
  }

  /**
   * DevTools docked inside the tab, on the right of the page (under it when the window is narrow), the way Chrome does it.
   * DevTools draws into a view of ours, so it moves, hides and closes with its tab and never opens a window.
   * With a point it selects the element there (Inspect). Calling it again with no point closes it.
   * @param {Tab} target @param {{ x: number, y: number }} [at]
   */
  openDevTools(target, at) {
    const wc = target.wc;
    if (wc.isDestroyed()) return;
    if (target.devtools && !at) return this.closeDevTools(target);
    if (target.sleeping) void this.wake(target);
    if (!target.devtools) {
      const view = new WebContentsView();
      view.setBackgroundColor('#00000000');
      target.devtools = view;
      wc.setDevToolsWebContents(view.webContents);
      wc.once('devtools-closed', () => this.dropDevTools(target));
      wc.openDevTools({ mode: 'detach', activate: true });
      this.win.contentView.addChildView(view, this.win.contentView.children.indexOf(target.view) + 1);
      this.layout();
      this.changed();
    }
    if (at) wc.inspectElement(Math.round(at.x), Math.round(at.y));
  }

  /** @param {Tab} tab */
  closeDevTools(tab) {
    if (!tab.wc.isDestroyed() && tab.wc.isDevToolsOpened()) tab.wc.closeDevTools();
    this.dropDevTools(tab);
  }

  /** Take a tab's DevTools view away (DevTools closed, or the tab did). @param {Tab} tab */
  dropDevTools(tab) {
    const view = tab.devtools;
    if (!view) return;
    tab.devtools = null;
    // Screen modes belong to DevTools: closing it gives the page its own screen back.
    if (!isPlainScreen(tab.screen) && !tab.wc.isDestroyed()) {
      tab.screen = { ...DEFAULT_SCREEN };
      void this.applyScreen(tab);
    }
    this.win.contentView.removeChildView(view);
    // Closed on the next turn: right after closeDevTools the frontend still belongs to DevTools and ignores close().
    const frontend = view.webContents;
    setTimeout(() => { if (!frontend.isDestroyed()) frontend.close(); }, 0);
    if (this.all.has(tab.id)) {
      this.layout(false);
      this.changed();
    }
  }

  /** @param {Tab} tab @param {Electron.ContextMenuParams} params */
  contextMenu(tab, params) {
    /** @type {MenuItem[]} */
    const items = [];
    const wc = tab.wc;
    const edit = params.editFlags;
    const web = (/** @type {string} */ u) => /^https?:/.test(u);
    const user = tab.owner === 'user';
    if (params.linkURL) {
      items.push(
        ...(user && web(params.linkURL) && !tab.apart ? [{ label: 'Preview link', icon: 'eye', accelerator: 'Shift+Click', click: () => this.peek(tab, params.linkURL) }] : []),
        { label: 'Open link in new tab', icon: 'plus', click: () => this.create(params.linkURL, { ...this.lineage(tab), activate: false }) },
        ...(user && !tab.private ? [{ label: 'Open link in private tab', icon: 'mask', click: () => this.create(params.linkURL, { incognito: true }) }] : []),
        { label: 'Copy link', icon: 'copy', click: () => clipboard.writeText(params.linkURL) },
        ...(user && web(params.linkURL) ? [{ label: 'Save link as…', icon: 'download', click: () => tab.wc.downloadURL(params.linkURL) }] : []),
        { type: 'separator' },
      );
    }
    if (params.mediaType === 'image' && params.srcURL) {
      items.push(
        { label: 'Open image in new tab', icon: 'external', enabled: web(params.srcURL), click: () => this.create(params.srcURL, { ...this.lineage(tab), activate: false }) },
        ...(user ? [{ label: 'Save image as…', icon: 'download', click: () => tab.wc.downloadURL(params.srcURL) }] : []),
        { label: 'Copy image', icon: 'copy', click: () => tab.wc.copyImageAt(params.x, params.y) },
        { label: 'Copy image address', click: () => clipboard.writeText(params.srcURL) },
        { type: 'separator' },
      );
    }
    if (params.mediaType === 'video') {
      const x = Math.round(params.x);
      const y = Math.round(params.y);
      items.push(
        { label: 'Picture in picture', icon: 'window', click: () => void tab.wc.executeJavaScript(`(() => {
          const all = [...document.querySelectorAll('video')];
          const v = all.find((v) => { const r = v.getBoundingClientRect(); return ${x} >= r.left && ${x} <= r.right && ${y} >= r.top && ${y} <= r.bottom; }) ?? all[0];
          if (!v) return false;
          return (document.pictureInPictureElement === v ? document.exitPictureInPicture() : v.requestPictureInPicture()).then(() => true, () => false);
        })()`, true).catch(() => {}) },
        { label: params.mediaFlags.isLooping ? 'Stop looping' : 'Loop', click: () => tab.wc.executeJavaScript(`(() => { const v = document.elementFromPoint(${x}, ${y})?.closest('video') ?? document.querySelector('video'); if (v) v.loop = !v.loop; })()`).catch(() => {}) },
        ...(user && web(params.srcURL) ? [{ label: 'Save video as…', icon: 'download', click: () => tab.wc.downloadURL(params.srcURL) }] : []),
        ...(web(params.srcURL) ? [{ label: 'Copy video address', click: () => clipboard.writeText(params.srcURL) }] : []),
        { type: 'separator' },
      );
    }
    const selection = params.selectionText.trim();
    const copy = { label: 'Copy', icon: 'copy', accelerator: 'CmdOrCtrl+C', enabled: edit.canCopy, click: () => wc.copy() };
    if (params.isEditable) {
      items.push(
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', enabled: edit.canUndo, click: () => wc.undo() },
        { label: 'Redo', accelerator: 'CmdOrCtrl+Shift+Z', enabled: edit.canRedo, click: () => wc.redo() },
        { type: 'separator' },
        { label: 'Cut', accelerator: 'CmdOrCtrl+X', enabled: edit.canCut, click: () => wc.cut() },
        copy,
        { label: 'Paste', accelerator: 'CmdOrCtrl+V', enabled: edit.canPaste, click: () => wc.paste() },
        { label: 'Paste as plain text', accelerator: 'CmdOrCtrl+Shift+V', enabled: edit.canPaste, click: () => wc.pasteAndMatchStyle() },
        { label: 'Select all', accelerator: 'CmdOrCtrl+A', enabled: edit.canSelectAll, click: () => wc.selectAll() },
      );
    }
    else if (selection) {
      const short = selection.length > 28 ? `${selection.slice(0, 28)}…` : selection;
      items.push(copy, { label: `Search for “${short}”`, icon: 'search', click: () => this.create(searchFor(selection.slice(0, 1000), this.searchOptions()), { ...this.lineage(tab) }) });
    } else if (!params.linkURL && params.mediaType === 'none') {
      items.push(
        { label: 'Back', icon: 'back', accelerator: 'Alt+Left', enabled: tab.wc.navigationHistory.canGoBack(), click: () => tab.wc.navigationHistory.goBack() },
        { label: 'Forward', icon: 'forward', accelerator: 'Alt+Right', enabled: tab.wc.navigationHistory.canGoForward(), click: () => tab.wc.navigationHistory.goForward() },
        { label: 'Reload', icon: 'reload', accelerator: 'CmdOrCtrl+R', click: () => this.reload(tab) },
        { type: 'separator' },
        { label: 'Print…', icon: 'print', accelerator: 'CmdOrCtrl+P', click: () => tab.wc.print() },
      );
    }
    const extra = this.pageMenu(tab, params);
    if (extra.length) items.push({ type: 'separator' }, ...extra);
    items.push({ type: 'separator' }, { label: 'Inspect', icon: 'code', click: () => this.inspect(tab, { x: params.x, y: params.y }) });
    // params.x/y are in the page; the menu view covers the window.
    const box = tab.view.getBounds();
    this.showMenu(items, { x: box.x + params.x, y: box.y + params.y }, { returnTo: wc });
  }

  /** @param {number} id */
  get(id) {
    return this.all.get(id);
  }

  get active() {
    return this.activeId === null ? undefined : this.all.get(this.activeId);
  }

  /**
   * Put a tab before another (or last with `null`): dragging a tab in the strip. Only user tabs move.
   * @param {number} id @param {number | null} beforeId
   */
  move(id, beforeId) {
    const tab = this.all.get(id);
    if (!tab || tab.owner !== 'user' || id === beforeId || (beforeId !== null && !this.all.has(beforeId))) return;
    const entries = [...this.all].filter(([key]) => key !== id);
    const at = beforeId === null ? entries.length : entries.findIndex(([key]) => key === beforeId);
    entries.splice(at, 0, [id, tab]);
    this.all = new Map(entries);
    this.changed();
  }

  /** @param {number} id */
  activate(id) {
    const next = this.all.get(id);
    if (!next) return;
    const previous = this.active;
    if (previous && previous !== next && previous.aside === 'peek' && next.peekOf !== previous.id) this.dropped = previous.id;
    if (previous && previous !== next && this.fullscreenId === previous.id) void previous.wc.executeJavaScript('document.exitFullscreen()', true).catch(() => {});
    if (next.apart) this.emit('activated', next);
    if (next.owner === 'user') this.space = next.space;
    this.activeId = id;
    next.lastUsed = Date.now();
    this.switchedAt = next.lastUsed;
    if (next.sleeping) void this.wake(next);
    void this.thaw(next);
    this.layout();
    this.changed();
    // A preview is over once you look at something else.
    const { dropped } = this;
    this.dropped = 0;
    if (dropped) this.close(dropped);
  }

  /** Look at a link without leaving the page: a tab shown over it, until Esc, a click beside it, or another tab. @param {Tab} tab @param {string} url */
  peek(tab, url) {
    const over = tab.aside === 'peek' ? this.all.get(tab.peekOf) ?? tab : tab;
    const child = this.create(url, { ...this.lineage(tab), activate: false });
    child.aside = 'peek';
    child.peekOf = over.id;
    child.view.setBorderRadius(PEEK_RADIUS);
    this.activate(child.id);
    return child;
  }

  /** Whether links to other sites in a pinned tab open over it. Set by main. */
  peekPinned = () => false;

  /** Notes the link that is being clicked: only a click on a link leaves a pinned tab, never a page's own redirect. @param {Tab} tab @param {{ x: number, y: number }} at */
  async linkUnder(tab, { x, y }) {
    const press = tab.pressedAt;
    const zoom = tab.wc.getZoomFactor();
    const href = await tab.wc.executeJavaScriptInIsolatedWorld(LINK_WORLD, [{ code: `(() => {
      let el = document.elementFromPoint(${Number(x) / zoom}, ${Number(y) / zoom});
      while (el?.shadowRoot?.elementFromPoint(${Number(x) / zoom}, ${Number(y) / zoom})) { const inner = el.shadowRoot.elementFromPoint(${Number(x) / zoom}, ${Number(y) / zoom}); if (inner === el) break; el = inner; }
      return el?.closest('a[href]')?.href ?? '';
    })()` }]).catch(() => '');
    if (tab.pressedAt === press) tab.pressedLink = typeof href === 'string' ? href : '';
  }

  /** A clicked link in a pinned tab that goes to another site. Sign-ins go on in the tab: they report back to it. @param {Tab} tab @param {string} url */
  leavesPinned(tab, url) {
    if (!tab.pinned || tab.owner !== 'user' || tab.busy || !this.peekPinned() || !tab.pressedLink || Date.now() - tab.pressedAt > PRESS_MS) return false;
    return url === tab.pressedLink && leavesSite(tab.wc.getURL(), url);
  }

  /** A preview, or the page in the small window, becomes a tab like the others. @param {Tab} tab */
  keep(tab) {
    if (!tab.aside) return;
    const over = this.all.get(tab.peekOf);
    tab.aside = '';
    tab.peekOf = 0;
    tab.view.setBorderRadius(0);
    if (over && !over.pinned) this.moveAfter(tab, over);
    this.activate(tab.id);
  }

  /** A tab comes back from the small window. @param {Tab} tab */
  takeBack(tab) {
    if (this.win.isDestroyed() || !this.all.has(tab.id)) return;
    this.win.contentView.addChildView(tab.view, tab.id === this.activeId ? undefined : this.belowActive());
    this.layout(false);
  }

  /** Where to put a view so it sits right under the tab you are looking at. */
  belowActive() {
    const children = this.win.contentView.children;
    const active = this.active?.view;
    const index = active ? children.indexOf(active) : -1;
    return index > 0 ? index : children.length;
  }

  /**
   * Move a background tab to just under the active tab. A page fully covered by other tabs stops painting,
   * so an agent tab buried under older agent tabs can't be screenshotted.
   * @param {Tab} tab
   */
  raise(tab) {
    if (tab.id === this.activeId || tab.apart) return;
    if (!tab.view.getVisible()) {
      // It stopped drawing while idle (AGENT_PAINT_MS): draw it again from scratch.
      tab.view.setVisible(true);
      tab.wc.invalidate();
    }
    this.win.contentView.removeChildView(tab.view);
    this.win.contentView.addChildView(tab.view, this.belowActive());
    this.schedulePaintIdle();
  }

  /** How long an unused agent tab stays drawn in the current mode. @returns {number} */
  paintKeepMs() {
    return this.backgroundMode ? AGENT_PAINT_BACKGROUND_MS : AGENT_PAINT_MS;
  }

  /** Tabs drawn in a window of their own while someone takes their picture. @type {Map<number, { host: Electron.BaseWindow, users: number }>} */
  borrowed = new Map();

  /**
   * Windows draws nothing in a minimised window. So the page moves to an unseen one for the picture, and the user's
   * window stays as it is. @param {Tab} tab @returns {() => void}
   */
  borrow(tab) {
    let loan = this.borrowed.get(tab.id);
    if (!loan) {
      const { width, height } = tab.view.getBounds();
      const host = new BaseWindow({ width: Math.max(1, width), height: Math.max(1, height), show: false, frame: false, skipTaskbar: true, focusable: false, opacity: 0 });
      host.setIgnoreMouseEvents(true);
      loan = { host, users: 0 };
      this.borrowed.set(tab.id, loan);
      tab.apart = host;
      host.contentView.addChildView(tab.view);
      tab.view.setBounds({ x: 0, y: 0, width, height });
      tab.view.setVisible(true);
      host.showInactive();
    }
    const { host } = loan;
    loan.users++;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      if (--loan.users) return;
      this.borrowed.delete(tab.id);
      if (tab.apart === host) {
        tab.apart = null;
        if (this.all.has(tab.id)) {
          host.contentView.removeChildView(tab.view);
          this.takeBack(tab);
        }
      }
      if (!host.isDestroyed()) host.destroy();
    };
  }

  /**
   * For a screenshot while the window is hidden: a hidden window draws no frames, so show it transparent and off the
   * taskbar for the capture (nothing visible, no focus change), then hide it again. Returns a function that puts it
   * back. Not needed when the window is visible already.
   * @param {Tab} tab
   * @returns {() => void}
   */
  beginCapture(tab) {
    const win = this.win;
    if (win.isDestroyed()) return () => {};
    if (!this.backgroundMode) return this.borrowed.has(tab.id) || (win.isMinimized() && !tab.apart) ? this.borrow(tab) : () => {};
    this.captureDepth++;
    if (!win.isVisible()) {
      win.setOpacity(0);
      win.setSkipTaskbar(true);
      win.setIgnoreMouseEvents(true);
      win.showInactive();
    }
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.captureDepth = Math.max(0, this.captureDepth - 1);
      // Hide again only if the user hasn't brought the window back in the meantime, and no other capture is running.
      if (this.captureDepth === 0 && this.backgroundMode && !win.isDestroyed() && win.isVisible()) win.hide();
    };
  }

  /**
   * Hide agent views once their paint window runs out, without waiting for the 30 s maintenance tick: a kept-drawn
   * agent tab is continuously composited, which costs CPU and GPU memory. The next tool call raises it again.
   * @param {number} [delay]
   */
  schedulePaintIdle(delay) {
    clearTimeout(this.paintTimer);
    if (this.win.isDestroyed()) return;
    const keep = this.paintKeepMs();
    const now = Date.now();
    const waiting = [...this.all.values()].filter((t) => t.owner === 'agent' && !t.sleeping && t.id !== this.activeId && !t.apart && t.view.getVisible());
    if (!waiting.length) return;
    // Wait until the earliest deadline, or the given delay when one is passed.
    const until = waiting.reduce((soonest, t) => Math.min(soonest, t.lastUsed + keep), Infinity);
    const ms = Math.max(20, Math.min(delay ?? Infinity, until - now + 20));
    this.paintTimer = setTimeout(() => {
      this.paintTimer = undefined;
      if (this.win.isDestroyed()) return;
      this.layout(false);
      this.schedulePaintIdle();
    }, Math.min(ms, 60_000));
  }

  /** @param {number} id */
  close(id, keep = true) {
    const tab = this.all.get(id);
    if (!tab) return;
    if (keep && tab.owner === 'user' && !tab.private && !tab.internal && tab.wc && !tab.wc.isDestroyed()) this.emit('closed', this.historyOf(tab));
    if (this.fullscreenId === id) this.setFullscreen(tab, false);
    const order = [...this.all.keys()];
    const index = order.indexOf(id);
    this.all.delete(id);
    this.dropDevTools(tab);
    (tab.apart ?? this.win).contentView.removeChildView(tab.view);
    if (tab.wc && !tab.wc.isDestroyed()) tab.wc.close();
    if (tab.group) this.dropEmptyGroups();
    if (this.split && (this.split.left === id || this.split.right === id)) {
      this.split = null;
      this.layout();
    }
    // The last private tab closed: forget everything the private profile kept.
    if (tab.private && ![...this.all.values()].some((t) => t.private)) {
      void this.sessions.private.clearStorageData().catch(() => {});
      void this.sessions.private.clearCache().catch(() => {});
    }
    if (this.activeId === id) {
      this.activeId = null;
      const mine = (/** @type {number} */ k) => this.all.get(k)?.owner === 'user' && this.all.get(k)?.space === this.space && !this.all.get(k)?.aside;
      const neighbour = this.all.has(tab.peekOf) ? tab.peekOf : order.slice(0, index).reverse().find(mine) ?? order.find(mine);
      if (neighbour !== undefined) this.activate(neighbour);
      else this.create();
    }
    // Every tab, any owner: whatever main keeps per tab is dropped.
    this.emit('removed', id);
    this.changed();
  }

  /**
   * Put background tabs to sleep after they sit unused, the way Chrome discards tabs: the page's process is shut down
   * and the tab keeps its title, address and history. Skips tabs on screen, playing sound, loading, inspected, not on the
   * web, or with something typed in them.
   * @param {number} idleMs @param {Set<number>} [heavy]  Page processes using a lot: their tabs sleep sooner.
   */
  async sleepIdle(idleMs, heavy = new Set()) {
    const idle = () => [...this.all.values()].filter((t) => idleEnough(this.sleepFacts(t), idleFor(idleMs, heavy.has(t.wc.getOSProcessId())), Date.now()));
    const unsaved = new Set();
    await Promise.all(idle().map(async (tab) => { if (await this.holdsWork(tab)) unsaved.add(tab.id); }));
    // Asked again: a tab may have been opened or used while the pages answered.
    this.sleepTabs(idle().filter((t) => !unsaved.has(t.id)));
  }

  /**
   * Agent tabs nobody used for a while stand still: no timers, no animations, no CPU. The page stays as it is, and goes on
   * with the next tool call or when you look at it. Pages on this computer keep going: they may be what is being built.
   * @param {number} [idleMs]
   */
  async freezeIdle(idleMs = FREEZE_IDLE_MS) {
    for (const tab of this.all.values()) {
      if (tab.frozen || tab.owner !== 'agent' || !idleEnough(this.sleepFacts(tab), idleMs, Date.now()) || isLocalDev(tab.wc.getURL())) continue;
      tab.frozen = true;
      tab.view.setVisible(false); // a page that is drawn can't stand still
      await cdp.standStill(tab.wc, true).catch(() => { tab.frozen = false; });
    }
  }

  /** @param {Tab} tab */
  async thaw(tab) {
    if (!tab.frozen) return;
    tab.frozen = false;
    if (!tab.wc.isDestroyed()) await cdp.standStill(tab.wc, false).catch(() => {});
  }

  /** Over the memory limit: the tabs unused for longest sleep until the rest fits. @param {number} over  MB above it. @param {Map<number, number>} memory  MB by process. */
  async sleepOver(over, memory) {
    /** @type {Map<number, Tab[]>} */
    const pages = new Map();
    for (const tab of this.all.values()) if (!tab.sleeping && !tab.wc.isDestroyed()) pages.set(tab.wc.getOSProcessId(), [...(pages.get(tab.wc.getOSProcessId()) ?? []), tab]);
    const may = (/** @type {Tab} */ t) => idleEnough(this.sleepFacts(t), OVER_IDLE_MS, Date.now());
    const free = [];
    for (const [pid, tabs] of pages) {
      if (!tabs.every(may) || (await Promise.all(tabs.map((t) => this.holdsWork(t)))).some(Boolean)) continue;
      free.push({ pid, memory: memory.get(pid) ?? 0, lastUsed: Math.max(...tabs.map((t) => t.lastUsed)) });
    }
    // Asked again: a tab may have been used while the pages answered.
    this.sleepTabs([...letGo(free, over)].flatMap((pid) => pages.get(pid) ?? []).filter((t) => this.all.has(t.id) && may(t)));
  }

  /** @param {Tab} tab @returns {import('../shared/sleep.js').TabFacts} */
  sleepFacts(tab) {
    const { wc } = tab;
    return {
      sleeping: tab.sleeping, onScreen: this.onScreen(tab) && (Boolean(tab.apart) || !this.unseen), waiting: this.waitedOn(tab), busy: tab.busy > 0, lastUsed: tab.lastUsed, url: wc.getURL(),
      loading: wc.isLoading(), audible: wc.isCurrentlyAudible(), live: tab.capturing || this.notifies(tab), inspected: wc.isDevToolsOpened() || Boolean(tab.devtools),
    };
  }

  /** The window is minimised or in the tray: nobody is looking at the open tab either. */
  unseen = false;

  /** The window went out of sight or came back: the open tab may sleep from now on, or wakes. @param {boolean} unseen */
  setUnseen(unseen) {
    if (unseen === this.unseen) return;
    this.unseen = unseen;
    for (const tab of this.all.values()) {
      if (!this.onScreen(tab)) continue;
      if (unseen) tab.lastUsed = Date.now();
      else if (tab.sleeping) void this.wake(tab);
    }
  }

  /** Whether its site may send notifications. Set by main. @type {(tab: Tab) => boolean} */
  notifies = () => false;

  /** The tab you are looking at, or the other half of a split view. @param {Tab} tab */
  onScreen(tab) {
    return Boolean(tab.apart) || tab.id === this.activeId || this.active?.peekOf === tab.id || (this.splitShown() && this.inSplit(tab));
  }

  /** A sign-in this page opened must be able to report back to it. @param {Tab} tab */
  waitedOn(tab) {
    return tab.popups > 0 || [...this.all.values()].some((t) => t.opener === tab.id);
  }

  /** Whether sleeping would lose something you typed. A page that doesn't answer is taken to hold something. @param {Tab} tab */
  async holdsWork(tab) {
    const asked = runInPage(tab.wc, GUARD_WORLD, UNSAVED).catch(() => true);
    return Boolean(await Promise.race([asked, new Promise((resolve) => setTimeout(resolve, UNSAVED_CHECK_MS, true))]));
  }

  /**
   * Put these tabs to sleep, grouping by renderer process: a process is stopped only when everything it draws is among
   * the candidates (other tabs, frames inside them, popup windows), and then they sleep together. The others are emptied.
   * @param {Tab[]} candidates
   * @returns {boolean} Whether any tab was put to sleep.
   */
  sleepTabs(candidates) {
    if (!candidates.length) return false;
    const awake = [...this.all.values()].filter((t) => !t.sleeping && !t.wc.isDestroyed());
    const ofTabs = new Set([...this.all.values()].map((t) => t.wc));
    const others = webContents.getAllWebContents().filter((wc) => !ofTabs.has(wc) && !wc.isDestroyed()).flatMap(processesOf);
    const groups = stoppable(awake.map((t) => ({ id: t.id, pids: processesOf(t.wc) })), new Set(candidates.map((t) => t.id)), new Set(others));
    let slept = false;
    for (const ids of groups) {
      const group = ids.flatMap((id) => this.all.get(id) ?? []);
      for (const tab of group) {
        tab.sleeping = true;
        if (tab.wc.debugger.isAttached()) tab.wc.debugger.detach();
      }
      group[0].wc.forcefullyCrashRenderer();
      slept = true;
    }
    for (const tab of candidates) {
      // Loading the empty page would lose the pages you could go forward to.
      if (tab.sleeping || tab.wc.isDestroyed() || tab.wc.navigationHistory.canGoForward()) continue;
      this.empty(tab);
      slept = true;
    }
    if (slept) this.changed();
    return slept;
  }

  /** Put a tab to sleep whose process has to stay: an empty page takes the place of its page, whose memory is freed. @param {Tab} tab */
  empty(tab) {
    const { wc } = tab;
    const history = wc.navigationHistory;
    tab.restore = this.historyOf(tab);
    tab.sleeping = tab.emptied = true;
    if (wc.debugger.isAttached()) wc.debugger.detach();
    tab.emptying = new Promise((resolve) => {
      const done = () => {
        wc.off('will-prevent-unload', done);
        if (wc.isDestroyed()) return resolve(false);
        const gone = history.getEntryAtIndex(history.getActiveIndex())?.url === BLANK;
        if (gone) tab.blankAt = history.getActiveIndex();
        else {
          // It would ask "Leave?": there is something in it to lose.
          tab.sleeping = tab.emptied = false;
          tab.restore = null;
          tab.lastUsed = Date.now();
          this.changed();
        }
        resolve(gone);
      };
      wc.once('will-prevent-unload', done);
      wc.loadURL(BLANK).then(done, done);
    });
  }

  /** Take the empty page out of the tab's history, once another page is there. @param {Tab} tab */
  dropBlank(tab) {
    if (tab.blankAt < 0) return;
    const history = tab.wc.navigationHistory;
    if (history.getActiveIndex() === tab.blankAt) return;
    if (history.getEntryAtIndex(tab.blankAt)?.url === BLANK) history.removeEntryAtIndex(tab.blankAt);
    tab.blankAt = -1;
    tab.restore = null;
  }

  /**
   * Keep at most `limit` awake agent tabs: the least recently used ones sleep first, so a long task can't pile up
   * unbounded renderers. The active and audible tabs are left alone.
   * @param {number} limit
   */
  capAgentTabs(limit) {
    const awake = [...this.all.values()].filter((t) => t.owner === 'agent' && !t.sleeping);
    if (awake.length < limit) return;
    const candidates = awake
      .filter((t) => !this.onScreen(t) && !this.waitedOn(t) && !t.busy && !t.wc.isCurrentlyAudible() && !t.wc.isLoading())
      .sort((a, b) => a.lastUsed - b.lastUsed);
    const excess = awake.length - limit + 1;
    if (excess > 0) this.sleepTabs(candidates.slice(0, excess));
  }

  /** Reload a tab, waking it if it sleeps. @param {Tab} tab */
  reload(tab) {
    if (tab.sleeping) void this.wake(tab);
    else tab.wc.reload();
  }

  /** Load a sleeping tab's page again; resolves when it has loaded. @param {Tab} tab @returns {Promise<unknown>} */
  wake(tab) {
    if (!tab.sleeping) return Promise.resolve();
    tab.sleeping = false;
    tab.lastUsed = Date.now();
    const loaded = tab.emptying ? tab.emptying.then((gone) => (gone && !tab.wc.isDestroyed() ? this.loadAgain(tab) : undefined)) : this.loadAgain(tab);
    tab.emptying = null;
    this.changed();
    return loaded;
  }

  /** @param {Tab} tab */
  loadAgain(tab) {
    const loaded = new Promise((resolve) => {
      const timer = setTimeout(resolve, WAKE_TIMEOUT_MS);
      tab.wc.once('did-stop-loading', () => {
        clearTimeout(timer);
        resolve(undefined);
      });
    });
    if (tab.emptied) {
      tab.emptied = false;
      tab.wc.navigationHistory.goToIndex(tab.blankAt - 1);
    } else if (tab.restore) this.applyRestore(tab);
    else tab.wc.reload();
    return loaded;
  }

  /** Load a restored tab's saved history, back and forward included. @param {Tab} tab */
  applyRestore(tab) {
    const state = tab.restore;
    tab.restore = null;
    if (!state) return;
    const url = state.entries[state.index].url;
    void tab.wc.navigationHistory.restore({ entries: state.entries, index: state.index }).catch(() => tab.wc.loadURL(url).catch(() => {}));
  }

  /** The whole window, for a page in fullscreen. */
  fullBounds() {
    const { width, height } = this.win.getContentBounds();
    return { x: 0, y: 0, width, height };
  }

  /** A page entered or left fullscreen (a video player, say): it covers the window, and the window goes fullscreen. @param {Tab} tab @param {boolean} on */
  setFullscreen(tab, on) {
    if (!on && this.fullscreenId !== tab.id) return;
    this.fullscreenId = on ? tab.id : null;
    this.win.setFullScreen(on);
    this.layout(false);
    if (on) this.win.contentView.addChildView(tab.view);
    this.changed();
  }

  /** Find text in a page; result counts arrive as 'found' events. @param {Tab} tab @param {string} text @param {boolean} forward @param {boolean} next */
  find(tab, text, forward, next) {
    if (!text) return tab.wc.stopFindInPage('clearSelection');
    tab.wc.findInPage(text, { forward, findNext: !next, matchCase: false });
  }

  /** @param {Tab} tab */
  toggleMute(tab) {
    tab.wc.setAudioMuted(!tab.wc.isAudioMuted());
    this.changed();
  }

  /** @param {Tab} tab */
  togglePin(tab) {
    tab.pinned = !tab.pinned;
    // Pinned tabs sit before every group, so pinning takes a tab out of its group.
    if (tab.pinned && tab.group) {
      tab.group = null;
      this.dropEmptyGroups();
    }
    this.changed();
  }

  /** What a tab opened from another one inherits: whose it is, and which agent connection may use it. @param {Tab} tab */
  lineage(tab) {
    return { owner: tab.owner, agent: tab.agent, agentId: tab.agentId, incognito: tab.private, space: tab.space };
  }

  /** @param {Tab} tab */
  duplicate(tab) {
    return this.create(undefined, { restore: { ...this.historyOf(tab), pinned: false }, ...this.lineage(tab) });
  }

  /** A tab's history to save: what it would restore, or its back/forward list. @param {Tab} tab @returns {import('./session.js').TabState} */
  historyOf(tab) {
    const group = { ...(tab.group ? { group: tab.group } : {}), ...(tab.space ? { space: tab.space } : {}), usedAt: tab.lastUsed };
    if (tab.restore) return { ...tab.restore, pinned: tab.pinned, ...group };
    const history = tab.wc.navigationHistory;
    const entries = history.getAllEntries().map((e) => ({ url: e.url, title: e.title }));
    const index = history.getActiveIndex();
    if (!entries.length) return { entries: [{ url: tab.wc.getURL(), title: tab.wc.getTitle() }], index: 0, pinned: tab.pinned, ...group };
    const start = Math.max(0, Math.min(index - Math.floor(MAX_ENTRIES / 2), entries.length - MAX_ENTRIES));
    return { entries: entries.slice(start, start + MAX_ENTRIES), index: index - start, pinned: tab.pinned, ...group };
  }

  /** User tabs in strip order with their history, and which one is active, for the session file. */
  sessionState() {
    const ids = new Set([MAIN_SPACE, ...this.spaces().map((s) => s.id)]);
    const user = [...ids].flatMap((id) => this.ordered(id)).filter((t) => !t.private && !t.internal);
    const used = new Set(user.map((t) => t.group));
    return {
      tabs: user.map((t) => this.historyOf(t)),
      active: Math.max(0, user.findIndex((t) => t.id === this.activeId)),
      groups: [...this.groups.values()].filter((g) => used.has(g.id)),
      space: this.space,
    };
  }

  // ---------- split view ----------

  /** @param {Tab} tab */
  inSplit(tab) {
    return Boolean(this.split && (this.split.left === tab.id || this.split.right === tab.id));
  }

  /** The split is on screen: it exists and one of its tabs is the active tab. */
  splitShown() {
    return Boolean(this.split && this.activeId !== null && (this.split.left === this.activeId || this.split.right === this.activeId));
  }

  /** Where a tab's page goes: the whole window in fullscreen, its half in split view, else the content area. @param {Tab} tab */
  boundsOf(tab) {
    if (tab.id === this.fullscreenId) return this.fullBounds();
    if (tab.aside === 'peek') return peekRect(this.bounds);
    if (!this.split || !this.splitShown() || !this.inSplit(tab)) return this.bounds;
    const [left, right] = splitRects(this.bounds, this.split.ratio, SPLIT_GAP);
    return tab.id === this.split.left ? left : right;
  }

  /**
   * Place and show pages for the active tab (and its split partner); hide the rest except agent tabs.
   * `raise` puts them on top (after a tab change; main then raises the overlay above them).
   */
  /** A tab's page rectangle, and its DevTools' when they're open (never in fullscreen). @param {Tab} tab */
  rectsOf(tab) {
    const area = this.boundsOf(tab);
    if (!tab.devtools || tab.id === this.fullscreenId) return /** @type {const} */ ([area, null]);
    const [page, tools] = devtoolsRects(area, this.devtoolsShare, DEVTOOLS_GAP, this.devtoolsDock);
    return /** @type {const} */ ([page, tools]);
  }

  /**
   * Change a tab's screen mode (and where DevTools dock, for every tab). Only while its DevTools are open.
   * @param {number} id @param {Record<string, unknown>} changes
   */
  async setScreen(id, changes) {
    const tab = this.all.get(id);
    if (!tab?.devtools) return false;
    if (typeof changes.dock === 'string' && DOCKS.includes(/** @type {any} */ (changes.dock))) this.devtoolsDock = /** @type {any} */ (changes.dock);
    tab.screen = cleanScreen(changes, tab.screen);
    tab.screenScale = 0;
    this.layout(false);
    await this.applyScreen(tab);
    this.changed();
    return true;
  }

  /** Send a tab's screen mode to its page over the DevTools protocol. @param {Tab} tab */
  async applyScreen(tab) {
    const wc = tab.wc;
    const s = tab.screen;
    const size = screenSize(s);
    const send = (/** @type {string} */ method, /** @type {Record<string, unknown>} */ params = {}) => cdp.send(wc, method, params).catch(() => undefined);
    const [page] = this.rectsOf(tab);
    const { scale } = screenRects(page, size);
    tab.screenScale = scale;
    if (size) await send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: size.dpr, mobile: size.mobile, scale, screenWidth: size.width, screenHeight: size.height, screenOrientation: { type: size.width > size.height ? 'landscapePrimary' : 'portraitPrimary', angle: size.width > size.height ? 90 : 0 } });
    else await send('Emulation.clearDeviceMetricsOverride');
    await send('Emulation.setTouchEmulationEnabled', { enabled: Boolean(size?.mobile), maxTouchPoints: size?.mobile ? 5 : 1 });
    await send('Emulation.setUserAgentOverride', { userAgent: size?.ua || wc.session.getUserAgent() });
    await send('Emulation.setEmulatedMedia', { media: s.media, features: [{ name: 'prefers-color-scheme', value: s.scheme === 'auto' ? '' : s.scheme }, { name: 'prefers-reduced-motion', value: s.reducedMotion ? 'reduce' : '' }] });
    await send('Emulation.setEmulatedVisionDeficiency', { type: s.vision });
    const net = THROTTLE[s.throttle] ?? THROTTLE.off;
    if (s.throttle !== 'off') await send('Network.enable');
    await send('Network.emulateNetworkConditions', { offline: net.offline, latency: net.latency, downloadThroughput: net.down, uploadThroughput: net.up });
  }

  /**
   * The dividers the UI draws over the content area (in its coordinates): between split pages, and between a page and its DevTools.
   * @returns {{ kind: 'split' | 'devtools' | 'screen', id: number, axis: 'x' | 'y', value: number, x: number, y: number, width: number, height: number }[]}
   */
  dividers() {
    if (this.fullscreenId !== null) return [];
    const b = this.bounds;
    /** @type {ReturnType<Tabs['dividers']>} */
    const out = [];
    const shown = this.splitShown() && this.split;
    if (shown) {
      const [left] = splitRects(b, shown.ratio, SPLIT_GAP);
      out.push({ kind: 'split', id: 0, axis: 'x', value: shown.ratio, x: left.x + left.width - b.x, y: 0, width: SPLIT_GAP, height: b.height });
    }
    const visible = shown ? [shown.left, shown.right] : [this.activeId];
    for (const id of visible) {
      const tab = id === null ? undefined : this.all.get(id);
      if (!tab?.devtools) continue;
      const [page, tools] = this.rectsOf(tab);
      if (!tools) continue;
      if (tools.y === page.y && tools.x > page.x) out.push({ kind: 'devtools', id: tab.id, axis: 'x', value: this.devtoolsShare, x: page.x + page.width - b.x, y: page.y - b.y, width: DEVTOOLS_GAP, height: page.height });
      else if (tools.y === page.y) out.push({ kind: 'devtools', id: tab.id, axis: 'x', value: this.devtoolsShare, x: tools.x + tools.width - b.x, y: page.y - b.y, width: DEVTOOLS_GAP, height: page.height });
      else out.push({ kind: 'devtools', id: tab.id, axis: 'y', value: this.devtoolsShare, x: page.x - b.x, y: page.y + page.height - b.y, width: page.width, height: DEVTOOLS_GAP });
      const { bar } = screenRects(page, null);
      out.push({ kind: 'screen', id: tab.id, axis: 'x', value: 0, x: bar.x - b.x, y: bar.y - b.y, width: bar.width, height: bar.height });
    }
    return out;
  }

  /** DevTools' share of a tab's area, between 0.2 and DEVTOOLS_MAX, for every tab. @param {number} share */
  setDevtoolsShare(share) {
    if (!Number.isFinite(share)) return;
    this.devtoolsShare = Math.min(DEVTOOLS_MAX, Math.max(0.2, share));
    this.layout(false);
    this.changed();
  }

  /**
   * A divider dragged to a point in window coordinates.
   * @param {{ kind: 'split' | 'devtools', id: number }} which @param {number} x @param {number} y
   */
  moveDivider(which, x, y) {
    if (which.kind === 'split') {
      const b = this.bounds;
      if (b.width > 0) this.setSplitRatio((x - b.x) / b.width);
      return;
    }
    const tab = this.all.get(which.id);
    if (!tab?.devtools) return;
    const [page, tools] = this.rectsOf(tab);
    if (!tools) return;
    const area = this.boundsOf(tab);
    if (tools.y === page.y && tools.x > page.x) { if (area.width > 0) this.setDevtoolsShare((area.x + area.width - x) / area.width); }
    else if (tools.y === page.y) { if (area.width > 0) this.setDevtoolsShare((x - area.x) / area.width); }
    else if (area.height > 0) this.setDevtoolsShare((area.y + area.height - y) / area.height);
  }

  layout(raise = true) {
    const active = this.active;
    const shown = this.splitShown();
    for (const tab of this.all.values()) {
      if (tab.apart) continue;
      const [page, tools] = this.rectsOf(tab);
      if (tab.devtools && tools) {
        // The screen bar sits above the page; an emulated device is scaled to fit and centred.
        const size = screenSize(tab.screen);
        const { view, scale } = screenRects(page, size);
        tab.view.setBounds(view);
        if (size && Math.abs(scale - tab.screenScale) > 0.001) void this.applyScreen(tab);
      } else tab.view.setBounds(page);
      const onScreen = tab === active || active?.peekOf === tab.id || (shown && this.inSplit(tab));
      const vis = onScreen || (tab.owner === 'agent' && !tab.sleeping && Date.now() - tab.lastUsed < this.paintKeepMs());
      tab.view.setVisible(vis);
      if (tab.devtools) {
        if (tools) tab.devtools.setBounds(tools);
        tab.devtools.setVisible(onScreen && Boolean(tools) && (this.fullscreenId === null || tab.id !== this.fullscreenId));
      }
    }
    if (!raise) return;
    // Re-adding moves a view to the top: the split partner first, then the active tab.
    if (shown && this.split) {
      const partner = this.all.get(this.split.left === this.activeId ? this.split.right : this.split.left);
      if (partner) {
        if (partner.sleeping) void this.wake(partner);
        this.win.contentView.addChildView(partner.view);
        if (partner.devtools) this.win.contentView.addChildView(partner.devtools);
      }
    }
    const under = active?.peekOf ? this.all.get(active.peekOf) : undefined;
    if (under) this.win.contentView.addChildView(under.view);
    if (active && !active.apart) {
      this.win.contentView.addChildView(active.view);
      if (active.devtools) this.win.contentView.addChildView(active.devtools);
    }
    if (this.fullscreenId !== null) {
      const full = this.all.get(this.fullscreenId);
      if (full) this.win.contentView.addChildView(full.view);
    }
  }

  /** Show two tabs side by side; `left` becomes the active tab. @param {Tab} left @param {Tab} right */
  openSplit(left, right) {
    if (left === right || left.internal && right.internal) return;
    this.split = { left: left.id, right: right.id, ratio: 0.5 };
    if (left.owner === 'user' && right.owner === 'user' && !right.pinned && !left.pinned) {
      right.group = left.group;
      this.moveAfter(right, left);
    }
    this.activate(left.id);
  }

  closeSplit() {
    if (!this.split) return;
    this.split = null;
    this.layout();
    this.changed();
  }

  swapSplit() {
    if (!this.split) return;
    this.split = { left: this.split.right, right: this.split.left, ratio: 1 - this.split.ratio };
    this.layout();
    this.changed();
  }

  /** Move the divider: share of the width for the left page, kept between 20% and 80%. @param {number} ratio */
  setSplitRatio(ratio) {
    if (!this.split || !Number.isFinite(ratio)) return;
    this.split.ratio = Math.min(0.8, Math.max(0.2, ratio));
    this.layout(false);
    this.changed();
  }

  // ---------- tab groups ----------

  /** A space's tabs in strip order: pinned first, each group's tabs together. */
  ordered(space = this.space) {
    return stripOrder([...this.all.values()].filter((t) => t.owner === 'user' && t.space === space && !t.aside));
  }

  /** Show a space: the tab last used in it, or a new one. @param {string} id */
  showSpace(id) {
    if (!this.spaces().some((s) => s.id === id)) return;
    const last = this.ordered(id).sort((a, b) => b.lastUsed - a.lastUsed)[0];
    this.space = id;
    if (last) this.activate(last.id);
    else this.create();
  }

  /** Move a tab to another space, and go with it when it is the one on show. Between different sign-ins the page opens again. @param {Tab} tab @param {string} id */
  moveToSpace(tab, id) {
    if (tab.owner !== 'user' || tab.internal || tab.private || tab.space === id || !this.spaces().some((s) => s.id === id)) return;
    const active = tab.id === this.activeId;
    if (this.sessionFor(id) !== tab.wc.session) {
      const { group: _group, ...history } = this.historyOf(tab);
      this.create(undefined, { restore: { ...history, space: id }, activate: active });
      this.close(tab.id, false);
      return;
    }
    if (this.split && this.inSplit(tab)) this.split = null;
    tab.space = id;
    tab.group = null;
    this.dropEmptyGroups();
    if (active) this.space = id;
    this.layout();
    this.changed();
  }

  /** @param {Tab} tab  For archiveDue() in shared/spaces.js. */
  archiveFacts(tab) {
    const live = !tab.sleeping && (tab.wc.isCurrentlyAudible() || tab.wc.isLoading() || tab.capturing || Boolean(tab.devtools) || this.notifies(tab));
    return { mine: tab.owner === 'user', onScreen: this.onScreen(tab), pinned: tab.pinned, private: tab.private, internal: tab.internal, shared: tab.shared, busy: tab.busy > 0 || live || this.waitedOn(tab), lastUsed: tab.lastUsed };
  }

  /** Move a tab to just after another in strip order. @param {Tab} tab @param {Tab} after */
  moveAfter(tab, after) {
    if (tab === after) return;
    const entries = [...this.all.entries()].filter(([id]) => id !== tab.id);
    const at = entries.findIndex(([id]) => id === after.id);
    entries.splice(at + 1, 0, [tab.id, tab]);
    this.all = new Map(entries);
  }

  /** Groups from the session file, before its tabs are restored. @param {unknown[]} list */
  restoreGroups(list) {
    for (const raw of list.slice(0, MAX_GROUPS)) {
      const g = cleanGroup(raw);
      if (!g) continue;
      this.groups.set(g.id, g);
      this.nextGroup = Math.max(this.nextGroup, Number(g.id.slice(1)) + 1);
    }
  }

  /** Start a group with this tab. Returns its id, or '' for tabs that can't be grouped. @param {Tab} tab @param {string} [name] */
  newGroup(tab, name = '') {
    if (tab.owner !== 'user' || tab.pinned || this.groups.size >= MAX_GROUPS) return '';
    const id = `g${this.nextGroup++}`;
    this.groups.set(id, { id, name: cleanName(name), color: nextColor([...this.groups.values()]), collapsed: false });
    tab.group = id;
    this.dropEmptyGroups();
    this.changed();
    return id;
  }

  /** @param {Tab} tab @param {string} id */
  addToGroup(tab, id) {
    if (tab.owner !== 'user' || !this.groups.has(id) || tab.group === id) return;
    const last = this.ordered().filter((t) => t.group === id).at(-1);
    tab.pinned = false;
    tab.group = id;
    if (last) this.moveAfter(tab, last);
    this.dropEmptyGroups();
    this.changed();
  }

  /** Take a tab out of its group; it lands just after the group. @param {Tab} tab */
  ungroup(tab) {
    const id = tab.group;
    if (!id) return;
    const last = this.ordered().filter((t) => t.group === id).at(-1);
    tab.group = null;
    if (last) this.moveAfter(tab, last);
    this.dropEmptyGroups();
    this.changed();
  }

  /** Rename, recolour, collapse or expand. @param {string} id @param {{ name?: unknown, color?: unknown, collapsed?: unknown }} changes */
  setGroup(id, changes) {
    const g = this.groups.get(id);
    if (!g) return;
    if (changes.name !== undefined) g.name = cleanName(changes.name);
    if (GROUP_COLORS.includes(/** @type {any} */ (changes.color))) g.color = /** @type {import('../shared/groups.js').GroupColor} */ (changes.color);
    if (typeof changes.collapsed === 'boolean') g.collapsed = changes.collapsed;
    this.changed();
  }

  /** Keep the tabs, drop the group. @param {string} id */
  dissolveGroup(id) {
    for (const t of this.all.values()) if (t.group === id) t.group = null;
    this.groups.delete(id);
    this.changed();
  }

  /** Close every tab in a group. @param {string} id */
  closeGroup(id) {
    for (const t of [...this.all.values()]) if (t.group === id) this.close(t.id);
  }

  dropEmptyGroups() {
    const used = new Set([...this.all.values()].map((t) => t.group));
    for (const id of this.groups.keys()) if (!used.has(id)) this.groups.delete(id);
  }

  /** @param {number} id @param {string} input */
  navigate(id, input) {
    const settings = /^\s*keiroid:\/\/settings\/?(?:#([a-z]{0,20}))?\s*$/i.exec(String(input));
    if (settings) return void this.emit('open-settings', settings[1] ?? '');
    const tab = this.all.get(id);
    if (!tab) return;
    // Settings has a trusted preload: anything typed there opens in a normal tab instead.
    if (tab.internal) return void this.create(toUrl(input, this.searchOptions()));
    tab.sentAt = Date.now();
    void tab.wc.loadURL(toUrl(input, this.searchOptions())).catch(() => {});
  }

  /** @param {{ x: number, y: number, width: number, height: number }} bounds */
  setBounds(bounds) {
    this.bounds = bounds;
    this.layout(false);
  }

  /** Cycle through tabs in strip order. @param {1 | -1} step */
  cycle(step) {
    const ids = this.active?.owner === 'user' ? this.ordered().map((t) => t.id) : [...this.all.keys()];
    if (!ids.length || this.activeId === null) return;
    const index = ids.indexOf(this.activeId);
    this.activate(ids[(index + step + ids.length) % ids.length]);
  }

  changed() {
    this.emit('change');
  }

  /** For noisy sources (console errors, failed requests): at most one update per half second. */
  changedSoon() {
    if (this.changeTimer) return;
    this.changeTimer = setTimeout(() => {
      this.changeTimer = undefined;
      this.changed();
    }, 500);
  }

  snapshot() {
    return [...this.all.values()].map((t) => {
      const pending = t.restore?.entries[t.restore.index];
      const url = t.internal ? 'keiroid://settings' : pending?.url ?? t.wc.getURL();
      return {
        id: t.id,
        title: t.internal ? 'Settings' : (pending ? pending.title : t.wc.getTitle()) || displayUrl(url) || 'New tab',
        url,
        display: displayUrl(url),
        favicon: t.favicon ?? '',
        loading: t.wc.isLoading(),
        owner: t.owner,
        agent: t.agent,
        shared: t.shared,
        private: t.private,
        pinned: t.pinned,
        group: t.group,
        space: t.space,
        aside: t.aside,
        peekOf: t.peekOf,
        split: this.inSplit(t),
        audible: t.wc.isCurrentlyAudible(),
        muted: t.wc.isAudioMuted(),
        sleeping: t.sleeping,
        errors: t.console.filter((c) => c.level === 'error').length,
        failed: t.network.filter(isFailed).length,
        local: isLocalDev(url),
        devtools: Boolean(t.devtools),
        screen: t.devtools ? { ...t.screen, dock: this.devtoolsDock } : null,
        canGoBack: t.restore ? t.restore.index > 0 : t.wc.navigationHistory.canGoBack(),
        canGoForward: t.restore ? t.restore.index < t.restore.entries.length - 1 : t.wc.navigationHistory.canGoForward(),
        activity: t.activity && Date.now() - t.activity.at < 15_000 ? t.activity : null,
      };
    });
  }
}

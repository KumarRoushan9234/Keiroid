// Tabs: one WebContentsView each. User tabs use your profile; agent tabs use the separate agent profile.
import { WebContentsView, clipboard } from 'electron';
import { EventEmitter } from 'node:events';
import { NEW_TAB, displayUrl, isFile, isLocalDev, searchFor, toUrl } from '../shared/address.js';
import { MAX_ENTRIES } from './session.js';

/** @typedef {import('../shared/menu.js').MenuItem} MenuItem */


/** A request that went wrong. Requests shields blocked on purpose don't count. @param {{ status: number, error: string }} n */
export const isFailed = (n) => (n.error ? n.error !== 'net::ERR_BLOCKED_BY_CLIENT' && n.error !== 'net::ERR_ABORTED' : n.status >= 400);

const LOG_LIMIT = 300;
const WAKE_TIMEOUT_MS = 15_000;

/** @typedef {'user' | 'agent'} Owner */
/** @typedef {{ level: string, text: string, source: string, at: number }} ConsoleEntry */
/** @typedef {{ method: string, url: string, status: number, type: string, error: string, at: number }} NetworkEntry */

/** @template T @param {T[]} list @param {T} item */
function pushCapped(list, item) {
  list.push(item);
  if (list.length > LOG_LIMIT) list.splice(0, list.length - LOG_LIMIT);
}

export class Tab {
  /** @param {WebContentsView} view @param {Owner} owner @param {string} agent @param {boolean} [incognito] */
  constructor(view, owner, agent, incognito = false) {
    this.view = view;
    this.owner = owner;
    /** A private tab: in-memory profile, never in history or the session file, wiped when the last one closes. */
    this.private = incognito;
    this.pinned = false;
    /** The Settings page (keiro://settings): a local page with the UI bridge, in its own in-memory session. */
    this.internal = false;
    /** Which agent opened this tab (agent tabs only). */
    this.agent = agent;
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
    this.lastUsed = Date.now();
    /** History from the last session, not loaded yet: loads when the tab is first shown. @type {import('./session.js').TabState | null} */
    this.restore = null;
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
    /** Set by main: the Settings page and the preload that gives it the UI bridge. @type {{ file: string, preload: string } | null} */
    this.internalPage = null;
    /** @type {Map<number, Tab>} */
    this.all = new Map();
    /** @type {number | null} */
    this.activeId = null;
    /** Where web content goes, measured by the UI. */
    this.bounds = { x: 0, y: 80, width: 800, height: 600 };
    /** @type {NodeJS.Timeout | undefined} */
    this.changeTimer = undefined;
    for (const s of [sessions.user, sessions.agent, sessions.private]) this.watchNetwork(s);
    /** The tab showing a page in fullscreen (a video, say), which then covers the whole window. @type {number | null} */
    this.fullscreenId = null;
    /** Extra right-click items main adds (reader mode and the like). @type {(tab: Tab, params: Electron.ContextMenuParams) => MenuItem[]} */
    this.pageMenu = () => [];
    /** Draws a menu (main sets this to Keiro's own menus). @type {(items: MenuItem[], at: { x: number, y: number }, options?: { returnTo?: Electron.WebContents }) => void} */
    this.showMenu = () => {};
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
   * @param {{ owner?: Owner, agent?: string, activate?: boolean, restore?: import('./session.js').TabState, incognito?: boolean, internal?: string }} [options]  internal: open the Settings page at this #section.
   */
  create(url = NEW_TAB, { owner = 'user', agent = '', activate = true, restore, incognito = false, internal } = {}) {
    const isPrivate = owner === 'user' && incognito;
    if (internal !== undefined && !this.internalPage) throw new Error('No settings page');
    const view = new WebContentsView({
      webPreferences: internal !== undefined ? { partition: 'keiro-internal', preload: this.internalPage?.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false } : {
        // No "persist:" prefix: the private profile lives in memory only.
        partition: owner === 'agent' ? 'persist:agent' : isPrivate ? 'keiro-private' : 'persist:main',
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // Agent tabs keep running at full speed in the background.
        backgroundThrottling: owner !== 'agent',
        // Spellcheck downloads dictionaries from Google and keeps them in memory.
        spellcheck: false,
      },
    });
    const tab = new Tab(view, owner, agent, isPrivate);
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
    } else void tab.wc.loadURL(url).catch(() => {});
    if (activate) this.activate(tab.id);
    else this.changed();
    return tab;
  }

  /** @param {Tab} tab */
  wire(tab) {
    const wc = tab.wc;
    const changed = () => this.changed();
    wc.on('page-title-updated', () => {
      this.emit('titled', tab);
      changed();
    });
    wc.on('did-start-loading', changed);
    wc.on('audio-state-changed', changed);
    wc.on('found-in-page', (_e, result) => this.emit('found', tab, result));
    wc.on('enter-html-full-screen', () => this.setFullscreen(tab, true));
    wc.on('leave-html-full-screen', () => this.setFullscreen(tab, false));
    wc.on('did-stop-loading', changed);
    wc.on('page-favicon-updated', (_e, favicons) => {
      tab.favicon = favicons.find((f) => /^(https|data):/.test(f)) ?? '';
      changed();
    });
    wc.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) {
        tab.console = [];
        tab.network = [];
        tab.favicon = '';
        this.emit('navigated', tab);
      }
    });
    const visited = () => {
      this.emit('visited', tab);
      changed();
    };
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
    wc.setWindowOpenHandler(({ url, disposition }) => {
      // Real popups (window.open with a size) from the user's tabs open as popups, keeping window.opener:
      // "Sign in with Google / GitHub / Apple" flows report back to the page through it.
      if (tab.owner === 'user' && disposition === 'new-window' && /^https:/.test(url)) {
        return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 720, autoHideMenuBar: true, backgroundColor: '#ffffff' } };
      }
      if (/^(https?|keiro):/.test(url)) {
        this.create(url, { owner: tab.owner, agent: tab.agent, incognito: tab.private, activate: tab.owner === 'user' && disposition !== 'background-tab' });
      }
      return { action: 'deny' };
    });
    wc.on('context-menu', (_e, params) => this.contextMenu(tab, params));
    // A sign-in popup stays a popup: anything it opens goes to a normal tab.
    wc.on('did-create-window', (popup) => {
      popup.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https?:/.test(url)) this.create(url, { incognito: tab.private });
        return { action: 'deny' };
      });
    });
  }

  /**
   * DevTools docked inside the tab, beside the page (at the bottom when the window is narrow), the way Chrome does it.
   * With a point it selects the element there (Inspect). Calling it again with no point closes it.
   * @param {Tab} target @param {{ x: number, y: number }} [at]
   */
  openDevTools(target, at) {
    const wc = target.wc;
    if (wc.isDestroyed()) return;
    if (wc.isDevToolsOpened() && !at) return wc.closeDevTools();
    if (target.sleeping) void this.wake(target);
    if (!wc.isDevToolsOpened()) wc.openDevTools({ mode: this.bounds.width < 900 ? 'bottom' : 'right', activate: true });
    if (at) wc.inspectElement(Math.round(at.x), Math.round(at.y));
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
        { label: 'Open link in new tab', icon: 'plus', click: () => this.create(params.linkURL, { owner: tab.owner, agent: tab.agent, incognito: tab.private, activate: false }) },
        ...(user && !tab.private ? [{ label: 'Open link in private tab', icon: 'mask', click: () => this.create(params.linkURL, { incognito: true }) }] : []),
        { label: 'Copy link', icon: 'copy', click: () => clipboard.writeText(params.linkURL) },
        ...(user && web(params.linkURL) ? [{ label: 'Save link as…', icon: 'download', click: () => tab.wc.downloadURL(params.linkURL) }] : []),
        { type: 'separator' },
      );
    }
    if (params.mediaType === 'image' && params.srcURL) {
      items.push(
        { label: 'Open image in new tab', icon: 'external', enabled: web(params.srcURL), click: () => this.create(params.srcURL, { owner: tab.owner, agent: tab.agent, incognito: tab.private, activate: false }) },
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
      items.push(copy, { label: `Search for “${short}”`, icon: 'search', click: () => this.create(searchFor(selection.slice(0, 1000), this.searchOptions()), { owner: tab.owner, agent: tab.agent, incognito: tab.private }) });
    } else if (!params.linkURL && params.mediaType === 'none') {
      items.push(
        { label: 'Back', icon: 'back', accelerator: 'Alt+Left', enabled: tab.wc.navigationHistory.canGoBack(), click: () => tab.wc.navigationHistory.goBack() },
        { label: 'Forward', icon: 'forward', accelerator: 'Alt+Right', enabled: tab.wc.navigationHistory.canGoForward(), click: () => tab.wc.navigationHistory.goForward() },
        { label: 'Reload', icon: 'reload', accelerator: 'CmdOrCtrl+R', click: () => tab.wc.reload() },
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

  /** @param {number} id */
  activate(id) {
    const next = this.all.get(id);
    if (!next) return;
    const previous = this.active;
    if (previous && previous !== next) {
      if (this.fullscreenId === previous.id) void previous.wc.executeJavaScript('document.exitFullscreen()', true).catch(() => {});
      previous.view.setVisible(previous.owner === 'agent');
    }
    this.activeId = id;
    next.lastUsed = Date.now();
    if (next.sleeping) void this.wake(next);
    next.view.setBounds(this.bounds);
    next.view.setVisible(true);
    this.win.contentView.addChildView(next.view); // re-adding moves it to the top
    this.changed();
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
    if (tab.id === this.activeId) return;
    this.win.contentView.removeChildView(tab.view);
    this.win.contentView.addChildView(tab.view, this.belowActive());
  }

  /** @param {number} id */
  close(id) {
    const tab = this.all.get(id);
    if (!tab) return;
    if (tab.owner === 'user' && !tab.private) this.emit('closed', this.historyOf(tab));
    if (this.fullscreenId === id) this.setFullscreen(tab, false);
    const order = [...this.all.keys()];
    const index = order.indexOf(id);
    this.all.delete(id);
    this.win.contentView.removeChildView(tab.view);
    tab.wc.close();
    // The last private tab closed: forget everything the private profile kept.
    if (tab.private && ![...this.all.values()].some((t) => t.private)) {
      void this.sessions.private.clearStorageData().catch(() => {});
      void this.sessions.private.clearCache().catch(() => {});
    }
    if (this.activeId === id) {
      this.activeId = null;
      const userTabs = [...this.all.values()].filter((t) => t.owner === 'user');
      const neighbour = order.slice(0, index).reverse().find((k) => this.all.get(k)?.owner === 'user') ?? userTabs[0]?.id;
      if (neighbour !== undefined) this.activate(neighbour);
      else this.create();
    }
    this.changed();
  }

  /**
   * Put background tabs to sleep after they sit unused, the way Chrome discards tabs: the page's process is shut down
   * and the tab keeps its title, address and history. Skips tabs playing sound, loading, inspected, not on the web,
   * or sharing a process with another awake tab (shutting it down would take that tab too).
   * @param {number} idleMs
   */
  sleepIdle(idleMs) {
    const now = Date.now();
    const awake = [...this.all.values()].filter((t) => !t.sleeping);
    for (const tab of awake) {
      const wc = tab.wc;
      if (tab.id === this.activeId || now - tab.lastUsed < idleMs) continue;
      if (!/^https?:/.test(wc.getURL()) || wc.isLoading() || wc.isCurrentlyAudible() || wc.isDevToolsOpened()) continue;
      const pid = wc.getOSProcessId();
      if (!pid || awake.some((other) => other !== tab && !other.sleeping && other.wc.getOSProcessId() === pid)) continue;
      tab.sleeping = true;
      if (wc.debugger.isAttached()) wc.debugger.detach();
      wc.forcefullyCrashRenderer();
    }
    this.changed();
  }

  /** Reload a sleeping tab in a fresh process; resolves when it has loaded. @param {Tab} tab */
  wake(tab) {
    if (!tab.sleeping) return Promise.resolve();
    tab.sleeping = false;
    tab.lastUsed = Date.now();
    const loaded = new Promise((resolve) => {
      const timer = setTimeout(resolve, WAKE_TIMEOUT_MS);
      tab.wc.once('did-stop-loading', () => {
        clearTimeout(timer);
        resolve(undefined);
      });
    });
    if (tab.restore) this.applyRestore(tab);
    else tab.wc.reload();
    this.changed();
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
    tab.view.setBounds(on ? this.fullBounds() : this.bounds);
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
    this.changed();
  }

  /** @param {Tab} tab */
  duplicate(tab) {
    return this.create(undefined, { restore: { ...this.historyOf(tab), pinned: false }, owner: tab.owner, agent: tab.agent, incognito: tab.private });
  }

  /** A tab's history to save: what it would restore, or its back/forward list. @param {Tab} tab @returns {import('./session.js').TabState} */
  historyOf(tab) {
    if (tab.restore) return { ...tab.restore, pinned: tab.pinned };
    const history = tab.wc.navigationHistory;
    const entries = history.getAllEntries().map((e) => ({ url: e.url, title: e.title }));
    const index = history.getActiveIndex();
    if (!entries.length) return { entries: [{ url: tab.wc.getURL(), title: tab.wc.getTitle() }], index: 0, pinned: tab.pinned };
    const start = Math.max(0, Math.min(index - Math.floor(MAX_ENTRIES / 2), entries.length - MAX_ENTRIES));
    return { entries: entries.slice(start, start + MAX_ENTRIES), index: index - start, pinned: tab.pinned };
  }

  /** User tabs in strip order with their history, and which one is active, for the session file. */
  sessionState() {
    const user = [...this.all.values()].filter((t) => t.owner === 'user' && !t.private && !t.internal).sort((a, b) => Number(b.pinned) - Number(a.pinned));
    return { tabs: user.map((t) => this.historyOf(t)), active: Math.max(0, user.findIndex((t) => t.id === this.activeId)) };
  }

  /** @param {number} id @param {string} input */
  navigate(id, input) {
    const settings = /^\s*keiro:\/\/settings\/?(?:#([a-z]{0,20}))?\s*$/i.exec(String(input));
    if (settings) return void this.emit('open-settings', settings[1] ?? '');
    const tab = this.all.get(id);
    if (!tab) return;
    // Settings has a trusted preload: anything typed there opens in a normal tab instead.
    if (tab.internal) return void this.create(toUrl(input, this.searchOptions()));
    void tab.wc.loadURL(toUrl(input, this.searchOptions())).catch(() => {});
  }

  /** @param {{ x: number, y: number, width: number, height: number }} bounds */
  setBounds(bounds) {
    this.bounds = bounds;
    for (const tab of this.all.values()) tab.view.setBounds(tab.id === this.fullscreenId ? this.fullBounds() : bounds);
  }

  /** Cycle through tabs in strip order. @param {1 | -1} step */
  cycle(step) {
    const ids = [...this.all.keys()];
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
      const url = t.internal ? 'keiro://settings' : pending?.url ?? t.wc.getURL();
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
        audible: t.wc.isCurrentlyAudible(),
        muted: t.wc.isAudioMuted(),
        sleeping: t.sleeping,
        errors: t.console.filter((c) => c.level === 'error').length,
        failed: t.network.filter(isFailed).length,
        local: isLocalDev(url),
        canGoBack: t.restore ? t.restore.index > 0 : t.wc.navigationHistory.canGoBack(),
        canGoForward: t.restore ? t.restore.index < t.restore.entries.length - 1 : t.wc.navigationHistory.canGoForward(),
        activity: t.activity && Date.now() - t.activity.at < 15_000 ? t.activity : null,
      };
    });
  }
}

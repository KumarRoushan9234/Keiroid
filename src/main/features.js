// Everyday browsing features wired to the UI: downloads, find in page, the tab menu, private tabs, reader mode,
// the new tab background, and the commands shared by keyboard shortcuts and the command palette.
import { app, dialog, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { NEW_TAB, fileUrlOf } from '../shared/address.js';
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from '../shared/backgrounds.js';
import { Downloads, RISKY, safeName } from '../shared/downloads.js';
import { readPage } from './reader.js';
import { Boosts } from './boosts.js';
import { COLOR_NAMES, Spaces } from './spaces.js';

/** Files that can run code when opened: ask before opening them. */
const MAX_ARTICLES = 20;
/** How many closed tabs the menu lists. */
const MAX_CLOSED_SHOWN = 15;
const KEIRO_LINKS = [
  ['KeiroLabs', 'https://keirolabs.cloud'],
  ['Docs', 'https://keirolabs.cloud/docs'],
  ['Dashboard', 'https://keirolabs.cloud/dashboard'],
  ['API keys', 'https://keirolabs.cloud/dashboard/keys'],
  ['Keiroid on GitHub', 'https://github.com/KumarRoushan9234/Keiroid'],
];

/**
 * @typedef {object} FeatureContext
 * @property {Electron.BaseWindow} win
 * @property {Electron.WebContentsView} ui
 * @property {import('./tabs.js').Tabs} tabs
 * @property {import('./store.js').Store} store
 * @property {{ user: Electron.Session, private: Electron.Session, agent: Electron.Session }} sessions
 * @property {(channel: string, fn: (...args: any[]) => unknown) => void} handle
 * @property {() => void} push
 * @property {(message: string, kind?: import('../shared/notices.js').NoticeKind) => void} toast
 * @property {(options: import('./notices.js').NoticeOptions) => number} notify
 * @property {(items: import('../shared/menu.js').MenuItem[], at: { x: number, y: number, align?: 'left' | 'right' }) => void} menu
 * @property {(name: string) => void} togglePanel
 * @property {() => void} focusAddress
 * @property {(which?: import('./session.js').TabState) => void} reopenClosed
 * @property {() => Promise<void>} undoLast
 * @property {import('../shared/downloads.js').AskAgentDownload} allowDownload  Whether an agent may download a file.
 * @property {() => string} undoNext  What undo would take back, or ''.
 * @property {() => boolean} agentsRunning
 * @property {() => void} stopAgents
 * @property {(changes: Partial<import('../shared/settings.js').Settings>) => void} saveSettings
 * @property {(id: string) => Promise<void>} forgetSpace
 * @property {import('./session.js').TabState[]} closedTabs
 * @property {() => boolean} toggleBookmark
 * @property {(section?: string) => void} openSettings
 */

/** @param {FeatureContext} ctx */
export function registerFeatures(ctx) {
  const { win, ui, tabs, store, handle, push, toast, notify } = ctx;
  const userData = app.getPath('userData');
  const num = (/** @type {unknown} */ v) => {
    if (typeof v !== 'number' || !Number.isInteger(v)) throw new Error('Bad id');
    return v;
  };
  /** A menu point from the UI. @param {any} p @returns {{ x: number, y: number, align: 'left' | 'right' }} */
  const at = (p) => ({ x: Math.max(0, Math.round(Number(p?.x) || 0)), y: Math.max(0, Math.round(Number(p?.y) || 0)), align: p?.align === 'right' ? 'right' : 'left' });

  const spaces = new Spaces({ tabs, store, push, toast, rename: () => { ui.webContents.focus(); ui.webContents.send('space-rename', tabs.space); }, forget: ctx.forgetSpace, settings: () => ctx.openSettings('spaces') });

  // ---------- downloads ----------
  const downloads = new Downloads({
    file: path.join(userData, 'downloads.json'),
    folder: () => process.env.KEIRO_DOWNLOADS_DIR || app.getPath('downloads'),
    ask: () => store.settings.askWhereToSave,
    allowed: ctx.allowDownload,
    choose: (suggested) => dialog.showSaveDialogSync(win, { defaultPath: suggested }),
  });
  downloads.attach(ctx.sessions.user, 'user');
  downloads.attach(ctx.sessions.private, 'private');
  downloads.attach(ctx.sessions.agent, 'agent');
  downloads.on('change', push);
  // One notice per file: "Downloading" turns into "Downloaded" with buttons, in place.
  downloads.on('started', (entry) => notify({ body: entry.name, title: 'Downloading', key: `download:${entry.id}` }));
  downloads.on('done', (entry) => notify({ body: entry.name, title: 'Downloaded', kind: 'success', key: `download:${entry.id}`,
    actions: [{ label: 'Open', run: () => openDownload(entry.id).catch((e) => toast(e.message, 'error')) }, { label: 'Show in folder', run: () => shell.showItemInFolder(entry.file) }] }));
  const finished = (/** @type {unknown} */ id) => {
    const entry = downloads.get(num(id));
    if (!entry || entry.state !== 'completed' || !fs.existsSync(entry.file)) throw new Error('That file is gone');
    return entry;
  };
  handle('downloads:list', () => downloads.list());
  const openDownload = async (/** @type {unknown} */ id) => {
    const entry = finished(id);
    if (RISKY.test(entry.file)) {
      const { response } = await dialog.showMessageBox(/** @type {any} */ (win), {
        type: 'warning', buttons: ['Open', 'Cancel'], defaultId: 1, cancelId: 1,
        message: `Open ${entry.name}?`, detail: `This kind of file can run programs on your computer. It came from ${hostLabel(entry.url)}.`,
      });
      if (response !== 0) return;
    }
    const error = await shell.openPath(entry.file);
    if (error) throw new Error(error);
  };
  handle('downloads:open', openDownload);
  handle('downloads:show', (id) => shell.showItemInFolder(finished(id).file));
  handle('downloads:cancel', (id) => downloads.cancel(num(id)));
  handle('downloads:pause', (id) => downloads.togglePause(num(id)));
  handle('downloads:remove', (id) => downloads.remove(num(id)));
  handle('downloads:clear', () => downloads.clear());

  // ---------- find in page ----------
  tabs.on('found', (/** @type {import('./tabs.js').Tab} */ tab, /** @type {Electron.Result} */ result) => {
    if (tab.id === tabs.activeId && result.finalUpdate) ui.webContents.send('find-result', { active: result.activeMatchOrdinal, total: result.matches });
  });
  handle('find:query', (text, forward, next) => {
    const tab = tabs.active;
    if (tab && typeof text === 'string' && text.length <= 500) tabs.find(tab, text, forward !== false, Boolean(next));
  });
  handle('find:stop', () => tabs.active?.wc.stopFindInPage('clearSelection'));
  const openFind = () => {
    ui.webContents.focus();
    ui.webContents.send('find-open');
  };

  // ---------- tabs: private, pin, mute, the tab menu ----------
  const newPrivateTab = () => {
    tabs.create(NEW_TAB, { incognito: true });
    ctx.focusAddress();
  };
  handle('tab:private', newPrivateTab);
  handle('tab:mute', (id) => {
    const tab = tabs.get(num(id));
    if (tab) tabs.toggleMute(tab);
  });
  handle('tab:menu', (id, point) => {
    const tab = tabs.get(num(id));
    if (!tab) return;
    const others = [...tabs.all.values()].filter((t) => t !== tab && t.owner === tab.owner && t.space === tab.space && !t.pinned);
    /** @type {import('../shared/menu.js').MenuItem[]} */
    const items = [
      { label: 'Reload', icon: 'reload', click: () => tabs.reload(tab) },
      { label: 'Duplicate', icon: 'copy', click: () => tabs.duplicate(tab) },
      ...(tab.owner === 'user' ? [{ label: tab.pinned ? 'Unpin' : 'Pin', icon: 'pin', click: () => tabs.togglePin(tab) }] : []),
      { label: tab.wc.isAudioMuted() ? 'Unmute site' : 'Mute site', icon: tab.wc.isAudioMuted() ? 'speaker' : 'muted', click: () => tabs.toggleMute(tab) },
      ...(tab.owner === 'user' && !tab.private && !tab.internal ? [{ label: tab.shared ? 'Stop sharing with agents' : 'Share with agents', icon: 'agent', click: () => { tab.shared = !tab.shared; push(); } }] : []),
      ...splitItems(tab),
      ...groupItems(tab),
      ...spaces.tabItems(tab),
      { type: 'separator' },
      { label: 'Close', icon: 'x', accelerator: 'CmdOrCtrl+W', click: () => tabs.close(tab.id) },
      { label: 'Close other tabs', enabled: others.length > 0, click: () => others.forEach((t) => tabs.close(t.id)) },
      { label: 'Reopen closed tab', icon: 'history', accelerator: 'CmdOrCtrl+Shift+T', click: () => ctx.reopenClosed() },
    ];
    ctx.menu(items, at(point));
  });

  // ---------- spaces ----------
  handle('space:menu', (point) => ctx.menu(spaces.menu(), at(point)));
  handle('space:show', (id) => tabs.showSpace(String(id)));
  handle('space:change', (id, changes) => spaces.change(String(id), changes));
  handle('space:add', (own) => { spaces.add({ own: own === true }); push(); });
  handle('space:remove', (id) => spaces.remove(String(id)));

  // ---------- split view ----------
  /** Split the active tab with your most recent other tab (or a new tab); in split view, end it. */
  const toggleSplit = () => {
    const tab = tabs.active;
    if (!tab) return;
    if (tabs.splitShown()) return tabs.closeSplit();
    const other = [...tabs.all.values()].filter((t) => t !== tab && t.owner === 'user' && t.space === tabs.space && !t.internal).sort((a, b) => b.lastUsed - a.lastUsed)[0];
    tabs.openSplit(tab, other ?? tabs.create(NEW_TAB, { activate: false }));
  };
  /** Tab menu items for split view. @param {import('./tabs.js').Tab} tab @returns {import('../shared/menu.js').MenuItem[]} */
  const splitItems = (tab) => {
    const active = tabs.active;
    if (tabs.inSplit(tab)) {
      return [
        { label: 'Swap sides', icon: 'split', click: () => tabs.swapSplit() },
        { label: 'Close split view', icon: 'x', click: () => tabs.closeSplit() },
      ];
    }
    if (!active || active === tab || tab.internal) return [];
    return [{ label: 'Open in split view', icon: 'split', click: () => tabs.openSplit(active, tab) }];
  };
  handle('split:open', (leftId, rightId) => {
    const left = tabs.get(num(leftId));
    const right = tabs.get(num(rightId));
    if (left && right) tabs.openSplit(left, right);
  });
  handle('split:close', () => tabs.closeSplit());
  handle('split:ratio', (ratio) => tabs.setSplitRatio(Number(ratio)));

  // ---------- tab groups ----------
  const groupLabel = (/** @type {import('../shared/groups.js').Group} */ g) => g.name || 'Unnamed group';
  /** Start a group with a tab, then let the user name it in the strip. @param {import('./tabs.js').Tab} tab */
  const startGroup = (tab) => {
    const id = tabs.newGroup(tab);
    if (id) ui.webContents.send('group-rename', id);
  };
  /** Tab menu items for groups. @param {import('./tabs.js').Tab} tab @returns {import('../shared/menu.js').MenuItem[]} */
  const groupItems = (tab) => {
    if (tab.owner !== 'user' || tab.internal) return [];
    const here = new Set(tabs.ordered(tab.space).map((t) => t.group));
    const others = [...tabs.groups.values()].filter((g) => g.id !== tab.group && here.has(g.id));
    return [
      { type: 'separator' },
      { label: 'Add to new group', icon: 'group', click: () => startGroup(tab) },
      ...(others.length ? [{ label: 'Add to group', icon: 'tag', submenu: others.map((g) => ({ label: groupLabel(g), click: () => tabs.addToGroup(tab, g.id) })) }] : []),
      ...(tab.group ? [{ label: 'Remove from group', click: () => tabs.ungroup(tab) }] : []),
    ];
  };
  handle('group:toggle', (id) => {
    const g = tabs.groups.get(String(id));
    if (g) tabs.setGroup(g.id, { collapsed: !g.collapsed });
  });
  handle('group:set', (id, changes) => tabs.setGroup(String(id), changes && typeof changes === 'object' ? changes : {}));
  handle('group:menu', (id, point) => {
    const g = tabs.groups.get(String(id));
    if (!g) return;
    ctx.menu([
      { label: 'Rename', icon: 'tag', click: () => ui.webContents.send('group-rename', g.id) },
      { label: 'Colour', icon: 'palette', submenu: Object.entries(COLOR_NAMES).map(([color, label]) => ({ label, checked: g.color === color, click: () => tabs.setGroup(g.id, { color }) })) },
      { label: g.collapsed ? 'Expand' : 'Collapse', icon: g.collapsed ? 'down' : 'up', click: () => tabs.setGroup(g.id, { collapsed: !g.collapsed }) },
      { label: 'New tab in group', icon: 'plus', click: () => tabs.addToGroup(tabs.create(NEW_TAB), g.id) },
      { type: 'separator' },
      { label: 'Ungroup', icon: 'group', click: () => tabs.dissolveGroup(g.id) },
      { label: 'Close group', icon: 'x', danger: true, click: () => tabs.closeGroup(g.id) },
    ], at(point));
  });

  // ---------- reader mode ----------
  /** Articles pulled out for reader mode, by one-time token. Newest last; old ones fall off. @type {Map<string, { title: string, url: string, markdown: string }>} */
  const articles = new Map();
  const openReader = async (tab = tabs.active) => {
    if (!tab || !/^https?:/.test(tab.wc.getURL())) return toast('Reader mode works on web pages');
    try {
      const page = await readPage(tab.wc, 'article');
      if (page.markdown.trim().length < 200) return toast('No article on this page');
      const token = randomBytes(12).toString('hex');
      articles.set(token, { title: page.title, url: page.url, markdown: page.markdown.slice(0, 500_000) });
      while (articles.size > MAX_ARTICLES) articles.delete(/** @type {string} */ (articles.keys().next().value));
      await tab.wc.loadURL(`keiroid://reader?t=${token}`);
    } catch {
      toast('This page can’t be shown in reader mode', 'error');
    }
  };
  handle('reader:open', () => openReader());
  const boosts = new Boosts({ tabs, store, save: ctx.saveSettings, edit: () => ctx.openSettings('boosts') });
  handle('peek:keep', () => { if (tabs.active) tabs.keep(tabs.active); });
  tabs.pageMenu = (tab, params) => [...(tab.owner === 'user' && /^https?:/.test(params.pageURL) && !params.isEditable ? [{ label: 'Reader mode', icon: 'book', click: () => void openReader(tab) }] : []), ...(params.isEditable ? [] : boosts.menu(tab, params))];

  // ---------- new tab background ----------
  const backgroundFile = () => {
    for (const ext of Object.keys(IMAGE_TYPES)) {
      const file = path.join(userData, `background${ext}`);
      if (fs.existsSync(file)) return { file, type: IMAGE_TYPES[ext] };
    }
    return null;
  };
  /** Copy a picture in as the new tab background and switch to it. @param {string} file */
  const setBackgroundImage = (file) => {
    const ext = path.extname(file).toLowerCase();
    if (!IMAGE_TYPES[ext]) throw new Error('Use a PNG, JPEG, WebP, GIF or SVG image');
    if (fs.statSync(file).size > MAX_IMAGE_BYTES) throw new Error('That image is over 15 MB');
    for (const old of Object.keys(IMAGE_TYPES)) fs.rmSync(path.join(userData, `background${old}`), { force: true });
    fs.copyFileSync(file, path.join(userData, `background${ext}`));
    store.update({ background: 'image' });
    reloadKeiroPages();
    push();
  };
  handle('background:pick', async () => {
    const picked = await dialog.showOpenDialog(/** @type {any} */ (win), { title: 'Background image', properties: ['openFile'], filters: [{ name: 'Images', extensions: Object.keys(IMAGE_TYPES).map((e) => e.slice(1)) }] });
    const file = picked.filePaths[0];
    if (picked.canceled || !file) return false;
    setBackgroundImage(file);
    return true;
  });
  const reloadKeiroPages = () => {
    for (const tab of tabs.all.values()) if (tab.wc.getURL().startsWith('keiroid://newtab')) tab.wc.reload();
  };

  // ---------- commands: shortcuts and the command palette ----------
  const zoom = (/** @type {number} */ step) => {
    const wc = tabs.active?.wc;
    if (wc) wc.setZoomLevel(step === 0 ? 0 : wc.getZoomLevel() + step);
  };
  /** Tab layout changes are settings the UI draws from, so tell it. @param {Partial<import('../shared/settings.js').Settings>} changes */
  const layout = (changes) => { store.update(changes); push(); };
  /** @type {Record<string, () => unknown>} */
  const commands = {
    'new-tab': () => { tabs.create(NEW_TAB); ctx.focusAddress(); },
    'private-tab': newPrivateTab,
    'reopen-tab': () => ctx.reopenClosed(),
    undo: () => ctx.undoLast(),
    // Any file: web pages, PDFs, pictures and text show in a tab; what Chromium can't show downloads, as it does anywhere.
    'open-file': async () => {
      const picked = await dialog.showOpenDialog(/** @type {any} */ (win), { title: 'Open file', properties: ['openFile', 'multiSelections'] });
      for (const file of picked.filePaths) tabs.create(fileUrlOf(file));
    },
    'close-tab': () => tabs.activeId !== null && tabs.close(tabs.activeId),
    'duplicate-tab': () => tabs.active && tabs.duplicate(tabs.active),
    'pin-tab': () => tabs.active && tabs.togglePin(tabs.active),
    'mute-tab': () => tabs.active && tabs.toggleMute(tabs.active),
    bookmark: () => toast(ctx.toggleBookmark() ? 'Bookmarked' : 'Bookmark removed'),
    history: () => tabs.create('keiroid://history'),
    bookmarks: () => tabs.create('keiroid://bookmarks'),
    downloads: () => ctx.togglePanel('downloads'),
    find: openFind,
    print: () => tabs.active?.wc.print(),
    // The page as it is now, with its pictures and styles in a folder beside it. No shortcut: web apps use Ctrl+S themselves.
    'save-page': async () => {
      const tab = tabs.active;
      if (!tab || tab.internal || !/^(https?|file):/.test(tab.wc.getURL())) return;
      const picked = await dialog.showSaveDialog(/** @type {any} */ (win), { title: 'Save page', defaultPath: path.join(process.env.KEIRO_DOWNLOADS_DIR || app.getPath('downloads'), safeName(`${tab.wc.getTitle() || 'page'}.html`)), filters: [{ name: 'Web page', extensions: ['html'] }] });
      if (picked.canceled || !picked.filePath) return;
      await tab.wc.savePage(picked.filePath, 'HTMLComplete').then(() => toast('Page saved'), () => toast('Could not save the page'));
    },
    'view-source': () => {
      const url = tabs.active?.wc.getURL() ?? '';
      if (/^(https?|file):/.test(url)) tabs.create(`view-source:${url}`);
    },
    reader: () => void openReader(),
    fullscreen: () => win.setFullScreen(!win.isFullScreen()),
    'zoom-in': () => zoom(0.5),
    'zoom-out': () => zoom(-0.5),
    'zoom-reset': () => zoom(0),
    devtools: () => {
      const tab = tabs.active;
      if (!tab) return;
      tabs.inspect(tab);
    },
    ask: () => ctx.togglePanel('ask'),
    shields: () => ctx.togglePanel('shields'),
    agents: () => ctx.togglePanel('agents'),
    settings: () => ctx.openSettings(),
    'task-manager': () => ctx.togglePanel('stats'),
    palette: () => { ui.webContents.focus(); ui.webContents.send('palette'); },
    'split-view': () => toggleSplit(),
    // Vertical tabs: switch to the sidebar, or fold it to icons and back.
    sidebar: () => layout(store.settings.tabLayout === 'side' ? { sidebarCollapsed: !store.settings.sidebarCollapsed } : { tabLayout: 'side', sidebarCollapsed: false }),
    'new-space': () => spaces.start(),
    'next-space': () => spaces.cycle(1),
    'previous-space': () => spaces.cycle(-1),
    'tab-layout': () => layout({ tabLayout: store.settings.tabLayout === 'side' ? 'top' : 'side' }),
  };
  // The toolbar's one menu button: everything that used to be its own button, plus the common commands.
  handle('menu:main', (point) => {
    /** @param {string} label @param {string} name @param {string} icon @param {string} [accelerator] */
    const item = (label, name, icon, accelerator = '') => ({ label, icon, accelerator, click: commands[name] });
    const tab = tabs.active;
    const web = Boolean(tab && /^https?:/.test(tab.wc.getURL()));
    /** @type {import('../shared/menu.js').MenuItem[]} */
    const items = [
      item('New tab', 'new-tab', 'plus', 'CmdOrCtrl+T'),
      item('New private tab', 'private-tab', 'mask', 'CmdOrCtrl+Shift+N'),
      item('Reopen closed tab', 'reopen-tab', 'history', 'CmdOrCtrl+Shift+T'),
      ...(ctx.undoNext() ? [item(`Undo: ${ctx.undoNext()}`, 'undo', 'reload')] : []),
      ...(ctx.closedTabs.length > 1 ? [{ label: 'Closed tabs', icon: 'history', submenu: ctx.closedTabs.slice(-MAX_CLOSED_SHOWN).reverse().map((t) => ({ label: t.entries[t.index].title || hostLabel(t.entries[t.index].url), click: () => ctx.reopenClosed(t) })) }] : []),
      ...(spaces.all.length === 1 ? [{ label: 'New space', icon: 'layout', submenu: spaces.newItems() }] : []),
      item('Open file', 'open-file', 'folder', 'CmdOrCtrl+O'),
      { type: 'separator' },
      item('History', 'history', 'history', 'CmdOrCtrl+H'),
      item('Bookmarks', 'bookmarks', 'bookmark', 'CmdOrCtrl+Shift+O'),
      item('Downloads', 'downloads', 'download', 'CmdOrCtrl+Shift+J'),
      { type: 'separator' },
      item('Ask', 'ask', 'ask', 'CmdOrCtrl+J'),
      item('Agents', 'agents', 'agent'),
      ...(ctx.agentsRunning() ? [{ label: 'Stop agents', icon: 'stop', danger: true, click: ctx.stopAgents }] : []),
      item('Shields', 'shields', 'shield'),
      item('Task manager', 'task-manager', 'gauge', 'Shift+Escape'),
      { type: 'separator' },
      { ...item('Find in page', 'find', 'search', 'CmdOrCtrl+F'), enabled: web },
      { ...item('Reader mode', 'reader', 'book', 'Alt+R'), enabled: web },
      { ...item('Print', 'print', 'print', 'CmdOrCtrl+P'), enabled: web },
      { ...item('Save page as…', 'save-page', 'download'), enabled: web },
      { ...item('View page source', 'view-source', 'code', 'CmdOrCtrl+U'), enabled: web },
      { label: 'Zoom', icon: 'zoomIn', submenu: [item('Zoom in', 'zoom-in', 'zoomIn', 'CmdOrCtrl+='), item('Zoom out', 'zoom-out', 'zoomOut', 'CmdOrCtrl+-'), item('Actual size', 'zoom-reset', 'search', 'CmdOrCtrl+0')] },
      item('Full screen', 'fullscreen', 'fullscreen', 'F11'),
      { ...item(tabs.splitShown() ? 'Close split view' : 'Split view', 'split-view', 'split'), enabled: Boolean(tab) },
      item(store.settings.tabLayout === 'side' ? 'Tabs on top' : 'Vertical tabs', 'tab-layout', 'layout'),
      { ...item('Developer tools', 'devtools', 'code', 'F12'), enabled: Boolean(tab) },
      item('Command palette', 'palette', 'keyboard', 'CmdOrCtrl+K'),
      { type: 'separator' },
      { label: 'KeiroLabs', icon: 'heart', submenu: KEIRO_LINKS.map(([label, url]) => ({ label, icon: 'external', click: () => tabs.create(url) })) },
      item('Settings', 'settings', 'settings', 'CmdOrCtrl+,'),
    ];
    ctx.menu(items, at(point));
  });

  handle('command', (name) => {
    if (typeof name !== 'string' || !Object.hasOwn(commands, name)) throw new Error('Unknown command');
    return commands[name]();
  });

  return {
    downloads,
    spaces,
    boosts,
    commands,
    /** keiroid:// page hooks for the user's own sessions. */
    pages: { article: (/** @type {string} */ token) => articles.get(token), background: () => store.settings.background, backgroundTune: () => store.settings, backgroundImage: backgroundFile },
    reloadKeiroPages,
    setBackgroundImage,
  };
}

/** @param {string} url */
function hostLabel(url) {
  try {
    return new URL(url).host || 'this computer';
  } catch {
    return 'an unknown site';
  }
}

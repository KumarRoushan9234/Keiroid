// The small window: only the page an agent needs you in, and the bar with Done. It opens when Keiroid is minimised or in the
// tray, so a sign-in or a human check doesn't bring the whole browser back. The page is the tab itself, moved over for a while.
import { BaseWindow, WebContentsView, screen } from 'electron';

const SIZE = { width: 1040, height: 780 };
const MIN = { width: 420, height: 480 };
const BAR = 56;

export class SmallWindow {
  /**
   * @param {import('./tabs.js').Tabs} tabs
   * @param {{ page: string, preload: string, icon: string, theme: () => { scheme: string, vars: Record<string, string> }, request: (id: string) => object | undefined, links?: boolean }} options
   *   links: it shows a link from another app, instead of what an agent needs: closing it closes the page.
   */
  constructor(tabs, options) {
    this.tabs = tabs;
    this.options = options;
    /** @type {BaseWindow | null} */
    this.win = null;
    /** @type {WebContentsView | null} */
    this.bar = null;
    /** The request it is open for. */
    this.id = '';
    /** The page on show, last, and the pages it was opened from (a sign-in popup goes on top), by id: a closed page has none any more. @type {Map<number, import('./tabs.js').Tab>} */
    this.pages = new Map();
    tabs.on('popup', (/** @type {import('./tabs.js').Tab} */ tab) => { if (this.win && tab.opener !== null && this.pages.has(tab.opener)) this.put(tab); });
    tabs.on('removed', (/** @type {number} */ id) => this.gone(id));
    // Its tab was opened in the browser itself: that is where it is now.
    tabs.on('activated', (/** @type {import('./tabs.js').Tab} */ tab) => { if (this.pages.has(tab.id)) this.close(this.id); });
    tabs.on('change', () => this.send());
  }

  /** Whether a page is this window's bar. @param {Electron.WebContents} wc */
  owns(wc) {
    return Boolean(this.bar && !this.bar.webContents.isDestroyed() && this.bar.webContents === wc);
  }

  /** @param {import('./tabs.js').Tab} tab @param {string} id  The request it is for. */
  open(tab, id) {
    if (this.win) this.close(this.id);
    this.id = id;
    const area = screen.getPrimaryDisplay().workArea;
    const { options } = this;
    const { theme, icon, page, preload } = options;
    const win = new BaseWindow({
      width: Math.min(SIZE.width, area.width), height: Math.min(SIZE.height, area.height), minWidth: MIN.width, minHeight: MIN.height, center: true,
      title: 'Keiroid', icon, show: false, autoHideMenuBar: true, backgroundColor: theme().vars.bg,
    });
    win.setMenu(null);
    const bar = new WebContentsView({ webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false } });
    this.win = win;
    this.bar = bar;
    bar.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    bar.webContents.on('will-navigate', (e) => e.preventDefault());
    bar.webContents.on('did-finish-load', () => this.send());
    void bar.webContents.loadFile(page);
    win.contentView.addChildView(bar);
    win.on('resize', () => this.layout());
    // Closed by hand: the request stays open, in the browser.
    win.on('close', () => (options.links ? this.end() : this.release()));
    this.put(tab);
    if (options.links) return void win.show();
    win.showInactive();
    win.flashFrame(true);
    win.once('focus', () => win.flashFrame(false));
  }

  focus() {
    if (!this.win) return false;
    if (this.win.isMinimized()) this.win.restore();
    this.win.show();
    this.win.focus();
    return true;
  }

  /** @param {import('./tabs.js').Tab} tab */
  put(tab) {
    if (!this.win) return;
    if (this.options.links) tab.aside = 'little';
    this.pages.delete(tab.id);
    this.pages.set(tab.id, tab);
    tab.apart = this.win;
    this.win.contentView.addChildView(tab.view);
    tab.view.setVisible(true);
    this.layout();
    if (tab.sleeping) void this.tabs.wake(tab);
  }

  /** A page in it closed (a finished sign-in): back to the one it came from. @param {number} id */
  gone(id) {
    if (!this.pages.delete(id)) return;
    const last = [...this.pages.values()].pop();
    if (last) this.put(last);
    else this.close(this.id);
  }

  layout() {
    if (!this.win || !this.bar) return;
    const { width, height } = this.win.getContentBounds();
    this.bar.setBounds({ x: 0, y: 0, width, height: BAR });
    for (const tab of this.pages.values()) tab.view.setBounds({ x: 0, y: BAR, width, height: Math.max(0, height - BAR) });
  }

  send() {
    const request = this.id && this.options.request(this.id);
    if (!request || !this.bar || this.bar.webContents.isDestroyed() || this.bar.webContents.isLoading()) return;
    const { scheme, vars } = this.options.theme();
    this.bar.webContents.send('small', request, vars, scheme);
  }

  /** Give the pages back to the browser. */
  release() {
    const { win, bar, pages } = this;
    this.win = null;
    this.bar = null;
    this.id = '';
    this.pages = new Map();
    for (const tab of pages.values()) {
      tab.apart = null;
      tab.aside = '';
      if (win && !win.isDestroyed()) win.contentView.removeChildView(tab.view);
      this.tabs.takeBack(tab);
    }
    if (bar && !bar.webContents.isDestroyed()) bar.webContents.close();
  }

  /** Closed by hand with a link in it: its pages close too. */
  end() {
    const tabs = [...this.pages.values()];
    this.release();
    for (const tab of tabs) this.tabs.close(tab.id);
  }

  /** The request is answered. @param {string} id */
  close(id) {
    const { win } = this;
    if (!win || id !== this.id) return;
    this.release();
    if (!win.isDestroyed()) win.destroy();
  }
}

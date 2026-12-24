// One transparent view above the tabs for everything Keiroid draws over pages: the notification stack and menus.
// It covers the whole window while a menu is open (so a click outside closes it), shrinks to the notification
// stack otherwise, and hides when there is nothing to show. One view means one renderer process for both.
// The view is made on first use (a menu or a notice): sessions that never show one don't pay for a renderer.
import { WebContentsView } from 'electron';

const STACK_WIDTH = 380;
const MARGIN = 12;
/** With nothing to show for this long, the view goes, and its process with it. The next menu or notice makes a new one. */
const RELEASE_MS = 60_000;

export class Overlay {
  /** @param {Electron.BaseWindow} win @param {{ page: string, preload: string }} options */
  constructor(win, options) {
    this.win = win;
    this.options = options;
    this.menuOpen = false;
    /** The split divider is being dragged: cover the window so the pages don't take the mouse. */
    this.dragging = false;
    this.stackHeight = 0;
    /** Whether the page has finished loading (messages queued before that are delivered then). */
    this.loaded = false;
    /** @type {(() => void)[]} */
    this.onLoad = [];
    /** Run at the next load only. @type {(() => void)[]} */
    this.onceLoaded = [];
    /** @type {NodeJS.Timeout | undefined} */
    this.releaseTimer = undefined;
    /** @type {((wc: Electron.WebContents) => void)[]} */
    this.viewers = [];
    /** @type {WebContentsView | null} */
    this.instance = null;
  }

  /** Create the view on first use. @returns {WebContentsView | null} */
  ensure() {
    if (this.instance) return this.instance.webContents.isDestroyed() ? null : this.instance;
    if (this.win.isDestroyed()) return null;
    const view = new WebContentsView({
      webPreferences: { preload: this.options.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
    });
    this.instance = view;
    view.setBackgroundColor('#00000000');
    view.setVisible(false);
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    view.webContents.on('will-navigate', (e) => e.preventDefault());
    view.webContents.on('did-finish-load', () => {
      this.loaded = true;
      for (const run of [...this.onLoad, ...this.onceLoaded.splice(0)]) run();
    });
    void view.webContents.loadFile(this.options.page);
    this.win.contentView.addChildView(view);
    for (const cb of this.viewers) cb(view.webContents);
    return view;
  }

  get view() {
    return this.ensure();
  }

  get wc() {
    return /** @type {WebContentsView} */ (this.ensure()).webContents;
  }

  /** Whether a WebContents is the overlay's, without creating the view. @param {Electron.WebContents} wc */
  owns(wc) {
    return Boolean(this.instance && !this.instance.webContents.isDestroyed() && this.instance.webContents === wc);
  }

  /** Run `cb` with the overlay's WebContents now, or as soon as the view exists (for event listeners). @param {(wc: Electron.WebContents) => void} cb */
  onView(cb) {
    this.viewers.push(cb);
    if (this.instance && !this.instance.webContents.isDestroyed()) cb(this.instance.webContents);
  }

  /** Run `cb` once the overlay page is loaded (now if it already is). @param {() => void} cb */
  whenLoaded(cb) {
    if (this.loaded) cb();
    else this.onceLoaded.push(cb);
  }

  /** Size and show the view for what it holds now, and keep it on top. */
  layout() {
    const view = this.instance;
    if (!view || this.win.isDestroyed()) return;
    const { width, height } = this.win.getContentBounds();
    if (this.menuOpen || this.dragging) {
      view.setBounds({ x: 0, y: 0, width, height });
    } else {
      const w = Math.min(STACK_WIDTH, width - MARGIN * 2);
      const h = Math.min(this.stackHeight, height - MARGIN * 2);
      view.setBounds({ x: width - w - MARGIN, y: height - h - MARGIN, width: w, height: h });
    }
    view.setVisible(this.showing);
    clearTimeout(this.releaseTimer);
    if (this.showing) this.raise();
    else this.releaseTimer = setTimeout(() => this.release(), RELEASE_MS);
  }

  get showing() {
    return this.menuOpen || this.dragging || this.stackHeight > 0;
  }

  release() {
    const view = this.instance;
    if (!view || this.showing || !this.loaded) return;
    this.instance = null;
    this.loaded = false;
    if (!this.win.isDestroyed()) this.win.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }

  /** Tabs move to the top when shown; put the overlay back above them. */
  raise() {
    const view = this.instance;
    if (view && this.showing && !this.win.isDestroyed()) this.win.contentView.addChildView(view);
  }
}

// One transparent view above the tabs for everything Keiroid draws over pages: the notification stack and menus.
// It covers the whole window while a menu is open (so a click outside closes it), shrinks to the notification
// stack otherwise, and hides when there is nothing to show. One view means one renderer process for both.
import { WebContentsView } from 'electron';

const STACK_WIDTH = 380;
const MARGIN = 12;

export class Overlay {
  /** @param {Electron.BaseWindow} win @param {{ page: string, preload: string }} options */
  constructor(win, options) {
    this.win = win;
    this.menuOpen = false;
    /** The split divider is being dragged: cover the window so the pages don't take the mouse. */
    this.dragging = false;
    this.stackHeight = 0;
    /** @type {(() => void)[]} */
    this.onLoad = [];
    this.view = new WebContentsView({
      webPreferences: { preload: options.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
    });
    this.view.setBackgroundColor('#00000000');
    this.view.setVisible(false);
    this.view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    this.view.webContents.on('will-navigate', (e) => e.preventDefault());
    this.view.webContents.on('did-finish-load', () => { for (const run of this.onLoad) run(); });
    void this.view.webContents.loadFile(options.page);
    win.contentView.addChildView(this.view);
  }

  get wc() {
    return this.view.webContents;
  }

  /** Size and show the view for what it holds now, and keep it on top. */
  layout() {
    if (this.win.isDestroyed()) return;
    const { width, height } = this.win.getContentBounds();
    if (this.menuOpen || this.dragging) {
      this.view.setBounds({ x: 0, y: 0, width, height });
    } else {
      const w = Math.min(STACK_WIDTH, width - MARGIN * 2);
      const h = Math.min(this.stackHeight, height - MARGIN * 2);
      this.view.setBounds({ x: width - w - MARGIN, y: height - h - MARGIN, width: w, height: h });
    }
    const visible = this.menuOpen || this.dragging || this.stackHeight > 0;
    this.view.setVisible(visible);
    if (visible) this.raise();
  }

  /** Tabs move to the top when shown; put the overlay back above them. */
  raise() {
    if ((this.menuOpen || this.dragging || this.stackHeight > 0) && !this.win.isDestroyed()) this.win.contentView.addChildView(this.view);
  }
}

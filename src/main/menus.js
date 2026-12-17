// Menus drawn by Keiro instead of the OS, so they match the rest of the UI. One transparent view covers the window
// while a menu is open (a click outside closes it) and is hidden the rest of the time. The tray menu stays native.
import { WebContentsView } from 'electron';
import { toModel } from '../shared/menu.js';

export class Menus {
  /**
   * @param {Electron.BaseWindow} win
   * @param {{ page: string, preload: string, theme: () => Record<string, string>, focusUi: () => void }} options
   */
  constructor(win, options) {
    this.win = win;
    this.options = options;
    /** @type {Map<number, () => unknown>} */
    this.runs = new Map();
    this.open = false;
    /** @type {Electron.WebContents | null} */
    this.returnTo = null;
    this.view = new WebContentsView({
      webPreferences: { preload: options.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
    });
    this.view.setBackgroundColor('#00000000');
    this.view.setVisible(false);
    this.view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    this.view.webContents.on('will-navigate', (e) => e.preventDefault());
    void this.view.webContents.loadFile(options.page);
    win.contentView.addChildView(this.view);
    win.on('resize', () => this.close());
    win.on('blur', () => this.close());
    // Something inside the window took focus while a menu is open (a page finishing a load, say): keep the keyboard on
    // the menu. Clicks elsewhere already land on this view and close it; leaving the window closes it too.
    this.view.webContents.on('blur', () => {
      setTimeout(() => {
        if (this.open && !this.wc.isDestroyed() && this.win.isFocused()) this.wc.focus();
      }, 0);
    });
  }

  get wc() {
    return this.view.webContents;
  }

  /**
   * Open a menu at a point in window coordinates.
   * @param {import('../shared/menu.js').MenuItem[]} items
   * @param {{ x: number, y: number, align?: 'left' | 'right' }} at
   * @param {{ returnTo?: Electron.WebContents }} [options]  Who gets focus back when it closes (the toolbar by default).
   */
  show(items, at, options = {}) {
    if (this.win.isDestroyed() || this.wc.isDestroyed()) return;
    const { model, runs } = toModel(items, process.platform);
    if (!model.length) return;
    this.runs = runs;
    this.returnTo = options.returnTo ?? null;
    const { width, height } = this.win.getContentBounds();
    this.view.setBounds({ x: 0, y: 0, width, height });
    this.view.setVisible(true);
    this.win.contentView.addChildView(this.view);
    this.open = true;
    const point = { x: Math.round(Number(at.x) || 0), y: Math.round(Number(at.y) || 0), align: at.align === 'right' ? 'right' : 'left' };
    this.wc.send('menu', { model, at: point }, this.options.theme());
    this.wc.focus();
  }

  /** The user picked an item: close, then run it. @param {number} id */
  choose(id) {
    const run = this.runs.get(id);
    this.close();
    run?.();
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.runs = new Map();
    this.view.setVisible(false);
    if (!this.wc.isDestroyed()) this.wc.send('menu', null);
    const back = this.returnTo;
    this.returnTo = null;
    if (back && !back.isDestroyed()) back.focus();
    else this.options.focusUi();
  }

  /** Keep an open menu above tabs, which move to the top when shown. */
  raise() {
    if (this.open && !this.win.isDestroyed()) this.win.contentView.addChildView(this.view);
  }
}

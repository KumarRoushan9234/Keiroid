// Menus drawn by Keiroid instead of the OS, so they match the rest of the UI. They are drawn in the shared overlay view
// (overlay.js), which covers the window while a menu is open so a click outside closes it. The tray menu stays native.
import { toModel } from '../shared/menu.js';

export class Menus {
  /**
   * @param {Electron.BaseWindow} win
   * @param {import('./overlay.js').Overlay} overlay
   * @param {{ theme: () => Record<string, string>, focusUi: () => void }} options
   */
  constructor(win, overlay, options) {
    this.win = win;
    this.overlay = overlay;
    this.options = options;
    /** @type {Map<number, () => unknown>} */
    this.runs = new Map();
    this.open = false;
    /** @type {Electron.WebContents | null} */
    this.returnTo = null;
    win.on('resize', () => this.close());
    win.on('blur', () => this.close());
    // Something inside the window took focus while a menu is open (a page finishing a load, say): keep the keyboard on
    // the menu. Clicks elsewhere already land on this view and close it; leaving the window closes it too.
    overlay.onView((wc) => {
      wc.on('blur', () => {
        setTimeout(() => {
          if (this.open && !wc.isDestroyed()) wc.focus();
        }, 0);
      });
    });
  }

  get wc() {
    return this.overlay.wc;
  }

  /**
   * Open a menu at a point in window coordinates.
   * @param {import('../shared/menu.js').MenuItem[]} items
   * @param {{ x: number, y: number, align?: 'left' | 'right' }} at
   * @param {{ returnTo?: Electron.WebContents, onClose?: () => void }} [options]  returnTo gets focus back when it closes (the toolbar by default).
   */
  show(items, at, options = {}) {
    if (this.win.isDestroyed() || this.wc.isDestroyed()) return;
    const { model, runs } = toModel(items, process.platform);
    if (!model.length) return;
    this.runs = runs;
    this.returnTo = options.returnTo ?? null;
    this.onClose?.();
    this.onClose = options.onClose;
    this.open = true;
    this.overlay.menuOpen = true;
    this.overlay.ensure();
    this.overlay.layout();
    const point = { x: Math.round(Number(at.x) || 0), y: Math.round(Number(at.y) || 0), align: at.align === 'right' ? 'right' : 'left' };
    // The overlay view is made on first use: send the menu once its page is loaded.
    this.overlay.whenLoaded(() => {
      if (!this.open || !this.overlay.owns(this.wc)) return;
      this.wc.send('menu', { model, at: point }, this.options.theme());
      this.wc.focus();
    });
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
    this.overlay.menuOpen = false;
    this.overlay.layout();
    if (!this.wc.isDestroyed()) this.wc.send('menu', null);
    this.onClose?.();
    this.onClose = undefined;
    const back = this.returnTo;
    this.returnTo = null;
    if (back && !back.isDestroyed()) back.focus();
    else this.options.focusUi();
  }
}

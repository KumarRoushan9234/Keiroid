// Notifications: one stack in the bottom-right corner of the window, above every tab, plus the system's own
// notifications when the window isn't in view. Everything that tells the user something goes through `show()`.
import { Notification, WebContentsView } from 'electron';
import { addNotice, wantsSystem } from '../shared/notices.js';

const WIDTH = 380;
const MARGIN = 12;

/**
 * @typedef {object} NoticeOptions
 * @property {string} body
 * @property {string} [title]
 * @property {import('../shared/notices.js').NoticeKind} [kind]
 * @property {string} [key]  Same key replaces the earlier notice.
 * @property {{ label: string, run: () => void }[]} [actions]
 * @property {boolean} [sticky]  Stays until closed.
 * @property {boolean} [system]  Worth a system notification even with "important only".
 */

export class Notices {
  /**
   * @param {Electron.BaseWindow} win
   * @param {{ page: string, preload: string, appName: string, icon: string, inView: () => boolean,
   *   setting: () => 'all' | 'important' | 'off', bringBack: () => void, theme: () => Record<string, string> }} options
   */
  constructor(win, options) {
    this.win = win;
    this.options = options;
    /** @type {import('../shared/notices.js').Notice[]} */
    this.list = [];
    /** @type {Map<number, (() => void)[]>} */
    this.runs = new Map();
    this.nextId = 1;
    this.height = 0;
    this.view = new WebContentsView({
      webPreferences: { preload: options.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
    });
    this.view.setBackgroundColor('#00000000');
    this.view.setVisible(false);
    this.view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    this.view.webContents.on('will-navigate', (e) => e.preventDefault());
    this.view.webContents.on('did-finish-load', () => this.send());
    void this.view.webContents.loadFile(options.page);
    win.contentView.addChildView(this.view);
    win.on('resize', () => this.place());
  }

  get wc() {
    return this.view.webContents;
  }

  /** Show a notice. Returns its id. @param {NoticeOptions} input */
  show(input) {
    const id = this.nextId++;
    const { list, notice, replaced } = addNotice(this.list, { ...input, actions: input.actions?.map((a) => a.label) }, id);
    if (replaced !== null) this.runs.delete(replaced);
    for (const gone of this.list) if (!list.includes(gone)) this.runs.delete(gone.id);
    this.list = list;
    if (input.actions?.length) this.runs.set(id, input.actions.map((a) => a.run));
    this.send();
    if (!this.options.inView() && Notification.isSupported() && wantsSystem(notice.kind, this.options.setting(), Boolean(input.system))) {
      const system = new Notification({ title: notice.title || this.options.appName, body: notice.body, icon: this.options.icon, silent: notice.kind === 'info' || notice.kind === 'success' });
      system.on('click', () => {
        this.options.bringBack();
        this.runs.get(id)?.[0]?.();
      });
      system.show();
    }
    return id;
  }

  /** @param {number} id */
  close(id) {
    if (!this.list.some((n) => n.id === id)) return;
    this.list = this.list.filter((n) => n.id !== id);
    this.runs.delete(id);
    this.send();
  }

  /** Run one of a notice's buttons, then close it. @param {number} id @param {number} index */
  act(id, index) {
    const run = this.runs.get(id)?.[index];
    this.close(id);
    run?.();
  }

  /** The stack measured itself. @param {number} height */
  resize(height) {
    this.height = Math.max(0, Math.min(Math.round(height), 2000));
    this.place();
  }

  /** Keep the stack above tabs, which move to the top when shown. */
  raise() {
    if (this.height && !this.win.isDestroyed()) this.win.contentView.addChildView(this.view);
  }

  /** @private */
  place() {
    if (this.win.isDestroyed()) return;
    const { width, height } = this.win.getContentBounds();
    const w = Math.min(WIDTH, width - MARGIN * 2);
    const h = Math.min(this.height, height - MARGIN * 2);
    this.view.setBounds({ x: width - w - MARGIN, y: height - h - MARGIN, width: w, height: h });
    this.view.setVisible(h > 0);
    this.raise();
  }

  /** Send the list and colours to the stack. */
  send() {
    if (!this.wc.isDestroyed() && !this.wc.isLoading()) this.wc.send('notices', this.list, this.options.theme());
  }
}

// Notifications: one stack in the bottom-right corner of the window, above every tab, plus the system's own
// notifications when the window isn't in view. Everything that tells the user something goes through `show()`.
// The stack is drawn in the shared overlay view (overlay.js).
import { Notification } from 'electron';
import { addNotice, sendSystem } from '../shared/notices.js';

/**
 * @typedef {object} NoticeOptions
 * @property {string} body
 * @property {string} [title]
 * @property {import('../shared/notices.js').NoticeKind} [kind]
 * @property {string} [key]  Same key replaces the earlier notice.
 * @property {{ label: string, run: () => void }[]} [actions]
 * @property {() => void} [open]  What a click on the system notification itself does; without it, the first action.
 * @property {{ label: string, run: () => void }[]} [answers]  Buttons on the system notification, so it can be answered without opening the window.
 * @property {{ hint: string, run: (text: string) => void }} [reply]  A box to type in on the system notification (Windows and macOS).
 * @property {boolean} [sticky]  Stays until closed.
 * @property {boolean} [system]  Worth a system notification even with "important only".
 * @property {boolean} [quiet]  Not in the corner: the window already shows it (the agent bar). The system notification still goes out.
 */

export class Notices {
  /**
   * @param {Electron.BaseWindow} win
   * @param {import('./overlay.js').Overlay} overlay
   * @param {{ appName: string, icon: string, inView: () => boolean,
   *   setting: () => 'all' | 'important' | 'off', bringBack: () => void, system: boolean, theme: () => Record<string, string> }} options
   */
  constructor(win, overlay, options) {
    this.win = win;
    this.overlay = overlay;
    this.options = options;
    /** @type {import('../shared/notices.js').Notice[]} */
    this.list = [];
    /** @type {Map<number, (() => void)[]>} */
    this.runs = new Map();
    this.nextId = 1;
    /** System notifications on screen, held so their click still works (and they aren't collected early). */
    this.systems = new Map();
    overlay.onLoad.push(() => this.send());
  }

  get wc() {
    return this.overlay.wc;
  }

  /** Whether system notifications work here (they are off in test runs). */
  get canNotify() {
    return this.options.system && Notification.isSupported();
  }

  /** Show a notice. Returns its id. @param {NoticeOptions} input */
  show(input) {
    const id = this.nextId++;
    const { list, notice, replaced } = addNotice(this.list, { ...input, actions: input.actions?.map((a) => a.label) }, id);
    if (!input.quiet) {
      if (replaced !== null) this.runs.delete(replaced);
      for (const gone of this.list) if (!list.includes(gone)) this.runs.delete(gone.id);
      this.list = list;
      if (input.actions?.length) this.runs.set(id, input.actions.map((a) => a.run));
      this.send();
    }
    if (this.canNotify && sendSystem(notice.kind, this.options.setting(), { inView: this.options.inView(), forced: Boolean(input.system) })) {
      const urgent = notice.kind === 'attention';
      const system = new Notification({
        title: notice.title || this.options.appName, body: notice.body, icon: this.options.icon,
        silent: notice.kind === 'info' || notice.kind === 'success', timeoutType: urgent ? 'never' : 'default',
        actions: (input.answers ?? []).map(({ label }) => ({ type: /** @type {const} */ ('button'), text: label })),
        ...(input.reply ? { hasReply: true, replyPlaceholder: input.reply.hint } : {}),
      });
      const held = input.key ?? id;
      // The same thing again replaces its notification instead of piling up in the action centre.
      this.systems.get(held)?.close();
      this.systems.set(held, system);
      const forget = () => { if (this.systems.get(held) === system) this.systems.delete(held); };
      system.on('click', () => {
        forget();
        this.options.bringBack();
        (input.open ?? input.actions?.[0]?.run)?.();
        this.close(id);
      });
      system.on('action', (details) => {
        forget();
        input.answers?.[details.actionIndex]?.run();
        this.close(id);
      });
      system.on('reply', (details) => {
        forget();
        input.reply?.run(details.reply);
        this.close(id);
      });
      system.on('close', forget);
      system.on('failed', (_e, error) => console.error('System notification failed:', error));
      system.show();
    }
    return id;
  }

  /** Take down the notice with this key, and its system notification: the thing it asked for is done. @param {string} key */
  closeKey(key) {
    this.systems.get(key)?.close();
    this.systems.delete(key);
    const found = this.list.find((n) => n.key === key);
    if (found) this.close(found.id);
  }

  /** @param {number} id */
  close(id) {
    if (!this.list.some((n) => n.id === id)) return;
    this.list = this.list.filter((n) => n.id !== id);
    this.runs.delete(id);
    this.send();
  }

  /** Clear all: everything that isn't waiting for an answer. */
  clear() {
    const kept = this.list.filter((n) => n.kind === 'attention');
    for (const n of this.list) if (!kept.includes(n)) this.runs.delete(n.id);
    this.list = kept;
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
    this.overlay.stackHeight = Math.max(0, Math.min(Math.round(height), 2000));
    this.overlay.layout();
  }

  /** Send the list and colours to the stack. */
  send() {
    if (!this.list.length && !this.overlay.instance) return; // nothing to show, and nothing showing
    if (!this.wc.isDestroyed() && !this.wc.isLoading()) this.wc.send('notices', this.list, this.options.theme());
  }
}

// Form controls shared by the browser chrome and the Settings window.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from preload.cjs.
import { call, h } from './dom.js';

export const switchButton = (on, onclick, title) => h('button', { class: `switch${on ? ' on' : ''}`, role: 'switch', onclick, title, 'aria-checked': String(on) });

/** A code block with a copy button. `shown` hides secrets on screen while the real text is copied. */
export function copyBlock(text, shown = text, onCopied = () => {}) {
  return h('div', { class: 'code' }, shown, h('button', { class: 'icon copy', icon: 'copy', title: 'Copy', onclick: () => call('copy', text).then(onCopied) }));
}

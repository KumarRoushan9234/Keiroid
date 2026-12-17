// The notification stack. Main owns the list; this draws it, runs each notice's timer (paused while hovered)
// and reports its height so main can size the view.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from ui-preload.cjs.
import { $, call, h } from './dom.js';

const GLYPH = { info: 'info', success: 'check', error: 'warning', attention: 'hand' };
const stack = $('stack');
/** @type {Map<number, { el: HTMLElement, left: number, started: number, timer: number }>} */
const shown = new Map();
let hovered = false;

const report = () => call('notice:size', stack.children.length ? stack.getBoundingClientRect().height : 0);

function arm(id, entry) {
  clearTimeout(entry.timer);
  if (entry.left <= 0 || hovered) return;
  entry.started = Date.now();
  entry.timer = setTimeout(() => call('notice:close', id), entry.left);
}

function card(n) {
  const el = h('div', { class: `notice ${n.kind}`, role: n.kind === 'error' || n.kind === 'attention' ? 'alert' : 'status' },
    h('span', { class: 'glyph', icon: GLYPH[n.kind] ?? 'info' }),
    h('div', { class: 'text' },
      n.title ? h('div', { class: 'title' }, n.title) : null,
      h('div', { class: 'body' }, n.body, n.count > 1 ? h('span', { class: 'count' }, `×${n.count}`) : null)),
    h('button', { class: 'close', icon: 'x', title: 'Close', 'aria-label': 'Close', onclick: () => call('notice:close', n.id) }),
    n.actions.length ? h('div', { class: 'actions' }, ...n.actions.map((label, i) => h('button', { onclick: () => call('notice:act', n.id, i) }, label))) : null,
    n.ms ? h('span', { class: 'timer', style: `animation-duration: ${n.ms}ms` }) : null);
  return el;
}

let appliedVars = new Set();
function draw(list, vars) {
  const root = document.documentElement;
  for (const key of appliedVars) if (!(key in (vars ?? {}))) root.style.removeProperty(`--${key}`);
  for (const [key, value] of Object.entries(vars ?? {})) root.style.setProperty(`--${key}`, value);
  appliedVars = new Set(Object.keys(vars ?? {}));
  const ids = new Set(list.map((n) => n.id));
  for (const [id, entry] of shown) {
    if (ids.has(id)) continue;
    clearTimeout(entry.timer);
    shown.delete(id);
    entry.el.classList.add('out');
    const gone = () => { entry.el.remove(); report(); };
    entry.el.addEventListener('animationend', gone, { once: true });
    setTimeout(gone, 400);
  }
  for (const n of list) {
    if (shown.has(n.id)) continue;
    const entry = { el: card(n), left: n.ms, started: 0, timer: 0 };
    shown.set(n.id, entry);
    stack.append(entry.el);
    arm(n.id, entry);
  }
  report();
}

stack.addEventListener('mouseenter', () => {
  hovered = true;
  for (const entry of shown.values()) {
    if (!entry.timer) continue;
    clearTimeout(entry.timer);
    entry.timer = 0;
    entry.left = Math.max(800, entry.left - (Date.now() - entry.started));
  }
});
stack.addEventListener('mouseleave', () => {
  hovered = false;
  for (const [id, entry] of shown) arm(id, entry);
});
new ResizeObserver(report).observe(stack);
window.keiroid.on('notices', draw);

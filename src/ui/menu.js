// Draws menus sent by main (src/main/menus.js) and sends back the picked item's id. Keyboard: arrows, Enter, Esc,
// → and ← for submenus, and typing a letter jumps to the next item starting with it.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from ui-preload.cjs.
import { fit } from '../shared/menu.js';
import { $, call, h } from './dom.js';

const root = $('menus');
/** Open levels, outermost first. @type {{ el: HTMLElement, items: any[], rows: (HTMLElement|null)[], on: number }[]} */
let levels = [];
let hoverTimer = 0;

const usable = (item) => item && !item.sep && item.enabled;
const close = () => call('menu:close');
const choose = (item) => {
  if (!usable(item)) return;
  if (item.submenu) return openSub(levels.length - 1, item);
  call('menu:choose', item.id);
};

function row(item, depth, index) {
  if (item.sep) return h('div', { class: 'sep', role: 'separator' });
  const cls = ['row', item.enabled ? '' : 'off', item.danger ? 'danger' : '', item.checked ? 'checked' : ''].filter(Boolean).join(' ');
  return h('div', {
    class: cls, role: 'menuitem', 'aria-disabled': item.enabled ? undefined : 'true', 'aria-haspopup': item.submenu ? 'menu' : undefined,
    onmousemove: () => { if (levels[depth]?.on !== index) select(depth, index, true); },
    onclick: () => choose(item),
  },
  h('span', { class: 'glyph', icon: item.checked ? 'check' : item.icon || undefined }),
  h('span', { class: 'label' }, item.label),
  h('span', { class: 'accel' }, item.accel),
  h('span', { class: 'more', icon: item.submenu ? 'right' : undefined }));
}

function build(items, depth, at) {
  const rows = [];
  const el = h('div', { class: `menu${depth ? ' sub' : ''}`, role: 'menu', tabindex: '-1' }, ...items.map((item, i) => {
    const r = row(item, depth, i);
    rows.push(item.sep ? null : r);
    return r;
  }));
  el.style.visibility = 'hidden';
  root.append(el);
  const { width, height } = el.getBoundingClientRect();
  const spot = fit(at, width, height, innerWidth, innerHeight);
  el.style.left = `${spot.x}px`;
  el.style.top = `${spot.y}px`;
  el.style.setProperty('--origin', `${spot.x < at.x - 1 ? 'right' : 'left'} ${spot.y < at.y - 1 ? 'bottom' : 'top'}`);
  el.style.visibility = '';
  return { el, items, rows, on: -1 };
}

function trim(depth) {
  for (const level of levels.splice(depth + 1)) level.el.remove();
}

function select(depth, index, fromMouse = false) {
  trim(depth);
  const level = levels[depth];
  level.rows[level.on]?.classList.remove('on');
  level.on = index;
  const el = level.rows[index];
  if (!el) return;
  el.classList.add('on');
  el.scrollIntoView({ block: 'nearest' });
  clearTimeout(hoverTimer);
  const item = level.items[index];
  if (fromMouse && item.submenu && item.enabled) hoverTimer = setTimeout(() => openSub(depth, item), 120);
}

function openSub(depth, item) {
  const level = levels[depth];
  const anchor = level.rows[level.on]?.getBoundingClientRect();
  if (!anchor || !item.submenu?.length) return;
  trim(depth);
  const sub = build(item.submenu, depth + 1, { x: anchor.right + 2, y: anchor.top - 4 });
  // A submenu that doesn't fit on the right opens on the left of its parent row.
  if (parseFloat(sub.el.style.left) < anchor.right) sub.el.style.left = `${Math.max(8, anchor.left - sub.el.offsetWidth - 2)}px`;
  levels.push(sub);
}

function step(dir) {
  const level = levels[levels.length - 1];
  const n = level.items.length;
  for (let k = 1; k <= n; k++) {
    const i = (level.on + dir * k + n * 2) % n;
    if (usable(level.items[i])) return select(levels.length - 1, i);
  }
}

function typeAhead(letter) {
  const level = levels[levels.length - 1];
  const n = level.items.length;
  for (let k = 1; k <= n; k++) {
    const i = (level.on + k) % n;
    const item = level.items[i];
    if (usable(item) && item.label.toLowerCase().startsWith(letter)) return select(levels.length - 1, i);
  }
}

let appliedVars = new Set();
function draw(menu, vars) {
  for (const key of appliedVars) if (!(key in (vars ?? {}))) document.documentElement.style.removeProperty(`--${key}`);
  for (const [key, value] of Object.entries(vars ?? {})) document.documentElement.style.setProperty(`--${key}`, value);
  appliedVars = new Set(Object.keys(vars ?? {}));
  clearTimeout(hoverTimer);
  root.replaceChildren();
  levels = [];
  document.body.classList.toggle('full', Boolean(menu));
  if (!menu) return;
  levels.push(build(menu.model, 0, menu.at));
  levels[0].el.focus();
}

addEventListener('keydown', (e) => {
  if (!levels.length) return;
  const level = levels[levels.length - 1];
  const item = level.items[level.on];
  if (e.key === 'Escape') {
    if (levels.length > 1) trim(levels.length - 2);
    else close();
  } else if (e.key === 'ArrowDown') step(1);
  else if (e.key === 'ArrowUp') step(-1);
  else if (e.key === 'Home') { level.on = -1; step(1); }
  else if (e.key === 'End') { level.on = 0; step(-1); }
  else if (e.key === 'ArrowRight' && item?.submenu && item.enabled) { openSub(levels.length - 1, item); step(1); }
  else if (e.key === 'ArrowLeft' && levels.length > 1) trim(levels.length - 2);
  else if (e.key === 'Enter' || e.key === ' ') {
    if (item?.submenu) { openSub(levels.length - 1, item); step(1); } else choose(item);
  } else if (e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) typeAhead(e.key.toLowerCase());
  else if (e.key === 'Tab') e.preventDefault();
  else return;
  e.preventDefault();
});
const outside = (e) => !(e.target instanceof Element && e.target.closest('.menu'));
addEventListener('mousedown', (e) => { if (outside(e)) close(); });
addEventListener('contextmenu', (e) => { e.preventDefault(); if (outside(e)) close(); });
window.keiroid.on('menu', draw);

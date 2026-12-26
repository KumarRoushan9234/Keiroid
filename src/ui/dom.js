// Small DOM helpers and icons shared by the browser UI's modules.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from preload.cjs.

import { ICONS, VIEWBOX } from './icons.js';

export { ICONS };

export const $ = (id) => document.getElementById(id);
export const call = (channel, ...args) => window.keiroid.invoke(channel, ...args);

/** Build an element. Text always goes in as text, never as HTML. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false || value === null) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key === 'icon') el.innerHTML = svg(value);
    else if (key in el && key !== 'list') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) el.append(child);
  return el;
}

/** An inline SVG icon as a string, for innerHTML on static buttons. @param {keyof typeof ICONS} name */
export function svg(name) {
  return `<svg viewBox="${VIEWBOX}" aria-hidden="true">${ICONS[name]}</svg>`;
}

/** The message of an error from main, without Electron's wrapper. */
export const cleanError = (error) => String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** Human-sized bytes: 812 KB, 4.2 MB. @param {number} n */
export function bytes(n) {
  if (!n || n < 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

/** Ctrl+Z outside a text box takes back the last closed tab, setting or bookmark change. */
export function undoKey() {
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z' || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    e.preventDefault();
    call('command', 'undo');
  });
}

// Command palette (Ctrl+K): one box for commands, open tabs, search engines, history and bookmarks.
// It floats over the page, so main lifts the UI view on top while it is open (same as address suggestions).
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from preload.cjs.
import { allEngines } from '../shared/engines.js';
import { $, call, h } from './dom.js';

const COMMANDS = [
  ['new-tab', 'New tab', 'Ctrl+T', 'plus'],
  ['private-tab', 'New private tab', 'Ctrl+Shift+N', 'mask'],
  ['reopen-tab', 'Reopen closed tab', 'Ctrl+Shift+T', 'reload'],
  ['undo', 'Undo last change', '', 'reload'],
  ['open-file', 'Open file', 'Ctrl+O', 'folder'],
  ['close-tab', 'Close tab', 'Ctrl+W', 'x'],
  ['duplicate-tab', 'Duplicate tab', '', 'copy'],
  ['pin-tab', 'Pin or unpin tab', '', 'pin'],
  ['mute-tab', 'Mute or unmute tab', '', 'muted'],
  ['find', 'Find in page', 'Ctrl+F', 'search'],
  ['reader', 'Reader mode', 'Alt+R', 'book'],
  ['print', 'Print', 'Ctrl+P', 'copy'],
  ['save-page', 'Save page as', '', 'download'],
  ['view-source', 'View page source', 'Ctrl+U', 'code'],
  ['bookmark', 'Bookmark this page', 'Ctrl+D', 'star'],
  ['bookmarks', 'Bookmarks', 'Ctrl+Shift+O', 'star'],
  ['history', 'History', 'Ctrl+H', 'reload'],
  ['downloads', 'Downloads', 'Ctrl+Shift+J', 'download'],
  ['fullscreen', 'Full screen', 'F11', 'up'],
  ['zoom-in', 'Zoom in', 'Ctrl+=', 'plus'],
  ['zoom-out', 'Zoom out', 'Ctrl+-', 'search'],
  ['zoom-reset', 'Actual size', 'Ctrl+0', 'search'],
  ['ask', 'Ask about this page', 'Ctrl+J', 'ask'],
  ['shields', 'Shields', '', 'shield'],
  ['agents', 'Agents', '', 'agent'],
  ['settings', 'Settings', '', 'settings'],
  ['devtools', 'Developer tools', 'F12', 'code'],
  ['split-view', 'Split view', '', 'split'],
  ['new-space', 'New space', '', 'layout'],
  ['next-space', 'Next space', '', 'layout'],
  ['previous-space', 'Previous space', '', 'layout'],
  ['tab-layout', 'Vertical tabs or tabs on top', '', 'layout'],
  ['sidebar', 'Fold the tab sidebar', 'Ctrl+Shift+B', 'layout'],
];
const MAX_ITEMS = 12;

/** Every word of the query appears in the text. @param {string} text @param {string[]} words */
const matches = (text, words) => words.every((w) => text.toLowerCase().includes(w));

/** @param {() => any} getState */
export function initPalette(getState) {
  const root = $('palette');
  const input = h('input', { class: 'text', spellcheck: false, placeholder: 'Type a command, tab, site or search', 'aria-label': 'Command palette', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'palette-items', 'aria-autocomplete': 'list' });
  const list = h('div', { class: 'items', role: 'listbox', id: 'palette-items' });
  root.replaceChildren(h('div', { class: 'box' }, input, list));
  let items = [];
  let index = 0;
  let seq = 0;

  const close = () => {
    if (root.hidden) return;
    root.hidden = true;
    call('suggest:open', false);
  };
  const run = (item) => {
    close();
    item?.run();
  };
  const draw = () => {
    if (!items.length) {
      list.replaceChildren(h('div', { class: 'none' }, input.value.trim() ? 'No results' : 'Type to search'));
      input.removeAttribute('aria-activedescendant');
      return;
    }
    index = Math.min(Math.max(index, 0), items.length - 1);
    list.replaceChildren(...items.map((item, i) => h('div', {
      class: `item${i === index ? ' on' : ''}`, role: 'option', id: `palette-item-${i}`, 'aria-selected': String(i === index),
      onmousedown: (e) => { e.preventDefault(); run(item); },
      onmousemove: () => { if (index !== i) { index = i; draw(); } },
    }, h('span', { class: 'kind', icon: item.icon }), h('span', { class: 'title' }, item.title), item.hint ? h('span', { class: 'hint' }, item.hint) : null)));
    input.setAttribute('aria-activedescendant', `palette-item-${index}`);
    list.children[index]?.scrollIntoView({ block: 'nearest' });
  };
  const update = async () => {
    const state = getState();
    const text = input.value.trim();
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const mine = ++seq;
    const engines = allEngines(state?.settings.customEngines);
    /** @type {any[]} */
    const out = [];
    // "gh rust", "@gh rust": search with that engine.
    const keyed = /^@?(\S+)\s+(.+)$/.exec(text);
    const engine = keyed && engines.find((e) => e.keyword === keyed[1].toLowerCase());
    if (engine) out.push({ icon: 'search', title: `Search ${engine.name} for “${keyed[2]}”`, hint: engine.keyword, run: () => call('nav:go', `${engine.keyword} ${keyed[2]}`) });
    else if (text) out.push({ icon: 'search', title: text, hint: 'Search or go', run: () => call('nav:go', text) });
    if (text.startsWith('@')) {
      const q = text.slice(1).toLowerCase();
      for (const e of engines.filter((e) => !q || e.name.toLowerCase().includes(q) || e.keyword.startsWith(q)).slice(0, MAX_ITEMS)) {
        out.push({ icon: 'search', title: e.name, hint: e.keyword, run: () => { setTimeout(() => window.dispatchEvent(new CustomEvent('keiro-chip', { detail: e })), 0); } });
      }
    } else {
      for (const [id, title, hint, icon] of COMMANDS) if (!words.length || matches(title, words)) out.push({ icon, title, hint, run: () => call('command', id) });
      for (const t of state?.tabs ?? []) {
        if (t.owner !== 'user' || !words.length || !matches(`${t.title} ${t.url}`, words)) continue;
        out.push({ icon: t.private ? 'mask' : 'forward', title: t.title, hint: 'Switch to tab', run: () => call('tab:activate', t.id) });
      }
    }
    items = out.slice(0, MAX_ITEMS);
    // New text, new list: start at the top. Suggestions only append below, so a move made while they load stays.
    index = 0;
    draw();
    if (text && !text.startsWith('@')) {
      const found = await call('suggest', text).catch(() => []);
      if (mine !== seq || root.hidden) return;
      const known = new Set(items.map((i) => i.title));
      items = [...items, ...found.filter((f) => !known.has(f.title || f.url)).map((f) => ({
        icon: f.kind === 'bookmark' ? 'star' : 'reload', title: f.title || f.url, hint: f.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40), run: () => call('nav:go', f.url),
      }))].slice(0, MAX_ITEMS + 6);
      draw();
    }
  };

  input.addEventListener('input', update);
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return; // the keys belong to the input method
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      index = (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(items.length, 1);
      draw();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(items[index]);
    } else if (e.key === 'Escape') close();
  });
  input.addEventListener('blur', close);
  root.addEventListener('mousedown', (e) => { if (e.target === root) close(); });

  const open = (initial = '') => {
    if (!root.hidden) return close();
    root.hidden = false;
    call('suggest:open', true);
    input.value = initial;
    input.focus();
    update();
  };
  window.keiroid.on('palette', () => open());
  return { open, close };
}

// The browser UI: tab strip, toolbar, agent bar and side panel. It renders whatever state main sends.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from preload.cjs.
import { allEngines, engineByKeyword } from '../shared/engines.js';
import { $, call, h, svg } from './dom.js';
import { initFind } from './find.js';
import { initPalette } from './palette.js';
import { downloadsPanel } from './downloads.js';
import { askPanel } from './ask.js';

import { switchButton } from './controls.js';
import { foldConsole } from '../shared/devlog.js';
import { formatMemory } from '../shared/stats.js';
import { PANEL } from '../shared/panel.js';
import { wantsText } from '../shared/permissions.js';
import { describeAction, duration, sessions } from '../shared/timeline.js';
import { stripOrder } from '../shared/groups.js';
import { DEVICES, THROTTLE, screenSize } from '../shared/devices.js';

let state = null;
const toast = (body, kind = 'info') => call('notify', { body, kind });

// ---------- static toolbar ----------
$('new-tab').innerHTML = svg('plus');
$('reader-btn').innerHTML = svg('book');
$('reader-btn').onclick = () => call('command', 'reader');
$('new-tab').oncontextmenu = (e) => { e.preventDefault(); call('tab:private'); };
initFind();
initPalette(() => state);
window.addEventListener('keiro-chip', (e) => { $('address').focus(); setChip(e.detail); $('address').value = ''; });
$('back').innerHTML = svg('back');
$('forward').innerHTML = svg('forward');
$('menu-btn').innerHTML = svg('menu');
$('menu-btn').onclick = () => {
  const r = $('menu-btn').getBoundingClientRect();
  call('menu:main', { x: r.right, y: r.bottom + 4, align: 'right' });
};
$('star').innerHTML = `<span class="r">${svg('star')}</span><span class="f">${svg('starFill')}</span>`;
$('key').innerHTML = svg('key');
$('key').onclick = () => {
  const r = $('key').getBoundingClientRect();
  call('logins:menu', { x: r.left, y: r.bottom + 6 });
};
// What the open site may use. One button that opens into four when pointed at or pressed, and closes when left; one that is
// in use stays out, lit.
const KIND_ICONS = { camera: 'camera', microphone: 'mic', location: 'location', notifications: 'bell' };
const KIND_LABELS = { camera: 'Camera', microphone: 'Microphone', location: 'Location', notifications: 'Notifications' };
const useButtons = Object.entries(KIND_ICONS).map(([kind, icon]) => {
  const button = h('button', { class: 'pill', onclick: () => {
    const r = button.getBoundingClientRect();
    usesHeld = true;
    call('permission:menu', kind, { x: r.left, y: r.bottom + 6 }).finally(() => { usesHeld = false; if (!$('uses').matches(':hover')) openUses(false, USES_CLOSE_MS); });
  } }, h('span', { class: 'glyph', icon }));
  return { kind, button };
});
const USES_OPEN_MS = 120;
const USES_CLOSE_MS = 400;
let usesTimer = 0;
/** Its menu is open. */
let usesHeld = false;
/** @param {boolean} open @param {number} delay */
function openUses(open, delay) {
  clearTimeout(usesTimer);
  usesTimer = window.setTimeout(() => {
    if (usesHeld) return;
    $('uses').classList.toggle('open', open);
    usesBtn.setAttribute('aria-expanded', String(open));
  }, delay);
}
const usesBtn = h('button', { class: 'pill', id: 'uses-btn', title: 'Site permissions', 'aria-expanded': 'false', onclick: () => openUses(true, 0) }, h('span', { class: 'glyph', icon: 'sliders' }));
// The button is last, so it stays under the pointer while the others open beside it.
$('uses').replaceChildren(...useButtons.map((u) => u.button), usesBtn);
$('uses').onmouseenter = () => openUses(true, USES_OPEN_MS);
$('uses').onmouseleave = () => openUses(false, USES_CLOSE_MS);
$('uses').addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) openUses(true, 0); });
$('uses').addEventListener('focusout', (e) => { if (!$('uses').contains(e.relatedTarget)) openUses(false, USES_CLOSE_MS); });
$('new-tab').onclick = () => call('tab:new').then(focusAddress);
$('back').onclick = () => call('nav:back');
$('forward').onclick = () => call('nav:forward');
$('reload').onclick = () => call('nav:reload');
for (const button of document.querySelectorAll('[data-panel]')) {
  button.onclick = () => call('panel', state?.panel === button.dataset.panel ? '' : button.dataset.panel);
}
// The panel's inner edge: drag it, use the arrow keys, or double-click for the usual width. Main keeps the drag going over the page.
const grip = $('panel-grip');
grip.onpointerdown = (e) => {
  if (e.button !== 0) return;
  grip.setPointerCapture(e.pointerId);
  grip.classList.add('dragging');
  call('divider:drag', 'panel');
};
grip.onpointermove = (e) => { if (grip.hasPointerCapture(e.pointerId)) call('divider:move', e.clientX, e.clientY); };
grip.onpointerup = () => call('divider:drag', null);
grip.onlostpointercapture = () => grip.classList.remove('dragging');
grip.ondblclick = () => call('panel:width');
grip.onkeydown = (e) => {
  const step = { ArrowLeft: 1, ArrowRight: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  call('panel:width', state.panelWidth + step * (grip.classList.contains('left') ? -1 : 1) * PANEL_NUDGE);
};
// Keyword chip: type an engine keyword ("gh") and press Tab to search with it.
let chipEngine = null;
function setChip(engine) {
  chipEngine = engine;
  $('engine-chip').textContent = engine ? engine.name : '';
  $('engine-chip').hidden = !engine;
  $('address-form').classList.toggle('chipped', Boolean(engine));
  if (engine) $('address-form').style.setProperty('--chip-w', `${$('engine-chip').offsetWidth + 14}px`);
}
// Suggestions from history and bookmarks. The list hangs over the page, so main lifts this view on top while it shows.
const suggest = { items: [], index: -1, open: false, seq: 0 };
function showSuggestions(items) {
  suggest.items = items;
  suggest.index = -1;
  const box = $('suggest');
  box.replaceChildren(...items.map((item, i) => h('div', { class: 'item', onmousedown: (e) => { e.preventDefault(); goTo(i); } },
    h('span', { icon: item.kind === 'bookmark' ? 'star' : item.kind === 'engine' ? 'search' : 'reload', class: 'kind' }),
    h('span', { class: 'title' }, item.title || item.url),
    h('span', { class: 'url' }, item.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')))));
  const open = items.length > 0;
  // Narrow windows: use the full width rather than the narrow address box.
  const form = $('address-form').getBoundingClientRect();
  const narrow = window.innerWidth < 760;
  box.style.left = narrow ? `${8 - form.left}px` : '';
  box.style.right = narrow ? `${form.right - (window.innerWidth - 8)}px` : '';
  box.hidden = !open;
  if (open !== suggest.open) {
    suggest.open = open;
    document.documentElement.classList.toggle('suggesting', open);
    call('suggest:open', open);
  }
}
function moveSuggestion(step) {
  const n = suggest.items.length;
  suggest.index = suggest.index + step < -1 ? n - 1 : suggest.index + step >= n ? -1 : suggest.index + step;
  [...$('suggest').children].forEach((el, i) => el.classList.toggle('on', i === suggest.index));
  if (suggest.index >= 0 && suggest.items[suggest.index].kind !== 'engine') $('address').value = suggest.items[suggest.index].url;
}
function goTo(i) {
  const item = suggest.items[i];
  showSuggestions([]);
  if (item.kind === 'engine') {
    setChip(item.engine);
    $('address').value = '';
    return;
  }
  setChip(null);
  call('nav:go', item.url);
  $('address').blur();
}
$('address').addEventListener('input', () => {
  const text = $('address').value;
  const seq = ++suggest.seq;
  if (chipEngine || !text.trim()) return showSuggestions([]);
  if (text.startsWith('@')) {
    const q = text.slice(1).trim().toLowerCase();
    return showSuggestions(allEngines(state?.settings.customEngines)
      .filter((e) => !q || e.name.toLowerCase().includes(q) || e.keyword.startsWith(q))
      .slice(0, 10).map((e) => ({ kind: 'engine', engine: e, title: e.name, url: e.keyword })));
  }
  call('suggest', text).then((items) => seq === suggest.seq && document.activeElement === $('address') && showSuggestions(items));
});
$('address').addEventListener('blur', () => showSuggestions([]));
$('address').addEventListener('keydown', (e) => {
  if (!suggest.open || e.isComposing) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    moveSuggestion(e.key === 'ArrowDown' ? 1 : -1);
  } else if (e.key === 'Enter' && suggest.index >= 0) {
    e.preventDefault();
    goTo(suggest.index);
  }
});
$('update-btn').onclick = () => call('update:install');
$('star').onclick = () => call('bookmark:toggle').then((on) => toast(on ? 'Bookmarked' : 'Bookmark removed'));
$('address-form').onsubmit = (e) => {
  e.preventDefault();
  showSuggestions([]);
  const text = $('address').value;
  call('nav:go', chipEngine && text.trim() ? `${chipEngine.keyword} ${text}` : text);
  setChip(null);
  $('address').blur();
};
$('address').onfocus = () => $('address').select();
$('address').onkeydown = (e) => {
  const input = $('address');
  if (e.key === 'Tab' && !e.shiftKey && !chipEngine && /^\S+$/.test(input.value)) {
    const engine = engineByKeyword(input.value, state?.settings.customEngines);
    if (engine) {
      e.preventDefault();
      setChip(engine);
      input.value = '';
      return;
    }
  }
  if (e.key === 'Backspace' && chipEngine && !input.value) {
    setChip(null);
    return;
  }
  if (e.key === 'Escape') {
    setChip(null);
    $('address').value = activeTab()?.display ?? '';
    $('address').blur();
  }
};
function focusAddress() {
  $('address').focus();
  $('address').select();
}
window.keiroid.on('focus-address', focusAddress);

// The web page sits over #content; tell main where that is whenever layout changes.
new ResizeObserver(() => {
  const r = $('content').getBoundingClientRect();
  call('layout', { x: r.left, y: r.top, width: r.width, height: r.height });
}).observe($('content'));

const activeTab = () => state?.tabs.find((t) => t.id === state.activeId);

// ---------- render ----------
/** Variables set last time, so ones the theme no longer has (an accent you cleared) are removed. */
let appliedVars = new Set();
function applyTheme(theme) {
  const root = document.documentElement;
  for (const key of appliedVars) if (!(key in theme.vars)) root.style.removeProperty(`--${key}`);
  for (const [key, value] of Object.entries(theme.vars)) root.style.setProperty(`--${key}`, value);
  appliedVars = new Set(Object.keys(theme.vars));
  root.style.colorScheme = theme.scheme;
  root.dataset.frame = state.framed ? 'window' : '';
}

// Main sends state many times a second (a blocked ad, a loading tab). Each part redraws only when what it shows
// changed, so the strip and panels aren't rebuilt for nothing.
const shown = new Map();
/** True when this part's inputs differ from the last render. @param {string} part @param {unknown} inputs */
function changedFor(part, inputs) {
  const key = JSON.stringify(inputs);
  if (shown.get(part) === key) return false;
  shown.set(part, key);
  return true;
}

function render() {
  const { log, ...agents } = state.agents;
  // Everything but the timeline and the process list, which only their own panels show.
  const base = { ...state, agents, stats: { memory: state.stats.memory, cpu: state.stats.cpu } };
  if (changedFor('theme', [state.theme, state.framed, state.platform])) {
    document.body.classList.toggle('mac', state.platform === 'darwin');
    applyTheme(state.theme);
  }
  renderLayout();
  if (changedFor('tabs', [state.tabs, state.groups, state.activeId, state.settings.tabLayout, state.settings.sidebarCollapsed, state.agents.pending])) renderTabs();
  renderDividers();
  if (changedFor('nav', base)) {
    renderNav();
    renderAgentBar();
    renderPermissionBar();
    renderLoginBar();
  }
  const panelInputs = state.panel === 'stats' ? [state.panel, state.stats] : state.panel === 'agents' ? [base, log] : state.panel ? base : '';
  if (changedFor('panel', panelInputs)) renderPanel();
}

// ---------- tab layout ----------
// Vertical tabs: the tab list moves into #sidebar and the toolbar moves up into the title bar row, so the page keeps
// the height. Folded, the sidebar is icons only (the strip's own narrow-tab rule does that).
$('side-fold').innerHTML = svg('layout');
$('side-fold').onclick = () => call('command', 'sidebar');
function renderLayout() {
  const side = state.settings.tabLayout === 'side';
  const fold = side && state.settings.sidebarCollapsed;
  const root = document.documentElement;
  const key = `${side}:${fold}`;
  if (root.dataset.layout === key) return;
  root.dataset.layout = key;
  root.dataset.tabs = side ? 'side' : 'top';
  root.dataset.fold = String(fold);
  $('side-fold').title = fold ? 'Open sidebar (Ctrl+Shift+B)' : 'Fold sidebar (Ctrl+Shift+B)';
  const nav = document.querySelector('header nav');
  $('sidebar').hidden = !side;
  if (side) {
    $('sidebar').append($('tabs'), $('new-tab'));
    $('strip').append(nav);
  } else {
    $('strip').prepend($('tabs'), $('new-tab'));
    $('strip').after(nav);
  }
}

// ---------- dividers ----------
// Main leaves gaps over #content between split pages and between a page and its DevTools; a divider sits in each.
// Dragging hands over to the overlay (main covers the window with it) so the pointer can move over the pages;
// pointer capture covers the start. Arrow keys nudge, double-click resets.
const dividerEls = new Map();
const NUDGE = 0.05;
function dividerEl(key) {
  if (dividerEls.has(key)) return dividerEls.get(key);
  const el = h('div', { class: 'divider', role: 'separator', tabindex: '0' });
  const current = () => (state.dividers || []).find((d) => `${d.kind}:${d.id}` === key);
  el.addEventListener('pointerdown', (e) => {
    const d = current();
    if (e.button !== 0 || !d) return;
    el.setPointerCapture(e.pointerId);
    el.classList.add('dragging');
    call('divider:drag', d.kind, d.id);
  });
  el.addEventListener('pointermove', (e) => { if (el.hasPointerCapture(e.pointerId)) call('divider:move', e.clientX, e.clientY); });
  el.addEventListener('pointerup', () => { el.classList.remove('dragging'); call('divider:drag', null); });
  el.addEventListener('lostpointercapture', () => el.classList.remove('dragging'));
  el.addEventListener('dblclick', () => {
    const d = current();
    if (d) call(d.kind === 'split' ? 'split:ratio' : 'devtools:share', d.kind === 'split' ? 0.5 : 0.36);
  });
  el.addEventListener('keydown', (e) => {
    const d = current();
    if (!d) return;
    // The split value is the left page's share; DevTools' value is its own share, so it grows toward the page.
    const grow = d.axis === 'x' ? { ArrowLeft: -1, ArrowRight: 1 }[e.key] : { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!grow) return;
    e.preventDefault();
    if (d.kind === 'split') call('split:ratio', d.value + grow * NUDGE);
    else call('devtools:share', d.value - grow * NUDGE);
  });
  $('content').append(el);
  dividerEls.set(key, el);
  return el;
}

function renderDividers() {
  const all = state.dividers || [];
  const bars = all.filter((d) => d.kind === 'screen');
  for (const [id, el] of screenBars) if (!bars.some((d) => d.id === id)) { el.remove(); screenBars.delete(id); }
  for (const d of bars) renderScreenBar(d);
  const list = all.filter((d) => d.kind !== 'screen');
  const keep = new Set(list.map((d) => `${d.kind}:${d.id}`));
  for (const [key, el] of dividerEls) if (!keep.has(key)) { el.remove(); dividerEls.delete(key); }
  for (const d of list) {
    const el = dividerEl(`${d.kind}:${d.id}`);
    el.dataset.axis = d.axis;
    el.dataset.kind = d.kind;
    el.dataset.id = String(d.id);
    el.setAttribute('aria-orientation', d.axis === 'x' ? 'vertical' : 'horizontal');
    el.setAttribute('aria-label', d.kind === 'split' ? 'Resize split view' : 'Resize developer tools');
    Object.assign(el.style, { left: `${d.x}px`, top: `${d.y}px`, width: `${d.width}px`, height: `${d.height}px` });
  }
}

// The screen bar above a page while its DevTools are open: device, size, rotate, colour scheme, network, dock.
const screenBars = new Map();
/** Each tab's last device, so switching device mode back on restores it. @type {Map<number, string>} */
const lastDevice = new Map();
function renderScreenBar(d) {
  const t = state.tabs.find((x) => x.id === d.id);
  if (!t?.screen) return;
  let el = screenBars.get(d.id);
  if (!el) {
    el = h('div', { class: 'screenbar', role: 'toolbar', 'aria-label': 'Screen' });
    $('content').append(el);
    screenBars.set(d.id, el);
  }
  Object.assign(el.style, { left: `${d.x}px`, top: `${d.y}px`, width: `${d.width}px`, height: `${d.height}px` });
  const key = JSON.stringify(t.screen);
  if (el.dataset.key === key || el.contains(document.activeElement)) return;
  el.dataset.key = key;
  const s = t.screen;
  const size = screenSize(s);
  const set = (changes) => call('screen:set', t.id, changes);
  const pick = (value, options, label, icon, onPick) => h('label', { class: 'sb-field', title: label }, h('span', { class: 'glyph', icon }),
    h('select', { 'aria-label': label, onchange: (e) => onPick(e.target.value) }, ...options.map(([v, name]) => h('option', { value: v, selected: v === value }, name))));
  const dim = (value, label, changes) => h('input', { type: 'number', class: 'sb-num', min: 200, max: 4096, value: value || '', placeholder: 'auto', 'aria-label': label,
    onchange: (e) => Number(e.target.value) && set(changes(Number(e.target.value))) });
  // Device mode on: pick a device or size. Off: the page fills the space, and the last device comes back when it's on again.
  const sized = s.device !== 'responsive';
  if (sized) lastDevice.set(t.id, s.device);
  const toggle = h('button', { class: `icon sb-toggle${sized ? ' on' : ''}`, title: sized ? 'Device mode off' : 'Device mode', 'aria-label': 'Device mode', 'aria-pressed': String(sized), icon: 'phone',
    onclick: () => set({ device: sized ? 'responsive' : lastDevice.get(t.id) ?? 'iphone-15' }) });
  const close = h('button', { class: 'icon', title: 'Close DevTools', 'aria-label': 'Close DevTools', icon: 'x', onclick: () => call('devtools:close', t.id) });
  el.replaceChildren(
    toggle,
    ...(sized ? [pick(s.device, DEVICES.filter((x) => x.id !== 'responsive').map((x) => [x.id, x.name]), 'Device', 'monitor', (device) => set({ device })),
    h('div', { class: 'sb-size' },
      dim(size?.width, 'Width', (width) => ({ width, height: size?.height ?? 800, rotate: false })),
      h('span', { class: 'times' }, '×'),
      dim(size?.height, 'Height', (height) => ({ width: size?.width ?? 400, height, rotate: false }))),
    h('button', { class: 'icon', title: 'Rotate', 'aria-label': 'Rotate', disabled: !size, icon: 'rotate', onclick: () => set({ rotate: !s.rotate }) })] : []),
    h('span', { class: 'sb-fill' }),
    pick(s.scheme, [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], 'Colour scheme', 'contrast', (scheme) => set({ scheme })),
    pick(s.throttle, Object.entries(THROTTLE).map(([id, x]) => [id, x.name]), 'Network', 'wifi', (throttle) => set({ throttle })),
    pick(s.dock, [['auto', 'Auto'], ['right', 'Right'], ['bottom', 'Bottom'], ['left', 'Left']], 'Dock', 'layout', (dock) => set({ dock })),
    close);
}

// The last user tab you looked at, for "back to your tab" after viewing an agent's tab.
let lastUserTab = null;
// Tabs already drawn: only new ones play the open animation (the strip is rebuilt on every render).
let seenTabs = null;

function tabIcon(t) {
  if (t.loading) return h('span', { class: 'spin' });
  if (t.favicon) return h('img', { class: 'fav', src: t.favicon, alt: '', onerror: (e) => (e.target.style.visibility = 'hidden') });
  if (t.private) return h('span', { class: 'kind', icon: 'mask' });
  if (t.owner === 'agent' || t.shared) return h('span', { class: 'dot' });
  return h('span', { class: 'kind', icon: pageIcon(t.url) });
}

/** The icon for a page with no favicon of its own: Keiroid's pages get theirs, the web a globe. */
const PAGE_ICONS = { newtab: 'search', history: 'history', bookmarks: 'bookmark', downloads: 'download', settings: 'settings', reader: 'book' };
function pageIcon(url) {
  const page = /^keiroid:\/\/([a-z]+)/.exec(url ?? '')?.[1];
  return (page && PAGE_ICONS[page]) || 'globe';
}

// Agent tabs stay out of the strip (they live in the Agents panel); while you view one, a chip leads back.
/** User tab ids in the order the strip shows them, for working out where a dragged tab lands. */
let shownOrder = [];
const TAB_DRAG = 'application/x-keiroid-tab';
const LINK_TYPES = ['text/uri-list', 'text/plain'];

/** Drag and drop on a tab: move it, and take links dropped on it. @param {HTMLElement} el @param {{ id: number }} t */
function dragTab(el, t) {
  const after = (e) => (state.settings.tabLayout === 'side' ? e.offsetY > el.offsetHeight / 2 : e.offsetX > el.offsetWidth / 2);
  const clear = () => document.querySelectorAll('.drop-before, .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
  el.draggable = true;
  el.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData(TAB_DRAG, String(t.id));
    e.dataTransfer.effectAllowed = 'move';
    requestAnimationFrame(() => el.classList.add('dragging'));
  });
  el.addEventListener('dragend', () => { el.classList.remove('dragging'); clear(); });
  el.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes(TAB_DRAG)) return;
    e.preventDefault();
    clear();
    el.classList.add(after(e) ? 'drop-after' : 'drop-before');
  });
  el.addEventListener('dragleave', () => el.classList.remove('drop-before', 'drop-after'));
  el.addEventListener('drop', (e) => {
    const id = Number(e.dataTransfer.getData(TAB_DRAG));
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    const later = after(e);
    clear();
    const at = shownOrder.indexOf(t.id);
    const before = later ? (shownOrder[at + 1] ?? null) : t.id;
    if (id !== before) call('tab:move', id, before);
  });
}

const clearDropEdge = () => { for (const zone of [$('strip'), $('sidebar')]) zone.classList.remove('drop-link'); };
for (const type of ['dragend', 'drop']) document.addEventListener(type, clearDropEdge);
window.addEventListener('blur', clearDropEdge);
document.documentElement.addEventListener('mouseleave', clearDropEdge);

/** Links and text dropped on the strip or the sidebar open in a new tab; a dragged tab dropped past the last one goes last. */
for (const zone of [$('strip'), $('sidebar')]) {
  zone.addEventListener('dragover', (e) => {
    const types = [...e.dataTransfer.types];
    if (!types.includes(TAB_DRAG) && !LINK_TYPES.some((x) => types.includes(x)) && !types.includes('Files')) return;
    e.preventDefault();
    // A dragged tab shows its own insert bar; the dashed edge is for a link dropped from outside.
    if (!types.includes(TAB_DRAG)) zone.classList.add('drop-link');
  });
  // Leaving for a child (a tab) is not leaving; leaving the zone, ending or cancelling the drag, or losing the window is.
  zone.addEventListener('dragleave', (e) => { if (!zone.contains(/** @type {Node | null} */ (e.relatedTarget))) zone.classList.remove('drop-link'); });
  zone.addEventListener('drop', (e) => {
    zone.classList.remove('drop-link');
    const tab = Number(e.dataTransfer.getData(TAB_DRAG));
    if (tab) return call('tab:move', tab, null);
    const text = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    const files = [...e.dataTransfer.files].map((f) => window.keiroid.pathOf(f)).filter(Boolean);
    if (files.length) { e.preventDefault(); return call('tab:drop-files', files); }
    if (text) { e.preventDefault(); call('tab:drop', text); }
  });
}

function renderTabs() {
  const user = state.tabs.filter((t) => t.owner === 'user');
  const active = activeTab();
  if (active?.owner === 'user') lastUserTab = active.id;
  const ordered = stripOrder(user);
  shownOrder = ordered.map((t) => t.id);
  const groups = new Map((state.groups ?? []).map((g) => [g.id, g]));
  const fresh = (t) => seenTabs !== null && !seenTabs.has(t.id);
  seenTabs = new Set(user.map((t) => t.id));
  const viewing = active?.owner === 'agent'
    ? h('div', { class: 'tab active agent viewing', title: `${active.agent}: ${active.title}` },
        tabIcon(active),
        h('span', { class: 'title' }, active.title),
        h('button', { class: 'back', title: 'Back to your tab', onmousedown: (e) => e.stopPropagation(), onclick: () => backToYourTab() }, 'Back'))
    : null;
  const items = [];
  let lastGroup = null;
  for (const t of ordered) {
    const g = t.group ? groups.get(t.group) : null;
    if (g && g.id !== lastGroup) items.push(groupChip(g, ordered.filter((x) => x.group === g.id)));
    lastGroup = g ? g.id : null;
    // A collapsed group hides its tabs, except the one you're on.
    if (g?.collapsed && t.id !== state.activeId) continue;
    items.push(tabEl(t, fresh, g));
  }
  $('tabs').replaceChildren(...items, ...(viewing ? [viewing] : []));
  if (renamingGroup) $('tabs').querySelector('.group-chip input')?.focus();
  $('tabs').querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// Keyboard: arrow keys move between user tabs, Home and End jump to the ends.
$('tabs').addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  const list = [...$('tabs').querySelectorAll('.tab[role="tab"]')];
  const at = list.indexOf(document.activeElement);
  if (at < 0) return;
  e.preventDefault();
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : (at + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length;
  list[next].focus();
});

// ---------- tab groups ----------
let renamingGroup = null;

function groupChip(g, members) {
  const color = `var(--${g.color})`;
  if (renamingGroup === g.id) {
    const done = (save, value) => {
      if (renamingGroup !== g.id) return;
      renamingGroup = null;
      if (save) call('group:set', g.id, { name: value });
      else renderTabs();
    };
    return h('div', { class: 'group-chip editing', style: `--group: ${color}` },
      h('input', { value: g.name, maxlength: 40, 'aria-label': 'Group name', spellcheck: 'false',
        onkeydown: (e) => {
          if (e.key === 'Enter') done(true, e.target.value);
          if (e.key === 'Escape') done(false);
        },
        onblur: (e) => done(true, e.target.value) }));
  }
  return h('button', {
    class: `group-chip${g.collapsed ? ' collapsed' : ''}${g.name ? '' : ' unnamed'}`, style: `--group: ${color}`,
    title: `${g.name || 'Group'} (${members.length} tab${members.length === 1 ? '' : 's'})`,
    'aria-expanded': String(!g.collapsed),
    onclick: () => call('group:toggle', g.id),
    ondblclick: () => { renamingGroup = g.id; renderTabs(); },
    oncontextmenu: (e) => { e.preventDefault(); call('group:menu', g.id, { x: e.clientX, y: e.clientY }); },
  }, g.name ? h('span', { class: 'name' }, g.name) : null, g.collapsed ? h('span', { class: 'n' }, String(members.length)) : null);
}

window.keiroid.on('group-rename', (id) => {
  renamingGroup = id;
  renderTabs();
});

function tabEl(t, fresh, g) {
  const el = h('div', {
        class: `tab${fresh(t) ? ' new' : ''}${t.id === state.activeId ? ' active' : ''}${t.sleeping ? ' sleeping' : ''}${t.pinned ? ' pinned' : ''}${t.private ? ' private' : ''}${g ? ' grouped' : ''}${t.split ? ' split' : ''}${state.agents.pending.some((p) => p.kind === 'handoff' && p.tabId === t.id) ? ' waiting' : ''}`,
        style: g ? `--group: var(--${g.color})` : undefined,
        title: t.private ? `${t.title} (private)` : t.title,
        role: 'tab',
        'aria-selected': String(t.id === state.activeId),
        tabIndex: t.id === state.activeId ? 0 : -1,
        onmousedown: (e) => { if (e.button === 0) call('tab:activate', t.id); },
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); call('tab:activate', t.id); } },
        onauxclick: (e) => { if (e.button === 1) call('tab:close', t.id); },
        oncontextmenu: (e) => { e.preventDefault(); call('tab:menu', t.id, { x: e.clientX, y: e.clientY }); },
      },
      tabIcon(t),
      t.pinned ? null : h('span', { class: 'title' }, t.title),
      t.audible || t.muted ? h('button', { class: `audio${t.muted ? ' off' : ''}`, icon: t.muted ? 'muted' : 'speaker', title: t.muted ? 'Unmute' : 'Mute', onmousedown: (e) => e.stopPropagation(), onclick: () => call('tab:mute', t.id) }) : null,
      t.pinned ? null : h('button', { class: 'close', icon: 'x', title: 'Close (Ctrl+W)', onmousedown: (e) => e.stopPropagation(), onclick: () => call('tab:close', t.id) }));
  dragTab(el, t);
  return el;
}

function backToYourTab() {
  const target = state.tabs.find((t) => t.id === lastUserTab) ?? state.tabs.find((t) => t.owner === 'user');
  if (target) call('tab:activate', target.id);
}

/** The tab the address bar was last filled for: a different tab always replaces what is in the bar, even while it is focused. */
let addressTab = null;

function renderNav() {
  const tab = activeTab();
  $('back').disabled = !tab?.canGoBack;
  $('forward').disabled = !tab?.canGoForward;
  $('reload').innerHTML = svg(tab?.loading ? 'stop' : 'reload');
  const switched = (tab?.id ?? null) !== addressTab;
  addressTab = tab?.id ?? null;
  if (switched || document.activeElement !== $('address')) {
    $('address').value = tab?.display ?? '';
    if (suggest.open) showSuggestions([]);
  }
  $('key').hidden = !state.logins;
  for (const { kind, button } of useButtons) {
    const choice = state.permission?.decided?.[kind];
    const elsewhere = state.using.find((u) => u.kinds.includes(kind));
    const lit = Boolean(state.permission?.using.includes(kind) || elsewhere);
    button.className = `pill${lit ? ' lit' : choice ? ` ${choice === 'once' ? 'allow' : choice}` : ''}`;
    const where = !state.permission?.using.includes(kind) && elsewhere ? ` by ${elsewhere.host || 'a private tab'}` : '';
    button.title = `${KIND_LABELS[kind]}${lit ? `: in use${where}` : choice ? `: ${{ allow: 'allowed', once: 'allowed this time', ask: 'asks every time', block: 'blocked' }[choice]}` : ''}`;
    button.setAttribute('aria-label', button.title);
  }
  $('reader-btn').hidden = !/^https?:/.test(tab?.url ?? '');
  $('address-form').classList.toggle('readable', !$('reader-btn').hidden);
  const dl = state.downloads;
  const dlBtn = $('downloads-btn');
  dlBtn.hidden = !dl.count && state.panel !== 'downloads';
  dlBtn.replaceChildren(glyph('fetch'), dl.active ? h('span', { class: 'count' }, String(dl.active)) : '');
  dlBtn.className = `pill${dl.active ? ' live' : ''}`;
  document.documentElement.classList.toggle('incognito', Boolean(tab?.private));
  $('address-form').classList.toggle('keyed', Boolean(state.logins));
  const star = $('star');
  star.hidden = !/^https?:/.test(tab?.url ?? '');
  star.classList.toggle('on', Boolean(state.bookmarked));
  star.title = state.bookmarked ? 'Remove bookmark (Ctrl+D)' : 'Bookmark (Ctrl+D)';

  const shown = new Set(state.settings.toolbar);
  const st = state.stats;
  const statsBtn = $('stats-btn');
  statsBtn.hidden = !shown.has('stats') && state.panel !== 'stats';
  statsBtn.replaceChildren(glyph('usage'), h('span', { class: 'count' }, st.memory ? `${formatMemory(st.memory)} · ${st.cpu}%` : '…'));
  statsBtn.title = st.memory ? `Keiroid is using ${formatMemory(st.memory)} of memory and ${st.cpu}% CPU (Shift+Esc)` : 'Task manager (Shift+Esc)';
  $('shields-btn').hidden = !shown.has('shields') && state.panel !== 'shields';
  const ask = $('ask-btn');
  const liveAgent = state.agents.connected.length > 0 && !state.agents.paused;
  ask.hidden = !shown.has('ask') && state.panel !== 'ask';
  ask.replaceChildren(glyph('ask'));
  ask.classList.toggle('agents-live', liveAgent);
  ask.setAttribute('aria-pressed', String(state.panel === 'ask'));
  ask.title = liveAgent ? `Ask · ${state.agents.connected.join(', ')} connected` : 'Ask (Ctrl+J)';

  const s = state.shields;
  const shields = $('shields-btn');
  // Green only while it blocks: a first run still has to download its lists.
  const blocking = Boolean(s.host) && !s.off && s.ready;
  shields.replaceChildren(glyph(s.host && s.off ? 'guardOff' : 'guard'), blocking && s.blocked ? h('span', { class: 'count' }, compact(s.blocked)) : '');
  shields.className = `pill${blocking ? ' on' : ''}`;
  shields.title = !s.host ? 'Shields' : s.off ? `Shields off for ${s.host}` : !s.ready ? 'Getting filter lists' : `${s.blocked} blocked on ${s.host}`;

  $('update-btn').hidden = !state.update;
  $('update-btn').title = state.update ? `Restart to update to ${state.update}` : '';
  const dev = $('dev-btn');
  // Developer: when chosen, on local dev servers, and while this tab's DevTools are open. Local pages read as Inspect.
  dev.hidden = !shown.has('dev') && !tab?.local && !tab?.devtools && state.panel !== 'dev';
  const issues = tab ? tab.errors + tab.failed : 0;
  dev.replaceChildren(glyph('dev'), issues ? h('span', { class: 'count' }, compact(issues)) : '');
  dev.className = `pill${issues ? ' bad' : ''}${tab?.devtools ? ' on-dev' : ''}`;
  dev.title = issues ? `${tab.errors} errors, ${tab.failed} failed requests — inspect (F12)` : tab?.local ? 'Inspect this page (F12)' : 'Developer (F12)';

  const a = state.agents;
  const agents = $('agents-btn');
  // Agents show when chosen, and always while one is connected.
  agents.hidden = !shown.has('agents') && !a.connected.length && state.panel !== 'agents';
  const agentTabs = state.tabs.filter((t) => t.owner === 'agent').length;
  const live = a.connected.length > 0 && !a.paused;
  // Working: a tool call in the last few seconds, not just a connection.
  const working = live && state.tabs.some((t) => t.activity && Date.now() - (t.activity.at ?? 0) < WORKING_MS);
  agents.replaceChildren(glyph(a.paused ? 'pause' : 'agent'), live || agentTabs ? h('span', { class: 'count' }, String(agentTabs || a.connected.length)) : '');
  agents.className = `pill${live ? ' agents-live' : ''}${working ? ' working' : ''}`;
  agents.title = a.paused ? 'Agents paused' : a.connected.length ? `${a.connected.join(', ')} · ${agentTabs} tab${agentTabs === 1 ? '' : 's'}` : 'Agents';

  for (const b of document.querySelectorAll('[data-panel]')) {
    b.classList.toggle('active', b.dataset.panel === state.panel);
    b.setAttribute('aria-expanded', String(b.dataset.panel === state.panel));
    b.setAttribute('aria-label', b.title);
  }
}

/** A toolbar status icon; its colour carries the state. */
const glyph = (icon) => h('span', { class: 'glyph', icon });
/** A count that stays short: 999, then 1.2k. @param {number} n */
const compact = (n) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`);
const WORKING_MS = 4000;
const PANEL_NUDGE = 24;


function renderPermissionBar() {
  const bar = $('permission-bar');
  const ask = state.permission?.question;
  bar.hidden = !ask;
  if (!ask) return void (bar.dataset.ask = '');
  // Built once per question, so a click is never lost to a redraw.
  if (bar.dataset.ask === String(ask.id)) return;
  bar.dataset.ask = String(ask.id);
  const text = `${ask.host} ${wantsText(ask.kinds)}`;
  const answer = (choice) => () => call('permission:answer', ask.id, choice);
  bar.replaceChildren(
    h('span', { icon: KIND_ICONS[ask.kinds[0]], class: 'kind' }),
    h('span', { class: 'what', title: text }, text),
    h('button', { class: 'btn primary', onclick: answer('allow') }, 'Allow always'),
    h('button', { class: 'btn', onclick: answer('once') }, 'This time'),
    h('button', { class: 'btn', onclick: answer('block') }, 'Block'),
    h('button', { class: 'icon', icon: 'x', title: 'Not now', onclick: answer('dismiss') }));
}

function renderLoginBar() {
  const bar = $('login-bar');
  const offer = state.loginOffer;
  bar.hidden = !offer;
  if (!offer) return;
  bar.replaceChildren(...[
    h('span', { icon: 'key', class: 'kind' }),
    h('span', { class: 'what' }, offer.kind === 'update' ? `Update password for ${offer.host}?` : `Save password for ${offer.host}?`,
      offer.username ? h('span', { class: 'muted' }, `  ${offer.username}`) : null),
    h('button', { class: 'btn primary', onclick: () => call('logins:answer', 'save') }, offer.kind === 'update' ? 'Update' : 'Save'),
    offer.kind === 'save' ? h('button', { class: 'btn', onclick: () => call('logins:answer', 'never') }, 'Never') : null,
    h('button', { class: 'icon', icon: 'x', title: 'Not now', onclick: () => call('logins:answer', 'dismiss') }),
  ].filter(Boolean));
}

let approvalClock = 0;
function stopApprovalClock() {
  clearInterval(approvalClock);
  approvalClock = 0;
}

function renderAgentBar() {
  const bar = $('agent-bar');
  const tab = activeTab();
  const request = state.agents.pending.find((p) => p.tabId === tab?.id) ?? state.agents.pending[0];
  const waits = request?.kind === 'handoff' || request?.kind === 'code';
  bar.classList.toggle('handoff', waits);
  stopApprovalClock();
  if (waits) {
    bar.hidden = false;
    renderHandoff(bar, request, request.tabId === tab?.id);
    return;
  }
  stopHandoffClock();
  delete bar.dataset.id;
  if (request) {
    bar.hidden = false;
    const others = state.agents.pending.length - 1;
    const what = `${request.action.charAt(0).toUpperCase()}${request.action.slice(1)}`;
    bar.replaceChildren(.../** @type {Node[]} */ ([
      h('span', { class: 'hand', icon: 'hand' }),
      h('span', { class: 'what' }, h('span', { class: 'task', title: what }, what),
        h('span', { class: 'from' }, h('span', { class: 'who' }, request.agent), [request.site, others > 0 ? `${others} more waiting` : ''].filter(Boolean).map((x) => ` · ${x}`).join(''))),
      h('span', { class: 'left', role: 'timer', title: 'Auto-denies when the time runs out' }),
      h('button', { class: 'btn primary', onclick: () => call('agents:answer', request.id, true) }, 'Allow'),
      request.site && !request.once ? h('button', { class: 'btn', title: `Always allow on ${request.site}`, onclick: () => call('agents:always', request.id).then((site) => site && toast(`Always allowed on ${site}`)) }, 'Always') : null,
      h('button', { class: 'btn', onclick: () => call('agents:answer', request.id, false) }, 'Deny'),
    ].filter(Boolean)));
    // Countdown to the automatic denial, so the user knows how long the request stays open.
    const tick = () => {
      const left = bar.querySelector('.left');
      if (!left || !request.until) return;
      const ms = Math.max(0, request.until - Date.now());
      left.textContent = timeLeft(ms);
      runDown(bar, ms, request);
    };
    tick();
    approvalClock = setInterval(tick, 1000);
    return;
  }
  bar.hidden = true;
}

/** Minutes and seconds left: "2:41". @param {number} ms */
const timeLeft = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const LOW_MS = 30_000;
/** The line along the bottom of the bar: the share of the time still left. */
const runDown = (bar, ms, request) => {
  const whole = request.until - (request.started ?? request.until - 1);
  bar.style.setProperty('--left', String(Math.min(1, Math.max(0, ms / whole))));
  bar.classList.toggle('low', ms < LOW_MS);
};
const HANDOFF_MAX_MS = 15 * 60_000;
let handoffClock = 0;
function stopHandoffClock() {
  clearInterval(handoffClock);
  handoffClock = 0;
}

/**
 * The handoff bar: what the agent needs, time left, a note back to it, More time, Can't, Done.
 * A sign-in code is typed in the same bar, whatever tab is open. Built once per request, then only its parts change, so what
 * is being typed survives updates.
 */
function renderHandoff(bar, request, here) {
  if (bar.dataset.id !== request.id) {
    stopHandoffClock();
    bar.dataset.id = request.id;
    const code = request.kind === 'code';
    const label = code ? 'Code' : 'Note for the agent';
    const note = h('input', { class: code ? 'note code' : 'note', maxlength: code ? 20 : 500, spellcheck: false, autocomplete: 'off', placeholder: label, 'aria-label': label,
      onkeydown: (e) => { if (e.key === 'Enter' && (!code || note.value.trim())) call('agents:answer', request.id, true, note.value); } });
    bar.replaceChildren(
      h('span', { class: 'hand', icon: 'handWave' }),
      h('span', { class: 'what' }, h('span', { class: 'task', title: request.action }, `${request.action.charAt(0).toUpperCase()}${request.action.slice(1)}`),
        h('span', { class: 'from' }, h('span', { class: 'who' }, request.agent), h('span', { class: 'where' }))),
      h('span', { class: 'left', role: 'timer', title: 'Time left' }),
      note,
      h('button', { class: 'btn more', title: 'Three more minutes', onclick: () => call('agents:extend', request.id) }, 'More time'),
      h('button', { class: 'btn', onclick: () => call('agents:answer', request.id, false, note.value) }, 'Can’t'),
      h('button', { class: 'btn primary go' }),
    );
    if (here) note.focus({ preventScroll: true });
  }
  const others = state.agents.pending.length - 1;
  bar.querySelector('.where').textContent = [request.site, request.auto ? 'continues by itself when done' : '', others > 0 ? `${others} more waiting` : ''].filter(Boolean).map((x) => ` · ${x}`).join('');
  const go = bar.querySelector('.go');
  const code = request.kind === 'code';
  go.textContent = code ? 'Fill in' : here ? 'Done' : 'Show tab';
  go.onclick = code ? () => { const { value } = bar.querySelector('.note'); if (value.trim()) call('agents:answer', request.id, true, value); } : here ? () => call('agents:answer', request.id, true, bar.querySelector('.note').value) : () => call('tab:activate', request.tabId);
  bar.querySelector('.more').disabled = !request.until || request.until - request.started >= HANDOFF_MAX_MS;
  const tick = () => {
    const left = bar.querySelector('.left');
    if (!left || !request.until) return;
    const ms = request.until - Date.now();
    left.textContent = timeLeft(ms);
    runDown(bar, ms, request);
  };
  tick();
  stopHandoffClock();
  handoffClock = setInterval(tick, 1000);
}

// ---------- side panel ----------
let panelShown = '';
function renderPanel() {
  const panel = $('panel');
  const left = state.panel === 'ask' && state.settings.askSide === 'left';
  document.documentElement.style.setProperty('--panel', `${state.panelWidth}px`);
  panel.classList.toggle('left', left);
  grip.classList.toggle('left', left);
  Object.entries({ valuenow: state.panelWidth, valuemin: PANEL.min, valuemax: PANEL.max }).forEach(([k, v]) => grip.setAttribute(`aria-${k}`, String(v)));
  panel.hidden = !state.panel;
  grip.hidden = !state.panel;
  if (!state.panel) {
    panelShown = '';
    return;
  }
  // Ask is its own sidebar, without the other panels' tabs. It draws itself; the others are cheap to rebuild,
  // but never while the user is typing in them.
  panel.classList.toggle('ask', state.panel === 'ask');
  if (state.panel === 'ask') {
    if (panelShown !== 'ask') panel.replaceChildren(askPanel((body, kind) => toast(body, kind)));
    panelShown = 'ask';
    return;
  }
  if (panelShown === state.panel && panel.contains(document.activeElement) && document.activeElement.matches('input, textarea, select')) return;
  panelShown = state.panel;
  // Icons for the other panels, the open one with its name.
  const head = h('div', { class: 'panel-head', role: 'tablist', 'aria-label': 'Panels' },
    ...[['shields', 'Shields', 'guard'], ['agents', 'Agents', 'agent'], ['dev', 'Developer', 'dev'], ...(state.downloads.count || state.panel === 'downloads' ? [['downloads', 'Downloads', 'fetch']] : []), ['stats', 'Usage', 'usage']].map(([id, label, icon]) => {
      const on = id === state.panel;
      const button = h('button', { class: `tab-i${on ? ' on' : ''}`, role: 'tab', title: label, 'aria-label': label, 'aria-selected': String(on), onclick: () => call('panel', id) });
      button.innerHTML = svg(icon);
      if (on) button.append(h('span', {}, label));
      return button;
    }),
    h('button', { class: 'icon', icon: 'x', title: 'Close', 'aria-label': 'Close', onclick: () => call('panel', '') }));
  const body = { shields: shieldsPanel, agents: agentsPanel, dev: devPanel, stats: statsPanel, downloads: () => downloadsPanel(toast, state.settings.askWhereToSave) }[state.panel]();
  panel.replaceChildren(head, body);
}

/** Whether the list of blocked hosts is unfolded. */
let blockedOpen = false;
function shieldsPanel() {
  const s = state.shields;
  const set = state.settings;
  const t = s.today ?? { blocked: 0, params: 0, upgrades: 0, cookies: 0 };
  const stat = (n, label) => h('div', { class: 'stat' }, h('div', { class: 'num' }, n.toLocaleString('en-US')), h('div', { class: 'muted' }, label));
  const toggle = (key, label) => h('div', { class: 'row' }, h('span', {}, label), switchButton(set[key], () => call('settings:set', { [key]: !set[key] })));
  return h('div', { class: 'scroll' },
    s.host
      ? h('div', { class: 'row' }, h('span', { class: 'big' }, s.host), switchButton(!s.off, () => call('shields:site', s.off), s.off ? 'Turn shields on' : 'Turn shields off'))
      : null,
    s.ready ? null : h('div', { class: 'row muted' }, 'Getting filter lists'),
    h('div', { class: 'stats' },
      s.host ? stat(s.blocked, 'on this page') : null,
      stat(t.blocked, 'blocked today'),
      stat(t.cookies, 'cookies stopped'),
      stat(t.params + t.upgrades, 'links cleaned')),
    blockedList(s),
    h('div', { class: 'section' }, h('h3', {}, 'Level'),
      h('div', { class: 'choice' },
        ...['standard', 'strict'].map((level) => h('button', { class: s.level === level ? 'on' : '',
          onclick: () => call('settings:set', level === 'strict' ? { shieldsLevel: level, blockFingerprinting: true } : { shieldsLevel: level }) },
        level === 'standard' ? 'Standard' : 'Strict')))),
    h('div', { class: 'section' }, h('h3', {}, 'Protections'),
      toggle('stripParams', 'Remove tracking from links'),
      toggle('httpsUpgrade', 'Upgrade to HTTPS'),
      toggle('blockThirdPartyCookies', 'Block third-party cookies'),
      toggle('trimReferrers', 'Hide where you came from'),
      toggle('blockFingerprinting', 'Block fingerprinting')),
    h('div', { class: 'section' }, h('h3', {}, 'Your rules'),
      h('textarea', { rows: 4, spellcheck: false, placeholder: '||ads.example.com^\nexample.com##.banner', 'aria-label': 'Your rules', value: set.customRules,
        onchange: (e) => call('settings:set', { customRules: e.target.value }) })),
    set.shieldsOff.length
      ? h('div', { class: 'section' }, h('h3', {}, 'Off for'), ...set.shieldsOff.map((host) =>
          h('div', { class: 'row' }, host, h('button', { class: 'btn', onclick: () => call('settings:set', { shieldsOff: set.shieldsOff.filter((x) => x !== host) }) }, 'Turn on'))))
      : null,
  );
}

/** What was blocked on this page, by host. Nothing when nothing was. */
function blockedList(s) {
  if (!s.host || s.off || !s.blocked) return null;
  const rows = h('div', { class: 'blocked-list' });
  const el = h('details', { class: 'blocked', open: blockedOpen, ontoggle: (e) => { blockedOpen = e.currentTarget.open; } },
    h('summary', {}, h('span', { class: 'chev', icon: 'right' }), h('span', {}, 'Blocked on this page')), rows);
  void call('shields:blocked').then((list) => rows.replaceChildren(...list.map(({ host, count }) =>
    h('div', { class: 'line' }, h('span', { class: 'host', title: host }, host), h('span', { class: 'n' }, String(count))))));
  return el;
}

function agentsPanel() {
  const a = state.agents;
  const tab = activeTab();
  const liberal = Boolean(state.settings.agentLiberal);
  const hasAgentTabs = state.tabs.some((t) => t.owner === 'agent');
  // One line for what agents may do. Without stops, "Ask first" would be untrue: they keep to their own and shared tabs.
  const mode = ({ full: 'Full control', auto: 'Autonomous' })[state.settings.agentControl] ?? (liberal ? 'Shared tabs' : 'Ask first');
  return h('div', { class: 'scroll' },
    h('div', { class: 'row' }, h('span', { class: 'big' }, 'Agent server'), switchButton(a.enabled, () => call('settings:set', { agentsEnabled: !a.enabled }))),
    a.enabled ? h('div', { class: 'row' }, h('span', { title: liberal ? 'Only uploads and paying ask; blocked sites and protected fields still stop agents' : 'Agents ask before acting on your tabs' }, liberal ? `${mode}, no stops` : mode),
      h('button', { class: 'btn', onclick: () => call('settings:open', 'agents') }, 'Change')) : null,
    a.enabled && a.connected.length ? h('div', { class: 'row' }, h('span', {}, a.connected.join(', ')),
      h('button', { class: `btn${a.paused ? ' primary' : ' danger'}`, onclick: () => call('agents:pause', !a.paused) }, a.paused ? 'Resume' : 'Stop')) : null,
    a.enabled && !a.connected.length && a.paused ? h('div', { class: 'row' }, 'Paused', h('button', { class: 'btn primary', onclick: () => call('agents:pause', false) }, 'Resume')) : null,
    tab && tab.owner === 'user' && /^https?:/.test(tab.url) && state.settings.agentControl === 'ask'
      ? h('div', { class: 'row' }, h('span', {}, 'Share this tab'), switchButton(tab.shared, () => call('tab:share', tab.id, !tab.shared))) : null,
    a.enabled && !a.connected.length && !hasAgentTabs ? h('div', { class: 'empty' }, 'No agents connected') : null,
    a.enabled && !a.connected.length ? h('button', { class: 'btn', onclick: () => call('settings:open', 'agents') }, 'Connect apps') : null,
    agentTabRows(),
    timeline(),
  );
}

// ---------- agent timeline ----------
// Sessions (one agent, no long pause), newest first; each action with its time, site and a screenshot after it.
const openSessions = new Set();
const openShots = new Set();
const shotCache = new Map();
/** Steps already drawn once: only new ones animate in. */
const seenSteps = new Set();
const clock = (at) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function timeline() {
  const log = state.agents.log;
  if (!log.length) return h('div', { class: 'section' }, h('h3', {}, 'Timeline'), h('div', { class: 'empty' }, 'No agent activity yet.'));
  // Pictures and marks of steps that have left the timeline go with them.
  const kept = new Set(log.map((e) => e.id));
  for (const ids of [shotCache, openShots, seenSteps]) for (const id of ids.keys()) if (!kept.has(id)) ids.delete(id);
  const groups = sessions(log);
  const more = h('button', { class: 'icon', icon: 'menu', title: 'More', 'aria-label': 'More',
    onclick: (e) => { const r = e.currentTarget.getBoundingClientRect(); call('agents:export-menu', { x: Math.round(r.right), y: Math.round(r.bottom + 4) }); } });
  const wipe = h('button', { class: 'icon', icon: 'trash', title: 'Delete history', 'aria-label': 'Delete history',
    onclick: (e) => { const r = e.currentTarget.getBoundingClientRect(); call('agents:clear-menu', { x: Math.round(r.right), y: Math.round(r.bottom + 4) }); } });
  return h('div', { class: 'section timeline' },
    h('div', { class: 'head' }, h('h3', {}, 'Timeline'), h('span', { class: 'icons' }, wipe, more)),
    ...groups.map((g, i) => {
      const key = `${g.agent}:${g.start}`;
      const open = openSessions.has(key) || (i === 0 && !openSessions.has(`closed:${key}`));
      return h('details', { class: 'session', open,
        ontoggle: (e) => {
          openSessions.delete(key); openSessions.delete(`closed:${key}`);
          openSessions.add(e.currentTarget.open ? key : `closed:${key}`);
        } },
        h('summary', {},
          h('span', { class: 'chev', icon: 'right' }),
          h('span', { class: 'who' }, g.agent),
          h('span', { class: 'meta', title: g.peakMB ? `At most ${formatMemory(g.peakMB)} and ${g.peakCpu}% CPU` : null }, [g.entries.length, clock(g.start).slice(0, 5), g.peakMB ? formatMemory(g.peakMB) : ''].filter(Boolean).join(' · ')),
          g.denied + g.errors ? h('span', { class: 'bad' }, String(g.denied + g.errors)) : null,
          h('button', { class: 'icon', icon: 'trash', title: 'Delete this session', 'aria-label': 'Delete this session', onclick: (e) => { e.preventDefault(); call('agents:clear-log', g.agent, g.start, g.end); } })),
        h('ol', { class: 'steps' }, ...g.entries.slice().reverse().map(step)));
    }));
}

function step(e) {
  const img = h('img', { class: 'shot', alt: '', hidden: !openShots.has(e.id) });
  const show = () => {
    if (shotCache.has(e.id)) { img.src = shotCache.get(e.id); return; }
    call('agents:shot', e.id).then((src) => { if (src) { shotCache.set(e.id, src); img.src = src; } else img.hidden = true; });
  };
  if (openShots.has(e.id)) show();
  const toggle = () => {
    if (openShots.has(e.id)) openShots.delete(e.id); else openShots.add(e.id);
    img.hidden = !openShots.has(e.id);
    if (!img.hidden) show();
  };
  const fresh = !seenSteps.has(e.id);
  seenSteps.add(e.id);
  const { verb, object, icon } = describeAction(e);
  const bad = e.result === 'ok' ? '' : e.result === 'denied' ? 'Not done' : 'Failed';
  return h('li', { class: `step ${e.result}${fresh ? ' new' : ''}` },
    h('span', { class: 'what', icon }),
    h('div', { class: 'body' },
      h('div', { class: 'line' },
        h('b', { class: 'tool' }, verb),
        h('span', { class: 'detail', title: object }, object),
        e.shot ? h('button', { class: 'icon small', icon: 'image', title: 'Screenshot', 'aria-label': 'Screenshot', 'aria-pressed': String(openShots.has(e.id)), onclick: toggle }) : null),
      h('div', { class: 'sub' }, [clock(e.at), e.site, e.ms === undefined ? '' : duration(e.ms)].filter(Boolean).join(' · ')),
      bad || e.note ? h('div', { class: 'why' }, bad ? h('b', {}, bad) : null, e.note ?? '') : null,
      img));
}

/** The agents' own tabs: kept out of the strip, listed here. */
function agentTabRows() {
  const list = state.tabs.filter((t) => t.owner === 'agent');
  if (!list.length) return null;
  return h('div', { class: 'section' }, h('h3', {}, 'Agent tabs'),
    h('div', { class: 'list' }, ...list.map((t) => h('div', { class: `item${t.id === state.activeId ? ' on' : ''}` },
      tabIcon(t),
      h('div', { class: 'text' },
        h('div', { class: 'name' }, t.title),
        // Live work: what the agent is doing in this tab right now, not just where it is.
        t.activity ? h('div', { class: 'activity', title: t.activity.text }, t.activity.text) : null,
        h('div', { class: 'muted small' }, `${t.agent} · ${t.display}`)),
      h('button', { class: 'btn', onclick: () => (t.id === state.activeId ? backToYourTab() : call('tab:activate', t.id)) }, t.id === state.activeId ? 'Back' : 'View'),
      lastUserTab !== null && !t.split ? h('button', { class: 'icon', icon: 'split', title: 'Beside your tab', 'aria-label': 'Show beside your tab', onclick: () => call('split:open', lastUserTab, t.id) }) : null,
      h('button', { class: 'icon', icon: 'x', title: 'Close', onclick: () => call('tab:close', t.id) })))));
}

/** Task manager: memory and CPU per process, with the tabs each page process serves. */
function statsPanel() {
  const st = state.stats;
  return h('div', { class: 'scroll' },
    h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('div', { class: 'num' }, st.memory ? formatMemory(st.memory) : '…'), h('div', { class: 'muted' }, 'memory')),
      h('div', { class: 'stat' }, h('div', { class: 'num' }, `${st.cpu}%`), h('div', { class: 'muted' }, 'CPU')),
      st.computer ? h('div', { class: 'stat' }, h('div', { class: 'num' }, formatMemory(st.computer.memoryMB)), h('div', { class: 'muted' }, `of ${formatMemory(st.computer.totalMB)} on this computer`)) : null,
      st.computer ? h('div', { class: 'stat' }, h('div', { class: 'num' }, `${st.computer.cpu}%`), h('div', { class: 'muted' }, 'computer CPU')) : null),
    h('div', { class: 'procs' }, ...st.processes.map((p) => h('div', { class: 'proc' },
      h('span', { class: 'name', title: p.name }, p.name),
      h('span', { class: 'num-s' }, formatMemory(p.memory)),
      h('span', { class: 'num-s' }, `${p.cpu}%`),
      p.tabs.length ? h('button', { class: 'icon', icon: 'x', title: p.tabs.length > 1 ? 'Close these tabs' : 'Close tab', onclick: () => p.tabs.forEach((id) => call('tab:close', id)) }) : h('span', { class: 'gap' })))),
  );
}

/** Which console messages the Dev panel shows. @type {'all' | 'error' | 'warning'} */
let devLevel = 'all';
/** The element picker is waiting for a click (the Inspect toggle stays on until it finishes). */
let picking = false;

/** One folded console row: the first line, and the whole message with its source when opened. @param {import('../shared/devlog.js').LogRow} row */
const logRow = (row) => h('details', { class: `entry ${row.level}` },
  h('summary', {}, h('b', { class: 'tool' }, row.level === 'error' ? 'error' : 'warn'), h('span', { class: 'msg' }, row.short), row.count > 1 ? h('span', { class: 'count' }, `×${row.count}`) : null),
  h('pre', {}, row.full), row.source ? h('div', { class: 'muted src' }, row.source) : null);

/** Errors and failed requests on the active page, ready to hand to a coding agent. */
function devPanel() {
  const tab = activeTab();
  const list = h('div', { class: 'section' });
  const draw = () => call('dev:report').then((r) => {
    const rows = foldConsole(r.console).filter((row) => devLevel === 'all' || row.level === devLevel);
    const errors = r.console.filter((c) => c.level === 'error').length;
    const level = (/** @type {typeof devLevel} */ id, /** @type {string} */ label) => h('button', { class: devLevel === id ? 'on' : '', onclick: () => { devLevel = id; void draw(); } }, label);
    list.replaceChildren(...[
      h('div', { class: 'row' }, h('h3', {}, 'Console'),
        h('button', { class: 'icon', icon: 'trash', title: 'Clear', onclick: () => call('dev:clear').then(draw) })),
      h('div', { class: 'choice' }, level('all', `All ${r.console.length}`), level('error', `Errors ${errors}`), level('warning', `Warnings ${r.console.length - errors}`)),
      rows.length ? h('div', { class: 'log' }, ...rows.map(logRow)) : h('div', { class: 'muted' }, 'Nothing logged'),
      h('h3', {}, `Failed requests (${r.network.length})`),
      h('div', { class: 'log' }, ...r.network.slice().reverse().map((n) => h('div', { class: 'entry error' },
        h('span', {}, h('b', { class: 'tool' }, String(n.error || n.status)), ` ${n.method} ${n.url}`)))),
      r.blocked ? h('div', { class: 'muted' }, `${r.blocked} blocked by Shields`) : null,
    ].filter((el) => el !== null));
  });
  void draw();
  // Inspect: a real toggle. On while the element picker is waiting for a click; Esc or a pick turns it off.
  const inspect = h('button', { class: 'btn inspect-toggle', 'aria-pressed': String(picking), title: 'Pick an element to copy its selector, HTML and styles (Esc cancels)' },
    h('span', { icon: 'crosshair' }), h('span', {}, picking ? 'Picking…' : 'Inspect'));
  inspect.onclick = () => {
    if (picking) return;
    picking = true;
    inspect.classList.add('on');
    inspect.setAttribute('aria-pressed', 'true');
    inspect.querySelector('span:last-child').textContent = 'Picking…';
    toast('Click an element. Esc to cancel');
    call('dev:pick').then((sel) => { if (sel) toast(`Copied ${sel}`); }).finally(() => {
      picking = false;
      inspect.classList.remove('on');
      inspect.setAttribute('aria-pressed', 'false');
      inspect.querySelector('span:last-child').textContent = 'Inspect';
    });
  };
  return h('div', { class: 'scroll' },
    h('div', { class: 'row' }, h('span', { class: 'big', title: tab?.display ?? '' }, tab?.display ?? ''),
      h('button', { class: 'btn', onclick: () => call('command', 'devtools') }, tab?.devtools ? 'Close DevTools' : 'Open DevTools')),
    h('div', { class: 'tools' },
      h('button', { class: 'btn', onclick: () => call('dev:copy').then(() => toast('Copied with a screenshot')) }, h('span', { icon: 'copy' }), 'Copy for agent'),
      inspect),
    list);
}

window.keiroid.on('state', (next) => {
  state = next;
  render();
});

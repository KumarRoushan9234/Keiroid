// Settings → Home: the new tab's shortcuts, search box and widgets. Called by settings.js with its building blocks.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from preload.cjs.
import { MAX_SHORTCUTS, MAX_WIDGETS, SIZES, SLOTS, SLOT_NAMES, STAT_ITEMS, WIDGET_TYPES, hostOf, newWidget, shortcutUrl } from '../shared/home.js';
import { switchButton } from './controls.js';
import { h } from './dom.js';

/** Rows you can drag to reorder: grab `handle`, drop on `el`; `move(from, to)` gets the two positions. */
function sortable(el, handle, kind, index, move) {
  const type = `application/x-keiroid-${kind}`;
  handle.draggable = true;
  handle.addEventListener('dragstart', (e) => { e.dataTransfer.setData(type, String(index)); e.dataTransfer.effectAllowed = 'move'; el.classList.add('dragging'); });
  handle.addEventListener('dragend', () => el.classList.remove('dragging'));
  el.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes(type)) { e.preventDefault(); el.classList.add('drop-over'); } });
  el.addEventListener('dragleave', () => el.classList.remove('drop-over'));
  el.addEventListener('drop', (e) => {
    el.classList.remove('drop-over');
    if (!e.dataTransfer.types.includes(type)) return;
    e.preventDefault();
    const from = Number(e.dataTransfer.getData(type));
    if (from !== index) move(from, index);
  });
}
/** A list with one item taken out and put at a new place. @param {unknown[]} list @param {number} from @param {number} to */
const moved = (list, from, to) => { const next = [...list]; next.splice(to, 0, next.splice(from, 1)[0]); return next; };

/** Widgets whose details are open, kept between renders. */
const open = new Set();
const TILE_COUNTS = [0, 4, 6, 8, 10, 12, 16, 24];
let type = 'clock';
const SIZE_NAMES = { small: 'Small', medium: 'Medium', large: 'Large' };

/** @param {{ state: any, set: Function, group: Function, row: Function, toggle: Function, seg: Function, button: Function, toast: Function }} kit */
export function homeSection(kit) {
  const { state, set, group, row, toggle, seg, button, toast } = kit;
  const s = state.settings;
  const widgets = s.widgets;
  const patch = (id, changes) => set({ widgets: widgets.map((w) => (w.id === id ? { ...w, ...changes } : w)) });
  const pick = (current, list, onChange) => h('div', { class: 'choice' }, ...list.map(([value, label]) =>
    h('button', { class: current === value ? 'on' : '', onclick: () => onChange(value) }, label)));

  // ----- shortcuts -----
  const add = { name: '', url: '' };
  const addShortcut = () => {
    const url = shortcutUrl(add.url);
    if (!url) return toast('Type a web address, like example.com', 'error');
    if (s.shortcuts.length >= MAX_SHORTCUTS) return toast(`Up to ${MAX_SHORTCUTS} shortcuts`, 'error');
    set({ shortcuts: [...s.shortcuts, { url, name: add.name }], hiddenSites: s.hiddenSites.filter((x) => x !== hostOf(url)) });
  };
  const move = (index, by) => {
    const next = [...s.shortcuts];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    set({ shortcuts: next });
  };
  const shortcutRow = (item, index) => dragRow(item, index);
  const dragRow = (item, index) => { const el = rawRow(item, index); sortable(el, el, 'shortcut', index, (from, to) => set({ shortcuts: moved(s.shortcuts, from, to) })); return el; };
  const rawRow = (item, index) => row(h('span', { class: 'login' }, item.name || hostOf(item.url).replace(/^www\./, ''), h('span', { class: 'sub' }, item.url.replace(/^https?:\/\/(www\.)?/, ''))),
    h('span', { class: 'actions' },
      h('button', { class: 'icon', icon: 'up', title: 'Move up', disabled: index === 0, onclick: () => move(index, -1) }),
      h('button', { class: 'icon', icon: 'down', title: 'Move down', disabled: index === s.shortcuts.length - 1, onclick: () => move(index, 1) }),
      h('button', { class: 'icon', icon: 'trash', title: 'Remove', onclick: () => set({ shortcuts: s.shortcuts.filter((x) => x.url !== item.url) }) })));

  const shortcuts = [
    group('Shortcuts',
      toggle('showShortcuts', 'Show shortcuts'),
      row('Tiles shown', h('select', { onchange: (e) => set({ shortcutCount: Number(e.target.value) }) },
        ...TILE_COUNTS.map((n) => h('option', { value: n, selected: s.shortcutCount === n }, n === 0 ? 'None' : String(n))))),
      row('Tile size', pick(s.shortcutSize, SIZES.map((x) => [x, SIZE_NAMES[x]]), (value) => set({ shortcutSize: value }))),
      toggle('topSites', 'Add my most visited sites')),
    group('Your shortcuts',
      ...s.shortcuts.map(shortcutRow),
      h('div', { class: 'pad form' },
        h('input', { class: 'text', placeholder: 'Name (optional)', 'aria-label': 'Name', maxlength: 40, oninput: (e) => (add.name = e.target.value) }),
        h('input', { class: 'text', placeholder: 'example.com', 'aria-label': 'Address', onkeydown: (e) => { if (e.key === 'Enter') { e.target.blur(); addShortcut(); } }, oninput: (e) => (add.url = e.target.value) }),
        button('Add', addShortcut, 'primary'))),
    s.hiddenSites.length ? group('Removed sites', ...s.hiddenSites.map((host) =>
      row(host, button('Show again', () => set({ hiddenSites: s.hiddenSites.filter((x) => x !== host) }))))) : null,
  ];

  // ----- widgets -----
  const slotPicker = (w) => h('div', { class: 'slots', role: 'group', 'aria-label': 'Position' }, ...SLOTS.map((slot) =>
    h('button', { class: `slot${w.slot === slot ? ' on' : ''}`, title: SLOT_NAMES[slot], 'aria-label': SLOT_NAMES[slot], 'aria-pressed': String(w.slot === slot),
      onclick: () => patch(w.id, { slot }) }, slot === 'under' ? h('span', { class: 'bar' }) : null)));

  const details = (w) => {
    const rows = [
      row('Position', slotPicker(w), SLOT_NAMES[w.slot]),
      row('Look', pick(w.look, [['card', 'Card'], ['plain', 'Plain']], (look) => patch(w.id, { look }))),
      row('Size', pick(w.size, SIZES.map((x) => [x, SIZE_NAMES[x]]), (size) => patch(w.id, { size }))),
    ];
    if (w.type === 'stats') {
      for (const [item, label] of Object.entries(STAT_ITEMS)) {
        rows.push(row(label, switchButton(w.items.includes(item), () => patch(w.id, { items: Object.keys(STAT_ITEMS).filter((k) => (k === item ? !w.items.includes(k) : w.items.includes(k))) }))));
      }
    } else if (w.type === 'clock') {
      rows.push(row('12-hour clock', switchButton(w.hour12, () => patch(w.id, { hour12: !w.hour12 }))),
        row('Seconds', switchButton(w.seconds, () => patch(w.id, { seconds: !w.seconds }))),
        row('Date', switchButton(w.date, () => patch(w.id, { date: !w.date }))));
    } else if (w.type === 'list') {
      rows.push(row('Title', h('input', { class: 'text', value: w.label, maxlength: 40, placeholder: 'Reading list', 'aria-label': 'Title', onchange: (e) => patch(w.id, { label: e.target.value }) })),
        h('div', { class: 'pad' }, h('textarea', { rows: 5, maxlength: 600, placeholder: 'One line each. Name | https://address makes a link', 'aria-label': 'Lines', value: w.text, onchange: (e) => patch(w.id, { text: e.target.value }) })));
    } else if (w.type === 'note' || w.type === 'tasks') {
      rows.push(h('div', { class: 'pad' }, h('textarea', { rows: 4, maxlength: 600, spellcheck: true, placeholder: w.type === 'tasks' ? 'One task per line. Start a line with [x] when it is done' : 'Write a note',
        'aria-label': WIDGET_TYPES[w.type], value: w.text, onchange: (e) => patch(w.id, { text: e.target.value }) })));
    } else if (w.type === 'countdown') {
      rows.push(row('Counting down to', h('input', { class: 'text', value: w.label, maxlength: 40, placeholder: 'Launch day', 'aria-label': 'Label', onchange: (e) => patch(w.id, { label: e.target.value }) })),
        row('Day', h('input', { class: 'text', type: 'date', value: w.until, 'aria-label': 'Day', onchange: (e) => patch(w.id, { until: e.target.value }) })));
    } else if (w.type === 'bookmarks' || w.type === 'recent') {
      rows.push(row('How many', h('select', { onchange: (e) => patch(w.id, { count: Number(e.target.value) }) },
        ...[3, 5, 8, 10].map((n) => h('option', { value: n, selected: w.count === n }, String(n))))));
    }
    rows.push(h('div', { class: 'pad' }, button('Remove widget', () => set({ widgets: widgets.filter((x) => x.id !== w.id) }), 'danger')));
    return rows;
  };

  const widgetRow = (w, index) => {
    const summary = h('summary', { class: 'row', title: 'Drag to reorder' }, h('div', { class: 'label' }, WIDGET_TYPES[w.type], h('div', { class: 'sub' }, SLOT_NAMES[w.slot])));
    const el = h('details', { class: 'app', open: open.has(w.id), ontoggle: (e) => (e.currentTarget.open ? open.add(w.id) : open.delete(w.id)) }, summary, ...details(w));
    sortable(el, summary, 'widget', index, (from, to) => set({ widgets: moved(widgets, from, to) }));
    return el;
  };


  const widgetsGroup = group('Widgets',
    widgets.length ? h('div', {}, ...widgets.map(widgetRow)) : row('No widgets', h('span', { class: 'muted' }, 'Add one below')),
    row(widgets.length >= MAX_WIDGETS ? `Up to ${MAX_WIDGETS} widgets` : 'Add a widget', h('span', { class: 'actions' },
      h('select', { 'aria-label': 'Widget', onchange: (e) => (type = e.target.value) },
        ...Object.entries(WIDGET_TYPES).map(([id, label]) => h('option', { value: id, selected: id === type }, label))),
      button('Add', () => {
        const widget = newWidget(type, `w-${Math.random().toString(36).slice(2, 8)}`);
        open.add(widget.id);
        set({ widgets: [...widgets, widget] });
      }, 'primary'))));

  return [
    ...shortcuts,
    group('Search box', toggle('showSearch', 'Show the search box')),
    widgetsGroup,
  ];
}

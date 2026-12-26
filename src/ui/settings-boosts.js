// Settings → Boosts: the user's own look for each site. Parts are hidden from the page's right-click menu. Called by settings.js with its building blocks.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from preload.cjs.
import { MAX_CSS, loadsFromWeb, newBoost } from '../shared/boosts.js';
import { siteOfRule } from '../shared/spaces.js';
import { h } from './dom.js';

/** The site whose look is open, kept between renders. */
let open = '';

/** @param {{ state: any, group: Function, row: Function, button: Function, set: Function, deleteButton: Function, switchButton: Function, toast: Function }} kit */
export function boostsSection({ state, group, row, button, set, deleteButton, switchButton, toast }) {
  const { boosts } = state.settings;
  const save = (boost) => set({ boosts: [...boosts.filter((b) => b.site !== boost.site), boost].sort((a, b) => a.site.localeCompare(b.site)) });
  const site = h('input', { class: 'text', placeholder: 'example.com', 'aria-label': 'Site', spellcheck: false, onkeydown: (e) => { if (e.key === 'Enter') add(); } });
  const add = () => {
    const host = siteOfRule(site.value);
    if (!host) return toast('Enter a site like example.com', 'error');
    open = host;
    save(boosts.find((b) => b.site === host) ?? newBoost(host));
  };
  /** A colour that may be left as the site has it. */
  const color = (boost, key, label) => row(label, h('span', { class: 'actions' },
    boost[key] ? button('Clear', () => save({ ...boost, [key]: '' })) : null,
    h('input', { type: 'color', class: `swatch pick${boost[key] ? ' on' : ''}`, value: boost[key] || '#808080', 'aria-label': label, onchange: (e) => save({ ...boost, [key]: e.target.value }) })));
  return [
    group('', h('div', { class: 'pad form add' }, site, button('Add', add))),
    ...(boosts.length ? [group('Sites', ...boosts.map((b) => h('details', { class: 'app', open: b.site === open, ontoggle: (e) => { if (e.target.open) open = b.site; else if (open === b.site) open = ''; } },
      h('summary', { class: 'row' }, h('div', { class: 'label' }, b.site),
        h('span', { class: 'actions', onclick: (e) => e.preventDefault() }, switchButton(b.on, () => save({ ...b, on: !b.on })), deleteButton(() => set({ boosts: boosts.filter((x) => x !== b) })))),
      row('Font', h('select', { 'aria-label': 'Font', onchange: (e) => save({ ...b, font: e.target.value }) },
        ...[['', 'As the site has it'], ['sans', 'Plain'], ['serif', 'Serif'], ['mono', 'Code']].map(([value, label]) => h('option', { value, selected: value === b.font }, label)))),
      color(b, 'background', 'Background'),
      color(b, 'text', 'Text'),
      b.hide.length ? row(`${b.hide.length} hidden part${b.hide.length === 1 ? '' : 's'}`, button('Show again', () => save({ ...b, hide: [] }))) : null,
      h('div', { class: 'pad' }, h('textarea', { class: 'text code', rows: 5, spellcheck: false, placeholder: 'CSS', 'aria-label': 'CSS', maxlength: MAX_CSS, onchange: (e) => {
        if (loadsFromWeb(e.target.value)) return toast('Styles can’t load anything from the web', 'error');
        save({ ...b, css: e.target.value });
      } }, b.css)))))] : []),
  ];
}

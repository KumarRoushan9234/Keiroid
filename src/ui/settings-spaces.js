// Settings → Spaces: the spaces themselves, where links from other apps open, and when unused tabs are put away. Called by settings.js with its building blocks.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from preload.cjs.
import { GROUP_COLORS } from '../shared/groups.js';
import { MAIN_SPACE, siteOfRule } from '../shared/spaces.js';
import { call, h } from './dom.js';

const COLORS = { accent: 'Accent', agent: 'Violet', good: 'Green', danger: 'Red', muted: 'Grey' };

/** @param {{ state: any, group: Function, row: Function, button: Function, select: Function, set: Function, deleteButton: Function, switchButton: Function, toast: Function, fail: Function }} kit */
export function spacesSection({ state, group, row, button, select, set, deleteButton, switchButton, toast, fail }) {
  const { spaces, linkRules } = state.settings;
  const change = (id, changes) => call('space:change', id, changes).catch(fail);
  const site = h('input', { class: 'text', placeholder: 'github.com', 'aria-label': 'Site', spellcheck: false, onkeydown: (e) => { if (e.key === 'Enter') add(); } });
  const target = (value) => h('select', { 'aria-label': 'Opens in' }, ...spaces.map((s) => h('option', { value: s.id, selected: s.id === value }, s.name)), h('option', { value: 'little', selected: value === 'little' }, 'Small window'));
  const to = target(spaces[1]?.id ?? 'little');
  const add = () => {
    const host = siteOfRule(site.value);
    if (!host) return toast('Enter a site like example.com', 'error');
    set({ linkRules: [...linkRules.filter((r) => r.site !== host), { site: host, to: to.value }] });
  };
  return [
    group('', ...spaces.map((s) => row(
      h('span', { class: 'space-name' }, h('i', { style: `--group: var(--${s.color})` }),
        h('input', { class: 'text', value: s.name, maxlength: 40, 'aria-label': 'Name', spellcheck: false, onchange: (e) => change(s.id, { name: e.target.value }) })),
      h('span', { class: 'actions' },
        h('select', { 'aria-label': 'Colour', onchange: (e) => change(s.id, { color: e.target.value }) }, ...GROUP_COLORS.map((c) => h('option', { value: c, selected: c === s.color }, COLORS[c]))),
        h('label', { class: 'with-switch' }, 'Agents', switchButton(s.agents, () => change(s.id, { agents: !s.agents }))),
        s.id === MAIN_SPACE ? h('span', { class: 'icon' }) : deleteButton(() => call('space:remove', s.id).catch(fail))),
      s.own ? 'Own sign-ins' : undefined)),
      h('div', { class: 'pad ways' }, button('New space', () => call('space:add').catch(fail)), button('New space, own sign-ins', () => call('space:add', true).catch(fail)))),
    group('Unused tabs', row('Put away', select('archiveHours', [[0, 'Never'], [12, 'After 12 hours'], [24, 'After 1 day'], [168, 'After 7 days'], [720, 'After 30 days']]))),
    group('Pinned tabs', row('Open links to other sites over the tab', switchButton(state.settings.peekPinned, () => set({ peekPinned: !state.settings.peekPinned })))),
    group('Links from other apps', row('Open in', select('outsideLinks', [['tab', 'A tab'], ['little', 'A small window']])),
      ...linkRules.map((r) => row(r.site, h('span', { class: 'actions' }, h('span', { class: 'muted' }, r.to === 'little' ? 'Small window' : spaces.find((s) => s.id === r.to)?.name), deleteButton(() => set({ linkRules: linkRules.filter((x) => x !== r) }))))),
      h('div', { class: 'pad form rules' }, site, to, button('Add', add))),
  ];
}

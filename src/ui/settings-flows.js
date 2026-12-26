// Settings → Flows: jobs agents did once that Keiroid can repeat, and how every run went. Called by settings.js with its building blocks.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from preload.cjs.
import { RUN_MEMORY, RUN_MINUTES, answerOf } from '../shared/flows.js';
import { switchButton } from './controls.js';
import { call, h } from './dom.js';

/** What is open, kept between renders: a flow's id, and the runs unfolded in it. */
let open = '';
const unfolded = new Set();

const RESULTS = { ok: ['Worked', 'good'], failed: ['Failed', 'bad'], stopped: ['Stopped', ''], running: ['Running', 'pick'] };
const seconds = (ms) => (ms < 950 ? `${Math.round(ms / 100) / 10} s` : ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);
const when = (at) => new Date(at).toLocaleString([], new Date(at).toDateString() === new Date().toDateString() ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' });

/** @param {{ state: any, group: Function, row: Function, button: Function, badge: Function, deleteButton: Function, toast: Function, fail: Function }} kit */
export function flowsSection(kit) {
  const place = h('div', { class: 'flows' });
  const draw = () => (open ? one(kit, draw) : all(kit, draw)).then((parts) => place.replaceChildren(...parts.filter(Boolean)), (error) => { if (open) { open = ''; draw(); } else kit.fail(error); });
  draw();
  return [place];
}

function resultBadge(kit, run) {
  const [label, kind] = RESULTS[run.result];
  return kit.badge(run.result === 'running' ? `${label} ${run.done}/${run.of}` : label, kind);
}

const runButton = ({ state, button, fail }, id) => (state.flows.running.includes(id)
  ? button('Stop', () => call('flows:stop', id).catch(fail), 'danger')
  : button('Run', () => call('flows:run', id).catch(fail), 'primary'));

async function all(kit, draw) {
  const { group, row, button, fail } = kit;
  const { flows, recent } = await call('flows:list');
  const show = (id) => { open = id; draw(); };
  return [
    recent.length ? group('Done just now', ...recent.map((r) => {
      const name = h('input', { class: 'text', placeholder: 'Name', 'aria-label': 'Name of the flow', maxlength: 60, onkeydown: (e) => { if (e.key === 'Enter') save(); } });
      const save = () => call('flows:save', r.conn, name.value).then(show, fail);
      return h('details', { class: 'app' },
        h('summary', { class: 'row' }, h('div', { class: 'label' }, r.agent, h('div', { class: 'sub' }, `${r.steps.length} steps · ${when(r.at)}`)), h('span', { class: 'chev', icon: 'down' })),
        stepList(r.steps),
        h('div', { class: 'row add' }, name, button('Save as flow', save, 'primary')));
    })) : null,
    flows.length ? group('Flows', ...flows.map((f) => row(
      h('button', { class: 'label open', onclick: () => show(f.id) }, f.name, h('div', { class: 'sub' }, `${f.steps} steps${f.next ? ` · Next ${nextTime(f.next)}` : f.last ? ` · ${when(f.last.at)}` : ''}`)),
      h('span', { class: 'actions' }, f.last ? resultBadge(kit, f.last) : null, runButton(kit, f.id))))) : null,
    flows.length || recent.length ? null : h('div', { class: 'none' }, h('span', { class: 'glyph', icon: 'play' }), 'No flows yet'),
  ];
}

const DAYS = [1, 2, 3, 4, 5, 6, 0].map((d) => [d, new Date(2026, 1, 1 + d).toLocaleDateString([], { weekday: 'long' })]);
const nextTime = (at) => new Date(at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** When it runs by itself, what it tells, and what it may use. */
function planGroups({ group, row, fail }, flow) {
  const { plan } = flow;
  const put = (changes) => call('flows:plan', flow.id, changes).catch(fail);
  const pick = (key, label, options) => h('select', { 'aria-label': label, onchange: (e) => { e.target.blur(); put({ [key]: options[e.target.selectedIndex][0] }); } }, ...options.map(([value, name]) => h('option', { value: String(value), selected: plan[key] === value }, name)));
  const timed = plan.every === 'day' || plan.every === 'week';
  return [
    group('Runs by itself',
      row(h('div', { class: 'label' }, 'Every', flow.next ? h('div', { class: 'sub' }, `Next ${nextTime(flow.next)}`) : null), h('div', { class: 'inline' },
        pick('every', 'Every', [['', 'Never'], ['quarter', '15 minutes'], ['hour', 'Hour'], ['day', 'Day'], ['week', 'Week']]),
        plan.every === 'week' ? pick('day', 'Day', DAYS) : null,
        timed ? h('input', { class: 'text time', type: 'time', value: plan.at, 'aria-label': 'Time', onchange: (e) => { e.target.blur(); put({ at: e.target.value }); } }) : null)),
      plan.every ? row('Tell me', pick('tell', 'Tell me', [['failed', 'When it fails'], ['change', 'When the result changes'], ['always', 'Every time']])) : null,
      plan.every ? row('Let AI fix a failed step', switchButton(plan.fix, () => put({ fix: !plan.fix }), 'Let AI fix a failed step'), 'Uses the agent of the Ask panel') : null),
    group('Limits', row('Time', pick('minutes', 'Time', RUN_MINUTES.map((m) => [m, `${m} minutes`]))), row('Memory', pick('memory', 'Memory', RUN_MEMORY.map((m) => [m, m ? `${m} MB` : 'None']))),
      row('Sites', h('span', { class: 'muted' }, flow.sites.join(', ')))),
  ];
}

const stepList = (steps) => h('ol', { class: 'steps' }, ...steps.map((s) => h('li', {}, s)));

async function one(kit, draw) {
  const { group, button, deleteButton, toast, fail } = kit;
  const flow = await call('flows:get', open);
  const back = () => { open = ''; draw(); };
  const newest = flow.runs[0];
  if (newest && !unfolded.size) unfolded.add(newest.id);
  const runs = await Promise.all(flow.runs.map(async (r) => ({ ...r, details: unfolded.has(r.id) ? await call('flows:steps', r.id) : null })));
  const name = h('input', { class: 'text title', value: flow.name, 'aria-label': 'Name', maxlength: 60, onchange: (e) => call('flows:rename', flow.id, e.target.value).catch((error) => { e.target.value = flow.name; fail(error); }) });
  return [
    h('div', { class: 'flow-head' }, h('button', { class: 'icon', icon: 'back', title: 'All flows', 'aria-label': 'All flows', onclick: back }), name, newest?.result === 'failed' ? button('Fix with AI', () => call('flows:fix', flow.id).catch(fail)) : null, runButton(kit, flow.id)),
    runs.length ? group('Runs', ...runs.map((r) => h('details', { class: 'app', open: Boolean(r.details), ontoggle: (e) => {
      if (e.target.open === unfolded.has(r.id)) return;
      if (e.target.open) unfolded.add(r.id); else unfolded.delete(r.id);
      if (e.target.open && !r.details) draw();
    } },
      h('summary', { class: 'row' }, h('div', { class: 'label' }, when(r.at), h('div', { class: 'sub' }, `${r.by}${r.result === 'running' ? '' : ` · ${seconds(r.ms)}`}${r.note ? ` · ${r.note}` : ''}`)),
        h('span', { class: 'actions' }, resultBadge(kit, r), h('span', { class: 'chev', icon: 'down' }))),
      r.details ? h('div', { class: 'run' }, ...r.details.map((s) => h('div', { class: `ran ${s.result}` },
        s.shot ? h('img', { src: s.shot, alt: '' }) : h('span', { class: 'blank' }),
        h('div', { class: 'label' }, `${s.n}. ${s.says}`, h('div', { class: 'sub' }, s.note ? `${seconds(s.ms)} · ${s.note}` : seconds(s.ms))))),
      r.output ? h('pre', { class: 'output selectable' }, answerOf(r.output)) : null) : null))) : null,
    group('Steps', stepList(flow.steps)),
    ...planGroups(kit, flow),
    group('', h('div', { class: 'row' }, h('div', { class: 'label' }, 'Playwright test'), button('Copy', () => call('flows:playwright', flow.id).then(() => toast('Copied'), fail))),
      h('div', { class: 'row' }, h('div', { class: 'label' }, 'Delete this flow'), deleteButton(() => call('flows:remove', flow.id).then(back, fail)))),
  ];
}

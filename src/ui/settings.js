// Settings, opened as a tab (keiroid://settings): a sidebar of sections, and first-run setup at #setup. Renders whatever state main sends.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from preload.cjs.
import { BACKGROUNDS, CANVAS, PALETTES, canvasQuery, customGradient } from '../shared/backgrounds.js';
import { EFFECTS, fromQuery, start as startBackground } from '../page/bg/engine.js';
import { copyBlock, switchButton } from './controls.js';
import { $, call, cleanError, h, undoKey } from './dom.js';
import { boostsSection } from './settings-boosts.js';
import { flowsSection } from './settings-flows.js';
import { homeSection } from './settings-home.js';
import { spacesSection } from './settings-spaces.js';
import { KINDS, KIND_NAMES } from '../shared/permissions.js';
import { KEIRO_IDS, POPULAR_IDS, allEngines, engineById, findEngines, usableEngines } from '../shared/engines.js';

const REPO = 'https://github.com/KumarRoushan9234/Keiroid';
const KEIROLABS = 'https://keirolabs.cloud';
/** Keys and billing live on the KeiroLabs platform. */
const PLATFORM = 'https://platform.keirolabs.cloud';
const KEIRO_KEYS = PLATFORM;
const isKeiro = (id) => Boolean(engineById(id)?.needsKey);
/** Make an engine the default. Keiroid needs a KeiroLabs key, so without one it also opens KeiroLabs to get it. */
const pickEngine = (id) => set({ searchEngine: id }).then(() => { if (isKeiro(id) && !state.secrets.keiroKey) call('open-url', KEIRO_KEYS); });
const SECTIONS = [
  ['general', 'General', 'sliders'],
  ['appearance', 'Appearance', 'palette'],
  ['home', 'Home', 'layout'],
  ['spaces', 'Spaces', 'split'],
  ['boosts', 'Boosts', 'eye'],
  ['search', 'Search', 'search'],
  ['privacy', 'Privacy', 'shield'],
  ['passwords', 'Passwords', 'key'],
  ['accounts', 'Accounts', 'user'],
  ['agents', 'Agents & MCP', 'agent'],
  ['flows', 'Flows', 'play'],
  ['ai', 'AI', 'ask'],
  ['data', 'Your data', 'database'],
  ['advanced', 'Advanced', 'terminal'],
  ['about', 'About', 'info'],
];
const TOOLBAR_LABELS = { stats: 'Memory and CPU', shields: 'Shields', agents: 'Agents', dev: 'Developer', ask: 'Ask' };

let state = null;
let current = '';
let lastKey = '';
const toast = (body, kind = 'success') => call('notify', { body, kind });
const fail = (error) => toast(cleanError(error), 'error');
const set = (changes) => call('settings:set', changes).catch(fail);

// ---------- building blocks ----------
/** Default browser: a button until Keiroid is the default, then a quiet "Default". */
function defaultBrowserRow() {
  const control = h('button', { class: 'btn', onclick: () => call('browser:make-default').then((done) => done && (control.textContent = 'Default', control.disabled = true)) }, 'Make default');
  call('browser:is-default').then((yes) => { if (yes) { control.textContent = 'Default'; control.disabled = true; } }).catch(() => {});
  return row('Default browser', control);
}
const row = (label, control, sub) => h('div', { class: 'row' }, h('div', { class: 'label' }, label, sub ? h('div', { class: 'sub' }, sub) : null), control);
const group = (title, ...rows) => h('section', { class: 'group' }, title ? h('h2', {}, title) : null, h('div', { class: 'card' }, ...rows));
const toggle = (key, label) => row(label, switchButton(state.settings[key], () => set({ [key]: !state.settings[key] })));
const seg = (key, options) => h('div', { class: 'choice' }, ...options.map(([value, label]) =>
  h('button', { class: state.settings[key] === value ? 'on' : '', onclick: () => set({ [key]: value }) }, label)));
const select = (key, options) => h('select', { onchange: (e) => set({ [key]: typeof state.settings[key] === 'number' ? Number(e.target.value) : e.target.value }) },
  ...options.map(([value, label]) => h('option', { value, selected: state.settings[key] === value }, label)));
const text = (key, props = {}) => h('input', { class: 'text', value: state.settings[key], onchange: (e) => set({ [key]: props.type === 'number' ? Number(e.target.value) : e.target.value }), ...props });
const secret = (name, label) => row(label, h('input', { class: 'text', type: 'password', autocomplete: 'off', placeholder: state.secrets[name] ? 'Saved' : 'Not set',
  onchange: async (e) => { const value = e.target.value; await call('secret:set', name, value).catch(fail); e.target.value = ''; toast(value ? 'Saved' : 'Removed'); } }));
const button = (label, onclick, kind = '') => h('button', { class: `btn ${kind}`.trim(), onclick }, label);
/** A link to KeiroLabs with its logo: Settings pages can't navigate, so it opens a tab. */
const maker = (label = 'KeiroLabs') => h('a', { class: 'maker', href: KEIROLABS, title: KEIROLABS, onclick: (e) => { e.preventDefault(); call('open-url', KEIROLABS); } }, h('img', { src: 'assets/logo.svg', alt: '' }), label);
const badge = (label, kind = '') => h('span', { class: `badge ${kind}`.trim() }, label);
/** Only KeiroLabs is called private, and only while zero data retention is on (searches without a key always are). */
const privacyBadge = (engine) => (engine.privacy === 'zdr' && (state.settings.keiroZdr || !state.secrets.keiroKey) ? badge('Private', 'good') : null);

// ---------- sections ----------
function general(s) {
  return [
    group('Startup', row('On startup', seg('startup', [['restore', 'Last session'], ['newtab', 'New tab']])), defaultBrowserRow()),
    group('Tabs', row('Sleep background tabs', select('sleepAfterMin', [[5, 'After 5 minutes'], [10, 'After 10 minutes'], [30, 'After 30 minutes'], [60, 'After 1 hour'], [0, 'Never']]))),
    group('Memory', row('Limit', select('memoryLimit', [[0, 'None'], [1024, '1 GB'], [2048, '2 GB'], [4096, '4 GB']])),
      toggle('memorySaver', 'Share processes between tabs'),
      row('Light mode', switchButton(s.lightMode, () => set({ lightMode: !s.lightMode })), 'About 200 MB less. Video and 3D run slower'),
      row('Pictures and fonts in agent tabs', switchButton(s.agentPictures, () => set({ agentPictures: !s.agentPictures })), 'Off uses less memory and data')),
    group('Downloads', toggle('askWhereToSave', 'Ask where to save each file')),
    group('Window', toggle('keepRunning', 'Keep running in the tray when closed')),
    group('Notifications', row('System notifications', seg('systemNotifications', [['all', 'All'], ['important', 'Important'], ['off', 'Off']])), row('Test', button('Send', () => call('notice:test')))),
    group('Updates', toggle('autoUpdate', 'Download new versions automatically'),
      row(`Keiroid ${state.version}`, button('Check now', (e) => {
        e.currentTarget.disabled = true;
        call('update:check').then((message) => toast(message), fail).finally(() => (e.currentTarget.disabled = false));
      })),
      state.updating ? row(`Downloading ${state.updating.version}`, h('progress', { max: 100, value: state.updating.percent, 'aria-label': 'Download' }), h('span', { class: 'mono' }, `${state.updating.percent}%`)) : null,
      state.update ? row(`Version ${state.update} is ready`, button('Restart', () => call('update:install'), 'primary')) : null,
      row('All releases', button('GitHub', () => call('open-url', `${REPO}/releases`)))),
  ];
}

/** System, Light or Dark: the only theme choice. */
const MODES = /** @type {[string, string][]} */ ([['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]);

const TEXT_SIZES = [['small', 'Small'], ['default', 'Default'], ['large', 'Large'], ['larger', 'Larger'], ['largest', 'Largest']];
const FONTS = [['system', 'Keiroid'], ['os', 'System'], ['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Mono']];
const ACCENTS = ['#20b28c', '#3b82f6', '#8b5cf6', '#ec4899', '#ef4444', '#f59e0b'];

/** Text size, font, accent colour and corners. */
function look(s) {
  const swatch = (color) => h('button', { class: `swatch${s.accent === color ? ' on' : ''}`, style: `--swatch: ${color}`, title: color, 'aria-label': color, 'aria-pressed': String(s.accent === color), onclick: () => set({ accent: color }) });
  return [
    group('Text', row('Size', seg('textSize', TEXT_SIZES)), row('Font', seg('fontStyle', FONTS)),
      row('Any installed font', h('input', { class: 'text', value: s.fontCustom, placeholder: 'Font name', maxlength: 40, spellcheck: false, 'aria-label': 'Font name',
        onchange: (e) => set({ fontCustom: e.target.value }) }), 'Wins over the choice above')),
    group('Colour and shape',
      row('Accent', h('div', { class: 'swatches' }, h('button', { class: `swatch none${s.accent ? '' : ' on'}`, title: 'Theme colour', 'aria-label': 'Theme colour', 'aria-pressed': String(!s.accent), onclick: () => set({ accent: '' }) }),
        ...ACCENTS.map(swatch), h('input', { type: 'color', class: 'swatch pick', value: s.accent || '#ff7a3d', title: 'Any colour', 'aria-label': 'Any colour', onchange: (e) => set({ accent: e.target.value }) }))),
      row('Corners', seg('corners', [['sharp', 'Sharp'], ['normal', 'Normal'], ['round', 'Round']]))),
  ];
}

function home(s) {
  return homeSection({ state, set, group, row, toggle, seg, button, toast });
}

function appearance(s) {
  const toolbar = new Set(s.toolbar);
  return [
    group('Theme', row('Mode', seg('theme', MODES))),
    ...look(s),
    group('Tabs', row('Where tabs go', seg('tabLayout', [['top', 'On top'], ['side', 'Sidebar']]))),
    group('Toolbar', ...Object.entries(TOOLBAR_LABELS).map(([id, label]) => row(label, switchButton(toolbar.has(id), () => {
      const next = new Set(toolbar);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      set({ toolbar: [...next] });
    })))),
    group('New tab background', h('div', { class: 'pad' }, h('div', { class: 'backgrounds' }, ...BACKGROUNDS.map(({ id, name }) =>
      h('button', { class: `bgopt bg-${id}${s.background === id ? ' on' : ''}`, onclick: () => (id === 'image' ? call('background:pick').catch(fail) : set({ background: id })) },
        Object.hasOwn(CANVAS, id) ? bgPreview(id) : h('span', { class: 'preview', style: id === 'custom' ? `background: ${customGradient({ colors: s.bgColors, angle: s.bgAngle })}` : undefined }), name))))),
    s.background === 'custom' ? customBackground(s) : null,
    Object.hasOwn(CANVAS, s.background) ? backgroundTuning(s) : null,
  ];
}

/** The Custom background: two or three colours and a direction. */
function customBackground(s) {
  const colors = s.bgColors;
  const colorAt = (i) => h('input', { type: 'color', class: 'swatch pick', value: colors[i] ?? '#000000', title: `Colour ${i + 1}`, 'aria-label': `Colour ${i + 1}`,
    onchange: (e) => set({ bgColors: colors.map((c, j) => (j === i ? e.target.value : c)) }) });
  return group('Custom background',
    row('Colours', h('div', { class: 'swatches' }, ...colors.map((_, i) => colorAt(i)),
      colors.length < 3 ? button('Add a colour', () => set({ bgColors: [...colors, '#ffffff'] })) : button('Remove one', () => set({ bgColors: colors.slice(0, 2) })))),
    row('Direction', select('bgAngle', [[0, 'Up'], [45, 'Up right'], [90, 'Right'], [135, 'Down right'], [180, 'Down'], [225, 'Down left'], [270, 'Left'], [315, 'Up left']])));
}

/** Still frames of each canvas background, kept between renders. */
const previews = new Map();
/** @param {string} id */
function bgPreview(id) {
  const key = `${id}:${state.theme.id}`;
  if (!previews.has(key)) {
    const canvas = h('canvas', { class: 'preview', width: 168, height: 96 });
    const opts = fromQuery(canvasQuery(id, { bgEffect: '', bgPalette: '', bgCell: 0, bgSpeed: 1, bgMouse: false, bgHud: false }, state.theme.vars, { still: true }));
    startBackground(canvas, { ...opts, cell: Math.max(4, Math.round(opts.cell * 0.55)) });
    previews.set(key, canvas);
  }
  return previews.get(key);
}

/** The running preview of the chosen background; stopped before each render. */
let stopLive = () => {};
/** Effect, colours, cell size, motion, pointer and readouts for a canvas background, over a live preview. */
function backgroundTuning(s) {
  stopLive();
  const live = h('canvas', { class: 'bglive', width: 640, height: 200 });
  requestAnimationFrame(() => {
    if (!live.isConnected) return;
    const opts = fromQuery(canvasQuery(s.background, s, state.theme.vars));
    stopLive = startBackground(live, { ...opts, cell: Math.max(4, Math.round(opts.cell * 0.7)) });
  });
  const preset = CANVAS[s.background];
  const options = (current, list) => list.map(([value, label]) => h('option', { value, selected: String(current) === String(value) }, label));
  const pick = (key, list, number = false) => h('select', { onchange: (e) => set({ [key]: number ? Number(e.target.value) : e.target.value }) }, ...options(s[key], list));
  return group('',
    h('div', { class: 'pad' }, live),
    row('Effect', pick('bgEffect', [['', EFFECTS.find((e) => e.id === preset.effect)?.name ?? 'Preset'], ...EFFECTS.filter((e) => e.id !== preset.effect).map((e) => [e.id, e.name])])),
    row('Colours', pick('bgPalette', [['', PALETTES[preset.palette].name], ['theme', 'Theme'], ...Object.entries(PALETTES).filter(([id]) => id !== preset.palette).map(([id, p]) => [id, p.name])])),
    row('Cell size', pick('bgCell', [[0, 'Preset'], [6, '6 px'], [8, '8 px'], [10, '10 px'], [12, '12 px'], [16, '16 px'], [20, '20 px'], [24, '24 px']], true)),
    row('Motion', seg('bgSpeed', [[0, 'Still'], [0.5, 'Slow'], [1, 'Normal'], [1.6, 'Fast']])),
    toggle('bgMouse', 'Follow the pointer'),
    toggle('bgHud', 'Readouts'));
}

/** Engine cards. Picking one makes it the default. */
function engineCards(s, ids, onPick = (id) => set({ searchEngine: id })) {
  return h('div', { class: 'engines' }, ...usableEngines(ids.map((id) => engineById(id, s.customEngines)).filter(Boolean), Boolean(state.secrets.keiroKey)).map((engine) =>
    h('button', { class: `engine${s.searchEngine === engine.id ? ' on' : ''}`, onclick: () => onPick(engine.id) },
      h('span', { class: 'name' }, engine.name, engine.id === 'keiro' ? badge('Recommended', 'pick') : null),
      h('span', { class: 'meta' }, privacyBadge(engine), h('span', { class: 'kw' }, engine.keyword)))));
}

/** Every engine, searchable, in a list that scrolls inside the page. @param {any} s @param {any[]} engines @param {string[]} groups */
function engineFinder(s, engines, groups) {
  const list = h('div', { class: 'finder-list' });
  const draw = (/** @type {string} */ query) => {
    const found = findEngines(engines, query);
    list.replaceChildren(...groups.flatMap((g) => {
      const inGroup = found.filter((e) => (e.group ?? 'Yours') === g);
      return inGroup.length ? [h('div', { class: 'finder-group' }, g), ...inGroup.map((e) => h('button', { class: `finder-row${e.id === s.searchEngine ? ' on' : ''}`, onclick: () => pickEngine(e.id) },
        h('span', { class: 'name' }, e.name), e.privacy === 'zdr' ? privacyBadge(e) : null, h('span', { class: 'kw' }, e.keyword)))] : [];
    }));
    if (!found.length) list.append(h('div', { class: 'muted finder-empty' }, 'No engine found'));
  };
  draw('');
  return h('div', { class: 'pad finder' },
    h('input', { class: 'text', type: 'search', placeholder: 'Search engines', 'aria-label': 'Search engines', oninput: (e) => draw(e.target.value) }),
    list);
}

/** The coupon for the first KeiroLabs payment, copied with a click. */
const COUPON = 'KEIRO20';

/** The one ad in Settings besides About's: KeiroLabs search, cheap and private. Also in the setup, until a key is saved. */
function keiroAd() {
  return h('div', { class: 'ad' },
    h('div', {},
      h('div', { class: 'ad-tag' }, maker()),
      h('div', { class: 'ad-text' }, 'Lite search from $0.03 per 1,000, with zero data retention.')),
    h('span', { class: 'actions' }, button(COUPON, () => call('copy', COUPON).then(() => toast('Coupon copied'), fail)), button('Get a key', () => call('open-url', PLATFORM), 'primary')));
}

function search(s) {
  const engines = usableEngines(allEngines(s.customEngines), Boolean(state.secrets.keiroKey) || isKeiro(s.searchEngine));
  const groups = [...new Set(engines.map((e) => e.group ?? 'Yours'))];
  const add = { name: '', keyword: '', url: '' };
  const field = (label, key, placeholder) => h('input', { class: 'text', placeholder, 'aria-label': label, oninput: (e) => (add[key] = e.target.value) });
  const save = async (customEngines) => {
    const before = s.customEngines.length;
    await set({ customEngines });
    if (customEngines.length > before && state.settings.customEngines.length === before) toast('Check the keyword and the https URL with %s', 'error');
  };
  const hasKey = Boolean(state.secrets.keiroKey);
  return [
    group('Private search by KeiroLabs', h('div', { class: 'pad' }, engineCards(s, KEIRO_IDS, pickEngine)),
      secret('keiroKey', 'API key'),
      h('div', { class: 'row' }, h('div', { class: 'label' }, 'Keys and billing', h('div', { class: 'sub' }, 'platform.keirolabs.cloud')),
        h('span', { class: 'actions' }, button('Get a key', () => call('open-url', PLATFORM), hasKey ? '' : 'primary'), hasKey ? button('Billing', () => call('open-url', PLATFORM)) : null)),
      hasKey ? row('Search quality', seg('keiroSearch', [['search', 'Search'], ['lite', 'Lite']]),
        s.keiroSearch === 'lite' ? 'Lite: cheaper, from KeiroLabs’ own index (/v2/search/lite)' : 'Search: better quality, reads the pages (/v2/search)') : null,
      row('Zero data retention', switchButton(s.keiroZdr, () => set({ keiroZdr: !s.keiroZdr })),
        s.keiroZdr ? 'On: KeiroLabs keeps nothing about your searches' : 'Off: KeiroLabs may keep your searches')),
    hasKey ? null : keiroAd(),
    group('Popular', h('div', { class: 'pad' }, engineCards(s, POPULAR_IDS, pickEngine))),
    group('All engines', engineFinder(s, engines, groups)),
    group('Your engines',
      ...s.customEngines.map((e) => row(h('span', {}, e.name, h('span', { class: 'muted' }, `  ${e.keyword}`)), button('Remove', () => save(s.customEngines.filter((x) => x.keyword !== e.keyword))))),
      h('div', { class: 'pad form' }, field('Name', 'name', 'Name'), field('Keyword', 'keyword', 'Keyword'), field('URL', 'url', 'https://example.com/search?q=%s'),
        button('Add', () => save([...s.customEngines, { ...add }]), 'primary'))),
  ];
}

/** Camera, microphone, location and notifications, as answered per site. */
function sitePermissions(s) {
  const rows = Object.entries(s.sitePermissions).flatMap(([origin, kinds]) => KINDS.filter((k) => kinds[k]).map((kind) => {
    const host = new URL(origin).host;
    const change = (choice) => call('permission:set', origin, kind, choice).catch(fail);
    return h('div', { class: 'row site' }, h('div', { class: 'label selectable' }, host, h('div', { class: 'sub' }, KIND_NAMES[kind])),
      h('div', { class: 'choice' }, ...[['allow', 'Allow'], ['ask', 'Ask'], ['block', 'Block']].map(([value, label]) => h('button', { class: kinds[kind] === value ? 'on' : '', onclick: () => change(value) }, label))),
      h('button', { class: 'icon', icon: 'x', title: `Forget ${host}`, 'aria-label': `Forget ${KIND_NAMES[kind].toLowerCase()} for ${host}`, onclick: () => change(null) }));
  }));
  return rows.length ? [group('Site permissions', ...rows)] : [];
}

function privacy(s) {
  return [
    group('Shields', row('Level', h('div', { class: 'choice' }, ...['standard', 'strict'].map((level) => h('button', { class: s.shieldsLevel === level ? 'on' : '',
      onclick: () => set(level === 'strict' ? { shieldsLevel: level, blockFingerprinting: true } : { shieldsLevel: level }) }, level === 'standard' ? 'Standard' : 'Strict'))))),
    group('Protections',
      toggle('stripParams', 'Remove tracking from links'),
      toggle('httpsUpgrade', 'Upgrade to HTTPS'),
      toggle('blockThirdPartyCookies', 'Block third-party cookies'),
      toggle('trimReferrers', 'Hide where you came from'),
      toggle('blockFingerprinting', 'Block fingerprinting')),
    group('Your rules', h('div', { class: 'pad' }, h('textarea', { rows: 6, spellcheck: false, placeholder: '||ads.example.com^\nexample.com##.banner', value: s.customRules,
      onchange: (e) => set({ customRules: e.target.value }) }))),
    ...sitePermissions(s),
    s.shieldsOff.length ? group('Shields off for', ...s.shieldsOff.map((host) => row(host, button('Turn on', () => set({ shieldsOff: s.shieldsOff.filter((x) => x !== host) }))))) : null,
  ];
}

const loginName = (origin, sub) => h('span', { class: 'login' }, origin.replace(/^https?:\/\/(www\.)?/, ''), h('span', { class: 'sub' }, sub));
/** Deletes on the second click. */
const deleteButton = (run) => h('button', { class: 'icon', icon: 'trash', title: 'Delete', onclick: (e) => {
  const b = e.currentTarget;
  if (b.dataset.sure) return run();
  b.dataset.sure = '1';
  b.classList.add('danger');
  b.title = 'Click again to delete';
} });

/** API keys agents use by name: each goes only into the sites it was saved for, and nobody sees it again. */
function apiKeys() {
  const list = h('div', {});
  const field = (placeholder, props = {}) => h('input', { class: 'text', placeholder, 'aria-label': placeholder, autocomplete: 'off', spellcheck: false, onkeydown: (e) => { if (e.key === 'Enter') save(); }, ...props });
  const name = field('Name');
  const sites = field('stripe.com');
  const value = field('Key', { type: 'password' });
  const load = () => call('keys:list').then((keys) => list.replaceChildren(...keys.map((k) =>
    row(h('div', { class: 'label' }, k.name, h('div', { class: 'sub' }, k.sites.join(', '))), deleteButton(() => call('keys:remove', k.id).then(load, fail))))), fail);
  const save = () => call('keys:save', name.value, sites.value, value.value).then(() => { for (const el of [name, sites, value]) el.value = ''; return load(); }, fail);
  load();
  return [group('Keys for agents', list, h('div', { class: 'pad form keys' }, name, sites, value, button('Save', save)))];
}

function passwords(s) {
  const list = h('div', {});
  const never = h('div', {});
  let filter = '';
  let all = [];
  const draw = () => list.replaceChildren(...all.filter((l) => `${l.origin} ${l.username}`.toLowerCase().includes(filter)).map((l) =>
    row(loginName(l.origin, l.username || '(no username)'),
      h('span', { class: 'actions' },
        h('button', { class: 'icon', icon: 'copy', title: 'Copy password', onclick: () => call('logins:copy', l.id).then(() => toast('Copied. Clears in 30 seconds'), fail) }),
        deleteButton(() => call('logins:remove', l.id).then(load, fail))))));
  const load = () => call('logins:list').then((r) => {
    all = r.logins;
    draw();
    never.replaceChildren(...r.never.map((origin) => row(origin.replace(/^https?:\/\//, ''), button('Allow', () => call('logins:allow', origin).then(load)))));
  });
  load();
  return [
    group('', toggle('savePasswords', 'Offer to save passwords'),
      row('Import from a CSV file', button('Import', () => call('logins:import').then((m) => m && (toast(m), load()), fail)))),
    group('Password app', row('Also fill from', select('passwordApp', [['', 'None'], ['1password', '1Password'], ['bitwarden', 'Bitwarden']]), { '1password': 'Needs its op command line', bitwarden: 'Needs its bw command line' }[state.settings.passwordApp]),
      state.settings.passwordApp === 'bitwarden' ? secret('bitwardenSession', 'Session key from bw unlock --raw') : null),
    ...apiKeys(),
    group('Saved', h('div', { class: 'pad' }, h('input', { class: 'text', type: 'search', placeholder: 'Search', oninput: (e) => { filter = e.target.value.toLowerCase(); draw(); } })), list),
    group('Never saved for', never),
  ];
}

/** Google's sign-in row and its other ways in, for the user or for agents' own account. @param {boolean} forAgents */
function googleRows(forAgents) {
  const google = row('Google', h('span', { class: 'muted' }, '…'));
  const ways = h('div', { class: 'pad ways' });
  Promise.all([call('accounts:google', forAgents), call('accounts:google-browsers')]).then(([{ signedIn }, browsers]) => {
    google.replaceChildren(h('div', { class: 'label' }, 'Google', h('div', { class: 'sub' }, signedIn ? 'Signed in' : 'Not signed in')),
      signedIn ? button('Sign out', () => call('accounts:google-sign-out', forAgents)) : button('Sign in', () => call('accounts:google-sign-in', forAgents), 'primary'));
    ways.replaceChildren(...(signedIn ? [] : browsers.map((b) => button(`Sign in with ${b.name}`, (e) => {
      e.currentTarget.disabled = true;
      call('accounts:google-sign-in-with', b.id, forAgents).then(() => render(true), fail).finally(() => (e.currentTarget.disabled = false));
    }))));
    ways.hidden = signedIn || !browsers.length;
  });
  return [google, ways];
}

const accounts = () => [group('Accounts', ...googleRows(false), toggle('googleSignIn', 'Google sign-in compatibility'))];

function connectApps() {
  const list = h('div', {});
  const draw = (apps) => {
    list.replaceChildren(...apps.filter((x) => x.installed || x.connected).map((x) =>
      h('details', { class: 'app' },
        h('summary', { class: 'row' }, h('div', { class: 'label' }, x.name, x.file ? h('div', { class: 'sub path' }, x.file) : null),
          x.connected && !x.outdated ? badge('Connected', 'good') : h('button', { class: `btn${x.outdated ? '' : ' primary'}`, onclick: (e) => {
            e.preventDefault();
            call('connect:write', x.id).then((message) => { toast(message); load(); }, fail);
          } }, x.outdated ? 'Update' : 'Connect')),
        h('div', { class: 'pad' }, copyBlock(x.preview, x.preview, () => toast('Copied'))))));
    // No coding apps found: the card would be an empty box.
    const card = list.closest('.card');
    if (card && card.children.length === 1) (card.closest('.group') ?? card).hidden = !list.children.length;
  };
  const load = () => call('connect:status').then(draw, () => list.replaceChildren());
  load();
  return list;
}

function controlCards(s, onPick) {
  const level = !s.agentsEnabled ? 'off' : s.agentControl;
  const card = (id, icon, title, sub) => h('button', { class: `level${level === id ? ' on' : ''}`, onclick: () => onPick(id) },
    h('span', { class: 'glyph', icon }), h('span', { class: 'name' }, title), h('span', { class: 'sub' }, sub));
  return h('div', { class: 'levels' },
    card('off', 'power', 'Off', 'No agent server'),
    card('ask', 'hand', 'Ask first', 'Own tabs; asks for yours'),
    card('full', 'zap', 'Full control', 'Every tab and window (not private or Settings)'),
    card('auto', 'infinity', 'Autonomous', 'Keeps going with the window closed'));
}
// Picking Ask first also turns off "No stops", or nothing would actually ask.
const pickControl = (id) => set(id === 'off' ? { agentsEnabled: false } : { agentsEnabled: true, agentControl: id, askBeforeActing: id === 'ask', ...(id === 'ask' ? { agentLiberal: false } : {}) });

// Per-site rules for agents: allow (never ask), ask (every action), block.
function sites(s) {
  const put = (rules) => set({ siteRules: rules });
  const hosts = Object.keys(s.siteRules).sort();
  const input = h('input', { class: 'text', placeholder: 'example.com', 'aria-label': 'Site', spellcheck: 'false',
    onkeydown: (e) => { if (e.key === 'Enter') add(); } });
  const add = () => {
    // Rules cover the whole site, every port: keep just the host.
    const host = input.value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '').replace(/:\d+$/, '');
    if (!/^[a-z0-9.-]{1,253}$/.test(host) || host.startsWith('.') || host.endsWith('.')) return fail(new Error('Enter a site like example.com'));
    put({ ...s.siteRules, [host]: 'ask' });
  };
  const choice = (host) => h('div', { class: 'choice' }, ...[['allow', 'Allow'], ['ask', 'Ask'], ['block', 'Block']].map(([value, label]) =>
    h('button', { class: s.siteRules[host] === value ? 'on' : '', onclick: () => put({ ...s.siteRules, [host]: value }) }, label)));
  const remove = (host) => h('button', { class: 'icon', icon: 'x', title: `Remove ${host}`, 'aria-label': `Remove ${host}`, onclick: () => {
    const rules = { ...s.siteRules };
    delete rules[host];
    put(rules);
  } });
  return group('Sites',
    ...hosts.map((host) => h('div', { class: 'row site' }, h('div', { class: 'label selectable' }, host), choice(host), remove(host))),
    h('div', { class: 'row add' }, input, button('Add', add)));
}

function signIns(s) {
  const put = (list) => set({ signInSites: list });
  const input = h('input', { class: 'text', placeholder: 'amazon.in', 'aria-label': 'Site', spellcheck: 'false', onkeydown: (e) => { if (e.key === 'Enter') add(); } });
  const add = () => {
    const host = input.value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '').replace(/:\d+$/, '');
    if (!/^[a-z0-9.-]{1,253}$/.test(host) || host.startsWith('.') || host.endsWith('.')) return fail(new Error('Enter a site like example.com'));
    if (!s.signInSites.includes(host)) put([...s.signInSites, host]);
  };
  return group('Sign-ins agents may use',
    ...s.signInSites.map((host) => h('div', { class: 'row site' }, h('div', { class: 'label selectable' }, host),
      h('button', { class: 'icon', icon: 'x', title: `Remove ${host}`, 'aria-label': `Remove ${host}`, onclick: () => put(s.signInSites.filter((x) => x !== host)) }))),
    h('div', { class: 'row add' }, input, button('Add', add)));
}

/** One yes for sign-ins, sign-ups and forms on every site, the details that go in them, and the accounts agents made. */
function handsOff(s) {
  const fields = h('div', { class: 'pad details' });
  const made = h('div', {});
  const who = h('div', {});
  const google = h('div', {});
  if (s.handsOff) {
    // One switch per agent, once there is more than one to choose between.
    call('agents:known').then((names) => who.replaceChildren(...(names.length > 1 || s.handsOffNot.length ? names : []).map((name) =>
      row(name, switchButton(!s.handsOffNot.includes(name), () => set({ handsOffNot: s.handsOffNot.includes(name) ? s.handsOffNot.filter((n) => n !== name) : [...s.handsOffNot, name] }))))), fail);
    if (s.googleForAgents === 'own') google.replaceChildren(...googleRows(true));
    call('details:get').then((list) => fields.replaceChildren(...list.map(({ key, label, value }) => {
      const input = h('input', { class: 'text', value, maxlength: 200, autocomplete: 'off', spellcheck: false, 'data-detail': key, onchange: () => {
        call('details:set', Object.fromEntries([...fields.querySelectorAll('input')].map((el) => [el.dataset.detail, el.value]))).catch(fail);
      } });
      return h('label', {}, h('span', { class: 'sub' }, label), input);
    })), fail);
  }
  const load = () => call('accounts:made').then((list) => made.replaceChildren(...list.map((a) =>
    row(loginName(a.origin, `${a.username} · ${a.agent} · ${new Date(a.at).toLocaleDateString()}`),
      h('span', { class: 'actions' },
        h('button', { class: 'icon', icon: 'external', title: 'Open', onclick: () => call('open-url', a.origin) }),
        deleteButton(() => call('accounts:forget', a.id).then(load, fail)))))), fail);
  load();
  return [
    group('Hands-off', row('Sign in, sign up and fill forms without asking', switchButton(s.handsOff, () => set({ handsOff: !s.handsOff })), 'Banks, mail, paying and sites set to Ask still ask'),
      s.handsOff ? row('Find sign-in codes in your Gmail', switchButton(s.mailCodes, () => set({ mailCodes: !s.mailCodes })), 'Otherwise you type them') : null,
      s.handsOff ? row('Google account', seg('googleForAgents', [['mine', 'Mine'], ['own', 'Their own']])) : null, google, s.handsOff ? fields : null),
    s.handsOff ? group('Agents with hands-off', who) : null,
    group('Accounts agents made', made),
  ];
}

function agents(s) {
  const a = state.agents;
  const b = state.bridge;
  const envFlags = Object.entries(b.env).map(([k, v]) => `-e ${k}=${v} `).join('');
  const stdio = `claude mcp add keiroid ${envFlags}-- "${b.command}" ${b.args.map((x) => `"${x}"`).join(' ')}`;
  // One command from a terminal, without any agent app.
  const terminal = `& "${b.command}" ${b.args.map((x) => `"${x}" `).join('')}open https://example.com`;
  const server = Object.keys(b.env).length ? { command: b.command, args: b.args, env: b.env } : { command: b.command, args: b.args };
  const json = JSON.stringify({ mcpServers: { keiroid: server } }, null, 2);
  return [
    group('Control', h('div', { class: 'pad' }, controlCards(s, pickControl)),
      a.enabled && a.connected.length ? row(h('div', { class: 'label' }, a.paused ? 'Paused' : 'Connected', h('div', { class: 'sub' }, a.connected.join(', '))),
        button(a.paused ? 'Resume' : 'Stop', () => call('agents:pause', !a.paused), a.paused ? 'primary' : 'danger')) : null,
      a.enabled && !a.connected.length && a.paused ? row('Paused', button('Resume', () => call('agents:pause', false), 'primary')) : null),
    a.enabled ? group('', row('When an agent starts Keiroid', seg('agentLaunch', [['show', 'Show window'], ['tray', 'Stay in tray']])), row(h('div', { class: 'label' }, 'Tools agents see', h('div', { class: 'sub' }, 'Fewer tools cost less on every call. Agents ask for the rest')), seg('agentTools', [['core', 'Everyday'], ['all', 'All']])), toggle('closeAgentTabs', 'Close agent tabs when they are done'),
      row('No stops for agents', switchButton(s.agentLiberal, () => set({ agentLiberal: !s.agentLiberal })), s.agentLiberal ? 'Only uploads, paying and the switches below ask. Passwords and your blocked sites still hold' : 'Agents ask before acting on your tabs and before uploads'),
      row('Ask before sending, posting or deleting', switchButton(s.askFinal, () => set({ askFinal: !s.askFinal }))),
      row('Ask before taking your data to a new site', switchButton(s.askNewSites, () => set({ askNewSites: !s.askNewSites })), 'After an agent reads your own pages'),
      row('Let agents download files', switchButton(s.agentDownloads, () => set({ agentDownloads: !s.agentDownloads })), 'Each site asks once. Never programs'),
      row('Answer in the agent’s chat too', switchButton(s.chatAnswers, () => set({ chatAnswers: !s.chatAnswers })), 'Only for agents you trust: their app passes on your answer. Paying stays here')) : null,
    ...(a.enabled ? handsOff(s) : []),
    a.enabled ? sites(s) : null,
    a.enabled ? signIns(s) : null,
    a.enabled ? group('Connect apps', connectApps()) : null,
    a.enabled ? group('', h('details', { class: 'app manual' },
      h('summary', { class: 'row' }, h('div', { class: 'label' }, 'Manual setup'), h('span', { class: 'chev', icon: 'down' })),
      h('div', { class: 'pad stack' },
        copyBlock(stdio, stdio, () => toast('Copied')),
        copyBlock(json, json, () => toast('Copied')),
        copyBlock(terminal, terminal, () => toast('Copied')),
        copyBlock(a.url, a.url, () => toast('Copied')),
        copyBlock(`Authorization: Bearer ${a.token}`, 'Authorization: Bearer ••••••••', () => toast('Copied'))))) : null,
  ];
}

function ai(s) {
  const kb = h('select', { onchange: (e) => set({ lakeKb: e.target.value }) }, h('option', { value: s.lakeKb }, s.lakeKb || 'Pick a collection'));
  const loadCollections = () => call('lake:collections').then((list) =>
    kb.replaceChildren(h('option', { value: '' }, 'Pick a collection'), ...list.map((c) => h('option', { value: c.id, selected: c.id === s.lakeKb }, c.name))), fail);
  return [
    group('KeiroLabs', secret('keiroKey', 'API key'), row('Keys and billing', button('Open', () => call('open-url', PLATFORM)))),
    group('Ask',
      row('Provider', select('aiProvider', [['anthropic', 'Claude (Anthropic)'], ['openai', 'OpenAI-compatible']])),
      row('Model', text('aiModel')),
      ...(s.aiProvider === 'anthropic' ? [secret('anthropicKey', 'Anthropic API key')] : [row('Base URL', text('aiBaseUrl')), secret('openaiKey', 'API key')])),
    group('KeiroLake',
      row('Address', text('lakeUrl')),
      secret('lakeKey', 'API key'),
      row('Collection', h('div', { class: 'inline' }, kb, button('Load', loadCollections)))),
  ];
}

function data() {
  const imports = h('div', { class: 'inline' });
  call('import:sources').then((list) => imports.replaceChildren(...(list.length ? list.map((src) => h('button', { class: 'btn', onclick: (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    call('import:run', src.id).then(toast, fail).finally(() => (b.disabled = false));
  } }, src.name)) : [h('span', { class: 'muted' }, 'No other browsers found')])));
  const clear = button('Clear history', () => {
    if (clear.dataset.sure) return call('history:clear').then(() => { toast('History cleared'); clear.textContent = 'Clear history'; delete clear.dataset.sure; });
    clear.dataset.sure = '1';
    clear.textContent = 'Clear all history?';
  }, 'danger');
  const wipe = button('Delete', () => {
    if (wipe.dataset.sure) {
      wipe.disabled = true;
      call('data:wipe').catch((error) => { wipe.disabled = false; fail(error); });
      return;
    }
    wipe.dataset.sure = '1';
    wipe.textContent = 'Click again to confirm';
    setTimeout(() => { delete wipe.dataset.sure; wipe.textContent = 'Delete'; }, 5000);
  }, 'danger');
  const profiles = h('div', {});
  call('profiles:list').then(({ current: here, all }) => profiles.replaceChildren(...all.map((name) =>
    row(name, name === here ? badge('This window') : button('Open', () => call('profiles:open', name).catch(fail))))));
  let newName = '';
  return [
    group('Browsing', row('History', button('Open', () => call('command', 'history'))),
      row('Bookmarks', button('Open', () => call('command', 'bookmarks'))), row('Clear browsing history', clear)),
    group('Import', row('From', imports)),
    group('Profiles', profiles, row(h('input', { class: 'text', placeholder: 'New profile name', maxlength: 32, oninput: (e) => (newName = e.target.value) }),
      button('Create', () => call('profiles:open', newName).catch(fail), 'primary'))),
    group('Everything', row('Delete all my data', wipe)),
  ];
}

function advanced(s) {
  return [
    group('Automation',
      row('Agent server port', text('agentPort', { type: 'number', min: 1024, max: 65535 })),
      row('DevTools protocol port', text('cdpPort', { type: 'number', min: 0, max: 65535 }), '0 is off. Applies after restart')),
    group('Setup', row('Run setup again', button('Start', () => (location.hash = 'setup')))),
  ];
}

function about() {
  return [
    h('div', { class: 'hero' }, h('img', { src: 'assets/logo.svg', alt: '' }), h('div', {}, h('div', { class: 'title' }, 'Keiroid'), h('div', { class: 'muted by' }, `Version ${state.version} · by `, maker()))),
    h('div', { class: 'story' },
      h('p', {}, 'Built by the KeiroLabs team so you, your agents and your coding tools get full access and full control of a real browser. No account, no lock-in.'),
      h('p', { class: 'love' }, h('span', { icon: 'heart' }), 'Purely for the love of the game.')),
    h('div', { class: 'ad' },
      h('div', {},
        h('div', { class: 'ad-tag' }, 'The one ad in this browser'),
        h('div', { class: 'ad-text' }, 'KeiroLabs makes search for AI agents. Your agents would like you to know it’s very good.')),
      button('Visit KeiroLabs', () => call('open-url', KEIROLABS), 'primary')),
    group('',
      row('Source code', button('GitHub', () => call('open-url', REPO))),
      row('Report a problem', button('Issues', () => call('open-url', `${REPO}/issues`))),
      row('Licence', h('span', { class: 'muted' }, 'Apache-2.0'))),
  ];
}

const spaces = () => spacesSection({ state, group, row, button, select, set, deleteButton, switchButton, toast, fail });
const boosts = () => boostsSection({ state, group, row, button, set, deleteButton, switchButton, toast });
const flows = () => flowsSection({ state, group, row, button, badge, deleteButton, toast, fail });
const VIEWS = { general, appearance, home, search, privacy, passwords, accounts, agents, flows, ai, data, advanced, about, spaces, boosts };

// ---------- motion ----------
const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** Ease new content in: up for a new section, sideways (dx) for a setup step. */
function enter(el, dx = 0) {
  if (!el || calm.matches) return;
  el.animate([{ opacity: 0, transform: dx ? `translateX(${dx}px)` : 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
    { duration: 280, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
}

// ---------- first-run setup ----------
const setup = { step: 0 };
const STEPS = ['welcome', 'import', 'search', 'privacy', 'look', 'agents', 'done'];

function setupView() {
  const s = state.settings;
  const step = STEPS[setup.step];
  const go = (d) => {
    setup.step = Math.min(Math.max(setup.step + d, 0), STEPS.length - 1);
    render(true);
    enter(document.querySelector('.stage'), d * 24);
  };
  const finish = () => call('setup:done');
  const body = {
    welcome: () => [h('img', { class: 'logo', src: 'assets/logo.svg', alt: '' }), h('h1', {}, 'Keiroid'), h('p', { class: 'muted' }, 'by KeiroLabs · for the love of the game')],
    import: () => {
      const list = h('div', { class: 'inline center' });
      call('import:sources').then((sources) => list.replaceChildren(...(sources.length ? sources.map((src) => h('button', { class: 'btn', onclick: (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        call('import:run', src.id).then((m) => { toast(m); b.replaceChildren(h('span', { class: 'glyph', icon: 'check' }), src.name); }, (err) => { b.disabled = false; fail(err); });
      } }, src.name)) : [h('span', { class: 'muted' }, 'No other browsers found')])));
      return [h('h1', {}, 'Bring your bookmarks and history'), list];
    },
    search: () => [h('h1', {}, 'Pick a search engine'), engineCards(s, [...KEIRO_IDS, ...POPULAR_IDS]),
      isKeiro(s.searchEngine) && !state.secrets.keiroKey
        ? h('div', { class: 'card' }, secret('keiroKey', 'KeiroLabs API key')) : null,
      state.secrets.keiroKey ? null : keiroAd()],
    privacy: () => [h('h1', {}, 'Privacy'),
      h('div', { class: 'levels two' },
        ...[['standard', 'shield', 'Standard', 'Ads and trackers blocked'], ['strict', 'lock', 'Strict', 'Also fingerprinting and more lists']].map(([id, icon, title, sub]) =>
          h('button', { class: `level${s.shieldsLevel === id ? ' on' : ''}`, onclick: () => set(id === 'strict' ? { shieldsLevel: id, blockFingerprinting: true } : { shieldsLevel: id }) },
            h('span', { class: 'glyph', icon }), h('span', { class: 'name' }, title), h('span', { class: 'sub' }, sub)))),
      h('div', { class: 'card' }, toggle('blockThirdPartyCookies', 'Block third-party cookies'), toggle('stripParams', 'Remove tracking from links'), toggle('savePasswords', 'Offer to save passwords'))],
    look: () => [h('h1', {}, 'Make it yours'),
      h('div', { class: 'inline center' }, seg('theme', MODES)),
      h('div', { class: 'backgrounds' }, ...BACKGROUNDS.filter((b) => b.id !== 'image').map(({ id, name }) =>
        h('button', { class: `bgopt bg-${id}${s.background === id ? ' on' : ''}`, onclick: () => set({ background: id }) }, Object.hasOwn(CANVAS, id) ? bgPreview(id) : h('span', { class: 'preview' }), name)))],
    agents: () => [h('h1', {}, 'AI agents'), controlCards(s, pickControl), s.agentsEnabled ? h('div', { class: 'card' }, connectApps()) : null],
    done: () => [h('span', { class: 'done glyph', icon: 'check' }), h('h1', {}, 'All set'), h('div', { class: 'card' }, defaultBrowserRow())],
  }[step]();
  return h('div', { class: 'setup' },
    h('div', { class: `stage step-${step}` }, ...body),
    h('footer', {},
      h('div', { class: 'dots' }, ...STEPS.map((_, i) => h('span', { class: i === setup.step ? 'on' : i < setup.step ? 'past' : '' }))),
      h('div', { class: 'inline' },
        setup.step === 0 ? button('Skip', finish) : button('Back', () => go(-1)),
        step === 'done' ? button('Start browsing', finish, 'primary') : button(setup.step === 0 ? 'Set up' : 'Continue', () => go(1), 'primary'))));
}

// ---------- render ----------
let appliedVars = new Set();
function applyTheme(theme) {
  const root = document.documentElement;
  for (const key of appliedVars) if (!(key in theme.vars)) root.style.removeProperty(`--${key}`);
  // Settings is zoomed by the text size, so it ignores --fs (the browser chrome's own size).
  for (const [key, value] of Object.entries(theme.vars)) if (key !== 'fs') root.style.setProperty(`--${key}`, value);
  appliedVars = new Set(Object.keys(theme.vars));
  root.style.colorScheme = theme.scheme;
}

/** Only what Settings shows: tab and page changes don't rebuild (and refetch) the open section. */
const renderKey = () => JSON.stringify([current, setup.step, state.settings, state.secrets, state.theme, state.version, state.update, state.updating,
  state.agents.enabled, state.agents.paused, state.agents.connected, state.agents.url, current === 'flows' ? state.flows : 0]);

function render(force = false) {
  if (!state) return;
  applyTheme(state.theme);
  const key = renderKey();
  if (!force && key === lastKey) return;
  // Never rebuild under someone typing.
  if (!force && document.activeElement?.matches('input, textarea, select') && current !== 'setup') return;
  lastKey = key;
  stopLive();
  if (current === 'setup') {
    document.title = 'Welcome to Keiroid';
    $('app').replaceChildren(setupView());
    return;
  }
  document.title = 'Settings';
  const [, title] = SECTIONS.find(([id]) => id === current) ?? SECTIONS[0];
  $('app').replaceChildren(
    h('aside', {},
      h('div', { class: 'brand' }, h('img', { src: 'assets/logo.svg', alt: '' }), 'Settings'),
      h('nav', {}, ...SECTIONS.map(([id, label, icon]) => h('a', { href: `#${id}`, title: label, class: id === current ? 'on' : '' }, h('span', { class: 'glyph', icon }), label)))),
    h('main', {}, h('div', { class: 'content' }, h('h1', {}, title), ...VIEWS[current](state.settings))),
  );
}

function route() {
  const name = location.hash.slice(1);
  current = name === 'setup' || VIEWS[name] ? name : 'general';
  if (current === 'setup') setup.step = 0;
  render(true);
  document.querySelector('main')?.scrollTo(0, 0);
  enter(document.querySelector('.content, .stage'));
}

window.addEventListener('hashchange', route);
window.keiroid.on('state', (next) => {
  const first = !state;
  state = next;
  if (first) route();
  else render();
});
window.keiroid.on('toast', toast);
undoKey();
window.keiroid.on('open-section', (name) => (location.hash = name));

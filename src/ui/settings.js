// Settings, opened as a tab (keiro://settings): a sidebar of sections, and first-run setup at #setup. Renders whatever state main sends.
// @ts-nocheck: runs in the sandboxed renderer with window.keiro from preload.cjs.
import { BACKGROUNDS } from '../shared/backgrounds.js';
import { copyBlock, switchButton } from './controls.js';
import { $, call, cleanError, h } from './dom.js';
import { PRIVATE_IDS, allEngines, engineById } from '../shared/engines.js';
import { ACCENTS, THEMES } from '../shared/themes.js';

const REPO = 'https://github.com/KumarRoushan9234/keirol-br';
const KEIROLABS = 'https://keirolabs.cloud';
const KEIRO_KEYS = `${KEIROLABS}/dashboard/keys`;
const isKeiro = (id) => id === 'keiro' || id === 'keiro-deep';
/** Make an engine the default. Keiro needs a KeiroLabs key, so without one it also opens KeiroLabs to get it. */
const pickEngine = (id) => set({ searchEngine: id }).then(() => { if (isKeiro(id) && !state.secrets.keiroKey) call('open-url', KEIRO_KEYS); });
const SECTIONS = [
  ['general', 'General', 'sliders'],
  ['appearance', 'Appearance', 'palette'],
  ['search', 'Search', 'search'],
  ['privacy', 'Privacy', 'shield'],
  ['passwords', 'Passwords', 'key'],
  ['accounts', 'Accounts', 'user'],
  ['agents', 'Agents & MCP', 'agent'],
  ['ai', 'AI', 'ask'],
  ['data', 'Your data', 'database'],
  ['advanced', 'Advanced', 'terminal'],
  ['about', 'About', 'info'],
];
const TOOLBAR_LABELS = { stats: 'Memory and CPU', shields: 'Shields', agents: 'Agents', ask: 'Ask' };

let state = null;
let current = '';
let lastKey = '';
const toast = (body, kind = 'success') => call('notify', { body, kind });
const fail = (error) => toast(cleanError(error), 'error');
const set = (changes) => call('settings:set', changes).catch(fail);

// ---------- building blocks ----------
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
const badge = (label, kind = '') => h('span', { class: `badge ${kind}`.trim() }, label);
const privacyBadge = (engine) => (engine.privacy === 'zdr' ? badge('No logs', 'good') : engine.privacy === 'private' ? badge('Private') : null);

// ---------- sections ----------
function general(s) {
  return [
    group('Startup', row('On startup', seg('startup', [['restore', 'Last session'], ['newtab', 'New tab']]))),
    group('Tabs', row('Sleep background tabs', select('sleepAfterMin', [[5, 'After 5 minutes'], [10, 'After 10 minutes'], [30, 'After 30 minutes'], [60, 'After 1 hour'], [0, 'Never']])),
      toggle('memorySaver', 'Memory saver')),
    group('Downloads', toggle('askWhereToSave', 'Ask where to save each file')),
    group('Window', toggle('keepRunning', 'Keep running in the tray when closed')),
    group('Notifications', row('System notifications', seg('systemNotifications', [['all', 'All'], ['important', 'Important'], ['off', 'Off']]))),
    group('Updates', toggle('autoUpdate', 'Update automatically'),
      state.update ? row('A new version is ready', button('Restart', () => call('update:install'), 'primary')) : null),
  ];
}

function swatch(id) {
  const t = id === 'system' ? null : THEMES[id];
  const parts = t ? [t.bg, t.surface, t.accent] : [THEMES['keiro-dark'].bg, THEMES['keiro-light'].bg, THEMES['keiro-light'].accent];
  return h('div', { class: 'swatch' }, ...parts.map((c) => h('span', { style: `background:${c}` })));
}

function appearance(s) {
  const glassy = state.platform === 'win32' || state.platform === 'darwin';
  const toolbar = new Set(s.toolbar);
  return [
    group('Theme', h('div', { class: 'pad' },
      h('div', { class: 'themes' }, ...['system', ...Object.keys(THEMES)].map((id) =>
        h('button', { class: `theme${s.theme === id ? ' on' : ''}`, onclick: () => set({ theme: id }) }, swatch(id), id === 'system' ? 'System' : THEMES[id].name))))),
    group('', s.theme === 'contrast' ? null : row('Accent', h('div', { class: 'accents' }, ...ACCENTS.map((c) =>
      h('button', { class: `accent${c ? '' : ' auto'}${s.accent === c ? ' on' : ''}`, title: c || 'Theme colour', onclick: () => set({ accent: c }) }, h('span', c ? { style: `background:${c}` } : {}))))),
    glassy ? row('Transparency', seg('transparency', [['off', 'Off'], ['subtle', 'Subtle'], ['full', 'Full']])) : null,
    row('Density', seg('density', [['comfortable', 'Comfortable'], ['compact', 'Compact']]))),
    group('Toolbar', ...Object.entries(TOOLBAR_LABELS).map(([id, label]) => row(label, switchButton(toolbar.has(id), () => {
      const next = new Set(toolbar);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      set({ toolbar: [...next] });
    })))),
    group('New tab background', h('div', { class: 'pad' }, h('div', { class: 'backgrounds' }, ...BACKGROUNDS.map(({ id, name }) =>
      h('button', { class: `bgopt bg-${id}${s.background === id ? ' on' : ''}`, onclick: () => (id === 'image' ? call('background:pick').catch(fail) : set({ background: id })) },
        h('span', { class: 'preview' }), name))))),
  ];
}

/** Engine cards: the private engines, Keiro first. Picking one makes it the default. */
function engineCards(s, ids, onPick = (id) => set({ searchEngine: id })) {
  return h('div', { class: 'engines' }, ...ids.map((id) => engineById(id, s.customEngines)).filter(Boolean).map((engine) =>
    h('button', { class: `engine${s.searchEngine === engine.id ? ' on' : ''}`, onclick: () => onPick(engine.id) },
      h('span', { class: 'name' }, engine.name, engine.id === 'keiro' ? badge('Recommended', 'pick') : null),
      h('span', { class: 'meta' }, privacyBadge(engine), h('span', { class: 'kw' }, engine.keyword)))));
}

function search(s) {
  const engines = allEngines(s.customEngines);
  const groups = [...new Set(engines.map((e) => e.group ?? 'Yours'))];
  const add = { name: '', keyword: '', url: '' };
  const field = (label, key, placeholder) => h('input', { class: 'text', placeholder, 'aria-label': label, oninput: (e) => (add[key] = e.target.value) });
  const save = async (customEngines) => {
    const before = s.customEngines.length;
    await set({ customEngines });
    if (customEngines.length > before && state.settings.customEngines.length === before) toast('Check the keyword and the https URL with %s', 'error');
  };
  const keiroNeedsKey = (s.searchEngine === 'keiro' || s.searchEngine === 'keiro-deep') && !state.secrets.keiroKey;
  return [
    group('Private search', h('div', { class: 'pad' }, engineCards(s, PRIVATE_IDS, pickEngine)),
      keiroNeedsKey ? secret('keiroKey', 'KeiroLabs API key') : null),
    group('Default engine', row('All engines', h('select', { onchange: (e) => pickEngine(e.target.value) },
      ...groups.map((g) => h('optgroup', { label: g }, ...engines.filter((e) => (e.group ?? 'Yours') === g).map((e) =>
        h('option', { value: e.id, selected: e.id === s.searchEngine }, `${e.name}${e.privacy === 'zdr' ? '  · no logs' : ''}`))))))),
    group('Your engines',
      ...s.customEngines.map((e) => row(h('span', {}, e.name, h('span', { class: 'muted' }, `  ${e.keyword}`)), button('Remove', () => save(s.customEngines.filter((x) => x.keyword !== e.keyword))))),
      h('div', { class: 'pad form' }, field('Name', 'name', 'Name'), field('Keyword', 'keyword', 'Keyword'), field('URL', 'url', 'https://example.com/search?q=%s'),
        button('Add', () => save([...s.customEngines, { ...add }]), 'primary'))),
  ];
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
    s.shieldsOff.length ? group('Shields off for', ...s.shieldsOff.map((host) => row(host, button('Turn on', () => set({ shieldsOff: s.shieldsOff.filter((x) => x !== host) }))))) : null,
  ];
}

function passwords(s) {
  const list = h('div', {});
  const never = h('div', {});
  let filter = '';
  let all = [];
  const draw = () => list.replaceChildren(...all.filter((l) => `${l.origin} ${l.username}`.toLowerCase().includes(filter)).map((l) =>
    row(h('span', { class: 'login' }, l.origin.replace(/^https?:\/\/(www\.)?/, ''), h('span', { class: 'sub' }, l.username || '(no username)')),
      h('span', { class: 'actions' },
        h('button', { class: 'icon', icon: 'copy', title: 'Copy password', onclick: () => call('logins:copy', l.id).then(() => toast('Copied. Clears in 30 seconds'), fail) }),
        h('button', { class: 'icon', icon: 'trash', title: 'Delete', onclick: (e) => {
          const b = e.currentTarget;
          if (!b.dataset.sure) { b.dataset.sure = '1'; b.classList.add('danger'); b.title = 'Click again to delete'; return; }
          call('logins:remove', l.id).then(load, fail);
        } })))));
  const load = () => call('logins:list').then((r) => {
    all = r.logins;
    draw();
    never.replaceChildren(...r.never.map((origin) => row(origin.replace(/^https?:\/\//, ''), button('Allow', () => call('logins:allow', origin).then(load)))));
  });
  load();
  return [
    group('', toggle('savePasswords', 'Offer to save passwords'),
      row('Import from a CSV file', button('Import', () => call('logins:import').then((m) => m && (toast(m), load()), fail)))),
    group('Saved', h('div', { class: 'pad' }, h('input', { class: 'text', type: 'search', placeholder: 'Search', oninput: (e) => { filter = e.target.value.toLowerCase(); draw(); } })), list),
    group('Never saved for', never),
  ];
}

function accounts(s) {
  const google = row('Google', h('span', { class: 'muted' }, '…'));
  const ways = h('div', { class: 'pad ways' });
  Promise.all([call('accounts:google'), call('accounts:google-browsers')]).then(([{ signedIn }, browsers]) => {
    google.replaceChildren(h('div', { class: 'label' }, 'Google', h('div', { class: 'sub' }, signedIn ? 'Signed in' : 'Not signed in')),
      signedIn ? button('Sign out', () => call('accounts:google-sign-out')) : button('Sign in', () => call('accounts:google-sign-in'), 'primary'));
    ways.replaceChildren(...(signedIn ? [] : browsers.map((b) => button(`Sign in with ${b.name}`, (e) => {
      e.currentTarget.disabled = true;
      call('accounts:google-sign-in-with', b.id).then(() => render(true), fail).finally(() => (e.currentTarget.disabled = false));
    }))));
    ways.hidden = signedIn || !browsers.length;
  });
  return [group('Accounts', google, ways, toggle('googleSignIn', 'Google sign-in compatibility'))];
}

function connectApps() {
  const list = h('div', {});
  const draw = (apps) => {
    list.replaceChildren(...apps.filter((x) => x.installed || x.connected).map((x) =>
      h('details', { class: 'app' },
        h('summary', { class: 'row' }, h('div', { class: 'label' }, x.name, x.file ? h('div', { class: 'sub path' }, x.file) : null),
          x.connected ? badge('Connected', 'good') : h('button', { class: 'btn primary', onclick: (e) => {
            e.preventDefault();
            call('connect:write', x.id).then((message) => { toast(message); load(); }, fail);
          } }, 'Connect')),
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
    card('full', 'zap', 'Full control', 'Every tab, window and setting'),
    card('auto', 'infinity', 'Autonomous', 'Keeps going with the window closed'));
}
const pickControl = (id) => set(id === 'off' ? { agentsEnabled: false } : { agentsEnabled: true, agentControl: id, askBeforeActing: id === 'ask' });

function agents(s) {
  const a = state.agents;
  const b = state.bridge;
  const envFlags = Object.entries(b.env).map(([k, v]) => `-e ${k}=${v} `).join('');
  const stdio = `claude mcp add keiro ${envFlags}-- "${b.command}" ${b.args.map((x) => `"${x}"`).join(' ')}`;
  const server = Object.keys(b.env).length ? { command: b.command, args: b.args, env: b.env } : { command: b.command, args: b.args };
  const json = JSON.stringify({ mcpServers: { keiro: server } }, null, 2);
  return [
    group('Control', h('div', { class: 'pad' }, controlCards(s, pickControl)),
      a.enabled && a.connected.length ? row(h('div', { class: 'label' }, a.paused ? 'Paused' : 'Connected', h('div', { class: 'sub' }, a.connected.join(', '))),
        button(a.paused ? 'Resume' : 'Stop', () => call('agents:pause', !a.paused), a.paused ? 'primary' : 'danger')) : null,
      a.enabled && !a.connected.length && a.paused ? row('Paused', button('Resume', () => call('agents:pause', false), 'primary')) : null),
    a.enabled ? group('Connect apps', connectApps()) : null,
    a.enabled ? group('', h('details', { class: 'app manual' },
      h('summary', { class: 'row' }, h('div', { class: 'label' }, 'Manual setup'), h('span', { class: 'chev', icon: 'down' })),
      h('div', { class: 'pad stack' },
        copyBlock(stdio, stdio, () => toast('Copied')),
        copyBlock(json, json, () => toast('Copied')),
        copyBlock(a.url, a.url, () => toast('Copied')),
        copyBlock(`Authorization: Bearer ${a.token}`, 'Authorization: Bearer ••••••••', () => toast('Copied'))))) : null,
  ];
}

function ai(s) {
  const kb = h('select', { onchange: (e) => set({ lakeKb: e.target.value }) }, h('option', { value: s.lakeKb }, s.lakeKb || 'Pick a collection'));
  const loadCollections = () => call('lake:collections').then((list) =>
    kb.replaceChildren(h('option', { value: '' }, 'Pick a collection'), ...list.map((c) => h('option', { value: c.id, selected: c.id === s.lakeKb }, c.name))), fail);
  return [
    group('KeiroLabs', secret('keiroKey', 'API key'), row('Get a key', button('Open', () => call('open-url', KEIRO_KEYS)))),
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
    h('div', { class: 'hero' }, h('img', { src: 'assets/logo.svg', alt: '' }), h('div', {}, h('div', { class: 'title' }, 'Keiro'), h('div', { class: 'muted' }, `Version ${state.version} · by KeiroLabs`))),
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

const VIEWS = { general, appearance, search, privacy, passwords, accounts, agents, ai, data, advanced, about };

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
    welcome: () => [h('img', { class: 'logo', src: 'assets/logo.svg', alt: '' }), h('h1', {}, 'Keiro'), h('p', { class: 'muted' }, 'by KeiroLabs · for the love of the game')],
    import: () => {
      const list = h('div', { class: 'inline center' });
      call('import:sources').then((sources) => list.replaceChildren(...(sources.length ? sources.map((src) => h('button', { class: 'btn', onclick: (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        call('import:run', src.id).then((m) => { toast(m); b.replaceChildren(h('span', { class: 'glyph', icon: 'check' }), src.name); }, (err) => { b.disabled = false; fail(err); });
      } }, src.name)) : [h('span', { class: 'muted' }, 'No other browsers found')])));
      return [h('h1', {}, 'Bring your bookmarks and history'), list];
    },
    search: () => [h('h1', {}, 'Pick a search engine'), engineCards(s, PRIVATE_IDS),
      (s.searchEngine === 'keiro' || s.searchEngine === 'keiro-deep') && !state.secrets.keiroKey
        ? h('div', { class: 'card' }, secret('keiroKey', 'KeiroLabs API key'), row('No key yet', button('Get one', () => call('open-url', KEIRO_KEYS)))) : null],
    privacy: () => [h('h1', {}, 'Privacy'),
      h('div', { class: 'levels two' },
        ...[['standard', 'shield', 'Standard', 'Ads and trackers blocked'], ['strict', 'lock', 'Strict', 'Also fingerprinting and more lists']].map(([id, icon, title, sub]) =>
          h('button', { class: `level${s.shieldsLevel === id ? ' on' : ''}`, onclick: () => set(id === 'strict' ? { shieldsLevel: id, blockFingerprinting: true } : { shieldsLevel: id }) },
            h('span', { class: 'glyph', icon }), h('span', { class: 'name' }, title), h('span', { class: 'sub' }, sub)))),
      h('div', { class: 'card' }, toggle('blockThirdPartyCookies', 'Block third-party cookies'), toggle('stripParams', 'Remove tracking from links'), toggle('savePasswords', 'Offer to save passwords'))],
    look: () => [h('h1', {}, 'Make it yours'),
      h('div', { class: 'themes' }, ...['system', ...Object.keys(THEMES)].map((id) =>
        h('button', { class: `theme${s.theme === id ? ' on' : ''}`, onclick: () => set({ theme: id }) }, swatch(id), id === 'system' ? 'System' : THEMES[id].name))),
      h('div', { class: 'backgrounds' }, ...BACKGROUNDS.filter((b) => b.id !== 'image').map(({ id, name }) =>
        h('button', { class: `bgopt bg-${id}${s.background === id ? ' on' : ''}`, onclick: () => set({ background: id }) }, h('span', { class: 'preview' }), name)))],
    agents: () => [h('h1', {}, 'AI agents'), controlCards(s, pickControl), s.agentsEnabled ? h('div', { class: 'card' }, connectApps()) : null],
    done: () => [h('span', { class: 'done glyph', icon: 'check' }), h('h1', {}, 'All set')],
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
function applyTheme(theme) {
  const root = document.documentElement;
  for (const [key, value] of Object.entries(theme.vars)) root.style.setProperty(`--${key}`, value);
  root.style.colorScheme = theme.scheme;
  root.dataset.density = state.settings.density;
}

/** Only what Settings shows: tab and page changes don't rebuild (and refetch) the open section. */
const renderKey = () => JSON.stringify([current, setup.step, state.settings, state.secrets, state.theme, state.version, state.update,
  state.agents.enabled, state.agents.paused, state.agents.connected, state.agents.url]);

function render(force = false) {
  if (!state) return;
  applyTheme(state.theme);
  const key = renderKey();
  if (!force && key === lastKey) return;
  // Never rebuild under someone typing.
  if (!force && document.activeElement?.matches('input, textarea, select') && current !== 'setup') return;
  lastKey = key;
  if (current === 'setup') {
    document.title = 'Welcome to Keiro';
    $('app').replaceChildren(setupView());
    return;
  }
  document.title = 'Settings';
  const [, title] = SECTIONS.find(([id]) => id === current) ?? SECTIONS[0];
  $('app').replaceChildren(
    h('aside', {},
      h('div', { class: 'brand' }, h('img', { src: 'assets/logo.svg', alt: '' }), 'Settings'),
      h('nav', {}, ...SECTIONS.map(([id, label, icon]) => h('a', { href: `#${id}`, class: id === current ? 'on' : '' }, h('span', { class: 'glyph', icon }), label)))),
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
window.keiro.on('state', (next) => {
  const first = !state;
  state = next;
  if (first) route();
  else render();
});
window.keiro.on('toast', toast);
window.keiro.on('open-section', (name) => (location.hash = name));

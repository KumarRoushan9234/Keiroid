// The browser UI: tab strip, toolbar, agent bar and side panel. It renders whatever state main sends.
// @ts-nocheck: runs in the sandboxed renderer with window.keiro from preload.cjs.
import { allEngines, engineByKeyword } from '../shared/engines.js';
import { $, call, h, svg } from './dom.js';
import { initFind } from './find.js';
import { initPalette } from './palette.js';
import { downloadsPanel } from './downloads.js';

import { switchButton } from './controls.js';
import { formatMemory } from '../shared/stats.js';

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
$('ask-btn').innerHTML = svg('ask');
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
$('new-tab').onclick = () => call('tab:new').then(focusAddress);
$('back').onclick = () => call('nav:back');
$('forward').onclick = () => call('nav:forward');
$('reload').onclick = () => call('nav:reload');
for (const button of document.querySelectorAll('[data-panel]')) {
  button.onclick = () => call('panel', state?.panel === button.dataset.panel ? '' : button.dataset.panel);
}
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
  if (!suggest.open) return;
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
window.keiro.on('focus-address', focusAddress);

// The web page sits over #content; tell main where that is whenever layout changes.
new ResizeObserver(() => {
  const r = $('content').getBoundingClientRect();
  call('layout', { x: r.left, y: r.top, width: r.width, height: r.height });
}).observe($('content'));

const activeTab = () => state?.tabs.find((t) => t.id === state.activeId);

// ---------- render ----------
function applyTheme(theme) {
  const root = document.documentElement;
  for (const [key, value] of Object.entries(theme.vars)) root.style.setProperty(`--${key}`, value);
  root.style.colorScheme = theme.scheme;
  root.dataset.glass = theme.glass;
  root.dataset.density = state.settings.density;
  root.dataset.frame = state.framed ? 'window' : '';
}

function render() {
  document.body.classList.toggle('mac', state.platform === 'darwin');
  applyTheme(state.theme);
  renderTabs();
  renderNav();
  renderAgentBar();
  renderLoginBar();
  renderPanel();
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
  return h('span', { class: t.pinned ? 'letter' : 'letter auto' }, (t.title.trim()[0] ?? '•').toUpperCase());
}

// Agent tabs stay out of the strip (they live in the Agents panel); while you view one, a chip leads back.
function renderTabs() {
  const user = state.tabs.filter((t) => t.owner === 'user');
  const active = activeTab();
  if (active?.owner === 'user') lastUserTab = active.id;
  const pinnedFirst = [...user.filter((t) => t.pinned), ...user.filter((t) => !t.pinned)];
  const fresh = (t) => seenTabs !== null && !seenTabs.has(t.id);
  seenTabs = new Set(user.map((t) => t.id));
  const viewing = active?.owner === 'agent'
    ? h('div', { class: 'tab active agent viewing', title: `${active.agent}: ${active.title}` },
        tabIcon(active),
        h('span', { class: 'title' }, active.title),
        h('button', { class: 'back', title: 'Back to your tab', onmousedown: (e) => e.stopPropagation(), onclick: () => backToYourTab() }, 'Back'))
    : null;
  $('tabs').replaceChildren(
    ...pinnedFirst.map((t) =>
      h('div', {
        class: `tab${fresh(t) ? ' new' : ''}${t.id === state.activeId ? ' active' : ''}${t.sleeping ? ' sleeping' : ''}${t.pinned ? ' pinned' : ''}${t.private ? ' private' : ''}`,
        title: t.private ? `${t.title} (private)` : t.title,
        onmousedown: (e) => { if (e.button === 0) call('tab:activate', t.id); },
        onauxclick: (e) => { if (e.button === 1) call('tab:close', t.id); },
        oncontextmenu: (e) => { e.preventDefault(); call('tab:menu', t.id, { x: e.clientX, y: e.clientY }); },
      },
      tabIcon(t),
      t.pinned ? null : h('span', { class: 'title' }, t.title),
      t.audible || t.muted ? h('button', { class: `audio${t.muted ? ' off' : ''}`, icon: t.muted ? 'muted' : 'speaker', title: t.muted ? 'Unmute' : 'Mute', onmousedown: (e) => e.stopPropagation(), onclick: () => call('tab:mute', t.id) }) : null,
      t.pinned ? null : h('button', { class: 'close', icon: 'x', title: 'Close (Ctrl+W)', onmousedown: (e) => e.stopPropagation(), onclick: () => call('tab:close', t.id) })),
    ),
    ...(viewing ? [viewing] : []),
  );
  $('tabs').querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function backToYourTab() {
  const target = state.tabs.find((t) => t.id === lastUserTab) ?? state.tabs.find((t) => t.owner === 'user');
  if (target) call('tab:activate', target.id);
}

function renderNav() {
  const tab = activeTab();
  $('back').disabled = !tab?.canGoBack;
  $('forward').disabled = !tab?.canGoForward;
  $('reload').innerHTML = svg(tab?.loading ? 'stop' : 'reload');
  if (document.activeElement !== $('address')) {
    $('address').value = tab?.display ?? '';
    if (suggest.open) showSuggestions([]);
  }
  $('key').hidden = !state.logins;
  $('reader-btn').hidden = !/^https?:/.test(tab?.url ?? '');
  $('address-form').classList.toggle('readable', !$('reader-btn').hidden);
  const dl = state.downloads;
  const dlBtn = $('downloads-btn');
  dlBtn.hidden = !dl.count && state.panel !== 'downloads';
  dlBtn.replaceChildren(h('span', { icon: 'download' }), dl.active ? h('span', { class: 'count' }, String(dl.active)) : '');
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
  statsBtn.replaceChildren(h('span', { icon: 'activity' }), h('span', { class: 'count' }, st.memory ? `${formatMemory(st.memory)} · ${st.cpu}%` : '…'));
  statsBtn.title = st.memory ? `Keiro is using ${formatMemory(st.memory)} of memory and ${st.cpu}% CPU (Shift+Esc)` : 'Task manager (Shift+Esc)';
  $('shields-btn').hidden = !shown.has('shields') && state.panel !== 'shields';
  $('ask-btn').hidden = !shown.has('ask') && state.panel !== 'ask';

  const s = state.shields;
  const shields = $('shields-btn');
  shields.replaceChildren(h('span', { icon: 'shield' }), s.host ? h('span', { class: 'count' }, String(s.blocked)) : '');
  shields.className = `pill ${s.host && !s.off ? 'on' : 'off'}`;
  shields.title = !s.host ? 'Shields' : s.off ? `Shields off for ${s.host}` : `${s.blocked} blocked on ${s.host}`;

  $('update-btn').hidden = !state.update;
  $('update-btn').title = state.update ? `Restart to update to ${state.update}` : '';
  const dev = $('dev-btn');
  dev.hidden = !tab?.local;
  if (tab?.local) {
    const issues = tab.errors + tab.failed;
    dev.replaceChildren(h('span', { icon: 'code' }), issues ? h('span', { class: 'count' }, String(issues)) : '');
    dev.className = `pill${issues ? ' bad' : ''}`;
    dev.title = issues ? `${tab.errors} errors, ${tab.failed} failed requests` : 'Dev';
  }

  const a = state.agents;
  const agents = $('agents-btn');
  // Agents show when chosen, and always while one is connected.
  agents.hidden = !shown.has('agents') && !a.connected.length && state.panel !== 'agents';
  const agentTabs = state.tabs.filter((t) => t.owner === 'agent').length;
  const live = a.connected.length > 0 && !a.paused;
  agents.replaceChildren(h('span', { icon: 'agent' }), live || agentTabs ? h('span', { class: 'count' }, String(agentTabs || a.connected.length)) : '');
  agents.className = `pill${live ? ' agents-live' : ''}${a.paused ? ' paused' : ''}`;
  agents.title = a.paused ? 'Agents paused' : a.connected.length ? `${a.connected.join(', ')} · ${agentTabs} tab${agentTabs === 1 ? '' : 's'}` : 'Agents';

  for (const b of document.querySelectorAll('[data-panel]')) b.classList.toggle('active', b.dataset.panel === state.panel);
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

function renderAgentBar() {
  const bar = $('agent-bar');
  const tab = activeTab();
  const request = state.agents.pending.find((p) => p.tabId === tab?.id) ?? state.agents.pending[0];
  if (request?.kind === 'handoff') {
    bar.hidden = false;
    bar.replaceChildren(
      h('span', { class: 'what' }, h('span', { class: 'who' }, request.agent), ` needs you: ${request.action}`),
      h('button', { class: 'btn primary', onclick: () => call('agents:answer', request.id, true) }, 'Done'),
      h('button', { class: 'btn', onclick: () => call('agents:answer', request.id, false) }, 'Cancel'),
    );
    return;
  }
  if (request) {
    bar.hidden = false;
    bar.replaceChildren(
      h('span', { class: 'what' }, h('span', { class: 'who' }, request.agent), ` wants to ${request.action}`),
      h('button', { class: 'btn primary', onclick: () => call('agents:answer', request.id, true) }, 'Allow'),
      h('button', { class: 'btn', onclick: () => call('agents:answer', request.id, false) }, 'Deny'),
    );
    return;
  }
  bar.hidden = true;
}

// ---------- side panel ----------
let panelShown = '';
function renderPanel() {
  const panel = $('panel');
  panel.hidden = !state.panel;
  if (!state.panel) {
    panelShown = '';
    return;
  }
  // Ask keeps its chat between renders; the other panels are cheap to rebuild,
  // but never while the user is typing in them.
  if (state.panel === 'ask' && panelShown === 'ask') return;
  if (panelShown === state.panel && panel.contains(document.activeElement) && document.activeElement.matches('input, textarea, select')) return;
  panelShown = state.panel;
  const seg = h('div', { class: 'seg' },
    ...[...(activeTab()?.local ? [['dev', 'Dev']] : []), ['ask', 'Ask'], ['shields', 'Shields'], ['agents', 'Agents'], ...(state.downloads.count || state.panel === 'downloads' ? [['downloads', 'Downloads']] : []), ['stats', 'Usage']].map(([id, label]) =>
      h('button', { class: id === state.panel ? 'on' : '', onclick: () => call('panel', id) }, label)),
  );
  const body = { ask: askPanel, shields: shieldsPanel, agents: agentsPanel, dev: devPanel, stats: statsPanel, downloads: () => downloadsPanel(toast, state.settings.askWhereToSave) }[state.panel]();
  panel.replaceChildren(seg, body);
}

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
    h('div', { class: 'stats' },
      s.host ? stat(s.blocked, 'on this page') : null,
      stat(t.blocked, 'blocked today'),
      stat(t.cookies, 'cookies stopped'),
      stat(t.params + t.upgrades, 'links cleaned')),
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
    h('label', { class: 'field' }, 'Your rules',
      h('textarea', { rows: 6, spellcheck: false, placeholder: '||ads.example.com^\nexample.com##.banner', value: set.customRules,
        onchange: (e) => call('settings:set', { customRules: e.target.value }) })),
    set.shieldsOff.length
      ? h('div', { class: 'section' }, h('h3', {}, 'Off for'), ...set.shieldsOff.map((host) =>
          h('div', { class: 'row' }, host, h('button', { class: 'btn', onclick: () => call('settings:set', { shieldsOff: set.shieldsOff.filter((x) => x !== host) }) }, 'Turn on'))))
      : null,
  );
}

function agentsPanel() {
  const a = state.agents;
  const tab = activeTab();
  const time = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return h('div', { class: 'scroll' },
    h('div', { class: 'row' }, h('span', { class: 'big' }, 'Agent server'), switchButton(a.enabled, () => call('settings:set', { agentsEnabled: !a.enabled }))),
    a.enabled ? h('div', { class: 'row' }, h('span', {}, ({ full: 'Full control', auto: 'Autonomous' })[state.settings.agentControl] ?? 'Ask first'),
      h('button', { class: 'btn', onclick: () => call('settings:open', 'agents') }, 'Change')) : null,
    a.enabled && a.connected.length ? h('div', { class: 'row' }, h('span', {}, a.connected.join(', ')),
      h('button', { class: `btn${a.paused ? ' primary' : ' danger'}`, onclick: () => call('agents:pause', !a.paused) }, a.paused ? 'Resume' : 'Stop')) : null,
    a.enabled && !a.connected.length && a.paused ? h('div', { class: 'row' }, 'Paused', h('button', { class: 'btn primary', onclick: () => call('agents:pause', false) }, 'Resume')) : null,
    tab && tab.owner === 'user' && /^https?:/.test(tab.url) && state.settings.agentControl === 'ask'
      ? h('div', { class: 'row' }, h('span', {}, 'Share this tab'), switchButton(tab.shared, () => call('tab:share', tab.id, !tab.shared)))
      : null,
    a.enabled ? h('button', { class: 'btn', onclick: () => call('settings:open', 'agents') }, 'Connect apps') : null,
    agentTabRows(),
    a.log.length ? h('div', { class: 'section' }, h('h3', {}, 'Activity'),
      h('div', { class: 'log' }, ...a.log.map((e) => h('div', { class: `entry ${e.result}` },
        h('span', { class: 't' }, time(e.at)), h('span', {}, h('b', { class: 'tool' }, e.tool), ` ${e.detail}`))))) : null,
  );
}

/** The agents' own tabs: kept out of the strip, listed here. */
function agentTabRows() {
  const list = state.tabs.filter((t) => t.owner === 'agent');
  if (!list.length) return null;
  return h('div', { class: 'section' }, h('h3', {}, 'Agent tabs'),
    h('div', { class: 'list' }, ...list.map((t) => h('div', { class: `item${t.id === state.activeId ? ' on' : ''}` },
      tabIcon(t),
      h('div', { class: 'text' }, h('div', { class: 'name' }, t.title), h('div', { class: 'muted small' }, `${t.agent} · ${t.display}`)),
      h('button', { class: 'btn', onclick: () => (t.id === state.activeId ? backToYourTab() : call('tab:activate', t.id)) }, t.id === state.activeId ? 'Back' : 'View'),
      h('button', { class: 'icon', icon: 'x', title: 'Close', onclick: () => call('tab:close', t.id) })))));
}

/** Task manager: memory and CPU per process, with the tabs each page process serves. */
function statsPanel() {
  const st = state.stats;
  return h('div', { class: 'scroll' },
    h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('div', { class: 'num' }, st.memory ? formatMemory(st.memory) : '…'), h('div', { class: 'muted' }, 'memory')),
      h('div', { class: 'stat' }, h('div', { class: 'num' }, `${st.cpu}%`), h('div', { class: 'muted' }, 'CPU'))),
    h('div', { class: 'procs' }, ...st.processes.map((p) => h('div', { class: 'proc' },
      h('span', { class: 'name', title: p.name }, p.name),
      h('span', { class: 'num-s' }, formatMemory(p.memory)),
      h('span', { class: 'num-s' }, `${p.cpu}%`),
      p.tabs.length ? h('button', { class: 'icon', icon: 'x', title: p.tabs.length > 1 ? 'Close these tabs' : 'Close tab', onclick: () => p.tabs.forEach((id) => call('tab:close', id)) }) : h('span', { class: 'gap' })))),
  );
}

/** Errors and failed requests on a localhost page, ready to hand to a coding agent. */
function devPanel() {
  const tab = activeTab();
  const list = h('div', { class: 'section' });
  call('dev:report').then((r) => list.replaceChildren(
    h('h3', {}, `Console (${r.console.length})`),
    h('div', { class: 'log' }, ...r.console.slice().reverse().map((c) => h('div', { class: `entry ${c.level}` },
      h('span', {}, h('b', { class: 'tool' }, c.level === 'error' ? 'error' : 'warn'), ` ${c.text}`, c.source ? h('div', { class: 'muted' }, c.source) : null)))),
    h('h3', {}, `Failed requests (${r.network.length})`),
    h('div', { class: 'log' }, ...r.network.slice().reverse().map((n) => h('div', { class: 'entry error' },
      h('span', {}, h('b', { class: 'tool' }, String(n.error || n.status)), ` ${n.method} ${n.url}`)))),
  ));
  return h('div', { class: 'scroll' },
    h('div', { class: 'row' }, h('span', { class: 'big' }, tab?.display ?? '')),
    h('div', { class: 'choice' },
      h('button', { onclick: () => call('dev:copy').then(() => toast('Copied with a screenshot')) }, 'Copy for agent'),
      h('button', { onclick: () => { toast('Click an element. Esc to cancel'); call('dev:pick').then((sel) => sel && toast(`Copied ${sel}`)); } }, 'Pick element')),
    list);
}

// ---------- ask ----------
const chat = { turns: [], streaming: false, el: null };
function askPanel() {
  const list = h('div', { id: 'chat' });
  chat.el = list;
  for (const t of chat.turns) list.append(h('div', { class: `msg ${t.role}` }, t.content));
  const input = h('textarea', { rows: 2, placeholder: 'Ask about this page' });
  const send = async () => {
    const question = input.value.trim();
    if (!question || chat.streaming) return;
    input.value = '';
    chat.turns.push({ role: 'user', content: question });
    list.append(h('div', { class: 'msg user' }, question));
    const answer = h('div', { class: 'msg assistant' });
    list.append(answer);
    chat.streaming = true;
    chat.live = answer;
    try {
      const full = await call('ai:ask', chat.turns);
      answer.textContent = full || answer.textContent;
      chat.turns.push({ role: 'assistant', content: answer.textContent });
    } catch (error) {
      chat.turns.pop();
      answer.className = 'msg error';
      answer.textContent = String(error.message ?? error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    } finally {
      chat.streaming = false;
      chat.live = null;
    }
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };
  const action = (label, fn) => h('button', { class: 'btn', onclick: fn }, label);
  setTimeout(() => input.focus(), 0);
  return h('div', { style: 'display:flex;flex-direction:column;flex:1;min-height:0' }, list,
    h('div', { class: 'composer' }, input,
      h('div', { class: 'row' },
        action('Copy page', async () => { try { await call('context:copy', false); toast('Copied page as markdown'); } catch { toast('This page can’t be copied'); } }),
        action('Copy all tabs', async () => { try { toast(`Copied ${await call('context:copy', true)} tabs`); } catch { toast('Could not copy tabs'); } }),
        action('Save', async () => { try { toast(`Saved “${await call('lake:save')}” to KeiroLake`); } catch (error) { toast(String(error.message ?? error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); } }),
        h('span', { class: 'spacer' }),
        action('New chat', () => { call('ai:stop'); chat.turns = []; list.replaceChildren(); }))));
}
window.keiro.on('ai:text', (piece) => {
  if (!chat.live) return;
  chat.live.textContent += piece;
  chat.el.scrollTop = chat.el.scrollHeight;
});

window.keiro.on('state', (next) => {
  state = next;
  render();
});

// keiroid:// pages: new tab and Keiro search results. Rendered here behind a strict CSP; the only scripts are Keiroid's own, from ui/assets.
import { describeAction, duration, sessions } from '../shared/timeline.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import * as keiro from './keiro.js';
import { backgroundLayer, canvasQuery } from '../shared/backgrounds.js';
import { markdownToHtml, readingMinutes } from '../shared/reader-view.js';
import { CHIP_IDS, KEYLESS_FALLBACK_ID, allEngines, engineById, engineUrl, usableEngines } from '../shared/engines.js';
import { AVERAGE_BLOCKED_BYTES } from '../shared/privacy.js';
import { cssVars } from '../shared/themes.js';
import { MAKER, SITE } from '../shared/brand.js';
import { ICONS } from '../ui/icons.js';
import { DEFAULT_WIDGETS, STAT_ITEMS, WIDGET_TYPES, homeTiles } from '../shared/home.js';

const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src keiroid: https: data:; font-src keiroid:; form-action keiroid: https:; base-uri 'none'; frame-ancestors 'none'";
const ASSETS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'assets');
/** keiroid://assets/<name>: only these files, nothing else from disk. */
const ASSETS = /** @type {Record<string, string>} */ ({
  'logo.svg': 'image/svg+xml',
  'home.js': 'text/javascript',
  'list.js': 'text/javascript',
  'bricolage-grotesque.woff2': 'font/woff2',
  'instrument-sans.woff2': 'font/woff2',
  'jetbrains-mono.woff2': 'font/woff2',
});

/** @param {string} text */
export function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/** What the theme may override (fonts, corners), so it comes before the theme's own variables. Matches ui.css. */
const TOKENS = `:root { --r-sm: 4px; --radius: 4px; --r-lg: 8px; --r-xl: 8px; --sans: 'Instrument Sans', ui-sans-serif, system-ui, sans-serif; --display: 'Bricolage Grotesque', ui-sans-serif, system-ui, sans-serif; --mono: 'JetBrains Mono', ui-monospace, Consolas, Menlo, monospace; --label: 500 11px/1.4 var(--mono); }`;

const STYLE = `
@font-face { font-family: 'Bricolage Grotesque'; src: url(/_font/bricolage-grotesque.woff2) format('woff2'); font-weight: 200 800; font-display: block; }
@font-face { font-family: 'Instrument Sans'; src: url(/_font/instrument-sans.woff2) format('woff2'); font-weight: 400 700; font-display: block; }
@font-face { font-family: 'JetBrains Mono'; src: url(/_font/jetbrains-mono.woff2) format('woff2'); font-weight: 100 800; font-display: block; }
*, *::before, *::after { corner-shape: squircle; }
* { box-sizing: border-box; }
:root { --ease: cubic-bezier(0.16, 1, 0.3, 1); --t-fast: 120ms; --t: 200ms; --t-slow: 320ms; }
html { background: var(--bg); }
* { scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--fg) 26%, transparent) transparent; }
body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; color: var(--fg); font: 14px/1.5 var(--sans); -webkit-font-smoothing: antialiased; }
main { flex: 1; width: 100%; max-width: 680px; margin: 0 auto; padding: 32px 20px 48px; }
form { display: flex; }
input { flex: 1; min-width: 0; height: 36px; font: inherit; font-size: 14px; padding: 0 12px; border-radius: var(--r-sm); border: 1px solid var(--line); background: var(--raised); color: inherit; outline: none; transition: box-shadow .15s, border-color .15s; }
input:focus { border-color: var(--muted); }
/* First paint: logo, search, chips and tiles rise in turn. */
.hero, .search, .stat, .tiles { animation: rise var(--t-slow) var(--ease) both; }
.search { animation-delay: 40ms; } .stat { animation-delay: 80ms; } .tiles { animation-delay: 120ms; }
@keyframes rise { from { opacity: 0; transform: translateY(8px); } }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
.hero { display: flex; flex-direction: column; align-items: center; gap: 14px; margin: max(24px, 16vh) 0 28px; }
.hero img { width: 64px; height: 64px; }
.hero h1 { margin: 0; font: 700 40px/1.1 var(--display); letter-spacing: -0.035em; }
.top { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
.top img { width: 24px; height: 24px; flex: none; }
.top form { flex: 1; }
.top input { height: 36px; font-size: 14px; border-radius: var(--r-sm); background: var(--surface); }
.top input:focus { box-shadow: 0 0 0 1px var(--muted); }
.modes { display: flex; gap: 4px; margin: 0 0 0 36px; border-bottom: 1px solid var(--line); }
.modes a { height: 32px; display: inline-flex; align-items: center; padding: 0 12px; color: var(--muted); font-size: 13px; border-bottom: 2px solid transparent; margin-bottom: -1px; text-decoration: none !important; }
.modes a:hover { color: var(--fg); }
.modes a.on { color: var(--fg); font-weight: 600; border-bottom-color: var(--on); }
.stack { flex-direction: column; gap: 14px; }
.stack input { flex: none; }
/* New tab search: one round pill. The engine picker is a customizable <select> (no script): it opens a styled list. */
.search { display: flex; align-items: center; gap: 4px; height: 56px; padding: 0 8px; border-radius: var(--r-lg); border: 1px solid var(--line); background: var(--raised); transition: border-color var(--t) var(--ease), box-shadow var(--t) var(--ease); }
.search:focus-within { border-color: var(--muted); box-shadow: 0 0 0 4px color-mix(in srgb, var(--fg) 6%, transparent); }
.search input { flex: 1; height: 100%; padding: 0 12px; border: 0; border-radius: 0; background: transparent; box-shadow: none !important; font-size: 16px; }
.search .go { flex: none; width: 40px; height: 40px; display: grid; place-items: center; border: 0; border-radius: var(--r-lg); background: var(--on); color: var(--on-fg); cursor: pointer; transition: transform var(--t-fast) var(--ease), filter var(--t-fast) var(--ease); }
.search .go:hover { filter: brightness(1.08); } .search .go:active { transform: scale(.94); }
.search .go svg { width: 18px; height: 18px; fill: currentColor; }
select.engine, select.engine::picker(select) { appearance: base-select; }
select.engine { flex: none; height: 40px; max-width: 180px; display: flex; align-items: center; gap: 8px; padding: 0 12px 0 8px; border: 0; border-radius: var(--r-lg); background: color-mix(in srgb, var(--fg) 6%, transparent); color: var(--fg); font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; transition: background var(--t-fast) var(--ease); }
select.engine:hover, select.engine:open { background: color-mix(in srgb, var(--fg) 11%, transparent); }
select.engine:focus-visible { outline: 2px solid var(--on); outline-offset: 2px; }
select.engine::picker-icon { content: ''; width: 8px; height: 8px; margin-left: 4px; border-right: 1.5px solid var(--muted); border-bottom: 1.5px solid var(--muted); transform: translateY(-2px) rotate(45deg); transition: transform var(--t) var(--ease); }
select.engine:open::picker-icon { transform: translateY(2px) rotate(-135deg); }
select.engine selectedcontent { display: flex; align-items: center; gap: 8px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
select.engine::picker(select) { position-area: block-end span-inline-end; position-try: none; width: 288px; max-height: min(440px, calc(100% - 16px)); margin: 8px 0; scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--fg) 20%, transparent) transparent; padding: 8px; border: 1px solid var(--line); border-radius: var(--r-lg); background: color-mix(in srgb, var(--surface) 94%, transparent); backdrop-filter: blur(20px) saturate(1.3); box-shadow: 0 24px 64px -16px rgb(0 0 0 / .45); color: var(--fg); opacity: 1; transform: none; transition: opacity var(--t) var(--ease), transform var(--t) var(--ease), overlay var(--t) allow-discrete, display var(--t) allow-discrete; }
@starting-style { select.engine:open::picker(select) { opacity: 0; transform: translateY(-4px) scale(.98); } }
select.engine optgroup { display: block; padding: 0; margin: 0; font: inherit; }
select.engine optgroup + optgroup { margin-top: 4px; padding-top: 4px; border-top: 1px solid var(--line); }
select.engine legend { padding: 8px 8px 4px; font: var(--label); letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
select.engine option { display: flex; align-items: center; gap: 12px; height: 36px; padding: 0 8px; border-radius: var(--r-sm); font-size: 14px; cursor: pointer; }
select.engine option:hover, select.engine option:focus-visible { background: color-mix(in srgb, var(--fg) 7%, transparent); outline: none; }
select.engine option:checked { color: var(--on); }
select.engine option::checkmark { order: 1; margin-left: auto; color: var(--on); }
.mark { flex: none; width: 24px; height: 24px; display: grid; place-items: center; border-radius: var(--r-sm); background: color-mix(in srgb, var(--fg) 8%, transparent); color: var(--fg); font-size: 12px; font-weight: 600; }
option .kw { color: var(--muted); font: var(--label); }
option .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
selectedcontent .kw { display: none; }
/* Top of the new tab: where to change the default engine. */
.pagebar { position: fixed; top: 16px; right: 16px; z-index: 2; }
.pagebar a { display: inline-flex; align-items: center; gap: 4px; height: 32px; padding: 0 12px; border-radius: var(--r-sm); color: var(--muted); font-size: 13px; text-decoration: none !important; background: color-mix(in srgb, var(--surface) 55%, transparent); backdrop-filter: blur(12px); transition: color var(--t-fast) var(--ease), background var(--t-fast) var(--ease); }
.pagebar a:hover { color: var(--fg); background: color-mix(in srgb, var(--surface) 85%, transparent); }
.hero h2 { margin: 0; font: 700 28px/1.1 var(--display); letter-spacing: -0.035em; text-align: center; }
.actions { display: flex; gap: 8px; margin-top: 12px; }
.button { height: 40px; display: inline-flex; align-items: center; padding: 0 16px; border-radius: var(--r-lg); font-size: 14px; background: var(--fg); color: var(--bg); font-weight: 600; text-decoration: none !important; }
.button.quiet { background: transparent; color: var(--fg); border: 1px solid var(--line); }
.stat { margin-top: 24px; text-align: center; color: var(--muted); font-size: 13px; font-variant-numeric: tabular-nums; }
.stat b { color: var(--good); font-weight: 600; }
ol { list-style: none; padding: 0; margin: 24px 0 0; }
li { padding: 12px 0; border-bottom: 1px solid var(--line); }
a { color: var(--accent); text-decoration: none; }
li a { font-size: 15px; font-weight: 600; }
a:hover { text-decoration: underline; }
.host { color: var(--muted); font-size: 13px; }
p { margin: 4px 0 0; opacity: .85; }
.note { color: var(--muted); margin-top: 28px; }
footer { padding: 16px; text-align: center; font-size: 12px; }
.mk { display: inline-flex !important; align-items: center; gap: 8px; }
.mk img { width: 14px; height: 14px; }
footer a { color: var(--muted); }
.tiles { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px; margin-top: 36px; }
.tiles a { width: 104px; display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 12px 6px; border-radius: var(--r-lg); color: var(--muted); font-size: 12px; text-decoration: none !important; min-width: 0; transition: background var(--t) var(--ease), color var(--t) var(--ease), transform var(--t) var(--ease); }
.tiles a:hover { background: color-mix(in srgb, var(--raised) 85%, transparent); color: var(--fg); transform: translateY(-2px); }
.tiles a:active { transform: scale(.98); }
.tiles .letter { width: 40px; height: 40px; border-radius: var(--r-sm); display: grid; place-items: center; background: var(--raised); border: 1px solid var(--line); color: var(--fg); font-size: 16px; font-weight: 600; }
.tiles .name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;

/**
 * @typedef {object} PageContext
 * @property {() => string} keiroKey
 * @property {() => import('../shared/settings.js').Settings} [home]  The new tab's layout settings (user session only).
 * @property {() => { memoryMB: number, cpu: number, tabs: number, asleep: number }} [system]  The System widget (user session only).
 * @property {() => { agents: string[], tabs: number, recent: { agent: string, text: string }[] }} [working]  The Working now widget (user session only).
 * @property {(url: string) => void} [removeTile]  Remove a tile from the new tab (user session only).
 * @property {() => boolean} [keiroZdr]  Ask KeiroLabs for zero data retention.
 * @property {() => 'search' | 'lite'} [keiroKind]  What a keyed Keiro search runs on.
 * @property {() => import('../shared/themes.js').ResolvedTheme} theme
 * @property {() => number} [blocked]  Ads and trackers blocked since the browser started.
 * @property {() => import('../shared/address.js').SearchOptions} [search]  Default engine (with the no-key fallback applied).
 * @property {() => import('./shields.js').DayStats} [stats]  Today's shields counts.
 * @property {(httpUrl: string) => string} [httpToken]  One-time token for the "open anyway" link.
 * @property {(token: string) => string | null} [continueHttp]
 * @property {import('./library.js').Library} [library]  History and bookmarks: user tabs only, never agent tabs.
 * @property {(token: string) => { title: string, url: string, markdown: string } | undefined} [article]  Reader mode: an article main extracted.
 * @property {() => string} [background]  New tab background id (backgrounds.js).
 * @property {() => { colors: string[], angle: number }} [backgroundCustom]  The Custom background's gradient.
 * @property {() => import('../shared/backgrounds.js').BgTune} [backgroundTune]  The user's changes to a canvas background.
 * @property {() => { file: string, type: string } | null} [backgroundImage]  The user's own background picture.
 * @property {(which: import('../shared/timeline.js').Which) => void} [agentsCleared]  Agent history was deleted on its page: the panel's timeline goes with it.
 * @property {(since: number, what: { cookies: boolean, cache: boolean }) => Promise<void>} [clearData]  Clear the user session's cookies and cache (user session only).
 */

/** @param {string} title @param {string} body @param {PageContext} ctx @param {{ css: string, html: string, mainClass?: string, after?: string, footer?: string, script?: string }} [background] */
function page(title, body, ctx, background = { css: '', html: '' }) {
  let csp = background.html.includes('<iframe') ? CSP.replace("default-src 'none'", "default-src 'none'; frame-src keiroid:") : CSP;
  if (background.script) csp = csp.replace("default-src 'none'", "default-src 'none'; script-src keiroid:");
  const mainClass = background.mainClass ? ` class="${background.mainClass}"` : '';
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${TOKENS}${cssVars(ctx.theme())}${STYLE}${background.css}</style></head><body${background.html ? ' class="has-bg"' : ''}>${background.html}<main${mainClass}>${body}</main>${background.after ?? ''}${background.script ? `<script src="keiroid://assets/${background.script}"></script>` : ''}<footer>${background.footer ?? `<a class="mk" href="${SITE}"><img src="keiroid://assets/logo.svg" alt="" width="14" height="14"> keirolabs.cloud</a>`}</footer></body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': csp } });
}

/**
 * keiroid://bg: the one keiroid:// page that runs a script, and only Keiroid's own (engine.js). The new tab embeds it in a
 * sandbox without allow-same-origin, so it gets an opaque origin: no storage, no cookies, no reach into the new tab.
 * It has no network either (default-src 'none'), and only keiroid:// pages may frame it.
 * @param {URL} url
 */
function bgPage(url) {
  const first = /^[0-9a-f]{6}/i.exec(url.searchParams.get('pal') ?? '')?.[0] ?? '000000';
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden;background:#${first}}canvas{display:block;width:100vw;height:100vh}</style></head><body><canvas></canvas><script src="keiroid://assets/bg.js"></script></body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; script-src keiroid:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors keiroid:" } });
}

/** engine.js as one classic script (a sandboxed frame has no origin to load modules from), built once. */
let bgScript = '';
function bgAsset() {
  if (!bgScript) {
    const source = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'page', 'bg', 'engine.js'), 'utf8');
    bgScript = `(() => {
${source.replace(/^export /gm, '')}
start(document.querySelector('canvas'), fromQuery(location.search));
})();
`;
  }
  return new Response(bgScript, { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' } });
}

/** An upgraded page had no https: say so and offer the http page once. @param {URL} url @param {PageContext} ctx */
function insecure(url, ctx) {
  if (url.pathname === '/continue') {
    const target = ctx.continueHttp?.(url.searchParams.get('t') ?? '');
    return target ? new Response(null, { status: 302, headers: { Location: target } }) : page('Not found', '<p class="note">This link has expired.</p>', ctx);
  }
  let target;
  try {
    target = new URL(url.searchParams.get('url') ?? '');
  } catch {
    return page('Not found', '<p class="note">This page does not exist.</p>', ctx);
  }
  if (target.protocol !== 'http:' || !ctx.httpToken) return page('Not found', '<p class="note">This page does not exist.</p>', ctx);
  const token = ctx.httpToken(target.toString());
  return page(`${target.hostname} - not secure`, `<div class="hero"><h2>${escapeHtml(target.hostname)} has no secure version</h2>
<p class="note">Anyone on your network could see or change this page.</p>
<div class="actions"><a class="button" href="keiroid://newtab">Go back</a><a class="button quiet" href="keiroid://insecure/continue?t=${token}">Open anyway</a></div></div>`, ctx);
}

/** @param {string} name @param {PageContext} [ctx] */
function asset(name, ctx) {
  if (name === 'bg.js') return bgAsset();
  if (name === 'background') {
    const image = ctx?.backgroundImage?.();
    if (!image || !fs.existsSync(image.file)) return new Response('Not found', { status: 404 });
    return new Response(fs.readFileSync(image.file), { headers: { 'Content-Type': image.type, 'Cache-Control': 'no-store' } });
  }
  const type = Object.hasOwn(ASSETS, name) ? ASSETS[name] : '';
  if (!type) return new Response('Not found', { status: 404 });
  const file = name.endsWith('.woff2') ? path.join(ASSETS_DIR, 'fonts', name) : path.join(ASSETS_DIR, name);
  return new Response(fs.readFileSync(file), { headers: { 'Content-Type': type, 'Cache-Control': 'max-age=31536000' } });
}

/** Keiro's search kinds: the `m` value on keiroid://search, its engine and its label. Deep stays `deep=1` and Search `m=fast` for old links. */
const MODES = /** @type {const} */ ([['free', 'keiro', 'Free'], ['search', 'keiro-search', 'Search'], ['lite', 'keiro-lite', 'Lite'], ['deep', 'keiro-deep', 'Deep']]);
/** @typedef {typeof MODES[number][0]} SearchMode */

/** @param {string} query @param {SearchMode} mode */
function searchForm(query, mode) {
  const keep = mode === 'search' || mode === 'lite' ? `<input type="hidden" name="m" value="${mode}">` : mode === 'deep' ? '<input type="hidden" name="deep" value="1">' : '';
  return `<form action="keiroid://search">${keep}<input name="q" value="${escapeHtml(query)}" autofocus autocomplete="off" aria-label="Search"></form>`;
}

/** The search kinds under the box: Free without a key, Search, Lite and Deep with one. @param {string} query @param {SearchMode} mode @param {boolean} hasKey */
function modeTabs(query, mode, hasKey) {
  const shown = MODES.filter(([id]) => id === mode || (id === 'free' ? !hasKey : hasKey));
  if (shown.length < 2) return '';
  return `<nav class="modes" aria-label="Search kind">${shown.map(([id, engine, label]) => {
    const e = engineById(engine);
    const href = e && query ? engineUrl(e, query) : e?.url.replace(/[?&]?q=%s/, '') ?? 'keiroid://search';
    return `<a href="${escapeHtml(href)}"${id === mode ? ' class="on" aria-current="true"' : ''}>${label}</a>`;
  }).join('')}</nav>`;
}

/**
 * New tab search: a round pill with the engine picker on the left. The picker is a customizable <select> named "e",
 * so the form still works without scripts and the chosen engine rides along with the query.
 * @param {PageContext} ctx
 */
function newTabForm(ctx) {
  const options = ctx.search?.() ?? {};
  const current = options.engine ?? 'keiro';
  /** @type {Map<string, import('../shared/engines.js').Engine[]>} */
  const groups = new Map([['Favourites', []]]);
  const favourites = CHIP_IDS.includes(current) ? CHIP_IDS : [current, ...CHIP_IDS];
  const hasKey = Boolean(ctx.keiroKey());
  for (const id of favourites) {
    const e = engineById(id, options.custom);
    if (e && (hasKey || !e.needsKey)) groups.get('Favourites')?.push(e);
  }
  for (const e of usableEngines(allEngines(options.custom), hasKey)) {
    if (favourites.includes(e.id)) continue;
    const group = e.group ?? 'Yours';
    groups.set(group, [...(groups.get(group) ?? []), e]);
  }
  const option = (/** @type {import('../shared/engines.js').Engine} */ e) =>
    `<option value="${escapeHtml(e.id)}"${e.id === current ? ' selected' : ''}><span class="mark" aria-hidden="true">${escapeHtml(e.name[0] ?? '?')}</span><span class="name">${escapeHtml(e.name)}</span><span class="kw">${escapeHtml(e.keyword)}</span></option>`;
  const list = [...groups].filter(([, engines]) => engines.length)
    .map(([group, engines]) => `<optgroup label="${escapeHtml(group)}"><legend>${escapeHtml(group)}</legend>${engines.map(option).join('')}</optgroup>`).join('');
  const go = '<svg viewBox="0 0 256 256" aria-hidden="true"><path d="M221.66 133.66l-72 72a8 8 0 0 1-11.32-11.32L196.69 136H40a8 8 0 0 1 0-16h156.69l-58.35-58.34a8 8 0 0 1 11.32-11.32l72 72a8 8 0 0 1 0 11.32Z"/></svg>';
  return `<form action="keiroid://search" class="search" role="search"><select name="e" class="engine" aria-label="Search engine"><button type="button"><selectedcontent></selectedcontent></button>${list}</select><input name="q" autofocus autocomplete="off" aria-label="Search"><button class="go" type="submit" aria-label="Search">${go}</button></form>`;
}

/** The new tab's background layer: a canvas frame or a CSS design. @param {PageContext} ctx */
function newTabBackground(ctx) {
  const id = ctx.background?.() ?? 'off';
  const tune = ctx.backgroundTune?.();
  return backgroundLayer(id, tune ? canvasQuery(id, tune, ctx.theme().vars) : '', ctx.backgroundCustom?.());
}

/** @param {string} url */
const hostName = (url) => {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return '';
  }
};

const GEAR = ICONS.settings;
/** New tab: the search near the middle, shortcuts under it, today's numbers once there are any, the maker bottom left. */
const HOME_STYLE = `
main.home { max-width: 800px; display: flex; flex-direction: column; align-items: center; padding-top: max(48px, 26vh); }
main.home .search { order: 0; width: min(640px, 100%); }
main.home .tiles { order: 1; display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin: 32px 0 0; max-width: 100%; }
.tiles { --tw: 84px; --ti: 56px; }
.tiles.small { --tw: 68px; --ti: 44px; }
.tiles.large { --tw: 108px; --ti: 72px; }
.tiles .tile { position: relative; width: var(--tw); }
.tiles a.open { width: 100%; display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 8px 4px; border-radius: var(--r-lg); color: var(--fg); font-size: 12px; font-weight: 500; text-decoration: none !important; transition: none; }
.tiles a.open:hover { background: none; transform: none; }
/* Light tiles in any theme: site icons are drawn for light backgrounds. */
.tiles .icon { --plate: light-dark(var(--bg), var(--fg)); width: var(--ti); height: var(--ti); display: grid; place-items: center; border-radius: var(--r-lg); background: color-mix(in srgb, var(--plate) 82%, transparent); box-shadow: 0 1px 2px rgb(0 0 0 / .12), 0 8px 24px -12px rgb(0 0 0 / .4); backdrop-filter: blur(16px); transition: transform var(--t) var(--ease), background var(--t) var(--ease); }
.tiles a.open:hover .icon { transform: translateY(-2px); background: var(--plate); }
.tiles a.open:active .icon { transform: scale(.96); }
.tiles a.open:focus-visible { outline: none; } .tiles a.open:focus-visible .icon { outline: 2px solid var(--on); outline-offset: 2px; }
.tiles img { width: calc(var(--ti) / 2); height: calc(var(--ti) / 2); border-radius: var(--r-sm); object-fit: contain; }
.tiles .initial { font-size: calc(var(--ti) * .36); font-weight: 600; color: light-dark(var(--fg), var(--bg)); opacity: .7; }
.tiles .add .icon { background: color-mix(in srgb, var(--surface) 60%, transparent); border: 1px dashed var(--line); box-shadow: none; color: var(--muted); }
.tiles .add svg { width: 20px; height: 20px; fill: currentColor; }
.tiles .name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--fg); text-shadow: 0 1px 8px color-mix(in srgb, var(--bg) 60%, transparent); }
.tiles a.x { position: absolute; top: 0; right: 4px; width: 20px; height: 20px; display: grid; place-items: center; border-radius: var(--r-sm); background: var(--surface); border: 1px solid var(--line); color: var(--muted); opacity: 0; transform: scale(.8); transition: opacity var(--t-fast) var(--ease), transform var(--t) var(--spring); }
.tiles a.x svg { width: 10px; height: 10px; fill: currentColor; }
.tiles .tile:hover .x, .tiles a.x:focus-visible { opacity: 1; transform: none; }
.tiles a.x:hover { color: var(--danger); text-decoration: none; }
/* Search: one quiet field. Focus gets a ring, no glow. */
main.home .search { height: 56px; padding: 0 8px; gap: 0; background: color-mix(in srgb, var(--surface) 88%, transparent); backdrop-filter: blur(20px) saturate(1.2); border: 1px solid var(--line); box-shadow: 0 8px 32px -16px rgb(0 0 0 / .35); }
main.home .search:focus-within { border-color: color-mix(in srgb, var(--fg) 28%, transparent); box-shadow: 0 8px 32px -16px rgb(0 0 0 / .35); }
main.home select.engine { height: 40px; background: transparent; padding: 0 8px; font-size: 13px; color: var(--muted); border-radius: var(--r-lg); }
main.home select.engine:hover, main.home select.engine:open { background: color-mix(in srgb, var(--fg) 7%, transparent); color: var(--fg); }
main.home .search::after { content: none; }
main.home .search input { padding: 0 12px; border-left: 1px solid var(--line); height: 24px; font-size: 16px; }
main.home .search .go { width: 40px; height: 40px; background: transparent; color: var(--muted); }
main.home .search .go:hover { background: color-mix(in srgb, var(--fg) 7%, transparent); color: var(--fg); filter: none; }
main.home .search .go:focus-visible { outline: 2px solid var(--on); outline-offset: 1px; }
.gear { position: fixed; top: 16px; right: 16px; z-index: 2; width: 36px; height: 36px; display: grid; place-items: center; border-radius: var(--r-sm); color: var(--muted); transition: background var(--t-fast) var(--ease), color var(--t-fast) var(--ease); }
.gear:hover { color: var(--fg); background: color-mix(in srgb, var(--surface) 70%, transparent); text-decoration: none; }
.gear svg { width: 20px; height: 20px; fill: currentColor; transition: transform var(--t) var(--ease); }
.gear:hover svg { transform: rotate(30deg); }
/* Widgets: a card or plain text; the size sets the text. Around the page they are fixed, under the search they flow. */
.w { --wf: 14px; font-size: var(--wf); color: var(--fg); }
.w.small { --wf: 12px; } .w.large { --wf: 18px; }
.w.card { padding: .25em; border-radius: 1.1em; background: color-mix(in srgb, var(--surface) 72%, transparent); border: 1px solid var(--line); backdrop-filter: blur(20px) saturate(1.2); }
.w.plain { text-shadow: 0 1px 8px color-mix(in srgb, var(--bg) 50%, transparent); }
.w.stats { display: flex; justify-content: center; gap: .25em; width: max-content; max-width: 100%; flex-wrap: wrap; animation: rise var(--t-slow) var(--ease) 160ms both; }
.w.stats div { display: flex; align-items: baseline; gap: .5em; padding: .3em .85em; white-space: nowrap; }
.w.stats div + div { border-left: 1px solid var(--line); }
.w.stats b { font-size: 1.05em; font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
.w.stats span { font-size: .9em; color: color-mix(in srgb, var(--fg) 72%, transparent); }
.w.clock { display: flex; flex-direction: column; align-items: center; padding: .5em 1.1em; }
.w.clock time { font: 700 2.8em/1.1 var(--display); font-variant-numeric: tabular-nums; letter-spacing: -0.04em; }
.w.clock .date { font-size: .95em; color: color-mix(in srgb, var(--fg) 72%, transparent); }
.w.note { max-width: 320px; padding: .7em 1em; }
.w.note p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; opacity: 1; }
.w.bookmarks, .w.recent { width: 240px; max-width: 100%; padding: .7em 1em; }
.w.system, .w.working, .w.tasks, .w.calendar, .w.list { width: 240px; max-width: 100%; padding: .7em 1em; }
.w.countdown { display: flex; flex-direction: column; align-items: center; padding: .6em 1.2em; }
.w .big { font: 700 2.6em/1.1 var(--display); letter-spacing: -0.04em; font-variant-numeric: tabular-nums; }
.w.countdown span { color: color-mix(in srgb, var(--fg) 72%, transparent); }
.w .kv { display: flex; justify-content: space-between; gap: 1em; padding: .15em 0; }
.w .kv span, .w .dim { color: color-mix(in srgb, var(--fg) 65%, transparent); }
.w .kv b { font-weight: 500; font-variant-numeric: tabular-nums; }
.w.working li { font-size: .9em; color: color-mix(in srgb, var(--fg) 72%, transparent); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.w.tasks li { display: flex; gap: .6em; align-items: baseline; }
.w.tasks li::before { content: ''; flex: none; width: .7em; height: .7em; border: 1.5px solid var(--muted); border-radius: 2px; transform: translateY(.05em); }
.w.tasks li.done { color: color-mix(in srgb, var(--fg) 50%, transparent); text-decoration: line-through; }
.w.tasks li.done::before { background: var(--on); border-color: var(--on); }
.w .cal { display: grid; grid-template-columns: repeat(7, 1fr); gap: .15em; text-align: center; font-size: .85em; font-variant-numeric: tabular-nums; }
.w .cal .dow { color: color-mix(in srgb, var(--fg) 50%, transparent); }
.w .cal .today { background: var(--on); color: var(--on-fg); border-radius: var(--r-sm); font-weight: 600; }
.w h3 { margin: 0 0 .6em; font: 500 .8em/1.4 var(--mono); letter-spacing: .06em; text-transform: uppercase; color: color-mix(in srgb, var(--fg) 65%, transparent); }
.w ul { list-style: none; margin: 0; padding: 0; }
.w li { padding: .2em 0; border: 0; }
.w li a { display: block; font-size: 1em; font-weight: 500; color: var(--fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.slot { display: flex; flex-direction: column; gap: 12px; z-index: 1; }
main.home .slot.under { order: 2; align-items: center; width: 100%; margin-top: 32px; }
.slot:not(.under) { position: fixed; max-width: 320px; }
.slot.tl { top: 16px; left: 16px; }
.slot.tc { top: 16px; left: 50%; transform: translateX(-50%); align-items: center; }
.slot.tr { top: 64px; right: 16px; align-items: flex-end; }
.slot.ml { top: 50%; left: 16px; transform: translateY(-50%); }
.slot.mr { top: 50%; right: 16px; transform: translateY(-50%); align-items: flex-end; }
.slot.bl { bottom: 56px; left: 16px; }
.slot.bc { bottom: 16px; left: 50%; transform: translateX(-50%); align-items: center; }
.slot.br { bottom: 16px; right: 16px; align-items: flex-end; }
@media (max-width: 1100px) { .slot.ml, .slot.mr { position: static; transform: none; max-width: 100%; margin: 16px auto 0; align-items: center; } }
body:has(main.home) footer { position: fixed; left: 16px; bottom: 16px; padding: 0; z-index: 2; }
body:has(main.home) footer a { display: inline-flex; align-items: center; height: 28px; padding: 0 12px; border-radius: var(--r-sm); font-size: 12px; font-weight: 500; color: color-mix(in srgb, var(--fg) 80%, transparent); background: color-mix(in srgb, var(--surface) 72%, transparent); border: 1px solid var(--line); backdrop-filter: blur(20px); text-decoration: none; transition: color var(--t-fast) var(--ease); }
body:has(main.home) footer a:hover { color: var(--fg); }
@media (max-width: 860px) {
  body:has(main.home) { padding-bottom: 64px; }
  .tiles .tile { width: min(var(--tw), 80px); }
  .slot:not(.under) { position: static; transform: none; max-width: 100%; margin: 16px auto 0; align-items: center; }
}
@media (max-width: 560px) {
  main.home { padding-top: 20vh; }
  .w.stats div { padding: .3em .5em; }
  .w.stats div + div { border-left: 0; }
  .tiles .tile { width: min(var(--tw), 76px); }
}
`;

/**
 * A site's name for its tile: the last part of a page title when it reads like a site name ("Inbox - Gmail" is Gmail),
 * a short title as it is, otherwise the host. @param {string} title @param {string} host
 */
export function siteName(title, host) {
  const parts = title.split(/\s+[-|·–—]\s+/).map((x) => x.trim()).filter(Boolean);
  if (parts.length > 1 && parts[parts.length - 1].length <= 20) return parts[parts.length - 1];
  if (parts.length === 1 && title.trim().length <= 20) return title.trim();
  const bare = host.replace(/:\d+$/, '');
  if (/^[\d.]+$|^\[/.test(bare) || !bare.includes('.')) return bare;
  // The name before the domain ending: duckduckgo.com is duckduckgo, en.wikipedia.org is wikipedia.
  const labels = bare.split('.');
  const second = labels.length > 2 && /^(co|com|org|net|gov|ac|edu)$/.test(labels[labels.length - 2]);
  return labels[labels.length - (second ? 3 : 2)] ?? bare;
}

/** @param {keyof typeof ICONS} name */
const svgIcon = (name) => `<svg viewBox="0 0 256 256" aria-hidden="true">${ICONS[name]}</svg>`;

/**
 * The new tab's tiles: pinned shortcuts and most visited sites, each with its saved icon (a data: URL) or first letter.
 * With `editable` (your own session) each has a × to remove it, and a + tile leads to Settings → Home.
 * @param {{ url: string, title: string, host: string, icon: string, pinned: boolean }[]} list
 * @param {string} size @param {boolean} editable
 */
function tiles(list, size, editable) {
  if (!list.length && !editable) return '';
  const tile = (/** @type {typeof list[number]} */ t) => {
    const name = siteName(t.title, t.host);
    const icon = /^data:image\/[a-z+.-]+;base64,[a-z0-9+/=]+$/i.test(t.icon) ? `<img src="${t.icon}" alt="">` : `<span class="initial">${escapeHtml((name[0] ?? '?').toUpperCase())}</span>`;
    const remove = editable ? `<a class="x" href="keiroid://home/remove?n=${NONCE}&amp;u=${encodeURIComponent(t.url)}" title="Remove" aria-label="Remove ${escapeHtml(name)}">${svgIcon('x')}</a>` : '';
    return `<div class="tile"><a class="open" href="${escapeHtml(t.url)}" title="${escapeHtml(t.title || t.host)}"><span class="icon">${icon}</span><span class="name">${escapeHtml(name)}</span></a>${remove}</div>`;
  };
  const add = editable ? `<div class="tile"><a class="open add" href="keiroid://settings/home" title="Add a shortcut"><span class="icon">${svgIcon('plus')}</span><span class="name">Add</span></a></div>` : '';
  return `<nav class="tiles ${size}" aria-label="Shortcuts">${list.map(tile).join('')}${add}</nav>`;
}

/** The text of a time and a date in the user's own format. @param {Date} now @param {import('../shared/home.js').Widget} w */
function clockText(now, w) {
  return {
    time: now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', ...(w.seconds ? { second: '2-digit' } : {}), hour12: w.hour12 }),
    date: now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }),
  };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A month as a grid, Monday first, today marked. @param {Date} now */
function calendarCells(now) {
  const lead = (new Date(now.getFullYear(), now.getMonth(), 1).getDay() + 6) % 7;
  const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => `<span class="dow">${d}</span>`).join('')
    + '<span></span>'.repeat(lead)
    + Array.from({ length: days }, (_, i) => `<span${i + 1 === now.getDate() ? ' class="today"' : ''}>${i + 1}</span>`).join('');
}

/** Whole days from today to a YYYY-MM-DD day (negative once past). @param {string} until @param {Date} now */
export function daysUntil(until, now) {
  const [y, m, d] = until.split('-').map(Number);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((new Date(y, m - 1, d).getTime() - today.getTime()) / 86_400_000);
}

/** @param {number} mb */
export const memoryText = (mb) => (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.round(mb)} MB`);

/**
 * One widget as HTML. Text from your settings and pages is escaped; the clock is filled in again by home.js.
 * @param {import('../shared/home.js').Widget} w
 * @param {{ numbers: Record<string, string>, library?: import('./library.js').Library, system?: ReturnType<NonNullable<PageContext['system']>>, working?: ReturnType<NonNullable<PageContext['working']>> }} data
 */
function widget(w, data) {
  const cls = `w ${w.type} ${w.look} ${w.size}`;
  const list = (/** @type {string} */ title, /** @type {{ url: string, title: string }[]} */ items) => items.length
    ? `<section class="${cls}"><h3>${title}</h3><ul>${items.slice(0, w.count).map((i) => `<li><a href="${escapeHtml(i.url)}">${escapeHtml(siteName(i.title, new URL(i.url).host) || i.url)}</a></li>`).join('')}</ul></section>` : '';
  switch (w.type) {
    case 'stats':
      return w.items.some((k) => /[1-9]/.test(data.numbers[k] ?? '')) ? `<section class="${cls}" aria-label="Today">${w.items.map((k) => `<div><b>${escapeHtml(data.numbers[k] ?? '0')}</b><span>${STAT_ITEMS[k]}</span></div>`).join('')}</section>` : '';
    case 'clock': {
      const { time, date } = clockText(new Date(), w);
      return `<section class="${cls}"><time data-clock data-h12="${w.hour12}" data-seconds="${w.seconds}">${escapeHtml(time)}</time>${w.date ? `<span class="date" data-date>${escapeHtml(date)}</span>` : ''}</section>`;
    }
    case 'note':
      return `<section class="${cls}">${w.text ? `<p>${escapeHtml(w.text)}</p>` : '<a href="keiroid://settings/home">Write a note</a>'}</section>`;
    case 'calendar': {
      const now = new Date();
      return `<section class="${cls}"><h3>${MONTHS[now.getMonth()]} ${now.getFullYear()}</h3><div class="cal">${calendarCells(now)}</div></section>`;
    }
    case 'countdown': {
      if (!w.until) return `<section class="${cls}"><a href="keiroid://settings/home">Pick a day</a></section>`;
      const days = daysUntil(w.until, new Date());
      const what = escapeHtml(w.label || w.until);
      return `<section class="${cls}"><b class="big">${days === 0 ? 'Today' : Math.abs(days)}</b><span>${days === 0 ? what : `${Math.abs(days) === 1 ? 'day' : 'days'} ${days > 0 ? 'to' : 'since'} ${what}`}</span></section>`;
    }
    case 'tasks': {
      const lines = w.text.split('\n').map((l) => l.trim()).filter(Boolean);
      return lines.length ? `<section class="${cls}"><h3>${WIDGET_TYPES.tasks}</h3><ul class="tasks">${lines.map((l) => (/^\[x\]/i.test(l) ? `<li class="done">${escapeHtml(l.replace(/^\[x\]\s*/i, ''))}</li>` : `<li>${escapeHtml(l)}</li>`)).join('')}</ul></section>`
        : `<section class="${cls}"><a href="keiroid://settings/home">Add tasks</a></section>`;
    }
    case 'list': {
      const lines = w.text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 12).map((line) => {
        const [name, address] = line.split('|').map((x) => x.trim());
        const href = address && /^https?:\/\//i.test(address) ? address : /^https?:\/\//i.test(line) ? line : '';
        return href ? `<li><a href="${escapeHtml(href)}">${escapeHtml(address ? name : line)}</a></li>` : `<li>${escapeHtml(line)}</li>`;
      });
      return `<section class="${cls}">${w.label ? `<h3>${escapeHtml(w.label)}</h3>` : ''}${lines.length ? `<ul>${lines.join('')}</ul>` : '<a href="keiroid://settings/home">Add lines</a>'}</section>`;
    }
    case 'system':
      return data.system ? `<section class="${cls}"><h3>${WIDGET_TYPES.system}</h3><div class="kv"><span>Memory</span><b>${memoryText(data.system.memoryMB)}</b></div><div class="kv"><span>CPU</span><b>${Math.round(data.system.cpu)}%</b></div><div class="kv"><span>Tabs</span><b>${data.system.tabs}${data.system.asleep ? ` · ${data.system.asleep} asleep` : ''}</b></div></section>` : '';
    case 'working': {
      const work = data.working;
      if (!work) return '';
      const body = work.agents.length
        ? `<div class="kv"><span>${escapeHtml(work.agents.join(', '))}</span><b>${work.tabs} tab${work.tabs === 1 ? '' : 's'}</b></div>${work.recent.length ? `<ul>${work.recent.map((r) => `<li>${escapeHtml(r.text)}</li>`).join('')}</ul>` : ''}`
        : '<span class="dim">No agent connected</span>';
      return `<section class="${cls}"><h3>${WIDGET_TYPES.working}</h3>${body}</section>`;
    }
    case 'bookmarks':
      return list(WIDGET_TYPES.bookmarks, data.library?.bookmarks().map((b) => ({ url: b.url, title: b.title })) ?? []);
    case 'recent':
      return list(WIDGET_TYPES.recent, data.library?.history('', w.count).map((h) => ({ url: h.url, title: h.title })) ?? []);
    default:
      return '';
  }
}

/** The widgets by place: `under` goes inside the page under the search box, the others are drawn around it. @param {import('../shared/home.js').Widget[]} widgets @param {Parameters<typeof widget>[1]} data */
function widgetSlots(widgets, data) {
  /** @type {Record<string, string>} */
  const slots = {};
  for (const w of widgets) slots[w.slot] = (slots[w.slot] ?? '') + widget(w, data);
  return Object.entries(slots).filter(([, html]) => html).map(([slot, html]) => `<div class="slot ${slot}">${html}</div>`);
}

/**
 * Site icons for a list of links, from the ones saved in the library (a blank square when there is none).
 * @param {import('./library.js').Library} library
 */
function siteIcons(library) {
  /** @type {Map<string, string>} */
  const saved = new Map();
  return (/** @type {string} */ href) => {
    let host = '';
    try { host = new URL(href).host; } catch { return ''; }
    if (!saved.has(host)) saved.set(host, library.icon(host));
    const data = saved.get(host);
    return data ? `<img class="ico" src="${escapeHtml(data)}" alt="">` : '<span class="ico"></span>';
  };
}

/** Per run: change links on keiroid://history and keiroid://bookmarks carry it, so no other page can make one. */
const NONCE = randomUUID();
const DAY = 86_400_000;
/** Rows on a page, and the most one delete takes. Ctrl+A (ui/assets/list.js) stops at the same number. */
const SELECT_MOST = 500;
const RANGES = /** @type {const} */ ([['all', 'All time'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'Last 7 days'], ['month', 'Last 30 days'], ['older', 'Older']]);
const CLEAR = /** @type {const} */ ([['hour', 'Last hour'], ['today', 'Today'], ['week', 'Last 7 days'], ['all', 'All time']]);

/** Start and end times of a named range, local midnight based. @param {string} range @param {number} [now] */
export function rangeBounds(range, now = Date.now()) {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const m = midnight.getTime();
  switch (range) {
    case 'hour': return { from: now - 3_600_000, to: Infinity };
    case 'today': return { from: m, to: Infinity };
    case 'yesterday': return { from: m - DAY, to: m };
    case 'week': return { from: now - 7 * DAY, to: Infinity };
    case 'month': return { from: now - 30 * DAY, to: Infinity };
    case 'older': return { from: 0, to: now - 30 * DAY };
    default: return { from: 0, to: Infinity };
  }
}

/** The filter in a keiroid://history URL, every value checked. @param {URL} url */
function historyFilter(url) {
  const r = url.searchParams.get('r') ?? 'all';
  const range = RANGES.some(([id]) => id === r) ? r : 'all';
  const host = (url.searchParams.get('host') ?? '').toLowerCase().replace(/[^a-z0-9.:\[\]-]/g, '').slice(0, 253);
  const q = (url.searchParams.get('q') ?? '').slice(0, 200);
  const pageNo = Math.min(1000, Math.max(0, Math.floor(Number(url.searchParams.get('p')) || 0)));
  return { range, host, q, pageNo };
}

/** @param {{ range: string, host: string, q: string, pageNo?: number }} f @param {Record<string, string>} [extra] */
const historyHref = (f, extra = {}) => {
  const p = new URLSearchParams();
  if (f.q) p.set('q', f.q);
  if (f.range !== 'all') p.set('r', f.range);
  if (f.host) p.set('host', f.host);
  if (f.pageNo) p.set('p', String(f.pageNo));
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  const qs = p.toString();
  return `keiroid://history${qs ? `?${qs}` : ''}`;
};

/**
 * keiroid://history/delete and /clear: GET forms and links from the history page. They need the per-run nonce, which only
 * the user's own history page carries: web pages can't read or frame keiroid:// pages, agent sessions get no history pages,
 * and keiroid:// URLs are never saved in history. (Electron gives protocol handlers no referrer to check.)
 * @param {URL} url @param {PageContext} ctx
 */
async function historyAction(url, ctx) {
  const back = historyHref(historyFilter(url));
  if (url.searchParams.get('n') !== NONCE) {
    return page('Not allowed', '<p class="note">This link only works from the history page.</p>', ctx);
  }
  const library = ctx.library;
  if (!library) return notFound(ctx);
  let removed = 0;
  const f = historyFilter(url);
  const bounds = rangeBounds(f.range);
  if (url.pathname === '/delete') {
    const what = url.searchParams.get('do');
    if (what === 'selected') removed = library.deleteUrls(url.searchParams.getAll('u').filter((u) => /^https?:\/\//.test(u)).slice(0, SELECT_MOST));
    else if (what === 'site' && f.host) removed = library.deleteWhere({ host: f.host });
    else if (what === 'shown' && (f.q || f.host || f.range !== 'all')) removed = library.deleteWhere({ q: f.q, host: f.host, from: bounds.from, to: bounds.to });
  } else if (url.pathname === '/clear') {
    const since = url.searchParams.get('since') ?? 'hour';
    const from = CLEAR.some(([id]) => id === since) ? rangeBounds(since).from : Date.now() - 3_600_000;
    if (url.searchParams.get('history') === '1') library.clearHistory(from);
    const cookies = url.searchParams.get('cookies') === '1';
    const cache = url.searchParams.get('cache') === '1';
    if ((cookies || cache) && ctx.clearData) await ctx.clearData(from, { cookies, cache });
  }
  const to = new URL(back);
  if (removed) to.searchParams.set('removed', String(removed));
  return new Response(null, { status: 302, headers: { Location: to.toString() } });
}

/** Agent history: a card per session, a line per action. */
const AGENT_STYLE = `
.run { margin: 0 0 8px; border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--surface); overflow: hidden; }
.run summary { list-style: none; display: flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 12px 0 8px; cursor: pointer; }
.run summary::-webkit-details-marker { display: none; }
.run summary:hover { background: color-mix(in srgb, var(--fg) 5%, transparent); }
.run summary svg { width: 12px; height: 12px; margin: 0 2px; flex: none; fill: var(--muted); transition: transform .12s; }
.run[open] summary svg { transform: rotate(90deg); }
.run summary b { font-weight: 600; white-space: nowrap; }
.run .facts { flex: 1; min-width: 0; color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.run em { font-style: normal; font-weight: 500; font-size: 12px; color: var(--danger); white-space: nowrap; }
.run .forget { display: grid; place-items: center; width: 24px; height: 24px; border-radius: var(--r-sm); opacity: 0; } .run summary:hover .forget, .run .forget:focus-visible { opacity: 1; } .run .forget:hover { background: color-mix(in srgb, var(--danger) 14%, transparent); }
.run[open] summary .forget svg, .run .forget svg { width: 14px; height: 14px; transform: none; } .run .forget:hover svg { fill: var(--danger); }
.wipe { position: relative; } .wipe summary { list-style: none; cursor: pointer; } .wipe summary::-webkit-details-marker { display: none; }
.wipe div { position: absolute; right: 0; top: calc(100% + 4px); z-index: 2; min-width: 160px; padding: 4px; border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--surface); }
.wipe div a { display: block; padding: 0 8px; line-height: 32px; border-radius: var(--r-sm); color: var(--fg); font-size: 13px; } .wipe div a:hover { background: color-mix(in srgb, var(--fg) 8%, transparent); } .wipe div a:last-child { color: var(--danger); }
.run .when, .did .took { color: var(--muted); font: var(--label); white-space: nowrap; }
.run ol { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--line); }
.did { display: grid; grid-template-columns: 64px 16px minmax(0, 1fr) auto 56px; align-items: start; gap: 12px; padding: 8px 12px; font-size: 13px; line-height: 20px; }
.did + .did { border-top: 1px solid color-mix(in srgb, var(--line) 50%, transparent); }
.did:hover { background: color-mix(in srgb, var(--fg) 4%, transparent); }
.did > svg { width: 16px; height: 16px; margin-top: 2px; fill: var(--muted); }
.did.bad > svg { fill: var(--danger); }
.did .when, .did .took, .did .site { line-height: 20px; }
.did .took { text-align: right; }
.did .what { min-width: 0; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.did .what b { font-weight: 600; }
.did .what small { display: block; color: var(--muted); font-size: 12px; white-space: normal; overflow-wrap: anywhere; }
.did .site { max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 12px; }
@media (max-width: 760px) {
  .did { grid-template-columns: 16px minmax(0, 1fr) auto; }
  .did .when, .did .site { display: none; }
}
`;

const LIB_STYLE = `
main.lib { max-width: none; padding: 0; display: grid; grid-template-columns: 224px minmax(0, 1fr); min-height: 100vh; }
body:has(main.lib) footer { display: none; }
.rail { position: sticky; top: 0; height: 100vh; overflow-y: auto; display: flex; flex-direction: column; gap: 1px; padding: 12px 8px; background: var(--surface); border-right: 1px solid var(--line); font-size: 13px; }
.brand { display: flex; align-items: center; gap: 8px; height: 40px; padding: 0 8px; margin-bottom: 8px; font: 700 16px/1 var(--display); letter-spacing: -0.03em; color: var(--fg); }
.brand img { width: 16px; height: 16px; }
.rail a { display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 8px; border-radius: var(--r-sm); color: var(--fg); text-decoration: none !important; min-width: 0; }
.rail a span:first-of-type { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rail a:hover { background: color-mix(in srgb, var(--fg) 8%, transparent); }
.rail a.on { background: color-mix(in srgb, var(--fg) 12%, transparent); font-weight: 600; }
.rail svg, .lrow svg, .btn svg { width: 16px; height: 16px; flex: none; fill: currentColor; }
.rail a svg { color: var(--muted); } .rail a.on svg { color: var(--on); }
.rail .count { color: var(--muted); font: var(--label); }
.rail h4 { margin: 16px 8px 8px; font: var(--label); letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
.rail hr { width: 100%; margin: 8px 0; border: 0; border-top: 1px solid var(--line); }
.clear { margin-top: auto; padding-top: 8px; border-top: 1px solid var(--line); }
.clear summary { list-style: none; cursor: pointer; height: 28px; display: flex; align-items: center; gap: 8px; padding: 0 8px; border-radius: var(--r-sm); color: var(--fg); }
.clear summary::-webkit-details-marker { display: none; }
.clear summary:hover, .clear[open] summary { background: color-mix(in srgb, var(--fg) 8%, transparent); }
.clear summary svg { width: 16px; height: 16px; fill: var(--muted); }
.clear form { display: flex; flex-direction: column; gap: 8px; padding: 8px; }
.clear label { display: flex; align-items: center; gap: 8px; color: var(--fg); cursor: pointer; }
select, .field { height: 28px; border-radius: var(--r-sm); border: 1px solid var(--line); background: var(--raised); color: var(--fg); font: inherit; font-size: 13px; padding: 0 8px; }
.content { min-width: 0; width: 100%; max-width: 1080px; margin: 0 auto; padding: 24px 32px 48px; }
.head { display: flex; align-items: center; gap: 16px; min-height: 36px; }
.head h1 { margin: 0; min-width: 0; font: 700 28px/1.2 var(--display); letter-spacing: -0.035em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.head form { flex: 1 0 200px; max-width: 420px; margin-left: auto; position: relative; }
.trail { display: flex; align-items: center; gap: 8px; min-width: 0; margin-bottom: 4px; color: var(--muted); font-size: 13px; line-height: 20px; }
.trail a { min-width: 24px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); } .trail a:hover { color: var(--fg); text-decoration: none; }
.head form svg { position: absolute; left: 8px; top: 8px; width: 16px; height: 16px; fill: var(--muted); pointer-events: none; }
.head input { height: 32px; padding-left: 32px; font-size: 13px; background: var(--surface); }
.btn { height: 32px; padding: 0 12px; gap: 8px; border-radius: var(--r-sm); border: 1px solid var(--line); background: var(--raised); color: var(--fg); font: 500 13px/1 var(--sans); cursor: pointer; display: inline-flex; align-items: center; text-decoration: none !important; white-space: nowrap; }
.btn:hover { background: color-mix(in srgb, var(--fg) 8%, var(--raised)); }
.btn.primary { background: var(--fg); border-color: var(--fg); color: var(--bg); }
.btn.danger { color: var(--danger); }
.bar { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 8px; height: 44px; margin-top: 12px; background: var(--bg); border-bottom: 1px solid var(--line); }
.bar .total { flex: 1; color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
form:not(:has(input[name=u]:checked, input[name=id]:checked)) .delsel { opacity: .4; pointer-events: none; }
.content > form:not(.hsearch) { display: block; }
.lrow { display: grid; grid-template-columns: 16px minmax(0, 1fr) auto auto; align-items: center; gap: 12px; min-height: 36px; padding: 0 8px; border-radius: var(--r-sm); }
.lrow.h { grid-template-columns: 16px 40px minmax(0, 1fr) auto 28px; }
.lrow.v { grid-template-columns: 40px minmax(0, 1fr) auto auto; }
.lrow + .lrow, .day + .lrow { border-top: 1px solid color-mix(in srgb, var(--line) 50%, transparent); }
.lrow:hover { background: color-mix(in srgb, var(--fg) 5%, transparent); }
.lrow:has(input:checked) { background: color-mix(in srgb, var(--on) 12%, transparent); }
.lrow input[type=checkbox], .clear input[type=checkbox] { flex: none; width: 16px; height: 16px; margin: 0; padding: 0; border-radius: var(--r-sm); accent-color: var(--on); cursor: pointer; }
.lrow a:hover { text-decoration: none; }
.lrow a.t:hover span { color: var(--accent); }
.lrow a.site:hover { color: var(--fg); }
.lrow .when { color: var(--muted); font: var(--label); white-space: nowrap; }
.lrow .t { display: flex; align-items: center; gap: 12px; min-width: 0; color: var(--fg); font-size: 13px; }
.lrow .t span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lrow .t small { flex: none; max-width: 40%; color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lrow .ico { width: 16px; height: 16px; flex: none; border-radius: var(--r-sm); }
.lrow span.ico { background: var(--raised); box-shadow: inset 0 0 0 1px var(--line); }
.lrow .t svg { color: var(--muted); }
.lrow .site { color: var(--muted); font-size: 12px; max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.acts { display: flex; gap: 2px; opacity: 0; }
.lrow:hover .acts, .acts:focus-within, .lrow .x:focus-visible { opacity: 1; }
.x, .acts a { width: 28px; height: 28px; display: grid; place-items: center; border-radius: var(--r-sm); color: var(--muted); text-decoration: none !important; }
.lrow.h .x { opacity: 0; } .lrow.h:hover .x { opacity: 1; }
.x:hover, .acts a:hover { background: color-mix(in srgb, var(--fg) 10%, transparent); color: var(--fg); }
.x.del:hover, .acts a.del:hover { background: color-mix(in srgb, var(--danger) 14%, transparent); color: var(--danger); }
.x svg, .acts svg { width: 16px; height: 16px; fill: currentColor; }
.editrow { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px; border-radius: var(--r-sm); background: color-mix(in srgb, var(--on) 8%, transparent); box-shadow: inset 0 0 0 1px var(--on); }
.editrow .field { flex: 1 1 200px; height: 32px; }
.day { margin: 24px 8px 8px; font: var(--label); letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
.more { display: flex; justify-content: center; margin: 24px 0; }
.removed { margin: 8px 0 0; color: var(--good); font-size: 12px; }
.empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 64px 0; color: var(--muted); }
.empty svg { width: 32px; height: 32px; fill: var(--muted); }
@media (max-width: 760px) {
  main.lib { grid-template-columns: 184px minmax(0, 1fr); }
  .content { padding: 16px; }
  .head { flex-wrap: wrap; } .head form { flex-basis: 100%; max-width: none; }
  .lrow.h { grid-template-columns: 16px minmax(0, 1fr) 28px; } .lrow .when, .lrow .site, .lrow .t small { display: none; }
  .lrow.v { grid-template-columns: 40px minmax(0, 1fr); } .lrow.v .when { display: block; }
  .acts { opacity: 1; }
}
/* Very narrow: the sidebar folds to its icons, and opens over the list while you point at it or tab into it. */
@media (max-width: 560px) {
  main.lib { grid-template-columns: 56px minmax(0, 1fr); }
  .rail { z-index: 3; width: 56px; overflow-x: hidden; padding-inline: 12px; transition: width 160ms ease; }
  .rail:hover, .rail:has(:focus-visible, .clear[open]) { width: 224px; box-shadow: 0 0 0 1px var(--line); }
  .rail:not(:hover, :has(:focus-visible, .clear[open])) :is(h4, .sub, a:not(:has(svg)), .count) { display: none; }
  .rail:not(:hover, :has(:focus-visible, .clear[open])) :is(.brand, a, summary) { overflow: hidden; font-size: 0; gap: 0; }
  .rail:not(:hover, :has(:focus-visible, .clear[open])) a { padding-left: 8px !important; }
}
@media (prefers-reduced-motion: reduce) { .rail { transition: none; } }
`;

/** An icon from icons.js, drawn in the page. @param {keyof typeof ICONS} name */
const icon = (name) => `<svg viewBox="0 0 256 256" aria-hidden="true">${ICONS[name]}</svg>`;

/** The library's own pages, in the sidebar of each. @param {'history' | 'history/agents' | 'bookmarks'} on */
function libNav(on) {
  /** @type {[string, string, keyof typeof ICONS][]} */
  const links = [['history', 'History', 'history'], ['history/agents', 'Agent history', 'agent'], ['bookmarks', 'Bookmarks', 'bookmark']];
  return `<div class="brand"><img src="keiroid://assets/logo.svg" alt="">Library</div>${links.map(([id, label, ic]) => `<a href="keiroid://${id}" title="${label}"${on === id ? ' class="on" aria-current="page"' : ''}>${icon(ic)}<span>${label}</span></a>`).join('')}<hr>`;
}

const notFound = (/** @type {PageContext} */ ctx) => page('Not found', '<p class="note">This page does not exist.</p>', ctx);

/** keiroid://history: ranges and sites in the sidebar, the list by day with select and delete, and clear browsing data. @param {URL} url @param {PageContext} ctx */
function historyPage(url, ctx) {
  const library = ctx.library;
  if (!library) return notFound(ctx);
  const f = historyFilter(url);
  const bounds = rangeBounds(f.range);
  const filter = { q: f.q, host: f.host, from: bounds.from, to: bounds.to };
  const PAGE = SELECT_MOST;
  const { entries, total } = library.browse(filter, f.pageNo * PAGE, PAGE);
  const keep = { q: f.q, r: f.range === 'all' ? '' : f.range, host: f.host };
  const del = (/** @type {Record<string, string>} */ extra) => `keiroid://history/delete?${new URLSearchParams({ n: NONCE, ...Object.fromEntries(Object.entries(keep).filter(([, v]) => v)), ...extra })}`;

  const rail = `<aside class="rail">${libNav('history')}${RANGES.map(([id, label]) => `<a href="${escapeHtml(historyHref({ ...f, range: id, pageNo: 0 }))}"${f.range === id ? ' class="on" aria-current="true"' : ''}><span>${label}</span></a>`).join('')}
<div class="sub"><h4>Sites</h4>${library.hosts({ from: bounds.from, to: bounds.to }, 10).map((h) => `<a href="${escapeHtml(historyHref({ ...f, host: f.host === h.host ? '' : h.host, pageNo: 0 }))}"${f.host === h.host ? ' class="on"' : ''}><span>${escapeHtml(h.host.replace(/^www\./, ''))}</span><span class="count">${h.visits}</span></a>`).join('')}</div>
<details class="clear"><summary>${icon('trash')}Clear browsing data</summary><form action="keiroid://history/clear">${hiddenFields({ n: NONCE, ...keep })}
<select name="since" aria-label="Time range">${CLEAR.map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select>
<label><input type="checkbox" name="history" value="1" checked> History</label>
<label><input type="checkbox" name="cookies" value="1"> All cookies and site data</label>
<label><input type="checkbox" name="cache" value="1"> All cached files</label>
<button class="btn danger" type="submit">Clear</button></form></details></aside>`;

  const search = searchBox('keiroid://history', 'Search history', f.q, { r: keep.r, host: f.host });
  const removed = Number(url.searchParams.get('removed')) || 0;
  const filtered = Boolean(f.q || f.host || f.range !== 'all');
  const bar = `<div class="bar"><span class="total">${total.toLocaleString('en-US')} ${total === 1 ? 'page' : 'pages'}${f.host ? ` on ${escapeHtml(f.host)}` : ''}</span>
<button class="btn delsel" type="submit">Delete selected</button>
${f.host ? `<a class="btn danger" href="${escapeHtml(del({ do: 'site' }))}">Delete all from ${escapeHtml(f.host.replace(/^www\./, ''))}</a>` : filtered && total ? `<a class="btn danger" href="${escapeHtml(del({ do: 'shown' }))}">Delete these ${total.toLocaleString('en-US')}</a>` : ''}</div>`;

  const iconFor = siteIcons(library);
  /** @type {Map<string, string[]>} */
  const days = new Map();
  for (const e of entries) {
    const d = new Date(e.lastAt);
    const day = d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
    const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const host = hostName(e.url);
    days.set(day, [...(days.get(day) ?? []), `<label class="lrow h"><input type="checkbox" name="u" value="${escapeHtml(e.url)}" aria-label="Select"><span class="when">${time}</span><a class="t" href="${escapeHtml(e.url)}" title="${escapeHtml(e.url)}">${iconFor(e.url)}<span>${escapeHtml(e.title || e.url)}</span></a><a class="site" href="${escapeHtml(historyHref({ ...f, host: new URL(e.url).host, pageNo: 0 }))}">${escapeHtml(host)}</a><a class="x del" href="${escapeHtml(del({ do: 'selected', u: e.url }))}" aria-label="Delete" title="Delete">${icon('x')}</a></label>`]);
  }
  const list = entries.length ? [...days].map(([day, rows]) => `<h3 class="day">${escapeHtml(day)}</h3>${rows.join('')}`).join('') : empty('history', filtered ? 'Nothing found' : 'No history yet');
  const more = (f.pageNo + 1) * PAGE < total ? `<div class="more"><a class="btn" href="${escapeHtml(historyHref({ ...f, pageNo: f.pageNo + 1 }))}">Show more</a></div>` : '';
  const main = `<section class="content"><div class="head"><h1>History</h1>${search}</div>${removed ? `<p class="removed">Deleted ${removed.toLocaleString('en-US')}.</p>` : ''}<form action="keiroid://history/delete" autocomplete="off">${hiddenFields({ n: NONCE, do: 'selected', ...keep })}${bar}${list}</form>${more}</section>`;
  return page('History', `${rail}${main}`, ctx, { css: LIB_STYLE, script: 'list.js', html: '', mainClass: 'lib', footer: '' });
}

/**
 * keiroid://history/agents: what agents did, in sessions (one agent, no long pause), newest first: each action with the
 * page, the control, how long it took and why it failed. `v=problems` keeps only what failed or was refused, `v=pages`
 * lists the pages visited. /agents/clear (with the nonce) forgets it all. Never shown to agents: like history, it reaches
 * keiroid:// pages in the user's session only.
 * @param {URL} url @param {PageContext} ctx
 */
function agentHistoryPage(url, ctx) {
  const library = ctx.library;
  if (!library) return notFound(ctx);
  let cleared = -1;
  if (url.pathname === '/agents/clear') {
    if (url.searchParams.get('n') !== NONCE) return page('Not allowed', '<p class="note">This link only works from the history page.</p>', ctx);
    const time = (/** @type {string} */ name) => Number(url.searchParams.get(name)) || undefined;
    const hours = time('hours');
    const which = { agent: url.searchParams.get('of')?.slice(0, 80) || undefined, from: hours ? Date.now() - hours * 3_600_000 : time('from'), to: time('to') };
    cleared = library.clearAgentHistory(which);
    ctx.agentsCleared?.(which);
  }
  const q = (url.searchParams.get('q') ?? '').slice(0, 200);
  const who = (url.searchParams.get('a') ?? '').slice(0, 80);
  const asked = url.searchParams.get('v') ?? '';
  const view = asked === 'problems' || asked === 'pages' ? asked : '';
  const pageNo = Math.min(1000, Math.max(0, Math.floor(Number(url.searchParams.get('p')) || 0)));
  const href = (/** @type {{ a?: string, v?: string, p?: number }} */ to) => {
    const { a = who, v = view, p = 0 } = to;
    return escapeHtml(`keiroid://history/agents?${new URLSearchParams({ ...(q ? { q } : {}), ...(a ? { a } : {}), ...(v ? { v } : {}), ...(p ? { p: String(p) } : {}) })}`);
  };
  const totals = library.agentTotals();
  const mine = who ? totals.filter((t) => t.agent === who) : totals;
  const sum = (/** @type {'actions' | 'problems'} */ key) => mine.reduce((n, t) => n + t[key], 0);
  const link = (/** @type {string} */ to, /** @type {boolean} */ on, /** @type {string} */ label, /** @type {number | undefined} */ count) => `<a href="${to}"${on ? ' class="on" aria-current="true"' : ''}><span>${escapeHtml(label)}</span>${count === undefined ? '' : `<span class="count">${count.toLocaleString('en-US')}</span>`}</a>`;
  const rail = `<aside class="rail">${libNav('history/agents')}${link(href({ v: '' }), view === '', 'Everything', sum('actions'))}${link(href({ v: 'problems' }), view === 'problems', 'Problems', sum('problems'))}${link(href({ v: 'pages' }), view === 'pages', 'Pages visited', undefined)}
<h4>Agents</h4>${link(href({ a: '' }), !who, 'All agents', undefined)}${totals.map((t) => link(href({ a: t.agent }), who === t.agent, t.agent, t.actions)).join('')}</aside>`;

  /** A link that deletes part of it, staying on this agent. @param {Record<string, string | number>} which */
  const forget = (which) => escapeHtml(`keiroid://history/agents/clear?${new URLSearchParams({ n: NONCE, ...(who ? { a: who, of: who } : {}), ...Object.fromEntries(Object.entries(which).map(([k, v]) => [k, String(v)])) })}`);
  const iconFor = siteIcons(library);
  const day = (/** @type {number} */ at) => new Date(at).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
  const time = (/** @type {number} */ at, seconds = false) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
  /** Rows under a heading for each day. @template T @param {T[]} items @param {(item: T) => number} at @param {(item: T) => string} draw */
  const byDay = (items, at, draw) => {
    /** @type {Map<string, string[]>} */
    const days = new Map();
    for (const item of items) days.set(day(at(item)), [...(days.get(day(at(item))) ?? []), draw(item)]);
    return [...days].map(([name, rows]) => `<h3 class="day">${escapeHtml(name)}</h3>${rows.join('')}`).join('');
  };

  const PAGE = 300;
  let list = '';
  let total = 0;
  if (view === 'pages') {
    const visits = library.agentVisits(q, 500).filter((v) => !who || v.agent === who);
    total = visits.length;
    list = byDay(visits, (v) => v.at, (v) => `<div class="lrow v"><span class="when">${time(v.at)}</span><a class="t" href="${escapeHtml(v.url)}" title="${escapeHtml(v.url)}">${iconFor(v.url)}<span>${escapeHtml(v.title || v.url)}</span></a><span class="site">${escapeHtml(v.agent)}</span><span class="site">${escapeHtml(hostName(v.url))}</span></div>`);
  } else {
    const found = library.agentActions({ q, agent: who, problems: view === 'problems' }, pageNo * PAGE, PAGE);
    total = found.total;
    const step = (/** @type {import('../shared/timeline.js').LogEntry} */ e) => {
      const { verb, object, icon: ic } = describeAction(e);
      const bad = e.result === 'ok' ? '' : e.result === 'denied' ? 'Not done' : 'Failed';
      const where = e.url && /^https?:/.test(e.url) ? `<a class="site" href="${escapeHtml(e.url)}" title="${escapeHtml(e.title ? `${e.title}\n${e.url}` : e.url)}">${escapeHtml(e.site || hostName(e.url))}</a>` : '<span class="site"></span>';
      return `<li class="did${bad ? ' bad' : ''}"><span class="when">${time(e.at, true)}</span>${icon(/** @type {keyof typeof ICONS} */ (ic))}<span class="what"><b>${escapeHtml(verb)}</b>${object ? ` <span title="${escapeHtml(object)}">${escapeHtml(object)}</span>` : ''}${bad || e.note ? `<small>${bad ? `<em>${bad}</em> ` : ''}${escapeHtml(e.note ?? '')}</small>` : ''}</span>${where}<span class="took">${e.ms === undefined ? '' : duration(e.ms)}</span></li>`;
    };
    list = byDay(sessions(found.entries), (s) => s.end, (s) => {
      const sites = [...new Set(s.entries.map((e) => e.site).filter(Boolean))];
      const facts = [`${s.entries.length} ${s.entries.length === 1 ? 'action' : 'actions'}`, sites.length > 2 ? `${sites.length} sites` : sites.join(', '), duration(Math.max(s.end - s.start, s.entries[0].ms ?? 0))].filter(Boolean);
      const wrong = s.denied + s.errors;
      return `<details class="run" open><summary>${icon('right')}<b>${escapeHtml(s.agent)}</b><span class="facts">${escapeHtml(facts.join(' · '))}</span>${wrong ? `<em>${wrong} ${wrong === 1 ? 'problem' : 'problems'}</em>` : ''}<span class="when">${time(s.start)}${time(s.end) === time(s.start) ? '' : `–${time(s.end)}`}</span><a class="forget" href="${forget({ of: s.agent, from: s.start, to: s.end })}" title="Delete this session" aria-label="Delete this session">${icon('trash')}</a></summary><ol>${s.entries.slice().reverse().map(step).join('')}</ol></details>`;
    });
  }
  const nothing = view === 'problems' ? 'No problems' : q || who ? 'Nothing found' : 'No agent activity yet';
  const noun = view === 'pages' ? (total === 1 ? 'page' : 'pages') : view === 'problems' ? (total === 1 ? 'problem' : 'problems') : (total === 1 ? 'action' : 'actions');
  const bar = `<div class="bar"><span class="total">${total.toLocaleString('en-US')} ${noun}</span>${totals.length || total ? `<details class="wipe"><summary class="btn danger">Delete${who ? ` ${escapeHtml(who)}` : ''}</summary><div>${/** @type {const} */ ([[1, 'Last hour'], [24, 'Last 24 hours'], [168, 'Last 7 days'], [0, 'Everything']]).map(([hours, label]) => `<a href="${forget(hours ? { hours } : {})}">${label}</a>`).join('')}</div></details>` : ''}</div>`;
  const search = searchBox('keiroid://history/agents', 'Search agent history', q, { a: who, v: view });
  const more = view !== 'pages' && (pageNo + 1) * PAGE < total ? `<div class="more"><a class="btn" href="${href({ p: pageNo + 1 })}">Show older</a></div>` : '';
  const main = `<section class="content"><div class="head"><h1>Agent history</h1>${search}</div>${cleared >= 0 ? `<p class="removed">Deleted ${cleared.toLocaleString('en-US')}.</p>` : ''}${bar}${list || empty('agent', nothing)}${more}</section>`;
  return page('Agent history', `${rail}${main}`, ctx, { css: LIB_STYLE + AGENT_STYLE, html: '', mainClass: 'lib', footer: '' });
}

/** @param {Record<string, string>} fields */
const hiddenFields = (fields) => Object.entries(fields).filter(([, v]) => v).map(([k, v]) => `<input type="hidden" name="${k}" value="${escapeHtml(v)}">`).join('');

/** The search box in a library page's header. @param {string} action @param {string} label @param {string} q @param {Record<string, string>} keep */
const searchBox = (action, label, q, keep) => `<form class="hsearch" action="${action}">${hiddenFields(keep)}${icon('search')}<input name="q" value="${escapeHtml(q)}" autofocus autocomplete="off" placeholder="${label}" aria-label="${label}"></form>`;

/** @param {keyof typeof ICONS} ic @param {string} text */
const empty = (ic, text) => `<div class="empty">${icon(ic)}<span>${text}</span></div>`;

/** A folder path from a URL, tidied like editBookmark() tidies it. @param {string | null} value */
const folderParam = (value) => (value ?? '').split('/').map((part) => part.trim()).filter(Boolean).join('/').slice(0, 200);

/** @param {{ f: string, q?: string }} where @param {Record<string, string>} [extra] */
function bookmarksHref(where, extra = {}) {
  const p = new URLSearchParams();
  if (where.f) p.set('f', where.f);
  if (where.q) p.set('q', where.q);
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  const qs = p.toString();
  return `keiroid://bookmarks${qs ? `?${qs}` : ''}`;
}

/** Every folder, its parents included, with how many bookmarks are in it and below it. @param {{ folder: string }[]} marks */
export function folderTree(marks) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const b of marks) {
    const parts = b.folder.split('/').filter(Boolean);
    for (let i = 1; i <= parts.length; i++) {
      const path = parts.slice(0, i).join('/');
      counts.set(path, (counts.get(path) ?? 0) + 1);
    }
  }
  return [...counts].sort(([a], [b]) => a.localeCompare(b, 'en', { sensitivity: 'base' })).map(([path, count]) => ({ path, name: path.split('/').pop() ?? path, depth: path.split('/').length - 1, count }));
}

/**
 * keiroid://bookmarks/edit and /delete: GET forms and links from the bookmarks page, with the per-run nonce like history's.
 * @param {URL} url @param {PageContext} ctx
 */
function bookmarksAction(url, ctx) {
  const library = ctx.library;
  if (!library) return notFound(ctx);
  if (url.searchParams.get('n') !== NONCE) return page('Not allowed', '<p class="note">This link only works from the bookmarks page.</p>', ctx);
  const back = { f: folderParam(url.searchParams.get('f')), q: (url.searchParams.get('q') ?? '').slice(0, 200) };
  const ids = url.searchParams.getAll('id').map(Number).filter((id) => Number.isInteger(id) && id > 0).slice(0, SELECT_MOST);
  const extra = /** @type {Record<string, string>} */ ({});
  if (url.pathname === '/delete') {
    const removed = library.deleteBookmarks(ids);
    if (removed) extra.removed = String(removed);
  } else if (url.pathname === '/edit' && ids.length === 1) {
    const title = (url.searchParams.get('title') ?? '').slice(0, 500);
    library.editBookmark(ids[0], { title, folder: folderParam(url.searchParams.get('folder')) });
  }
  return new Response(null, { status: 302, headers: { Location: bookmarksHref(back, extra) } });
}

/** keiroid://bookmarks: folders in the sidebar; the open folder's subfolders and bookmarks, search, edit, move and delete. @param {URL} url @param {PageContext} ctx */
function bookmarksPage(url, ctx) {
  const library = ctx.library;
  if (!library) return notFound(ctx);
  const marks = library.bookmarks();
  const folders = folderTree(marks);
  const known = new Set(folders.map((x) => x.path));
  const f = known.has(folderParam(url.searchParams.get('f'))) ? folderParam(url.searchParams.get('f')) : '';
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 200);
  const editing = Number(url.searchParams.get('edit')) || 0;
  const where = { f, q };
  const iconFor = siteIcons(library);
  const change = (/** @type {string} */ action, /** @type {Record<string, string>} */ extra) => `keiroid://bookmarks/${action}?${new URLSearchParams({ n: NONCE, ...(f ? { f } : {}), ...(q ? { q } : {}), ...extra })}`;

  const rail = `<aside class="rail">${libNav('bookmarks')}<a href="keiroid://bookmarks"${!f ? ' class="on" aria-current="true"' : ''}>${icon('star')}<span>All bookmarks</span><span class="count">${marks.length}</span></a>
${folders.map((x) => `<a href="${escapeHtml(bookmarksHref({ f: x.path }))}" style="padding-left: calc(8px + ${x.depth} * 16px)"${f === x.path ? ' class="on" aria-current="true"' : ''} title="${escapeHtml(x.path)}">${icon(f === x.path ? 'folderOpen' : 'folder')}<span>${escapeHtml(x.name)}</span><span class="count">${x.count}</span></a>`).join('')}</aside>`;

  const lower = q.toLowerCase();
  const shown = q
    ? marks.filter((b) => b.title.toLowerCase().includes(lower) || b.url.toLowerCase().includes(lower))
    : marks.filter((b) => b.folder === f);
  const subfolders = q ? [] : folders.filter((x) => x.depth === (f ? f.split('/').length : 0) && (!f || x.path.startsWith(`${f}/`)));
  const added = (/** @type {number} */ at) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const folderOptions = `<datalist id="folders">${folders.map((x) => `<option value="${escapeHtml(x.path)}"></option>`).join('')}</datalist>`;

  const folderRows = subfolders.map((x) => `<div class="lrow"><span></span><a class="t" href="${escapeHtml(bookmarksHref({ f: x.path }))}">${icon('folder')}<span>${escapeHtml(x.name)}</span></a><span class="when">${x.count} ${x.count === 1 ? 'bookmark' : 'bookmarks'}</span><span class="acts"></span></div>`);
  const markRows = shown.map((b) => {
    if (b.id === editing) {
      return `<div class="editrow" id="edit"><input class="field" form="edit-${b.id}" name="title" value="${escapeHtml(b.title)}" placeholder="Name" aria-label="Name" autofocus><input class="field" form="edit-${b.id}" name="folder" value="${escapeHtml(b.folder)}" list="folders" placeholder="Folder" aria-label="Folder"><button class="btn primary" form="edit-${b.id}" type="submit">Save</button><a class="btn" href="${escapeHtml(bookmarksHref(where))}">Cancel</a></div>`;
    }
    const where2 = q && b.folder ? `<small>${escapeHtml(b.folder)}</small>` : `<small>${escapeHtml(hostName(b.url))}</small>`;
    return `<label class="lrow"><input type="checkbox" name="id" value="${b.id}" aria-label="Select"><a class="t" href="${escapeHtml(b.url)}" title="${escapeHtml(b.url)}">${iconFor(b.url)}<span>${escapeHtml(b.title || b.url)}</span>${where2}</a><span class="when">${added(b.addedAt)}</span><span class="acts"><a href="${escapeHtml(bookmarksHref(where, { edit: String(b.id) }))}#edit" aria-label="Edit" title="Edit">${icon('pencil')}</a><a class="del" href="${escapeHtml(change('delete', { id: String(b.id) }))}" aria-label="Delete" title="Delete">${icon('trash')}</a></span></label>`;
  });
  const editForm = editing ? `<form id="edit-${editing}" action="keiroid://bookmarks/edit">${hiddenFields({ n: NONCE, id: String(editing), f, q })}</form>` : '';

  // The folders above this one, on their own line: a deep path never pushes the title or the search box off the page.
  const parents = f.split('/').slice(0, -1).map((part, i, all) => ({ name: part, path: all.slice(0, i + 1).join('/') }));
  const trail = f ? `<nav class="trail" aria-label="Folder path">${[{ name: 'Bookmarks', path: '' }, ...parents].map((x) => `<a href="${escapeHtml(x.path ? bookmarksHref({ f: x.path }) : 'keiroid://bookmarks')}" title="${escapeHtml(x.name)}">${escapeHtml(x.name)}</a>`).join('<span>/</span>')}</nav>` : '';
  const title = f.split('/').at(-1) || 'Bookmarks';
  const count = shown.length;
  const removed = Number(url.searchParams.get('removed')) || 0;
  const bar = `<div class="bar"><span class="total">${count.toLocaleString('en-US')} ${count === 1 ? 'bookmark' : 'bookmarks'}${q ? ' found' : ''}</span><button class="btn delsel" type="submit">Delete selected</button></div>`;
  const list = folderRows.length || markRows.length ? folderRows.join('') + markRows.join('') : empty('bookmark', q ? 'Nothing found' : marks.length ? 'This folder is empty' : 'No bookmarks yet');
  const main = `<section class="content">${trail}<div class="head"><h1 title="${escapeHtml(title)}">${escapeHtml(title)}</h1>${searchBox('keiroid://bookmarks', 'Search bookmarks', q, { f })}</div>${removed ? `<p class="removed">Deleted ${removed.toLocaleString('en-US')}.</p>` : ''}<form action="keiroid://bookmarks/delete" autocomplete="off">${hiddenFields({ n: NONCE, f, q })}${bar}${list}</form>${editForm}${folderOptions}</section>`;
  return page('Bookmarks', `${rail}${main}`, ctx, { css: LIB_STYLE, script: 'list.js', html: '', mainClass: 'lib', footer: '' });
}

const READER_STYLE = `
main.reader { max-width: 700px; padding-top: 48px; }
.reader .source { color: var(--muted); font-size: 13px; display: flex; gap: 8px; flex-wrap: wrap; }
.reader h1 { font: 700 40px/1.1 var(--display); margin: 12px 0 32px; letter-spacing: -.035em; text-wrap: balance; }
.reader article { font: 19px/1.7 Georgia, 'Iowan Old Style', serif; }
.reader article p { margin: 0 0 1.1em; opacity: 1; }
.reader article h2, .reader article h3, .reader article h4 { font-family: inherit; text-transform: none; letter-spacing: 0; color: var(--fg); margin: 1.6em 0 .5em; }
.reader article h2 { font-size: 26px; } .reader article h3 { font-size: 21px; } .reader article h4 { font-size: 18px; }
.reader article a { text-decoration: underline; text-underline-offset: 3px; }
.reader article pre { overflow: auto; padding: 14px 16px; border-radius: var(--r-sm); background: var(--raised); font-size: 14px; line-height: 1.5; }
.reader article code { font: 0.86em var(--mono); background: var(--raised); padding: 1px 5px; border-radius: var(--r-sm); }
.reader article pre code { background: none; padding: 0; }
.reader article blockquote { margin: 0 0 1.1em; padding-left: 18px; border-left: 3px solid var(--accent); color: var(--muted); }
.reader article li { border: 0; padding: 4px 0; }
.reader article ul, .reader article ol { padding-left: 1.4em; margin: 0 0 1.1em; list-style: revert; }
.reader article hr { border: 0; border-top: 1px solid var(--line); margin: 2em 0; }
`;

/** keiroid://reader?t=…: the article main pulled out of a page, without ads or clutter. @param {URL} url @param {PageContext} ctx */
function readerPage(url, ctx) {
  const article = ctx.article?.(url.searchParams.get('t') ?? '');
  if (!article) return page('Reader', '<p class="note">This article is no longer open. Go back and open reader mode again.</p>', ctx);
  let host = '';
  try {
    host = new URL(article.url).host.replace(/^www\./, '');
  } catch {
    // only http(s) pages reach reader mode
  }
  const body = `<div class="source"><a href="${escapeHtml(article.url)}">${escapeHtml(host)}</a><span>·</span><span>${readingMinutes(article.markdown)} min read</span></div><h1>${escapeHtml(article.title || host)}</h1><article>${markdownToHtml(article.markdown)}</article>`;
  return page(article.title || 'Reader', body, ctx, { css: READER_STYLE, html: '', mainClass: 'reader' });
}

/** Engines offered under Keiro results, to run the same search elsewhere. */
const ELSEWHERE = ['google', 'duckduckgo', 'brave', 'bing'];

/** The search results page: a sticky bar, then each result as site, title and snippet. */
const SERP_STYLE = `
main.serp { max-width: 720px; padding-top: 0; }
.serp .bar { position: sticky; top: 0; z-index: 1; padding: 16px 0 0; background: var(--bg); }
.serp .top { margin-bottom: 4px; }
.serp .top img { width: 28px; height: 28px; }
.serp .top input { height: 40px; padding: 0 16px; border-radius: var(--r-lg); font-size: 15px; background: var(--raised); }
.serp .modes { margin-left: 40px; }
.serp .meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 16px 0 8px 40px; color: var(--muted); font-size: 12px; }
.serp .meta a { padding: 0 8px; height: 24px; display: inline-flex; align-items: center; border-radius: var(--r-sm); border: 1px solid var(--line); color: var(--muted); }
.serp .meta a:hover { color: var(--fg); border-color: var(--muted); text-decoration: none; }
.serp ol { margin: 0 0 0 40px; }
.serp li { padding: 16px 0; border-bottom: 0; }
.serp li + li { border-top: 1px solid color-mix(in srgb, var(--line) 60%, transparent); }
.serp .site { display: flex; align-items: center; gap: 8px; min-width: 0; color: var(--muted); font-size: 12px; }
.serp .site .ico, .serp .site .letter { width: 18px; height: 18px; flex: none; border-radius: var(--r-sm); }
.serp .site .letter { display: grid; place-items: center; background: var(--raised); color: var(--fg); font-size: 11px; font-weight: 600; }
.serp .site b { color: var(--fg); font-weight: 500; }
.serp .site span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.serp li > a { display: block; margin-top: 4px; color: var(--fg); font-size: 17px; font-weight: 500; line-height: 1.35; }
.serp li > a:hover { color: var(--accent); text-decoration: none; }
.serp li > a:visited { color: color-mix(in srgb, var(--fg) 70%, var(--accent)); }
.serp li p { margin-top: 4px; color: color-mix(in srgb, var(--fg) 75%, transparent); opacity: 1; font-size: 14px; line-height: 1.55; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.serp .note { margin-left: 40px; }
@media (max-width: 560px) { .serp .modes, .serp .meta, .serp ol, .serp .note { margin-left: 0; } .serp .top img { display: none; } }
`;

/** Site name and path, like a breadcrumb: "github.com › rust-lang › rust". @param {string} url */
function crumbs(url) {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean).slice(0, 3).map((p) => decodeURIComponent(p).slice(0, 40));
    return { host: u.host.replace(/^www\./, ''), path: parts.join(' › ') };
  } catch {
    return { host: '', path: '' };
  }
}

/** Search APIs sometimes send snippets with HTML entities still in them ("&nbsp;", "&#39;"): turn them into text. */
const ENTITIES = /** @type {Record<string, string>} */ ({ nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", middot: '·', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', bull: '•', copy: '©', reg: '®', trade: '™' });
/** @param {string} text */
export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, name) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** @param {keiro.WebResult} r @param {(url: string) => string} [iconFor]  A saved site icon, when the user has one. */
function result(r, iconFor) {
  r = { ...r, title: decodeEntities(r.title), snippet: decodeEntities(r.snippet) };
  const { host, path: where } = crumbs(r.url);
  const saved = iconFor?.(r.url) ?? '';
  const icon = saved.includes('<img') ? saved : `<span class="letter" aria-hidden="true">${escapeHtml((host[0] ?? '?').toUpperCase())}</span>`;
  return `<li><div class="site">${icon}<span><b>${escapeHtml(host)}</b>${where ? ` › ${escapeHtml(where)}` : ''}</span></div><a href="${escapeHtml(r.url)}">${escapeHtml(r.title || r.url)}</a>${r.snippet ? `<p>${escapeHtml(r.snippet.slice(0, 400))}</p>` : ''}</li>`;
}

/**
 * One Keiro search. With a key, plain search runs on the user's choice (Search is better, Lite is cheaper); without one it
 * runs keyless on Lite, a few a day, and once those are spent returns null so the caller sends the search to KEYLESS_FALLBACK_ID.
 * @param {SearchMode} mode @param {string} key @param {string} query
 * @param {{ zdr: boolean, kind: 'search' | 'lite' }} [options]
 * @returns {Promise<keiro.WebResult[] | null>}
 */
export async function runSearch(mode, key, query, options = { zdr: true, kind: 'search' }, api = keiro) {
  const { zdr, kind } = options;
  if (mode === 'deep') return api.deep(key, query, zdr);
  if (mode === 'search') return api.search(key, query, zdr);
  if (mode === 'lite') return api.lite(key, query, zdr);
  if (key) return kind === 'lite' ? api.lite(key, query, zdr) : api.search(key, query, zdr);
  try {
    return await api.lite('', query, true);
  } catch (error) {
    if (!api.keylessSpent(error)) throw error;
    return null;
  }
}

/**
 * @param {Request} request
 * @param {PageContext} ctx
 */
export async function handle(request, ctx) {
  const url = new URL(request.url);
  if (url.host === 'assets') return asset(url.pathname.slice(1), ctx);
  // Fonts are served on every keiroid:// host so they load same-origin: keiroid://assets is another origin, and fonts need CORS.
  if (url.pathname.startsWith('/_font/') && url.pathname.endsWith('.woff2')) return asset(url.pathname.slice(7), ctx);
  if (url.host === 'insecure') return insecure(url, ctx);
  if (url.host === 'bg') return bgPage(url);
  if (url.host === 'history' && ctx.library && url.pathname.startsWith('/agents')) return agentHistoryPage(url, ctx);
  if (url.host === 'history' && ctx.library) return url.pathname === '/delete' || url.pathname === '/clear' ? historyAction(url, ctx) : historyPage(url, ctx);
  if (url.host === 'bookmarks' && ctx.library) return url.pathname === '/delete' || url.pathname === '/edit' ? bookmarksAction(url, ctx) : bookmarksPage(url, ctx);
  if (url.host === 'reader' && ctx.article) return readerPage(url, ctx);
  if (url.host === 'home' && url.pathname === '/remove' && ctx.removeTile) {
    if (url.searchParams.get('n') === NONCE) {
      const target = url.searchParams.get('u') ?? '';
      if (/^https?:\/\//.test(target)) ctx.removeTile(target);
    }
    return new Response(null, { status: 302, headers: { Location: 'keiroid://newtab' } });
  }
  if (url.host === 'newtab') {
    const day = ctx.stats?.();
    const blocked = day?.blocked ?? ctx.blocked?.() ?? 0;
    const saved = (blocked * AVERAGE_BLOCKED_BYTES) / 1e6;
    const gear = `<a class="gear" href="keiroid://settings/home" aria-label="Customize"><svg viewBox="0 0 256 256" aria-hidden="true">${GEAR}</svg></a>`;
    const mb = saved < 1000 ? `${saved < 10 ? saved.toFixed(1) : Math.round(saved)} MB` : `${(saved / 1000).toFixed(2)} GB`;
    const own = Boolean(ctx.library && ctx.home);
    const home = ctx.home?.();
    const fmt = (/** @type {number} */ n) => n.toLocaleString('en-US');
    const numbers = { blocked: fmt(blocked), saved: mb, upgrades: fmt(day?.upgrades ?? 0), cookies: fmt(day?.cookies ?? 0), links: fmt(day?.params ?? 0) };
    const widgets = home?.widgets ?? DEFAULT_WIDGETS;
    const slots = widgetSlots(widgets, { numbers, library: ctx.library, system: ctx.system?.(), working: ctx.working?.() });
    const under = slots.filter((s) => s.startsWith('<div class="slot under"'));
    const around = slots.filter((s) => !s.startsWith('<div class="slot under"'));
    const shown = home?.showShortcuts === false ? [] : homeTiles(home ?? { shortcuts: [], hiddenSites: [], topSites: true, shortcutCount: 8 }, ctx.library?.sites(24) ?? []);
    const shortcuts = home?.showShortcuts === false ? '' : tiles(shown, home?.shortcutSize ?? 'medium', own);
    const search = home?.showSearch === false ? '' : newTabForm(ctx);
    const background = newTabBackground(ctx);
    return page('New tab', `${gear}${shortcuts}${search}${under.join('')}`, ctx, {
      ...background, css: background.css + HOME_STYLE, mainClass: 'home', after: around.join(''), footer: `<a class="mk" href="${SITE}"><img src="keiroid://assets/logo.svg" alt="" width="14" height="14"> by ${MAKER}</a>`,
      script: widgets.some((w) => w.type === 'clock') ? 'home.js' : undefined,
    });
  }
  if (url.host !== 'search') return page('Not found', '<p class="note">This page does not exist.</p>', ctx);

  let query = (url.searchParams.get('q') ?? '').trim();
  const m = url.searchParams.get('m');
  const key = ctx.keiroKey();
  const kind = ctx.keiroKind?.() ?? 'search';
  /** @type {SearchMode} */
  let mode = url.searchParams.get('deep') === '1' ? 'deep' : m === 'search' || m === 'fast' ? 'search' : m === 'lite' ? 'lite' : key ? kind : 'free';
  // From the new tab picker: other engines (and Keiroid's other kinds) get a redirect.
  const chosen = url.searchParams.get('e');
  const engine = chosen ? engineById(chosen, ctx.search?.().custom) : undefined;
  if (engine && query && engine.id !== 'keiro') {
    return new Response(null, { status: 302, headers: { Location: engineUrl(engine, query) } });
  }
  if (query.startsWith('?')) {
    mode = 'deep';
    query = query.slice(1).trim();
  }
  const top = (/** @type {string} */ q) => `<div class="bar"><div class="top"><a href="keiroid://newtab"><img src="keiroid://assets/logo.svg" alt="New tab"></a>${searchForm(q, mode)}</div>${modeTabs(q, mode, Boolean(key))}</div>`;
  const serp = { css: SERP_STYLE, html: '', mainClass: 'serp' };
  const elsewhere = (/** @type {string} */ q) => ELSEWHERE.map((id) => engineById(id)).filter((e) => e !== undefined)
    .map((e) => `<a href="${escapeHtml(engineUrl(/** @type {import('../shared/engines.js').Engine} */ (e), q))}">${escapeHtml(e?.name ?? '')}</a>`).join('');
  if (!query) return page('Search', top(''), ctx, serp);
  try {
    const started = Date.now();
    const results = await runSearch(mode, key, query, { zdr: ctx.keiroZdr?.() ?? true, kind });
    if (!results) return new Response(null, { status: 302, headers: { Location: engineUrl(/** @type {import('../shared/engines.js').Engine} */ (engineById(KEYLESS_FALLBACK_ID)), query) } });
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const iconFor = ctx.library ? siteIcons(ctx.library) : undefined;
    const meta = `<div class="meta"><span>${results.length} results · ${seconds} s</span>${elsewhere(query)}</div>`;
    const list = results.length ? `<ol>${results.map((r) => result(r, iconFor)).join('')}</ol>` : '<p class="note">No results.</p>';
    return page(`${query} - Keiroid`, top(query) + meta + list, ctx, serp);
  } catch (error) {
    const message = error instanceof keiro.KeiroError ? error.message : 'Search failed. Check your connection.';
    if (!(error instanceof keiro.KeiroError)) console.error('Search failed:', error);
    return page(`${query} - Keiroid`, `${top(query)}<p class="note">${escapeHtml(message)}</p><div class="meta">${elsewhere(query)}</div>`, ctx, serp);
  }
}

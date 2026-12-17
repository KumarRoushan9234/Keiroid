// keiro:// pages: new tab and Keiro search results. Rendered here, with no scripts, behind a strict CSP.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as keiro from './keiro.js';
import { backgroundLayer } from '../shared/backgrounds.js';
import { markdownToHtml, readingMinutes } from '../shared/reader-view.js';
import { CHIP_IDS, allEngines, engineById, engineUrl } from '../shared/engines.js';
import { AVERAGE_BLOCKED_BYTES } from '../shared/privacy.js';
import { cssVars } from '../shared/themes.js';

const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src keiro: https: data:; font-src keiro:; form-action keiro: https:; base-uri 'none'; frame-ancestors 'none'";
const ASSETS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'assets');
/** keiro://assets/<name>: only these files, nothing else from disk. */
const ASSETS = /** @type {Record<string, string>} */ ({
  'logo.svg': 'image/svg+xml',
  'geist.woff2': 'font/woff2',
  'instrument-serif.woff2': 'font/woff2',
  'instrument-serif-italic.woff2': 'font/woff2',
});

/** @param {string} text */
export function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

const STYLE = `
@font-face { font-family: Geist; src: url(keiro://assets/geist.woff2) format('woff2'); font-weight: 100 900; font-display: block; }
@font-face { font-family: 'Instrument Serif'; src: url(keiro://assets/instrument-serif.woff2) format('woff2'); font-display: block; }
@font-face { font-family: 'Instrument Serif'; font-style: italic; src: url(keiro://assets/instrument-serif-italic.woff2) format('woff2'); font-display: block; }
* { box-sizing: border-box; }
:root { --ease: cubic-bezier(0.16, 1, 0.3, 1); --t-fast: 120ms; --t: 200ms; --t-slow: 320ms; }
html { background: var(--bg); }
::-webkit-scrollbar { width: 12px; height: 12px; }
::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent; }
::-webkit-scrollbar-thumb { border: 4px solid transparent; border-radius: 8px; background: color-mix(in srgb, var(--fg) 18%, transparent) padding-box; }
::-webkit-scrollbar-thumb:hover { background-color: color-mix(in srgb, var(--fg) 30%, transparent); }
::-webkit-scrollbar-button { display: none; }
body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; color: var(--fg); font: 15px/1.5 Geist, system-ui, -apple-system, "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
main { flex: 1; width: 100%; max-width: 680px; margin: 0 auto; padding: 32px 20px 48px; }
form { display: flex; }
input { flex: 1; min-width: 0; height: 52px; font: inherit; font-size: 16px; padding: 0 20px; border-radius: 14px; border: 1px solid var(--line); background: var(--raised); color: inherit; outline: none; transition: box-shadow .15s, border-color .15s; }
input:focus { border-color: var(--accent); box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 18%, transparent), 0 12px 40px -12px color-mix(in srgb, var(--accent) 55%, transparent); }
/* First paint: logo, search, chips and tiles rise in turn. */
.hero, .stack > input, .stack > .chips, .stat, .tiles { animation: rise var(--t-slow) var(--ease) both; }
.stack > input { animation-delay: 30ms; } .stack > .chips { animation-delay: 60ms; } .stat { animation-delay: 90ms; } .tiles { animation-delay: 120ms; }
@keyframes rise { from { opacity: 0; transform: translateY(8px); } }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
.hero { display: flex; flex-direction: column; align-items: center; gap: 14px; margin: max(24px, 16vh) 0 28px; }
.hero img { width: 64px; height: 64px; }
.hero h1 { margin: 0; font: 400 44px/1 'Instrument Serif', Georgia, serif; letter-spacing: -0.01em; }
.top { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
.top img { width: 32px; height: 32px; flex: none; }
.top form { flex: 1; }
.top input { height: 44px; font-size: 15px; border-radius: 12px; }
.stack { flex-direction: column; gap: 14px; }
.stack input { flex: none; }
.chips { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; }
.chip input { position: absolute; opacity: 0; pointer-events: none; }
.chip span { display: inline-block; padding: 6px 12px; border-radius: 999px; border: 1px solid var(--line); color: var(--muted); font-size: 13px; cursor: pointer; user-select: none; transition: background var(--t) var(--ease), color var(--t) var(--ease), border-color var(--t) var(--ease), transform var(--t-fast) var(--ease); }
.chip span:active { transform: scale(.96); }
.chip span:hover { color: var(--fg); border-color: var(--muted); }
.chip input:checked + span { color: var(--accent-fg); background: var(--accent); border-color: var(--accent); }
.chip input:focus-visible + span { outline: 2px solid var(--accent); outline-offset: 2px; }
.stack > .chips { position: relative; }
.more { position: static; }
.more summary { list-style: none; display: inline-block; padding: 6px 12px; border-radius: 999px; border: 1px solid var(--line); color: var(--muted); font-size: 13px; cursor: pointer; user-select: none; }
.more summary::-webkit-details-marker { display: none; }
.more summary:hover, .more[open] summary { color: var(--fg); border-color: var(--muted); }
.more:has(input:checked) summary { color: var(--accent-fg); background: var(--accent); border-color: var(--accent); }
.engines { position: absolute; z-index: 5; top: calc(100% + 8px); left: 50%; transform: translateX(-50%); width: min(640px, calc(100vw - 40px)); max-height: 52vh; overflow: auto; padding: 14px 16px 16px; border-radius: 14px; border: 1px solid var(--line); background: var(--surface); box-shadow: 0 18px 48px rgba(0,0,0,.35); text-align: left; }
.engines h4 { margin: 12px 0 6px; font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
.engines h4:first-child { margin-top: 0; }
.engines .chips { justify-content: flex-start; }
.engines kbd { margin-left: 6px; font: 11px ui-monospace, monospace; opacity: .6; }
.hero h2 { margin: 0; font: 400 34px/1.15 'Instrument Serif', Georgia, serif; text-align: center; }
.actions { display: flex; gap: 10px; margin-top: 12px; }
.button { padding: 10px 18px; border-radius: 10px; background: var(--accent); color: var(--accent-fg); font-weight: 500; text-decoration: none !important; }
.button.quiet { background: transparent; color: var(--muted); border: 1px solid var(--line); }
.stat { margin-top: 24px; text-align: center; color: var(--muted); font-size: 13px; font-variant-numeric: tabular-nums; }
.stat b { color: var(--good); font-weight: 600; }
ol { list-style: none; padding: 0; margin: 24px 0 0; }
li { padding: 16px 0; border-bottom: 1px solid var(--line); }
a { color: var(--accent); text-decoration: none; }
li a { font-size: 17px; font-weight: 500; }
a:hover { text-decoration: underline; }
.host { color: var(--muted); font-size: 13px; }
p { margin: 4px 0 0; opacity: .85; }
.note { color: var(--muted); margin-top: 28px; }
footer { padding: 16px; text-align: center; font-size: 12px; }
footer a { color: var(--muted); }
.tiles { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px; margin-top: 36px; }
.tiles a { width: 104px; display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 12px 6px; border-radius: 12px; color: var(--muted); font-size: 12px; text-decoration: none !important; min-width: 0; transition: background var(--t) var(--ease), color var(--t) var(--ease), transform var(--t) var(--ease); }
.tiles a:hover { background: color-mix(in srgb, var(--raised) 85%, transparent); color: var(--fg); transform: translateY(-2px); }
.tiles a:active { transform: scale(.98); }
.tiles .letter { width: 40px; height: 40px; border-radius: 10px; display: grid; place-items: center; background: var(--raised); border: 1px solid var(--line); color: var(--fg); font-size: 16px; font-weight: 600; }
.tiles .name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
h3 { margin: 28px 0 4px; font-size: 12px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
.list { list-style: none; margin: 0; padding: 0; }
.list li { display: flex; gap: 12px; align-items: baseline; padding: 8px 0; border-bottom: 1px solid var(--line); min-width: 0; }
.list li a { font-size: 15px; font-weight: 400; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }
.list .when { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; flex: none; width: 44px; }
.list .host { flex: none; max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;

/**
 * @typedef {object} PageContext
 * @property {() => string} keiroKey
 * @property {() => import('../shared/themes.js').ResolvedTheme} theme
 * @property {() => number} [blocked]  Ads and trackers blocked since the browser started.
 * @property {() => import('../shared/address.js').SearchOptions} [search]  Default engine (with the no-key fallback applied).
 * @property {() => import('./shields.js').DayStats} [stats]  Today's shields counts.
 * @property {(httpUrl: string) => string} [httpToken]  One-time token for the "open anyway" link.
 * @property {(token: string) => string | null} [continueHttp]
 * @property {import('./library.js').Library} [library]  History and bookmarks: user tabs only, never agent tabs.
 * @property {(token: string) => { title: string, url: string, markdown: string } | undefined} [article]  Reader mode: an article main extracted.
 * @property {() => string} [background]  New tab background id (backgrounds.js).
 * @property {() => { file: string, type: string } | null} [backgroundImage]  The user's own background picture.
 */

/** @param {string} title @param {string} body @param {PageContext} ctx @param {{ css: string, html: string, mainClass?: string }} [background] */
function page(title, body, ctx, background = { css: '', html: '' }) {
  const mainClass = background.mainClass ? ` class="${background.mainClass}"` : '';
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${cssVars(ctx.theme())}${STYLE}${background.css}</style></head><body${background.html ? ' class="has-bg"' : ''}>${background.html}<main${mainClass}>${body}</main><footer><a href="https://keirolabs.cloud">keirolabs.cloud</a></footer></body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': CSP } });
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
<div class="actions"><a class="button" href="keiro://newtab">Go back</a><a class="button quiet" href="keiro://insecure/continue?t=${token}">Open anyway</a></div></div>`, ctx);
}

/** @param {string} name @param {PageContext} [ctx] */
function asset(name, ctx) {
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

/** @param {string} query @param {boolean} deep */
function searchForm(query, deep) {
  const value = (deep ? '?' : '') + query;
  return `<form action="keiro://search"><input name="q" value="${escapeHtml(value)}" autofocus autocomplete="off" aria-label="Search"></form>`;
}

/** New tab search box with engine chips. Plain radio buttons, so it works without scripts. @param {PageContext} ctx */
function newTabForm(ctx) {
  const options = ctx.search?.() ?? {};
  const current = options.engine ?? 'keiro';
  const ids = CHIP_IDS.includes(current) ? CHIP_IDS : [current, ...CHIP_IDS];
  const chip = (/** @type {import('../shared/engines.js').Engine} */ e, keyword = false) =>
    `<label class="chip"><input type="radio" name="e" value="${escapeHtml(e.id)}"${e.id === current ? ' checked' : ''}><span>${escapeHtml(e.name)}${keyword ? `<kbd>${escapeHtml(e.keyword)}</kbd>` : ''}</span></label>`;
  const chips = ids.map((id) => engineById(id, options.custom)).filter((e) => e !== undefined).map((e) => chip(e)).join('');
  // Every other engine, grouped, in a disclosure: still plain radios in the same form, so no scripts.
  /** @type {Map<string, string[]>} */
  const groups = new Map();
  for (const e of allEngines(options.custom)) {
    if (ids.includes(e.id)) continue;
    const group = e.group ?? 'Yours';
    groups.set(group, [...(groups.get(group) ?? []), chip(e, true)]);
  }
  const more = `<details class="more"><summary>More</summary><div class="engines">${[...groups].map(([g, list]) => `<h4>${escapeHtml(g)}</h4><div class="chips">${list.join('')}</div>`).join('')}</div></details>`;
  return `<form action="keiro://search" class="stack"><input name="q" autofocus autocomplete="off" aria-label="Search"><div class="chips">${chips}${more}</div></form>`;
}

/** @param {string} url */
const hostName = (url) => {
  try {
    return new URL(url).host.replace(/^www./, '');
  } catch {
    return '';
  }
};

/** Most visited sites as letter tiles (no favicons: pages can't load from the web). @param {{ url: string, title: string }[]} top */
function tiles(top) {
  if (!top.length) return '';
  return `<nav class="tiles">${top.map((t) => {
    const host = hostName(t.url);
    return `<a href="${escapeHtml(t.url)}" title="${escapeHtml(t.title || host)}"><span class="letter">${escapeHtml((host[0] ?? '?').toUpperCase())}</span><span class="name">${escapeHtml(host)}</span></a>`;
  }).join('')}</nav>`;
}

/** @param {{ url: string, title: string }} e @param {string} [when] */
const row = (e, when) => `<li>${when === undefined ? '' : `<span class="when">${when}</span>`}<a href="${escapeHtml(e.url)}">${escapeHtml(e.title || e.url)}</a><span class="host">${escapeHtml(hostName(e.url))}</span></li>`;

/** keiro://history, searchable, grouped by day. @param {URL} url @param {PageContext} ctx */
function historyPage(url, ctx) {
  const q = (url.searchParams.get('q') ?? '').slice(0, 200);
  const entries = ctx.library?.history(q, 300) ?? [];
  const form = `<form action="keiro://history"><input name="q" value="${escapeHtml(q)}" autofocus autocomplete="off" placeholder="Search history" aria-label="Search history"></form>`;
  /** @type {Map<string, string[]>} */
  const days = new Map();
  for (const e of entries) {
    const d = new Date(e.lastAt);
    const day = d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
    const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    days.set(day, [...(days.get(day) ?? []), row(e, time)]);
  }
  const body = entries.length ? [...days].map(([day, rows]) => `<h3>${escapeHtml(day)}</h3><ul class="list">${rows.join('')}</ul>`).join('') : `<p class="note">${q ? 'Nothing found.' : 'No history yet.'}</p>`;
  return page('History', form + body, ctx);
}

/** keiro://bookmarks, by folder. @param {PageContext} ctx */
function bookmarksPage(ctx) {
  const marks = ctx.library?.bookmarks() ?? [];
  /** @type {Map<string, string[]>} */
  const folders = new Map();
  for (const b of marks) folders.set(b.folder, [...(folders.get(b.folder) ?? []), row(b)]);
  const body = marks.length ? [...folders].map(([folder, rows]) => `${folder ? `<h3>${escapeHtml(folder)}</h3>` : ''}<ul class="list">${rows.join('')}</ul>`).join('') : '<p class="note">No bookmarks yet.</p>';
  return page('Bookmarks', body, ctx);
}

const READER_STYLE = `
main.reader { max-width: 700px; padding-top: 48px; }
.reader .source { color: var(--muted); font-size: 13px; display: flex; gap: 8px; flex-wrap: wrap; }
.reader h1 { font: 400 42px/1.12 'Instrument Serif', Georgia, serif; margin: 10px 0 28px; letter-spacing: -.01em; }
.reader article { font: 19px/1.7 Georgia, 'Iowan Old Style', serif; }
.reader article p { margin: 0 0 1.1em; opacity: 1; }
.reader article h2, .reader article h3, .reader article h4 { font-family: Geist, system-ui, sans-serif; text-transform: none; letter-spacing: 0; color: var(--fg); margin: 1.6em 0 .5em; }
.reader article h2 { font-size: 26px; } .reader article h3 { font-size: 21px; } .reader article h4 { font-size: 18px; }
.reader article a { text-decoration: underline; text-underline-offset: 3px; }
.reader article pre { overflow: auto; padding: 14px 16px; border-radius: 10px; background: var(--raised); font-size: 14px; line-height: 1.5; }
.reader article code { font: 0.86em ui-monospace, Consolas, monospace; background: var(--raised); padding: 1px 5px; border-radius: 5px; }
.reader article pre code { background: none; padding: 0; }
.reader article blockquote { margin: 0 0 1.1em; padding-left: 18px; border-left: 3px solid var(--accent); color: var(--muted); }
.reader article li { border: 0; padding: 4px 0; }
.reader article ul, .reader article ol { padding-left: 1.4em; margin: 0 0 1.1em; list-style: revert; }
.reader article hr { border: 0; border-top: 1px solid var(--line); margin: 2em 0; }
`;

/** keiro://reader?t=…: the article main pulled out of a page, without ads or clutter. @param {URL} url @param {PageContext} ctx */
function readerPage(url, ctx) {
  const article = ctx.article?.(url.searchParams.get('t') ?? '');
  if (!article) return page('Reader', '<p class="note">This article is no longer open. Go back and open reader mode again.</p>', ctx);
  let host = '';
  try {
    host = new URL(article.url).host.replace(/^www./, '');
  } catch {
    // only http(s) pages reach reader mode
  }
  const body = `<div class="source"><a href="${escapeHtml(article.url)}">${escapeHtml(host)}</a><span>·</span><span>${readingMinutes(article.markdown)} min read</span></div><h1>${escapeHtml(article.title || host)}</h1><article>${markdownToHtml(article.markdown)}</article>`;
  return page(article.title || 'Reader', body, ctx, { css: READER_STYLE, html: '', mainClass: 'reader' });
}

/** @param {keiro.WebResult} r */
function result(r) {
  let host = '';
  try {
    host = new URL(r.url).host.replace(/^www\./, '');
  } catch {
    // parseResults only keeps http(s) URLs
  }
  return `<li><a href="${escapeHtml(r.url)}">${escapeHtml(r.title || r.url)}</a><div class="host">${escapeHtml(host)}</div>${r.snippet ? `<p>${escapeHtml(r.snippet.slice(0, 400))}</p>` : ''}</li>`;
}

/**
 * @param {Request} request
 * @param {PageContext} ctx
 */
export async function handle(request, ctx) {
  const url = new URL(request.url);
  if (url.host === 'assets') return asset(url.pathname.slice(1), ctx);
  if (url.host === 'insecure') return insecure(url, ctx);
  if (url.host === 'history' && ctx.library) return historyPage(url, ctx);
  if (url.host === 'bookmarks' && ctx.library) return bookmarksPage(ctx);
  if (url.host === 'reader' && ctx.article) return readerPage(url, ctx);
  if (url.host === 'newtab') {
    const day = ctx.stats?.();
    const blocked = day?.blocked ?? ctx.blocked?.() ?? 0;
    const saved = (blocked * AVERAGE_BLOCKED_BYTES) / 1e6;
    const stat = blocked
      ? `<div class="stat"><b>${blocked.toLocaleString('en-US')}</b> blocked today · ≈${saved < 10 ? saved.toFixed(1) : Math.round(saved)} MB saved</div>`
      : '';
    return page('New tab', `<div class="hero"><img src="keiro://assets/logo.svg" alt=""><h1>Keiro</h1></div>${newTabForm(ctx)}${stat}${tiles(ctx.library?.top(8) ?? [])}`, ctx, backgroundLayer(ctx.background?.() ?? 'off'));
  }
  if (url.host !== 'search') return page('Not found', '<p class="note">This page does not exist.</p>', ctx);

  let query = (url.searchParams.get('q') ?? '').trim();
  let deep = url.searchParams.get('deep') === '1';
  // From the new tab chips: other engines get a redirect, Keiro Deep sets deep.
  const chosen = url.searchParams.get('e');
  const engine = chosen ? engineById(chosen, ctx.search?.().custom) : undefined;
  if (engine && query && !engine.url.startsWith('keiro://')) {
    return new Response(null, { status: 302, headers: { Location: engineUrl(engine, query) } });
  }
  if (engine?.id === 'keiro-deep') deep = true;
  if (query.startsWith('?')) {
    deep = true;
    query = query.slice(1).trim();
  }
  const top = (/** @type {string} */ q) => `<div class="top"><a href="keiro://newtab"><img src="keiro://assets/logo.svg" alt="New tab"></a>${searchForm(q, deep)}</div>`;
  if (!query) return page('Search', top(''), ctx);
  try {
    const results = deep ? await keiro.deep(ctx.keiroKey(), query) : await keiro.search(ctx.keiroKey(), query);
    const list = results.length ? `<ol>${results.map(result).join('')}</ol>` : '<p class="note">No results.</p>';
    return page(`${query} - Keiro`, top(query) + list, ctx);
  } catch (error) {
    const message = error instanceof keiro.KeiroError ? error.message : 'Search failed. Check your connection.';
    if (!(error instanceof keiro.KeiroError)) console.error('Search failed:', error);
    return page(`${query} - Keiro`, `${top(query)}<p class="note">${escapeHtml(message)}</p>`, ctx);
  }
}

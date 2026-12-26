// Boosts: your own look for a site. Parts you hid, a font, colours, and styles of your own. Pure: main, the UI and tests use it.
import { siteOfRule } from './spaces.js';

/** @typedef {{ site: string, on: boolean, hide: string[], font: '' | 'sans' | 'serif' | 'mono', background: string, text: string, css: string }} Boost */

const MAX_BOOSTS = 200;
const MAX_HIDE = 100;
const MAX_SELECTOR = 500;
export const MAX_CSS = 20_000;
const COLOR = /^#[0-9a-f]{6}$/i;
const FONTS = { sans: 'system-ui, sans-serif', serif: 'Georgia, serif', mono: 'ui-monospace, Consolas, monospace' };

/** Styles that load something from the web could send what is typed on the page to whoever wrote them. @param {string} css */
export function loadsFromWeb(css) {
  // "\75rl(" is "url(" to a browser, and so is "u/**/rl(" to a careless reader.
  const plain = css.replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex) => String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff))).replace(/\\(.)/g, '$1').replace(/\/\*[\s\S]*?\*\//g, '');
  return /@import|(?:url|src|image|image-set|cross-fade)\s*\((?!\s*["']?data:)/i.test(plain);
}

/** One selector, not a way to write more rules. @param {unknown} s */
const isSelector = (s) => typeof s === 'string' && s.length > 0 && s.length <= MAX_SELECTOR && !/[{}<@;]|\/\*/.test(s);

/** @param {unknown} raw @returns {Boost[]} */
export function cleanBoosts(raw) {
  /** @type {Map<string, Boost>} */
  const out = new Map();
  for (const r of Array.isArray(raw) ? raw : []) {
    const site = typeof r?.site === 'string' ? siteOfRule(r.site) : '';
    if (!site || (out.size >= MAX_BOOSTS && !out.has(site))) continue;
    out.set(site, {
      site, on: r.on !== false,
      hide: [...new Set(/** @type {string[]} */ ((Array.isArray(r.hide) ? r.hide : []).filter(isSelector)))].slice(-MAX_HIDE),
      font: Object.hasOwn(FONTS, r.font) ? r.font : '',
      background: COLOR.test(r.background) ? r.background : '', text: COLOR.test(r.text) ? r.text : '',
      css: typeof r.css === 'string' && r.css.length <= MAX_CSS && !loadsFromWeb(r.css) ? r.css : '',
    });
  }
  return [...out.values()];
}

/** @param {string} site @returns {Boost} */
export const newBoost = (site) => ({ site, on: true, hide: [], font: '', background: '', text: '', css: '' });

/** The list with one part more hidden on a site. @param {Boost[]} boosts @param {string} site @param {string} selector */
export function hidePart(boosts, site, selector) {
  const now = boosts.find((b) => b.site === site) ?? newBoost(site);
  return cleanBoosts([...boosts.filter((b) => b.site !== site), { ...now, on: true, hide: [...now.hide, selector] }]);
}

/** What goes into a page. Hidden parts stay hidden whatever the site's own styles say. @param {Boost | undefined} boost */
export function boostCss(boost) {
  if (!boost?.on) return '';
  const { hide, font, background, text, css } = boost;
  return [
    // One rule each: a selector the browser doesn't know would take the others with it.
    ...hide.map((s) => `${s} { display: none !important; }`),
    font ? `body, body :not(i, svg, [class*="icon"], code, pre) { font-family: ${FONTS[font]} !important; }` : '',
    background ? `html, body { background: ${background} !important; }` : '',
    text ? `body, body :is(p, li, h1, h2, h3, h4, h5, h6, span, td, th, dd, dt, blockquote) { color: ${text} !important; }` : '',
    css,
  ].filter(Boolean).join('\n');
}

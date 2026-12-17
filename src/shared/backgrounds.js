import { EFFECT_IDS } from '../page/bg/engine.js';

// New tab backgrounds. Canvas scenes run in a sandboxed keiroid://bg frame (src/page/bg/engine.js); the CSS designs below
// need no script at all.
// Colours come from the theme variables, motion stops for people who ask the OS for less of it,
// and Chromium pauses the animation whenever the tab is hidden.

/** @typedef {{ id: string, name: string }} Background */

/**
 * Palettes: five stops each, darkest scene value first (0 / 25 / 50 / 75 / 100 %). The one place colours are data,
 * not theme variables: the 20 textured gradients come from the user's own reference set.
 * @type {Record<string, { name: string, stops: string[] }>}
 */
export const PALETTES = {
  abyss: { name: 'Abyss', stops: ['#03050c', '#0a3346', '#19a7bd', '#a8f0f4', '#f06be0'] },
  blossom: { name: 'Blossom', stops: ['#050507', '#3a1226', '#b4466e', '#f09aba', '#fff1f5'] },
  steel: { name: 'Steel', stops: ['#060b1c', '#14254d', '#2f5597', '#7fa6dd', '#dce8fa'] },
  'indigo-hour': { name: 'Indigo hour', stops: ['#23284f', '#403d6e', '#826897', '#dba29e', '#f4c99e'] },
  'cedar-smoke': { name: 'Cedar smoke', stops: ['#1e1a17', '#3a312a', '#685b50', '#a09487', '#cfc6ba'] },
  'moon-haze': { name: 'Moon haze', stops: ['#3a404e', '#a19d98', '#e2d8c7', '#747883', '#232836'] },
  'kyoto-dusk': { name: 'Kyoto dusk', stops: ['#0a1633', '#1e3d6e', '#8294a8', '#ebae7e', '#e66c27'] },
  'harbor-dawn': { name: 'Harbor dawn', stops: ['#0f1a30', '#263953', '#62687c', '#b28887', '#d9ab9e'] },
  'moss-light': { name: 'Moss light', stops: ['#dfe3d3', '#a6b79c', '#5d765d', '#223225', '#090d0a'] },
  'yuzu-grove': { name: 'Yuzu grove', stops: ['#f3efd2', '#e9dea1', '#cfc770', '#99a454', '#5b6e3b'] },
  'aurora-field': { name: 'Aurora field', stops: ['#8aaedb', '#9bc79f', '#487f48', '#0f271a', '#050807'] },
  'sage-horizon': { name: 'Sage horizon', stops: ['#0e1a31', '#2b4872', '#7c9fc4', '#9db887', '#6f9658'] },
  'kelp-forest': { name: 'Kelp forest', stops: ['#08130f', '#15332f', '#51664d', '#a5a36e', '#e3d7a4'] },
  'low-tide': { name: 'Low tide', stops: ['#c8d5c7', '#86b1ac', '#3e767e', '#173c4a', '#0a1a24'] },
  'fuji-morning': { name: 'Fuji morning', stops: ['#f4eae2', '#ecc8b8', '#c0b7be', '#7989a7', '#3e5079'] },
  'snow-country': { name: 'Snow country', stops: ['#d6dadf', '#c7cdd4', '#9ba2ac', '#59606b', '#252a32'] },
  'lantern-dusk': { name: 'Lantern dusk', stops: ['#28344f', '#65637a', '#c1ac9a', '#bda6a3', '#8e939e'] },
  'tottori-dunes': { name: 'Tottori dunes', stops: ['#1a2b4a', '#476285', '#b2b4af', '#cca371', '#a9733f'] },
  'autumn-ridge': { name: 'Autumn ridge', stops: ['#24160f', '#5d2e1c', '#a45631', '#d38d5c', '#eac08c'] },
  'persimmon-haze': { name: 'Persimmon haze', stops: ['#c4ccd3', '#d3beb8', '#e0a68f', '#e28058', '#d45530'] },
  'plum-ember': { name: 'Plum ember', stops: ['#2a0e16', '#8f302b', '#bb866c', '#8cbbc4', '#d8d3dc'] },
  'shrine-gate': { name: 'Shrine gate', stops: ['#10121e', '#2d1827', '#7c2d32', '#c57b71', '#e2d3ce'] },
  'red-horizon': { name: 'Red horizon', stops: ['#0c0b0c', '#7a2621', '#d7585e', '#eeb0bd', '#c2c6cd'] },
};
export const PALETTE_IDS = Object.keys(PALETTES);

/** Canvas backgrounds (drawn by src/page/bg/engine.js in a sandboxed frame): scene, effect, palette, cell. */
/** @type {Record<string, { name: string, scene: string, effect: string, palette: string, cell: number }>} */
export const CANVAS = {
  jellyfish: { name: 'Jellyfish', scene: 'jellyfish', effect: 'ascii', palette: 'abyss', cell: 12 },
  butterfly: { name: 'Butterfly', scene: 'butterfly', effect: 'halftone', palette: 'blossom', cell: 9 },
  rings: { name: 'Rings', scene: 'rings', effect: 'engraving', palette: 'steel', cell: 7 },
  'indigo-hour': { name: 'Indigo hour', scene: 'gradient', effect: 'hatch', palette: 'indigo-hour', cell: 11 },
  'cedar-smoke': { name: 'Cedar smoke', scene: 'gradient', effect: 'flow', palette: 'cedar-smoke', cell: 12 },
  'moon-haze': { name: 'Moon haze', scene: 'gradient', effect: 'grain', palette: 'moon-haze', cell: 8 },
  'kyoto-dusk': { name: 'Kyoto dusk', scene: 'gradient', effect: 'digits', palette: 'kyoto-dusk', cell: 16 },
  'harbor-dawn': { name: 'Harbor dawn', scene: 'gradient', effect: 'ring', palette: 'harbor-dawn', cell: 13 },
  'moss-light': { name: 'Moss light', scene: 'gradient', effect: 'engraving', palette: 'moss-light', cell: 9 },
  'yuzu-grove': { name: 'Yuzu grove', scene: 'gradient', effect: 'triangle', palette: 'yuzu-grove', cell: 18 },
  'aurora-field': { name: 'Aurora field', scene: 'gradient', effect: 'led', palette: 'aurora-field', cell: 13 },
  'sage-horizon': { name: 'Sage horizon', scene: 'gradient', effect: 'hex', palette: 'sage-horizon', cell: 13 },
  'kelp-forest': { name: 'Kelp forest', scene: 'gradient', effect: 'fluted', palette: 'kelp-forest', cell: 14 },
  'low-tide': { name: 'Low tide', scene: 'gradient', effect: 'wave', palette: 'low-tide', cell: 14 },
  'fuji-morning': { name: 'Fuji morning', scene: 'gradient', effect: 'contour', palette: 'fuji-morning', cell: 6 },
  'snow-country': { name: 'Snow country', scene: 'gradient', effect: 'ascii', palette: 'snow-country', cell: 12 },
  'lantern-dusk': { name: 'Lantern dusk', scene: 'gradient', effect: 'braille', palette: 'lantern-dusk', cell: 10 },
  'tottori-dunes': { name: 'Tottori dunes', scene: 'gradient', effect: 'mezzotint', palette: 'tottori-dunes', cell: 8 },
  'autumn-ridge': { name: 'Autumn ridge', scene: 'gradient', effect: 'diamond', palette: 'autumn-ridge', cell: 13 },
  'persimmon-haze': { name: 'Persimmon haze', scene: 'gradient', effect: 'bayer', palette: 'persimmon-haze', cell: 5 },
  'plum-ember': { name: 'Plum ember', scene: 'gradient', effect: 'pixel', palette: 'plum-ember', cell: 10 },
  'shrine-gate': { name: 'Shrine gate', scene: 'gradient', effect: 'crt', palette: 'shrine-gate', cell: 18 },
  'red-horizon': { name: 'Red horizon', scene: 'gradient', effect: 'halftone', palette: 'red-horizon', cell: 14 },
};

/** The animated canvas scenes are hidden for now (kept here to bring back later); the picker offers the simple CSS ones. */
export const SHOW_CANVAS = false;

/** Everything in the picker: the CSS designs, then your own picture (canvas scenes first, when shown). */
/** @type {Background[]} */
export const BACKGROUNDS = [
  ...(SHOW_CANVAS ? Object.entries(CANVAS).map(([id, c]) => ({ id, name: c.name })) : []),
  { id: 'silk', name: 'Glow' },
  { id: 'mist', name: 'Mist' },
  { id: 'dots', name: 'Dots' },
  { id: 'grid', name: 'Grid' },
  { id: 'custom', name: 'Custom' },
  { id: 'image', name: 'Your image' },
  { id: 'off', name: 'Plain' },
];
export const BACKGROUND_IDS = BACKGROUNDS.map((b) => b.id);
/** Colourful designs from before, and the plain one each now becomes. */
export const RENAMED_BACKGROUNDS = /** @type {Record<string, string>} */ ({ aurora: 'silk', flow: 'silk', orbs: 'silk', waves: 'mist', stars: 'dots' });

/**
 * @typedef {object} BgTune  The user's changes on top of a canvas preset ('' or 0 keeps the preset's own).
 * @property {string} bgEffect @property {string} bgPalette  A PALETTES id or 'theme'. @property {number} bgCell
 * @property {number} bgSpeed @property {boolean} bgMouse @property {boolean} bgHud
 */

/**
 * The keiroid://bg query for a canvas background, or '' if it isn't one. Every value comes from an allowlist or a clamp.
 * @param {string} id @param {BgTune} tune @param {Record<string, string>} themeVars  For the 'theme' palette.
 * @param {{ still?: boolean }} [extra]
 */
export function canvasQuery(id, tune, themeVars, extra = {}) {
  const preset = Object.hasOwn(CANVAS, id) ? CANVAS[id] : null;
  if (!preset) return '';
  const effect = tune.bgEffect && EFFECT_IDS.includes(tune.bgEffect) ? tune.bgEffect : preset.effect;
  const paletteId = tune.bgPalette === 'theme' || (tune.bgPalette && Object.hasOwn(PALETTES, tune.bgPalette)) ? tune.bgPalette : preset.palette;
  const hex = (/** @type {string | undefined} */ c) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : '#000000');
  const stops = paletteId === 'theme'
    ? [themeVars.bg, themeVars.raised, themeVars.accent, themeVars.agent, themeVars.fg].map(hex)
    : PALETTES[paletteId].stops;
  const cell = tune.bgCell ? Math.min(32, Math.max(4, Math.round(tune.bgCell))) : effect === preset.effect ? preset.cell : 0;
  const q = new URLSearchParams({ scene: preset.scene, fx: effect, pal: stops.map((c) => c.slice(1)).join('-') });
  if (cell) q.set('cell', String(cell));
  q.set('speed', String(Math.min(2, Math.max(0, Number(tune.bgSpeed) || 0))));
  q.set('mouse', tune.bgMouse ? '1' : '0');
  q.set('hud', tune.bgHud ? '1' : '0');
  if (extra.still) q.set('still', '1');
  return q.toString();
}

/** Image types a custom background may be, by extension. */
// SVG is drawn as a CSS background image, where it can never run script.
export const IMAGE_TYPES = /** @type {Record<string, string>} */ ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' });
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

const BASE = `
.bg { position: fixed; inset: 0; z-index: -1; overflow: hidden; pointer-events: none; }
.bg::after { content: ''; position: absolute; inset: 0; background: radial-gradient(ellipse at center, transparent 0%, color-mix(in srgb, var(--bg) 55%, transparent) 100%); }
.bg i { position: absolute; display: block; }
/* Readable on any backdrop: text in --fg, each tile and panel frosted. */
body.has-bg .tiles a { color: var(--fg); }
body.has-bg .search { background: color-mix(in srgb, var(--raised) 72%, transparent); backdrop-filter: blur(16px) saturate(1.2); }
@media (prefers-reduced-motion: reduce) { .bg *, .bg::before { animation: none !important; } }
`;

/** Relative luminance of #rrggbb, 0..1. @param {string} hex */
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/**
 * Text over a canvas background takes its colour from the palette: the darkest stop on a light field, the lightest on
 * a dark one. Judged where the title sits (a third down a gradient; the base colour behind a scene).
 * @param {string} query
 */
function inkCss(query) {
  const q = new URLSearchParams(query);
  const stops = (q.get('pal') ?? '').split('-').filter((c) => /^[0-9a-f]{6}$/i.test(c)).map((c) => `#${c}`);
  if (stops.length !== 5) return '';
  const behind = q.get('scene') === 'gradient' ? stops[1] : stops[0];
  const byLight = [...stops].sort((a, b) => luminance(a) - luminance(b));
  const light = luminance(behind) > 0.3;
  const ink = light ? byLight[0] : byLight[4];
  const ground = light ? byLight[4] : byLight[0];
  // The scene, not the UI theme, decides light or dark, so panels over it take their colours from its palette.
  return `
body.has-bg { --fg: ${ink}; --muted: color-mix(in srgb, ${ink} 64%, ${ground}); --line: color-mix(in srgb, ${ink} 14%, transparent); --surface: color-mix(in srgb, ${ground} 72%, transparent); --raised: color-mix(in srgb, ${ink} 10%, ${ground}); color-scheme: ${light ? 'light' : 'dark'}; }
body.has-bg .hero h1, body.has-bg footer a { color: ${ink}; }
body.has-bg .gear { color: ${ink}; background: color-mix(in srgb, ${light ? byLight[4] : byLight[0]} 45%, transparent); }
`;
}

// The canvas frame takes the pointer where the page has nothing to click, so scenes can follow it.
const CANVAS_CSS = `
.bg.canvas { pointer-events: auto; }
.bg.canvas::after { pointer-events: none; background: radial-gradient(ellipse at center, transparent 40%, color-mix(in srgb, var(--bg) 35%, transparent) 100%); }
.bg iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
body.has-bg main, body.has-bg footer { pointer-events: none; }
body.has-bg .search, body.has-bg .tiles, body.has-bg .gear, body.has-bg footer a { pointer-events: auto; }
`;

/**
 * Still, one colour at most: the accent, faint, or the theme's own line colour. Nothing moves, so the new tab costs
 * no CPU or GPU while it's open.
 * @type {Record<string, { css: string, layers: number }>}
 */
const DESIGNS = {
  // One soft light from the top in the accent colour.
  silk: {
    layers: 1,
    css: `
.bg { background: var(--bg); }
.bg::after { display: none; }
.bg i { inset: 0; background: radial-gradient(90% 60% at 50% -10%, color-mix(in srgb, var(--accent) 16%, transparent), transparent 70%); }`,
  },
  // The theme's surface fading into its background, top to bottom.
  mist: {
    layers: 1,
    css: `
.bg { background: var(--bg); }
.bg::after { display: none; }
.bg i { inset: 0; background: linear-gradient(to bottom, var(--raised), var(--bg) 75%); }`,
  },
  // A fine dot grid that fades out towards the edges.
  dots: {
    layers: 1,
    css: `
.bg { background: var(--bg); }
.bg::after { display: none; }
.bg i { inset: 0; background-image: radial-gradient(color-mix(in srgb, var(--fg) 22%, transparent) 1px, transparent 1px); background-size: 24px 24px; mask-image: radial-gradient(ellipse 70% 60% at 50% 40%, black, transparent); }`,
  },
  // Thin grid lines, fading out the same way.
  grid: {
    layers: 1,
    css: `
.bg { background: var(--bg); }
.bg::after { display: none; }
.bg i { inset: 0; background-image: linear-gradient(var(--line) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px); background-size: 48px 48px; mask-image: radial-gradient(ellipse 70% 60% at 50% 40%, black, transparent); }`,
  },
  image: {
    layers: 1,
    css: `
.bg i { inset: 0; background: url(keiroid://assets/background) center / cover no-repeat; }
.bg::after { background: color-mix(in srgb, var(--bg) 35%, transparent); }`,
  },
};

/**
 * The CSS gradient for the Custom background, from colours and an angle you or an agent chose (validated here).
 * @param {{ colors?: string[], angle?: number }} custom
 */
export function customGradient({ colors = [], angle = 135 } = {}) {
  const list = colors.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 3);
  if (list.length < 2) return '';
  const deg = Number.isFinite(angle) ? Math.round(Math.min(360, Math.max(0, angle))) : 135;
  return `linear-gradient(${deg}deg, ${list.join(', ')})`;
}

/**
 * The style and markup for a background, or empty strings for none.
 * @param {string} id
 * @param {string} [query]
 * @param {{ colors?: string[], angle?: number }} [custom]  For the Custom background.
 * @returns {{ css: string, html: string }}
 */
export function backgroundLayer(id, query = '', custom = {}) {
  if (id === 'custom') {
    const gradient = customGradient(custom);
    return gradient ? { css: `${BASE}\n.bg { background: ${gradient}; }\n.bg::after { display: none; }`, html: '<div class="bg" aria-hidden="true"></div>' } : { css: '', html: '' };
  }
  if (query) return { css: BASE + CANVAS_CSS + inkCss(query), html: `<div class="bg canvas" aria-hidden="true"><iframe sandbox="allow-scripts" src="keiroid://bg?${query.replace(/[^\w=&.-]/g, '')}" tabindex="-1" title=""></iframe></div>` };
  const design = DESIGNS[id];
  if (!design) return { css: '', html: '' };
  return { css: BASE + design.css, html: `<div class="bg" aria-hidden="true">${'<i></i>'.repeat(design.layers)}</div>` };
}

// Live backgrounds for the new tab page. CSS only: keiro:// pages run no scripts, so these can't do anything but draw.
// Colours come from the theme variables, motion stops for people who ask the OS for less of it,
// and Chromium pauses the animation whenever the tab is hidden.

/** @typedef {{ id: string, name: string }} Background */

/** @type {Background[]} */
export const BACKGROUNDS = [
  { id: 'off', name: 'None' },
  { id: 'silk', name: 'Silk' },
  { id: 'aurora', name: 'Aurora' },
  { id: 'waves', name: 'Waves' },
  { id: 'stars', name: 'Stars' },
  { id: 'grid', name: 'Grid' },
  { id: 'orbs', name: 'Orbs' },
  { id: 'flow', name: 'Flow' },
  { id: 'image', name: 'Your image' },
];
export const BACKGROUND_IDS = BACKGROUNDS.map((b) => b.id);

/** Image types a custom background may be, by extension. */
export const IMAGE_TYPES = /** @type {Record<string, string>} */ ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' });
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

const BASE = `
.bg { position: fixed; inset: 0; z-index: -1; overflow: hidden; pointer-events: none; }
.bg::after { content: ''; position: absolute; inset: 0; background: radial-gradient(ellipse at center, transparent 0%, color-mix(in srgb, var(--bg) 55%, transparent) 100%); }
.bg i { position: absolute; display: block; }
body.has-bg input { backdrop-filter: blur(12px); }
/* Readable on any backdrop: text in --fg, tiles on a frosted card. */
body.has-bg .tiles { padding: 8px; border-radius: 20px; background: color-mix(in srgb, var(--surface) 55%, transparent); backdrop-filter: blur(20px) saturate(1.3); box-shadow: 0 0 0 1px color-mix(in srgb, var(--line) 70%, transparent); }
body.has-bg .tiles a { color: var(--fg); }
body.has-bg .stat, body.has-bg footer a { color: color-mix(in srgb, var(--fg) 82%, transparent); }
body.has-bg .chip span, body.has-bg .more summary { color: var(--fg); }
body.has-bg input { background: color-mix(in srgb, var(--raised) 78%, transparent); }
body.has-bg .chip input:not(:checked) + span, body.has-bg .more:not(:has(input:checked)) summary { background: color-mix(in srgb, var(--bg) 45%, transparent); }
@media (prefers-reduced-motion: reduce) { .bg *, .bg::before { animation: none !important; } }
`;

/** @type {Record<string, { css: string, layers: number }>} */
const DESIGNS = {
  // Three soft light fields drifting slowly, a fine grain so the gradients never band, and a vignette.
  silk: {
    layers: 4,
    css: `
.bg { background: radial-gradient(120% 80% at 50% 0%, color-mix(in srgb, var(--accent) 10%, var(--bg)), var(--bg) 70%); }
.bg i:nth-child(-n+3) { width: 80vmax; height: 60vmax; border-radius: 50%; filter: blur(110px); opacity: .32; will-change: transform; }
.bg i:nth-child(1) { background: var(--accent); top: -34vmax; left: -18vmax; animation: silk1 48s cubic-bezier(.45,0,.55,1) infinite alternate; }
.bg i:nth-child(2) { background: var(--agent); top: -26vmax; right: -26vmax; opacity: .26; animation: silk2 56s cubic-bezier(.45,0,.55,1) infinite alternate; }
.bg i:nth-child(3) { background: color-mix(in srgb, var(--good) 60%, var(--accent)); bottom: -42vmax; left: 18vmax; opacity: .18; animation: silk3 64s cubic-bezier(.45,0,.55,1) infinite alternate; }
.bg i:nth-child(4) { inset: 0; opacity: .05; background-image: repeating-radial-gradient(circle at 13% 27%, var(--fg) 0 .5px, transparent .5px 3px), repeating-radial-gradient(circle at 71% 63%, var(--fg) 0 .5px, transparent .5px 4px); mix-blend-mode: overlay; }
@keyframes silk1 { to { transform: translate(22vw, 14vh) rotate(18deg) scale(1.12); } }
@keyframes silk2 { to { transform: translate(-18vw, 18vh) rotate(-14deg) scale(.9); } }
@keyframes silk3 { to { transform: translate(14vw, -12vh) rotate(10deg) scale(1.1); } }`,
  },
  aurora: {
    layers: 3,
    css: `
.bg i { width: 70vmax; height: 70vmax; border-radius: 50%; filter: blur(100px); opacity: .42; mix-blend-mode: screen; }
.bg i:nth-child(1) { background: var(--accent); top: -30vmax; left: -20vmax; animation: drift1 40s ease-in-out infinite alternate; }
.bg i:nth-child(2) { background: var(--agent); top: -20vmax; right: -30vmax; animation: drift2 48s ease-in-out infinite alternate; }
.bg i:nth-child(3) { background: color-mix(in srgb, var(--good) 70%, var(--accent)); bottom: -40vmax; left: 10vmax; opacity: .35; animation: drift3 56s ease-in-out infinite alternate; }
@keyframes drift1 { to { transform: translate(30vw, 20vh) scale(1.2); } }
@keyframes drift2 { to { transform: translate(-25vw, 25vh) scale(.85); } }
@keyframes drift3 { to { transform: translate(20vw, -15vh) scale(1.15); } }`,
  },
  waves: {
    layers: 3,
    css: `
.bg i { width: 260vmax; height: 260vmax; left: 50%; top: 72vh; margin-left: -130vmax; border-radius: 43%; }
.bg i:nth-child(1) { background: color-mix(in srgb, var(--accent) 22%, transparent); animation: spin 40s linear infinite; }
.bg i:nth-child(2) { background: color-mix(in srgb, var(--agent) 18%, transparent); top: 76vh; border-radius: 41%; animation: spin 55s linear infinite reverse; }
.bg i:nth-child(3) { background: color-mix(in srgb, var(--accent) 14%, transparent); top: 81vh; border-radius: 45%; animation: spin 70s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }`,
  },
  stars: {
    layers: 3,
    css: `
.bg i { inset: -100% 0 0 0; height: 200%; background-repeat: repeat; }
.bg i:nth-child(1) { background-image: radial-gradient(1px 1px at 20px 30px, var(--fg), transparent), radial-gradient(1px 1px at 120px 80px, var(--fg), transparent), radial-gradient(1px 1px at 200px 160px, var(--muted), transparent), radial-gradient(1px 1px at 60px 190px, var(--fg), transparent); background-size: 240px 240px; opacity: .55; animation: rise 120s linear infinite; }
.bg i:nth-child(2) { background-image: radial-gradient(1.5px 1.5px at 50px 60px, var(--fg), transparent), radial-gradient(1.5px 1.5px at 300px 220px, var(--accent), transparent), radial-gradient(1.5px 1.5px at 180px 330px, var(--fg), transparent); background-size: 400px 400px; opacity: .7; animation: rise 80s linear infinite, twinkle 4s ease-in-out infinite alternate; }
.bg i:nth-child(3) { background-image: radial-gradient(2px 2px at 100px 120px, var(--accent), transparent), radial-gradient(2px 2px at 500px 420px, var(--agent), transparent); background-size: 640px 640px; animation: rise 50s linear infinite, twinkle 6s ease-in-out infinite alternate-reverse; }
@keyframes rise { to { transform: translateY(50%); } }
@keyframes twinkle { from { opacity: .35; } to { opacity: .95; } }`,
  },
  grid: {
    layers: 2,
    css: `
.bg i:nth-child(1) { left: -50%; right: -50%; top: 55vh; height: 120vh; transform-origin: top; transform: perspective(60vh) rotateX(62deg);
  background-image: linear-gradient(color-mix(in srgb, var(--accent) 45%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in srgb, var(--accent) 45%, transparent) 1px, transparent 1px);
  background-size: 64px 64px; animation: travel 3s linear infinite; mask-image: linear-gradient(to bottom, transparent, black 30%); }
.bg i:nth-child(2) { left: 0; right: 0; top: calc(55vh - 30vh); height: 60vh; background: radial-gradient(ellipse at 50% 50%, color-mix(in srgb, var(--agent) 40%, transparent), transparent 65%); animation: glow 8s ease-in-out infinite alternate; }
@keyframes travel { to { background-position: 0 64px; } }
@keyframes glow { from { opacity: .5; } to { opacity: 1; } }`,
  },
  orbs: {
    layers: 6,
    css: `
.bg i { border-radius: 50%; filter: blur(6px); opacity: .38; animation: float 26s ease-in-out infinite alternate; }
.bg i:nth-child(odd) { background: radial-gradient(circle at 30% 30%, color-mix(in srgb, var(--accent) 80%, white), color-mix(in srgb, var(--accent) 10%, transparent) 70%); }
.bg i:nth-child(even) { background: radial-gradient(circle at 30% 30%, color-mix(in srgb, var(--agent) 80%, white), color-mix(in srgb, var(--agent) 10%, transparent) 70%); }
.bg i:nth-child(1) { width: 18vmin; height: 18vmin; left: 8%; top: 18%; }
.bg i:nth-child(2) { width: 9vmin; height: 9vmin; left: 78%; top: 12%; animation-duration: 14s; }
.bg i:nth-child(3) { width: 26vmin; height: 26vmin; left: 70%; top: 58%; animation-duration: 24s; }
.bg i:nth-child(4) { width: 12vmin; height: 12vmin; left: 22%; top: 70%; animation-duration: 16s; animation-direction: alternate-reverse; }
.bg i:nth-child(5) { width: 6vmin; height: 6vmin; left: 48%; top: 8%; animation-duration: 12s; }
.bg i:nth-child(6) { width: 8vmin; height: 8vmin; left: 90%; top: 86%; animation-duration: 20s; }
@keyframes float { 50% { transform: translate(4vw, -6vh) scale(1.1); } to { transform: translate(-3vw, 4vh) scale(.95); } }`,
  },
  flow: {
    layers: 1,
    css: `
.bg i { inset: -50%; background: conic-gradient(from 0deg at 50% 50%, color-mix(in srgb, var(--accent) 35%, transparent), color-mix(in srgb, var(--agent) 30%, transparent), color-mix(in srgb, var(--good) 20%, transparent), color-mix(in srgb, var(--accent) 35%, transparent)); filter: blur(80px); animation: turn 30s linear infinite; }
@keyframes turn { to { transform: rotate(360deg); } }`,
  },
  image: {
    layers: 1,
    css: `
.bg i { inset: 0; background: url(keiro://assets/background) center / cover no-repeat; }
.bg::after { background: color-mix(in srgb, var(--bg) 35%, transparent); }`,
  },
};

/**
 * The style and markup for a background, or empty strings for none.
 * @param {string} id
 * @returns {{ css: string, html: string }}
 */
export function backgroundLayer(id) {
  const design = DESIGNS[id];
  if (!design) return { css: '', html: '' };
  return { css: BASE + design.css, html: `<div class="bg" aria-hidden="true">${'<i></i>'.repeat(design.layers)}</div>` };
}

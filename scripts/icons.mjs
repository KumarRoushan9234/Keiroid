// Writes src/ui/icons.js from Phosphor Icons (MIT), regular weight. Run after changing the list: node scripts/icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = path.join(root, 'node_modules', '@phosphor-icons', 'core');

/** Our name → Phosphor name (regular weight unless the name says ":fill"). */
const LIST = {
  plus: 'plus', x: 'x', back: 'arrow-left', forward: 'arrow-right', reload: 'arrow-clockwise', stop: 'x',
  shield: 'shield-check', shieldOff: 'shield-slash', settings: 'gear-six', star: 'star',
  starFill: 'star:fill', key: 'key', code: 'code', copy: 'copy', speaker: 'speaker-high', muted: 'speaker-slash', pin: 'push-pin',
  book: 'book-open', download: 'download-simple', mask: 'detective', search: 'magnifying-glass', folder: 'folder',
  pause: 'pause', play: 'play', up: 'caret-up', down: 'caret-down', right: 'caret-right', menu: 'dots-three-vertical',
  history: 'clock-counter-clockwise', bookmark: 'bookmark-simple', cpu: 'cpu', memory: 'memory', gauge: 'gauge',
  globe: 'globe', palette: 'palette', lock: 'lock-simple', user: 'user-circle', plug: 'plugs-connected', database: 'database',
  sliders: 'sliders-horizontal', info: 'info', check: 'check', monitor: 'monitor', eye: 'eye', eyeOff: 'eye-slash',
  terminal: 'terminal-window', zap: 'lightning', sun: 'sun', moon: 'moon', external: 'arrow-square-out', logOut: 'sign-out',
  import: 'tray-arrow-down', trash: 'trash', window: 'app-window', ghost: 'ghost', keyboard: 'keyboard', rocket: 'rocket-launch',
  tabs: 'stack', wand: 'magic-wand', fullscreen: 'arrows-out', print: 'printer', zoomIn: 'magnifying-glass-plus',
  zoomOut: 'magnifying-glass-minus', activity: 'pulse', layout: 'sidebar-simple', hand: 'hand', power: 'power',
  warning: 'warning-circle', camera: 'video-camera', location: 'map-pin', bell: 'bell-simple', heart: 'heart', infinity: 'infinity', code2: 'brackets-curly',
  crosshair: 'crosshair', pick: 'cursor-click', scan: 'scan',
  chevron: 'caret-down', contrast: 'circle-half', folderOpen: 'folder-open', group: 'stack', handWave: 'hand-waving',
  image: 'image', mic: 'microphone', pencil: 'pencil-simple', phone: 'device-mobile', rotate: 'device-rotate',
  send: 'arrow-up', split: 'square-split-horizontal', splitV: 'square-split-vertical', tag: 'tag', wifi: 'wifi-high',
};

/**
 * Keiroid's own marks (not Phosphor), one family: an 18-wide line with one solid part. The toolbar's status buttons and the
 * side panel's tabs use them. CSS animates some parts (k-eye, k-ant, k-big).
 */
const OWN = {
  ask: '<path fill="none" stroke="currentColor" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" d="M58 36H198c14 0 24 10 24 24V162c0 14-10 24-24 24H128L82 224V186H58c-14 0-24-10-24-24V60c0-14 10-24 24-24Z"/><path class="k-big" d="M128 62c5 30 19 44 49 49c-30 5-44 19-49 49c-5-30-19-44-49-49c30-5 44-19 49-49Z"/>',
  agent: '<path fill="none" stroke="currentColor" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" d="M74 78H182c24 0 40 16 40 40v52c0 24-16 40-40 40H74c-24 0-40-16-40-40V118c0-24 16-40 40-40ZM128 78V46"/><circle class="k-ant" cx="128" cy="34" r="17"/><rect class="k-eye" x="82" y="122" width="26" height="44" rx="9"/><rect class="k-eye" x="148" y="122" width="26" height="44" rx="9"/>',
  guard: '<path fill="none" stroke="currentColor" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" d="M128 26L214 58V122c0 54-36 90-86 110c-50-20-86-56-86-110V58Z"/><path d="M128 60L183 80V122c0 34-20 58-55 74Z"/>',
  guardOff: '<path fill="none" stroke="currentColor" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" d="M128 26L214 58V122c0 54-36 90-86 110c-50-20-86-56-86-110V58ZM102 100l52 52M154 100l-52 52"/>',
  dev: '<path fill="none" stroke="currentColor" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" d="M80 72L28 128L80 184M176 72L228 128L176 184"/><path fill="none" stroke="currentColor" stroke-width="24" stroke-linecap="round" stroke-linejoin="round" d="M146 58L110 198"/>',
  fetch: '<path fill="none" stroke="currentColor" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" d="M36 164v32c0 14 10 24 24 24H196c14 0 24-10 24-24V164M128 34V122"/><path d="M76 104H180c7 0 11 8 6 13L134 170c-3 4-9 4-12 0L70 117c-5-5-1-13 6-13Z"/>',
  usage: '<rect x="34" y="136" width="48" height="84" rx="9"/><rect x="104" y="88" width="48" height="132" rx="9"/><rect x="174" y="36" width="48" height="184" rx="9"/>',
};

const out = Object.entries(LIST).map(([name, ref]) => {
  const [icon, weight = 'regular'] = ref.split(':');
  const file = path.join(pkg, 'assets', weight, `${icon}${weight === 'regular' ? '' : `-${weight}`}.svg`);
  const inner = fs.readFileSync(file, 'utf8').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>[\s\S]*$/, '').trim();
  if (inner.includes("'")) throw new Error(`Quote in ${icon}`);
  return `  ${name}: '${inner}',`;
});
for (const [name, inner] of Object.entries(OWN)) {
  if (inner.includes("'")) throw new Error(`Quote in ${name}`);
  out.push(`  ${name}: '${inner}',`);
}
const licence = fs.readFileSync(path.join(pkg, 'LICENSE'), 'utf8').trim().split('\n').map((l) => ` * ${l}`.trimEnd()).join('\n');
fs.writeFileSync(path.join(root, 'src', 'ui', 'icons.js'), `// Generated by scripts/icons.mjs from Phosphor Icons (https://phosphoricons.com) and Keiroid's own (OWN). Do not edit by hand.
/*
${licence}
 */

/** The viewBox every icon is drawn in. Icons are filled shapes: CSS sets fill, never stroke. */
export const VIEWBOX = '0 0 256 256';

/** SVG inner markup per icon. */
export const ICONS = {
${out.join('\n')}
};
`);
console.log(`Wrote ${out.length} icons`);

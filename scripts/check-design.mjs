// The design check in `npm run check`: keeps new UI on the system in docs/design-system.md.
// - Colours only through theme variables (themes.js, the first-paint defaults in ui.css and the logo are the source).
// - Spacing and radius on the 4px scale. Older off-scale values are counted in scripts/design-baseline.json and may
//   only go down: `node scripts/check-design.mjs --update` records a lower count after cleaning some up.
// - innerHTML only for the bundled icons, never for data.
// - Text colours readable on every theme: 4.5:1 for body text, 3:1 for muted text, on bg, surface and raised.
// A line can opt out of the colour and spacing rules with a `design-ok` comment saying why.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { THEMES } from '../src/shared/themes.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = path.join(root, 'scripts', 'design-baseline.json');

/** The spacing and radius scale, in px. 1 and 2 are hairlines; 99 and 999 are a full pill radius. */
export const SCALE = new Set([0, 1, 2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 99, 999]);

const CSS_FILES = ['src/ui/ui.css', 'src/ui/settings.css', 'src/ui/menu.css', 'src/ui/notices.css'];
const JS_FILES = ['src/ui/ui.js', 'src/ui/settings.js', 'src/ui/menu.js', 'src/ui/notices.js', 'src/ui/palette.js', 'src/ui/find.js', 'src/ui/downloads.js', 'src/ui/controls.js', 'src/ui/dom.js'];

/** Black or white with alpha is a shadow or a highlight, not a theme colour. */
const SHADE = /^rgba?\(\s*(0[ ,]+0[ ,]+0|255[ ,]+255[ ,]+255)\b/;

/** @param {string} css @returns {string} CSS without the first-paint :root block and comments */
function strip(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (c) => (c.includes('design-ok') ? c : ' '.repeat(c.length)));
}

/**
 * Hard-coded colours in CSS, outside the first :root block of ui.css (Keiro Dark, for the first paint).
 * @param {string} file @param {string} css @returns {string[]}
 */
export function colourProblems(file, css) {
  /** @type {string[]} */
  const out = [];
  const lines = css.split('\n');
  let inRoot = file.endsWith('ui.css');
  let seenRoot = false;
  lines.forEach((line, i) => {
    if (inRoot) {
      if (line.startsWith(':root {')) seenRoot = true;
      if (seenRoot && line.startsWith('}')) inRoot = false;
      return;
    }
    if (line.includes('design-ok')) return;
    for (const m of line.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/g)) {
      if (SHADE.test(m[0])) continue;
      out.push(`${file}:${i + 1} hard-coded colour ${m[0]}: use a theme variable`);
    }
  });
  return out;
}

/** Off-scale spacing and radius values. @param {string} css @returns {number} */
export function offScale(css) {
  let count = 0;
  for (const line of strip(css).split('\n')) {
    if (line.includes('design-ok')) continue;
    for (const decl of line.matchAll(/(?:^|[;{\s])(padding|margin|gap|row-gap|column-gap|border-radius)(?:-[a-z]+)?\s*:\s*([^;}]+)/g)) {
      for (const px of decl[2].matchAll(/(-?\d*\.?\d+)px/g)) if (!SCALE.has(Math.abs(Number(px[1])))) count++;
    }
  }
  return count;
}

/** innerHTML set from anything but the icon helper. @param {string} file @param {string} js */
export function htmlProblems(file, js) {
  /** @type {string[]} */
  const out = [];
  js.split('\n').forEach((line, i) => {
    const m = /\.innerHTML\s*=\s*(.+?);?\s*$/.exec(line);
    if (!m) return;
    const rhs = m[1].replace(/\$\{svg\([^)]*\)\}/g, '');
    if (/^svg\([^)]*\)$/.test(rhs.trim())) return;
    if (/^`[^`$]*`$/.test(rhs.trim())) return;
    out.push(`${file}:${i + 1} innerHTML with data: build it with h()`);
  });
  return out;
}

/** WCAG contrast ratio of two #rrggbb colours. @param {string} a @param {string} b */
export function contrast(a, b) {
  const lum = (/** @type {string} */ hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** Text colours that are too faint on a theme's backgrounds. @returns {string[]} */
export function contrastProblems() {
  /** @type {string[]} */
  const out = [];
  for (const [id, t] of Object.entries(THEMES)) {
    for (const back of /** @type {const} */ (['strip', 'bg', 'surface', 'raised'])) {
      if (contrast(t.fg, t[back]) < 4.5) out.push(`theme ${id}: fg on ${back} is ${contrast(t.fg, t[back]).toFixed(2)}:1, needs 4.5`);
      if (contrast(t.muted, t[back]) < 3) out.push(`theme ${id}: muted on ${back} is ${contrast(t.muted, t[back]).toFixed(2)}:1, needs 3`);
      if (contrast(t.danger, t[back]) < 4.5) out.push(`theme ${id}: danger on ${back} is ${contrast(t.danger, t[back]).toFixed(2)}:1, needs 4.5`);
      for (const name of /** @type {const} */ (['accent', 'agent', 'good'])) {
        if (contrast(t[name], t[back]) < 3) out.push(`theme ${id}: ${name} on ${back} is ${contrast(t[name], t[back]).toFixed(2)}:1, needs 3`);
      }
    }
  }
  return out;
}

/** @param {string} file */
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

/** Everything, plus the current off-scale counts. */
export function run() {
  /** @type {string[]} */
  const problems = [];
  /** @type {Record<string, number>} */
  const counts = {};
  for (const file of CSS_FILES) {
    const css = read(file);
    problems.push(...colourProblems(file, css));
    counts[file] = offScale(css);
  }
  for (const file of JS_FILES) if (fs.existsSync(path.join(root, file))) problems.push(...htmlProblems(file, read(file)));
  problems.push(...contrastProblems());
  /** @type {Record<string, number>} */
  const baseline = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : {};
  for (const [file, n] of Object.entries(counts)) {
    const allowed = baseline[file] ?? 0;
    if (n > allowed) problems.push(`${file}: ${n} spacing or radius values off the 4px scale (was ${allowed}). Use 4, 8, 12, 16, 24, 32…`);
  }
  return { problems, counts };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { problems, counts } = run();
  if (process.argv.includes('--update')) {
    fs.writeFileSync(BASELINE, `${JSON.stringify(counts, null, 2)}\n`);
    console.log('Recorded off-scale counts:', counts);
  } else if (problems.length) {
    console.error(`Design check failed:\n- ${problems.join('\n- ')}\nSee docs/design-system.md.`);
    process.exit(1);
  } else console.log('Design check passed.');
}

// Draws the README charts from the numbers saved by the benchmark and the demo run (docs/bench/*.json, docs/demo/stats.json).
// Plain SVG on a white card, so they read the same in light and dark mode.   node scripts/charts.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const out = path.join(root, 'docs', 'img');
fs.mkdirSync(out, { recursive: true });
const KEIROID = '#4f5bd5', OTHER = '#9aa5b5', INK = '#1b2330', MUTED = '#5d6878', LINE = '#e3e8ef';
const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const format = (n) => (n >= 100 ? Math.round(n).toLocaleString('en-US') : String(+n.toFixed(2)));

/**
 * Horizontal grouped bars. log: a log scale, for numbers that differ by a factor of a thousand.
 * @param {{ file: string, title: string, note: string, unit?: string, prefix?: string, log?: boolean, categories: string[], series: { name: string, color: string, values: (number | null)[] }[] }} c
 */
function bars({ file, title, note, unit = '', prefix = '', log = false, categories, series }) {
  const W = 920, left = 280, right = 90, top = 92, barH = 20, gap = 6, groupGap = 22;
  const groupH = series.length * barH + (series.length - 1) * gap;
  const H = top + categories.length * (groupH + groupGap) + 30;
  const max = Math.max(...series.flatMap((s) => s.values.filter((v) => v !== null)));
  const scale = (v) => {
    const span = W - left - right;
    return log ? (Math.log10(Math.max(v, 1)) / Math.log10(max)) * span : (v / max) * span;
  };
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Segoe UI, Helvetica, Arial, sans-serif">`,
    `<rect width="${W}" height="${H}" rx="14" fill="#fff" stroke="${LINE}"/>`,
    `<text x="24" y="38" font-size="20" font-weight="600" fill="${INK}">${escape(title)}</text>`,
    `<text x="24" y="60" font-size="13" fill="${MUTED}">${escape(note)}</text>`];
  series.forEach((s, i) => parts.push(`<rect x="${W - 24 - (series.length - i) * 150}" y="24" width="12" height="12" rx="3" fill="${s.color}"/><text x="${W - 24 - (series.length - i) * 150 + 18}" y="35" font-size="13" fill="${INK}">${escape(s.name)}</text>`));
  categories.forEach((name, c) => {
    const y0 = top + c * (groupH + groupGap);
    parts.push(`<text x="${left - 14}" y="${y0 + groupH / 2 + 5}" font-size="14" fill="${INK}" text-anchor="end">${escape(name)}</text>`);
    series.forEach((s, i) => {
      const v = s.values[c];
      const y = y0 + i * (barH + gap);
      if (v === null) return;
      const w = Math.max(scale(v), 2);
      parts.push(`<rect x="${left}" y="${y}" width="${w.toFixed(1)}" height="${barH}" rx="4" fill="${s.color}"/>`,
        `<text x="${left + w + 8}" y="${y + 15}" font-size="13" fill="${INK}">${prefix}${format(v)}${unit}</text>`);
    });
  });
  if (log) parts.push(`<text x="${W - 24}" y="${H - 10}" font-size="11" fill="${MUTED}" text-anchor="end">log scale</text>`);
  parts.push('</svg>');
  fs.writeFileSync(path.join(out, file), parts.join('\n'));
  console.log('wrote docs/img/' + file);
}

const dry = read('docs/bench/dry.json').data;
const script = read('docs/bench/script.json').data;
const memory = read('docs/bench/memory.json').data;
const demo = read('docs/demo/stats.json');
const by = (rows, server) => rows.filter((r) => r.server === server);
const LABEL = { form: 'Fill and submit a form', compare: 'Pick the cheapest rated lamp', 'long-page': 'One fact in a very long page', app: 'Resolve a ticket in a web app' };
const tasks = ['form', 'compare', 'long-page', 'app'];

bars({
  file: 'tool-list.svg', title: 'What an agent pays on every call: the tool list', note: 'Tokens (about 4 characters each) in the tool definitions the model reads each turn. Lower is better.',
  categories: ['Keiroid, everyday tools', 'Keiroid, all tools', 'Playwright MCP'],
  series: [{ name: 'Tool definitions', color: KEIROID, values: [dry.find((r) => r.server === 'keiroid').toolDefinitionTokens, 5333, dry.find((r) => r.server === 'playwright').toolDefinitionTokens] }],
});
bars({
  file: 'first-contact.svg', title: 'What each tool returns when it first opens a page', note: 'Tokens the model reads on first contact, on pages served from this computer. Lower is better.', log: true,
  categories: tasks.map((t) => LABEL[t]),
  series: ['keiroid', 'playwright'].map((s) => ({ name: s === 'keiroid' ? 'Keiroid' : 'Playwright MCP', color: s === 'keiroid' ? KEIROID : OTHER, values: tasks.map((t) => by(dry, s)[0].firstContactTokens[t]) })),
});
bars({
  file: 'cost.svg', title: 'Estimated model cost for the same four tasks', note: 'Same fixed plan through each tool; Sonnet 5.5 list price, no caching, tokens counted not billed. Lower is better.', prefix: '$',
  categories: [...tasks.map((t) => LABEL[t]), 'All four'],
  series: ['keiroid', 'playwright'].map((s) => {
    const rows = by(script, s);
    const dollars = tasks.map((t) => rows.find((r) => r.task === t).dollars);
    return { name: s === 'keiroid' ? 'Keiroid' : 'Playwright MCP', color: s === 'keiroid' ? KEIROID : OTHER, values: [...dollars, +dollars.reduce((a, b) => a + b, 0).toFixed(2)] };
  }),
});
bars({
  file: 'demo-seconds.svg', title: 'Real tasks on real sites, browsing as New York, USA', note: 'Seconds from the first call to the answer, one run each. The bank task includes a person signing in.',
  categories: demo.results.map((r) => r.title),
  series: [{ name: 'Seconds', color: KEIROID, values: demo.results.map((r) => r.seconds) }],
});
bars({
  file: 'demo-calls.svg', title: 'How many tool calls the agent needed', note: 'The agent\'s own calls, not counting setup or the screenshots taken for the videos.',
  categories: demo.results.map((r) => r.title),
  series: [{ name: 'Tool calls', color: KEIROID, values: demo.results.map((r) => r.toolCalls) }, { name: 'Tokens the tools returned (hundreds)', color: OTHER, values: demo.results.map((r) => +(r.returnedTokens / 100).toFixed(1)) }],
});
bars({
  file: 'memory.svg', title: 'Memory of a fresh Keiroid', note: 'Private memory of the whole process tree, Windows, throwaway profile. Lower is better.', unit: ' MB',
  categories: [`Idle (${memory.idle.processes} processes)`, `Five real pages open (${memory.fivePages.processes} processes)`],
  series: [{ name: 'Memory', color: KEIROID, values: [memory.idle.memoryMB, memory.fivePages.memoryMB] }],
});

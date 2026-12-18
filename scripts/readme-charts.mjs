// Rewrites the numbers in the README (between the "charts" markers) from what the benchmark and the demo run saved:
// docs/bench/*.json and docs/demo/stats.json. Tables and Mermaid charts, so GitHub draws them itself and they stay text.
//   node scripts/readme-charts.mjs          rewrite the README
//   node scripts/readme-charts.mjs --check  fail if the README is out of date
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const START = '<!-- charts:start -->';
const END = '<!-- charts:end -->';
const TASKS = [['form', 'Fill a form'], ['compare', 'Compare two pages'], ['long-page', 'Read a long page'], ['app', 'Use a single-page app']];

const number = (n) => Math.round(n).toLocaleString('en-US');
const dollars = (n) => `$${n.toFixed(2)}`;
/** A bar of up to `width` blocks, for a value out of `max`; always at least one block. */
const bar = (value, max, width = 16) => '█'.repeat(Math.max(1, Math.round((value / max) * width)));
const table = (head, rows) => [`| ${head.join(' | ')} |`, `| ${head.map((_, i) => (i ? '---:' : '---')).join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
/** A Mermaid bar chart of percentages with a line at 100, so "under the line" reads as "less than Playwright". */
const percentChart = (title, values) => ['```mermaid', 'xychart-beta', `    title "${title}"`, `    x-axis [${TASKS.map(([, name]) => `"${name}"`).join(', ')}]`,
  `    y-axis "% of Playwright MCP" 0 --> ${Math.ceil(Math.max(...values, 100) / 50) * 50}`, `    bar [${values.join(', ')}]`, `    line [${values.map(() => 100).join(', ')}]`, '```'].join('\n');

/** @returns {string} the text that goes between the markers */
function charts() {
  const dry = read('docs/bench/dry.json').data;
  const script = read('docs/bench/script.json').data;
  const memory = read('docs/bench/memory.json').data;
  const demo = read('docs/demo/stats.json').results;
  const keiroid = dry.find((d) => d.server === 'keiroid');
  const playwright = dry.find((d) => d.server === 'playwright');
  const run = (server, task) => script.find((r) => r.server === server && r.task === task);

  const listing = table(['', 'Tools listed', 'Tokens, on every call'], dry.map((d) => [d.server === 'keiroid' ? '**Keiroid**' : 'Playwright MCP', String(d.tools), number(d.toolDefinitionTokens)]));

  const first = TASKS.map(([id, name]) => [keiroid.firstContactTokens[id], playwright.firstContactTokens[id], name]);
  const firstTable = table(['First look at a page', 'Keiroid', 'Playwright MCP'], first.map(([k, p, name]) => {
    const most = Math.max(k, p);
    return [name, `\`${bar(k, most)}\` ${number(k)}`, `\`${bar(p, most)}\` ${number(p)}`];
  }));
  const firstChart = percentChart('Tokens on first look, Keiroid as % of Playwright MCP', first.map(([k, p]) => Math.round((k / p) * 100)));

  const cost = TASKS.map(([id, name]) => [run('keiroid', id).dollars, run('playwright', id).dollars, name]);
  const costTable = table(['Cost to finish the task', 'Keiroid', 'Playwright MCP'], cost.map(([k, p, name]) => {
    const most = Math.max(k, p);
    return [name, `\`${bar(k, most)}\` ${dollars(k)}`, `\`${bar(p, most)}\` ${dollars(p)}`];
  }));
  const costChart = percentChart('Cost per task, Keiroid as % of Playwright MCP', cost.map(([k, p]) => Math.round((k / p) * 100)));

  const demoTable = table(['Real-site run', 'Tool calls', 'Seconds', 'Tokens returned', 'Cost'], demo.map((r) => [r.title, String(r.toolCalls), r.seconds.toFixed(1), number(r.returnedTokens), dollars(r.dollars)]));

  const memoryTable = table(['Fresh Keiroid on Windows', 'Processes', 'Memory', 'CPU'], [
    ['Idle, one tab', String(memory.idle.processes), `${number(memory.idle.memoryMB)} MB`, `${memory.idle.cpuPercent}%`],
    ['Five pages open', String(memory.fivePages.processes), `${number(memory.fivePages.memoryMB)} MB`, `${memory.fivePages.cpuPercent}%`],
  ]);

  return ['**What an agent pays before it does anything**', listing, '**The first look at a page** (tokens the tool returns)', firstTable, firstChart,
    '**The whole task** (list prices, no caching)', costTable, costChart, '**Real pages, no model**', demoTable, '**Memory**', memoryTable].join('\n\n');
}

const readme = path.join(root, 'README.md');
const text = fs.readFileSync(readme, 'utf8');
const from = text.indexOf(START);
const to = text.indexOf(END);
if (from < 0 || to < from) throw new Error(`README.md needs ${START} and ${END}`);
const next = `${text.slice(0, from + START.length)}\n\n${charts()}\n\n${text.slice(to)}`;
if (process.argv.includes('--check')) {
  if (next !== text) { console.error('README numbers are out of date: run node scripts/readme-charts.mjs'); process.exit(1); }
  console.log('README numbers match the saved data');
} else {
  fs.writeFileSync(readme, next);
  console.log('README charts written');
}

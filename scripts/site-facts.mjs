// The measured numbers on the project page, as HTML, from what the benchmark and the demo run saved
// (docs/bench/*.json, docs/demo/stats.json). The page has no inline styles, so bars are <meter> elements.
// scripts/site.mjs puts each entry in place of its __NAME__ in the site files.

import { RIVALS, compareRows, tally } from './compare-data.mjs';

const TASKS = [['form', 'Fill a form'], ['compare', 'Compare two pages'], ['long-page', 'Read a long page'], ['app', 'Use a single-page app']];
/** @param {unknown} text */
const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** @param {number} n */
const number = (n) => Math.round(n).toLocaleString('en-US');
/** @param {number} n */
const dollars = (n) => `$${n.toFixed(2)}`;

/**
 * One chart: a row per task, a bar for each server, scaled to the larger of the two in that row.
 * @param {string} title @param {string} note @param {[string, number, number][]} rows @param {(value: number) => string} format
 */
function chart(title, note, rows, format) {
  const body = rows.map(([name, keiroid, other]) => {
    const most = Math.max(keiroid, other);
    /** @param {number} value */
    const cell = (value) => `<td><meter min="0" max="100" value="${Math.max(2, Math.round((value / most) * 100))}"></meter> <span>${format(value)}</span></td>`;
    return `<tr><th scope="row">${escape(name)}</th>${cell(keiroid)}${cell(other)}</tr>`;
  }).join('');
  return `<div class="chart"><h3>${escape(title)}</h3><p>${escape(note)}</p><table><thead><tr><th></th><th>Keiroid</th><th>Playwright MCP</th></tr></thead><tbody>${body}</tbody></table></div>`;
}


const MARK = { yes: ['✓', 'Yes'], part: ['◐', 'Partly'], no: ['✕', 'No'], unknown: ['?', 'Not checked'] };

/**
 * The comparison table. Everything shows without scripts; compare.js lets people pick rivals and filter rows.
 * @param {{ dry: any[], script: any[] }} bench
 */
function compareTable(bench) {
  const rows = compareRows(bench);
  const ids = ['keiroid', ...RIVALS.map((r) => r.id)];
  /** @param {string} id @param {import('./compare-data.mjs').Cell} cell */
  const cell = (id, cell) => {
    if (cell.kind === 'number') return `<td data-col="${id}" class="a-number"><b>${escape(cell.text)}</b></td>`;
    if (cell.text) return `<td data-col="${id}" class="a-unknown"><span>${escape(cell.text)}</span></td>`;
    const [mark, word] = MARK[cell.kind];
    return `<td data-col="${id}" class="a-${cell.kind}"><span aria-hidden="true">${mark}</span><span class="vh">${word}</span></td>`;
  };
  let group = '';
  const body = rows.map((row) => {
    const head = row.group === group ? '' : `<tr class="group" data-group><th colspan="${ids.length + 1}" scope="colgroup">${escape(row.group)}</th></tr>`;
    group = row.group;
    const verdicts = Object.entries(row.verdicts).map(([id, v]) => `${id}:${v}`).join(' ');
    const note = row.note ? `<small>${escape(row.note)}</small>` : '';
    return `${head}<tr data-verdicts="${verdicts}" data-group-name="${escape(row.group)}"><th scope="row">${escape(row.label)}${note}</th>${ids.map((id) => cell(id, row.cells[id])).join('')}</tr>`;
  }).join('');
  const chips = RIVALS.map((r) => `<button type="button" class="chip" data-rival="${r.id}" aria-pressed="true" title="${escape(r.what)}">${escape(r.name)}</button>`).join('');
  const filters = [['all', 'Everything'], ['ahead', 'Where Keiroid leads'], ['behind', 'Where others lead'], ['measured', 'Measured']]
    .map(([id, name], i) => `<button type="button" class="chip" data-filter="${id}" aria-pressed="${i === 0}">${name}</button>`).join('');
  const all = tally(rows, RIVALS.map((r) => r.id));
  return `<div class="compare" id="compare-tool" data-ahead="${all.ahead}" data-even="${all.even}" data-behind="${all.behind}">`
    + `<div class="cmp-bar"><div class="chips" role="group" aria-label="Compare with">${chips}</div><div class="chips" role="group" aria-label="Show">${filters}</div></div>`
    + `<p class="cmp-summary" id="cmp-summary" aria-live="polite"></p>`
    + `<div class="cmp-wrap"><table class="cmp"><thead><tr><th scope="col"></th>${ids.map((id) => `<th scope="col" data-col="${id}">${escape(id === 'keiroid' ? 'Keiroid' : RIVALS.find((r) => r.id === id)?.name ?? id)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`
    + `<p class="cmp-foot">Answers come from each project's own documentation, December 2026. A ? means we did not check, and counts for nobody. The measured rows are this repository's benchmark and exist only for Playwright MCP, the one we ran.</p></div>`;
}

/**
 * @param {{ dry: any[], script: any[], memory: any, demo: any[] }} data the saved benchmark, script run, memory and demo numbers
 * @returns {Record<string, string>}
 */
export function siteFacts({ dry, script, memory, demo }) {
  const keiroid = dry.find((d) => d.server === 'keiroid');
  const other = dry.find((d) => d.server === 'playwright');
  /** @param {string} server @param {string} task */
  const run = (server, task) => script.find((r) => r.server === server && r.task === task);
  const population = demo.find((r) => r.id === 'nyc-population');
  /** @param {string} big @param {string} small */
  const stat = (big, small) => `<li><b>${escape(big)}</b><span>${escape(small)}</span></li>`;

  const stats = `<ul class="stats">${[
    stat(`${Math.round(other.firstContactTokens['long-page'] / keiroid.firstContactTokens['long-page'])}×`,
      `fewer tokens to read a long page than Playwright MCP (${number(keiroid.firstContactTokens['long-page'])} against ${number(other.firstContactTokens['long-page'])})`),
    stat(number(keiroid.toolDefinitionTokens), `tokens for the whole tool list, against ${number(other.toolDefinitionTokens)}`),
    stat(`${population.seconds} s`, `to pull a fact out of a long Wikipedia article, in ${population.toolCalls} tool calls`),
    stat(`${number(memory.idle.memoryMB)} MB`, `of memory when idle, in ${memory.idle.processes} processes`),
  ].join('')}</ul>`;

  const charts = chart('First look at a page', 'Tokens the tool returns. A shorter bar is cheaper.',
    TASKS.map(([id, name]) => [name, keiroid.firstContactTokens[id], other.firstContactTokens[id]]), number)
    + chart('The whole task', 'List prices, no caching, no model. A shorter bar is cheaper.',
      TASKS.map(([id, name]) => [name, run('keiroid', id).dollars, run('playwright', id).dollars]), dollars);

  const clips = demo.map((r) => `<figure><video controls muted loop playsinline preload="metadata" aria-label="${escape(r.title)}"><source src="demo/${escape(r.id)}.mp4" type="video/mp4"></video>`
    + `<figcaption><b>${escape(r.title)}</b>${escape(r.answer)}<small>${r.toolCalls} tool calls, ${r.seconds} s${r.human ? ', with a person signing in' : ''}</small></figcaption></figure>`).join('');

  return { __STATS__: stats, __CHARTS__: charts, __COMPARE__: compareTable({ dry, script }), __CLIPS__: `<div class="clips">${clips}</div>` };
}

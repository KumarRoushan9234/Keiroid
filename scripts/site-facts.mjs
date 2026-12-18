// The measured numbers on the project page, as HTML, from what the benchmark and the demo run saved
// (docs/bench/*.json, docs/demo/stats.json). The page has no inline styles, so bars are <meter> elements.
// scripts/site.mjs puts each entry in place of its __NAME__ in the site files.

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

  return { __STATS__: stats, __CHARTS__: charts, __CLIPS__: `<div class="clips">${clips}</div>` };
}

// The comparison between Keiroid and the tools and browsers people weigh it against, as data: one place for the
// README table and the project page. Each answer is from the project's own docs (December 2026), except the
// "measured" rows, which come from this repository's benchmark and only exist for Playwright MCP, the one rival we ran.
// "unknown" means we did not check, and is never counted for or against anyone.

/** @typedef {'yes' | 'part' | 'no' | 'unknown'} Answer */
/** @typedef {'ahead' | 'even' | 'behind' | 'open'} Verdict */

export const RIVALS = [
  { id: 'playwright', name: 'Playwright MCP', what: 'Launches a browser for an agent, built for testing' },
  { id: 'devtools', name: 'Chrome DevTools MCP', what: "Chrome's DevTools, for a coding agent" },
  { id: 'browseros', name: 'BrowserOS', what: 'Open source Chromium fork with built-in agents' },
  { id: 'assistant', name: 'Comet, Dia, Atlas', what: 'AI browsers with their own assistant' },
];

/** @type {{ group: string, label: string, note?: string, keiroid: Answer, playwright: Answer, devtools: Answer, browseros: Answer, assistant: Answer }[]} */
export const FEATURES = [
  { group: 'A browser you live in', label: 'Your own browsing: history, bookmarks, passwords', keiroid: 'yes', playwright: 'no', devtools: 'part', browseros: 'yes', assistant: 'yes', note: 'DevTools MCP can attach to your own Chrome.' },
  { group: 'A browser you live in', label: 'Driven by the AI apps you already use, over MCP', keiroid: 'yes', playwright: 'yes', devtools: 'yes', browseros: 'yes', assistant: 'no', note: 'Comet, Dia and Atlas use their own assistant.' },
  { group: 'A browser you live in', label: 'Search and page reading without opening a tab', keiroid: 'yes', playwright: 'no', devtools: 'no', browseros: 'unknown', assistant: 'unknown' },
  { group: 'Trust and safety', label: 'Agents get their own profile, apart from yours', keiroid: 'yes', playwright: 'yes', devtools: 'yes', browseros: 'unknown', assistant: 'unknown' },
  { group: 'Trust and safety', label: 'Hands a sign-in or CAPTCHA to you mid-task', keiroid: 'yes', playwright: 'no', devtools: 'no', browseros: 'unknown', assistant: 'unknown' },
  { group: 'Trust and safety', label: 'Allow, ask or block per site, for agents', keiroid: 'yes', playwright: 'no', devtools: 'no', browseros: 'unknown', assistant: 'unknown' },
  { group: 'Trust and safety', label: 'Hidden prompt-injection text removed from what agents read', keiroid: 'yes', playwright: 'no', devtools: 'no', browseros: 'unknown', assistant: 'unknown' },
  { group: 'Trust and safety', label: 'Ad and tracker blocking built in', keiroid: 'yes', playwright: 'no', devtools: 'no', browseros: 'part', assistant: 'unknown', note: 'BrowserOS lists an ad blocker as coming.' },
  { group: 'Trust and safety', label: 'No analytics, no account', keiroid: 'yes', playwright: 'yes', devtools: 'part', browseros: 'unknown', assistant: 'no', note: 'DevTools MCP sends usage statistics unless you turn them off.' },
  { group: 'Openness', label: 'Open source', keiroid: 'yes', playwright: 'yes', devtools: 'yes', browseros: 'yes', assistant: 'no', note: 'Keiroid is Apache-2.0; BrowserOS is AGPL-3.0.' },
  { group: 'Where others are ahead', label: 'Extensions', keiroid: 'no', playwright: 'no', devtools: 'yes', browseros: 'part', assistant: 'unknown' },
  { group: 'Where others are ahead', label: 'Firefox and WebKit as well as Chromium', keiroid: 'no', playwright: 'yes', devtools: 'no', browseros: 'no', assistant: 'no' },
  { group: 'Where others are ahead', label: 'Runs in CI and Docker', keiroid: 'no', playwright: 'yes', devtools: 'yes', browseros: 'unknown', assistant: 'no', note: 'Keiroid has a headless tray mode; a server image is planned.' },
  { group: 'Where others are ahead', label: 'Scheduled tasks and memory', keiroid: 'part', playwright: 'no', devtools: 'no', browseros: 'yes', assistant: 'part' },
  { group: 'Where others are ahead', label: 'Built-in assistant, nothing to connect', keiroid: 'part', playwright: 'no', devtools: 'no', browseros: 'yes', assistant: 'yes', note: "Keiroid's Ask panel uses a model you choose." },
];

const SCORE = { yes: 2, part: 1, no: 0 };
const TASKS = [['form', 'Fill a form'], ['compare', 'Compare two pages'], ['long-page', 'Read a long page'], ['app', 'Use a single-page app']];
/** @param {number} n */
const number = (n) => Math.round(n).toLocaleString('en-US');
/** @param {number} n */
const dollars = (n) => `$${n.toFixed(2)}`;

/**
 * @typedef {{ kind: Answer | 'number', text: string }} Cell
 * @typedef {{ group: string, label: string, note?: string, measured: boolean, cells: Record<string, Cell>, verdicts: Record<string, Verdict> }} Row
 */

/**
 * Every row of the comparison, with what each product answers and who is ahead of whom.
 * @param {{ dry: any[], script: any[] }} bench the saved benchmark
 * @returns {Row[]}
 */
export function compareRows({ dry, script }) {
  const ids = RIVALS.map((r) => r.id);
  /** @type {Row[]} */
  const rows = FEATURES.map((f) => {
    /** @type {Record<string, Cell>} */
    const cells = { keiroid: { kind: f.keiroid, text: '' } };
    /** @type {Record<string, Verdict>} */
    const verdicts = {};
    for (const id of ids) {
      const answer = /** @type {Answer} */ (f[/** @type {'playwright'} */ (id)]);
      cells[id] = { kind: answer, text: '' };
      verdicts[id] = answer === 'unknown' ? 'open' : f.keiroid === 'unknown' ? 'open' : SCORE[f.keiroid] > SCORE[answer] ? 'ahead' : SCORE[f.keiroid] < SCORE[answer] ? 'behind' : 'even';
    }
    return { group: f.group, label: f.label, note: f.note, measured: false, cells, verdicts };
  });

  const keiroid = dry.find((d) => d.server === 'keiroid');
  const playwright = dry.find((d) => d.server === 'playwright');
  const total = (/** @type {string} */ server) => TASKS.reduce((sum, [id]) => sum + script.find((r) => r.server === server && r.task === id).dollars, 0);
  /** @param {string} label @param {number} mine @param {number} theirs @param {(n: number) => string} format @param {string} [note] */
  const measured = (label, mine, theirs, format, note) => {
    /** @type {Record<string, Cell>} */
    const cells = { keiroid: { kind: 'number', text: format(mine) }, playwright: { kind: 'number', text: format(theirs) } };
    /** @type {Record<string, Verdict>} */
    const verdicts = { playwright: mine < theirs ? 'ahead' : mine > theirs ? 'behind' : 'even' };
    for (const r of RIVALS) if (r.id !== 'playwright') { cells[r.id] = { kind: 'unknown', text: 'not measured' }; verdicts[r.id] = 'open'; }
    return /** @type {Row} */ ({ group: 'Measured against Playwright MCP', label, note, measured: true, cells, verdicts });
  };
  rows.push(
    measured('Tokens to read a long page', keiroid.firstContactTokens['long-page'], playwright.firstContactTokens['long-page'], number, 'Lower is cheaper.'),
    measured('Tokens to compare two pages', keiroid.firstContactTokens.compare, playwright.firstContactTokens.compare, number),
    measured('Tokens for the tool list, on every call', keiroid.toolDefinitionTokens, playwright.toolDefinitionTokens, number),
    measured('Cost to finish four sample tasks', total('keiroid'), total('playwright'), dollars, 'List prices, no caching, no model.'),
    measured('Tokens for a first look at a single-page app', keiroid.firstContactTokens.app, playwright.firstContactTokens.app, number, 'The one place Keiroid costs more: it lists every control on screen.'),
  );
  return rows;
}

/**
 * How many rows Keiroid is ahead on, level on and behind on, against the chosen rivals (a row against a rival with no answer is left out).
 * @param {Row[]} rows @param {string[]} rivals
 */
export function tally(rows, rivals) {
  const count = { ahead: 0, even: 0, behind: 0 };
  for (const row of rows) for (const id of rivals) { const v = row.verdicts[id]; if (v && v !== 'open') count[v]++; }
  return count;
}

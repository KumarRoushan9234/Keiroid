// The agent timeline: the action log grouped into sessions (one agent, no long pause), and its export.
// Pure: main, the UI and tests use it.

/**
 * @typedef {object} LogEntry
 * @property {number} id
 * @property {number} at
 * @property {string} agent
 * @property {string} tool
 * @property {string} detail
 * @property {'ok' | 'denied' | 'error'} result
 * @property {number} [ms]     How long the call took.
 * @property {number} [tab]
 * @property {string} [site]
 * @property {string} [target]  The control it acted on, as the page names it (never what was typed).
 * @property {string} [note]  Why it failed or was refused, or how a handoff ended.
 * @property {string} [url]
 * @property {string} [title]
 * @property {number} [mb]   Memory all of Keiroid used at the time.
 * @property {number} [cpu]  Percent of one core.
 * @property {number} [tokens]  About how much its answer added to the agent's context.
 * @property {boolean} [shot]  A screenshot after the action is kept (in memory only).
 */

/**
 * @typedef {object} Session
 * @property {string} agent
 * @property {number} start
 * @property {number} end
 * @property {LogEntry[]} entries  Oldest first.
 * @property {number} denied
 * @property {number} errors
 * @property {number} peakMB   The most memory Keiroid used during it (0: not known).
 * @property {number} peakCpu
 * @property {number} tokens  About how much all answers added.
 */

/** A pause longer than this starts a new session. */
export const SESSION_GAP_MS = 10 * 60_000;

/**
 * Group the log by agent into sessions, newest session first.
 * @param {LogEntry[]} log  Oldest first. @param {number} [gap]
 * @returns {Session[]}
 */
export function sessions(log, gap = SESSION_GAP_MS) {
  /** @type {Map<string, Session>} */
  const open = new Map();
  /** @type {Session[]} */
  const all = [];
  for (const e of [...log].sort((a, b) => a.at - b.at || a.id - b.id)) {
    let s = open.get(e.agent);
    if (!s || e.at - s.end > gap) {
      s = { agent: e.agent, start: e.at, end: e.at, entries: [], denied: 0, errors: 0, peakMB: 0, peakCpu: 0, tokens: 0 };
      open.set(e.agent, s);
      all.push(s);
    }
    s.entries.push(e);
    s.end = e.at;
    s.peakMB = Math.max(s.peakMB, e.mb ?? 0);
    s.peakCpu = Math.max(s.peakCpu, e.cpu ?? 0);
    s.tokens += e.tokens ?? 0;
    if (e.result === 'denied') s.denied++;
    if (e.result === 'error') s.errors++;
  }
  return all.sort((a, b) => b.end - a.end);
}

/** What each tool did, in words, and its icon (names from ui/icons.js). @type {Record<string, [string, string]>} */
const VERBS = {
  open: ['Opened', 'plus'], navigate: ['Went to', 'forward'], read: ['Read the page', 'book'], click: ['Clicked', 'pick'], type: ['Typed into', 'keyboard'],
  choose: ['Chose', 'check'], press: ['Pressed', 'keyboard'], hover: ['Pointed at', 'pick'], drag: ['Dragged', 'pick'], scroll: ['Scrolled', 'down'],
  screenshot: ['Took a screenshot', 'image'], wait: ['Waited for', 'history'], handoff: ['Asked you to', 'hand'], dialog: ['Answered a dialog', 'window'],
  upload: ['Uploaded', 'import'], pdf: ['Saved as PDF', 'print'], save: ['Bookmarked', 'bookmark'], close: ['Closed the tab', 'x'], tabs: ['Listed tabs', 'tabs'],
  search: ['Searched', 'search'], crawl: ['Read', 'globe'], extract: ['Extracted', 'globe'], run_js: ['Ran JavaScript', 'code'], console: ['Read the console', 'terminal'],
  network: ['Read network requests', 'wifi'], har: ['Exported network log', 'wifi'], devtools: ['Used DevTools', 'code'], shields: ['Shields', 'shield'],
  settings: ['Settings', 'settings'], newtab: ['Changed the new tab', 'palette'], history: ['Searched history', 'history'], downloads: ['Listed downloads', 'download'],
  usage: ['Checked usage', 'activity'], browser: ['Browser', 'window'],
};
/** Tools whose detail only repeats which tab they ran in. */
const TAB_ONLY = /^tab \S+$/;

/** One action in words: what it did, to what, and an icon. @param {Pick<LogEntry, 'tool' | 'detail' | 'target'>} e */
export function describeAction(e) {
  const [verb, icon] = VERBS[e.tool] ?? [e.tool, 'agent'];
  // Refs like e12 mean nothing later: the control's own name does.
  const object = e.target ? `“${e.target}”${e.tool === 'choose' ? `: ${e.detail.replace(/^\S+ /, '')}` : ''}` : TAB_ONLY.test(e.detail) ? '' : e.detail;
  return { verb, object, icon };
}

const CHARS_PER_TOKEN = 4;
/** A picture costs about its pixels / 750, and apps shrink big ones. */
const PICTURE_TOKENS = 1500;

/** About how many tokens a tool's answer is. @param {{ content?: unknown }} result */
export function answerTokens(result) {
  if (!Array.isArray(result?.content)) return 0;
  return result.content.reduce((sum, c) => sum + (c?.type === 'image' ? PICTURE_TOKENS : Math.ceil(String(c?.text ?? '').length / CHARS_PER_TOKEN)), 0);
}

/** "850 tokens", "12k tokens". @param {number} n */
export const tokenText = (n) => `${n < 1000 ? n : `${Math.round(n / 1000)}k`} tokens`;

/** A duration, short: "640 ms", "2.3 s", "3 min 5 s". @param {number} ms */
export function duration(ms) {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
}

/** @param {number} at */
const stamp = (at) => new Date(at).toISOString().replace('T', ' ').slice(0, 19);

/** Inline text for Markdown: one line, no table pipes or backticks. @param {string} text */
const inline = (text) => text.replace(/[\r\n]+/g, ' ').replace(/[|`]/g, (c) => `\\${c}`);

/** The timeline as Markdown, newest session first. @param {LogEntry[]} log @param {string} appName */
export function timelineMarkdown(log, appName) {
  const lines = [`# ${appName} agent timeline`, '', `Exported ${stamp(Date.now())} UTC`, ''];
  for (const s of sessions(log)) {
    const extra = [s.denied ? `${s.denied} denied` : '', s.errors ? `${s.errors} failed` : ''].filter(Boolean).join(', ');
    lines.push(`## ${inline(s.agent)}: ${stamp(s.start)} to ${stamp(s.end)} UTC`, '',
      `${s.entries.length} action${s.entries.length === 1 ? '' : 's'}${extra ? ` (${extra})` : ''}${s.tokens ? `, about ${tokenText(s.tokens)}` : ''}${s.peakMB ? `, at most ${s.peakMB} MB` : ''}`, '',
      '| Time | Action | On | Page | Result | Why | ms |', '| --- | --- | --- | --- | --- | --- | --- |');
    for (const e of s.entries) {
      const { verb, object } = describeAction(e);
      lines.push(`| ${stamp(e.at).slice(11)} | ${inline(verb)} | ${inline(object)} | ${inline(e.url ?? e.site ?? '')} | ${e.result} | ${inline(e.note ?? '')} | ${e.ms ?? ''} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * Keep only well-formed entries from a saved log file.
 * @param {unknown} data @param {number} limit @returns {LogEntry[]}
 */
export function cleanLog(data, limit) {
  if (!Array.isArray(data)) return [];
  /** @type {LogEntry[]} */
  const out = [];
  for (const e of data.slice(-limit)) {
    if (!e || typeof e !== 'object') continue;
    const { id, at, agent, tool, detail, result, ms, tab, site, target, note, url, title, mb, cpu, tokens } = /** @type {Record<string, unknown>} */ (e);
    if (!Number.isInteger(id) || !Number.isFinite(at) || typeof agent !== 'string' || typeof tool !== 'string' || typeof detail !== 'string') continue;
    if (result !== 'ok' && result !== 'denied' && result !== 'error') continue;
    out.push({
      id: /** @type {number} */ (id), at: /** @type {number} */ (at), agent: agent.slice(0, 80), tool: tool.slice(0, 40), detail: detail.slice(0, 200), result,
      ...(Number.isFinite(ms) ? { ms: /** @type {number} */ (ms) } : {}),
      ...(Number.isFinite(mb) && Number(mb) >= 0 ? { mb: Number(mb) } : {}),
      ...(Number.isFinite(cpu) && Number(cpu) >= 0 ? { cpu: Number(cpu) } : {}),
      ...(Number.isInteger(tokens) && Number(tokens) >= 0 ? { tokens: Number(tokens) } : {}),
      ...(Number.isInteger(tab) ? { tab: /** @type {number} */ (tab) } : {}),
      ...(typeof site === 'string' ? { site: site.slice(0, 260) } : {}),
      ...(typeof target === 'string' ? { target: target.slice(0, 120) } : {}),
      ...(typeof note === 'string' ? { note: note.slice(0, 300) } : {}),
      ...(typeof url === 'string' ? { url: url.slice(0, 2000) } : {}),
      ...(typeof title === 'string' ? { title: title.slice(0, 200) } : {}),
    });
  }
  return out;
}

/** Part of the history: one agent's, a stretch of time, or (nothing given) all of it. @typedef {{ agent?: string, from?: number, to?: number }} Which */

/** @param {{ agent: string, at: number }} e @param {Which} which */
export const matches = (e, { agent, from = 0, to = Infinity }) => (!agent || e.agent === agent) && e.at >= from && e.at <= to;

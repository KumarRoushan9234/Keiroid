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
      s = { agent: e.agent, start: e.at, end: e.at, entries: [], denied: 0, errors: 0 };
      open.set(e.agent, s);
      all.push(s);
    }
    s.entries.push(e);
    s.end = e.at;
    if (e.result === 'denied') s.denied++;
    if (e.result === 'error') s.errors++;
  }
  return all.sort((a, b) => b.end - a.end);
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
      `${s.entries.length} action${s.entries.length === 1 ? '' : 's'}${extra ? ` (${extra})` : ''}`, '',
      '| Time | Action | Detail | Site | Result | ms |', '| --- | --- | --- | --- | --- | --- |');
    for (const e of s.entries) {
      lines.push(`| ${stamp(e.at).slice(11)} | ${inline(e.tool)} | ${inline(e.detail)} | ${inline(e.site ?? '')} | ${e.result} | ${e.ms ?? ''} |`);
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
    const { id, at, agent, tool, detail, result, ms, tab, site } = /** @type {Record<string, unknown>} */ (e);
    if (!Number.isInteger(id) || !Number.isFinite(at) || typeof agent !== 'string' || typeof tool !== 'string' || typeof detail !== 'string') continue;
    if (result !== 'ok' && result !== 'denied' && result !== 'error') continue;
    out.push({
      id: /** @type {number} */ (id), at: /** @type {number} */ (at), agent: agent.slice(0, 80), tool: tool.slice(0, 40), detail: detail.slice(0, 200), result,
      ...(Number.isFinite(ms) ? { ms: /** @type {number} */ (ms) } : {}),
      ...(Number.isInteger(tab) ? { tab: /** @type {number} */ (tab) } : {}),
      ...(typeof site === 'string' ? { site: site.slice(0, 260) } : {}),
    });
  }
  return out;
}

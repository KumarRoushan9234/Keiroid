// The agents the Ask panel can command: how each command-line one is started and what its output means. Pure.
import path from 'node:path';

export const RUNNERS = /** @type {const} */ ([
  { id: 'model', name: 'Model' },
  { id: 'claude-code', name: 'Claude Code', program: 'claude' },
  { id: 'opencode', name: 'OpenCode', program: 'opencode' },
  { id: 'codex', name: 'Codex', program: 'codex' },
]);
/** @typedef {typeof RUNNERS[number]['id']} RunnerId */
export const RUNNER_IDS = RUNNERS.map((r) => r.id);

/**
 * @typedef {{ type: 'session', id: string }
 *   | { type: 'text', text: string }
 *   | { type: 'tool', id: string, name: string, detail: string }
 *   | { type: 'tool-done', id: string, ok: boolean }
 *   | { type: 'done' }
 *   | { type: 'error', message: string }} RunEvent
 */
/** @typedef {{ command: string, args: string[], env: Record<string, string> }} Bridge */

/** Claude Code's model choices; '' is whatever it uses by default. */
export const CLAUDE_MODELS = ['', 'opus', 'sonnet', 'haiku'];

/** Session ids go back on a command line, so only the shapes the programs use. */
export const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** A tool's arguments in one short line. @param {unknown} input */
export function toolDetail(input) {
  if (!input || typeof input !== 'object') return '';
  return Object.entries(input).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(' ').slice(0, 200);
}

/** @param {string} name  "mcp__keiroid__open" and "keiroid_open" both read as "open". */
const plainTool = (name) => name.replace(/^mcp__keiroid__|^keiroid_/, '');

/** One line of `claude -p --output-format stream-json`. @param {any} m @returns {RunEvent[]} */
export function parseClaude(m) {
  if (m.type === 'system' && m.subtype === 'init') return m.session_id ? [{ type: 'session', id: String(m.session_id) }] : [];
  if (m.type === 'stream_event') {
    const delta = m.event?.type === 'content_block_delta' ? m.event.delta : null;
    return delta?.type === 'text_delta' && delta.text ? [{ type: 'text', text: delta.text }] : [];
  }
  const blocks = Array.isArray(m.message?.content) ? m.message.content : [];
  if (m.type === 'assistant') {
    return blocks.filter((/** @type {any} */ b) => b.type === 'tool_use')
      .map((/** @type {any} */ b) => ({ type: 'tool', id: String(b.id), name: plainTool(String(b.name)), detail: toolDetail(b.input) }));
  }
  if (m.type === 'user') {
    return blocks.filter((/** @type {any} */ b) => b.type === 'tool_result')
      .map((/** @type {any} */ b) => ({ type: 'tool-done', id: String(b.tool_use_id), ok: !b.is_error }));
  }
  if (m.type === 'result') return [m.is_error ? { type: 'error', message: String(m.result || m.subtype || 'Claude Code failed') } : { type: 'done' }];
  return [];
}

/** One line of `opencode run --format json`. @param {any} m @returns {RunEvent[]} */
export function parseOpenCode(m) {
  /** @type {RunEvent[]} */
  const out = m.type === 'step_start' && m.sessionID ? [{ type: 'session', id: String(m.sessionID) }] : [];
  const part = m.part;
  if (m.type === 'text' && part?.text) out.push({ type: 'text', text: String(part.text) });
  if (m.type === 'tool_use' && part) {
    const id = String(part.callID ?? part.id);
    out.push({ type: 'tool', id, name: plainTool(String(part.tool)), detail: toolDetail(part.state?.input) });
    if (part.state?.status === 'completed' || part.state?.status === 'error') out.push({ type: 'tool-done', id, ok: part.state.status === 'completed' });
  }
  if (m.type === 'error') out.push({ type: 'error', message: String(m.error?.data?.message ?? m.error?.message ?? m.error?.name ?? 'OpenCode failed') });
  return out;
}

/** One line of `codex exec --json`. @param {any} m @returns {RunEvent[]} */
export function parseCodex(m) {
  if (m.type === 'thread.started') return [{ type: 'session', id: String(m.thread_id) }];
  if (m.type === 'turn.completed') return [{ type: 'done' }];
  if (m.type === 'turn.failed') return [{ type: 'error', message: String(m.error?.message ?? 'Codex failed') }];
  if (m.type === 'error') return [{ type: 'error', message: String(m.message ?? 'Codex failed') }];
  const item = m.item;
  if (item?.type === 'mcp_tool_call') {
    if (m.type === 'item.started') return [{ type: 'tool', id: String(item.id), name: String(item.tool), detail: toolDetail(item.arguments) }];
    if (m.type === 'item.completed') return [{ type: 'tool-done', id: String(item.id), ok: item.status !== 'failed' }];
  }
  if (m.type === 'item.completed' && item?.type === 'agent_message' && item.text) return [{ type: 'text', text: String(item.text) }];
  return [];
}

/**
 * Claude Code with Keiroid's tools and nothing else: no built-in shell or file tools, no settings, hooks or other MCP
 * servers of the user's. The task goes in on stdin, never on the command line.
 * @param {string} configFile  An --mcp-config file naming only Keiroid. @param {string} [session] @param {string} [model]
 */
export function claudeRunArgs(configFile, session, model = '') {
  return ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--tools', '',
    '--setting-sources', '', '--disable-slash-commands', '--strict-mcp-config', '--mcp-config', configFile,
    '--allowedTools', 'mcp__keiroid', ...(CLAUDE_MODELS.includes(model) && model ? ['--model', model] : []), ...(session && SESSION_ID.test(session) ? ['--resume', session] : [])];
}

/** @param {Bridge} bridge */
export const claudeMcpConfig = (bridge) => ({ mcpServers: { keiroid: { command: bridge.command, args: bridge.args, env: bridge.env } } });

/** @param {string} [session] */
export function openCodeRunArgs(session) {
  return ['run', '--format', 'json', ...(session && SESSION_ID.test(session) ? ['--session', session] : [])];
}

/**
 * Passed as OPENCODE_CONFIG_CONTENT: only Keiroid's tools are offered, so no shell, files or the user's other MCP servers.
 * A `permission: { '*': 'deny' }` rule is no good here: OpenCode then offers no tools at all. @param {Bridge} bridge
 */
export function openCodeConfig(bridge) {
  return {
    mcp: { keiroid: { type: 'local', command: [bridge.command, ...bridge.args], environment: bridge.env, enabled: true } },
    tools: { '*': false, 'keiroid_*': true },
    permission: { 'keiroid_*': 'allow' },
  };
}

/** Codex with a read-only sandbox, its shell tool off and Keiroid added. @param {Bridge} bridge @param {string} [session] */
export function codexRunArgs(bridge, session) {
  const env = Object.entries(bridge.env).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(', ');
  return ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'read-only',
    '-c', 'features.shell_tool=false',
    '-c', `mcp_servers.keiroid.command=${JSON.stringify(bridge.command)}`,
    '-c', `mcp_servers.keiroid.args=${JSON.stringify(bridge.args)}`,
    '-c', `mcp_servers.keiroid.env={ ${env} }`,
    ...(session && SESSION_ID.test(session) ? ['resume', session] : []), '-'];
}

/**
 * What an npm .cmd shim runs, so it can be started directly (never through a shell, where a path or argument could be
 * read as a command). '' if the shim isn't one we understand. @param {string} shim  Its text. @param {string} dir  Its folder.
 */
export function shimTarget(shim, dir) {
  const found = [...shim.matchAll(/"%(?:~dp0|dp0%)\\?([^"%]+\.(?:exe|js|cjs|mjs))"/gi)].map((m) => m[1]).filter((f) => !/(^|\\)node\.exe$/i.test(f));
  return found.length ? path.win32.join(dir, found[found.length - 1]) : '';
}

/** Whether the Model runner talks to a model on this computer. @param {{ aiProvider: string, aiBaseUrl: string }} settings */
export function isLocalModel(settings) {
  if (settings.aiProvider !== 'openai') return false;
  try {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(settings.aiBaseUrl).hostname);
  } catch {
    return false;
  }
}

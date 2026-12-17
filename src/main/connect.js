// One-click connect for coding and AI apps: shows the exact change to each app's MCP config, writes it only when asked.
// KEIRO_CONNECT_HOME points every path at a test folder, so tests never touch real app configs.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { NAME } from '../shared/brand.js';
import { LEGACY_SERVER_NAMES, SERVER_NAME } from './identity.js';

export { SERVER_NAME };

/** @typedef {{ command: string, args: string[], env: Record<string, string> }} Bridge */
/**
 * @typedef {object} Target
 * @property {string} id
 * @property {string} name
 * @property {'json' | 'toml' | 'cli'} kind
 * @property {string} file        Config file (empty for cli).
 * @property {string} [key]       Top-level JSON key holding servers.
 */

function homes() {
  const home = process.env.KEIRO_CONNECT_HOME || os.homedir();
  const appData = process.env.KEIRO_CONNECT_HOME
    ? path.join(home, 'AppData', 'Roaming')
    : process.platform === 'win32' ? process.env.APPDATA || path.join(home, 'AppData', 'Roaming')
      : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : path.join(home, '.config');
  return { home, appData };
}

/** @returns {Target[]} */
export function targets() {
  const { home, appData } = homes();
  return [
    { id: 'claude-code', name: 'Claude Code', kind: 'cli', file: '' },
    { id: 'claude-desktop', name: 'Claude Desktop', kind: 'json', file: path.join(appData, 'Claude', 'claude_desktop_config.json'), key: 'mcpServers' },
    { id: 'cursor', name: 'Cursor', kind: 'json', file: path.join(home, '.cursor', 'mcp.json'), key: 'mcpServers' },
    { id: 'vscode', name: 'VS Code', kind: 'json', file: path.join(appData, 'Code', 'User', 'mcp.json'), key: 'servers' },
    { id: 'windsurf', name: 'Windsurf', kind: 'json', file: path.join(home, '.codeium', 'windsurf', 'mcp_config.json'), key: 'mcpServers' },
    { id: 'codex', name: 'Codex', kind: 'toml', file: path.join(home, '.codex', 'config.toml') },
  ];
}

/** The server entry an app expects. @param {Target} target @param {Bridge} bridge */
export function entryFor(target, bridge) {
  const env = Object.keys(bridge.env).length ? { env: bridge.env } : {};
  return target.id === 'vscode' ? { type: 'stdio', command: bridge.command, args: bridge.args, ...env } : { command: bridge.command, args: bridge.args, ...env };
}

/**
 * Add or replace our server in a JSON config, keeping everything else.
 * @param {string} text  Current file ('' when missing).
 * @param {string} key
 * @param {object} entry
 */
export function mergeJson(text, key, entry) {
  const config = text.trim() ? JSON.parse(text) : {};
  if (typeof config !== 'object' || config === null || Array.isArray(config)) throw new Error('The config file is not a JSON object.');
  const servers = typeof config[key] === 'object' && config[key] !== null ? config[key] : {};
  const kept = Object.fromEntries(Object.entries(servers).filter(([name]) => !LEGACY_SERVER_NAMES.includes(name)));
  return `${JSON.stringify({ ...config, [key]: { ...kept, [SERVER_NAME]: entry } }, null, 2)}\n`;
}

/** @param {string} s */
const tomlString = (s) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** Add or replace our [mcp_servers.*] table in a Codex config (dropping the tables under old names). @param {string} text @param {Bridge} bridge */
export function mergeToml(text, bridge) {
  const env = Object.entries(bridge.env).map(([k, v]) => `${k} = ${tomlString(v)}`).join(', ');
  const block = [
    `[mcp_servers.${SERVER_NAME}]`,
    `command = ${tomlString(bridge.command)}`,
    `args = [${bridge.args.map(tomlString).join(', ')}]`,
    ...(env ? [`env = { ${env} }`] : []),
  ].join('\n');
  const lines = LEGACY_SERVER_NAMES.reduce(dropTomlTable, text.split(/\r?\n/));
  text = lines.join('\n');
  const start = lines.findIndex((l) => l.trim() === `[mcp_servers.${SERVER_NAME}]`);
  if (start === -1) return `${text.trimEnd()}${text.trim() ? '\n\n' : ''}${block}\n`;
  let end = lines.findIndex((l, i) => i > start && /^\s*\[/.test(l));
  if (end === -1) end = lines.length;
  return [...lines.slice(0, start), ...block.split('\n'), ...(end < lines.length ? [''] : []), ...lines.slice(end)].join('\n').replace(/\n{3,}/g, '\n\n');
}

/** Remove one [mcp_servers.<name>] table. @param {string[]} lines @param {string} name */
function dropTomlTable(lines, name) {
  const start = lines.findIndex((l) => l.trim() === `[mcp_servers.${name}]`);
  if (start === -1) return lines;
  let end = lines.findIndex((l, i) => i > start && /^\s*\[/.test(l));
  if (end === -1) end = lines.length;
  return [...lines.slice(0, start), ...lines.slice(end)];
}

/** The Claude Code command. @param {Bridge} bridge */
export function claudeArgs(bridge) {
  return ['mcp', 'add', '--scope', 'user', SERVER_NAME, ...Object.entries(bridge.env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), '--', bridge.command, ...bridge.args];
}

/** Where `claude` is, or '' if it isn't installed. Prefers a real .exe over npm's .cmd shim. @returns {Promise<string>} */
function findClaude() {
  // A test home can't sandbox the real claude CLI, so tests never see it.
  if (process.env.KEIRO_CONNECT_HOME) return Promise.resolve('');
  return new Promise((resolve) =>
    execFile(process.platform === 'win32' ? 'where' : 'which', ['claude'], { windowsHide: true }, (error, out) => {
      if (error) return resolve('');
      const found = String(out).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      resolve(found.find((f) => /\.exe$/i.test(f)) ?? found.find((f) => /\.cmd$/i.test(f)) ?? found[0] ?? '');
    }));
}

/** Run claude with arguments, never through a shell with unquoted text. @param {string} exe @param {string[]} args */
function runClaude(exe, args) {
  let file = exe;
  let list = args;
  /** @type {import('node:child_process').ExecFileOptions} */
  const options = { windowsHide: true, timeout: 30_000 };
  if (/\.(cmd|bat)$/i.test(exe)) {
    // .cmd files need cmd.exe. Quote every argument and refuse characters cmd would still interpret.
    if ([exe, ...args].some((a) => /["%^&|<>!]/.test(a))) throw new Error('Run the command shown instead.');
    file = 'cmd.exe';
    list = ['/d', '/s', '/c', `"${[exe, ...args].map((a) => `"${a}"`).join(' ')}"`];
    options.windowsVerbatimArguments = true;
  }
  return new Promise((resolve, reject) =>
    execFile(file, list, options, (error, _out, err) => (error ? reject(new Error(String(err || error.message).trim().split('\n')[0])) : resolve(undefined))));
}

/** @param {string} file */
function read(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** Whether a config already has our server (by its key, not by any text that happens to contain the name). @param {Target} t @param {string} text */
export function hasServer(t, text) {
  if (t.kind === 'toml') return text.split(/\r?\n/).some((l) => l.trim() === `[mcp_servers.${SERVER_NAME}]`);
  try {
    return Boolean(JSON.parse(text)?.[t.key ?? 'mcpServers']?.[SERVER_NAME]);
  } catch {
    return false;
  }
}

/** Which apps are on this computer and which already have Keiro. @param {Bridge} bridge */
export async function status(bridge) {
  const hasClaude = Boolean(await findClaude());
  return targets().map((t) => {
    if (t.kind === 'cli') return { id: t.id, name: t.name, installed: Boolean(hasClaude), connected: false, file: '', preview: `claude ${claudeArgs(bridge).map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}` };
    const text = read(t.file);
    const installed = fs.existsSync(path.dirname(t.file));
    return { id: t.id, name: t.name, installed, connected: hasServer(t, text), file: t.file, preview: preview(t, bridge) };
  });
}

/** Just our part of the change, for showing before writing. @param {Target} t @param {Bridge} bridge */
function preview(t, bridge) {
  if (t.kind === 'toml') return mergeToml('', bridge).trim();
  return JSON.stringify({ [t.key ?? 'mcpServers']: { [SERVER_NAME]: entryFor(t, bridge) } }, null, 2);
}

/** Write the change (keeping a .bak of the old file), or run `claude mcp add`. @param {string} id @param {Bridge} bridge */
export async function connect(id, bridge) {
  const t = targets().find((x) => x.id === id);
  if (!t) throw new Error('Unknown app');
  if (t.kind === 'cli') {
    const exe = await findClaude();
    if (!exe) throw new Error('Claude Code is not installed.');
    // Drop entries from before the renames; it's fine if there are none.
    for (const old of LEGACY_SERVER_NAMES) await runClaude(exe, ['mcp', 'remove', '--scope', 'user', old]).catch(() => {});
    await runClaude(exe, claudeArgs(bridge));
    return 'Added to Claude Code';
  }
  const before = read(t.file);
  const after = t.kind === 'toml' ? mergeToml(before, bridge) : mergeJson(before, t.key ?? 'mcpServers', entryFor(t, bridge));
  fs.mkdirSync(path.dirname(t.file), { recursive: true });
  if (before) fs.writeFileSync(`${t.file}.bak`, before);
  fs.writeFileSync(t.file, after);
  return `Added to ${t.name}. Restart it to load ${NAME}.`;
}

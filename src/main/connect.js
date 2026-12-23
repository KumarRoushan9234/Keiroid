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
    { id: 'opencode', name: 'OpenCode', kind: 'json', file: openCodeFile(path.join(home, '.config', 'opencode')), key: 'mcp' },
  ];
}

/** OpenCode reads opencode.jsonc or opencode.json: the one that's there. @param {string} dir */
function openCodeFile(dir) {
  const jsonc = path.join(dir, 'opencode.jsonc');
  return fs.existsSync(jsonc) ? jsonc : path.join(dir, 'opencode.json');
}

/** The server entry an app expects. @param {Target} target @param {Bridge} bridge */
export function entryFor(target, bridge) {
  if (target.id === 'opencode') return { type: 'local', command: [bridge.command, ...bridge.args], environment: bridge.env, enabled: true };
  const env = Object.keys(bridge.env).length ? { env: bridge.env } : {};
  return target.id === 'vscode' ? { type: 'stdio', command: bridge.command, args: bridge.args, ...env } : { command: bridge.command, args: bridge.args, ...env };
}

/**
 * Parse JSON that may contain // and /* *\/ comments and trailing commas: VS Code, Cursor and opencode.jsonc allow them.
 * Strings are copied as-is, so a URL like "https://..." in a string is not mistaken for a comment.
 * @param {string} text
 */
export function parseJsonc(text) {
  text = text.replace(/^\uFEFF/, ''); // Notepad and PowerShell may add a byte-order mark
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < n) {
        if (text[j] === '\\') { j += 2; continue; }
        if (text[j] === '"') { j++; break; }
        j++;
      }
      out += text.slice(i, j);
      i = j;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i += 2;
    } else {
      out += c;
      i++;
    }
  }
  // Trailing commas before } or ], outside strings.
  let clean = '';
  i = 0;
  while (i < out.length) {
    const c = out[i];
    if (c === '"') {
      let j = i + 1;
      while (j < out.length) {
        if (out[j] === '\\') { j += 2; continue; }
        if (out[j] === '"') { j++; break; }
        j++;
      }
      clean += out.slice(i, j);
      i = j;
      continue;
    }
    if (c === ',') {
      let j = i + 1;
      while (j < out.length && /\s/.test(out[j])) j++;
      if (out[j] === '}' || out[j] === ']') { i++; continue; }
    }
    clean += c;
    i++;
  }
  return clean.trim() ? JSON.parse(clean) : {};
}

/**
 * Add or replace our server in a JSON config, keeping everything else.
 * @param {string} text  Current file ('' when missing).
 * @param {string} key
 * @param {object} entry
 */
export function mergeJson(text, key, entry) {
  const config = text.trim() ? parseJsonc(text) : {};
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
  // Codex writes env as a table of its own; ours is inside the block, and TOML allows it only once.
  const lines = dropTomlTable(LEGACY_SERVER_NAMES.reduce(dropTomlServer, text.split(/\r?\n/)), `${SERVER_NAME}.env`);
  text = lines.join('\n');
  const start = lines.findIndex((l) => l.trim() === `[mcp_servers.${SERVER_NAME}]`);
  if (start === -1) return `${text.trimEnd()}${text.trim() ? '\n\n' : ''}${block}\n`;
  let end = lines.findIndex((l, i) => i > start && /^\s*\[/.test(l));
  if (end === -1) end = lines.length;
  return [...lines.slice(0, start), ...block.split('\n'), ...(end < lines.length ? [''] : []), ...lines.slice(end)].join('\n').replace(/\n{3,}/g, '\n\n');
}

/** Remove a server: its table and the ones under it (.env, .tools…). @param {string[]} lines @param {string} name */
function dropTomlServer(lines, name) {
  const under = `[mcp_servers.${name}.`;
  const names = [name, ...lines.map((l) => l.trim()).filter((l) => l.startsWith(under) && l.endsWith(']')).map((l) => l.slice('[mcp_servers.'.length, -1))];
  return names.reduce(dropTomlTable, lines);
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

/** A config about to be changed: '' only when it isn't there yet. One that can't be read must not be replaced. @param {string} file */
function readToChange(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return '';
    throw new Error(`${path.basename(file)} could not be read, so it was left alone.`);
  }
}

/** @param {string} file */
function read(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/**
 * Whether a config already has our server (by its key, not by any text that happens to contain the name). With a
 * bridge, the entry must also run it: one left pointing at a moved or old install is not connected.
 * @param {Target} t @param {string} text @param {Bridge} [bridge]
 */
export function hasServer(t, text, bridge) {
  if (t.kind === 'toml') {
    const lines = text.split(/\r?\n/).map((l) => l.trim());
    const start = lines.indexOf(`[mcp_servers.${SERVER_NAME}]`);
    if (start === -1) return false;
    if (!bridge) return true;
    const end = lines.findIndex((l, i) => i > start && l.startsWith('['));
    const table = lines.slice(start, end === -1 ? lines.length : end);
    return table.includes(`command = ${tomlString(bridge.command)}`) && table.includes(`args = [${bridge.args.map(tomlString).join(', ')}]`);
  }
  try {
    const entry = parseJsonc(text)?.[t.key ?? 'mcpServers']?.[SERVER_NAME];
    if (!entry || !bridge) return Boolean(entry);
    return JSON.stringify([entry.command, entry.args ?? []].flat()) === JSON.stringify([bridge.command, ...bridge.args]);
  } catch {
    return false;
  }
}

/**
 * Which apps are on this computer and which already have Keiroid. `outdated`: connected and working, but through `older`,
 * the way earlier versions did it (a whole Node per app).
 * @param {Bridge} bridge @param {Bridge} [older]
 */
export async function status(bridge, older = bridge) {
  const hasClaude = Boolean(await findClaude());
  const state = (/** @type {Target} */ t, /** @type {string} */ text) => {
    const current = hasServer(t, text, bridge);
    const outdated = !current && hasServer(t, text, older);
    return { connected: current || outdated, outdated };
  };
  return targets().map((t) => {
    // Claude Code keeps its user-wide servers in ~/.claude.json; `claude mcp add` writes them there.
    if (t.kind === 'cli') return { id: t.id, name: t.name, installed: Boolean(hasClaude), ...state({ ...t, kind: 'json' }, read(path.join(homes().home, '.claude.json'))), file: '', preview: `claude ${claudeArgs(bridge).map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}` };
    const text = read(t.file);
    const installed = fs.existsSync(path.dirname(t.file));
    return { id: t.id, name: t.name, installed, ...state(t, text), file: t.file, preview: preview(t, bridge) };
  });
}

/** Just our part of the change, for showing before writing. @param {Target} t @param {Bridge} bridge */
function preview(t, bridge) {
  if (t.kind === 'toml') return mergeToml('', bridge).trim();
  return JSON.stringify({ [t.key ?? 'mcpServers']: { [SERVER_NAME]: entryFor(t, bridge) } }, null, 2);
}

/** The bridge scripts this product has shipped under its old names: an entry that runs one is ours. */
const OLD_BRIDGE = /(keiro|wayline)-mcp/;

/** Whether an app still has our server under an old name. @param {Target} t @param {string} text */
export function hasOldServer(t, text) {
  if (t.kind === 'toml') {
    const lines = text.split(/\r?\n/).map((l) => l.trim());
    return LEGACY_SERVER_NAMES.some((name) => {
      const start = lines.indexOf(`[mcp_servers.${name}]`);
      if (start === -1) return false;
      const end = lines.findIndex((l, i) => i > start && l.startsWith('['));
      return OLD_BRIDGE.test(lines.slice(start, end === -1 ? lines.length : end).join('\n'));
    });
  }
  try {
    const servers = parseJsonc(text)?.[t.key ?? 'mcpServers'] ?? {};
    return LEGACY_SERVER_NAMES.some((name) => OLD_BRIDGE.test(JSON.stringify(servers[name] ?? '')));
  } catch {
    return false;
  }
}

/**
 * After a rename, the apps that already had us still run the old program under the old name. Move just those to the
 * new one; apps that never had us are left alone.
 * @param {Bridge} bridge @returns {Promise<string[]>} the apps updated
 */
export async function upgradeRenamed(bridge) {
  /** @type {string[]} */
  const done = [];
  for (const t of targets()) {
    const old = t.kind === 'cli'
      ? hasOldServer({ ...t, kind: 'json' }, read(path.join(homes().home, '.claude.json')))
      : hasOldServer(t, read(t.file));
    if (!old) continue;
    await connect(t.id, bridge).then(() => done.push(t.name)).catch((error) => console.error(`Could not update ${t.name}:`, error.message));
  }
  return done;
}

/** Write the change (keeping a .bak of the old file), or run `claude mcp add`. @param {string} id @param {Bridge} bridge */
export async function connect(id, bridge) {
  const t = targets().find((x) => x.id === id);
  if (!t) throw new Error('Unknown app');
  if (t.kind === 'cli') {
    const exe = await findClaude();
    if (!exe) throw new Error('Claude Code is not installed.');
    // Drop entries from before the renames, and our own (`add` refuses to replace it); it's fine if there are none.
    for (const old of [...LEGACY_SERVER_NAMES, SERVER_NAME]) await runClaude(exe, ['mcp', 'remove', '--scope', 'user', old]).catch(() => {});
    await runClaude(exe, claudeArgs(bridge));
    return 'Added to Claude Code';
  }
  const before = readToChange(t.file);
  const after = t.kind === 'toml' ? mergeToml(before, bridge) : mergeJson(before, t.key ?? 'mcpServers', entryFor(t, bridge));
  fs.mkdirSync(path.dirname(t.file), { recursive: true });
  if (before) fs.writeFileSync(`${t.file}.bak`, before);
  fs.writeFileSync(t.file, after);
  return `Added to ${t.name}. Restart it to load ${NAME}.`;
}

/** Take our server out of a JSON config, keeping everything else. @param {string} text @param {string} key */
export function dropJson(text, key) {
  const config = parseJsonc(text);
  const { [SERVER_NAME]: _ours, ...others } = config[key] ?? {};
  return `${JSON.stringify({ ...config, [key]: others }, null, 2)}\n`;
}

/** Take our server out of a Codex config. @param {string} text */
export const dropToml = (text) => `${dropTomlServer(text.split(/\r?\n/), SERVER_NAME).join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;

/**
 * On uninstall: remove our entry from every app where it runs this install (keeping a .bak). An entry for another
 * copy, or one the user wrote, stays. One app failing never stops the rest.
 * @param {Bridge} bridge @returns {Promise<string[]>} the apps changed
 */
export async function disconnectAll(bridge) {
  /** @type {string[]} */
  const done = [];
  for (const t of targets()) {
    try {
      if (t.kind === 'cli') {
        if (!hasServer({ ...t, kind: 'json' }, read(path.join(homes().home, '.claude.json')), bridge)) continue;
        const exe = await findClaude();
        if (!exe) continue;
        await runClaude(exe, ['mcp', 'remove', '--scope', 'user', SERVER_NAME]);
      } else {
        const before = read(t.file);
        if (!hasServer(t, before, bridge)) continue;
        const after = t.kind === 'toml' ? dropToml(before) : dropJson(before, t.key ?? 'mcpServers');
        fs.writeFileSync(`${t.file}.bak`, before);
        fs.writeFileSync(t.file, after);
      }
      done.push(t.name);
    } catch (error) {
      console.error(`Could not disconnect ${t.name}:`, error instanceof Error ? error.message : error);
    }
  }
  return done;
}

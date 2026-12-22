import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SERVER_NAME, claudeArgs, entryFor, mergeJson, mergeToml, targets } from '../src/main/connect.js';
import { htmlToMarkdown, needsBrowser } from '../src/main/crawl.js';

const bridge = { command: 'C:\Keiro\Keiro Browser.exe', args: ['C:\Keiro\app.asar\bin\keiro-mcp.js'], env: { ELECTRON_RUN_AS_NODE: '1' } };

test('connect: JSON configs keep other servers and settings', () => {
  const before = JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } } });
  const after = JSON.parse(mergeJson(before, 'mcpServers', { command: 'k', args: [] }));
  assert.equal(after.theme, 'dark');
  assert.deepEqual(after.mcpServers.other, { command: 'x' });
  assert.deepEqual(after.mcpServers[SERVER_NAME], { command: 'k', args: [] });
  // Missing file, and running twice, both end with exactly one entry.
  const twice = JSON.parse(mergeJson(mergeJson('', 'servers', { a: 1 }), 'servers', { a: 2 }));
  assert.deepEqual(twice, { servers: { [SERVER_NAME]: { a: 2 } } });
  assert.throws(() => mergeJson('[1]', 'mcpServers', {}));
  assert.throws(() => mergeJson('{ broken', 'mcpServers', {}));
});

test('connect: commented JSONC configs (VS Code, Cursor, opencode.jsonc) parse and keep working', async () => {
  const { parseJsonc, hasServer } = await import('../src/main/connect.js');
  const jsonc = `{
    // my editor settings
    "mcpServers": {
      "other": { "command": "x", "url": "https://example.com/a//b" }, /* block comment */
    },
  }`;
  const parsed = parseJsonc(jsonc);
  assert.equal(parsed.mcpServers.other.url, 'https://example.com/a//b');
  const after = JSON.parse(mergeJson(jsonc, 'mcpServers', { command: 'k', args: [] }));
  assert.deepEqual(after.mcpServers.other, { command: 'x', url: 'https://example.com/a//b' });
  assert.deepEqual(after.mcpServers[SERVER_NAME], { command: 'k', args: [] });
  const json = /** @type {any} */ ({ kind: 'json', key: 'servers' });
  assert.equal(hasServer(json, '{\n // comment\n "servers": { "keiroid": { "command": "x" } }\n}'), true);
  assert.throws(() => mergeJson('{ broken', 'mcpServers', {}));
});

test('connect: each app gets the entry shape it expects', () => {
  const vscode = targets().find((t) => t.id === 'vscode');
  const cursor = targets().find((t) => t.id === 'cursor');
  assert.ok(vscode && cursor);
  assert.equal(Reflect.get(entryFor(vscode, bridge), 'type'), 'stdio');
  assert.deepEqual(entryFor(cursor, bridge), { command: bridge.command, args: bridge.args, env: bridge.env });
  assert.deepEqual(entryFor(cursor, { command: 'node', args: ['b.js'], env: {} }), { command: 'node', args: ['b.js'] });
});

test('connect: Codex TOML replaces only its own table', () => {
  const added = mergeToml('model = "o3"\n', bridge);
  assert.match(added, /^model = "o3"\n\n\[mcp_servers\.keiroid\]\n/);
  assert.ok(added.includes(`command = ${JSON.stringify(bridge.command)}`), "backslashes escaped");
  assert.ok(added.includes('env = { ELECTRON_RUN_AS_NODE = "1" }'));
  const existing = '[mcp_servers.keiro-browser]\ncommand = "old"\nargs = []\n\n[mcp_servers.wayline]\ncommand = "older"\n\n[mcp_servers.other]\ncommand = "y"\n';
  const replaced = mergeToml(existing, { command: 'new', args: ['a'], env: {} });
  assert.ok(!replaced.includes('"old"'));
  assert.ok(replaced.includes('[mcp_servers.other]\ncommand = "y"'));
  assert.ok(!replaced.includes('"older"'));
  assert.equal(replaced.match(/\[mcp_servers\.keiroid\]/g)?.length, 1);
  assert.ok(!replaced.includes('keiro-browser') && !replaced.includes('wayline'), 'the old names are dropped');
  const again = mergeToml(replaced, { command: 'newer', args: [], env: {} });
  assert.equal(again.match(/mcp_servers\.keiroid\]/g)?.length, 1);
});

test('identity: an old Wayline or Keiro Browser folder moves to Keiro once, and stays put if it cannot move', async () => {
  const { profilesRoot } = await import('../src/main/identity.js');
  const path = await import('node:path');
  const keiro = path.join('A', 'Keiroid');
  for (const old of ['Wayline', 'Keiro Browser']) {
    const have = new Set([path.join('A', old)]);
    /** @type {string[][]} */
    const moved = [];
    assert.equal(profilesRoot('A', { exists: (p) => have.has(p), rename: (a, b) => moved.push([a, b]) }), keiro);
    assert.deepEqual(moved, [[path.join('A', old), keiro]]);
    assert.equal(profilesRoot('A', { exists: (p) => have.has(p), rename: () => { throw new Error('busy'); } }), path.join('A', old));
  }
  const both = new Set([path.join('A', 'Wayline'), path.join('A', 'Keiro Browser')]);
  /** @type {string[][]} */
  const moved = [];
  profilesRoot('A', { exists: (p) => both.has(p), rename: (a, b) => moved.push([a, b]) });
  assert.deepEqual(moved, [[path.join('A', 'Wayline'), keiro]], 'the newest old folder wins');
  assert.equal(profilesRoot('A', { exists: () => false, rename: () => assert.fail('nothing to move') }), keiro);
  assert.equal(profilesRoot('A', { exists: () => true, rename: () => assert.fail('already moved') }), keiro);
});

test('connect: connected means our key exists, not that the name appears somewhere', async () => {
  const { hasServer } = await import('../src/main/connect.js');
  const json = /** @type {any} */ ({ kind: 'json', key: 'mcpServers' });
  assert.equal(hasServer(json, JSON.stringify({ mcpServers: { 'keiro-browser': { command: 'C:/keiro-browser/x' } } })), false);
  assert.equal(hasServer(json, JSON.stringify({ mcpServers: { keiroid: { command: 'x' } } })), true);
  assert.equal(hasServer(json, '{ broken'), false);
  const toml = /** @type {any} */ ({ kind: 'toml' });
  assert.equal(hasServer(toml, '[mcp_servers.keiro-browser]\ncommand = "x"'), false);
  assert.equal(hasServer(toml, '[mcp_servers.keiroid]\ncommand = "x"'), true);
});

test('connect: Claude Code command passes env and the bridge as separate arguments', () => {
  assert.deepEqual(claudeArgs(bridge), ['mcp', 'add', '--scope', 'user', SERVER_NAME, '-e', 'ELECTRON_RUN_AS_NODE=1', '--', bridge.command, ...bridge.args]);
});

test('crawl: markdown from the main content, without chrome or hidden text', () => {
  const html = `<html><head><title> Docs </title><script>evil()</script></head><body>
    <nav>Menu</nav><main><h1>Install</h1><p>Run <code>npm i</code>.</p><p hidden>secret</p>
    <p style="display:none">also secret</p><pre><code>npm start</code></pre></main><footer>Footer</footer></body></html>`;
  const { title, markdown } = htmlToMarkdown(html);
  assert.equal(title, 'Docs');
  assert.match(markdown, /^# Install/);
  assert.ok(markdown.includes('`npm i`'));
  assert.ok(markdown.includes('```\nnpm start\n```'));
  for (const gone of ['Menu', 'Footer', 'secret', 'evil']) assert.ok(!markdown.includes(gone), gone);
});

test('crawl: empty JavaScript shells need a browser', () => {
  assert.equal(needsBrowser('<div id="root"></div>', ''), true);
  assert.equal(needsBrowser('', 'Please enable JavaScript to continue. '.repeat(30)), true);
  assert.equal(needsBrowser('<main>', 'Real words here. '.repeat(60)), false);
  assert.equal(needsBrowser('', '[a](b) '.repeat(200)), true);
});

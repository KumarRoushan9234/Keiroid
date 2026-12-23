import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { connect, status, disconnectAll, dropToml, mergeToml, parseJsonc, targets } from '../src/main/connect.js';

test('uninstall: takes out only the entries that run this install, and keeps the rest', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-disconnect-'));
  const before = process.env.KEIRO_CONNECT_HOME;
  process.env.KEIRO_CONNECT_HOME = home;
  try {
    const here = { command: 'C:\\keiroid\\Keiroid.exe', args: ['C:\\keiroid\\bridge.js'], env: { ELECTRON_RUN_AS_NODE: '1' } };
    const elsewhere = { ...here, command: 'D:\\other\\Keiroid.exe' };
    const file = (/** @type {string} */ id) => targets().find((t) => t.id === id)?.file ?? '';
    fs.mkdirSync(path.dirname(file('cursor')), { recursive: true });
    fs.writeFileSync(file('cursor'), JSON.stringify({ theme: 'x', mcpServers: { other: { command: 'node' } } }));
    fs.mkdirSync(path.dirname(file('codex')), { recursive: true });
    fs.writeFileSync(file('codex'), 'model = "x"\n\n[mcp_servers.other]\ncommand = "node"\n');
    await connect('cursor', here);
    await connect('codex', here);
    await connect('vscode', elsewhere);
    const native = { command: 'C:\\data\\keiroid-mcp.exe', args: [], env: {} };
    await connect('windsurf', native);
    const states = Object.fromEntries((await status(native, here)).map((s) => [s.id, [s.connected, s.outdated]]));
    assert.deepEqual([states.windsurf, states.cursor, states.codex, states.vscode], [[true, false], [true, true], [true, true], [false, false]]);
    assert.deepEqual(await disconnectAll(native), ['Windsurf'], 'only the entries that run it');
    assert.deepEqual(await disconnectAll(here), ['Cursor', 'Codex']);
    assert.deepEqual(parseJsonc(fs.readFileSync(file('cursor'), 'utf8')), { theme: 'x', mcpServers: { other: { command: 'node' } } });
    assert.equal(fs.readFileSync(file('codex'), 'utf8'), 'model = "x"\n\n[mcp_servers.other]\ncommand = "node"\n');
    assert.ok(fs.readFileSync(file('vscode'), 'utf8').includes('other'), 'another copy keeps its entry');
    assert.deepEqual(await disconnectAll(here), [], 'nothing left to do');
  } finally {
    if (before === undefined) delete process.env.KEIRO_CONNECT_HOME; else process.env.KEIRO_CONNECT_HOME = before;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('uninstall: a table in the middle of a Codex config goes cleanly', () => {
  assert.equal(dropToml('[a]\nx = 1\n\n[mcp_servers.keiroid]\ncommand = "k"\n\n[b]\ny = 2\n'), '[a]\nx = 1\n\n[b]\ny = 2\n');
});

test('connect: a config that is there but can\u2019t be read is never replaced', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-connect-'));
  const before = process.env.KEIRO_CONNECT_HOME;
  process.env.KEIRO_CONNECT_HOME = home;
  try {
    const file = targets().find((t) => t.id === 'cursor')?.file ?? '';
    fs.mkdirSync(file, { recursive: true }); // reading a folder fails with something other than "not there"
    await assert.rejects(connect('cursor', { command: 'k', args: [], env: {} }), /could not be read/i);
  } finally {
    if (before === undefined) delete process.env.KEIRO_CONNECT_HOME; else process.env.KEIRO_CONNECT_HOME = before;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('connect: a config saved with a byte-order mark still reads', () => {
  assert.deepEqual(parseJsonc('\uFEFF{"a":1}'), { a: 1 });
});

test('connect: Codex keeps an env table of its own; replacing or removing our server takes it along', () => {
  const text = '[mcp_servers.keiroid]\ncommand = "old"\n\n[mcp_servers.keiroid.env]\nA = "1"\n\n[b]\ny = 2\n';
  assert.equal(dropToml(text), '[b]\ny = 2\n');
  const merged = mergeToml(text, { command: 'new', args: [], env: { B: '2' } });
  assert.equal(merged.match(/mcp_servers\.keiroid\.env/g), null, 'env would be defined twice');
  assert.match(merged, /command = "new"/);
  assert.match(merged, /\[b\]\ny = 2/);
});

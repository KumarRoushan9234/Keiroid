import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { connect, disconnectAll, dropToml, parseJsonc, targets } from '../src/main/connect.js';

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

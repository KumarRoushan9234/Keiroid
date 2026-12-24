import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { installBridge, removeBridge } from '../src/main/bridge.js';

test('bridge: the native program is copied, updated in place, and removed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-bridge-'));
  try {
    const source = path.join(dir, 'shipped');
    const from = { source, dataDir: path.join(dir, 'data'), browser: 'C:\\Keiroid\\Keiroid.exe' };
    assert.equal(installBridge(from), null, 'a build without it falls back');
    fs.writeFileSync(source, 'one');
    const bridge = installBridge(from);
    assert.ok(bridge);
    assert.deepEqual([bridge.args, bridge.env], [[], {}]);
    assert.equal(fs.readFileSync(bridge.command, 'utf8'), 'one');
    const written = fs.statSync(bridge.command).mtimeMs;
    installBridge(from);
    assert.equal(fs.statSync(bridge.command).mtimeMs, written, 'the same program is not written again');
    fs.writeFileSync(source, 'two');
    assert.equal(installBridge(from)?.command, bridge.command, 'apps keep the same path across updates');
    assert.equal(fs.readFileSync(bridge.command, 'utf8'), 'two');
    const folder = path.dirname(bridge.command);
    assert.deepEqual(fs.readdirSync(folder).sort(), ['bridge.json', path.basename(bridge.command)]);
    const config = JSON.parse(fs.readFileSync(path.join(folder, 'bridge.json'), 'utf8'));
    assert.deepEqual([config.name, config.server, config.browser], ['Keiroid', 'keiroid', from.browser]);
    assert.ok(config.instructions);
    removeBridge(from.dataDir);
    assert.equal(fs.existsSync(folder), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

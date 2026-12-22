import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Updater } from '../src/main/updater.js';
import { CHECK_EVERY_MS, compareVersions, nextCheckIn, updateOutcome } from '../src/shared/update-rules.js';

/** An updater on a stand-in for electron-updater. @param {{ check?: () => Promise<any>, version?: string }} [options] */
function make(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-updater-'));
  let checks = 0;
  /** @type {any[][]} */
  const installs = [];
  const auto = Object.assign(new EventEmitter(), {
    autoDownload: false, autoInstallOnAppQuit: false, logger: /** @type {unknown} */ (null),
    checkForUpdates: () => { checks++; return options.check ? options.check() : Promise.resolve(null); },
    quitAndInstall: (/** @type {any[]} */ ...args) => { installs.push(args); },
  });
  const updater = new Updater({ dir, version: options.version ?? '1.0.0', supported: true, auto });
  return { updater, auto, dir, installs, checks: () => checks };
}

test('updates: failures retry soon, then back off to the normal pace', () => {
  assert.equal(nextCheckIn(0), CHECK_EVERY_MS);
  const waits = [1, 2, 3, 4, 50].map(nextCheckIn);
  assert.deepEqual(waits, [...waits].sort((a, b) => a - b));
  assert.ok(waits[0] <= 5 * 60_000);
  assert.equal(waits.at(-1), CHECK_EVERY_MS);
});

test('updates: versions compare by number, and the last update is judged by them', () => {
  assert.equal(compareVersions('0.9.0', '0.10.0'), -1);
  assert.equal(compareVersions('v1.2.3', '1.2.3'), 0);
  assert.equal(updateOutcome(null, '1.0.0'), 'none');
  assert.equal(updateOutcome({ version: 5 }, '1.0.0'), 'none');
  assert.equal(updateOutcome({ version: '1.1.0' }, '1.1.0'), 'installed');
  assert.equal(updateOutcome({ version: '1.1.0' }, '1.0.0'), 'failed');
});

test('updates: several checks at once ask GitHub once, and a failure is told and counted', async () => {
  const { updater, checks } = make({ check: () => Promise.reject(new Error('offline')) });
  const said = await Promise.all([updater.check(), updater.check()]);
  assert.equal(checks(), 1);
  assert.match(said[0], /Could not reach GitHub/);
  assert.equal(updater.failures, 1);
});

test('updates: listeners are wired once, progress is reported, then it is ready and installs', async () => {
  const { updater, auto, installs, dir } = make({ check: async () => { auto.emit('update-available', { version: '1.1.0' }); return { updateInfo: { version: '1.1.0' } }; } });
  assert.equal(updater.install(), false, 'nothing to install yet');
  assert.match(await updater.check(), /Downloading version 1\.1\.0/);
  auto.emit('download-progress', { percent: 41.6 });
  assert.equal(updater.percent, 42);
  assert.match(await updater.check(), /42%/);
  assert.equal(auto.listenerCount('update-downloaded'), 1);
  auto.emit('update-downloaded', { version: '1.1.0' });
  assert.equal(updater.ready, '1.1.0');
  assert.equal(updater.downloading, '');
  assert.equal(updater.install(), true);
  assert.deepEqual(installs, [[true, true]]);
  // The next start: still the old version means it didn't go in; said once.
  const next = new Updater({ dir, version: '1.0.0', supported: true, auto });
  assert.deepEqual(next.lastOutcome(), { outcome: 'failed', version: '1.1.0' });
  assert.equal(next.lastOutcome().outcome, 'none');
});

test('updates: a broken state file is ignored', () => {
  const { updater, dir } = make();
  fs.writeFileSync(path.join(dir, 'update.json'), '{nope');
  assert.equal(updater.lastOutcome().outcome, 'none');
});

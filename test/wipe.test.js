import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { WIPE_MARKER, requestWipe, wipeIfRequested, wipeTargets } from '../src/main/wipe.js';

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-wipe-'));

test('wipe: everything goes, old-name folders included, and only on request', () => {
  const appData = temp();
  const folders = ['Keiroid', 'Keiro', 'Wayline', 'Keiro Browser', 'Other app'].map((n) => path.join(appData, n));
  for (const f of folders) {
    fs.mkdirSync(path.join(f, 'Profiles', 'Work'), { recursive: true });
    fs.writeFileSync(path.join(f, 'settings.json'), '{}');
  }
  const targets = wipeTargets({ appData, baseDir: folders[0] });
  assert.deepEqual(targets.map((t) => path.basename(t)).sort(), ['Keiro', 'Keiro Browser', 'Keiroid', 'Wayline']);

  assert.equal(wipeIfRequested(folders[0], targets), false, 'no marker, nothing deleted');
  assert.ok(fs.existsSync(path.join(folders[1], 'settings.json')));

  requestWipe(folders[0]);
  assert.ok(fs.existsSync(path.join(folders[0], WIPE_MARKER)));
  assert.equal(wipeIfRequested(folders[0], targets), true);
  for (const f of folders.slice(0, 4)) assert.equal(fs.existsSync(f), false, `${path.basename(f)} is gone`);
  assert.ok(fs.existsSync(folders[4]), 'another app is left alone');
  fs.rmSync(appData, { recursive: true, force: true });
});

test('wipe: refuses roots, the home folder and appData, and a folder that is not ours', () => {
  const appData = temp();
  assert.ok(!wipeTargets({ appData, baseDir: appData }).includes(path.resolve(appData)), 'appData itself is never a target');
  assert.deepEqual(wipeTargets({ appData, baseDir: path.join(appData, 'Documents') }).filter((t) => t.endsWith('Documents')), []);
  assert.deepEqual(wipeTargets({ appData, baseDir: appData, testDir: path.parse(appData).root }), []);
  assert.deepEqual(wipeTargets({ appData, baseDir: appData, testDir: os.homedir() }), []);
  const test = path.join(appData, 'a', 'b');
  assert.deepEqual(wipeTargets({ appData, baseDir: appData, testDir: test }), [path.resolve(test)]);
  fs.rmSync(appData, { recursive: true, force: true });
});

test('wipe: a folder that cannot be removed does not stop the others', () => {
  const dir = temp();
  fs.writeFileSync(path.join(dir, WIPE_MARKER), '1');
  /** @type {string[]} */
  const removed = [];
  const quiet = console.error;
  console.error = () => {};
  wipeIfRequested(dir, ['a', 'b'], { rm: (p) => { if (p === 'a') throw new Error('busy'); removed.push(p); } });
  console.error = quiet;
  assert.deepEqual(removed, ['b']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('wipe: the running process keeps its lock file, everything else goes, in a profile folder too', () => {
  const appData = temp();
  const base = path.join(appData, 'Keiroid');
  const userData = path.join(base, 'Profiles', 'Work');
  fs.mkdirSync(path.join(userData, 'Network'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'lockfile'), '');
  fs.writeFileSync(path.join(userData, 'settings.json'), '{}');
  fs.writeFileSync(path.join(base, 'settings.json'), '{}');
  requestWipe(userData);
  assert.equal(wipeIfRequested(userData, [base]), true);
  assert.deepEqual(fs.readdirSync(userData), ['lockfile']);
  assert.deepEqual(fs.readdirSync(base), ['Profiles']);
  assert.deepEqual(fs.readdirSync(path.join(base, 'Profiles')), ['Work']);
  fs.rmSync(appData, { recursive: true, force: true });
});

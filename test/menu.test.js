import assert from 'node:assert/strict';
import test from 'node:test';
import { fit, formatAccel, toModel } from '../src/shared/menu.js';

test('menu: items become a model with ids, and each click is kept by id', () => {
  let ran = '';
  const { model, runs } = toModel([
    { type: 'separator' },
    { label: 'New tab', icon: 'plus', accelerator: 'CmdOrCtrl+T', click: () => (ran = 'new') },
    { type: 'separator' },
    { type: 'separator' },
    { label: 'Off', enabled: false, click: () => (ran = 'off') },
    { label: 'Zoom', submenu: [{ label: 'In', click: () => (ran = 'in') }] },
    { label: 'No action' },
    { type: 'separator' },
  ], 'win32');
  assert.equal(model.length, 5, 'leading, doubled and trailing separators are dropped');
  const [first, sep, off, zoom, none] = /** @type {any[]} */ (model);
  assert.deepEqual([first.label, first.accel, first.icon, first.enabled], ['New tab', 'Ctrl+T', 'plus', true]);
  assert.ok('sep' in sep);
  assert.equal(off.enabled, false);
  assert.equal(none.enabled, false, 'an item with nothing to do is disabled');
  assert.equal(zoom.submenu[0].label, 'In');
  runs.get(zoom.submenu[0].id)?.();
  assert.equal(ran, 'in');
  runs.get(first.id)?.();
  assert.equal(ran, 'new');
  assert.ok(!JSON.stringify(model).includes('=>'), 'the model has no functions');
});

test('menu: shortcuts are written the platform way', () => {
  assert.equal(formatAccel('CmdOrCtrl+Shift+T', 'win32'), 'Ctrl+Shift+T');
  assert.equal(formatAccel('CmdOrCtrl+Shift+T', 'darwin'), '⌘⇧T');
  assert.equal(formatAccel('Shift+Escape', 'linux'), 'Shift+Esc');
  assert.equal(formatAccel('', 'win32'), '');
});

test('menu: stays on screen, flipping at the right and bottom edges', () => {
  assert.deepEqual(fit({ x: 100, y: 100 }, 200, 300, 1000, 800), { x: 100, y: 100 });
  assert.deepEqual(fit({ x: 900, y: 100 }, 200, 300, 1000, 800), { x: 700, y: 100 }, 'opens left of the point');
  assert.deepEqual(fit({ x: 100, y: 700 }, 200, 300, 1000, 800), { x: 100, y: 400 }, 'opens above the point');
  assert.deepEqual(fit({ x: 990, y: 44, align: 'right' }, 260, 300, 1000, 800), { x: 730, y: 44 }, 'right-aligned under a button');
  assert.deepEqual(fit({ x: 50, y: 50 }, 2000, 2000, 1000, 800), { x: 8, y: 8 }, 'too big: pinned to the corner');
});

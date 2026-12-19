import test from 'node:test';
import assert from 'node:assert/strict';
import { EXTRA_SHORTCUTS, tabForNumber } from '../src/shared/shortcuts.js';

test('Ctrl+1 to 8 pick that tab, Ctrl+9 the last, a missing one nothing', () => {
  const ids = [10, 11, 12];
  assert.equal(tabForNumber(ids, 1), 10);
  assert.equal(tabForNumber(ids, 3), 12);
  assert.equal(tabForNumber(ids, 9), 12);
  assert.equal(tabForNumber(ids, 5), undefined);
  assert.equal(tabForNumber([], 9), undefined);
});

test('no key is bound twice', () => {
  const keys = EXTRA_SHORTCUTS.map((s) => s.accelerator);
  assert.equal(new Set(keys).size, keys.length);
});

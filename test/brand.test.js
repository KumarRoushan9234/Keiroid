import assert from 'node:assert/strict';
import test from 'node:test';
import { problems } from '../scripts/check-brand.mjs';
import { FULL_NAME, MAKER, NAME } from '../src/shared/brand.js';

test('brand: name, maker, logos and package names are unchanged', () => {
  assert.deepEqual(problems(), []);
  assert.equal(FULL_NAME, `${NAME} by ${MAKER}`);
});

test('design check: passes now, and catches what it is for', async () => {
  const { run, colourProblems, offScale, htmlProblems, contrast } = await import('../scripts/check-design.mjs');
  assert.deepEqual(run().problems, []);
  assert.equal(colourProblems('x.css', '.a { color: #ff0000; }').length, 1);
  assert.equal(colourProblems('x.css', '.a { box-shadow: 0 0 4px rgb(0 0 0 / 0.3); }').length, 0, 'shadows may use black');
  assert.equal(colourProblems('x.css', '.a { color: #fff; } /* design-ok: reason */').length, 0);
  assert.equal(offScale('.a { padding: 8px 12px; gap: 4px; border-radius: 999px; }'), 0);
  assert.equal(offScale('.a { padding: 7px 10px; }'), 2);
  assert.equal(htmlProblems('x.js', "el.innerHTML = svg('plus');").length, 0);
  assert.equal(htmlProblems('x.js', 'el.innerHTML = `<b>${name}</b>`;').length, 1);
  assert.ok(Math.abs(contrast('#000000', '#ffffff') - 21) < 0.01);
});

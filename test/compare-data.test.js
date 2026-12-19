import test from 'node:test';
import assert from 'node:assert/strict';
import { FEATURES, RIVALS, compareRows, tally } from '../scripts/compare-data.mjs';

/** @param {import('../scripts/compare-data.mjs').Row[]} rows @param {string} text */
const row = (rows, text) => {
  const found = rows.find((r) => r.label.includes(text));
  if (!found) throw new Error(`no row ${text}`);
  return found;
};

const bench = {
  dry: [
    { server: 'keiroid', toolDefinitionTokens: 3000, firstContactTokens: { form: 100, compare: 200, 'long-page': 5000, app: 150 } },
    { server: 'playwright', toolDefinitionTokens: 4400, firstContactTokens: { form: 250, compare: 400, 'long-page': 65000, app: 80 } },
  ],
  script: ['form', 'compare', 'long-page', 'app'].flatMap((task) => [{ server: 'keiroid', task, dollars: 0.05 }, { server: 'playwright', task, dollars: 0.1 }]),
};

test('every feature answers for every product with a known value', () => {
  const known = ['yes', 'part', 'no', 'unknown'];
  for (const f of FEATURES) for (const key of /** @type {('keiroid' | 'playwright' | 'devtools' | 'browseros' | 'assistant')[]} */ (['keiroid', ...RIVALS.map((r) => r.id)])) assert.ok(known.includes(f[key]), `${f.label}: ${key}`);
});

test('a better answer is ahead, a worse one behind, an unchecked one never counted', () => {
  const rows = compareRows(bench);
  const ci = row(rows, 'Runs in CI and Docker');
  assert.equal(ci.verdicts.playwright, 'behind');
  const isolated = row(rows, 'Agents get their own profile');
  assert.equal(isolated.verdicts.playwright, 'even');
  assert.equal(isolated.verdicts.browseros, 'open');
  const handoff = row(rows, 'Hands a sign-in');
  assert.equal(handoff.verdicts.playwright, 'ahead');
});

test('measured rows come from the benchmark, and the one Keiroid loses is shown as lost', () => {
  const rows = compareRows(bench);
  const long = row(rows, 'Tokens to read a long page');
  assert.equal(long.cells.keiroid.text, '5,000');
  assert.equal(long.verdicts.playwright, 'ahead');
  assert.equal(long.verdicts.devtools, 'open');
  assert.equal(row(rows, 'single-page app').verdicts.playwright, 'behind');
});

test('the tally leaves out rows with no answer', () => {
  const rows = compareRows(bench);
  const t = tally(rows, ['playwright']);
  assert.equal(t.ahead + t.even + t.behind, rows.length);
  const unknownOnly = tally(rows, ['assistant']);
  assert.ok(unknownOnly.ahead + unknownOnly.even + unknownOnly.behind < rows.length);
});

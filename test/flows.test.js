import assert from 'node:assert/strict';
import test from 'node:test';
import { playwright, cleanPlan, nextRun, refArgs, sayStep, stepOf, trimSteps } from '../src/shared/flows.js';
import { homeOf } from '../src/shared/privacy.js';

const spot = { role: 'button', name: 'Add "one"', nth: 1, of: 2, css: '#add' };

test('flows: a call becomes a step without tab ids and refs', () => {
  assert.deepEqual(refArgs({ tab: 3, ref: 'e4', from: 'email' }), ['ref']);
  assert.deepEqual(stepOf({ tool: 'click', tab: 1, args: { tab: 7, ref: 'e4' }, spots: { ref: spot } }), { do: 'click', tab: 1, args: {}, spots: { ref: spot } });
  assert.deepEqual(stepOf({ tool: 'account', tab: 1, args: { tab: 7, do: 'code', from: 'phone' } }).args, { do: 'code', from: 'phone' });
});

test('flows: looks in between are dropped, the answer at the end stays', () => {
  const s = (/** @type {string} */ d) => ({ do: d, tab: 1, args: {} });
  assert.deepEqual(trimSteps(['open', 'read', 'click', 'read'].map(s)).map((x) => x.do), ['open', 'click', 'read']);
  assert.deepEqual(trimSteps(['open', 'read', 'click'].map(s)).map((x) => x.do), ['open', 'click']);
});

test('flows: a step reads like a sentence, and a site is known by its home', () => {
  assert.equal(sayStep({ do: 'type', tab: 1, args: { text: 'shoes', submit: true }, spots: { ref: { ...spot, name: 'Search' } } }), 'Type “shoes” in “Search” and press Enter');
  assert.deepEqual(['https://www.shop.co.uk/x', 'https://shop.co.uk', 'https://a.github.io', 'http://127.0.0.1:80/', 'about:blank', ''].map(homeOf), ['shop.co.uk', 'shop.co.uk', 'a.github.io', '127.0.0.1', '', '']);
});

test('flows: the next run is in the computer’s own time, and never in the past', () => {
  const at = (/** @type {string} */ s) => new Date(s).getTime();
  const plan = (/** @type {object} */ p) => cleanPlan(p);
  const now = at('2026-12-25T10:00:00'); // a Friday
  assert.equal(nextRun(plan({}), now), 0);
  assert.equal(nextRun(plan({ every: 'hour' }), now), now + 3_600_000);
  assert.equal(nextRun(plan({ every: 'day', at: '10:30' }), now), at('2026-12-25T10:30:00'));
  assert.equal(nextRun(plan({ every: 'day', at: '10:00' }), now), at('2026-12-26T10:00:00'));
  assert.equal(nextRun(plan({ every: 'week', at: '09:00', day: 5 }), now), at('2027-01-01T09:00:00'));
  assert.equal(nextRun(plan({ every: 'week', at: '09:00', day: 0 }), now), at('2026-12-27T09:00:00'));
  assert.deepEqual(cleanPlan({ every: 'second', at: '25:00', day: 9, minutes: 1e9, memory: -1, tell: 1, fix: 'yes' }), cleanPlan({}));
});

test('flows: the Playwright test is real code, and nothing in a name or a page can add to it', async () => {
  const code = playwright('Buy "it"`${1}', [
    { do: 'open', tab: 1, args: { url: 'https://a.example/' } },
    { do: 'click', tab: 1, args: {}, spots: { ref: spot }, opens: 2 },
    { do: 'type', tab: 2, args: { text: "x'); evil();\n//", submit: true }, spots: { ref: { ...spot, role: 'textbox', name: 'Name', of: 1, nth: 0 } } },
    { do: 'account', tab: 2, args: { do: 'login\nevil()' } },
    { do: 'wait', tab: 2, args: { text: 'Done' } },
  ]);
  assert.match(code, /page\.getByRole\("button", \{ name: "Add \\"one\\"", exact: true \}\)\.nth\(1\)\.click\(\)/);
  assert.match(code, /\[page2\] = await Promise\.all\(\[page\.waitForEvent\('popup'\)/);
  /** @type {string[]} */
  const did = [];
  const thing = new Proxy(() => {}, { get: (_t, key) => (key === 'then' ? undefined : (/** @type {unknown[]} */ ...args) => { did.push(`${String(key)}(${args.filter((a) => typeof a === 'string').join()})`); return thing; }) });
  // eslint-disable-next-line no-new-func
  const run = new Function('test', 'expect', 'evil', code.replace(/^import.*\n/, 'let running;\n').replace(/^test\(/m, 'running = test(').concat('\nreturn running;'));
  await run((/** @type {string} */ _name, /** @type {(o: object) => Promise<void>} */ fn) => fn({ page: new Proxy(thing, { get: (t, k, r) => (k === 'waitForEvent' ? () => ({ then: (/** @type {Function} */ ok) => ok(thing) }) : Reflect.get(t, k, r)) }) }), () => thing, () => did.push('EVIL'));
  assert.ok(did.includes("fill(x'); evil();\n//)"), did.join(' '));
  assert.ok(!did.includes('EVIL'));
});

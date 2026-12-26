import assert from 'node:assert/strict';
import test from 'node:test';
import { playwright, refArgs, sayStep, sitesOf, stepOf, trimSteps } from '../src/shared/flows.js';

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

test('flows: a step reads like a sentence, and the sites it opens are known', () => {
  assert.equal(sayStep({ do: 'type', tab: 1, args: { text: 'shoes', submit: true }, spots: { ref: { ...spot, name: 'Search' } } }), 'Type “shoes” in “Search” and press Enter');
  assert.deepEqual(sitesOf([{ do: 'open', tab: 1, args: { url: 'https://a.example/x' } }, { do: 'navigate', tab: 1, args: { to: 'back' } }]), ['a.example']);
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

import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { PasswordApp, sameHost } from '../src/main/password-app.js';
import { Vault } from '../src/main/vault.js';

const ID1 = 'abcdefghijklmnopqrstuvwxyz';
/** @param {string} which @param {Record<string, unknown>} answers */
function app(which, answers) {
  /** @type {{ args: string[], env: Record<string, string> | undefined }[]} */
  const calls = [];
  const it = new PasswordApp({ which: () => which, session: () => 's3ss', run: () => async (args, env) => {
    calls.push({ args, env });
    const hit = Object.entries(answers).find(([start]) => args.join(' ').startsWith(start));
    if (!hit) throw new Error('locked');
    return JSON.stringify(hit[1]);
  } });
  return { it, calls };
}

test('password app: a login is offered on its own host only', () => {
  assert.ok(sameHost('https://www.shop.example/login', 'https://shop.example/'));
  assert.ok(sameHost('shop.example', 'https://shop.example/'));
  for (const other of ['https://evil.shop.example', 'https://shop.example.evil.example', '', 'nonsense//']) assert.ok(!sameHost(other, 'https://shop.example/'), other);
});

test('password app: 1Password and Bitwarden logins, and nothing for http pages or other sites', async () => {
  const op = app('1password', {
    'item list': [{ id: ID1, additional_information: 'ada', urls: [{ href: 'https://shop.example' }] }, { id: 'zzzzzzzzzzzz', urls: [{ href: 'https://other.example' }] }, { id: '--help', urls: [{ href: 'https://shop.example' }] }],
    [`item get ${ID1}`]: { fields: [{ purpose: 'USERNAME', value: 'ada' }, { purpose: 'PASSWORD', value: 'pw1' }] },
  });
  assert.deepEqual(await op.it.forPage('https://shop.example/login'), [{ id: ID1, username: 'ada' }]);
  assert.deepEqual(await op.it.reveal(ID1), { username: 'ada', password: 'pw1' });
  await assert.rejects(op.it.reveal('--vault=x'), /Unknown login/);
  assert.deepEqual(await op.it.forPage('http://shop.example/login'), []);
  const uuid = '11111111-2222-3333-4444-555555555555';
  const bw = app('bitwarden', { 'list items': [{ id: uuid, type: 1, login: { username: 'bo', uris: [{ uri: 'https://shop.example' }] } }, { id: uuid, type: 2 }], [`get item ${uuid}`]: { login: { username: 'bo', password: 'pw2' } } });
  assert.deepEqual(await bw.it.forPage('https://shop.example/'), [{ id: uuid, username: 'bo' }]);
  assert.equal((await bw.it.reveal(uuid)).password, 'pw2');
  assert.ok(bw.calls.every((c) => c.env?.BW_SESSION === 's3ss' && !c.args.includes('s3ss')), 'the session is never on the command line');
  await assert.rejects(app('bitwarden', {}).it.forPage('https://shop.example/'), /Bitwarden: locked/);
  assert.deepEqual(await app('', {}).it.forPage('https://shop.example/'), []);
});

test('key safe: a key goes only into its own sites, and its value is never listed', () => {
  const db = new DatabaseSync(':memory:');
  const vault = new Vault(db, { encrypt: (t) => Buffer.from([...t].reverse().join('')), decrypt: (b) => [...b.toString()].reverse().join(''), available: () => true });
  vault.saveKey(' Stripe  test ', ['dashboard.stripe.com'], ' sk_test_1 ');
  assert.equal(vault.useKey('stripe test', 'https://docs.stripe.com/x'), 'sk_test_1');
  for (const url of ['https://stripe.com.evil.example/', 'https://evil.example/?stripe.com', 'about:blank']) assert.equal(vault.useKey('Stripe test', url), '', url);
  assert.deepEqual(vault.keysFor('https://stripe.com/'), ['Stripe test']);
  assert.ok(!JSON.stringify(vault.keys()).includes('sk_test'));
  assert.ok(!Buffer.from(/** @type {Uint8Array} */ (db.prepare('SELECT secret FROM keys').get()?.secret)).toString().includes('sk_test'));
  for (const [name, sites, value] of /** @type {[string, string[], string][]} */ ([['', ['a.example'], 'k'], ['A', [], 'k'], ['A', ['a.example'], ' ']])) assert.throws(() => vault.saveKey(name, sites, value));
  vault.removeKey(vault.keys()[0].id);
  assert.deepEqual(vault.keys(), []);
});

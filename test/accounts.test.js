import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Accounts, RETRY_MS, SIGNUPS_A_DAY } from '../src/main/accounts.js';
import { Vault } from '../src/main/vault.js';

const cipher = { encrypt: (/** @type {string} */ t) => Buffer.from(t).reverse(), decrypt: (/** @type {Buffer} */ b) => Buffer.from(b).reverse().toString(), available: () => true };
function make() {
  const db = new DatabaseSync(':memory:');
  const vault = new Vault(db, cipher);
  return { vault, accounts: new Accounts(db, vault, () => ({ email: 'ada@example.com' })) };
}

test('accounts: only the ones agents made are listed, newest first, without passwords', () => {
  const { accounts } = make();
  accounts.note('https://a.example/login', 'ada', 'Claude Code', false, 1);
  accounts.note('https://b.example/join', 'ada', 'Claude Code', true, 2);
  accounts.note('https://c.example/join', 'ada', 'Codex', true, 3);
  assert.deepEqual(accounts.made().map((a) => [a.origin, a.username, a.agent]), [['https://c.example', 'ada', 'Codex'], ['https://b.example', 'ada', 'Claude Code']]);
  // Signing in later doesn't turn a made account into a used one.
  accounts.note('https://b.example/login', 'ada', 'Claude Code', false, 4);
  assert.equal(accounts.made().length, 2);
});

test('accounts: one per site, but a form sent back with an error can be filled again', () => {
  const { accounts, vault } = make();
  const url = 'https://a.example/join';
  assert.equal(accounts.existing(url), null);
  vault.save(url, 'ada@example.com', 'secret-one');
  assert.equal(accounts.existing(url), 'ada@example.com', 'the user already had one');
  accounts.note(url, 'ada@example.com', 'Claude Code', true, 1000);
  assert.equal(accounts.existing(url, 2000), null, 'made a moment ago: the same sign-up again');
  assert.equal(accounts.existing(url, 1000 + RETRY_MS + 1), 'ada@example.com', 'later it is an account like any other');
  assert.equal(accounts.existing('https://www.a.example/join', 1000 + RETRY_MS + 1), 'ada@example.com');
});

test('accounts: a pile of sign-ups in one day gets asked about', () => {
  const { accounts } = make();
  const now = Date.now();
  for (let i = 0; i < SIGNUPS_A_DAY; i++) {
    assert.equal(accounts.busyDay(now), false);
    accounts.note(`https://s${i}.example/`, 'ada', 'Claude Code', true, now);
  }
  assert.equal(accounts.busyDay(now), true);
  assert.equal(accounts.busyDay(now + 25 * 3_600_000), false);
});

test('accounts: forgetting one takes its saved password; taking sign-ins back names every site once', () => {
  const { accounts, vault } = make();
  vault.save('https://a.example/', 'ada', 'pw-a-ada');
  vault.save('https://a.example/', 'bob', 'pw-a-bob');
  accounts.note('https://a.example/', 'ada', 'Claude Code', true);
  accounts.note('https://b.example/', 'ada', 'Claude Code', false);
  assert.deepEqual(accounts.takeBack().sort(), ['https://a.example', 'https://b.example']);
  assert.deepEqual(accounts.takeBack(), ['https://a.example']);
  accounts.forget(accounts.made()[0].id);
  assert.deepEqual(accounts.made(), []);
  assert.deepEqual(vault.all().map((l) => l.username), ['bob']);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { KEY_PATTERN, withoutKeys } from '../src/shared/api-keys.js';

// Built here, so that no file holds something that looks like a real key.
const random = 'aB3dE5fG7hJ9kL1mN2pQ4rS6tU8vW0xY';
const KEYS = [`sk-${random}`, `sk-ant-${random}`, `sk_live_${random}`, `ghp_${random}`, `github_pat_${random}${random}`, `AKIA${'A1B2C3D4E5F6G7H8'}`, `AIza${random}abc`,
  `xoxb-${random}`, `npm_${random}`, `hf_${random}`, `keiro_${random.toLowerCase()}`, `eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.${random}`];

test('known keys are hidden wherever they stand', () => {
  for (const key of KEYS) {
    for (const text of [key, `Key: ${key}.`, `Key: ${key.replaceAll('_', '\\_')}`, `{"k":"${key}"}`, `https://x.example/?k=${key}&a=1`]) {
      assert.ok(!withoutKeys(text).includes(key.slice(-20)), text);
      assert.match(withoutKeys(text), /\[hidden key\]/);
    }
    assert.ok(new RegExp(KEY_PATTERN).test(key));
  }
});

test('an unknown key is hidden when its name says what it is', () => {
  assert.equal(withoutKeys(`client_secret: ${random}`), 'client_secret: [hidden key]');
  assert.equal(withoutKeys(`client\\_secret: ${random}`), 'client\\_secret: [hidden key]');
  assert.equal(withoutKeys(`"apiKey": "${random}"`), '"apiKey": "[hidden key]"');
  assert.equal(withoutKeys(`Authorization: Bearer ${random}`), 'Authorization: Bearer [hidden key]');
  assert.ok(!withoutKeys(`-----BEGIN RSA PRIVATE KEY-----\n${random}\n-----END RSA PRIVATE KEY-----`).includes(random));
});

test('ordinary text stays as it is', () => {
  for (const text of ['Create an API key: read the documentation-about-keys first', 'sk-learn and sk-button', 'commit 9f8e7d6c5b4a39281706f5e4d3c2b1a0ffffffff', 'Secret: https://example.com/a/b/c/1234567890123',
    'task-force-for-all-the-people-in-the-room', 'Order 1234567890123456789012']) assert.equal(withoutKeys(text), text);
});

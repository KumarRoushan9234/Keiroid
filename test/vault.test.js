import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Vault, loginOrigin, parsePasswordCsv } from '../src/main/vault.js';

// Stand-in for the OS keychain: reversible, and never stores the plain text.
const cipher = {
  encrypt: (/** @type {string} */ t) => Buffer.from(`enc:${Buffer.from(t).toString('base64')}`),
  decrypt: (/** @type {Buffer} */ b) => Buffer.from(b.toString().slice(4), 'base64').toString(),
  available: () => true,
};
const vault = () => new Vault(new DatabaseSync(':memory:'), cipher);

test('vault: save, offer, update, reveal, never stores plain text', () => {
  const v = vault();
  assert.equal(v.offerFor('https://app.dev/login', 'ana', 'pw1'), 'save');
  v.save('https://app.dev/login?next=/', 'ana', 'pw1');
  assert.equal(v.offerFor('https://app.dev/other', 'ana', 'pw1'), 'none');
  assert.equal(v.offerFor('https://app.dev/', 'ana', 'pw2'), 'update');
  assert.equal(v.offerFor('https://app.dev/', 'bob', 'pw1'), 'save');
  const [login] = v.forPage('https://app.dev/x');
  assert.deepEqual({ origin: login.origin, username: login.username }, { origin: 'https://app.dev', username: 'ana' });
  assert.ok(!('password' in login), 'lists never carry passwords');
  assert.equal(v.reveal(login.id).password, 'pw1');
  const raw = v.db.prepare('SELECT secret FROM logins').get();
  assert.ok(!Buffer.from(/** @type {Uint8Array} */ (raw?.secret)).toString().includes('pw1'));
  v.save('https://app.dev/', 'ana', 'pw2');
  assert.equal(v.all().length, 1);
  assert.equal(v.reveal(login.id).password, 'pw2');
  v.remove(login.id);
  assert.equal(v.all().length, 0);
});

test('vault: passwords stay with their site; www counts as the same site', () => {
  const v = vault();
  v.save('https://www.bank.dev/', 'ana', 'pw');
  assert.equal(v.forPage('https://bank.dev/login').length, 1);
  assert.equal(v.forPage('https://www.bank.dev/login').length, 1);
  for (const other of ['http://bank.dev/', 'https://evil-bank.dev/', 'https://bank.dev.evil.dev/', 'https://login.bank.dev/', 'https://bank.dev:8443/', 'file:///C:/x', 'keiroid://newtab']) {
    assert.equal(v.forPage(other).length, 0, other);
  }
});

test('vault: never for this site, and no saving without secure storage', () => {
  const v = vault();
  v.never('https://forum.dev/login');
  assert.equal(v.offerFor('https://forum.dev/', 'ana', 'pw'), 'none');
  assert.deepEqual(v.neverList(), ['https://forum.dev']);
  v.allowAgain('https://forum.dev');
  assert.equal(v.offerFor('https://forum.dev/', 'ana', 'pw'), 'save');
  const locked = new Vault(new DatabaseSync(':memory:'), { ...cipher, available: () => false });
  assert.equal(locked.offerFor('https://a.dev/', 'ana', 'pw'), 'none');
  assert.throws(() => locked.save('https://a.dev/', 'ana', 'pw'));
  assert.equal(loginOrigin('javascript:alert(1)'), '');
});

test('csv import: Chrome and Bitwarden formats, quotes, commas, skips junk', () => {
  const chrome = '\uFEFFname,url,username,password,note\r\napp.dev,https://app.dev/login,ana,"p,w""1",\r\nbad,not a url,x,y,\r\nempty,https://e.dev/,x,,\r\n';
  assert.deepEqual(parsePasswordCsv(chrome), [{ origin: 'https://app.dev', username: 'ana', password: 'p,w"1' }]);
  const bitwarden = 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n,,login,Site,,,0,https://site.dev/,bob,secret,\n';
  assert.deepEqual(parsePasswordCsv(bitwarden), [{ origin: 'https://site.dev', username: 'bob', password: 'secret' }]);
  assert.throws(() => parsePasswordCsv('a,b\n1,2\n'));
  const v = vault();
  v.save('https://app.dev/', 'ana', 'kept');
  assert.equal(v.import([...parsePasswordCsv(chrome), ...parsePasswordCsv(bitwarden)]), 1);
  assert.equal(v.reveal(v.forPage('https://app.dev/')[0].id).password, 'kept');
});

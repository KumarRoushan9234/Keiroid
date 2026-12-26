import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAIL_FRESH_MS, cleanCode, codeIn, codeMail, confirmMail, codePlan, readFeed } from '../src/shared/codes.js';
import { AGENT_SETTINGS, DEFAULTS, cleanSettings } from '../src/shared/settings.js';

const field = (/** @type {Partial<import('../src/shared/hands-off.js').FormField>} */ f) => ({ i: 0, tag: /** @type {const} */ ('input'), type: 'text', autocomplete: '', name: '', label: '', secret: false, maxLength: -1, ...f });
const NOW = 1_800_000_000_000;
const mail = (/** @type {Partial<import('../src/shared/codes.js').Mail>} */ m) => ({ id: 'a', title: 'Your code is 482913', summary: '', name: 'Acme', email: 'no-reply@acme.example', at: NOW - 20_000, ...m });
const look = (/** @type {import('../src/shared/codes.js').Mail[]} */ mails, host = 'acme.example', length = 0, used = '') => codeMail(mails, host, { now: NOW, length, used: (id) => id === used });

test('codes: looking in the mail is off until the user turns it on, and agents can not', () => {
  assert.equal(DEFAULTS.mailCodes, false);
  assert.equal(cleanSettings({ mailCodes: true }).mailCodes, true);
  assert.equal(cleanSettings({ mailCodes: 'yes' }).mailCodes, false);
  assert.ok(!AGENT_SETTINGS.has('mailCodes'));
});

test('codes: the field that takes one is told apart from discounts, postcodes and cards', () => {
  for (const f of [{ autocomplete: 'one-time-code' }, { name: 'otpCode' }, { label: 'Verification code' }, { label: 'Enter the 6-digit code' }, { name: 'totp', type: 'tel' }]) assert.deepEqual(codePlan([field({ type: 'email', label: 'Email' }), field({ i: 3, ...f })])?.into, [3], JSON.stringify(f));
  for (const f of [{ label: 'Promo code' }, { label: 'Postal code' }, { name: 'countryCode' }, { label: 'Invite code' }, { label: 'Captcha code' }, { label: 'Email' }, { label: 'PIN code' }]) assert.equal(codePlan([field(f)]), null, JSON.stringify(f));
  assert.equal(codePlan([field({ autocomplete: 'cc-number' }), field({ i: 1, label: 'Security code' })]), null);
  assert.equal(codePlan([field({ label: 'Card number' }), field({ i: 1, label: 'Security code' })]), null);
});

test('codes: a row of boxes takes a character each', () => {
  const boxes = Array.from({ length: 6 }, (_, i) => field({ i: i + 1, maxLength: 1 }));
  assert.deepEqual(codePlan([field({ label: 'Search' }), ...boxes]), { into: [1, 2, 3, 4, 5, 6], length: 6 });
  assert.deepEqual(codePlan(boxes.map((b, i) => ({ ...b, type: 'number', maxLength: -1, label: `Digit ${i + 1}` })))?.length, 6);
});

test('codes: what someone types', () => {
  for (const [typed, code] of [['123456', '123456'], [' 123 456 ', '123456'], ['G-123456', '123456'], ['12-34-56', '123456'], ['AB12CD', 'AB12CD'], ['', ''], ['no code came', ''], ['<b>1234</b>', '']]) assert.equal(cleanCode(typed), code);
});

test('codes: found in the words of a mail', () => {
  for (const [text, code] of [
    ['482913 is your Acme verification code', '482913'], ['Your code: 482 913. It expires in 10 minutes', '482913'], ['G-482913 is your Google verification code', '482913'],
    ['Use the one-time password 4829 to sign in', '4829'], ['Your login code is AB12CD', 'AB12CD'], ['© 2026 Acme. Your code is 482913', '482913'], ['Tu código es 482913', '482913'],
    ['Hello Ada, your order 88812345 shipped', ''], ['Sale! 50% off until 2026', ''], ['Your code is on its way', ''], ['Call +91 98765 43210 for a code', ''],
  ]) assert.equal(codeIn(text), code, text);
  assert.equal(codeIn('Your code is 4829. Ticket 482913', 6), '482913');
});

test('codes: only a fresh mail from the site itself is sure', () => {
  assert.deepEqual([look([mail({})])?.code, look([mail({})])?.sure], ['482913', true]);
  assert.equal(look([mail({ email: 'x@mail.acme.example' })], 'app.acme.example')?.sure, true);
  const via = look([mail({ email: 'acme@mailer.example' })]);
  assert.deepEqual([via?.code, via?.sure], ['482913', false], 'sent through a mail service: ask');
  assert.equal(look([mail({ name: 'GitHub', email: 'noreply@github.com' })]), null, 'a page can not get the code of another site');
  assert.equal(look([mail({ name: 'GitHub', email: 'noreply@github.com' })], 'github.evil.example'), null);
  assert.equal(look([mail({ name: 'Amazon', email: 'account@amazon.com' })], 'amazon.xyz')?.sure, false, 'the same name on another ending: ask');
  assert.equal(look([mail({ email: 'noreply@victim.web.app' })], 'attacker.web.app'), null, 'customers of one host are different sites');
  assert.equal(look([mail({ at: NOW - MAIL_FRESH_MS - 1 })]), null, 'too old');
  assert.equal(look([mail({ at: NOW + 3_600_000 })]), null, 'from the future');
  assert.equal(look([mail({})], 'acme.example', 0, 'a'), null, 'used already');
  assert.equal(look([mail({ id: 'old', title: 'Your code is 111111', at: NOW - 60_000 }), mail({ id: 'new', title: 'Your code is 222222' })])?.code, '222222');
  assert.equal(look([mail({})], 'acme.example', 4), null, 'the page wants four');
});

test('codes: ones that pay or take an account over stay with the user', () => {
  for (const m of [{ title: 'Password reset code 482913' }, { title: 'Your code', summary: 'Use code 482913 to reset your password' }, { title: 'Confirm your payment: code 482913' }, { title: 'Code 482913', summary: 'for a transaction at Shop' }, { title: 'OTP 482913', summary: 'to pay Rs. 4,999' }, { title: 'Code 482913', summary: 'approve $20.00' }]) assert.equal(look([mail(m)]), null, JSON.stringify(m));
  assert.equal(look([mail({ summary: 'If this was not you, change your password.' })])?.code, '482913');
});

test('codes: Gmail’s feed', () => {
  const xml = `<?xml version="1.0"?><feed version="0.3"><title>Gmail - Inbox for ada@mail.example</title><fullcount>2</fullcount>
    <entry><title>Your code is 482913</title><summary>Tom &amp; Co &#39;hello&#39;</summary><link href="x"/><modified>2026-12-25T10:00:00Z</modified><issued>2026-12-25T10:00:00Z</issued><id>tag:gmail.google.com,2004:1</id><author><name>Acme</name><email>No-Reply@Acme.example</email></author></entry>
    <entry><title>No date</title><id>2</id></entry></feed>`;
  assert.deepEqual(readFeed(xml), [{ id: 'tag:gmail.google.com,2004:1', title: 'Your code is 482913', summary: "Tom & Co 'hello'", name: 'Acme', email: 'no-reply@acme.example', at: Date.parse('2026-12-25T10:00:00Z'), link: '' }]);
  assert.deepEqual(readFeed('<html>Sign in</html>'), []);
});

test('a mail to confirm an address counts only when the site itself sent it', () => {
  const now = Date.now();
  const mail = { id: '1', title: 'Confirm your email', summary: '', name: 'Shop', email: 'hi@shop.example', at: now, link: 'https://mail.google.com/mail?x=1' };
  const look = (/** @type {object} */ o) => confirmMail([{ ...mail, ...o }], 'www.shop.example', now)?.id;
  assert.equal(look({}), '1');
  for (const not of [{ email: 'shop@evil.example' }, { title: 'Your order' }, { link: '' }, { at: now - 60 * 60_000 }, { title: 'Confirm your password reset link', summary: 'reset your password' }]) assert.equal(look(not), undefined, JSON.stringify(not));
  assert.equal(readFeed('<entry><id>a</id><issued>2026-12-25T10:00:00Z</issued><link rel="alternate" href="https://mail.google.com/mail?a=1&amp;b=2" type="text/html" /></entry>')[0].link, 'https://mail.google.com/mail?a=1&b=2');
  assert.equal(readFeed('<entry><id>a</id><issued>2026-12-25T10:00:00Z</issued><link href="https://evil.example/" /></entry>')[0].link, '');
});

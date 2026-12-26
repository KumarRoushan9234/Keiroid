import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cleanDetails, detailFor, extraGoogleAccess, googlePrivate, isFinal, isPayment, isSensitiveSite, loginPlan, makePassword, signupPlan,
} from '../src/shared/hands-off.js';
import { isCheckControl } from '../src/shared/agent-rules.js';
import { AGENT_SETTINGS, DEFAULTS, cleanSettings } from '../src/shared/settings.js';
import { chromiumSwitches } from '../src/shared/switches.js';

/** A field as the page reports it. @param {Partial<import('../src/shared/hands-off.js').FormField>} over */
const field = (over) => /** @type {import('../src/shared/hands-off.js').FormField} */ ({ i: 0, tag: 'input', type: 'text', autocomplete: '', name: '', label: '', secret: false, maxLength: -1, ...over });
const DETAILS = { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', phone: '+44 20 7946 0000', city: 'London', country: 'United Kingdom' };

test('hands-off: off until the user turns it on, and agents can not turn it on', () => {
  assert.equal(DEFAULTS.handsOff, false);
  assert.equal(cleanSettings({ handsOff: true }).handsOff, true);
  assert.equal(cleanSettings({ handsOff: 'yes' }).handsOff, false);
  assert.ok(!AGENT_SETTINGS.has('handsOff'));
});

test('banks, governments, payments and mailboxes are not covered by the one-time permission', () => {
  for (const host of ['hdfcbank.com', 'netbanking.hdfcbank.com', 'onlinesbi.sbi', 'irs.gov', 'incometax.gov.in', 'service.gov.uk', 'mybank.bank', 'paypal.com', 'www.paypal.com',
    'coinbase.com', 'mail.google.com', 'outlook.live.com', 'mail.yahoo.com', 'proton.me', 'accounts.google.com', 'drive.google.com', 'google.com']) assert.ok(isSensitiveSite(host), host);
  for (const host of ['github.com', 'example.com', 'news.ycombinator.com', 'governance.dev', 'mailchimp.com', 'notpaypal.example']) assert.ok(!isSensitiveSite(host), host);
});

test('paying is recognised by what the button says, and only then', () => {
  for (const label of ['Pay', 'Pay now', 'Pay $20.00', 'PAY ₹499', 'Place order', 'Place your order', 'Buy now', 'Complete purchase', 'Confirm and pay', 'Subscribe and pay', 'Send money', 'Transfer funds',
    'Start paid plan', 'Donate', 'Jetzt kaufen', 'Pagar ahora', 'Payer', 'अभी भुगतान करें']) assert.ok(isPayment(label), label);
  for (const label of ['Payment methods', 'Sign up', 'Continue', 'Add to cart', 'Proceed to checkout', 'Display', 'Payroll', 'Repay calculator', 'Subscribe', 'Delete', 'Paypal help', 'Transfer learning']) assert.ok(!isPayment(label), label);
});

test('details: only known ones, trimmed and capped', () => {
  const d = cleanDetails({ firstName: ' Ada ', email: 'ada@example.com', password: 'x', phone: 5, company: 'a'.repeat(500), city: 'Lon\ndon' });
  assert.equal(d.firstName, 'Ada');
  assert.equal(d.company.length, 200);
  assert.equal(d.city, 'Lon don');
  assert.ok(!('password' in d) && !('phone' in d));
  assert.deepEqual(cleanDetails(null), {});
});

test('which detail a field wants: autocomplete first, then its label and name', () => {
  assert.equal(detailFor(field({ autocomplete: 'section-a shipping given-name', label: 'Email' })), 'firstName');
  assert.equal(detailFor(field({ type: 'email', name: 'x' })), 'email');
  assert.equal(detailFor(field({ label: 'Last name' })), 'lastName');
  assert.equal(detailFor(field({ label: 'Full name' })), 'fullName');
  assert.equal(detailFor(field({ name: 'your-name' })), 'fullName');
  assert.equal(detailFor(field({ name: 'companyName' })), 'company');
  assert.equal(detailFor(field({ label: 'Username' })), 'username');
  assert.equal(detailFor(field({ type: 'tel', label: 'Mobile' })), 'phone');
  assert.equal(detailFor(field({ label: 'PIN code' })), 'postcode');
  assert.equal(detailFor(field({ tag: 'select', type: 'select-one', label: 'Country' })), 'country');
  assert.equal(detailFor(field({ label: 'What do you want to build?' })), '');
  assert.equal(detailFor(field({ type: 'search', name: 'email' })), '');
  assert.equal(detailFor(field({ secret: true, type: 'text', label: 'Card number' })), '');
  assert.equal(detailFor(field({ type: 'checkbox', label: 'Email me offers' })), '');
});

test('login: the name and the one password field, never a card code or a change-password form', () => {
  const user = field({ i: 1, type: 'email', label: 'Email' });
  const pw = field({ i: 2, type: 'password', name: 'pw', label: 'Password', secret: true });
  assert.deepEqual(loginPlan([user, pw]), { user: 1, password: 2 });
  assert.deepEqual(loginPlan([user]), { user: 1, password: null });
  assert.deepEqual(loginPlan([pw]), { user: null, password: 2 });
  assert.deepEqual(loginPlan([field({ i: 4, name: 'account_id' }), pw]), { user: 4, password: 2 });
  assert.equal(loginPlan([field({ i: 3, type: 'password', name: 'cvv', secret: true })]), null);
  assert.equal(loginPlan([pw, field({ i: 3, type: 'password', label: 'Confirm password', secret: true })]), null);
  assert.equal(loginPlan([field({ i: 1, type: 'search', name: 'q' })]), null);
});

test('sign-up: details in their fields, one new password in every password field, and what is left', () => {
  const plan = signupPlan([
    field({ i: 0, label: 'Full name' }), field({ i: 1, type: 'email', label: 'Email' }), field({ i: 2, type: 'password', autocomplete: 'new-password', secret: true, maxLength: 16 }),
    field({ i: 3, type: 'password', label: 'Confirm password', secret: true }), field({ i: 4, label: 'Company' }), field({ i: 5, type: 'text', autocomplete: 'one-time-code', secret: true, label: 'Code' }),
  ], DETAILS);
  assert.deepEqual(plan?.values, [[0, 'Ada Lovelace'], [1, 'ada@example.com']]);
  assert.deepEqual(plan?.passwords, [2, 3]);
  assert.equal(plan?.maxLength, 16);
  assert.deepEqual(plan?.missing, ['Company']);
  assert.equal(plan?.username, 'ada@example.com');
  const change = signupPlan([field({ i: 0, type: 'password', autocomplete: 'current-password', secret: true }), field({ i: 1, type: 'password', autocomplete: 'new-password', secret: true })], DETAILS);
  assert.equal(change, null, 'a change-password form is not a sign-up');
});

test('new passwords: long, mixed, different every time, and within the field', () => {
  const seen = new Set(Array.from({ length: 200 }, () => makePassword()));
  assert.equal(seen.size, 200);
  for (const p of seen) {
    assert.equal(p.length, 20);
    for (const kind of [/[a-z]/, /[A-Z]/, /[0-9]/, /[-_!*]/]) assert.match(p, kind);
  }
  assert.equal(makePassword(12).length, 12);
  assert.throws(() => makePassword(6));
});

test('google: name, email and picture are basic; anything more is named', () => {
  assert.deepEqual(extraGoogleAccess('openid email profile'), []);
  assert.deepEqual(extraGoogleAccess('https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile openid'), []);
  assert.deepEqual(extraGoogleAccess('email https://www.googleapis.com/auth/gmail.readonly https://mail.google.com/'), ['gmail.readonly', 'mail.google.com']);
});

test('google: a lent sign-in opens no mailbox, drive or account page', () => {
  for (const url of ['https://mail.google.com/mail', 'https://drive.google.com/', 'https://myaccount.google.com/', 'https://newthing.google.com/']) assert.ok(googlePrivate(url), url);
  for (const url of ['https://accounts.google.com/o/oauth2/auth', 'https://www.google.com/search?q=x', 'https://support.google.com/', 'https://google.com.evil.example/', 'https://example.com/']) assert.ok(!googlePrivate(url), url);
});

test('a site’s own human check is told apart from ordinary fields and buttons', () => {
  for (const label of ['Captcha', 'Enter captcha', 'I’m not a robot', 'Verify you are human', 'Type the characters you see in the image', 'Enter the text in the picture']) assert.ok(isCheckControl(label), label);
  for (const label of ['Human resources', 'Robot model', 'Characters left: 20', 'Postcode', 'Apply now', 'Image description']) assert.ok(!isCheckControl(label), label);
});

test('Chromium’s own camera and location buttons are off: they do nothing in Electron', () => {
  const off = chromiumSwitches({ memorySaver: true, cdpPort: 0, agentsEnabled: true }).find(([name]) => name === 'disable-blink-features')?.[1];
  assert.equal(off, 'UserMediaElement,GeolocationElement');
});

test('sending and deleting are told apart from ordinary buttons', () => {
  for (const label of ['Send', 'Send message', 'Post', 'Post reply', 'Publish', 'Reply all', 'Delete', 'Delete my account', 'Delete this repository', 'Yes, delete it', 'Close account', 'Empty trash', 'Cancel subscription', 'Enviar', 'Senden']) assert.ok(isFinal(label), label);
  for (const label of ['Sender', 'Posts', 'Sign up', 'Log in', 'Cancel', 'Close', 'Submit', 'Save', 'Remove filter', 'Search', 'Send feedback settings', 'Posted yesterday', 'Next', 'Resend', 'Deleted items']) assert.ok(!isFinal(label), label);
});

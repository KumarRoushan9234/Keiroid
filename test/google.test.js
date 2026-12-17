import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasGoogleSession, installedBrowsers, isGoogleCookieDomain, toElectronCookie } from '../src/main/google-signin.js';

const cookie = (over = {}) => ({ name: 'SID', value: 'v', domain: '.google.com', path: '/', expires: 2_000_000_000, httpOnly: true, secure: true, session: false, sameSite: 'None', ...over });

test('google sign-in: only Google cookies move, and they keep their rules', () => {
  for (const d of ['.google.com', 'accounts.google.com', '.google.co.in', '.youtube.com', 'mail.google.com']) assert.ok(isGoogleCookieDomain(d), d);
  for (const d of ['.evilgoogle.com', 'google.com.evil.dev', '.example.com', '.googleusercontent.com.x']) assert.ok(!isGoogleCookieDomain(d), d);
  assert.equal(hasGoogleSession([cookie({ name: 'NID' })]), false);
  assert.equal(hasGoogleSession([cookie({ name: '__Secure-1PSID' })]), true);
  assert.equal(hasGoogleSession([cookie({ domain: '.google.co.in' })]), false);
  assert.deepEqual(toElectronCookie(cookie()), { url: 'https://google.com/', name: 'SID', value: 'v', domain: '.google.com', path: '/', secure: true, httpOnly: true, sameSite: 'no_restriction', expirationDate: 2_000_000_000 });
  const hostOnly = toElectronCookie(cookie({ name: '__Host-GAPS', domain: 'accounts.google.com', session: true, sameSite: 'Lax' }));
  assert.equal(hostOnly.domain, undefined);
  assert.equal(hostOnly.expirationDate, undefined);
  assert.equal(hostOnly.sameSite, 'lax');
  assert.equal(hostOnly.url, 'https://accounts.google.com/');
});

test('google sign-in: finds installed Chrome-family browsers', () => {
  const env = { LOCALAPPDATA: 'C:\\L', PROGRAMFILES: 'C:\\P', 'PROGRAMFILES(X86)': 'C:\\X' };
  const have = new Set(['C:\\P\\Google\\Chrome\\Application\\chrome.exe', 'C:\\X\\Microsoft\\Edge\\Application\\msedge.exe']);
  assert.deepEqual(installedBrowsers('win32', env, (p) => have.has(p)).map((b) => b.id), ['chrome', 'edge']);
  assert.deepEqual(installedBrowsers('linux', {}, () => false), []);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { neededDetails } from '../src/shared/hands-off.js';
import { leavesSite } from '../src/shared/privacy.js';
import { cleanSettings } from '../src/shared/settings.js';

const field = (/** @type {string} */ label, required = true) => ({ i: 0, tag: /** @type {const} */ ('input'), type: 'text', autocomplete: '', name: '', label, secret: false, maxLength: -1, required });

test('only details a form must have and the user never gave are asked for', () => {
  const fields = [field('City'), field('Company', false), field('Full name'), field('What is your favourite colour')];
  assert.deepEqual(neededDetails(fields, { firstName: 'Ada' }).map(([key]) => key), ['lastName', 'city']);
  assert.deepEqual(neededDetails(fields, { firstName: 'Ada', lastName: 'L', city: 'London' }), []);
  assert.deepEqual(neededDetails([{ ...field('City'), secret: true }], {}), []);
});

test('a link leaves a pinned tab for another site, not for its own or a sign-in', () => {
  assert.ok(leavesSite('https://mail.example.com/a', 'https://news.org/'));
  for (const to of ['https://mail.example.com/b', 'https://docs.example.com/', 'https://accounts.google.com/o/oauth2/auth', 'mailto:a@b.c']) assert.ok(!leavesSite('https://mail.example.com/a', to), to);
});

test('pictures in agent tabs and links over pinned tabs are on unless switched off', () => {
  const on = cleanSettings({});
  assert.deepEqual([on.agentPictures, on.peekPinned], [true, true]);
  const off = cleanSettings({ agentPictures: false, peekPinned: false });
  assert.deepEqual([off.agentPictures, off.peekPinned], [false, false]);
});

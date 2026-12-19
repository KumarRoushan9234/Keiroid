import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSubject, releaseNotes } from '../scripts/release-notes.mjs';

test('a conventional subject is split into type and sentence', () => {
  assert.deepEqual(parseSubject('feat(tabs): open files'), { type: 'feat', text: 'Open files' });
  assert.deepEqual(parseSubject('fix!: stop a crash'), { type: 'fix', text: 'Stop a crash' });
  assert.equal(parseSubject('just some words'), null);
});

test('notes group changes, tuck chores away and link the download and the diff', () => {
  const notes = releaseNotes({
    subjects: ['feat: open files', 'fix(ui): address bar on new tabs', 'ci: unset empty certificate', 'docs: readme charts', 'wip stuff'],
    version: '0.4.0',
    previous: 'v0.3.0',
  });
  assert.match(notes, /### New\n- Open files/);
  assert.match(notes, /### Fixed\n- Address bar on new tabs/);
  assert.match(notes, /<summary>Behind the scenes<\/summary>[\s\S]*Unset empty certificate[\s\S]*Readme charts/);
  assert.doesNotMatch(notes, /wip stuff/);
  assert.match(notes, /Keiroid-Setup-0\.4\.0\.exe/);
  assert.match(notes, /compare\/v0\.3\.0\.\.\.v0\.4\.0/);
});

test('a release with no usable commits still says something', () => {
  const notes = releaseNotes({ subjects: [], version: '1.0.0' });
  assert.match(notes, /Get it/);
  assert.match(notes, /commits\/v1\.0\.0/);
});

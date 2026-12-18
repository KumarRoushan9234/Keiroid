import test from 'node:test';
import assert from 'node:assert/strict';
import { fileUrlOf, launchTarget, toUrl, typedPath } from '../src/shared/address.js';

test('open file: a Windows path typed in the address bar opens the file, not a search', () => {
  assert.equal(
    toUrl('C:/Users/roush/OneDrive/Desktop/KEIRO_Main(working)/keiro-geo-blogs/sites/v2/gallery.html'),
    'file:///C:/Users/roush/OneDrive/Desktop/KEIRO_Main(working)/keiro-geo-blogs/sites/v2/gallery.html',
  );
  assert.equal(toUrl('C:\\Users\\Sam Lee\\my notes.pdf'), 'file:///C:/Users/Sam%20Lee/my%20notes.pdf');
});

test('open file: quotes from "Copy as path" are removed', () => {
  assert.equal(toUrl('"C:\\Reports\\q3.pdf"'), 'file:///C:/Reports/q3.pdf');
});

test('open file: network shares keep their server', () => {
  assert.equal(toUrl('\\\\nas\\docs\\plan.pdf'), 'file://nas/docs/plan.pdf');
});

test('open file: # and ? and % in a file name are part of the name', () => {
  assert.equal(fileUrlOf('C:\\a\\b#1?.html'), 'file:///C:/a/b%231%3F.html');
  assert.equal(fileUrlOf('C:\\a\\100%.html'), 'file:///C:/a/100%25.html');
});

test('open file: things that are not paths are unchanged', () => {
  assert.equal(typedPath('example.com'), '');
  assert.equal(typedPath('localhost:3000'), '');
  assert.equal(toUrl('localhost:3000'), 'http://localhost:3000');
  assert.equal(toUrl('https://example.com/a'), 'https://example.com/a');
  assert.equal(toUrl('javascript:alert(1)'), 'keiroid://search?q=javascript%3Aalert%281%29');
  assert.equal(toUrl('best pizza in delhi'), 'keiroid://search?q=best+pizza+in+delhi');
});

test('open file: a path on this system opens only where it is a path', () => {
  const posix = typedPath('/home/sam/a.html');
  assert.equal(posix, process.platform === 'win32' ? '' : '/home/sam/a.html');
  assert.equal(typedPath('//example.com/x'), '');
});

test('open file: the OS launching a file gives the same URL as typing it', () => {
  assert.equal(launchTarget(['C:\\Docs\\a b.pdf'], () => true), process.platform === 'win32' ? 'file:///C:/Docs/a%20b.pdf' : '');
});

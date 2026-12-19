import test from 'node:test';
import assert from 'node:assert/strict';
import { PAGE_SCROLLBAR_CSS, wantsPageScrollbar } from '../src/shared/scrollbar.js';

test('web pages and local files get the thin scrollbar, Keiroid screens do not', () => {
  assert.ok(wantsPageScrollbar('https://example.com/'));
  assert.ok(wantsPageScrollbar('file:///C:/a.html'));
  assert.ok(!wantsPageScrollbar('keiroid://settings/'));
  assert.ok(!wantsPageScrollbar(''));
});

test('the style is 6px, grey and not overridable by a page', () => {
  assert.match(PAGE_SCROLLBAR_CSS, /::-webkit-scrollbar \{ width: 6px !important; height: 6px !important/);
  assert.match(PAGE_SCROLLBAR_CSS, /rgba\(128, 128, 128, 0.5\) !important/);
});

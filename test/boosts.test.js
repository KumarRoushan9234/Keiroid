import assert from 'node:assert/strict';
import test from 'node:test';
import { boostCss, cleanBoosts, hidePart, loadsFromWeb } from '../src/shared/boosts.js';

test('boosts: styles that load from the web are refused, however they are written', () => {
  for (const css of ['a{background:url(https://evil.example/x)}', '@import "https://evil.example"', 'a{background:u\\72l(//evil.example)}', 'a{background:\\000075rl(x)}',
    'a{background:u\\rl(x)}', 'a{background:url/**/(x)}', 'a{background:image-set("https://e.example/a" 1x)}', '@IMPORT "x"', 'a{background:URL( "http://x")}']) {
    assert.ok(loadsFromWeb(css), css);
    assert.equal(cleanBoosts([{ site: 'a.example', css }])[0].css, '');
  }
  for (const css of ['a{color:red}', 'a{background:url(data:image/png;base64,AA)}', 'a::before{content:"\\201C"}']) assert.ok(!loadsFromWeb(css), css);
});

test('boosts: only real selectors, colours and fonts get in', () => {
  const [b] = cleanBoosts([{ site: 'https://www.a.example/x', hide: ['#ad', 'a{}b', '</style>', 5, '#ad'], font: 'comic', background: 'red', text: '#aabbcc', on: false }]);
  assert.deepEqual(b, { site: 'a.example', on: false, hide: ['#ad'], font: '', background: '', text: '#aabbcc', css: '' });
  assert.deepEqual(cleanBoosts([{ site: 'not a site' }, null, 'x']), []);
  assert.equal(boostCss(b), '');
  assert.equal(boostCss(undefined), '');
});

test('boosts: hiding a part turns the site’s boost on and keeps the rest', () => {
  const list = hidePart(cleanBoosts([{ site: 'a.example', css: 'p{color:red}', on: false }]), 'a.example', '#ad');
  assert.equal(boostCss(list[0]), '#ad { display: none !important; }\np{color:red}');
  assert.equal(hidePart(list, 'b.example', 'p > a').length, 2);
});

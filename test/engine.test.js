import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FiltersEngine, Request } from '@ghostery/adblocker';
import { serializeEngine } from '../src/main/serialize-engine.js';

test('shields: a built engine blocks what its lists say',  () => {
  const bytes = serializeEngine({ texts: ['||ads.example^', '||tracker.example^$third-party'], compress: true });
  const engine = FiltersEngine.deserialize(bytes);
  const blocked = (/** @type {string} */ url) => engine.match(Request.fromRawDetails({ url, sourceUrl: 'https://site.example/', type: 'script' })).match;
  assert.equal(blocked('https://ads.example/a.js'), true);
  assert.equal(blocked('https://tracker.example/t.js'), true);
  assert.equal(blocked('https://site.example/app.js'), false);
});

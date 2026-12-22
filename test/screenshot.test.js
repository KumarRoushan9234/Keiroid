import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SHOT, shotPlan, viewportFor } from '../src/shared/screenshot.js';
import { Inflight } from '../src/shared/readiness.js';
import { isMetadataHost } from '../src/shared/net.js';

test('screenshots are exact CSS widths: 375, 768 and 1280 come out at that width, not shrunk by DPR', () => {
  for (const w of [375, 768, 1280]) {
    const plan = shotPlan({ width: w, height: 800 });
    assert.equal(plan.scale, 1, `${w}px`);
    assert.equal(plan.outWidth, w);
    assert.equal(plan.outHeight, 800);
  }
  // Wider than the cap shrinks to 1280; the clip scale divides out the device pixel ratio so the output stays 1280.
  for (const dpr of [1, 1.25, 1.5, 2, 3]) {
    const wide = shotPlan({ width: 1920, height: 1080, dpr });
    assert.equal(wide.outWidth, SHOT.maxWidth, `dpr ${dpr}`);
    assert.ok(Math.abs(wide.scale - 1280 / 1920 / dpr) < 1e-9, `clip scale at dpr ${dpr}`);
  }
  // A phone at DPR 2 still produces CSS pixels (375), not 750, and Chromium gets half the clip scale.
  assert.equal(shotPlan({ width: 375, height: 812, dpr: 2 }).outWidth, 375);
  assert.equal(shotPlan({ width: 375, height: 812, dpr: 2 }).scale, 0.5);
  // explicit shrink
  assert.equal(shotPlan({ width: 1000, height: 500, scale: 0.5 }).outWidth, 500);
  // Full page is capped at 8000 px tall
  const full = shotPlan({ width: 800, height: 600, contentHeight: 20000, full: true });
  assert.equal(full.height, SHOT.maxFullHeight);
  assert.equal(full.outHeight, SHOT.maxFullHeight);
  // never zero
  assert.equal(shotPlan({ width: 0, height: 0 }).outWidth, 1);
});

test('screenshot viewport: named devices and custom sizes, with mobile and DPR', () => {
  assert.equal(viewportFor(undefined, undefined), null);
  const custom = viewportFor({ width: 375, height: 812, mobile: true }, undefined);
  assert.deepEqual(custom, { width: 375, height: 812, dpr: 2, mobile: true });
  assert.equal(viewportFor({ width: 768, height: 1024 }, undefined)?.dpr, 1);
  assert.equal(viewportFor({ width: 100, height: 100 }, undefined), null, 'out of range');
  const preset = viewportFor(undefined, { id: 'ipad-air', width: 820, height: 1180, dpr: 2, mobile: true, ua: 'ua' });
  assert.equal(preset?.width, 820);
  assert.equal(preset?.mobile, true);
});

test('network in-flight tracking: starts, ends, and goes idle after the quiet window', () => {
  const t = new Inflight();
  const now = Date.now();
  t.start('r1');
  t.start('r2');
  assert.equal(t.idle(now + 1000, 300), false);
  t.end('r1');
  assert.equal(t.idle(now + 1000, 300), false);
  t.end('r2');
  t.last = now;
  assert.equal(t.idle(now + 100, 300), false);
  assert.equal(t.idle(now + 400, 300), true);
  t.start('r3');
  t.reset();
  t.last = now;
  assert.equal(t.idle(now + 400, 300), true);
});

test('network idle ignores streams that stay open, and events for requests it never counted', () => {
  const t = new Inflight();
  t.event('Network.requestWillBeSent', { requestId: 'sse', type: 'EventSource' });
  assert.equal(t.size, 0, 'EventSource is not page loading');
  t.event('Network.requestWillBeSent', { requestId: 'f', type: 'Fetch' });
  assert.equal(t.size, 1);
  t.event('Network.responseReceived', { requestId: 'f', response: { mimeType: 'text/event-stream' } });
  assert.equal(t.size, 0, 'a stream read with fetch() stops counting once it answers');
  t.event('Network.requestWillBeSent', { requestId: 'x', type: 'XHR' });
  t.event('Network.responseReceived', { requestId: 'x', response: { mimeType: 'application/json' } });
  assert.equal(t.size, 1, 'an ordinary response is still loading');
  t.event('Network.loadingFinished', { requestId: 'x' });
  assert.equal(t.size, 0);
  t.last = 0;
  t.event('Network.loadingFinished', { requestId: 'sse' });
  assert.equal(t.last, 0, 'a stream closing does not restart the quiet window');
});

test('cloud metadata endpoints are recognised, localhost is not', () => {
  for (const h of ['169.254.169.254', '169.254.0.1', 'metadata.google.internal', 'metadata.goog', 'fd00:ec2::254', 'fe80::1', 'instance-data']) {
    assert.equal(isMetadataHost(h), true, h);
  }
  for (const h of ['localhost', '127.0.0.1', 'example.com', '192.168.1.1', '10.0.0.5', '::1']) {
    assert.equal(isMetadataHost(h), false, h);
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listFetch, mirrorOf } from '../src/shared/list-fetch.js';

const LIST = 'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/easylist/easylist.txt';
/** A fetch that answers by host. @param {Record<string, () => Promise<Response>>} hosts @param {string[]} asked */
const fake = (hosts, asked) => /** @type {typeof fetch} */ ((url) => { const host = new URL(String(url)).hostname; asked.push(host); return hosts[host](); });
const never = () => new Promise(() => {});

test('filter lists: the mirror answers alone when it is quick', async () => {
  /** @type {string[]} */
  const asked = [];
  const get = listFetch(fake({ 'cdn.jsdelivr.net': async () => new Response('||ads^'), 'raw.githubusercontent.com': never }, asked), { starts: [0, 50] });
  assert.equal(await (await get(LIST)).text(), '||ads^');
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.deepEqual(asked, ['cdn.jsdelivr.net']);
});

test('filter lists: a slow or failing mirror falls back to GitHub, and an error page is never a list', async () => {
  const github = async () => new Response('from github');
  for (const mirror of [never, async () => new Response('Too many requests', { status: 429 }), () => Promise.reject(new Error('blocked'))]) {
    const get = listFetch(fake({ 'cdn.jsdelivr.net': /** @type {any} */ (mirror), 'raw.githubusercontent.com': github }, []), { starts: [0, 10] });
    assert.equal(await (await get(LIST)).text(), 'from github');
  }
  const bad = async () => new Response('no', { status: 500 });
  await assert.rejects(listFetch(fake({ 'cdn.jsdelivr.net': bad, 'raw.githubusercontent.com': bad }, []), { starts: [0, 10] })(LIST), /500/);
});

test('filter lists: a hung connection is not waited for, and hanging for good ends', async () => {
  let calls = 0;
  const hangs = async () => { calls++; if (calls < 3) return /** @type {any} */ (never()); return new Response('third try'); };
  const get = listFetch(fake({ 'cdn.jsdelivr.net': hangs, 'raw.githubusercontent.com': hangs }, []), { starts: [0, 5, 10, 15] });
  assert.equal(await (await get(LIST)).text(), 'third try');
  const stuck = /** @type {any} */ (never);
  await assert.rejects(listFetch(fake({ 'cdn.jsdelivr.net': stuck, 'raw.githubusercontent.com': stuck }, []), { starts: [0, 5], timeout: 30 })(LIST), /Timed out/);
});

test('filter lists: a slow download that keeps moving is neither cut off nor doubled', async () => {
  let calls = 0;
  const slow = async () => {
    calls++;
    return new Response(new ReadableStream({
      async start(c) {
        for (const part of ['one ', 'two ', 'three ', 'four']) { c.enqueue(new TextEncoder().encode(part)); await new Promise((resolve) => setTimeout(resolve, 40)); }
        c.close();
      },
    }));
  };
  const get = listFetch(fake({ 'cdn.jsdelivr.net': slow, 'raw.githubusercontent.com': slow }, []), { starts: [0, 20, 40], timeout: 90 });
  assert.equal(await (await get(LIST)).text(), 'one two three four');
  assert.equal(calls, 1);
});

test('filter lists: only the ad blocker’s own files are mirrored', () => {
  assert.match(mirrorOf(LIST), /^https:\/\/cdn\.jsdelivr\.net\/gh\/ghostery\/adblocker@master\/packages/);
  assert.equal(mirrorOf('https://raw.githubusercontent.com/someone/else/master/x.txt'), '');
});

import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { readBody } from '../src/main/crawl.js';

/** Serve one answer and hand back the response as the client sees it. @param {http.RequestListener} handler @param {(res: http.IncomingMessage) => Promise<void>} use */
async function served(handler, use) {
  const site = http.createServer(handler);
  await new Promise((resolve) => site.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (site.address());
  try {
    const response = await new Promise((resolve, reject) => http.get({ port, host: '127.0.0.1', agent: false }, resolve).on('error', reject));
    await use(/** @type {http.IncomingMessage} */ (response));
  } finally {
    site.closeAllConnections();
    site.close();
  }
}

test('crawl: a compressed page arrives whole', async () => {
  const page = 'Hello '.repeat(5000);
  for (const [encoding, body] of /** @type {const} */ ([['gzip', zlib.gzipSync(page)], ['br', zlib.brotliCompressSync(page)], ['', Buffer.from(page)]])) {
    await served((_q, r) => r.writeHead(200, encoding ? { 'content-encoding': encoding } : {}).end(body), async (res) => assert.equal(await readBody(res), page));
  }
});

test('crawl: a connection that drops halfway through a compressed page fails at once instead of hanging', { timeout: 5000 }, async () => {
  await served((_q, r) => {
    r.writeHead(200, { 'content-encoding': 'gzip' });
    r.write(zlib.gzipSync(Buffer.from(Array.from({ length: 50_000 }, () => Math.random() * 256))).subarray(0, 20_000));
    setTimeout(() => r.destroy(), 50);
  }, async (res) => assert.rejects(Promise.race([readBody(res), new Promise((resolve) => setTimeout(resolve, 3000, 'hung'))])));
});

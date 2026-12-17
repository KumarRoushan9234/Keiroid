import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { PrivateAddressError, crawl } from '../src/main/crawl.js';
import { isPrivateAddress, isPrivateHost } from '../src/shared/net.js';

test('net: private, loopback, link-local and reserved addresses are refused', () => {
  const refused = [
    '0.0.0.0', '10.1.2.3', '127.0.0.1', '127.255.0.9', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '198.18.0.1',
    '224.0.0.1', '255.255.255.255', '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1',
    '64:ff9b::a00:1', '2002:c0a8:101::1', '[::1]', '::127.0.0.1', '2001:db8::1', 'not an address', '',
  ];
  for (const a of refused) assert.equal(isPrivateAddress(a), true, a);
});

test('net: public addresses are allowed', () => {
  for (const a of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1', '192.169.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8', '2a00:1450:4001::200e']) {
    assert.equal(isPrivateAddress(a), false, a);
  }
});

test('net: host names on this computer or its network are refused before any lookup', () => {
  for (const h of ['localhost', 'LOCALHOST.', 'app.localhost', 'printer.local', 'db.internal', 'intranet', '127.0.0.1', '[::1]', '10.0.0.5', '']) assert.equal(isPrivateHost(h), true, h);
  for (const h of ['example.com', 'www.keirolabs.cloud', '8.8.8.8', '[2606:4700:4700::1111]']) assert.equal(isPrivateHost(h), false, h);
  // Odd spellings of 127.0.0.1 are normalised by URL before they get here.
  for (const u of ['http://2130706433/', 'http://0x7f.1/', 'http://127.1/', 'http://[::ffff:127.0.0.1]/']) assert.equal(isPrivateHost(new URL(u).hostname), true, u);
});

test('crawl: a page on this computer is never fetched, by address or by name', async () => {
  let hits = 0;
  const server = http.createServer((req, res) => { hits++; res.end('secret'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
  try {
    for (const host of ['127.0.0.1', 'localhost', '[::ffff:127.0.0.1]', '2130706433']) {
      await assert.rejects(crawl(`http://${host}:${port}/`), PrivateAddressError, host);
    }
    assert.equal(hits, 0, 'the server was never contacted');
  } finally {
    server.close();
  }
});

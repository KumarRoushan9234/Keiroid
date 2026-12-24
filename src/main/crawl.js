// HTTP-first page reading for agents: a plain fetch is ~10x faster and far lighter than a browser tab.
// Returns null when the page needs a browser (JavaScript apps, thin pages), so the caller can open a tab instead.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { createRequire } from 'node:module';
import { pipeline } from 'node:stream';
import zlib from 'node:zlib';
import { isPrivateAddress, isPrivateHost } from '../shared/net.js';

const require = createRequire(import.meta.url);
// Loaded on the first crawl, not at startup: most runs never crawl, and domino is the heaviest module we load.
/** @type {{ domino: { createDocument(html: string): Document }, Turndown: typeof import('turndown') } | null} */
let parsers = null;
function loadParsers() {
  // domino ships types for a module named 'domino', so load it untyped and describe the one call we use.
  parsers ??= { domino: require('@mixmark-io/domino'), Turndown: require('turndown') };
  return parsers;
}

const FETCH_TIMEOUT_MS = 15_000;
const MAX_BYTES = 5_000_000;
const MIN_TEXT_CHARS = 600;
/** Removed before converting: chrome around the content, scripts, and anything hidden in the markup itself. */
const DROP = 'script,style,noscript,template,svg,iframe,nav,header,footer,aside,form,[hidden],[aria-hidden="true"],[style*="display:none"],[style*="display: none"],[style*="visibility:hidden"],[style*="visibility: hidden"]';

/** @typedef {{ title: string, url: string, markdown: string, via: 'http' | 'llms.txt' }} Crawled */

const MAX_REDIRECTS = 5;
const USER_AGENT = 'Keiroid/0.1 (+https://keirolabs.cloud)';

/** Raised when the page asked for is on this computer or its own network: an agent's plain fetch must never reach those. */
export class PrivateAddressError extends Error {
  /** @param {string} host */
  constructor(host) {
    super(`${host} is on this computer or its own network, so it isn't fetched over plain HTTP.`);
    this.name = 'PrivateAddressError';
  }
}

/**
 * dns.lookup for a connection: refuses unless every address the name has is public. It runs when the socket connects, so a
 * name that answers with a public address first and a private one later (DNS rebinding) is still caught.
 * @type {NonNullable<https.RequestOptions['lookup']>}
 */
function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 0);
    if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) {
      return callback(Object.assign(new Error('Private address'), { code: 'EPRIVATE' }), '', 0);
    }
    if (options.all) return callback(null, /** @type {any} */ (addresses), 0);
    return callback(null, addresses[0].address, addresses[0].family);
  });
}

/** @param {URL} url @param {AbortSignal} signal @returns {Promise<import('node:http').IncomingMessage>} */
function open(url, signal) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.request(url, {
      lookup: publicLookup,
      signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,text/plain,text/markdown;q=0.9,*/*;q=0.5', 'Accept-Encoding': 'gzip, deflate, br' },
    }, resolve);
    request.on('error', reject);
    request.end();
  });
}

/** The response body as text, decompressed and cut at MAX_BYTES. @param {import('node:http').IncomingMessage} response */
export async function readBody(response) {
  const encoding = String(response.headers['content-encoding'] ?? '').toLowerCase();
  const unpack = encoding === 'gzip' ? zlib.createGunzip()
    : encoding === 'deflate' ? zlib.createInflate()
      : encoding === 'br' ? zlib.createBrotliDecompress() : null;
  // pipeline, not pipe: a connection that drops halfway then ends the unpacking with its error, instead of leaving it waiting.
  const stream = unpack ? pipeline(response, unpack, () => {}) : response;
  /** @type {Buffer[]} */
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= MAX_BYTES) break;
  }
  response.destroy();
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, MAX_BYTES));
}

/**
 * GET a page, following redirects by hand so every hop is checked. A first address that is private throws; a redirect to
 * one just ends the read.
 * @param {string} start @param {AbortSignal} signal
 */
async function get(start, signal) {
  let url = new URL(start);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const refuse = () => { if (hop === 0) throw new PrivateAddressError(url.hostname); return null; };
    if (isPrivateHost(url.hostname)) return refuse();
    /** @type {import('node:http').IncomingMessage} */
    let response;
    try {
      response = await open(url, signal);
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code === 'EPRIVATE') return refuse();
      throw error;
    }
    const status = response.statusCode ?? 0;
    const location = response.headers.location;
    if (status >= 300 && status < 400 && location) {
      response.resume();
      url = new URL(location, url);
      continue;
    }
    const length = Number(response.headers['content-length'] ?? 0);
    if (status < 200 || status >= 300 || length > MAX_BYTES) {
      response.destroy();
      return null;
    }
    return { url: url.toString(), type: String(response.headers['content-type'] ?? ''), body: await readBody(response) };
  }
  return null;
}

/** Page HTML to markdown, from <main>/<article> when there is one. @param {string} html */
export function htmlToMarkdown(html) {
  const { domino, Turndown } = loadParsers();
  const doc = domino.createDocument(html);
  const title = (doc.title || '').trim();
  for (const el of Array.from(doc.querySelectorAll(DROP))) el.remove();
  const root = doc.querySelector('main') ?? doc.querySelector('article') ?? doc.body;
  const markdown = new Turndown({ headingStyle: 'atx', codeBlockStyle: 'fenced' }).turndown(root?.innerHTML ?? '').replace(/\n{3,}/g, '\n\n').trim();
  return { title, markdown };
}

/** True when what came back looks like an empty JavaScript shell rather than content. @param {string} html @param {string} markdown */
export function needsBrowser(html, markdown) {
  if (markdown.replace(/\[[^\]]*\]\([^)]*\)/g, '').length < MIN_TEXT_CHARS) return true;
  return /<div id="(root|app|__next)"><\/div>/.test(html) || /enable javascript/i.test(markdown.slice(0, 400));
}

/**
 * Fetch a page over HTTP. At a site's root, its /llms.txt (written for AI tools) is used when present.
 * Throws PrivateAddressError for a page on this computer or its own network.
 * @param {string} url
 * @returns {Promise<Crawled | null>}
 */
export async function crawl(url) {
  const target = new URL(url);
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return null;
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  if (target.pathname === '/' && !target.search) {
    const llms = await get(new URL('/llms.txt', target).toString(), signal).catch(() => null);
    if (llms && /text\/(plain|markdown)/.test(llms.type) && llms.body.trim().length > 50) {
      return { title: `${target.hostname} llms.txt`, url: llms.url, markdown: llms.body.trim(), via: 'llms.txt' };
    }
  }
  const page = await get(target.toString(), signal);
  if (!page) return null;
  if (/text\/(plain|markdown)/.test(page.type)) return { title: target.pathname, url: page.url, markdown: page.body, via: 'http' };
  if (!/html/.test(page.type)) return null;
  const { title, markdown } = htmlToMarkdown(page.body);
  return needsBrowser(page.body, markdown) ? null : { title, url: page.url, markdown, via: 'http' };
}

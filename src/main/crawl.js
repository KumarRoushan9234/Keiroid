// HTTP-first page reading for agents: a plain fetch is ~10x faster and far lighter than a browser tab.
// Returns null when the page needs a browser (JavaScript apps, thin pages), so the caller can open a tab instead.
import { createRequire } from 'node:module';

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

/** @param {string} url @param {AbortSignal} signal */
async function get(url, signal) {
  const response = await fetch(url, { redirect: 'follow', signal, headers: { 'User-Agent': 'KeiroBrowser/0.1 (+https://keirolabs.cloud)', Accept: 'text/html,text/plain,text/markdown;q=0.9,*/*;q=0.5' } });
  const type = response.headers.get('content-type') ?? '';
  const length = Number(response.headers.get('content-length') ?? 0);
  if (!response.ok || length > MAX_BYTES) return null;
  const body = await response.text();
  return { url: response.url, type, body: body.slice(0, MAX_BYTES) };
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

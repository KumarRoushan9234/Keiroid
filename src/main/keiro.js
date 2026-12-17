// KeiroLabs v2 API: search, lite search, deep search, extract. Calls ask for zero data retention (ZDR) unless the user turned it off.

export const KEIRO_API = 'https://api.keirolabs.cloud/api/v2';
const TIMEOUT_MS = 30_000;
const DEEP_TIMEOUT_MS = 180_000;

/** @typedef {{ url: string, title: string, snippet: string, content?: string }} WebResult */

export class KeiroError extends Error {
  /** @param {string} message @param {number} [status]  The HTTP status, when the API answered. */
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

/**
 * @param {string} apiKey
 * @param {string} path
 * @param {Record<string, unknown>} body
 * @param {number} timeout
 * @param {boolean} keyless  No key needed (Keiro's free searches); those always run with ZDR.
 * @param {boolean} zdr
 */
async function post(apiKey, path, body, timeout = TIMEOUT_MS, keyless = false, zdr = true) {
  if (!apiKey && !keyless) throw new KeiroError('Add your KeiroLabs API key in Settings');
  /** @type {Record<string, string>} */
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const resp = await fetch(`${KEIRO_API}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...body, zdr: zdr || !apiKey }),
    signal: AbortSignal.timeout(timeout),
  });
  /** @type {any} */
  let data;
  try {
    data = await resp.json();
  } catch {
    throw new KeiroError(`KeiroLabs returned ${resp.status}`, resp.status);
  }
  if (resp.status === 401 && apiKey) throw new KeiroError('KeiroLabs refused your API key. Check it in Settings.', 401);
  if (!resp.ok) throw new KeiroError(data?.error?.message ?? data?.message ?? data?.error ?? `KeiroLabs returned ${resp.status}`, resp.status);
  return data;
}

/** The best passages of a page (/v2/search sends a list of them), as one snippet. @param {unknown} list */
function highlights(list) {
  if (!Array.isArray(list)) return '';
  return list.map((h) => (typeof h === 'string' ? h : String(h?.text ?? h?.content ?? ''))).filter(Boolean).join(' … ');
}

/** @param {any} data @returns {WebResult[]} */
export function parseResults(data) {
  const rows = Array.isArray(data?.results) ? data.results : [];
  return rows
    .filter((/** @type {any} */ row) => typeof row?.url === 'string' && /^https?:/.test(row.url))
    .map((/** @type {any} */ row) => ({
      url: row.url,
      title: String(row.title ?? ''),
      snippet: String(row.excerpt || row.snippet || row.description || highlights(row.highlights)),
      content: String(row.markdown_content || row.content || ''),
    }));
}

/**
 * Search: /v2/search, which reads the pages for the best passages (better quality, 3–5 s).
 * @param {string} apiKey @param {string} query @param {boolean} [zdr]
 */
export async function search(apiKey, query, zdr = true, count = 10) {
  return parseResults(await post(apiKey, '/search', { query: query.slice(0, 400), count }, TIMEOUT_MS, false, zdr));
}

/**
 * Lite search on KeiroLabs' own index: /v2/search/lite, the cheaper one. With no key it runs keyless, a few searches a
 * day per address, always with ZDR. @param {string} apiKey  '' for no key. @param {string} query @param {boolean} [zdr]
 */
export async function lite(apiKey, query, zdr = true, count = 10) {
  return parseResults(await post(apiKey, '/search/lite', { query: query.slice(0, 500), count }, TIMEOUT_MS, true, zdr));
}

/** Keiro's free searches have run out for today (or was refused) and only a key would help. @param {unknown} error */
export const keylessSpent = (error) => error instanceof KeiroError && [401, 402, 403, 429].includes(error.status);

/** Answer-ranked pages, read in full by KeiroLabs (15–50 s). @param {string} apiKey @param {string} question @param {boolean} [zdr] */
export async function deep(apiKey, question, zdr = true) {
  return parseResults(await post(apiKey, '/deep', { query: question.slice(0, 500), content: false }, DEEP_TIMEOUT_MS, false, zdr));
}

/** Clean markdown for a URL without opening it. @param {string} apiKey @param {string} url @param {boolean} [zdr] */
export async function extract(apiKey, url, zdr = true) {
  const [first] = parseResults(await post(apiKey, '/extract', { urls: [url] }, TIMEOUT_MS, false, zdr));
  if (!first) throw new KeiroError('KeiroLabs could not read that page');
  return first;
}

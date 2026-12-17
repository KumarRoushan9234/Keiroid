// KeiroLabs v2 API: search, deep search, extract. Every call asks for zero data retention.

export const KEIRO_API = 'https://api.keirolabs.cloud/api/v2';
const TIMEOUT_MS = 30_000;
const DEEP_TIMEOUT_MS = 180_000;

/** @typedef {{ url: string, title: string, snippet: string, content?: string }} WebResult */

export class KeiroError extends Error {}

/**
 * @param {string} apiKey
 * @param {string} path
 * @param {Record<string, unknown>} body
 * @param {number} timeout
 */
async function post(apiKey, path, body, timeout = TIMEOUT_MS) {
  if (!apiKey) throw new KeiroError('Add your KeiroLabs API key in Settings');
  const resp = await fetch(`${KEIRO_API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ ...body, zdr: true }),
    signal: AbortSignal.timeout(timeout),
  });
  /** @type {any} */
  let data;
  try {
    data = await resp.json();
  } catch {
    throw new KeiroError(`KeiroLabs returned ${resp.status}`);
  }
  if (!resp.ok) throw new KeiroError(data?.error?.message ?? data?.message ?? data?.error ?? `KeiroLabs returned ${resp.status}`);
  return data;
}

/** @param {any} data @returns {WebResult[]} */
export function parseResults(data) {
  const rows = Array.isArray(data?.results) ? data.results : [];
  return rows
    .filter((/** @type {any} */ row) => typeof row?.url === 'string' && /^https?:/.test(row.url))
    .map((/** @type {any} */ row) => ({
      url: row.url,
      title: String(row.title ?? ''),
      snippet: String(row.excerpt || row.snippet || row.description || ''),
      content: String(row.markdown_content || row.content || ''),
    }));
}

/** Indexed search (100 ms – 1 s), falling back to live search when the index endpoint fails. @param {string} apiKey @param {string} query */
export async function search(apiKey, query, maxResults = 10) {
  const body = { query: query.slice(0, 500), maxResults };
  try {
    return parseResults(await post(apiKey, '/keiro', body));
  } catch (error) {
    if (!apiKey || (error instanceof KeiroError && /key/i.test(error.message))) throw error;
    return parseResults(await post(apiKey, '/search/fast', body));
  }
}

/** Answer-ranked pages, read in full by KeiroLabs (15–50 s). @param {string} apiKey @param {string} question */
export async function deep(apiKey, question) {
  return parseResults(await post(apiKey, '/deep', { query: question.slice(0, 500), content: false }, DEEP_TIMEOUT_MS));
}

/** Clean markdown for a URL without opening it. @param {string} apiKey @param {string} url */
export async function extract(apiKey, url) {
  const [first] = parseResults(await post(apiKey, '/extract', { urls: [url] }));
  if (!first) throw new KeiroError('KeiroLabs could not read that page');
  return first;
}

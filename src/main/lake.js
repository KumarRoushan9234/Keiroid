// KeiroLake data API (http://127.0.0.1:8765/v1 by default): list collections, save a page into one.

/** @param {string} base @param {string} key @param {string} path @param {RequestInit} [init] */
async function call(base, key, path, init = {}) {
  if (!key) throw new Error('Add a KeiroLake API key (with write access) in Settings');
  /** @type {Response} */
  let resp;
  try {
    resp = await fetch(`${base}/v1${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error('KeiroLake is not running');
  }
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.detail ?? `KeiroLake returned ${resp.status}`);
  return data;
}

/** @param {string} base @param {string} key @returns {Promise<{ id: string, name: string }[]>} */
export async function collections(base, key) {
  const data = await call(base, key, '/kbs');
  const rows = Array.isArray(data) ? data : data.kbs ?? data.items ?? [];
  return rows.map((/** @type {any} */ kb) => ({ id: String(kb.id), name: String(kb.name ?? kb.id) }));
}

/** @param {string} base @param {string} key @param {string} kbId @param {string} title @param {string} text */
export async function save(base, key, kbId, title, text) {
  if (!kbId) throw new Error('Pick a KeiroLake collection in Settings');
  return call(base, key, `/kbs/${encodeURIComponent(kbId)}/documents`, {
    method: 'POST',
    body: JSON.stringify({ title: title.slice(0, 300) || 'Untitled page', text: text.slice(0, 2_000_000) }),
  });
}

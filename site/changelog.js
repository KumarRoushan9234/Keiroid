// Lists every GitHub release, newest first, from the public API when the page loads. Text only, set with textContent:
// release notes are written by people and never become markup.
const REPO = '__REPO__';
const state = /** @type {HTMLElement} */ (document.getElementById('state'));
const list = /** @type {HTMLElement} */ (document.getElementById('releases'));

/** @param {string} tag @param {string} [text] @param {Record<string, string>} [attrs] */
function el(tag, text = '', attrs = {}) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/** Release notes as a list of lines: bullets and plain lines, headings and blanks dropped. @param {string} body */
function lines(body) {
  return body.split(/\r?\n/).map((l) => l.replace(/^\s*[*-]\s+/, '').trim()).filter((l) => l && !l.startsWith('#') && !/^\*\*Full Changelog/i.test(l));
}

/** @param {{ tag_name: string, name: string, published_at: string, html_url: string, body: string, prerelease: boolean, assets: { name: string, size: number, browser_download_url: string }[] }} release */
function card(release) {
  const section = el('section');
  const title = el('h2', release.name || release.tag_name);
  title.id = release.tag_name;
  section.append(title);
  const when = new Date(release.published_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  section.append(el('p', `${when}${release.prerelease ? ' · pre-release' : ''}`));
  const notes = lines(release.body ?? '');
  if (notes.length) {
    const ul = el('ul');
    for (const line of notes.slice(0, 30)) ul.append(el('li', line));
    section.append(ul);
  }
  const files = release.assets.filter((a) => /^Keiroid-/.test(a.name) && !a.name.endsWith('.blockmap'));
  if (files.length) {
    const p = el('p');
    files.forEach((a, i) => {
      if (i) p.append(' · ');
      p.append(el('a', a.name, { href: a.browser_download_url }));
    });
    section.append(p);
  }
  return section;
}

try {
  const response = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { headers: { Accept: 'application/vnd.github+json' } });
  if (!response.ok) throw new Error(String(response.status));
  const releases = (await response.json()).filter((/** @type {{ draft: boolean }} */ r) => !r.draft);
  if (!releases.length) state.textContent = 'No releases yet.';
  else {
    state.remove();
    for (const release of releases) list.append(card(release));
  }
} catch {
  state.textContent = '';
  state.append('Could not load the releases. ', el('a', 'See them on GitHub', { href: `https://github.com/${REPO}/releases` }), '.');
}

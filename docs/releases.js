// Which release and which file a visitor gets. No page and no network here, so it can be checked on its own.

/** @typedef {{ name: string, size: number, browser_download_url: string }} Asset */
/** @typedef {{ tag_name: string, draft: boolean, prerelease: boolean, assets: Asset[] }} Release */

/** The file for each system. macOS files are missing from most releases. */
const FILES = /** @type {Record<string, { name: string, file: RegExp }>} */ ({
  windows: { name: 'Windows', file: /^Keiroid-Setup-.*\.exe$/ },
  'mac-arm64': { name: 'macOS', file: /^Keiroid-.*-mac-arm64\.dmg$/ },
  'mac-x64': { name: 'macOS', file: /^Keiroid-.*-mac-x64\.dmg$/ },
  linux: { name: 'Linux', file: /^Keiroid-.*-linux-(x64|x86_64)\.AppImage$/ },
});

/**
 * The visitor's system, as one of FILES' names. Phones and tablets get '': Keiroid is a desktop browser.
 * @param {{ platform: string, agent: string, mobile?: boolean, architecture?: string, touchPoints?: number }} about
 */
export function systemOf({ platform, agent, mobile = false, architecture = '', touchPoints = 0 }) {
  const [on, ua] = [platform.toLowerCase(), agent.toLowerCase()];
  if (mobile || /android|iphone|ipad|ipod/.test(ua)) return '';
  if (on.startsWith('win') || ua.includes('windows')) return 'windows';
  // An iPad calls itself a Mac, but no Mac has a touch screen.
  if (on.startsWith('mac') || ua.includes('mac os')) return touchPoints > 1 ? '' : architecture === 'x86' ? 'mac-x64' : 'mac-arm64';
  return on.includes('linux') || ua.includes('linux') ? 'linux' : '';
}

/** @param {string} system */
export const systemName = (system) => FILES[system]?.name ?? '';

const numbers = (/** @type {string} */ tag) => tag.replace(/^v/, '').split('.').map(Number);
const newerFirst = (/** @type {Release} */ a, /** @type {Release} */ b) => {
  const [x, y] = [numbers(a.tag_name), numbers(b.tag_name)];
  return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
};

/**
 * The highest version that is out, and its file for this system. By number, not by GitHub's order or "latest" mark.
 * Only GitHub's own download links for this repository are ever returned.
 * @param {Release[]} releases @param {string} system @param {string} repo
 */
export function pick(releases, system, repo) {
  const newest = releases.filter((r) => !r.draft && !r.prerelease && /^v?\d+\.\d+\.\d+$/.test(r.tag_name) && r.assets.length).sort(newerFirst)[0];
  if (!newest) return null;
  const from = `https://github.com/${repo}/releases/download/`;
  const asset = newest.assets.find((a) => FILES[system]?.file.test(a.name) && a.browser_download_url.startsWith(from));
  return { version: newest.tag_name.replace(/^v/, ''), asset };
}

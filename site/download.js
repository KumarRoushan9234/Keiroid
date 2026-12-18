// Fills the download page from the latest GitHub release: the right file for this computer first, the rest below.
// Without it (offline, rate limited) the page still works: every link goes to the releases page.
// The build script (scripts/site.mjs) swaps this for the repository the page is built from.
const REPO = '__REPO__';

/** Which installer each platform gets, in the order shown. */
const FILES = [
  { os: 'windows', name: 'Windows 10 or 11 (64-bit)', kind: 'Installer .exe', test: /^Keiroid-Setup-.*\.exe$/ },
  { os: 'mac-arm64', name: 'macOS 13+ (Apple silicon)', kind: 'Disk image .dmg', test: /^Keiroid-.*-mac-arm64\.dmg$/ },
  { os: 'mac-x64', name: 'macOS 13+ (Intel)', kind: 'Disk image .dmg', test: /^Keiroid-.*-mac-x64\.dmg$/ },
  { os: 'linux', name: 'Linux 64-bit, any distro', kind: 'AppImage', test: /^Keiroid-.*-linux-(x64|x86_64)\.AppImage$/ },
  { os: 'linux-tar', name: 'Linux 64-bit, portable', kind: 'tar.gz', test: /^Keiroid-.*-linux-x64\.tar\.gz$/ },
];

/** This computer's platform, as one of FILES' os values. */
async function detect() {
  const data = /** @type {any} */ (navigator).userAgentData;
  const platform = (data?.platform ?? navigator.platform ?? '').toLowerCase();
  const ua = navigator.userAgent.toLowerCase();
  // Phones and tablets get no main pick: Keiroid is a desktop browser.
  if (data?.mobile || /android|iphone|ipad|ipod/.test(ua)) return '';
  if (platform.includes('win') || ua.includes('windows')) return 'windows';
  if (platform.includes('mac') || ua.includes('mac os')) {
    try {
      const { architecture } = await data.getHighEntropyValues(['architecture']);
      return architecture === 'x86' ? 'mac-x64' : 'mac-arm64';
    } catch {
      return 'mac-arm64';
    }
  }
  if (platform.includes('linux') || ua.includes('linux')) return 'linux';
  return '';
}

const size = (/** @type {number} */ bytes) => `${Math.round(bytes / 1e6)} MB`;

/** @param {string} tag @param {Record<string, unknown>} attrs @param {(Node | string)[]} children */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  node.append(...children);
  return node;
}

async function main() {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
  if (!res.ok) return;
  const release = await res.json();
  /** @type {{ name: string, size: number, browser_download_url: string }[]} */
  const assets = Array.isArray(release.assets) ? release.assets : [];
  // Only GitHub's own download links ever become a link on this page.
  const safe = assets.filter((a) => typeof a.browser_download_url === 'string' && a.browser_download_url.startsWith(`https://github.com/${REPO}/releases/download/`));
  const found = FILES.map((f) => ({ ...f, asset: safe.find((a) => f.test.test(a.name)) })).filter((f) => f.asset);
  if (!found.length) return;
  const version = String(release.tag_name ?? '').replace(/^v/, '');
  const mine = await detect();
  const best = found.find((f) => f.os === mine);

  const primary = /** @type {HTMLAnchorElement} */ (document.getElementById('primary'));
  const label = /** @type {HTMLElement} */ (document.getElementById('primary-label'));
  const meta = /** @type {HTMLElement} */ (document.getElementById('meta'));
  if (best?.asset) {
    primary.href = best.asset.browser_download_url;
    label.textContent = `Download for ${best.name}`;
    meta.textContent = `Version ${version} · ${size(best.asset.size)}`;
  } else {
    meta.textContent = `Version ${version}`;
  }

  const sums = safe.find((a) => a.name === 'SHA256SUMS.txt');
  if (sums) /** @type {HTMLAnchorElement} */ (document.getElementById('sums')).href = sums.browser_download_url;

  const others = /** @type {HTMLElement} */ (document.getElementById('others'));
  others.replaceChildren(...found.filter((f) => f !== best).map((f) => el('li', {},
    el('a', { href: f.asset?.browser_download_url ?? '#' },
      el('span', { class: 'os' }, f.name), el('span', { class: 'kind' }, f.kind), el('span', { class: 'size' }, size(f.asset?.size ?? 0))))));
  others.hidden = others.children.length === 0;
}

main().catch(() => {});

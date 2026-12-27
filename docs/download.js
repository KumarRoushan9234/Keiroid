// Points every download button at the right file of the latest GitHub release for this computer.
// Without it (offline, rate limited) the page still works: every link goes to the releases page.
// The build script (scripts/site.mjs) swaps this for the repository the page is built from.
const REPO = 'KumarRoushan9234/Keiroid';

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

  const meta = document.getElementById('meta');
  if (best?.asset) {
    for (const link of /** @type {NodeListOf<HTMLAnchorElement>} */ (document.querySelectorAll('[data-download]'))) link.href = best.asset.browser_download_url;
    for (const label of document.querySelectorAll('[data-download-label]')) label.textContent = `Download for ${best.name.split(/ [\d(]/)[0]}`;
    if (meta) meta.textContent = `Version ${version}, ${size(best.asset.size)}, free`;
  } else if (meta) {
    meta.textContent = `Version ${version}, free`;
  }
}

main().catch(() => {});

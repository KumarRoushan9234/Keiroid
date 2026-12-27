// Points every download button at the newest release's file for this computer.
// Without GitHub's answer (offline, rate limited) the buttons go to the releases page, which is always right.
// The build script (scripts/site.mjs) swaps this for the repository the page is built from.
import { pick, systemName, systemOf } from './releases.js';

const REPO = 'KumarRoushan9234/Keiroid';
/** A page left open longer than this asks again when it is looked at: old files are removed from GitHub. */
const STALE_MS = 10 * 60 * 1000;
let asked = 0;

async function thisSystem() {
  const data = /** @type {any} */ (navigator).userAgentData;
  const { architecture = '' } = await data?.getHighEntropyValues?.(['architecture']).catch(() => ({})) ?? {};
  return systemOf({ platform: data?.platform ?? navigator.platform ?? '', agent: navigator.userAgent, mobile: data?.mobile, architecture, touchPoints: navigator.maxTouchPoints });
}

/** @param {string} text */
function label(text) {
  for (const node of document.querySelectorAll('[data-download-label]')) node.textContent = text;
}

async function refresh() {
  asked = Date.now();
  const system = await thisSystem();
  const name = systemName(system);
  if (name) label(`Download for ${name}`);

  // "no-store" so neither the browser nor an old tab can bring back an earlier version.
  const answer = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=10`, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json' } });
  if (!answer.ok) return;
  const found = pick(await answer.json(), system, REPO);
  if (!found) return;
  const { version, asset } = found;
  const meta = document.getElementById('meta');
  if (asset) {
    for (const link of /** @type {NodeListOf<HTMLAnchorElement>} */ (document.querySelectorAll('[data-download]'))) link.href = asset.browser_download_url;
    if (meta) meta.textContent = `Version ${version}, ${Math.round(asset.size / 1e6)} MB, free`;
  } else {
    if (name) label('See all downloads');
    if (meta) meta.textContent = name ? `No ${name} version yet. ${version} is out for Windows and Linux` : `Version ${version}, free for Windows and Linux`;
  }
}

const update = () => { refresh().catch(() => {}); };
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - asked > STALE_MS) update(); });
update();

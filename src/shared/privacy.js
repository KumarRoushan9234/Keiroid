// Shields rules that aren't filter lists: tracking parameters, HTTPS upgrade, first/third party. Pure, so it is unit tested.
import { getDomain } from 'tldts-experimental';

/** Query parameters that only exist to track clicks. Exact names, plus anything starting with `utm_`. */
const TRACKING_PARAMS = new Set([
  'fbclid', 'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'msclkid', 'yclid', 'twclid', 'ttclid', 'li_fat_id',
  'mc_cid', 'mc_eid', 'igshid', 'igsh', '_hsenc', '_hsmi', '__hssc', '__hstc', '__hsfp', 'hsctatracking',
  'mkt_tok', 'oly_anon_id', 'oly_enc_id', 'vero_id', 'rb_clickid', 's_cid', 'ss_email_id', 'wickedid', '_openstat', 'srsltid',
]);

/** @param {string} name  As written in the address. */
function isTracking(name) {
  const plain = name.toLowerCase();
  return TRACKING_PARAMS.has(plain) || plain.startsWith('utm_');
}

/** The URL without tracking parameters, or null when there were none. @param {string} url */
export function stripTracking(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  // The parts that stay are kept letter for letter: writing the whole query out again would change them, and a site that
  // signs its links would then refuse this one.
  const parts = parsed.search.slice(1).split('&');
  const kept = parts.filter((part) => !isTracking(part.split('=')[0]));
  if (kept.length === parts.length) return null;
  parsed.search = kept.join('&');
  return parsed.toString();
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Hosts we never upgrade: this computer, the local network, intranet names and raw IPs. @param {string} host */
function stayHttp(host) {
  return !host.includes('.') || host.startsWith('[') || IPV4.test(host) || /\.(localhost|local|test|internal|lan|home\.arpa)$/.test(host);
}

/**
 * https:// version of a plain http:// page, or null when it should stay as it is.
 * @param {string} url
 * @param {Set<string>} allowedHttp  Hosts the user chose to keep on http.
 */
export function httpsUpgrade(url, allowedHttp) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' || stayHttp(parsed.hostname) || allowedHttp.has(parsed.hostname)) return null;
  parsed.protocol = 'https:';
  if (parsed.port === '80') parsed.port = '';
  return parsed.toString();
}

/**
 * The site (registrable domain) of a URL, or the host for IPs and local names.
 * @param {string} url @param {boolean} [allowPrivateDomains]  Tell people who share a host apart (one.github.io, two.github.io).
 */
export function siteOf(url, allowPrivateDomains = false) {
  try {
    const { hostname, protocol } = new URL(url);
    if (protocol !== 'http:' && protocol !== 'https:') return '';
    return getDomain(hostname, { allowPrivateDomains }) ?? hostname;
  } catch {
    return '';
  }
}

/** True when a request goes to a different site than the page that made it. @param {string} pageUrl @param {string} requestUrl */
export function isThirdParty(pageUrl, requestUrl) {
  const page = siteOf(pageUrl);
  const request = siteOf(requestUrl);
  return Boolean(page && request && page !== request);
}

/** The origin of a referrer (no path or query). @param {string} referrer */
export function originOnly(referrer) {
  try {
    return `${new URL(referrer).origin}/`;
  } catch {
    return '';
  }
}

/** Rough size of a blocked request, for the "data saved" estimate. */
export const AVERAGE_BLOCKED_BYTES = 30_000;

/**
 * Sign-in pages that other sites embed ("Sign in with Google", Apple, Microsoft). They need their own cookies
 * even inside another site, so third-party cookie blocking leaves them alone.
 */
const SIGN_IN_HOSTS = new Set(['accounts.google.com', 'accounts.youtube.com', 'appleid.apple.com', 'login.microsoftonline.com', 'login.live.com']);

/** @param {string} url */
export function isSignInHost(url) {
  try {
    return SIGN_IN_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Google's account pages, where Google refuses browsers it doesn't recognise. @param {string} url */
export function isGoogleAccounts(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'accounts.google.com';
  } catch {
    return false;
  }
}

/**
 * The Sec-CH-UA brands Google Chrome sends. Google refuses sign-in from Chromium apps it doesn't recognise; on its
 * account pages Keiroid sends Chrome's brands (the engine really is Chromium, so nothing else disagrees).
 * A Firefox user agent used to work but Google now checks the JavaScript engine too, and V8 isn't Firefox.
 * @param {string} major
 */
export function chromeBrands(major) {
  return `"Google Chrome";v="${major}", "Chromium";v="${major}", "Not_A Brand";v="24"`;
}

/** Electron's user agent without the app and Electron tokens, so sites see the Chromium it is. @param {string} ua */
export function chromiumUserAgent(ua) {
  return ua.replace(/ (Electron|keiroid|keiro-browser|keiro|wayline|Keiro ?Browser)\/\S+/gi, '');
}

// Human-check providers (Cloudflare Turnstile, hCaptcha, reCAPTCHA, DataDome, Arkose, HUMAN). Their checks read the
// same signals fingerprint noise changes and need their own cookies, so shields leave them alone: otherwise a real
// person fails the check.
const HUMAN_CHECK_HOSTS = /(^|\.)(challenges\.cloudflare\.com|hcaptcha\.com|recaptcha\.net|captcha-delivery\.com|arkoselabs\.com|funcaptcha\.com|px-cdn\.net|perimeterx\.net)$/;

/** @param {string} url */
export function isHumanCheckHost(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    return HUMAN_CHECK_HOSTS.test(u.hostname) || (/^(www\.)?(google|gstatic)\.com$/.test(u.hostname) && u.pathname.startsWith('/recaptcha/'));
  } catch {
    return false;
  }
}

/** The site an address belongs to: shop.example.com and example.com are one. '' for anything not on the web. @param {string} url */
export function homeOf(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return /^https?:$/.test(protocol) ? getDomain(hostname, { allowPrivateDomains: true }) ?? hostname : '';
  } catch {
    return '';
  }
}

/** Whether a link goes to another site. Sign-in pages don't count: they report back to the page that sent you. @param {string} from @param {string} to */
export function leavesSite(from, to) {
  if (!/^https?:/.test(from) || !/^https?:/.test(to) || isSignInHost(to) || isGoogleAccounts(to)) return false;
  return new URL(from).hostname !== new URL(to).hostname && siteOf(from) !== siteOf(to);
}

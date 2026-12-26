// One-time codes for hands-off sign-ins. Pure rules, tested directly: which fields take a code, which mail holds one for this
// site, and what is never taken from a mail. The doing is in main/accounts.js and main/signins.js.
import { getDomain } from 'tldts-experimental';
import { plain } from './hands-off.js';

/** @typedef {{ id: string, title: string, summary: string, name: string, email: string, at: number, link?: string }} Mail */

const CODE_FIELD = /\b(code|vcode|otp|totp|2fa|mfa|passcode|digit|one time password)\b/;
/** Codes that are something else: a discount, a place, a card, a human check. */
const OTHER_CODE = /\b(promo|promotion|coupon|discount|voucher|gift|invite|invitation|referral|country|area|dial|calling|zip|post|postal|pin code|sort|bank|swift|branch|currency|product|tracking|qr|captcha|source|employee|tax|cvv2?|cvc2?|csc)\b/;
const CODE_TYPES = new Set(['text', 'tel', 'number', 'password']);
const BOXES_LEAST = 4;
const BOXES_MOST = 8;

/** @param {import('./hands-off.js').FormField} f */
function takesCode(f) {
  if (f.tag !== 'input' || !CODE_TYPES.has(f.type)) return false;
  if (/one-time-code/.test(f.autocomplete)) return true;
  const said = `${plain(f.name)} ${plain(f.label)}`;
  return CODE_FIELD.test(said) && !OTHER_CODE.test(said);
}

/**
 * Where a one-time code goes: one field, or a row of boxes that take a character each. Null when nothing here takes one, or
 * the page takes a card (its "security code" is not ours to fill).
 * @param {import('./hands-off.js').FormField[]} fields
 * @returns {{ into: number[], length: number } | null}  length: of the code, when the boxes tell; otherwise 0.
 */
export function codePlan(fields) {
  if (fields.some((f) => /\bcc-/.test(f.autocomplete) || /\bcard ?(number|no|num)\b/.test(`${plain(f.name)} ${plain(f.label)}`))) return null;
  const takes = fields.filter(takesCode);
  const small = fields.filter((f) => f.tag === 'input' && CODE_TYPES.has(f.type) && f.maxLength === 1);
  for (const boxes of [small, takes]) {
    if (boxes.length >= BOXES_LEAST && boxes.length <= BOXES_MOST) return { into: boxes.map((f) => f.i), length: boxes.length };
  }
  const field = takes.find((f) => /one-time-code/.test(f.autocomplete)) ?? takes[0];
  return field ? { into: [field.i], length: 0 } : null;
}

/** What someone typed, as the site wants it: "123 456" is 123456. '' when it can't be a code. @param {string} typed */
export function cleanCode(typed) {
  const code = typed.trim().replace(/^[A-Z]{1,3}-(?=\d{4,8}$)/, '').replace(/[\s-]+/g, '');
  // Letters alone are words, unless they are all capitals.
  return /^[A-Za-z0-9]{3,12}$/.test(code) && /\d|^[A-Z]+$/.test(code) ? code : '';
}

// ---------- Mail ----------

const ENTITIES = /** @type {Record<string, string>} */ ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" });
const decode = (/** @type {string} */ s) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos));/gi, (all, dec, hex, name) => {
  if (name) return ENTITIES[name.toLowerCase()];
  const point = dec ? Number(dec) : parseInt(hex, 16);
  return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : all;
});
const MAILS_READ = 20;

/** The mails in Gmail's feed of unread ones. @param {string} xml @returns {Mail[]} */
export function readFeed(xml) {
  return xml.split('<entry>').slice(1, MAILS_READ + 1).map((entry) => {
    const part = (/** @type {string} */ tag) => {
      const from = entry.indexOf(`<${tag}>`);
      const to = from < 0 ? -1 : entry.indexOf(`</${tag}>`, from);
      return to < 0 ? '' : decode(entry.slice(from + tag.length + 2, to)).replace(/\s+/g, ' ').trim();
    };
    return { id: part('id'), title: part('title'), summary: part('summary'), name: part('name'), email: part('email').toLowerCase(), at: Date.parse(part('issued')) || 0, link: decode(/<link [^>]*href="(https:\/\/mail\.google\.com\/[^"]{1,1000})"/.exec(entry)?.[1] ?? '') };
  }).filter((m) => m.id && m.at);
}

const SAYS_CODE = /code|\botp\b|passcode|one[- ]time|código|कोड|验证码|驗證碼|認証|인증/gi;
/** Four to eight digits, also as 123 456 or G-123456, or capitals mixed with digits. Not part of a price, date or phone number. */
const CANDIDATE = /(?<![\p{L}\p{N}#+/]|[\p{N}][.,: -]|[$€£₹]\s?)(?:[A-Z]{1,3}-(?=\d))?(\d{3}[ -]\d{3}|\d{4}[ -]\d{4}|\d{4,8}|(?=[A-Z]*\d)(?=\d*[A-Z])[A-Z0-9]{5,8})(?![\p{L}\p{N}/]|[.,:-]\p{N}| \p{N}{2})/gu;
/** How far from the word "code" the code may stand. */
const NEAR_CHARS = 80;

/** The one-time code in a text, or ''. @param {string} text @param {number} [length]  How long it must be; 0 for any. */
export function codeIn(text, length = 0) {
  const words = [...text.matchAll(SAYS_CODE)].map((m) => [m.index, m.index + m[0].length]);
  let best = '';
  let nearest = NEAR_CHARS + 1;
  for (const m of text.matchAll(CANDIDATE)) {
    const code = cleanCode(m[0]);
    if (!code || (length && code.length !== length)) continue;
    const end = m.index + m[0].length;
    const far = Math.min(...words.map(([from, to]) => (m.index >= to ? m.index - to : from - end)).filter((n) => n >= 0));
    if (far < nearest) { best = code; nearest = far; }
  }
  return best;
}

const MONEY = /\b(transaction|card ending|withdraw(al)?|(payment|purchase|transfer|debit) of)\b|[$€£₹]\s?\d|\b(rs|inr|usd|eur|gbp)\.? ?\d/i;
const MONEY_TITLE = /\b(payment|purchase|transfer|order)\b/i;
const RESET = /\b(password reset|reset (code|link)|(to )?(reset|recover) (your|the) (password|account)|delete your account)\b/i;

/** Mails whose code does more than sign in: it pays, or takes an account over. The user reads those. @param {Mail} mail */
export const tooMuch = (mail) => MONEY_TITLE.test(mail.title) || [mail.title, mail.summary].some((s) => MONEY.test(s) || RESET.test(s));

/** The site a host belongs to. Hosting services count per customer: a.web.app is not b.web.app. @param {string} host */
const ownSite = (host) => getDomain(host, { allowPrivateDomains: true }) ?? '';
const BRAND_CHARS = 4;
/** How far a mail server's clock may run ahead. */
const CLOCK_MS = 60_000;
/** A code older than this has mostly run out. */
export const MAIL_FRESH_MS = 10 * 60_000;
/** @param {Mail} mail @param {number} now */
const fresh = (mail, now) => mail.at >= now - MAIL_FRESH_MS && mail.at <= now + CLOCK_MS;

/** Who a mail is from: sure when the site itself sent it, named when it only says so, as anyone could; otherwise null. @param {Mail} mail @param {string} site */
function sentBy(mail, site) {
  if (ownSite(mail.email.split('@').at(-1) ?? '') === site) return 'sure';
  const brand = site.split('.')[0];
  return brand.length >= BRAND_CHARS && ` ${plain(`${mail.name} ${mail.title} ${mail.email}`)} `.includes(` ${plain(brand)} `) ? 'named' : null;
}

const CONFIRMS = /\b(confirm|verify|verification|activate|activation|validate|complete your (registration|sign ?up)|finish (signing|setting) up|welcome)\b/i;

/** The newest mail where this site asks to confirm the address. Only one the site itself sent. @param {Mail[]} mails @param {string} host @param {number} now */
export function confirmMail(mails, host, now) {
  const site = ownSite(host);
  if (!site) return null;
  return mails.filter((m) => m.link && fresh(m, now) && !tooMuch(m) && sentBy(m, site) === 'sure' && CONFIRMS.test(`${m.title} ${m.summary}`)).sort((a, b) => b.at - a.at)[0] ?? null;
}

/**
 * The newest mail with a code for this site. `sure` when the site itself sent it; otherwise the mail only names the site, as
 * anyone could, so the user is asked.
 * @param {Mail[]} mails @param {string} host @param {{ now: number, length?: number, used: (id: string) => boolean }} opts
 * @returns {{ mail: Mail, code: string, sure: boolean } | null}
 */
export function codeMail(mails, host, { now, length = 0, used }) {
  const site = ownSite(host);
  if (!site) return null;
  const found = [];
  for (const mail of mails) {
    if (used(mail.id) || !fresh(mail, now) || tooMuch(mail)) continue;
    const from = sentBy(mail, site);
    if (!from) continue;
    const code = codeIn(`${mail.title} . ${mail.summary}`, length);
    if (code) found.push({ mail, code, sure: from === 'sure' });
  }
  return found.sort((a, b) => Number(b.sure) - Number(a.sure) || b.mail.at - a.mail.at)[0] ?? null;
}

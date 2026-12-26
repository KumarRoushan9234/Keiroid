// Hands-off: the user allows agents once to sign in, sign up and fill forms on any site. Pure rules, tested directly: what is
// still asked about, which field wants which detail, and what counts as paying. The doing is in main/accounts.js.
import crypto from 'node:crypto';

/** @typedef {'firstName' | 'lastName' | 'email' | 'username' | 'phone' | 'company' | 'street' | 'city' | 'state' | 'postcode' | 'country' | 'birthday'} DetailKey */
/** @typedef {Partial<Record<DetailKey, string>>} Details */

/** The user's details, in the order Settings shows them. @type {[DetailKey, string][]} */
export const DETAILS = [
  ['firstName', 'First name'], ['lastName', 'Last name'], ['email', 'Email'], ['username', 'Username'], ['phone', 'Phone'], ['birthday', 'Birthday'],
  ['company', 'Company'], ['street', 'Street'], ['city', 'City'], ['state', 'State'], ['postcode', 'Postcode'], ['country', 'Country'],
];
const DETAIL_CHARS = 200;

/**
 * A form field as the page reports it (page/form-fill.js), without what is in it.
 * @typedef {object} FormField
 * @property {number} i  Its place in the report, to fill it by.
 * @property {'input' | 'textarea' | 'select'} tag
 * @property {string} type
 * @property {string} autocomplete
 * @property {string} name  Its name and id.
 * @property {string} label
 * @property {boolean} secret  A password, card or code field.
 * @property {number} maxLength  -1 for none.
 * @property {boolean} [required]
 */

/** Only the known details, as one line of text each. @param {unknown} input @returns {Record<string, string>} */
export function cleanDetails(input) {
  const given = /** @type {Record<string, unknown>} */ (input && typeof input === 'object' ? input : {});
  /** @type {Record<string, string>} */
  const out = {};
  for (const [key] of DETAILS) {
    const value = given[key];
    const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, DETAIL_CHARS) : '';
    if (text) out[key] = text;
  }
  return out;
}

// ---------- What is still asked about ----------

/** Money, and mailboxes, which can reset every other password. */
const SENSITIVE_SITES = new Set(['google.com', 'paypal.com', 'stripe.com', 'wise.com', 'revolut.com', 'venmo.com', 'cash.app', 'payoneer.com', 'razorpay.com', 'paytm.com', 'phonepe.com',
  'coinbase.com', 'binance.com', 'kraken.com', 'metamask.io', 'robinhood.com', 'fidelity.com', 'schwab.com', 'vanguard.com', 'etrade.com', 'zerodha.com', 'groww.in', 'upstox.com',
  'chase.com', 'wellsfargo.com', 'citi.com', 'capitalone.com', 'americanexpress.com', 'hsbc.com', 'barclays.co.uk', 'onlinesbi.sbi', 'sbi.co.in',
  'outlook.com', 'live.com', 'office.com', 'proton.me', 'protonmail.com', 'icloud.com', 'zoho.com', 'fastmail.com', 'gmx.com']);
const SENSITIVE_ENDING = /(^|\.)(gov|gouv|gob|govt|mil|nic|bank|insurance)(\.[a-z]{2,3})?$/;

/** Sites the one-time permission leaves out: banks, governments, payments and mailboxes. @param {string} host */
export function isSensitiveSite(host) {
  const name = host.toLowerCase().replace(/:\d+$/, '').replace(/^www\./, '');
  if (SENSITIVE_ENDING.test(name) || /^(web)?mail\./.test(name)) return true;
  const labels = name.split('.');
  if (labels.some((l) => l.includes('bank'))) return true;
  return labels.some((_, at) => SENSITIVE_SITES.has(labels.slice(at).join('.')));
}

const PAYS = [
  /^(yes,? )?pay( (now|here|securely|in full|with .+|by .+|and .+|& .+|to .+|bill|invoice|deposit))?$/, /^pay (my |the |this )?[^a-z]*\d/, /\b(and|&|to) pay\b/,
  /\bplace (your |my |the |an )?order\b/, /\bbuy (it )?now\b/, /\b(complete|confirm|finish|submit|make) (your |my |the |this |a )?(purchase|payment|order|transfer|donation)\b/,
  /^(purchase|donate|buy|order now|send payment|send money|checkout now|top up|add funds)\b/, /\b(send|transfer|withdraw) (the )?(money|funds|payment)\b/,
  /\bstart (my |your )?paid\b/, /\bauthori[sz]e payment\b/,
  /\b(jetzt|kostenpflichtig) (kaufen|bezahlen|bestellen)\b/, /\bzahlungspflichtig\b/, /\b(pagar|comprar) (ahora|agora|ya)\b/, /^(pagar|comprar|payer|acheter|bezahlen|kaufen|paga|acquista)$/, /\bpayer maintenant\b/,
  /भुगतान करें/, /अभी (खरीदें|ऑर्डर)/, /立即(支付|购买|付款)/, /(購入|支払い)を?(確定|する)/,
];

/** Whether a control moves money, by what it says. The user is asked every time. @param {string} label */
export function isPayment(label) {
  const said = label.toLowerCase().replace(/\s+/g, ' ').trim();
  return PAYS.some((re) => re.test(said));
}

const SENDS = [
  /^(send|post|tweet|publish|reply|reply all)( (it|now|all|anyway|again))?$/, /^(send|post|publish|submit) (your |my |the |this |a |an )?(message|e-?mail|mail|reply|comment|post|review|invites?|invitations?|answer|tweet|update|article|story|dm)s?\b/,
  /^(delete|erase|destroy)\b/, /^(yes,? )?(delete|remove) (it|forever|permanently|all|everything)\b/, /\b(delete|remove|close|deactivate) (your |my |the |this )?(account|repository|repo|project|workspace|organi[sz]ation|database|server)\b/, /^empty (the )?(trash|bin)\b/,
  /^(yes,? )?cancel (your |my |the |this )?(subscription|membership|plan|order|booking|reservation)\b/,
  /^(löschen|senden|eliminar|enviar|supprimer|envoyer|elimina|invia|हटाएं|भेजें|删除|发送|削除|送信)$/,
];

/** Whether a control sends something to people, or deletes it: neither can be taken back. Asked until the user says Always for the site. @param {string} label */
export function isFinal(label) {
  const said = label.toLowerCase().replace(/\s+/g, ' ').trim();
  return SENDS.some((re) => re.test(said));
}

// ---------- Google ----------

const BASIC_SCOPES = /^(openid|email|profile|https:\/\/www\.googleapis\.com\/auth\/(userinfo\.(email|profile)|plus\.(me|login)))$/;

/** What an app asks Google for besides who you are, by short name. @param {string} scope */
export function extraGoogleAccess(scope) {
  return scope.split(/\s+/).filter((s) => s && !BASIC_SCOPES.test(s)).map((s) => s.replace(/^https:\/\/(www\.googleapis\.com\/auth\/)?/, '').replace(/\/$/, '').slice(0, 80));
}

/** Google sites that show nothing of the account. Every other one does, so a new one is closed until it is listed. */
const GOOGLE_OPEN = new Set(['google.com', 'www.google.com', 'accounts.google.com', 'support.google.com', 'policies.google.com', 'developers.google.com', 'scholar.google.com', 'translate.google.com', 'fonts.google.com', 'trends.google.com']);

/** A page that shows the user's Google account: mail, files, photos, the account itself. @param {string} url */
export function googlePrivate(url) {
  try {
    const { hostname } = new URL(url);
    return hostname.endsWith('.google.com') && !GOOGLE_OPEN.has(hostname);
  } catch {
    return false;
  }
}

// ---------- Forms ----------

/** @type {Record<string, DetailKey | 'fullName'>} */
const BY_AUTOCOMPLETE = {
  name: 'fullName', 'given-name': 'firstName', 'family-name': 'lastName', email: 'email', username: 'username', tel: 'phone', 'tel-national': 'phone', organization: 'company',
  'street-address': 'street', 'address-line1': 'street', 'address-level2': 'city', 'address-level1': 'state', 'postal-code': 'postcode', country: 'country', 'country-name': 'country', bday: 'birthday',
};
/** The first that fits wins, so the narrow ones come first. @type {[RegExp, DetailKey | 'fullName'][]} */
const BY_WORDS = [
  [/\b(first|given|fore) ?name\b|\bfname\b/, 'firstName'], [/\b(last|family|sur) ?name\b|\blname\b/, 'lastName'], [/\be ?mail\b/, 'email'],
  [/\b(user|login|screen|display) ?name\b|\buser ?id\b/, 'username'], [/\b(phone|mobile|telephone|tel|cell|whatsapp)\b/, 'phone'], [/\b(company|organi[sz]ation|business|employer)\b/, 'company'],
  [/\b(birth ?(day|date)|date of birth|dob)\b/, 'birthday'], [/\b(postcode|postal ?code|zip|pin ?code)\b/, 'postcode'], [/\bcountry\b/, 'country'], [/\b(state|province|region)\b/, 'state'], [/\b(city|town)\b/, 'city'],
  [/\b(street|address( line)?( ?1)?)\b/, 'street'], [/\b(full|your|contact) ?name\b|^name\b/, 'fullName'],
];
const TEXT_TYPES = new Set(['text', 'email', 'tel', 'date', '', 'textarea', 'select-one']);
/** Labels longer than this are questions, not names of a detail. */
const LABEL_CHARS = 40;

/** Lower-case words: "otpCode" and "otp_code" are both "otp code". */
export const plain = (/** @type {string} */ s) => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();

/** The detail a field asks for, or ''. @param {FormField} f @returns {DetailKey | 'fullName' | ''} */
export function detailFor(f) {
  if (f.secret || !TEXT_TYPES.has(f.type)) return '';
  for (const token of f.autocomplete.toLowerCase().split(/\s+/)) if (Object.hasOwn(BY_AUTOCOMPLETE, token)) return BY_AUTOCOMPLETE[token];
  if (f.type === 'email') return 'email';
  for (const said of [plain(f.label), plain(f.name)]) {
    const found = said.length <= LABEL_CHARS ? BY_WORDS.find(([re]) => re.test(said)) : undefined;
    if (found) return found[1];
  }
  return f.type === 'tel' ? 'phone' : '';
}

/** @param {Details} details @param {DetailKey | 'fullName'} key */
const valueOf = (details, key) => (key === 'fullName' ? [details.firstName, details.lastName].filter(Boolean).join(' ') : details[key] ?? '');

/** Card, PIN and one-time codes are sometimes password fields too: a saved or new password never goes there. */
const NOT_A_PASSWORD = /\b(card|cc|cvv2?|cvc2?|csc|pin|otp|code|token|ssn|iban)\b/;
/** @param {FormField} f */
const isPassword = (f) => f.type === 'password' && !/one-time-code|cc-/.test(f.autocomplete) && !NOT_A_PASSWORD.test(`${plain(f.name)} ${plain(f.label)}`);

/**
 * Where a saved login goes: the name field, the password field, or just the one that is there (sign-ins in two steps).
 * Null when this isn't a sign-in form.
 * @param {FormField[]} fields @returns {{ user: number | null, password: number | null } | null}
 */
export function loginPlan(fields) {
  const passwords = fields.filter(isPassword);
  if (passwords.length > 1 || passwords.some((f) => /new-password/.test(f.autocomplete))) return null;
  const password = passwords[0];
  const before = password ? fields.slice(0, fields.indexOf(password)) : fields;
  const names = before.filter((f) => ['email', 'username', 'phone'].includes(detailFor(f)));
  const plainText = password ? before.filter((f) => !f.secret && f.tag === 'input' && TEXT_TYPES.has(f.type)).at(-1) : undefined;
  const user = names.at(-1) ?? plainText;
  return user || password ? { user: user?.i ?? null, password: password?.i ?? null } : null;
}

/**
 * Which of the user's details go in which fields. @param {FormField[]} fields @param {Details} details
 * @returns {{ values: [number, string][], filled: string[], missing: string[], username: string }}  missing: labels of the details the user hasn't given. username: the name an account made here would have.
 */
export function detailsPlan(fields, details) {
  /** @type {[number, string][]} */
  const values = [];
  const filled = [];
  const missing = [];
  /** @type {Partial<Record<string, string>>} */
  const used = {};
  for (const f of fields) {
    const key = detailFor(f);
    if (!key) continue;
    const value = valueOf(details, key);
    const label = f.label.slice(0, 80) || key;
    if (!value) { missing.push(label); continue; }
    values.push([f.i, value]);
    filled.push(label);
    used[key] = value;
  }
  return { values, filled, missing, username: used.username ?? used.email ?? used.phone ?? '' };
}

/** Details a form must have and the user hasn't given, to ask them for. @param {FormField[]} fields @param {Details} details @returns {[DetailKey, string][]} */
export function neededDetails(fields, details) {
  const keys = new Set(fields.filter((f) => f.required).flatMap((f) => { const key = detailFor(f); return key === 'fullName' ? ['firstName', 'lastName'] : key; }));
  return DETAILS.filter(([key]) => keys.has(key) && !details[key]);
}

/**
 * How a sign-up form is filled, or null when it asks for the password you have now (a change-password form).
 * @param {FormField[]} fields @param {Details} details
 */
export function signupPlan(fields, details) {
  if (fields.some((f) => /current-password/.test(f.autocomplete))) return null;
  const passwords = fields.filter(isPassword);
  const limits = passwords.map((f) => f.maxLength).filter((n) => n > 0);
  return { ...detailsPlan(fields, details), passwords: passwords.map((f) => f.i), maxLength: limits.length ? Math.min(...limits) : -1 };
}

const PASSWORD_CHARS = 20;
const PASSWORD_LEAST = 8;
// Without 0/O and 1/l/I, and only symbols every site takes.
const KINDS = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '-_!*'];

/** A new random password with every kind of character. @param {number} [maxLength]  The field's limit; -1 for none. */
export function makePassword(maxLength = -1) {
  const length = maxLength > 0 ? Math.min(PASSWORD_CHARS, maxLength) : PASSWORD_CHARS;
  if (length < PASSWORD_LEAST) throw new Error(`This site only takes passwords of ${maxLength} characters.`);
  const pick = (/** @type {string} */ from) => from[crypto.randomInt(from.length)];
  const chars = [...KINDS.map(pick), ...Array.from({ length: length - KINDS.length }, () => pick(KINDS.join('')))];
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

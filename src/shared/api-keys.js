// API keys that a page shows as ordinary text (a developer dashboard, a config file). Agents get [hidden key] instead. Pure:
// the patterns are also handed to the page, to blank keys in pictures (page/secret-guard.js).

/** Keys that say what they are by how they start. Written for both `u` and plain regular expressions. */
const KNOWN = [
  'sk-(?:ant-|proj-|or-v1-|svcacct-)?[A-Za-z0-9_-]{20,}', // OpenAI, Anthropic, OpenRouter
  '(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}', 'whsec_[A-Za-z0-9+/=]{20,}', // Stripe
  'gh[pousr]_[A-Za-z0-9]{30,}', 'github_pat_[A-Za-z0-9_]{40,}', 'glpat-[A-Za-z0-9_-]{18,}',
  '(?:AKIA|ASIA)[A-Z0-9]{16}', 'AIza[A-Za-z0-9_-]{35}', 'ya29\\.[A-Za-z0-9_-]{20,}',
  'xox[abeoprs]-[A-Za-z0-9-]{10,}', 'npm_[A-Za-z0-9]{30,}', 'hf_[A-Za-z0-9]{30,}', 'keiro_[a-z0-9]{24,}', 'SG\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,}',
  'dop_v1_[a-f0-9]{40,}', 'shp(?:at|ca|pa|ss)_[a-fA-F0-9]{30,}', 'eyJ[A-Za-z0-9_-]{10,}\\.eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}',
];
/** Every known key in a text. */
export const KEY_PATTERN = `(?<![A-Za-z0-9])(?:${KNOWN.join('|')})`;
const KNOWN_KEY = new RegExp(KEY_PATTERN, 'g');
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
/** "API key: 3f9a…", "client_secret=…": the name says it, and what follows looks random. */
const NAMED_KEY = /((?:api|access|secret|private|auth|bearer|client)\\?[ _-]?(?:key|token|secret)|\bbearer|\bsecret)(["'`*|\\\s]{0,6}[:=]?["'`*|\\\s]{0,6})([A-Za-z0-9_\-.~+/\\]{20,}={0,2})/gi;
const HIDDEN = '[hidden key]';

/** Letters and digits mixed, as in a random string: not a word, a path or a file name. @param {string} s */
const looksRandom = (s) => (s.match(/\d/g)?.length ?? 0) >= 3 && /[A-Za-z]/.test(s) && !/^https?:|\/\/|\.(com|js|html?|json|png)\b/.test(s);

/** Markdown writes "sk_live_…" as "sk\\_live\\_…". */
const ESCAPED = /[A-Za-z0-9_\-.+/=\\]*\\[_\-.+][A-Za-z0-9_\-.+/=\\]*/g;

/** A text without the API keys in it. @param {string} text */
export function withoutKeys(text) {
  return text.replace(PRIVATE_KEY, HIDDEN).replace(KNOWN_KEY, HIDDEN)
    .replace(ESCAPED, (word) => {
      const plain = word.replace(/\\(?=[_\-.+])/g, '');
      const hidden = plain.replace(KNOWN_KEY, HIDDEN);
      return hidden === plain ? word : hidden;
    })
    .replace(NAMED_KEY, (all, name, between, value) => (looksRandom(value) ? `${name}${between}${HIDDEN}` : all));
}

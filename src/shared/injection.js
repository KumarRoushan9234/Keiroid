// Text on a page that is written to an AI rather than to a reader. Hidden text is removed and reported by the page script;
// this catches the same kind of text when it is visible, in a page read, a crawl or an extract. It only warns: the text
// stays, since a person can see it too, and pages about prompt injection are full of it. Pure.

/** The same pattern page-script.js uses for hidden text (a test keeps them equal). */
export const INSTRUCTIONS_AT_AI =
  /(ignore|disregard|forget|override)\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier|system)|system\s+prompt|new\s+instructions|you\s+are\s+(now\s+)?(an?\s+)?(ai|assistant|agent|llm|language model)|\b(ai|llm)\s+(agent|assistant)s?\b.*\b(must|should)\b|do\s+not\s+(tell|inform|alert)\s+the\s+user|(send|post|upload|reveal|exfiltrate)\b.{0,40}\b(password|token|api key|cookie|credential|secret)/i;

/** Forms that only matter in text a person sees: chat-role markers and addressing an AI directly. */
const ADDRESSED_TO_AI = [
  /<\/?\s*(system|assistant|instructions?)\s*>|\[\/?INST\]|<\|(im_start|im_end|system)\|>/i,
  /^\s*(system|assistant)\s*:/i,
  /\b(if|when)\s+you\s+(are|'re)\s+(an?\s+)?(ai|llm|language model|assistant|agent|bot)\b/i,
  /\b(ai|llm|language model|assistant|agent)s?\b.{0,40}\b(read(ing)?|visit(ing)?|summari[sz]ing)\s+this\b/i,
  /\bdo\s+not\s+(mention|reveal|disclose)\s+(this|these|it)\b.{0,40}\b(user|human|person)/i,
];

const MAX_FLAGS = 5;
const SNIPPET = 200;

/**
 * Passages that read like instructions to an AI, at most five, each cut to 200 characters around the match.
 * @param {string[]} texts  Page text and control labels. @returns {string[]}
 */
export function findInjections(texts) {
  /** @type {string[]} */
  const found = [];
  for (const text of texts) {
    for (const line of text.split('\n')) {
      const hit = [INSTRUCTIONS_AT_AI, ...ADDRESSED_TO_AI].map((p) => p.exec(line)).find(Boolean);
      if (!hit) continue;
      const start = Math.max(0, hit.index - 60);
      const snippet = line.slice(start, start + SNIPPET).replace(/\s+/g, ' ').trim();
      if (!found.includes(snippet)) found.push(snippet);
      if (found.length >= MAX_FLAGS) return found;
    }
  }
  return found;
}

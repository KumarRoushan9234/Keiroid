// The Markdown agents answer in, as plain data the panel turns into elements. Nothing here makes HTML. Pure.

/** @typedef {{ t: 'text' | 'bold' | 'code', v: string } | { t: 'link', v: string, href: string }} Inline */
/**
 * @typedef {{ t: 'p', c: Inline[] } | { t: 'h', level: number, c: Inline[] } | { t: 'ul' | 'ol', items: Inline[][] }
 *   | { t: 'pre', v: string } | { t: 'table', head: Inline[][], rows: Inline[][][] }} Block
 */

/** Only web links become links. @param {string} text @returns {Inline[]} */
export function inline(text) {
  /** @type {Inline[]} */
  const out = [];
  const pattern = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s)<>\]]+[^\s)<>\].,;:!?])/g;
  let at = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index > at) out.push({ t: 'text', v: text.slice(at, m.index) });
    if (m[1]) out.push({ t: 'bold', v: m[1] });
    else if (m[2]) out.push({ t: 'code', v: m[2] });
    else if (m[3]) out.push({ t: 'link', v: m[3], href: m[4] });
    else out.push({ t: 'link', v: m[5], href: m[5] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ t: 'text', v: text.slice(at) });
  return out;
}

const cells = (/** @type {string} */ line) => line.replace(/^\s*\||\|\s*$/g, '').split('|').map((c) => inline(c.trim()));
const BULLET = /^\s*[-*•]\s+/;
const NUMBER = /^\s*\d+[.)]\s+/;

/** @param {string} source @returns {Block[]} */
export function parseMarkdown(source) {
  const lines = source.split(/\r?\n/);
  /** @type {Block[]} */
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (line.trimStart().startsWith('```')) {
      const code = [];
      while (++i < lines.length && !lines[i].trimStart().startsWith('```')) code.push(lines[i]);
      blocks.push({ t: 'pre', v: code.join('\n') });
    } else if (/^#{1,4}\s/.test(line)) {
      blocks.push({ t: 'h', level: line.indexOf(' '), c: inline(line.replace(/^#+\s+/, '')) });
    } else if (line.includes('|') && /^[\s|:-]+$/.test(lines[i + 1] ?? '') && lines[i + 1]?.includes('-')) {
      const head = cells(line);
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) rows.push(cells(lines[i]));
      i--;
      blocks.push({ t: 'table', head, rows });
    } else if (BULLET.test(line) || NUMBER.test(line)) {
      const mark = BULLET.test(line) ? BULLET : NUMBER;
      const items = [];
      for (; i < lines.length && mark.test(lines[i]); i++) items.push(inline(lines[i].replace(mark, '')));
      i--;
      blocks.push({ t: mark === BULLET ? 'ul' : 'ol', items });
    } else {
      const text = [line.trim()];
      while (i + 1 < lines.length && lines[i + 1].trim() && !/^(#{1,4}\s|\s*```)/.test(lines[i + 1]) && !BULLET.test(lines[i + 1]) && !NUMBER.test(lines[i + 1]) && !lines[i + 1].trimStart().startsWith('|')) text.push(lines[++i].trim());
      blocks.push({ t: 'p', c: inline(text.join(' ')) });
    }
  }
  return blocks;
}

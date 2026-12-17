// Reader mode: the page's article (as markdown, from page-script.js) turned back into plain, safe HTML.
// Everything is escaped first; the only tags are the ones built here, and links must be http(s).

/** @param {string} text */
const escape = (text) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

/** Bold, italic, code and links inside one line of escaped text. @param {string} raw */
function inline(raw) {
  /** @type {string[]} */
  const codes = [];
  let s = escape(raw).replace(/`([^`]+)`/g, (_m, c) => `\u0000${codes.push(c) - 1}\u0000`);
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  /** @type {string[]} */
  const hrefs = [];
  // Link targets become placeholders too, so emphasis rules never touch a URL.
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g, (_m, text, href) => {
    const url = href.replace(/&amp;/g, '&');
    return /^https?:\/\//i.test(url) ? `\u0001${hrefs.push(url) - 1}\u0001${text}\u0002` : text;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>').replace(/(^|\W)_([^_\s][^_]*)_(?=\W|$)/g, '$1<em>$2</em>');
  s = s.replace(/\u0001(\d+)\u0001/g, (_m, i) => `<a href="${escape(hrefs[Number(i)])}">`).replace(/\u0002/g, '</a>');
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i) => `<code>${codes[Number(i)]}</code>`);
}

/**
 * Markdown (the subset turndown writes) to HTML.
 * @param {string} markdown
 */
export function markdownToHtml(markdown) {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  /** @type {string[]} */
  const out = [];
  /** @type {string[]} */
  let para = [];
  /** @type {'ul' | 'ol' | ''} */
  let list = '';
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };
  const endList = () => {
    if (list) out.push(`</${list}>`);
    list = '';
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^```/.exec(line);
    if (fence) {
      flush();
      endList();
      const code = [];
      while (++i < lines.length && !/^```/.test(lines[i])) code.push(lines[i]);
      out.push(`<pre><code>${escape(code.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+\.\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      endList();
      const level = Math.min(heading[1].length + 1, 6);
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (bullet || numbered) {
      flush();
      const kind = bullet ? 'ul' : 'ol';
      if (list !== kind) {
        endList();
        out.push(`<${kind}>`);
        list = kind;
      }
      out.push(`<li>${inline((bullet ?? numbered)?.[1] ?? '')}</li>`);
    } else if (/^>\s?/.test(line)) {
      flush();
      endList();
      out.push(`<blockquote>${inline(line.replace(/^>\s?/, ''))}</blockquote>`);
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      endList();
      out.push('<hr>');
    } else if (!line.trim()) {
      flush();
      endList();
    } else {
      endList();
      para.push(line.trim());
    }
  }
  flush();
  endList();
  return out.join('\n');
}

/** Rough reading time. @param {string} markdown */
export const readingMinutes = (markdown) => Math.max(1, Math.round(markdown.split(/\s+/).filter(Boolean).length / 230));

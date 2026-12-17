// Draws parsed Markdown (shared/markdown.js) as elements. Text always goes in as text.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from preload.cjs.
import { parseMarkdown } from '../shared/markdown.js';
import { call, h } from './dom.js';

const inline = (parts) => parts.map((p) => {
  if (p.t === 'bold') return h('strong', {}, p.v);
  if (p.t === 'code') return h('code', {}, p.v);
  if (p.t === 'link') return h('button', { class: 'mdlink', title: p.href, onclick: () => call('open-url', p.href).catch(() => {}) }, p.v);
  return p.v;
});

export function markdown(source) {
  return parseMarkdown(source).map((b) => {
    if (b.t === 'pre') return h('pre', {}, b.v);
    if (b.t === 'h') return h('h4', {}, ...inline(b.c));
    if (b.t === 'ul' || b.t === 'ol') return h(b.t, {}, ...b.items.map((item) => h('li', {}, ...inline(item))));
    if (b.t === 'table') {
      return h('div', { class: 'mdtable' }, h('table', {},
        h('tr', {}, ...b.head.map((c) => h('th', {}, ...inline(c)))),
        ...b.rows.map((row) => h('tr', {}, ...row.map((c) => h('td', {}, ...inline(c)))))));
    }
    return h('p', {}, ...inline(b.c));
  });
}

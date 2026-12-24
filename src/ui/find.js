// Find in page (Ctrl+F): a bar under the toolbar. Chromium does the searching and highlighting; this shows the count.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from preload.cjs.
import { $, call, h } from './dom.js';

export function initFind() {
  const bar = $('find-bar');
  const input = h('input', { class: 'text', spellcheck: false, placeholder: 'Find in page', 'aria-label': 'Find in page' });
  const count = h('span', { class: 'count' });
  const step = (forward) => input.value && call('find:query', input.value, forward, true);
  const close = () => {
    bar.hidden = true;
    count.textContent = '';
    call('find:stop');
  };
  bar.replaceChildren(input, count,
    h('button', { class: 'icon', icon: 'up', title: 'Previous (Shift+Enter)', onclick: () => step(false) }),
    h('button', { class: 'icon', icon: 'down', title: 'Next (Enter)', onclick: () => step(true) }),
    h('button', { class: 'icon', icon: 'x', title: 'Close (Esc)', onclick: close }));
  input.addEventListener('input', () => {
    if (!input.value) count.textContent = '';
    call('find:query', input.value, true, false);
  });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return; // the keys belong to the input method
    if (e.key === 'Enter') {
      e.preventDefault();
      step(!e.shiftKey);
    } else if (e.key === 'Escape') close();
  });
  window.keiroid.on('find-open', () => {
    bar.hidden = false;
    input.focus();
    input.select();
    if (input.value) call('find:query', input.value, true, false);
  });
  window.keiroid.on('find-result', ({ active, total }) => {
    count.textContent = input.value ? `${total ? active : 0}/${total}` : '';
    count.classList.toggle('none', input.value !== '' && total === 0);
  });
  return { close, get open() { return !bar.hidden; } };
}

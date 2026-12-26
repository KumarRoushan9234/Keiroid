// The small window's bar (main/small-window.js): what the agent needs in the page below it.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from ui-preload.cjs.
import { $, call, h } from './dom.js';
import { drawHandoff } from './waiting.js';

window.keiroid.on('small', (request, vars, scheme) => {
  for (const [key, value] of Object.entries(vars)) document.documentElement.style.setProperty(`--${key}`, value);
  document.documentElement.style.colorScheme = scheme;
  $('agent-bar').hidden = false;
  if (request.link) return drawLink(request);
  drawHandoff($('agent-bar'), request, { here: true });
});

/** A link from another app: where it is, and a way to keep it. @param {{ title: string, display: string, space: string }} page */
function drawLink({ title, display, space }) {
  $('agent-bar').classList.remove('handoff');
  document.title = title;
  $('agent-bar').replaceChildren(h('div', { class: 'page' }, h('b', {}, title), h('span', { class: 'muted' }, display)),
    h('button', { class: 'btn primary', onclick: () => call('little:keep') }, space ? `Open in ${space}` : 'Open as tab'));
}

// The small window's bar (main/small-window.js): what the agent needs in the page below it.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from ui-preload.cjs.
import { $ } from './dom.js';
import { drawHandoff } from './waiting.js';

window.keiroid.on('small', (request, vars, scheme) => {
  for (const [key, value] of Object.entries(vars)) document.documentElement.style.setProperty(`--${key}`, value);
  document.documentElement.style.colorScheme = scheme;
  $('agent-bar').hidden = false;
  drawHandoff($('agent-bar'), request, { here: true });
});

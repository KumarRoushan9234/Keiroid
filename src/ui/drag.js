// Divider drags (split view, DevTools), in the overlay view: while main says a drag is on, a cover over the whole window
// reports the pointer so the drag keeps going over either page, and the button going up ends it.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from ui-preload.cjs.
import { call } from './dom.js';

const cover = document.createElement('div');
cover.id = 'drag-cover';
cover.hidden = true;
document.body.append(cover);

let frame = 0;
let lastX = 0;
let lastY = 0;
const move = (e) => {
  lastX = e.clientX;
  lastY = e.clientY;
  if (frame) return;
  frame = requestAnimationFrame(() => { frame = 0; call('divider:move', lastX, lastY); });
};
const end = () => call('divider:drag', null);

cover.addEventListener('mousemove', move);
cover.addEventListener('mouseup', end);
window.addEventListener('blur', () => { if (!cover.hidden) end(); });
window.keiroid.on('split-drag', (on) => {
  cover.hidden = !on;
  cover.style.cursor = on === 'y' ? 'row-resize' : 'col-resize';
  document.body.classList.toggle('dragging', Boolean(on));
});

// How wide the side panels may be. Shared by main (dragging, settings) and the UI.

/** Dragged between these widths (px); `share` of the window caps them further when it is small. */
export const PANEL = Object.freeze({ min: 280, normal: 340, max: 720, share: 0.7 });

/** @param {number} width @param {number} [window] the window's width */
export const clampPanel = (width, window = Infinity) => Math.round(Math.max(PANEL.min, Math.min(PANEL.max, window * PANEL.share, width)));

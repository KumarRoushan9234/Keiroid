// Jellyfish made of letters, drifting up behind the hero. A grid of characters on a canvas; the colour is the page's accent.
// Stops when the hero is off screen or the tab is hidden, and draws one still frame when motion is reduced.
const canvas = document.getElementById('jelly');
if (canvas instanceof HTMLCanvasElement) start(canvas);

/** @param {HTMLCanvasElement} canvas */
function start(canvas) {
  const context = canvas.getContext('2d');
  if (!context) return;
  const ctx = context;
  const RAMP = ' .:-=+*#%@';
  const CELL_H = 15;
  const CELL_W = 9;
  const FRAME_MS = 1000 / 30;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const fish = [
    { x: 0.09, size: 13, speed: 0.8, phase: 0, y: 0.75 },
    { x: 0.91, size: 15, speed: 0.55, phase: 2, y: 0.45 },
    { x: 0.2, size: 6, speed: 1.1, phase: 4, y: 0.15 },
    { x: 0.8, size: 7, speed: 1, phase: 3, y: 1 },
  ];
  let cols = 0;
  let rows = 0;
  let onScreen = true;
  let timer = 0;
  let last = 0;
  let color = '#ff7a3d';
  let scale = 1;

  function resize() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const box = canvas.getBoundingClientRect();
    canvas.width = Math.round(box.width * ratio);
    canvas.height = Math.round(box.height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.font = `${CELL_H - 1}px "JetBrains Mono", ui-monospace, Consolas, Menlo, monospace`;
    ctx.textBaseline = 'top';
    cols = Math.ceil(box.width / CELL_W);
    rows = Math.ceil(box.height / CELL_H);
    scale = Math.min(1, cols / 170);
    color = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || color;
  }

  /** @param {string} glyph @param {number} col @param {number} row @param {number} strength 0 to 1 */
  function put(glyph, col, row, strength) {
    if (col < 0 || row < 0 || col >= cols || row >= rows || glyph === ' ') return;
    ctx.globalAlpha = Math.min(0.5, strength * 0.5);
    ctx.fillText(glyph, col * CELL_W, row * CELL_H);
  }

  /** @param {typeof fish[number]} jelly @param {number} t seconds */
  function draw(jelly, t) {
    const size = jelly.size * scale;
    const pulse = 0.5 + 0.5 * Math.sin(t * 1.6 + jelly.phase);
    const cx = jelly.x * cols + Math.sin(t * 0.4 + jelly.phase) * 3;
    const cy = jelly.y * (rows + size * 4) - size * 4;
    const width = size * (1.1 + 0.18 * pulse);
    const height = size * (0.62 - 0.12 * pulse);
    for (let dy = -Math.ceil(height); dy <= 1; dy++) {
      for (let dx = -Math.ceil(width); dx <= Math.ceil(width); dx++) {
        const nx = dx / width;
        const ny = dy / height;
        const edge = Math.hypot(nx, ny);
        if (edge > 1 || ny > 0.2) continue;
        const level = edge > 0.82 ? 9 : edge > 0.6 ? 6 : edge > 0.35 ? 3 : 1;
        put(RAMP[level], Math.round(cx + dx), Math.round(cy + dy), 0.4 + edge * 0.6);
      }
    }
    const arms = Math.max(3, Math.round(size * 0.9));
    const length = Math.round(size * 2.6);
    for (let k = 0; k < arms; k++) {
      const spread = (k / (arms - 1) - 0.5) * width * 1.7;
      for (let j = 1; j <= length; j++) {
        const sway = Math.sin(t * 1.3 + j * 0.42 + k * 1.7 + jelly.phase) * (0.6 + (j / length) * 1.8);
        const fade = 1 - j / length;
        put(j % 3 === 0 ? ':' : j % 2 ? '|' : '.', Math.round(cx + spread + sway), Math.round(cy + 2 + j), fade * 0.8);
      }
    }
  }

  /** @param {number} seconds */
  function frame(seconds) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = color;
    for (const jelly of fish) {
      jelly.y = (jelly.y - 0.0006 * jelly.speed) % 1;
      if (jelly.y < 0) jelly.y += 1;
      draw(jelly, seconds);
    }
    ctx.globalAlpha = 1;
  }

  /** @param {number} now */
  function tick(now) {
    timer = 0;
    if (!onScreen || document.hidden) return;
    if (now - last >= FRAME_MS) { last = now; frame(now / 1000); }
    timer = requestAnimationFrame(tick);
  }

  function run() {
    cancelAnimationFrame(timer);
    timer = 0;
    resize();
    if (motion.matches) frame(3);
    else if (onScreen && !document.hidden) timer = requestAnimationFrame(tick);
  }

  new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; if (onScreen && !timer && !motion.matches) timer = requestAnimationFrame(tick); }).observe(canvas);
  new ResizeObserver(run).observe(canvas);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !timer && !motion.matches) timer = requestAnimationFrame(tick); });
  motion.addEventListener('change', run);
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', run);
  run();
}

// @ts-nocheck: canvas drawing code, checked live (shots, the bg frame test); the option parsing it trusts is fromQuery().
// Live new tab backgrounds drawn on a canvas: a scene gives a brightness per cell, an effect turns it into marks.
// Runs in two places: the sandboxed keiroid://bg frame behind the new tab (served as one classic script, so this file
// must stay import-free with top-level `export` only) and the Settings previews (imported as a module).
// No network, no storage: it only draws.

/** @typedef {'mark' | 'pixel' | 'overlay'} EffectKind */
/**
 * @typedef {object} BgOptions
 * @property {string} scene    jellyfish | butterfly | rings | gradient
 * @property {string} effect   One of EFFECT_IDS.
 * @property {string[]} palette  Five #rrggbb stops, darkest scene value first.
 * @property {number} cell     Cell size in CSS px.
 * @property {number} speed    0 (still) to 2.
 * @property {boolean} mouse   Follow the pointer.
 * @property {boolean} hud     Corner readouts.
 * @property {boolean} still   Draw one frame and stop (previews, reduced motion).
 */

/** Effects: id, label, kind and default cell. Mark effects draw a sprite per cell; pixel effects recolour cells; overlays texture a smooth gradient. */
export const EFFECTS = [
  ['ascii', 'ASCII', 'mark', 12], ['glyph', 'Glyphs', 'mark', 12], ['blocks', 'Blocks', 'mark', 12], ['digits', 'Digits', 'mark', 16],
  ['braille', 'Braille', 'mark', 10], ['halftone', 'Halftone', 'mark', 14], ['ring', 'Ring halftone', 'mark', 13],
  ['diamond', 'Diamond dots', 'mark', 13], ['triangle', 'Triangle dots', 'mark', 18], ['hex', 'Hex dots', 'mark', 13],
  ['led', 'LED matrix', 'mark', 13], ['hatch', 'Hatching', 'mark', 11], ['engraving', 'Engraving', 'mark', 9],
  ['flow', 'Flow lines', 'mark', 12], ['wave', 'Wave lines', 'mark', 14], ['contour', 'Contour bands', 'pixel', 6],
  ['bayer', 'Bayer dither', 'pixel', 5], ['pixel', 'Pixel dither', 'pixel', 10], ['crt', 'CRT scanlines', 'overlay', 18],
  ['grain', 'Film grain', 'overlay', 8], ['mezzotint', 'Mezzotint', 'overlay', 8], ['fluted', 'Fluted glass', 'overlay', 14],
].map(([id, name, kind, cell]) => ({ id: String(id), name: String(name), kind: /** @type {EffectKind} */ (kind), cell: Number(cell) }));
export const EFFECT_IDS = EFFECTS.map((e) => e.id);
export const SCENES = ['jellyfish', 'butterfly', 'rings', 'gradient'];

const RAMPS = { ascii: ' .:-=+*#%@', glyph: ' ·∙•○◎●◉', blocks: ' ░▒▓█', digits: '0123456789' };
const SHAPES = 8;
const COLORS = 16;
const HEX = /^#[0-9a-f]{6}$/i;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Options from the keiroid://bg query string, every value checked. @param {string} search @returns {BgOptions} */
export function fromQuery(search) {
  const q = new URLSearchParams(search);
  const palette = (q.get('pal') ?? '').split('-').map((c) => `#${c}`).filter((c) => HEX.test(c));
  const effect = EFFECT_IDS.includes(q.get('fx') ?? '') ? String(q.get('fx')) : 'ascii';
  return {
    scene: SCENES.includes(q.get('scene') ?? '') ? String(q.get('scene')) : 'jellyfish',
    effect,
    palette: palette.length === 5 ? palette : ['#03050c', '#0a3346', '#19a7bd', '#a8f0f4', '#f06be0'],
    cell: clamp(Number(q.get('cell')) || EFFECTS[EFFECT_IDS.indexOf(effect)].cell, 4, 32),
    speed: clamp(Number(q.get('speed') ?? 1) || 0, 0, 2),
    mouse: q.get('mouse') !== '0',
    hud: q.get('hud') === '1',
    still: q.get('still') === '1',
  };
}

// ---------- colour ----------
/** 256-entry RGB ramp through the five stops. @param {string[]} palette */
function ramp(palette) {
  const stops = palette.map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const p = (i / 255) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(p));
    const f = p - k;
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = stops[k][c] + (stops[k + 1][c] - stops[k][c]) * f;
  }
  return lut;
}
const css = (lut, v, a = 1) => { const i = Math.round(clamp(v, 0, 1) * 255) * 3; return `rgba(${lut[i]},${lut[i + 1]},${lut[i + 2]},${a})`; };

// ---------- noise ----------
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x, y) => noise(x, y) * 0.55 + noise(x * 2.1 + 5.2, y * 2.1 + 1.3) * 0.3 + noise(x * 4.3 + 9.1, y * 4.3 + 7.7) * 0.15;

// ---------- scenes: fill out[cols*rows] with 0..1 (and shape[] with mark size for gradients) ----------
/**
 * @typedef {object} Frame
 * @property {number} cols @property {number} rows @property {number} cell @property {number} w @property {number} h
 * @property {number} t  Seconds of scene time. @property {number} mx @property {number} my  Pointer, 0..1, eased.
 * @property {Float32Array} out @property {Float32Array} shape
 */

/** A medusa: a pulsing bell with radial ribs and a bright rim, four frilled oral arms and trailing tentacles. @param {Frame} f */
function jellyfish(f) {
  const { cols, rows, cell, w, h, t, out } = f;
  out.fill(0);
  const phase = t * Math.PI; // 0.5 Hz pulse
  const pulse = 0.5 + 0.5 * Math.sin(phase);
  const R = Math.min(w, h) * (h < 400 ? 0.3 : w > 1100 ? 0.2 : 0.17);
  const homeX = w > 1100 ? w * 0.72 : w * 0.5;
  const cx = homeX + (f.mx - 0.5) * w * 0.12 + Math.sin(t * 0.13) * R * 0.25;
  const cy = h * (h < 400 ? 0.3 : 0.36) + (f.my - 0.5) * h * 0.08 + Math.sin(t * 0.21) * R * 0.18 - pulse * R * 0.05;
  const rx = R * (1.05 - 0.12 * pulse), ry = R * (0.78 + 0.1 * pulse);
  const tentacles = 11;
  const baseY = cy + ry * 0.12;
  // Per row: each tentacle's x, so the cell loop stays cheap.
  const tx = new Float32Array(tentacles), tw = new Float32Array(tentacles), ti = new Float32Array(tentacles);
  for (let r = 0; r < rows; r++) {
    const y = (r + 0.5) * cell;
    const row = r * cols;
    const dy = (y - cy) / ry;
    let active = 0;
    if (y > baseY) {
      for (let i = 0; i < tentacles; i++) {
        const len = R * (1.9 + 1.6 * hash(i, 3));
        const s = (y - baseY) / len;
        if (s > 1) continue;
        const u = -1 + (2 * (i + 0.5)) / tentacles;
        const x0 = cx + u * rx * (0.94 - 0.08 * pulse);
        tx[active] = x0 + Math.sin(s * 5 - phase * 0.9 + i * 1.7) * R * 0.42 * s ** 1.1 + Math.sin(t * 0.4 + i) * s * R * 0.16;
        tw[active] = cell * 0.32 + (1 - s) * cell * 0.3;
        ti[active] = (1 - s) ** 0.7 * 0.66;
        active++;
      }
    }
    for (let c = 0; c < cols; c++) {
      const x = (c + 0.5) * cell;
      const dx = (x - cx) / rx;
      let v = 0;
      const r2 = Math.sqrt(dx * dx + dy * dy);
      // Bell: the upper half-ellipse, a scalloped skirt below the rim.
      const skirt = 0.16 + 0.05 * Math.cos(dx * Math.PI * 7 + phase * 0.5);
      if (r2 < 1 && dy < skirt) {
        const ang = Math.atan2(dy, dx);
        v = 0.28 + 0.42 * smooth(0.7, 1, r2) + 0.14 * (0.5 + 0.5 * Math.cos(ang * 18)) * r2;
        if (dy > skirt - 0.06) v = Math.max(v, 0.74);
        // Gonads: four bright loops inside the bell, the top of the palette.
        const g = Math.exp(-(((r2 - 0.42) / 0.09) ** 2)) * (0.5 + 0.5 * Math.cos(ang * 4 + 1.2)) * (dy < 0 ? 1 : 0.4);
        if (g > 0.35) v = Math.max(v, 0.82 + 0.18 * g);
      } else if (dy < skirt + 0.1) {
        v = 0.35 * Math.exp(-(((r2 - 1) / 0.08) ** 2));
      }
      // Oral arms: four frilled ribbons under the bell.
      if (dy > 0.05) {
        const s = (y - baseY) / (R * 1.6);
        if (s > 0 && s < 1) {
          for (let k = 0; k < 4; k++) {
            const ax = cx + (k - 1.5) * rx * 0.16 + Math.sin(s * 4 - phase * 0.7 + k * 2.1) * R * 0.14 * s;
            const width = R * (0.08 + 0.05 * Math.sin(s * 26 - phase * 2 + k)) * (1 - s * 0.6);
            const d = (x - ax) / Math.max(width, cell * 0.5);
            v = Math.max(v, Math.exp(-d * d) * (1 - s) * (0.5 + 0.22 * Math.sin(s * 30 + k - phase * 1.5)));
          }
        }
      }
      for (let i = 0; i < active; i++) {
        const d = (x - tx[i]) / tw[i];
        if (d > -2.5 && d < 2.5) v = Math.max(v, Math.exp(-d * d) * ti[i]);
      }
      out[row + c] = v;
    }
  }
  // Marine snow drifting up.
  for (let i = 0; i < 70; i++) {
    const px = ((hash(i, 1) * w + Math.sin(t * 0.3 + i) * 12) % w + w) % w;
    const py = (((hash(i, 2) * h - t * (6 + hash(i, 4) * 14)) % h) + h) % h;
    const k = Math.floor(py / cell) * cols + Math.floor(px / cell);
    if (k >= 0 && k < out.length) out[k] = Math.max(out[k], 0.2 + 0.35 * hash(i, 5));
  }
  f.hudLines = [`PULSE 0.50 Hz`, `BELL Ø ${(rx / 10).toFixed(1)} cm`];
}

/** A halftone butterfly on the classic butterfly curve, wings flapping, drifting on a slow figure eight. @param {Frame} f */
function butterfly(f) {
  const { cols, rows, cell, w, h, t, out } = f;
  const S = Math.min(w, h) * (h < 400 ? 0.1 : 0.062);
  const flap = 0.3 + 0.7 * Math.abs(Math.cos(t * 2.2));
  const cx = (w > 1100 ? w * 0.76 : w * 0.5) + Math.sin(t * 0.23) * w * 0.08 + (f.mx - 0.5) * w * 0.1;
  const cy = h * 0.45 + Math.sin(t * 0.46) * h * 0.08 + (f.my - 0.5) * h * 0.08;
  for (let r = 0; r < rows; r++) {
    const py = -((r + 0.5) * cell - cy) / S;
    for (let c = 0; c < cols; c++) {
      const ux = ((c + 0.5) * cell - cx) / S;
      const px = ux / flap;
      const rad = Math.sqrt(px * px + py * py);
      const th = Math.atan2(px, py);
      const edge = Math.exp(Math.cos(th)) - 2 * Math.cos(4 * th) - Math.sin(th / 12) ** 5;
      let v = 0;
      if (edge > 0 && rad < edge) {
        const k = rad / edge;
        v = 0.3 + 0.5 * k ** 2 + 0.12 * Math.cos(th * 16) * k + 0.15 * Math.exp(-(((k - 0.55) / 0.08) ** 2));
        v *= 0.75 + 0.25 * flap;
      } else if (edge > 0) v = 0.3 * Math.exp(-(((rad - edge) / 0.25) ** 2));
      if (Math.abs(ux) < 0.14 && py > -1.6 && py < 1.2) v = Math.max(v, 0.9);
      out[r * cols + c] = clamp(v, 0, 1);
    }
  }
  f.hudLines = [`WINGBEAT ${(2.2 / Math.PI).toFixed(2)} Hz`, `SPAN ${(flap * S * 0.9).toFixed(1)} mm`];
}

/** Glass rings falling on a diagonal, each turning in 3D, lit from the top left. @param {Frame} f */
function rings(f) {
  const { cols, rows, cell, w, h, t, out } = f;
  out.fill(0);
  const n = 9;
  for (let k = 0; k < n; k++) {
    const p = (t * 0.035 + k / n + hash(k, 9) * 0.05) % 1;
    const spread = (hash(k, 7) - 0.5) * 1.1;
    const cx = w * (-0.15 + 1.3 * p) + spread * w * 0.55;
    const cy = h * (-0.25 + 1.5 * p) - spread * h * 0.45;
    const R = Math.min(w, h) * (0.07 + 0.09 * hash(k, 8));
    const tilt = t * (0.35 + hash(k, 6) * 0.4) + k;
    const b = Math.max(R * Math.abs(Math.cos(tilt)), cell * 0.6);
    const psi = k * 0.7 + t * 0.15;
    const cs = Math.cos(psi), sn = Math.sin(psi);
    const width = cell * 0.9 + R * 0.04;
    const pad = R + width * 2;
    const c0 = Math.max(0, Math.floor((cx - pad) / cell)), c1 = Math.min(cols - 1, Math.ceil((cx + pad) / cell));
    const r0 = Math.max(0, Math.floor((cy - pad) / cell)), r1 = Math.min(rows - 1, Math.ceil((cy + pad) / cell));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const dx = (c + 0.5) * cell - cx, dy = (r + 0.5) * cell - cy;
        const u = dx * cs + dy * sn, v = -dx * sn + dy * cs;
        const e = Math.sqrt((u / R) ** 2 + (v / b) ** 2);
        const dist = Math.abs(e - 1) * Math.min(R, b * 1.5);
        const i = Math.exp(-((dist / width) ** 2)) * (0.5 + 0.45 * Math.cos(Math.atan2(v, u) - 0.8 + tilt * 0.3));
        const at = r * cols + c;
        if (i > out[at]) out[at] = i;
      }
    }
  }
  f.hudLines = [`RINGS ${n}`, `FALL ${(0.035 * 100).toFixed(1)} %/s`];
}

/** The textured gradients: top to bottom through the palette, warped by slow noise. Computed on a coarse grid. @param {Frame} f */
function gradient(f) {
  const { cols, rows, cell, w, h, t, out, shape } = f;
  const step = Math.max(1, Math.round(24 / cell));
  const gc = Math.ceil(cols / step) + 1, gr = Math.ceil(rows / step) + 1;
  const grid = new Float32Array(gc * gr), sh = new Float32Array(gc * gr);
  const aspect = w / Math.max(h, 1);
  for (let j = 0; j < gr; j++) {
    for (let i = 0; i < gc; i++) {
      const nx = (i * step * cell) / w, ny = (j * step * cell) / h;
      const warp = fbm(nx * 1.4 * aspect + t * 0.015, ny * 1.4 + t * 0.01) - 0.5;
      const dm = Math.hypot((nx - f.mx) * aspect, ny - f.my);
      grid[j * gc + i] = clamp(ny * 0.92 + 0.04 + warp * 0.28 + nx * 0.06 + 0.05 * Math.exp(-dm * dm * 18), 0, 1);
      sh[j * gc + i] = noise(nx * 6 * aspect + t * 0.05, ny * 6);
    }
  }
  for (let r = 0; r < rows; r++) {
    const gy = r / step, j = Math.min(gr - 2, Math.floor(gy)), fy = gy - j;
    for (let c = 0; c < cols; c++) {
      const gx = c / step, i = Math.min(gc - 2, Math.floor(gx)), fx = gx - i;
      const a = j * gc + i;
      const lerp = (g) => (g[a] * (1 - fx) + g[a + 1] * fx) * (1 - fy) + (g[a + gc] * (1 - fx) + g[a + gc + 1] * fx) * fy;
      out[r * cols + c] = lerp(grid);
      shape[r * cols + c] = 0.3 + 0.3 * out[r * cols + c] + 0.35 * lerp(sh);
    }
  }
  f.hudLines = [];
}

const SCENE_FNS = { jellyfish, butterfly, rings, gradient };

// ---------- marks ----------
/** Draw one mark of size `s` (0..1) into a cell of `size` px at the origin. */
function mark(ctx, effect, s, size, color) {
  const m = size / 2;
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  const dot = (x, y, r) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); };
  const poly = (sides, r, rot) => {
    ctx.beginPath();
    for (let i = 0; i < sides; i++) {
      const a = rot + (i * Math.PI * 2) / sides;
      ctx[i ? 'lineTo' : 'moveTo'](m + Math.cos(a) * r, m + Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
  };
  if (RAMPS[effect]) {
    const chars = RAMPS[effect];
    const ch = effect === 'digits' ? chars[Math.min(9, Math.floor(s * 10))] : chars[Math.max(1, Math.round(s * (chars.length - 1)))];
    if (effect === 'digits') ctx.globalAlpha = 0.35 + 0.65 * s;
    ctx.font = `500 ${Math.round(size * (effect === 'blocks' ? 1.05 : 0.92))}px ui-monospace, "Cascadia Mono", Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ch, m, m + size * 0.04);
    ctx.globalAlpha = 1;
    return;
  }
  switch (effect) {
    case 'braille': {
      const order = [0, 7, 3, 4, 1, 6, 2, 5];
      const n = Math.round(s * 8);
      for (let i = 0; i < n; i++) dot(size * (0.32 + 0.36 * (order[i] % 2)), size * (0.17 + 0.22 * Math.floor(order[i] / 2)), size * 0.08);
      return;
    }
    case 'halftone': return dot(m, m, m * 0.98 * Math.sqrt(s));
    case 'ring':
      ctx.lineWidth = size * (0.05 + 0.22 * s);
      ctx.beginPath(); ctx.arc(m, m, size * 0.3, 0, Math.PI * 2); ctx.stroke();
      return;
    case 'diamond': return poly(4, m * Math.sqrt(s), 0);
    case 'triangle': return poly(3, m * 1.05 * Math.sqrt(s), -Math.PI / 2);
    case 'hex': return poly(6, m * Math.sqrt(s), Math.PI / 6);
    case 'led': {
      ctx.globalAlpha = 0.2 + 0.8 * s;
      ctx.shadowColor = color; ctx.shadowBlur = size * 0.3 * s;
      const r = size * 0.32;
      ctx.beginPath(); ctx.roundRect(m - r, m - r, r * 2, r * 2, r * 0.4); ctx.fill();
      ctx.shadowBlur = 0; ctx.globalAlpha = 1;
      return;
    }
    case 'hatch': {
      ctx.lineWidth = size * 0.09;
      const lines = 1 + Math.floor(s * 2.99);
      ctx.beginPath();
      for (let i = 0; i < lines; i++) {
        const o = ((i + 0.5) / lines - 0.5) * size;
        ctx.moveTo(o - m, size); ctx.lineTo(o + size + m, 0);
      }
      if (s > 0.8) { ctx.moveTo(0, 0); ctx.lineTo(size, size); }
      ctx.stroke();
      return;
    }
    case 'engraving': {
      const th = size * (0.08 + 0.42 * s);
      ctx.fillRect(0, m - th / 2, size, th);
      return;
    }
    case 'flow': {
      const a = s * Math.PI;
      ctx.lineWidth = size * 0.1; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(m - Math.cos(a) * m * 0.9, m - Math.sin(a) * m * 0.9); ctx.lineTo(m + Math.cos(a) * m * 0.9, m + Math.sin(a) * m * 0.9); ctx.stroke();
      return;
    }
    case 'wave': {
      ctx.lineWidth = size * (0.06 + 0.1 * s);
      ctx.beginPath();
      for (let i = 0; i <= 12; i++) {
        const x = (i / 12) * size;
        ctx[i ? 'lineTo' : 'moveTo'](x, m + Math.sin((i / 12) * Math.PI * 2) * size * 0.25 * (0.4 + s));
      }
      ctx.stroke();
      return;
    }
  }
}

// ---------- overlays (tiling patterns) ----------
function overlayTile(effect, cell, dpr) {
  const size = effect === 'grain' || effect === 'mezzotint' ? 256 : Math.max(3, Math.round(cell * dpr));
  const tile = new OffscreenCanvas(size, size);
  const c = tile.getContext('2d');
  if (!c) return tile;
  if (effect === 'crt') {
    const third = size / 3;
    ['rgba(255,60,60,.16)', 'rgba(60,255,90,.14)', 'rgba(70,110,255,.16)'].forEach((col, i) => { c.fillStyle = col; c.fillRect(i * third, 0, third - dpr * 0.5, size); });
    c.fillStyle = 'rgba(0,0,0,.28)';
    for (let y = 0; y < size; y += Math.max(2, Math.round(3 * dpr))) c.fillRect(0, y, size, Math.max(1, dpr));
  } else if (effect === 'grain' || effect === 'mezzotint') {
    const img = c.createImageData(size, size);
    const unit = effect === 'mezzotint' ? Math.max(1, Math.round(1.5 * dpr)) : 1;
    for (let y = 0; y < size; y += unit) {
      for (let x = 0; x < size; x += unit) {
        const n = Math.random();
        const on = effect === 'mezzotint' ? (n < 0.22 ? 0 : n > 0.78 ? 255 : -1) : Math.round(n * 255);
        if (on < 0) continue;
        for (let yy = y; yy < Math.min(size, y + unit); yy++) for (let xx = x; xx < Math.min(size, x + unit); xx++) {
          const i = (yy * size + xx) * 4;
          img.data[i] = img.data[i + 1] = img.data[i + 2] = on;
          img.data[i + 3] = effect === 'mezzotint' ? 120 : 34;
        }
      }
    }
    c.putImageData(img, 0, 0);
  } else if (effect === 'fluted') {
    const g = c.createLinearGradient(0, 0, size, 0);
    g.addColorStop(0, 'rgba(0,0,0,.22)'); g.addColorStop(0.35, 'rgba(255,255,255,.16)'); g.addColorStop(0.55, 'rgba(255,255,255,.05)'); g.addColorStop(1, 'rgba(0,0,0,.26)');
    c.fillStyle = g; c.fillRect(0, 0, size, size);
  }
  return tile;
}

const BAYER8 = (() => {
  const m = [[0, 2], [3, 1]];
  let cur = m;
  for (let n = 2; n < 8; n *= 2) {
    const next = [];
    for (let y = 0; y < n * 2; y++) { next.push([]); for (let x = 0; x < n * 2; x++) next[y].push(4 * cur[y % n][x % n] + m[Math.floor(y / n)][Math.floor(x / n)]); }
    cur = next;
  }
  return cur.flat().map((v) => (v + 0.5) / 64);
})();

/**
 * Start drawing into a canvas that fills its box. Returns a stop function.
 * @param {HTMLCanvasElement} canvas @param {BgOptions} opts
 */
export function start(canvas, opts) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return () => {};
  const info = EFFECTS[EFFECT_IDS.indexOf(opts.effect)] ?? EFFECTS[0];
  const scene = SCENE_FNS[opts.scene] ?? jellyfish;
  const textured = opts.scene === 'gradient';
  const lut = ramp(opts.palette);
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const still = opts.still || reduced || opts.speed === 0;
  const fps = textured ? 12 : 24;
  /** @type {any} */
  let f = null;
  let atlas = /** @type {OffscreenCanvas | null} */ (null);
  let low = /** @type {OffscreenCanvas | null} */ (null);
  let pattern = /** @type {CanvasPattern | null} */ (null);
  let dpr = 1;
  let raf = 0;
  let last = 0;
  let t = 2.2;
  let frame = 0;
  let depth = 380 + Math.random() * 200;
  const mouse = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 };

  function setup() {
    dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const w = canvas.clientWidth || 300, h = canvas.clientHeight || 150;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const cell = opts.cell;
    const cols = Math.ceil(w / cell), rows = Math.ceil(h / cell);
    f = { cols, rows, cell, w, h, t, mx: mouse.x, my: mouse.y, out: new Float32Array(cols * rows), shape: new Float32Array(cols * rows), hudLines: [] };
    low = new OffscreenCanvas(cols, rows);
    pattern = null;
    if (info.kind === 'overlay') pattern = ctx.createPattern(overlayTile(opts.effect, cell, dpr), 'repeat');
    atlas = null;
    if (info.kind === 'mark') {
      const px = Math.ceil(cell * dpr);
      atlas = new OffscreenCanvas(px * COLORS, px * SHAPES);
      const a = atlas.getContext('2d');
      if (a) {
        for (let si = 0; si < SHAPES; si++) {
          for (let ci = 0; ci < COLORS; ci++) {
            const cv = ci / (COLORS - 1);
            const tone = textured ? (cv > 0.84 ? cv - 0.16 : cv + 0.16) : Math.max(0.35, cv);
            a.save();
            a.translate(ci * px, si * px);
            a.beginPath(); a.rect(0, 0, px, px); a.clip();
            mark(a, opts.effect, (si + 1) / SHAPES, px, css(lut, tone, textured ? 0.85 : 1));
            a.restore();
          }
        }
      }
    }
  }

  /** The smooth or recoloured low-res image, scaled up to the canvas. */
  function drawLow(map, smoothing) {
    if (!low || !f) return;
    const lc = low.getContext('2d');
    if (!lc) return;
    const img = lc.createImageData(f.cols, f.rows);
    for (let i = 0; i < f.out.length; i++) {
      const rgb = map(f.out[i], i % f.cols, Math.floor(i / f.cols), i);
      img.data[i * 4] = rgb[0]; img.data[i * 4 + 1] = rgb[1]; img.data[i * 4 + 2] = rgb[2]; img.data[i * 4 + 3] = 255;
    }
    lc.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = smoothing;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(low, 0, 0, f.cols * f.cell, f.rows * f.cell);
  }
  const at = (v) => { const i = Math.round(clamp(v, 0, 1) * 255) * 3; return [lut[i], lut[i + 1], lut[i + 2]]; };

  function draw() {
    if (!f) return;
    f.t = t; f.mx = mouse.x; f.my = mouse.y;
    scene(f);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { cols, rows, cell, out } = f;
    if (info.kind === 'pixel') {
      const stops = 5;
      const bands = 9;
      drawLow((v, x, y, i) => {
        if (opts.effect === 'contour') {
          const band = Math.floor(v * bands);
          const right = x + 1 < cols ? Math.floor(out[i + 1] * bands) : band;
          const down = y + 1 < rows ? Math.floor(out[i + cols] * bands) : band;
          return at(band !== right || band !== down ? band / bands + 0.2 : band / bands);
        }
        const th = opts.effect === 'bayer' ? BAYER8[(y & 7) * 8 + (x & 7)] : [0.125, 0.625, 0.875, 0.375][(y & 1) * 2 + (x & 1)];
        const p = v * (stops - 1);
        const lo = Math.floor(p);
        return at(Math.min(stops - 1, p - lo > th ? lo + 1 : lo) / (stops - 1));
      }, opts.effect === 'contour');
    } else {
      // A smooth base: the gradient itself, or a faint glow under the glyphs.
      drawLow((v) => at(textured ? v : v * 0.32), true);
      if (info.kind === 'overlay' && pattern) {
        ctx.save();
        if (opts.effect === 'grain') ctx.translate(Math.floor(Math.random() * 256), Math.floor(Math.random() * 256));
        ctx.globalCompositeOperation = opts.effect === 'crt' ? 'overlay' : 'soft-light';
        ctx.fillStyle = pattern;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      if (info.kind === 'mark' && atlas) {
        const px = Math.ceil(cell * dpr);
        const stagger = opts.effect === 'halftone' || opts.effect === 'hex';
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        for (let r = 0; r < rows; r++) {
          const off = stagger && r & 1 ? px / 2 : 0;
          for (let c = 0; c < cols; c++) {
            const v = out[r * cols + c];
            const s = textured ? f.shape[r * cols + c] : v;
            const si = Math.round(clamp(s, 0, 1) * SHAPES) - 1;
            if (si < 0) continue;
            const ci = Math.round(clamp(v, 0, 1) * (COLORS - 1));
            ctx.drawImage(atlas, ci * px, si * px, px, px, Math.round(c * cell * dpr + off - (stagger ? px / 4 : 0)), Math.round(r * cell * dpr), px, px);
          }
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    }
    if (opts.hud) hud();
  }

  function hud() {
    if (!f) return;
    const pad = 24;
    ctx.font = '500 11px ui-monospace, "Cascadia Mono", Consolas, monospace';
    ctx.fillStyle = css(lut, 0.9, 0.72);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const name = { jellyfish: 'MEDUSA', butterfly: 'LEPIDOPTERA', rings: 'HALO', gradient: 'FIELD' }[opts.scene] ?? 'FIELD';
    ctx.fillText(`${name} / ${(EFFECTS[EFFECT_IDS.indexOf(opts.effect)]?.name ?? '').toUpperCase()} FIELD`, pad, pad + 8);
    (f.hudLines ?? []).forEach((line, i) => ctx.fillText(line, pad, f.h - pad - (f.hudLines.length - 1 - i) * 16));
    ctx.textAlign = 'right';
    ctx.fillText(`DEPTH ${Math.round(depth)} m`, f.w - pad, f.h - pad - 16);
    ctx.fillText(`#${String(frame % 100).padStart(2, '0')}  ${opts.speed.toFixed(2)}/2.00`, f.w - pad, f.h - pad);
  }

  // A new tab left open shouldn't draw forever: the scene rests after IDLE_MS without the pointer, and moves again with it.
  const IDLE_MS = 20_000;
  let lastActive = performance.now();
  let resting = false;
  function tick(now) {
    if (now - lastActive > IDLE_MS) {
      resting = true;
      raf = 0;
      return;
    }
    raf = requestAnimationFrame(tick);
    if (now - last < 1000 / fps - 2) return;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    t += dt * opts.speed;
    depth += dt * 0.8;
    frame++;
    mouse.x += (mouse.tx - mouse.x) * 0.04;
    mouse.y += (mouse.ty - mouse.y) * 0.04;
    draw();
  }

  const onMove = (/** @type {PointerEvent} */ e) => {
    lastActive = performance.now();
    if (resting) {
      resting = false;
      last = 0;
      raf = requestAnimationFrame(tick);
    }
    if (!opts.mouse || !f) return;
    mouse.tx = clamp(e.clientX / f.w, 0, 1);
    mouse.ty = clamp(e.clientY / f.h, 0, 1);
  };
  const onResize = () => { setup(); draw(); };
  setup();
  draw();
  if (!still) {
    raf = requestAnimationFrame(tick);
    globalThis.addEventListener('pointermove', onMove, { passive: true });
  }
  const observer = new ResizeObserver(onResize);
  observer.observe(canvas);
  return () => {
    cancelAnimationFrame(raf);
    observer.disconnect();
    globalThis.removeEventListener('pointermove', onMove);
  };
}

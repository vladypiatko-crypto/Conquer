// Tiny pixel-art toolkit: a 3x5 bitmap font, Bresenham lines, pixel circles, color math.

const GLYPHS = {
  A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110',
  E: '111100110100111', F: '111100110100100', G: '011100101101011', H: '101101111101101',
  I: '111010010010111', J: '001001001101010', K: '101101110101101', L: '100100100100111',
  M: '101111111101101', N: '110101101101101', O: '010101101101010', P: '110101110100100',
  Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010',
  U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101',
  Y: '101101010010010', Z: '111001010100111',
  0: '111101101101111', 1: '010110010010111', 2: '110001010100111', 3: '110001010001110',
  4: '101101111001001', 5: '111100110001110', 6: '011100110101010', 7: '111001010010010',
  8: '010101010101010', 9: '010101011001110',
  '.': '000000000000010', ':': '000010000010000', '-': '000000111000000', '+': '000010111010000',
  '/': '001001010100100', '!': '010010010000010', '?': '110001010000010', '%': '101001010100101',
  "'": '010010000000000', '(': '001010010010001', ')': '100010010010100', '>': '100010001010100',
  '<': '001010100010001', ' ': '000000000000000', ',': '000000000010100', '#': '101111101111101',
};

const textCache = new Map();

export function textWidth(text, scale = 1) {
  return text.length ? (text.length * 4 - 1) * scale : 0;
}

// Pre-renders text (with a dark outline) to a small canvas and caches it.
export function textSprite(text, color, scale = 1, outline = '#05060d') {
  const key = text + '|' + color + '|' + scale + '|' + outline;
  let c = textCache.get(key);
  if (c) return c;
  const up = String(text).toUpperCase();
  const w = textWidth(up, scale) + 2 * scale;
  const h = 5 * scale + 2 * scale;
  c = document.createElement('canvas');
  c.width = Math.max(1, w);
  c.height = h;
  const ctx = c.getContext('2d');
  const draw = (ox, oy, col) => {
    ctx.fillStyle = col;
    for (let i = 0; i < up.length; i++) {
      const g = GLYPHS[up[i]] || GLYPHS['?'];
      for (let p = 0; p < 15; p++) {
        if (g[p] === '1') ctx.fillRect(ox + (i * 4 + (p % 3)) * scale, oy + Math.floor(p / 3) * scale, scale, scale);
      }
    }
  };
  if (outline) {
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [1, 1]]) draw(scale + dx * scale, scale + dy * scale, outline);
  }
  draw(scale, scale, color);
  if (textCache.size > 600) textCache.clear();
  textCache.set(key, c);
  return c;
}

export function drawText(ctx, text, x, y, color = '#fff', scale = 1, align = 'left') {
  const s = textSprite(text, color, scale);
  let dx = Math.round(x) - scale;
  if (align === 'center') dx = Math.round(x - s.width / 2);
  else if (align === 'right') dx = Math.round(x - s.width) + scale;
  ctx.drawImage(s, dx, Math.round(y) - scale);
}

export function line(ctx, x0, y0, x1, y1, color, dash = 0, phase = 0) {
  x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy, i = 0;
  ctx.fillStyle = color;
  const max = 4000;
  for (let n = 0; n < max; n++) {
    if (!dash || ((i + phase) % (dash * 2)) < dash) ctx.fillRect(x0, y0, 1, 1);
    i++;
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

// Midpoint circle outline.
export function circle(ctx, cx, cy, r, color, dash = 0) {
  cx = Math.round(cx); cy = Math.round(cy); r = Math.round(r);
  if (r <= 0) { ctx.fillStyle = color; ctx.fillRect(cx, cy, 1, 1); return; }
  ctx.fillStyle = color;
  let x = r, y = 0, err = 1 - r, i = 0;
  while (x >= y) {
    if (!dash || (i % (dash * 2)) < dash) {
      ctx.fillRect(cx + x, cy + y, 1, 1); ctx.fillRect(cx + y, cy + x, 1, 1);
      ctx.fillRect(cx - y, cy + x, 1, 1); ctx.fillRect(cx - x, cy + y, 1, 1);
      ctx.fillRect(cx - x, cy - y, 1, 1); ctx.fillRect(cx - y, cy - x, 1, 1);
      ctx.fillRect(cx + y, cy - x, 1, 1); ctx.fillRect(cx + x, cy - y, 1, 1);
    }
    i++;
    y++;
    if (err < 0) err += 2 * y + 1;
    else { x--; err += 2 * (y - x) + 1; }
  }
}

export function fillCircle(ctx, cx, cy, r, color) {
  cx = Math.round(cx); cy = Math.round(cy);
  ctx.fillStyle = color;
  const r2 = r * r;
  for (let y = -Math.floor(r); y <= r; y++) {
    const w = Math.floor(Math.sqrt(Math.max(0, r2 - y * y)));
    ctx.fillRect(cx - w, cy + y, w * 2 + 1, 1);
  }
}

export const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return '#' + c(r) + c(g) + c(b);
}

export function shade(hex, k) {
  const [r, g, b] = hexToRgb(hex);
  if (k < 1) return rgbToHex([r * k, g * k, b * k]);
  const t = k - 1;
  return rgbToHex([r + (255 - r) * t, g + (255 - g) * t, b + (255 - b) * t]);
}

export function mix(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return rgbToHex([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]);
}

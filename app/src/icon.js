'use strict';
// Draws Fruvvo's face in code, so there is no image file to lose: a round,
// cheerful fruit with a leaf on top, shiny eyes, pink cheeks and a small smile.
//
// Modes:
//   "template": the menu bar icon on macOS. Black lines on see-through, which
//               macOS recolors to suit light and dark menu bars.
//   "color":    the tray icon on Windows, and Windows app icons.
//   "tile":     the macOS app icon: the face on a soft rounded square.
//
// Everything is drawn from shapes measured as distances, which gives smooth
// edges at any size without supersampling.

const zlib = require('zlib');

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePNG(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- shapes, as signed distances (negative inside) in a 0..1 box ----------

const circle = (cx, cy, r) => (x, y) => Math.hypot(x - cx, y - cy) - r;
const ellipse = (cx, cy, rx, ry, rot = 0) => {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const u = dx * c + dy * s;
    const v = -dx * s + dy * c;
    return (Math.hypot(u / rx, v / ry) - 1) * Math.min(rx, ry);
  };
};
const ring = (cx, cy, r, half) => (x, y) => Math.abs(Math.hypot(x - cx, y - cy) - r) - half;
// A stroke along part of a circle, from angle a0 to a1 (radians, y pointing down), round ends.
const arc = (cx, cy, r, a0, a1, half) => (x, y) => {
  const ang = Math.atan2(y - cy, x - cx);
  if (ang >= a0 && ang <= a1) return Math.abs(Math.hypot(x - cx, y - cy) - r) - half;
  const e = (a) => Math.hypot(x - (cx + r * Math.cos(a)), y - (cy + r * Math.sin(a)));
  return Math.min(e(a0), e(a1)) - half;
};
// A line with round ends.
const capsule = (x1, y1, x2, y2, half) => (x, y) => {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)) - half;
};
// A leaf: where two circles overlap, turned to point along `rot`.
const leaf = (cx, cy, len, width, rot) => {
  const r = (len * len / 4 + width * width / 4) / width;
  const off = r - width / 2;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const u = dx * c + dy * s;
    const v = -dx * s + dy * c;
    return Math.max(Math.hypot(u, v - off) - r, Math.hypot(u, v + off) - r);
  };
};
const roundRect = (x0, y0, x1, y1, r) => (x, y) => {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const qx = Math.abs(x - cx) - ((x1 - x0) / 2 - r);
  const qy = Math.abs(y - cy) - ((y1 - y0) / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const minus = (a, b) => (x, y) => Math.max(a(x, y), -b(x, y));
const and = (a, b) => (x, y) => Math.max(a(x, y), b(x, y));

// ---------- colors (doola brand) ----------
const YELLOW_TOP = [0xff, 0xe8, 0x7a];
const YELLOW = [0xf9, 0xc8, 0x00];
const YELLOW_DEEP = [0xec, 0xb1, 0x00];
const GREEN = [0x40, 0xe8, 0x6f];
const GREEN_DEEP = [0x1f, 0xb8, 0x4f];
const PINK = [0xff, 0x86, 0xad];
const INK = [0x14, 0x14, 0x13];
const BROWN = [0x6b, 0x4a, 0x1e];
const WHITE = [0xff, 0xff, 0xff];
const TILE_TOP = [0xf3, 0xf7, 0xff];
const TILE_BOTTOM = [0xc9, 0xdc, 0xfd];

// Where the face sits in a 0..1 box, leaving room for the leaf on top.
function frame(mode) {
  if (mode === 'tile') return { cx: 0.5, cy: 0.545, r: 0.29 };
  return { cx: 0.5, cy: 0.59, r: 0.39 };
}

// The face's layers, painted in order. Each layer: shape, color (or a function of
// y for gradients), opacity. `detail` drops tiny bits on small icons.
function faceLayers(mode, size) {
  const f = frame(mode);
  const P = (u, v) => [f.cx + (u - 0.5) * 2 * f.r, f.cy + (v - 0.5) * 2 * f.r]; // face space -> box
  const L = (d) => d * 2 * f.r; // length in face space -> box
  const px = 1 / size;
  const big = size >= 48;
  const mid = size >= 24;
  const layers = [];
  const add = (shape, color, alpha = 1) => layers.push({ shape, color, alpha });

  const [fx, fy] = P(0.5, 0.5);
  const face = circle(fx, fy, f.r);

  // Leaf and stem, behind the top of the face.
  const [sx1, sy1] = P(0.5, 0.06);
  const [sx2, sy2] = P(0.54, -0.1);
  const stemHalf = Math.max(L(0.03), px * 0.75);
  const [lx, ly] = P(0.7, -0.06);
  const leafShape = leaf(lx, ly, L(0.36), L(0.19), -0.5);
  if (mode === 'template') {
    // Line art: outline of the face, eyes, smile, a filled leaf and stem.
    // About 1.5 points wide at any scale (the icon is 18 points tall).
    const line = Math.max(0.042, px * 0.7);
    add(capsule(sx1, sy1, sx2, sy2, Math.max(line * 0.9, stemHalf)), INK);
    add(leafShape, INK);
    add(ring(fx, fy, f.r - line, line), INK);
    const [e1x, ey] = P(0.34, 0.53);
    const [e2x] = P(0.66, 0.53);
    const er = Math.max(0.058, px * 1.1);
    add(circle(e1x, ey, er), INK);
    add(circle(e2x, ey, er), INK);
    const [mx, my] = P(0.5, 0.6);
    add(arc(mx, my, L(0.11), Math.PI * 0.15, Math.PI * 0.85, line * 0.85), INK);
    return layers;
  }

  add(capsule(sx1, sy1, sx2, sy2, stemHalf), BROWN);
  add(leafShape, (x, y) => mix(GREEN, GREEN_DEEP, Math.min(1, Math.max(0, (y - (ly - L(0.12))) / L(0.3)))));
  if (big) {
    const vein = and(capsule(lx - L(0.14) * Math.cos(-0.5), ly - L(0.14) * Math.sin(-0.5),
      lx + L(0.12) * Math.cos(-0.5), ly + L(0.12) * Math.sin(-0.5), L(0.012)), leafShape);
    add(vein, GREEN_DEEP, 0.7);
  }

  // Face: soft top-to-bottom yellow, a darker crescent at the bottom, a shine.
  const top = fy - f.r;
  add(face, (x, y) => mix(YELLOW_TOP, YELLOW, Math.min(1, Math.max(0, (y - top) / (2 * f.r)))));
  if (mid) add(minus(face, circle(fx, fy - L(0.05), f.r)), YELLOW_DEEP, 0.55);
  if (mode === 'color' && !big) add(ring(fx, fy, f.r - Math.max(px * 0.6, L(0.02)), Math.max(px * 0.6, L(0.02))), YELLOW_DEEP, 0.9);
  if (big) {
    const [hx, hy] = P(0.3, 0.26);
    add(ellipse(hx, hy, L(0.11), L(0.06), -0.6), WHITE, 0.55);
  }

  // Cheeks.
  if (mid) {
    const [c1x, cy] = P(0.22, 0.64);
    const [c2x] = P(0.78, 0.64);
    add(ellipse(c1x, cy, L(0.085), L(0.055)), PINK, 0.8);
    add(ellipse(c2x, cy, L(0.085), L(0.055)), PINK, 0.8);
  }

  // Eyes: round and shiny.
  const [e1x, ey] = P(0.34, 0.52);
  const [e2x] = P(0.66, 0.52);
  const er = Math.max(L(0.075), px * 1.1);
  add(circle(e1x, ey, er), INK);
  add(circle(e2x, ey, er), INK);
  if (mid) {
    const hr = L(0.028);
    add(circle(e1x + L(0.024), ey - L(0.028), hr), WHITE);
    add(circle(e2x + L(0.024), ey - L(0.028), hr), WHITE);
  }

  // A small smile.
  const [mx, my] = P(0.5, 0.6);
  add(arc(mx, my, L(0.095), Math.PI * 0.12, Math.PI * 0.88, Math.max(L(0.026), px * 0.7)), INK);
  return layers;
}

function mix(a, b, t) { return a.map((c, i) => c + (b[i] - c) * t); }

function tileLayers() {
  const inset = 0.098; // macOS icon grid: 824 of 1024
  const shape = roundRect(inset, inset, 1 - inset, 1 - inset, 0.185);
  const shadow = ellipse(0.5, 0.86, 0.22, 0.035);
  return [
    { shape, color: (x, y) => mix(TILE_TOP, TILE_BOTTOM, Math.min(1, Math.max(0, (y - inset) / (1 - 2 * inset)))), alpha: 1 },
    { shape: shadow, color: [0x6b, 0x86, 0xc4], alpha: 0.28, soft: 0.03 },
  ];
}

// Paints the layers into an RGBA buffer, with each edge smoothed over one pixel.
function paint(size, layers) {
  const buf = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = (px + 0.5) / size;
      const y = (py + 0.5) / size;
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (const L of layers) {
        const d = L.shape(x, y) * size;
        const edge = L.soft ? L.soft * size : 1;
        const cover = Math.max(0, Math.min(1, 0.5 - d / edge));
        if (cover <= 0) continue;
        const k = cover * L.alpha;
        const col = typeof L.color === 'function' ? L.color(x, y) : L.color;
        // "over", with premultiplied color
        r = col[0] * k + r * (1 - k);
        g = col[1] * k + g * (1 - k);
        b = col[2] * k + b * (1 - k);
        a = k + a * (1 - k);
      }
      const i = (py * size + px) * 4;
      if (a > 0) {
        buf[i] = Math.round(r / a);
        buf[i + 1] = Math.round(g / a);
        buf[i + 2] = Math.round(b / a);
        buf[i + 3] = Math.round(a * 255);
      }
    }
  }
  return buf;
}

// size: pixels. mode: "template", "color" or "tile".
function drawFace(size, mode = 'template') {
  const layers = mode === 'tile' ? [...tileLayers(), ...faceLayers('tile', size)] : faceLayers(mode, size);
  return encodePNG(size, size, paint(size, layers));
}

// Sizes for each screen scale: menu bar icons on macOS, tray icons on Windows.
function trayRepresentations(platform = process.platform) {
  const mac = platform === 'darwin';
  const sizes = mac ? [[1, 18], [2, 36]] : [[1, 16], [1.25, 20], [1.5, 24], [2, 32]];
  const mode = mac ? 'template' : 'color';
  return sizes.map(([scaleFactor, size]) => ({
    scaleFactor,
    size,
    dataURL: 'data:image/png;base64,' + drawFace(size, mode).toString('base64'),
  }));
}

module.exports = { drawFace, encodePNG, trayRepresentations };

'use strict';
// Draws Fruvvo's app icons in code and writes them to assets/:
//   fruvvo.icns (Mac), fruvvo.ico (Windows), fruvvo-1024.png (preview).
// Run: node tools/make-icons.js

const fs = require('fs');
const path = require('path');
const { encodePNG } = require('../app/src/icon');

const OUT = path.join(__dirname, '..', 'assets');
const BG_TOP = [0x2a, 0x29, 0x25];
const BG_BOTTOM = [0x14, 0x14, 0x13];
const FACE_TOP = [0xff, 0xe2, 0x6b];
const FACE = [0xf9, 0xc8, 0x00];
const INK = [0x14, 0x14, 0x13];

// Shapes in a 0..1 box. `tile`: Mac-style rounded square behind the face.
function sample(x, y, tile) {
  const inset = tile ? 0.098 : 0; // Mac icon grid: 824 of 1024
  const s = 1 - inset * 2;
  let face = null;
  let bg = null;
  if (tile) {
    const r = 0.225 * s;
    const lo = inset;
    const hi = 1 - inset;
    const cx = Math.min(Math.max(x, lo + r), hi - r);
    const cy = Math.min(Math.max(y, lo + r), hi - r);
    if (x >= lo && x <= hi && y >= lo && y <= hi && Math.hypot(x - cx, y - cy) <= r) {
      const t = (y - lo) / s;
      bg = BG_TOP.map((c, i) => c + (BG_BOTTOM[i] - c) * t);
    }
  }
  // Face, centered; a bit smaller on the tile.
  const fr = tile ? 0.30 : 0.47;
  const fx = (x - 0.5) / fr / 2 + 0.5;
  const fy = (y - (tile ? 0.51 : 0.5)) / fr / 2 + 0.5;
  const d = Math.hypot(fx - 0.5, fy - 0.5);
  if (d <= 0.5) {
    const eye = (cx) => ((fx - cx) / 0.08) ** 2 + ((fy - 0.40) / 0.11) ** 2 <= 1;
    const ang = Math.atan2(fy - 0.45, fx - 0.5);
    const a0 = Math.PI * 0.2;
    const r = 0.25;
    const half = 0.05;
    const ex = r * Math.cos(a0);
    const ey = 0.45 + r * Math.sin(a0);
    const smile = (ang >= a0 && ang <= Math.PI - a0 && Math.abs(Math.hypot(fx - 0.5, fy - 0.45) - r) <= half) ||
      Math.hypot(fx - (0.5 + ex), fy - ey) <= half || Math.hypot(fx - (0.5 - ex), fy - ey) <= half;
    const ring = !tile && d > 0.5 - 0.06;
    if (eye(0.35) || eye(0.65) || smile || ring) face = INK;
    else {
      const t = Math.min(1, Math.max(0, fy));
      face = FACE_TOP.map((c, i) => c + (FACE[i] - c) * t);
    }
  }
  return face || bg;
}

function draw(size, tile) {
  const ss = size <= 64 ? 4 : 3;
  const buf = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0; let g = 0; let b = 0; let n = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const c = sample((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size, tile);
          if (c) { r += c[0]; g += c[1]; b += c[2]; n++; }
        }
      }
      const i = (py * size + px) * 4;
      if (n) {
        buf[i] = Math.round(r / n); buf[i + 1] = Math.round(g / n); buf[i + 2] = Math.round(b / n);
        buf[i + 3] = Math.round((n / (ss * ss)) * 255);
      }
    }
  }
  return encodePNG(size, size, buf);
}

// .icns: a list of PNG images, each tagged with its size code.
function icns() {
  const entries = [['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512],
    ['ic10', 1024], ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512]];
  const cache = new Map();
  const parts = entries.map(([type, size]) => {
    if (!cache.has(size)) cache.set(size, draw(size, true));
    const png = cache.get(size);
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([head, png]);
  });
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii');
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

// .ico: a directory of PNG images.
function ico() {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const pngs = sizes.map((s) => draw(s, false));
  const dir = Buffer.alloc(6 + 16 * sizes.length);
  dir.writeUInt16LE(0, 0);
  dir.writeUInt16LE(1, 2);
  dir.writeUInt16LE(sizes.length, 4);
  let offset = dir.length;
  sizes.forEach((s, i) => {
    const o = 6 + i * 16;
    dir[o] = s >= 256 ? 0 : s;
    dir[o + 1] = s >= 256 ? 0 : s;
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(pngs[i].length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += pngs[i].length;
  });
  return Buffer.concat([dir, ...pngs]);
}

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'fruvvo.icns'), icns());
fs.writeFileSync(path.join(OUT, 'fruvvo.ico'), ico());
fs.writeFileSync(path.join(OUT, 'fruvvo-1024.png'), draw(1024, true));
console.log('Wrote', fs.readdirSync(OUT).join(', '));

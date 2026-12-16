'use strict';
// Draws Fruvvo's smiling face as a PNG, in code, so there is no image file to lose.
// "template": black face with see-through eyes and smile. macOS recolors it to
// suit light and dark menu bars. "color": yellow face with a dark outline, for
// the Windows tray.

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

// Shapes, in a 0..1 box.
const R = 0.47;
function inFace(x, y) { return (x - 0.5) ** 2 + (y - 0.5) ** 2 <= R * R; }
function inRing(x, y) { return Math.hypot(x - 0.5, y - 0.5) > R - 0.065; }
function inEye(x, y) {
  const e = (cx) => ((x - cx) / 0.078) ** 2 + ((y - 0.39) / 0.11) ** 2 <= 1;
  return e(0.34) || e(0.66);
}
const SMILE = { r: 0.235, cy: 0.44, half: 0.052, a0: Math.PI * 0.2 };
function inSmile(x, y) {
  const { r, cy, half, a0 } = SMILE;
  const ang = Math.atan2(y - cy, x - 0.5);
  if (ang >= a0 && ang <= Math.PI - a0 && Math.abs(Math.hypot(x - 0.5, y - cy) - r) <= half) return true;
  const ex = r * Math.cos(a0);
  const ey = cy + r * Math.sin(a0);
  return Math.hypot(x - (0.5 + ex), y - ey) <= half || Math.hypot(x - (0.5 - ex), y - ey) <= half;
}

function drawFace(size, mode = 'template') {
  const ss = 4;
  const n = ss * ss;
  const buf = Buffer.alloc(size * size * 4);
  const FACE = [0xf9, 0xc8, 0x00];
  const INK = [0x14, 0x14, 0x13];
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let face = 0;
      let feat = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = (px + (sx + 0.5) / ss) / size;
          const y = (py + (sy + 0.5) / ss) / size;
          if (!inFace(x, y)) continue;
          const isFeature = inEye(x, y) || inSmile(x, y) || (mode === 'color' && inRing(x, y));
          if (isFeature) feat++; else face++;
        }
      }
      const i = (py * size + px) * 4;
      if (mode === 'template') {
        buf[i + 3] = Math.round((face / n) * 255);
      } else if (face + feat > 0) {
        const f = face / (face + feat);
        for (let c = 0; c < 3; c++) buf[i + c] = Math.round(FACE[c] * f + INK[c] * (1 - f));
        buf[i + 3] = Math.round(((face + feat) / n) * 255);
      }
    }
  }
  return encodePNG(size, size, buf);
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

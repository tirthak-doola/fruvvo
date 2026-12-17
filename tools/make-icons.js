'use strict';
// Draws Fruvvo's app icons in code and writes them to assets/:
//   fruvvo.icns (Mac), fruvvo.ico (Windows), fruvvo-1024.png (preview).
// Run: node tools/make-icons.js

const fs = require('fs');
const path = require('path');
const { drawFace } = require('../app/src/icon');

const OUT = path.join(__dirname, '..', 'assets');

// The Mac icon sits on a soft rounded square; the Windows icon is the face alone.
function draw(size, tile) {
  return drawFace(size, tile ? 'tile' : 'color');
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

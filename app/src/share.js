'use strict';
// Sharing bots as one file. A shared bot is a .skill file: a zip of the bot's
// folder, the same format claude.ai uses for skills. It holds the recipe and
// any files beside it, never your Connections choices or anything outside the
// bot's folder.

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const MAX_FILES = 50;
const MAX_BYTES = 5 * 1024 * 1024; // what the bot's files may add up to
const MAX_ZIP_BYTES = 6 * 1024 * 1024;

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

// The bot's own files: no hidden files, no links, within the limits.
function botFiles(folder) {
  const out = [];
  let bytes = 0;
  const walk = (dir, rel) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name.startsWith('.')) continue;
      const abs = path.join(dir, ent.name);
      const r = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) { walk(abs, r); continue; }
      if (!ent.isFile()) continue;
      const size = fs.statSync(abs).size;
      bytes += size;
      out.push({ rel: r, abs });
      if (out.length > MAX_FILES || bytes > MAX_BYTES) throw new Error('This bot is too big to share (over 50 files or 5 MB).');
    }
  };
  walk(folder, '');
  if (!out.some((f) => f.rel === 'SKILL.md')) throw new Error("This bot's folder has no SKILL.md.");
  return out;
}

function dosTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

// entries: [{ name, data }] -> zip file bytes.
function makeZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const { time, date } = dosTime(new Date());
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data);
    const packed = zlib.deflateRawSync(data);
    const useDeflate = packed.length < data.length;
    const body = useDeflate ? packed : data;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // names are UTF-8
    local.writeUInt16LE(useDeflate ? 8 : 0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(useDeflate ? 8 : 0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38); // a plain file, rw-r--r--
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// A name inside a shared file must stay inside the folder it unpacks into.
function safeName(n) {
  const name = String(n).replace(/\\/g, '/');
  if (!name || name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.includes('\0')) return null;
  const parts = name.split('/').filter((p) => p !== '' && p !== '.');
  if (parts.some((p) => p === '..')) return null;
  return parts.join('/');
}

// zip file bytes -> [{ name, data }]. Reads the central directory; refuses
// anything odd (encrypted, zip64, too many files, too big, paths that climb out).
function readZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error("That file isn't a shared bot.");
  if (buf.length > MAX_ZIP_BYTES) throw new Error('That file is too big to be a bot.');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("That file isn't a shared bot.");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw new Error("That file isn't a shared bot.");
  const out = [];
  let total = 0;
  for (let k = 0; k < count; k++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('That file is damaged.');
    const flags = buf.readUInt16LE(p + 8);
    const crc = buf.readUInt32LE(p + 16);
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const attrs = buf.readUInt32LE(p + 38);
    const loc = buf.readUInt32LE(p + 42);
    const raw = buf.slice(p + 46, p + 46 + nlen).toString(flags & 0x0800 ? 'utf8' : 'latin1');
    p += 46 + nlen + xlen + clen;
    if (raw.endsWith('/')) continue; // a folder
    if (flags & 0x0001) throw new Error('That file is password-protected.');
    const mode = (attrs >>> 16) & 0o170000;
    if (mode === 0o120000) continue; // a link: never followed
    const name = safeName(raw);
    if (!name) throw new Error('That file has a path in it that Fruvvo won’t open.');
    if (name.split('/').some((s) => s.startsWith('.')) || name.startsWith('__MACOSX/')) continue;
    if (loc + 30 > buf.length || buf.readUInt32LE(loc) !== 0x04034b50) throw new Error('That file is damaged.');
    const start = loc + 30 + buf.readUInt16LE(loc + 26) + buf.readUInt16LE(loc + 28);
    const body = buf.slice(start, start + csize);
    total += usize;
    if (out.length >= MAX_FILES || total > MAX_BYTES) throw new Error('That file is too big to be a bot (over 50 files or 5 MB).');
    let data;
    if (method === 0) data = body;
    else if (method === 8) data = zlib.inflateRawSync(body, { maxOutputLength: MAX_BYTES });
    else throw new Error("That file uses a kind of compression Fruvvo can't open.");
    if (data.length !== usize || crc32(data) !== crc) throw new Error('That file is damaged.');
    out.push({ name, data });
  }
  return out;
}

// Saves a bot as <name>.skill in outDir and returns its path.
function exportBot(folder, slug, outDir) {
  const files = botFiles(folder);
  const entries = files.map((f) => ({ name: `${slug}/${f.rel}`, data: fs.readFileSync(f.abs) }));
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `${slug}.skill`);
  fs.writeFileSync(file, makeZip(entries));
  return file;
}

// Unpacks a shared file into a new temporary folder, ready for importBots.
// A file with SKILL.md at the top gets a folder named after the file.
function unpackShared(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext !== '.skill' && ext !== '.zip') throw new Error('Pick a .skill or .zip file that a teammate shared.');
  const entries = readZip(fs.readFileSync(file));
  if (!entries.some((e) => e.name === 'SKILL.md' || e.name.endsWith('/SKILL.md'))) {
    throw new Error('That file has no bot in it (a bot has a SKILL.md file).');
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fruvvo-shared-'));
  const top = entries.some((e) => e.name === 'SKILL.md');
  const base = top ? path.join(root, path.basename(file, ext).replace(/[^A-Za-z0-9_-]+/g, '-') || 'bot') : root;
  for (const e of entries) {
    const dest = path.join(base, ...e.name.split('/'));
    if (!dest.startsWith(root + path.sep)) throw new Error('That file has a path in it that Fruvvo won’t open.');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, e.data);
  }
  return { root, pick: top ? base : root };
}

module.exports = { exportBot, unpackShared, makeZip, readZip, safeName, crc32 };

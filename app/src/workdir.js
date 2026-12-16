'use strict';
// Your Fruvvo folder: where bots read and save files. Fruvvo makes it on first
// start, adds example files, and adds the example bots you don't have yet.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { skillsDir } = require('./skills');

const EXAMPLES = path.join(__dirname, '..', 'examples');
const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

function workDir() {
  return process.env.FRUVVO_HOME || path.join(os.homedir(), 'Fruvvo');
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dest, ent.name);
    if (ent.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function listDir(p) {
  try { return fs.readdirSync(p).filter((n) => !n.startsWith('.')); } catch { return []; }
}

// Runs once per computer. Never overwrites anything you already have.
function firstRunSetup({ dir = workDir(), skills = skillsDir(), examples = EXAMPLES } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const marker = path.join(dir, '.fruvvo.json');
  let state = {};
  try { state = JSON.parse(fs.readFileSync(marker, 'utf8')); } catch { state = {}; }
  const result = { workDir: dir, addedFiles: [], addedBots: [], firstRun: !state.setupDone };
  if (state.setupDone) return result;

  for (const name of listDir(path.join(examples, 'files'))) {
    const dest = path.join(dir, name);
    if (!fs.existsSync(dest)) {
      fs.copyFileSync(path.join(examples, 'files', name), dest);
      result.addedFiles.push(name);
    }
  }
  fs.mkdirSync(skills, { recursive: true });
  for (const name of listDir(path.join(examples, 'bots'))) {
    const dest = path.join(skills, name);
    if (!fs.existsSync(dest)) {
      copyDir(path.join(examples, 'bots', name), dest);
      result.addedBots.push(name);
    }
  }
  state.setupDone = true;
  state.setupAt = new Date().toISOString();
  fs.writeFileSync(marker, JSON.stringify(state, null, 2));
  return result;
}

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function freeName(dir, base) {
  const ext = path.extname(base);
  const stem = base.slice(0, base.length - ext.length);
  let name = base;
  for (let n = 2; fs.existsSync(path.join(dir, name)); n++) name = `${stem} (${n})${ext}`;
  return name;
}

// Copies files you attach into your Fruvvo folder, so bots can read them.
// Returns the names to mention in your message.
function importFiles(paths, dir = workDir()) {
  fs.mkdirSync(dir, { recursive: true });
  const names = [];
  const skipped = [];
  for (const p of Array.isArray(paths) ? paths : []) {
    if (typeof p !== 'string' || !p) continue;
    let st;
    try { st = fs.statSync(p); } catch { skipped.push({ file: path.basename(p), why: "couldn't be read" }); continue; }
    if (!st.isFile()) { skipped.push({ file: path.basename(p), why: 'is a folder' }); continue; }
    if (st.size > MAX_IMPORT_BYTES) { skipped.push({ file: path.basename(p), why: 'is over 50 MB' }); continue; }
    const resolved = path.resolve(p);
    if (isInside(resolved, path.resolve(dir))) {
      names.push(path.relative(dir, resolved).split(path.sep).join('/'));
      continue;
    }
    const name = freeName(dir, path.basename(p));
    fs.copyFileSync(p, path.join(dir, name));
    names.push(name);
  }
  return { names, skipped };
}

module.exports = { workDir, firstRunSetup, importFiles, freeName, EXAMPLES };

'use strict';
// Your Fruvvo folder: where bots read and save files. On first start Fruvvo
// makes it, adds the practice files and Tally, then asks which team you're on
// and adds example bots for that team (see examples/teams.json).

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

function readState(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, '.fruvvo.json'), 'utf8')) || {}; } catch { return {}; }
}
function writeState(dir, state) {
  fs.writeFileSync(path.join(dir, '.fruvvo.json'), JSON.stringify(state, null, 2));
}

function readTeams(examples = EXAMPLES) {
  try {
    const t = JSON.parse(fs.readFileSync(path.join(examples, 'teams.json'), 'utf8'));
    return { always: Array.isArray(t.always) ? t.always : [], teams: Array.isArray(t.teams) ? t.teams : [] };
  } catch {
    return { always: [], teams: [] };
  }
}

// Adds example bots by folder name. Never replaces a bot you already have.
function addExampleBots(names, { skills = skillsDir(), examples = EXAMPLES } = {}) {
  fs.mkdirSync(skills, { recursive: true });
  const added = [];
  for (const name of names) {
    if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(name)) continue;
    const src = path.join(examples, 'bots', name);
    const dest = path.join(skills, name);
    if (!fs.existsSync(path.join(src, 'SKILL.md')) || fs.existsSync(dest)) continue;
    copyDir(src, dest);
    added.push(name);
  }
  return added;
}

// Copies practice files you don't have yet into your Fruvvo folder.
function copyExampleFiles(dir, examples = EXAMPLES) {
  const added = [];
  for (const name of listDir(path.join(examples, 'files'))) {
    const dest = path.join(dir, name);
    if (!fs.existsSync(dest)) {
      fs.copyFileSync(path.join(examples, 'files', name), dest);
      added.push(name);
    }
  }
  return added;
}

// You picked a team (or skipped): add that team's example bots.
function chooseTeam(teamId, { dir = workDir(), skills = skillsDir(), examples = EXAMPLES } = {}) {
  const { always, teams } = readTeams(examples);
  const team = teams.find((t) => t.id === teamId);
  fs.mkdirSync(dir, { recursive: true });
  const added = team ? addExampleBots([...always, ...team.bots], { skills, examples }) : [];
  if (team) copyExampleFiles(dir, examples);
  const state = readState(dir);
  state.needsTeam = false;
  state.team = team ? team.id : 'skipped';
  writeState(dir, state);
  return { team: team ? team.id : null, added };
}

// Runs once per computer. Never overwrites anything you already have.
function firstRunSetup({ dir = workDir(), skills = skillsDir(), examples = EXAMPLES } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const state = readState(dir);
  const result = {
    workDir: dir, addedFiles: [], addedBots: [], firstRun: !state.setupDone, needsTeam: !!state.needsTeam,
  };
  if (state.setupDone) return result;

  result.addedFiles = copyExampleFiles(dir, examples);
  const { always, teams } = readTeams(examples);
  if (teams.length) {
    // Tally first (the guide's first try), then ask which team you're on.
    result.addedBots = addExampleBots(always, { skills, examples });
    state.needsTeam = true;
    result.needsTeam = true;
  } else {
    result.addedBots = addExampleBots(listDir(path.join(examples, 'bots')), { skills, examples });
  }
  state.setupDone = true;
  state.setupAt = new Date().toISOString();
  writeState(dir, state);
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

module.exports = {
  workDir, firstRunSetup, importFiles, freeName, readTeams, addExampleBots, chooseTeam, EXAMPLES,
};

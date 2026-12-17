'use strict';
// Finds your bots: every folder in your personal Claude Code skills folder
// (.claude/skills in your home folder) that has a SKILL.md.

const fs = require('fs');
const os = require('os');
const path = require('path');

function skillsDir() {
  const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(base, 'skills');
}

function unquote(val) {
  if (val.length >= 2 && val[0] === '"' && val[val.length - 1] === '"') {
    return val.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  if (val.length >= 2 && val[0] === "'" && val[val.length - 1] === "'") {
    return val.slice(1, -1).replace(/''/g, "'");
  }
  return val;
}

// Reads the simple "key: value" frontmatter at the top of a SKILL.md.
// Handles quoted values, folded (>) and literal (|) blocks, and plain values
// that wrap onto indented lines.
function parseFrontmatter(text) {
  const out = {};
  const m = String(text).replace(/^﻿/, '').match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/);
  if (!m) return out;
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    let val = kv[2].trim();
    if (val === '' && i + 1 < lines.length && /^\s*-\s+\S/.test(lines[i + 1])) {
      const items = [];
      while (i + 1 < lines.length && /^\s*-\s+\S/.test(lines[i + 1])) {
        i++;
        items.push(unquote(lines[i].replace(/^\s*-\s+/, '').trim()));
      }
      val = items.join(', ');
    } else if (/^[>|][+-]?$/.test(val)) {
      const folded = val[0] === '>';
      const parts = [];
      while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || lines[i + 1].trim() === '')) {
        i++;
        parts.push(lines[i].trim());
      }
      val = folded ? parts.join(' ').replace(/\s+/g, ' ').trim() : parts.join('\n').trim();
    } else {
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]) && !/^\s*-\s/.test(lines[i + 1])) {
        i++;
        val += ' ' + lines[i].trim();
      }
      val = unquote(val.trim());
    }
    out[key] = val;
  }
  return out;
}

function listSkills(dir = skillsDir()) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return { dir, bots: [], missing: e.code === 'ENOENT', error: e.code === 'ENOENT' ? null : e.message };
  }
  const bots = [];
  for (const ent of entries) {
    if (ent.name.startsWith('.')) continue;
    const folder = path.join(dir, ent.name);
    let isDir = ent.isDirectory();
    if (!isDir && ent.isSymbolicLink()) {
      try { isDir = fs.statSync(folder).isDirectory(); } catch { isDir = false; }
    }
    if (!isDir) continue;
    let text;
    try { text = fs.readFileSync(path.join(folder, 'SKILL.md'), 'utf8'); } catch { continue; }
    const fm = parseFrontmatter(text);
    // A skill marked user-invocable: false can't be started with /name, so it can't be a bot.
    if (String(fm['user-invocable']).toLowerCase() === 'false') continue;
    const name = (fm.name || ent.name).trim();
    if (!name) continue;
    bots.push({
      name, command: name, folder: ent.name, description: (fm.description || '').trim(),
      connectors: (fm.connectors || '').trim(),
    });
  }
  bots.sort((a, b) => a.name.localeCompare(b.name));
  return { dir, bots, missing: false, error: null };
}

module.exports = { skillsDir, parseFrontmatter, listSkills };

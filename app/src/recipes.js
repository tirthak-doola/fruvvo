'use strict';
// Making and editing bots. A bot is a folder in your skills folder with one
// file in it, SKILL.md: a short header (name, description) and plain-English
// instructions.

const fs = require('fs');
const path = require('path');
const { skillsDir, parseFrontmatter } = require('./skills');

// Names Claude Code already uses for its own commands. A bot with one of these
// names would never run, because Claude Code's command wins.
const RESERVED = new Set([
  'add-dir', 'agents', 'bashes', 'bug', 'clear', 'compact', 'config', 'context', 'cost', 'doctor',
  'exit', 'export', 'feedback', 'help', 'hooks', 'ide', 'init', 'install-github-app', 'login',
  'logout', 'mcp', 'memory', 'model', 'output-style', 'permissions', 'plugin', 'plugins',
  'pr-comments', 'privacy-settings', 'quit', 'release-notes', 'reload-plugins', 'reload-skills',
  'resume', 'review', 'rewind', 'sandbox', 'security-review', 'settings', 'skills', 'stats',
  'status', 'statusline', 'tasks', 'terminal-setup', 'theme', 'todos', 'upgrade', 'usage', 'vim',
]);

const MAX_JOB_CHARS = 4000;

function slugify(name) {
  return String(name || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

// Short forms stay in capitals: "ticket-qa" -> "Ticket QA".
const UPPER = new Set(['qa', 'sop', 'l10', 'ein', 'csv', 'kpi', 'irs', 'itin', 'llc', 'crm', 'ai', 'hr', 'cs', 'faq', 'pdf', 'id']);
function displayName(slug) {
  return String(slug).split('-').filter(Boolean)
    .map((w) => (UPPER.has(w) ? w.toUpperCase() : w === 'sops' ? 'SOPs' : w[0].toUpperCase() + w.slice(1)))
    .join(' ');
}

// Checks a name the person typed. existing: commands of the bots they already have.
function checkName(name, existing = []) {
  const slug = slugify(name);
  if (!slug) return { ok: false, slug, error: 'Give your bot a name, using letters or numbers.' };
  if (slug.length < 2) return { ok: false, slug, error: 'Use at least 2 letters.' };
  if (RESERVED.has(slug)) return { ok: false, slug, error: `Claude Code already uses /${slug} for itself. Pick another name.` };
  if (existing.includes(slug)) return { ok: false, slug, error: `You already have a bot called ${displayName(slug)}. Pick another name.` };
  return { ok: true, slug, error: null };
}

// What Fruvvo asks Claude when you click "Write my bot".
function draftPrompt(slug, job) {
  const display = displayName(slug);
  const what = String(job || '').trim().slice(0, MAX_JOB_CHARS);
  return [
    'You write recipes for Fruvvo, a small app where each bot is a Claude Code skill (a SKILL.md file).',
    `Write the complete SKILL.md for a bot called ${display} (command /${slug}). The person who wants it is not technical. Here is what they asked for, in their words:`,
    '',
    '<what_they_want>',
    what,
    '</what_they_want>',
    '',
    'Rules for the file:',
    `- Start with YAML frontmatter with these fields: name: ${slug}; description: one sentence under 200 characters saying what the bot does and when to use it; and, only if the job needs one of the person's apps (for example Slack, HubSpot, Notion, Google Drive or Gmail), connectors: the app names, comma-separated.`,
    `- Then a heading "# ${display}" and instructions written to the bot ("You are ${display}, ...").`,
    '- Number the steps the bot follows, and say exactly what it replies with, in order. Replies are short, friendly and in plain English unless the person asked for something else.',
    "- The bot runs inside Fruvvo. It can read files and create or edit files in the person's Fruvvo folder (its current folder). It can look things up in the apps listed under connectors, using their tools, once the person allows them in Fruvvo. It never changes anything in an app (no sending, posting, editing or deleting) and never browses the web or runs programs. If the job needs a file, the bot uses the file name the person gives, or asks for one. If an app tool is refused, the bot says which app to allow in Fruvvo's Connections. If the job needs something the bot can't do, it writes a draft the person can copy instead.",
    '- Include these rules: never invent numbers, facts, fees, dates or names; if something important is unclear, ask one question first; never ask for or repeat passport numbers, SSNs, ITINs or bank details.',
    '- Keep the whole file under 40 lines.',
    '',
    'Reply with only the file, inside one ```markdown code block, and nothing before or after it.',
  ].join('\n');
}

function stripFrontmatter(text) {
  return String(text).replace(/^﻿/, '').replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, '');
}

// Pulls the description and instructions out of Claude's answer.
function parseDraft(answer, job = '') {
  let text = String(answer || '').trim();
  const fence = text.match(/```(?:markdown|md|yaml)?[ \t]*\r?\n([\s\S]*?)\r?\n```/i);
  if (fence) text = fence[1].trim();
  const fm = parseFrontmatter(text);
  const body = stripFrontmatter(text).trim();
  if (!body || body.length < 20) return null;
  let description = (fm.description || '').trim();
  if (!description) description = firstSentence(job) || 'A bot made with Fruvvo.';
  const connectors = cleanConnectors(fm.connectors);
  return { description: description.slice(0, 300), body, connectors };
}

function firstSentence(s) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const m = t.match(/^(.{10,200}?[.!?])(\s|$)/);
  return (m ? m[1] : t.slice(0, 160)).trim();
}

// A plain recipe made without Claude, for when drafting isn't possible.
function simpleRecipe(slug, job) {
  const display = displayName(slug);
  const what = String(job || '').trim().slice(0, MAX_JOB_CHARS);
  const body = [
    `# ${display}`,
    '',
    `You are ${display}, a helpful assistant for a doola teammate.`,
    '',
    '## Your job',
    what,
    '',
    '## How you work',
    '1. If the person names a file, read it from the current folder. If you need a file and none is named, ask for it.',
    '2. Do the job above. Keep your reply short, friendly and in plain English.',
    '3. If something important is unclear, ask one question first.',
    '',
    '## Rules',
    '- Never invent numbers, facts, fees, dates or names. If you can\'t work something out, say so.',
    '- Never ask for or repeat passport numbers, SSNs, ITINs or bank details.',
  ].join('\n');
  return { description: firstSentence(what) || `${display}, a bot made with Fruvvo.`, body };
}

function yamlString(s) {
  return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ') + '"';
}

// "Slack, HubSpot, Google Sheets (append_values)": app names, with any
// change-tools in brackets. Anything else is dropped.
function cleanConnectors(value) {
  return String(value || '').replace(/[\r\n]+/g, ' ').replace(/[^A-Za-z0-9 ,()_.&'-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

function buildSkillFile({ slug, description, body, connectors = '' }) {
  const apps = cleanConnectors(connectors);
  const extra = apps ? `connectors: ${apps}\n` : '';
  return `---\nname: ${slug}\ndescription: ${yamlString(String(description).trim())}\n${extra}---\n\n${String(body).trim()}\n`;
}

// Folder names come from the panel, so only accept a plain folder name inside the skills folder.
function botPath(folder, dir = skillsDir()) {
  if (typeof folder !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(folder) || folder.includes('..')) {
    throw new Error('That bot name is not allowed.');
  }
  return path.join(dir, folder);
}

function createBot({ slug, description, body, connectors = '' }, dir = skillsDir()) {
  const folder = botPath(slug, dir);
  if (fs.existsSync(folder)) throw new Error(`You already have a bot called ${displayName(slug)}.`);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'SKILL.md'), buildSkillFile({ slug, description, body, connectors }));
  return { folder: slug, command: slug };
}

function readRecipe(folder, dir = skillsDir()) {
  return fs.readFileSync(path.join(botPath(folder, dir), 'SKILL.md'), 'utf8');
}

// Saves an edited recipe. The header must keep a description, or Fruvvo and
// Claude Code won't know what the bot is for.
function saveRecipe(folder, text, dir = skillsDir()) {
  const t = String(text || '');
  const fm = parseFrontmatter(t);
  if (!/^﻿?---[ \t]*\r?\n/.test(t) || !fm.description) {
    throw new Error('Keep the header at the top: the lines between --- and --- with name and description.');
  }
  const name = slugify(fm.name || folder);
  if (RESERVED.has(name)) throw new Error(`Claude Code already uses /${name} for itself. Pick another name.`);
  if (!stripFrontmatter(t).trim()) throw new Error('Add some instructions below the header.');
  const file = path.join(botPath(folder, dir), 'SKILL.md');
  fs.writeFileSync(file, t.endsWith('\n') ? t : t + '\n');
  return { folder, command: fm.name ? fm.name.trim() : folder };
}

// ---------- adding bots from a folder ----------
// Someone shared a bot with you, or you have a folder of bots. Each bot is a
// folder with a SKILL.md in it. You can pick the bot's own folder, or a folder
// that holds several bot folders.

const MAX_IMPORT_FILES = 50;
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }
function isFileAt(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }

function findBotFolders(picked) {
  const found = [];
  for (const p of Array.isArray(picked) ? picked : []) {
    if (typeof p !== 'string' || !isDir(p)) continue;
    if (isFileAt(path.join(p, 'SKILL.md'))) { found.push(p); continue; }
    let names = [];
    try { names = fs.readdirSync(p); } catch { names = []; }
    for (const n of names) {
      if (n.startsWith('.')) continue;
      const sub = path.join(p, n);
      if (isDir(sub) && isFileAt(path.join(sub, 'SKILL.md'))) found.push(sub);
    }
  }
  return found;
}

// Shared bots never bring permissions with them. A recipe's allowed-tools line
// would let it run tools without asking, so it's taken out; you choose what
// each bot may use in Fruvvo's Connections instead.
function stripAllowedTools(text) {
  const t = String(text);
  const m = t.match(/^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/);
  if (!m) return { text: t, stripped: false };
  const lines = m[2].split(/\r?\n/);
  const kept = [];
  let stripped = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^allowed-tools\s*:/i.test(lines[i])) {
      stripped = true;
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) i++;
      continue;
    }
    kept.push(lines[i]);
  }
  return { text: m[1] + kept.join('\n') + m[3] + t.slice(m[0].length), stripped };
}

// Sets name: in the header only (never a "name:" line further down).
function setHeaderName(text, slug) {
  const m = String(text).match(/^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/);
  if (!m) return text;
  const head = /^name\s*:.*$/m.test(m[2]) ? m[2].replace(/^name\s*:.*$/m, `name: ${slug}`) : `name: ${slug}\n${m[2]}`;
  return m[1] + head + m[3] + String(text).slice(m[0].length);
}

function copyBotFolder(src, dest) {
  let count = 0;
  let bytes = 0;
  const walk = (s, d) => {
    fs.mkdirSync(d, { recursive: true });
    for (const ent of fs.readdirSync(s, { withFileTypes: true })) {
      if (ent.name.startsWith('.')) continue;
      const from = path.join(s, ent.name);
      const to = path.join(d, ent.name);
      if (ent.isDirectory()) { walk(from, to); continue; }
      if (!ent.isFile()) continue; // no links or devices
      const size = fs.statSync(from).size;
      count++;
      bytes += size;
      if (count > MAX_IMPORT_FILES || bytes > MAX_IMPORT_BYTES) throw new Error('is too big to be a bot (over 50 files or 5 MB)');
      fs.copyFileSync(from, to);
    }
  };
  walk(src, dest);
}

function importBots(picked, dir = skillsDir()) {
  const added = [];
  const skipped = [];
  const notes = [];
  const folders = findBotFolders(picked);
  if (!folders.length) return { added, skipped: [{ name: 'That folder', why: 'has no bots in it (a bot is a folder with a SKILL.md file)' }], notes };
  fs.mkdirSync(dir, { recursive: true });
  for (const src of folders) {
    const label = path.basename(src);
    let text;
    try { text = fs.readFileSync(path.join(src, 'SKILL.md'), 'utf8'); } catch { skipped.push({ name: label, why: "couldn't be read" }); continue; }
    const fm = parseFrontmatter(text);
    const slug = slugify(fm.name || label);
    if (!slug || slug.length < 2) { skipped.push({ name: label, why: 'has no usable name' }); continue; }
    if (!fm.description) { skipped.push({ name: displayName(slug), why: 'has no description in its header' }); continue; }
    if (RESERVED.has(slug)) { skipped.push({ name: displayName(slug), why: `uses /${slug}, which Claude Code keeps for itself` }); continue; }
    const dest = path.join(dir, slug);
    if (fs.existsSync(dest)) { skipped.push({ name: displayName(slug), why: 'is already one of your bots' }); continue; }
    try {
      copyBotFolder(src, dest);
      const file = path.join(dest, 'SKILL.md');
      let fixed = fs.readFileSync(file, 'utf8');
      // The folder name and the name in the header must match for /name to work.
      if ((fm.name || '').trim() !== slug) fixed = setHeaderName(fixed, slug);
      const s = stripAllowedTools(fixed);
      if (s.stripped) notes.push(`${displayName(slug)}: its recipe pre-approved some tools. That line was taken out; choose what it may use in Connections.`);
      fs.writeFileSync(file, s.text);
      added.push({ name: displayName(slug), folder: slug });
    } catch (e) {
      try { fs.rmSync(dest, { recursive: true, force: true }); } catch { /* nothing to undo */ }
      skipped.push({ name: displayName(slug), why: e.message || "couldn't be copied" });
    }
  }
  return { added, skipped, notes };
}

module.exports = {
  RESERVED, slugify, displayName, checkName, draftPrompt, parseDraft, simpleRecipe, buildSkillFile,
  botPath, createBot, readRecipe, saveRecipe, firstSentence, cleanConnectors, importBots,
  stripAllowedTools, findBotFolders,
};

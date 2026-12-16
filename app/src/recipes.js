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

function displayName(slug) {
  return String(slug).split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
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
    `- Start with YAML frontmatter that has exactly two fields: name: ${slug}, and description: one sentence under 200 characters saying what the bot does and when to use it.`,
    `- Then a heading "# ${display}" and instructions written to the bot ("You are ${display}, ...").`,
    '- Number the steps the bot follows, and say exactly what it replies with, in order. Replies are short, friendly and in plain English unless the person asked for something else.',
    "- The bot runs inside Fruvvo. It can read files and create or edit files in the person's Fruvvo folder (its current folder), and nothing else: no web, no email, no other apps, no running programs. If the job needs a file, the bot uses the file name the person gives, or asks for one. If the job needs something the bot can't do, the bot writes a draft the person can copy instead.",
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
  return { description: description.slice(0, 300), body };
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

function buildSkillFile({ slug, description, body }) {
  return `---\nname: ${slug}\ndescription: ${yamlString(String(description).trim())}\n---\n\n${String(body).trim()}\n`;
}

// Folder names come from the panel, so only accept a plain folder name inside the skills folder.
function botPath(folder, dir = skillsDir()) {
  if (typeof folder !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(folder) || folder.includes('..')) {
    throw new Error('That bot name is not allowed.');
  }
  return path.join(dir, folder);
}

function createBot({ slug, description, body }, dir = skillsDir()) {
  const folder = botPath(slug, dir);
  if (fs.existsSync(folder)) throw new Error(`You already have a bot called ${displayName(slug)}.`);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'SKILL.md'), buildSkillFile({ slug, description, body }));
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

module.exports = {
  RESERVED, slugify, displayName, checkName, draftPrompt, parseDraft, simpleRecipe, buildSkillFile,
  botPath, createBot, readRecipe, saveRecipe, firstSentence,
};

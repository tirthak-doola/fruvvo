'use strict';
// Connectors: the apps (MCP servers) Claude Code can reach for you, such as
// Slack or HubSpot. Most come from claude.ai: Claude Code loads the connectors
// you've connected there whenever you're signed in with your Claude account.
//
// A bot in Fruvvo runs with nobody watching, so Claude Code can't ask
// "Allow?" before it uses a connector. It turns the request down instead.
// So you tick, per bot, which connector tools it may use. Fruvvo keeps those
// ticks in its own file on this computer (never in the bot's recipe), and
// passes them to Claude Code with --allowedTools on every message.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const isWin = process.platform === 'win32';
const TOOL_RE = /^mcp__[A-Za-z0-9_-]+$/;
const DISCOVER_TIMEOUT_MS = 60 * 1000;
const CACHE_MS = 5 * 60 * 1000;

// Words in a tool's name that mean it changes something. Checked first, so a
// tool called get_or_create counts as a change.
const WRITE_WORDS = new Set([
  'create', 'update', 'delete', 'remove', 'send', 'post', 'write', 'manage', 'set', 'add', 'upload',
  'submit', 'cancel', 'move', 'share', 'trash', 'apply', 'archive', 'schedule', 'reply', 'forward',
  'mark', 'label', 'unlabel', 'resolve', 'restore', 'duplicate', 'enrol', 'unenrol', 'enroll', 'sign',
  'import', 'append', 'insert', 'clear', 'copy', 'edit', 'publish', 'approve', 'reject', 'start',
  'stop', 'run', 'execute', 'fire', 'pay', 'transfer', 'invite', 'assign', 'rename', 'merge', 'close',
  'complete', 'register', 'convert', 'install', 'save', 'put', 'patch', 'batch', 'respond', 'book',
  'certify', 'uncertify', 'unshare', 'pin', 'unpin', 'watch', 'unwatch', 'react', 'connect', 'disconnect',
  'acknowledge', 'withdraw', 'refund', 'charge', 'void', 'finalize', 'spam', 'unspam', 'untrash',
]);
// Words that mean it only looks things up.
const READ_WORDS = new Set([
  'get', 'list', 'search', 'read', 'query', 'fetch', 'find', 'view', 'describe', 'lookup', 'download',
  'export', 'count', 'check', 'status', 'whoami', 'retrieve', 'show', 'preview', 'render', 'discover',
  'profiles', 'usage', 'context', 'outline', 'thumbnail', 'metadata', 'history', 'summary', 'report',
  'snapshot', 'weeks', 'browse', 'inspect', 'analyze', 'analytics', 'calculate', 'compare', 'estimate',
  'quote', 'validate', 'resolve_id', 'details', 'info', 'stats', 'search_public',
]);

// Claude Code names a server's tools mcp__<server>__<tool>, with every character
// other than letters, digits, _ and - in the server's name turned into _.
function normalizeServer(name) {
  return String(name || '').replace(/[^A-Za-z0-9_-]/g, '_');
}

// 'read' when the name only looks things up, else 'write' (unknown counts as a change).
function classify(toolShort) {
  const words = String(toolShort || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (words.some((w) => WRITE_WORDS.has(w))) return 'write';
  if (words.some((w) => READ_WORDS.has(w))) return 'read';
  return 'write';
}

function displayServer(name) {
  return String(name || '').replace(/^claude\.ai\s+/i, '').trim() || String(name || '');
}

// A key for matching names loosely: "doola Ops Weekly (read-only)" -> "doolaopsweeklyreadonly".
function looseKey(s) {
  return displayServer(s).toLowerCase().replace(/[^a-z0-9]/g, '');
}

// Groups the tool names from Claude Code's start-up message by server.
function groupTools(tools, servers) {
  const list = (Array.isArray(servers) ? servers : []).map((s) => {
    const name = String(s && s.name || '');
    return {
      name,
      display: displayServer(name),
      status: String(s && s.status || 'unknown'),
      fromClaudeAi: /^claude\.ai\s/i.test(name) || /claude/i.test(String(s && s.source || '')),
      prefix: `mcp__${normalizeServer(name)}__`,
      tools: [],
    };
  });
  // Longest prefix first, so "mcp__a_b__" wins over "mcp__a__".
  const byPrefix = [...list].sort((a, b) => b.prefix.length - a.prefix.length);
  for (const t of Array.isArray(tools) ? tools : []) {
    if (typeof t !== 'string' || !t.startsWith('mcp__') || !TOOL_RE.test(t)) continue;
    const s = byPrefix.find((x) => t.startsWith(x.prefix));
    if (!s) continue;
    const short = t.slice(s.prefix.length);
    s.tools.push({ name: t, short, kind: classify(short) });
  }
  for (const s of list) s.tools.sort((a, b) => (a.kind === b.kind ? a.short.localeCompare(b.short) : a.kind === 'read' ? -1 : 1));
  return list.sort((a, b) => a.display.localeCompare(b.display));
}

// A recipe can say which apps it works with, in its header:
//   connectors: Slack, HubSpot, Google Sheets (append_values)
// Names are matched loosely to your connectors. Words in brackets are the
// tools that change things which the bot asks for on top of reading.
function parseNeeds(value) {
  const out = [];
  const s = String(value || '');
  const re = /([^,(]+?)\s*(?:\(([^)]*)\))?\s*(?:,|$)/g;
  let m;
  while ((m = re.exec(s)) && m[0]) {
    const name = m[1].trim();
    if (!name) continue;
    const writes = (m[2] || '').split(/[\s,]+/).map((w) => w.trim()).filter((w) => /^[A-Za-z0-9_-]+$/.test(w));
    out.push({ name, key: looseKey(name), writes });
  }
  return out;
}

function matchNeed(need, servers) {
  if (!need.key) return null;
  return servers.find((s) => looseKey(s.name) === need.key) ||
    servers.find((s) => looseKey(s.name).includes(need.key)) ||
    servers.find((s) => need.key.includes(looseKey(s.name)) && looseKey(s.name).length >= 4) || null;
}

// The tools to tick when you allow a connector for a bot: everything that
// reads, plus any change-tools the recipe asks for by name.
function defaultTicks(server, need) {
  const writes = new Set((need && need.writes) || []);
  return server.tools.filter((t) => t.kind === 'read' || writes.has(t.short)).map((t) => t.name);
}

// ---------- finding your connectors ----------

let cache = null;

// Starts Claude Code just long enough to read its start-up message, which lists
// every connector and tool, then stops it before it asks Claude anything.
function discover({ bin, env, cwd, refresh = false, timeoutMs = DISCOVER_TIMEOUT_MS }) {
  if (cache && !refresh && Date.now() - cache.at < CACHE_MS) return Promise.resolve(cache.result);
  if (!bin) return Promise.resolve({ ok: false, code: 'not-found' });
  return new Promise((resolve) => {
    const args = [...bin.prefix, '-p', 'hi', '--output-format', 'stream-json', '--verbose',
      '--no-session-persistence', '--max-turns', '1'];
    let child;
    try {
      child = spawn(bin.file, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      resolve({ ok: false, code: 'start', error: e.message });
      return;
    }
    let buf = '';
    let err = '';
    let done = false;
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { child.kill(isWin ? undefined : 'SIGTERM'); } catch { /* already gone */ }
      if (r.ok) cache = { at: Date.now(), result: r };
      resolve(r);
    };
    const timer = setTimeout(() => finish({ ok: false, code: 'timeout' }), timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('{')) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg && msg.type === 'system' && msg.subtype === 'init') {
          finish({ ok: true, servers: groupTools(msg.tools, msg.mcp_servers) });
          return;
        }
        if (msg && msg.type === 'result') {
          finish({ ok: false, code: 'no-init', error: String(msg.result || '').slice(0, 300) });
          return;
        }
      }
    });
    child.stderr.on('data', (d) => { if (err.length < 20000) err += d; });
    child.on('error', (e) => finish({ ok: false, code: 'start', error: e.message }));
    child.on('close', () => finish({ ok: false, code: 'no-init', error: err.trim().slice(-300) }));
  });
}

function clearCache() { cache = null; }

// ---------- what each bot may use ----------
// Kept in Fruvvo's own settings folder, keyed by the bot's folder name.

function storeFile(dir) { return path.join(dir, 'connections.json'); }

function readStore(dir) {
  try {
    const data = JSON.parse(fs.readFileSync(storeFile(dir), 'utf8'));
    return data && typeof data === 'object' && data.bots && typeof data.bots === 'object' ? data : { bots: {} };
  } catch {
    return { bots: {} };
  }
}

function cleanTools(tools) {
  return [...new Set((Array.isArray(tools) ? tools : []).filter((t) => typeof t === 'string' && TOOL_RE.test(t)))].sort();
}

function getAllowed(dir, folder) {
  return cleanTools(readStore(dir).bots[folder]);
}

function setAllowed(dir, folder, tools) {
  const data = readStore(dir);
  const clean = cleanTools(tools);
  if (clean.length) data.bots[folder] = clean;
  else delete data.bots[folder];
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(storeFile(dir), JSON.stringify(data, null, 2));
  return clean;
}

function addAllowed(dir, folder, tools) {
  return setAllowed(dir, folder, [...getAllowed(dir, folder), ...cleanTools(tools)]);
}

function forget(dir, folder) {
  const data = readStore(dir);
  if (data.bots[folder]) {
    delete data.bots[folder];
    fs.writeFileSync(storeFile(dir), JSON.stringify(data, null, 2));
  }
}

module.exports = {
  classify, normalizeServer, displayServer, looseKey, groupTools, parseNeeds, matchNeed, defaultTicks,
  discover, clearCache, getAllowed, setAllowed, addAllowed, forget, cleanTools, TOOL_RE,
};

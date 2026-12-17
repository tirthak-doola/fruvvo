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
// Claude Code fetches your claude.ai connectors over the internet after it
// starts, and connects to each one after that. So Fruvvo asks for the list
// every POLL_MS and waits up to CONNECTOR_WAIT_MS for claude.ai ones to arrive.
const POLL_MS = 800;
const CONNECTOR_WAIT_MS = 20 * 1000;
const CONTROL_START_MS = 15 * 1000;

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
// A server can mark a tool read-only; that only counts when the name says neither.
function classify(toolShort, annotations) {
  const words = String(toolShort || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (words.some((w) => WRITE_WORDS.has(w))) return 'write';
  if (words.some((w) => READ_WORDS.has(w))) return 'read';
  const a = annotations && typeof annotations === 'object' ? annotations : {};
  if (a.readOnlyHint === true && a.destructiveHint !== true) return 'read';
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

// The same, from Claude Code's answer to "which servers do you have?" (mcp_status),
// which lists each server's tools by their short names.
function groupStatus(servers) {
  const list = (Array.isArray(servers) ? servers : []).map((s) => {
    const name = String(s && s.name || '');
    const prefix = `mcp__${normalizeServer(name)}__`;
    const tools = [];
    for (const t of Array.isArray(s && s.tools) ? s.tools : []) {
      const short = String(t && t.name || '');
      const full = prefix + short;
      if (!short || !TOOL_RE.test(full)) continue;
      tools.push({ name: full, short, kind: classify(short, t.annotations) });
    }
    tools.sort((a, b) => (a.kind === b.kind ? a.short.localeCompare(b.short) : a.kind === 'read' ? -1 : 1));
    return {
      name,
      display: displayServer(name),
      status: String(s && s.status || 'unknown'),
      fromClaudeAi: /^claude\.ai\s/i.test(name) || /claude/i.test(String(s && (s.source || s.scope) || '')),
      prefix,
      tools,
    };
  });
  return list.filter((s) => s.name).sort((a, b) => a.display.localeCompare(b.display));
}

// Who Claude Code is signed in as. Connectors come from that account and
// organization on claude.ai, and only when it signed in with a Claude account.
function summarizeAccount(a) {
  if (!a || typeof a !== 'object') return null;
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null);
  const source = str(a.tokenSource);
  const keySource = str(a.apiKeySource);
  const apiKey = !!keySource || /api.?key|helper|setup.?token|oauth_token|bedrock|vertex|foundry/i.test(source || '') ||
    (str(a.apiProvider) && a.apiProvider !== 'firstParty');
  return { email: str(a.email), org: str(a.organization), plan: str(a.subscriptionType), apiKey: !!apiKey,
    signedOut: source === 'none' && !keySource && !str(a.email) };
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

function runEnv(bin, env) {
  return bin && bin.viaNode ? { ...env, ELECTRON_RUN_AS_NODE: '1' } : env;
}

// Finds your connectors. Asks Claude Code directly first; an older Claude Code
// that doesn't understand the question is read from its start-up message instead.
async function discover({ bin, env, cwd, refresh = false, timeoutMs = DISCOVER_TIMEOUT_MS }) {
  if (cache && !refresh && Date.now() - cache.at < CACHE_MS) return cache.result;
  if (!bin) return { ok: false, code: 'not-found' };
  let r = await discoverLive({ bin, env: runEnv(bin, env), cwd, timeoutMs });
  if (r.code === 'no-control') r = await discoverFromInit({ bin, env: runEnv(bin, env), cwd, timeoutMs });
  if (r.ok && !r.waiting) cache = { at: Date.now(), result: r };
  return r;
}

// Starts Claude Code in its JSON conversation mode and, without sending Claude
// a message (so no usage), asks it which servers it has, over and over, until
// the claude.ai connectors have arrived and stopped connecting.
function discoverLive({ bin, env, cwd, timeoutMs }) {
  return new Promise((resolve) => {
    const args = [...bin.prefix, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json',
      '--verbose', '--no-session-persistence'];
    let child;
    try {
      child = spawn(bin.file, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      resolve({ ok: false, code: 'start', error: e.message });
      return;
    }
    const started = Date.now();
    let buf = '';
    let err = '';
    let done = false;
    let account = null;
    let answered = false;
    let last = null;
    let lastSig = '';
    let steady = 0;
    let polls = 0;
    let pollTimer = null;
    const send = (o) => { try { child.stdin.write(JSON.stringify(o) + '\n'); } catch { /* it closed */ } };
    const result = (servers) => {
      const list = groupStatus(servers);
      return { ok: true, servers: list, account: summarizeAccount(account),
        waiting: list.filter((x) => x.status === 'pending').length };
    };
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(startTimer);
      clearTimeout(pollTimer);
      try { child.stdin.end(); } catch { /* already closed */ }
      try { child.kill(isWin ? undefined : 'SIGTERM'); } catch { /* already gone */ }
      resolve(r);
    };
    const poll = () => { polls += 1; send({ type: 'control_request', request_id: `fruvvo-status-${polls}`, request: { subtype: 'mcp_status' } }); };
    const timer = setTimeout(() => finish(last ? result(last) : { ok: false, code: 'timeout' }), timeoutMs);
    // No answer to the first question: an older Claude Code. Use the other way.
    const startTimer = setTimeout(() => { if (!answered) finish({ ok: false, code: 'no-control' }); }, CONTROL_START_MS);

    const onStatus = (servers) => {
      last = servers;
      const elapsed = Date.now() - started;
      const pending = servers.some((x) => x && x.status === 'pending');
      const sig = JSON.stringify(servers.map((x) => [x && x.name, x && x.status, (x && Array.isArray(x.tools)) ? x.tools.length : 0]));
      steady = sig === lastSig ? steady + 1 : 0;
      lastSig = sig;
      const acct = summarizeAccount(account);
      const fromClaudeAi = servers.some((x) => /^claude\.ai\s/i.test(String(x && x.name || '')) || /claude/i.test(String(x && (x.source || x.scope) || '')));
      // Only a Claude-account sign-in gets claude.ai connectors, so don't wait for them otherwise.
      const expectClaudeAi = !(acct && (acct.apiKey || acct.signedOut));
      const settled = !pending && steady >= 2 && elapsed >= 2500;
      if (settled && (fromClaudeAi || !expectClaudeAi || elapsed >= CONNECTOR_WAIT_MS)) { finish(result(servers)); return; }
      if (pending && elapsed >= CONNECTOR_WAIT_MS + 10000) { finish(result(servers)); return; }
      pollTimer = setTimeout(poll, POLL_MS);
    };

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
        if (!msg || msg.type !== 'control_response' || !msg.response) continue;
        const res = msg.response;
        const id = String(res.request_id || '');
        if (id === 'fruvvo-hello') {
          if (res.subtype !== 'success') { finish({ ok: false, code: 'no-control' }); return; }
          answered = true;
          account = res.response && res.response.account || null;
          poll();
        } else if (id.startsWith('fruvvo-status-')) {
          if (res.subtype !== 'success') { finish(last ? result(last) : { ok: false, code: 'no-control' }); return; }
          const servers = res.response && Array.isArray(res.response.mcpServers) ? res.response.mcpServers : [];
          onStatus(servers);
        }
      }
    });
    child.stdin.on('error', () => { /* it closed; 'close' below decides */ });
    child.stderr.on('data', (d) => { if (err.length < 20000) err += d; });
    child.on('error', (e) => finish({ ok: false, code: 'start', error: e.message }));
    child.on('close', () => finish(last ? result(last) : { ok: false, code: 'no-control', error: err.trim().slice(-300) }));
    send({ type: 'control_request', request_id: 'fruvvo-hello', request: { subtype: 'initialize' } });
  });
}

// The older way: starts Claude Code just long enough to read its start-up
// message, which lists every connector and tool, then stops it before it asks
// Claude anything.
function discoverFromInit({ bin, env, cwd, timeoutMs }) {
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
          finish({ ok: true, servers: groupTools(msg.tools, msg.mcp_servers), account: null, waiting: 0 });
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
  discover, groupStatus, summarizeAccount, clearCache, getAllowed, setAllowed, addAllowed, forget, cleanTools, TOOL_RE,
};

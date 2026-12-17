'use strict';
// Talks to Claude Code: finds the claude command on this computer, starts it
// with an argument list (never a shell string), and reads its JSON reply.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');

const isWin = process.platform === 'win32';
const HOME = os.homedir();

// What a bot may do without asking. acceptEdits lets it create and edit files
// inside its working folder (your Fruvvo folder). Reading files in that folder
// needs no approval. Anything that would need approval (editing files
// elsewhere, running programs, web requests) is refused, because nobody is
// there to click Yes. Bare "Write" or "Edit" in --allowedTools would also
// approve edits outside the folder, so they are left out on purpose.
const PERMISSION_ARGS = ['--permission-mode', 'acceptEdits'];

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const DRAFT_TIMEOUT_MS = 3 * 60 * 1000;
const WIN_MAX_COMMAND_CHARS = 30000; // Windows caps a command line near 32,767 characters.

// Claude Code sets these for programs it starts. If Claude Code started
// Fruvvo, they would make every bot look like a session nested inside that chat.
const INHERITED_SESSION_VARS = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT'];

const NOT_FOUND_TEXT =
  "I can't find Claude Code on this computer. Paste the install line from the guide " +
  'into Terminal (Mac) or PowerShell (Windows) again, then click refresh in Fruvvo.';
const TOO_LONG_TEXT =
  'That message is too long for Windows to pass to Claude Code. Attach it as a file ' +
  'with the paperclip instead, and ask the bot to read that file.';

function pathKey(env) {
  if (!isWin) return 'PATH';
  return Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'Path';
}

function extraDirs() {
  const dirs = [path.join(HOME, '.local', 'bin')];
  if (isWin) {
    if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, 'npm'));
  } else {
    dirs.push('/opt/homebrew/bin', '/usr/local/bin', path.join(HOME, '.claude', 'local'),
      '/usr/bin', '/bin', '/usr/sbin', '/sbin');
  }
  return dirs;
}

// Apps opened from Finder or the Start menu don't get your terminal's PATH,
// so add the usual install folders.
function childEnv() {
  const env = { ...process.env };
  for (const k of INHERITED_SESSION_VARS) delete env[k];
  delete env.ELECTRON_RUN_AS_NODE;
  const key = pathKey(env);
  const parts = (env[key] || '').split(path.delimiter).filter(Boolean);
  for (const d of extraDirs()) if (!parts.includes(d)) parts.push(d);
  env[key] = parts.join(path.delimiter);
  return env;
}

function pathDirs(env) {
  return (env[pathKey(env)] || '').split(path.delimiter).filter(Boolean);
}

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

function isRunnable(p) {
  if (!p || !isFile(p)) return false;
  if (isWin) return true;
  try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; }
}

// npm installs claude as claude.cmd on Windows, which a program can't start
// without a shell. Read the .cmd file to find the real program it points at.
function resolveWindowsShim(cmdFile, runtime = process.execPath) {
  let text;
  try { text = fs.readFileSync(cmdFile, 'utf8'); } catch { return null; }
  const dir = path.dirname(cmdFile);
  const targets = [...text.matchAll(/"%~?dp0%?\\([^"%]+)"/gi)].map((m) => path.join(dir, m[1]));
  for (const t of targets) {
    if (path.basename(t).toLowerCase() === 'node.exe') continue;
    if (/\.exe$/i.test(t) && isFile(t)) return { file: t, prefix: [], viaNode: false };
    if (/\.[cm]?js$/i.test(t) && isFile(t)) return { file: runtime, prefix: [t], viaNode: true };
  }
  return null;
}

// macOS and Linux: ask your own login shell where claude is, as a last resort.
function loginShellLookup() {
  return new Promise((resolve) => {
    const shellPath = process.env.SHELL && isFile(process.env.SHELL) ? process.env.SHELL : '/bin/zsh';
    if (!isFile(shellPath)) return resolve(null);
    execFile(shellPath, ['-ilc', 'command -v claude'], { timeout: 6000, env: childEnv() }, (_err, stdout) => {
      const line = String(stdout || '').trim().split(/\r?\n/).pop() || '';
      resolve(line.startsWith('/') && isRunnable(line) ? line : null);
    });
  });
}

let cached = null;

async function findClaude({ refresh = false } = {}) {
  if (cached && !refresh && isFile(cached.file)) return cached;
  cached = null;
  const env = childEnv();
  const list = [];
  if (process.env.FRUVVO_CLAUDE) list.push(process.env.FRUVVO_CLAUDE);
  if (isWin) {
    list.push(path.join(HOME, '.local', 'bin', 'claude.exe'));
    for (const d of pathDirs(env)) list.push(path.join(d, 'claude.exe'));
  } else {
    list.push(path.join(HOME, '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude',
      '/usr/local/bin/claude', path.join(HOME, '.claude', 'local', 'claude'));
    for (const d of pathDirs(env)) list.push(path.join(d, 'claude'));
  }
  for (const p of list) {
    if (/\.(cmd|bat)$/i.test(p)) continue;
    if (isRunnable(p)) return (cached = { file: p, prefix: [], viaNode: false });
  }
  if (isWin) {
    for (const d of pathDirs(env)) {
      const shim = path.join(d, 'claude.cmd');
      if (isFile(shim)) {
        const r = resolveWindowsShim(shim);
        if (r) return (cached = r);
      }
    }
  } else {
    const found = await loginShellLookup();
    if (found) return (cached = { file: found, prefix: [], viaNode: false });
  }
  return null;
}

// First message: "/<skill> <message>". Follow-ups: just the message, plus
// --resume so the bot remembers the chat. allowedTools: the connector tools
// you ticked for this bot (see connectors.js); only mcp__ names are passed.
// What to say to Claude Code: the bot's command first, or a follow-up in the same chat.
function promptFor({ command, message, sessionId }) {
  const text = String(message || '').trim();
  if (sessionId) return text;
  return `/${command}${text ? ' ' + text : ''}`;
}

function allowedArgs(allowedTools) {
  const tools = (Array.isArray(allowedTools) ? allowedTools : []).filter((t) => /^mcp__[A-Za-z0-9_-]+$/.test(t));
  return tools.length ? ['--allowedTools', tools.join(',')] : [];
}

// The older one-shot form: the message goes on the command line, the reply comes back as one JSON.
function buildArgs({ command, message, sessionId, allowedTools = [] }) {
  let prompt = promptFor({ command, message, sessionId });
  // A message starting with "-" would be read as a command-line option.
  if (sessionId && prompt.startsWith('-')) prompt = ' ' + prompt;
  const args = ['-p', prompt, '--output-format', 'json', ...PERMISSION_ARGS, ...allowedArgs(allowedTools)];
  if (sessionId) args.push('--resume', sessionId);
  return args;
}

// How bots run: a JSON conversation over stdin and stdout. When a tool needs a
// yes (a tool you haven't ticked, or one your organization says to approve every
// time), Claude Code asks Fruvvo, and Fruvvo asks you.
function buildStreamArgs({ sessionId, allowedTools = [] }) {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--permission-prompt-tool', 'stdio', ...PERMISSION_ARGS, ...allowedArgs(allowedTools)];
  if (sessionId) args.push('--resume', sessionId);
  return args;
}

// Writing a new bot's recipe: no tools at all, so Claude can only answer with text.
function draftArgs(prompt) {
  return ['-p', prompt, '--output-format', 'json', '--tools', '', '--strict-mcp-config',
    '--no-session-persistence'];
}

function parseJson(s) {
  const t = String(s || '').trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch { /* fall through */ }
  const lines = t.split(/\r?\n/).reverse();
  for (const l of lines) {
    const x = l.trim();
    if (x.startsWith('{') || x.startsWith('[')) {
      try { return JSON.parse(x); } catch { /* keep looking */ }
    }
  }
  const i = t.indexOf('{');
  if (i > 0) { try { return JSON.parse(t.slice(i)); } catch { /* not JSON */ } }
  return null;
}

function describeSubtype(s) {
  if (s === 'error_max_turns') return 'The bot ran out of steps before it finished.';
  if (s === 'error_during_execution') return 'Something went wrong while the bot was working.';
  return 'The bot ran into a problem.';
}

function needsSignIn(text) {
  return /(not logged in|please run \/login|log ?in again|sign ?in|authenticat|invalid api key|oauth token|credential)/i.test(String(text));
}

function withHint(text) {
  if (needsSignIn(text)) {
    return text + '\n\nClick Sign in at the top of Fruvvo, finish signing in, then try again.';
  }
  if (/(usage limit|rate limit|limit reached|limit will reset)/i.test(text)) {
    return text + '\n\nBots run on your own Claude plan. Wait for the limit to reset, then try again.';
  }
  return text;
}

function parseResult(stdout, stderr, code, prevSessionId = null) {
  let obj = parseJson(stdout);
  if (Array.isArray(obj)) obj = [...obj].reverse().find((m) => m && m.type === 'result') || null;
  if (obj && typeof obj === 'object' && ('result' in obj || 'is_error' in obj || obj.type === 'result')) {
    const sessionId = obj.session_id || prevSessionId || null;
    const isError = obj.is_error === true || (typeof obj.subtype === 'string' && obj.subtype !== 'success');
    let text = typeof obj.result === 'string' ? obj.result.trim() : '';
    if (!text && Array.isArray(obj.errors) && obj.errors.length) text = obj.errors.map(String).join('\n');
    if (!text && isError) text = describeSubtype(obj.subtype);
    if (!text) text = '(The bot finished without writing a reply.)';
    // Tools the bot tried to use but wasn't allowed to (nobody was there to say yes).
    const denied = [...new Set((Array.isArray(obj.permission_denials) ? obj.permission_denials : [])
      .map((d) => d && (d.tool_name || d.toolName)).filter((n) => typeof n === 'string' && n))];
    return { isError, signIn: isError && needsSignIn(text), text: isError ? withHint(text) : text, sessionId, denied };
  }
  const raw = String(stderr || '').trim() || String(stdout || '').trim();
  const text = raw ? raw.slice(-1500) : `Claude Code stopped unexpectedly (exit code ${code}).`;
  return { isError: true, signIn: needsSignIn(text), text: withHint(text), sessionId: prevSessionId || null };
}

const running = new Map();

function terminate(child) {
  try { child.kill(isWin ? undefined : 'SIGINT'); } catch { /* already gone */ }
  const t = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      try { child.kill(isWin ? undefined : 'SIGTERM'); } catch { /* already gone */ }
    }
  }, 3000);
  if (t.unref) t.unref();
}

// Runs claude with the given arguments and returns its parsed reply.
async function exec(args, { requestId = null, sessionId = null, cwd, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const bin = await findClaude();
  if (!bin) return { isError: true, code: 'not-found', text: NOT_FOUND_TEXT, sessionId };
  if (isWin && args.join(' ').length > WIN_MAX_COMMAND_CHARS) {
    return { isError: true, code: 'too-long', text: TOO_LONG_TEXT, sessionId };
  }
  const env = childEnv();
  if (bin.viaNode) env.ELECTRON_RUN_AS_NODE = '1';

  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin.file, [...bin.prefix, ...args], {
        cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      });
    } catch (e) {
      cached = null;
      resolve({ isError: true, text: `Couldn't start Claude Code: ${e.message}`, sessionId });
      return;
    }
    if (requestId) running.set(requestId, child);
    let out = '';
    let err = '';
    let timedOut = false;
    let settled = false;
    const timer = setTimeout(() => { timedOut = true; terminate(child); }, timeoutMs);
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (requestId) running.delete(requestId);
      resolve(r);
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { if (err.length < 200000) err += d; });
    child.on('error', (e) => {
      cached = null;
      finish({ isError: true, text: `Couldn't start Claude Code (${e.code || e.message}).`, sessionId });
    });
    child.on('close', (code) => {
      if (child.fruvvoStopped) {
        const parsed = parseJson(out);
        const sid = (parsed && !Array.isArray(parsed) && parsed.session_id) || sessionId;
        finish({ isError: false, stopped: true, text: 'Stopped.', sessionId: sid || null });
        return;
      }
      if (timedOut) {
        const mins = Math.round(timeoutMs / 60000);
        finish({ isError: true, text: `No reply after ${mins} minutes, so I stopped waiting. Try a smaller request.`, sessionId });
        return;
      }
      finish(parseResult(out, err, code, sessionId));
    });
  });
}

// Anything Claude Code would ask a person about reaches Fruvvo as a
// "can_use_tool" request. Fruvvo's answer goes back on stdin. Without an
// onPermission handler every such request is refused, as before.
const NO_HANDLER = { behavior: 'deny', message: 'Nobody is here to approve this tool.' };

async function execStream(args, prompt, { requestId = null, sessionId = null, cwd, timeoutMs = DEFAULT_TIMEOUT_MS,
  onPermission = null, onPermissionDone = null } = {}) {
  const bin = await findClaude();
  if (!bin) return { isError: true, code: 'not-found', text: NOT_FOUND_TEXT, sessionId };
  const env = childEnv();
  if (bin.viaNode) env.ELECTRON_RUN_AS_NODE = '1';

  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin.file, [...bin.prefix, ...args], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      cached = null;
      resolve({ isError: true, text: `Couldn't start Claude Code: ${e.message}`, sessionId });
      return;
    }
    if (requestId) running.set(requestId, child);
    let buf = '';
    let err = '';
    let tail = '';
    let result = null;
    let sid = sessionId;
    let timedOut = false;
    let settled = false;
    const asks = new Set(); // permission requests still waiting for an answer
    const declined = new Set(); // tools the person said no to in this run
    const timer = setTimeout(() => { timedOut = true; terminate(child); }, timeoutMs);
    const send = (o) => { try { child.stdin.write(JSON.stringify(o) + '\n'); } catch { /* it closed */ } };
    const closeInput = () => { try { child.stdin.end(); } catch { /* already closed */ } };
    const endAsks = () => {
      for (const id of asks) { try { if (onPermissionDone) onPermissionDone(id); } catch { /* window gone */ } }
      asks.clear();
    };
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (requestId) running.delete(requestId);
      endAsks();
      resolve(r);
    };

    const answer = async (msg) => {
      const req = msg.request || {};
      const id = String(msg.request_id || '');
      if (req.subtype !== 'can_use_tool') {
        send({ type: 'control_response', response: { subtype: 'error', request_id: id, error: 'Not supported by Fruvvo' } });
        return;
      }
      const ask = {
        id: `${requestId || 'run'}:${id}`,
        tool: String(req.tool_name || ''),
        input: req.input && typeof req.input === 'object' ? req.input : {},
        reason: reasonText(req.decision_reason) || (typeof req.description === 'string' ? req.description : ''),
        title: typeof req.title === 'string' ? req.title : '',
      };
      let decision = NO_HANDLER;
      if (onPermission) {
        asks.add(ask.id);
        try { decision = (await onPermission(ask)) || NO_HANDLER; } catch { decision = NO_HANDLER; }
        asks.delete(ask.id);
      }
      if (settled) return;
      if (decision.behavior === 'allow') {
        send({ type: 'control_response', response: { subtype: 'success', request_id: id,
          response: { behavior: 'allow', updatedInput: ask.input } } });
      } else {
        if (decision.byPerson) declined.add(ask.tool);
        send({ type: 'control_response', response: { subtype: 'success', request_id: id,
          response: { behavior: 'deny', message: decision.message || NO_HANDLER.message } } });
      }
    };

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdin.on('error', () => { /* it closed; 'close' decides */ });
    child.stdout.on('data', (d) => {
      buf += d;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg = null;
        if (line.startsWith('{')) { try { msg = JSON.parse(line); } catch { /* not JSON */ } }
        if (!msg) { if (tail.length < 20000) tail += line + '\n'; continue; }
        if (msg.session_id) sid = msg.session_id;
        if (msg.type === 'control_request') { answer(msg); continue; }
        if (msg.type === 'result') {
          result = msg;
          // The turn is over: no more messages, so Claude Code can exit.
          closeInput();
          const t = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) terminate(child); }, 5000);
          if (t.unref) t.unref();
        }
      }
    });
    child.stderr.on('data', (d) => { if (err.length < 200000) err += d; });
    child.on('error', (e) => {
      cached = null;
      finish({ isError: true, text: `Couldn't start Claude Code (${e.code || e.message}).`, sessionId });
    });
    child.on('close', (code) => {
      if (child.fruvvoStopped && !result) {
        finish({ isError: false, stopped: true, text: 'Stopped.', sessionId: sid || null });
        return;
      }
      if (timedOut && !result) {
        const mins = Math.round(timeoutMs / 60000);
        finish({ isError: true, text: `No reply after ${mins} minutes, so I stopped waiting. Try a smaller request.`, sessionId });
        return;
      }
      const r = parseResult(result ? JSON.stringify(result) : tail, err, code, sid);
      // Don't offer "Allow and try again" for a tool you just said no to.
      if (Array.isArray(r.denied) && declined.size) r.denied = r.denied.filter((t) => !declined.has(t));
      finish(r);
    });

    send({ type: 'user', session_id: '', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'text', text: prompt }] } });
  });
}

function reasonText(r) {
  if (!r) return '';
  if (typeof r === 'string') return r.slice(0, 300);
  if (typeof r === 'object') {
    const t = r.reason || r.message || r.description || r.title;
    if (typeof t === 'string') return t.slice(0, 300);
  }
  return '';
}

function run({ requestId, command, message, sessionId = null, allowedTools = [], cwd, timeoutMs = DEFAULT_TIMEOUT_MS,
  onPermission = null, onPermissionDone = null }) {
  return execStream(buildStreamArgs({ sessionId, allowedTools }), promptFor({ command, message, sessionId }),
    { requestId, sessionId, cwd, timeoutMs, onPermission, onPermissionDone });
}

function draft({ requestId, prompt, cwd = os.tmpdir(), timeoutMs = DRAFT_TIMEOUT_MS }) {
  return exec(draftArgs(prompt), { requestId, cwd, timeoutMs });
}

// Is Claude Code installed, and are you signed in? Uses `claude auth status`,
// which exits 0 when signed in and 1 when not.
async function authStatus() {
  const bin = await findClaude({ refresh: true });
  if (!bin) return { found: false, loggedIn: false };
  const env = childEnv();
  if (bin.viaNode) env.ELECTRON_RUN_AS_NODE = '1';
  return new Promise((resolve) => {
    execFile(bin.file, [...bin.prefix, 'auth', 'status'], { env, timeout: 15000, windowsHide: true },
      (err, stdout) => {
        const info = parseJson(stdout) || {};
        const code = err ? (typeof err.code === 'number' ? err.code : null) : 0;
        let loggedIn = null; // null: couldn't tell (for example an older Claude Code)
        if (code === 0) loggedIn = info.authMethod ? info.authMethod !== 'none' : true;
        else if (code === 1) loggedIn = false;
        resolve({ found: true, loggedIn, method: info.authMethod || null, path: bin.file });
      });
  });
}

function stop(requestId) {
  const child = running.get(requestId);
  if (!child) return false;
  child.fruvvoStopped = true;
  terminate(child);
  return true;
}

function stopAll() {
  for (const child of running.values()) {
    child.fruvvoStopped = true;
    try { child.kill(); } catch { /* already gone */ }
  }
}

module.exports = {
  run, draft, exec, execStream, stop, stopAll, authStatus, findClaude, buildArgs, buildStreamArgs, promptFor, draftArgs, parseResult,
  parseJson, childEnv, resolveWindowsShim, needsSignIn, PERMISSION_ARGS,
};

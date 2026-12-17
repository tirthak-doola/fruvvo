'use strict';
(() => {
  const api = window.fruvvo;
  const $ = (id) => document.getElementById(id);

  const PALETTE = ['#F9C800', '#4F8FF6', '#40E86F', '#FFA5BB', '#FFA66B', '#B9A4F5', '#7CC4F5', '#6FD6B0'];
  const INK = '#141413';
  const VIEWS = ['grid', 'chat', 'build', 'edit', 'conn'];

  const IDEAS = [
    ['Meeting notes', 'When I paste meeting notes, list the decisions, then the action items with the owner and due date for each, then write a 3-line summary I can post in Slack.'],
    ['Customer replies', "When I paste a customer's message, draft a friendly, clear reply. If I haven't given you a fact you need, ask me one question first. Never promise dates, fees or outcomes."],
    ['Spreadsheet checker', 'When I give you a CSV file, check it for blank cells, duplicate rows and dates in the wrong format. Reply with a short list of problems, by row number.'],
    ['Weekly update', 'When I paste rough notes about my week, turn them into a short update with three sections: Done, Next, and Blocked. Keep each point to one line.'],
  ];

  const state = {
    bots: [], view: 'grid', bot: null, chats: new Map(), info: null, colors: new Map(),
    auth: null, build: { stage: 'form', requestId: null, slug: null }, editFolder: null,
    conn: null, teams: null, teamDone: false, flash: null,
  };

  // ---------- helpers ----------
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function button(cls, text, onClick) {
    const b = el('button', cls, text);
    b.type = 'button';
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }
  function hash(s) {
    let h = 2166136261;
    for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  // Each bot's color comes from its name. If two bots would share a color, the
  // later one (A to Z) takes the next free color, so the crew stays easy to tell apart.
  function assignColors(bots) {
    const used = new Set();
    state.colors = new Map();
    for (const b of [...bots].sort((a, c) => a.name.localeCompare(c.name))) {
      let i = hash(b.name.toLowerCase()) % PALETTE.length;
      for (let k = 0; k < PALETTE.length && used.has(i); k++) i = (i + 1) % PALETTE.length;
      used.add(i);
      state.colors.set(b.name, PALETTE[i]);
    }
  }
  function colorFor(name) {
    return state.colors.get(name) || PALETTE[hash(String(name).toLowerCase()) % PALETTE.length];
  }
  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const f = (c) => Math.round(amt >= 0 ? c + (255 - c) * amt : c * (1 + amt));
    return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
  }
  // Short forms stay in capitals: "ticket-qa" -> "Ticket QA", "sop-writer" -> "SOP Writer".
  const UPPER = new Set(['qa', 'sop', 'l10', 'ein', 'csv', 'kpi', 'irs', 'itin', 'llc', 'crm', 'ai', 'hr', 'cs', 'faq', 'pdf', 'id']);
  function displayName(name) {
    return String(name).split(/[-_\s]+/).filter(Boolean)
      .map((w) => (UPPER.has(w.toLowerCase()) ? w.toUpperCase() : w.toLowerCase() === 'sops' ? 'SOPs' : w[0].toUpperCase() + w.slice(1)))
      .join(' ');
  }
  let uid = 0;
  // A round, friendly face. The color and small details come from the bot's name.
  function faceSVG(name, color) {
    const c = color || colorFor(name);
    const h = hash(name);
    const eyeRy = (h >> 3) % 2 ? 3.6 : 3;
    const smile = 6 + ((h >> 5) % 3);
    const id = 'fg' + (++uid);
    return `<svg viewBox="0 0 48 48" aria-hidden="true">
<defs><linearGradient id="${id}" x1="0" y1="0" x2=".35" y2="1"><stop offset="0" stop-color="${shade(c, 0.38)}"/><stop offset="1" stop-color="${c}"/></linearGradient></defs>
<circle cx="24" cy="24" r="21" fill="url(#${id})" stroke="${shade(c, -0.25)}" stroke-width=".9"/>
<ellipse cx="15" cy="12.5" rx="5.5" ry="3" fill="#fff" opacity=".38" transform="rotate(-28 15 12.5)"/>
<circle cx="11.5" cy="28.5" r="2.7" fill="#fff" opacity=".28"/><circle cx="36.5" cy="28.5" r="2.7" fill="#fff" opacity=".28"/>
<g class="eyes" fill="${INK}"><ellipse cx="17" cy="21" rx="2.6" ry="${eyeRy}"/><ellipse cx="31" cy="21" rx="2.6" ry="${eyeRy}"/>
<circle cx="17.9" cy="19.7" r=".9" fill="#fff"/><circle cx="31.9" cy="19.7" r=".9" fill="#fff"/></g>
<path d="M${24 - smile} 29.5q${smile} ${(smile * 0.85).toFixed(2)} ${smile * 2} 0" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>
</svg>`;
  }
  // Fruvvo's own face, the same as the app icon: a little fruit with a leaf.
  function logoSVG() {
    const id = 'lg' + (++uid);
    return `<svg viewBox="0 0 48 48" aria-hidden="true">
<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE87A"/><stop offset="1" stop-color="#F9C800"/></linearGradient></defs>
<path d="M24 11.8L25.5 5.9" stroke="#6B4A1E" stroke-width="2.3" stroke-linecap="round"/>
<path d="M-6.75 0Q0-7.1 6.75 0Q0 7.1-6.75 0Z" fill="#40E86F" transform="translate(31.5 7.6) rotate(-28.6)"/>
<circle cx="24" cy="28.3" r="18.3" fill="url(#${id})" stroke="#ECB100" stroke-width=".9"/>
<ellipse cx="16.5" cy="19.3" rx="4.1" ry="2.2" fill="#fff" opacity=".55" transform="rotate(-34 16.5 19.3)"/>
<ellipse cx="13.5" cy="33.5" rx="3.2" ry="2.1" fill="#FF86AD" opacity=".8"/><ellipse cx="34.5" cy="33.5" rx="3.2" ry="2.1" fill="#FF86AD" opacity=".8"/>
<circle cx="18" cy="29" r="2.8" fill="${INK}"/><circle cx="30" cy="29" r="2.8" fill="${INK}"/>
<circle cx="18.9" cy="27.95" r="1.05" fill="#fff"/><circle cx="30.9" cy="27.95" r="1.05" fill="#fff"/>
<path d="M20.7 33.35A3.55 3.55 0 0 0 27.3 33.35" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>
</svg>`;
  }
  function dots(color) {
    const d = el('span', 'dots');
    d.style.setProperty('--c', color);
    d.append(el('i'), el('i'), el('i'));
    return d;
  }
  function newRequestId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  // ---------- tiny, safe markdown for bot replies ----------
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function inline(raw) {
    const codes = [];
    let s = esc(raw).replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/__([^_]+)__/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<em>$2</em>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
  }
  const RE = {
    fence: /^\s*```/,
    heading: /^\s{0,3}(#{1,6})\s+(.*)$/,
    ul: /^\s*[-*•]\s+(.*)$/,
    ol: /^\s*\d+[.)]\s+(.*)$/,
    hr: /^\s*([-*_])(\s*\1){2,}\s*$/,
    quote: /^\s*>\s?(.*)$/,
    tableRow: /^\s*\|.*\|\s*$/,
    tableSep: /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/,
  };
  function cells(row) { return row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim()); }
  function isBlockStart(line, next) {
    return RE.fence.test(line) || RE.heading.test(line) || RE.ul.test(line) || RE.ol.test(line) ||
      RE.hr.test(line) || RE.quote.test(line) || (RE.tableRow.test(line) && next != null && RE.tableSep.test(next));
  }
  function renderMarkdown(md) {
    const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
    let html = '';
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      if (RE.fence.test(line)) {
        const code = [];
        i++;
        while (i < lines.length && !RE.fence.test(lines[i])) code.push(lines[i++]);
        i++;
        html += `<pre><code>${esc(code.join('\n'))}</code></pre>`;
        continue;
      }
      if (RE.tableRow.test(line) && i + 1 < lines.length && RE.tableSep.test(lines[i + 1])) {
        const head = cells(line);
        i += 2;
        let body = '';
        while (i < lines.length && RE.tableRow.test(lines[i])) {
          body += '<tr>' + cells(lines[i]).map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>';
          i++;
        }
        html += `<div class="tablewrap"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
        continue;
      }
      const m = line.match(RE.heading);
      if (m) { html += `<p class="h">${inline(m[2])}</p>`; i++; continue; }
      if (RE.hr.test(line)) { html += '<hr>'; i++; continue; }
      if (RE.ul.test(line) || RE.ol.test(line)) {
        const ordered = !RE.ul.test(line);
        const re = ordered ? RE.ol : RE.ul;
        let items = '';
        while (i < lines.length && re.test(lines[i])) {
          let text = lines[i].match(re)[1];
          i++;
          while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !RE.ul.test(lines[i]) && !RE.ol.test(lines[i])) {
            text += ' ' + lines[i].trim();
            i++;
          }
          items += `<li>${inline(text)}</li>`;
        }
        html += ordered ? `<ol>${items}</ol>` : `<ul>${items}</ul>`;
        continue;
      }
      if (RE.quote.test(line)) {
        const q = [];
        while (i < lines.length && RE.quote.test(lines[i])) q.push(lines[i++].match(RE.quote)[1]);
        html += `<blockquote>${q.map(inline).join('<br>')}</blockquote>`;
        continue;
      }
      const para = [];
      do { para.push(lines[i]); i++; } while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i], lines[i + 1]));
      html += `<p>${para.map(inline).join('<br>')}</p>`;
    }
    return html;
  }

  // ---------- views ----------
  function showView(name) {
    state.view = name;
    for (const v of VIEWS) $(`${v}-view`).hidden = v !== name;
  }

  // ---------- sign-in banner ----------
  async function checkAuth() {
    try { state.auth = await api.status(); } catch { state.auth = null; }
    renderBanner();
  }

  function renderBanner() {
    const b = $('banner');
    const info = state.info || {};
    const auth = state.auth;
    b.textContent = '';
    b.className = 'banner';
    const msg = el('span', 'msg');
    if (auth && auth.found === false) {
      msg.append(el('b', null, "Claude Code isn't installed. "),
        document.createTextNode('Paste the install line from the guide again, then click refresh.'));
      b.append(msg);
    } else if (auth && auth.loggedIn === false) {
      msg.append(el('b', null, 'Sign in to wake your bots. '),
        document.createTextNode('It opens your browser; it takes a minute.'));
      b.append(msg, button('btn primary', 'Sign in', signIn));
    } else if (info.error) {
      msg.append(el('b', null, "Couldn't read your bots. "), document.createTextNode(info.error));
      b.append(msg);
    } else if (waitingAsk()) {
      const w = waitingAsk();
      b.className = 'banner info';
      msg.append(el('b', null, `${displayName(w.bot.name)} needs your OK. `), document.createTextNode('It wants to use an app.'));
      b.append(msg, button('btn primary', 'Open chat', () => openChat(w.bot)));
    } else if (state.flash) {
      b.className = 'banner info';
      if (state.flash.title) msg.append(el('b', null, state.flash.title));
      msg.append(document.createTextNode(state.flash.text));
      if (state.flash.action) b.append(msg, button('btn primary', state.flash.action.label, () => { const f = state.flash.action.fn; state.flash = null; renderBanner(); f(); }));
      else b.append(msg);
      b.append(button('btn', 'OK', () => { state.flash = null; renderBanner(); }));
    } else if (info.setup && info.setup.addedBots && info.setup.addedBots.length && !info.setup.needsTeam &&
      !state.teamDone && !state.welcomed) {
      b.className = 'banner info';
      msg.append(el('b', null, 'Welcome! '),
        document.createTextNode('Your example bots are ready. Try Tally with "Run on orders.csv", or click New bot.'));
      b.append(msg, button('btn', 'OK', () => { state.welcomed = true; renderBanner(); }));
    } else {
      b.hidden = true;
      return;
    }
    b.hidden = false;
  }

  let authPoll = null;
  async function signIn() {
    const r = await api.signIn();
    if (!r || r.ok === false) {
      const b = $('banner');
      b.textContent = '';
      b.append(el('span', 'msg', "Couldn't open the sign-in window. Open Terminal (Mac) or PowerShell (Windows), type claude auth login, and press Return."));
      return;
    }
    // Check every few seconds until sign-in is done.
    clearInterval(authPoll);
    let tries = 0;
    authPoll = setInterval(async () => {
      tries++;
      await checkAuth();
      if ((state.auth && state.auth.loggedIn) || tries > 60) clearInterval(authPoll);
    }, 4000);
  }

  // ---------- grid ----------
  function chatFor(bot) {
    if (!state.chats.has(bot.command)) {
      state.chats.set(bot.command, { sessionId: null, messages: [], busy: false, requestId: null, startedAt: 0, asks: [] });
    }
    return state.chats.get(bot.command);
  }

  async function loadBots(refresh) {
    const btn = $('refresh');
    btn.classList.remove('spin');
    void btn.offsetWidth;
    if (refresh) btn.classList.add('spin');
    try {
      state.info = await api.listBots();
      state.bots = (state.info && state.info.bots) || [];
      assignColors(state.bots);
    } catch (e) {
      state.info = { bots: [], error: String(e && e.message ? e.message : e) };
      state.bots = [];
    }
    if (state.view === 'grid') renderGrid();
    if (refresh || !state.auth) checkAuth();
  }

  // ---------- which team are you on? (first start) ----------
  async function teams() {
    if (!state.teams) {
      try { const r = await api.listTeams(); state.teams = (r && r.teams) || []; } catch { state.teams = []; }
    }
    return state.teams;
  }

  async function renderPicker() {
    const p = $('picker');
    const setup = (state.info && state.info.setup) || {};
    if (!setup.needsTeam || state.teamDone) { p.hidden = true; return; }
    const list = await teams();
    if (!list.length) { p.hidden = true; return; }
    p.textContent = '';
    p.append(el('p', 'pk-title', 'Which team are you on?'),
      el('p', 'pk-sub', "I'll add example bots that fit your work. Tally is already here for everyone."));
    const chips = el('div', 'pk-chips');
    for (const t of list) chips.append(button('chip', t.label, () => pickTeam(t)));
    p.append(chips, button('link pk-skip', 'Skip for now', () => pickTeam(null)));
    p.hidden = false;
  }

  async function pickTeam(team) {
    let r;
    try { r = await api.chooseTeam(team ? team.id : ''); } catch { r = null; }
    state.teamDone = true;
    if (team) {
      const names = ((r && r.added) || []).filter((n) => n !== 'tally').map(displayName);
      state.flash = {
        title: 'Welcome! ',
        text: `${names.length ? names.join(', ') + ' joined Tally. ' : ''}Try Tally with "Run on orders.csv", or click New bot.`,
      };
    }
    await loadBots(false);
  }

  function renderGrid() {
    renderBanner();
    renderPicker();
    const grid = $('grid');
    grid.textContent = '';
    for (const bot of state.bots) {
      const tile = button('tile');
      tile.title = bot.description || bot.name;
      const face = el('span', 'face');
      face.innerHTML = faceSVG(bot.name);
      const busy = el('span', 'busy-dot');
      busy.append(dots(colorFor(bot.name)));
      tile.append(face, el('b', null, displayName(bot.name)), el('span', 'desc', bot.description || 'No description yet.'), busy);
      if (chatFor(bot).busy) tile.classList.add('busy');
      tile.addEventListener('click', () => openChat(bot));
      grid.append(tile);
    }
    const add = button('tile add', null, openBuilder);
    add.id = 'new-bot';
    add.append(el('span', 'plus', '+'), el('b', null, 'New bot'), el('span', 'desc', 'Describe a job. Claude writes the recipe.'));
    grid.append(add);
    const n = state.bots.length;
    $('count').textContent = `${n} bot${n === 1 ? '' : 's'}`;
  }

  // ---------- chat ----------
  function openChat(bot) {
    state.bot = bot;
    showView('chat');
    $('chat-face').innerHTML = faceSVG(bot.name);
    $('chat-name').textContent = displayName(bot.name);
    $('chat-desc').textContent = bot.description || '';
    $('chat-desc').title = bot.description || '';
    $('input').placeholder = `Ask ${displayName(bot.name)} something...`;
    renderMessages();
    updateComposer();
    $('input').focus();
  }

  function backToGrid() {
    showView('grid');
    state.bot = null;
    renderGrid();
    const first = document.querySelector('.tile');
    if (first) first.focus();
  }

  function bubble(m, color) {
    const cls = m.role === 'me' ? 'bub me' : 'bub bot' + (m.error ? ' err' : '') + (m.note ? ' note' : '');
    const d = el('div', cls);
    if (m.role === 'me' || m.error || m.note) d.textContent = m.text;
    else d.innerHTML = renderMarkdown(m.text);
    if (m.role !== 'me') d.style.setProperty('--c', color);
    if (m.signIn) {
      const row = el('div', 'actions-row');
      row.append(button('btn primary', 'Sign in', signIn));
      d.append(row);
    }
    if (m.denied && m.denied.length && state.bot) {
      const apps = m.denied.filter((t) => t.startsWith('mcp__'));
      const other = m.denied.filter((t) => !t.startsWith('mcp__'));
      if (apps.length) {
        const box = el('div', 'denied');
        box.append(el('p', null, `${displayName(state.bot.name)} wasn't allowed to use ${apps.map(prettyTool).join(', ')}.`));
        const row = el('div', 'actions-row');
        row.append(button('btn primary', 'Allow and try again', () => allowAndRetry(m, apps)),
          button('btn', 'Connections', () => openConnections(state.bot)));
        box.append(row);
        d.append(box);
      }
      if (other.length) d.append(el('p', 'denied-note', `Fruvvo doesn't let bots ${describeBlocked(other)}.`));
    }
    return d;
  }

  // "mcp__claude_ai_HubSpot__search_crm_objects" -> "HubSpot: search crm objects"
  function prettyTool(name) {
    const m = String(name).match(/^mcp__(.+?)__(.+)$/);
    if (!m) return name;
    const app = m[1].replace(/^claude_ai_/, '').replace(/_+/g, ' ').trim();
    return `${app}: ${m[2].replace(/_+/g, ' ')}`;
  }

  // A bot wants an app tool that needs your yes. Shown in its chat while it waits.
  function askCard(a, bot, chat) {
    const m = String(a.tool).match(/^mcp__(.+?)__(.+)$/);
    const app = m ? m[1].replace(/^claude_ai_/, '').replace(/_+/g, ' ').trim() : a.tool;
    const what = m ? m[2].replace(/_+/g, ' ') : '';
    const d = el('div', 'bub bot ask');
    d.style.setProperty('--c', colorFor(bot.name));
    d.append(el('p', 'ask-h', `${displayName(bot.name)} wants to use ${app}`));
    if (what) d.append(el('p', 'ask-tool', what));
    if (a.kind === 'write') d.append(el('p', 'ask-warn', `This can change things in ${app}.`));
    if (a.everyTime) d.append(el('p', 'ask-note', 'Your organization asks you to approve each use of this tool.'));
    const row = el('div', 'actions-row');
    const answer = (how) => {
      for (const b of row.querySelectorAll('button')) b.disabled = true;
      chat.asks = (chat.asks || []).filter((x) => x.id !== a.id);
      if (how === 'always') bot.allowedCount = (bot.allowedCount || 0) + 1;
      api.answerPermission(a.id, how);
      if (state.bot === bot && state.view === 'chat') renderMessages();
    };
    row.append(button('btn primary', 'Allow', () => answer('once')));
    if (!a.everyTime) row.append(button('btn', 'Always allow', () => answer('always')));
    row.append(button('btn', "Don't allow", () => answer('deny')));
    d.append(row);
    return d;
  }

  function onAsk(a) {
    const chat = a && state.chats.get(a.bot);
    if (!chat || chat.requestId !== a.requestId) { if (a && a.id) api.answerPermission(a.id, 'deny'); return; }
    chat.asks = [...(chat.asks || []), a];
    const bot = state.bots.find((b) => b.command === a.bot);
    if (state.view === 'chat' && state.bot && state.bot.command === a.bot) renderMessages();
    else if (bot) renderBanner();
  }

  // A bot (not the one on screen) waiting for your yes.
  function waitingAsk() {
    for (const [command, chat] of state.chats) {
      if (!chat.busy || !(chat.asks || []).length) continue;
      if (state.view === 'chat' && state.bot && state.bot.command === command) continue;
      const bot = state.bots.find((b) => b.command === command);
      if (bot) return { bot };
    }
    return null;
  }

  function onAskDone(id) {
    let changed = false;
    for (const chat of state.chats.values()) {
      const before = (chat.asks || []).length;
      chat.asks = (chat.asks || []).filter((x) => x.id !== id);
      if (chat.asks.length !== before) changed = true;
    }
    if (changed) renderBanner();
    if (changed && state.view === 'chat') renderMessages();
  }

  function describeBlocked(tools) {
    const out = new Set();
    for (const t of tools) {
      if (/^(Bash|PowerShell)/.test(t)) out.add('run programs');
      else if (/^Web(Fetch|Search)/.test(t)) out.add('browse the web');
      else if (/^(Write|Edit|NotebookEdit|MultiEdit)/.test(t)) out.add('change files outside your Fruvvo folder');
      else out.add(`use ${t}`);
    }
    return [...out].join(' or ');
  }

  async function allowAndRetry(m, tools) {
    const bot = state.bot;
    if (!bot) return;
    const r = await api.addConnections({ folder: bot.folder, tools });
    if (!r || r.ok === false) return;
    m.denied = null;
    bot.allowedCount = (r.allowed || []).length;
    const chat = chatFor(bot);
    if (chat.busy) { renderMessages(); return; }
    $('input').value = 'I allowed that tool for you now. Please try again.';
    send();
  }

  let thinkTimer = null;
  function thinkingBubble(bot, chat) {
    const color = colorFor(bot.name);
    const d = el('div', 'bub bot thinking');
    d.style.setProperty('--c', color);
    const row = el('div', 'row');
    row.append(dots(color), document.createTextNode(`${displayName(bot.name)} is thinking...`));
    d.append(row);
    const waited = (Date.now() - chat.startedAt) / 1000;
    if (waited > 20) d.append(el('div', 'hint', 'First replies can take up to a minute.'));
    const stop = button('stop', 'Stop', () => { stop.disabled = true; api.stop(chat.requestId); });
    d.append(stop);
    return d;
  }

  function renderMessages() {
    const bot = state.bot;
    if (!bot) return;
    const box = $('bubbles');
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    const chat = chatFor(bot);
    const color = colorFor(bot.name);
    box.textContent = '';
    if (!chat.messages.length && !chat.busy) {
      const hello = el('div', 'hello');
      const f = el('span', 'face');
      f.innerHTML = faceSVG(bot.name);
      const links = el('div', 'links');
      links.append(button('chip', 'Attach a file', pickFiles), button('chip', 'Open Fruvvo folder', () => api.openFolder('work')));
      hello.append(f, el('p', null, `${displayName(bot.name)} is ready. Tell it what you need, or attach a file for it to read.`), links);
      if (bot.connectors && !bot.allowedCount) {
        const apps = bot.connectors.replace(/\([^)]*\)/g, '').replace(/\s+,/g, ',').trim();
        hello.append(el('p', 'hint', `${displayName(bot.name)} works with ${apps}. Allow them first.`));
        links.prepend(button('chip strong', 'Set up connections', () => openConnections(bot)));
      }
      box.append(hello);
    }
    for (const m of chat.messages) box.append(bubble(m, color));
    if (chat.busy) for (const a of chat.asks || []) box.append(askCard(a, bot, chat));
    if (chat.busy) box.append(thinkingBubble(bot, chat));
    if (atBottom || chat.busy || chat.justAnswered) box.scrollTop = box.scrollHeight;
    chat.justAnswered = false;
    clearInterval(thinkTimer);
    if (chat.busy) {
      thinkTimer = setInterval(() => {
        if (state.bot === bot && chat.busy && (Date.now() - chat.startedAt) > 20000 && !box.querySelector('.thinking .hint')) {
          renderMessages();
        }
      }, 2000);
    }
  }

  function updateComposer() {
    const chat = state.bot ? chatFor(state.bot) : null;
    const busy = !!(chat && chat.busy);
    $('send').disabled = busy || !$('input').value.trim();
    $('new-chat').disabled = busy || !(chat && chat.messages.length);
  }

  function autosize() {
    const t = $('input');
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight + 2, 112) + 'px';
  }

  async function send() {
    const bot = state.bot;
    if (!bot) return;
    const chat = chatFor(bot);
    const input = $('input');
    const text = input.value.trim();
    if (chat.busy || !text) return;
    input.value = '';
    autosize();
    chat.messages.push({ role: 'me', text });
    chat.busy = true;
    chat.requestId = newRequestId();
    chat.startedAt = Date.now();
    renderMessages();
    updateComposer();
    let res;
    try {
      res = await api.send({ requestId: chat.requestId, command: bot.command, message: text, sessionId: chat.sessionId });
    } catch (e) {
      res = { isError: true, text: 'Something went wrong talking to the bot: ' + (e && e.message ? e.message : e) };
    }
    res = res || { isError: true, text: 'No reply.' };
    chat.busy = false;
    chat.requestId = null;
    if (res.sessionId) chat.sessionId = res.sessionId;
    if (res.stopped) chat.messages.push({ role: 'bot', note: true, text: 'Stopped.' });
    else {
      chat.messages.push({
        role: 'bot', text: res.text || res.error || '', error: !!(res.isError || res.ok === false),
        signIn: !!res.signIn, denied: Array.isArray(res.denied) ? res.denied : [],
      });
    }
    if (res.signIn) checkAuth();
    chat.justAnswered = true;
    if (state.view === 'chat' && state.bot === bot) {
      renderMessages();
      updateComposer();
    } else if (state.view === 'grid') {
      renderGrid();
    }
  }

  // ---------- attaching files ----------
  function addFilesToMessage(result) {
    if (!result || result.ok === false) return;
    const names = result.names || [];
    const input = $('input');
    if (names.length) {
      const list = names.length === 1 ? names[0] : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
      const line = `Use ${list}.`;
      input.value = input.value.trim() ? `${input.value.trim()}\n${line}` : `${line} `;
      autosize();
      updateComposer();
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
    if (result.skipped && result.skipped.length && state.bot) {
      const chat = chatFor(state.bot);
      chat.messages.push({ role: 'bot', note: true, text: 'Not attached: ' + result.skipped.map((s) => `${s.file} (${s.why})`).join(', ') });
      renderMessages();
    }
  }

  async function pickFiles() {
    addFilesToMessage(await api.pickFiles());
  }

  function setupDrop() {
    const view = $('chat-view');
    let depth = 0;
    const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    view.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      depth++;
      view.classList.add('chat-drag');
      $('drop-hint').hidden = false;
    });
    view.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (!depth) { view.classList.remove('chat-drag'); $('drop-hint').hidden = true; }
    });
    view.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    view.addEventListener('drop', async (e) => {
      e.preventDefault();
      depth = 0;
      view.classList.remove('chat-drag');
      $('drop-hint').hidden = true;
      const paths = [...(e.dataTransfer.files || [])].map((f) => api.pathForFile(f)).filter(Boolean);
      if (paths.length) addFilesToMessage(await api.importFiles(paths));
    });
    // Dropping anywhere else must never open the file in the panel.
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', (e) => e.preventDefault());
  }

  // ---------- new bot ----------
  function setBuildStage(stage) {
    state.build.stage = stage;
    const review = stage === 'review';
    $('build-form').hidden = review;
    $('build-review').hidden = !review;
    $('build-alt').hidden = !review;
    const go = $('build-go');
    go.textContent = review ? 'Save bot' : 'Write my bot';
    go.disabled = stage === 'drafting';
    $('bot-name').disabled = stage === 'drafting';
    $('bot-job').disabled = stage === 'drafting';
  }

  function setStatus(id, kind, content) {
    const s = $(id);
    s.textContent = '';
    if (!kind) { s.hidden = true; return; }
    s.className = 'status' + (kind === 'err' ? ' err' : kind === 'work' ? ' work' : '');
    if (typeof content === 'string') s.textContent = content;
    else s.append(...content);
    s.hidden = false;
  }

  function updateBuildFace() {
    const name = $('bot-name').value.trim() || 'new bot';
    $('build-face').innerHTML = faceSVG(name.toLowerCase(), PALETTE[hash(name.toLowerCase()) % PALETTE.length]);
  }

  function openBuilder() {
    state.build = { stage: 'form', requestId: null, slug: null };
    $('bot-name').value = '';
    $('bot-job').value = '';
    $('name-hint').textContent = 'One short word works best.';
    $('name-hint').className = 'hint';
    $('build-title').textContent = 'New bot';
    $('build-teams').hidden = true;
    setStatus('build-status', null);
    setBuildStage('form');
    updateBuildFace();
    showView('build');
    $('bot-name').focus();
  }

  let nameTimer = null;
  function onNameInput() {
    updateBuildFace();
    clearTimeout(nameTimer);
    const v = $('bot-name').value;
    nameTimer = setTimeout(async () => {
      if (!v.trim()) { $('name-hint').textContent = 'One short word works best.'; $('name-hint').className = 'hint'; return; }
      const r = await api.checkName(v);
      if (!r) return;
      $('name-hint').textContent = r.ok ? `You'll run it as /${r.slug}.` : r.error;
      $('name-hint').className = r.ok ? 'hint' : 'hint bad';
    }, 250);
  }

  async function writeBot() {
    const name = $('bot-name').value;
    const job = $('bot-job').value;
    if (!name.trim()) { $('bot-name').focus(); setStatus('build-status', 'err', 'Give your bot a name first.'); return; }
    if (job.trim().length < 15) { $('bot-job').focus(); setStatus('build-status', 'err', 'Describe the job in a sentence or two: what you give it and what it should give back.'); return; }
    state.build.requestId = newRequestId();
    setBuildStage('drafting');
    const row = el('div', 'row');
    row.append(dots('#F9C800'), document.createTextNode('Claude is writing the recipe. This takes up to a minute...'));
    const stop = button('stop', 'Stop', () => { stop.disabled = true; api.stop(state.build.requestId); });
    setStatus('build-status', 'work', [row, stop]);
    let r;
    try { r = await api.draft({ requestId: state.build.requestId, name, job }); } catch (e) { r = { ok: false, error: String(e && e.message ? e.message : e), canUseSimple: true }; }
    state.build.requestId = null;
    if (r && r.ok) {
      showReview(r);
      return;
    }
    setBuildStage('form');
    if (r && r.stopped) { setStatus('build-status', null); return; }
    const parts = [el('div', null, (r && r.error) || 'Something went wrong.')];
    const links = el('div', 'links');
    if (r && r.signIn) links.append(button('btn primary', 'Sign in', signIn));
    if (r && r.canUseSimple) links.append(button('btn', 'Use a simple recipe instead', useSimple));
    if (links.children.length) parts.push(links);
    setStatus('build-status', 'err', parts);
  }

  async function useSimple() {
    const r = await api.simple({ name: $('bot-name').value, job: $('bot-job').value });
    if (r && r.ok) showReview(r);
    else setStatus('build-status', 'err', (r && r.error) || 'Something went wrong.');
  }

  function showReview(r) {
    state.build.slug = r.slug;
    state.build.connectors = r.connectors || '';
    const apps = $('bot-apps');
    apps.hidden = !state.build.connectors;
    apps.textContent = state.build.connectors
      ? `Works with: ${state.build.connectors}. After saving, allow them with the plug button in the chat.` : '';
    $('bot-desc').value = r.description || '';
    $('bot-body').value = r.body || '';
    $('build-title').textContent = displayName(r.slug);
    setStatus('build-status', null);
    setBuildStage('review');
    $('bot-body').scrollTop = 0;
  }

  async function saveBot() {
    const payload = {
      slug: state.build.slug, description: $('bot-desc').value, body: $('bot-body').value,
      connectors: state.build.connectors || '',
    };
    const r = await api.create(payload);
    if (!r || r.ok === false) { setStatus('build-status', 'err', (r && r.error) || "Couldn't save the bot."); return; }
    await loadBots(false);
    const bot = state.bots.find((b) => b.folder === r.folder) || state.bots.find((b) => b.command === r.command);
    if (bot) openChat(bot);
    else backToGrid();
  }

  // ---------- more ways to add bots ----------
  async function showBuildTeams() {
    const box = $('build-teams');
    if (!box.hidden) { box.hidden = true; return; }
    const list = await teams();
    box.textContent = '';
    box.append(el('span', 'lab', 'Pick a team. Bots you already have are skipped.'));
    for (const t of list) box.append(button('chip', t.label, () => addTeamBots(t)));
    box.hidden = false;
  }

  async function addTeamBots(team) {
    let r;
    try { r = await api.chooseTeam(team.id); } catch { r = null; }
    state.teamDone = true;
    const names = ((r && r.added) || []).map(displayName);
    state.flash = names.length
      ? { title: 'Added: ', text: `${names.join(', ')}.` }
      : { title: '', text: `You already have all the ${team.label.toLowerCase()} example bots.` };
    await loadBots(false);
    backToGrid();
  }

  async function importBots(fromFile) {
    let r;
    try { r = await (fromFile === true ? api.importBotFile() : api.importBots()); } catch (e) { r = { ok: false, error: String(e && e.message ? e.message : e) }; }
    if (!r || r.canceled) return;
    if (r.ok === false) { setStatus('build-status', 'err', r.error || "Couldn't add the bots."); return; }
    const parts = [];
    if (r.added && r.added.length) parts.push(`${r.added.map((a) => a.name).join(', ')}.`);
    for (const sk of r.skipped || []) parts.push(`${sk.name} ${sk.why}.`);
    for (const n of r.notes || []) parts.push(n);
    state.flash = { title: r.added && r.added.length ? 'Added: ' : '', text: parts.join(' ') };
    await loadBots(false);
    backToGrid();
  }

  // Save the bot as one file to send to a teammate.
  async function shareBot() {
    const bot = state.bot;
    if (!bot) return;
    const chat = chatFor(bot);
    let r;
    try { r = await api.shareBot(bot.folder); } catch (e) { r = { ok: false, error: String(e && e.message ? e.message : e) }; }
    chat.messages.push(r && r.ok
      ? { role: 'bot', note: true, text: `Saved ${r.name} in your Fruvvo folder, under Shared bots. Send it to a teammate on Slack or by email. They add it in Fruvvo with New bot, then From a shared file. Your Connections choices aren't in it, so they pick their own.` }
      : { role: 'bot', note: true, error: true, text: (r && r.error) || "Couldn't save the bot to share." });
    chat.justAnswered = true;
    if (state.view === 'chat' && state.bot === bot) renderMessages();
  }

  // ---------- connections: which apps a bot may use ----------
  async function openConnections(bot, opts = {}) {
    if (!bot) return;
    state.conn = { bot, folder: bot.folder, servers: [], ticks: new Set(), saved: new Set(), needs: [], open: new Set(), loading: true, result: null, query: '', showOff: false };
    $('conn-search').value = '';
    $('conn-search-wrap').hidden = true;
    $('conn-face').innerHTML = faceSVG(bot.name);
    $('conn-title').textContent = `${displayName(bot.name)}'s connections`;
    $('conn-sub').textContent = `Tick what ${displayName(bot.name)} may use`;
    showView('conn');
    await loadConnections(!!opts.refresh);
  }

  async function loadConnections(refresh) {
    const c = state.conn;
    if (!c) return;
    c.loading = true;
    renderConnections();
    let r;
    try { r = await api.loadConnections({ folder: c.folder, refresh }); } catch (e) { r = { ok: false, error: String(e && e.message ? e.message : e) }; }
    if (state.conn !== c) return;
    c.loading = false;
    c.result = r || { ok: false };
    if (r && r.ok) {
      c.servers = r.servers || [];
      c.saved = new Set(r.allowed || []);
      c.ticks = new Set(r.allowed || []);
      c.needs = r.needs || [];
      // A bot that says which apps it needs gets those ticked for you the first
      // time. Nothing is allowed until you press Save.
      if (!c.saved.size) for (const n of c.needs) for (const t of n.ticks) c.ticks.add(t);
    }
    renderConnections();
  }

  function statusLabel(s) {
    if (s.status === 'connected') return ['Connected', 'ok'];
    if (/auth/.test(s.status)) return ['Needs sign-in', 'warn'];
    if (s.status === 'failed') return ['Not working', 'bad'];
    if (s.status === 'pending') return ['Connecting', 'warn'];
    if (s.status === 'disabled') return ['Turned off', 'warn'];
    return [s.status, 'warn'];
  }

  function statusHint(s) {
    if (/auth/.test(s.status)) {
      return s.fromClaudeAi ? 'Sign in to it on claude.ai (Settings, Connectors), then click refresh up top.'
        : 'Sign in to it in Claude Code (type /mcp there), then click refresh up top.';
    }
    if (s.status === 'failed') return "It isn't answering right now. Try refresh in a minute.";
    if (s.status === 'disabled') return 'It is turned off in Claude Code for your Fruvvo folder. Type /mcp in Claude Code there to turn it on.';
    if (s.status === 'connected') return 'It has no tools Fruvvo can use.';
    return 'Not ready yet. Click refresh in a moment.';
  }

  function renderConnections() {
    const c = state.conn;
    if (!c) return;
    const body = $('conn-body');
    const keep = body.scrollTop;
    body.textContent = '';
    setStatus('conn-status', null);
    $('conn-save').disabled = true;
    $('conn-count').textContent = '';
    const botName = displayName(c.bot.name);
    if (c.loading) {
      const row = el('div', 'row');
      row.append(dots('#F9C800'), document.createTextNode('Looking for your connectors. This can take up to 30 seconds while Claude Code connects to each app...'));
      setStatus('conn-status', 'work', [row]);
      return;
    }
    const r = c.result || {};
    if (!r.ok) { setStatus('conn-status', 'err', r.error || 'Something went wrong.'); return; }
    if (!r.found) {
      const why = r.code === 'not-found'
        ? "Claude Code isn't installed. Paste the install line from the guide again."
        : r.code === 'timeout'
          ? 'Claude Code took too long to list your connectors. Click refresh up top to try again.'
          : `Couldn't list your connectors.${r.error ? ' ' + r.error : ''}`;
      setStatus('conn-status', 'err', why);
      return;
    }
    const openPage = () => api.openConnectorsPage();
    const acct = r.account || null;
    const who = acct && acct.email ? acct.email + (acct.org ? ` (${acct.org})` : '') : '';
    if (!c.servers.length) {
      const empty = el('div', 'conn-empty');
      if (acct && (acct.apiKey || acct.signedOut)) {
        empty.append(el('p', 'h', 'Sign in with your Claude account'),
          el('p', null, acct.signedOut
            ? "Claude Code isn't signed in, so it can't see your claude.ai connectors."
            : 'Claude Code is using an API key or a token, not your Claude account, so it can\u2019t see your claude.ai connectors.'),
          button('btn primary', 'Sign in', signIn));
      } else if (who) {
        empty.append(el('p', 'h', 'No connectors in this account'),
          el('p', null, `Claude Code is signed in as ${who}. It can only see apps connected in that same account and organization on claude.ai.`),
          el('p', null, 'On claude.ai, check the account and organization at the bottom left, connect your apps there, then click refresh up top.'),
          button('btn primary', 'Open claude.ai connectors', openPage));
      } else {
        empty.append(el('p', 'h', 'No connectors yet'),
          el('p', null, 'Connect apps like Slack, HubSpot or Google Drive on claude.ai, then click refresh up top. They show up here while you are signed in to Claude Code with your Claude account.'),
          button('btn primary', 'Open claude.ai connectors', openPage));
      }
      body.append(empty);
    } else {
      body.append(el('p', 'hint', `${botName} can only use what you tick. Tools that change things stay off unless you tick them.`));
    }
    if (r.waiting) {
      body.append(el('p', 'hint', `Still connecting to ${r.waiting} app${r.waiting === 1 ? '' : 's'}. Click refresh up top in a few seconds.`));
    }
    if (who && c.servers.length) body.append(el('p', 'hint', `From ${who} on claude.ai.`));
    for (const n of c.needs.filter((x) => !x.server)) {
      const miss = el('div', 'conn-miss');
      miss.append(el('p', null, `${botName} works with ${n.name}, but it isn't one of your connectors yet.`),
        button('link', 'Connect it on claude.ai', openPage));
      body.append(miss);
    }
    renderServerList(body, botName);
    const known = new Set(c.servers.flatMap((s) => s.tools.map((t) => t.name)));
    const orphan = [...c.ticks].filter((t) => !known.has(t));
    if (orphan.length) {
      body.append(el('p', 'hint', `Also allowed: ${orphan.length} tool${orphan.length === 1 ? '' : 's'} from apps that aren't connected right now.`));
    }
    const n = c.ticks.size;
    $('conn-count').textContent = `${n} tool${n === 1 ? '' : 's'} ticked`;
    const changed = n !== c.saved.size || [...c.ticks].some((t) => !c.saved.has(t));
    $('conn-save').disabled = !changed;
    body.scrollTop = keep;
  }

  // Words to search a server by: its name and its tools' names.
  function toolWords(t) { return t.short.replace(/_+/g, ' ').toLowerCase(); }

  // Connected apps first (the ones this bot needs or already uses at the top),
  // then any still connecting, then the rest folded away. A search shows every
  // match, wherever it is.
  function renderServerList(body, botName) {
    const c = state.conn;
    $('conn-search-wrap').hidden = c.servers.length < 2;
    const q = (c.query || '').trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    const hits = (text) => words.every((w) => text.includes(w));
    const shown = [];
    for (const s of c.servers) {
      if (!words.length) { shown.push({ s, tools: [] }); continue; }
      if (hits(s.display.toLowerCase())) { shown.push({ s, tools: [] }); continue; }
      const tools = s.tools.filter((t) => hits(toolWords(t)));
      if (tools.length) shown.push({ s, tools });
    }
    const ready = (s) => s.status === 'connected' && s.tools.length > 0;
    const needed = (s) => c.needs.some((n) => n.server === s.name);
    const inUse = (s) => s.tools.some((t) => c.ticks.has(t.name));
    const rank = (s) => (needed(s) ? 0 : inUse(s) ? 1 : 2);
    const byRank = (a, b) => rank(a.s) - rank(b.s) || a.s.display.localeCompare(b.s.display);
    const on = shown.filter((x) => ready(x.s)).sort(byRank);
    const wait = shown.filter((x) => x.s.status === 'pending').sort(byRank);
    const off = shown.filter((x) => !ready(x.s) && x.s.status !== 'pending').sort(byRank);

    if (words.length && !shown.length) {
      const none = el('div', 'conn-empty');
      none.append(el('p', null, `No apps or tools match \u201c${c.query.trim()}\u201d.`),
        button('btn', 'Clear search', () => { c.query = ''; $('conn-search').value = ''; renderConnections(); $('conn-search').focus(); }));
      body.append(none);
      return;
    }
    const card = (x) => {
      const node = serverCard(x.s);
      if (x.tools.length) {
        const names = x.tools.slice(0, 3).map((t) => t.short.replace(/_+/g, ' ')).join(', ');
        node.querySelector('.conn-head').after(el('p', 'conn-match', `Matching tools: ${names}${x.tools.length > 3 ? ` and ${x.tools.length - 3} more` : ''}`));
      }
      return node;
    };
    if (on.length) {
      body.append(el('p', 'conn-sec', `Connected \u00b7 ${on.length}`));
      for (const x of on) body.append(card(x));
    }
    if (wait.length) {
      body.append(el('p', 'conn-sec', `Connecting \u00b7 ${wait.length}`));
      for (const x of wait) body.append(card(x));
    }
    if (off.length) {
      // Searching opens this part; otherwise it stays folded when connected apps exist.
      const open = words.length > 0 || c.showOff || !on.length;
      if (!words.length && on.length) {
        body.append(button('link conn-fold', open ? `Hide ${off.length} app${off.length === 1 ? '' : 's'} that aren't connected`
          : `Show ${off.length} app${off.length === 1 ? '' : 's'} that aren't connected`, () => { c.showOff = !c.showOff; renderConnections(); }));
      } else {
        body.append(el('p', 'conn-sec', `Not connected \u00b7 ${off.length}`));
      }
      if (open && off.some((x) => /auth/.test(x.s.status) && x.s.fromClaudeAi)) {
        const note = el('p', 'hint', 'Apps marked Needs sign-in: connect them on claude.ai, then click refresh up top. ');
        note.append(button('link inline', 'Open claude.ai connectors', () => api.openConnectorsPage()));
        body.append(note);
      }
      if (open) for (const x of off) body.append(card(x));
    }
  }

  function serverCard(s) {
    const c = state.conn;
    const card = el('div', 'conn');
    const need = c.needs.find((x) => x.server === s.name);
    const ready = s.status === 'connected' && s.tools.length > 0;
    const head = el('label', 'conn-head');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'switch';
    box.checked = s.tools.some((t) => c.ticks.has(t.name));
    box.disabled = !ready;
    box.setAttribute('aria-label', `Allow ${s.display}`);
    box.addEventListener('change', () => {
      if (box.checked) {
        const ticks = need && need.ticks.length ? need.ticks : s.tools.filter((t) => t.kind === 'read').map((t) => t.name);
        for (const t of ticks) c.ticks.add(t);
      } else {
        for (const t of s.tools) c.ticks.delete(t.name);
      }
      renderConnections();
    });
    const name = el('span', 'conn-name');
    name.append(el('b', null, s.display));
    if (need) name.append(el('span', 'tag', 'Needed'));
    const [label, tone] = statusLabel(s);
    head.append(box, name, el('span', `pill ${tone}`, label));
    card.append(head);
    if (!ready) {
      // claude.ai apps that only need signing in share one note above the list.
      if (/auth/.test(s.status) && s.fromClaudeAi) card.classList.add('slim');
      else card.append(el('p', 'conn-sum', statusHint(s)));
      return card;
    }
    const reads = s.tools.filter((t) => t.kind === 'read');
    const writes = s.tools.filter((t) => t.kind === 'write');
    const rOn = reads.filter((t) => c.ticks.has(t.name)).length;
    const wOn = writes.filter((t) => c.ticks.has(t.name));
    card.append(el('p', 'conn-sum', box.checked
      ? `Looks things up: ${rOn} of ${reads.length}. Changes things: ${wOn.length ? `${wOn.length} of ${writes.length}` : 'off'}.`
      : `${reads.length} tool${reads.length === 1 ? ' looks' : 's look'} things up, ${writes.length} ${writes.length === 1 ? 'changes' : 'change'} things.`));
    if (wOn.length) {
      card.append(el('p', 'conn-warn', `${displayName(c.bot.name)} may change things in ${s.display}: ${wOn.map((t) => t.short.replace(/_+/g, ' ')).join(', ')}.`));
    }
    const open = c.open.has(s.name);
    card.append(button('link conn-more', open ? 'Hide tools' : 'Choose tools', () => {
      if (open) c.open.delete(s.name); else c.open.add(s.name);
      renderConnections();
    }));
    if (open) {
      const wrap = el('div', 'tools');
      for (const kind of ['read', 'write']) {
        const list = s.tools.filter((t) => t.kind === kind);
        if (!list.length) continue;
        wrap.append(el('p', 'tools-lab', kind === 'read' ? 'Looks things up' : 'Changes things (tick only if you trust this bot)'));
        for (const t of list) {
          const row = el('label', 'tool');
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = c.ticks.has(t.name);
          cb.addEventListener('change', () => {
            if (cb.checked) c.ticks.add(t.name); else c.ticks.delete(t.name);
            renderConnections();
          });
          row.append(cb, el('span', null, t.short.replace(/_+/g, ' ')));
          wrap.append(row);
        }
      }
      card.append(wrap);
    }
    return card;
  }

  async function saveConnections() {
    const c = state.conn;
    if (!c) return;
    const r = await api.setConnections({ folder: c.folder, tools: [...c.ticks] });
    if (!r || r.ok === false) { setStatus('conn-status', 'err', (r && r.error) || "Couldn't save."); return; }
    const bot = c.bot;
    bot.allowedCount = (r.allowed || []).length;
    const apps = c.servers.filter((s) => s.tools.some((t) => c.ticks.has(t.name))).map((s) => s.display);
    state.conn = null;
    openChat(bot);
    chatFor(bot).messages.push({
      role: 'bot', note: true,
      text: apps.length ? `Saved. ${displayName(bot.name)} may now use ${apps.join(', ')}.` : `Saved. ${displayName(bot.name)} can't use any connectors.`,
    });
    renderMessages();
  }

  // ---------- edit recipe ----------
  async function openEditor() {
    const bot = state.bot;
    if (!bot) return;
    const r = await api.readRecipe(bot.folder);
    state.editFolder = bot.folder;
    $('edit-face').innerHTML = faceSVG(bot.name);
    $('edit-title').textContent = `Edit ${displayName(bot.name)}`;
    $('edit-text').value = r && r.ok ? r.text : '';
    setStatus('edit-status', r && r.ok ? null : 'err', r && r.ok ? '' : (r && r.error) || "Couldn't open the recipe.");
    resetRemove();
    showView('edit');
    $('edit-text').focus();
    $('edit-text').setSelectionRange(0, 0);
    $('edit-text').scrollTop = 0;
  }

  async function saveEdit() {
    const r = await api.saveRecipe({ folder: state.editFolder, text: $('edit-text').value });
    if (!r || r.ok === false) { setStatus('edit-status', 'err', (r && r.error) || "Couldn't save."); return; }
    // Changes apply from the next message, so start the chat fresh.
    const oldCommand = state.bot && state.bot.command;
    if (oldCommand) state.chats.delete(oldCommand);
    await loadBots(false);
    const bot = state.bots.find((b) => b.folder === state.editFolder);
    if (bot) {
      openChat(bot);
      const chat = chatFor(bot);
      chat.messages.push({ role: 'bot', note: true, text: 'Recipe saved. This is a fresh chat with the new recipe.' });
      renderMessages();
    } else {
      backToGrid();
    }
  }

  let removeArmed = false;
  function resetRemove() {
    removeArmed = false;
    $('edit-remove').textContent = 'Remove bot';
    $('edit-remove').classList.remove('confirm');
  }
  async function removeBot() {
    if (!removeArmed) {
      removeArmed = true;
      $('edit-remove').textContent = 'Click again to remove';
      $('edit-remove').classList.add('confirm');
      setTimeout(resetRemove, 4000);
      return;
    }
    const r = await api.removeBot(state.editFolder);
    if (!r || r.ok === false) { setStatus('edit-status', 'err', (r && r.error) || "Couldn't remove the bot."); resetRemove(); return; }
    if (state.bot) state.chats.delete(state.bot.command);
    await loadBots(false);
    backToGrid();
  }

  // ---------- wiring ----------
  $('logo').innerHTML = logoSVG();
  $('refresh').addEventListener('click', () => loadBots(true));
  $('quit').addEventListener('click', () => api.quit());
  $('open-folder').addEventListener('click', () => api.openFolder('work'));
  $('back').addEventListener('click', backToGrid);
  $('edit-bot').addEventListener('click', openEditor);
  $('conn-bot').addEventListener('click', () => openConnections(state.bot));
  $('conn-back').addEventListener('click', () => { const b = state.conn && state.conn.bot; state.conn = null; if (b) openChat(b); else backToGrid(); });
  $('conn-refresh').addEventListener('click', () => loadConnections(true));
  $('conn-save').addEventListener('click', saveConnections);
  $('conn-search').addEventListener('input', () => {
    if (!state.conn) return;
    state.conn.query = $('conn-search').value;
    $('conn-body').scrollTop = 0;
    renderConnections();
  });
  $('add-examples').addEventListener('click', showBuildTeams);
  $('import-bots').addEventListener('click', () => importBots(false));
  $('import-file').addEventListener('click', () => importBots(true));
  $('share-bot').addEventListener('click', shareBot);
  $('new-chat').addEventListener('click', () => {
    const chat = state.bot && chatFor(state.bot);
    if (!chat || chat.busy) return;
    chat.sessionId = null;
    chat.messages = [];
    renderMessages();
    updateComposer();
    $('input').focus();
  });
  $('attach').addEventListener('click', pickFiles);
  $('composer').addEventListener('submit', (e) => { e.preventDefault(); send(); });
  $('input').addEventListener('input', () => { autosize(); updateComposer(); });
  $('input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });

  $('build-back').addEventListener('click', () => {
    if (state.build.requestId) api.stop(state.build.requestId);
    backToGrid();
  });
  $('bot-name').addEventListener('input', onNameInput);
  $('build-go').addEventListener('click', () => (state.build.stage === 'review' ? saveBot() : writeBot()));
  $('build-alt').addEventListener('click', () => { setBuildStage('form'); $('build-title').textContent = 'New bot'; setStatus('build-status', null); });
  for (const [label, text] of IDEAS) {
    $('ideas').append(button('chip', label, () => {
      $('bot-job').value = text;
      if (!$('bot-name').value.trim()) $('bot-name').focus();
    }));
  }

  $('edit-back').addEventListener('click', () => (state.bot ? openChat(state.bot) : backToGrid()));
  $('edit-save').addEventListener('click', saveEdit);
  $('edit-remove').addEventListener('click', removeBot);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (state.view === 'chat') backToGrid();
    else if (state.view === 'edit') openChat(state.bot);
    else if (state.view === 'conn' && state.conn && state.conn.query) {
      state.conn.query = '';
      $('conn-search').value = '';
      renderConnections();
    }
    else if (state.view === 'conn') { const b = state.conn && state.conn.bot; state.conn = null; if (b) openChat(b); else backToGrid(); }
    else if (state.view === 'build') { if (state.build.requestId) api.stop(state.build.requestId); backToGrid(); }
    else api.hide();
  });
  api.onPermission(onAsk);
  api.onPermissionDone(onAskDone);
  api.onShown(() => {
    if (state.view === 'grid') {
      loadBots(false);
      checkAuth();
      const first = document.querySelector('.tile');
      if (first) first.focus();
    } else if (state.view === 'chat') {
      $('input').focus();
    }
  });
  setupDrop();

  // For testing only: lets the test script drive the page.
  window.__fruvvo = {
    state, renderMarkdown, openChat, send, loadBots, backToGrid, openBuilder, addFilesToMessage, openConnections, prettyTool,
  };

  loadBots(false);
})();

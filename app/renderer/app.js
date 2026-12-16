'use strict';
(() => {
  const api = window.fruvvo;
  const $ = (id) => document.getElementById(id);

  const PALETTE = ['#F9C800', '#4F8FF6', '#40E86F', '#FFA5BB', '#FFA66B', '#B9A4F5', '#7CC4F5', '#6FD6B0'];
  const INK = '#141413';
  const VIEWS = ['grid', 'chat', 'build', 'edit'];

  const IDEAS = [
    ['Meeting notes', 'When I paste meeting notes, list the decisions, then the action items with the owner and due date for each, then write a 3-line summary I can post in Slack.'],
    ['Customer replies', "When I paste a customer's message, draft a friendly, clear reply. If I haven't given you a fact you need, ask me one question first. Never promise dates, fees or outcomes."],
    ['Spreadsheet checker', 'When I give you a CSV file, check it for blank cells, duplicate rows and dates in the wrong format. Reply with a short list of problems, by row number.'],
    ['Weekly update', 'When I paste rough notes about my week, turn them into a short update with three sections: Done, Next, and Blocked. Keep each point to one line.'],
  ];

  const state = {
    bots: [], view: 'grid', bot: null, chats: new Map(), info: null, colors: new Map(),
    auth: null, build: { stage: 'form', requestId: null, slug: null }, editFolder: null,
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
  function displayName(name) {
    return String(name).split(/[-_\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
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
    } else if (info.setup && info.setup.addedBots && info.setup.addedBots.length && !state.welcomed) {
      b.className = 'banner info';
      msg.append(el('b', null, 'Welcome! '),
        document.createTextNode('Five example bots are ready. Try Tally with "Run on orders.csv", or click New bot.'));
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
      state.chats.set(bot.command, { sessionId: null, messages: [], busy: false, requestId: null, startedAt: 0 });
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

  function renderGrid() {
    renderBanner();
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
    return d;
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
      box.append(hello);
    }
    for (const m of chat.messages) box.append(bubble(m, color));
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
    else chat.messages.push({ role: 'bot', text: res.text || res.error || '', error: !!(res.isError || res.ok === false), signIn: !!res.signIn });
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
    $('bot-desc').value = r.description || '';
    $('bot-body').value = r.body || '';
    $('build-title').textContent = displayName(r.slug);
    setStatus('build-status', null);
    setBuildStage('review');
    $('bot-body').scrollTop = 0;
  }

  async function saveBot() {
    const payload = { slug: state.build.slug, description: $('bot-desc').value, body: $('bot-body').value };
    const r = await api.create(payload);
    if (!r || r.ok === false) { setStatus('build-status', 'err', (r && r.error) || "Couldn't save the bot."); return; }
    await loadBots(false);
    const bot = state.bots.find((b) => b.folder === r.folder) || state.bots.find((b) => b.command === r.command);
    if (bot) openChat(bot);
    else backToGrid();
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
  $('logo').innerHTML = faceSVG('fruvvo', '#F9C800');
  $('refresh').addEventListener('click', () => loadBots(true));
  $('quit').addEventListener('click', () => api.quit());
  $('open-folder').addEventListener('click', () => api.openFolder('work'));
  $('back').addEventListener('click', backToGrid);
  $('edit-bot').addEventListener('click', openEditor);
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
    else if (state.view === 'build') { if (state.build.requestId) api.stop(state.build.requestId); backToGrid(); }
    else api.hide();
  });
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
  window.__fruvvo = { state, renderMarkdown, openChat, send, loadBots, backToGrid, openBuilder, addFilesToMessage };

  loadBots(false);
})();

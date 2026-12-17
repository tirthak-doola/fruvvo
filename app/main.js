'use strict';
// Fruvvo: your Claude Code skills as little bots in the menu bar (Mac)
// or the system tray (Windows).

const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, screen, shell, dialog, Notification } = require('electron');
const crypto = require('crypto');
const path = require('path');
const { listSkills, skillsDir } = require('./src/skills');
const claude = require('./src/claude');
const recipes = require('./src/recipes');
const { workDir, firstRunSetup, importFiles, readTeams, chooseTeam } = require('./src/workdir');
const connectors = require('./src/connectors');
const share = require('./src/share');
const fs = require('fs');
const { openSignIn } = require('./src/signin');
const { trayRepresentations } = require('./src/icon');
const { panelPosition } = require('./src/position');

app.setName('Fruvvo');

const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';
const WORK_DIR = workDir(); // Bots work in your Fruvvo folder.
const PANEL = { width: 360, height: 560 };
const KEEP_OPEN = process.env.FRUVVO_KEEP_OPEN === '1'; // For testing: don't hide on blur.
const CONNECTORS_PAGE = 'https://claude.ai/customize/connectors';
// Which connector tools each bot may use. Kept on this computer only.
const connDir = () => app.getPath('userData');

let tray = null;
let win = null;
let lastBlurHide = 0;
let dialogOpen = false;
let setupResult = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showPanel());
  app.whenReady().then(init);
}

// Fruvvo lives in the tray, so closing or hiding the panel must not quit it.
app.on('window-all-closed', () => {});
app.on('before-quit', () => claude.stopAll());

function init() {
  if (isMac && app.dock) app.dock.hide();
  if (isWin) app.setAppUserModelId('com.doola.fruvvo');
  try {
    setupResult = firstRunSetup();
  } catch (e) {
    setupResult = { workDir: WORK_DIR, error: e.message, addedBots: [], addedFiles: [], firstRun: false };
  }
  createWindow();
  createTray();
  registerIpc();
  // Open the panel by itself the very first time, so new people see it.
  if (process.env.FRUVVO_SHOW === '1' || (setupResult && setupResult.firstRun)) {
    setTimeout(showPanel, 600);
  }
}

function trayImage() {
  const img = nativeImage.createEmpty();
  for (const rep of trayRepresentations()) {
    img.addRepresentation({ scaleFactor: rep.scaleFactor, dataURL: rep.dataURL });
  }
  if (isMac) img.setTemplateImage(true);
  return img;
}

function createTray() {
  tray = new Tray(trayImage());
  tray.setToolTip('Fruvvo');
  tray.on('click', togglePanel);
  const items = [
    { label: 'Open Fruvvo', click: () => showPanel() },
    { label: 'Open Fruvvo folder', click: () => shell.openPath(WORK_DIR) },
    { type: 'separator' },
    { label: 'Quit Fruvvo', click: () => app.quit() },
  ];
  // Installed copies can start by themselves when you log in.
  if (app.isPackaged && (isMac || isWin)) {
    let openAtLogin = false;
    try { openAtLogin = app.getLoginItemSettings().openAtLogin; } catch { openAtLogin = false; }
    items.splice(2, 0, {
      label: 'Open Fruvvo when I log in',
      type: 'checkbox',
      checked: openAtLogin,
      click: (item) => { try { app.setLoginItemSettings({ openAtLogin: item.checked }); } catch { /* not available */ } },
    });
  }
  const menu = Menu.buildFromTemplate(items);
  tray.on('right-click', () => tray.popUpContextMenu(menu));
}

function createWindow() {
  win = new BrowserWindow({
    width: PANEL.width,
    height: PANEL.height,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    transparent: true,
    backgroundColor: '#00000000',
    title: 'Fruvvo',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  if (isMac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Clicking anywhere else hides the panel (but not while a file picker is open).
  win.on('blur', () => {
    if (KEEP_OPEN || dialogOpen || win.webContents.isDevToolsOpened()) return;
    win.hide();
    lastBlurHide = Date.now();
  });

  // Links in bot replies open in your browser; the panel never navigates away.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    e.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });
}

// ---------- asking you before a bot uses an app ----------
// Claude Code asks Fruvvo when a bot wants a tool that needs a yes. Programs,
// the web and files outside the Fruvvo folder are always refused. A connector
// tool is shown to you in the bot's chat, to allow or not.
const ASK_WAIT_MS = 5 * 60 * 1000;
const pendingAsks = new Map(); // id -> { settle, timer }
const SAFE_NO = 'Fruvvo bots can only use the apps you allow and change files in the Fruvvo folder. ' +
  "They can't run programs, browse the web or change files anywhere else.";

function askPermission(ask, { requestId, bot }) {
  const tool = String(ask.tool || '');
  if (!/^mcp__[A-Za-z0-9_-]+__[A-Za-z0-9_-]+$/.test(tool) || !win || win.isDestroyed()) {
    return Promise.resolve({ behavior: 'deny', message: SAFE_NO });
  }
  const allowed = connectors.getAllowed(connDir(), bot.folder).includes(tool);
  const id = 'ask-' + crypto.randomBytes(6).toString('hex');
  const short = tool.replace(/^mcp__[A-Za-z0-9_-]+?__/, '');
  const info = {
    id, requestId, bot: bot.command, botName: bot.name, tool,
    kind: connectors.classify(short),
    // Already ticked, but Claude Code still asks: your organization wants a yes every time.
    everyTime: allowed || /organi[sz]ation/i.test(ask.reason || ''),
    reason: String(ask.reason || '').slice(0, 200),
  };
  return new Promise((resolve) => {
    const settle = (answer) => {
      const p = pendingAsks.get(id);
      if (!p) return;
      clearTimeout(p.timer);
      pendingAsks.delete(id);
      try { if (!win.isDestroyed()) win.webContents.send('bot:permission-done', id); } catch { /* window gone */ }
      if (answer === 'always' && !info.everyTime) connectors.addAllowed(connDir(), bot.folder, [tool]);
      if (answer === 'once' || answer === 'always') resolve({ behavior: 'allow' });
      else if (answer === 'deny') resolve({ behavior: 'deny', byPerson: true, message: 'The person chose not to allow this tool. Carry on without it and say what you could not do.' });
      else resolve({ behavior: 'deny', message: 'Nobody answered in time, so this tool was not used. Say what you could not do.' });
    };
    const timer = setTimeout(() => settle('timeout'), ASK_WAIT_MS);
    pendingAsks.set(id, { settle, timer });
    win.webContents.send('bot:permission', info);
    if (!win.isVisible() && Notification.isSupported()) {
      const n = new Notification({ title: `${info.botName} needs your OK`, body: 'Click to allow or decline an app it wants to use.', silent: false });
      n.on('click', () => showPanel());
      n.show();
    }
  });
}

function endAsk(id, why) {
  const p = pendingAsks.get(id);
  if (p) p.settle(why);
}

function togglePanel() {
  if (win.isVisible()) {
    win.hide();
    return;
  }
  // The click on the icon also blurred the panel a moment ago; don't reopen it.
  if (Date.now() - lastBlurHide < 300) return;
  showPanel();
}

function positionWindow() {
  const icon = tray ? tray.getBounds() : { x: 0, y: 0, width: 0, height: 0 };
  const known = icon.width > 0 || icon.height > 0;
  const display = known ? screen.getDisplayMatching(icon) : screen.getPrimaryDisplay();
  const { x, y } = panelPosition({
    icon, workArea: display.workArea, screen: display.bounds, size: PANEL, isMac,
  });
  win.setBounds({ x, y, width: PANEL.width, height: PANEL.height }, false);
}

function showPanel() {
  if (!win) return;
  positionWindow();
  win.show();
  win.focus();
  win.webContents.send('panel:shown');
}

function fromOurPage(e) {
  const url = (e.senderFrame && e.senderFrame.url) || '';
  return url.startsWith('file://');
}

function guarded(handler) {
  return async (e, ...args) => {
    if (!fromOurPage(e)) return { ok: false, error: 'Refused.' };
    try {
      return await handler(...args);
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  };
}

function registerIpc() {
  ipcMain.handle('bots:list', guarded(async () => {
    const result = listSkills();
    return {
      dir: result.dir,
      missing: result.missing,
      error: result.error,
      bots: result.bots.map((b) => ({ ...b, allowedCount: connectors.getAllowed(connDir(), b.folder).length })),
      workDir: WORK_DIR,
      setup: setupResult,
      platform: process.platform,
    };
  }));

  ipcMain.handle('claude:status', guarded(() => claude.authStatus()));

  ipcMain.handle('claude:signin', guarded(async () => {
    const bin = await claude.findClaude({ refresh: true });
    return openSignIn({
      bin,
      scratchDir: app.getPath('userData'),
      openPath: (p) => shell.openPath(p),
      env: claude.childEnv(),
    });
  }));

  ipcMain.handle('bot:send', guarded(async (payload) => {
    const { requestId, command, message, sessionId } = payload || {};
    if (typeof command !== 'string' || typeof message !== 'string' || !message.trim()) {
      return { isError: true, text: 'Type a message first.' };
    }
    if (message.length > 100000) {
      return { isError: true, text: 'That message is very long. Attach it as a file with the paperclip and ask the bot to read it.' };
    }
    // Only run skills that really exist in your skills folder.
    const bot = listSkills().bots.find((b) => b.command === command);
    if (!bot) {
      return { isError: true, text: `I can't find a bot called ${command} any more. Go back and click refresh.` };
    }
    const rid = typeof requestId === 'string' ? requestId : null;
    return claude.run({
      requestId: rid,
      command,
      message,
      sessionId: typeof sessionId === 'string' && sessionId ? sessionId : null,
      allowedTools: connectors.getAllowed(connDir(), bot.folder),
      cwd: WORK_DIR,
      onPermission: (ask) => askPermission(ask, { requestId: rid, bot }),
      onPermissionDone: (id) => endAsk(id, 'gone'),
    });
  }));

  ipcMain.handle('bot:permission-answer', guarded(({ id, answer } = {}) => {
    const p = typeof id === 'string' && pendingAsks.get(id);
    if (!p || !['once', 'always', 'deny'].includes(answer)) return { ok: false };
    p.settle(answer);
    return { ok: true };
  }));

  ipcMain.handle('bot:stop', guarded((requestId) => claude.stop(requestId)));

  // New bot: check the name, then ask Claude to write the recipe.
  ipcMain.handle('bot:check-name', guarded((name) => {
    const existing = listSkills().bots.flatMap((b) => [b.command, b.folder]);
    return recipes.checkName(name, existing);
  }));

  ipcMain.handle('bot:draft', guarded(async ({ requestId, name, job }) => {
    const existing = listSkills().bots.flatMap((b) => [b.command, b.folder]);
    const check = recipes.checkName(name, existing);
    if (!check.ok) return { ok: false, error: check.error };
    if (typeof job !== 'string' || job.trim().length < 15) {
      return { ok: false, error: 'Tell me a bit more about the job: what you give the bot and what it should give back.' };
    }
    const res = await claude.draft({ requestId, prompt: recipes.draftPrompt(check.slug, job) });
    if (res.stopped) return { ok: false, stopped: true };
    if (res.isError) return { ok: false, error: res.text, signIn: !!res.signIn, canUseSimple: true };
    const parsed = recipes.parseDraft(res.text, job);
    if (!parsed) return { ok: false, error: "Claude's answer didn't look like a recipe.", canUseSimple: true };
    return { ok: true, slug: check.slug, ...parsed };
  }));

  ipcMain.handle('bot:simple', guarded(({ name, job }) => {
    const existing = listSkills().bots.flatMap((b) => [b.command, b.folder]);
    const check = recipes.checkName(name, existing);
    if (!check.ok) return { ok: false, error: check.error };
    return { ok: true, slug: check.slug, ...recipes.simpleRecipe(check.slug, job) };
  }));

  ipcMain.handle('bot:create', guarded(({ slug, description, body, connectors: apps }) => {
    const existing = listSkills().bots.flatMap((b) => [b.command, b.folder]);
    const check = recipes.checkName(slug, existing);
    if (!check.ok) return { ok: false, error: check.error };
    if (typeof body !== 'string' || !body.trim()) return { ok: false, error: 'The recipe is empty.' };
    const made = recipes.createBot({ slug: check.slug, description: String(description || ''), body, connectors: apps || '' });
    return { ok: true, ...made };
  }));

  ipcMain.handle('bot:read', guarded((folder) => ({ ok: true, text: recipes.readRecipe(folder) })));

  ipcMain.handle('bot:save', guarded(({ folder, text }) => ({ ok: true, ...recipes.saveRecipe(folder, text) })));

  ipcMain.handle('bot:remove', guarded(async (folder) => {
    const p = recipes.botPath(folder);
    await shell.trashItem(p);
    connectors.forget(connDir(), folder);
    return { ok: true };
  }));

  // Example bots for a team: on first start, or later from New bot.
  ipcMain.handle('teams:list', guarded(() => {
    const { teams } = readTeams();
    return { ok: true, teams: teams.map((t) => ({ id: t.id, label: t.label, bots: t.bots })) };
  }));

  ipcMain.handle('teams:choose', guarded((teamId) => {
    const r = chooseTeam(typeof teamId === 'string' ? teamId : '');
    if (setupResult) setupResult.needsTeam = false;
    return { ok: true, ...r };
  }));

  // Add bots someone shared with you: pick a bot's folder, or a folder of bots.
  ipcMain.handle('bots:import', guarded(async () => {
    dialogOpen = true;
    try {
      const r = await dialog.showOpenDialog(win, {
        title: 'Add bots from a folder',
        buttonLabel: 'Add bots',
        message: "Pick a bot's folder (it has a SKILL.md file in it), or a folder of bots.",
        properties: ['openDirectory', 'multiSelections'],
      });
      if (r.canceled || !r.filePaths.length) return { ok: true, canceled: true, added: [], skipped: [], notes: [] };
      return { ok: true, ...recipes.importBots(r.filePaths) };
    } finally {
      dialogOpen = false;
      if (win && !win.isVisible()) showPanel();
    }
  }));

  // Share a bot: save it as one .skill file in the Fruvvo folder and show it, ready to
  // send on Slack or by email. Your Connections choices are never in it.
  ipcMain.handle('bot:share', guarded((folder) => {
    const dir = recipes.botPath(folder); // checks the folder name
    const bot = listSkills().bots.find((b) => b.folder === folder);
    if (!bot) return { ok: false, error: "I can't find that bot any more." };
    const file = share.exportBot(dir, bot.folder, path.join(WORK_DIR, 'Shared bots'));
    if (!process.env.FRUVVO_NO_REVEAL) shell.showItemInFolder(file);
    return { ok: true, file, name: path.basename(file) };
  }));

  // Add bots a teammate shared as a file (.skill or .zip).
  ipcMain.handle('bots:import-file', guarded(async () => {
    dialogOpen = true;
    let r;
    try {
      r = await dialog.showOpenDialog(win, {
        title: 'Add a shared bot',
        buttonLabel: 'Add bot',
        message: 'Pick the .skill file a teammate sent you.',
        filters: [{ name: 'Shared bots', extensions: ['skill', 'zip'] }],
        properties: ['openFile', 'multiSelections'],
      });
    } finally {
      dialogOpen = false;
      if (win && !win.isVisible()) showPanel();
    }
    if (r.canceled || !r.filePaths.length) return { ok: true, canceled: true, added: [], skipped: [], notes: [] };
    const all = { added: [], skipped: [], notes: [] };
    for (const file of r.filePaths) {
      let tmp = null;
      try {
        tmp = share.unpackShared(file);
        const one = recipes.importBots([tmp.pick]);
        all.added.push(...one.added);
        all.skipped.push(...one.skipped);
        all.notes.push(...one.notes);
      } catch (e) {
        all.skipped.push({ name: path.basename(file), why: e.message || "couldn't be opened" });
      } finally {
        if (tmp) { try { fs.rmSync(tmp.root, { recursive: true, force: true }); } catch { /* temp files */ } }
      }
    }
    return { ok: true, ...all };
  }));

  // Connections: which of your connectors (Slack, HubSpot...) a bot may use.
  ipcMain.handle('conn:load', guarded(async ({ folder, refresh } = {}) => {
    recipes.botPath(folder); // checks the folder name
    const bot = listSkills().bots.find((b) => b.folder === folder);
    if (!bot) return { ok: false, error: "I can't find that bot any more." };
    const allowed = connectors.getAllowed(connDir(), folder);
    const found = await connectors.discover({
      bin: await claude.findClaude(), env: claude.childEnv(), cwd: WORK_DIR, refresh: !!refresh,
    });
    const servers = found.ok ? found.servers : [];
    const needs = connectors.parseNeeds(bot.connectors).map((n) => {
      const s = connectors.matchNeed(n, servers);
      return { name: n.name, writes: n.writes, server: s ? s.name : null, ticks: s ? connectors.defaultTicks(s, n) : [] };
    });
    return { ok: true, found: found.ok, code: found.code || null, error: found.error || null, servers, allowed, needs,
      account: found.account || null, waiting: found.waiting || 0 };
  }));

  ipcMain.handle('conn:set', guarded(({ folder, tools } = {}) => {
    recipes.botPath(folder);
    return { ok: true, allowed: connectors.setAllowed(connDir(), folder, tools) };
  }));

  ipcMain.handle('conn:add', guarded(({ folder, tools } = {}) => {
    recipes.botPath(folder);
    return { ok: true, allowed: connectors.addAllowed(connDir(), folder, tools) };
  }));

  ipcMain.handle('app:open-connectors-page', guarded(() => shell.openExternal(CONNECTORS_PAGE)));

  // Attaching files: copy them into your Fruvvo folder so bots can read them.
  ipcMain.handle('files:import', guarded((paths) => ({ ok: true, ...importFiles(paths, WORK_DIR) })));

  ipcMain.handle('files:pick', guarded(async () => {
    dialogOpen = true;
    try {
      const r = await dialog.showOpenDialog(win, {
        title: 'Attach files for your bot',
        buttonLabel: 'Attach',
        properties: ['openFile', 'multiSelections'],
      });
      if (r.canceled || !r.filePaths.length) return { ok: true, names: [], skipped: [] };
      return { ok: true, ...importFiles(r.filePaths, WORK_DIR) };
    } finally {
      dialogOpen = false;
      if (win && !win.isVisible()) showPanel();
    }
  }));

  ipcMain.handle('app:open-folder', guarded((which) => {
    if (which === 'skills') return shell.openPath(skillsDir());
    return shell.openPath(WORK_DIR);
  }));
  ipcMain.on('app:hide', () => { if (win) win.hide(); });
  ipcMain.on('app:quit', () => app.quit());
}

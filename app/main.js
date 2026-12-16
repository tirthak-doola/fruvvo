'use strict';
// Fruvvo: your Claude Code skills as little bots in the menu bar (Mac)
// or the system tray (Windows).

const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, screen, shell, dialog } = require('electron');
const path = require('path');
const { listSkills, skillsDir } = require('./src/skills');
const claude = require('./src/claude');
const recipes = require('./src/recipes');
const { workDir, firstRunSetup, importFiles } = require('./src/workdir');
const { openSignIn } = require('./src/signin');
const { trayRepresentations } = require('./src/icon');
const { panelPosition } = require('./src/position');

app.setName('Fruvvo');

const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';
const WORK_DIR = workDir(); // Bots work in your Fruvvo folder.
const PANEL = { width: 360, height: 560 };
const KEEP_OPEN = process.env.FRUVVO_KEEP_OPEN === '1'; // For testing: don't hide on blur.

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
      bots: result.bots,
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
    const known = listSkills().bots.some((b) => b.command === command);
    if (!known) {
      return { isError: true, text: `I can't find a bot called ${command} any more. Go back and click refresh.` };
    }
    return claude.run({
      requestId: typeof requestId === 'string' ? requestId : null,
      command,
      message,
      sessionId: typeof sessionId === 'string' && sessionId ? sessionId : null,
      cwd: WORK_DIR,
    });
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

  ipcMain.handle('bot:create', guarded(({ slug, description, body }) => {
    const existing = listSkills().bots.flatMap((b) => [b.command, b.folder]);
    const check = recipes.checkName(slug, existing);
    if (!check.ok) return { ok: false, error: check.error };
    if (typeof body !== 'string' || !body.trim()) return { ok: false, error: 'The recipe is empty.' };
    const made = recipes.createBot({ slug: check.slug, description: String(description || ''), body });
    return { ok: true, ...made };
  }));

  ipcMain.handle('bot:read', guarded((folder) => ({ ok: true, text: recipes.readRecipe(folder) })));

  ipcMain.handle('bot:save', guarded(({ folder, text }) => ({ ok: true, ...recipes.saveRecipe(folder, text) })));

  ipcMain.handle('bot:remove', guarded(async (folder) => {
    const p = recipes.botPath(folder);
    await shell.trashItem(p);
    return { ok: true };
  }));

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

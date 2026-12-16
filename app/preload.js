'use strict';
// The only things the panel's page is allowed to ask the app to do.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('fruvvo', {
  listBots: () => ipcRenderer.invoke('bots:list'),
  status: () => ipcRenderer.invoke('claude:status'),
  signIn: () => ipcRenderer.invoke('claude:signin'),
  send: (payload) => ipcRenderer.invoke('bot:send', payload),
  stop: (requestId) => ipcRenderer.invoke('bot:stop', requestId),
  checkName: (name) => ipcRenderer.invoke('bot:check-name', name),
  draft: (payload) => ipcRenderer.invoke('bot:draft', payload),
  simple: (payload) => ipcRenderer.invoke('bot:simple', payload),
  create: (payload) => ipcRenderer.invoke('bot:create', payload),
  readRecipe: (folder) => ipcRenderer.invoke('bot:read', folder),
  saveRecipe: (payload) => ipcRenderer.invoke('bot:save', payload),
  removeBot: (folder) => ipcRenderer.invoke('bot:remove', folder),
  importFiles: (paths) => ipcRenderer.invoke('files:import', paths),
  pickFiles: () => ipcRenderer.invoke('files:pick'),
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } },
  openFolder: (which) => ipcRenderer.invoke('app:open-folder', which),
  hide: () => ipcRenderer.send('app:hide'),
  quit: () => ipcRenderer.send('app:quit'),
  onShown: (cb) => ipcRenderer.on('panel:shown', () => cb()),
});

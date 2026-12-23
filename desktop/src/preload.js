'use strict';
// The page can only call these; each one is handled in main.js.
const { contextBridge, ipcRenderer } = require('electron');
const names = ['config', 'setServer', 'trust', 'bots', 'signIn', 'addAccount', 'remember', 'switchTo', 'signOut', 'me', 'state', 'sounds', 'audio', 'play', 'stop', 'upload', 'open', 'clearCache'];
contextBridge.exposeInMainWorld('vl', Object.fromEntries(names.map((n) => [n, (...a) => ipcRenderer.invoke(n, ...a)])));

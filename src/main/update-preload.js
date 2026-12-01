'use strict';

const { contextBridge, ipcRenderer } = require('electron');
const actions = new Set(['state', 'check', 'download', 'cancel', 'install', 'releases']);

contextBridge.exposeInMainWorld('codeXomicsUpdater', {
  action: action => {
    if (!actions.has(action)) return Promise.reject(new Error('Unknown update action'));
    return ipcRenderer.invoke('updater:action', action);
  },
  onState: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('updater:state', listener);
    return () => ipcRenderer.removeListener('updater:state', listener);
  },
});

// A one-way locale snapshot for this window's interface.
contextBridge.exposeInMainWorld('electronAPI', {
  onInterfaceLocale(callback) {
    if (typeof callback !== 'function') throw new TypeError('Locale listener must be a function');
    const listener = (_event, locale) => callback(locale);
    ipcRenderer.on('interface-locale', listener);
    return () => ipcRenderer.removeListener('interface-locale', listener);
  },
});

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

let subscriber = null;
let bufferedPayload = null;

function sanitizePayload(payload) {
  return Object.freeze({
    mode: payload?.mode === 'table' ? 'table' : 'text',
    content: typeof payload?.content === 'string' ? payload.content : '',
    fileName: typeof payload?.fileName === 'string' ? payload.fileName.slice(0, 512) : '',
    filePath: typeof payload?.filePath === 'string' ? payload.filePath : '',
    extension: typeof payload?.extension === 'string' ? payload.extension.slice(0, 32) : '',
    delimiter: typeof payload?.delimiter === 'string' ? payload.delimiter.slice(0, 4) : '',
    size: Number.isFinite(Number(payload?.size)) ? Number(payload.size) : 0,
    displayedBytes: Number.isFinite(Number(payload?.displayedBytes)) ? Number(payload.displayedBytes) : 0,
    truncated: payload?.truncated === true,
    title: typeof payload?.title === 'string' ? payload.title.slice(0, 256) : '',
  });
}

ipcRenderer.on('text-viewer:data', (_event, payload) => {
  const safePayload = sanitizePayload(payload);
  bufferedPayload = safePayload;
  if (subscriber) subscriber(safePayload);
});

contextBridge.exposeInMainWorld(
  'textViewer',
  Object.freeze({
    onData(callback) {
      if (typeof callback !== 'function') {
        throw new TypeError('Text viewer onData requires a callback');
      }
      subscriber = callback;
      if (bufferedPayload) {
        const initial = bufferedPayload;
        Promise.resolve().then(() => {
          if (subscriber === callback) callback(initial);
        });
      }
      return () => {
        if (subscriber === callback) subscriber = null;
      };
    },
    openExternal(filePath) {
      if (typeof filePath !== 'string' || !filePath) {
        return Promise.resolve({ success: false, error: 'File path is required' });
      }
      return ipcRenderer.invoke('openFileInExternalEditor', filePath);
    },
    revealInFolder(filePath) {
      if (typeof filePath !== 'string' || !filePath) {
        return Promise.resolve({ success: false, error: 'File path is required' });
      }
      return ipcRenderer.invoke('showItemInFolder', filePath);
    },
  })
);

contextBridge.exposeInMainWorld('electronAPI', {
  onInterfaceLocale(callback) {
    if (typeof callback !== 'function') throw new TypeError('Locale listener must be a function');
    const listener = (_event, locale) => callback(locale);
    ipcRenderer.on('interface-locale', listener);
    return () => ipcRenderer.removeListener('interface-locale', listener);
  },
});

contextBridge.exposeInMainWorld('ipcRenderer', {
  invoke(channel, ...args) {
    if (channel === 'request-current-theme') {
      return ipcRenderer.invoke(channel, ...args);
    }
    return Promise.reject(new Error(`Blocked IPC invoke channel: ${channel}`));
  },
  on(channel, listener) {
    if (channel === 'sync-theme' && typeof listener === 'function') {
      const wrapped = (_event, ...args) => listener(_event, ...args);
      ipcRenderer.on(channel, wrapped);
      return () => ipcRenderer.removeListener(channel, wrapped);
    }
    return () => {};
  },
});

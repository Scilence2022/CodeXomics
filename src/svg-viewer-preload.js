'use strict';

const { contextBridge, ipcRenderer } = require('electron');

let subscriber = null;
let bufferedPayload = null;

function sanitizePayload(payload) {
  return Object.freeze({
    mode: payload?.mode === 'image' ? 'image' : 'svg',
    dataUrl: typeof payload?.dataUrl === 'string' ? payload.dataUrl : '',
    svgText: typeof payload?.svgText === 'string' ? payload.svgText : '',
    fileName: typeof payload?.fileName === 'string' ? payload.fileName.slice(0, 512) : '',
    filePath: typeof payload?.filePath === 'string' ? payload.filePath : '',
    mimeType: typeof payload?.mimeType === 'string' ? payload.mimeType.slice(0, 64) : 'image/svg+xml',
    size: Number.isFinite(Number(payload?.size)) ? Number(payload.size) : 0,
    title: typeof payload?.title === 'string' ? payload.title.slice(0, 256) : '',
  });
}

ipcRenderer.on('svg-viewer:data', (_event, payload) => {
  const safePayload = sanitizePayload(payload);
  bufferedPayload = safePayload;
  if (subscriber) subscriber(safePayload);
});

contextBridge.exposeInMainWorld(
  'svgViewer',
  Object.freeze({
    onData(callback) {
      if (typeof callback !== 'function') {
        throw new TypeError('SVG viewer onData requires a callback');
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
    savePng(defaultName, dataUrl) {
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) {
        return Promise.resolve({ success: false, error: 'Invalid PNG data' });
      }
      return ipcRenderer.invoke('svg-viewer:export-png', {
        defaultName: typeof defaultName === 'string' ? defaultName.slice(0, 256) : 'export.png',
        dataUrl,
      });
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

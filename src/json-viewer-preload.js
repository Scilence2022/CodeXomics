'use strict';

const { contextBridge, ipcRenderer } = require('electron');

let subscriber = null;
let bufferedPayload = null;

function sanitizePayload(payload) {
  return Object.freeze({
    content: typeof payload?.content === 'string' ? payload.content : '',
    fileName: typeof payload?.fileName === 'string' ? payload.fileName.slice(0, 512) : '',
    sha256: typeof payload?.sha256 === 'string' ? payload.sha256.slice(0, 64) : '',
    size: Number.isFinite(Number(payload?.size)) ? Number(payload.size) : 0,
    title: typeof payload?.title === 'string' ? payload.title.slice(0, 256) : '',
    eyebrow: typeof payload?.eyebrow === 'string' ? payload.eyebrow.slice(0, 128) : '',
  });
}

ipcRenderer.on('json-viewer:data', (_event, payload) => {
  const safePayload = sanitizePayload(payload);
  bufferedPayload = safePayload;
  if (subscriber) subscriber(safePayload);
});

contextBridge.exposeInMainWorld(
  'dgrJsonViewer',
  Object.freeze({
    onData(callback) {
      if (typeof callback !== 'function') {
        throw new TypeError('DGR JSON viewer onData requires a callback');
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
  })
);

// A one-way locale snapshot for this window's interface.
contextBridge.exposeInMainWorld('electronAPI', {
  onInterfaceLocale(callback) {
    if (typeof callback !== 'function') throw new TypeError('Locale listener must be a function');
    const listener = (_event, locale) => callback(locale);
    ipcRenderer.on('interface-locale', listener);
    return () => ipcRenderer.removeListener('interface-locale', listener);
  },
});

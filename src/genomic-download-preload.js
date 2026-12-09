'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') throw new TypeError('Expected a listener function');
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('genomicDownload', {
  selectDirectory: () => ipcRenderer.invoke('selectDirectory'),
  downloadFile: (url, outputPath, projectInfo) => ipcRenderer.invoke('downloadFile', url, outputPath, projectInfo),
  onSetDownloadType: callback => subscribe('set-download-type', callback),
  onSetActiveProject: callback => subscribe('set-active-project', callback),
  onEditAction: callback => {
    if (typeof callback !== 'function') throw new TypeError('Expected an edit action listener');
    return subscribe('tool-menu-action', action => {
      if (['copy', 'cut', 'paste', 'select-all'].includes(action)) callback(action);
    });
  },
});

// I18nManager needs only a one-way, read-only interface locale snapshot.
contextBridge.exposeInMainWorld('electronAPI', {
  onInterfaceLocale: callback => subscribe('interface-locale', callback),
});

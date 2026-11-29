'use strict';

// Narrow bridge for the Command Line window (src/cli-console.html). The page
// can ask the main process to run one `codexomics` command line at a time and
// receives its output; it has no other IPC access.

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') throw new TypeError(`${channel} needs a callback`);
  const listener = (_event, payload) => callback(Object.freeze({ ...payload }));
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld(
  'codexomicsConsole',
  Object.freeze({
    info: () => ipcRenderer.invoke('cli-console:info'),
    catalog: () => ipcRenderer.invoke('cli-console:catalog'),
    run: line => ipcRenderer.invoke('cli-console:run', String(line ?? '')),
    cancel: runId => ipcRenderer.invoke('cli-console:cancel', Number(runId)),
    onOutput: callback => subscribe('cli-console:output', callback),
    onExit: callback => subscribe('cli-console:exit', callback),
  })
);

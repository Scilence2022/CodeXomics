import { describe, it, expect, vi } from 'vitest';
import path from 'path';
import { EventEmitter } from 'events';
import { createRequire } from 'module';
import { loadScript } from '../helpers/load-script';

const require = createRequire(import.meta.url);

function loadWindowFactory(projectManager) {
  const webContents = Object.assign(new EventEmitter(), {
    send: vi.fn(),
    setWindowOpenHandler: vi.fn(),
  });
  const win = Object.assign(new EventEmitter(), {
    loadFile: vi.fn(),
    show: vi.fn(),
    webContents,
  });

  const captureOptions = vi.fn();
  function BrowserWindow(options) {
    captureOptions(options);
    return win;
  }
  BrowserWindow.getAllWindows = () => (projectManager ? [projectManager] : []);

  const project = { name: 'actual project' };
  const setActiveProject = vi.fn();
  const registerReadOnlyWindow = vi.fn();
  const shell = { openExternal: vi.fn().mockResolvedValue(undefined) };
  const ipcMain = new EventEmitter();
  const { exported: wm } = loadScript('src/main/window-management.js', {
    __dirname: path.resolve('src/main'),
    process,
    require: name => {
      if (name === 'electron') return { BrowserWindow, ipcMain, shell, dialog: {} };
      if (name === './project-ipc') return { getCurrentProjectInfo: () => project, setActiveProject };
      if (name === '../i18n/i18n-main') return { registerReadOnlyWindow };
      if (name === './workspace-host-manager' || name === './circos-ipc') return {};
      if (name === './security-utils') {
        return {
          ...require('../../src/main/security-utils'),
          isWindowAtFile: (window, file) => window === projectManager && file === 'project-manager.html',
        };
      }
      return require(name);
    },
  });
  wm.setWindowMgmtDependencies({ createToolWindowMenu: vi.fn() });
  return { wm, win, webContents, project, setActiveProject, captureOptions, registerReadOnlyWindow, shell, ipcMain };
}

describe('genomic download menu window', () => {
  it('loads the shipped page in a sandbox and sends project data after load', () => {
    const { wm, win, webContents, project, captureOptions, registerReadOnlyWindow } = loadWindowFactory();

    expect(wm.createGenomicDownloadWindow('ncbi-unified')).toBe(win);
    expect(captureOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        webPreferences: expect.objectContaining({
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          preload: path.resolve('src/genomic-download-preload.js'),
        }),
      })
    );
    expect(registerReadOnlyWindow).toHaveBeenCalledWith(win);
    expect(win.loadFile).toHaveBeenCalledWith(path.resolve('src/genomic-data-download.html'));
    win.emit('ready-to-show');
    expect(win.show).toHaveBeenCalled();
    webContents.emit('did-finish-load');
    expect(webContents.send).toHaveBeenCalledWith('set-download-type', 'ncbi-unified');
    expect(webContents.send).toHaveBeenCalledWith('set-active-project', project);
  });

  it('opens a provider preview in the default browser without granting a popup', () => {
    const { wm, webContents, shell } = loadWindowFactory();
    wm.createGenomicDownloadWindow('ncbi-unified');

    const openPreview = webContents.setWindowOpenHandler.mock.calls[0][0];
    const official = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi';
    expect(openPreview({ url: official })).toEqual({ action: 'deny' });
    expect(shell.openExternal).toHaveBeenCalledOnce();
    expect(shell.openExternal).toHaveBeenCalledWith(official);

    expect(openPreview({ url: 'https://example.org/dataset' })).toEqual({ action: 'deny' });
    expect(shell.openExternal).toHaveBeenCalledOnce();

    for (const eventName of ['will-navigate', 'will-redirect']) {
      const preventDefault = vi.fn();
      webContents.emit(eventName, { preventDefault });
      expect(preventDefault).toHaveBeenCalledOnce();
    }
  });

  it('accepts the project response only from the active project manager and cleans up on close', () => {
    const projectManager = { webContents: { send: vi.fn(), mainFrame: {} } };
    const { wm, win, webContents, ipcMain, setActiveProject } = loadWindowFactory(projectManager);
    wm.createGenomicDownloadWindow('ncbi-unified');
    webContents.emit('did-finish-load');

    const channel = 'project-manager-current-project-response';
    expect(projectManager.webContents.send).toHaveBeenCalledWith('request-current-project-for-download');
    ipcMain.emit(channel, { sender: webContents }, { name: 'other window' });
    expect(setActiveProject).not.toHaveBeenCalled();
    const source = { sender: projectManager.webContents, senderFrame: projectManager.webContents.mainFrame };
    const managerProject = { name: 'project manager selection' };
    ipcMain.emit(channel, source, managerProject);
    expect(setActiveProject).toHaveBeenCalledWith(managerProject);
    expect(webContents.send).toHaveBeenCalledWith('set-active-project', managerProject);
    expect(ipcMain.listenerCount(channel)).toBe(0);

    webContents.emit('did-finish-load');
    expect(ipcMain.listenerCount(channel)).toBe(1);
    win.emit('closed');
    expect(ipcMain.listenerCount(channel)).toBe(0);
  });
});

describe('genomic download preload', () => {
  it('exposes only named operations and omits the IPC event from callbacks', async () => {
    const world = {};
    const ipcRenderer = Object.assign(new EventEmitter(), { invoke: vi.fn().mockResolvedValue({ success: true }) });
    loadScript('src/genomic-download-preload.js', {
      require: name => {
        expect(name).toBe('electron');
        return {
          ipcRenderer,
          contextBridge: { exposeInMainWorld: (name, api) => (world[name] = api) },
        };
      },
    });

    expect(Object.keys(world.genomicDownload).sort()).toEqual([
      'downloadFile',
      'onEditAction',
      'onSetActiveProject',
      'onSetDownloadType',
      'selectDirectory',
    ]);
    expect(Object.keys(world.electronAPI)).toEqual(['onInterfaceLocale']);
    await world.genomicDownload.selectDirectory();
    expect(ipcRenderer.invoke).toHaveBeenCalledWith('selectDirectory');

    const edit = vi.fn();
    const stopListening = world.genomicDownload.onEditAction(edit);
    ipcRenderer.emit('tool-menu-action', { irrelevant: true }, 'preferences');
    ipcRenderer.emit('tool-menu-action', { irrelevant: true }, 'select-all');
    expect(edit.mock.calls).toEqual([['select-all']]);
    stopListening();
    ipcRenderer.emit('tool-menu-action', {}, 'copy');
    expect(edit).toHaveBeenCalledOnce();

    const type = vi.fn();
    world.genomicDownload.onSetDownloadType(type);
    ipcRenderer.emit('set-download-type', { irrelevant: true }, 'ncbi-unified');
    expect(type.mock.calls).toEqual([['ncbi-unified']]);
  });
});

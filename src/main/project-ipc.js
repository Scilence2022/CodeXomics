// @ts-check
'use strict';

/**
 * Project Manager IPC Handlers Module for CodeXomics
 *
 * Contains all Project-Manager-related IPC handlers extracted from main.js.
 * This module exports a registerProjectIpcHandlers(deps) function.
 *
 * @module project-ipc
 */

const { ipcMain, dialog, app, BrowserWindow, shell } = require('electron');
const { randomUUID } = require('crypto');
const { TextDecoder } = require('node:util');
const {
  readProjectDefaults,
  writeProjectDefaults,
  directoryIdentity,
  isSelectedProjectDirectory,
} = require('./project-defaults');
const path = require('path');
const fs = require('fs');
const { DEFAULT_PROJECT_FOLDERS, createTemplateFolders } = require('../renderer/modules/ProjectUtils');
const { classifyProjectFileOpen } = require('../shared/project-file-opener');
const workspaceHostManager = require('./workspace-host-manager');
const { updateRecentProjectsMenu, updateProjectManagerMenuState } = require('./menu-builder');
const { dispatchProjectManagerAction, dispatchProjectTool } = require('./project-manager-dispatch');
const { ProjectDirectoryWatcher } = require('./project-directory-watcher');
const {
  FILE_CAPABILITIES,
  createSecureWebPreferences,
  rememberApprovedPath,
  rememberApprovedDialogPaths,
  assertAllowedFileAccess,
  assertInsideRoot,
  isWindowAtFile,
  isMainFrameAtFile,
} = require('./security-utils');

function assertSafeProjectSegment(value, label = 'name') {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Invalid project ${label}`);
  }

  const trimmed = value.trim();
  const hasControlCharacter = [...trimmed].some(char => char.charCodeAt(0) < 32);
  if (trimmed === '.' || trimmed === '..' || trimmed !== path.basename(trimmed) || /[<>:"/\\|?*]/.test(trimmed) || hasControlCharacter) {
    throw new Error(`Invalid project ${label}`);
  }
  return trimmed;
}

function assertSafeProjectRelativePath(value, label = 'relative path') {
  if (!value) return '';
  if (typeof value !== 'string') {
    throw new Error(`Invalid project ${label}`);
  }

  const normalized = value.replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  if (
    path.isAbsolute(value) ||
    normalized.startsWith('/') ||
    parts.some(part => part === '..' || /[<>:"|?*]/.test(part) || [...part].some(char => char.charCodeAt(0) < 32))
  ) {
    throw new Error(`Invalid project ${label}`);
  }
  return parts.join(path.sep);
}

/**
 * Register all Project Manager IPC handlers.
 *
 * @param {Object} deps - Dependencies object containing shared state and functions
 * @param {BrowserWindow} deps.mainWindow - Main BrowserWindow instance
 * @param {Map} deps.windowRegistry - Window registry for multi-window support
 * @param {Function} deps.createProjectManagerWindow - Create Project Manager window
 * @param {Function} deps.generateWindowId - Generate unique window ID
 * @param {Function} deps.registerGenomeWindow - Register a genome window
 * @param {Function} deps.unregisterGenomeWindow - Unregister a genome window
 * @param {Function} deps.cleanupWindowRegistration - Cleanup window registration
 * @param {Function} deps.registerWindowTab - Register a genome window with the window-level tab coordinator
 * @param {BrowserWindow} deps.currentActiveWindow - Currently active window
 * @param {Function} deps.setCurrentActiveWindow - Set current active window reference
 * @param {Function} deps.createMenu - Menu creation function
 * @param {Function} deps.createToolWindowMenu - Tool window menu creation
 * @param {Function} deps.getCurrentMainWindow - Get current main window reference
 */
// Project management functions for genomic data download
let currentActiveProject = null;

function getCurrentProjectInfo() {
  return currentActiveProject;
}

function setActiveProject(projectInfo) {
  currentActiveProject = projectInfo;
  console.log('Active project set:', projectInfo);
  const summary = projectInfo && typeof projectInfo.id === 'string'
    ? { id: projectInfo.id, name: typeof projectInfo.name === 'string' ? projectInfo.name : '' }
    : null;
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) continue;
    try {
      win.webContents.send('active-project-changed', summary);
    } catch {
      // Ignore closed/unready windows.
    }
  }
}

function getActiveProjectDirectory(projectId) {
  const project = getCurrentProjectInfo();
  if (!projectId || project?.id !== projectId) {
    throw new Error('Select the project again before writing to its folder');
  }
  if (typeof project.dataFolderPath !== 'string' || !path.isAbsolute(project.dataFolderPath)) {
    throw new Error('The selected project does not have a data directory');
  }
  // Selecting a project in the UI does not itself grant filesystem access.
  return assertAllowedFileAccess(app, project.dataFolderPath, {
    operation: 'write to project directory',
    capability: FILE_CAPABILITIES.WRITE,
  });
}

function assertProjectDestination(projectDir, relativePath) {
  const targetPath = assertInsideRoot(projectDir, path.join(projectDir, relativePath), 'project destination');
  return assertAllowedFileAccess(app, targetPath, {
    operation: 'write to project destination',
    capability: FILE_CAPABILITIES.WRITE,
    resolvePhysical: true,
  });
}

// Serialize replacements of the same file so a slow earlier save cannot win.
const pendingProjectWrites = new Map();

async function writeProjectMetadata(filePath, data, createOnly = false) {
  const previous = pendingProjectWrites.get(filePath);
  const write = (previous || Promise.resolve()).then(async () => {
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    const temporaryPath = path.join(path.dirname(filePath), `.codexomics-${randomUUID()}.tmp`);
    const handle = await fs.promises.open(temporaryPath, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(data, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (createOnly) {
        // Publish the complete file atomically, without replacing an existing destination.
        await fs.promises.link(temporaryPath, filePath);
        await fs.promises.unlink(temporaryPath);
      } else {
        await fs.promises.rename(temporaryPath, filePath);
      }
    } catch (error) {
      await fs.promises.unlink(temporaryPath).catch(cleanupError => {
        console.warn('Could not remove temporary project file:', cleanupError);
      });
      throw error;
    }
  });
  // Only the queue swallows failures. Each caller receives its own error.
  const tail = write.catch(() => {});
  pendingProjectWrites.set(filePath, tail);
  try {
    await write;
  } finally {
    if (pendingProjectWrites.get(filePath) === tail) pendingProjectWrites.delete(filePath);
  }
}

function registerProjectIpcHandlers(deps) {
  const setActiveMainWindow = win => {
    if (typeof deps.setCurrentActiveWindow === 'function') {
      deps.setCurrentActiveWindow(win);
    } else {
      deps.currentActiveWindow = win;
    }
  };

  const projectDefaultsSender = event =>
    isMainFrameAtFile(event, path.join(__dirname, '..', 'renderer', 'index.html')) ||
    isMainFrameAtFile(event, path.join(__dirname, '..', 'project-manager.html'));
  const readDefaults = () => {
    const { directory, importMode } = readProjectDefaults(app.getPath('userData'));
    return { success: true, directory, importMode };
  };
  ipcMain.handle('project-defaults:read', event => {
    try {
      if (!projectDefaultsSender(event)) throw new Error('Project settings unavailable in this window');
      return readDefaults();
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
  ipcMain.handle('project:get-primers-for-file', async (event, filePath) => {
    try {
      if (!projectDefaultsSender(event)) throw new Error('Project primers unavailable in this window');
      const { findProjectPrimersForFile } = require('./workspace-projects');
      const result = await findProjectPrimersForFile(app.getPath('userData'), filePath);
      return { success: true, ...(result || { projectId: null, projectName: null, primers: [], primerPairs: [] }) };
    } catch (error) {
      return { success: false, error: error.message, primers: [], primerPairs: [] };
    }
  });
  ipcMain.handle('project-defaults:choose-directory', async event => {
    try {
      if (!isMainFrameAtFile(event, path.join(__dirname, '..', 'renderer', 'index.html'))) {
        throw new Error('Open Projects settings first');
      }
      const { directory } = readProjectDefaults(app.getPath('userData'));
      const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
        title: 'Default location for new projects',
        properties: ['openDirectory', 'createDirectory'],
        defaultPath: directory || app.getPath('documents'),
      });
      if (result.canceled || !result.filePaths.length) return { ...readDefaults(), canceled: true };
      const selection = directoryIdentity(result.filePaths[0]);
      const userData = fs.realpathSync(app.getPath('userData'));
      if (selection.directory === userData || selection.directory.startsWith(userData + path.sep)) {
        throw new Error('Select a project location outside private application storage');
      }
      writeProjectDefaults(app.getPath('userData'), selection);
      return readDefaults();
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
  ipcMain.handle('project-defaults:update', (event, patch) => {
    try {
      if (!isMainFrameAtFile(event, path.join(__dirname, '..', 'renderer', 'index.html'))) {
        throw new Error('Open Projects settings first');
      }
      if (patch?.resetDirectory === true) {
        writeProjectDefaults(app.getPath('userData'), { directory: null, identity: null });
      } else if (['copy', 'reference'].includes(patch?.importMode)) {
        writeProjectDefaults(app.getPath('userData'), { importMode: patch.importMode });
      } else throw new Error('Invalid project preference');
      return readDefaults();
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
  ipcMain.handle('project-defaults:open-maintenance', async event => {
    try {
      if (!isMainFrameAtFile(event, path.join(__dirname, '..', 'renderer', 'index.html'))) {
        throw new Error('Open Storage settings first');
      }
      const target = deps.createProjectManagerWindow();
      if (!target || target.isDestroyed()) throw new Error('Project Manager unavailable');
      if (target.webContents.isLoading()) {
        target.webContents.once('did-finish-load', () => target.webContents.send('menu-storage-health'));
      } else target.webContents.send('menu-storage-health');
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handler for showing project open dialog
  ipcMain.handle('show-project-open-dialog', async (event, projectName) => {
    try {
      const { response } = await dialog.showMessageBox({
        type: 'question',
        buttons: ['Open in Current Window', 'Open in New Window', 'Cancel'],
        defaultId: 0,
        title: 'Open Project',
        message: `Open "${projectName}"?`,
        detail:
          `Choose how to open this project:\n\n` +
          `• Open in Current Window: Close current project and open new project here\n` +
          `• Open in New Window: Keep current project and open new project in a new application instance\n` +
          `• Cancel: Don't open the project`,
        noLink: true,
      });

      return { success: true, choice: response }; // 0 = current, 1 = new, 2 = cancel
    } catch (error) {
      console.error('Error showing project open dialog:', error);
      return { success: false, error: error.message };
    }
  });

  // Handler for opening project in new process
  ipcMain.handle('open-project-in-new-process', async (event, filePath) => {
    try {
      const safeFilePath = assertAllowedFileAccess(app, filePath, {
        operation: 'open project in new process',
        mustExist: true,
      });
      const { spawn } = require('child_process');
      const electronPath = process.execPath;
      const appPath = app.getAppPath();

      console.log('🚀 Starting new application instance...');
      console.log('   Electron path:', electronPath);
      console.log('   App path:', appPath);
      console.log('   Project file:', safeFilePath);

      // Start new process with project file path as argument
      const child = spawn(electronPath, [appPath, '--open-project', safeFilePath], {
        detached: true,
        stdio: 'ignore',
      });

      child.unref();

      console.log('✅ New application instance started with PID:', child.pid);
      return { success: true, pid: child.pid };
    } catch (error) {
      console.error('Error opening project in new process:', error);
      return { success: false, error: error.message };
    }
  });

  // ... existing code ...

  // Handle project directory selection
  ipcMain.handle('selectProjectDirectory', async () => {
    try {
      const { dialog } = require('electron');
      const result = await dialog.showOpenDialog(null, {
        properties: ['openDirectory', 'createDirectory'],
        title: 'Select Project Location',
      });

      if (!result.canceled && result.filePaths.length > 0) {
        rememberApprovedDialogPaths(result, {
          source: 'user-project-directory-dialog',
          operation: 'selectProjectDirectory',
        });
        return { success: true, filePath: result.filePaths[0] };
      }

      return { success: false, canceled: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handle project file selection
  ipcMain.handle('selectProjectFile', async () => {
    try {
      const { dialog } = require('electron');
      const result = await dialog.showOpenDialog(null, {
        properties: ['openFile'],
        filters: [
          { name: 'CodeXomics Project Files', extensions: ['GAI', 'prj.GAI'] },
          { name: 'XML Files', extensions: ['xml'] },
          { name: 'Project Files', extensions: ['genomeproj', 'json'] },
          { name: 'All Files', extensions: ['*'] },
        ],
        title: 'Open Project File',
      });

      if (!result.canceled && result.filePaths.length > 0) {
        rememberApprovedDialogPaths(result, {
          source: 'user-project-file-dialog',
          operation: 'selectProjectFile',
        });
        return { success: true, filePath: result.filePaths[0] };
      }

      return { success: false, canceled: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handle multiple file selection
  ipcMain.handle('selectMultipleFiles', async () => {
    try {
      const { dialog } = require('electron');
      const result = await dialog.showOpenDialog(null, {
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: 'All Files', extensions: ['*'] },
          {
            name: 'Genome Files',
            extensions: [
              'fasta',
              'fa',
              'fas',
              'gff',
              'gff3',
              'gtf',
              'vcf',
              'bam',
              'sam',
              'wig',
              'bw',
              'bigwig',
              'bedgraph',
              'bdg',
              'gz',
              'bed',
              'gb',
              'gbk',
              'gbff',
            ],
          },
        ],
        title: 'Select Files to Add',
      });

      if (!result.canceled && result.filePaths.length > 0) {
        rememberApprovedDialogPaths(result, {
          source: 'user-project-files-dialog',
          operation: 'selectMultipleFiles',
        });
        return { success: true, filePaths: result.filePaths };
      }

      return { success: false, canceled: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handle FASTA file selection for BLAST
  ipcMain.handle('selectFastaFile', async () => {
    try {
      const { dialog } = require('electron');
      const result = await dialog.showOpenDialog(null, {
        properties: ['openFile'],
        filters: [
          { name: 'FASTA files', extensions: ['fasta', 'fa', 'fas'] },
          { name: 'Text files', extensions: ['txt'] },
          { name: 'All files', extensions: ['*'] },
        ],
        title: 'Select FASTA file for BLAST database',
      });

      if (!result.canceled && result.filePaths.length > 0) {
        rememberApprovedDialogPaths(result, {
          source: 'user-blast-fasta-dialog',
          operation: 'selectFastaFile',
        });
        return { success: true, filePath: result.filePaths[0] };
      }

      return { success: false, canceled: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handle project creation
  ipcMain.handle('createProjectDirectory', async (event, location, projectName) => {
    try {
      const safeLocation = assertAllowedFileAccess(app, location, { operation: 'create project directory' });
      const safeProjectName = assertSafeProjectSegment(projectName, 'name');
      const projectPath = path.join(safeLocation, safeProjectName);

      // Create project directory if it doesn't exist
      if (!fs.existsSync(projectPath)) {
        fs.mkdirSync(projectPath, { recursive: true });
      }

      // Create project subdirectories
      const subdirs = DEFAULT_PROJECT_FOLDERS.map(folder => folder.path[0]);
      subdirs.forEach(subdir => {
        const subdirPath = path.join(projectPath, subdir);
        if (!fs.existsSync(subdirPath)) {
          fs.mkdirSync(subdirPath, { recursive: true });
        }
      });

      rememberApprovedPath(projectPath);
      return { success: true, projectPath: projectPath };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handle project file loading
  ipcMain.handle('loadProjectFile', async (event, filePath) => {
    try {
      const safeFilePath = assertAllowedFileAccess(app, filePath, {
        operation: 'load project file',
        mustExist: true,
      });
      const content = fs.readFileSync(safeFilePath, 'utf8');
      const fileName = path.basename(safeFilePath);
      return { success: true, content: content, fileName: fileName };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  const openFileInNewGenomeTab = async (safeFilePath, options = {}) => {
    const result = await deps.openGenomeTab(safeFilePath, () => {
      const sourceWindow =
        (typeof deps.getCurrentMainWindow === 'function' && deps.getCurrentMainWindow()) ||
        (typeof deps.getCurrentActiveWindow === 'function' && deps.getCurrentActiveWindow()) ||
        null;
      const newMainWindow = deps.createWindow({
        workspaceSourceWindow: sourceWindow,
        preferCurrentWorkspace: true,
      });

      const sendFileToNewView = () => {
        if (newMainWindow.isDestroyed()) return;
        if (options && Object.keys(options).length > 0) {
          newMainWindow.webContents.send('load-file', safeFilePath, options);
        } else {
          newMainWindow.webContents.send('load-file', safeFilePath);
        }
        newMainWindow.focus();
        setActiveMainWindow(newMainWindow);
        deps.createMenu();
      };

      if (newMainWindow.webContents.isLoading()) {
        newMainWindow.webContents.once('did-finish-load', sendFileToNewView);
      } else {
        sendFileToNewView();
      }

      return newMainWindow;
    });
    return { ...result, message: result.reused ? 'Existing genome tab activated' : 'New genome tab created with file' };
  };

  const MAX_SVG_VIEWER_BYTES = 25 * 1024 * 1024;
  const MAX_IMAGE_VIEWER_BYTES = 50 * 1024 * 1024;
  const MAX_JSON_VIEWER_BYTES = 30 * 1024 * 1024;
  const MAX_TEXT_VIEWER_BYTES = 2 * 1024 * 1024;
  const MAX_PREVIEW_IMAGE_BYTES = 5 * 1024 * 1024;

  const openFileInActiveOrNewGenomeTab = async (safeFilePath, options = {}) => {
    const activeWindow =
      (typeof deps.getCurrentMainWindow === 'function' && deps.getCurrentMainWindow()) ||
      (typeof deps.getCurrentActiveWindow === 'function' && deps.getCurrentActiveWindow()) ||
      null;
    if (activeWindow && !activeWindow.isDestroyed() && activeWindow.webContents && !activeWindow.webContents.isDestroyed()) {
      const sendTrack = () => {
        if (activeWindow.isDestroyed()) return;
        if (options && Object.keys(options).length > 0) {
          activeWindow.webContents.send('load-file', safeFilePath, options);
        } else {
          activeWindow.webContents.send('load-file', safeFilePath);
        }
        activeWindow.focus();
        setActiveMainWindow(activeWindow);
        deps.createMenu();
      };
      if (activeWindow.webContents.isLoading()) {
        activeWindow.webContents.once('did-finish-load', sendTrack);
      } else {
        sendTrack();
      }
      return {
        success: true,
        reused: true,
        loadedIntoActiveTab: true,
        windowId: activeWindow.windowId || null,
        message: 'Track loaded into active genome tab',
      };
    }
    return await openFileInNewGenomeTab(safeFilePath, options);
  };

  const openViewerWindowFallback = async ({ htmlPath, preloadPath, title, channel, payload, width = 1040, height = 760 }) => {
    const webPreferences = preloadPath
      ? createSecureWebPreferences({ preload: preloadPath })
      : createSecureWebPreferences();
    const viewerWindow = new BrowserWindow({
      width,
      height,
      minWidth: 680,
      minHeight: 460,
      title,
      icon: path.join(__dirname, '..', 'assets', 'icon.png'),
      backgroundColor: '#ffffff',
      resizable: true,
      minimizable: true,
      maximizable: true,
      show: false,
      webPreferences,
    });
    viewerWindow.setMenuBarVisibility(false);
    viewerWindow.webContents.once('did-finish-load', () => {
      if (!viewerWindow.isDestroyed() && channel && payload !== undefined) {
        viewerWindow.webContents.send(channel, payload);
      }
    });
    viewerWindow.once('ready-to-show', () => viewerWindow.show());
    await viewerWindow.loadFile(htmlPath);
    return viewerWindow;
  };

  const openMarkdownProjectFile = async (event, safeFilePath) => {
    const content = await fs.promises.readFile(safeFilePath, 'utf8');
    const fileName = path.basename(safeFilePath);
    const htmlPath = path.join(__dirname, '..', 'markdown-viewer.html');
    const payload = {
      content,
      filePath: safeFilePath,
      fileName,
      title: fileName,
      resolvedImages: {},
    };
    if (typeof workspaceHostManager?.openMarkdownTab === 'function') {
      const tabInfo = await workspaceHostManager.openMarkdownTab({
        sender: event?.sender,
        title: fileName,
        webPreferences: createSecureWebPreferences(),
        htmlPath,
        payload,
      });
      if (tabInfo) {
        return {
          success: true,
          openedInTab: true,
          reused: Boolean(tabInfo.reused),
          documentId: tabInfo.documentId,
          contextId: tabInfo.contextId,
          workspaceId: tabInfo.workspaceId,
          filePath: safeFilePath,
          fileName,
        };
      }
    }
    await openViewerWindowFallback({
      htmlPath,
      title: `${fileName} — Markdown Viewer`,
      channel: 'load-markdown',
      payload,
      width: 980,
      height: 760,
    });
    return { success: true, openedInTab: false, reused: false, filePath: safeFilePath, fileName };
  };

  const openSvgOrImageProjectFile = async (event, safeFilePath, descriptor) => {
    const stat = await fs.promises.stat(safeFilePath);
    if (!stat.isFile()) throw new Error('Expected a regular file');
    const isSvg = descriptor.target === 'svg';
    const limit = isSvg ? MAX_SVG_VIEWER_BYTES : MAX_IMAGE_VIEWER_BYTES;
    if (stat.size > limit) {
      throw new Error(`File exceeds the ${Math.round(limit / (1024 * 1024))} MB built-in viewer limit`);
    }
    const buffer = await fs.promises.readFile(safeFilePath);
    const fileName = path.basename(safeFilePath);
    const mimeType = descriptor.mimeType || (isSvg ? 'image/svg+xml' : 'image/png');
    const payload = {
      mode: isSvg ? 'svg' : 'image',
      dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`,
      svgText: isSvg ? buffer.toString('utf8') : '',
      fileName,
      filePath: safeFilePath,
      mimeType,
      size: stat.size,
      title: fileName,
    };
    const htmlPath = path.join(__dirname, '..', 'svg-viewer.html');
    const preloadPath = path.join(__dirname, '..', 'svg-viewer-preload.js');
    if (typeof workspaceHostManager?.openViewerTab === 'function') {
      const tabInfo = await workspaceHostManager.openViewerTab({
        sender: event?.sender,
        kind: isSvg ? 'svg' : 'image',
        filePath: safeFilePath,
        title: fileName,
        webPreferences: createSecureWebPreferences({ preload: preloadPath }),
        htmlPath,
        channel: 'svg-viewer:data',
        payload,
      });
      if (tabInfo) {
        return {
          success: true,
          openedInTab: true,
          reused: Boolean(tabInfo.reused),
          documentId: tabInfo.documentId,
          contextId: tabInfo.contextId,
          workspaceId: tabInfo.workspaceId,
          filePath: safeFilePath,
          fileName,
        };
      }
    }
    await openViewerWindowFallback({
      htmlPath,
      preloadPath,
      title: `${fileName} — ${isSvg ? 'SVG Viewer' : 'Image Viewer'}`,
      channel: 'svg-viewer:data',
      payload,
    });
    return { success: true, openedInTab: false, reused: false, filePath: safeFilePath, fileName };
  };

  const openJsonProjectFile = async (event, safeFilePath) => {
    const stat = await fs.promises.stat(safeFilePath);
    if (!stat.isFile()) throw new Error('Expected a regular file');
    if (stat.size > MAX_JSON_VIEWER_BYTES) {
      throw new Error(`JSON file exceeds the ${Math.round(MAX_JSON_VIEWER_BYTES / (1024 * 1024))} MB viewer limit`);
    }
    const content = await fs.promises.readFile(safeFilePath, 'utf8');
    const fileName = path.basename(safeFilePath);
    const payload = {
      content,
      fileName,
      sha256: '',
      size: stat.size,
      title: fileName,
      eyebrow: 'Project JSON document',
    };
    const htmlPath = path.join(__dirname, '..', 'json-viewer.html');
    const preloadPath = path.join(__dirname, '..', 'json-viewer-preload.js');
    if (typeof workspaceHostManager?.openViewerTab === 'function') {
      const tabInfo = await workspaceHostManager.openViewerTab({
        sender: event?.sender,
        kind: 'json',
        filePath: safeFilePath,
        title: fileName,
        webPreferences: createSecureWebPreferences({ preload: preloadPath }),
        htmlPath,
        channel: 'json-viewer:data',
        payload,
      });
      if (tabInfo) {
        return {
          success: true,
          openedInTab: true,
          reused: Boolean(tabInfo.reused),
          documentId: tabInfo.documentId,
          contextId: tabInfo.contextId,
          workspaceId: tabInfo.workspaceId,
          filePath: safeFilePath,
          fileName,
        };
      }
    }
    await openViewerWindowFallback({
      htmlPath,
      preloadPath,
      title: `${fileName} — JSON Viewer`,
      channel: 'json-viewer:data',
      payload,
      width: 1100,
      height: 780,
    });
    return { success: true, openedInTab: false, reused: false, filePath: safeFilePath, fileName };
  };

  const openTextOrTableProjectFile = async (event, safeFilePath, descriptor) => {
    const handle = await fs.promises.open(safeFilePath, 'r');
    let stat;
    let bytesRead = 0;
    let sample;
    try {
      stat = await handle.stat();
      if (!stat.isFile()) throw new Error('Expected a regular file');
      const toRead = Math.min(stat.size, MAX_TEXT_VIEWER_BYTES);
      const buffer = Buffer.alloc(toRead);
      const readRes = await handle.read(buffer, 0, toRead, 0);
      bytesRead = readRes.bytesRead;
      sample = buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }

    const truncated = stat.size > bytesRead;
    const content = new TextDecoder('utf-8', { fatal: false }).decode(sample, { stream: truncated });
    const fileName = path.basename(safeFilePath);
    const isTable = descriptor.target === 'table';
    const payload = {
      mode: isTable ? 'table' : 'text',
      content,
      fileName,
      filePath: safeFilePath,
      extension: descriptor.extension || path.extname(safeFilePath).toLowerCase(),
      delimiter: descriptor.delimiter || '',
      size: stat.size,
      displayedBytes: bytesRead,
      truncated,
      title: fileName,
    };
    const htmlPath = path.join(__dirname, '..', 'text-viewer.html');
    const preloadPath = path.join(__dirname, '..', 'text-viewer-preload.js');
    if (typeof workspaceHostManager?.openViewerTab === 'function') {
      const tabInfo = await workspaceHostManager.openViewerTab({
        sender: event?.sender,
        kind: isTable ? 'table' : 'text',
        filePath: safeFilePath,
        title: fileName,
        webPreferences: createSecureWebPreferences({ preload: preloadPath }),
        htmlPath,
        channel: 'text-viewer:data',
        payload,
      });
      if (tabInfo) {
        return {
          success: true,
          openedInTab: true,
          reused: Boolean(tabInfo.reused),
          documentId: tabInfo.documentId,
          contextId: tabInfo.contextId,
          workspaceId: tabInfo.workspaceId,
          filePath: safeFilePath,
          fileName,
        };
      }
    }
    await openViewerWindowFallback({
      htmlPath,
      preloadPath,
      title: `${fileName} — ${isTable ? 'Table Viewer' : 'Text Viewer'}`,
      channel: 'text-viewer:data',
      payload,
    });
    return { success: true, openedInTab: false, reused: false, filePath: safeFilePath, fileName };
  };

  // Adaptive project file opener: routes each file type to the matching viewer or OS handler
  ipcMain.handle('openProjectFile', async (event, filePath, options = {}) => {
    try {
      const safeFilePath = assertAllowedFileAccess(app, filePath, {
        operation: 'open project file',
        mustExist: true,
      });
      const descriptor = classifyProjectFileOpen(safeFilePath, options);
      let result;
      switch (descriptor.target) {
        case 'genome': {
          const genomeOpts = descriptor.openPlasmidView ? { ...options, openPlasmidView: true } : options;
          result = await openFileInNewGenomeTab(safeFilePath, genomeOpts);
          break;
        }
        case 'genome-track':
          result = await openFileInActiveOrNewGenomeTab(safeFilePath, options);
          break;
        case 'markdown':
          result = await openMarkdownProjectFile(event, safeFilePath);
          break;
        case 'svg':
        case 'image':
          result = await openSvgOrImageProjectFile(event, safeFilePath, descriptor);
          break;
        case 'json':
          result = await openJsonProjectFile(event, safeFilePath);
          break;
        case 'table':
        case 'text':
          result = await openTextOrTableProjectFile(event, safeFilePath, descriptor);
          break;
        case 'external':
        default: {
          const openError = await shell.openPath(safeFilePath);
          if (openError) throw new Error(openError);
          result = {
            success: true,
            openedExternally: true,
            filePath: safeFilePath,
            fileName: path.basename(safeFilePath),
          };
          break;
        }
      }
      return {
        ...result,
        target: descriptor.target,
        viewer: descriptor.viewer,
        viewerName: descriptor.viewerName,
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Allow the built-in SVG Viewer to export a rendered PNG via native Save dialog
  ipcMain.handle('svg-viewer:export-png', async (event, payload = {}) => {
    try {
      if (!isMainFrameAtFile(event, path.join(__dirname, '..', 'svg-viewer.html'))) {
        throw new Error('Only the SVG Viewer may export PNG snapshots');
      }
      const dataUrl = typeof payload?.dataUrl === 'string' ? payload.dataUrl : '';
      const prefix = 'data:image/png;base64,';
      if (!dataUrl.startsWith(prefix)) {
        throw new Error('Invalid PNG payload');
      }
      const rawName = typeof payload?.defaultName === 'string' ? path.basename(payload.defaultName) : 'export.png';
      const defaultPath = rawName.toLowerCase().endsWith('.png') ? rawName : `${rawName}.png`;
      const { canceled, filePath: targetPath } = await dialog.showSaveDialog({
        title: 'Export PNG',
        defaultPath,
        filters: [{ name: 'PNG Image', extensions: ['png'] }],
      });
      if (canceled || !targetPath) {
        return { success: false, canceled: true };
      }
      const pngBuffer = Buffer.from(dataUrl.slice(prefix.length), 'base64');
      await fs.promises.writeFile(targetPath, pngBuffer);
      rememberApprovedPath(targetPath);
      return { success: true, filePath: targetPath, fileName: path.basename(targetPath) };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handle opening file in main window
  ipcMain.handle('openFileInMainWindow', async (event, filePath, options = {}) => {
    try {
      const safeFilePath = assertAllowedFileAccess(app, filePath, {
        operation: 'open file in main window',
        mustExist: true,
      });
      return await openFileInNewGenomeTab(safeFilePath, options);
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handle opening folder in file explorer
  ipcMain.handle('openFolderInExplorer', async (event, folderPath) => {
    try {
      const { shell } = require('electron');
      const safeFolderPath = assertAllowedFileAccess(app, folderPath, {
        operation: 'open folder',
        mustExist: true,
      });

      // Check whether the folder exists
      if (!fs.existsSync(safeFolderPath)) {
        return { success: false, error: 'Folder does not exist' };
      }

      // Open the folder in the file explorer
      if (!(await fs.promises.stat(safeFolderPath)).isDirectory()) throw new Error('Expected a directory');
      const openError = await shell.openPath(safeFolderPath);
      if (openError) throw new Error(openError);
      return { success: true, message: 'Folder opened in explorer' };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handle revealing a file or folder in the system file manager
  ipcMain.handle('showItemInFolder', async (event, filePath) => {
    try {
      const { shell } = require('electron');
      if (!filePath) {
        throw new Error('File path is required');
      }
      const safeFilePath = assertAllowedFileAccess(app, filePath, {
        operation: 'reveal item in folder',
        mustExist: true,
      });
      shell.showItemInFolder(safeFilePath);
      return { success: true, message: 'Item revealed in file manager' };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handle moving file within project (physical filesystem move)
  ipcMain.handle('moveFileInProject', async (event, currentPath, projectIdOrName, targetFolderPath) => {
    try {
      const safeCurrentPath = assertAllowedFileAccess(app, currentPath, {
        operation: 'move project file',
        capability: FILE_CAPABILITIES.WRITE,
        mustExist: true,
        resolvePhysical: true,
      });
      if (!fs.statSync(safeCurrentPath).isFile()) {
        throw new Error('Select a regular file to move');
      }

      const activeProject = getCurrentProjectInfo();
      let projectDir;
      if (activeProject && projectIdOrName && activeProject.id === projectIdOrName) {
        projectDir = getActiveProjectDirectory(projectIdOrName);
      } else {
        const safeProjectName = assertSafeProjectSegment(projectIdOrName, 'name');
        const documentsPath = app.getPath('documents');
        const projectsDir = path.join(documentsPath, 'GenomeExplorer Projects');
        projectDir = assertAllowedFileAccess(app, path.join(projectsDir, safeProjectName), {
          operation: 'move project file destination',
          capability: FILE_CAPABILITIES.WRITE,
          resolvePhysical: true,
        });
      }

      // Only physically move files that live inside the project directory.
      assertInsideRoot(projectDir, safeCurrentPath, 'source project file');

      const safeTargetFolderPath = assertSafeProjectRelativePath(targetFolderPath, 'target folder');
      const targetDir = assertProjectDestination(projectDir, safeTargetFolderPath);

      const fileName = path.basename(safeCurrentPath);
      const currentDir = path.dirname(safeCurrentPath);
      if (path.resolve(currentDir) === path.resolve(targetDir)) {
        const relativePath = path.relative(projectDir, safeCurrentPath).split(path.sep).join('/');
        return {
          success: true,
          newPath: safeCurrentPath,
          relativePath,
          fileName,
          moved: false,
          message: 'File is already in target folder',
        };
      }

      // Ensure the target directory exists
      fs.mkdirSync(targetDir, { recursive: true });

      const targetPath = path.join(targetDir, fileName);

      // If the target file already exists, generate a unique file name
      let finalTargetPath = targetPath;
      let counter = 1;
      while (fs.existsSync(finalTargetPath)) {
        const nameWithoutExt = path.parse(fileName).name;
        const extension = path.parse(fileName).ext;
        finalTargetPath = path.join(targetDir, `${nameWithoutExt}_${counter}${extension}`);
        counter++;
      }

      assertProjectDestination(projectDir, path.relative(projectDir, finalTargetPath));

      // Move the file on disk (with cross-device fallback)
      try {
        fs.renameSync(safeCurrentPath, finalTargetPath);
      } catch (renameError) {
        if (renameError?.code === 'EXDEV') {
          fs.copyFileSync(safeCurrentPath, finalTargetPath, fs.constants.COPYFILE_EXCL);
          fs.unlinkSync(safeCurrentPath);
        } else {
          throw renameError;
        }
      }

      const finalFileName = path.basename(finalTargetPath);
      const relativePath = path.relative(projectDir, finalTargetPath).split(path.sep).join('/');

      console.log(`✅ File moved from ${safeCurrentPath} to ${finalTargetPath}`);
      return {
        success: true,
        newPath: finalTargetPath,
        relativePath,
        fileName: finalFileName,
        moved: true,
        message: 'File moved successfully',
      };
    } catch (error) {
      console.error('Error moving file:', error);
      return { success: false, error: error.message };
    }
  });

  // Handle renaming file within project
  ipcMain.handle('renameFileInProject', async (event, currentPath, newFileName) => {
    try {
      const safeCurrentPath = assertAllowedFileAccess(app, currentPath, {
        operation: 'rename project file',
        mustExist: true,
      });
      const safeNewFileName = assertSafeProjectSegment(newFileName, 'file name');

      if (!fs.existsSync(safeCurrentPath)) {
        return { success: false, error: 'Source file does not exist' };
      }

      // Get the file directory and build the new file path
      const fileDir = path.dirname(safeCurrentPath);
      const newFilePath = path.join(fileDir, safeNewFileName);

      // Check whether the new file name already exists
      if (fs.existsSync(newFilePath)) {
        return { success: false, error: 'A file with this name already exists' };
      }

      // Validate that the new file name is legal
      // Rename the file
      fs.renameSync(safeCurrentPath, newFilePath);

      console.log(`✅ File renamed from ${safeCurrentPath} to ${newFilePath}`);
      return {
        success: true,
        newPath: newFilePath,
        oldPath: safeCurrentPath,
        message: 'File renamed successfully',
      };
    } catch (error) {
      console.error('Error renaming file:', error);
      return { success: false, error: error.message };
    }
  });

  // File locking management
  const projectFileLocks = new Map();

  // Handle project file locking
  ipcMain.handle('lockProjectFile', async (event, filePath) => {
    try {
      // Check whether the file is already locked
      if (projectFileLocks.has(filePath)) {
        return {
          success: false,
          error: 'File is already locked by another instance of CodeXomics',
        };
      }

      // Try opening the file exclusively as a test
      try {
        const lockId = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

        // Use fs.open to check whether the file can be accessed exclusively
        const fd = fs.openSync(filePath, 'r+');
        fs.closeSync(fd);

        // Create the lock record
        projectFileLocks.set(filePath, {
          lockId: lockId,
          lockedAt: new Date().toISOString(),
          processId: process.pid,
        });

        console.log(`🔒 Project file locked: ${filePath} (ID: ${lockId})`);
        return { success: true, lockId: lockId };
      } catch (fileError) {
        if (fileError.code === 'EBUSY' || fileError.code === 'EACCES') {
          return {
            success: false,
            error: 'File is currently being used by another application',
          };
        }
        throw fileError;
      }
    } catch (error) {
      console.error('Error locking project file:', error);
      return {
        success: false,
        error: `Failed to lock file: ${error.message}`,
      };
    }
  });

  // Handle project file unlocking
  ipcMain.handle('unlockProjectFile', async (event, filePath, lockId) => {
    try {
      const lockInfo = projectFileLocks.get(filePath);

      if (!lockInfo) {
        console.warn(`No lock found for file: ${filePath}`);
        return { success: true }; // file not locked, treat as success
      }

      if (lockInfo.lockId !== lockId) {
        console.warn(`Lock ID mismatch for file: ${filePath}`);
        return {
          success: false,
          error: 'Invalid lock ID',
        };
      }

      // Remove the lock record
      projectFileLocks.delete(filePath);
      console.log(`🔓 Project file unlocked: ${filePath} (ID: ${lockId})`);

      return { success: true };
    } catch (error) {
      console.error('Error unlocking project file:', error);
      return {
        success: false,
        error: `Failed to unlock file: ${error.message}`,
      };
    }
  });

  // Clean up all locks when the app closes
  app.on('before-quit', () => {
    console.log('🔓 Cleaning up all file locks before quit...');
    projectFileLocks.clear();
  });

  // Handle getting documents path
  ipcMain.handle('getDocumentsPath', async () => {
    try {
      return app.getPath('documents');
    } catch (error) {
      console.error('Error getting documents path:', error);
      return null;
    }
  });

  // Handle creating project folder
  ipcMain.handle('createProjectFolder', async (event, projectId, folderName) => {
    try {
      const safeFolderName = assertSafeProjectSegment(folderName, 'folder name');
      const projectDir = getActiveProjectDirectory(projectId);
      const folderPath = assertProjectDestination(projectDir, safeFolderName);

      // Create a new folder
      if (!fs.existsSync(folderPath)) {
        fs.mkdirSync(folderPath, { recursive: true });
        console.log(`✅ Created project folder: ${folderPath}`);
        return { success: true, folderPath: folderPath };
      } else {
        return { success: false, error: 'Folder already exists' };
      }
    } catch (error) {
      console.error('Error creating project folder:', error);
      return { success: false, error: error.message };
    }
  });

  function notifyWorkspaceProjectsUpdated() {
    try {
      const workspaceHostManager = require('./workspace-host-manager');
      for (const chat of workspaceHostManager.getAllChatWebContents?.() || []) {
        if (chat && !chat.isDestroyed?.()) {
          try {
            chat.send('workspace-chat:projects-updated');
          } catch (_) {}
        }
      }
    } catch (_) {}
  }

  // saveProjectsData accepts a versioned patch only, never an entire renderer snapshot.
  ipcMain.handle('saveProjectsData', async (_event, patch) => {
    try {
      const { ProjectRepository } = require('./project-catalog');
      const result = await new ProjectRepository(app.getPath('userData')).patch(
        patch,
        writeProjectMetadata,
        async (filePath, content, createOnly = false) => {
          const safePath = assertAllowedFileAccess(app, filePath, { operation: 'save project file directly' });
          await writeProjectMetadata(safePath, content, createOnly);
        }
      );
      if (result?.success !== false) notifyWorkspaceProjectsUpdated();
      return result;
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('loadProjectsData', async () => {
    try {
      const { ProjectRepository } = require('./project-catalog');
      const {
        catalog: data,
        revisions,
        backend,
      } = await new ProjectRepository(app.getPath('userData')).load(writeProjectMetadata, async (filePath, bytes) => {
        const safePath = assertAllowedFileAccess(app, filePath, {
          operation: 'verify saved project file',
          capability: FILE_CAPABILITIES.READ,
          mustExist: true,
          resolvePhysical: true,
        });
        const stats = await fs.promises.stat(safePath);
        if (!stats.isFile() || stats.size !== bytes) return null;
        return fs.promises.readFile(safePath);
      });
      return { success: true, data: JSON.stringify(data), revisions, backend };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('getProjectStorageHealth', async () => {
    try {
      const { ProjectRepository } = require('./project-catalog');
      const health = await new ProjectRepository(app.getPath('userData')).health();
      return { success: true, ...health };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('listProjectRevisions', async (event, projectId, limit = 20) => {
    try {
      const { ProjectRepository } = require('./project-catalog');
      const result = await new ProjectRepository(app.getPath('userData')).listRevisions(projectId, limit);
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('restoreProjectRevision', async (event, projectId, targetVersion, expectedRevision) => {
    try {
      const { ProjectRepository } = require('./project-catalog');
      const result = await new ProjectRepository(app.getPath('userData')).restoreRevision(
        projectId,
        targetVersion,
        expectedRevision
      );
      notifyWorkspaceProjectsUpdated();
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('compactProjectStorage', async (event, options = {}) => {
    try {
      const { ProjectRepository } = require('./project-catalog');
      const keepRevisions = Number.isSafeInteger(options?.keepRevisions) ? options.keepRevisions : 20;
      const vacuum = options?.vacuum === true;
      const result = await new ProjectRepository(app.getPath('userData')).compact({ keepRevisions, vacuum });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('switchProjectStorageBackend', async (event, action) => {
    try {
      if (!['enable', 'disable', 'resume'].includes(action)) {
        throw new Error('Unsupported storage backend action');
      }
      const { switchCatalog } = require('./project-catalog-migration');
      const result = await switchCatalog(app.getPath('userData'), action);
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('getProjectHistory', async (event, projectId, filter = {}) => {
    try {
      const userData = app.getPath('userData');
      const { WorkspaceChatSessionStore } = require('./workspace-chat-session-store');
      const { AnalysisRunStore } = require('./analysis-run-store');
      const { workspaceOverview, projectHistory } = require('./workspace-projects');
      const sessionStore = new WorkspaceChatSessionStore({
        storageFilePath: path.join(userData, 'workspace-chat-sessions.json'),
      });
      const runStore = new AnalysisRunStore({
        storageFilePath: path.join(userData, 'workspace-analysis-runs.json'),
      });
      const includeEvidence = filter?.includeEvidence === true;
      const sessions = await sessionStore.listSessions(includeEvidence ? { projectId } : {});
      if (!includeEvidence) await workspaceOverview(userData, null, sessions, runStore);
      const history = await projectHistory(userData, projectId, {
        includeEvidence,
        genomeId: typeof filter?.genomeId === 'string' && filter.genomeId.trim() ? filter.genomeId.trim() : null,
        sha256: typeof filter?.sha256 === 'string' && filter.sha256.trim() ? filter.sha256.trim() : null,
        sessions,
        runStore,
      });
      return { success: true, projectId, ...history };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('exportProjectHandoffBundle', async (event, projectId, options = {}) => {
    try {
      const { createProjectHandoffBundle } = require('./project-handoff-bundle');
      const safeName = String(projectId || 'project').replace(/[^a-zA-Z0-9_-]/g, '_');
      const picked = await dialog.showSaveDialog({
        title: 'Export Portable Project Handoff Bundle',
        defaultPath: `${safeName}.codexomics-bundle.json`,
        filters: [{ name: 'CodeXomics Handoff Bundle', extensions: ['json'] }],
      });
      if (picked.canceled || !picked.filePath) return { success: true, canceled: true };
      rememberApprovedDialogPaths(picked, {
        source: 'project-handoff-bundle-export',
        capabilities: [FILE_CAPABILITIES.READ, FILE_CAPABILITIES.WRITE],
        operation: 'exportProjectHandoffBundle',
      });
      const safePath = assertAllowedFileAccess(app, picked.filePath, {
        operation: 'export project handoff bundle',
        resolvePhysical: true,
      });
      const bundle = await createProjectHandoffBundle(app.getPath('userData'), projectId, safePath, {
        ...options,
        async confirmWithoutAnalyses() {
          const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
            type: 'warning',
            message: 'Analysis history could not be read.',
            detail:
              'A partial handoff will record that analysis summaries were unavailable. The recipient will see this warning. Cancel to leave the destination unchanged.',
            buttons: ['Cancel', 'Export partial handoff'],
            defaultId: 0,
            cancelId: 0,
          });
          if (response !== 1) throw Object.assign(new Error('Handoff canceled'), { code: 'HANDOFF_CANCELED' });
          return true;
        },
      });
      return { success: true, canceled: false, filePath: safePath, manifest: bundle.manifest };
    } catch (error) {
      if (error.code === 'HANDOFF_CANCELED') return { success: true, canceled: true };
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('importProjectHandoffBundle', async (event, options = {}) => {
    try {
      const { importProjectHandoffBundle } = require('./project-handoff-bundle');
      const picked = await dialog.showOpenDialog({
        title: 'Import Portable Project Handoff Bundle',
        properties: ['openFile'],
        filters: [{ name: 'CodeXomics Handoff Bundle', extensions: ['json'] }],
      });
      if (picked.canceled || !picked.filePaths?.length) return { success: true, canceled: true };
      rememberApprovedDialogPaths(picked, {
        source: 'project-handoff-bundle-import',
        capabilities: [FILE_CAPABILITIES.READ],
        operation: 'importProjectHandoffBundle',
      });
      const safePath = assertAllowedFileAccess(app, picked.filePaths[0], {
        operation: 'import project handoff bundle',
        capability: FILE_CAPABILITIES.READ,
        mustExist: true,
        resolvePhysical: true,
      });
      const result = await importProjectHandoffBundle(app.getPath('userData'), safePath, options);
      notifyWorkspaceProjectsUpdated();
      return { success: true, canceled: false, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handle project settings saving
  ipcMain.handle('saveProjectSettings', async (event, settings) => {
    try {
      const userDataPath = app.getPath('userData');
      const settingsFilePath = path.join(userDataPath, 'project-settings.json');

      await writeProjectMetadata(settingsFilePath, JSON.stringify(settings, null, 2));
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handle project settings loading
  ipcMain.handle('loadProjectSettings', async () => {
    try {
      const userDataPath = app.getPath('userData');
      const settingsFilePath = path.join(userDataPath, 'project-settings.json');

      if (fs.existsSync(settingsFilePath)) {
        const data = fs.readFileSync(settingsFilePath, 'utf8');
        return { success: true, data: data };
      } else {
        return { success: true, data: null };
      }
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('project-manager-action', async (event, options = {}) => {
    try {
      if (options.action === 'manage_project') {
        const isGenomeWindow = isMainFrameAtFile(event, path.join(__dirname, '..', 'renderer', 'index.html'));
        const isWorkspaceChat = isMainFrameAtFile(event, path.join(__dirname, '..', 'renderer', 'workspace-chat.html'));
        if (!isGenomeWindow && !isWorkspaceChat) {
          throw new Error('Only a genome window or Workspace ChatBox can request Project Manager tools');
        }
        const existing =
          deps.getProjectManagerWindow?.() ||
          BrowserWindow.getAllWindows().find(win => isWindowAtFile(win, 'project-manager.html'));
        const defaultProjectId =
          typeof options.defaultProjectId === 'string' && options.defaultProjectId.trim()
            ? options.defaultProjectId.trim()
            : null;
        return await dispatchProjectTool(deps, existing, options.parameters, options.deadline, defaultProjectId);
      }
      if (options.action === 'selectProject' && options.openIfClosed === false) {
        if (typeof options.projectId !== 'string' || !options.projectId.trim()) {
          return { success: false, skipped: true };
        }
        const projectId = options.projectId.trim();
        const existing =
          deps.getProjectManagerWindow?.() ||
          BrowserWindow.getAllWindows().find(win => isWindowAtFile(win, 'project-manager.html'));
        if (!existing || existing.isDestroyed?.() || existing.webContents?.isDestroyed?.()) {
          // Persist project recency even when Project Manager is closed so
          // Workspace AI defaults to the last worked-on project on next launch.
          const { touchRecentProject } = require('./workspace-projects');
          await touchRecentProject(app.getPath('userData'), projectId, writeProjectMetadata);
          return { success: true, synced: false };
        }
        existing.webContents.send('project-manager-action', {
          action: 'selectProject',
          projectId,
        });
        return { success: true, synced: true };
      }
      if (options.action === 'loadProjectFromFile') {
        assertAllowedFileAccess(app, options.filePath, { operation: 'open project', mustExist: true });
      }
      return await dispatchProjectManagerAction(deps.createProjectManagerWindow, options);
    } catch (error) {
      const failure = { success: false, error: error.message };
      if (error?.errorCode) failure.errorCode = error.errorCode;
      if (error?.phase) failure.phase = error.phase;
      if (error?.sideEffectsOccurred === false) failure.sideEffectsOccurred = false;
      return failure;
    }
  });

  // IPC handler for opening project manager from main window
  ipcMain.on('open-project-manager', () => {
    console.log('IPC: Opening Project Manager window...');
    deps.createProjectManagerWindow();
  });

  // Handle checking main window status
  ipcMain.handle('checkMainWindowStatus', async () => {
    try {
      const targetWindow =
        (typeof deps.getCurrentMainWindow === 'function' && deps.getCurrentMainWindow()) || deps.mainWindow;
      if (targetWindow && !targetWindow.isDestroyed()) {
        // Send request to main window to check if it has a file open
        return new Promise(resolve => {
          const timeout = setTimeout(() => {
            resolve({ hasOpenFile: false, error: 'Timeout' });
          }, 1000);

          targetWindow.webContents.once('main-window-status-response', (event, hasOpenFile) => {
            clearTimeout(timeout);
            resolve({ hasOpenFile: hasOpenFile });
          });

          targetWindow.webContents.send('check-file-status');
        });
      } else {
        return { hasOpenFile: false, error: 'Main window not available' };
      }
    } catch (error) {
      return { hasOpenFile: false, error: error.message };
    }
  });

  // Handle creating new main window with file
  ipcMain.handle('createNewMainWindow', async (event, filePath, options = {}) => {
    try {
      const safeFilePath = assertAllowedFileAccess(app, filePath, {
        operation: 'open file in new main window',
        mustExist: true,
      });
      return await openFileInNewGenomeTab(safeFilePath, options);
    } catch (error) {
      console.error(`📋 [createNewMainWindow] Error creating genome view: ${error.message}`);
      return { success: false, error: error.message };
    }
  });

  const projectDirectoryWatchers = new Map();
  const projectDirectoryWatchGenerations = new Map();
  const projectDirectoryWatchCleanups = new Map();

  const stopProjectDirectoryWatcher = sender => {
    const active = projectDirectoryWatchers.get(sender.id);
    if (!active) return;
    active.watcher.stop();
    projectDirectoryWatchers.delete(sender.id);
  };

  const ensureProjectDirectoryWatchCleanup = sender => {
    if (projectDirectoryWatchCleanups.has(sender.id)) return;
    const cleanup = () => {
      stopProjectDirectoryWatcher(sender);
      projectDirectoryWatchGenerations.delete(sender.id);
      projectDirectoryWatchCleanups.delete(sender.id);
    };
    sender.once('destroyed', cleanup);
    projectDirectoryWatchCleanups.set(sender.id, cleanup);
  };

  ipcMain.handle('project-directory-watch:start', async (event, options = {}) => {
    try {
      if (!isMainFrameAtFile(event, path.join(__dirname, '..', 'project-manager.html'))) {
        throw new Error('Only Project Manager can watch a project directory');
      }
      const { projectId, projectPath } = options;
      if (typeof projectId !== 'string' || !projectId.trim()) throw new Error('Invalid project identity');
      const safeProjectPath = assertAllowedFileAccess(app, projectPath, {
        operation: 'watch project directory',
        capability: FILE_CAPABILITIES.LIST,
        mustExist: true,
        resolvePhysical: true,
      });
      if (!fs.statSync(safeProjectPath).isDirectory()) throw new Error('Project path is not a directory');

      const sender = event.sender;
      const generation = (projectDirectoryWatchGenerations.get(sender.id) || 0) + 1;
      projectDirectoryWatchGenerations.set(sender.id, generation);
      stopProjectDirectoryWatcher(sender);

      const entry = { sender, projectId, watcher: null };
      const send = payload => {
        if (projectDirectoryWatchers.get(sender.id) !== entry || sender.isDestroyed()) return;
        try {
          sender.send('project-directory-changed', { projectId, ...payload });
        } catch (error) {
          console.warn('Could not deliver a project directory change:', error.message);
          stopProjectDirectoryWatcher(sender);
        }
      };
      entry.watcher = new ProjectDirectoryWatcher({
        root: safeProjectPath,
        onChange: () => send({ type: 'changed' }),
        onError: error => send({ type: 'error', error: error.message }),
      });
      const mode = await entry.watcher.start();
      if (projectDirectoryWatchGenerations.get(sender.id) !== generation || sender.isDestroyed()) {
        entry.watcher.stop();
        return { success: true, active: false };
      }

      projectDirectoryWatchers.set(sender.id, entry);
      ensureProjectDirectoryWatchCleanup(sender);
      return { success: true, active: true, projectId, mode };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('project-directory-watch:stop', event => {
    try {
      if (!isMainFrameAtFile(event, path.join(__dirname, '..', 'project-manager.html'))) {
        throw new Error('Only Project Manager can stop a project directory watch');
      }
      const sender = event.sender;
      projectDirectoryWatchGenerations.set(sender.id, (projectDirectoryWatchGenerations.get(sender.id) || 0) + 1);
      stopProjectDirectoryWatcher(sender);
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Scan the project folder for new entries and current file metadata
  ipcMain.handle('scanProjectFolder', async (event, projectPath, existingFileIds, existingFolderStructure = []) => {
    try {
      const safeProjectPath = assertAllowedFileAccess(app, projectPath, {
        operation: 'scan project folder',
        mustExist: true,
      });
      if (!fs.existsSync(safeProjectPath)) {
        return { success: false, error: 'Project folder does not exist' };
      }

      const newFiles = [];
      const newFolders = [];
      const scannedFiles = [];
      // Compare whole paths. A suffix match would hide a.fa when data/a.fa exists.
      const existingPaths = new Set(
        existingFileIds
          .filter(value => typeof value === 'string')
          .map(value => path.resolve(safeProjectPath, value.replace(/\\/g, '/')))
      );
      const existingFolderPaths = new Set();

      // Convert existing folder structure to a set of paths for quick lookup
      existingFolderStructure.forEach(folder => {
        if (folder.path && Array.isArray(folder.path)) {
          existingFolderPaths.add(folder.path.join('/'));
        }
      });

      const scanDirectory = async (dirPath, currentFolderPath = []) => {
        for (const entry of await fs.promises.readdir(dirPath, { withFileTypes: true })) {
          const item = entry.name;
          if (
            entry.isSymbolicLink() ||
            item.startsWith('.') ||
            item.startsWith('~') ||
            item.includes('.tmp') ||
            item.includes('.temp') ||
            /^(?:project\.gai|.*\.(?:prj\.gai|genomeproj))$/i.test(item)
          ) {
            continue;
          }

          const itemPath = path.join(dirPath, item);
          const relativeFilePath = path.relative(safeProjectPath, itemPath).replace(/\\/g, '/');
          try {
            const stats = await fs.promises.lstat(itemPath);

            if (stats.isDirectory()) {
              // Process folder
              const newFolderPath = [...currentFolderPath, item.toLowerCase()];
              const folderPathString = newFolderPath.join('/');

              // Check if this folder already exists in project
              if (!existingFolderPaths.has(folderPathString)) {
                existingFolderPaths.add(folderPathString);

                // Create folder object with relative path
                newFolders.push({
                  name: item,
                  icon: getFolderIcon(item),
                  path: newFolderPath,
                  files: [],
                  created: stats.birthtime ? stats.birthtime.toISOString() : new Date().toISOString(),
                  custom: true,
                  autoDiscovered: true,
                  discoveredDate: new Date().toISOString(),
                  relativePath: relativeFilePath,
                  absolutePath: itemPath, // Keep absolute path for system operations
                });
              }

              // Recursively scan subdirectories
              await scanDirectory(itemPath, newFolderPath);
            } else if (stats.isFile()) {
              scannedFiles.push({
                absolutePath: itemPath,
                size: stats.size,
                modified: stats.mtime.toISOString(),
              });
              // Process file
              const tempId = `scan_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
              const projectRelativePath = relativeFilePath;
              if (!existingPaths.has(itemPath)) {
                newFiles.push({
                  id: tempId,
                  name: item,
                  path: projectRelativePath, // Use relative path for storage
                  absolutePath: itemPath, // Keep absolute path for system operations
                  relativePath: relativeFilePath,
                  type: getFileTypeFromExtension(item),
                  size: stats.size,
                  added: new Date().toISOString(),
                  modified: stats.mtime.toISOString(),
                  folder: currentFolderPath,
                  isNewlyScanned: true,
                  autoDiscovered: true,
                  discoveredDate: new Date().toISOString(),
                  metadata: {
                    autoDiscovered: true,
                    discoveredDate: new Date().toISOString(),
                    projectRelativePath: projectRelativePath,
                    originalPath: itemPath,
                    fileSystem: {
                      created: stats.birthtime ? stats.birthtime.toISOString() : null,
                      modified: stats.mtime.toISOString(),
                      accessed: stats.atime.toISOString(),
                      size: stats.size,
                    },
                  },
                });
              }
            }
          } catch (fileError) {
            console.warn(`Error processing ${itemPath}:`, fileError.message);
          }
        }
      };

      await scanDirectory(safeProjectPath);

      console.log(`📁 Scanned project folder: ${safeProjectPath}`);
      console.log(`🆕 Found ${newFiles.length} new files (using relative paths)`);
      console.log(`📂 Found ${newFolders.length} new folders`);

      return {
        success: true,
        newFiles: newFiles,
        newFolders: newFolders,
        scannedFiles,
        scannedPath: safeProjectPath,
        totalNewFiles: newFiles.length,
        totalNewFolders: newFolders.length,
        summary: {
          files: newFiles.length,
          folders: newFolders.length,
          total: newFiles.length + newFolders.length,
        },
      };
    } catch (error) {
      console.error('Error scanning project folder:', error);
      return { success: false, error: error.message };
    }
  });

  // Helper function to determine appropriate folder icon based on name
  function getFolderIcon(folderName) {
    const name = folderName.toLowerCase();
    const standardFolder = DEFAULT_PROJECT_FOLDERS.find(folder => folder.path[0] === name);
    if (standardFolder) return standardFolder.icon;
    const iconMap = {
      genomes: '🧬',
      genome: '🧬',
      annotations: '📋',
      annotation: '📋',
      variants: '🔄',
      variant: '🔄',
      reads: '📊',
      read: '📊',
      analysis: '📈',
      analyses: '📈',
      results: '📈',
      output: '📤',
      outputs: '📤',
      input: '📥',
      inputs: '📥',
      data: '💾',
      database: '🗃️',
      databases: '🗃️',
      tools: '🔧',
      scripts: '📝',
      logs: '📄',
      temp: '🗂️',
      tmp: '🗂️',
      backup: '💾',
      archive: '📦',
      downloads: '⬇️',
      upload: '⬆️',
      uploads: '⬆️',
      config: '⚙️',
      configuration: '⚙️',
      settings: '⚙️',
    };

    // Check for exact matches first
    if (iconMap[name]) {
      return iconMap[name];
    }

    // Check for partial matches
    for (const [key, icon] of Object.entries(iconMap)) {
      if (name.includes(key)) {
        return icon;
      }
    }

    // Default folder icon
    return '📁';
  }

  // Helper function to determine file type from extension
  function getFileTypeFromExtension(fileName) {
    if (/\.(bedgraph|bdg)(?:\.gz)?$/i.test(fileName)) return 'wig';
    const ext = fileName.toLowerCase().split('.').pop();
    const typeMap = {
      fasta: ['fasta', 'fa', 'fas'],
      gff: ['gff', 'gff3', 'gtf'],
      vcf: ['vcf'],
      bam: ['bam', 'sam'],
      wig: ['wig', 'bw', 'bigwig'],
      bed: ['bed'],
      genbank: ['gb', 'gbk', 'gbff'],
      fastq: ['fastq', 'fq'],
      txt: ['txt', 'text'],
      markdown: ['md', 'markdown'],
      pdf: ['pdf'],
      csv: ['csv'],
      tsv: ['tsv'],
      json: ['json'],
      xml: ['xml'],
      html: ['html', 'htm'],
      image: ['png', 'jpg', 'jpeg', 'tif', 'tiff', 'bmp', 'webp', 'svg'],
      trace: ['ab1', 'scf', 'seq'],
      snapgene: ['dna'],
      spreadsheet: ['xlsx', 'xls', 'ods'],
    };

    for (const [type, extensions] of Object.entries(typeMap)) {
      if (extensions.includes(ext)) {
        return type;
      }
    }
    return 'unknown';
  }

  // Handle file save operations
  ipcMain.handle('saveFile', async (event, fileName, content) => {
    try {
      const { dialog } = require('electron');
      const json = /\.json$/i.test(fileName);
      const report = fileName === 'experiment-report.txt';
      const result = await dialog.showSaveDialog(null, {
        defaultPath: fileName,
        filters: [
          report ? { name: 'Text Files', extensions: ['txt'] } :
            json ? { name: 'JSON Files', extensions: ['json'] } : { name: 'XML Files', extensions: ['xml'] },
          { name: 'All Files', extensions: ['*'] },
        ],
        title: report ? 'Save Experiment Report' : 'Save Project File',
      });

      if (!result.canceled && result.filePath) {
        rememberApprovedDialogPaths(result);
        const safeFilePath = assertAllowedFileAccess(app, result.filePath, { operation: 'save file' });
        await writeProjectMetadata(safeFilePath, content);
        return { success: true, filePath: safeFilePath };
      }

      return { success: false, canceled: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handle project file save with path
  ipcMain.handle('saveProjectFile', async (event, defaultPath, content, selectOnly = false) => {
    try {
      const { dialog } = require('electron');

      // New structure: save as Project.GAI by default
      let defaultFileName = defaultPath;
      if (defaultFileName.endsWith('.prj.GAI') || defaultFileName.endsWith('.xml')) {
        // If it's the old format, convert it to the new format
        const dir = path.dirname(defaultFileName);
        defaultFileName = path.join(dir, 'Project.GAI');
      } else if (!/\.(gai|genomeproj)$/i.test(defaultFileName)) {
        defaultFileName = path.join(defaultFileName, 'Project.GAI');
      }

      const result = await dialog.showSaveDialog(null, {
        defaultPath: defaultFileName,
        filters: [
          { name: 'CodeXomics Project Files', extensions: ['GAI'] },
          { name: 'XML Files', extensions: ['xml'] },
          { name: 'All Files', extensions: ['*'] },
        ],
        title: 'Save Project File',
      });

      if (!result.canceled && result.filePath) {
        if (/\.(json|genomeproj)$/i.test(result.filePath)) {
          throw new Error('Choose a .GAI or .xml filename, or use Export as JSON');
        }
        rememberApprovedDialogPaths(result);
        const safeFilePath = assertAllowedFileAccess(app, result.filePath, { operation: 'save project file' });
        if (selectOnly) return { success: true, filePath: safeFilePath };
        await writeProjectMetadata(safeFilePath, content);
        console.log(`✅ Project saved: ${safeFilePath}`);
        return { success: true, filePath: safeFilePath };
      }

      return { success: false, canceled: true };
    } catch (error) {
      console.error('Error saving project file:', error);
      return { success: false, error: error.message };
    }
  });

  // Handle saving project file directly without dialog (for auto-save)
  ipcMain.handle('saveProjectFileDirect', async (event, filePath, content, createOnly = false) => {
    try {
      // Ensure the file path exists
      if (!filePath) {
        throw new Error('File path is required for direct save');
      }
      const safeFilePath = assertAllowedFileAccess(app, filePath, { operation: 'save project file directly' });

      await writeProjectMetadata(safeFilePath, content, createOnly);
      console.log(`✅ Project saved directly: ${safeFilePath}`);
      return { success: true, filePath: safeFilePath };
    } catch (error) {
      console.error('Error saving project file directly:', error);
      return { success: false, error: error.message };
    }
  });

  // Handle creating temporary file
  ipcMain.handle('createTempFile', async (event, fileName, content) => {
    try {
      const tempDir = app.getPath('temp');
      const safeFileName = assertSafeProjectSegment(path.basename(fileName || 'temp.txt'), 'temporary file name');
      const tempFilePath = assertAllowedFileAccess(
        app,
        path.join(tempDir, `codexomics_temp_${Date.now()}_${safeFileName}`),
        { operation: 'create temporary file' }
      );

      fs.writeFileSync(tempFilePath, content, 'utf8');

      // Schedule file deletion after 5 minutes
      setTimeout(
        () => {
          try {
            if (fs.existsSync(tempFilePath)) {
              fs.unlinkSync(tempFilePath);
              console.log('Cleaned up temp file:', tempFilePath);
            }
          } catch (err) {
            console.error('Error cleaning up temp file:', err);
          }
        },
        5 * 60 * 1000
      );

      return { success: true, filePath: tempFilePath };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Read only a prefix, even for multi-gigabyte files. Never treat a binary
  // file or a text character split at the byte limit as a printable sample.
  ipcMain.handle('project-file-preview', async (event, filePath) => {
    try {
      if (!isMainFrameAtFile(event, path.join(__dirname, '..', 'project-manager.html'))) {
        throw new Error('Only Project Manager can preview a project file');
      }
      const source = assertAllowedFileAccess(app, filePath, {
        operation: 'preview project file',
        capability: FILE_CAPABILITIES.READ,
        mustExist: true,
        resolvePhysical: true,
      });
      if (!(await fs.promises.stat(source)).isFile()) throw new Error('Select a regular file to preview');
      const handle = await fs.promises.open(source, 'r');
      try {
        const stat = await handle.stat();
        if (!stat.isFile()) throw new Error('Select a regular file to preview');
        const descriptor = classifyProjectFileOpen(source);
        let imageDataUrl;
        let mimeType;
        if ((descriptor.target === 'svg' || descriptor.target === 'image') && stat.size <= MAX_PREVIEW_IMAGE_BYTES) {
          const fullBuffer = await fs.promises.readFile(source);
          mimeType = descriptor.mimeType || 'image/svg+xml';
          imageDataUrl = `data:${mimeType};base64,${fullBuffer.toString('base64')}`;
        }
        const buffer = Buffer.alloc(4096);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        const truncated = stat.size > bytesRead;
        const sample = buffer.subarray(0, bytesRead);
        let text;
        if (!sample.includes(0)) {
          try {
            text = new TextDecoder('utf-8', { fatal: true }).decode(sample, { stream: truncated });
          } catch {
            // Non-UTF-8 files get a metadata-only preview.
          }
        }
        return {
          success: true,
          size: stat.size,
          truncated,
          binary: text === undefined,
          text,
          ...(imageDataUrl ? { imageDataUrl, mimeType } : {}),
        };
      } finally {
        await handle.close();
      }
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handle getting file information
  ipcMain.handle('getFileInfo', async (event, filePath) => {
    try {
      const safeFilePath = assertAllowedFileAccess(app, filePath, {
        operation: 'inspect file',
        mustExist: true,
      });
      const stats = fs.statSync(safeFilePath);
      const fileName = path.basename(safeFilePath);

      return {
        success: true,
        info: {
          size: stats.size,
          mtime: stats.mtime.toISOString(),
          isFile: stats.isFile(),
          name: fileName,
        },
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handle checking if file exists
  ipcMain.handle('checkFileExists', async (event, filePath) => {
    try {
      const safeFilePath = assertAllowedFileAccess(app, filePath, { operation: 'check file' });
      const exists = fs.existsSync(safeFilePath);
      return { success: true, exists: exists };
    } catch (error) {
      return { success: false, exists: false, error: error.message };
    }
  });

  // Batch existence check — one IPC round trip for a whole project file list
  ipcMain.handle('checkFilesExist', async (event, filePaths) => {
    try {
      if (!Array.isArray(filePaths)) {
        throw new Error('filePaths must be an array');
      }
      const results = {};
      await Promise.all(
        filePaths.map(async filePath => {
          try {
            const safeFilePath = assertAllowedFileAccess(app, filePath, { operation: 'check file' });
            await fs.promises.access(safeFilePath);
            results[filePath] = true;
          } catch (error) {
            results[filePath] = false;
          }
        })
      );
      return { success: true, results: results };
    } catch (error) {
      return { success: false, results: {}, error: error.message };
    }
  });

  // Open a file with the OS default application ("external editor")
  ipcMain.handle('openFileInExternalEditor', async (event, filePath) => {
    try {
      if (!filePath) {
        throw new Error('File path is required');
      }
      const safeFilePath = assertAllowedFileAccess(app, filePath, {
        operation: 'open in external editor',
        mustExist: true,
      });
      // shell.openPath resolves to '' on success or an error message
      const openError = await shell.openPath(safeFilePath);
      if (openError) {
        throw new Error(openError);
      }
      return { success: true };
    } catch (error) {
      console.error('Error opening file in external editor:', error);
      return { success: false, error: error.message };
    }
  });

  // Handle deleting physical file
  ipcMain.handle('deletePhysicalFile', async (event, filePath) => {
    try {
      if (!filePath) {
        throw new Error('File path is required for deletion');
      }
      const safeFilePath = assertAllowedFileAccess(app, filePath, {
        operation: 'delete physical file',
      });

      if (!fs.existsSync(safeFilePath)) {
        console.log(`File does not exist, skipping deletion: ${safeFilePath}`);
        return { success: true, message: 'File does not exist' };
      }

      // Delete the file
      fs.unlinkSync(safeFilePath);
      console.log(`✅ File deleted: ${safeFilePath}`);
      return { success: true, message: 'File deleted successfully' };
    } catch (error) {
      console.error('Error deleting file:', error);
      return { success: false, error: error.message };
    }
  });

  // Handle moving a physical file to the OS Trash / Recycle Bin
  ipcMain.handle('trashPhysicalFile', async (event, filePath) => {
    try {
      const { shell } = require('electron');
      if (!filePath) {
        throw new Error('File path is required for trashing');
      }
      const safeFilePath = assertAllowedFileAccess(app, filePath, {
        operation: 'move file to trash',
        capability: FILE_CAPABILITIES.WRITE,
      });

      if (!fs.existsSync(safeFilePath)) {
        return { success: true, message: 'File does not exist' };
      }

      await shell.trashItem(safeFilePath);
      console.log(`🗑️ File moved to trash: ${safeFilePath}`);
      return { success: true, message: 'File moved to trash' };
    } catch (error) {
      console.error('Error moving file to trash:', error);
      return { success: false, error: error.message };
    }
  });

  // Handle updating recent projects menu
  ipcMain.handle('updateRecentProjects', async (event, recentProjects) => {
    try {
      updateRecentProjectsMenu(recentProjects);
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handle copying files to project directory
  ipcMain.handle('copyFileToProject', async (event, sourcePath, projectId, folderPath) => {
    try {
      const safeSourcePath = assertAllowedFileAccess(app, sourcePath, {
        operation: 'read source file for project copy',
        capability: FILE_CAPABILITIES.READ,
        mustExist: true,
        resolvePhysical: true,
      });
      if (!fs.statSync(safeSourcePath).isFile()) {
        throw new Error('Select a regular file to copy into the project');
      }

      const projectDir = getActiveProjectDirectory(projectId);
      const safeFolderPath = assertSafeProjectRelativePath(folderPath, 'folder path');
      const targetFolderDir = assertProjectDestination(projectDir, safeFolderPath);
      const fileName = path.basename(sourcePath);
      const targetPath = path.join(projectDir, safeFolderPath, fileName);
      assertProjectDestination(projectDir, path.join(safeFolderPath, fileName));
      const targetFile = path.join(targetFolderDir, fileName);

      fs.mkdirSync(targetFolderDir, { recursive: true });
      // Do not silently replace an existing project file with the same name.
      fs.copyFileSync(safeSourcePath, targetFile, fs.constants.COPYFILE_EXCL);

      console.log(`✅ File copied from ${safeSourcePath} to ${targetPath}`);

      return {
        success: true,
        newPath: targetPath,
        projectDir: projectDir,
        targetFolder: path.dirname(targetPath),
      };
    } catch (error) {
      console.error('Error copying file to project:', error);
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // Handle creating new project structure
  ipcMain.handle('createNewProjectStructure', async (event, location, projectName, templateId = 'genomics', options = {}) => {
    try {
      const safeLocation =
        isMainFrameAtFile(event, path.join(__dirname, '..', 'project-manager.html')) &&
        isSelectedProjectDirectory(app.getPath('userData'), location)
          ? path.resolve(location)
          : assertAllowedFileAccess(app, location, { operation: 'create new project structure' });
      const safeProjectName = assertSafeProjectSegment(projectName, 'name');
      console.log(`🏗️ Creating project structure: "${safeProjectName}" at "${safeLocation}"`);

      // Resolve and validate the entire copy list before creating a directory.
      if (options.members?.length && !isMainFrameAtFile(event, path.join(__dirname, '..', 'project-manager.html'))) {
        throw new Error('Only Project Manager can duplicate project files');
      }
      const sources = new Map();
      for (const member of options.members || []) {
        const relative = assertSafeProjectRelativePath(member, 'member path');
        if (!relative || /^project[.]gai$/i.test(relative)) throw new Error('Invalid project member');
        const source = assertInsideRoot(options.sourceRoot, path.join(options.sourceRoot, relative), 'project member');
        const approved = assertAllowedFileAccess(app, source, {
          operation: 'duplicate project member',
          capability: FILE_CAPABILITIES.READ,
          mustExist: true,
          resolvePhysical: true,
        });
        if (!(await fs.promises.lstat(source)).isFile()) throw new Error('Expected a regular project file');
        sources.set(relative, approved);
      }

      await fs.promises.mkdir(safeLocation, { recursive: true });
      let projectDir = path.join(safeLocation, safeProjectName);
      for (let suffix = 2; ; suffix++) {
        try {
          await fs.promises.mkdir(projectDir);
          break;
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
          if (!options.unique) throw new Error(`Project directory "${safeProjectName}" already exists at this location`);
          projectDir = path.join(safeLocation, `${safeProjectName} (${suffix})`);
        }
      }
      const projectFilePath = path.join(projectDir, 'Project.GAI');
      rememberApprovedPath(projectDir);

      // Create the subfolder structure
      const templateFolders =
        typeof createTemplateFolders === 'function' ? createTemplateFolders(templateId) : DEFAULT_PROJECT_FOLDERS;
      const subFolders = templateFolders.map(folder => folder.path[0]);
      console.log(`📂 Creating subdirectories: ${subFolders.join(', ')}`);

      for (const folder of subFolders) {
        await fs.promises.mkdir(path.join(projectDir, folder));
      }
      for (const [relative, source] of sources) {
        const target = assertProjectDestination(projectDir, relative);
        await fs.promises.mkdir(path.dirname(target), { recursive: true });
        await fs.promises.copyFile(source, target, fs.constants.COPYFILE_EXCL);
      }

      return {
        success: true,
        projectFilePath: projectFilePath,
        dataFolderPath: projectDir, // the project directory is the data directory
        projectDir: projectDir,
      };
    } catch (error) {
      console.error('❌ Error creating project structure:', error);
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // Handle saving project to specific file
  ipcMain.handle('saveProjectToSpecificFile', async (event, filePath, content) => {
    try {
      const safeFilePath = assertAllowedFileAccess(app, filePath, { operation: 'save project to specific file' });
      console.log(`💾 Saving project file to: ${safeFilePath}`);

      await writeProjectMetadata(safeFilePath, content, true);

      const stats = await fs.promises.stat(safeFilePath);
      return { success: true, filePath: safeFilePath, size: stats.size };
    } catch (error) {
      console.error('❌ Error saving project to specific file:', error);
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // Handle save project as (select directory)
  ipcMain.handle('saveProjectAs', async (event, defaultProjectName) => {
    try {
      const { dialog } = require('electron');
      const result = await dialog.showOpenDialog(null, {
        properties: ['openDirectory'],
        title: 'Select Directory to Save Project',
      });

      if (!result.canceled && result.filePaths.length > 0) {
        rememberApprovedDialogPaths(result);
        return {
          success: true,
          selectedDirectory: result.filePaths[0],
        };
      }

      return { success: false, canceled: true };
    } catch (error) {
      console.error('Error in save project as dialog:', error);
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // Handle checking if project exists
  ipcMain.handle('checkProjectExists', async (event, directory, projectName) => {
    try {
      const safeDirectory = assertAllowedFileAccess(app, directory, {
        operation: 'check project exists',
      });
      const safeProjectName = assertSafeProjectSegment(projectName, 'name');
      // New structure: check the Project.GAI file inside the project directory
      const projectDir = path.join(safeDirectory, safeProjectName);
      const newProjectFilePath = path.join(projectDir, 'Project.GAI');

      // Backward compatibility: also check the old structure
      const oldProjectFilePath = path.join(safeDirectory, `${safeProjectName}.prj.GAI`);

      const newFileExists = fs.existsSync(newProjectFilePath);
      const oldFileExists = fs.existsSync(oldProjectFilePath);
      const folderExists = fs.existsSync(projectDir);

      return {
        exists: newFileExists || oldFileExists || folderExists,
        fileExists: newFileExists || oldFileExists,
        folderExists: folderExists,
        projectFilePath: newFileExists ? newProjectFilePath : oldProjectFilePath,
        dataFolderPath: projectDir,
        isNewStructure: newFileExists,
      };
    } catch (error) {
      console.error('Error checking project exists:', error);
      return {
        exists: false,
        error: error.message,
      };
    }
  });

  // Handle copying project to new location
  ipcMain.handle('copyProject', async (event, sourceProjectFile, sourceDataFolder, targetDirectory, projectName) => {
    try {
      const safeSourceProjectFile = assertAllowedFileAccess(app, sourceProjectFile, {
        operation: 'copy source project file',
        mustExist: true,
      });
      const safeSourceDataFolder = assertAllowedFileAccess(app, sourceDataFolder, {
        operation: 'copy source project data',
        mustExist: true,
      });
      const safeTargetDirectory = assertAllowedFileAccess(app, targetDirectory, {
        operation: 'copy project target directory',
      });
      const safeProjectName = assertSafeProjectSegment(projectName, 'name');
      // New structure: target project directory and file
      const targetProjectDir = path.join(safeTargetDirectory, safeProjectName);
      const targetProjectFile = path.join(targetProjectDir, 'Project.GAI');

      // Create the target project directory
      if (!fs.existsSync(targetProjectDir)) {
        fs.mkdirSync(targetProjectDir, { recursive: true });
      }

      // Copy the project file to the new location
      if (fs.existsSync(safeSourceProjectFile)) {
        fs.copyFileSync(safeSourceProjectFile, targetProjectFile);
        console.log(`✅ Copied project file: ${safeSourceProjectFile} → ${targetProjectFile}`);
      }

      // Copy the data-folder contents (if the source data folder exists and differs from the target directory)
      if (fs.existsSync(safeSourceDataFolder) && safeSourceDataFolder !== targetProjectDir) {
        await copyDirectoryRecursive(safeSourceDataFolder, targetProjectDir);
        console.log(`✅ Copied data folder: ${safeSourceDataFolder} → ${targetProjectDir}`);
      }

      return {
        success: true,
        targetProjectFile: targetProjectFile,
        targetDataFolder: targetProjectDir,
      };
    } catch (error) {
      console.error('Error copying project:', error);
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // Helper function to copy directory recursively
  async function copyDirectoryRecursive(source, target) {
    if (!fs.existsSync(target)) {
      fs.mkdirSync(target, { recursive: true });
    }

    const items = fs.readdirSync(source);

    for (const item of items) {
      const sourcePath = path.join(source, item);
      const targetPath = path.join(target, item);

      const stat = fs.statSync(sourcePath);

      if (stat.isDirectory()) {
        await copyDirectoryRecursive(sourcePath, targetPath);
      } else {
        fs.copyFileSync(sourcePath, targetPath);
      }
    }
  }

  // IPC handlers for genomic data download
  ipcMain.handle('selectDirectory', async () => {
    try {
      const result = await dialog.showOpenDialog(null, {
        properties: ['openDirectory'],
        title: 'Select Output Directory',
      });
      rememberApprovedDialogPaths(result, {
        source: 'user-directory-dialog',
        operation: 'selectDirectory',
      });

      return {
        success: true,
        canceled: result.canceled,
        filePath: result.canceled ? null : result.filePaths[0],
      };
    } catch (error) {
      console.error('Error selecting directory:', error);
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // IPC handler to get current project info
  ipcMain.handle('getCurrentProject', async () => {
    return getCurrentProjectInfo();
  });

  // IPC handler to set active project
  ipcMain.handle('setActiveProject', async (event, projectInfo) => {
    setActiveProject(projectInfo);
    return { success: true };
  });

  // Intelligent file categorization function for genomic data
  function categorizeGenomicFile(filePath, url, database) {
    const fileName = path.basename(filePath);
    const extension = path.extname(fileName).toLowerCase();
    const baseName = path.basename(fileName, extension).toLowerCase();

    // Database-specific categorization (highest priority)
    if (database) {
      switch (database) {
        case 'protein':
        case 'uniprot':
          return 'proteins';
        case 'sra':
          return 'sequencing_data';
        case 'assembly':
          return 'genomes';
        case 'pubmed':
          return 'literature';
        default:
          break;
      }
    }

    // Extension-based categorization (medium priority)
    if (/\.(bedgraph|bdg)(?:\.gz)?$/i.test(fileName)) return 'tracks';
    switch (extension) {
      case '.fasta':
      case '.fa':
      case '.fas':
      case '.fna':
      case '.ffn':
      case '.faa':
        // Further categorize FASTA files based on content indicators
        if (
          baseName.includes('protein') ||
          baseName.includes('prot') ||
          baseName.includes('aa') ||
          extension === '.faa'
        ) {
          return 'proteins';
        } else if (
          baseName.includes('cds') ||
          baseName.includes('mrna') ||
          baseName.includes('transcript') ||
          extension === '.ffn'
        ) {
          return 'transcripts';
        } else if (baseName.includes('genome') || baseName.includes('chromosome') || extension === '.fna') {
          return 'genomes';
        } else {
          return 'genomes'; // Default for FASTA files
        }

      case '.gb':
      case '.gbk':
      case '.genbank':
        return 'genomes';

      case '.gff':
      case '.gff3':
      case '.gtf':
        return 'annotations';

      case '.vcf':
      case '.bcf':
        return 'variants';

      case '.bed':
      case '.wig':
      case '.bigwig':
      case '.bw':
        return 'tracks';

      case '.sam':
      case '.bam':
        return 'alignments';

      case '.fastq':
      case '.fq':
      case '.sra':
        return 'sequencing_data';

      case '.embl':
        return 'genomes';

      case '.xml':
        if (baseName.includes('pubmed') || baseName.includes('literature')) {
          return 'literature';
        }
        return 'metadata';

      case '.json':
      case '.yaml':
      case '.yml':
        return 'metadata';

      default:
        // URL-based categorization as fallback (lowest priority)
        if (url) {
          const urlLower = url.toLowerCase();
          if (urlLower.includes('protein') || urlLower.includes('uniprot')) {
            return 'proteins';
          } else if (urlLower.includes('sra') || urlLower.includes('fastq')) {
            return 'sequencing_data';
          } else if (urlLower.includes('assembly') || urlLower.includes('genome')) {
            return 'genomes';
          } else if (urlLower.includes('annotation') || urlLower.includes('gff')) {
            return 'annotations';
          } else if (urlLower.includes('variant') || urlLower.includes('vcf')) {
            return 'variants';
          }
        }

        // Default fallback - return null for root directory placement
        return null;
    }
  }

  ipcMain.handle('downloadFile', async (event, url, outputPath, projectInfo) => {
    return new Promise(resolve => {
      try {
        const https = require('https');
        const http = require('http');
        const fs = require('fs');
        const path = require('path');
        const urlObj = new URL(url);

        if (!['http:', 'https:'].includes(urlObj.protocol)) {
          throw new Error('Only HTTP and HTTPS downloads are allowed');
        }

        // If project info is provided, download to project directory with intelligent categorization
        let finalOutputPath = assertAllowedFileAccess(app, outputPath, { operation: 'download file' });
        if (projectInfo && projectInfo.dataFolderPath) {
          const safeProjectDataPath = assertAllowedFileAccess(app, projectInfo.dataFolderPath, {
            operation: 'download project directory',
          });
          // Determine file category based on extension, URL, and database type
          const fileName = path.basename(finalOutputPath);

          // Extract database type from enhanced project info or URL/filename patterns
          let databaseType = null;

          // Priority 1: Use database info from download context if available
          if (projectInfo.downloadContext && projectInfo.downloadContext.database) {
            databaseType = projectInfo.downloadContext.database;
          } else if (url) {
            // Priority 2: Extract from URL patterns
            const urlLower = url.toLowerCase();
            if (urlLower.includes('protein') || urlLower.includes('uniprot')) {
              databaseType = 'protein';
            } else if (urlLower.includes('sra')) {
              databaseType = 'sra';
            } else if (urlLower.includes('assembly')) {
              databaseType = 'assembly';
            } else if (urlLower.includes('pubmed')) {
              databaseType = 'pubmed';
            }
          }

          const category = categorizeGenomicFile(outputPath, url, databaseType);

          let targetDir;
          if (category) {
            // Create categorized subdirectory
            targetDir = assertAllowedFileAccess(app, path.join(safeProjectDataPath, category), {
              operation: 'download category directory',
            });
            console.log(
              `📁 Intelligent categorization: ${fileName} -> ${category}/ (database: ${databaseType || 'auto-detected'})`
            );
          } else {
            // Place in root directory for unclassifiable files
            targetDir = safeProjectDataPath;
            console.log(`📁 Root directory placement: ${fileName} (unclassifiable type)`);
          }

          if (!fs.existsSync(targetDir)) {
            fs.mkdirSync(targetDir, { recursive: true });
          }
          finalOutputPath = assertAllowedFileAccess(app, path.join(targetDir, fileName), {
            operation: 'download target file',
          });
        }

        // Ensure the output directory exists
        const outputDir = assertAllowedFileAccess(app, path.dirname(finalOutputPath), {
          operation: 'download output directory',
        });
        if (!fs.existsSync(outputDir)) {
          fs.mkdirSync(outputDir, { recursive: true });
        }

        // Choose the appropriate protocol
        const client = urlObj.protocol === 'https:' ? https : http;

        const file = fs.createWriteStream(finalOutputPath);

        const request = client.get(url, response => {
          // Handle redirects
          if (response.statusCode === 301 || response.statusCode === 302) {
            const redirectUrl = new URL(response.headers.location, urlObj).toString();
            const redirectUrlObj = new URL(redirectUrl);
            if (!['http:', 'https:'].includes(redirectUrlObj.protocol)) {
              file.close();
              if (fs.existsSync(finalOutputPath)) {
                fs.unlinkSync(finalOutputPath);
              }
              resolve({
                success: false,
                error: 'Blocked unsafe download redirect protocol',
              });
              return;
            }
            console.log(`Redirecting to: ${redirectUrl}`);

            // Handle redirects recursively
            const redirectClient = redirectUrlObj.protocol === 'https:' ? https : http;
            const redirectRequest = redirectClient.get(redirectUrl, redirectResponse => {
              if (redirectResponse.statusCode === 200) {
                redirectResponse.pipe(file);

                file.on('finish', () => {
                  file.close();
                  console.log(`✅ Downloaded: ${finalOutputPath}`);

                  // Enhanced project integration - notify about new file
                  if (projectInfo && projectInfo.dataFolderPath) {
                    // Send file addition notification to project manager
                    const allWindows = BrowserWindow.getAllWindows();
                    const projectManagerWindow =
                      deps.getProjectManagerWindow?.() ||
                      allWindows.find(win => isWindowAtFile(win, 'project-manager.html'));

                    if (projectManagerWindow) {
                      const relativePath = path.relative(projectInfo.dataFolderPath, finalOutputPath);
                      const category = projectInfo.downloadContext
                        ? categorizeGenomicFile(finalOutputPath, url, projectInfo.downloadContext.database)
                        : categorizeGenomicFile(finalOutputPath, url, null);

                      projectManagerWindow.webContents.send('file-downloaded', {
                        filePath: finalOutputPath,
                        relativePath: relativePath,
                        category: category || 'uncategorized',
                        projectPath: projectInfo.dataFolderPath,
                        downloadContext: projectInfo.downloadContext || {},
                      });

                      console.log(`📢 Notified project manager about new file: ${relativePath} → ${category}/`);
                    }
                  }

                  resolve({
                    success: true,
                    filePath: finalOutputPath,
                    category: projectInfo
                      ? categorizeGenomicFile(
                          finalOutputPath,
                          url,
                          projectInfo.downloadContext ? projectInfo.downloadContext.database : null
                        )
                      : null,
                  });
                });
              } else {
                file.close();
                if (fs.existsSync(finalOutputPath)) {
                  fs.unlinkSync(finalOutputPath); // delete the empty file
                }
                resolve({
                  success: false,
                  error: `HTTP ${redirectResponse.statusCode}: ${redirectResponse.statusMessage}`,
                });
              }
            });

            redirectRequest.on('error', error => {
              file.close();
              if (fs.existsSync(finalOutputPath)) {
                fs.unlinkSync(finalOutputPath);
              }
              resolve({
                success: false,
                error: error.message,
              });
            });
          } else if (response.statusCode === 200) {
            response.pipe(file);

            file.on('finish', () => {
              file.close();
              console.log(`✅ Downloaded: ${finalOutputPath}`);

              // Enhanced project integration - notify about new file
              if (projectInfo && projectInfo.dataFolderPath) {
                // Send file addition notification to project manager
                const allWindows = BrowserWindow.getAllWindows();
                const projectManagerWindow =
                  deps.getProjectManagerWindow?.() ||
                  allWindows.find(win => isWindowAtFile(win, 'project-manager.html'));

                if (projectManagerWindow) {
                  const relativePath = path.relative(projectInfo.dataFolderPath, finalOutputPath);
                  const category = projectInfo.downloadContext
                    ? categorizeGenomicFile(finalOutputPath, url, projectInfo.downloadContext.database)
                    : categorizeGenomicFile(finalOutputPath, url, null);

                  projectManagerWindow.webContents.send('file-downloaded', {
                    filePath: finalOutputPath,
                    relativePath: relativePath,
                    category: category || 'uncategorized',
                    projectPath: projectInfo.dataFolderPath,
                    downloadContext: projectInfo.downloadContext || {},
                  });

                  console.log(`📢 Notified project manager about new file: ${relativePath} → ${category}/`);
                }
              }

              resolve({
                success: true,
                filePath: finalOutputPath,
                category: projectInfo
                  ? categorizeGenomicFile(
                      finalOutputPath,
                      url,
                      projectInfo.downloadContext ? projectInfo.downloadContext.database : null
                    )
                  : null,
              });
            });
          } else {
            file.close();
            if (fs.existsSync(finalOutputPath)) {
              fs.unlinkSync(finalOutputPath); // delete the empty file
            }
            resolve({
              success: false,
              error: `HTTP ${response.statusCode}: ${response.statusMessage}`,
            });
          }
        });

        request.on('error', error => {
          file.close();
          if (fs.existsSync(finalOutputPath)) {
            fs.unlinkSync(finalOutputPath);
          }
          resolve({
            success: false,
            error: error.message,
          });
        });

        file.on('error', error => {
          file.close();
          if (fs.existsSync(finalOutputPath)) {
            fs.unlinkSync(finalOutputPath);
          }
          resolve({
            success: false,
            error: error.message,
          });
        });
      } catch (error) {
        console.error('Download error:', error);
        resolve({
          success: false,
          error: error.message,
        });
      }
    });
  });
  // Sync Project Manager menu checked/enabled states from renderer
  ipcMain.on('project-manager-menu-state', (event, state) => {
    if (!isMainFrameAtFile(event, path.join(__dirname, '..', 'project-manager.html'))) {
      return;
    }
    const targetWindow =
      deps.getProjectManagerWindow?.() ||
      BrowserWindow.fromWebContents(event.sender) ||
      BrowserWindow.getAllWindows().find(win => isWindowAtFile(win, 'project-manager.html'));
    if (targetWindow && !targetWindow.isDestroyed?.()) {
      updateProjectManagerMenuState(targetWindow, state);
    }
  });
}

module.exports = { registerProjectIpcHandlers, getCurrentProjectInfo, setActiveProject };

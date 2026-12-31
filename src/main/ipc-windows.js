// @ts-check
const path = require('path');
const fs = require('fs');
const { Menu } = require('electron');
const workspaceHostManager = require('./workspace-host-manager');
const { getWorkspaceDocumentMetadata } = require('./document-reader');
const { createSecureWebPreferences, isMainFrameAtFile } = require('./security-utils');
const ThemeManager = require('../renderer/modules/ThemeManager');

function registerWindowsIpcHandlers({
  ipcMain,
  windowRegistry,
  getWindowRegistryStatus,
  syncWindowsWithMCPServer,
  switchToWindowTab,
  notifyWindowGenomeNameChanged,
  BrowserWindow,
  getMainGenomeTarget,
  getConfigStore,
}) {
  // Multi-window genome support: IPC handlers for window registry
  ipcMain.handle('list-genome-windows', async event => {
    // Filter out destroyed windows and map to result format
    const result = Array.from(windowRegistry.entries())
      .filter(([id, info]) => info.window && !info.window.isDestroyed())
      .map(([id, info]) => ({
        windowId: id,
        genomeName: info.genomeName || null,
        isFocused: info.window.isFocused(),
        isVisible: info.window.isVisible(),
        isDestroyed: false,
        status: info.status,
        createdAt: info.createdAt ? info.createdAt.toISOString() : null,
        lastUpdate: info.lastUpdate ? info.lastUpdate.toISOString() : null,
      }));

    // Genome-only order follows the sender's tab strip. Keep other windows
    // discoverable in their original registry order.
    const sender = result.find(tab => windowRegistry.get(tab.windowId)?.window?.webContents === event?.sender);
    const workspace = sender && workspaceHostManager.getWorkspaceForWindowId(sender.windowId);
    if (workspace?.viewIds?.length) {
      const order = new Map(workspace.viewIds.map((id, index) => [id, index]));
      result.sort((a, b) => (order.get(a.windowId) ?? order.size) - (order.get(b.windowId) ?? order.size));
    }

    // Only log in debug mode or when windows count changes significantly
    if (process.env.DEBUG_MCP || result.length !== windowRegistry.size) {
      console.log(`[IPC] list-genome-windows: ${result.length} active windows`);
    }

    return result;
  });

  // Get comprehensive window registry status for diagnostics
  ipcMain.handle('get-window-registry-status', async () => {
    const status = getWindowRegistryStatus();
    console.log(
      `[IPC] Window registry status: ${status.valid} valid, ${status.destroyed} destroyed, ${status.pending} pending`
    );
    return status;
  });

  // Sync all windows with MCP server
  ipcMain.handle('sync-mcp-windows', async () => {
    const result = syncWindowsWithMCPServer();
    return { success: true, ...result };
  });

  // Focus a specific genome window or readable workspace document tab by windowId / contextId
  ipcMain.handle('focus-genome-window', async (event, windowId) => {
    const entry = windowRegistry.get(windowId);
    if (!entry) {
      for (const workspace of workspaceHostManager.workspaces?.values?.() || []) {
        for (const doc of workspace.documents?.values?.() || []) {
          if (!doc.isDestroyed?.() && doc.contextId === windowId) {
            const metadata = getWorkspaceDocumentMetadata(doc);
            if (metadata.metadataOnly) {
              return {
                success: false,
                error: `Tab '${windowId}' is an internal workspace panel and cannot be focused via genome window focus.`,
              };
            }
            doc.focus();
            return {
              success: true,
              message: `Focused document tab '${windowId}'`,
              windowId,
              documentKind: metadata.kind,
              title: metadata.title || null,
            };
          }
        }
      }
      const available = Array.from(windowRegistry.keys());
      return {
        success: false,
        error: `Window '${windowId}' not found. Available windows: [${available.join(', ')}]`,
      };
    }

    const win = entry.window;
    if (!win || win.isDestroyed()) {
      return { success: false, error: `Window '${windowId}' is destroyed` };
    }

    if (typeof switchToWindowTab === 'function') {
      const result = switchToWindowTab(windowId);
      if (result?.success) {
        return {
          success: true,
          message: `Focused window '${windowId}'`,
          windowId,
          genomeName: entry.genomeName || null,
        };
      }
    }

    win.show();
    win.focus();
    return {
      success: true,
      message: `Focused window '${windowId}'`,
      windowId,
      genomeName: entry.genomeName || null,
    };
  });

  // Renderer calls this when a genome file is loaded to update the registry
  ipcMain.on('update-window-genome-name', (event, { genomeName, genomeId, sourceSha256, loadId }) => {
    // The sender owns its view even during startup before it learns its windowId.
    const registration = [...windowRegistry].find(([, entry]) => (entry.window || entry).webContents === event.sender);
    if (!registration) return;
    const [windowId, entry] = registration;
    entry.genomeId = genomeId || null;
    entry.sourceSha256 = sourceSha256 || null;
    entry.loadId = loadId;
    entry.genomeName = genomeName;
    entry.lastUpdate = new Date();
    entry.status = 'genome-loaded';
    console.log(`[WindowRegistry] Updated genome name for ${windowId}: ${genomeName} (status: ${entry.status})`);
    if (typeof notifyWindowGenomeNameChanged === 'function') {
      notifyWindowGenomeNameChanged(windowId);
    }
    const ws = workspaceHostManager.getWorkspaceForWindowId?.(windowId);
    if (ws) {
      workspaceHostManager.notifyWorkspaceChatViewsChanged?.(ws);
    }
  });

  // Get the windowId for the sender window
  ipcMain.handle('get-window-id', async event => {
    const senderWindow = BrowserWindow.fromWebContents(event.sender);

    // First resolve embedded genome WebContentsView instances by their own webContents.
    for (const [windowId, info] of windowRegistry.entries()) {
      if (info.window && !info.window.isDestroyed() && info.window.webContents === event.sender) {
        console.log(`[IPC] get-window-id: found ${windowId} via registry fallback`);
        return windowId;
      }
    }

    if (senderWindow?.windowId) {
      return senderWindow.windowId;
    }

    const activeViewId = senderWindow ? workspaceHostManager.getActiveWindowIdForHost(senderWindow) : null;
    if (activeViewId) {
      return activeViewId;
    }

    // Last resort: try to find by window ID stored on webContents
    const allWindows = BrowserWindow.getAllWindows();
    for (const win of allWindows) {
      if (!win.isDestroyed() && win.webContents === event.sender && win.windowId) {
        console.log(`[IPC] get-window-id: found ${win.windowId} via BrowserWindow.getAllWindows()`);
        return win.windowId;
      }
    }

    if (!senderWindow) {
      console.warn(`[IPC] get-window-id: sender window not found`);
      return null;
    }

    console.warn(`[IPC] get-window-id: window not found in registry (${windowRegistry.size} windows registered)`);
    return null;
  });

  const themeSubscribers = new Set();
  const genomePage = path.join(__dirname, '../renderer/index.html');
  let currentTheme = null;

  function publishTheme(appearance) {
    currentTheme = appearance;
    for (const contents of themeSubscribers) {
      if (!contents.isDestroyed() && contents.mainFrame?.url.startsWith('file:')) {
        contents.send('sync-theme', currentTheme);
      }
    }
  }

  ipcMain.handle('request-current-theme', (event, initialAppearance) => {
    const { sender, senderFrame } = event;
    if (!senderFrame || senderFrame !== sender.mainFrame || !senderFrame.url.startsWith('file:')) return null;

    if (!currentTheme) {
      const saved = getConfigStore().readGeneralSettings();
      if (saved.uiStyle || (initialAppearance && isMainFrameAtFile(event, genomePage))) {
        publishTheme(ThemeManager.normalize(saved.uiStyle ? saved : initialAppearance));
      }
    }
    if (!themeSubscribers.has(sender)) {
      themeSubscribers.add(sender);
      sender.once('destroyed', () => themeSubscribers.delete(sender));
    }
    return currentTheme;
  });

  ipcMain.handle('publish-ui-theme', async (event, appearance) => {
    if (!isMainFrameAtFile(event, genomePage)) throw new Error('Untrusted appearance settings sender');
    const next = ThemeManager.normalize(appearance);
    await getConfigStore().persistAppearance(next);
    publishTheme(next);
    return next;
  });

  // Keep the Settings draft until the originating genome has acknowledged the save.
  const trackSaves = new Map();
  ipcMain.handle('settings-document:action', async (event, action, payload) => {
    if (!isMainFrameAtFile(event, genomePage)) return false;
    if (action === 'open') {
      const source = [...windowRegistry.values()].find(entry => entry.window?.webContents === event.sender);
      return workspaceHostManager.openSettingsDocument(event.sender, { ...payload, loadId: source?.loadId });
    }
    if (action === 'applied') {
      const pending = trackSaves.get(payload?.requestId);
      if (pending?.sender !== event.sender) return false;
      pending.finish(payload.success === true);
      return true;
    }
    if (action === 'close-owned') {
      const owner = [...workspaceHostManager.viewHandles.values()].find(handle => handle.webContents === event.sender);
      if (!owner) return false;
      workspaceHostManager.settingsForWorkspace(workspaceHostManager.getWorkspaceForWindowId(owner.windowId))?.close();
      return true;
    }
    const doc = workspaceHostManager.settingsForSender(event.sender);
    if (!doc) return false;
    switch (action) {
      case 'ready':
        doc.markReady?.();
        return true;
      case 'pane':
        doc.currentPane = payload;
        if (!doc.source.isDestroyed()) doc.source.webContents.send('settings-document:event', 'host', payload);
        return true;
      case 'dirty':
        doc.dirty = payload === true;
        return true;
      case 'cancel':
        doc.closeHost = false;
        return true;
      case 'close': {
        const host = doc.workspace.window;
        doc.dirty = false;
        doc.destroy();
        if (doc.closeHost && !host.isDestroyed()) host.close();
        return true;
      }
      case 'placement':
        if (doc.workspace !== doc.home && doc.home.viewIds.length) workspaceHostManager.moveDocument(doc, doc.home);
        else workspaceHostManager.documentAction(doc.workspace, doc.workspace.viewIds.length ? 'detach' : 'return', doc.id);
        return doc.workspace !== doc.home;
      case 'apply': {
        const target = workspaceHostManager.getViewHandle(payload?.target);
        if (!target || target.isDestroyed() || target.workspaceId !== doc.home.workspaceId) return false;
        if (windowRegistry.get(target.windowId)?.loadId !== payload.loadId) return false;
        const requestId = require('node:crypto').randomUUID();
        return new Promise(resolve => {
          const finish = success => {
            clearTimeout(timer);
            trackSaves.delete(requestId);
            resolve(success);
          };
          const timer = setTimeout(() => finish(false), 15000);
          trackSaves.set(requestId, { sender: target.webContents, finish });
          target.webContents.send('settings-document:event', 'apply', { ...payload, requestId });
        });
      }
      default:
        return false;
    }
  });

  ipcMain.handle('document-tabs:action', (event, action, id, payload) => {
    if (action === 'focus-panel') {
      for (const workspace of workspaceHostManager.workspaces.values()) {
        for (const doc of workspace.documents.values()) {
          if (doc.panelName && doc.panelName === id && doc.source.webContents === event.sender) {
            doc.panelReady = true;
            clearTimeout(doc.panelReadyTimer);
            doc.focus();
            return true;
          }
        }
      }
      return false;
    }
    const host = BrowserWindow.fromWebContents(event.sender);
    const workspace = workspaceHostManager.getWorkspaceForHost(host);
    if (!workspace || host.webContents !== event.sender) return false;
    if (action === 'reference-library') {
      const position = Number.isInteger(payload?.x) && Number.isInteger(payload?.y) ? { x: payload.x, y: payload.y } : {};
      const activeDoc = workspace.activeDocumentId ? workspace.documents.get(workspace.activeDocumentId) : null;
      if (activeDoc && !activeDoc.isDestroyed?.() && typeof activeDoc.readerAction === 'function') {
        return activeDoc.readerAction('library', position);
      }
      const activeViewId = workspace.activeViewId || workspace.viewIds[0];
      const source =
        (activeViewId && workspaceHostManager.getViewHandle(activeViewId)) ||
        (activeDoc && !activeDoc.isDestroyed?.() ? activeDoc : null);
      if (!source || source.isDestroyed?.()) return false;
      return require('./window-management').showReferenceLibrary(source, position);
    }
    return workspaceHostManager.documentAction(workspace, action, id, payload);
  });

  ipcMain.handle('window-chrome:popup-menu', (event, position = {}) => {
    const senderWindow = BrowserWindow.fromWebContents(event.sender);
    if (!senderWindow || senderWindow.isDestroyed()) {
      return { success: false, error: 'Window unavailable' };
    }
    const appMenu = senderWindow.__codexomicsPopupMenu || Menu.getApplicationMenu();
    if (!appMenu) {
      return { success: false, error: 'Application menu unavailable' };
    }
    const popupOptions = { window: senderWindow };
    if (Number.isFinite(position?.x)) popupOptions.x = Math.round(position.x);
    if (Number.isFinite(position?.y)) popupOptions.y = Math.round(position.y);
    appMenu.popup(popupOptions);
    return { success: true };
  });

  ipcMain.handle('window-chrome:set-titlebar-overlay', (event, options = {}) => {
    if (process.platform === 'darwin') {
      return { success: false, supported: false };
    }
    const senderWindow = BrowserWindow.fromWebContents(event.sender);
    if (!senderWindow || senderWindow.isDestroyed() || typeof senderWindow.setTitleBarOverlay !== 'function') {
      return { success: false, supported: false };
    }
    const next = {};
    if (typeof options?.color === 'string' && /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(options.color)) {
      next.color = options.color;
    }
    if (typeof options?.symbolColor === 'string' && /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(options.symbolColor)) {
      next.symbolColor = options.symbolColor;
    }
    if (Number.isFinite(options?.height) && options.height > 0) {
      next.height = Math.round(options.height);
    }
    if (Object.keys(next).length === 0) {
      return { success: false, supported: true };
    }
    try {
      senderWindow.setTitleBarOverlay(next);
      return { success: true, supported: true };
    } catch (error) {
      return { success: false, supported: false, error: error.message };
    }
  });

  // Handle opening debug tools
  ipcMain.handle('openDebugTool', async (event, fileName) => {
    try {
      console.log('Opening debug tool:', fileName);

      // Create new window for debug tool
      const debugWindow = new BrowserWindow({
        width: 1200,
        height: 800,
        minWidth: 800,
        minHeight: 600,
        webPreferences: createSecureWebPreferences(),
        title: `Debug Tool - ${fileName}`,
        icon: path.join(__dirname, '..', 'assets', 'icon.png'),
        backgroundColor: '#ffffff',
        show: false,
      });

      // Construct path to debug tool file
      const debugToolPath = path.join(__dirname, '..', fileName);

      // Check if file exists
      if (!fs.existsSync(debugToolPath)) {
        throw new Error(`Debug tool file not found: ${debugToolPath}`);
      }

      // Load the debug tool HTML
      debugWindow.loadFile(debugToolPath);

      // Show window when ready
      debugWindow.once('ready-to-show', () => {
        debugWindow.show();
        debugWindow.focus();
      });

      // Handle window closed
      debugWindow.on('closed', () => {
        console.log('Debug tool window closed:', fileName);
      });

      // Set parent window for proper window management
      const parentWindow = workspaceHostManager.getNativeWindow(getMainGenomeTarget());
      if (parentWindow && !parentWindow.isDestroyed()) {
        debugWindow.setParentWindow(parentWindow);
      }

      return { success: true, fileName };
    } catch (error) {
      console.error('Failed to open debug tool:', error);
      return { success: false, error: error.message };
    }
  });
}

module.exports = { registerWindowsIpcHandlers };

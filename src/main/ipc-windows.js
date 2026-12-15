// @ts-check
const path = require('path');
const fs = require('fs');
const workspaceHostManager = require('./workspace-host-manager');
const { createSecureWebPreferences, isWindowAtFile } = require('./security-utils');

function registerWindowsIpcHandlers({
  ipcMain,
  windowRegistry,
  getWindowRegistryStatus,
  syncWindowsWithMCPServer,
  switchToWindowTab,
  notifyWindowGenomeNameChanged,
  BrowserWindow,
  getMainGenomeTarget,
}) {
  // Multi-window genome support: IPC handlers for window registry
  ipcMain.handle('list-genome-windows', async () => {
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

  // Focus a specific genome window by windowId (used by ChatBox AI agent)
  ipcMain.handle('focus-genome-window', async (event, windowId) => {
    const entry = windowRegistry.get(windowId);
    if (!entry) {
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
  ipcMain.on('update-window-genome-name', (event, { windowId, genomeName }) => {
    const entry = windowRegistry.get(windowId);
    if (entry) {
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
    } else {
      console.warn(`[WindowRegistry] Window ${windowId} not found when updating genome name`);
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

  // Theme sync: forward theme data from main renderer to Project Manager window
  ipcMain.handle('broadcast-theme-to-pm', async (event, themeData) => {
    try {
      let sent = false;

      // Forward to Project Manager window
      const pmWindow = BrowserWindow.getAllWindows().find(win => isWindowAtFile(win, 'project-manager.html'));
      if (pmWindow) {
        pmWindow.webContents.send('sync-theme', themeData);
        sent = true;
      }

      // Also forward to MCP Server Manager window
      const mcpWindow = BrowserWindow.getAllWindows().find(win => isWindowAtFile(win, 'mcp-server-manager.html'));
      if (mcpWindow) {
        mcpWindow.webContents.send('sync-theme', themeData);
        sent = true;
      }

      // Also forward to the Circular Genome Plotter window
      const circosWindows = BrowserWindow.getAllWindows().filter(win => isWindowAtFile(win, 'circos-plotter.html'));
      for (const circosWindow of circosWindows) {
        circosWindow.webContents.send('sync-theme', themeData);
        sent = true;
      }

      // Forward to BLAST+ Downloader window
      const blastDownloaderWindow = BrowserWindow.getAllWindows().find(win =>
        isWindowAtFile(win, 'blast-downloader.html')
      );
      if (blastDownloaderWindow) {
        blastDownloaderWindow.webContents.send('sync-theme', themeData);
        sent = true;
      }

      // Forward to BLAST Configuration window
      const blastConfigWindow = BrowserWindow.getAllWindows().find(win => isWindowAtFile(win, 'blast-config.html'));
      if (blastConfigWindow) {
        blastConfigWindow.webContents.send('sync-theme', themeData);
        sent = true;
      }

      // Forward to BLAST Installer window
      const blastInstallerWindow = BrowserWindow.getAllWindows().find(win =>
        isWindowAtFile(win, 'blast-installer.html')
      );
      if (blastInstallerWindow) {
        blastInstallerWindow.webContents.send('sync-theme', themeData);
        sent = true;
      }

      // Forward to workspace host windows that render the window-level tab strip.
      for (const workspaceWindow of BrowserWindow.getAllWindows()) {
        if (workspaceWindow.__codexomicsWorkspaceId && !workspaceWindow.isDestroyed()) {
          workspaceWindow.webContents.send('sync-theme', themeData);
          sent = true;
        }
      }

      // Forward to Workspace ChatBox docked sidebar views.
      for (const chatWebContents of workspaceHostManager.getAllChatWebContents?.() || []) {
        if (chatWebContents && !chatWebContents.isDestroyed()) {
          chatWebContents.send('sync-theme', themeData);
          sent = true;
        }
      }

      return { success: sent };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Theme sync: PM window requests current theme on load
  ipcMain.handle('request-current-theme', async () => {
    try {
      // Forward the request to main window, which has ThemeManager
      const targetWindow = getMainGenomeTarget();
      if (targetWindow && !targetWindow.isDestroyed()) {
        targetWindow.webContents.send('request-theme-for-pm');
        return { success: true };
      }
      return { success: false, error: 'Main window not found' };
    } catch (error) {
      return { success: false, error: error.message };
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

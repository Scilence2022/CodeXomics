// @ts-check
const workspaceHostManager = require('./workspace-host-manager');

function registerChatIpcHandlers({
  ipcMain,
  getCurrentMainWindow,
  BrowserWindow,
}) {
  // Handle analysis request from analyzer tools to ChatBox
  ipcMain.on('analyze-in-chatbox', (event, request) => {
    console.log('[ChatBox Integration] Received analysis request:', request);

    const payload = {
      query: request.query,
      toolName: request.toolName,
      data: request.data,
      timestamp: request.timestamp,
    };

    const mainWindow = getCurrentMainWindow();
    const workspace = mainWindow?.windowId ? workspaceHostManager.getWorkspaceForWindowId?.(mainWindow.windowId) : null;

    if (workspace) {
      workspaceHostManager.setWorkspaceChatVisible?.(workspace, true, { focus: true });
      const chatWc = workspace.chatView?.webContents;
      if (chatWc && !chatWc.isDestroyed()) {
        if (chatWc.isLoading()) {
          chatWc.once('did-finish-load', () => {
            if (!chatWc.isDestroyed()) chatWc.send('chatbox-analyze-request', payload);
          });
        } else {
          chatWc.send('chatbox-analyze-request', payload);
        }
        console.log(`[ChatBox Integration] Forwarded request to Workspace ChatBox from ${request.toolName}`);
        return;
      }
    }

    if (mainWindow && mainWindow.webContents) {
      mainWindow.webContents.send('chatbox-analyze-request', payload);
      console.log(`[ChatBox Integration] Forwarded request to ChatBox from ${request.toolName}`);
    } else {
      console.error('[ChatBox Integration] Main window not available');
    }
  });

  // IPC handler for Deep Gene Research window menu actions
  ipcMain.on('deep-gene-research-menu-action', (event, action) => {
    console.log('Deep Gene Research menu action:', action);

    const webContents = event.sender;

    switch (action) {
      case 'copy':
        webContents.copy();
        break;
      case 'paste':
        webContents.paste();
        break;
      case 'cut':
        webContents.cut();
        break;
      case 'select-all':
        webContents.selectAll();
        break;
      case 'find':
        webContents.findInPage('');
        break;
      case 'find-next':
        webContents.findInPage('', { forward: true });
        break;
      case 'reload':
        webContents.reload();
        break;
      case 'force-reload':
        webContents.reloadIgnoringCache();
        break;
      case 'toggle-dev-tools':
        webContents.toggleDevTools();
        break;
      case 'reset-zoom':
        webContents.setZoomLevel(0);
        break;
      case 'zoom-in':
        webContents.setZoomLevel(webContents.getZoomLevel() + 0.5);
        break;
      case 'zoom-out':
        webContents.setZoomLevel(webContents.getZoomLevel() - 0.5);
        break;
      case 'toggle-fullscreen': {
        const window = BrowserWindow.fromWebContents(webContents);
        if (window) {
          window.setFullScreen(!window.isFullScreen());
        }
        break;
      }
      default:
        console.log('Unknown Deep Gene Research menu action:', action);
    }
  });
}

module.exports = { registerChatIpcHandlers };

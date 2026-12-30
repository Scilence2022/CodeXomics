// @ts-check
const path = require('path');
const fs = require('fs');
const { createSecureWebPreferences, grantReadOnlyFileLoadPath } = require('./security-utils');
const { proxyDgrMcpRequest, uploadDgrResearchDocument, MAX_DOCUMENT_BYTES } = require('./dgr-mcp-proxy');
const { archiveDgrTaskResult, readDgrArtifact } = require('./dgr-artifact-storage');

function registerMcpIpcHandlers({
  ipcMain,
  updateMCPServerMenu,
  isRegisteredGenomeSender,
  app,
  BrowserWindow,
  deps,
  loadMCPServerSettings,
  startUnifiedMCPServer,
  stopUnifiedMCPServer,
  getUnifiedServerStatus,
  getUnifiedMCPServer,
  saveMCPServerSettings,
  checkPortAvailable,
}) {
  // Listen for MCP server status changes and update menu
  ipcMain.on('mcp-server-status-changed', () => {
    updateMCPServerMenu();
  });

  // Add Unified MCP Server IPC handlers
  ipcMain.handle('dgr-mcp-request', async (event, request) => {
    if (!isRegisteredGenomeSender(event)) {
      throw new Error('Deep Gene Research MCP requests are limited to registered genome windows');
    }
    return proxyDgrMcpRequest(request);
  });

  ipcMain.handle('dgr-upload-research-document', async (event, options = {}) => {
    if (!isRegisteredGenomeSender(event)) {
      throw new Error('DGR research document uploads are limited to registered genome windows');
    }
    if (typeof options.filePath !== 'string' || !path.isAbsolute(options.filePath)) {
      throw new Error('DGR research document uploads require an absolute PDF path');
    }
    const approvedPath = grantReadOnlyFileLoadPath(options.filePath, {
      source: 'annotation-research-tool',
      reason: 'Explicit user PDF supplied to start_annotation_research',
    });
    const stats = await fs.promises.stat(approvedPath);
    if (!stats.isFile() || stats.size <= 0 || stats.size > MAX_DOCUMENT_BYTES) {
      throw new Error(`Research PDF must be a regular file no larger than ${MAX_DOCUMENT_BYTES} bytes`);
    }
    const bytes = await fs.promises.readFile(approvedPath);
    const document = await uploadDgrResearchDocument({ bytes, name: path.basename(approvedPath) });
    return { success: true, document, approvedPath };
  });

  ipcMain.handle('archive-dgr-task-result', async (event, options = {}) => {
    if (!isRegisteredGenomeSender(event)) {
      throw new Error('DGR report archival is limited to registered genome windows');
    }
    const artifact = await archiveDgrTaskResult({
      userDataPath: app.getPath('userData'),
      taskId: options.taskId,
      target: options.target,
      correlationId: options.correlationId,
      currentAnnotation: options.currentAnnotation,
      requireCurrentAnnotation: options.requireCurrentAnnotation === true,
      proxyRequest: proxyDgrMcpRequest,
    });
    return { success: true, artifact };
  });

  ipcMain.handle('open-dgr-json-viewer', async (event, options = {}) => {
    if (!isRegisteredGenomeSender(event)) {
      throw new Error('The DGR JSON viewer is limited to registered genome windows');
    }
    const artifact = await readDgrArtifact({
      userDataPath: app.getPath('userData'),
      storedPath: options.storedPath,
      expectedSha256: options.expectedSha256,
    });
    const requestedTitle = typeof options.title === 'string' ? options.title.trim().slice(0, 256) : '';
    const viewerWindow = new BrowserWindow({
      width: 1100,
      height: 780,
      minWidth: 720,
      minHeight: 500,
      title: requestedTitle || `${artifact.fileName} - DGR JSON Viewer`,
      icon: path.join(__dirname, '..', 'assets', 'icon.png'),
      backgroundColor: '#ffffff',
      resizable: true,
      minimizable: true,
      maximizable: true,
      show: false,
      webPreferences: createSecureWebPreferences({
        preload: path.join(__dirname, '..', 'json-viewer-preload.js'),
      }),
    });
    viewerWindow.setMenuBarVisibility(false);
    deps.i18n?.registerReadOnlyWindow(viewerWindow);
    viewerWindow.webContents.once('did-finish-load', () => {
      if (!viewerWindow.isDestroyed()) {
        viewerWindow.webContents.send('json-viewer:data', {
          content: artifact.content,
          fileName: artifact.fileName,
          sha256: artifact.sha256,
          size: artifact.size,
          title: requestedTitle || artifact.fileName,
        });
        artifact.content = '';
      }
    });
    viewerWindow.once('ready-to-show', () => viewerWindow.show());
    await viewerWindow.loadFile(path.join(__dirname, '..', 'json-viewer.html'));
    return { success: true };
  });

  ipcMain.handle('mcp-server-start', async () => {
    const settings = loadMCPServerSettings();
    const result = await startUnifiedMCPServer();
    return {
      ...result,
      message:
        result.message ||
        (result.success ? 'Unified Claude MCP Server started successfully' : 'Failed to start MCP server'),
      serverType: result.success ? 'unified-claude-mcp' : undefined,
      httpPort: result.success ? settings.httpPort : undefined,
      wsPort: result.success ? settings.wsPort : undefined,
    };
  });

  ipcMain.handle('mcp-server-stop', async () => {
    const result = await stopUnifiedMCPServer();
    return {
      ...result,
      message:
        result.message ||
        (result.success ? 'Unified Claude MCP Server stopped successfully' : 'Failed to stop MCP server'),
      serverType: 'unified-claude-mcp',
    };
  });

  ipcMain.handle('mcp-server-status', async () => {
    const settings = loadMCPServerSettings();
    const status = getUnifiedServerStatus();
    const server = getUnifiedMCPServer();
    // Return Unified Claude MCP Server status
    return {
      status: status,
      isRunning: status === 'running',
      serverType: status === 'running' ? 'unified-claude-mcp' : 'none',
      httpPort: status === 'running' ? settings.httpPort : null,
      wsPort: status === 'running' ? settings.wsPort : null,
      connectedClients: server ? server.getConnectedClientsCount() : 0,
    };
  });

  // MCP Server Settings IPC handlers
  ipcMain.handle('mcp-server-get-settings', async () => {
    return loadMCPServerSettings();
  });

  ipcMain.handle('mcp-server-save-settings', async (event, settings) => {
    const httpPort = parseInt(settings.httpPort, 10);
    const wsPort = parseInt(settings.wsPort, 10);
    if (isNaN(httpPort) || httpPort < 1024 || httpPort > 65535) {
      return { success: false, error: 'HTTP port must be between 1024 and 65535' };
    }
    if (isNaN(wsPort) || wsPort < 1024 || wsPort > 65535) {
      return { success: false, error: 'WebSocket port must be between 1024 and 65535' };
    }
    if (httpPort === wsPort) {
      return { success: false, error: 'HTTP and WebSocket ports must be different' };
    }
    saveMCPServerSettings({ httpPort, wsPort });
    return { success: true };
  });

  ipcMain.handle('mcp-server-check-port', async (event, port) => {
    return checkPortAvailable(parseInt(port, 10));
  });
}

module.exports = { registerMcpIpcHandlers };

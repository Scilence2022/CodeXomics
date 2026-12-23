// @ts-check

function registerToolsIpcHandlers({
  ipcMain,
  createBlastDownloaderWindow,
  createBlastConfigWindow,
  createDeepGeneResearchWindow,
  createMenu,
  createCustomExternalToolWindow,
  createChopchopWindow,
  createProGenFixerWindow,
}) {
  // IPC handlers for opening tool windows (for testing and external access)
  ipcMain.on('open-blast-downloader-window', () => {
    console.log('IPC: Opening BLAST+ Downloader window...');
    createBlastDownloaderWindow();
  });

  ipcMain.on('open-blast-config-window', () => {
    createBlastConfigWindow();
  });

  // External Tools Configuration IPC handlers
  ipcMain.on('update-external-tools-menu', (event, tools) => {
    console.log('[ExternalTools] Updating external tools menu:', tools);
    // Store the tools data for menu creation
    global.customExternalTools = tools;
    // Recreate the main menu to include new tools
    createMenu();
  });

  ipcMain.on('open-custom-external-tool', (event, toolData) => {
    console.log('[ExternalTools] Opening custom external tool:', toolData);
    createCustomExternalToolWindow(toolData);
  });

  // Built-in external tools IPC handlers
  ipcMain.on('open-deep-gene-research-window', async (event, params = {}) => {
    console.log('IPC: Opening Deep Gene Research window with params:', params);
    await createDeepGeneResearchWindow(params);
  });

  ipcMain.on('open-chopchop-window', () => {
    console.log('IPC: Opening CHOPCHOP window...');
    createChopchopWindow();
  });

  ipcMain.on('open-progenfixer-window', () => {
    console.log('IPC: Opening ProGenFixer window...');
    createProGenFixerWindow();
  });
}

module.exports = { registerToolsIpcHandlers };

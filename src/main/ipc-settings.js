// @ts-check

function registerSettingsIpcHandlers({ ipcMain, getCurrentMainWindow }) {
  // Helper functions for user notifications

  // General Settings IPC handlers
  ipcMain.handle('get-general-settings', async () => {
    try {
      // Get the main window to access GeneralSettingsManager
      const mainWindow = getCurrentMainWindow();
      if (mainWindow && mainWindow.webContents) {
        const settings = await mainWindow.webContents.executeJavaScript(`
          if (window.genomeBrowser && window.genomeBrowser.generalSettingsManager) {
            window.genomeBrowser.generalSettingsManager.getSettings();
          } else {
            Promise.resolve({});
          }
        `);
        return settings;
      }
      return {};
    } catch (error) {
      console.error('Error getting general settings:', error);
      return {};
    }
  });
}

module.exports = { registerSettingsIpcHandlers };

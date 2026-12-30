// @ts-check
const path = require('path');
const { requestResourceSnapshot } = require('./resource-snapshot');
const workspaceHostManager = require('./workspace-host-manager');
const { createSecureWebPreferences, rememberApprovedDialogPaths } = require('./security-utils');

function registerResourcesIpcHandlers({ ipcMain, BrowserWindow, getMainGenomeTarget }) {
  const resourceManagerWindows = new Set();

  // Handle opening resource manager
  ipcMain.on('open-resource-manager', event => {
    try {
      // Create new window for the resource manager
      const resourceManagerWindow = new BrowserWindow({
        width: 1000,
        height: 700,
        webPreferences: createSecureWebPreferences(),
        title: 'Resource Manager - CodeXomics',
        icon: path.join(__dirname, '..', 'assets', 'icon.png'),
        backgroundColor: '#ffffff',
        resizable: true,
        minimizable: true,
        maximizable: true,
        show: false,
      });

      resourceManagerWindows.add(resourceManagerWindow);

      const resourceManagerPath = path.join(__dirname, '..', 'resource-manager.html');
      resourceManagerWindow.loadFile(resourceManagerPath).catch(error => {
        console.error('Failed to load Resource Manager:', error);
        resourceManagerWindows.delete(resourceManagerWindow);
        resourceManagerWindow.destroy();
      });

      // Show window when ready
      resourceManagerWindow.once('ready-to-show', () => {
        resourceManagerWindow.show();
      });

      // Handle window closed
      resourceManagerWindow.on('closed', () => {
        resourceManagerWindows.delete(resourceManagerWindow);
        console.log('Resource Manager window closed');
      });
    } catch (error) {
      console.error('Failed to open Resource Manager:', error);
    }
  });

  ipcMain.on('close-resource-manager', event => {
    const senderWindow = BrowserWindow.fromWebContents?.(event.sender);
    if (senderWindow && resourceManagerWindows.has(senderWindow) && !senderWindow.isDestroyed()) {
      senderWindow.close();
    }
  });

  // Resource Manager reads the selected genome view, not demonstration data.
  const collectResources = async () => {
    try {
      return await requestResourceSnapshot(ipcMain, getMainGenomeTarget());
    } catch (error) {
      return { success: false, error: error.message };
    }
  };
  ipcMain.handle('get-loaded-resources', collectResources);
  ipcMain.handle('refresh-resources', collectResources);
  ipcMain.handle('remove-resource', async () => ({
    success: false,
    error: 'Resource removal is unavailable; use the genome track controls',
  }));
  ipcMain.handle('export-resource', async () => ({
    success: false,
    error: 'Resource export is unavailable here; use the genome export menu',
  }));

  ipcMain.handle('open-resource-in-browser', async () => ({
    success: false,
    error: 'Resource viewing is unavailable here; select the file in its genome window',
  }));

  ipcMain.handle('select-and-load-file', async () => {
    try {
      const { dialog } = require('electron');
      const targetWindow = getMainGenomeTarget();
      const result = await dialog.showOpenDialog(workspaceHostManager.getNativeWindow(targetWindow), {
        properties: ['openFile'],
        filters: [
          {
            name: 'Genome Files',
            extensions: [
              'fasta',
              'fa',
              'fas',
              'fna',
              'gb',
              'gbk',
              'gbff',
              'genbank',
              'gff',
              'gff3',
              'gtf',
              'bed',
              'vcf',
              'bam',
              'sam',
              'wig',
              'bw',
              'bigwig',
              'bedgraph',
              'bdg',
              'fastq',
              'fq',
            ],
          },
          { name: 'All Files', extensions: ['*'] },
        ],
      });

      if (!result.canceled && result.filePaths.length > 0) {
        rememberApprovedDialogPaths(result);
        const filePath = result.filePaths[0];
        if (!targetWindow || targetWindow.isDestroyed()) {
          return { success: false, error: 'Main window not available' };
        }
        // Send to main window for loading
        targetWindow.webContents.send('load-file', filePath);
        return { success: true, filePath };
      }

      return { success: false, canceled: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('send-to-main-window', async (event, channel, data) => {
    try {
      const targetWindow = getMainGenomeTarget();
      if (targetWindow) {
        targetWindow.webContents.send(channel, data);
      }
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
}

module.exports = { registerResourcesIpcHandlers };

'use strict';
const path = require('node:path');
const { BackupRecovery } = require('./backup-recovery');
const { isMainFrameAtFile } = require('./security-utils');

function registerBackupRecovery({ ipcMain, app, dialog, BrowserWindow, sessionStore, analysisRunStore }) {
  const service = new BackupRecovery(app.getPath('userData'), { sessionStore, analysisRunStore });
  const register = (name, action) =>
    ipcMain.handle(`backup-recovery:${name}`, async (event, ...args) => {
      if (!isMainFrameAtFile(event, path.join(__dirname, '../renderer/index.html'))) {
        return { success: false, error: 'Untrusted settings request' };
      }
      try {
        return { success: true, ...(await action(...args)) };
      } catch (error) {
        return { success: false, error: error.message, ...(error.progress && { progress: error.progress }) };
      }
    });
  register('status', () => service.status());
  register('choose-location', async () => {
    const selected = await dialog.showOpenDialog({
      title: 'Choose backup location',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (selected.canceled || !selected.filePaths?.length) return { canceled: true };
    return { directory: await service.selectDirectory(selected.filePaths[0]) };
  });
  register('configure', preferences => service.configure(preferences));
  register('run', () => service.run(false));
  register('restore', async () => {
    const selected = await dialog.showOpenDialog({
      title: 'Verify project recovery backup',
      properties: ['openFile'],
      filters: [{ name: 'Project recovery backup', extensions: ['json'] }],
    });
    if (selected.canceled || !selected.filePaths?.length) return { canceled: true };
    const { value, preview } = await service.read(selected.filePaths[0]);
    const lines = preview.projects.map(
      project =>
        `${project.name}: ${project.referencedFiles} file references (${project.availability.available} available, ${project.availability.missing} missing, ${project.availability.unknown} unknown when backed up), ${project.chats} chats, ${project.memories} memory/knowledge records, ${project.analysisSummaries} analysis summaries`
    );
    const confirmed = await dialog.showMessageBox({
      type: 'question',
      title: 'Verified project recovery backup',
      message: `${preview.projects.length} project(s), created ${preview.createdAt}`,
      detail:
        lines.slice(0, 50).join('\n') +
        '\nSource file bytes are NOT included. References and analysis summaries are historical; relink files manually. Restored memory and knowledge require manual review before automatic use. Restore creates separate catalog copies, not replacements.',
      buttons: ['Cancel', 'Restore independent copies'],
      cancelId: 0,
      defaultId: 0,
    });
    if (confirmed.response !== 1) return { canceled: true, preview };
    const restored = await service.restore(value);
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('workspace-chat:projects-updated');
    }
    return { preview, restored };
  });
  const tick = () =>
    service.run(true).catch(error => console.warn('[BackupRecovery] Scheduled backup failed:', error.message));
  const timer = setInterval(tick, 60 * 60 * 1000);
  timer.unref();
  // Delay first check until startup catalog migration has settled.
  const startup = setTimeout(tick, 60 * 1000);
  startup.unref();
  app.once('before-quit', () => {
    clearInterval(timer);
    clearTimeout(startup);
  });
}
module.exports = { registerBackupRecovery };

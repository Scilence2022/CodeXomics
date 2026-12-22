'use strict';

const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { dialog } = require('electron');
const { switchChatSessionStorage } = require('./workspace-chat-session-migration');
const { runLongTermMemoryDatabase } = require('./long-term-memory-sqlite');
const { FILE_CAPABILITIES, rememberApprovedDialogPaths, assertAllowedFileAccess } = require('./security-utils');

function registerStorageMemoryIpcHandlers({ ipcMain, app }) {
  const userData = () => app.getPath('userData');

  ipcMain.handle('storage:chat-sessions:health', async () => {
    try {
      const health = await switchChatSessionStorage(userData(), 'health');
      return { success: true, ...health };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('storage:chat-sessions:switch', async (_event, action) => {
    try {
      if (!['enable', 'disable', 'resume'].includes(action)) {
        throw new Error('Unsupported chat session storage action');
      }
      const result = await switchChatSessionStorage(userData(), action);
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:health', async () => {
    try {
      const health = await runLongTermMemoryDatabase(userData(), { action: 'health' });
      return { success: true, ...health };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:list', async (_event, options = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'list',
        scope: options?.scope,
        projectId: options?.projectId,
        category: options?.category,
        limit: options?.limit,
      });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message, memories: [] };
    }
  });

  ipcMain.handle('memory:add', async (_event, entry = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'add',
        scope: entry?.scope,
        projectId: entry?.projectId,
        category: entry?.category,
        content: entry?.content,
        source: entry?.source || 'user',
        importance: entry?.importance,
      });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:update', async (_event, entry = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'update',
        id: entry?.id,
        content: entry?.content,
        category: entry?.category,
        importance: entry?.importance,
      });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:delete', async (_event, id) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), { action: 'delete', id });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:clear', async (_event, options = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'clear',
        scope: options?.scope,
        projectId: options?.projectId,
      });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:search', async (_event, options = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'search',
        query: options?.query || '',
        projectId: options?.projectId || null,
        scopeMode: options?.scopeMode || 'global_and_project',
        limit: options?.limit,
      });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message, memories: [] };
    }
  });

  ipcMain.handle('memory:recall', async (_event, options = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'recall',
        query: options?.query || '',
        projectId: options?.projectId || null,
        scopeMode: options?.scopeMode || 'global_and_project',
        maxItems: options?.maxItems,
        maxChars: options?.maxChars,
      });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message, memories: [], promptBlock: '' };
    }
  });

  ipcMain.handle('memory:export', async () => {
    try {
      const { memories } = await runLongTermMemoryDatabase(userData(), { action: 'list', limit: 200 });
      const picked = await dialog.showSaveDialog({
        title: 'Export Long-Term Memories',
        defaultPath: 'codexomics-long-term-memories.json',
        filters: [{ name: 'JSON Files', extensions: ['json'] }],
      });
      if (picked.canceled || !picked.filePath) return { success: true, canceled: true };
      rememberApprovedDialogPaths(picked, {
        source: 'long-term-memory-export',
        capabilities: [FILE_CAPABILITIES.READ, FILE_CAPABILITIES.WRITE],
        operation: 'memory:export',
      });
      const safePath = assertAllowedFileAccess(app, picked.filePath, {
        operation: 'export long-term memories',
        resolvePhysical: true,
      });
      const payload = JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), memories }, null, 2);
      const tmp = `${safePath}.${randomUUID()}.tmp`;
      await fs.writeFile(tmp, payload, 'utf8');
      await fs.rename(tmp, safePath);
      return { success: true, canceled: false, exported: memories.length };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:import', async () => {
    try {
      const picked = await dialog.showOpenDialog({
        title: 'Import Long-Term Memories',
        properties: ['openFile'],
        filters: [{ name: 'JSON Files', extensions: ['json'] }],
      });
      if (picked.canceled || !picked.filePaths?.length) return { success: true, canceled: true };
      rememberApprovedDialogPaths(picked, {
        source: 'long-term-memory-import',
        capabilities: [FILE_CAPABILITIES.READ],
        operation: 'memory:import',
      });
      const safePath = assertAllowedFileAccess(app, picked.filePaths[0], {
        operation: 'import long-term memories',
        capability: FILE_CAPABILITIES.READ,
        mustExist: true,
        resolvePhysical: true,
      });
      const parsed = JSON.parse(await fs.readFile(safePath, 'utf8'));
      const entries = Array.isArray(parsed?.memories) ? parsed.memories : Array.isArray(parsed) ? parsed : null;
      if (!entries) throw new Error('Invalid memory export file');
      let imported = 0;
      let deduplicated = 0;
      for (const item of entries.slice(0, 500)) {
        if (!item || typeof item.content !== 'string' || !item.content.trim()) continue;
        const res = await runLongTermMemoryDatabase(userData(), {
          action: 'add',
          scope: item.scope === 'project' && item.projectId ? 'project' : 'global',
          projectId: item.scope === 'project' ? item.projectId : null,
          category: item.category || 'general',
          content: item.content,
          source: item.source || 'import',
          importance: item.importance,
        });
        if (res.deduplicated) deduplicated += 1;
        else imported += 1;
      }
      return { success: true, canceled: false, imported, deduplicated };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
}

module.exports = { registerStorageMemoryIpcHandlers };

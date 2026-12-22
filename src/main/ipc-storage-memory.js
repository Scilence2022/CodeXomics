'use strict';

const { switchChatSessionStorage } = require('./workspace-chat-session-migration');
const { runLongTermMemoryDatabase } = require('./long-term-memory-sqlite');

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
}

module.exports = { registerStorageMemoryIpcHandlers };

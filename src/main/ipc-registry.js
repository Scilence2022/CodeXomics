// @ts-check
const fs = require('fs');
const path = require('path');

function registerRegistryIpcHandlers({
  ipcMain,
  toolRegistryService,
  broadcastToolRegistryUpdated,
  skillRegistryService,
  broadcastSkillRegistryUpdated,
  protocolRegistryService,
  loadProtocolSettings,
  broadcastProtocolRegistryUpdated,
  dialog,
  shell,
}) {
  // Genome-window tool calls from the MCP server and the CLI go through the
  // ToolGateway (src/main/tool-gateway.js) on the mcp-tool-call channel.

  ipcMain.handle('tool-registry:get-snapshot', async () => {
    return await toolRegistryService.getSnapshot();
  });

  ipcMain.handle('tool-registry:get-metadata', async () => {
    return await toolRegistryService.getMetadata();
  });

  ipcMain.handle('tool-registry:get-tool', async (event, toolName) => {
    return await toolRegistryService.getTool(toolName);
  });

  ipcMain.handle('tool-registry:reload', async () => {
    const snapshot = await toolRegistryService.reload();
    broadcastToolRegistryUpdated(snapshot);
    return snapshot;
  });

  ipcMain.handle('skill-registry:get-snapshot', async () => {
    return await skillRegistryService.getSnapshot();
  });

  ipcMain.handle('skill-registry:get-metadata', async () => {
    return await skillRegistryService.getMetadata();
  });

  ipcMain.handle('skill-registry:get-skill', async (event, skillId, experimentId) => {
    return await skillRegistryService.getSkill(skillId, experimentId);
  });

  ipcMain.handle('skill-registry:get-resource', async (event, skillId, resourcePath) => {
    return await skillRegistryService.getSkillResource(skillId, resourcePath);
  });

  ipcMain.handle('skill-registry:get-raw', async (_event, skillId) => {
    return await skillRegistryService.getSkillRaw(skillId);
  });

  ipcMain.handle('skill-registry:list-templates', async () => {
    return await skillRegistryService.listTemplates();
  });

  ipcMain.handle('skill-registry:validate-draft', async (_event, draft) => {
    return await skillRegistryService.validateSkillDraft(draft);
  });

  ipcMain.handle('skill-registry:save', async (_event, options) => {
    const res = await skillRegistryService.saveUserSkill(options);
    if (res?.success && res.snapshot && typeof broadcastSkillRegistryUpdated === 'function') {
      broadcastSkillRegistryUpdated(res.snapshot);
    }
    return res;
  });

  ipcMain.handle('skill-registry:fork', async (_event, sourceId, options) => {
    const res = await skillRegistryService.forkSkill(sourceId, options);
    if (res?.success && res.snapshot && typeof broadcastSkillRegistryUpdated === 'function') {
      broadcastSkillRegistryUpdated(res.snapshot);
    }
    return res;
  });

  ipcMain.handle('skill-registry:delete', async (_event, skillId) => {
    const res = await skillRegistryService.deleteUserSkill(skillId);
    if (res?.success && res.snapshot && typeof broadcastSkillRegistryUpdated === 'function') {
      broadcastSkillRegistryUpdated(res.snapshot);
    }
    return res;
  });

  ipcMain.handle('skill-registry:import', async (_event, options = {}) => {
    try {
      let content = options?.content || null;
      let fileName = options?.fileName || '';
      const format = options?.format === 'anthropic' ? 'anthropic' : 'native';
      if (!content && dialog?.showOpenDialog) {
        const picked = await dialog.showOpenDialog({
          title: 'Import Agent Skill (Markdown)',
          filters: [
            { name: 'Markdown Skill Files', extensions: ['md', 'markdown'] },
            { name: 'All Files', extensions: ['*'] },
          ],
          properties: ['openFile'],
        });
        if (picked.canceled || !picked.filePaths?.length) {
          return { success: true, canceled: true };
        }
        const filePath = picked.filePaths[0];
        fileName = require('path').basename(filePath);
        content = await fs.promises.readFile(filePath, 'utf8');
      }
      const res = await skillRegistryService.importSkillFromText({
        content,
        fileName,
        format,
        overwrite: Boolean(options?.overwrite),
      });
      if (res?.success && res.snapshot && typeof broadcastSkillRegistryUpdated === 'function') {
        broadcastSkillRegistryUpdated(res.snapshot);
      }
      return res;
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('skill-registry:export', async (_event, options = {}) => {
    try {
      const skillId = options?.skillId;
      const exported = await skillRegistryService.exportSkillToText(skillId);
      if (!exported.success) return exported;
      if (options?.saveDialog !== false && dialog?.showSaveDialog) {
        const picked = await dialog.showSaveDialog({
          title: 'Export Agent Skill',
          defaultPath: exported.fileName,
          filters: [{ name: 'Markdown', extensions: ['md'] }],
        });
        if (picked.canceled || !picked.filePath) {
          return { success: true, canceled: true };
        }
        await fs.promises.writeFile(picked.filePath, exported.content, 'utf8');
        return { success: true, skillId: exported.skillId, filePath: picked.filePath };
      }
      return exported;
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('skill-registry:open-manager', async (_event, options = {}) => {
    try {
      const wm = require('./window-management');
      if (typeof wm?.createSkillsManagerWindow === 'function') {
        const res = wm.createSkillsManagerWindow(options);
        return { success: Boolean(res?.success), reused: Boolean(res?.reused), error: res?.error };
      }
      return { success: false, error: 'Skills Manager window factory unavailable' };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('skill-registry:reload', async () => {
    const snapshot = await skillRegistryService.reload();
    broadcastSkillRegistryUpdated(snapshot);
    return snapshot;
  });

  /**
   * Reveal the user skills directory. The absolute path stays in the main process;
   * the renderer only asks for it to be opened.
   */
  ipcMain.handle('skill-registry:open-user-folder', async () => {
    const userRoot = skillRegistryService.userSkillsRoot;
    if (!userRoot) {
      return { success: false, error: 'User skills directory is not configured' };
    }

    try {
      await fs.promises.mkdir(userRoot, { recursive: true });
      const openError = await shell.openPath(userRoot);
      if (openError) {
        return { success: false, error: openError };
      }
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // --- Protocol Registry IPC handlers ---
  if (protocolRegistryService) {
    ipcMain.handle('protocol-registry:ai-extract', async (event, input) => {
      const { isMainFrameAtFile } = require('./security-utils');
      if (!isMainFrameAtFile(event, path.join(__dirname, '..', 'protocol-manager.html'))) {
        throw new Error('Untrusted Protocol Manager sender');
      }
      const { config, diagnostics = [] } = await loadProtocolSettings(event.sender);
      if (diagnostics.some(({ section }) => section === 'llm' || section === 'chatboxSettings')) {
        throw new Error('Could not load ChatBox model settings. Check Settings and try again.');
      }
      const { extractWithChatBoxModel } = require('./protocol-chat-model');
      try {
        return await extractWithChatBoxModel(config, input);
      } catch (error) {
        // Provider error bodies can echo credentials or request content.
        if (error.isTimeout) throw new Error('ChatBox model request timed out.');
        const status = Number.isInteger(error.status) ? ` (HTTP ${error.status})` : '';
        throw new Error(`ChatBox model request failed${status}. Check the selected model and provider settings.`);
      }
    });

    ipcMain.handle('protocol-registry:get-snapshot', async () => {
      return await protocolRegistryService.getSnapshot();
    });

    ipcMain.handle('protocol-registry:get', async (_event, protocolId) => {
      return await protocolRegistryService.getProtocol(protocolId);
    });

    ipcMain.handle('protocol-registry:save', async (_event, rawProtocol, options) => {
      const res = await protocolRegistryService.saveUserProtocol(rawProtocol, options);
      if (res?.success && res.snapshot && typeof broadcastProtocolRegistryUpdated === 'function') {
        broadcastProtocolRegistryUpdated(res.snapshot);
      }
      return res;
    });

    ipcMain.handle('protocol-registry:save-batch', async (_event, protocols, options) => {
      const res = await protocolRegistryService.saveUserProtocolsBatch(protocols, options);
      if (res?.snapshot && typeof broadcastProtocolRegistryUpdated === 'function') {
        broadcastProtocolRegistryUpdated(res.snapshot);
      }
      return res;
    });

    ipcMain.handle('protocol-registry:pick-pdf-files', async (_event, options = {}) => {
      try {
        let filePaths = Array.isArray(options?.filePaths) ? options.filePaths : null;
        if (!filePaths && dialog?.showOpenDialog) {
          const picked = await dialog.showOpenDialog({
            title: 'Import Protocol PDFs',
            filters: [
              { name: 'PDF Protocol Manuals', extensions: ['pdf'] },
              { name: 'All Files', extensions: ['*'] },
            ],
            properties: ['openFile', 'multiSelections'],
          });
          if (picked.canceled || !picked.filePaths?.length) {
            return { success: true, canceled: true, items: [] };
          }
          filePaths = picked.filePaths;
        }
        if (!filePaths || !filePaths.length) {
          return { success: true, canceled: true, items: [] };
        }

        const files = [];
        const readErrors = [];
        for (const fp of filePaths.slice(0, 20)) {
          const fileName = path.basename(String(fp));
          try {
            const buffer = await fs.promises.readFile(fp);
            files.push({ fileName, buffer });
          } catch (readErr) {
            readErrors.push({
              success: false,
              fileName,
              error: `Failed to read PDF file: ${readErr.message}`,
              errors: [`Failed to read PDF file: ${readErr.message}`],
            });
          }
        }

        const batch = files.length
          ? await protocolRegistryService.parseProtocolPdfBatch(files)
          : { success: false, totalCount: 0, parsedCount: 0, errorCount: 0, items: [] };

        const allItems = [...batch.items, ...readErrors];
        return {
          success: batch.parsedCount > 0,
          canceled: false,
          truncated: Boolean(batch.truncated || filePaths.length > 20),
          totalCount: allItems.length,
          parsedCount: batch.parsedCount,
          errorCount: batch.errorCount + readErrors.length,
          items: allItems,
        };
      } catch (error) {
        return { success: false, error: error.message, items: [] };
      }
    });

    ipcMain.handle('protocol-registry:parse-pdf-buffers', async (_event, rawFiles = []) => {
      try {
        if (!Array.isArray(rawFiles) || rawFiles.length === 0) {
          return { success: false, error: 'No PDF files provided.', items: [] };
        }
        const files = rawFiles.slice(0, 20).map(item => ({
          fileName: String(item?.fileName || 'protocol.pdf'),
          buffer:
            item?.data instanceof Uint8Array
              ? Buffer.from(item.data.buffer, item.data.byteOffset, item.data.byteLength)
              : item?.data instanceof ArrayBuffer
                ? Buffer.from(item.data)
                : Buffer.isBuffer(item?.data)
                  ? item.data
                  : null,
        }));
        return await protocolRegistryService.parseProtocolPdfBatch(files);
      } catch (error) {
        return { success: false, error: error.message, items: [] };
      }
    });

    ipcMain.handle('protocol-registry:fork', async (_event, sourceId, overrides) => {
      const res = await protocolRegistryService.forkProtocol(sourceId, overrides);
      if (res?.success && res.snapshot && typeof broadcastProtocolRegistryUpdated === 'function') {
        broadcastProtocolRegistryUpdated(res.snapshot);
      }
      return res;
    });

    ipcMain.handle('protocol-registry:delete', async (_event, protocolId) => {
      const res = await protocolRegistryService.deleteUserProtocol(protocolId);
      if (res?.success && res.snapshot && typeof broadcastProtocolRegistryUpdated === 'function') {
        broadcastProtocolRegistryUpdated(res.snapshot);
      }
      return res;
    });

    ipcMain.handle('protocol-registry:reload', async () => {
      const snapshot = await protocolRegistryService.reload();
      if (typeof broadcastProtocolRegistryUpdated === 'function') {
        broadcastProtocolRegistryUpdated(snapshot);
      }
      return snapshot;
    });

    ipcMain.handle('protocol-registry:import', async (_event, options = {}) => {
      try {
        let content = options?.content || null;
        let format = options?.format || 'yaml';
        if (!content && dialog?.showOpenDialog) {
          const picked = await dialog.showOpenDialog({
            title: 'Import Protocol Definitions (YAML / JSON)',
            filters: [
              { name: 'Protocol Files', extensions: ['yaml', 'yml', 'json'] },
              { name: 'All Files', extensions: ['*'] },
            ],
            properties: ['openFile'],
          });
          if (picked.canceled || !picked.filePaths?.length) {
            return { success: true, canceled: true, importedCount: 0 };
          }
          const filePath = picked.filePaths[0];
          format = /\.json$/i.test(filePath) ? 'json' : 'yaml';
          content = await fs.promises.readFile(filePath, 'utf8');
        }
        const res = await protocolRegistryService.importProtocolsFromText(content, format);
        if (res?.snapshot && typeof broadcastProtocolRegistryUpdated === 'function') {
          broadcastProtocolRegistryUpdated(res.snapshot);
        }
        return res;
      } catch (error) {
        return { success: false, error: error.message };
      }
    });

    ipcMain.handle('protocol-registry:export', async (_event, options = {}) => {
      try {
        const format = options?.format === 'json' ? 'json' : 'yaml';
        const protocolIds = Array.isArray(options?.protocolIds) ? options.protocolIds : null;
        const exported = await protocolRegistryService.exportProtocolsToText(protocolIds, format);
        if (!exported.success) return exported;
        if (options?.saveDialog !== false && dialog?.showSaveDialog) {
          const ext = format === 'json' ? 'json' : 'yaml';
          const defaultName =
            protocolIds && protocolIds.length === 1 ? `${protocolIds[0]}.${ext}` : `codexomics-protocols.${ext}`;
          const picked = await dialog.showSaveDialog({
            title: 'Export Protocols',
            defaultPath: defaultName,
            filters: [{ name: format.toUpperCase(), extensions: [ext] }],
          });
          if (picked.canceled || !picked.filePath) {
            return { success: true, canceled: true, count: 0 };
          }
          await fs.promises.writeFile(picked.filePath, exported.content, 'utf8');
          return { success: true, count: exported.count, filePath: picked.filePath, format };
        }
        return exported;
      } catch (error) {
        return { success: false, error: error.message };
      }
    });

    ipcMain.handle('protocol-registry:open-user-folder', async () => {
      const userRoot = protocolRegistryService.userRoot;
      if (!userRoot) {
        return { success: false, error: 'User protocols directory is not configured' };
      }
      try {
        await fs.promises.mkdir(userRoot, { recursive: true });
        const openError = await shell.openPath(userRoot);
        if (openError) return { success: false, error: openError };
        return { success: true };
      } catch (error) {
        return { success: false, error: error.message };
      }
    });

    ipcMain.handle('protocol-registry:open-manager', async (_event, options = {}) => {
      try {
        const wm = require('./window-management');
        if (typeof wm?.createProtocolManagerWindow === 'function') {
          const res = wm.createProtocolManagerWindow(options);
          return { success: Boolean(res?.success), reused: Boolean(res?.reused), error: res?.error };
        }
        return { success: false, error: 'Protocol Manager window factory unavailable' };
      } catch (error) {
        return { success: false, error: error.message };
      }
    });
  }
}

module.exports = { registerRegistryIpcHandlers };

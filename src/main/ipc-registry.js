// @ts-check
const fs = require('fs');

function registerRegistryIpcHandlers({
  ipcMain,
  toolRegistryService,
  broadcastToolRegistryUpdated,
  skillRegistryService,
  broadcastSkillRegistryUpdated,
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

  ipcMain.handle('skill-registry:get-skill', async (event, skillId) => {
    return await skillRegistryService.getSkill(skillId);
  });

  ipcMain.handle('skill-registry:get-resource', async (event, skillId, resourcePath) => {
    return await skillRegistryService.getSkillResource(skillId, resourcePath);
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
}

module.exports = { registerRegistryIpcHandlers };

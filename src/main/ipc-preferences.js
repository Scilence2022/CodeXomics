// @ts-check
const ThemeManager = require('../renderer/modules/ThemeManager');
const path = require('path');
const fs = require('fs');
const { isMainFrameAtFile } = require('./security-utils');

function registerPreferencesIpcHandlers({
  ipcMain,
  deps,
  readLocaleNamespace,
  sanitizeLocaleCode,
  getLocalesRoot,
  LOCALE_CODE_PATTERN,
  genomePage,
  getConfigStore,
  windowRegistry,
}) {
  ipcMain.handle('get-locale-data', async (event, language, namespace) => {
    try {
      return {
        success: true,
        ...readLocaleNamespace(language, namespace),
      };
    } catch (error) {
      return { success: false, error: error.message, language: sanitizeLocaleCode(language), namespace, data: {} };
    }
  });

  ipcMain.handle('get-locale-languages', async () => {
    try {
      const localeRoot = getLocalesRoot();
      const languages = fs
        .readdirSync(localeRoot, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && LOCALE_CODE_PATTERN.test(entry.name))
        .map(entry => entry.name);
      return { success: true, languages };
    } catch (error) {
      return { success: false, error: error.message, languages: ['en'] };
    }
  });

  const workspacePage = path.join(__dirname, '..', 'renderer', 'workspace-host.html');
  const workspaceChatPage = path.join(__dirname, '..', 'renderer', 'workspace-chat.html');

  // Language changes update just app.language, independently of each window's config snapshot.
  deps.i18n?.setupIPC({
    onLanguageChange: deps.onLanguageChange,
    persistLanguage(event, language) {
      if (!isMainFrameAtFile(event, genomePage)) throw new Error('Untrusted language settings IPC sender');
      return getConfigStore().persistLanguage(language);
    },
  });

  ipcMain.handle('get-sanitizer-config', async () => ({
    success: true,
    allowDataAttributes: true,
    allowAriaAttributes: true,
  }));

  ipcMain.handle('config:load', async event => {
    const isGenome = isMainFrameAtFile(event, genomePage);
    const isWorkspaceChat = isMainFrameAtFile(event, workspaceChatPage);
    const isWorkspaceHost = isMainFrameAtFile(event, workspacePage);
    if (!isGenome && !isWorkspaceChat && !isWorkspaceHost) {
      return { success: false, error: 'Untrusted configuration IPC sender', config: {} };
    }
    try {
      const store = getConfigStore();
      if (isWorkspaceHost) {
        return { success: true, config: { generalSettings: ThemeManager.normalize(store.readGeneralSettings()) } };
      }
      return { success: true, ...(await store.load(windowRegistry, event.sender)) };
    } catch (error) {
      return { success: false, error: error.message, config: {} };
    }
  });

  ipcMain.handle('config:recent-genomes', async (event, filePath) => {
    if (!isMainFrameAtFile(event, genomePage)) return { success: false, error: 'Untrusted configuration IPC sender' };
    try {
      const recent = await getConfigStore().updateRecentGenomes(filePath);
      for (const { window } of windowRegistry.values()) {
        if (!window || window.isDestroyed()) continue;
        try {
          window.webContents.send('recent-genomes-changed', recent);
        } catch (error) {
          console.warn('Could not refresh recent genomes in a closing tab:', error.message);
        }
      }
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('config:save', async (event, config = {}) => {
    if (!isMainFrameAtFile(event, genomePage) && !isMainFrameAtFile(event, workspaceChatPage)) {
      return { success: false, error: 'Untrusted configuration IPC sender' };
    }

    try {
      const result = { success: true, ...(await getConfigStore().save(windowRegistry, event.sender, config, deps.i18n)) };
      const changes = config.editedFields;
      if (result.success && changes && (changes.ui || changes.generalSettings || changes.preferences || changes.marketplace)) {
        const hosts = require('./workspace-host-manager');
        const settings = hosts.settingsForSender(event.sender);
        const sidebar = changes.ui?.sidebarPanels;
        const marketplace = changes.marketplace;
        if (settings || sidebar || marketplace) {
          for (const workspace of hosts.workspaces.values()) {
            const targets = settings ? workspace.viewIds.map(id => hosts.getViewHandle(id)) :
              [...workspace.documents.values()].filter(doc => doc.kind === 'settings');
            const payload = {
              ui: changes.ui,
              generalSettings: changes.generalSettings,
              preferences: changes.preferences,
              marketplace: changes.marketplace,
            };
            for (const target of targets) {
              if (target && !target.isDestroyed()) {
                target.webContents.send('settings-document:event', 'preferences', payload);
              }
            }
          }
        }
      }
      return result;
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
}

module.exports = { registerPreferencesIpcHandlers };

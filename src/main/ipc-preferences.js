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

  ipcMain.handle('config:save', async (event, config = {}) => {
    if (!isMainFrameAtFile(event, genomePage) && !isMainFrameAtFile(event, workspaceChatPage)) {
      return { success: false, error: 'Untrusted configuration IPC sender' };
    }

    try {
      return { success: true, ...(await getConfigStore().save(windowRegistry, event.sender, config, deps.i18n)) };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
}

module.exports = { registerPreferencesIpcHandlers };

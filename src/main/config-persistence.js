'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { prepareConfigForStorage, decryptSecretsInPlace } = require('./secret-store');
const workspaceHostManager = require('./workspace-host-manager');
const { getGenomeFileFormat } = require('../shared/genome-file-formats');

// Match the renderer fallback's stable launch slot. Keep the first window's
// legacy file, and never use a renderer-provided path or timestamp.
function chatStorageForSender(directory, registry, sender) {
  for (const [id, entry] of registry) {
    if (entry.window?.webContents !== sender) continue;
    const slot = /^win_(\d+)_\d+$/.exec(id)?.[1];
    if (slot) {
      const suffix = slot === '1' ? '' : '-' + slot;
      const history = path.join(directory, 'chat-history' + suffix + '.json');
      if (!workspaceHostManager.getWorkspaceForWindowId?.(id)) return { file: history };
      return { file: path.join(directory, 'viewer-chat-settings' + suffix + '.json'), legacy: history };
    }
  }
  const workspace = workspaceHostManager.getWorkspaceForChatWebContents?.(sender);
  if (workspace) {
    // Workspace chats follow the same per-launch slot scheme as genome windows
    // so a second host window never shares (or overwrites) the first one's log.
    const slot = /^workspace_host_(\d+)_\d+$/.exec(workspace.workspaceId)?.[1];
    const suffix = slot && slot !== '1' ? '-' + slot : '';
    return { file: path.join(directory, 'workspace-chat-history' + suffix + '.json') };
  }
  // Settings shares preferences only. It must never read or checkpoint a transcript.
  if (workspaceHostManager.settingsForSender?.(sender)) return { file: null };
  throw new Error('Cannot resolve chat storage for this genome window');
}

function chatFileForSender(directory, registry, sender) {
  return chatStorageForSender(directory, registry, sender).file;
}

// Embedded viewers only remember the workspace controls. Never write an
// empty tab transcript over the history saved by older releases.
function viewerPreferences(chat = {}) {
  const prefs = {};
  if (typeof chat?.visible === 'boolean') prefs.visible = chat.visible;
  if (Number.isFinite(chat?.dockWidth)) prefs.dockWidth = chat.dockWidth;
  if (['left', 'right'].includes(chat?.dockSide)) prefs.dockSide = chat.dockSide;
  return prefs;
}

// Apply only fields edited since this renderer loaded or last saved. Values in
// both arguments already have their on-disk credential representation.
function mergeEditedFields(stored, incoming, changes) {
  if (changes === true || stored === undefined) return incoming;
  if (!changes) return stored;
  const merged = { ...stored };
  for (const [key, change] of Object.entries(changes)) {
    if (!Object.hasOwn(incoming, key)) {
      delete merged[key];
      continue;
    }
    const before = Object.hasOwn(merged, key) ? merged[key] : undefined;
    Object.defineProperty(merged, key, {
      value: mergeEditedFields(before, incoming[key], change),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return merged;
}

const CONFIG_FILES = Object.freeze({
  main: 'config.json',
  llm: 'llm-config.json',
  ui: 'ui-preferences.json',
  chat: 'chat-history.json',
  app: 'app-settings.json',
  generalSettings: 'general-settings.json',
  chatboxSettings: 'chatbox-settings.json',
  evolution: 'conversation-evolution-data.json',
  blast: 'blast-databases.json',
  marketplace: 'marketplace-settings.json',
  // Every other preference section (search, tracks, agents, MCP servers, ...);
  // see ConfigManager.PREFERENCE_SECTIONS.
  preferences: 'preferences.json',
});

function readConfigFileIfPresent(filePath) {
  // Startup-only reads can fall back to defaults. Writes use strict readSection.
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

// A profile spans multiple renderer windows and ConfigStore instances.
// Queue the complete read/merge/replace operation, including language/theme.
const { WorkerClient } = require('./sqlite-worker-pool');
const files = new WorkerClient(path.join(__dirname, 'config-file-worker.js'), { label: 'Configuration' });
const queues = new Map();
function serialize(directory, operation) {
  const previous = queues.get(directory) || Promise.resolve();
  const result = previous.catch(() => {}).then(operation);
  queues.set(directory, result);
  return result.finally(() => {
    if (queues.get(directory) === result) queues.delete(directory);
  });
}

function readSection(filePath) {
  return files.run({ filePath, action: 'read' });
}
function writeSection(filePath, data) {
  return files.run({ filePath, action: 'write', data });
}

// Resolve shared files from the application profile and the history file
// from the registered sender on each call. Never cache another window's paths.
class ConfigStore {
  constructor(userData) {
    this.dir = path.join(userData, 'config');
    this.paths = Object.fromEntries(
      Object.entries(CONFIG_FILES).map(([section, filename]) => [section, path.join(this.dir, filename)])
    );
  }

  readInterfaceLanguage() {
    const appSettings = readConfigFileIfPresent(this.paths.app);
    if (appSettings?.language) return appSettings.language;
    const legacy = readConfigFileIfPresent(this.paths.main);
    return legacy?.app?.language || legacy?.general?.language;
  }

  readGeneralSettings() {
    return (
      readConfigFileIfPresent(this.paths.generalSettings) ??
      readConfigFileIfPresent(this.paths.main)?.generalSettings ??
      {}
    );
  }

  persistAppearance(appearance) {
    return serialize(this.dir, async () => {
      const current =
        (await readSection(this.paths.generalSettings)) ?? (await readSection(this.paths.main))?.generalSettings;
      const next = { ...current, ...appearance, themeMode: 'light' };
      if (!appearance?.customVariables) delete next.customVariables;
      await writeSection(this.paths.generalSettings, next);
    });
  }

  // Multiple tabs can finish opening files before the next settings autosave.
  // Merge with the latest profile inside the same queue as preference writes.
  updateRecentGenomes(filePath) {
    return serialize(this.dir, async () => {
      const current = (await readSection(this.paths.app)) ?? (await readSection(this.paths.main))?.app ?? {};
      const recent = Array.isArray(current.recentFiles) ? current.recentFiles : [];
      const limit = Number.isSafeInteger(current.maxRecentFiles) ? Math.max(0, current.maxRecentFiles) : 10;
      if (filePath !== null && (!getGenomeFileFormat(filePath) || !path.isAbsolute(filePath))) {
        throw new Error('Invalid recent genome path');
      }
      const recentFiles = filePath === null
        ? recent.filter(item => !getGenomeFileFormat(item))
        : [filePath, ...recent.filter(item => item !== filePath)].slice(0, limit);
      await writeSection(this.paths.app, { ...current, recentFiles });
      return recentFiles;
    });
  }

  persistLanguage(language) {
    return serialize(this.dir, async () => {
      const current = (await readSection(this.paths.app)) ?? (await readSection(this.paths.main))?.app;
      await writeSection(this.paths.app, { ...current, language });
    });
  }

  load(registry, sender) {
    const { file, legacy } = chatStorageForSender(this.dir, registry, sender);
    const paths = { ...this.paths, chat: file };
    if (file === null) delete paths.chat;
    return serialize(this.dir, () => this.loadSections(paths, legacy));
  }

  // Model selection is profile-wide. Older profiles may still store it in config.json.
  loadModelSettings() {
    const { main, llm, chatboxSettings } = this.paths;
    return serialize(this.dir, () => this.loadSections({ main, llm, chatboxSettings }));
  }

  async loadSections(paths, legacy) {
    const config = {};
    const diagnostics = [];
    for (const [section, filePath] of Object.entries(paths)) {
      try {
        const data = await readSection(filePath);
        if (data !== null) {
          let unavailable = false;
          config[section] = decryptSecretsInPlace(data, undefined, () => {
            unavailable = true;
          });
          if (unavailable) diagnostics.push({ section, reason: 'credentials_unavailable' });
        } else if (section === 'chat' && legacy) {
          config.chat = viewerPreferences(
            (await readSection(legacy)) ?? (legacy === this.paths.chat && config.main?.chat)
          );
        }
      } catch (error) {
        diagnostics.push({
          section,
          reason: error.message === 'Invalid configuration JSON' ? 'invalid' : 'unreadable',
        });
      }
    }
    if (paths.chat !== this.paths.chat && config.main) delete config.main.chat;
    return { config, diagnostics, configPath: { dir: this.dir, ...paths } };
  }

  save(registry, sender, config, i18n) {
    const storage = chatStorageForSender(this.dir, registry, sender);
    return serialize(this.dir, () => this.saveSections(storage, config, i18n));
  }

  async saveSections({ file, legacy }, config, i18n) {
    const paths = { ...this.paths, chat: file };
    if (file === null) delete paths.chat;
    const failedSections = [];
    const savedSections = [];
    let legacyConfig;
    try {
      legacyConfig = await readSection(paths.main);
    } catch {
      failedSections.push('main');
    }
    // A secondary window may be the first to migrate the old shared file.
    if (config.version && legacyConfig?.chat && !fs.existsSync(this.paths.chat)) {
      try {
        await writeSection(this.paths.chat, legacyConfig.chat);
      } catch {
        return { success: false, failedSections: ['chat'], savedSections, error: 'Could not migrate chat history' };
      }
    }
    let credentialsPersisted = true;
    for (const [section, filePath] of Object.entries(paths)) {
      if (section === 'main' || config[section] === undefined) continue;
      const changes = config.editedFields ? config.editedFields[section] : true;
      // Avoid parsing large, unchanged history files on unrelated saves.
      if (!changes && fs.existsSync(filePath)) continue;
      try {
        // A parse error keeps the original file intact, even on autosave.
        const stored = await readSection(filePath);
        if (section === 'chat' && legacy) {
          await writeSection(filePath, viewerPreferences(config.chat));
          savedSections.push(section);
          continue;
        }
        const previous = stored ?? (section === 'chat' ? undefined : legacyConfig?.[section]);
        // A save from another genome tab can carry an older language preference.
        const incoming =
          section === 'app' && i18n?.isReady()
            ? { ...config.app, language: previous?.language ?? i18n.getCurrentLanguage() }
            : config[section];
        const result = prepareConfigForStorage(incoming, previous);
        await writeSection(
          filePath,
          stored === null ? result.config : mergeEditedFields(stored, result.config, changes)
        );
        credentialsPersisted = credentialsPersisted && result.credentialsPersisted;
        savedSections.push(section);
      } catch {
        failedSections.push(section);
      }
    }

    // A chat-only checkpoint must leave a legacy monolithic config intact
    // until the next full save has migrated its other sections.
    if (config.version && !failedSections.length) {
      try {
        await writeSection(paths.main, { version: config.version, lastModified: new Date().toISOString() });
      } catch {
        failedSections.push('main');
      }
    }

    if (failedSections.length) {
      return {
        success: false,
        error: 'Could not save configuration sections: ' + failedSections.join(', '),
        failedSections,
        savedSections,
      };
    }
    return { credentialsPersisted, configPath: { dir: this.dir, ...paths } };
  }
}

// After all windows have closed, no new renderer writes can be submitted.
// The last queued operation in each directory includes its predecessors.
function pendingConfigOperations() {
  return queues.size ? Promise.allSettled([...queues.values()]) : null;
}

module.exports = { ConfigStore, chatFileForSender, mergeEditedFields, pendingConfigOperations };

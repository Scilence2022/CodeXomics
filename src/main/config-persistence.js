'use strict';

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { prepareConfigForStorage, decryptSecretsInPlace } = require('./secret-store');
const workspaceHostManager = require('./workspace-host-manager');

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
  if (!fs.existsSync(filePath)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJsonFile(filePath, data) {
  const payload = JSON.stringify(data || {}, null, 2);
  const byteLength = Buffer.byteLength(payload, 'utf8');
  if (byteLength > 100 * 1024 * 1024) {
    throw new Error(
      `Configuration section is too large to persist safely: ${(byteLength / 1024 / 1024).toFixed(1)} MB`
    );
  }
  const temporaryPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporaryPath, payload, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporaryPath, filePath);
  } finally {
    fs.rmSync(temporaryPath, { force: true });
  }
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
    const current = this.readGeneralSettings();
    fs.mkdirSync(this.dir, { recursive: true });
    writeJsonFile(this.paths.generalSettings, { ...current, ...appearance, themeMode: 'light' });
  }

  persistLanguage(language) {
    const current = readConfigFileIfPresent(this.paths.app) ?? readConfigFileIfPresent(this.paths.main)?.app;
    fs.mkdirSync(this.dir, { recursive: true });
    writeJsonFile(this.paths.app, { ...current, language });
  }

  load(registry, sender) {
    const { file, legacy } = chatStorageForSender(this.dir, registry, sender);
    const paths = { ...this.paths, chat: file };
    const config = {};
    for (const [section, filePath] of Object.entries(paths)) {
      const data = readConfigFileIfPresent(filePath);
      if (data !== null) config[section] = decryptSecretsInPlace(data);
    }
    if (legacy && !config.chat) {
      // Import only layout preferences on the first load after upgrading.
      config.chat = viewerPreferences(
        readConfigFileIfPresent(legacy) ?? (legacy === this.paths.chat && config.main?.chat)
      );
    }
    if (paths.chat !== this.paths.chat && config.main) delete config.main.chat;
    return { config, configPath: { dir: this.dir, ...paths } };
  }

  save(registry, sender, config, i18n) {
    const { file, legacy } = chatStorageForSender(this.dir, registry, sender);
    const paths = { ...this.paths, chat: file };
    fs.mkdirSync(this.dir, { recursive: true });
    const legacyConfig = readConfigFileIfPresent(paths.main);
    // A secondary window may be the first to migrate the old shared file.
    if (config.version && legacyConfig?.chat && !fs.existsSync(this.paths.chat)) {
      writeJsonFile(this.paths.chat, legacyConfig.chat);
    }
    let credentialsPersisted = true;
    for (const [section, filePath] of Object.entries(paths)) {
      if (section === 'main' || config[section] === undefined) continue;
      const changes = config.editedFields ? config.editedFields[section] : true;
      // Avoid parsing large, unchanged history files on unrelated saves.
      if (!changes && fs.existsSync(filePath)) continue;
      if (section === 'chat' && legacy) {
        writeJsonFile(filePath, viewerPreferences(config.chat));
        continue;
      }
      const stored = readConfigFileIfPresent(filePath);
      const previous = stored ?? (section === 'chat' ? undefined : legacyConfig?.[section]);
      // A save from another genome tab can carry an older language preference.
      const incoming =
        section === 'app' && i18n?.isReady()
          ? { ...config.app, language: previous?.language ?? i18n.getCurrentLanguage() }
          : config[section];
      const result = prepareConfigForStorage(incoming, previous);
      writeJsonFile(filePath, stored === null ? result.config : mergeEditedFields(stored, result.config, changes));
      credentialsPersisted = credentialsPersisted && result.credentialsPersisted;
    }

    // A chat-only checkpoint must leave a legacy monolithic config intact
    // until the next full save has migrated its other sections.
    if (config.version) {
      writeJsonFile(paths.main, {
        version: config.version,
        lastModified: new Date().toISOString(),
      });
    }

    return { credentialsPersisted, configPath: { dir: this.dir, ...paths } };
  }
}

module.exports = { ConfigStore, chatFileForSender, mergeEditedFields };

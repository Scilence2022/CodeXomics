'use strict';

class PluginUiThemes {
  constructor(manager, options = {}) {
    this.manager = manager;
    this.themeManagerOverride = options.themeManager || null;
    this.themeManagerClassOverride = options.ThemeManagerClass || null;
    this.items = new Map();
    this.registeredIds = new Set();
    this.lastSignature = '';
    this.disposed = false;
    this.unsubscribe = manager?.on?.('installations-changed', () => this.refresh()) || null;
    this.refresh();
  }

  getThemeManagerClass() {
    if (this.themeManagerClassOverride) return this.themeManagerClassOverride;
    if (typeof window !== 'undefined' && window.ThemeManager) return window.ThemeManager;
    if (typeof module !== 'undefined' && module.exports) {
      try {
        return require('./ThemeManager');
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  getThemeManager() {
    if (this.themeManagerOverride) return this.themeManagerOverride;
    if (typeof window !== 'undefined' && window.themeManager) return window.themeManager;
    return this.manager?.app?.themeManager || null;
  }

  readManifestThemes(manifest) {
    const reader =
      typeof window !== 'undefined' && typeof window.readUiThemes === 'function'
        ? window.readUiThemes
        : typeof module !== 'undefined' && module.exports
          ? require('../../shared/plugin-ui-themes')
          : null;
    if (!reader) return [];
    return reader(manifest);
  }

  refresh() {
    if (this.disposed) return;
    const ThemeManagerClass = this.getThemeManagerClass();
    if (!ThemeManagerClass) return;

    const nextItems = new Map();
    for (const [id, receipt] of this.manager?.marketplace?.installedPlugins || []) {
      const plugin = this.manager.getPlugin(id);
      if (
        receipt.presetsDisabled ||
        receipt.verificationStatus !== 'verified' ||
        !plugin?.codeExecutionBlocked ||
        plugin.enabled === false ||
        plugin.version !== receipt.version ||
        plugin.execution !== 'data'
      ) {
        continue;
      }
      try {
        for (const theme of this.readManifestThemes(plugin)) {
          nextItems.set(theme.styleId, {
            ...theme,
            pluginId: id,
            pluginName: plugin.name || id,
            version: plugin.version,
            installedSha256: receipt.installedSha256 || '',
          });
        }
      } catch (error) {
        console.warn('Invalid UI theme plugin', id, error.message);
      }
    }

    for (const staleId of this.registeredIds) {
      if (!nextItems.has(staleId)) {
        ThemeManagerClass.unregisterPluginTheme(staleId);
      }
    }

    const nextRegistered = new Set();
    for (const [styleId, item] of nextItems) {
      try {
        ThemeManagerClass.registerPluginTheme(styleId, {
          pluginId: item.pluginId,
          themeId: item.id,
          pluginName: item.pluginName,
          name: item.name,
          description: item.description,
          icon: item.icon,
          variables: item.variables,
        });
        nextRegistered.add(styleId);
      } catch (error) {
        console.warn('Could not register plugin UI theme', styleId, error.message);
      }
    }

    const previousItems = this.items;
    this.items = nextItems;
    this.registeredIds = nextRegistered;

    const themeManager = this.getThemeManager();
    const activeStyle = themeManager?.getCurrentStyle?.();
    if (activeStyle && ThemeManagerClass.isValidPluginStyleId(activeStyle)) {
      if (!nextRegistered.has(activeStyle)) {
        Promise.resolve(themeManager.switchStyle(ThemeManagerClass.DEFAULT_STYLE)).catch(error => {
          console.warn('[PluginUiThemes] Failed to restore default theme after plugin removal:', error.message);
        });
      } else {
        const prevVars = JSON.stringify(previousItems.get(activeStyle)?.variables || null);
        const nextVars = JSON.stringify(nextItems.get(activeStyle)?.variables || null);
        if (prevVars !== nextVars) {
          Promise.resolve(themeManager.setAppearance({ uiStyle: activeStyle })).catch(error => {
            console.warn('[PluginUiThemes] Failed to refresh active plugin theme:', error.message);
          });
        }
      }
    }

    const signature = [...nextItems.values()]
      .map(item => `${item.styleId}@${item.version}:${item.installedSha256}`)
      .sort()
      .join('|');
    if (signature !== this.lastSignature) {
      this.lastSignature = signature;
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('uiThemesChanged', { detail: { themes: this.list() } }));
      }
    }
  }

  list() {
    return [...this.items.values()].map(({ styleId, id, pluginId, pluginName, name, description, icon, version }) => ({
      styleId,
      themeId: id,
      pluginId,
      pluginName,
      name,
      description,
      icon,
      version,
    }));
  }

  listForPlugin(pluginId) {
    return this.list().filter(item => item.pluginId === pluginId);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    const ThemeManagerClass = this.getThemeManagerClass();
    if (ThemeManagerClass) {
      for (const styleId of this.registeredIds) {
        ThemeManagerClass.unregisterPluginTheme(styleId);
      }
    }
    this.registeredIds.clear();
    this.items.clear();
  }
}

if (typeof window !== 'undefined') window.PluginUiThemes = PluginUiThemes;
if (typeof module !== 'undefined' && module.exports) module.exports = PluginUiThemes;

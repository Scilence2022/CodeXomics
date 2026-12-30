'use strict';

class PluginTrackPresets {
  constructor(manager) {
    this.manager = manager;
    this.browser = manager.app;
    this.selections = new WeakMap();
    this.viewProjects = new WeakMap();
    this.profileItems = new Map();
    this.projectEnvironments = new Map();
    this.allItems = new Map();
    this.activeProjectId = null;
    this.lastActiveSignature = '';
    this.disposed = false;
    this.unsubscribe = manager.on('installations-changed', () => this.refresh());
    const api = typeof window !== 'undefined' ? window.electronAPI : null;
    this.unsubscribeEnvironments = api?.pluginEnvironments?.subscribe?.(() => this.refreshEnvironments());
    this.unsubscribeActiveProject = api?.onActiveProjectChanged?.(info => {
      this.setActiveProject(info?.id || null);
    });
    this.refresh();
    if (api?.getCurrentProject) {
      Promise.resolve(api.getCurrentProject())
        .then(info => {
          if (!this.disposed && info?.id) this.setActiveProject(info.id);
        })
        .catch(() => {});
    }
    if (api?.pluginEnvironments?.snapshot) {
      this.ready = this.refreshEnvironments();
    } else {
      this.ready = Promise.resolve();
    }
  }

  readManifestPresets(manifest) {
    const reader =
      typeof window !== 'undefined' && typeof window.readTrackPresets === 'function'
        ? window.readTrackPresets
        : typeof module !== 'undefined' && module.exports
          ? require('../../shared/plugin-track-presets')
          : null;
    if (!reader) return [];
    return reader(manifest);
  }

  rebuildAllItems() {
    const combined = new Map();
    for (const [key, item] of this.profileItems) combined.set(key, item);
    for (const env of this.projectEnvironments.values()) {
      for (const [key, item] of env.items) combined.set(key, item);
    }
    this.allItems = combined;
  }

  syncActiveSignature() {
    const signature = [...this.items.keys()].join('|');
    if (signature === this.lastActiveSignature) return false;
    this.lastActiveSignature = signature;
    this.dialog?.close();
    this.browser.viewManager?.clearAllCache?.();
    this.redraw();
    return true;
  }

  refresh() {
    const items = new Map();
    for (const [id, receipt] of this.manager.marketplace?.installedPlugins || []) {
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
        for (const preset of this.readManifestPresets(plugin)) {
          const key = [id, receipt.installedSha256, preset.id].join('/');
          items.set(key, {
            ...preset,
            key,
            pluginId: id,
            version: plugin.version,
            projectId: null,
            label: plugin.name + ' · ' + preset.name,
          });
        }
      } catch (error) {
        console.warn('Invalid track preset', id, error.message);
      }
    }
    this.profileItems = items;
    this.rebuildAllItems();
    this.syncActiveSignature();
  }

  applyEnvironmentsSnapshot(snapshot) {
    const next = new Map();
    for (const [projectId, env] of Object.entries(snapshot?.projects || {})) {
      const envItems = new Map();
      const packages = [];
      for (const pkg of env?.packages || []) {
        if (!pkg || pkg.codeExecutionBlocked !== true) continue;
        packages.push(pkg);
        if (pkg.execution !== 'data' || !pkg.manifest) continue;
        try {
          for (const preset of this.readManifestPresets(pkg.manifest)) {
            const key = ['project', projectId, pkg.id, pkg.installedSha256, preset.id].join('/');
            envItems.set(key, {
              ...preset,
              key,
              pluginId: pkg.id,
              version: pkg.version,
              projectId,
              packageSha256: pkg.packageSha256,
              installedSha256: pkg.installedSha256,
              label: `${pkg.manifest.name || pkg.id} v${pkg.version} · ${preset.name}`,
            });
          }
        } catch (error) {
          console.warn('Invalid project track preset', projectId, pkg.id, error.message);
        }
      }
      if (packages.length) {
        next.set(projectId, { projectId, packages, items: envItems });
      }
    }
    this.projectEnvironments = next;
    this.rebuildAllItems();
    this.syncActiveSignature();
  }

  async refreshEnvironments() {
    const api = typeof window !== 'undefined' ? window.electronAPI : null;
    if (!api?.pluginEnvironments?.snapshot || this.disposed) return;
    try {
      const snapshot = await api.pluginEnvironments.snapshot();
      if (!this.disposed) this.applyEnvironmentsSnapshot(snapshot);
    } catch (error) {
      console.warn('Project plugin environment sync failed', error.message);
    }
  }

  setActiveProject(projectId) {
    const normalized = typeof projectId === 'string' && projectId ? projectId : null;
    if (this.activeProjectId === normalized) return;
    this.activeProjectId = normalized;
    this.syncActiveSignature();
  }

  setViewProject(projectId, view = this.view()) {
    if (!view || typeof view !== 'object') return;
    const normalized = typeof projectId === 'string' && projectId ? projectId : null;
    if (normalized) this.viewProjects.set(view, normalized);
    else this.viewProjects.delete(view);
    if (view === this.view()) this.syncActiveSignature();
  }

  getViewProject(view = this.view()) {
    if (view && typeof view === 'object' && this.viewProjects.has(view)) {
      return this.viewProjects.get(view);
    }
    return this.activeProjectId;
  }

  forProject(projectId) {
    const env = projectId ? this.projectEnvironments.get(projectId) : null;
    return env ? { projectId, packages: [...env.packages], items: new Map(env.items) } : null;
  }

  presetsForView(view = this.view()) {
    const projectId = this.getViewProject(view);
    const env = projectId ? this.projectEnvironments.get(projectId) : null;
    if (!env) return new Map(this.profileItems);
    const resolved = new Map();
    const overridden = new Set(env.packages.map(pkg => pkg.id));
    for (const [key, item] of env.items) {
      resolved.set(key, item);
    }
    for (const [key, item] of this.profileItems) {
      if (!overridden.has(item.pluginId)) resolved.set(key, item);
    }
    return resolved;
  }

  get items() {
    return this.presetsForView(this.view());
  }

  view() {
    const views = this.browser.viewManager;
    return views?.views?.get(views.activeViewId) || this.browser;
  }

  themeMode() {
    const root = typeof document !== 'undefined' ? document.documentElement?.dataset : null;
    return root?.uiStyle === 'midnight' || root?.theme === 'dark' ? 'dark' : 'light';
  }

  listForView(view = this.view()) {
    const selected = this.selections.get(view);
    return [...this.presetsForView(view).values()].map(item => ({
      key: item.key,
      pluginId: item.pluginId,
      presetId: item.id,
      name: item.name,
      label: item.label,
      version: item.version,
      projectId: item.projectId || null,
      active: selected === item.key,
    }));
  }

  activePreset(view = this.view()) {
    return this.listForView(view).find(item => item.active) || null;
  }

  applyPreset({ pluginId, presetId, restore = false } = {}, view = this.view()) {
    if (restore === true) {
      const previous = this.activePreset(view);
      this.selections.delete(view);
      this.browser.viewManager?.clearViewCache?.(this.browser.viewManager.activeViewId);
      this.redraw();
      return {
        success: true,
        applied: false,
        restored: true,
        previousPreset: previous ? { pluginId: previous.pluginId, presetId: previous.presetId, name: previous.name } : null,
        activePreset: null,
        plasmidViewActive: Boolean(this.browser.plasmidView?.active),
      };
    }

    const available = [...this.presetsForView(view).values()];
    const summary = available.map(item => ({
      pluginId: item.pluginId,
      presetId: item.id,
      name: item.name,
      version: item.version,
    }));
    if (!available.length) {
      return {
        success: false,
        error: 'No verified track preset plugins are available for this view.',
        availablePresets: [],
      };
    }

    const norm = value => (typeof value === 'string' ? value.trim().toLowerCase() : '');
    const reqPlugin = norm(pluginId);
    const reqPreset = norm(presetId);

    let candidates = reqPlugin ? available.filter(item => item.pluginId.toLowerCase() === reqPlugin) : available;
    if (reqPlugin && !candidates.length) {
      return {
        success: false,
        error: `No verified track presets found for plugin "${pluginId}".`,
        availablePresets: summary,
      };
    }

    if (reqPreset) {
      const exactId = candidates.filter(item => item.id.toLowerCase() === reqPreset);
      const exactName = exactId.length ? exactId : candidates.filter(item => item.name.toLowerCase() === reqPreset);
      const fuzzy = exactName.length
        ? exactName
        : candidates.filter(
            item =>
              item.id.toLowerCase().includes(reqPreset) ||
              item.name.toLowerCase().includes(reqPreset) ||
              item.label.toLowerCase().includes(reqPreset)
          );
      candidates = fuzzy;
    }

    if (!candidates.length) {
      return {
        success: false,
        error: `No matching track preset found${presetId ? ` for "${presetId}"` : ''}.`,
        availablePresets: summary,
      };
    }
    if (candidates.length > 1) {
      return {
        success: false,
        error: 'Multiple track presets match; specify both pluginId and presetId.',
        availablePresets: candidates.map(item => ({
          pluginId: item.pluginId,
          presetId: item.id,
          name: item.name,
          version: item.version,
        })),
      };
    }

    const chosen = candidates[0];
    this.selections.set(view, chosen.key);
    this.browser.viewManager?.clearViewCache?.(this.browser.viewManager.activeViewId);
    this.redraw();
    const mode = this.themeMode();
    return {
      success: true,
      applied: true,
      restored: false,
      pluginId: chosen.pluginId,
      presetId: chosen.id,
      presetName: chosen.name,
      version: chosen.version,
      projectId: chosen.projectId || null,
      mode,
      palette: chosen[mode],
      plasmidViewActive: Boolean(this.browser.plasmidView?.active),
    };
  }

  palette() {
    const view = this.view();
    const selected = this.selections.get(view);
    if (!selected) return undefined;
    const available = this.presetsForView(view);
    const item = available.get(selected) || this.allItems.get(selected);
    if (!item || !available.has(selected)) return undefined;
    return item[this.themeMode()];
  }

  redraw() {
    if (this.browser.isSettingsDocument) return;
    this.browser.plasmidView?.refreshPalette?.();
    if (this.browser.currentChromosome) {
      this.browser.trackRenderer?.refreshViewAfterSettingsChange(true);
    }
  }

  open() {
    if (this.dialog?.open) return;
    const view = this.view();
    const available = this.presetsForView(view);
    const dialog = document.createElement('dialog');
    this.dialog = dialog;
    dialog.className = 'plugin-preset-picker';
    const text = value => window.i18nManager?.copy?.(value) || value;
    const title = document.createElement('h3');
    title.textContent = text('Annotation colors for this view');
    dialog.setAttribute('aria-label', title.textContent);
    dialog.append(title);
    const add = (label, click) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.onclick = click;
      dialog.append(button);
      return button;
    };
    const apply = key => {
      dialog.close();
      if (this.view() !== view || (key && !this.presetsForView(view).has(key))) return;
      if (key) this.selections.set(view, key);
      else this.selections.delete(view);
      this.browser.viewManager?.clearViewCache?.(this.browser.viewManager.activeViewId);
      this.redraw();
    };
    for (const item of available.values()) {
      const button = add(item.label, () => apply(item.key));
      const types = new Set([...Object.keys(item.light.byType || {}), ...Object.keys(item.dark.byType || {})]);
      if (types.size) button.append(' (' + [...types].join(', ') + ')');
      button.setAttribute('aria-pressed', String(this.selections.get(view) === item.key));
      for (const mode of ['light', 'dark']) {
        const chip = document.createElement('span');
        chip.title = text(mode === 'light' ? 'Light' : 'Dark');
        chip.style.backgroundColor = item[mode].fill;
        chip.style.borderColor = item[mode].outline;
        button.append(chip);
      }
    }
    add(text('Restore original colors'), () => apply(null));
    add(text('Cancel'), () => dialog.close());
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }

  dispose() {
    this.disposed = true;
    this.unsubscribe?.();
    this.unsubscribeEnvironments?.();
    this.unsubscribeActiveProject?.();
    this.dialog?.close();
    this.profileItems.clear();
    this.projectEnvironments.clear();
    this.allItems.clear();
  }
}
if (typeof window !== 'undefined') window.PluginTrackPresets = PluginTrackPresets;
if (typeof module !== 'undefined' && module.exports) module.exports = PluginTrackPresets;

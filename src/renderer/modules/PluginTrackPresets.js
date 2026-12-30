'use strict';

class PluginTrackPresets {
  constructor(manager) {
    this.manager = manager;
    this.browser = manager.app;
    this.selections = new WeakMap();
    this.items = new Map();
    this.unsubscribe = manager.on('installations-changed', () => this.refresh());
    this.refresh();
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
        for (const preset of window.readTrackPresets(plugin)) {
          const key = [id, receipt.installedSha256, preset.id].join('/');
          items.set(key, { ...preset, key, label: plugin.name + ' · ' + preset.name });
        }
      } catch (error) {
        console.warn('Invalid track preset', id, error.message);
      }
    }
    if ([...items.keys()].join('|') === [...this.items.keys()].join('|')) return;
    this.items = items;
    this.dialog?.close();
    this.browser.viewManager?.clearAllCache?.();
    this.redraw();
  }

  view() {
    const views = this.browser.viewManager;
    return views?.views?.get(views.activeViewId) || this.browser;
  }

  palette() {
    const item = this.items.get(this.selections.get(this.view()));
    const root = document.documentElement.dataset;
    return item?.[root.uiStyle === 'midnight' || root.theme === 'dark' ? 'dark' : 'light'];
  }

  redraw() {
    if (this.browser.currentChromosome && !this.browser.isSettingsDocument) {
      this.browser.trackRenderer?.refreshViewAfterSettingsChange(true);
    }
  }

  open() {
    if (this.dialog?.open) return;
    const view = this.view();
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
      if (this.view() !== view || (key && !this.items.has(key))) return;
      if (key) this.selections.set(view, key);
      else this.selections.delete(view);
      this.browser.viewManager?.clearViewCache?.(this.browser.viewManager.activeViewId);
      this.redraw();
    };
    for (const item of this.items.values()) {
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
    this.unsubscribe();
    this.dialog?.close();
    this.items.clear();
  }
}
if (typeof window !== 'undefined') window.PluginTrackPresets = PluginTrackPresets;
if (typeof module !== 'undefined' && module.exports) module.exports = PluginTrackPresets;

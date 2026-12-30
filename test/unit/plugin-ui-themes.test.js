import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ThemeManager from '../../src/renderer/modules/ThemeManager.js';
import GeneralSettingsManager from '../../src/renderer/modules/GeneralSettingsManager.js';

const require = createRequire(import.meta.url);
const readUiThemes = require('../../src/shared/plugin-ui-themes');
const PluginUiThemes = require('../../src/renderer/modules/PluginUiThemes');
const { inspectPluginPackage } = require('../../src/main/plugin-package-inspector');
const sampleManifest = require('../../examples/plugins/forest-sage-theme/plugin.json');

function inspect(value, extra = {}) {
  return inspectPluginPackage({
    pluginId: value.id,
    version: value.version,
    data: { 'plugin.json': JSON.stringify(value), ...extra },
  });
}

describe('Declarative UI theme plugins', () => {
  const root = document.documentElement;

  beforeEach(() => {
    localStorage.clear();
    ThemeManager.clearPluginThemes();
    root.removeAttribute('style');
    delete root.dataset.uiStyle;
    delete root.dataset.uiStyleClass;
    delete root.dataset.uiThemeSource;
    document.body.className = '';
    document.body.innerHTML = '';
  });

  afterEach(() => {
    ThemeManager.clearPluginThemes();
  });

  it('validates the sample Forest Sage theme plugin and rejects unsafe files, permissions, or CSS injection', () => {
    expect(inspect(sampleManifest).fileCount).toBe(1);
    expect(() => inspect(sampleManifest, { 'main.js': '// blocked' })).toThrow(/documentation/);
    for (const bad of [{ main: 'index.js' }, { permissions: ['read'] }, { version: 'bad' }, { schemaVersion: 2 }]) {
      expect(() => inspect({ ...sampleManifest, ...bad })).toThrow(/Invalid/);
    }

    const themes = readUiThemes(sampleManifest);
    expect(themes).toHaveLength(2);
    expect(themes.map(t => t.styleId)).toEqual([
      'plugin:forest-sage-theme:forest-sage',
      'plugin:forest-sage-theme:bamboo-mist',
    ]);

    // Verify WCAG AA contrast (>= 4.5) for white text on --button-primary-bg in sample themes
    for (const theme of themes) {
      const [r, g, b] = theme.variables['--button-primary-bg'].slice(1).match(/../g).map(hex => {
        const ch = Number.parseInt(hex, 16) / 255;
        return ch <= 0.04045 ? ch / 12.92 : ((ch + 0.055) / 1.055) ** 2.4;
      });
      const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      expect(1.05 / (luminance + 0.05), theme.id).toBeGreaterThanOrEqual(4.5);
    }

    const [first] = sampleManifest.contributes.uiThemes;
    // Duplicate ids
    expect(() =>
      readUiThemes({ ...sampleManifest, contributes: { uiThemes: [first, first] } })
    ).toThrow(/uiThemes/);

    // Unsupported CSS variable name
    expect(() =>
      readUiThemes({
        ...sampleManifest,
        contributes: {
          uiThemes: [{ ...first, variables: { ...first.variables, '--evil-var': '#ffffff' } }],
        },
      })
    ).toThrow(/unsupported CSS variable/);

    // CSS injection / external URL / unknown var()
    for (const badValue of [
      'url(https://evil.example/a.png)',
      'expression(alert(1))',
      '#ffffff; background: red',
      'var(--not-allowed)',
    ]) {
      expect(() =>
        readUiThemes({
          ...sampleManifest,
          contributes: {
            uiThemes: [{ ...first, variables: { ...first.variables, '--bg-primary': badValue } }],
          },
        })
      ).toThrow(/invalid value/);
    }
  });

  it('applies plugin theme variables across windows and cleans them up when switching back to a built-in theme', async () => {
    const [forestSage] = readUiThemes(sampleManifest);
    ThemeManager.registerPluginTheme(forestSage.styleId, {
      pluginId: sampleManifest.id,
      themeId: forestSage.id,
      pluginName: sampleManifest.name,
      name: forestSage.name,
      description: forestSage.description,
      icon: forestSage.icon,
      variables: forestSage.variables,
    });

    const manager = new ThemeManager(null, null);
    await manager.switchStyle(forestSage.styleId);

    expect(manager.getCurrentStyle()).toBe('plugin:forest-sage-theme:forest-sage');
    expect(root.dataset.uiThemeSource).toBe('plugin');
    expect(root.style.getPropertyValue('--primary-color')).toBe('#2d6a4f');
    expect(root.style.getPropertyValue('--toolbar-bg')).toBe('#f3f7f0');
    expect(root.style.getPropertyValue('--titlebar-bg')).toBe('#eaf2e7');
    expect(root.style.getPropertyValue('--welcome-dropzone-bg')).toBe('rgba(22, 51, 37, 0.34)');

    // Secondary window (without pluginPresets registered) applies synced appearance payload cleanly
    const syncedAppearance = { ...manager.appearance };
    ThemeManager.clearPluginThemes();
    const childDoc = document.implementation.createHTMLDocument();
    ThemeManager.applyToDocument(childDoc, syncedAppearance);
    expect(childDoc.documentElement.dataset.uiThemeSource).toBe('plugin');
    expect(childDoc.documentElement.style.getPropertyValue('--primary-color')).toBe('#2d6a4f');
    expect(childDoc.documentElement.style.getPropertyValue('--titlebar-bg')).toBe('#eaf2e7');

    // Startup hint restores plugin theme before plugins load
    expect(ThemeManager.readHint().uiStyle).toBe('plugin:forest-sage-theme:forest-sage');
    expect(ThemeManager.readHint().customVariables['--primary-color']).toBe('#2d6a4f');

    // Switching back to built-in theme removes plugin-only component variables
    await manager.switchStyle('midnight');
    expect(root.dataset.uiThemeSource).toBe('builtin');
    expect(root.style.getPropertyValue('--toolbar-bg')).toBe('');
    expect(root.style.getPropertyValue('--titlebar-bg')).toBe('');
    expect(root.style.getPropertyValue('--welcome-dropzone-bg')).toBe('');
    expect(ThemeManager.readHint()).toEqual({ uiStyle: 'midnight', accentColor: null });
  });

  it('registers plugin themes in PluginUiThemes, renders Settings cards, and falls back when disabled', async () => {
    const page = new DOMParser().parseFromString(readFileSync('src/renderer/index.html', 'utf8'), 'text/html');
    document.body.replaceChildren(page.querySelector('#stylePresetCards'));

    const themeManager = new ThemeManager(null, null);
    expect(window.ThemeManager).toBe(ThemeManager);
    window.themeManager = themeManager;

    const settings = new GeneralSettingsManager(null);
    settings.setupEventListeners();

    const receipt = {
      version: sampleManifest.version,
      verificationStatus: 'verified',
      installedSha256: 'a'.repeat(64),
      presetsDisabled: false,
    };
    const listeners = [];
    const pluginUiThemes = new PluginUiThemes(
      {
        on: (_event, cb) => {
          listeners.push(cb);
          return vi.fn();
        },
        marketplace: { installedPlugins: new Map([[sampleManifest.id, receipt]]) },
        getPlugin: () => ({ ...sampleManifest, codeExecutionBlocked: true }),
      },
      { themeManager, ThemeManagerClass: ThemeManager }
    );

    expect(pluginUiThemes.items.size).toBe(2);
    const pluginCards = document.querySelectorAll('.style-preset-card[data-theme-source="plugin"]');
    expect(pluginCards).toHaveLength(2);
    expect(pluginCards[0].dataset.style).toBe('plugin:forest-sage-theme:forest-sage');
    expect(pluginCards[0].style.getPropertyValue('--preview-accent')).toBe('#2d6a4f');
    expect(pluginCards[0].querySelector('.style-preset-badge')?.textContent).toBe('Plugin');

    // Select the plugin theme
    await themeManager.switchStyle('plugin:forest-sage-theme:forest-sage');
    expect(themeManager.getCurrentStyle()).toBe('plugin:forest-sage-theme:forest-sage');
    expect(pluginCards[0].getAttribute('aria-pressed')).toBe('true');

    // Disable presets -> theme is unregistered, cards removed, active style falls back to midnight
    receipt.presetsDisabled = true;
    pluginUiThemes.refresh();
    await Promise.resolve();

    expect(pluginUiThemes.items.size).toBe(0);
    expect(document.querySelectorAll('.style-preset-card[data-theme-source="plugin"]')).toHaveLength(0);
    expect(themeManager.getCurrentStyle()).toBe(ThemeManager.DEFAULT_STYLE);

    pluginUiThemes.dispose();
  });
});

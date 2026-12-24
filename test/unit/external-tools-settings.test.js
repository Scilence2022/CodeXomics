import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import GeneralSettingsManager from '../../src/renderer/modules/GeneralSettingsManager.js';
import '../../src/renderer/modules/ExternalToolsManager.js';

const html = fs.readFileSync('src/renderer/index.html', 'utf8');
const parsed = new DOMParser().parseFromString(html, 'text/html');
const urls = {
  deepGeneResearchUrl: 'https://alpha.example.invalid/',
  chopchopUrl: 'https://beta.example.invalid/',
  progenFixerUrl: 'https://gamma.example.invalid/',
};
let config;
let general;
let manager;
let state;
let browser;
const value = id => document.getElementById(id);
beforeEach(() => {
  document.body.innerHTML = parsed.getElementById('externalToolsModal').outerHTML;
  state = {
    generalSettings: { ...urls },
    externalTools: { customTools: [{ id: 'abc', name: 'Example', url: 'https://custom.example.invalid/' }] },
  };
  config = {
    get: (key, fallback) => key.split('.').reduce((obj, k) => obj?.[k], state) ?? fallback,
    set: vi.fn(async (key, data) => {
      const parts = key.split('.');
      const property = parts.pop();
      const parent = parts.reduce((obj, k) => (obj[k] ||= {}), state);
      parent[property] = structuredClone(data);
    }),
    saveConfig: vi.fn(async () => ({ success: true })),
    getDefaultConfig: () => ({ generalSettings: { ...urls, deepGeneResearchUrl: 'https://default.example.invalid/' } }),
  };
  general = new GeneralSettingsManager(config);
  general.applySettings = vi.fn();
  general.updateUIFromSettings = vi.fn();
  general.showNotification = vi.fn();
  browser = { configManager: config, generalSettingsManager: general, showNotification: vi.fn() };
  manager = new window.ExternalToolsManager(browser);
  manager.updateMainMenu = vi.fn();
  browser.externalToolsManager = manager;
  window.genomeBrowser = browser;
});
afterEach(() => {
  document.body.innerHTML = '';
  delete window.genomeBrowser;
});
describe('External tools single settings source', () => {
  it('preserves existing URLs, saves live runtime values and custom tools without stale general settings overwrites', async () => {
    await general.loadSettings();
    await manager.showConfigurationModal();
    expect(value('extToolDeepGeneUrl').value).toBe(urls.deepGeneResearchUrl);
    value('extToolDeepGeneUrl').value = 'https://new.example.invalid/';
    value('customToolName0').value = 'Renamed';
    manager.addCustomTool();
    expect(value('customToolName0').value).toBe('Renamed');
    value('customToolName1').value = 'Second';
    value('customToolUrl1').value = 'https://second.example.invalid/';
    expect(await manager.saveAllSettings()).toBe(true);
    expect(general.getSettings().deepGeneResearchUrl).toBe('https://new.example.invalid/');
    expect(general.getSetting('deepGeneResearchUrl')).toBe('https://new.example.invalid/');
    expect(state.externalTools.customTools.map(t => t.name)).toEqual(['Renamed', 'Second']);
    await general.saveAllSettings();
    await general.restoreDefaultSettings();
    expect(state.generalSettings.deepGeneResearchUrl).toBe('https://new.example.invalid/');
    await manager.showConfigurationModal();
    expect(value('extToolDeepGeneUrl').value).toBe('https://new.example.invalid/');
    expect(value('customToolName1').value).toBe('Second');
  });
  it('rejects invalid protocols and credentials without saving, and reports persistence failures', async () => {
    await manager.showConfigurationModal();
    value('extToolDeepGeneUrl').value = 'file:///tmp/example';
    expect(await manager.saveAllSettings()).toBe(false);
    value('extToolDeepGeneUrl').value = 'https://user:secret@example.invalid/';
    expect(await manager.saveAllSettings()).toBe(false);
    expect(config.set).not.toHaveBeenCalled();
    value('extToolDeepGeneUrl').value = 'https://new.example.invalid/';
    config.saveConfig.mockResolvedValueOnce({ success: false });
    expect(await manager.saveAllSettings()).toBe(false);
    expect(state.generalSettings.deepGeneResearchUrl).toBe(urls.deepGeneResearchUrl);
    expect(value('extToolDeepGeneUrl').value).toBe('https://new.example.invalid/');
    expect(await manager.saveAllSettings()).toBe(true);
  });
  it('keeps legacy explicit URL imports, does not reset omitted URLs and refreshes imported settings', async () => {
    expect(general.validateSettings({}).deepGeneResearchUrl).toBe(urls.deepGeneResearchUrl);
    const replacement = 'https://imported.example.invalid/';
    config.importSettingsExport = vi.fn(async data => {
      state.generalSettings = data.settings;
      return ['generalSettings'];
    });
    await general.importSettingsFromText(JSON.stringify({ settings: { deepGeneResearchUrl: replacement } }));
    expect(general.getSettings().deepGeneResearchUrl).toBe(replacement);
    expect(value('extToolDeepGeneUrl').value).toBe(replacement);
    manager.resetToDefaults();
    expect(value('extToolDeepGeneUrl').value).toBe('https://default.example.invalid/');
    expect(state.generalSettings.deepGeneResearchUrl).toBe(replacement);
  });
});

/**
 * General Settings Security Tab Behavioral Tests
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const GeneralSettingsManager = require('../../src/renderer/modules/GeneralSettingsManager.js');

const indexHtml = fs.readFileSync(path.resolve('src/renderer/index.html'), 'utf8');
const parsedDoc = new DOMParser().parseFromString(indexHtml, 'text/html');

describe('General Settings security tab', () => {
  beforeEach(() => {
    const modal = parsedDoc.getElementById('generalSettingsModal');
    document.body.innerHTML = modal.outerHTML;
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('renders Security as a first-class tab with guard descriptions', () => {
    const button = document.querySelector('#generalSettingsModal .tab-button[data-tab="security"]');
    const panel = document.getElementById('security-tab');
    expect(button).not.toBeNull();
    expect(panel).not.toBeNull();
    expect(panel.textContent).toContain('Renderer Node.js Guard');
    expect(panel.textContent).toContain('File Permission Broker');
    expect(panel.textContent).toContain('HTML Sanitization');
  });

  it('defines balanced security defaults in ConfigManager and applies them via GeneralSettingsManager', () => {
    const vm = require('node:vm');
    const source = fs.readFileSync(path.resolve('src/renderer/modules/ConfigManager.js'), 'utf8');
    const ConfigManager = vm.runInNewContext(`${source}\nConfigManager`, { window: {}, console });
    const cfg = Object.create(ConfigManager.prototype);
    const defaults = cfg.getDefaultConfig();

    expect(defaults.generalSettings).toMatchObject({
      securityProfile: 'balanced',
      disableAiSecurityRestrictions: false,
      warnBeforeAiFileWrites: true,
      warnBeforeInternetDownloads: true,
      showSecurityNotifications: true,
      enablePluginSecurityValidation: false,
      enablePluginSandboxMode: true,
      blockUntrustedPluginSources: true,
    });

    const dispatched = [];
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent').mockImplementation(ev => {
      dispatched.push(ev);
      return true;
    });
    const previousPluginManager = window.pluginManagerV2;
    window.pluginManagerV2 = { options: { enableSecurityValidation: false } };
    const manager = Object.create(GeneralSettingsManager.prototype);
    manager.settings = { ...defaults.generalSettings, enablePluginSecurityValidation: true };

    try {
      manager.applySecuritySettings();
      expect(window.pluginManagerV2.options.enableSecurityValidation).toBe(true);
      expect(document.body.dataset.securityProfile).toBe('balanced');
      expect(dispatchSpy).toHaveBeenCalled();
      expect(dispatched.some(ev => ev.type === 'securitySettingsChanged')).toBe(true);
    } finally {
      if (previousPluginManager === undefined) delete window.pluginManagerV2;
      else window.pluginManagerV2 = previousPluginManager;
    }
  });
});

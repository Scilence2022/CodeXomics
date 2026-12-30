import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Management = require('../../src/renderer/modules/PluginManagementUI');
const MarketplaceUI = require('../../src/renderer/modules/PluginMarketplaceUI');
const packageSha256 = 'a'.repeat(64);
const installedSha256 = 'b'.repeat(64);
const fixture = {
  id: 'fixture',
  version: '1.0.0',
  name: '<img src=x onerror=bad()>',
  type: 'function',
  description: '<script>bad()</script>',
};
let manager;
let marketplace;
let management;
let marketplaceUI;
let plugins;
let originalElectronAPI;

beforeEach(() => {
  vi.restoreAllMocks();
  originalElectronAPI = window.electronAPI;
  document.body.innerHTML = `<div id="pluginManagementModal"><div class="modal-body"></div></div><div id="functionPluginsList"></div><div id="visualizationPluginsList"></div><div id="utilityPluginsList"></div><button id="loadPluginBtn"></button><div id="marketplace-status"></div><div id="plugin-list"></div>`;
  plugins = new Map();
  const receipts = new Map();
  marketplace = { installedPlugins: receipts, compareVersions: () => 1, searchPlugins: vi.fn().mockResolvedValue([]) };
  manager = {
    marketplace,
    pluginRegistry: { function: plugins, visualization: new Map(), utility: new Map() },
    getPlugin: id => plugins.get(id),
    getPluginStatus: id => plugins.get(id)?.status || 'missing',
    setPluginEnabled: vi.fn(),
  };
  marketplace.pluginManager = manager;
  management = Object.assign(Object.create(Management.prototype), {
    pluginManager: manager,
    settings: { pluginStates: {} },
    showMessage: vi.fn(),
    refreshPluginListUI: vi.fn(),
  });
  marketplaceUI = Object.assign(Object.create(MarketplaceUI.prototype), {
    marketplace,
    searchQuery: '',
    filters: {},
    loadPluginList: vi.fn(),
  });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  if (originalElectronAPI === undefined) delete window.electronAPI;
  else window.electronAPI = originalElectronAPI;
  vi.restoreAllMocks();
});

function receipt(source = 'manual') {
  return {
    id: fixture.id,
    manifest: fixture,
    version: fixture.version,
    source,
    verificationStatus: 'verified',
    packageSha256,
    installedSha256,
  };
}

describe('Plugin Center truthful, inert metadata display', () => {
  it('distinguishes metadata-only registry from a verified installed receipt without exposing execution', () => {
    const plugin = { ...fixture, status: 'metadata-only', codeExecutionBlocked: true, enabled: true };
    plugins.set(plugin.id, plugin);
    const card = management.createPluginCard(plugin.id, plugin, 'function');
    expect(card.dataset.pluginStatus).toBe('metadata-only');
    expect(card.querySelector('.plugin-evidence').textContent).toContain('No package receipt');
    expect(card.querySelector('.plugin-actions').textContent).toBe('Details / diagnostics');
    expect(card.querySelector('img,script')).toBeNull();
    marketplace.installedPlugins.set(plugin.id, receipt());
    const installed = management.createPluginCard(plugin.id, plugin, 'function');
    expect(installed.dataset.pluginStatus).toBe('metadata-only');
    expect(installed.querySelector('.plugin-evidence').textContent).toContain('Package receipt recorded');
    expect(installed.querySelector('.plugin-actions').textContent).not.toMatch(/(Enable|Test)/);
  });

  it('lists a stored receipt even without registration, marked missing', () => {
    marketplace.installedPlugins.set(fixture.id, receipt());
    management.refreshPluginLists();
    const card = document.querySelector('#functionPluginsList .plugin-card');
    expect(card.dataset.pluginStatus).toBe('missing');
    expect(card.querySelector('.plugin-actions').textContent).toBe('Details / diagnostics');
  });

  it('does not directly toggle unavailable metadata from persisted settings', async () => {
    plugins.set(fixture.id, { ...fixture, enabled: false, codeExecutionBlocked: true, status: 'metadata-only' });
    management.settings.pluginStates[fixture.id] = { enabled: true };
    await management.applyPluginStates();
    await management.togglePlugin(fixture.id, 'function');
    expect(plugins.get(fixture.id).enabled).toBe(false);
    expect(manager.setPluginEnabled).not.toHaveBeenCalled();
  });

  it('manual import fails truthfully if no persistent receipt is returned', async () => {
    window.electronAPI = {
      readLocalPluginPackage: vi.fn().mockResolvedValue({
        success: true,
        manifest: fixture,
        evidence: { sha256: packageSha256 },
        data: new Uint8Array([0]),
      }),
    };
    marketplace.installManualPackage = vi.fn().mockResolvedValue({ success: true });
    await management.loadPluginFromFile();
    expect(management.showMessage.mock.calls.at(-1)[1]).toBe('error');
    expect(management.showMessage.mock.calls.at(-1)[0]).toContain('receipt');
    expect(management.refreshPluginListUI).not.toHaveBeenCalled();
  });

  it('does not report a successful manual import when registration is absent', async () => {
    window.electronAPI = {
      readLocalPluginPackage: vi
        .fn()
        .mockResolvedValue({
          success: true,
          manifest: fixture,
          evidence: { sha256: packageSha256 },
          data: new Uint8Array([0]),
        }),
    };
    marketplace.installManualPackage = vi.fn().mockImplementation(async () => {
      marketplace.installedPlugins.set(fixture.id, receipt());
      return { success: true };
    });
    await management.loadPluginFromFile();
    expect(management.showMessage.mock.calls.at(-1)[1]).toBe('error');
    expect(management.showMessage.mock.calls.at(-1)[0]).toContain('Metadata registration');
  });

  it('reports correct successful metadata install only after verified receipt', async () => {
    window.electronAPI = {
      readLocalPluginPackage: vi.fn().mockResolvedValue({
        success: true,
        manifest: fixture,
        evidence: { sha256: packageSha256 },
        data: new Uint8Array([0]),
      }),
    };
    marketplace.installManualPackage = vi.fn().mockImplementation(async () => {
      marketplace.installedPlugins.set(fixture.id, receipt());
      plugins.set(fixture.id, { ...fixture, status: 'metadata-only', codeExecutionBlocked: true });
      return { success: true };
    });
    await management.loadPluginFromFile();
    expect(marketplace.installManualPackage).toHaveBeenCalledWith(
      expect.objectContaining({ pluginId: fixture.id, packageSha256 })
    );
    expect(management.showMessage).toHaveBeenCalledWith('Package installed; code execution remains blocked', 'success');
  });

  it('does not conflate a catalog entry or a different source with an installed update', async () => {
    const catalog = { ...fixture, source: { id: 'catalog-A' }, version: '2.0.0' };
    expect(marketplaceUI.createMarketplaceCard(catalog).querySelector('img,script')).toBeNull();
    expect(marketplaceUI.getPluginInstallInfo(fixture.id, catalog.version, catalog.source.id).status).toBe(
      'catalog-only'
    );
    marketplace.installedPlugins.set(fixture.id, receipt('catalog-B'));
    plugins.set(fixture.id, { ...fixture, status: 'metadata-only' });
    expect(marketplaceUI.getPluginInstallInfo(fixture.id, catalog.version, catalog.source.id).needsUpdate).toBe(false);
    expect(marketplaceUI.getPluginInstallInfo(fixture.id, catalog.version, 'catalog-B').needsUpdate).toBe(true);
  });

  it('marketplace failure is not overwritten by a generic ready state', async () => {
    const catalog = { ...fixture, source: { id: 'catalog-A' } };
    marketplace.installPlugin = vi.fn().mockResolvedValue({ success: false, error: 'fixture install failure' });
    await marketplaceUI.installPlugin(fixture.id, catalog);
    expect(document.querySelector('#marketplace-status').textContent).toBe(
      'Installation failed: fixture install failure'
    );
    expect(marketplace.installPlugin).toHaveBeenCalledWith(fixture.id, { plugin: catalog, requireDisk: true });
  });

  it('mounts integrated marketplace shell with type/verified filters and actionable empty states', async () => {
    const mount = document.createElement('div');
    mount.id = 'pluginMarketplaceMount';
    document.body.replaceChildren(mount);

    const verifiedPalette = {
      id: 'lab-palette',
      name: 'Lab Palette',
      version: '1.0.0',
      type: 'visualization',
      execution: 'data',
      description: 'High-contrast annotation colors',
      publisherId: 'studio',
      source: { id: 'localhost' },
    };
    const unverifiedFn = {
      id: 'sample-fn',
      name: 'Sample Tool',
      version: '0.5.0',
      type: 'function',
      description: 'Metadata fixture',
      source: { id: 'localhost' },
    };
    marketplace.marketplaceSources = new Map([['localhost', { id: 'localhost', url: 'http://127.0.0.1:3001/api/v1' }]]);
    marketplace.searchPlugins = vi.fn().mockResolvedValue([verifiedPalette, unverifiedFn]);

    const ui = new MarketplaceUI(marketplace);
    await ui.mountInto(mount);

    expect(mount.querySelectorAll('.plugin-center-market-card')).toHaveLength(2);
    expect(mount.querySelector('.is-verified-publisher').textContent).toContain('studio');

    // Filter to verified publishers only
    mount.querySelector('[data-filter="verified"]').click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mount.querySelectorAll('.plugin-center-market-card')).toHaveLength(1);
    expect(mount.querySelector('.plugin-center-market-card').dataset.pluginId).toBe('lab-palette');

    // Offline / empty catalog renders actionable guidance instead of a blank list
    marketplace.searchPlugins = vi.fn().mockResolvedValue([]);
    ui.lastConnection = { checked: true, connected: false, detail: '' };
    ui.filters.verifiedOnly = false;
    await ui.loadPluginList();
    expect(mount.querySelector('.pm-market-empty')).not.toBeNull();
    expect(mount.querySelector('.pm-market-empty').textContent).toContain('Marketplace server unavailable');
  });

  it('reloads latest sources on showConfiguration, persists edits, and surfaces save failures', async () => {
    const { default: PluginMarketplaceConfig } = await import(
      '../../src/renderer/modules/PluginMarketplaceConfig.js'
    );
    const store = {
      marketplace: {
        sources: [{ id: 'localhost', url: 'http://127.0.0.1:3001/api/v1', priority: 0, enabled: true }],
        settings: { autoUpdate: false },
      },
    };
    let shouldFailSave = false;
    const configManager = {
      get: path => (path === 'marketplace' ? store.marketplace : undefined),
      setAndSaveImmediate: vi.fn(async (key, value) => {
        if (shouldFailSave) return false;
        const prop = key.split('.')[1];
        store.marketplace[prop] = value;
        return true;
      }),
    };
    const market = { marketplaceSources: new Map(), syncSourcesToMain: vi.fn().mockResolvedValue() };
    const cfg = new PluginMarketplaceConfig(configManager, market);

    // Simulate configManager loading newer data from disk after construction
    store.marketplace.sources = [{ id: 'localhost', url: 'http://localhost:3001/api/v1', priority: 0, enabled: true }];

    const modal = cfg.showConfiguration();
    const urlInput = modal.querySelector('.pm-source-url-input');
    expect(urlInput.value).toBe('http://localhost:3001/api/v1');

    // Failed save keeps modal open and shows error
    shouldFailSave = true;
    urlInput.value = 'http://localhost:3009/api/v1';
    urlInput.dispatchEvent(new Event('input'));
    modal.querySelector('#save-config-btn').click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(document.querySelector('.marketplace-config-modal')).not.toBeNull();
    expect(modal.querySelector('.pm-config-status').textContent).toContain('Failed to save');

    // Successful save persists and dismisses modal
    shouldFailSave = false;
    modal.querySelector('#save-config-btn').click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(document.querySelector('.marketplace-config-modal')).toBeNull();
    expect(store.marketplace.sources[0].url).toBe('http://localhost:3009/api/v1');
    expect(market.syncSourcesToMain).toHaveBeenCalled();
  });
});

import { readIpcSource } from '../helpers/ipc-source.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const PluginMarketplace = require('../../src/renderer/modules/PluginMarketplace.js');
const PluginManagerV2 = require('../../src/renderer/modules/PluginManagerV2.js');

describe('plugin marketplace install hardening', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete window.electronAPI;
  });

  it('never registers an in-memory plugin after a disk failure', async () => {
    const marketplace = Object.create(PluginMarketplace.prototype);
    marketplace.pluginManager = {
      pathResolver: { getInstallPath: () => '/tmp/fixture' },
      getPlugin: vi.fn(() => null),
      registerPlugin: vi.fn(),
    };
    window.electronAPI = {
      writePluginFiles: vi.fn(async () => ({ success: false, error: 'disk failure' })),
      loadPluginFromDisk: vi.fn(),
    };
    const download = {
      pluginId: 'fixture',
      version: '1.0.0',
      data: { 'README.txt': 'inert' },
      manifest: { id: 'fixture', version: '1.0.0', type: 'utility' },
      packageSha256: 'a'.repeat(64),
    };
    await expect(marketplace.installDownloadedPlugin(download)).rejects.toThrow('disk failure');
    expect(marketplace.pluginManager.registerPlugin).not.toHaveBeenCalled();
    await expect(marketplace.installDownloadedPlugin({ ...download, packageSha256: undefined })).rejects.toThrow(
      'Verified disk installation'
    );
    expect(window.electronAPI.writePluginFiles).toHaveBeenCalledTimes(1);
  });
  it('requires exact verified disk receipt and keeps downloaded code blocked', async () => {
    const marketplace = Object.create(PluginMarketplace.prototype);
    let runtime = null;
    marketplace.pluginManager = {
      pathResolver: { getInstallPath: () => '/tmp/fixture' },
      getPlugin: vi.fn(() => runtime),
      registerPlugin: vi.fn(async (id, definition) => {
        runtime = definition;
      }),
    };
    const manifest = { id: 'fixture', version: '1.0.0', type: 'utility' };
    const download = {
      pluginId: 'fixture',
      version: '1.0.0',
      data: { 'README.txt': 'inert' },
      manifest,
      packageSha256: 'a'.repeat(64),
    };
    window.electronAPI = {
      writePluginFiles: vi.fn(async () => ({
        success: true,
        packageSha256: 'a'.repeat(64),
        installedSha256: 'b'.repeat(64),
      })),
      loadPluginFromDisk: vi.fn(async () => ({
        success: true,
        attested: true,
        manifest,
        packageSha256: 'a'.repeat(64),
        installedSha256: 'b'.repeat(64),
      })),
    };
    expect(await marketplace.installDownloadedPlugin(download)).toMatchObject({
      success: true,
      packageSha256: 'a'.repeat(64),
      installedSha256: 'b'.repeat(64),
    });
    expect(runtime.codeExecutionBlocked).toBe(true);
    expect(marketplace.pluginManager.registerPlugin).toHaveBeenCalledTimes(1);
  });

  it('resolves visualization supported data types from contribution metadata', () => {
    const marketplace = Object.create(PluginMarketplace.prototype);

    const definition = marketplace.preparePluginDefinitionForRegistration('kegg-pathway-viewer', {
      name: 'KEGG Pathway Viewer',
      description: 'Pathway visualization',
      version: '1.0.0',
      type: 'visualization',
      contributes: {
        visualizations: {
          pathway: {
            supportedDataTypes: ['metabolic-pathway', 'kegg-pathway'],
          },
        },
      },
    });

    expect(definition.supportedDataTypes).toEqual(['metabolic-pathway', 'kegg-pathway']);
    expect(typeof definition.executor).toBe('function');
  });

  it('persists installed visualization plugin manifests without runtime renderer functions', async () => {
    const savedValues = [];
    const marketplace = Object.create(PluginMarketplace.prototype);
    marketplace.installedPlugins = new Map();
    marketplace.pluginManager = {
      getPlugin: vi.fn(() => ({
        id: 'protein-interaction-network',
        name: 'Protein Interaction Network Visualizer',
        description: 'Interactive protein-protein interaction network analysis and visualization',
        version: '1.8.3',
        author: 'CodeXomics Team',
        category: 'network-analysis',
        type: 'visualization',
        supportedDataTypes: ['protein-interaction', 'ppi-network'],
        contributes: {
          visualizations: {
            'protein-network': {
              supportedDataTypes: ['protein-interaction'],
            },
          },
        },
        executor: () => document.createElement('div'),
        renderNetwork: () => document.createElement('div'),
        visualize: () => document.createElement('div'),
      })),
    };
    marketplace.configManager = {
      setAndSaveImmediate: vi.fn(async (configPath, value) => {
        savedValues.push({ configPath, value });
        return true;
      }),
    };

    await marketplace.registerInstalledPlugin(
      {
        id: 'protein-interaction-network',
        version: '1.8.3',
        source: { id: 'manual', url: null },
        dependencies: [],
      },
      {
        success: true,
        manifest: marketplace.pluginManager.getPlugin(),
        packageSha256: 'a'.repeat(64),
        installedSha256: 'b'.repeat(64),
        installedAt: new Date('2026-06-05T00:00:00.000Z'),
      }
    );

    expect(savedValues).toHaveLength(1);
    expect(savedValues[0].configPath).toBe('marketplace.installed');
    const persistedPlugin = savedValues[0].value['protein-interaction-network'];
    expect(persistedPlugin.manifest.supportedDataTypes).toEqual(['protein-interaction', 'ppi-network']);
    expect(persistedPlugin.manifest).not.toHaveProperty('executor');
    expect(persistedPlugin.manifest).not.toHaveProperty('renderNetwork');
    expect(persistedPlugin.manifest).not.toHaveProperty('visualize');
    expect(JSON.stringify(savedValues[0].value)).toContain('protein-interaction-network');
  });

  it('does not restore registry-only or mismatched disk metadata', async () => {
    const marketplace = Object.create(PluginMarketplace.prototype);
    marketplace.installedPlugins = new Map([
      ['legacy', { id: 'legacy', version: '1.0.0', manifest: { id: 'legacy' } }],
      ['changed', { id: 'changed', version: '1.0.0', packageSha256: 'a'.repeat(64), installedSha256: 'b'.repeat(64) }],
    ]);
    marketplace.pluginManager = {
      pathResolver: { getInstallPath: () => '/tmp/fixture' },
      getPlugin: vi.fn(() => null),
      registerPlugin: vi.fn(),
    };
    marketplace.emitEvent = vi.fn();
    window.electronAPI = {
      loadPluginFromDisk: vi.fn(async () => ({
        success: true,
        attested: true,
        manifest: { id: 'changed', version: '1.0.0' },
        packageSha256: 'a'.repeat(64),
        installedSha256: 'c'.repeat(64),
      })),
    };
    const result = await marketplace.restoreInstalledPlugins();
    expect(result.every(entry => !entry.success)).toBe(true);
    expect(marketplace.installedPlugins.get('legacy').verificationStatus).toBe('legacy-unverified');
    expect(marketplace.installedPlugins.get('changed').verificationStatus).toBe('verification-failed');
    expect(marketplace.pluginManager.registerPlugin).not.toHaveBeenCalled();
  });
  it('does not choose a source for ambiguous bare IDs', async () => {
    const marketplace = Object.create(PluginMarketplace.prototype);
    marketplace.marketplaceSources = new Map([
      ['one', { enabled: true }],
      ['two', { enabled: true }],
    ]);
    marketplace.findPluginInSource = vi.fn();
    await expect(marketplace.findPlugin('fixture')).rejects.toThrow('explicit source');
    expect(marketplace.findPluginInSource).not.toHaveBeenCalled();
  });
  it('validates visualization plugins against callable visualization methods', () => {
    const validDefinition = {
      name: 'Network Renderer',
      description: 'Renders network data',
      version: '1.0.0',
      type: 'visualization',
      supportedDataTypes: ['network'],
      renderNetwork: () => document.createElement('div'),
    };

    expect(() => PluginManagerV2.prototype.validatePluginDefinition(validDefinition)).not.toThrow();

    expect(() =>
      PluginManagerV2.prototype.validatePluginDefinition({
        ...validDefinition,
        supportedDataTypes: [],
      })
    ).toThrow(/supportedDataTypes and a callable visualization method/);

    expect(() =>
      PluginManagerV2.prototype.validatePluginDefinition({
        ...validDefinition,
        supportedDataTypes: ['network'],
        renderNetwork: undefined,
      })
    ).toThrow(/supportedDataTypes and a callable visualization method/);
  });

  it('preserves schemaVersion in persistent manifests so uiThemes survive registry persistence', () => {
    const marketplace = Object.create(PluginMarketplace.prototype);
    const sampleManifest = require('../../examples/plugins/forest-sage-theme/plugin.json');
    const persisted = marketplace.createPersistentManifest({ ...sampleManifest, codeExecutionBlocked: true });
    expect(persisted.schemaVersion).toBe(1);
    const readUiThemes = require('../../src/shared/plugin-ui-themes');
    expect(readUiThemes(persisted)).toHaveLength(2);
  });

  it('keeps development plugin paths aligned with the security-approved plugin root', () => {
    const ipcHandlers = readIpcSource();

    expect(ipcHandlers).toContain('function resolvePluginPaths()');
    expect(ipcHandlers).toContain("path.join(__dirname, '..', 'renderer', 'modules', 'Plugins')");
    expect(ipcHandlers).not.toContain("path.join(__dirname, 'renderer', 'modules', 'Plugins')");
  });
});

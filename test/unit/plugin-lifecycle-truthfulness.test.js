// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const Manager = require('../../src/renderer/modules/PluginManagerV2.js');
const { CommandRegistry } = require('../../src/renderer/modules/core/CommandRegistry.js');
const { PluginAPI } = require('../../src/renderer/modules/PluginAPI.js');

function fixture() {
  const manager = Object.assign(Object.create(Manager.prototype), {
    pluginRegistry: { function: new Map(), visualization: new Map(), utility: new Map() },
    pluginMetadata: new Map(),
    pluginExecutors: new Map(),
    pendingPluginIds: new Set(),
    extensionContexts: new Map(),
    commandRegistry: new CommandRegistry(),
    metrics: { pluginUsageStats: new Map() },
    emitEvent: vi.fn(),
    api: { clearCache: vi.fn() },
  });
  manager.commandRegistry.canExecuteExtension = id =>
    !manager.pendingPluginIds.has(id) && manager.isPluginCallable(manager.getPlugin(id));
  return manager;
}

function definition(extra = {}) {
  return {
    name: 'Fixture',
    type: 'utility',
    description: 'Inert fixture metadata',
    version: '1.0.0',
    functions: {
      ping: {
        description: 'No-op fixture',
        parameters: { type: 'object', properties: {} },
        executor: () => 'fixture',
      },
    },
    ...extra,
  };
}

afterEach(() => delete window.electronAPI);

describe('plugin lifecycle truthfulness', () => {
  it('rejects global identity conflicts and mismatched manifest identity', async () => {
    const manager = fixture();
    await manager.registerPlugin('fixture', definition());
    await expect(manager.registerPlugin('fixture', definition({ type: 'function' }))).rejects.toThrow('registered');
    await expect(manager.registerPlugin('other', definition({ id: 'fixture' }))).rejects.toThrow('identity');
    expect(manager.getAvailableFunctions().map(fn => fn.name)).toEqual(['fixture.ping']);
  });

  it('rolls back registrations if an awaited contribution step fails', async () => {
    const manager = fixture();
    manager.activationService = {
      registerExtension: vi.fn(() => {
        throw new Error('fixture failure');
      }),
      unregisterExtension: vi.fn(),
    };
    await expect(manager.registerPlugin('fixture', definition())).rejects.toThrow('fixture failure');
    expect(manager.getPlugin('fixture')).toBeNull();
    expect(manager.pluginExecutors.has('fixture')).toBe(false);
    expect(manager.commandRegistry.hasCommand('fixture.ping')).toBe(false);
    expect(manager.pendingPluginIds.size).toBe(0);
  });

  it('does not dispatch commands owned by another plugin or advertise metadata-only packages', async () => {
    const manager = fixture();
    await manager.registerPlugin('fixture', definition());
    const handler = vi.fn();
    manager.commandRegistry.registerCommand('other.missing', handler, { extensionId: 'other' });
    await expect(manager.executeFunction('fixture', 'missing')).rejects.toThrow();
    expect(handler).not.toHaveBeenCalled();
    await manager.registerPlugin('blocked', definition({ codeExecutionBlocked: true }));
    expect(manager.getPluginStatus('blocked')).toBe('metadata-only');
    expect(manager.getAvailableFunctions().map(fn => fn.name)).not.toContain('blocked.ping');
    expect(manager.getPluginSystemPromptSection()).not.toContain('blocked');
    expect(JSON.stringify(manager.getPluginToolCategories())).not.toContain('blocked');
    await expect(manager.executePluginFunction('blocked', 'ping', {})).rejects.toThrow('metadata-only');
  });

  it('removes disabled and uninstalled commands, restores enabled declarations, and retains failures', async () => {
    const manager = fixture();
    await manager.registerPlugin('fixture', definition());
    await manager.setPluginEnabled('fixture', false);
    expect(manager.getPluginStatus('fixture')).toBe('disabled');
    expect(manager.getAvailableFunctions()).toEqual([]);
    expect(manager.commandRegistry.hasCommand('fixture.ping')).toBe(false);
    await manager.setPluginEnabled('fixture', true);
    expect(manager.commandRegistry.hasCommand('fixture.ping')).toBe(true);
    manager.pathResolver = { getInstallPath: () => '/fixture' };
    window.electronAPI = { deletePluginFiles: vi.fn(async () => ({ success: false, error: 'fixture failure' })) };
    await expect(manager.uninstallPlugin('fixture')).rejects.toThrow('fixture failure');
    expect(manager.getPluginStatus('fixture')).toBe('ready');
    await manager.uninstallPlugin('fixture', { keepFiles: true });
    expect(manager.getPluginStatus('fixture')).toBe('missing');
    expect(manager.commandRegistry.hasCommand('fixture.ping')).toBe(false);
  });

  it('prevents command ownership substitution and stale disposables from removing replacements', () => {
    const registry = new CommandRegistry();
    const original = registry.registerCommand('fixture.ping', vi.fn(), { extensionId: 'fixture' });
    expect(() => registry.registerCommand('fixture.ping', vi.fn(), { extensionId: 'other' })).toThrow('owner');
    registry.registerCommand('fixture.ping', vi.fn(), { extensionId: 'fixture' });
    original.dispose();
    expect(registry.hasCommand('fixture.ping')).toBe(true);
  });

  it('never caches document data across a source change and honors revoked permissions', async () => {
    let marker = 'first';
    const api = new PluginAPI({ genomeBrowser: { getTrackData: async () => marker } });
    expect(await api.getTrackData('fixture')).toBe('first');
    marker = 'second';
    expect(await api.getTrackData('fixture')).toBe('second');
    expect(api.cache.size).toBe(0);
    api.updatePermissions({ 'tracks.read': false });
    await expect(api.getTrackData('fixture')).rejects.toThrow('Permission denied');
  });
});

it.each([1, 5])('reserves at most %i slots and never queues denied calls', async limit => {
  const Resources = require('../../src/renderer/modules/PluginResourceManager');
  const manager = new Resources({ maxConcurrentExecutions: limit });
  try {
    const results = await Promise.all(Array.from({ length: 100 }, () => manager.requestExecution('fixture', 'ping')));
    const allowed = results.filter(r => r.granted);
    expect(allowed).toHaveLength(limit);
    manager.cancelPlugin('fixture');
    expect(allowed.every(r => r.signal.aborted)).toBe(true);
    expect(manager.activeExecutions.size).toBe(limit);
    for (const item of allowed) manager.releaseExecution(item.executionId);
    expect(manager.getResourceStats().current).toEqual({ activeExecutions: 0, queueLength: 0 });
  } finally {
    manager.destroy();
  }
});

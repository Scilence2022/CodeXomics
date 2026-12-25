import { afterEach, describe, expect, it, vi } from 'vitest';
import SettingsManager from '../../src/renderer/modules/ChatBoxSettingsManager.js';

const makeConfig = () => {
  const state = { chatboxSettings: { toolPermissionMode: 'risk', fontSize: 'medium' } };
  const get = (path, fallback) => path.split('.').reduce((object, key) => object?.[key], state) ?? fallback;
  return {
    get,
    set: vi.fn(async (path, value) => {
      const keys = path.split('.');
      let object = state;
      for (const key of keys.slice(0, -1)) object = object[key] ||= {};
      object[keys.at(-1)] = value;
    }),
    saveConfig: vi.fn(async () => ({ success: true })),
  };
};

afterEach(() => {
  delete window.ipcRenderer;
});

describe('confirmation preference persistence and local observation', () => {
  it('requires a main persistence acknowledgement and reports notification delivery as unverified', async () => {
    const config = makeConfig();
    const manager = new SettingsManager(config);
    await manager._initPromise;
    window.ipcRenderer = { invoke: vi.fn(async () => ({ success: true, delivered: 2 })) };
    expect(manager.getPermissionPreferenceObservation().state).toBe('loaded');
    await manager.setToolPermissionMode('ask');
    await Promise.resolve();
    expect(config.saveConfig).toHaveBeenCalledWith({ requireMain: true });
    expect(manager.getSetting('toolPermissionMode')).toBe('ask');
    expect(manager.getPermissionPreferenceObservation()).toMatchObject({
      state: 'saved',
      notification: 'sent_unverified',
    });
    expect(manager.getPermissionPreferenceObservation().observedAt).toMatch(/^\d{4}-/);
  });

  it('retains the previous preference when writing fails, reports unsuccessful notifications without changing the saved preference', async () => {
    const config = makeConfig();
    const manager = new SettingsManager(config);
    await manager._initPromise;
    window.ipcRenderer = {
      invoke: vi.fn(async () => {
        throw new Error('private fixture');
      }),
    };
    await manager.setToolPermissionMode('ask');
    await Promise.resolve();
    expect(manager.getPermissionPreferenceObservation()).toMatchObject({ state: 'saved', notification: 'unconfirmed' });
    expect(manager.getSetting('toolPermissionMode')).toBe('ask');
    config.saveConfig.mockResolvedValueOnce({ success: false });
    await expect(manager.setToolPermissionMode('read_only')).rejects.toThrow('Could not persist');
    expect(manager.getSetting('toolPermissionMode')).toBe('ask');
    expect(config.get('chatboxSettings.toolPermissionMode')).toBe('ask');
    expect(manager.getPermissionPreferenceObservation().state).toBe('save_failed');
    expect(window.ipcRenderer.invoke).toHaveBeenCalledTimes(1);
  });

  it('requires the same durable acknowledgement for the settings page and preserves other configuration', async () => {
    const config = makeConfig();
    const manager = new SettingsManager(config);
    await manager._initPromise;
    config.saveConfig.mockResolvedValueOnce({});
    await expect(manager.setSetting('toolPermissionMode', 'ask')).rejects.toThrow('Could not persist');
    expect(manager.getSetting('toolPermissionMode')).toBe('risk');
    expect(config.get('chatboxSettings.toolPermissionMode')).toBe('risk');
    expect(config.get('chatboxSettings.fontSize')).toBe('medium');
    expect(manager.getPermissionPreferenceObservation().state).toBe('save_failed');
    await manager.setSetting('toolPermissionMode', 'ask');
    expect(manager.getSetting('toolPermissionMode')).toBe('ask');
    expect(config.saveConfig).toHaveBeenLastCalledWith({ requireMain: true });
  });

  it('does not let an old notification change the status of a newer local preference observation', async () => {
    const config = makeConfig();
    const manager = new SettingsManager(config);
    await manager._initPromise;
    let resolveOld;
    window.ipcRenderer = {
      invoke: vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise(resolve => {
              resolveOld = resolve;
            })
        )
        .mockResolvedValueOnce({ success: true }),
    };
    await manager.setToolPermissionMode('ask');
    await manager.setToolPermissionMode('read_only');
    await Promise.resolve();
    resolveOld({ success: false });
    await Promise.resolve();
    expect(manager.getPermissionPreferenceObservation().notification).toBe('sent_unverified');
    expect(manager.getSetting('toolPermissionMode')).toBe('read_only');
  });
});

// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ConfigStore } from '../../src/main/config-persistence.js';

describe('ConfigStore with two genome windows', () => {
  const first = {};
  const second = {};
  const registry = new Map([
    ['win_1_100', { window: { webContents: first } }],
    ['win_2_101', { window: { webContents: second } }],
  ]);
  let profile;
  let store;

  beforeEach(async () => {
    profile = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-config-store-'));
    store = new ConfigStore(profile);
  });

  afterEach(async () => {
    await fs.rm(profile, { recursive: true, force: true });
  });

  it('preserves legacy primary history when the second window migrates first', async () => {
    const legacy = { chat: { history: ['primary'] }, app: { language: 'en' }, generalSettings: { uiStyle: 'pastel' } };
    await fs.mkdir(store.dir);
    await fs.writeFile(store.paths.main, JSON.stringify(legacy));
    expect(store.readGeneralSettings().uiStyle).toBe('pastel');
    expect(store.load(registry, second).config.main.chat).toBeUndefined();
    store.save(registry, second, { chat: { history: ['secondary'] } });
    expect(JSON.parse(await fs.readFile(store.paths.main, 'utf8'))).toEqual(legacy);
    store.save(registry, second, { version: '1.0', app: legacy.app, generalSettings: legacy.generalSettings });
    expect(store.load(registry, first).config.chat.history).toEqual(['primary']);
    expect(store.load(registry, second).config.chat.history).toEqual(['secondary']);
    expect(store.readGeneralSettings().uiStyle).toBe('pastel');
  });

  it('persists shared appearance without replacing other general settings', async () => {
    const legacy = { generalSettings: { uiStyle: 'pastel', fontSize: 'large', themeMode: 'dark' } };
    await fs.mkdir(store.dir);
    await fs.writeFile(store.paths.main, JSON.stringify(legacy));
    store.persistAppearance({ uiStyle: 'macos', accentColor: null });
    store.save(registry, second, {
      generalSettings: { uiStyle: 'pastel', fontSize: 'small', themeMode: 'dark' },
      editedFields: { generalSettings: { fontSize: true } },
    });
    expect(store.readGeneralSettings()).toEqual({
      uiStyle: 'macos',
      fontSize: 'small',
      themeMode: 'light',
      accentColor: null,
    });
  });

  it('merges independently edited preferences and preserves an explicit language choice', () => {
    store.save(registry, first, { app: { language: 'en', maxRecentFiles: 17 }, preferences: { tracks: { a: 1 } } });
    store.persistLanguage('zh-CN');
    store.save(
      registry,
      second,
      {
        app: { language: 'en', maxRecentFiles: 10, autoBackup: true },
        preferences: { tracks: { b: 2 } },
        editedFields: { app: { autoBackup: true, language: true }, preferences: { tracks: { b: true } } },
      },
      { isReady: () => true, getCurrentLanguage: () => 'en' }
    );
    expect(store.readInterfaceLanguage()).toBe('zh-CN');
    const { config } = store.load(registry, first);
    expect(config.app).toEqual({ language: 'zh-CN', maxRecentFiles: 17, autoBackup: true });
    expect(config.preferences.tracks).toEqual({ a: 1, b: 2 });
  });

  it('rejects an unregistered sender before accessing profile data', async () => {
    expect(() => store.load(registry, {})).toThrow('Cannot resolve chat storage');
    expect(() => store.save(registry, {}, { app: {} })).toThrow('Cannot resolve chat storage');
    expect(await fs.readdir(profile)).toEqual([]);
  });
});

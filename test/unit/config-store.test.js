// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ConfigStore, pendingConfigOperations } from '../../src/main/config-persistence.js';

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

  it('merges simultaneous recent genomes and clears them without losing other preferences', async () => {
    const a = path.join(profile, 'alpha.fa.gz');
    const b = path.join(profile, 'beta.gbk');
    await store.save(registry, first, { app: { language: 'en', recentFiles: ['reads.bam'], maxRecentFiles: 3 } });
    await Promise.all([store.updateRecentGenomes(a), store.persistLanguage('zh-CN'), store.updateRecentGenomes(b)]);
    expect((await store.load(registry, second)).config.app.recentFiles).toEqual([b, a, 'reads.bam']);
    expect(await store.updateRecentGenomes(a)).toEqual([a, b, 'reads.bam']);
    await expect(store.updateRecentGenomes('relative.fa')).rejects.toThrow('Invalid recent genome path');
    await store.updateRecentGenomes(null);
    expect((await store.load(registry, first)).config.app).toEqual({
      language: 'zh-CN', recentFiles: ['reads.bam'], maxRecentFiles: 3,
    });
  });

  it('loads legacy model settings without reading a chat file or returning legacy history', async () => {
    const settings = {
      llm: { modelTypes: { main: { provider: 'local', model: 'default' } } },
      chatboxSettings: { chatboxLLMModel: 'selected' },
    };
    await fs.mkdir(store.dir);
    await fs.writeFile(store.paths.main, JSON.stringify({ ...settings, chat: { history: ['private'] } }));
    await fs.writeFile(store.paths.chat, 'invalid JSON');
    const { config, diagnostics, configPath } = await store.loadModelSettings();
    expect(config).toEqual({ main: settings });
    expect(diagnostics).toEqual([]);
    expect(configPath).not.toHaveProperty('chat');
  });

  it('preserves legacy primary history when the second window migrates first', async () => {
    const legacy = { chat: { history: ['primary'] }, app: { language: 'en' }, generalSettings: { uiStyle: 'pastel' } };
    await fs.mkdir(store.dir);
    await fs.writeFile(store.paths.main, JSON.stringify(legacy));
    expect(store.readGeneralSettings().uiStyle).toBe('pastel');
    expect((await store.load(registry, second)).config.main.chat).toBeUndefined();
    await store.save(registry, second, { chat: { history: ['secondary'] } });
    expect(JSON.parse(await fs.readFile(store.paths.main, 'utf8'))).toEqual(legacy);
    await store.save(registry, second, { version: '1.0', app: legacy.app, generalSettings: legacy.generalSettings });
    expect((await store.load(registry, first)).config.chat.history).toEqual(['primary']);
    expect((await store.load(registry, second)).config.chat.history).toEqual(['secondary']);
    expect(store.readGeneralSettings().uiStyle).toBe('pastel');
  });

  it('persists shared appearance without replacing other general settings', async () => {
    const legacy = { generalSettings: { uiStyle: 'pastel', fontSize: 'large', themeMode: 'dark' } };
    await fs.mkdir(store.dir);
    await fs.writeFile(store.paths.main, JSON.stringify(legacy));
    await store.persistAppearance({ uiStyle: 'macos-dark', accentColor: null, dataCanvas: 'dark' });
    await store.save(registry, second, {
      generalSettings: { uiStyle: 'pastel', fontSize: 'small', themeMode: 'dark' },
      editedFields: { generalSettings: { fontSize: true } },
    });
    expect(store.readGeneralSettings()).toEqual({
      uiStyle: 'macos-dark',
      dataCanvas: 'dark',
      fontSize: 'small',
      themeMode: 'light',
      accentColor: null,
    });
  });

  it('merges independently edited preferences and preserves an explicit language choice', async () => {
    await store.save(registry, first, {
      app: { language: 'en', maxRecentFiles: 17 },
      preferences: { tracks: { a: 1 } },
    });
    await store.persistLanguage('zh-CN');
    await store.save(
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
    const { config } = await store.load(registry, first);
    expect(config.app).toEqual({ language: 'zh-CN', maxRecentFiles: 17, autoBackup: true });
    expect(config.preferences.tracks).toEqual({ a: 1, b: 2 });
  });

  it('isolates broken sections and preserves them while saving healthy settings', async () => {
    await fs.mkdir(store.dir);
    await fs.writeFile(store.paths.preferences, '{broken');
    await fs.writeFile(store.paths.chat, '{invalid');
    await fs.writeFile(store.paths.app, '{"language":"en"}');
    const result = await store.load(registry, first);
    expect(result.config.app.language).toBe('en');
    expect(result.diagnostics.map(x => x.section)).toEqual(['chat', 'preferences']);
    const save = await store.save(registry, first, { preferences: {}, chat: {}, app: { language: 'zh-CN' } });
    expect(save.failedSections).toEqual(['chat', 'preferences']);
    expect(await fs.readFile(store.paths.preferences, 'utf8')).toBe('{broken');
    expect(await fs.readFile(store.paths.chat, 'utf8')).toBe('{invalid');
    expect(store.readInterfaceLanguage()).toBe('zh-CN');
  });

  it('serializes concurrent saves across stores for the same profile', async () => {
    const next = new ConfigStore(profile);
    await Promise.all([
      store.save(registry, first, { preferences: { a: 1 } }),
      next.save(registry, second, { preferences: { b: 2 }, editedFields: { preferences: { b: true } } }),
    ]);
    expect((await store.load(registry, first)).config.preferences).toEqual({ a: 1, b: 2 });
  });

  it('keeps malformed appearance settings and distinguishes inaccessible credentials', async () => {
    await fs.mkdir(store.dir);
    await fs.writeFile(store.paths.generalSettings, '{invalid');
    await fs.writeFile(store.paths.llm, JSON.stringify({ apiKey: 'sfs:v1:invalid', model: 'example' }));
    expect(store.readGeneralSettings()).toEqual({});
    await expect(store.persistAppearance({ theme: 'light' })).rejects.toThrow(/Invalid configuration/);
    const loaded = await store.load(registry, first);
    expect(loaded.config.llm).toMatchObject({ apiKey: '', model: 'example' });
    expect(loaded.diagnostics).toContainEqual({ section: 'llm', reason: 'credentials_unavailable' });
    expect(await fs.readFile(store.paths.generalSettings, 'utf8')).toBe('{invalid');
  });

  it('drains the final queued profile update before shutdown', async () => {
    const firstWrite = store.save(registry, first, { preferences: { a: 1 } });
    const secondWrite = store.save(registry, second, {
      preferences: { b: 2 },
      editedFields: { preferences: { b: true } },
    });
    await pendingConfigOperations();
    expect(JSON.parse(await fs.readFile(store.paths.preferences, 'utf8'))).toEqual({ a: 1, b: 2 });
    await Promise.all([firstWrite, secondWrite]);
    expect(pendingConfigOperations()).toBeNull();
  });

  it('rejects an unregistered sender before accessing profile data', async () => {
    expect(() => store.load(registry, {})).toThrow('Cannot resolve chat storage');
    expect(() => store.save(registry, {}, { app: {} })).toThrow('Cannot resolve chat storage');
    expect(await fs.readdir(profile)).toEqual([]);
  });
});

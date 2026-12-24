import fs from 'node:fs';
import { createRequire } from 'node:module';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import SettingsCenter from '../../src/renderer/modules/SettingsCenter.js';

const require = createRequire(import.meta.url);
const ChatBoxSettingsManager = require('../../src/renderer/modules/ChatBoxSettingsManager');
const html = fs.readFileSync('src/renderer/index.html', 'utf8');
const parsed = new DOMParser().parseFromString(html, 'text/html');
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const el = id => document.getElementById(id);

function fixtureConfig(initial) {
  const values = { chatboxSettings: { ...initial } };
  return {
    values,
    get: (key, fallback) => (Object.hasOwn(values, key) ? values[key] : fallback),
    set: vi.fn(async (key, value) => {
      values[key] = value;
    }),
    saveConfig: vi.fn(async () => ({ success: true })),
  };
}

describe('Independent persistent memory and knowledge settings', () => {
  let center;
  let mgr;
  let config;
  let rows;
  let api;

  beforeEach(async () => {
    globalThis.requestAnimationFrame = cb => setTimeout(cb, 0);
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true)
    );
    document.body.innerHTML = [
      'settingsCenterModal',
      'multiAgentSettingsModal',
      'memorySettingsModal',
      'knowledgeSettingsModal',
    ]
      .map(id => parsed.getElementById(id).outerHTML)
      .join('\n');
    config = fixtureConfig({ longTermMemoryEnabled: false, longTermMemoryScope: 'project_only' });
    rows = [
      { id: 'm1', domain: 'memory', scope: 'global', category: 'preference', content: 'Prefer text', importance: 3 },
      { id: 'k1', domain: 'knowledge', scope: 'global', category: 'literature', content: 'Literature record' },
      { id: 'u1', domain: 'unclassified', scope: 'global', category: 'fact', content: 'Original legacy note' },
    ];
    api = {
      listLongTermMemories: vi.fn(async options => ({
        success: true,
        memories: rows.filter(row => row.domain === options.domain),
      })),
      clearLongTermMemories: vi.fn(async options => {
        rows = rows.filter(row => row.domain !== options.domain);
        return { success: true };
      }),
      classifyLongTermMemory: vi.fn(async options => {
        rows.find(row => row.id === options.id).domain = options.targetDomain;
        return { success: true };
      }),
      exportLongTermMemories: vi.fn(async () => ({ success: true })),
      importLongTermMemories: vi.fn(async () => ({ success: true })),
    };
    window.electronAPI = api;
    mgr = new ChatBoxSettingsManager(config);
    await mgr._initPromise;
    window.chatManager = { chatBoxSettingsManager: mgr };
    await import('../../src/renderer/modules/StorageMemorySettingsManager.js');
    window.storageMemorySettingsManager = new window.StorageMemorySettingsManager(config);
    center = new SettingsCenter().init();
    window.settingsCenter = center;
  });

  afterEach(() => {
    center?.destroy();
    delete window.settingsCenter;
    delete window.storageMemorySettingsManager;
    delete window.chatManager;
    delete window.electronAPI;
    document.body.innerHTML = '';
    document.body.className = '';
    vi.unstubAllGlobals();
  });

  it('migrates effective legacy settings on save, and resets only the selected domain', async () => {
    center.open('ai.memory');
    await flush();
    expect(center.activeHost).toBe('memory');
    expect(el('longTermMemoryEnabled').checked).toBe(false);
    expect(el('longTermMemoryScope').value).toBe('project_only');
    el('longTermMemoryEnabled').checked = true;
    el('longTermMemoryEnabled').dispatchEvent(new Event('change', { bubbles: true }));
    expect(config.values.chatboxSettings.longTermMemoryEnabled).toBe(false);
    expect(await center.saveAllDirtyHosts()).toBe(true);
    expect(config.values.chatboxSettings).toMatchObject({
      longTermMemoryEnabled: true,
      knowledgeBaseEnabled: false,
      knowledgeBaseScope: 'project_only',
    });

    center.open('ai.knowledge');
    await flush();
    expect(center.activeHost).toBe('knowledge');
    expect(el('knowledgeBaseEnabled').checked).toBe(false);
    expect(el('knowledgeBaseScope').value).toBe('project_only');
    el('knowledgeBaseEnabled').checked = true;
    el('knowledgeBaseEnabled').dispatchEvent(new Event('change', { bubbles: true }));
    el('knowledgeBaseScope').value = 'global_only';
    el('knowledgeBaseScope').dispatchEvent(new Event('change', { bubbles: true }));
    expect(await center.saveAllDirtyHosts()).toBe(true);
    expect(config.values.chatboxSettings).toMatchObject({
      longTermMemoryEnabled: true,
      longTermMemoryScope: 'project_only',
      knowledgeBaseEnabled: true,
      knowledgeBaseScope: 'global_only',
    });

    center.open('ai.memory');
    await flush();
    expect(await window.storageMemorySettingsManager.resetDomainSettings('memory')).toBe(true);
    expect(config.values.chatboxSettings).toMatchObject({
      longTermMemoryEnabled: true,
      longTermMemoryScope: 'global_and_project',
      knowledgeBaseScope: 'global_only',
    });
    expect(rows).toHaveLength(3);
  });

  it('keeps the settings draft dirty on persistence failure and saves both independent panes', async () => {
    center.open('ai.memory');
    await flush();
    el('longTermMemoryEnabled').checked = true;
    el('longTermMemoryEnabled').dispatchEvent(new Event('change', { bubbles: true }));
    config.saveConfig.mockResolvedValueOnce({ success: false });
    expect(await center.saveAllDirtyHosts()).toBe(false);
    expect(config.values.chatboxSettings.longTermMemoryEnabled).toBe(false);
    expect(center.dirtyHosts.has('memory')).toBe(true);

    center.open('ai.knowledge');
    await flush();
    el('knowledgeBaseScope').value = 'global_only';
    el('knowledgeBaseScope').dispatchEvent(new Event('change', { bubbles: true }));
    expect(await center.saveAllDirtyHosts()).toBe(true);
    expect(config.values.chatboxSettings).toMatchObject({
      longTermMemoryEnabled: true,
      longTermMemoryScope: 'project_only',
      knowledgeBaseEnabled: false,
      knowledgeBaseScope: 'global_only',
    });
    expect(center.dirtyHosts.size).toBe(0);
  });

  it('scopes clear, export, import and explicit legacy classification without marking settings dirty', async () => {
    center.open('ai.memory');
    await flush();
    expect(el('longTermMemoryList').textContent).toContain('Prefer text');
    expect(el('longTermMemoryList').textContent).not.toContain('Literature record');
    expect(el('legacyMemoryReviewList').textContent).toContain('Original legacy note');

    el('longTermMemoryInput').value = 'draft';
    el('longTermMemoryInput').dispatchEvent(new Event('input', { bubbles: true }));
    expect(center.dirtyHosts.size).toBe(0);
    el('exportLongTermMemoryBtn').click();
    el('importLegacyMemoriesBtn').click();
    await flush();
    expect(api.exportLongTermMemories).toHaveBeenCalledWith({ domain: 'memory', format: 'json' });
    expect(api.importLongTermMemories).toHaveBeenCalledWith({ domain: 'unclassified' });

    el('clearLongTermMemoryBtn').click();
    await flush();
    expect(api.clearLongTermMemories).toHaveBeenCalledWith({ domain: 'memory' });
    expect(rows.map(row => row.id)).toEqual(['k1', 'u1']);
    expect(el('legacyMemoryReviewList').textContent).toContain('Original legacy note');
    [...el('legacyMemoryReviewList').querySelectorAll('button')]
      .find(button => button.textContent === 'Assign to Knowledge Base')
      .click();
    await flush();
    expect(api.classifyLongTermMemory).toHaveBeenCalledWith({ id: 'u1', targetDomain: 'knowledge' });
    expect(rows.find(row => row.id === 'u1')).toMatchObject({ domain: 'knowledge', content: 'Original legacy note' });
    expect(el('legacyMemoryReviewList').textContent).not.toContain('Original legacy note');
    expect(center.dirtyHosts.size).toBe(0);
  });
});

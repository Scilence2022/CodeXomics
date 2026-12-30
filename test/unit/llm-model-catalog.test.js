/* eslint-disable no-new-func */
/**
 * The model catalog every picker builds from: friendly labels from the shipped
 * markup, custom models entered through "Other", and the ChatBox composer
 * picker that reports what Auto resolves to.
 */
import LLMConfigManagerClass from '../../src/renderer/modules/LLMConfigManager.js';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const read = relative => fs.readFileSync(path.join(process.cwd(), relative), 'utf-8');

new Function(read('src/renderer/modules/ChatModelSelector.js'))();
const ChatModelSelector = window.ChatModelSelector;

afterEach(() => {
  vi.restoreAllMocks();
});

function renderMarkup() {
  document.body.innerHTML = `
    <select id="anthropicModel">
      <option value="claude-sonnet-4.6">Claude Sonnet 4.6 (Balanced - $3/$15 per M)</option>
      <option value="claude-haiku-4.5">Claude Haiku 4.5 (Fast - $0.25/$1.25 per M)</option>
      <option value="other">Other (specify below)</option>
    </select>
    <select id="openaiModel">
      <option value="gpt-5.5">GPT-5.5 (Thinking / Standard - $5/$30 per M)</option>
      <option value="other">Other (specify below)</option>
    </select>
    <select id="mainProvider">
      <option value="auto">Auto</option>
      <option value="anthropic">Anthropic</option>
      <option value="openai">OpenAI</option>
    </select>
    <select id="mainModel"><option value="auto">Auto</option></select>
    <select id="chatModelSelect" disabled><option value="">Loading models…</option></select>
  `;
}

function createManager() {
  const manager = Object.create(LLMConfigManagerClass.prototype);
  manager.staticModelOptionsHtml = {};
  manager.providers = {
    anthropic: {
      name: 'Anthropic',
      enabled: true,
      model: 'claude-sonnet-4.6',
      availableModels: ['claude-sonnet-4.6', 'claude-haiku-4.5'],
    },
    openai: {
      name: 'OpenAI',
      enabled: true,
      model: 'my-finetuned-gpt',
      availableModels: ['gpt-5.5'],
    },
    google: { name: 'Google', enabled: false, model: 'gemini-3.5-flash', availableModels: ['gemini-3.5-flash'] },
  };
  manager.modelTypes = { main: { provider: 'anthropic', model: 'auto' }, task: { preferredProviders: ['anthropic'] } };
  return manager;
}

function createSettings(initial = {}) {
  const values = { chatboxLLMProvider: 'auto', chatboxLLMModel: 'auto', chatboxModelType: 'auto', ...initial };
  return {
    values,
    getSetting: (key, fallback) => (key in values ? values[key] : fallback),
    setSetting: vi.fn(async (key, value) => {
      values[key] = value;
      return true;
    }),
  };
}

describe('LLMConfigManager model catalog', () => {
  beforeEach(renderMarkup);

  it('labels models from the shipped markup and lists only enabled providers by default', () => {
    const catalog = createManager().getModelCatalog();

    expect(catalog.map(entry => entry.providerKey)).toEqual(['anthropic', 'openai']);
    const sonnet = catalog[0].models.find(model => model.id === 'claude-sonnet-4.6');
    expect(sonnet).toMatchObject({
      label: 'Claude Sonnet 4.6 (Balanced - $3/$15 per M)',
      shortLabel: 'Claude Sonnet 4.6',
      source: 'builtin',
    });
  });

  it('includes a provider default entered through "Other" as a custom model', () => {
    const openai = createManager()
      .getModelCatalog()
      .find(entry => entry.providerKey === 'openai');

    expect(openai.models.map(model => [model.id, model.source])).toEqual([
      ['gpt-5.5', 'builtin'],
      ['my-finetuned-gpt', 'custom'],
    ]);
  });

  it('includes disabled providers only on request', () => {
    const catalog = createManager().getModelCatalog({ includeDisabled: true });
    expect(catalog.find(entry => entry.providerKey === 'google')).toMatchObject({ enabled: false });
  });

  it('marks models from a provider refresh as remote and keeps shipped labels for them', () => {
    const manager = createManager();
    manager.providers.anthropic.modelsSource = 'remote';
    manager.providers.anthropic.availableModels = ['claude-sonnet-4.6', 'claude-new-model'];

    const models = manager.getModelCatalog().find(entry => entry.providerKey === 'anthropic').models;
    expect(models[0]).toMatchObject({ shortLabel: 'Claude Sonnet 4.6', source: 'remote' });
    expect(models[1]).toMatchObject({ id: 'claude-new-model', label: 'claude-new-model', source: 'remote' });
  });

  it('builds the Default Model tab from the same catalog', () => {
    const manager = createManager();
    manager.showProviderWarning = vi.fn();
    document.getElementById('mainProvider').value = 'openai';

    manager.updateModelTypeOptions('main');

    const options = Array.from(document.getElementById('mainModel').options).map(option => [
      option.value,
      option.textContent,
    ]);
    expect(options).toEqual([
      ['auto', 'Auto (Use provider default)'],
      ['gpt-5.5', 'GPT-5.5 (Thinking / Standard - $5/$30 per M)'],
      ['my-finetuned-gpt', 'my-finetuned-gpt (custom)'],
      ['custom', 'Custom Model Name'],
    ]);
  });
});

describe('ChatModelSelector', () => {
  beforeEach(renderMarkup);

  async function createSelector(settingsValues) {
    const llmConfigManager = createManager();
    const chatBoxSettingsManager = createSettings(settingsValues);
    const selector = new ChatModelSelector({ llmConfigManager, chatBoxSettingsManager });
    await selector.ready;
    return { selector, llmConfigManager, chatBoxSettingsManager };
  }

  it.each(['providers', 'chatbox'])('waits for the saved selection when %s loads first', async first => {
    const llmConfigManager = createManager();
    let finishProviders;
    let finishChatbox;
    llmConfigManager.waitForInitialization = () =>
      new Promise(resolve => {
        finishProviders = resolve;
      });
    const chatManager = {
      llmConfigManager,
      chatSettingsReady: new Promise(resolve => {
        finishChatbox = resolve;
      }),
    };
    const saved = createSettings({ chatboxLLMProvider: 'openai', chatboxLLMModel: 'gpt-5.5' });
    const loadChatbox = () => {
      chatManager.chatBoxSettingsManager = saved;
      finishChatbox();
    };

    const selector = new ChatModelSelector(chatManager);
    const select = document.getElementById('chatModelSelect');
    const [loadFirst, loadLast] =
      first === 'providers' ? [finishProviders, loadChatbox] : [loadChatbox, finishProviders];
    loadFirst();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(select.disabled).toBe(true);
    expect(select.value).toBe('');

    loadLast();
    await selector.ready;
    expect(select.disabled).toBe(false);
    expect(select.value).toBe('openai::gpt-5.5');
    select.focus();
    select.dispatchEvent(new MouseEvent('mousedown'));
    expect(select.value).toBe('openai::gpt-5.5');
    expect(saved.setSetting).not.toHaveBeenCalled();
  });

  it('opens provider settings from the menu header without changing the model', async () => {
    document.body.innerHTML += `
      <div id="chatModelMenu">
        <button id="chatModelMenuTrigger"><span id="chatModelTriggerLabel"></span></button>
        <div id="chatModelMenuPopover" hidden></div>
      </div>`;
    const { selector, chatBoxSettingsManager } = await createSelector();
    const open = vi.fn();
    vi.stubGlobal('settingsCenter', { open });
    try {
      selector.menuTrigger.click();
      selector.menuPopover.querySelector('.chat-model-menu-header button').click();
      expect(open).toHaveBeenCalledWith('ai.providers');
      expect(selector.menuPopover.hidden).toBe(true);
      expect(selector.menuTrigger.getAttribute('aria-expanded')).toBe('false');
      expect(chatBoxSettingsManager.setSetting).not.toHaveBeenCalled();
    } finally {
      selector.destroy();
      vi.unstubAllGlobals();
    }
  });

  it('names the model Auto resolves to', async () => {
    const { selector } = await createSelector();
    const auto = selector.select.querySelector('option[value="auto::auto"]');

    expect(auto.textContent).toBe('Auto · Claude Sonnet 4.6');
    expect(auto.title).toContain('Anthropic / Claude Sonnet 4.6 (Balanced - $3/$15 per M)');
  });

  it('shows short labels, with the full label and id in the tooltip', async () => {
    const { selector } = await createSelector();
    const option = selector.select.querySelector('option[value="anthropic::claude-haiku-4.5"]');

    expect(option.textContent).toBe('Claude Haiku 4.5');
    expect(option.title).toBe('Claude Haiku 4.5 (Fast - $0.25/$1.25 per M) — claude-haiku-4.5');
  });

  it('offers custom models and keeps a stored model a refresh dropped', async () => {
    const { selector } = await createSelector({ chatboxLLMProvider: 'anthropic', chatboxLLMModel: 'claude-retired' });

    expect(selector.select.querySelector('option[value="openai::my-finetuned-gpt"]').textContent).toBe(
      'my-finetuned-gpt (custom)'
    );
    expect(selector.select.value).toBe('anthropic::claude-retired');
  });

  it('falls back to Auto when the stored provider is disabled', async () => {
    const { selector } = await createSelector({ chatboxLLMProvider: 'google', chatboxLLMModel: 'gemini-3.5-flash' });
    expect(selector.select.value).toBe('auto::auto');
  });

  it('persists a selection as provider and model settings', async () => {
    const { selector, chatBoxSettingsManager } = await createSelector();
    selector.select.value = 'openai::gpt-5.5';

    await selector.applySelection();

    expect(chatBoxSettingsManager.values).toMatchObject({ chatboxLLMProvider: 'openai', chatboxLLMModel: 'gpt-5.5' });
  });

  it('rebuilds when the LLM configuration is saved', async () => {
    const { selector, llmConfigManager } = await createSelector();
    llmConfigManager.providers.google.enabled = true;

    window.dispatchEvent(new CustomEvent('llmConfigurationChanged'));

    expect(selector.select.querySelector('option[value="google::gemini-3.5-flash"]')).not.toBeNull();
  });

  it('supports binding to a custom select element and detaches cleanly on destroy()', async () => {
    document.body.innerHTML += '<select id="benchmarkModelSelect" disabled></select>';
    const llmConfigManager = createManager();
    const chatBoxSettingsManager = createSettings({ chatboxLLMProvider: 'openai', chatboxLLMModel: 'gpt-5.5' });
    const selector = new ChatModelSelector(
      { llmConfigManager, chatBoxSettingsManager },
      { selectId: 'benchmarkModelSelect', reasoningSelectId: null, reasoningPickerId: null }
    );
    await selector.ready;

    const benchSelect = document.getElementById('benchmarkModelSelect');
    expect(selector.select).toBe(benchSelect);
    expect(benchSelect.disabled).toBe(false);
    expect(benchSelect.value).toBe('openai::gpt-5.5');

    benchSelect.value = 'anthropic::claude-haiku-4.5';
    benchSelect.dispatchEvent(new Event('change'));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(chatBoxSettingsManager.values).toMatchObject({
      chatboxLLMProvider: 'anthropic',
      chatboxLLMModel: 'claude-haiku-4.5',
    });

    const refreshSpy = vi.spyOn(selector, 'refresh');
    selector.destroy();
    window.dispatchEvent(new CustomEvent('chatbox-settingsChanged'));
    window.dispatchEvent(new CustomEvent('llmConfigurationChanged'));
    expect(refreshSpy).not.toHaveBeenCalled();
  });

  it('uses updateSettings atomically when available so provider and model persist together', async () => {
    const llmConfigManager = createManager();
    const values = { chatboxLLMProvider: 'openai', chatboxLLMModel: 'gpt-5.5' };
    const chatBoxSettingsManager = {
      values,
      getSetting: (key, fallback) => (key in values ? values[key] : fallback),
      setSetting: vi.fn(),
      updateSettings: vi.fn(async patch => {
        Object.assign(values, patch);
        return true;
      }),
    };
    const selector = new ChatModelSelector({ llmConfigManager, chatBoxSettingsManager });
    await selector.ready;

    selector.select.value = 'anthropic::claude-haiku-4.5';
    await selector.applySelection();

    expect(chatBoxSettingsManager.updateSettings).toHaveBeenCalledTimes(1);
    expect(chatBoxSettingsManager.updateSettings).toHaveBeenCalledWith({
      chatboxLLMProvider: 'anthropic',
      chatboxLLMModel: 'claude-haiku-4.5',
    });
    expect(chatBoxSettingsManager.setSetting).not.toHaveBeenCalled();
  });

  it('flushes configManager.saveConfig before broadcasting chatbox-settingsChanged', async () => {
    new Function(read('src/renderer/modules/chat/AgentExecutionSettings.js'))();
    const ChatBoxSettingsManagerSrc = read('src/renderer/modules/ChatBoxSettingsManager.js');
    const ChatBoxSettingsManager = new Function(`${ChatBoxSettingsManagerSrc}\nreturn ChatBoxSettingsManager;`)();

    const order = [];
    const mockConfigManager = {
      waitForInit: async () => {},
      get: (_key, fallback) => fallback,
      set: vi.fn(async () => {
        order.push('set');
      }),
      saveConfig: vi.fn(async () => {
        order.push('saveConfig');
      }),
    };
    const prevIpc = window.ipcRenderer;
    window.ipcRenderer = {
      invoke: vi.fn(async channel => {
        order.push(`ipc:${channel}`);
        return { success: true };
      }),
    };
    const onSettingsChanged = () => order.push('event:chatbox-settingsChanged');
    window.addEventListener('chatbox-settingsChanged', onSettingsChanged);
    try {
      const manager = new ChatBoxSettingsManager(mockConfigManager);
      await manager.updateSettings({ chatboxLLMProvider: 'anthropic', chatboxLLMModel: 'claude-haiku-4.5' });

      expect(mockConfigManager.saveConfig).toHaveBeenCalledTimes(1);
      const saveIdx = order.indexOf('saveConfig');
      const eventIdx = order.indexOf('event:chatbox-settingsChanged');
      const ipcIdx = order.indexOf('ipc:workspace-chat:broadcast-config-changed');
      expect(saveIdx).toBeGreaterThanOrEqual(0);
      expect(eventIdx).toBeGreaterThan(saveIdx);
      expect(ipcIdx).toBeGreaterThan(saveIdx);
    } finally {
      window.removeEventListener('chatbox-settingsChanged', onSettingsChanged);
      window.ipcRenderer = prevIpc;
    }
  });
});

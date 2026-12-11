/* eslint-disable no-new-func */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const CONFIG_MANAGER_PATH = path.join(process.cwd(), 'src/renderer/modules/ConfigManager.js');
const LLM_CONFIG_MANAGER_PATH = path.join(process.cwd(), 'src/renderer/modules/LLMConfigManager.js');

function loadConfigManager() {
  const code = fs.readFileSync(CONFIG_MANAGER_PATH, 'utf-8');
  // Simple injection of dummy/mock dependencies if needed, or class instantiation
  const fn = new Function(`${code}; return ConfigManager;`);
  return fn();
}

function loadLLMConfigManager() {
  const code = fs.readFileSync(LLM_CONFIG_MANAGER_PATH, 'utf-8');
  const fn = new Function(`${code}; return LLMConfigManager;`);
  return fn();
}

describe('MiniMax Provider Configuration', () => {
  let ConfigManagerClass;
  let LLMConfigManagerClass;

  beforeAll(() => {
    ConfigManagerClass = loadConfigManager();
    LLMConfigManagerClass = loadLLMConfigManager();
  });

  it('ConfigManager should include minimax and minimax_cn default configurations', () => {
    const configManager = new ConfigManagerClass();
    const defaultConfig = configManager.getDefaultConfig();

    expect(defaultConfig.llm.providers.minimax).toBeDefined();
    expect(defaultConfig.llm.providers.minimax.name).toBe('MiniMax (Global)');
    expect(defaultConfig.llm.providers.minimax.baseUrl).toBe('https://api.minimax.io/v1');
    expect(defaultConfig.llm.providers.minimax.model).toBe('MiniMax-M2.7');

    expect(defaultConfig.llm.providers.minimax_cn).toBeDefined();
    expect(defaultConfig.llm.providers.minimax_cn.name).toBe('MiniMax CN');
    expect(defaultConfig.llm.providers.minimax_cn.baseUrl).toBe('https://api.minimaxi.com/v1');
    expect(defaultConfig.llm.providers.minimax_cn.model).toBe('MiniMax-M2.7');
  });

  it('LLMConfigManager should include minimax and minimax_cn definitions', () => {
    const mockGenomeBrowser = {};
    const mockConfigManager = {
      get: () => null,
      set: () => null,
    };

    // Instantiate LLMConfigManager with mock genomeBrowser and configManager
    const llmConfigManager = new LLMConfigManagerClass(mockGenomeBrowser, mockConfigManager);

    expect(llmConfigManager.providers.minimax).toBeDefined();
    expect(llmConfigManager.providers.minimax.name).toBe('MiniMax (Global)');
    expect(llmConfigManager.providers.minimax.baseUrl).toBe('https://api.minimax.io/v1');

    expect(llmConfigManager.providers.minimax_cn).toBeDefined();
    expect(llmConfigManager.providers.minimax_cn.name).toBe('MiniMax CN');
    expect(llmConfigManager.providers.minimax_cn.baseUrl).toBe('https://api.minimaxi.com/v1');
  });

  it('LLMConfigManager should have minimax and minimax_cn modelTypes configuration', () => {
    const mockGenomeBrowser = {};
    const llmConfigManager = new LLMConfigManagerClass(mockGenomeBrowser, null);

    // Check reasoning task type
    expect(llmConfigManager.modelTypes.reasoning.preferredProviders).toContain('minimax');
    expect(llmConfigManager.modelTypes.reasoning.preferredProviders).toContain('minimax_cn');
    expect(llmConfigManager.modelTypes.reasoning.preferredModels.minimax).toBe('MiniMax-M2.7');
    expect(llmConfigManager.modelTypes.reasoning.preferredModels.minimax_cn).toBe('MiniMax-M2.7');

    // Check task type
    expect(llmConfigManager.modelTypes.task.preferredProviders).toContain('minimax');
    expect(llmConfigManager.modelTypes.task.preferredProviders).toContain('minimax_cn');
    expect(llmConfigManager.modelTypes.task.preferredModels.minimax).toBe('MiniMax-M2.7');
    expect(llmConfigManager.modelTypes.task.preferredModels.minimax_cn).toBe('MiniMax-M2.7');

    // Check code type
    expect(llmConfigManager.modelTypes.code.preferredProviders).toContain('minimax');
    expect(llmConfigManager.modelTypes.code.preferredProviders).toContain('minimax_cn');
    expect(llmConfigManager.modelTypes.code.preferredModels.minimax).toBe('MiniMax-M2.7');
    expect(llmConfigManager.modelTypes.code.preferredModels.minimax_cn).toBe('MiniMax-M2.7');
  });

  it('LLMConfigManager should have connection test methods for MiniMax', () => {
    const mockGenomeBrowser = {};
    const llmConfigManager = new LLMConfigManagerClass(mockGenomeBrowser, null);

    expect(typeof llmConfigManager.testMinimax).toBe('function');
    expect(typeof llmConfigManager.testMinimax_cn).toBe('function');
  });

  it('LLMConfigManager should have send message methods for MiniMax', () => {
    const mockGenomeBrowser = {};
    const llmConfigManager = new LLMConfigManagerClass(mockGenomeBrowser, null);

    expect(typeof llmConfigManager.sendMinimaxMessage).toBe('function');
    expect(typeof llmConfigManager.sendMinimaxMessageWithHistory).toBe('function');
    expect(typeof llmConfigManager.sendMinimax_cnMessage).toBe('function');
    expect(typeof llmConfigManager.sendMinimax_cnMessageWithHistory).toBe('function');
  });
});

describe('Provider enablement', () => {
  let LLMConfigManagerClass;

  beforeAll(() => {
    LLMConfigManagerClass = loadLLMConfigManager();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const makeManager = () => new LLMConfigManagerClass({}, { get: () => null, set: () => null });

  it('derives enabled from required fields when no checkbox exists (headless)', () => {
    const llmConfigManager = makeManager();

    expect(llmConfigManager.resolveProviderEnabled('openai', { apiKey: 'sk-test', model: 'gpt-5.5' })).toBe(true);
    expect(llmConfigManager.resolveProviderEnabled('openai', { apiKey: '', model: 'gpt-5.5' })).toBe(false);
    expect(llmConfigManager.resolveProviderEnabled('openai', { apiKey: 'sk-test', model: '' })).toBe(false);
    // The Custom Endpoint provider needs no API key
    expect(llmConfigManager.resolveProviderEnabled('local', { apiKey: '', model: 'qwen3:8b' })).toBe(true);
  });

  it('follows the Enabled checkbox once the provider tab has one', () => {
    const llmConfigManager = makeManager();
    const checkbox = { checked: false };
    vi.spyOn(document, 'getElementById').mockImplementation(id => (id === 'openaiEnabled' ? checkbox : null));

    const configured = { apiKey: 'sk-test', model: 'gpt-5.5' };
    expect(llmConfigManager.resolveProviderEnabled('openai', configured)).toBe(false);

    checkbox.checked = true;
    expect(llmConfigManager.resolveProviderEnabled('openai', configured)).toBe(true);
    // Required fields still gate the checkbox: enabled without a key does nothing
    expect(llmConfigManager.resolveProviderEnabled('openai', { apiKey: '', model: 'gpt-5.5' })).toBe(false);
  });

  it('excludes disabled providers from the ChatBox model catalog', () => {
    const llmConfigManager = makeManager();
    llmConfigManager.providers.openai.apiKey = 'sk-test';
    llmConfigManager.providers.openai.model = 'gpt-5.5';
    llmConfigManager.providers.openai.enabled = true;
    llmConfigManager.providers.anthropic.apiKey = 'sk-ant-test';
    llmConfigManager.providers.anthropic.model = 'claude-sonnet-4-6';
    llmConfigManager.providers.anthropic.enabled = false;

    const catalogKeys = llmConfigManager.getModelCatalog().map(entry => entry.providerKey);
    expect(catalogKeys).toContain('openai');
    expect(catalogKeys).not.toContain('anthropic');
  });
});

describe('Model enablement', () => {
  let LLMConfigManagerClass;

  beforeAll(() => {
    LLMConfigManagerClass = loadLLMConfigManager();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const makeManager = () => new LLMConfigManagerClass({}, { get: () => null, set: () => null });

  const managerWithOpenAIModels = () => {
    const llmConfigManager = makeManager();
    llmConfigManager.providers.openai.enabled = true;
    llmConfigManager.providers.openai.availableModels = ['gpt-5.5', 'gpt-5.5-instant'];
    llmConfigManager.providers.openai.model = 'gpt-5.5';
    return llmConfigManager;
  };

  it('omits models listed in disabledModels from the ChatBox catalog', () => {
    const llmConfigManager = managerWithOpenAIModels();
    llmConfigManager.providers.openai.disabledModels = ['gpt-5.5-instant'];

    const entry = llmConfigManager.getModelCatalog().find(item => item.providerKey === 'openai');
    expect(entry.models.map(model => model.id)).toEqual(['gpt-5.5']);
  });

  it('keeps disabled models in the settings catalog (includeDisabled)', () => {
    const llmConfigManager = managerWithOpenAIModels();
    llmConfigManager.providers.openai.disabledModels = ['gpt-5.5-instant'];

    const entry = llmConfigManager
      .getModelCatalog({ includeDisabled: true })
      .find(item => item.providerKey === 'openai');
    expect(entry.models.map(model => model.id)).toEqual(['gpt-5.5', 'gpt-5.5-instant']);
  });

  it('drops a ChatBox selection whose model has since been disabled', () => {
    const llmConfigManager = managerWithOpenAIModels();
    llmConfigManager.providers.openai.disabledModels = ['gpt-5.5-instant'];

    const entry = llmConfigManager
      .getModelCatalog({ extraModels: { openai: ['gpt-5.5-instant'] } })
      .find(item => item.providerKey === 'openai');
    expect(entry.models.map(model => model.id)).toEqual(['gpt-5.5']);
  });

  it('stores unchecked checkboxes as the disabledModels list on save', () => {
    const llmConfigManager = managerWithOpenAIModels();
    const container = {
      querySelectorAll: () => [
        { dataset: { model: 'gpt-5.5' }, checked: true },
        { dataset: { model: 'gpt-5.5-instant' }, checked: false },
      ],
    };
    vi.spyOn(document, 'getElementById').mockImplementation(id => (id === 'openaiEnabledModels' ? container : null));

    llmConfigManager.syncDisabledModelsFromForm('openai');
    expect(llmConfigManager.providers.openai.disabledModels).toEqual(['gpt-5.5-instant']);
  });
});

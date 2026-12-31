/**
 * Verifies that the Anthropic/Claude provider has been removed from CodeXomics
 * and that persisted configurations referencing it migrate cleanly on load.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const LLMConfigManager = require('../../src/renderer/modules/LLMConfigManager.js');
const ChatBoxSettingsManager = require('../../src/renderer/modules/ChatBoxSettingsManager.js');

describe('Removed Anthropic/Claude provider cleanup', () => {
  it('omits Anthropic from built-in providers, OpenRouter defaults, and settings markup', () => {
    const manager = new LLMConfigManager({}, null);
    expect(manager.providers.anthropic).toBeUndefined();
    expect(manager.providers.openrouter.availableModels.some(id => id.startsWith('anthropic/'))).toBe(false);

    const markup = fs.readFileSync(path.join(process.cwd(), 'src/renderer/index.html'), 'utf-8');
    expect(markup).not.toContain('data-provider="anthropic"');
    expect(markup).not.toContain('id="anthropic-config"');
    expect(markup).not.toContain('anthropic/claude-');
  });

  it('drops persisted Anthropic provider entries and resets modelTypes pointing at it', () => {
    const saved = {
      providers: {
        anthropic: { name: 'Anthropic', apiKey: 'sk-ant-legacy', enabled: true, model: 'claude-sonnet-4-6' },
        openai: { name: 'OpenAI', apiKey: 'sk-test', enabled: true, model: 'gpt-5.5' },
      },
      modelTypes: {
        main: { provider: 'anthropic', model: 'claude-sonnet-4-6' },
        task: {
          provider: 'auto',
          model: 'auto',
          preferredProviders: ['anthropic', 'openai'],
          preferredModels: { anthropic: 'claude-sonnet-4-6', openai: 'gpt-5.5' },
        },
      },
    };
    const manager = new LLMConfigManager({}, { get: (key, fallback) => (key === 'llm' ? saved : fallback) });

    manager.loadConfiguration();

    expect(manager.providers.anthropic).toBeUndefined();
    expect(manager.providers.openai.enabled).toBe(true);
    expect(manager.modelTypes.main).toEqual({ provider: 'auto', model: 'auto' });
    expect(manager.modelTypes.task.preferredProviders).toEqual(['openai']);
    expect(manager.modelTypes.task.preferredModels).toEqual({ openai: 'gpt-5.5' });
  });

  it('resets persisted ChatBox and agent provider overrides pointing at Anthropic', async () => {
    const saved = {
      chatboxLLMProvider: 'anthropic',
      chatboxLLMModel: 'claude-sonnet-4-6',
      agentLLMProvider: 'anthropic',
      agentLLMModel: 'claude-opus-4-7',
    };
    const configManager = {
      get: (key, fallback) => (key === 'chatboxSettings' ? saved : fallback),
      set: async () => {},
    };
    const settings = new ChatBoxSettingsManager(configManager);
    await settings._initPromise;

    expect(settings.getSetting('chatboxLLMProvider')).toBe('auto');
    expect(settings.getSetting('chatboxLLMModel')).toBe('auto');
    expect(settings.getSetting('agentLLMProvider')).toBe('auto');
    expect(settings.getSetting('agentLLMModel')).toBe('auto');
  });
});

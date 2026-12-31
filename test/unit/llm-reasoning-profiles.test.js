/* eslint-disable no-new-func */
/**
 * The ChatBox thinking level: which models expose one, how each provider
 * spells it in the request, and the composer control that sets it.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const LLMReasoningProfiles = require('../../src/renderer/modules/LLMReasoningProfiles.js');
const LLMConfigManager = require('../../src/renderer/modules/LLMConfigManager.js');
const { createAgentLoopHarness } = require('../helpers/agent-loop-harness.js');

new Function(fs.readFileSync(path.join(process.cwd(), 'src/renderer/modules/ChatModelSelector.js'), 'utf-8'))();
const ChatModelSelector = window.ChatModelSelector;

const createManager = (chatboxSettings = {}) =>
  new LLMConfigManager({}, { get: (key, fallback) => (key === 'chatboxSettings' ? chatboxSettings : fallback) });

const history = [
  { role: 'system', content: 'You are CodeXomics.' },
  { role: 'user', content: 'jump to lysC' },
];

describe('which models expose a thinking control', () => {
  it.each([
    ['google', 'gemini-3.1-pro', ['low', 'medium', 'high']],
    ['google', 'gemini-3.5-flash', ['off', 'low', 'medium', 'high']],
    ['openai', 'gpt-5.5', ['low', 'medium', 'high']],
    ['deepseek', 'deepseek-chat', ['off', 'low', 'medium', 'high']],
    ['deepseek', 'deepseek-reasoner', ['low', 'medium', 'high']],
    ['glm', 'glm-4.6', ['off', 'low', 'medium', 'high']],
    ['glm', 'glm-5', ['off', 'low', 'medium', 'high']],
    ['qwen', 'qwen3.5-plus', ['off', 'low', 'medium', 'high']],
    ['zhongkeyu', 'deepseek-v4.1-flash', ['off', 'low', 'medium', 'high']],
    ['zhongkeyu', 'gpt-5.6-sol', ['low', 'medium', 'high']],
    ['siliconflow', 'Qwen/Qwen3.5-39B-A17B', ['off', 'low', 'medium', 'high']],
    ['openrouter', 'openai/gpt-5.5', ['off', 'low', 'medium', 'high']],
  ])('%s %s offers %j', (providerKey, model, levels) => {
    expect(LLMReasoningProfiles.getProfile(providerKey, model).levels).toEqual(levels);
  });

  it.each([
    ['openai', 'gpt-5.5-instant'],
    ['openai', 'gpt-realtime-2'],
    ['zhongkeyu', 'some-chat-model'],
    ['siliconflow', 'Qwen/Qwen3-235B-A22B-Thinking-2507'],
    ['minimax', 'MiniMax-M2.7'],
    ['local', 'qwen3:8b'],
  ])('%s %s has none the app can set', (providerKey, model) => {
    expect(LLMReasoningProfiles.getProfile(providerKey, model)).toBeNull();
  });

  it('treats a level the model does not accept as the default', () => {
    expect(LLMReasoningProfiles.resolveLevel('google', 'gemini-3.1-pro', 'off')).toBe('default');
    expect(LLMReasoningProfiles.resolveLevel('google', 'gemini-3.1-pro', 'high')).toBe('high');
    expect(LLMReasoningProfiles.resolveLevel('google', 'gemini-3.1-pro', 'bogus')).toBe('default');
  });
});

describe('OpenAI-compatible requests', () => {
  const build = (providerKey, model, reasoningEffort) =>
    createManager().buildOpenAICompatiblePayload({ model }, history, { reasoningEffort }, {}, providerKey);

  it('sends reasoning_effort to an OpenAI reasoning model with its token parameter', () => {
    const payload = build('openai', 'gpt-5.5', 'low');
    expect(payload.reasoning_effort).toBe('low');
    expect(payload.max_completion_tokens).toBe(8192);
    expect(payload).not.toHaveProperty('max_tokens');
    expect(payload).not.toHaveProperty('temperature');
  });

  it('leaves a non-reasoning model and the default level untouched', () => {
    expect(build('openai', 'gpt-5.5-instant', 'high')).not.toHaveProperty('reasoning_effort');
    const payload = build('openai', 'gpt-5.5', 'default');
    expect(payload).not.toHaveProperty('reasoning_effort');
    expect(payload).toHaveProperty('max_tokens');
  });

  it('maps the level onto OpenRouter, DeepSeek and SiliconFlow', () => {
    expect(build('openrouter', 'openai/gpt-5.5', 'off').reasoning).toEqual({ enabled: false });
    expect(build('openrouter', 'openai/gpt-5.5', 'medium').reasoning).toEqual({ effort: 'medium' });
    expect(build('deepseek', 'deepseek-chat', 'high')).toMatchObject({
      thinking: { type: 'enabled' },
      reasoning_effort: 'high',
    });
    const off = build('deepseek', 'deepseek-chat', 'off');
    expect(off.thinking).toEqual({ type: 'disabled' });
    expect(off).not.toHaveProperty('reasoning_effort');
    expect(build('deepseek', 'deepseek-reasoner', 'off')).not.toHaveProperty('thinking');
    expect(build('deepseek', 'deepseek-reasoner', 'low')).toMatchObject({ reasoning_effort: 'low' });
    expect(build('siliconflow', 'Qwen/Qwen3-8B', 'low')).toMatchObject({
      enable_thinking: true,
      thinking_budget: 2048,
    });
    expect(build('siliconflow', 'Qwen/Qwen3-8B', 'off')).toMatchObject({ enable_thinking: false });
    expect(build('glm', 'glm-4.6', 'high').thinking).toEqual({ type: 'enabled' });
    expect(build('glm', 'glm-4.6', 'off').thinking).toEqual({ type: 'disabled' });
    expect(build('qwen', 'qwen3.5-plus', 'medium')).toMatchObject({
      enable_thinking: true,
      thinking_budget: 4096,
    });
    expect(build('qwen', 'qwen3.5-plus', 'off')).toMatchObject({ enable_thinking: false });
  });

  it('maps a relay by model family', () => {
    expect(build('zhongkeyu', 'deepseek-v4.1-flash', 'medium')).toMatchObject({
      thinking: { type: 'enabled' },
      reasoning_effort: 'medium',
      max_tokens: 12288,
    });
    expect(build('zhongkeyu', 'deepseek-v4.1-flash', 'off').thinking).toEqual({ type: 'disabled' });
    // A relay keeps max_tokens; only OpenAI's own API wants max_completion_tokens.
    expect(build('zhongkeyu', 'gpt-5.6-sol', 'low')).toMatchObject({ reasoning_effort: 'low', max_tokens: 8192 });
  });

  it('applies the level to the streaming request too', () => {
    const payload = createManager().buildOpenAICompatiblePayload(
      { model: 'gpt-5.5' },
      history,
      { reasoningEffort: 'high' },
      { stream: true },
      'openai'
    );
    expect(payload).toMatchObject({ stream: true, reasoning_effort: 'high' });
  });
});

describe('Gemini requests', () => {
  const build = (model, reasoningEffort) => createManager().buildGooglePayload({ model }, history, { reasoningEffort });

  it('sends a thinking level to Gemini 3 and a token budget to Gemini 2.5', () => {
    expect(build('gemini-3.1-pro', 'high').generationConfig.thinkingConfig).toEqual({
      thinkingLevel: 'high',
      includeThoughts: true,
    });
    expect(build('gemini-2.5-pro', 'low').generationConfig.thinkingConfig).toEqual({
      thinkingBudget: 2048,
      includeThoughts: true,
    });
  });

  it('turns thinking off only where the model allows it', () => {
    expect(build('gemini-2.5-flash', 'off').generationConfig.thinkingConfig).toEqual({ thinkingBudget: 0 });
    expect(build('gemini-3.5-flash', 'off').generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'minimal' });
    expect(build('gemini-3.1-pro', 'off').generationConfig).not.toHaveProperty('thinkingConfig');
  });
});

describe('output token sizing', () => {
  it('raises the configured limit while thinking and reserves it for trimming', () => {
    const manager = createManager({ chatboxLLMMaxTokens: 4000 });
    expect(manager.getRequestOutputTokens('google', 'gemini-3.5-flash', 'default')).toBe(4000);
    expect(manager.getRequestOutputTokens('google', 'gemini-3.5-flash', 'medium')).toBe(12288);
    expect(manager.getRequestOutputTokens('local', 'qwen3:8b', 'high', { baseUrl: 'http://example' })).toBe(4000);
  });

  it('keeps a configured limit that is already higher', () => {
    const manager = createManager({ chatboxLLMMaxTokens: 30000 });
    expect(manager.getRequestOutputTokens('google', 'gemini-3.5-flash', 'high')).toBe(30000);
  });
});

describe('the ChatBox request', () => {
  it('carries the thinking level from ChatBox settings', async () => {
    const harness = createAgentLoopHarness({ responses: ['Done.'] });
    harness.chatManager.chatBoxSettingsManager = {
      getSetting: (key, fallback) => (key === 'chatboxReasoningEffort' ? 'high' : fallback),
    };

    await harness.send('what is lysC?');

    expect(harness.lastOptions.reasoningEffort).toBe('high');
  });

  it('preserves the configured thinking level during benchmarks', async () => {
    const harness = createAgentLoopHarness({ responses: ['Done.'] });
    harness.chatManager.chatBoxSettingsManager = {
      getSetting: (key, fallback) => (key === 'chatboxReasoningEffort' ? 'high' : fallback),
    };
    harness.chatManager.benchmarkAutomationActive = true;

    await harness.send('what is lysC?');

    expect(harness.lastOptions.reasoningEffort).toBe('high');
  });
});

describe('ChatBox thinking control', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <select id="chatModelSelect"><option value="auto::auto">Auto</option></select>
      <div id="chatReasoningPicker" hidden><select id="chatReasoningSelect"></select></div>
    `;
  });

  async function createSelector(settingsValues = {}) {
    const llmConfigManager = createManager();
    llmConfigManager.providers.google.enabled = true;
    llmConfigManager.providers.google.apiKey = 'test';
    llmConfigManager.providers.local.enabled = true;
    llmConfigManager.modelTypes.main = { provider: 'google', model: 'auto' };
    const values = {
      chatboxLLMProvider: 'auto',
      chatboxLLMModel: 'auto',
      chatboxReasoningEffort: 'default',
      ...settingsValues,
    };
    const chatBoxSettingsManager = {
      values,
      getSetting: (key, fallback) => (key in values ? values[key] : fallback),
      setSetting: vi.fn(async (key, value) => {
        values[key] = value;
      }),
    };
    const selector = new ChatModelSelector({ llmConfigManager, chatBoxSettingsManager });
    await selector.ready;
    return {
      selector,
      chatBoxSettingsManager,
      llmConfigManager,
    };
  }

  const options = select => Array.from(select.options).map(option => [option.value, option.disabled]);

  it('appears for a model with a thinking control and offers its levels', async () => {
    const { selector } = await createSelector();

    expect(document.getElementById('chatReasoningPicker').hidden).toBe(false);
    expect(options(selector.reasoningSelect)).toEqual([
      ['default', false],
      ['off', false],
      ['low', false],
      ['medium', false],
      ['high', false],
    ]);
  });

  it('greys out a level the model refuses and says the saved one does not apply', async () => {
    const { selector } = await createSelector({
      chatboxLLMProvider: 'google',
      chatboxLLMModel: 'gemini-3.1-pro',
      chatboxReasoningEffort: 'off',
    });

    expect(options(selector.reasoningSelect)[1]).toEqual(['off', true]);
    expect(selector.reasoningSelect.value).toBe('default');
    expect(selector.reasoningSelect.title).toContain('does not apply');
  });

  it('shows as fixed, and says why, for a model without one', async () => {
    const { selector } = await createSelector({ chatboxLLMProvider: 'local', chatboxLLMModel: 'qwen3:8b' });

    expect(document.getElementById('chatReasoningPicker').hidden).toBe(false);
    expect(selector.reasoningSelect.disabled).toBe(true);
    expect(selector.reasoningSelect.options[0].textContent).toBe('Thinking: fixed');
    expect(selector.reasoningSelect.title).toContain('qwen3:8b has no thinking level');
  });

  it('is enabled again once a model with a thinking control is selected', async () => {
    const { selector, chatBoxSettingsManager } = await createSelector({
      chatboxLLMProvider: 'local',
      chatboxLLMModel: 'qwen3:8b',
    });
    chatBoxSettingsManager.values.chatboxLLMProvider = 'google';
    chatBoxSettingsManager.values.chatboxLLMModel = 'gemini-3.5-flash';

    selector.refresh();

    expect(selector.reasoningSelect.disabled).toBe(false);
    expect(selector.reasoningSelect.options).toHaveLength(5);
  });

  it('hides only when no model resolves at all', async () => {
    const { selector, llmConfigManager } = await createSelector();
    Object.values(llmConfigManager.providers).forEach(provider => {
      provider.enabled = false;
    });

    selector.refresh();

    expect(document.getElementById('chatReasoningPicker').hidden).toBe(true);
  });

  it('persists the chosen level', async () => {
    const { selector, chatBoxSettingsManager } = await createSelector();
    selector.reasoningSelect.value = 'medium';

    await selector.applyReasoningLevel();

    expect(chatBoxSettingsManager.values.chatboxReasoningEffort).toBe('medium');
  });
});

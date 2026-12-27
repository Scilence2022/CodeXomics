import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ChatManager = require('../../src/renderer/modules/ChatManager.js');
const ToolCallReview = require('../../src/renderer/modules/chat/services/ToolCallReview.js');
const RequestLanguage = require('../../src/renderer/modules/chat/services/RequestLanguage.js');
const LLMConfigManager = require('../../src/renderer/modules/LLMConfigManager.js');
const ChatBoxSettingsManager = require('../../src/renderer/modules/ChatBoxSettingsManager.js');

const move = { tool_name: 'set_panel_layout', parameters: { panel: 'chatbox', position: 'left' } };
const save = { tool_name: 'save_view_state', parameters: { name: 'example view' } };
const unknown = { tool_name: 'unregistered_tool', parameters: {} };
const signal = () => new AbortController().signal;

afterEach(() => {
  vi.restoreAllMocks();
});

function harness(calls = [move], mode) {
  const cm = Object.create(ChatManager.prototype);
  cm.chatBoxSettingsManager = { getSetting: (_key, fallback) => mode ?? fallback };
  cm.builtInToolsMap = new Map([
    [move.tool_name, {}],
    [save.tool_name, {}],
  ]);
  cm.services = { intent: { analyzeResponse: () => ({ toolCalls: calls }) } };
  cm.llmConfigManager = { classifyToolIntent: vi.fn().mockResolvedValue([0]) };
  const cache = new Map();
  const opts = { selection: { providerKey: 'local', model: 'example' }, signal: signal(), cache };
  return {
    cm,
    review: async prompt => {
      const analyzed = ToolCallReview.analyzeProviderResponse(cm, 'stub', prompt);
      const modelIntent = await ToolCallReview.getModelIntent(cm, RequestLanguage, prompt, analyzed, opts);
      return cm.analyzeLLMResponse('stub', prompt, { analyzed, modelIntent });
    },
  };
}

describe('tool intent modes', () => {
  it('defaults to the model and remembers an explicit keywords selection', async () => {
    const state = {};
    const config = {
      get: vi.fn((key, fallback) => state[key] ?? fallback),
      set: vi.fn(async (key, value) => {
        state[key] = value;
      }),
      saveConfig: vi.fn(async () => ({})),
    };
    const settings = new ChatBoxSettingsManager(config);
    await settings.loadSettings();
    expect(settings.getSetting('toolIntentMode')).toBe('model');
    expect(settings.getSetting('toolPermissionMode')).toBe('risk');
    await settings.setSetting('toolIntentMode', 'keywords');
    const reopened = new ChatBoxSettingsManager(config);
    await reopened.loadSettings();
    expect(reopened.getSetting('toolIntentMode')).toBe('keywords');
  });

  it('commits just the permission setting and keeps the previous mode if saving fails', async () => {
    const config = {
      get: (_path, fallback) => fallback,
      set: vi.fn(async () => {}),
      saveConfig: vi.fn().mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ success: false }),
    };
    const settings = new ChatBoxSettingsManager(config);
    await settings._initPromise;
    const events = vi.spyOn(settings, 'emit').mockImplementation(() => {});
    await settings.setToolPermissionMode('ask');
    expect(settings.getSetting('toolPermissionMode')).toBe('ask');
    expect(config.set.mock.calls).toEqual([['chatboxSettings.toolPermissionMode', 'ask']]);
    expect(events).toHaveBeenCalledTimes(1);

    await expect(settings.setToolPermissionMode('full')).rejects.toThrow('Could not persist');
    expect(settings.getSetting('toolPermissionMode')).toBe('ask');
    expect(config.set).toHaveBeenLastCalledWith('chatboxSettings.toolPermissionMode', 'ask');
    expect(events).toHaveBeenCalledTimes(1);
    await expect(settings.setToolPermissionMode('unknown')).rejects.toThrow('Unknown tool permission mode');
    expect(config.saveConfig).toHaveBeenCalledTimes(2);
  });

  it('can permit only the selected reversible tool even when local rules miss the request', async () => {
    const { review, cm } = harness([move, save, unknown]);
    const prompt = 'ChatBox 到左边去。';
    expect(cm.requestRequiresToolExecutionAnywhere(prompt)).toBe(false);
    const result = await review(prompt);
    expect(result.toolCalls).toEqual([move]);
    expect(result.suppressedToolCalls.map(call => call.tool_name)).toEqual([save.tool_name, unknown.tool_name]);
    expect(cm.llmConfigManager.classifyToolIntent).toHaveBeenCalledTimes(1);
    await review(prompt);
    expect(cm.llmConfigManager.classifyToolIntent).toHaveBeenCalledTimes(1);
  });

  it.each(['risk', 'ask'])('requires review on classifier disagreement in %s mode', async mode => {
    const { review, cm } = harness();
    cm.chatBoxSettingsManager.getSetting = (key, fallback) => (key === 'toolPermissionMode' ? mode : fallback);
    cm.llmConfigManager.classifyToolIntent.mockResolvedValue([]);
    expect((await review('把 ChatBox 放左边。')).toolCalls).toEqual([{ ...move, confirmIntent: true }]);
    expect((await review('把 ChatBox 放右边。')).toolCalls).toEqual([]);
    expect((await review('What is the ChatBox?')).toolCalls).toEqual([]);
    cm.isUnattendedTurn = () => true;
    expect((await review('把 ChatBox 放左边。')).toolCalls).toEqual([]);
  });

  it.each(['full', 'read_only'])('does not turn a classifier miss into permission in %s mode', async mode => {
    const { review, cm } = harness();
    cm.chatBoxSettingsManager.getSetting = (key, fallback) => (key === 'toolPermissionMode' ? mode : fallback);
    cm.llmConfigManager.classifyToolIntent.mockResolvedValue([]);
    expect((await review('把 ChatBox 放左边。')).toolCalls).toEqual([]);
  });

  it('requires confirmation for explicit review requests and ambiguous follow-ups', async () => {
    const { review } = harness([{ ...move, requiresIntentApproval: false, confirmIntent: false }]);
    expect((await review('Move ChatBox left. Ask before apply.')).toolCalls).toEqual([
      { ...move, confirmIntent: true },
    ]);
    const local = harness([save]);
    local.cm.chatBoxSettingsManager.getSetting = (key, fallback) => (key === 'toolIntentMode' ? 'keywords' : fallback);
    expect((await local.review('继续')).toolCalls).toEqual([{ ...save, confirmIntent: true }]);
    expect((await local.review('不要继续')).toolCalls).toEqual([]);
    expect((await local.review('What does ask before apply mean?')).toolCalls).toEqual([]);
    expect((await local.review('应用是什么？')).toolCalls).toEqual([]);
    expect((await local.review('“Ask before apply”')).toolCalls).toEqual([]);
  });

  it('enforces four permission modes independently of intent detection', async () => {
    const { review, cm } = harness([save]);
    expect((await review('Save the current view as example view.')).toolCalls).toEqual([save]);
    expect(cm.getChatToolPermission(save)).toBe('ask');
    expect(cm.getChatToolPermission(move)).toBe('allow');
    cm.builtInToolsMap.set('create_genome_tab', {});
    expect(cm.getChatToolPermission({ tool_name: 'create_genome_tab' })).toBe('allow');
    expect(
      cm.getChatToolPermission({ tool_name: 'create_genome_tab', parameters: { filePath: '/tmp/example.fa' } })
    ).toBe('ask');
    const read = { tool_name: 'get_current_state', parameters: {} };
    cm.builtInToolsMap.set(read.tool_name, {});
    expect(cm.getChatToolPermission(read)).toBe('allow');

    cm.chatBoxSettingsManager.getSetting = key => (key === 'toolPermissionMode' ? 'ask' : 'keywords');
    expect(cm.getChatToolPermission(move)).toBe('ask');
    expect(cm.getChatToolPermission(read)).toBe('allow');

    cm.chatBoxSettingsManager.getSetting = key => (key === 'toolPermissionMode' ? 'read_only' : 'model');
    expect(cm.getChatToolPermission(move)).toBe('block');
    expect(cm.getChatToolPermission(save)).toBe('block');
    expect(cm.getChatToolPermission(read)).toBe('allow');
    expect(cm.getChatToolPermission(unknown)).toBe('block');
    cm.dynamicTools = {
      toolsByName: new Map([
        ['get_genome_info', { source: 'app_registry' }],
        ['get_untrusted_info', { source: 'user_registry' }],
      ]),
    };
    expect(cm.getChatToolPermission({ tool_name: 'get_genome_info' })).toBe('allow');
    expect(cm.getChatToolPermission({ tool_name: 'get_untrusted_info' })).toBe('block');
    expect(cm.getChatToolPermission({ ...read, parameters: { targetViewId: 'view-2' } })).toBe('block');

    cm.chatBoxSettingsManager.getSetting = key => (key === 'toolPermissionMode' ? 'full' : 'model');
    expect(cm.getChatToolPermission(save)).toBe('allow');
    expect((await review('How do I save the current view?')).toolCalls).toEqual([]);

    cm.chatBoxSettingsManager.getSetting = key => (key === 'toolPermissionMode' ? 'full_access' : 'model');
    expect(cm.getChatToolPermission(save)).toBe('allow');
    expect(cm.getChatToolPermission(unknown)).toBe('allow');
  });

  it('supports all five permission modes in ChatBoxSettingsManager including full_access', async () => {
    const state = {};
    const config = {
      get: (key, fallback) => state[key] ?? fallback,
      set: vi.fn(async (key, val) => {
        state[key] = val;
      }),
      saveConfig: vi.fn(async () => ({ success: true })),
    };
    const settings = new ChatBoxSettingsManager(config);
    await settings.loadSettings();
    for (const mode of ['read_only', 'ask', 'risk', 'full', 'full_access']) {
      await settings.setToolPermissionMode(mode);
      expect(settings.getSetting('toolPermissionMode')).toBe(mode);
    }
  });

  it('keeps informational and negative requests safe without asking for approval', async () => {
    const { review, cm } = harness();
    expect((await review('How do I move the ChatBox left?')).toolCalls).toEqual([]);
    expect((await review('不要把 ChatBox 放左边。')).toolCalls).toEqual([]);
    expect(cm.llmConfigManager.classifyToolIntent).not.toHaveBeenCalled();
  });

  it('uses local rules without calling the model in keywords mode or when model intent is unavailable', async () => {
    const keyword = harness([move], 'keywords');
    expect((await keyword.review('把 ChatBox 放左边。')).toolCalls).toEqual([move]);
    expect(keyword.cm.llmConfigManager.classifyToolIntent).not.toHaveBeenCalled();

    const fallback = harness();
    fallback.cm.llmConfigManager.classifyToolIntent.mockRejectedValue(new Error('offline'));
    expect((await fallback.review('把 ChatBox 放左边。')).toolCalls).toEqual([move]);
  });

  it('uses the chosen provider with no tools and rejects malformed approvals', async () => {
    const manager = Object.create(LLMConfigManager.prototype);
    manager.sendMessageWithProvider = vi
      .fn()
      .mockResolvedValueOnce('{"approved":[0]}')
      .mockResolvedValueOnce('{"approved":[1]}')
      .mockResolvedValueOnce({ content: '{"approved":[0]}', tool_calls: [{ id: 'unexpected' }] });
    const selection = { providerKey: 'local', model: 'chosen' };
    const calls = [{ tool: move.tool_name, parameters: '{}' }];
    const input = 'Move chat left';
    const abort = signal();
    expect(await manager.classifyToolIntent(selection, input, calls, abort)).toEqual([0]);
    expect(manager.sendMessageWithProvider.mock.calls[0]).toMatchObject([
      'local',
      [expect.objectContaining({ role: 'system' }), expect.objectContaining({ role: 'user' })],
      null,
      null,
      { nativeFunctionCalling: false, signal: abort, temperatureOverride: 0 },
      'chosen',
    ]);
    expect(await manager.classifyToolIntent(selection, input, calls, abort)).toBeNull();
    expect(await manager.classifyToolIntent(selection, input, calls, abort)).toBeNull();
  });
});

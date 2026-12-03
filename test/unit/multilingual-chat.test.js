import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const ChatManager = require('../../src/renderer/modules/ChatManager');
const Adapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
const LLMConfigManager = require('../../src/renderer/modules/LLMConfigManager');
const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
const { createAgentLoopHarness, openAiToolCall, openAiToolCalls } = require('../helpers/agent-loop-harness');

const closeTab = () => openAiToolCall('close_tab', {});

function withRealPrompt(spec) {
  const harness = createAgentLoopHarness(spec);
  const manager = harness.chatManager;
  manager.dynamicTools = new Adapter(manifest, manager);
  manager.dynamicToolsEnabled = true;
  manager.buildSystemMessage = ChatManager.prototype.buildSystemMessage;
  manager.getSystemPromptSectionConfig = () => ({ toggles: {} });
  manager.applySystemPromptSectionConfig = async prompt => prompt;
  return harness;
}

describe('multilingual chat tool requests', () => {
  it.each([
    '请帮我关闭当前标签页',
    '把当前页签关掉',
    '請幫我關閉目前的分頁',
    '現在のタブを閉じてください',
    '현재 탭을 닫아 주세요',
    'Cierra la pestaña actual',
    'Ferme l’onglet actuel',
    'Закрой текущую вкладку',
    'أغلق علامة التبويب الحالية',
  ])('advertises and executes close_tab for %s without an auxiliary request', async query => {
    const harness = withRealPrompt({
      responses: [
        ({ conversationHistory, options }) => {
          expect(conversationHistory.at(-1)).toMatchObject({ role: 'user', content: query });
          expect(options.selectedToolNames[0]).toBe('close_tab');
          expect(conversationHistory[0].content).toContain('Answer in the language of the user');
          return closeTab();
        },
        'Completed.',
      ],
      tools: { close_tab: () => ({ success: true }) },
    });
    await harness.send(query);
    expect(harness.toolCalls.map(call => call.tool_name)).toEqual(['close_tab']);
    expect(harness.requests).toHaveLength(2);
  });

  it.each([
    '如何关闭当前标签页？',
    '不要关闭当前标签页',
    '¿Cómo cierro la pestaña actual?',
    '現在のタブを閉じないでください',
  ])('withholds close_tab for instructions or prohibitions in %s', async query => {
    const harness = withRealPrompt({ responses: [closeTab(), 'Instructions.'] });
    await harness.send(query);
    expect(harness.toolCalls).toEqual([]);
    expect(harness.requests[0].at(-1).content).toBe(query);
  });

  it.each([
    ['將目前的檢視儲存為 Morning', 'save_view_state'],
    ['為目前的位置新增書籤', 'bookmark_position'],
    ['作業ディレクトリをホームディレクトリに設定してください', 'set_working_directory'],
  ])('finds explicit workspace intent for %s', (query, name) => {
    const manager = Object.create(ChatManager.prototype);
    const adapter = new Adapter(manifest, manager);
    expect(adapter.selectRelevantTools(query, {}, 1)[0]?.name).toBe(name);
    expect(manager.getSequentialActionRequirements(query).requirements[0]?.capability).toBe(name);
  });

  it('executes the positive step in a mixed request while withholding the prohibited step', async () => {
    const harness = withRealPrompt({
      responses: [
        openAiToolCalls([
          { name: 'save_view_state', parameters: { name: '今天' } },
          { name: 'close_tab', parameters: {} },
        ]),
        '已保存视图。',
      ],
      tools: { save_view_state: () => ({ success: true }) },
    });
    await harness.send('保存当前视图，命名为今天，但不要关闭当前标签页');
    expect(harness.toolCalls.map(call => call.tool_name)).toEqual(['save_view_state']);
  });

  it('handles chained polite commands, sequential steps, and a quoted title verbatim', async () => {
    const query = '请您帮我新建一个标题为“教程，然后关闭”的标签页，再保存当前视图';
    const harness = withRealPrompt({
      config: { 'chatboxSettings.dynamicToolsSelectionLimit': 2 },
      responses: [
        ({ options }) => {
          expect(options.selectedToolNames).toEqual(['open_new_tab', 'save_view_state']);
          return openAiToolCall('open_new_tab', { title: '教程，然后关闭' });
        },
        openAiToolCall('save_view_state', { name: '记录' }),
        '已保存。',
      ],
      tools: {
        open_new_tab: () => ({ success: true }),
        save_view_state: () => ({ success: true }),
      },
    });
    await harness.send(query);
    expect(harness.toolCalls).toEqual([
      { tool_name: 'open_new_tab', parameters: { title: '教程，然后关闭' } },
      { tool_name: 'save_view_state', parameters: { name: '记录' } },
    ]);
    expect(
      harness.chatManager.getSequentialActionRequirements(query).requirements.map(step => step.capability)
    ).toEqual(['open_new_tab', 'save_view_state']);
  });

  it('merges a bounded English search hint while passing the complete original request to the main model', async () => {
    const query = '打开偏好设定，保留项目 ABC_123、坐标 chr1:100-200、标题“旧视图”和路径 /tmp/报告.md';
    const parameters = { modal_name: 'general_settings', action: 'open' };
    const harness = withRealPrompt({
      config: { 'chatboxSettings.dynamicToolsSelectionLimit': 1 },
      responses: [
        ({ conversationHistory, options }) => {
          expect(conversationHistory).toHaveLength(2);
          expect(conversationHistory[1].content).toContain('打开偏好设定');
          for (const value of ['ABC_123', 'chr1:100-200', '旧视图', '/tmp/报告.md']) {
            expect(conversationHistory[1].content).not.toContain(value);
          }
          expect(options).toMatchObject({
            disableFallback: true,
            disableStreaming: true,
            retryTransient: false,
            maxOutputTokensOverride: 256,
          });
          expect(options.tools).toBeUndefined();
          return 'open settings modal';
        },
        ({ conversationHistory, options }) => {
          expect(options.selectedToolNames).toEqual(['toggle_settings_modal']);
          expect(conversationHistory.at(-1).content).toBe(query);
          expect(conversationHistory.some(message => message.content === 'open settings modal')).toBe(false);
          return openAiToolCall('toggle_settings_modal', parameters);
        },
        '已打开设置。',
      ],
      tools: { toggle_settings_modal: () => ({ success: true }) },
    });
    const local = harness.chatManager.dynamicTools.selectRelevantTools(query, {}, 1);
    expect(local.map(tool => tool.name)).not.toContain('toggle_settings_modal');
    await harness.send(query);
    expect(harness.toolCalls).toEqual([{ tool_name: 'toggle_settings_modal', parameters }]);
  });

  it('uses the local selection if the auxiliary provider request fails', async () => {
    const query = '打开偏好设定';
    const harness = withRealPrompt({
      responses: [
        new Error('Network disconnected'),
        ({ conversationHistory, options }) => {
          expect(conversationHistory.at(-1).content).toBe(query);
          const local = harness.chatManager.dynamicTools.selectRelevantTools(query, {}, 24);
          expect(options.selectedToolNames).toEqual(local.map(tool => tool.name));
          return '请明确您想打开哪项设置。';
        },
      ],
      config: { 'llm.functionCallRounds': 1 },
    });
    await harness.send(query);
    expect(harness.requests).toHaveLength(2);
  });

  it('cannot authorize a mutation solely through an English search hint', async () => {
    const query = 'Öffne die Einstellungen';
    const harness = withRealPrompt({
      responses: [
        'open settings modal',
        ({ options }) => {
          expect(options.selectedToolNames).toContain('toggle_settings_modal');
          return openAiToolCall('toggle_settings_modal', { modal_name: 'general_settings', action: 'open' });
        },
        'Welche Einstellungen meinst du?',
      ],
    });
    await harness.send(query);
    expect(harness.toolCalls).toEqual([]);
  });

  it('cancels retrieval when the user stops the turn before round one', async () => {
    const harness = withRealPrompt({
      responses: [
        ({ harness, options }) => {
          harness.abort();
          expect(options.signal.aborted).toBe(true);
          return 'open settings modal';
        },
      ],
    });
    await expect(harness.send('打开偏好设定')).rejects.toMatchObject({ name: 'AbortError' });
    expect(harness.requests).toHaveLength(1);
    expect(harness.toolCalls).toEqual([]);
  });
});

describe('multilingual input and provider plumbing', () => {
  it('leaves composition keys to the IME and still sends on a regular Enter', () => {
    const input = document.createElement('textarea');
    input.id = 'chatInput';
    const button = document.createElement('button');
    button.id = 'sendChatBtn';
    document.body.append(input, button);
    const manager = Object.create(ChatManager.prototype);
    Object.assign(manager, {
      addChatToggleButton: vi.fn(),
      _chatMoreMenuDismissBound: true,
      sendMessage: vi.fn(),
      browseHistoryUp: vi.fn(),
      browseHistoryDown: vi.fn(),
    });
    manager.setupEventListeners();
    try {
      for (const key of ['Enter', 'ArrowUp', 'ArrowDown']) {
        const event = new KeyboardEvent('keydown', { key, isComposing: true, cancelable: true });
        expect(input.dispatchEvent(event)).toBe(true);
      }
      expect(manager.sendMessage).not.toHaveBeenCalled();
      expect(manager.browseHistoryUp).not.toHaveBeenCalled();
      expect(manager.browseHistoryDown).not.toHaveBeenCalled();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
      expect(manager.sendMessage).toHaveBeenCalledOnce();
    } finally {
      input.remove();
      button.remove();
    }
  });

  it('bounds auxiliary response sizes across all provider payloads', () => {
    const manager = new LLMConfigManager({}, { get: (_key, fallback) => fallback });
    const provider = { model: 'model', maxTokens: 4000 };
    const options = { maxOutputTokensOverride: 256 };
    expect(manager.buildOpenAICompatiblePayload(provider, [], options).max_tokens).toBe(256);
    expect(manager.buildAnthropicPayload(provider, [], options).max_tokens).toBe(256);
    expect(manager.buildGooglePayload(provider, [], options).generationConfig.maxOutputTokens).toBe(256);
    const local = { ...provider, baseUrl: 'http://127.0.0.1:11434/v1' };
    expect(
      manager.buildOpenAICompatiblePayload(local, [], { ...options, reasoningEffort: 'off' }, {}, 'local')
    ).toMatchObject({ max_tokens: 256, reasoning_effort: 'none' });
    expect(manager.buildOpenAICompatiblePayload(local, [], options, {}, 'local')).not.toHaveProperty(
      'reasoning_effort'
    );
  });
});

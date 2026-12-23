import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const ChatManager = require('../../src/renderer/modules/ChatManager');
const Adapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
const LLMConfigManager = require('../../src/renderer/modules/LLMConfigManager');
const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
const { createAgentLoopHarness, openAiToolCall, openAiToolCalls } = require('../helpers/agent-loop-harness');

const closeView = () => openAiToolCall('close_view', {});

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
  it('offers visual inspection for an implicit follow-up and loads interaction only on exact lookup', async () => {
    const { chatManager: chat } = withRealPrompt({});
    chat.llmConfigManager.supportsVision = () => true;
    chat.getChatboxModelSelection = () => ({ providerKey: 'openai', model: 'gpt-4o' });
    chat.currentMessage = '现在好点了吗';
    const prompt = await chat.buildSystemMessage();
    const nativeNames = () => chat.currentNativeTools.map(tool => tool.function.name);
    const selectedNames = () => chat.lastSystemPromptMetadata.selectedTools.map(tool => tool.name);
    expect(prompt).toContain('list_available_tools(query=');
    expect(prompt).toContain('list_available_tools(tool_name="interact_ui")');
    expect(prompt).not.toContain('visualDiagnostics');
    expect(nativeNames()).toContain('observe_ui');
    expect(nativeNames()).toEqual(selectedNames());
    expect(nativeNames()).not.toContain('interact_ui');
    await chat.listAvailableTools({ query: 'interact_ui' });
    expect(nativeNames()).not.toContain('interact_ui');
    await chat.listAvailableTools({ tool_name: 'interact_ui' });
    expect(nativeNames().at(-1)).toBe('interact_ui');
    expect(nativeNames()).toEqual(selectedNames());
  });

  it('keeps unavailable tools out of prompts, exact lookups and rejected-call recovery', async () => {
    const { chatManager: chat } = withRealPrompt({});
    chat.llmConfigManager.supportsVision = () => false;
    chat.currentMessage = '看看界面 observe_ui interact_ui recall_memory';
    const prompt = await chat.buildSystemMessage();
    expect(prompt).not.toMatch(/observe_ui|interact_ui|recall_memory/);
    for (const name of ['observe_ui', 'interact_ui', 'recall_memory']) {
      expect((await chat.listAvailableTools({ tool_name: name })).total_tools).toBe(0);
      const rejected = chat.analyzeLLMResponse('', chat.currentMessage, {
        analyzed: { toolCalls: [{ tool_name: name, parameters: {} }] },
        modelIntent: new Map([[0, true]]),
      });
      expect(rejected.invalidToolCalls.map(call => call.tool_name)).toContain(name);
      expect(chat.expandAdvertisedToolsForRejectedCalls(rejected).expanded).toBe(false);
      expect(chat.lastSystemPromptMetadata.selectedTools.map(tool => tool.name)).not.toContain(name);
      expect(chat.currentNativeTools.map(tool => tool.function.name)).not.toContain(name);
    }
  });

  it.each([
    '请帮我关闭当前视图',
    '把当前视图关掉',
    '請幫我關閉目前的視圖',
    '現在のビューを閉じてください',
    '현재 뷰를 닫아 주세요',
    'Cierra la vista actual',
    'Ferme la vue actuelle',
    'Закрой текущее представление',
    'أغلق العرض الحالي',
  ])('advertises and executes close_view for %s without an auxiliary request', async query => {
    const harness = withRealPrompt({
      responses: [
        ({ conversationHistory, options }) => {
          expect(conversationHistory.at(-1)).toMatchObject({ role: 'user', content: query });
          expect(options.selectedToolNames[0]).toBe('close_view');
          expect(conversationHistory[0].content).toContain('Answer in the language of the user');
          return closeView();
        },
        'Completed.',
      ],
      tools: { close_view: () => ({ success: true }) },
    });
    await harness.send(query);
    expect(harness.toolCalls.map(call => call.tool_name)).toEqual(['close_view']);
    expect(harness.requests).toHaveLength(2);
  });

  it.each([
    '如何关闭当前视图？',
    '不要关闭当前视图',
    '¿Cómo cierro la vista actual?',
    '現在のビューを閉じないでください',
  ])('withholds close_view for instructions or prohibitions in %s', async query => {
    const harness = withRealPrompt({ responses: [closeView(), 'Instructions.'] });
    await harness.send(query);
    expect(harness.toolCalls).toEqual([]);
    expect(harness.requests[0].at(-1).content).toBe(query);
  });

  it.each([
    ['将第二个标签页移到第一位', 'reorder_genome_tabs'],
    ['关闭第二个标签页', 'close_genome_tab'],
    ['Close the current genome tab', 'close_genome_tab'],
    ['把第二个tab分离为独立窗口', 'detach_genome_tab'],
    ['Detach the active genome tab', 'detach_genome_tab'],
    ['把第三个标签页移到第一位', 'reorder_genome_tabs'],
    ['Move the second tab to position 1', 'reorder_genome_tabs'],
    ['打开质粒分析面板', 'open_plasmid_analysis'],
    ['Show the plasmid analysis panel', 'open_plasmid_analysis'],
    ['导出质粒图谱为SVG', 'export_plasmid_map'],
    ['Export the plasmid map as PNG', 'export_plasmid_map'],
    ['export_plasmid_map', 'export_plasmid_map'],
    ['切换为Plasmid视图', 'set_display_mode'],
    ['退出质粒视图', 'set_display_mode'],
    ['Switch back to genome view', 'set_display_mode'],
    ['新建一个标签页', 'create_genome_tab'],
    ['Open sample.gbk in a new tab', 'create_genome_tab'],
    ['切换到第二个标签页', 'switch_genome_tab'],
    ['切换到第二个视图', 'switch_to_view'],
    ['列出所有视图', 'list_views'],
    ['列出所有标签页', 'list_genome_tabs'],
    ['將目前的檢視儲存為 Morning', 'save_view_state'],
    ['為目前的位置新增書籤', 'bookmark_position'],
    ['作業ディレクトリをホームディレクトリに設定してください', 'set_working_directory'],
  ])('finds explicit workspace intent for %s', (query, name) => {
    const manager = Object.create(ChatManager.prototype);
    const adapter = new Adapter(manifest, manager);
    expect(adapter.selectRelevantTools(query, {}, 1)[0]?.name).toBe(name);
    expect(manager.getSequentialActionRequirements(query).requirements[0]?.capability).toBe(name);
  });

  it('executes the bare export_plasmid_map command once without a repair turn', async () => {
    const harness = withRealPrompt({
      responses: [openAiToolCall('export_plasmid_map', { format: 'svg' }), 'Exported.'],
      tools: { export_plasmid_map: () => ({ success: true }) },
    });
    await harness.send('export_plasmid_map');
    expect(harness.toolCalls).toEqual([{ tool_name: 'export_plasmid_map', parameters: { format: 'svg' } }]);
    expect(harness.requests).toHaveLength(2);
  });

  it('limits the bare command to the named export when the model proposes another action', async () => {
    const harness = createAgentLoopHarness({
      advertisedTools: ['export_plasmid_map', 'close_view'],
      responses: [
        openAiToolCalls([
          { name: 'export_plasmid_map', parameters: { format: 'png' } },
          { name: 'close_view', parameters: {} },
        ]),
        'Exported.',
      ],
      tools: { export_plasmid_map: () => ({ success: true }) },
    });
    await harness.send('export_plasmid_map');
    expect(harness.toolCalls.map(call => call.tool_name)).toEqual(['export_plasmid_map']);
  });

  it.each([
    'export_plasmid_map?',
    'export_plasmid_map, what is it?',
    'What does export_plasmid_map do?',
    'Do not run export_plasmid_map',
    'Never run these tools:\nexport_plasmid_map',
    '`export_plasmid_map`',
    'export_plasmid_map_help',
  ])('withholds a proposed export for %s', async query => {
    const harness = withRealPrompt({
      responses: [openAiToolCall('export_plasmid_map', { format: 'png' }), 'Instructions.'],
    });
    await harness.send(query);
    expect(harness.toolCalls).toEqual([]);
  });

  it.each(['新建新的tab，然后在新的tab中打开新的gbk文件', 'Create a new tab and load "/tmp/example.gbk"'])(
    'requires a single targeted file operation for %s', query => {
      const manager = Object.create(ChatManager.prototype);
      const adapter = new Adapter(manifest, manager);
      const names = adapter.selectRelevantTools(query, {}, 4).map(tool => tool.name);
      expect(names[0]).toBe('create_genome_tab');
      expect(names).not.toContain('load_genome_file');
      const { requirements } = manager.getSequentialActionRequirements(query);
      expect(requirements).toHaveLength(1);
      const matches = parameters => requirements[0].matcher('create_genome_tab', { parameters });
      expect(matches({})).toBe(false);
      expect(matches({ filePath: '/tmp/example.gbk' })).toBe(true);
      expect(matches({ showFileDialog: true })).toBe(true);
    }
  );

  it('executes the positive step in a mixed request while withholding the prohibited step', async () => {
    const harness = withRealPrompt({
      responses: [
        openAiToolCalls([
          { name: 'save_view_state', parameters: { name: '今天' } },
          { name: 'close_view', parameters: {} },
        ]),
        '已保存视图。',
      ],
      tools: { save_view_state: () => ({ success: true }) },
    });
    await harness.send('保存当前视图，命名为今天，但不要关闭当前视图');
    expect(harness.toolCalls.map(call => call.tool_name)).toEqual(['save_view_state']);
  });

  it('handles chained polite commands, sequential steps, and a quoted title verbatim', async () => {
    const query = '请您帮我新建一个标题为“教程，然后关闭”的视图，再保存当前视图';
    const harness = withRealPrompt({
      config: { 'chatboxSettings.dynamicToolsSelectionLimit': 2 },
      responses: [
        ({ options }) => {
          expect(options.selectedToolNames.slice(0, 2)).toEqual(['open_new_view', 'save_view_state']);
          return openAiToolCall('open_new_view', { title: '教程，然后关闭' });
        },
        openAiToolCall('save_view_state', { name: '记录' }),
        '已保存。',
      ],
      tools: {
        open_new_view: () => ({ success: true }),
        save_view_state: () => ({ success: true }),
      },
    });
    await harness.send(query);
    expect(harness.toolCalls).toEqual([
      { tool_name: 'open_new_view', parameters: { title: '教程，然后关闭' } },
      { tool_name: 'save_view_state', parameters: { name: '记录' } },
    ]);
    expect(
      harness.chatManager.getSequentialActionRequirements(query).requirements.map(step => step.capability)
    ).toEqual(['open_new_view', 'save_view_state']);
  });

  it('merges a bounded English search hint while passing the complete original request to the main model', async () => {
    const query = '打开偏好设定，保留项目 ABC_123、坐标 chr1:100-200、标题“旧标题”和路径 /tmp/报告.md';
    const parameters = { modal_name: 'general_settings', action: 'open' };
    const harness = withRealPrompt({
      config: { 'chatboxSettings.dynamicToolsSelectionLimit': 1 },
      responses: [
        ({ conversationHistory, options }) => {
          expect(conversationHistory).toHaveLength(2);
          expect(conversationHistory[1].content).toContain('打开偏好设定');
          for (const value of ['ABC_123', 'chr1:100-200', '旧标题', '/tmp/报告.md']) {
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
          expect(options.selectedToolNames[0]).toBe('toggle_settings_modal');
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
          const expected = [
            ...new Set([...local.map(tool => tool.name), ...harness.chatManager.dynamicTools.getResidentToolNames()]),
          ];
          expect(options.selectedToolNames).toEqual(expected);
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

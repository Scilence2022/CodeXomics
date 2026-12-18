import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { createAgentLoopHarness, openAiToolCall } = require('../helpers/agent-loop-harness');
const ToolExecutionService = require('../../src/renderer/modules/chat/services/ToolExecutionService');
const ChatManager = require('../../src/renderer/modules/ChatManager');
const Adapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
const SmartExecutor = require('../../src/renderer/modules/SmartExecutor');
const FunctionCallsOrganizer = require('../../src/renderer/modules/FunctionCallsOrganizer');

const request = 'open a new tab page';
const create = parameters => openAiToolCall('create_genome_tab', parameters, { provider: 'deepseek' });
const receipt = { success: true, windowId: 'new', message: 'Created a blank genome tab.' };

describe('genome tab completion in the ChatBox round loop', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([false, true])('reports one verified creation in one round (workspace=%s)', async workspace => {
    const confirmation = 'The new tab is open. Let me know if you want to load a file.';
    const harness = createAgentLoopHarness({
      config: { 'llm.functionCallRounds': 20 },
      responses: [create(), confirmation, confirmation, confirmation],
    });
    const chat = harness.chatManager;
    // Exercise real dispatch and both execution paths. Only Electron IPC and
    // the provider are simulated, including the workspace gateway envelope.
    chat.executeToolByName = ChatManager.prototype.executeToolByName;
    chat.dynamicTools = new Adapter(manifest, chat);
    chat.dynamicToolsEnabled = true;
    chat.buildSystemMessage = ChatManager.prototype.buildSystemMessage;
    chat.getSystemPromptSectionConfig = () => ({ toggles: {} });
    chat.applySystemPromptSectionConfig = async prompt => prompt;
    chat.services.execution = new ToolExecutionService(chat.app, chat);
    chat.app.__isWorkspaceChat = workspace;
    if (workspace) {
      vi.stubGlobal('FunctionCallsOrganizer', FunctionCallsOrganizer);
      chat.smartExecutor = new SmartExecutor(chat);
      chat.isSmartExecutionEnabled = true;
    }
    const invoke = vi.fn(async (channel, args) => {
      if (channel === 'workspace-chat:begin-turn') {
        return { turnId: 'test', activeWindowId: 'source', targetIds: ['source'], windows: [{ windowId: 'source' }] };
      }
      if (channel === 'window-tabs:new-tab') return { success: true, windowId: 'new' };
      if (args.toolName === 'create_genome_tab') {
        return {
          success: true,
          result: { success: true, executedVia: 'ChatManager', _meta: { windowId: 'source' }, result: receipt },
        };
      }
      return { success: true, result: {} };
    });
    vi.stubGlobal('ipcRenderer', { invoke });

    expect(await harness.send(request)).toBe(receipt.message);
    expect(harness.rounds).toBe(1);
    expect(harness.lastOptions.selectedToolNames[0]).toBe('create_genome_tab');
    if (workspace) expect(chat.smartExecutor.executionMetrics.totalExecutions).toBe(1);
    const creations = invoke.mock.calls.filter(
      ([channel, args]) => channel === 'window-tabs:new-tab' || args.toolName === 'create_genome_tab'
    );
    expect(creations).toHaveLength(1);
    expect(creations[0][0]).toBe(workspace ? 'workspace-chat:execute-tool' : 'window-tabs:new-tab');
    expect(chat.getLastExecutionData()).toMatchObject({
      rounds: 1,
      terminationReason: 'verified tool completion',
      toolResults: [{ tool: 'create_genome_tab', success: true, result: receipt }],
    });
    expect(harness.history.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'call_1' });
  });

  it.each(['Open a new tab and tell me its ID', 'Open a new tab. What is its ID?'])(
    'accepts the requested confirmation without treating an offer of help as a promise (%s)',
    async query => {
      const answer = 'Tab new is open. Let me know if you want to load a file.';
      const harness = createAgentLoopHarness({
        responses: [create(), answer],
        tools: { create_genome_tab: () => receipt },
      });
      expect(await harness.send(query)).toBe(answer);
      expect(harness.rounds).toBe(2);
    }
  );

  it('asks for prose only when an action is verified but the requested reply is missing', async () => {
    const harness = createAgentLoopHarness({
      responses: [create(), '我将打开新标签页。', '已打开新标签页。'],
      tools: { create_genome_tab: () => receipt },
    });
    expect(await harness.send('新建一个标签页')).toBe('已打开新标签页。');
    expect(harness.lastRequest.at(-1).content).toContain('Do not repeat successful actions');
    expect(harness.toolCalls).toHaveLength(1);
  });

  it.each(['', "I'll open the tab now."])('preserves the receipt after repeated non-answers %j', async prose => {
    const harness = createAgentLoopHarness({
      responses: [create(), prose, prose],
      tools: { create_genome_tab: () => receipt },
    });
    const answer = await harness.send('Open a new tab and tell me its ID');
    expect(answer).toContain(receipt.message);
    expect(answer).not.toMatch(/no action was taken|could not complete/i);
    expect(harness.chatManager.isAppGeneratedNotice(answer)).toBe(true);
    expect(harness.rounds).toBe(3);
    expect(harness.toolCalls).toHaveLength(1);
  });

  it('repairs only the missing step and suppresses a repeat after a successful list', async () => {
    const harness = createAgentLoopHarness({
      responses: [
        create(),
        "I'll check the tab list.",
        openAiToolCall('list_genome_tabs'),
        create({ showFileDialog: false }),
        'The new tab is listed.',
      ],
      tools: { create_genome_tab: () => receipt, list_genome_tabs: () => ({ success: true, tabs: [receipt] }) },
    });
    expect(await harness.send('Open a new tab and list all tabs')).toBe('The new tab is listed.');
    expect(harness.requests[2].at(-1).content).toContain('- list all tabs');
    expect(harness.toolCalls.map(call => call.tool_name)).toEqual(['create_genome_tab', 'list_genome_tabs']);
  });

  it('honours an explicit tab count', async () => {
    const harness = createAgentLoopHarness({
      responses: [create(), 'Done.', create(), 'Both tabs are open.'],
      tools: { create_genome_tab: (_, { round }) => ({ ...receipt, windowId: String(round) }) },
    });
    expect(await harness.send('Open two new tabs')).toBe('Both tabs are open.');
    expect(harness.toolCalls).toHaveLength(2);
  });

  it('leaves the file picker pending without claiming that a genome loaded', async () => {
    const harness = createAgentLoopHarness({
      responses: [create({ showFileDialog: true }), 'Please choose the genome file.'],
      tools: { create_genome_tab: () => ({ ...receipt, action: 'dialog_opened' }) },
    });
    expect(await harness.send('Open a genome file in a new tab')).toBe('Please choose the genome file.');
    expect(harness.toolCalls).toHaveLength(1);
  });

  it.each([{ success: true }, { ...receipt, callOnly: true, executed: false }])(
    'does not end early on an unverified receipt %j',
    async result => {
      const harness = createAgentLoopHarness({
        responses: [create(), 'No new tab was confirmed.'],
        tools: { create_genome_tab: () => result },
      });
      expect(await harness.send(request)).toBe('No new tab was confirmed.');
      expect(harness.rounds).toBe(2);
    }
  );

  it('does not retry a failed creation', async () => {
    const harness = createAgentLoopHarness({
      responses: [create(), create()],
      tools: { create_genome_tab: () => ({ success: false, error: 'Tab creation failed' }) },
    });
    expect(await harness.send(request)).toContain('Tab creation failed');
    expect(harness.toolCalls).toHaveLength(1);
  });
});

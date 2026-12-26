import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const ChatManager = require('../../src/renderer/modules/ChatManager.js');
const DynamicToolsSnapshotAdapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter.js');
const ToolCallReview = require('../../src/renderer/modules/chat/services/ToolCallReview.js');
const ToolExecutionService = require('../../src/renderer/modules/chat/services/ToolExecutionService.js');
const ToolExecutionQueue = require('../../src/renderer/modules/chat/services/ToolExecutionQueue.js');
const TurnRecovery = require('../../src/renderer/modules/chat/services/TurnRecovery.js');
const RuntimeReceipt = require('../../src/renderer/modules/chat/services/RuntimeReceipt.js');
const ChatDebugReport = require('../../src/renderer/modules/chat/services/ChatDebugReport.js');
const BenchmarkEvidence = require('../../src/renderer/modules/BenchmarkEvidence.js');
const InternalMCPServer = require('../../src/renderer/modules/InternalMCPServer.js');
const ToolResult = require('../../src/shared/tool-result.js');
const StatusPresentation = require('../../src/shared/status-presentation.js');
const ToolSideEffects = require('../../src/shared/tool-side-effects.js');
const { ToolGateway } = require('../../src/main/tool-gateway.js');
const { registerWorkspaceChatIpcHandlers } = require('../../src/main/ipc-workspace-chat.js');
const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
const { createAgentLoopHarness, openAiToolCall } = require('../helpers/agent-loop-harness.js');
const zhUi = require('../../src/locales/zh-CN/ui.json');

import '../../src/renderer/modules/chat/services/WorkflowProgressView.js';

const tempDirs = [];

function fakeWindow({ focused = false, title = 'CodeXomics' } = {}) {
  const webContents = new EventEmitter();
  webContents.send = vi.fn();
  webContents.isDestroyed = () => false;
  return {
    webContents,
    isDestroyed: () => false,
    isFocused: () => focused,
    isVisible: () => true,
    getTitle: () => title,
  };
}

function setupMultiGenomeWorkspaceHarness({
  responses,
  permissionMode = 'full_access',
  approveActions = () => true,
  unattended = false,
} = {}) {
  const adapter = new DynamicToolsSnapshotAdapter(manifest, {});
  const dispatched = [];
  const invoke = vi.fn(async (channel, args) => {
    if (channel === 'workspace-chat:begin-turn') {
      return {
        turnId: 'turn-multi',
        activeWindowId: 'win_1',
        targetIds: ['win_1', 'win_2'],
        windows: [
          { windowId: 'win_1', genomeName: 'E_coli.gbk', isActiveInWorkspace: true },
          { windowId: 'win_2', genomeName: 'pET28a.gb', isActiveInWorkspace: false },
        ],
      };
    }
    if (channel === 'workspace-chat:execute-tool') {
      dispatched.push({ toolName: args.toolName, windowId: args.windowId });
      return { success: true, result: { ok: true, _meta: { windowId: args.windowId || 'win_1' } } };
    }
    return { success: true };
  });
  vi.stubGlobal('ipcRenderer', { invoke });

  const approveSpy = vi.fn(approveActions);
  const harness = createAgentLoopHarness({
    config: { [`chatboxSettings.toolPermissionMode`]: permissionMode, 'llm.functionCallRounds': 10 },
    advertisedTools: ['get_genome_info'],
    approveActions: approveSpy,
    responses,
  });

  const chat = harness.chatManager;
  chat.app.__isWorkspaceChat = true;
  chat.workspaceScope = { mode: 'all', windowIds: [] };
  chat.workspaceWindows = [
    { windowId: 'win_1', genomeName: 'E_coli.gbk', isActiveInWorkspace: true },
    { windowId: 'win_2', genomeName: 'pET28a.gb', isActiveInWorkspace: false },
  ];
  chat.dynamicTools = adapter;
  chat.dynamicToolsEnabled = true;
  chat.executeToolByName = ChatManager.prototype.executeToolByName;
  chat.services.execution = new ToolExecutionService(chat.app, chat);
  chat.showThinkingProcess = true;
  if (unattended) chat.isUnattendedTurn = () => true;

  return { harness, chat, dispatched, approveSpy, invoke };
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.chatManager;
  delete window.i18nManager;
  document.body.innerHTML = '';
  while (tempDirs.length) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('multi-genome windowId schema contract and mid-turn expansion', () => {
  it('marks windowId required in multi-genome schemas for unconditional window-target tools only', () => {
    const adapter = new DynamicToolsSnapshotAdapter(manifest, {});

    for (const toolName of [
      'simulate_gel_electrophoresis',
      'open_construct_in_tab',
      'delete_annotation',
      'list_action_reports',
      'open_action_topic',
    ]) {
      const def = adapter.getToolDefinition(toolName);
      const multi = adapter.toNativeFunctionTool(def, { includeWindowRoutingParams: true });
      const single = adapter.toNativeFunctionTool(def, { includeWindowRoutingParams: false });

      expect(ToolSideEffects.requiresStaticWindowTarget(toolName), toolName).toBe(true);
      expect(multi.function.parameters.properties.windowId, toolName).toBeDefined();
      expect(multi.function.parameters.required, toolName).toContain('windowId');
      expect(multi.function.parameters.properties.windowId.description, toolName).toMatch(/^Required in multi-genome/);
      expect(single.function.parameters.properties.windowId, toolName).toBeUndefined();
      expect(single.function.parameters.required || [], toolName).not.toContain('windowId');
    }

    expect(
      adapter.validateToolCall(
        'open_construct_in_tab',
        { constructId: 'cst_1' },
        { includeWindowRoutingParams: true }
      ).valid
    ).toBe(false);
    expect(
      adapter.validateToolCall(
        'open_construct_in_tab',
        { constructId: 'cst_1', windowId: 'win_1' },
        { includeWindowRoutingParams: true }
      ).valid
    ).toBe(true);

    // Read-only and conditional tools keep windowId optional in schema.
    for (const toolName of [
      'get_genome_info',
      'find_gene_by_name',
      'plan_cloning_strategy',
      'design_and_verify_cloning',
      'set_panel_layout',
      'list_action_topics',
    ]) {
      const def = adapter.getToolDefinition(toolName);
      const multi = adapter.toNativeFunctionTool(def, { includeWindowRoutingParams: true });
      expect(ToolSideEffects.requiresStaticWindowTarget(toolName), toolName).toBe(false);
      expect(multi.function.parameters.properties.windowId, toolName).toBeDefined();
      expect(multi.function.parameters.required || [], toolName).not.toContain('windowId');
    }

    // ChatBox-local excluded tools and benchmark control tools never require windowId.
    const tabsTool = adapter.toNativeFunctionTool(adapter.getToolDefinition('list_genome_tabs'), {
      includeWindowRoutingParams: true,
    });
    expect(tabsTool.function.parameters.properties.windowId).toBeUndefined();
    const benchTool = adapter.toNativeFunctionTool(adapter.getToolDefinition('get_benchmark_results'), {
      includeWindowRoutingParams: true,
    });
    expect(benchTool.function.parameters.required || []).not.toContain('windowId');
  });

  it('preserves required windowId and adds multi-genome reminder during mid-turn expansion', () => {
    const adapter = new DynamicToolsSnapshotAdapter(manifest, {});
    const chat = {
      dynamicTools: adapter,
      workspaceWindows: [
        { windowId: 'win_1', genomeName: 'E_coli.gbk' },
        { windowId: 'win_2', genomeName: 'pET28a.gb' },
      ],
      workspaceScope: { mode: 'all', windowIds: [] },
      currentNativeTools: [],
      lastSystemPromptMetadata: { selectedTools: [{ name: 'get_genome_info' }], selectedToolCount: 1 },
    };

    const result = ToolCallReview.appendAdvertisedTools(chat, [
      'simulate_gel_electrophoresis',
      'open_construct_in_tab',
    ]);
    expect(result.expanded).toBe(true);
    expect(result.addedTools).toEqual(['simulate_gel_electrophoresis', 'open_construct_in_tab']);
    for (const nativeTool of chat.currentNativeTools) {
      expect(nativeTool.function.parameters.required).toContain('windowId');
    }

    const msg = ToolCallReview.buildToolAvailabilityMessage(chat, result.addedTools, true);
    expect(msg).toContain('Multiple genome tabs are in scope: include an explicit windowId');
    expect(msg).toContain('simulate_gel_electrophoresis, open_construct_in_tab');
  });
});

describe('interactive window-target confirmation dialog vs pre-dispatch blocking', () => {
  it('prompts for target tab confirmation in interactive Full Access turns instead of blocking, and executes with the confirmed windowId', async () => {
    const { harness, chat, dispatched, approveSpy } = setupMultiGenomeWorkspaceHarness({
      permissionMode: 'full_access',
      approveActions: (requests, options) => {
        expect(options.scopedWindows.map(w => w.windowId)).toEqual(['win_1', 'win_2']);
        expect(options.activeWindowId).toBe('win_1');
        for (const tool of requests) {
          if (tool.confirmWindowTarget) {
            tool.parameters = { ...tool.parameters, windowId: 'win_2' };
          }
        }
        return true;
      },
      responses: [
        openAiToolCall('get_genome_info', { windowId: 'win_1' }, { id: 'call_r1' }),
        {
          role: 'assistant',
          content: '',
          finish_reason: 'tool_calls',
          provider: 'openai',
          tool_calls: [
            { id: 'call_r2_a', type: 'function', function: { name: 'simulate_gel_electrophoresis', arguments: '{"fragments":[5240]}' } },
            { id: 'call_r2_b', type: 'function', function: { name: 'open_construct_in_tab', arguments: '{"constructId":"cst_1"}' } },
          ],
        },
        {
          role: 'assistant',
          content: '',
          finish_reason: 'tool_calls',
          provider: 'openai',
          tool_calls: [
            { id: 'call_r3_ok', type: 'function', function: { name: 'get_genome_info', arguments: '{"windowId":"win_1"}' } },
            { id: 'call_r3_a', type: 'function', function: { name: 'simulate_gel_electrophoresis', arguments: '{"fragments":[5240]}' } },
            { id: 'call_r3_b', type: 'function', function: { name: 'open_construct_in_tab', arguments: '{"constructId":"cst_1"}' } },
          ],
        },
        'Gel simulation and construct tab are ready.',
      ],
    });

    const reply = await harness.send('Run the follow-up verification for lysC.');
    expect(reply).toBe('Gel simulation and construct tab are ready.');
    expect(approveSpy).toHaveBeenCalledTimes(1);
    expect(approveSpy.mock.calls[0][0].map(t => [t.tool_name, t.confirmWindowTarget])).toEqual([
      ['simulate_gel_electrophoresis', true],
      ['open_construct_in_tab', true],
    ]);
    expect(dispatched.filter(call => call.toolName !== 'get_current_state')).toEqual([
      { toolName: 'get_genome_info', windowId: 'win_1' },
      { toolName: 'get_genome_info', windowId: 'win_1' },
      { toolName: 'simulate_gel_electrophoresis', windowId: 'win_2' },
      { toolName: 'open_construct_in_tab', windowId: 'win_2' },
    ]);
    expect(chat.getRuntimeReceipt()).toMatchObject({
      status: 'completed',
      approval: { status: 'approved', count: 2 },
      totals: { completed: 4, blocked: 0, failed: 0 },
    });
  });

  it('cancels the entire batch with zero dispatches if the user declines target confirmation', async () => {
    const { harness, chat, dispatched, approveSpy } = setupMultiGenomeWorkspaceHarness({
      permissionMode: 'full_access',
      approveActions: () => false,
      responses: [
        openAiToolCall('get_genome_info', { windowId: 'win_1' }, { id: 'call_r1' }),
        {
          role: 'assistant',
          content: '',
          finish_reason: 'tool_calls',
          provider: 'openai',
          tool_calls: [
            { id: 'call_r2_b', type: 'function', function: { name: 'open_construct_in_tab', arguments: '{"constructId":"cst_1"}' } },
          ],
        },
        {
          role: 'assistant',
          content: '',
          finish_reason: 'tool_calls',
          provider: 'openai',
          tool_calls: [
            { id: 'call_r3_ok', type: 'function', function: { name: 'get_genome_info', arguments: '{"windowId":"win_1"}' } },
            { id: 'call_r3_b', type: 'function', function: { name: 'open_construct_in_tab', arguments: '{"constructId":"cst_1"}' } },
          ],
        },
      ],
    });

    const reply = await harness.send('Open construct.');
    expect(approveSpy).toHaveBeenCalledTimes(1);
    expect(dispatched.filter(call => call.toolName !== 'get_current_state')).toEqual([
      { toolName: 'get_genome_info', windowId: 'win_1' },
    ]);
    expect(reply).toContain('Approval was not given');
    expect(chat.getRuntimeReceipt()).toMatchObject({
      status: 'cancelled',
      stopCode: 'approval_declined',
      approval: { status: 'declined', count: 1 },
      totals: { completed: 1, cancelled: 2, blocked: 0, failed: 0 },
    });
  });

  it('renders an in-scope target dropdown in ToolCallReview.reviewApproval and binds the chosen windowId only on trusted approve', async () => {
    const origShowModal = HTMLDialogElement.prototype.showModal;
    const origAddEventListener = HTMLButtonElement.prototype.addEventListener;
    let approveHandler = null;
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute('open', '');
    };
    HTMLButtonElement.prototype.addEventListener = function addEventListener(type, listener, options) {
      if (type === 'click' && this.classList.contains('btn-primary')) {
        approveHandler = listener;
      }
      return origAddEventListener.call(this, type, listener, options);
    };
    try {
      const tools = [
        {
          tool_name: 'open_construct_in_tab',
          parameters: { constructId: 'cst_1' },
          requiresIntentApproval: true,
          confirmWindowTarget: true,
        },
      ];
      const scopedWindows = [
        { windowId: 'win_1', genomeName: 'E_coli.gbk' },
        { windowId: 'win_2', genomeName: 'pBR322.gb' },
      ];
      const pending = ToolCallReview.reviewApproval(tools, undefined, 'Open construct', {
        scopedWindows,
        activeWindowId: 'win_1',
      });
      const dialog = document.querySelector('dialog.chat-tool-authorization');
      expect(dialog).toBeTruthy();
      const select = dialog.querySelector('select.chat-tool-target-select');
      expect(select).toBeTruthy();
      expect(select.value).toBe('win_1');
      expect([...select.options].map(opt => opt.value)).toEqual(['win_1', 'win_2']);
      select.value = 'win_2';

      // Untrusted click must not approve or bind windowId.
      const approveBtn = dialog.querySelector('button.btn-primary');
      approveBtn.click();
      expect(tools[0].parameters.windowId).toBeUndefined();

      // Trusted click binds the human-selected windowId and resolves true.
      expect(typeof approveHandler).toBe('function');
      approveHandler({ isTrusted: true });

      expect(await pending).toBe(true);
      expect(tools[0].parameters).toEqual({ constructId: 'cst_1', windowId: 'win_2' });
    } finally {
      HTMLDialogElement.prototype.showModal = origShowModal;
      HTMLButtonElement.prototype.addEventListener = origAddEventListener;
    }
  });

  it('still blocks atomically before dispatch for unattended turns or out-of-scope windowIds without opening a dialog', async () => {
    // 1. Unattended turn with missing windowId -> blocked before dispatch
    const unattendedRun = setupMultiGenomeWorkspaceHarness({
      permissionMode: 'full_access',
      unattended: true,
      responses: [
        openAiToolCall('get_genome_info', { windowId: 'win_1' }, { id: 'call_r1' }),
        {
          role: 'assistant',
          content: '',
          finish_reason: 'tool_calls',
          provider: 'openai',
          tool_calls: [
            { id: 'call_r2_a', type: 'function', function: { name: 'simulate_gel_electrophoresis', arguments: '{}' } },
            { id: 'call_r2_b', type: 'function', function: { name: 'open_construct_in_tab', arguments: '{"constructId":"cst_1"}' } },
          ],
        },
        {
          role: 'assistant',
          content: '',
          finish_reason: 'tool_calls',
          provider: 'openai',
          tool_calls: [
            { id: 'call_r3_ok', type: 'function', function: { name: 'get_genome_info', arguments: '{"windowId":"win_1"}' } },
            { id: 'call_r3_a', type: 'function', function: { name: 'simulate_gel_electrophoresis', arguments: '{}' } },
            { id: 'call_r3_b', type: 'function', function: { name: 'open_construct_in_tab', arguments: '{"constructId":"cst_1"}' } },
          ],
        },
      ],
    });

    const reply = await unattendedRun.harness.send('Simulate gel and open construct.');
    expect(unattendedRun.dispatched.filter(call => call.toolName !== 'get_current_state')).toEqual([
      { toolName: 'get_genome_info', windowId: 'win_1' },
    ]);
    expect(unattendedRun.approveSpy).not.toHaveBeenCalled();
    expect(reply).toContain('No calls in this batch ran (3 withheld).');
    expect(reply).toContain('Earlier calls reported success (1).');
    expect(TurnRecovery.isAppGeneratedNotice(reply)).toBe(true);
    expect(TurnRecovery.isAppGeneratedNotice('缺少窗口目标或目标超出当前范围。本批次未执行任何调用（已拦截 2 项）。')).toBe(true);

    const receipt = unattendedRun.chat.getRuntimeReceipt();
    expect(receipt).toMatchObject({
      status: 'blocked',
      stopCode: 'workspace_target_blocked',
      totals: { completed: 1, blocked: 3, failed: 0, unknown: 0 },
    });
    expect(receipt.records.map(r => [r.name, r.status, r.errorCategory, r.phase])).toEqual([
      ['get_genome_info', 'completed', null, null],
      ['get_genome_info', 'blocked', 'batch_withheld', 'before_dispatch'],
      ['simulate_gel_electrophoresis', 'blocked', 'window_target_required', 'before_dispatch'],
      ['open_construct_in_tab', 'blocked', 'window_target_required', 'before_dispatch'],
    ]);
    expect(BenchmarkEvidence.runtimeOutcome('workspace target blocked before dispatch')).toBe('blocked');

    // 2. Interactive turn with explicit out-of-scope windowId -> never redirected by dialog; blocked before dispatch
    const outOfScopeRun = setupMultiGenomeWorkspaceHarness({
      permissionMode: 'full_access',
      responses: [
        openAiToolCall('get_genome_info', { windowId: 'win_foreign' }, { id: 'call_bad' }),
      ],
    });
    await outOfScopeRun.harness.send('Inspect genome.');
    expect(outOfScopeRun.approveSpy).not.toHaveBeenCalled();
    expect(outOfScopeRun.dispatched.filter(call => call.toolName !== 'get_current_state')).toEqual([]);
    expect(outOfScopeRun.chat.getRuntimeReceipt()).toMatchObject({
      status: 'blocked',
      stopCode: 'workspace_target_blocked',
      records: [{ name: 'get_genome_info', status: 'blocked', errorCategory: 'window_target_unavailable', phase: 'before_dispatch' }],
    });
  });

  it('distinguishes ChatBox-local vs window-routed calls, parameter-dependent side effects, and read_only denial', () => {
    const chat = {
      isWorkspaceChatMode: () => true,
      activeTurnTarget: { collaboration: false },
      resolveScopedWindowIds: () => ['win_1', 'win_2'],
      chatBoxSettingsManager: { getSetting: () => 'read_only' },
    };

    expect(
      ToolExecutionService.workspaceTargetBlocks(chat, [
        { tool_name: 'set_panel_layout', parameters: { panel: 'chatbox', position: 'left' } },
        { tool_name: 'find_gene_by_name', parameters: { name: 'lysC', navigate_to_gene: false } },
      ])
    ).toBeNull();

    const blocks = ToolExecutionService.workspaceTargetBlocks(chat, [
      { tool_name: 'set_panel_layout', parameters: { panel: 'track_manager', position: 'right' } },
      { tool_name: 'find_gene_by_name', parameters: { name: 'lysC', navigate_to_gene: true } },
    ]);
    expect(blocks.map(entry => entry.errorCode)).toEqual(['WINDOW_TARGET_REQUIRED', 'WINDOW_TARGET_REQUIRED']);
    expect(ToolCallReview.canConfirmWindowTarget(chat, blocks)).toBe(false);

    expect(
      ToolExecutionService.workspaceTargetBlocks(chat, [
        { tool_name: 'simulate_gel_electrophoresis', parameters: { windowId: '   ' } },
        { tool_name: 'get_genome_info', parameters: { windowId: 'win_foreign' } },
      ]).map(entry => entry.errorCode)
    ).toEqual(['WINDOW_TARGET_REQUIRED', 'WINDOW_TARGET_UNAVAILABLE']);
  });
});

describe('main-process IPC safety guard, InternalMCPServer error forwarding, and queue metadata propagation', () => {
  it('returns structured before_dispatch errorCode from ipc-workspace-chat and propagates through ToolExecutionQueue', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-guard-'));
    tempDirs.push(dir);
    const handlers = new Map();
    const ipcMain = new EventEmitter();
    ipcMain.handle = (channel, fn) => handlers.set(channel, fn);

    const w1 = fakeWindow({ focused: true, title: 'K12' });
    const w2 = fakeWindow({ title: 'O157' });
    const registry = new Map([
      ['win_1', { window: w1, genomeName: 'K12.gbk', status: 'genome-loaded' }],
      ['win_2', { window: w2, genomeName: 'O157.gbk', status: 'genome-loaded' }],
    ]);
    const gateway = new ToolGateway({ getWindowRegistry: () => registry, logger: { warn: vi.fn() } });
    gateway.attachIpc(ipcMain);

    registerWorkspaceChatIpcHandlers({
      ipcMain,
      app: { getPath: () => dir },
      BrowserWindow: { fromWebContents: () => null },
      windowRegistry: registry,
      toolGateway: gateway,
      getCurrentMainWindow: () => w1,
    });

    const blocked = await handlers.get('workspace-chat:execute-tool')(
      { sender: w1.webContents },
      { toolName: 'simulate_gel_electrophoresis', parameters: {}, requireExplicitTarget: true }
    );
    expect(blocked).toMatchObject({
      success: false,
      errorCode: 'WINDOW_TARGET_REQUIRED',
      phase: 'before_dispatch',
    });
    expect(w1.webContents.send).not.toHaveBeenCalled();
    expect(w2.webContents.send).not.toHaveBeenCalled();

    const chat = {
      throwIfConversationAborted: () => {},
      cloneToolParameters: p => ({ ...(p || {}) }),
      resolveToolParameterReferences: p => p,
      toolParametersContainReferences: () => false,
      normalizeToolParams: (_, p) => p,
      areToolParametersEqual: () => true,
      createToolResultSummary: r => r,
      updateToolExecutionStateRecord: ToolExecutionQueue.updateToolExecutionStateRecord,
      dynamicTools: { toolsByName: new Map([['simulate_gel_electrophoresis', {}]]) },
      executeToolByName: async () => {
        throw Object.assign(new Error(blocked.error), { errorCode: blocked.errorCode, phase: blocked.phase });
      },
    };
    const state = ToolExecutionQueue.createToolExecutionState('simulate gel');
    const rec = ToolExecutionQueue.recordToolExecutionState(
      chat,
      state,
      { tool_name: 'simulate_gel_electrophoresis', parameters: {} },
      'queued'
    );
    const results = await ToolExecutionQueue.executePendingToolExecutionQueue(chat, [
      { tool_name: 'simulate_gel_electrophoresis', parameters: {}, executionId: rec.id },
    ]);
    expect(results[0]).toMatchObject({
      success: false,
      errorCode: 'WINDOW_TARGET_REQUIRED',
      phase: 'before_dispatch',
    });

    ToolExecutionQueue.markToolExecutionResults(
      chat,
      state,
      [{ tool_name: 'simulate_gel_electrophoresis', parameters: {}, executionId: rec.id }],
      results,
      1
    );
    const receipt = new RuntimeReceipt('t-ipc', 'chatbox', 'full_access');
    receipt.ledger(state.records, chat);
    expect(receipt.snapshot().records[0]).toMatchObject({
      name: 'simulate_gel_electrophoresis',
      status: 'failed',
      errorCategory: 'window_target_required',
      phase: 'before_dispatch',
    });
  });

  it('preserves real tool error messages, errorCode, and phase across InternalMCPServer ChatManager wrapping', async () => {
    const server = Object.create(InternalMCPServer.prototype);
    server.genomeStudio = {
      chatManager: {
        executeToolByName: vi.fn(async () => ({
          success: false,
          error: 'Lane 4 must include a non-empty fragments array.',
          errorCode: 'INVALID_LANE',
          phase: 'input_validation',
        })),
      },
    };

    const raw = await server.executeMethod(
      'simulateGelElectrophoresis',
      { lanes: [{ fragments: [] }] },
      null,
      null,
      null,
      'simulate_gel_electrophoresis'
    );
    const normalized = ToolResult.normalize(raw);
    expect(raw).toMatchObject({
      success: false,
      executedVia: 'ChatManager',
      result: {
        success: false,
        error: 'Lane 4 must include a non-empty fragments array.',
      },
    });
    expect(normalized).toMatchObject({
      success: false,
      error: 'Lane 4 must include a non-empty fragments array.',
      errorCode: 'INVALID_LANE',
      phase: 'input_validation',
    });
  });
});

describe('WorkflowProgressView, ChatDebugReport, and bilingual status presentation', () => {
  it('renders blocked target categories, before_dispatch phase, and bilingual labels without leaking private data', () => {
    document.body.innerHTML =
      '<div id="llmChatPanel"><div id="chatMessages"></div><div class="chat-input-container"></div></div>';
    const receipt = {
      version: 1,
      status: 'blocked',
      source: 'chatbox',
      round: 6,
      maxRounds: 20,
      permissionMode: 'full_access',
      scope: { mode: 'all', targetCount: 6 },
      approval: { status: 'not_requested', count: 0 },
      coordination: 'enabled',
      startedAt: '2026-12-26T02:00:00.000Z',
      updatedAt: '2026-12-26T02:00:05.000Z',
      endedAt: '2026-12-26T02:00:05.000Z',
      stopCode: 'workspace_target_blocked',
      totals: { pending: 0, running: 0, blocked: 3, completed: 1, failed: 0, cancelled: 0, unknown: 0 },
      records: [
        { name: 'get_genome_info', domain: 'chatbox', status: 'completed', round: 1, updatedAt: '2026-12-26T02:00:01.000Z' },
        {
          name: 'get_genome_info',
          domain: 'chatbox',
          status: 'blocked',
          errorCategory: 'batch_withheld',
          phase: 'before_dispatch',
          round: 6,
          updatedAt: '2026-12-26T02:00:05.000Z',
        },
        {
          name: 'simulate_gel_electrophoresis',
          domain: 'chatbox',
          status: 'blocked',
          errorCategory: 'window_target_required',
          phase: 'before_dispatch',
          round: 6,
          updatedAt: '2026-12-26T02:00:05.000Z',
        },
        {
          name: 'open_construct_in_tab',
          domain: 'chatbox',
          status: 'blocked',
          errorCategory: 'private-untrusted-category',
          phase: 'private-phase',
          round: 6,
          updatedAt: '2026-12-26T02:00:05.000Z',
        },
      ],
    };

    window.chatManager = { getRuntimeReceipt: () => receipt };
    window.dispatchEvent(new CustomEvent('codexomics:runtime-receipt'));

    const panel = document.querySelector('#workflowProgressPanel');
    expect(panel.dataset.status).toBe('blocked');
    expect(panel.textContent).toContain('Stop reasonWindow target missing or out of scope');
    expect(panel.textContent).toContain('Tool reported success: 1');
    expect(panel.textContent).toContain('Blocked: 3');
    expect(panel.textContent).toContain('Error category: Explicit window target required');
    expect(panel.textContent).toContain('Error category: Withheld with blocked batch');
    expect(panel.textContent).toContain('Execution phase: Before dispatch');
    expect(panel.textContent).toContain('The application reported withholding proposed calls.');
    expect(panel.textContent).not.toMatch(/private-untrusted-category|private-phase/);

    const translate = key => zhUi.messages[key] || key;
    expect(StatusPresentation.label('toolError', 'window_target_required', translate)).toBe('需要明确指定窗口目标');
    expect(StatusPresentation.label('toolError', 'window_target_unavailable', translate)).toBe('窗口目标不可用或超出当前范围');
    expect(StatusPresentation.label('toolError', 'batch_withheld', translate)).toBe('随同被拦截批次未执行');
    expect(StatusPresentation.label('executionPhase', 'before_dispatch', translate)).toBe('分发前');

    window.i18nManager = { copy: translate };
    window.dispatchEvent(new CustomEvent('app-language-changed'));
    expect(panel.textContent).toContain('窗口目标缺失或超出范围');
    expect(panel.textContent).toContain('需要明确指定窗口目标');
    expect(panel.textContent).toContain('执行阶段: 分发前');

    const report = ChatDebugReport.receiptText(receipt);
    expect(report).toContain('Stop code: workspace_target_blocked');
    expect(report).toContain('error category batch_withheld · phase before_dispatch');
    expect(report).toContain('error category window_target_required · phase before_dispatch');
    expect(report).toContain('The application reported withholding proposed calls.');
    expect(report).not.toMatch(/private-untrusted-category|private-phase/);
  });
});

it('keeps the receiving agent tab pinned even when another tab has focus', async () => {
  const chat = Object.create(ChatManager.prototype);
  Object.assign(chat, {
    app: { windowId: 'A' },
    automation: { kind: 'agent' },
    agentPromptRequestId: 'agent',
    conversationState: { currentRequestId: 'agent' },
    workspaceActiveWindowId: 'B', workspaceWindows: [{ windowId: 'A' }, { windowId: 'B' }],
  });
  chat.activeTurnTarget = await chat.captureTurnWorkspaceTarget();
  expect(chat.resolveScopedWindowIds()).toEqual(['A']);
  expect(chat.resolveScopedWindowIds(['B'])).toEqual([]);
  const call = { tool_name: 'get_genome_info', parameters: { windowId: 'B' } };
  expect(ToolExecutionService.workspaceTargetBlocks(chat, [call])[0].errorCode).toBe('WINDOW_TARGET_UNAVAILABLE');
  const service = new ToolExecutionService(chat.app, chat);
  await expect(service._dispatch(call.tool_name, call.parameters)).resolves.toMatchObject({
    success: false, errorCode: 'WINDOW_TARGET_UNAVAILABLE',
  });
  delete chat.app.windowId;
  chat.configManager = { resolveWindowId: () => 'A' };
  expect((await chat.captureTurnWorkspaceTarget()).activeWindowId).toBe('A');
  chat.configManager = null;
  await expect(chat.captureTurnWorkspaceTarget()).rejects.toThrow(/not ready/);
});

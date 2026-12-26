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

  it('preserves required windowId when mid-turn expansion advertises cloning and gel tools', () => {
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
  });
});

describe('atomic pre-dispatch workspace target guard in the ChatBox loop', () => {
  it('blocks an entire multi-genome batch before dispatch, separates offending and withheld calls, and preserves earlier successes', async () => {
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
        return { success: true, result: { genome: 'E_coli.gbk', length: 4641652 } };
      }
      return { success: true };
    });
    vi.stubGlobal('ipcRenderer', { invoke });

    const approveActions = vi.fn(() => true);
    const harness = createAgentLoopHarness({
      config: { 'chatboxSettings.toolPermissionMode': 'full_access', 'llm.functionCallRounds': 10 },
      advertisedTools: ['get_genome_info'],
      approveActions,
      responses: [
        // Round 1: read-only call succeeds.
        openAiToolCall('get_genome_info', { windowId: 'win_1' }, { id: 'call_r1' }),
        // Round 2: unadvertised tools trigger mid-turn expansion.
        {
          role: 'assistant',
          content: '',
          finish_reason: 'tool_calls',
          provider: 'openai',
          tool_calls: [
            { id: 'call_r2_a', type: 'function', function: { name: 'simulate_gel_electrophoresis', arguments: '{}' } },
            {
              id: 'call_r2_b',
              type: 'function',
              function: { name: 'open_construct_in_tab', arguments: '{"constructId":"cst_1"}' },
            },
          ],
        },
        // Round 3: model omits windowId on two mutating calls alongside one valid sibling call.
        {
          role: 'assistant',
          content: '',
          finish_reason: 'tool_calls',
          provider: 'openai',
          tool_calls: [
            { id: 'call_r3_ok', type: 'function', function: { name: 'get_genome_info', arguments: '{"windowId":"win_1"}' } },
            { id: 'call_r3_a', type: 'function', function: { name: 'simulate_gel_electrophoresis', arguments: '{}' } },
            {
              id: 'call_r3_b',
              type: 'function',
              function: { name: 'open_construct_in_tab', arguments: '{"constructId":"cst_1"}' },
            },
          ],
        },
      ],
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

    const reply = await harness.send('Simulate gel and open construct.');

    // Round 1 dispatched get_genome_info once (plus turn-start context hydration);
    // Round 3 dispatched ZERO times (even the valid get_genome_info sibling was withheld).
    expect(dispatched.filter(call => call.toolName !== 'get_current_state')).toEqual([
      { toolName: 'get_genome_info', windowId: 'win_1' },
    ]);
    expect(approveActions).not.toHaveBeenCalled();

    // Notice explains both withheld batch and prior reported successes, and is filtered from future transcripts.
    expect(reply).toContain('No calls in this batch ran (3 withheld).');
    expect(reply).toContain('Earlier calls reported success (1).');
    expect(reply).toContain('Rollback is unverified.');
    expect(TurnRecovery.isAppGeneratedNotice(reply)).toBe(true);
    expect(TurnRecovery.isAppGeneratedNotice('缺少窗口目标或目标超出当前范围。本批次未执行任何调用（已拦截 2 项）。')).toBe(true);

    // Runtime receipt accurately separates earlier completed call, withheld sibling, and offending calls.
    const receipt = chat.getRuntimeReceipt();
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
  });

  it('distinguishes ChatBox-local vs window-routed calls, parameter-dependent side effects, and out-of-scope targets', () => {
    const chat = {
      isWorkspaceChatMode: () => true,
      activeTurnTarget: { collaboration: false },
      resolveScopedWindowIds: () => ['win_1', 'win_2'],
    };

    // ChatBox-local panel placement and read-only find_gene_by_name are allowed without windowId.
    expect(
      ToolExecutionService.workspaceTargetBlocks(chat, [
        { tool_name: 'set_panel_layout', parameters: { panel: 'chatbox', position: 'left' } },
        { tool_name: 'find_gene_by_name', parameters: { name: 'lysC', navigate_to_gene: false } },
      ])
    ).toBeNull();

    // Window-local panel placement or navigating find_gene_by_name without windowId blocks the batch.
    expect(
      ToolExecutionService.workspaceTargetBlocks(chat, [
        { tool_name: 'set_panel_layout', parameters: { panel: 'track_manager', position: 'right' } },
        { tool_name: 'find_gene_by_name', parameters: { name: 'lysC', navigate_to_gene: true } },
      ]).map(entry => entry.errorCode)
    ).toEqual(['WINDOW_TARGET_REQUIRED', 'WINDOW_TARGET_REQUIRED']);

    // Blank windowId on a required tool classifies as WINDOW_TARGET_REQUIRED; out-of-scope classifies as WINDOW_TARGET_UNAVAILABLE.
    expect(
      ToolExecutionService.workspaceTargetBlocks(chat, [
        { tool_name: 'simulate_gel_electrophoresis', parameters: { windowId: '   ' } },
        { tool_name: 'get_genome_info', parameters: { windowId: 'win_foreign' } },
      ]).map(entry => entry.errorCode)
    ).toEqual(['WINDOW_TARGET_REQUIRED', 'WINDOW_TARGET_UNAVAILABLE']);
  });
});

describe('main-process IPC safety guard and queue metadata propagation', () => {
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

    // Propagate thrown errorCode/phase through ToolExecutionQueue into RuntimeReceipt.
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

    // Bilingual Chinese presentation via zh-CN/ui.json.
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

    // Debug report exports exact allowlisted stop code, error categories, and phase without leaking untrusted values.
    const report = ChatDebugReport.receiptText(receipt);
    expect(report).toContain('Stop code: workspace_target_blocked');
    expect(report).toContain('error category batch_withheld · phase before_dispatch');
    expect(report).toContain('error category window_target_required · phase before_dispatch');
    expect(report).toContain('The application reported withholding proposed calls.');
    expect(report).not.toMatch(/private-untrusted-category|private-phase/);
  });
});

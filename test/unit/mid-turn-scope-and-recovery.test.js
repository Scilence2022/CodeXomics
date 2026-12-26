import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const ChatManager = require('../../src/renderer/modules/ChatManager.js');
const DynamicToolsSnapshotAdapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter.js');
const ToolCallReview = require('../../src/renderer/modules/chat/services/ToolCallReview.js');
const ToolExecutionService = require('../../src/renderer/modules/chat/services/ToolExecutionService.js');
const ToolExecutionQueue = require('../../src/renderer/modules/chat/services/ToolExecutionQueue.js');
const TurnRecovery = require('../../src/renderer/modules/chat/services/TurnRecovery.js');
const { ToolGateway } = require('../../src/main/tool-gateway.js');
const { registerWorkspaceChatIpcHandlers } = require('../../src/main/ipc-workspace-chat.js');
const workspaceHostManager = require('../../src/main/workspace-host-manager.js');
const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
const { createAgentLoopHarness } = require('../helpers/agent-loop-harness.js');

function fakeWindow({ focused = false, title = 'CodeXomics' } = {}) {
  const webContents = new EventEmitter();
  webContents.send = vi.fn();
  webContents.isDestroyed = () => false;
  webContents.isLoading = () => false;
  webContents.getTitle = () => title;
  return {
    webContents,
    isDestroyed: () => false,
    isFocused: () => focused,
    isVisible: () => true,
    getTitle: () => title,
  };
}

function fakeProjectDocument(contextId = 'doc-project-1') {
  return {
    id: contextId,
    contextId,
    kind: 'project',
    title: 'Project Manager',
    isDestroyed: () => false,
    isVisible: () => true,
    webContents: { isDestroyed: () => false, getTitle: () => 'Project Manager', getURL: () => '' },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete window.electronAPI;
});

describe('mid-turn genome scope adoption', () => {
  it('adopts a newly opened genome tab, pins its first loadId, and guards CLI mutations', async () => {
    const handlers = new Map();
    const chatView = fakeWindow({ title: 'Workspace Chat' });
    const doc = fakeProjectDocument('doc-project-1');
    const host = {
      workspaceId: 'workspace_host_1_1',
      chatView,
      viewIds: [],
      documents: new Map([[doc.id, doc]]),
      activeViewId: null,
      activeDocumentId: doc.id,
      stripOrder: [doc.id],
      agentReady: true,
    };
    const otherHost = {
      workspaceId: 'workspace_host_2_2',
      chatView: fakeWindow({ title: 'Other Chat' }),
      viewIds: ['win_other'],
      documents: new Map(),
      activeViewId: 'win_other',
      activeDocumentId: null,
      stripOrder: ['win_other'],
      agentReady: true,
    };

    const win2 = fakeWindow({ title: 'ECOLI.gbk' });
    const winOther = fakeWindow({ title: 'OTHER.gbk' });
    const registry = new Map();
    registry.set('win_other', { window: winOther, genomeName: 'OTHER.gbk', loadId: 'load-other', status: 'genome-loaded' });

    const gateway = new ToolGateway({ getWindowRegistry: () => registry });
    const workspaces = new Map([
      [host.workspaceId, host],
      [otherHost.workspaceId, otherHost],
    ]);

    vi.spyOn(workspaceHostManager, 'workspaces', 'get').mockReturnValue(workspaces);
    vi.spyOn(workspaceHostManager, 'getWorkspaceForChatWebContents').mockImplementation(sender =>
      sender === chatView.webContents ? host : null
    );
    vi.spyOn(workspaceHostManager, 'getWorkspaceForWindowId').mockImplementation(id => {
      if (host.viewIds.includes(id)) return host;
      if (otherHost.viewIds.includes(id)) return otherHost;
      return null;
    });
    vi.spyOn(workspaceHostManager, 'getWorkspaceChatState').mockReturnValue({
      workspaceId: host.workspaceId,
      chatVisible: true,
      chatDetached: false,
      chatWidth: 420,
    });
    vi.spyOn(workspaceHostManager, 'getStripOrder').mockImplementation(ws => ws.stripOrder || []);

    registerWorkspaceChatIpcHandlers({
      ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
      windowRegistry: registry,
      toolGateway: gateway,
      sessionStore: {},
    });

    const begin = await handlers.get('workspace-chat:begin-turn')(
      { sender: chatView.webContents },
      { mode: 'active', windowIds: [] }
    );
    expect(begin.turnId).toBeTruthy();
    expect(begin.targetIds).toEqual(['doc-project-1']);

    // Cross-workspace tab cannot be adopted in active mode.
    const crossWorkspace = await handlers.get('workspace-chat:adopt-turn-target')(
      { sender: chatView.webContents },
      { turnId: begin.turnId, windowId: 'win_other' }
    );
    expect(crossWorkspace).toMatchObject({ success: false });

    // Simulate manage_project(open_file) opening win_2 in this workspace before load-file completes (loadId = null).
    const entry2 = { window: win2, genomeName: null, loadId: null, status: 'registered' };
    registry.set('win_2', entry2);
    host.viewIds.push('win_2');
    host.stripOrder.push('win_2');
    host.activeViewId = 'win_2';
    host.activeDocumentId = null;

    // A pending CLI mutation on win_2 blocks adoption.
    gateway.pending.set('cli-req', { cliMutation: true, owner: win2.webContents });
    const blockedByCli = await handlers.get('workspace-chat:adopt-turn-target')(
      { sender: chatView.webContents },
      { turnId: begin.turnId, windowId: 'win_2' }
    );
    expect(blockedByCli).toMatchObject({ success: false });
    gateway.pending.delete('cli-req');

    const adopted = await handlers.get('workspace-chat:adopt-turn-target')(
      { sender: chatView.webContents },
      { turnId: begin.turnId, windowId: 'win_2' }
    );
    expect(adopted).toMatchObject({
      success: true,
      adopted: true,
      turnId: begin.turnId,
      targetIds: ['doc-project-1', 'win_2'],
    });
    expect(gateway.workspaceTurns.get(chatView.webContents)?.targets.has(win2.webContents)).toBe(true);

    // Execute-tool succeeds while loadId is still null (without asserting a null
    // expectedGenomeLoadId against a loading renderer), then pins the first loadId once loaded.
    const executeSpy = vi.spyOn(gateway, 'execute').mockResolvedValue({ ok: true });
    const firstCall = await handlers.get('workspace-chat:execute-tool')(
      { sender: chatView.webContents },
      { turnId: begin.turnId, windowId: 'win_2', toolName: 'get_current_state', parameters: {} }
    );
    expect(firstCall.success).toBe(true);
    expect(executeSpy.mock.calls[0][0].executionContext.expectedGenomeLoadId).toBeUndefined();

    entry2.loadId = 'load-ecoli-1';
    entry2.genomeName = 'ECOLI.gbk';
    entry2.status = 'genome-loaded';

    const afterLoad = await handlers.get('workspace-chat:execute-tool')(
      { sender: chatView.webContents },
      { turnId: begin.turnId, windowId: 'win_2', toolName: 'plan_cloning_strategy', parameters: {} }
    );
    expect(afterLoad.success).toBe(true);
    expect(executeSpy).toHaveBeenCalledTimes(2);
    expect(executeSpy.mock.calls[1][0].executionContext.expectedGenomeLoadId).toBe('load-ecoli-1');

    // A subsequent loadId change in win_2 is rejected as genome drift.
    entry2.loadId = 'load-ecoli-replaced';
    const drifted = await handlers.get('workspace-chat:execute-tool')(
      { sender: chatView.webContents },
      { turnId: begin.turnId, windowId: 'win_2', toolName: 'plan_cloning_strategy', parameters: {} }
    );
    expect(drifted.success).toBe(false);
    expect(drifted.error).toContain('Genome changed during this turn');
  });

  it('unlocks deferred skill/cloning tools and refreshes multi-genome windowId schemas when manage_project opens genomes', async () => {
    const adapter = new DynamicToolsSnapshotAdapter(manifest, {});
    const docTab = { windowId: 'doc-project-1', title: 'Project Manager', documentKind: 'project', metadataOnly: true };
    const win2 = { windowId: 'win_2', genomeName: 'ECOLI.gbk', status: 'genome-loaded', isActiveInWorkspace: true };
    const win3 = { windowId: 'win_3', genomeName: 'PBR322.gb', status: 'genome-loaded', isActiveInWorkspace: true };

    const openWindows = [docTab];
    const targetIds = ['doc-project-1'];
    const ipcInvoke = vi.fn(async (channel, payload) => {
      if (channel === 'workspace-chat:adopt-turn-target') {
        const nextTab = payload.windowId === 'win_2' ? win2 : win3;
        if (!openWindows.some(tab => tab.windowId === nextTab.windowId)) openWindows.push(nextTab);
        if (!targetIds.includes(nextTab.windowId)) targetIds.push(nextTab.windowId);
        return {
          success: true,
          adopted: true,
          turnId: payload.turnId,
          activeWindowId: nextTab.windowId,
          targetIds: [...targetIds],
          windows: openWindows.map(tab => ({ ...tab })),
        };
      }
      return { success: true };
    });
    vi.stubGlobal('ipcRenderer', { invoke: ipcInvoke });

    const openedFiles = { file_ecoli: 'win_2', file_pbr: 'win_3' };
    window.electronAPI = {
      projectManagerAction: vi.fn(async req => ({
        success: true,
        action: 'open_file',
        requested: true,
        windowId: openedFiles[req.parameters.fileIds[0]],
      })),
    };

    const harness = createAgentLoopHarness({ advertisedTools: ['manage_project', 'get_skill'] });
    const chat = harness.chatManager;
    chat.app.__isWorkspaceChat = true;
    chat.workspaceScope = { mode: 'all', windowIds: [] };
    chat.workspaceWindows = [docTab];
    chat.dynamicTools = adapter;
    chat.dynamicToolsEnabled = true;
    chat.services.execution = new ToolExecutionService(chat.app, chat);
    chat.services.skill = {
      getSkill: vi.fn(async () => ({
        success: true,
        skill_id: 'molecular_cloning',
        name: 'molecular_cloning',
        tools_used: ['plan_cloning_strategy', 'design_and_verify_cloning', 'open_construct_in_tab'],
        workflow: { steps: [{ tool: 'simulate_gel_electrophoresis' }] },
        guide: 'cloning guide',
      })),
    };
    chat.activeTurnTarget = {
      mode: 'all',
      turnId: 'turn-cloning',
      originalMessage: '请帮我设计分子克隆实验，把大肠杆菌 dapA 基因克隆到 pBR322 质粒上并模拟验证',
      scope: { mode: 'all', windowIds: ['doc-project-1'] },
      activeWindowId: 'doc-project-1',
      targetIds: ['doc-project-1'],
      windows: [docTab],
      documentContext: [{ id: 'doc-project-1', metadataOnly: true }],
    };
    chat.lastSystemPromptMetadata = {
      selectedTools: [{ name: 'manage_project' }, { name: 'get_skill' }],
      selectedToolCount: 2,
    };
    chat.currentNativeTools = ['manage_project', 'get_skill']
      .map(name => adapter.toNativeFunctionTool(adapter.getToolDefinition(name), { includeWindowRoutingParams: false }))
      .filter(Boolean);

    // Start in document_only: get_skill defers cloning tools while blocked.
    expect(chat.getDocumentScopeTools()).not.toBeNull();
    await ChatManager.prototype.getSkill.call(chat, { skill_id: 'molecular_cloning' });
    expect(chat.activeTurnTarget.deferredSkillTools).toEqual(
      expect.arrayContaining(['plan_cloning_strategy', 'design_and_verify_cloning', 'open_construct_in_tab'])
    );
    expect(chat.currentNativeTools.map(tool => tool.function.name)).not.toContain('plan_cloning_strategy');

    // Open ECOLI.gbk: exits document_only and immediately advertises deferred cloning tools.
    const openEcoli = await ChatManager.prototype.manageProject.call(chat, {
      action: 'open_file',
      fileIds: ['file_ecoli'],
    });
    expect(openEcoli).toMatchObject({
      success: true,
      windowId: 'win_2',
      scopeUpdated: true,
      activeGenomeWindowIds: ['win_2'],
    });
    expect(chat.getDocumentScopeTools()).toBeNull();
    expect(chat.currentNativeTools.map(tool => tool.function.name)).toEqual(
      expect.arrayContaining(['plan_cloning_strategy', 'design_and_verify_cloning', 'open_construct_in_tab'])
    );
    const singleGenomeConstructTool = chat.currentNativeTools.find(
      tool => tool.function.name === 'open_construct_in_tab'
    );
    expect(singleGenomeConstructTool.function.parameters.properties.windowId).toBeUndefined();

    // Open PBR322.gb: enters multi-genome mode and upgrades advertised schemas with windowId.
    const openPbr = await ChatManager.prototype.manageProject.call(chat, {
      action: 'open_file',
      fileIds: ['file_pbr'],
    });
    expect(openPbr).toMatchObject({
      success: true,
      windowId: 'win_3',
      scopeUpdated: true,
      activeGenomeWindowIds: ['win_2', 'win_3'],
    });
    expect(ToolCallReview.isMultiGenomeTurn(chat)).toBe(true);
    const multiGenomeConstructTool = chat.currentNativeTools.find(
      tool => tool.function.name === 'open_construct_in_tab'
    );
    expect(multiGenomeConstructTool.function.parameters.properties.windowId).toBeDefined();
    expect(multiGenomeConstructTool.function.parameters.required).toContain('windowId');
  });
});

describe('get_skill summary compaction and TurnRecovery scope-blocked exemption', () => {
  it('keeps get_skill execution state summaries compact so large guides do not blow the state digest cap', () => {
    const summary = ToolExecutionQueue.createToolResultSummary(
      { sanitizeResultForLLM: value => value },
      {
        tool: 'get_skill',
        result: {
          success: true,
          skill_id: 'molecular_cloning',
          name: 'molecular_cloning',
          category: 'cloning',
          tools_used: ['plan_cloning_strategy'],
          guide: 'g'.repeat(15000),
          workflow: { steps: [{ id: 's1' }] },
        },
      }
    );
    expect(summary).toEqual({
      success: true,
      skill_id: 'molecular_cloning',
      name: 'molecular_cloning',
      category: 'cloning',
      tools_used: ['plan_cloning_strategy'],
    });
  });

  it('completes cleanly when tools remain blocked by scope instead of looping into unverified failure', () => {
    let genomeUnlocked = false;
    const chat = {
      requestRequiresToolExecutionAnywhere: () => true,
      isInterimActionResponse: text => text.includes('接下来打开'),
      hasSuccessfulExecutionForRequest: () => false,
      getOutstandingRequestSteps: () => [{ capability: 'design' }],
      getToolAvailabilityContext: () => ({
        applicationTools: genomeUnlocked ? null : ['list_available_tools', 'manage_project'],
        scopeStatus: genomeUnlocked ? 'workspace_scope' : 'document_only',
      }),
      dynamicTools: {
        isToolAvailable: (name, availability) =>
          !availability.applicationTools || availability.applicationTools.includes(name),
      },
    };
    const state = {
      originalMessage: '设计分子克隆实验',
      records: [
        {
          tool: 'list_available_tools',
          status: 'success',
          resultSummary: {
            lookup_status: 'blocked_matches',
            blocked_match_count: 1,
            blocked_matches: [{ name: 'plan_cloning_strategy', reason: 'no genome tab in scope' }],
          },
        },
      ],
    };

    const blockedDecision = TurnRecovery.getModelTurnRecoveryDecision(
      chat,
      {
        stopReason: 'stop',
        text: '当前处于文档标签页作用域，克隆设计工具不可用。接下来打开基因组标签页后即可继续。',
        invalidToolCalls: [],
        suppressedToolCalls: [],
      },
      state,
      6,
      50
    );
    expect(blockedDecision.action).toBe('complete');

    // Once genome scope is unlocked, the old blocked lookup no longer excuses skipping execution.
    genomeUnlocked = true;
    const unlockedDecision = TurnRecovery.getModelTurnRecoveryDecision(
      chat,
      {
        stopReason: 'stop',
        text: '当前无法继续。',
        invalidToolCalls: [],
        suppressedToolCalls: [],
      },
      state,
      7,
      50
    );
    expect(unlockedDecision.action).toBe('retry');
  });
});

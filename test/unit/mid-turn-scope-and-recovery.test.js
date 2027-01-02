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

describe('in-turn load_genome_file anchor refresh, create_genome_tab adoption, and empty-tab diagnostics', () => {
  it('updates turn.loads after in-turn load_genome_file so subsequent tools do not self-brick while still blocking external drift', async () => {
    const handlers = new Map();
    const chatView = fakeWindow({ title: 'Workspace Chat' });
    const win1 = fakeWindow({ title: 'Empty Tab' });
    const host = {
      workspaceId: 'workspace_host_1_1',
      chatView,
      viewIds: ['win_1'],
      documents: new Map(),
      activeViewId: 'win_1',
      activeDocumentId: null,
      stripOrder: ['win_1'],
      agentReady: true,
    };

    const entry1 = { window: win1, genomeName: null, loadId: null, status: 'registered' };
    const registry = new Map([['win_1', entry1]]);
    const gateway = new ToolGateway({ getWindowRegistry: () => registry });

    vi.spyOn(workspaceHostManager, 'workspaces', 'get').mockReturnValue(new Map([[host.workspaceId, host]]));
    vi.spyOn(workspaceHostManager, 'getWorkspaceForChatWebContents').mockImplementation(sender =>
      sender === chatView.webContents ? host : null
    );
    vi.spyOn(workspaceHostManager, 'getWorkspaceForWindowId').mockImplementation(id => (id === 'win_1' ? host : null));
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
      { mode: 'all', windowIds: [] }
    );
    expect(begin.targetIds).toEqual(['win_1']);

    const executeSpy = vi.spyOn(gateway, 'execute').mockImplementation(async req => {
      if (req.toolName === 'load_genome_file') {
        entry1.loadId = 'load-ecoli-committed';
        entry1.genomeName = 'ECOLI.gbk';
        entry1.status = 'genome-loaded';
        return {
          success: true,
          result: {
            success: true,
            genomeName: 'ECOLI.gbk',
            genomeLoadId: 'load-ecoli-committed',
            filePath: '/tmp/ECOLI.gbk',
          },
        };
      }
      return { success: true, tool: req.toolName };
    });

    // Round 7: load_genome_file on initially empty win_1 updates turn.loads anchor
    const loadRes = await handlers.get('workspace-chat:execute-tool')(
      { sender: chatView.webContents },
      { turnId: begin.turnId, windowId: 'win_1', toolName: 'load_genome_file', parameters: { filePath: '/tmp/ECOLI.gbk' } }
    );
    expect(loadRes.success).toBe(true);
    expect(loadRes.workspaceState?.windows?.find(w => w.windowId === 'win_1')?.loadId).toBe('load-ecoli-committed');

    // Round 9 & 10: subsequent search_annotations and get_current_state succeed with the new loadId anchor
    const searchRes = await handlers.get('workspace-chat:execute-tool')(
      { sender: chatView.webContents },
      { turnId: begin.turnId, windowId: 'win_1', toolName: 'search_annotations', parameters: { query: 'thrA' } }
    );
    expect(searchRes.success).toBe(true);
    expect(executeSpy.mock.calls[1][0].executionContext.expectedGenomeLoadId).toBe('load-ecoli-committed');

    const stateRes = await handlers.get('workspace-chat:execute-tool')(
      { sender: chatView.webContents },
      { turnId: begin.turnId, windowId: 'win_1', toolName: 'get_current_state', parameters: {} }
    );
    expect(stateRes.success).toBe(true);

    // Out-of-band external genome replacement is still caught and rejected
    entry1.loadId = 'load-external-drift';
    const drifted = await handlers.get('workspace-chat:execute-tool')(
      { sender: chatView.webContents },
      { turnId: begin.turnId, windowId: 'win_1', toolName: 'search_annotations', parameters: { query: 'thrB' } }
    );
    expect(drifted.success).toBe(false);
    expect(drifted.error).toContain('Genome changed during this turn');
  });

  it('adopts a newly created genome tab from create_genome_tab into turn scope and refreshes windowId routing schemas', async () => {
    const adapter = new DynamicToolsSnapshotAdapter(manifest, {});
    const win1 = { windowId: 'win_1', genomeName: null, loadId: null, status: 'registered', isActiveInWorkspace: true };
    const win2 = { windowId: 'win_2', genomeName: 'ECOLI.gbk', loadId: 'load-ecoli-2', status: 'genome-loaded', isActiveInWorkspace: true };

    const ipcInvoke = vi.fn(async (channel, payload) => {
      if (channel === 'workspace-chat:adopt-turn-target' && payload.windowId === 'win_2') {
        return {
          success: true,
          adopted: true,
          turnId: payload.turnId,
          activeWindowId: 'win_2',
          targetIds: ['win_1', 'win_2'],
          windows: [
            { ...win1, isActiveInWorkspace: false },
            { ...win2, isActiveInWorkspace: true },
          ],
        };
      }
      return { success: true };
    });
    vi.stubGlobal('ipcRenderer', { invoke: ipcInvoke });

    const harness = createAgentLoopHarness({ advertisedTools: ['create_genome_tab', 'select_gene'] });
    const chat = harness.chatManager;
    chat.app.__isWorkspaceChat = true;
    chat.app._workspaceGenomeContext = { status: 'verified_empty', targetWindowId: 'win_1', sourceLoadId: null, turnId: 'turn-tab' };
    chat.workspaceScope = { mode: 'all', windowIds: [] };
    chat.workspaceWindows = [win1];
    chat.dynamicTools = adapter;
    chat.dynamicToolsEnabled = true;
    chat.refreshWorkspaceGenomeContext = vi.fn(async () => {
      chat.app._workspaceGenomeContext = { status: 'verified', targetWindowId: 'win_2', sourceLoadId: 'load-ecoli-2', turnId: 'turn-tab' };
      return { currentChromosome: 'U00096' };
    });
    chat.activeTurnTarget = {
      mode: 'all',
      turnId: 'turn-tab',
      originalMessage: 'Clone thrABC into pBR322',
      scope: { mode: 'all', windowIds: ['win_1'] },
      activeWindowId: 'win_1',
      targetIds: ['win_1'],
      windows: [win1],
      documentContext: [],
    };
    chat.lastSystemPromptMetadata = {
      selectedTools: [{ name: 'create_genome_tab' }, { name: 'select_gene' }],
      selectedToolCount: 2,
    };
    chat.currentNativeTools = ['create_genome_tab', 'select_gene']
      .map(name => adapter.toNativeFunctionTool(adapter.getToolDefinition(name), { includeWindowRoutingParams: false }))
      .filter(Boolean);
    chat.executeToolViaWorkspaceGateway = vi.fn(async () => ({
      success: true,
      executedVia: 'ChatManager',
      result: { success: true, windowId: 'win_2', action: 'loaded', genomeName: 'ECOLI.gbk' },
      _meta: { windowId: 'win_1', genomeName: null },
    }));

    const execService = new ToolExecutionService(chat.app, chat);
    const created = await execService.execute('create_genome_tab', { filePath: '/tmp/ECOLI.gbk' }, {});

    expect(created).toMatchObject({
      success: true,
      windowId: 'win_2',
      genomeName: 'ECOLI.gbk',
      scopeUpdated: true,
      activeGenomeWindowIds: ['win_1', 'win_2'],
    });
    expect(ToolCallReview.isMultiGenomeTurn(chat)).toBe(true);
    const selectGeneSchema = chat.currentNativeTools.find(t => t.function.name === 'select_gene');
    expect(selectGeneSchema.function.parameters.properties.windowId).toBeDefined();
    expect(chat.refreshWorkspaceGenomeContext).toHaveBeenCalledTimes(1);
  });

  it('invalidates a verified_empty genome context receipt (sourceLoadId: null) when a genome is loaded into that tab', () => {
    const chat = Object.create(ChatManager.prototype);
    chat.activeTurnTarget = {
      turnId: 'turn-ctx',
      mode: 'all',
      targetIds: ['win_1'],
      windows: [{ windowId: 'win_1', loadId: 'load-new-genome', genomeName: 'ECOLI.gbk' }],
      scope: { mode: 'all', windowIds: ['win_1'] },
    };
    chat.app = {
      _workspaceGenomeContext: {
        status: 'verified_empty',
        targetWindowId: 'win_1',
        sourceLoadId: null,
        turnId: 'turn-ctx',
      },
    };
    expect(chat.getWorkspaceGenomeContextReceipt()).toEqual({ status: 'not_queried', targetWindowId: null });
  });

  it('reports an empty-genome error in select_gene instead of misleadingly suggesting find_gene_by_name', async () => {
    const ChatSelectionService = require('../../src/renderer/modules/chat/services/ChatSelectionService.js');
    const emptyChat = {
      app: { currentSequence: {}, currentAnnotations: {} },
    };
    await expect(ChatSelectionService.selectGene(emptyChat, { geneName: 'thrA' })).rejects.toThrow(
      /No genome or annotations are loaded/i
    );

    const unannotatedChat = {
      app: { currentSequence: { chr1: 'ATGC' }, currentAnnotations: { chr1: [] } },
    };
    await expect(ChatSelectionService.selectGene(unannotatedChat, { geneName: 'thrA' })).rejects.toThrow(
      /No annotations are loaded/i
    );
  });

  it('re-anchors turn loadId when open_construct_in_tab loads a source genome into an initially blank tab so export_cloning_protocol succeeds next', async () => {
    const handlers = new Map();
    const chatView = fakeWindow({ title: 'Workspace Chat' });
    const win1 = fakeWindow({ focused: true, title: 'New Tab' });
    const host = {
      workspaceId: 'ws_cloning',
      chatView,
      views: new Map([['win_1', win1]]),
      documents: new Map(),
      activeViewId: 'win_1',
      activeDocumentId: null,
      stripOrder: ['win_1'],
      agentReady: true,
    };

    const entry1 = { window: win1, genomeName: null, loadId: null, status: 'registered' };
    const registry = new Map([['win_1', entry1]]);
    const gateway = new ToolGateway({ getWindowRegistry: () => registry });

    vi.spyOn(workspaceHostManager, 'workspaces', 'get').mockReturnValue(new Map([[host.workspaceId, host]]));
    vi.spyOn(workspaceHostManager, 'getWorkspaceForChatWebContents').mockImplementation(sender =>
      sender === chatView.webContents ? host : null
    );
    vi.spyOn(workspaceHostManager, 'getWorkspaceForWindowId').mockImplementation(id => (id === 'win_1' ? host : null));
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
      { mode: 'all', windowIds: [] }
    );
    expect(begin.targetIds).toEqual(['win_1']);

    const executeSpy = vi.spyOn(gateway, 'execute').mockImplementation(async req => {
      if (req.toolName === 'open_construct_in_tab') {
        // Simulate open_construct_in_tab loading ECOLI.gbk into the blank active tab win_1
        // while opening the construct itself in a dedicated new tab win_2.
        entry1.loadId = 'load-ecoli-from-open-construct';
        entry1.genomeName = 'ECOLI.gbk';
        entry1.status = 'genome-loaded';
        return {
          success: true,
          executedVia: 'ChatManager',
          result: {
            success: true,
            constructId: 'cst_demo_1',
            windowId: 'win_2',
            openedSourceTabs: [
              {
                filePath: '/tmp/ECOLI.gbk',
                target: 'active_tab',
                genomeName: 'ECOLI.gbk',
                genomeLoadId: 'load-ecoli-from-open-construct',
                plasmidViewOpened: false,
              },
            ],
          },
        };
      }
      return { success: true, executedVia: 'ChatManager', result: { success: true, constructId: 'cst_demo_1' } };
    });

    // Round 11: open_construct_in_tab loads source genome into blank win_1 -> updates turn anchor
    const openRes = await handlers.get('workspace-chat:execute-tool')(
      { sender: chatView.webContents },
      { turnId: begin.turnId, windowId: 'win_1', toolName: 'open_construct_in_tab', parameters: { constructId: 'cst_demo_1' } }
    );
    expect(openRes.success).toBe(true);
    expect(openRes.workspaceState?.windows?.find(w => w.windowId === 'win_1')?.loadId).toBe(
      'load-ecoli-from-open-construct'
    );

    // Round 12: export_cloning_protocol on win_1 immediately succeeds using the updated anchor
    const exportRes = await handlers.get('workspace-chat:execute-tool')(
      { sender: chatView.webContents },
      { turnId: begin.turnId, windowId: 'win_1', toolName: 'export_cloning_protocol', parameters: { constructId: 'cst_demo_1' } }
    );
    expect(exportRes.success).toBe(true);
    expect(executeSpy.mock.calls[1][0].executionContext.expectedGenomeLoadId).toBe('load-ecoli-from-open-construct');

    // External out-of-band drift after open_construct_in_tab is still rejected
    entry1.loadId = 'load-unexpected-external';
    const drifted = await handlers.get('workspace-chat:execute-tool')(
      { sender: chatView.webContents },
      { turnId: begin.turnId, windowId: 'win_1', toolName: 'export_cloning_protocol', parameters: { constructId: 'cst_demo_1' } }
    );
    expect(drifted.success).toBe(false);
    expect(drifted.error).toContain('Genome changed during this turn');
  });

  it('adopts a newly opened readable markdown report tab into turn document scope while rejecting metadata-only and cross-workspace documents', async () => {
    const handlers = new Map();
    const chatView = fakeWindow({ title: 'Workspace Chat' });
    const projectDoc = fakeProjectDocument('doc-project-1');
    const reportDoc = {
      id: 'doc-report-1',
      contextId: 'document-report-1',
      kind: 'markdown',
      title: 'pBR322-thrA-lysC 实验设计报告',
      isDestroyed: () => false,
      isVisible: () => true,
      webContents: { isDestroyed: () => false, getTitle: () => 'Report', getURL: () => '' },
    };
    const otherReportDoc = {
      id: 'doc-other-1',
      contextId: 'document-other-1',
      kind: 'markdown',
      title: 'Other Workspace Report',
      isDestroyed: () => false,
      isVisible: () => true,
      webContents: { isDestroyed: () => false, getTitle: () => 'Other Report', getURL: () => '' },
    };
    const host = {
      workspaceId: 'workspace_host_doc_1',
      chatView,
      viewIds: [],
      documents: new Map([[projectDoc.id, projectDoc]]),
      activeViewId: null,
      activeDocumentId: projectDoc.id,
      stripOrder: [projectDoc.id],
      agentReady: true,
    };
    const otherHost = {
      workspaceId: 'workspace_host_doc_2',
      chatView: fakeWindow({ title: 'Other Chat' }),
      viewIds: [],
      documents: new Map([[otherReportDoc.id, otherReportDoc]]),
      activeViewId: null,
      activeDocumentId: otherReportDoc.id,
      stripOrder: [otherReportDoc.id],
      agentReady: true,
    };
    const registry = new Map();
    const gateway = new ToolGateway({ getWindowRegistry: () => registry });
    const workspaces = new Map([
      [host.workspaceId, host],
      [otherHost.workspaceId, otherHost],
    ]);

    vi.spyOn(workspaceHostManager, 'workspaces', 'get').mockReturnValue(workspaces);
    vi.spyOn(workspaceHostManager, 'getWorkspaceForChatWebContents').mockImplementation(sender =>
      sender === chatView.webContents ? host : null
    );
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
    expect(begin.targetIds).toEqual(['doc-project-1']);

    // Simulate report tab opened during the turn in the same workspace
    host.documents.set(reportDoc.id, reportDoc);
    host.stripOrder.push(reportDoc.id);
    host.activeDocumentId = reportDoc.id;

    // Cross-workspace document adoption is rejected
    const crossDoc = await handlers.get('workspace-chat:adopt-turn-target')(
      { sender: chatView.webContents },
      { turnId: begin.turnId, documentId: 'document-other-1' }
    );
    expect(crossDoc).toMatchObject({ success: false });

    // Internal metadata-only document adoption is rejected
    const internalDoc = await handlers.get('workspace-chat:adopt-turn-target')(
      { sender: chatView.webContents },
      { turnId: begin.turnId, documentId: 'doc-project-1' }
    );
    expect(internalDoc).toMatchObject({ success: false });

    // Readable markdown report tab in the same workspace is adopted into documentTargets
    const adopted = await handlers.get('workspace-chat:adopt-turn-target')(
      { sender: chatView.webContents },
      { turnId: begin.turnId, documentId: 'document-report-1' }
    );
    expect(adopted).toMatchObject({
      success: true,
      adopted: true,
      turnId: begin.turnId,
    });
    expect(adopted.targetIds).toContain('document-report-1');
  });

  it('adopts construct/source genome tabs and report document tab opened by run_experiment_design_workflow', async () => {
    const adoptedGenomes = [];
    const adoptedDocs = [];
    const harness = createAgentLoopHarness({ advertisedTools: ['run_experiment_design_workflow'] });
    const chat = harness.chatManager;
    chat.app.__isWorkspaceChat = true;
    chat.adoptOpenedTurnGenomeTab = vi.fn(async winId => {
      adoptedGenomes.push(winId);
      return { adopted: true, activeGenomeWindowIds: adoptedGenomes, newlyAvailableTools: [] };
    });
    chat.adoptOpenedTurnDocumentTab = vi.fn(async docId => {
      adoptedDocs.push(docId);
      return { adopted: true, targetIds: [...adoptedGenomes, ...adoptedDocs] };
    });
    chat.executeToolViaWorkspaceGateway = vi.fn(async () => ({
      success: true,
      executedVia: 'ChatManager',
      result: {
        success: true,
        constructId: 'cst_wf_1',
        deliverables: {
          constructTab: {
            success: true,
            windowId: 'win_construct_3',
            openedSourceTabs: [
              { target: 'active_tab', genomeName: 'ECOLI.gbk' },
              { target: 'new_tab', windowId: 'win_vector_2', genomeName: 'PBR322.gb' },
            ],
          },
          report: {
            success: true,
            openedInTab: true,
            contextId: 'document-report-99',
          },
        },
      },
    }));

    const execSvc = new ToolExecutionService(chat.app, chat);
    const res = await execSvc.execute('run_experiment_design_workflow', { experimentType: 'multi_part_cloning' });
    expect(res.success).toBe(true);
    expect(adoptedGenomes).toEqual(['win_construct_3', 'win_vector_2']);
    expect(adoptedDocs).toEqual(['document-report-99']);
  });

  it('omits duplicate scope.windows from list_genome_tabs and truncates long repair diagnostics cleanly', async () => {
    const ChatWindowCommands = require('../../src/renderer/modules/chat/services/ChatWindowCommands.js');
    const tabs = [
      { windowId: 'win_1', genomeName: 'ECOLI.gbk', status: 'genome-loaded' },
      { windowId: 'win_2', genomeName: 'PBR322.gb', status: 'genome-loaded' },
    ];
    vi.stubGlobal('ipcRenderer', {
      invoke: vi.fn(async () => ({
        success: true,
        windows: tabs,
        activeWindowId: 'win_2',
        workspaceId: 'ws_1',
      })),
    });
    const chat = {
      app: { windowId: 'win_1' },
      isWorkspaceChatMode: () => true,
      getWorkspaceScope: () => ({ mode: 'all', windowIds: ['win_1', 'win_2'], activeWindowId: 'win_2', windows: tabs }),
    };
    const listed = await ChatWindowCommands.listGenomeTabs(chat, {});
    expect(listed.success).toBe(true);
    expect(listed.tabs).toEqual(tabs);
    expect(listed.scope).toEqual({ mode: 'all', windowIds: ['win_1', 'win_2'], activeWindowId: 'win_2' });
    expect(listed.scope.windows).toBeUndefined();

    const longFields = Array.from({ length: 80 }, (_, i) => `fieldName_${i}`).join(', ');
    const repair = TurnRecovery.buildToolProtocolRecoveryMessage(
      'malformed or unsupported tool call',
      [],
      {
        nativeToolsAvailable: true,
        invalidToolCalls: [
          {
            tool_name: 'run_experiment_design_workflow',
            reason: `Tool arguments failed schema validation: $.foo is not allowed. Accepted fields: ${longFields}`,
          },
        ],
      }
    );
    expect(repair).toContain('$.foo is not allowed');
    expect(repair).toMatch(/fieldName_\d+\.\.\.\n/);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const ChatManager = require('../../src/renderer/modules/ChatManager');
const Adapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
const ToolCatalogView = require('../../src/renderer/modules/chat/services/ToolCatalogView');
const LLMContextService = require('../../src/renderer/modules/chat/services/LLMContextService');

const tabs = [
  { windowId: 'panel-1', documentKind: 'actions', metadataOnly: true, title: 'Internal panel' },
  { windowId: 'data-1', title: 'Placeholder data tab' },
];

function workspaceChat() {
  const chat = Object.assign(Object.create(ChatManager.prototype), {
    app: { __isWorkspaceChat: true },
    workspaceWindows: tabs,
    workspaceScope: { mode: 'active' },
    workspaceActiveWindowId: 'panel-1',
    activeTurnTarget: {
      turnId: 'turn-a',
      mode: 'active',
      scope: { mode: 'active', windowIds: ['panel-1'] },
      activeWindowId: 'panel-1',
      targetIds: ['panel-1'],
      windows: tabs,
      documentContext: [{ id: 'panel-1', metadataOnly: true, title: 'Internal panel' }],
    },
    getCurrentWorkingDirectory: () => null,
  });
  return chat;
}

function selectData(chat, turnId) {
  chat.activeTurnTarget = {
    turnId,
    mode: 'selected',
    scope: { mode: 'selected', windowIds: ['data-1'] },
    activeWindowId: 'panel-1',
    targetIds: ['data-1'],
    windows: tabs,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Workspace AI truthful neutral context', () => {
  it('does not query an unselected background tab and does not report zero as observed', async () => {
    const chat = workspaceChat();
    const invoke = vi.fn();
    vi.stubGlobal('ipcRenderer', { invoke });
    expect(await chat.refreshWorkspaceGenomeContext()).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
    const state = chat.getCurrentState();
    expect(state).toMatchObject({
      genomeContextStatus: 'out_of_scope',
      genomeContextTargetWindowId: null,
      windowId: null,
      availableChromosomeCount: null,
      loadedFileCount: null,
      sequenceLength: null,
      annotationsCount: null,
      userDefinedFeaturesCount: null,
    });
    const adapter = new Adapter({ tools: [], categories: { categories: {} } }, {});
    const prompt = adapter.buildPrompt([], {
      isWorkspaceChat: true,
      applicationTools: ['list_available_tools'],
      workspaceScope: { mode: 'active' },
      activeWindowId: 'panel-1',
      workspaceWindows: tabs,
      genomeBrowser: state,
    });
    expect(prompt).toContain('Genome context status: out_of_scope');
    expect(prompt).toContain('Open data tabs: 1; none in this turn');
    expect(prompt).toContain('Loaded Files: Unknown');
    expect(prompt).not.toContain('None (no genome loaded)');
    expect(prompt).not.toContain('Placeholder data tab');
    expect(chat._captureActiveContextProvenance().provenance).toMatchObject({ sourceKind: 'chat' });
    expect(chat._captureActiveContextProvenance().provenance).not.toHaveProperty('genomeName');
    expect(chat._captureActiveContextProvenance().provenance).not.toHaveProperty('documentTitle');
  });

  it('distinguishes not queried, a verified empty response, and a failed response', async () => {
    const chat = workspaceChat();
    selectData(chat, 'turn-b');
    expect(chat.getCurrentState()).toMatchObject({
      genomeContextStatus: 'not_queried',
      availableChromosomeCount: null,
    });
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({
        success: true,
        result: {
          success: true,
          _meta: { windowId: 'data-1' },
          result: {
            availableChromosomes: [],
            loadedFiles: [],
            sequenceLength: 0,
            annotationsCount: 0,
          },
        },
      })
      .mockResolvedValueOnce({ success: false, error: 'No response' });
    vi.stubGlobal('ipcRenderer', { invoke });
    await chat.refreshWorkspaceGenomeContext();
    expect(chat.getCurrentState()).toMatchObject({
      genomeContextStatus: 'verified_empty',
      windowId: 'data-1',
      genomeContextTargetWindowId: 'data-1',
      availableChromosomeCount: 0,
      loadedFileCount: 0,
      sequenceLength: 0,
      annotationsCount: 0,
    });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      'workspace-chat:execute-tool',
      expect.objectContaining({ windowId: 'data-1', turnId: 'turn-b', toolName: 'get_current_state' })
    );
    await chat.refreshWorkspaceGenomeContext();
    expect(chat.getCurrentState()).toMatchObject({
      genomeContextStatus: 'unavailable',
      windowId: null,
      genomeContextTargetWindowId: 'data-1',
      availableChromosomeCount: null,
      loadedFileCount: null,
      sequenceLength: null,
    });
  });

  it('rejects mismatching responses and never attributes previous-turn metadata to a new scope', async () => {
    const chat = workspaceChat();
    selectData(chat, 'turn-b');
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({
        success: true,
        result: { _meta: { windowId: 'unrelated' }, result: { availableChromosomes: [], loadedFiles: [] } },
      })
      .mockResolvedValueOnce({
        success: true,
        result: { _meta: { windowId: 'data-1' }, result: { availableChromosomes: [], loadedFiles: [] } },
      });
    vi.stubGlobal('ipcRenderer', { invoke });
    await chat.refreshWorkspaceGenomeContext();
    expect(chat.getCurrentState().genomeContextStatus).toBe('unavailable');
    await chat.refreshWorkspaceGenomeContext();
    expect(chat.getCurrentState().genomeContextStatus).toBe('verified_empty');
    selectData(chat, 'turn-c');
    expect(chat.getCurrentState()).toMatchObject({ genomeContextStatus: 'not_queried', windowId: null });
  });
});

describe('Workspace AI catalog diagnostics', () => {
  function catalogChat() {
    const tools = [
      {
        name: 'blocked_marker',
        category: 'system',
        description: 'Placeholder marker',
        parameters: { type: 'object', properties: { secretPlaceholder: { type: 'string' } } },
      },
      { name: 'allowed_marker', category: 'system', description: 'Placeholder marker', parameters: { type: 'object' } },
      { name: 'other_marker', category: 'system', description: 'Other item', parameters: { type: 'object' } },
    ];
    const chat = {
      dynamicToolsEnabled: true,
      getToolAvailabilityContext: () => ({
        applicationTools: ['allowed_marker'],
        scopeStatus: 'document_only',
        genomeContextStatus: 'out_of_scope',
      }),
      getCurrentContextForDynamicTools: () => ({}),
      getDynamicToolsSelectionLimit: () => 1,
      formatToolsSummary: ToolCatalogView.formatToolsSummary.bind(ToolCatalogView),
      formatToolsDetailed: ToolCatalogView.formatToolsDetailed.bind(ToolCatalogView),
    };
    const adapter = new Adapter({ tools, builtInTools: [], categories: { categories: {} } }, chat);
    adapter.searchTools = vi.fn(async () => tools.slice(0, 2));
    chat.dynamicTools = adapter;
    return { chat, adapter };
  }

  it('limits an empty context observation to the tab that actually answered', async () => {
    const { chat } = catalogChat();
    chat.getToolAvailabilityContext = () => ({
      scopeStatus: 'workspace_scope',
      genomeContextStatus: 'verified_empty',
      genomeContextTargetWindowId: 'data-1',
    });
    const result = await ToolCatalogView.listAvailableTools(chat, { tool_name: 'allowed_marker' });
    expect(result.genome_context_window_id).toBe('data-1');
    expect(result.message).toContain('verified_empty (windowId data-1 only)');
    const service = new LLMContextService({}, {});
    expect(service.renderAvailableToolsVisualization(result)).toContain('verified_empty (windowId data-1 only)');
    const adapter = new Adapter({ tools: [], categories: { categories: {} } }, {});
    expect(adapter.buildPrompt([], { genomeBrowser: chat.getToolAvailabilityContext() })).toContain(
      'verified_empty (windowId data-1 only)'
    );
  });

  it('distinguishes executed lookups from matches in the activity log and completion fallback', () => {
    const service = new LLMContextService(
      {},
      {
        addToEvolutionData: vi.fn(),
        showToolCalls: true,
        conversationState: {},
        updateThinkingMessage: vi.fn(),
        escapeHtml: ChatManager.prototype.escapeHtml,
      }
    );
    const tool = 'find_gene_by_name';
    const hit = { found: true, matchedField: 'label', genes: [{ name: 'Demo', start: 2, end: 8, chromosome: 'item' }] };
    const wrap = result => ({ executedVia: 'ChatManager', result });
    const completion = result => service.generateSingleToolResponse({ tool_name: tool }, { result });
    for (const result of [hit, wrap(hit)]) {
      expect(completion(result)).toContain('Matched by label · Demo · item 2–8');
    }
    expect(completion(wrap({ found: false, genes: [] }))).toContain('no match');
    expect(completion({})).not.toContain('no match');
    expect(completion([{ name: 'Legacy' }])).toContain('Legacy');
    service.addToolResultMessage([
      { tool, success: true, result: wrap({ found: false }) },
      { tool, success: true, result: wrap(hit) },
      { tool: 'search_features', success: true, result: { count: 0 } },
      { tool: 'search_features', success: true, result: wrap({ count: 5 }) },
      { tool, success: false, error: 'Genome mismatch: <sample>' },
    ]);
    const text = service.chatManager.updateThinkingMessage.mock.calls.flat().join(' ');
    expect(text).toContain('Lookup completed · No match');
    expect(text).toContain('Matched by label');
    expect(text).toContain('Search completed · No matches');
    expect(text).toContain('Search completed · 5 returned');
    expect(text).toContain('&lt;sample&gt;');
  });

  it('keeps blocked metadata separate and filters before applying the eligible result budget', async () => {
    const { chat, adapter } = catalogChat();
    const result = await ToolCatalogView.listAvailableTools(chat, {
      query: 'marker',
      context: { applicationTools: null },
    });
    expect(result).toMatchObject({
      total_registered: 3,
      total_eligible: 1,
      total_selected: null,
      total_tools: 1,
      scope_status: 'document_only',
      genome_context_status: 'out_of_scope',
    });
    expect(result.tools.map(t => t.name)).toEqual(['allowed_marker']);
    expect(result.blocked_matches).toEqual([
      { name: 'blocked_marker', reason: expect.stringContaining('document-tab scope') },
    ]);
    expect(JSON.stringify(result)).not.toContain('secretPlaceholder');
    expect(adapter.searchTools).toHaveBeenCalledWith(
      'marker',
      3,
      null,
      expect.objectContaining({ applicationTools: ['allowed_marker'] })
    );
    expect(result.message).toContain('Selected in prompt:** Not verified');
  });

  it('keeps an exact blocked match noncallable and distinguishes actual selected count', async () => {
    const { chat } = catalogChat();
    const result = await ToolCatalogView.listAvailableTools(chat, { tool_name: 'blocked_marker' }, [
      { name: 'allowed_marker' },
    ]);
    expect(result).toMatchObject({
      total_registered: 3,
      total_eligible: 1,
      total_selected: 1,
      total_tools: 0,
      lookup_status: 'blocked_matches',
      unavailable_reason: expect.stringContaining('document-tab scope'),
      tools: [],
      blocked_matches: [{ name: 'blocked_marker', reason: expect.any(String) }],
    });
    expect(JSON.stringify(result)).not.toContain('secretPlaceholder');
    expect(result.lookup_note).toContain('do not repeat the lookup');
    const visualization = new LLMContextService({}, {}).renderAvailableToolsVisualization(result);
    expect(visualization).toContain('Registered but not callable');
    expect(visualization).toContain('blocked_marker');
    expect(visualization).toContain('document-tab scope');
    expect(visualization).toContain('Data context: out_of_scope');
    expect(visualization).not.toContain('No tools available.');
    expect(visualization).not.toContain('secretPlaceholder');
    const updateThinkingMessage = vi.fn();
    const service = new LLMContextService(
      {},
      {
        addToEvolutionData: vi.fn(),
        showToolCalls: true,
        conversationState: { currentRequestId: 'neutral-receipt' },
        updateThinkingMessage,
      }
    );
    service.addToolResultMessage([{ tool: 'list_available_tools', success: true, result }]);
    const output = updateThinkingMessage.mock.calls.map(([message]) => message).join(' ');
    expect(output).toContain('Lookup completed (not execution approval)');
    expect(output).toContain('Registered but not callable');
    expect(output).not.toContain('No tools available.');
  });

  it('distinguishes an unknown exact name and an eligible match from a blocked lookup', async () => {
    const { chat } = catalogChat();
    const unknown = await ToolCatalogView.listAvailableTools(chat, { tool_name: 'unknown_marker' });
    expect(unknown).toMatchObject({ lookup_status: 'no_match', total_tools: 0, blocked_matches: [] });
    const service = new LLMContextService({}, {});
    expect(service.renderAvailableToolsVisualization(unknown)).toContain('No matching registered tools');
    const eligible = await ToolCatalogView.listAvailableTools(chat, { tool_name: 'allowed_marker' });
    expect(eligible).toMatchObject({ lookup_status: 'eligible_matches', total_tools: 1 });
    expect(service.renderAvailableToolsVisualization(eligible)).toContain('not execution approval');
  });

  it('escapes blocked diagnostic text, reports the real hidden count, and supports duplicate suppression', () => {
    const service = new LLMContextService({}, {});
    const data = {
      total_registered: 24,
      total_eligible: 1,
      total_selected: 1,
      total_tools: 0,
      lookup_status: 'blocked_matches',
      lookup_note: '<script>note</script>',
      blocked_match_count: 23,
      blocked_matches: [{ name: '<tool>', reason: '<reason>' }],
      categories: {},
    };
    const html = service.renderAvailableToolsVisualization(data);
    expect(html).toContain('&lt;tool&gt;');
    expect(html).toContain('&lt;reason&gt;');
    expect(html).toContain('&lt;script&gt;note&lt;/script&gt;');
    expect(html).toContain('3 more blocked matches');
    const compact = service.renderAvailableToolsVisualization(data, { includeDiagnostics: false });
    expect(compact).not.toContain('Registered but not callable');
  });
});

describe('Visible tab in a mixed workspace', () => {
  const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
  const adapter = new Adapter(manifest, {});
  const windows = [
    { windowId: 'first', genomeName: 'background.gbk' },
    { windowId: 'owner', genomeName: 'source.gbk' },
    ...['gel', 'circular'].map(documentKind => ({
      windowId: 'document-' + documentKind,
      documentKind,
      title: 'ignored-private-title',
      metadataOnly: true,
      ownerWindowId: 'owner',
      ownerStatus: 'available',
    })),
  ];
  const execution = require('../../src/renderer/modules/chat/services/ToolExecutionService');
  const controls = ['get_circular_genome_settings', 'set_circular_genome_settings', 'toggle_circular_genome_plotter'];
  async function capture(visible, mode = 'full_access', ids) {
    const chat = workspaceChat();
    chat.workspaceWindows = windows;
    chat.chatBoxSettingsManager = { getSetting: () => mode };
    chat.emit = vi.fn();
    chat.isBenchmarkMode = () => false;
    chat.services = { execution: { constructor: { chatboxLocalTools: new Set(['list_available_tools']) } } };
    if (ids) chat.workspaceScope = { mode: 'selected', windowIds: ids };
    const invoke = vi.fn(async (name, scope) => {
      expect(name).toBe('workspace-chat:begin-turn');
      const targetIds = scope.mode === 'all' ? windows.map(w => w.windowId) : scope.mode === 'active' ? [visible] : ids;
      return {
        turnId: 'turn',
        activeWindowId: visible,
        targetIds,
        windows,
        documentContext: windows
          .filter(w => w.documentKind && targetIds.includes(w.windowId))
          .map(w => ({ id: w.windowId, kind: w.documentKind, metadataOnly: true, title: w.title })),
      };
    });
    vi.stubGlobal('ipcRenderer', { invoke });
    const turn = await chat.captureTurnWorkspaceTarget();
    chat.activeTurnTarget = turn;
    chat.workspaceActiveWindowId = 'first';
    await chat.refreshWorkspaceGenomeContext();
    expect(invoke).toHaveBeenCalledTimes(1);
    chat.getCurrentContext = () => ({ genomeBrowser: { currentState: chat.getCurrentState() } });
    chat.getCurrentCategory = () => null;
    const context = { ...chat.getCurrentContextForDynamicTools(), applicationTools: chat.getDocumentScopeTools() };
    const question = '在这个标签页下，你可以做什么？';
    const prompt = await adapter.generateDynamicSystemPrompt(question, context, { selectionLimit: 0 });
    const message = chat.getTranscriptService().createTurnStartMessage(question).content;
    return { chat, turn, context, prompt, message };
  }

  it('distinguishes the pinned plot from a gel and reserves controls for its actual source', async () => {
    const plot = await capture('document-circular');
    const gel = await capture('document-gel');
    expect(plot.turn.workspaceFocus).toMatchObject({
      kind: 'circular',
      id: 'document-circular',
      ownerWindowId: 'owner',
      metadataOnly: true,
      configuredMode: 'active',
      effectiveMode: 'all',
      targetCount: 4,
    });
    expect(plot.context.genomeBrowser.genomeContextStatus).toBe('not_queried');
    expect(plot.message).not.toEqual(gel.message);
    expect(plot.message).not.toContain('ignored-private-title');
    expect(plot.message).toContain('Circular Genome Plotter');
    expect(plot.message + plot.prompt.systemPrompt).not.toMatch(/circos/i);
    expect(plot.prompt.systemPrompt).toContain('associated genome windowId owner');
    expect(plot.prompt.systemPrompt).not.toEqual(gel.prompt.systemPrompt);
    for (const tool of controls) {
      expect(plot.prompt.toolsUsed).toContain(tool);
      expect(plot.prompt.selectionReasons[tool]).toBe('visible tab');
      expect(gel.prompt.selectionReasons[tool]).not.toBe('visible tab');
    }
    const read = { tool_name: 'get_circular_genome_settings' };
    expect(execution.workspaceTargetBlocks(plot.chat, [read])[0].errorCode).toBe('WINDOW_TARGET_REQUIRED');
    expect(execution.workspaceTargetBlocks(plot.chat, [{ ...read, parameters: { windowId: 'owner' } }])).toBeNull();
    const textOnly = await adapter.generateDynamicSystemPrompt('Do not use tools. Describe this tab.', plot.context);
    expect(textOnly.toolsUsed).toEqual([]);
  });

  it('keeps document-only and unrelated selected scopes separate from the plot source', async () => {
    for (const ids of [undefined, ['document-circular', 'first']]) {
      const { chat, turn, prompt, message } = await capture('document-circular', 'risk', ids);
      const read = { tool_name: 'get_circular_genome_settings' };
      expect(execution.workspaceTargetBlocks(chat, [read])[0].errorCode).toBe('WINDOW_TARGET_UNAVAILABLE');
      expect(turn.workspaceFocus.ownerStatus).toBe('out_of_scope');
      expect(turn.workspaceFocus).not.toHaveProperty('ownerWindowId');
      expect(message).not.toContain('"ownerWindowId"');
      expect(prompt.systemPrompt).toContain('Do not substitute another genome');
      expect(Object.values(prompt.selectionReasons)).not.toContain('visible tab');
      if (!ids) expect(prompt.toolsUsed).not.toContain('get_circular_genome_settings');
    }
  });
});

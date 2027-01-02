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

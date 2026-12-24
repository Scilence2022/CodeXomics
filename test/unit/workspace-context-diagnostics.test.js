import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const ChatManager = require('../../src/renderer/modules/ChatManager');
const Adapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
const ToolCatalogView = require('../../src/renderer/modules/chat/services/ToolCatalogView');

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
      unavailable_reason: expect.stringContaining('document-tab scope'),
      tools: [],
      blocked_matches: [{ name: 'blocked_marker', reason: expect.any(String) }],
    });
    expect(JSON.stringify(result)).not.toContain('secretPlaceholder');
  });
});

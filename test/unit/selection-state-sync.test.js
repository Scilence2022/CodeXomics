// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const SelectionControls = require('../../src/renderer/modules/browser/SelectionControls.js');
const ChatSelectionService = require('../../src/renderer/modules/chat/services/ChatSelectionService.js');
const BaseCompositionAnalyzer = require('../../src/renderer/modules/BaseCompositionAnalyzer.js');
const UserFeaturesPanel = require('../../src/renderer/modules/browser/UserFeaturesPanel.js');
const ChatManager = require('../../src/renderer/modules/ChatManager.js');
const DynamicToolsSnapshotAdapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter.js');
const BuiltInToolsIntegration = require('../../tools_registry/builtin_tools_integration.js');
const GenomeViewManager = require('../../src/renderer/modules/GenomeViewManager.js');

function createChatManager(app, extra = {}) {
  return Object.assign(Object.create(ChatManager.prototype), {
    app,
    configManager: { get: () => null },
    llmConfigManager: null,
    agentSystemEnabled: false,
    getCurrentWorkingDirectory: () => null,
    getAvailableChromosomeNames: () => Object.keys(app.currentSequence || {}),
    getVisibleTracks: () => ['genes', 'sequence'],
    getRestrictionSiteOverlays: () => ({}),
    getCurrentCategory: () => 'all',
    getDelegationPeers: () => [],
    getOpenViewsInfo: () => [],
    getCurrentContext() {
      return {
        genomeBrowser: {
          currentState: this.getCurrentState(),
        },
      };
    },
    ...extra,
  });
}

function createDynamicAdapter() {
  const builtInTools = new BuiltInToolsIntegration(null, null);
  const adapter = Object.create(DynamicToolsSnapshotAdapter.prototype);
  adapter.builtInTools = builtInTools;
  adapter.registryManager = { isInitialized: true };
  return adapter;
}

describe('Selection state and ChatBox context synchronization', () => {
  it('syncs manual sequence-track selection from Plasmid View to both selection slots and ChatManager.getCurrentState()', () => {
    const updateSelectionOverlay = vi.fn();
    const updateCopyButtonState = vi.fn();
    const updateStatus = vi.fn();

    const browser = {
      windowId: 'plasmid-tab',
      currentChromosome: 'SYNPBR322',
      currentPosition: { start: 0, end: 4361 },
      currentSequence: { SYNPBR322: 'A'.repeat(4361) },
      currentAnnotations: { SYNPBR322: [] },
      loadedFiles: ['PBR322.gb'],
      sequenceSelection: { start: null, end: null, active: false },
      currentSequenceSelection: null,
      plasmidView: { active: true, sequenceLength: 4361, updateSelectionOverlay },
      uiManager: { updateStatus },
      updateCopyButtonState,
      clearSequenceSelection() {
        SelectionControls.clearSequenceSelection(this);
      },
      applyManualSequenceSelection(selection) {
        SelectionControls.applyManualSequenceSelection(this, selection);
      },
    };

    // Simulate drag start clearing prior state, then finalizing a 1,449-1,507 selection
    SelectionControls.clearSequenceSelection(browser);
    SelectionControls.finalizeSequenceSelection(
      browser,
      { chromosome: 'SYNPBR322', position: 1449, displayPosition: 1448 },
      { chromosome: 'SYNPBR322', position: 1507, displayPosition: 1506 }
    );

    expect(browser.currentSequenceSelection).toMatchObject({
      chromosome: 'SYNPBR322',
      start: 1449,
      end: 1507,
      active: true,
      length: 59,
      source: 'sequence-track',
    });
    expect(browser.sequenceSelection).toMatchObject({
      chromosome: 'SYNPBR322',
      start: 1449,
      end: 1507,
      active: true,
      length: 59,
      source: 'sequence-track',
    });
    expect(updateSelectionOverlay).toHaveBeenCalled();
    expect(updateCopyButtonState).toHaveBeenCalled();

    const chat = createChatManager(browser);
    const state = chat.getCurrentState();
    expect(state.displayMode).toBe('plasmid');
    expect(state.sequenceSelection).toMatchObject({
      active: true,
      chromosome: 'SYNPBR322',
      start: 1449,
      end: 1507,
      length: 59,
      source: 'sequence-track',
      segments: [{ start: 1449, end: 1507 }],
    });
  });

  it('resolves manual currentSequenceSelection even when sequenceSelection was left inactive, including origin-wrapping circular ranges', () => {
    const app = {
      currentChromosome: 'CIRCLE',
      currentPosition: { start: 0, end: 24 },
      currentSequence: { CIRCLE: 'A'.repeat(24) },
      currentAnnotations: {},
      loadedFiles: [],
      plasmidView: { active: true, sequenceLength: 24 },
      // Simulate legacy/partial state where only currentSequenceSelection was populated
      sequenceSelection: { start: null, end: null, active: false },
      currentSequenceSelection: {
        chromosome: 'CIRCLE',
        start: 23,
        end: 3,
        active: true,
        coordinateSystem: 'one-based-inclusive',
        source: 'sequence-track',
        wrapsOrigin: true,
        segments: [
          { start: 23, end: 24 },
          { start: 1, end: 3 },
        ],
      },
    };

    const chat = createChatManager(app);
    const state = chat.getCurrentState();
    expect(state.sequenceSelection).toEqual({
      active: true,
      chromosome: 'CIRCLE',
      start: 23,
      end: 3,
      length: 5,
      source: 'sequence-track',
      wrapsOrigin: true,
      segments: [
        { start: 23, end: 24 },
        { start: 1, end: 3 },
      ],
    });
    expect(chat.formatSequenceSelectionForPrompt(state.sequenceSelection)).toBe(
      'CIRCLE:23-24 / 1-3 (5 bp, wraps origin, source: sequence-track)'
    );
  });

  it('computes positive length for origin-wrapping gene selections and normalizes zero-based-inclusive selections', () => {
    const app = {
      currentChromosome: 'CIRCLE',
      currentPosition: { start: 0, end: 100 },
      currentSequence: { CIRCLE: 'G'.repeat(100) },
      currentAnnotations: {},
      loadedFiles: [],
      currentSequenceSelection: null,
      sequenceSelection: {
        active: true,
        chromosome: 'CIRCLE',
        start: 95,
        end: 10,
        strand: -1,
        wrapsOrigin: true,
        source: 'gene',
        geneName: 'oriC',
      },
    };

    const chat = createChatManager(app);
    expect(chat.getCurrentState().sequenceSelection).toEqual({
      active: true,
      chromosome: 'CIRCLE',
      start: 95,
      end: 10,
      length: 16,
      source: 'gene',
      wrapsOrigin: true,
      strand: '-',
      geneName: 'oriC',
    });

    // Zero-based inclusive manual selection
    app.currentSequenceSelection = {
      chromosome: 'CIRCLE',
      start: 9,
      end: 19,
      coordinateSystem: 'zero-based-inclusive',
      source: 'manual',
    };
    expect(chat.getCurrentState().sequenceSelection).toEqual({
      active: true,
      chromosome: 'CIRCLE',
      start: 10,
      end: 20,
      length: 11,
      source: 'manual',
    });

    // Null coordinates should never be coerced to 0
    app.currentSequenceSelection = { start: null, end: null };
    app.sequenceSelection = { start: null, end: null, active: false };
    expect(chat.getCurrentState().sequenceSelection).toEqual({
      active: false,
      start: null,
      end: null,
      length: null,
    });
  });

  it('select_sequence_region syncs both selection slots and refreshes PlasmidView and Sequence Track overlays', async () => {
    const updateSelectionOverlay = vi.fn();
    const restoreSequenceHighlight = vi.fn();
    const updateCopyButtonState = vi.fn();
    const renderHighlights = vi.fn();

    const app = {
      currentChromosome: 'SYNPBR322',
      currentSequence: { SYNPBR322: 'A'.repeat(4361) },
      sequenceSelection: { start: null, end: null, active: false },
      currentSequenceSelection: null,
      plasmidView: { active: true, updateSelectionOverlay },
      sequenceUtils: { restoreSequenceHighlight },
      highlightManager: { renderHighlights },
      updateCopyButtonState,
      clearSequenceSelection() {
        SelectionControls.clearSequenceSelection(this);
      },
    };

    const result = await ChatSelectionService.selectSequenceRegion(
      { app },
      { chromosome: 'SYNPBR322', start: 100, end: 149 }
    );

    expect(result.success).toBe(true);
    expect(app.currentSequenceSelection).toMatchObject({
      chromosome: 'SYNPBR322',
      start: 100,
      end: 149,
      active: true,
      length: 50,
      source: 'tool',
      segments: [{ start: 100, end: 149 }],
    });
    expect(app.sequenceSelection).toMatchObject({
      chromosome: 'SYNPBR322',
      start: 100,
      end: 149,
      active: true,
      length: 50,
      source: 'tool',
    });
    expect(updateSelectionOverlay).toHaveBeenCalled();
    expect(restoreSequenceHighlight).toHaveBeenCalled();
    expect(updateCopyButtonState).toHaveBeenCalled();
    expect(renderHighlights).toHaveBeenCalled();
  });

  it('propagates sequenceSelection, selectedGene, and plasmidAnalysisPanel through WorkspaceChatMode into DynamicTools prompt', () => {
    const cachedState = {
      windowId: 'plasmid-tab',
      displayMode: 'plasmid',
      activeViewId: 'view-1',
      plasmidAnalysisPanel: 'enzymes',
      currentChromosome: 'SYNPBR322',
      availableChromosomes: ['SYNPBR322'],
      currentPosition: { start: 0, end: 4361 },
      visibleTracks: ['genes', 'sequence'],
      loadedFiles: ['PBR322.gb'],
      sequenceLength: 4361,
      annotationsCount: 50,
      userDefinedFeaturesCount: 0,
      selectedGene: {
        geneName: 'Unknown',
        locusTag: 'Unknown',
        product: 'Unknown',
        position: '3148-3185',
        strand: '+',
        type: 'repeat_region',
        hasOperonInfo: true,
      },
      sequenceSelection: {
        active: true,
        chromosome: 'SYNPBR322',
        start: 1449,
        end: 1507,
        length: 59,
        source: 'sequence-track',
        segments: [{ start: 1449, end: 1507 }],
      },
      openViews: [{ viewId: 'view-1', title: 'SYNPBR322:1-4,361' }],
    };

    const chat = createChatManager(
      {
        __isWorkspaceChat: true,
        _cachedGenomeState: { ...cachedState, windowId: 'plasmid-tab' },
        _workspaceGenomeContext: { status: 'verified', targetWindowId: 'plasmid-tab', turnId: null },
      },
      {
        workspaceActiveWindowId: 'plasmid-tab',
        workspaceWindows: [{ windowId: 'plasmid-tab' }],
        workspaceScope: { mode: 'active' },
      }
    );

    const state = chat.getCurrentState();
    expect(state.plasmidAnalysisPanel).toBe('enzymes');
    expect(state.openViews).toHaveLength(1);
    expect(state.sequenceSelection).toMatchObject({
      active: true,
      chromosome: 'SYNPBR322',
      start: 1449,
      end: 1507,
      length: 59,
    });

    const dynamicContext = chat.getCurrentContextForDynamicTools();
    expect(dynamicContext.genomeBrowser.sequenceSelection).toMatchObject({
      active: true,
      start: 1449,
      end: 1507,
    });
    expect(dynamicContext.genomeBrowser.selectedGene).toMatchObject({
      position: '3148-3185',
    });
    expect(dynamicContext.genomeBrowser.plasmidAnalysisPanel).toBe('enzymes');

    const adapter = createDynamicAdapter();
    const prompt = adapter.buildPrompt([], dynamicContext, []);
    expect(prompt).toContain('- Display mode: plasmid');
    expect(prompt).toContain('- Plasmid analysis panel: enzymes');
    expect(prompt).toContain('- Sequence selection: SYNPBR322:1449-1507 (59 bp, source: sequence-track)');
    expect(prompt).toContain('- Selected gene: Unknown [3148-3185, +]');
  });

  it('saves and restores sequenceSelection and currentSequenceSelection across GenomeViewManager view switches', () => {
    document.body.innerHTML = '<div id="sidebar"></div><select id="chromosomeSelect"><option value="chr1">chr1</option><option value="chr2">chr2</option></select>';
    const updateSelectionOverlay = vi.fn();
    const updateCopyButtonState = vi.fn();
    const genomeBrowser = {
      currentChromosome: 'chr1',
      currentPosition: { start: 0, end: 1000 },
      currentSequence: { chr1: 'A'.repeat(1000), chr2: 'C'.repeat(1000) },
      currentAnnotations: {},
      loadedFiles: [],
      trackVisibility: {},
      visibleTracks: new Set(['genes', 'sequence']),
      featureVisibility: {},
      highlights: [],
      selectedGene: null,
      selectedRead: null,
      sequenceSelection: {
        active: true,
        chromosome: 'chr1',
        start: 100,
        end: 150,
        source: 'sequence-track',
        segments: [{ start: 100, end: 150 }],
      },
      currentSequenceSelection: {
        active: true,
        chromosome: 'chr1',
        start: 100,
        end: 150,
        source: 'sequence-track',
        segments: [{ start: 100, end: 150 }],
      },
      plasmidView: { updateSelectionOverlay, refresh: vi.fn() },
      updateCopyButtonState,
      updateTrackVisibilityUI: vi.fn(),
    };

    const viewManager = Object.create(GenomeViewManager.prototype);
    viewManager.genomeBrowser = genomeBrowser;
    viewManager.activeViewId = 'view-1';
    viewManager.viewStates = new Map([
      ['view-1', { id: 'view-1', currentChromosome: 'chr1', currentPosition: { start: 0, end: 1000 } }],
      [
        'view-2',
        {
          id: 'view-2',
          currentChromosome: 'chr2',
          currentPosition: { start: 0, end: 1000 },
          trackVisibility: {},
          visibleTracks: new Set(['genes']),
          selectedGene: null,
          selectedRead: null,
          sequenceSelection: { start: null, end: null, active: false },
          currentSequenceSelection: null,
        },
      ],
    ]);
    viewManager.getTrackOrder = () => [];
    viewManager.saveSidebarPanelStates = vi.fn();
    viewManager.restoreSidebarPanelStates = vi.fn();
    viewManager.updateTrackVisibilityControls = vi.fn();
    viewManager.persistViewState = vi.fn();

    // Save view-1 (has selection) and restore view-2 (no selection)
    viewManager.saveCurrentViewState();
    viewManager.restoreViewState('view-2');
    expect(genomeBrowser.currentSequenceSelection).toBeNull();
    expect(genomeBrowser.sequenceSelection.active).toBe(false);

    // Restore view-1 again -> original selection is restored cleanly
    viewManager.restoreViewState('view-1');
    expect(genomeBrowser.currentSequenceSelection).toMatchObject({
      chromosome: 'chr1',
      start: 100,
      end: 150,
      active: true,
    });
    expect(genomeBrowser.sequenceSelection).toMatchObject({
      chromosome: 'chr1',
      start: 100,
      end: 150,
      active: true,
    });
    expect(updateSelectionOverlay).toHaveBeenCalled();
    expect(updateCopyButtonState).toHaveBeenCalled();
  });

  it('falls back to active sequenceSelection in BaseCompositionAnalyzer and UserFeaturesPanel when currentSequenceSelection is null', () => {
    const analyzer = new BaseCompositionAnalyzer({
      currentChromosome: 'SYNPBR322',
      currentPosition: { start: 0, end: 4361 },
      currentSequenceSelection: null,
      sequenceSelection: { active: true, chromosome: 'SYNPBR322', start: 3148, end: 3185, source: 'gene' },
    });
    expect(analyzer._defaultPosition()).toBe(3148);

    document.body.innerHTML = `
      <select id="chromosomeSelect"><option value="SYNPBR322" selected>SYNPBR322</option></select>
      <select id="featureChromosome"><option value="SYNPBR322">SYNPBR322</option></select>
      <input id="featureStart" />
      <input id="featureEnd" />
      <div id="sequenceSelectionInfo" style="display:none"><span id="selectionText"></span></div>
    `;
    const browser = {
      currentSequence: { SYNPBR322: 'A'.repeat(4361) },
      currentPosition: { start: 0, end: 4361 },
      currentSequenceSelection: null,
      sequenceSelection: { active: true, chromosome: 'SYNPBR322', start: 3148, end: 3185, source: 'gene' },
      populateChromosomeSelectForFeature: vi.fn(),
    };
    UserFeaturesPanel.prefillAddFeatureCoordinates(browser);
    expect(document.getElementById('featureStart').value).toBe('3148');
    expect(document.getElementById('featureEnd').value).toBe('3185');
    expect(document.getElementById('sequenceSelectionInfo').style.display).toBe('block');
  });
});

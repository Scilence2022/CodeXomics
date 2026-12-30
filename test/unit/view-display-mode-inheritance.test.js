/**
 * New internal views (tabs) must inherit the current view's display modes:
 * plasmid map vs linear genome view, visibleTracks, feature filters, and plasmid feature types.
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'node:module';
import { describe, it, expect, beforeEach, vi } from 'vitest';

const require = createRequire(import.meta.url);
const PlasmidView = require('../../src/renderer/modules/PlasmidView.js');

function loadGenomeViewManagerClass() {
  const managerPath = path.join(process.cwd(), 'src/renderer/modules/GenomeViewManager.js');
  const content = fs.readFileSync(managerPath, 'utf-8');
  // eslint-disable-next-line no-new-func
  return new Function('window', `${content}; return GenomeViewManager;`)(window);
}

function renderDom() {
  document.body.innerHTML = `
    <div id="sidebar"></div>
    <div id="viewContainer"></div>
    <select id="chromosomeSelect"><option value="SYNPBR322">SYNPBR322</option></select>
    <div id="genomeViewerSection">
      <div id="genomeViewer"></div>
      <div id="plasmidView" hidden></div>
      <div id="plasmidViewBody"></div>
      <div id="plasmidMapControls"></div>
      <div id="plasmidMapFooter"></div>
      <div id="plasmidMapHint"></div>
    </div>
    <div id="tracksSection"></div>
    <div id="plasmidDisplaySection" hidden></div>
    <div id="featuresSection"></div>
    <div id="trackFeatureControls"></div>
    <div id="plasmidFeatureControls" hidden></div>
    <button id="plasmidModeBtn" aria-pressed="false"></button>
    <input type="checkbox" id="showGenes" />
    <input type="checkbox" id="showCDS" checked />
    <input type="checkbox" id="sidebarShowGenes" />
    <input type="checkbox" id="sidebarShowCDS" checked />
  `;
}

function makeSetup({ plasmidOpen = true } = {}) {
  renderDom();
  const GenomeViewManager = loadGenomeViewManagerClass();

  const geneFilters = {
    genes: false,
    CDS: true,
    mRNA: false,
    promoter: true,
    terminator: false,
    source: false,
  };

  const genomeBrowser = {
    currentSequence: { SYNPBR322: 'ACGT'.repeat(1000) },
    currentAnnotations: { SYNPBR322: [] },
    currentChromosome: 'SYNPBR322',
    currentPosition: { start: 0, end: 4000 },
    sourceFeatures: { SYNPBR322: { topology: 'circular' } },
    genbankRecords: new Map([['SYNPBR322', {}]]),
    trackVisibility: { genes: true, gc: true, wig: true, sequence: true, variants: false },
    visibleTracks: new Set(['genes', 'sequence']),
    geneFilters: { ...geneFilters },
    featureVisibility: { ...geneFilters },
    trackRenderer: {
      trackSettings: { genes: { height: 100 } },
      headerStates: new Map([['genes', true]]),
    },
    loadedFiles: [],
    annotationTracks: [],
    detectOperons: () => [],
    configManager: null,
    showNotification: vi.fn(),
    updateCopyButtonState: vi.fn(),
    updateTrackVisibilityUI: vi.fn(),
    uiManager: {
      showPanel: vi.fn(),
      updateSequencePanelLayout: vi.fn(),
      showSidebarIfHidden: vi.fn(),
      checkAndHideSidebarIfAllPanelsClosed: vi.fn(),
    },
    activityLog: { record: vi.fn() },
  };

  const plasmidView = Object.assign(Object.create(PlasmidView.prototype), {
    browser: genomeBrowser,
    open: false,
    active: false,
    available: true,
    circular: true,
    features: [],
    hiddenFeatureTypes: new Set(),
    featureFiltersByView: new WeakMap(),
    confirmedRecords: new WeakMap(),
    digestEnzymeNames: new Set(),
    selectedFeature: null,
    selectedEnzymeName: null,
    featureTypeFilter: 'all',
    featureSearch: '',
    elements: Object.fromEntries(
      [
        'genomeViewerSection',
        'genomeViewer',
        'plasmidView',
        'plasmidViewBody',
        'plasmidMapControls',
        'tracksSection',
        'plasmidDisplaySection',
        'trackFeatureControls',
        'plasmidFeatureControls',
        'featuresSection',
        'plasmidModeBtn',
      ].map(id => [id, document.getElementById(id)])
    ),
    figure: { useRecord: vi.fn() },
    _t: text => text,
    _clearMapGestures: vi.fn(),
    syncPaletteButton: vi.fn(),
    showProductPreview: vi.fn(),
    buildFeatureModel: vi.fn(),
    renderFeatureList: vi.fn(),
    updateEnzymes: vi.fn(),
    renderMapLayers: vi.fn(),
    renderLegend: vi.fn(),
    renderTypeFilters: vi.fn(),
    renderPrimerList: vi.fn(),
    updateDigest: vi.fn(),
    selectFeature: vi.fn(),
    updateStatistics: vi.fn(),
    updateSelectionOverlay: vi.fn(),
    renderQueuedActions: vi.fn(),
  });
  genomeBrowser.plasmidView = plasmidView;
  genomeBrowser.refreshCurrentView = vi.fn(() => {
    plasmidView.refresh();
    genomeBrowser.uiManager.updateSequencePanelLayout();
  });

  const viewManager = Object.assign(Object.create(GenomeViewManager.prototype), {
    genomeBrowser,
    views: new Map(),
    viewStates: new Map(),
    activeViewId: 'view-1',
    nextViewId: 2,
    viewContainer: document.getElementById('viewContainer'),
    cacheSettings: { enabled: false },
    isPersistenceEnabled: false,
    configManager: null,
    positionIndicatorSettings: { enableAnimations: false },
    createViewElement: vi.fn(() => document.createElement('div')),
    refreshViewIndexBadges: vi.fn(),
    updateViewPositionVisualization: vi.fn(),
    updateTrackVisibilityControls: vi.fn(),
  });
  genomeBrowser.viewManager = viewManager;

  const initialState = viewManager.createViewState('view-1', 'Initial');
  initialState.plasmidViewOpen = plasmidOpen;
  viewManager.views.set('view-1', document.createElement('div'));
  viewManager.viewStates.set('view-1', initialState);

  plasmidView.refresh();
  if (plasmidOpen) plasmidView.hiddenFeatureTypes.add('promoter');
  return { genomeBrowser, plasmidView, viewManager };
}

describe('New internal view display mode inheritance', () => {
  beforeEach(() => {
    window.WorkspaceActions = undefined;
  });

  it('inherits plasmid map mode, visibleTracks, feature filters and plasmid feature types on +', () => {
    const { genomeBrowser, plasmidView, viewManager } = makeSetup({ plasmidOpen: true });
    const sourceState = viewManager.viewStates.get('view-1');
    sourceState.trackOrder = ['genes', 'sequence'];
    sourceState.trackSizes = { genes: 180 };
    genomeBrowser.visibleTracks = new Set(['genes', 'sequence', 'annotation_track_1']);

    expect(plasmidView.active).toBe(true);

    const newViewId = viewManager.createNewView();
    const newState = viewManager.viewStates.get(newViewId);

    expect(newViewId).toBeTruthy();
    expect(newViewId).not.toBe('view-1');
    expect(viewManager.activeViewId).toBe(newViewId);
    expect(newState.plasmidViewOpen).toBe(true);
    expect(plasmidView.active).toBe(true);
    expect(plasmidView.elements.plasmidView.hidden).toBe(false);
    expect(plasmidView.elements.genomeViewer.hidden).toBe(true);
    expect(plasmidView.elements.plasmidDisplaySection.hidden).toBe(false);
    expect(plasmidView.elements.tracksSection.hidden).toBe(true);
    expect(document.getElementById('plasmidModeBtn').getAttribute('aria-pressed')).toBe('true');

    // visibleTracks is copied directly, not rebuilt from stale trackVisibility (which had gc/wig: true)
    expect(genomeBrowser.visibleTracks).toEqual(new Set(['genes', 'sequence', 'annotation_track_1']));
    expect(genomeBrowser.visibleTracks).not.toBe(sourceState.visibleTracks);

    // Linear feature filters and checkbox UI are in sync
    expect(genomeBrowser.geneFilters.mRNA).toBe(false);
    expect(genomeBrowser.geneFilters.CDS).toBe(true);
    expect(document.getElementById('sidebarShowCDS').checked).toBe(true);
    expect(document.getElementById('sidebarShowGenes').checked).toBe(false);
    expect(document.getElementById('showCDS').checked).toBe(true);

    // Plasmid hidden feature types inherited and isolated per view
    expect(plasmidView.hiddenFeatureTypes.has('promoter')).toBe(true);
    plasmidView.hiddenFeatureTypes.delete('promoter');
    expect(plasmidView.featureFiltersByView.get(sourceState).records.get('SYNPBR322').has('promoter')).toBe(true);

    // Track order and heights inherited
    expect(newState.trackOrder).toEqual(['genes', 'sequence']);
    expect(newState.trackSizes).toEqual({ genes: 180 });
  });

  it('keeps per-view display modes independent when switching between views afterwards', () => {
    const { genomeBrowser, plasmidView, viewManager } = makeSetup({ plasmidOpen: true });

    const linearViewId = viewManager.createNewView();
    expect(plasmidView.active).toBe(true);

    // User switches the new tab to linear Genome View
    plasmidView.setOpen(false);
    expect(plasmidView.active).toBe(false);
    expect(plasmidView.elements.genomeViewer.hidden).toBe(false);

    // Switching back to original tab restores plasmid map
    viewManager.switchToView('view-1');
    expect(viewManager.activeViewId).toBe('view-1');
    expect(plasmidView.active).toBe(true);
    expect(plasmidView.elements.genomeViewer.hidden).toBe(true);

    // And switching to the new tab restores linear genome view
    viewManager.switchToView(linearViewId);
    expect(plasmidView.active).toBe(false);
    expect(plasmidView.elements.genomeViewer.hidden).toBe(false);
    expect(genomeBrowser.visibleTracks.has('genes')).toBe(true);
  });

  it('inherits linear genome view when current view is linear', () => {
    const { plasmidView, viewManager } = makeSetup({ plasmidOpen: false });

    const newViewId = viewManager.createNewView();

    expect(viewManager.viewStates.get(newViewId).plasmidViewOpen).toBe(false);
    expect(plasmidView.active).toBe(false);
  });

  it('round-trips visibleTracks through JSON persistence', async () => {
    const { viewManager } = makeSetup({ plasmidOpen: true });
    viewManager.viewStates.get(viewManager.activeViewId).visibleTracks = new Set(['genes', 'sequence', 'annotation_9']);
    viewManager.isPersistenceEnabled = true;
    viewManager.configManager = { setViewState: vi.fn(async () => {}) };

    await viewManager.persistViewState();

    const [, persisted] = viewManager.configManager.setViewState.mock.calls[0];
    const serialized = JSON.parse(JSON.stringify(persisted));
    expect(Array.isArray(serialized.visibleTracks)).toBe(true);
    expect(viewManager.normalizeVisibleTracks(serialized.visibleTracks)).toEqual(
      new Set(['genes', 'sequence', 'annotation_9'])
    );
    // Legacy plain object format from older persisted Set serializations
    expect(viewManager.normalizeVisibleTracks({ genes: true, gc: false })).toEqual(new Set(['genes']));
  });
});

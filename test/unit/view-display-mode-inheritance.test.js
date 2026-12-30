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
const PlasmidMapEngine = require('../../src/renderer/modules/PlasmidMapEngine.js');
const UIManager = require('../../src/renderer/modules/UIManager.js');
const SequenceUtils = require('../../src/renderer/modules/SequenceUtils.js');
const SidebarControls = require('../../src/renderer/modules/browser/SidebarControls.js');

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

describe('Independent per-view display state (plasmid, layout, sidebar, sequence)', () => {
  beforeEach(() => {
    window.WorkspaceActions = undefined;
    window.SidebarControls = SidebarControls;
  });

  function buildFullSetup() {
    document.body.innerHTML = `
      <main class="main-content">
        <div id="sidebarRail">
          <button class="sidebar-rail-btn active" data-view="display"></button>
          <button class="sidebar-rail-btn" data-view="inspect"><span class="sidebar-rail-dot" hidden></span></button>
          <button class="sidebar-rail-btn" data-view="explore"><span class="sidebar-rail-badge" hidden></span></button>
        </div>
        <aside id="sidebar" style="width: 280px">
          <div class="sidebar-view active" data-view="display">
            <div class="sidebar-section" id="tracksSection" data-restorable="true">
              <div class="section-header" aria-expanded="true"><h3>Tracks</h3></div>
            </div>
            <div class="sidebar-section" id="featuresSection" data-restorable="true">
              <div class="section-header" aria-expanded="true"><h3>Show Features</h3></div>
              <div id="trackFeatureControls">
                <input type="checkbox" id="sidebarShowGenes" />
                <input type="checkbox" id="sidebarShowCDS" checked />
              </div>
              <div id="plasmidFeatureControls" hidden></div>
            </div>
            <div class="sidebar-section" id="plasmidDisplaySection" data-restorable="true" hidden>
              <div class="section-header" aria-expanded="true"><h3>Plasmid Map</h3></div>
              <input id="plasmidFeatureSearch" />
              <div id="plasmidTypeFilters"></div>
              <select id="plasmidFeature"></select>
              <span id="plasmidMatches"></span>
              <span id="plasmidLabelCount"></span>
              <button id="plasmidRotateReset">0°</button>
              <button id="plasmidZoomReset">100%</button>
              <button id="plasmidZoomIn"></button>
              <button id="plasmidZoomOut"></button>
              <select id="plasmidFeatureLayout">
                <option value="strand">strand</option>
                <option value="inward">inward</option>
                <option value="outward">outward</option>
                <option value="backbone">backbone</option>
              </select>
              <select id="plasmidColorMode"><option value="type">type</option><option value="strand">strand</option></select>
              <select id="plasmidLabelStyle"><option value="inline">inline</option><option value="track">track</option><option value="callout">callout</option></select>
              <select id="plasmidSelectionStyle"><option value="solid">solid</option><option value="minimal">minimal</option></select>
              <select id="plasmidInsertionStyle"><option value="loop">loop</option><option value="pill">pill</option></select>
              <select id="plasmidEnzymeLabelLayout"><option value="callout">callout</option><option value="radial">radial</option></select>
              <input id="plasmidEnzymeLabelRadius" type="range" value="0" />
              <span id="plasmidEnzymeLabelRadiusValue">0 px</span>
              <div id="plasmidEnzymeLabelRadiusGroup"></div>
              <ul id="plasmidTrackOrderList"></ul>
            </div>
            <div class="sidebar-section" id="plasmidAnalysisSection" data-restorable="true" hidden>
              <div class="section-header" aria-expanded="true"><h3>Plasmid Analysis</h3></div>
              <button data-plasmid-tab="enzymes" class="is-active" aria-selected="true"></button>
              <button data-plasmid-tab="digest" aria-selected="false"></button>
              <button data-plasmid-tab="primers" aria-selected="false"></button>
              <div id="plasmidPanelEnzymes">
                <select id="plasmidEnzymePreset">
                  <option value="unique-cutters">unique-cutters</option>
                  <option value="six-plus">six-plus</option>
                  <option value="custom" hidden>custom</option>
                </select>
                <select id="plasmidEnzymeMaxCuts">
                  <option value="1">1</option>
                  <option value="up-to-2">up-to-2</option>
                  <option value="0">0</option>
                </select>
                <input id="plasmidEnzymeSearch" />
                <div id="plasmidEnzymeList"></div>
              </div>
              <div id="plasmidPanelDigest" hidden></div>
              <div id="plasmidPanelPrimers" hidden></div>
            </div>
            <div class="sidebar-view-restore" hidden></div>
          </div>
          <div class="sidebar-view" data-view="inspect" data-transient="true">
            <div class="sidebar-section" id="geneDetailsSection" style="display: none;"></div>
            <div class="sidebar-view-restore" hidden></div>
          </div>
          <div class="sidebar-view" data-view="explore">
            <div class="sidebar-section" id="operonsSection" data-restorable="true"></div>
            <div class="sidebar-section" id="searchResultsSection" style="display: none;"></div>
            <div class="sidebar-view-restore" hidden></div>
          </div>
        </aside>
        <div id="sidebarSplitter"><button id="splitterToggleBtn"><i></i></button></div>
        <div id="viewContainer"></div>
        <input type="checkbox" id="toggleSidebar" checked />
        <select id="chromosomeSelect"><option value="SYNPBR322">SYNPBR322</option></select>
        <button id="plasmidModeBtn" aria-pressed="false"></button>
        <div id="viewerLayouts">
          <button data-view="genes" data-dock="bottom" aria-pressed="false"></button>
          <button data-view="genes" data-dock="right" aria-pressed="false"></button>
          <button data-view="plasmid" data-dock="bottom" aria-pressed="false"></button>
          <button data-view="plasmid" data-dock="right" aria-pressed="false"></button>
        </div>
        <div id="viewerContainer">
          <div id="genomeViewerSection">
            <div id="genomeViewer"></div>
            <div id="plasmidView" hidden>
              <div id="plasmidViewBody">
                <select id="plasmidMapLayout">
                  <option value="strand">strand</option>
                  <option value="inward">inward</option>
                  <option value="outward">outward</option>
                  <option value="backbone">backbone</option>
                </select>
                <input id="plasmidMapZoomInput" value="100%" />
                <input id="plasmidMapRotateInput" value="0°" />
                <button id="plasmidMapZoomIn"></button>
                <button id="plasmidMapZoomOut"></button>
                <div class="plasmid-map-stage">
                  <svg id="plasmidMap"><g id="plasmidMapStage"></g></svg>
                </div>
                <div id="plasmidMapFooter">
                  <ul id="plasmidMapLegend"></ul>
                  <div id="plasmidMapLegendControls">
                    <button id="plasmidLegendGC" aria-pressed="false"></button>
                    <button id="plasmidLegendGCSkew" aria-pressed="false"></button>
                    <button id="plasmidLegendEdits" aria-pressed="true"></button>
                    <button id="plasmidLegendPrimers" aria-pressed="true"></button>
                    <button id="plasmidLegendEnzymes" aria-pressed="true"></button>
                    <button id="plasmidEnzymeFilterButton"></button>
                  </div>
                  <div id="plasmidMapHint"></div>
                </div>
              </div>
            </div>
          </div>
          <div id="splitter"></div>
          <div id="sequenceDisplaySection">
            <div id="sequenceDisplay">
              <div class="toolbar-section">
                <button id="toggleProteinSequenceBtn" aria-pressed="false"></button>
                <button id="togglePrimerSequenceBtn" aria-pressed="false"></button>
                <button id="toggleRestrictionSequenceBtn" aria-pressed="false"></button>
                <button id="toggleComplementaryStrandBtn" aria-pressed="false"></button>
                <button id="toggleSequenceCopyFormatBtn" aria-pressed="false"><i></i><span>Clean</span></button>
                <button id="toggleSequenceCollapseBtn" aria-expanded="true"><i></i><span>Collapse</span></button>
              </div>
            </div>
          </div>
        </div>
      </main>
    `;

    const sidebar = document.getElementById('sidebar');
    Object.defineProperty(sidebar, 'offsetWidth', {
      configurable: true,
      get: () => (sidebar.classList.contains('collapsed') ? 0 : parseInt(sidebar.style.width, 10) || 280),
    });

    const configStore = new Map([
      ['ui.sequencePanelDock', 'right'],
      ['ui.sequencePanelWidth', 420],
    ]);
    const configManager = {
      get: (key, fallback) => (configStore.has(key) ? configStore.get(key) : fallback),
      set: vi.fn(async (key, value) => {
        configStore.set(key, value);
      }),
      saveConfig: vi.fn(async () => {}),
      waitForInit: vi.fn(() => Promise.resolve()),
    };

    const defaultTrackSettings = {
      genes: { height: 120, circularMode: false, showRestrictionSites: false },
      sequence: {
        showProteinSequence: false,
        showPrimers: false,
        showRestrictionSites: false,
        showComplementary: false,
        copyFormat: 'clean',
        lineHeight: 28,
        lineSpacing: 8,
        panelHeight: 250,
      },
    };

    const trackRenderer = {
      trackSettings: {},
      headerStates: new Map(),
      getTrackSettings(trackType) {
        if (this.trackSettings[trackType]) return this.trackSettings[trackType];
        const persisted = configManager.get(`tracks.${trackType}.settings`, null);
        const resolved = { ...(defaultTrackSettings[trackType] || {}), ...(persisted || {}) };
        this.trackSettings[trackType] = resolved;
        return resolved;
      },
      saveTrackSettings(trackType, settings) {
        this.trackSettings[trackType] = { ...settings };
        configStore.set(`tracks.${trackType}.settings`, { ...settings });
      },
    };

    const genomeBrowser = {
      currentSequence: { SYNPBR322: 'GAATTC' + 'ACGT'.repeat(500) + 'GGATCC' },
      currentAnnotations: {
        SYNPBR322: [
          { type: 'promoter', start: 10, end: 40, strand: 1, qualifiers: { label: 'P_tet' } },
          { type: 'CDS', start: 50, end: 250, strand: 1, qualifiers: { label: 'tet' } },
        ],
      },
      currentChromosome: 'SYNPBR322',
      currentPosition: { start: 0, end: 2012 },
      sourceFeatures: { SYNPBR322: { topology: 'circular' } },
      genbankRecords: new Map([['SYNPBR322', {}]]),
      trackVisibility: { genes: true, sequence: true },
      visibleTracks: new Set(['genes', 'sequence']),
      geneFilters: { genes: false, CDS: true, promoter: true },
      featureVisibility: { genes: false, CDS: true, promoter: true },
      trackRenderer,
      loadedFiles: [],
      annotationTracks: [],
      detectOperons: () => [],
      configManager,
      showNotification: vi.fn(),
      updateCopyButtonState: vi.fn(),
      updateTrackVisibilityUI: () => SidebarControls.updateTrackVisibilityUI(genomeBrowser),
      displayGenomeView: vi.fn(),
      getBottomSequencePanelHeight: () => Number(trackRenderer.getTrackSettings('sequence')?.panelHeight) || 250,
      activityLog: { record: vi.fn(), tracks: vi.fn() },
    };

    const uiManager = Object.assign(Object.create(UIManager.prototype), {
      genomeBrowser,
      sidebarPrefs: null,
      sidebarFollowLocked: false,
    });
    uiManager.initializeSidebarViews();
    genomeBrowser.uiManager = uiManager;

    const sequenceUtils = Object.assign(Object.create(SequenceUtils.prototype), {
      genomeBrowser,
      lineHeight: 28,
      lineSpacing: 8,
      minLineSpacing: 12,
      renderCache: new Map(),
      getSequenceTrackSettings() {
        return trackRenderer.getTrackSettings('sequence');
      },
      clearRenderCache: vi.fn(),
      displayEnhancedSequence: vi.fn(),
    });
    genomeBrowser.sequenceUtils = sequenceUtils;

    const plasmidIds = [
      'genomeViewerSection',
      'genomeViewer',
      'tracksSection',
      'featuresSection',
      'trackFeatureControls',
      'plasmidFeatureControls',
      'plasmidDisplaySection',
      'plasmidAnalysisSection',
      'plasmidView',
      'plasmidViewBody',
      'plasmidModeBtn',
      'plasmidFeatureSearch',
      'plasmidTypeFilters',
      'plasmidFeature',
      'plasmidMatches',
      'plasmidLabelCount',
      'plasmidRotateReset',
      'plasmidZoomReset',
      'plasmidZoomIn',
      'plasmidZoomOut',
      'plasmidFeatureLayout',
      'plasmidColorMode',
      'plasmidLabelStyle',
      'plasmidSelectionStyle',
      'plasmidInsertionStyle',
      'plasmidEnzymeLabelLayout',
      'plasmidEnzymeLabelRadius',
      'plasmidEnzymeLabelRadiusValue',
      'plasmidEnzymeLabelRadiusGroup',
      'plasmidTrackOrderList',
      'plasmidMapLayout',
      'plasmidMapZoomInput',
      'plasmidMapRotateInput',
      'plasmidMapZoomIn',
      'plasmidMapZoomOut',
      'plasmidMap',
      'plasmidMapStage',
      'plasmidMapFooter',
      'plasmidMapLegend',
      'plasmidMapLegendControls',
      'plasmidLegendGC',
      'plasmidLegendGCSkew',
      'plasmidLegendEdits',
      'plasmidLegendPrimers',
      'plasmidLegendEnzymes',
      'plasmidEnzymeFilterButton',
      'plasmidMapHint',
      'plasmidEnzymePreset',
      'plasmidEnzymeMaxCuts',
      'plasmidEnzymeSearch',
      'plasmidEnzymeList',
      'plasmidPanelEnzymes',
      'plasmidPanelDigest',
      'plasmidPanelPrimers',
    ];

    const plasmidView = Object.assign(Object.create(PlasmidView.prototype), {
      browser: genomeBrowser,
      root: document,
      engine: PlasmidMapEngine,
      open: false,
      active: false,
      available: true,
      circular: true,
      features: [],
      operons: [],
      enzymes: [],
      primers: [],
      rotationDeg: 0,
      zoom: 1,
      pan: { x: 0, y: 0 },
      hiddenFeatureTypes: new Set(),
      featureFiltersByView: new WeakMap(),
      confirmedRecords: new WeakMap(),
      activeTab: 'enzymes',
      featureSearch: '',
      featureTypeFilter: 'all',
      enzymeSet: 'unique-cutters',
      enzymePreset: 'unique-cutters',
      enzymeCutFilter: '1',
      enzymeSearch: '',
      customEnzymeNames: new Set(),
      enzymePrefs: { ...PlasmidView.DEFAULT_ENZYME_PREFS },
      _userSelectedEnzymeSet: false,
      _userModifiedDisplaySettings: false,
      _needsViewRender: false,
      digestEnzymeNames: new Set(),
      highlightedFragmentIndex: -1,
      selectedFeature: null,
      selectedEnzymeName: null,
      _rotationFrame: null,
      elements: Object.fromEntries(plasmidIds.map(id => [id, document.getElementById(id)])),
      figure: { options: { Font: '10.5', Family: 'system' }, useRecord: vi.fn(), sync: vi.fn() },
      _t: text => text,
      _clearMapGestures: vi.fn(),
      syncPaletteButton: vi.fn(),
      showProductPreview: vi.fn(),
      buildFeatureModel: vi.fn(function () {
        this.features = [
          { index: 0, feature: genomeBrowser.currentAnnotations.SYNPBR322[0], type: 'promoter', label: 'P_tet' },
          { index: 1, feature: genomeBrowser.currentAnnotations.SYNPBR322[1], type: 'CDS', label: 'tet' },
        ];
      }),
      renderFeatureList: vi.fn(),
      updateEnzymes: vi.fn(),
      renderMapLayers: vi.fn(),
      renderLegend: vi.fn(),
      renderTypeFilters: vi.fn(),
      renderPrimerList: vi.fn(),
      updateDigest: vi.fn(),
      renderEnzymeCutChoices: vi.fn(),
      selectFeature: vi.fn(),
      updateStatistics: vi.fn(),
      updateSelectionOverlay: vi.fn(),
      renderQueuedActions: vi.fn(),
      _syncEnzymeFilterTriggerLabel: vi.fn(),
    });
    plasmidView.applyDisplaySettings({});
    genomeBrowser.plasmidView = plasmidView;

    genomeBrowser.refreshCurrentView = vi.fn(() => {
      plasmidView.refresh();
      uiManager.updateSequencePanelLayout();
      sequenceUtils.syncSequenceHeaderToggleButtons();
    });

    const GenomeViewManager = loadGenomeViewManagerClass();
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

    const initialState = viewManager.createViewState('view-1', 'SYNPBR322:1-2,012');
    initialState.plasmidViewOpen = true;
    viewManager.views.set('view-1', document.createElement('div'));
    viewManager.viewStates.set('view-1', initialState);
    plasmidView.refresh();
    uiManager.updateSequencePanelLayout();

    return { genomeBrowser, plasmidView, uiManager, sequenceUtils, trackRenderer, viewManager, configStore };
  }

  it('inherits plasmid rotation, zoom, pan, layout, overlays, enzyme filter, and inspector state on + and isolates them afterwards', () => {
    const { plasmidView, viewManager } = buildFullSetup();

    // Configure Tab 0 plasmid display state
    plasmidView.setRotation(32);
    plasmidView.setZoom(1.25);
    plasmidView.pan = { x: 18, y: -12 };
    plasmidView._updateMapTransform();
    plasmidView.applyDisplaySettings(
      { ...plasmidView.displaySettings, featureLayout: 'inward', showGC: true, showGCSkew: false, showEnzymes: true },
      { save: true }
    );
    plasmidView.setEnzymeSet('six-plus', { reveal: true });
    plasmidView.featureSearch = 'tet';
    document.getElementById('plasmidFeatureSearch').value = 'tet';
    plasmidView.featureTypeFilter = 'CDS';
    plasmidView.setActiveTab('digest');
    plasmidView.digestEnzymeNames.add('EcoRI');
    plasmidView.hiddenFeatureTypes.add('promoter');

    // Create Tab 1 via +: must inherit everything identically
    const tab2Id = viewManager.createNewView();
    expect(plasmidView.rotationDeg).toBe(32);
    expect(document.getElementById('plasmidMapRotateInput').value).toBe('32°');
    expect(plasmidView.zoom).toBe(1.25);
    expect(document.getElementById('plasmidMapZoomInput').value).toBe('125%');
    expect(plasmidView.pan).toEqual({ x: 18, y: -12 });
    expect(plasmidView.featureLayout).toBe('inward');
    expect(document.getElementById('plasmidMapLayout').value).toBe('inward');
    expect(plasmidView.showGC).toBe(true);
    expect(document.getElementById('plasmidLegendGC').getAttribute('aria-pressed')).toBe('true');
    expect(plasmidView.enzymeSet).toBe('six-plus');
    expect(plasmidView.featureSearch).toBe('tet');
    expect(document.getElementById('plasmidFeatureSearch').value).toBe('tet');
    expect(plasmidView.featureTypeFilter).toBe('CDS');
    expect(plasmidView.activeTab).toBe('digest');
    expect(plasmidView.digestEnzymeNames.has('EcoRI')).toBe(true);
    expect(plasmidView.hiddenFeatureTypes.has('promoter')).toBe(true);

    // Mutate Tab 1 independently
    plasmidView.setRotation(180);
    plasmidView.setZoom(1.5);
    plasmidView.pan = { x: -30, y: 25 };
    plasmidView._updateMapTransform();
    plasmidView.applyDisplaySettings(
      { ...plasmidView.displaySettings, featureLayout: 'outward', showGC: false, showGCSkew: true, showEnzymes: false },
      { save: true }
    );
    plasmidView.setEnzymeSet('unique-cutters', { reveal: false });
    plasmidView.featureSearch = 'bla';
    document.getElementById('plasmidFeatureSearch').value = 'bla';
    plasmidView.featureTypeFilter = 'promoter';
    plasmidView.setActiveTab('primers');
    plasmidView.digestEnzymeNames.clear();
    plasmidView.hiddenFeatureTypes.delete('promoter');
    plasmidView.hiddenFeatureTypes.add('CDS');

    // Switch back to Tab 0: restores Tab 0's exact state and DOM controls
    viewManager.switchToView('view-1');
    expect(plasmidView.rotationDeg).toBe(32);
    expect(document.getElementById('plasmidMapRotateInput').value).toBe('32°');
    expect(plasmidView.zoom).toBe(1.25);
    expect(document.getElementById('plasmidMapZoomInput').value).toBe('125%');
    expect(plasmidView.pan).toEqual({ x: 18, y: -12 });
    expect(plasmidView.featureLayout).toBe('inward');
    expect(document.getElementById('plasmidMapLayout').value).toBe('inward');
    expect(plasmidView.showGC).toBe(true);
    expect(plasmidView.showGCSkew).toBe(false);
    expect(plasmidView.showEnzymes).toBe(true);
    expect(document.getElementById('plasmidLegendGC').getAttribute('aria-pressed')).toBe('true');
    expect(document.getElementById('plasmidLegendGCSkew').getAttribute('aria-pressed')).toBe('false');
    expect(document.getElementById('plasmidLegendEnzymes').getAttribute('aria-pressed')).toBe('true');
    expect(plasmidView.enzymeSet).toBe('six-plus');
    expect(plasmidView.featureSearch).toBe('tet');
    expect(document.getElementById('plasmidFeatureSearch').value).toBe('tet');
    expect(plasmidView.featureTypeFilter).toBe('CDS');
    expect(plasmidView.activeTab).toBe('digest');
    expect(document.getElementById('plasmidPanelDigest').hidden).toBe(false);
    expect(document.getElementById('plasmidPanelPrimers').hidden).toBe(true);
    expect(plasmidView.digestEnzymeNames.has('EcoRI')).toBe(true);
    expect(plasmidView.hiddenFeatureTypes.has('promoter')).toBe(true);
    expect(plasmidView.hiddenFeatureTypes.has('CDS')).toBe(false);

    // Switch back to Tab 1: restores Tab 1's exact state and DOM controls
    viewManager.switchToView(tab2Id);
    expect(plasmidView.rotationDeg).toBe(180);
    expect(document.getElementById('plasmidMapRotateInput').value).toBe('180°');
    expect(plasmidView.zoom).toBe(1.5);
    expect(document.getElementById('plasmidMapZoomInput').value).toBe('150%');
    expect(plasmidView.pan).toEqual({ x: -30, y: 25 });
    expect(plasmidView.featureLayout).toBe('outward');
    expect(document.getElementById('plasmidMapLayout').value).toBe('outward');
    expect(plasmidView.showGC).toBe(false);
    expect(plasmidView.showGCSkew).toBe(true);
    expect(plasmidView.showEnzymes).toBe(false);
    expect(plasmidView.enzymeSet).toBe('unique-cutters');
    expect(plasmidView.featureSearch).toBe('bla');
    expect(plasmidView.featureTypeFilter).toBe('promoter');
    expect(plasmidView.activeTab).toBe('primers');
    expect(document.getElementById('plasmidPanelPrimers').hidden).toBe(false);
    expect(plasmidView.digestEnzymeNames.size).toBe(0);
    expect(plasmidView.hiddenFeatureTypes.has('promoter')).toBe(false);
    expect(plasmidView.hiddenFeatureTypes.has('CDS')).toBe(true);
  });

  it('keeps sequence dock, collapse state, sidebar visibility/sections, and sequence header toggles independent across tabs', async () => {
    const { plasmidView, uiManager, sequenceUtils, viewManager } = buildFullSetup();

    // Tab 0 starts in plasmid_right with expanded sidebar, complementary strand off
    expect(uiManager.getSequencePanelDock()).toBe('right');
    expect(document.getElementById('viewerContainer').dataset.sequenceDock).toBe('right');
    expect(document.getElementById('sidebar').classList.contains('collapsed')).toBe(false);

    // Create Tab 1 via +: inherits plasmid_right, expanded sidebar, sequence settings
    const tab2Id = viewManager.createNewView();
    expect(uiManager.getSequencePanelDock()).toBe('right');
    expect(document.getElementById('sidebar').classList.contains('collapsed')).toBe(false);

    // In Tab 1: switch to genes_bottom, collapse sequence panel, collapse sidebar,
    // close featuresSection, and enable complementary + protein sequence toggles
    await uiManager.applyViewerLayout('genes', 'bottom');
    expect(plasmidView.active).toBe(false);
    expect(document.getElementById('viewerContainer').dataset.sequenceDock).toBe('bottom');
    sequenceUtils.toggleSequenceTrackCollapse(true);
    expect(document.getElementById('sequenceDisplaySection').classList.contains('collapsed')).toBe(true);

    sequenceUtils.toggleSequenceTrackSetting('showComplementary');
    sequenceUtils.toggleSequenceTrackSetting('showProteinSequence');
    expect(document.getElementById('toggleComplementaryStrandBtn').getAttribute('aria-pressed')).toBe('true');
    expect(document.getElementById('toggleProteinSequenceBtn').getAttribute('aria-pressed')).toBe('true');

    uiManager.closePanel('featuresSection');
    expect(document.getElementById('featuresSection').style.display).toBe('none');
    uiManager.setSidebarCollapsed(true, { persist: true });
    expect(document.getElementById('sidebar').classList.contains('collapsed')).toBe(true);

    // Switch back to Tab 0: must restore plasmid_right, expanded sequence, expanded sidebar,
    // visible featuresSection, and complementary/protein OFF (not leaked via global config!)
    viewManager.switchToView('view-1');
    expect(plasmidView.active).toBe(true);
    expect(uiManager.getSequencePanelDock()).toBe('right');
    expect(document.getElementById('viewerContainer').dataset.sequenceDock).toBe('right');
    expect(document.getElementById('sequenceDisplaySection').classList.contains('collapsed')).toBe(false);
    expect(document.getElementById('sidebar').classList.contains('collapsed')).toBe(false);
    expect(document.getElementById('featuresSection').style.display).toBe('block');
    expect(document.getElementById('toggleComplementaryStrandBtn').getAttribute('aria-pressed')).toBe('false');
    expect(document.getElementById('toggleProteinSequenceBtn').getAttribute('aria-pressed')).toBe('false');

    // Switch back to Tab 1: must restore genes_bottom, collapsed sequence, collapsed sidebar,
    // closed featuresSection, and complementary/protein ON
    viewManager.switchToView(tab2Id);
    expect(plasmidView.active).toBe(false);
    expect(uiManager.getSequencePanelDock()).toBe('bottom');
    expect(document.getElementById('viewerContainer').dataset.sequenceDock).toBe('bottom');
    expect(document.getElementById('sequenceDisplaySection').classList.contains('collapsed')).toBe(true);
    expect(document.getElementById('sidebar').classList.contains('collapsed')).toBe(true);
    expect(document.getElementById('featuresSection').style.display).toBe('none');
    expect(document.getElementById('toggleComplementaryStrandBtn').getAttribute('aria-pressed')).toBe('true');
    expect(document.getElementById('toggleProteinSequenceBtn').getAttribute('aria-pressed')).toBe('true');
  });

  it('preserves plasmid state cleanly when switching through a linear-view tab and back', () => {
    const { plasmidView, viewManager } = buildFullSetup();
    plasmidView.setRotation(45);
    plasmidView.hiddenFeatureTypes.add('promoter');

    const tab2Id = viewManager.createNewView();
    plasmidView.setRotation(135);
    plasmidView.hiddenFeatureTypes.delete('promoter');
    plasmidView.setOpen(false);
    expect(plasmidView.active).toBe(false);

    // Switching back to Tab 0 restores rotation 45 and hidden promoter
    viewManager.switchToView('view-1');
    expect(plasmidView.active).toBe(true);
    expect(plasmidView.rotationDeg).toBe(45);
    expect(plasmidView.hiddenFeatureTypes.has('promoter')).toBe(true);

    // Switching back to Tab 1 (still linear) then re-opening Plasmid View restores Tab 1's own rotation 135 & filters
    viewManager.switchToView(tab2Id);
    expect(plasmidView.active).toBe(false);
    plasmidView.setOpen(true);
    expect(plasmidView.active).toBe(true);
    expect(plasmidView.rotationDeg).toBe(135);
    expect(plasmidView.hiddenFeatureTypes.has('promoter')).toBe(false);
  });

  it('serializes plasmidState and layout fields cleanly on persistence without leaking transient references', async () => {
    const { plasmidView, viewManager } = buildFullSetup();
    plasmidView.setRotation(60);
    plasmidView.hiddenFeatureTypes.add('promoter');
    plasmidView.selectedFeature = { type: 'CDS' };
    viewManager.saveCurrentViewState();

    viewManager.isPersistenceEnabled = true;
    viewManager.configManager = { setViewState: vi.fn(async () => {}) };
    await viewManager.persistViewState();

    const [, persisted] = viewManager.configManager.setViewState.mock.calls[0];
    expect(persisted._plasmidSelectedFeature).toBeUndefined();
    const serialized = JSON.parse(JSON.stringify(persisted));
    expect(serialized.sequencePanelDock).toBe('right');
    expect(serialized.sequenceCollapsed).toBe(false);
    expect(serialized.plasmidState.rotationDeg).toBe(60);
    expect(serialized.plasmidState.hiddenFeatureTypesByRecord.SYNPBR322).toEqual(['promoter']);
  });

  it('preserves searchRevision across sidebar save/restore and drops stale hits after an edit', () => {
    const { genomeBrowser, viewManager } = buildFullSetup();
    let searchPanel = document.getElementById('searchResultsSection');
    if (!searchPanel) {
      searchPanel = document.createElement('div');
      searchPanel.id = 'searchResultsSection';
      document.body.appendChild(searchPanel);
    }
    searchPanel.style.display = 'block';

    genomeBrowser.genomeLoadId = 'load-1';
    genomeBrowser.directEditSession = { revision: 0 };
    const rendered = [];
    genomeBrowser.navigationManager = {
      currentSearchIndex: 1,
      searchResultsChromosome: 'SYNPBR322',
      resultRevision: viewManager.searchRevision(),
      renderSearchResultsList: (results, query, selectedIndex) => rendered.push({ results, query, selectedIndex }),
      setSearchResultInspection: vi.fn(),
    };

    const state = {
      searchResults: [{ name: 'hit', position: 3, end: 8 }],
      searchQuery: 'ACGTA',
    };
    viewManager.saveSidebarPanelStates(state);
    expect(state.searchRevision).toBe(JSON.stringify(['load-1', 0]));

    viewManager.restoreSidebarPanelStates(state);
    expect(rendered).toHaveLength(1);
    expect(rendered[0]).toMatchObject({ query: 'ACGTA', selectedIndex: 1 });
    expect(searchPanel.style.display).toBe('block');

    // Advancing the edit revision must prevent restoring stale hits
    genomeBrowser.directEditSession.revision = 1;
    viewManager.restoreSidebarPanelStates(state);
    expect(rendered).toHaveLength(1);
    expect(searchPanel.style.display).toBe('none');
  });
});

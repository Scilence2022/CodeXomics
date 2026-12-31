/* global PlasmidFigure, PlasmidMapEngine, RestrictionEnzymeDatabase */

/**
 * Professional circular plasmid viewer & inspector integrated with CodeXomics.
 * The linear genome browser remains the owner of navigation, sequence selection,
 * and the sequence edit queue; PlasmidView provides a rich, circularly-aware
 * map with directional arrowheads, collision-free lanes, anti-collision radial
 * callouts, restriction enzyme mapping, circular virtual digests, GC% profile,
 * primer overlays, and publication-ready SVG/PNG/GenBank exports. Display and
 * analysis controls live in the shared sidebar; feature and primer selection
 * uses the same inspector panels as the linear tracks.
 */
class PlasmidView {
  static CENTER_X = 320;
  static CENTER_Y = 230;
  static MIN_ZOOM = 0.75;
  static MAX_ZOOM = 2.25;
  static BACKBONE_R = 138;
  static VIEWBOX_W = 640;
  static VIEWBOX_H = 460;
  static LARGE_SEQUENCE_LENGTH = 100_000;
  static ENZYME_CUT_RANGES = {
    1: [1, 1],
    2: [2, 2],
    3: [3, 3],
    '4+': [4, 0],
    'up-to-2': [1, 2],
    'up-to-3': [1, 3],
    0: [1, 0],
  };
  static DEFAULT_HIDDEN_FEATURE_TYPES = Object.freeze(['gene']);
  static DEFAULT_ENZYME_PREFS = Object.freeze({
    defaultSet: 'unique-cutters',
    maxMapEnzymes: 24,
    minRecognitionLength: 4,
    hideDegenerate: false,
    preferredSuppliers: ['N', 'B'],
  });
  static ENZYME_MENU_GROUPS = Object.freeze([
    [
      {
        id: 'all-commercial',
        label: 'All Commercial',
        cutFilter: '0',
        shortcut: { mac: '⌥⇧⌘A', other: 'Ctrl+Alt+Shift+A', code: 'KeyA', alt: true, shift: true },
      },
      {
        id: 'nonredundant-commercial',
        label: 'Nonredundant Commercial',
        cutFilter: '0',
        shortcut: { mac: '⌥⌘A', other: 'Ctrl+Alt+A', code: 'KeyA', alt: true, shift: false },
      },
      { id: 'neb', label: 'New England Biolabs', cutFilter: '0' },
      { id: 'thermo-fisher', label: 'Thermo Fisher (Fermentas)', cutFilter: '0' },
    ],
    [
      {
        id: 'unique-cutters',
        label: 'Unique Cutters',
        cutFilter: '1',
        shortcut: { mac: '⌥⌘1', other: 'Ctrl+Alt+1', code: 'Digit1', alt: true, shift: false },
      },
      {
        id: 'unique-dual',
        label: 'Unique & Dual Cutters',
        cutFilter: 'up-to-2',
        shortcut: { mac: '⌥⌘2', other: 'Ctrl+Alt+2', code: 'Digit2', alt: true, shift: false },
      },
      {
        id: 'six-plus',
        label: '6+ Cutters',
        cutFilter: '0',
        shortcut: { mac: '⌥⌘6', other: 'Ctrl+Alt+6', code: 'Digit6', alt: true, shift: false },
      },
      {
        id: 'unique-six-plus',
        label: 'Unique 6+ Cutters',
        cutFilter: '1',
        shortcut: { mac: '⌥⌘7', other: 'Ctrl+Alt+7', code: 'Digit7', alt: true, shift: false },
      },
      {
        id: 'type-iis',
        label: 'Type IIS Enzymes',
        cutFilter: '0',
        shortcut: { mac: '⌥⌘8', other: 'Ctrl+Alt+8', code: 'Digit8', alt: true, shift: false },
      },
      { id: 'nicking', label: 'Nicking Endonucleases', cutFilter: '0' },
    ],
    [
      {
        action: 'choose',
        label: 'Choose Enzymes...',
        shortcut: { mac: '⌘E', other: 'Ctrl+E', code: 'KeyE', alt: false, shift: false },
      },
    ],
    [{ action: 'noncutters', label: 'Noncutters' }],
    [{ action: 'preferences', label: 'Enzymes Preferences...' }],
  ]);
  static ENZYME_MENU_ITEMS = PlasmidView.ENZYME_MENU_GROUPS.flat();
  static SVG_NS = 'http://www.w3.org/2000/svg';
  static _sharedEnzymeDb = null;

  static getEngine() {
    if (typeof PlasmidMapEngine !== 'undefined') return PlasmidMapEngine;
    if (typeof window !== 'undefined' && window.PlasmidMapEngine) return window.PlasmidMapEngine;
    if (typeof require === 'function') return require('./PlasmidMapEngine');
    throw new Error('PlasmidMapEngine is not loaded');
  }

  static get geneShapes() {
    return typeof GeneShapeCreators !== 'undefined' ? GeneShapeCreators : require('./tracks/GeneShapeCreators');
  }

  static getEnzymeDb() {
    if (PlasmidView._sharedEnzymeDb) return PlasmidView._sharedEnzymeDb;
    try {
      const DbClass =
        typeof RestrictionEnzymeDatabase !== 'undefined'
          ? RestrictionEnzymeDatabase
          : typeof window !== 'undefined' && window.RestrictionEnzymeDatabase
            ? window.RestrictionEnzymeDatabase
            : typeof require === 'function'
              ? require('./chat/services/RestrictionEnzymeDatabase')
              : null;
      if (DbClass) {
        PlasmidView._sharedEnzymeDb = new DbClass();
      }
    } catch {
      PlasmidView._sharedEnzymeDb = null;
    }
    return PlasmidView._sharedEnzymeDb;
  }

  // Rings outside the backbone, listed from the backbone outward.
  static TRACK_KEYS = Object.freeze(['features', 'primers', 'names', 'enzymes']);
  static TRACK_LABELS = Object.freeze({
    features: 'Features',
    primers: 'Primers',
    names: 'Names',
    enzymes: 'Restriction sites',
  });
  static TRACK_GAP = 3;

  static normalizeTrackOrder(order) {
    const valid = Array.isArray(order) ? order.filter(key => PlasmidView.TRACK_KEYS.includes(key)) : [];
    const unique = [...new Set(valid)];
    return [...unique, ...PlasmidView.TRACK_KEYS.filter(key => !unique.includes(key))];
  }

  static DISPLAY_TOGGLES = {
    showLabels: ['plasmidToggleLabels', true],
    showEnzymeLabels: ['plasmidToggleEnzymeLabels', true],
    showEnzymes: ['plasmidToggleEnzymes', true],
    showEdits: ['plasmidToggleEdits', true],
    showGC: ['plasmidToggleGC', false],
    showGCSkew: ['plasmidToggleGCSkew', false],
    showPrimers: ['plasmidTogglePrimers', true],
    showScale: ['plasmidToggleScale', true],
    showCenter: ['plasmidToggleCenter', true],
    showLegend: ['plasmidToggleLegend', true],
    showHints: ['plasmidToggleHints', true],
  };

  constructor(browser, root = document) {
    this.browser = browser;
    this.root = root;
    this.engine = PlasmidView.getEngine();
    this.features = [];
    this.operons = [];
    this.enzymes = [];
    this.primers = [];
    this.digestResult = null;
    this.selectedFeature = null;
    this.selectedEnzymeName = null;
    this.highlightedFragmentIndex = -1;
    this.saving = false;

    // Display & interaction state
    this.rotationDeg = 0;
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    this.hiddenFeatureTypes = new Set(PlasmidView.DEFAULT_HIDDEN_FEATURE_TYPES);
    this.featureFiltersByView = new WeakMap();
    this.confirmedRecords = new WeakMap();
    this.activeTab = 'enzymes';
    this.featureSearch = '';
    this.featureTypeFilter = 'all';
    this.enzymeSet = 'unique-cutters';
    this.enzymePreset = 'unique-cutters';
    this.enzymeCutFilter = '1';
    this.enzymeSearch = '';
    this.customEnzymeNames = new Set();
    this._chooseDraftSelection = new Set();
    this.enzymePrefs = { ...PlasmidView.DEFAULT_ENZYME_PREFS };
    this._userSelectedEnzymeSet = false;
    this._userModifiedDisplaySettings = false;
    this._needsViewRender = false;
    this.digestEnzymeNames = new Set();
    this._enzymeCacheKey = null;
    this._enzymeCountsCacheKey = null;
    this._enzymeMenuCounts = null;
    this._gcProfileCacheKey = null;
    this._gcProfile = null;
    this._seqStatsCacheKey = null;
    this._seqStats = null;
    this._laneLayout = null;
    this._outerContentR = 0;
    this._dragState = null;
    this._mapPan = null;
    this._rotationFrame = null;
    this._mapRotate = null;
    this._suppressNextClick = false;

    const ids = [
      'plasmidMatches',
      'plasmidLabelCount',
      'plasmidNext',
      'plasmidPrevious',
      'plasmidFocus',
      'plasmidModeBtn',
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
      'plasmidTopologyControl',
      'plasmidCircular',
      'exportPlasmidGenbankBtn',
      'exportPlasmidSvgBtn',
      'exportPlasmidPngBtn',
      'plasmidSettingsBtn',
      'plasmidViewMapActions',
      'plasmidMapZoomInput',
      'plasmidMapRotateInput',
      'plasmidMapZoomIn',
      'plasmidMapZoomOut',
      'plasmidMapRotateCW',
      'plasmidMapRotateCCW',
      'plasmidMapReset',
      'plasmidMapPaletteBtn',
      'plasmidMapExportSvg',
      'plasmidMapLayout',
      'plasmidResetDisplaySettings',
      'plasmidStatistics',
      'plasmidRecordStat',
      'plasmidWeightStat',
      'plasmidFeaturesStat',
      'plasmidUniqueSitesStat',
      'plasmidMapControls',
      'plasmidColorMode',
      'plasmidSelectionStyle',
      'plasmidInsertionStyle',
      'plasmidRotateCCW',
      'plasmidRotateReset',
      'plasmidRotateCW',
      'plasmidZoomOut',
      'plasmidZoomReset',
      'plasmidZoomIn',
      'plasmidMap',
      'plasmidMapStage',
      'plasmidMapGC',
      'plasmidBackbone',
      'plasmidBackboneHit',
      'plasmidMapScale',
      'plasmidMapName',
      'plasmidMapLength',
      'plasmidMapStats',
      'plasmidMapUnsavedDiff',
      'plasmidMapActions',
      'plasmidSelectionOverlay',
      'plasmidSelectionHalo',
      'plasmidSelectionArc',
      'plasmidSelectionBounds',
      'plasmidInsertionCursor',
      'plasmidBackboneCursor',
      'plasmidDigestArc',
      'plasmidMapTrackGuides',
      'plasmidMapConnectors',
      'plasmidMapFeatures',
      'plasmidMapInlineLabels',
      'plasmidMapPrimers',
      'plasmidMapEnzymes',
      'plasmidMapNames',
      'plasmidMapLabels',
      'plasmidFeatureLayout',
      'plasmidLabelStyle',
      'plasmidEnzymeLabelLayout',
      'plasmidEnzymeLabelRadiusGroup',
      'plasmidEnzymeLabelRadius',
      'plasmidEnzymeLabelRadiusValue',
      'plasmidTrackOrderList',
      'plasmidTooltip',
      'plasmidHoverCoord',
      'plasmidMapLegend',
      'plasmidMapLegendControls',
      'plasmidLegendEdits',
      'plasmidProductPreview',
      'plasmidLegendGC',
      'plasmidLegendGCSkew',
      'plasmidLegendPrimers',
      'plasmidLegendEnzymes',
      'plasmidEnzymeFilterButton',
      'plasmidEnzymeFilterPopover',
      'plasmidEnzymeMenuList',
      'plasmidChooseEnzymesDialog',
      'plasmidChooseEnzymeSearch',
      'plasmidChooseEnzymeScope',
      'plasmidChooseEnzymeSummary',
      'plasmidChooseSelectUnique',
      'plasmidChooseSelectVisible',
      'plasmidChooseClearAll',
      'plasmidChooseEnzymeList',
      'plasmidChooseApplyBtn',
      'plasmidNoncuttersDialog',
      'plasmidNoncuttersSearch',
      'plasmidNoncuttersScope',
      'plasmidNoncuttersSummary',
      'plasmidNoncuttersCopyBtn',
      'plasmidNoncuttersList',
      'plasmidEnzymePrefsDialog',
      'plasmidPrefDefaultSet',
      'plasmidPrefMaxMapEnzymes',
      'plasmidPrefMinSiteLength',
      'plasmidPrefHideDegenerate',
      'plasmidPrefShowEnzymeLabels',
      'plasmidPrefSuppliersList',
      'plasmidPrefOpenSettingsBtn',
      'plasmidPrefSaveBtn',
      'plasmidMapFooter',
      'plasmidMapHint',
      ...Object.values(PlasmidView.DISPLAY_TOGGLES).map(([id]) => id),
      'plasmidTabCountEnzymes',
      'plasmidTabCountDigest',
      'plasmidTabCountPrimers',
      'plasmidPanelEnzymes',
      'plasmidPanelDigest',
      'plasmidPanelPrimers',
      'plasmidFeatureSearch',
      'plasmidTypeFilters',
      'plasmidFeature',
      'plasmidEnzymePreset',
      'plasmidEnzymeMaxCuts',
      'plasmidEnzymeSearch',
      'plasmidEnzymeStatus',
      'plasmidClearDigestBtn',
      'plasmidRunDigestBtn',
      'plasmidEnzymeList',
      'plasmidDigestEnzymes',
      'plasmidDigestSummary',
      'plasmidDigestGel',
      'plasmidDigestFragments',
      'plasmidPrimerStatus',
      'plasmidAddPrimer',
      'plasmidPrimerList',
    ];
    this.elements = Object.fromEntries(ids.map(id => [id, root.getElementById(id)]));
    const Figure = typeof PlasmidFigure !== 'undefined' ? PlasmidFigure : require('./PlasmidFigure');
    this.figure = new Figure(this);
    this.applyDisplaySettings({});
    this._bindEvents();
    const config = browser.configManager;
    config?.waitForInit().then(() => {
      this.figure.load(config.get('plasmidFigures', {}));
      if (!this._userModifiedDisplaySettings) {
        this.applyDisplaySettings(config.get('plasmidDisplay', {}));
      }
      this.applyEnzymePreferences(config.get('plasmidEnzymePrefs', {}), {
        applyDefaultSet: !this._userSelectedEnzymeSet,
      });
      const viewManager = this.browser.viewManager;
      if (viewManager?.views?.size === 1 && !this._userModifiedDisplaySettings) {
        const activeState = viewManager.getCurrentViewState?.();
        if (activeState) this.saveViewState(activeState);
      }
    });
  }

  applyDisplaySettings(settings = {}, { save = false, skipRender = false } = {}) {
    const el = this.elements;
    const display = {};
    for (const [key, [id, fallback]] of Object.entries(PlasmidView.DISPLAY_TOGGLES)) {
      display[key] = typeof settings?.[key] === 'boolean' ? settings[key] : fallback;
      this[key] = display[key];
      if (el[id]) el[id].checked = display[key];
    }
    display.colorMode = settings?.colorMode === 'strand' ? 'strand' : 'type';
    this.colorMode = display.colorMode;
    display.selectionStyle = settings?.selectionStyle === 'minimal' ? 'minimal' : 'solid';
    this.selectionStyle = display.selectionStyle;
    if (el.plasmidSelectionStyle) el.plasmidSelectionStyle.value = this.selectionStyle;
    el.plasmidSelectionOverlay?.setAttribute('data-selection-style', this.selectionStyle);
    display.labelStyle = ['track', 'callout'].includes(settings?.labelStyle) ? settings.labelStyle : 'inline';
    this.labelStyle = display.labelStyle;
    display.enzymeLabelLayout = this.engine.normalizeEnzymeLabelLayout(settings?.enzymeLabelLayout);
    if (el.plasmidEnzymeLabelLayout) el.plasmidEnzymeLabelLayout.value = display.enzymeLabelLayout;
    display.enzymeLabelRadiusOffset = this.engine.normalizeEnzymeLabelRadiusOffset(settings?.enzymeLabelRadiusOffset);
    if (el.plasmidEnzymeLabelRadius) el.plasmidEnzymeLabelRadius.value = String(display.enzymeLabelRadiusOffset);
    if (el.plasmidEnzymeLabelRadiusValue) {
      el.plasmidEnzymeLabelRadiusValue.textContent =
        display.enzymeLabelRadiusOffset > 0
          ? `+${display.enzymeLabelRadiusOffset} px`
          : `${display.enzymeLabelRadiusOffset} px`;
    }
    if (el.plasmidEnzymeLabelRadiusGroup) {
      el.plasmidEnzymeLabelRadiusGroup.hidden = display.enzymeLabelLayout !== 'radial';
    }
    display.featureLayout = this.engine.normalizeFeatureLayout(settings?.featureLayout);
    this.featureLayout = display.featureLayout;
    display.trackOrder = PlasmidView.normalizeTrackOrder(settings?.trackOrder);
    if (el.plasmidFeatureLayout) el.plasmidFeatureLayout.value = this.featureLayout;
    if (el.plasmidMapLayout) el.plasmidMapLayout.value = this.featureLayout;
    if (el.plasmidLabelStyle) el.plasmidLabelStyle.value = this.labelStyle;
    if (el.plasmidColorMode) el.plasmidColorMode.value = this.colorMode;
    display.insertionStyle = settings?.insertionStyle === 'pill' ? 'pill' : 'loop';
    this.insertionStyle = display.insertionStyle;
    if (el.plasmidInsertionStyle) el.plasmidInsertionStyle.value = this.insertionStyle;
    if (el.plasmidMapLegendControls) el.plasmidMapLegendControls.hidden = !this.showLegend;
    if (!this.showLegend) el.plasmidEnzymeFilterPopover?.hidePopover?.();
    el.plasmidLegendGC?.setAttribute('aria-pressed', String(this.showGC));
    el.plasmidLegendGCSkew?.setAttribute('aria-pressed', String(this.showGCSkew));
    el.plasmidLegendEdits?.setAttribute('aria-pressed', String(this.showEdits));
    el.plasmidLegendPrimers?.setAttribute('aria-pressed', String(this.showPrimers));
    el.plasmidLegendEnzymes?.setAttribute('aria-pressed', String(this.showEnzymes));
    if (el.plasmidMapHint) el.plasmidMapHint.hidden = !this.showHints;
    if (el.plasmidMapFooter) el.plasmidMapFooter.hidden = !this.showLegend && !this.showHints;
    this.displaySettings = display;
    this.renderTrackOrderControls();
    this.figure.sync();

    if (!skipRender && this.active && this.circular) {
      this.renderMapLayers();
      this.renderLegend();
      this.updateSelectionOverlay();
    }
    if (save) {
      this._userModifiedDisplaySettings = true;
      const activeState = this.browser.viewManager?.getCurrentViewState?.();
      if (activeState) this.saveViewState(activeState);
      const config = this.browser.configManager;
      if (this.browser.isSettingsDocument) config.setAndSaveImmediate('plasmidDisplay', display);
      else config?.set('plasmidDisplay', display);
    }
  }

  _t(text, values) {
    if (typeof window !== 'undefined' && window.i18nManager?.copy) {
      return window.i18nManager.copy(text, values);
    }
    if (!values) return text;
    return text.replace(/\{\{(\w+)\}\}/g, (_, k) => (values[k] !== undefined ? String(values[k]) : ''));
  }

  _bindEvents() {
    const el = this.elements;
    const browser = this.browser;

    el.plasmidModeBtn?.addEventListener('click', () => this.toggle());
    el.plasmidSettingsBtn?.addEventListener('click', () => window.settingsCenter?.open('plasmid.layers'));

    el.plasmidCircular?.addEventListener('change', () => this.setFastaTopology());

    el.plasmidFeature?.addEventListener('change', () => {
      const feature = this.features[el.plasmidFeature.value];
      this.focusFeature(feature);
    });

    el.plasmidAddPrimer?.addEventListener('click', () => browser.showAddFeatureModal('primer'));

    for (const [key, [id]] of Object.entries(PlasmidView.DISPLAY_TOGGLES)) {
      el[id]?.addEventListener('change', event => {
        this.applyDisplaySettings({ ...this.displaySettings, [key]: event.target.checked }, { save: true });
      });
    }
    el.plasmidColorMode?.addEventListener('change', event => {
      this.applyDisplaySettings({ ...this.displaySettings, colorMode: event.target.value }, { save: true });
    });
    el.plasmidSelectionStyle?.addEventListener('change', event => {
      this.applyDisplaySettings({ ...this.displaySettings, selectionStyle: event.target.value }, { save: true });
    });
    el.plasmidInsertionStyle?.addEventListener('change', event => {
      this.applyDisplaySettings({ ...this.displaySettings, insertionStyle: event.target.value }, { save: true });
    });
    el.plasmidLabelStyle?.addEventListener('change', event => {
      this.applyDisplaySettings({ ...this.displaySettings, labelStyle: event.target.value }, { save: true });
    });
    el.plasmidEnzymeLabelLayout?.addEventListener('change', event => {
      this.applyDisplaySettings({ ...this.displaySettings, enzymeLabelLayout: event.target.value }, { save: true });
    });
    el.plasmidEnzymeLabelRadius?.addEventListener('input', event => {
      this.applyDisplaySettings(
        { ...this.displaySettings, enzymeLabelRadiusOffset: Number(event.target.value) },
        { save: false }
      );
    });
    el.plasmidEnzymeLabelRadius?.addEventListener('change', event => {
      this.applyDisplaySettings(
        { ...this.displaySettings, enzymeLabelRadiusOffset: Number(event.target.value) },
        { save: true }
      );
    });
    for (const select of [el.plasmidFeatureLayout, el.plasmidMapLayout]) {
      select?.addEventListener('change', event => {
        this.applyDisplaySettings({ ...this.displaySettings, featureLayout: event.target.value }, { save: true });
      });
    }
    el.plasmidTrackOrderList?.addEventListener('click', event => {
      const button = event.target.closest?.('button[data-track-move]');
      if (!button || button.disabled) return;
      const { track, trackMove } = button.dataset;
      this.moveTrack(track, Number(trackMove));
      const row = el.plasmidTrackOrderList.querySelector(`li[data-track="${track}"]`);
      (
        row?.querySelector(`button[data-track-move="${trackMove}"]:enabled`) || row?.querySelector('button:enabled')
      )?.focus();
    });
    el.plasmidResetDisplaySettings?.addEventListener('click', () => this.applyDisplaySettings({}, { save: true }));

    for (const button of [el.plasmidRotateCCW, el.plasmidMapRotateCCW]) {
      button?.addEventListener('click', () => this.setRotation(this.rotationDeg - 45));
    }
    for (const button of [el.plasmidRotateCW, el.plasmidMapRotateCW]) {
      button?.addEventListener('click', () => this.setRotation(this.rotationDeg + 45));
    }
    el.plasmidRotateReset?.addEventListener('click', () => this.setRotation(0));
    this._bindMapInput(
      el.plasmidMapRotateInput,
      '°',
      () => Math.round(this.rotationDeg) % 360,
      value => this.setRotation(value)
    );

    for (const button of [el.plasmidZoomOut, el.plasmidMapZoomOut]) {
      button?.addEventListener('click', () => this.setZoom(this.zoom - 0.25));
    }
    for (const button of [el.plasmidZoomIn, el.plasmidMapZoomIn]) {
      button?.addEventListener('click', () => this.setZoom(this.zoom + 0.25));
    }
    el.plasmidZoomReset?.addEventListener('click', () => this.resetZoomAndPan());
    this._bindMapInput(
      el.plasmidMapZoomInput,
      '%',
      () => Math.round(this.zoom * 100),
      value => this.setZoom(value / 100)
    );
    el.plasmidMapReset?.addEventListener('click', () => {
      this.resetZoomAndPan();
      if (this.rotationDeg !== 0) this.setRotation(0);
    });
    el.plasmidMapPaletteBtn?.addEventListener('click', () => {
      this.browser.chatManager?.pluginManager?.trackPresets?.open?.();
    });
    el.plasmidMapExportSvg?.addEventListener('click', () => void this.exportSvg());

    el.plasmidMap?.addEventListener('keydown', event => this._handleMapKey(event));
    const mapSurface = el.plasmidMap?.closest('.plasmid-map-stage');
    mapSurface?.addEventListener(
      'wheel',
      event => {
        if (!event.deltaY || !this.active || !this.circular) return;
        event.preventDefault();
        if (this._dragState || this._mapRotate || this._mapPan) return;
        const anchor = this._clientToViewBoxPoint(event.clientX, event.clientY);
        // Scale fine trackpad input and cap a wheel notch at ten percentage points.
        const unit =
          event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 32 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 100 : 1;
        const step = Math.min(0.1, Math.max(0.01, (Math.abs(event.deltaY) * unit) / 1000));
        this.setZoom(this.zoom - Math.sign(event.deltaY) * step, anchor);
      },
      { passive: false }
    );
    mapSurface?.addEventListener('pointerdown', event => this._startMapPan(event));
    mapSurface?.addEventListener('pointermove', event => this._moveMapPan(event));
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      mapSurface?.addEventListener(type, event => {
        if (this._mapPan?.pointerId === event.pointerId) {
          this._mapPan = null;
          mapSurface.classList.remove('is-panning');
        }
        if (this._mapRotate?.pointerId === event.pointerId) {
          const moved = this._mapRotate.moved;
          this._flushRotation();
          this._mapRotate = null;
          mapSurface.classList.remove('is-rotating');
          if (this.elements.plasmidHoverCoord) this.elements.plasmidHoverCoord.hidden = true;
          if (moved) {
            this._suppressNextClick = true;
            queueMicrotask(() => {
              this._suppressNextClick = false;
            });
          }
        }
      });
    }

    const toggleType = event => {
      const button = event.target.closest('[data-plasmid-feature-type]');
      if (!button) return;
      const type = button.dataset.plasmidFeatureType;
      this.setFeatureVisibility(this.hiddenFeatureTypes.has(type), type);
    };
    el.plasmidMapLegend?.addEventListener('click', toggleType);
    el.plasmidFeatureControls?.addEventListener('click', toggleType);
    el.plasmidLegendGC?.addEventListener('click', () => {
      this.applyDisplaySettings({ ...this.displaySettings, showGC: !this.showGC }, { save: true });
    });
    el.plasmidLegendGCSkew?.addEventListener('click', () => {
      this.applyDisplaySettings({ ...this.displaySettings, showGCSkew: !this.showGCSkew }, { save: true });
    });
    el.plasmidLegendEdits?.addEventListener('click', () => {
      this.applyDisplaySettings({ ...this.displaySettings, showEdits: !this.showEdits }, { save: true });
    });
    el.plasmidLegendPrimers?.addEventListener('click', () => {
      this.applyDisplaySettings({ ...this.displaySettings, showPrimers: !this.showPrimers }, { save: true });
    });
    el.plasmidLegendEnzymes?.addEventListener('click', () => {
      el.plasmidEnzymeFilterPopover?.hidePopover?.();
      this.applyDisplaySettings({ ...this.displaySettings, showEnzymes: !this.showEnzymes }, { save: true });
    });
    this.bindEnzymeCutMenu();

    // Inspector tabs
    el.plasmidAnalysisSection?.querySelectorAll('[data-plasmid-tab]').forEach(tabBtn => {
      tabBtn.addEventListener('click', () => this.setActiveTab(tabBtn.dataset.plasmidTab));
    });

    // Feature filtering
    el.plasmidFeatureSearch?.addEventListener('input', () => {
      this.featureSearch = el.plasmidFeatureSearch.value.trim().toLowerCase();
      this.renderFeatureList();
      this.renderMapLayers();
    });
    el.plasmidFeatureSearch?.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      this.stepMatch(event.shiftKey ? -1 : 1);
    });
    el.plasmidNext?.addEventListener('click', () => this.stepMatch(1));
    el.plasmidPrevious?.addEventListener('click', () => this.stepMatch(-1));
    el.plasmidFocus?.addEventListener('click', () => this.focusFeature(this.getFeatureEntry(this.selectedFeature)));

    // Enzyme filtering & digest triggers
    el.plasmidEnzymePreset?.addEventListener('change', () => {
      const value = el.plasmidEnzymePreset.value;
      const menuItem = PlasmidView.ENZYME_MENU_ITEMS.find(item => item.id === value);
      if (menuItem) {
        this.setEnzymeSet(value, { reveal: false });
        return;
      }
      this._userSelectedEnzymeSet = true;
      this.enzymePreset = value;
      this.enzymeSet = value === 'custom' ? 'custom' : null;
      const filter = {
        unique: '1',
        common: 'up-to-3',
        typeIIs: 'up-to-3',
        blunt: 'up-to-2',
        all: 'up-to-2',
        custom: '0',
      };
      this.setEnzymeCutFilter(filter[this.enzymePreset] || 'up-to-3');
    });

    el.plasmidEnzymeMaxCuts?.addEventListener('change', () => {
      this.setEnzymeCutFilter(el.plasmidEnzymeMaxCuts.value);
    });

    el.plasmidEnzymeSearch?.addEventListener('input', () => {
      this.enzymeSearch = el.plasmidEnzymeSearch.value.trim();
      this._enzymeCacheKey = null;
      this.updateEnzymes();
      this.renderMapLayers();
    });

    el.plasmidRunDigestBtn?.addEventListener('click', () => {
      this.updateDigest();
      this.setActiveTab('digest');
    });

    el.plasmidClearDigestBtn?.addEventListener('click', () => {
      this.digestEnzymeNames.clear();
      this.highlightedFragmentIndex = -1;
      this.updateDigest();
      this._syncEnzymeSelectionUI();
      this.renderMapLayers();
    });

    // Map click delegation (features, enzymes, primers, callout labels)
    el.plasmidMap?.addEventListener('click', event => {
      if (this._suppressNextClick) {
        this._suppressNextClick = false;
        return;
      }
      const featureEl = event.target.closest('[data-feature]');
      if (featureEl) {
        const entry = this.features[Number(featureEl.dataset.feature)];
        if (!entry) return;
        const segIdx = Number(event.target.closest('[data-segment]')?.dataset.segment || 0);
        this.selectFeature(entry, entry.segments[segIdx] || entry.segments[0]);
        return;
      }

      const enzymeEl = event.target.closest('[data-enzyme]');
      if (enzymeEl) {
        const name = enzymeEl.dataset.enzyme;
        const siteIdx = Number(enzymeEl.dataset.siteIndex || 0);
        this.selectEnzymeSite(name, siteIdx);
        return;
      }

      const primerEl = event.target.closest('[data-primer]');
      if (primerEl) {
        const primer = this.primers[Number(primerEl.dataset.primer)];
        if (primer) this.selectPrimer(primer);
        return;
      }

      const actionEl = event.target.closest('[data-queued-action]');
      if (actionEl) {
        this.browser.actionManager?.showActionList?.();
      }
    });

    // Hover tooltips on SVG interactive elements
    el.plasmidMap?.addEventListener('pointermove', event => this._handleMapPointerMove(event));
    el.plasmidMap?.addEventListener('pointerleave', () => this._hideTooltip());

    // Backbone click-to-jump and drag-to-select
    const backbone = el.plasmidBackboneHit;
    backbone?.addEventListener('pointerdown', event => this._handleBackbonePointerDown(event));
    backbone?.addEventListener('pointermove', event => this._moveBackboneSelection(event));
    backbone?.addEventListener('pointerup', event => this._finishBackboneSelection(event));
    for (const type of ['pointercancel', 'lostpointercapture']) {
      backbone?.addEventListener(type, event => this._finishBackboneSelection(event, { cancel: true }));
    }
  }

  static firstQualifier(value) {
    return Array.isArray(value) ? value[0] : value;
  }

  static featureLabel(feature) {
    return PlasmidView.geneShapes.label(feature);
  }

  static locationSegments(feature, length, exporter) {
    const location = feature.genbankLocation || feature.location;
    let segments = feature.genbankLocalSegments || feature.segments;
    if (typeof location === 'string' && exporter) {
      segments = exporter.getLocalDisplaySegments(location, { includeStrand: true });
    }
    if (!segments) {
      const { start, end } = feature;
      segments =
        start > end
          ? [
              { start, end: length },
              { start: 1, end },
            ]
          : [{ start, end }];
    }
    return segments
      .map(({ start, end, strand = feature.strand }) => ({ start: Number(start), end: Number(end), strand }))
      .filter(
        ({ start, end }) =>
          Number.isInteger(start) && Number.isInteger(end) && start >= 1 && end >= start && end <= length
      );
  }

  // Start is zero-based, span is in bases, and position 1 sits at twelve o'clock.
  static arcPath(start, span, length, radius, cx = PlasmidView.CENTER_X, cy = PlasmidView.CENTER_Y, rotationDeg = 0) {
    return PlasmidView.getEngine().arcPath(start, span, length, radius, cx, cy, rotationDeg);
  }

  _bindMapInput(input, unit, read, apply) {
    if (!input) return;
    let original;
    input.addEventListener('focus', () => {
      original = String(read());
      input.value = original;
      input.select();
    });
    input.addEventListener('keydown', event => {
      if (event.isComposing || !['Enter', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') input.value = original;
      input.blur();
    });
    input.addEventListener('blur', () => {
      const text = input.value.trim();
      const digits = text.endsWith(unit) ? text.slice(0, -1).trim() : text;
      const value = Number(digits);
      if (digits !== original && /^[+-]?\d+$/.test(digits) && Number.isSafeInteger(value)) apply(value);
      input.value = `${read()}${unit}`;
    });
  }

  _handleMapKey(event) {
    if (!this.active || !this.circular || this._mapRotate || this._mapPan || this._dragState) return;
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    if (event.key === 'Escape') {
      const hasSelection = Boolean(
        this.browser.currentSequenceSelection ||
        this.browser.sequenceSelection?.active ||
        (this.browser.sequenceUtils?.getCursorPosition?.() ?? -1) >= 0
      );
      if (!hasSelection) return;
      event.preventDefault();
      event.stopPropagation();
      this.browser.clearSequenceSelection?.();
      this.browser.sequenceUtils?.clearCursor?.();
      this.updateSelectionOverlay();
      return;
    }
    const el = this.elements;
    const buttons = {
      '+': el.plasmidMapZoomIn,
      '=': el.plasmidMapZoomIn,
      '-': el.plasmidMapZoomOut,
      '[': el.plasmidMapRotateCCW,
      ']': el.plasmidMapRotateCW,
      Home: el.plasmidMapReset,
    };
    const offsets = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] };
    if (!Object.hasOwn(buttons, event.key) && !Object.hasOwn(offsets, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    this._hideTooltip();
    if (buttons[event.key]) {
      buttons[event.key].click();
    } else {
      const [dx, dy] = offsets[event.key];
      this.pan.x += dx;
      this.pan.y += dy;
      this._updateMapTransform();
    }
  }

  setRotation(deg) {
    const rotation = ((deg % 360) + 360) % 360;
    if (rotation === this.rotationDeg) return;
    this.rotationDeg = rotation;
    const el = this.elements;
    const label = `${Math.round(rotation) % 360}°`;
    if (el.plasmidRotateReset) el.plasmidRotateReset.textContent = label;
    if (el.plasmidMapRotateInput && document.activeElement !== el.plasmidMapRotateInput) {
      el.plasmidMapRotateInput.value = label;
    }
    // Keep the readouts live, but lay out SVG labels at most once per drag frame.
    if (this._mapRotate && typeof requestAnimationFrame === 'function') {
      this._rotationFrame ??= requestAnimationFrame(() => {
        this._rotationFrame = null;
        this._renderRotation();
      });
    } else {
      this._renderRotation();
    }
  }

  _flushRotation() {
    if (this._rotationFrame === null) return;
    cancelAnimationFrame(this._rotationFrame);
    this._rotationFrame = null;
    this._renderRotation();
  }

  _renderRotation() {
    this.renderMapLayers();
    this.updateSelectionOverlay();
  }

  setZoom(nextZoom, anchor = null) {
    const { MIN_ZOOM, MAX_ZOOM } = PlasmidView;
    const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(nextZoom * 100) / 100));
    if (anchor && zoom !== this.zoom) {
      const ratio = 1 - zoom / this.zoom;
      this.pan.x += (anchor.x - PlasmidView.CENTER_X - this.pan.x) * ratio;
      this.pan.y += (anchor.y - PlasmidView.CENTER_Y - this.pan.y) * ratio;
    }
    const densityChanged =
      this.labelLimit(zoom) !== this.labelLimit(this.zoom) || this._nameScale(zoom) !== this._nameScale(this.zoom);
    this.zoom = zoom;
    if (densityChanged && this.active && this.circular) this.renderMapLayers();
    const el = this.elements;
    if (el.plasmidZoomReset) el.plasmidZoomReset.textContent = `${Math.round(zoom * 100)}%`;
    if (el.plasmidMapZoomInput && document.activeElement !== el.plasmidMapZoomInput) {
      el.plasmidMapZoomInput.value = `${Math.round(zoom * 100)}%`;
    }
    for (const button of [el.plasmidZoomIn, el.plasmidMapZoomIn]) {
      if (button) button.disabled = zoom === MAX_ZOOM;
    }
    for (const button of [el.plasmidZoomOut, el.plasmidMapZoomOut]) {
      if (button) button.disabled = zoom === MIN_ZOOM;
    }
    this._updateMapTransform();
  }

  labelLimit(zoom) {
    const capacity = Math.floor(428 / (Number(this.figure.options.Font) + 3)) + 1;
    return Math.min(capacity, Math.floor(18 * Math.max(1, zoom)));
  }

  // Names on the ring shrink slightly as the map is magnified so more of them fit.
  _nameScale(zoom) {
    return zoom >= 1.75 ? 0.72 : zoom >= 1.25 ? 0.85 : 1;
  }

  moveTrack(key, delta) {
    const order = PlasmidView.normalizeTrackOrder(this.displaySettings?.trackOrder);
    const from = order.indexOf(key);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= order.length) return;
    [order[from], order[to]] = [order[to], order[from]];
    this.applyDisplaySettings({ ...this.displaySettings, trackOrder: order }, { save: true });
  }

  renderTrackOrderControls() {
    const list = this.elements.plasmidTrackOrderList;
    if (!list) return;
    const order = PlasmidView.normalizeTrackOrder(this.displaySettings?.trackOrder);
    list.replaceChildren(
      ...order.map((key, index) => {
        const item = this.root.createElement('li');
        item.className = 'plasmid-track-order-item';
        item.dataset.track = key;
        const name = this.root.createElement('span');
        name.textContent = this._t(PlasmidView.TRACK_LABELS[key]);
        const make = (delta, icon, hint, disabled) => {
          const button = this.root.createElement('button');
          button.type = 'button';
          button.className = 'btn btn-sm';
          button.dataset.track = key;
          button.dataset.trackMove = String(delta);
          button.disabled = disabled;
          const label = this._t(hint, { track: this._t(PlasmidView.TRACK_LABELS[key]) });
          button.title = label;
          button.setAttribute('aria-label', label);
          button.innerHTML = `<i class="fas ${icon}" aria-hidden="true"></i>`;
          return button;
        };
        item.append(
          name,
          make(-1, 'fa-arrow-up', 'Move {{track}} closer to the backbone', index === 0),
          make(1, 'fa-arrow-down', 'Move {{track}} away from the backbone', index === order.length - 1)
        );
        return item;
      })
    );
  }

  resetZoomAndPan() {
    this.pan = { x: 0, y: 0 };
    this.setZoom(1);
  }

  _updateMapTransform() {
    const stage = this.elements.plasmidMapStage;
    const { x, y } = this.pan;
    const { CENTER_X: cx, CENTER_Y: cy } = PlasmidView;
    if (this.zoom === 1 && x === 0 && y === 0) {
      stage?.removeAttribute('transform');
    } else {
      stage?.setAttribute('transform', `translate(${cx + x},${cy + y}) scale(${this.zoom}) translate(${-cx},${-cy})`);
    }
  }

  getSequenceViewRange(chromosome) {
    if (!this.active || this.chromosome !== chromosome) return null;
    return { start: 0, end: this.sequenceLength };
  }

  setOpen(open, { revealControls = false, interactive = false } = {}) {
    const next = Boolean(open) && this.available;
    const wasActive = this.active;
    if (open && !this.available) {
      this.browser.showNotification(this._t('Load a circular GenBank record or a FASTA record first.'), 'info');
    }
    const viewState = this.browser.viewManager?.getCurrentViewState();
    if (!next) this.confirmedRecords.delete(viewState || this);
    if (viewState) viewState.plasmidViewOpen = next;
    else this.open = next;
    this.refresh(false, interactive);
    if (this.active !== wasActive) this.browser.refreshCurrentView?.();
    if (this.active && revealControls) this.browser.uiManager?.showPanel('plasmidDisplaySection');
    return this.active;
  }

  toggle() {
    return this.setOpen(!this.elements.plasmidView || this.elements.plasmidView.hidden, {
      revealControls: true,
      interactive: true,
    });
  }

  // A record opened as a plasmid goes straight to the map. FASTA declares no
  // topology, so that record is circular; a GenBank record keeps its own.
  openLoadedPlasmid() {
    const browser = this.browser;
    const chromosome = browser.currentChromosome;
    if (chromosome && !browser.genbankRecords?.has(chromosome)) {
      browser.sourceFeatures ||= {};
      browser.sourceFeatures[chromosome] ||= {};
      browser.sourceFeatures[chromosome].topology = 'circular';
    }
    this.refresh();
    return this.setOpen(true, { revealControls: true });
  }

  showAnalysis(tabName = 'enzymes') {
    if (!this.available) {
      this.browser.showNotification(this._t('Plasmid analysis requires a circular sequence record.'), 'info');
      return false;
    }
    if (!this.setOpen(true, { revealControls: true })) return false;
    if (!this.circular) {
      this.browser.showNotification(this._t('Mark this FASTA record as circular in Display → Plasmid Map.'), 'info');
      return false;
    }
    this.setActiveTab(tabName);
    this.browser.uiManager?.showPanel('plasmidAnalysisSection');
    return true;
  }

  setActiveTab(tabName) {
    const valid = ['enzymes', 'digest', 'primers'];
    if (!valid.includes(tabName)) return;
    this.activeTab = tabName;
    const el = this.elements;
    el.plasmidAnalysisSection?.querySelectorAll('[data-plasmid-tab]').forEach(btn => {
      const active = btn.dataset.plasmidTab === tabName;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    if (el.plasmidPanelEnzymes) el.plasmidPanelEnzymes.hidden = tabName !== 'enzymes';
    if (el.plasmidPanelDigest) el.plasmidPanelDigest.hidden = tabName !== 'digest';
    if (el.plasmidPanelPrimers) el.plasmidPanelPrimers.hidden = tabName !== 'primers';

    if (tabName === 'digest') this.updateDigest();
  }

  refresh(force = false, interactive = false) {
    this.needsLargeRecordApproval = false;
    const browser = this.browser;
    const el = this.elements;
    const chromosome = browser.currentChromosome;
    const sequences = browser.currentSequence;
    const seq = sequences?.[chromosome] || '';
    const length = seq.length || 0;
    const viewState = browser.viewManager?.getCurrentViewState();
    const isGenBank = browser.genbankRecords?.has(chromosome);
    const circular = browser.sourceFeatures?.[chromosome]?.topology === 'circular';
    const available = length > 0 && (circular || !isGenBank);
    let open = available && (viewState?.plasmidViewOpen ?? this.open ?? false);
    if (open && length > PlasmidView.LARGE_SEQUENCE_LENGTH) {
      const key = viewState || this;
      const confirmed = this.confirmedRecords.get(key);
      if (confirmed?.sequences !== sequences || confirmed.chromosome !== chromosome || confirmed.length !== length) {
        this.needsLargeRecordApproval = !interactive;
        open =
          interactive &&
          window.confirm(
            this._t('Open the full sequence for "{{name}}" ({{length}} bp)? Large records can take longer to load.', {
              name: chromosome,
              length: length.toLocaleString(),
            })
          );
        if (open) this.confirmedRecords.set(key, { sequences, chromosome, length });
        else if (viewState) viewState.plasmidViewOpen = false;
        else this.open = false;
      }
    }
    this.available = available;
    this.circular = circular;
    this.active = open;

    el.genomeViewerSection?.classList.toggle('is-plasmid-mode', open);
    if (el.genomeViewer) el.genomeViewer.hidden = open;
    // Mode availability is independent of the user's close/collapse preferences.
    if (el.tracksSection) el.tracksSection.hidden = open;
    if (el.plasmidDisplaySection) el.plasmidDisplaySection.hidden = !open;
    if (el.trackFeatureControls) el.trackFeatureControls.hidden = open;
    if (el.plasmidFeatureControls) el.plasmidFeatureControls.hidden = !open;
    if (el.featuresSection) el.featuresSection.hidden = open && (!circular || !this.features.length);
    if (el.plasmidView) el.plasmidView.hidden = !open;
    if (el.plasmidModeBtn) {
      const button = el.plasmidModeBtn;
      const hint = open ? 'Switch to Genome View' : 'Switch to Plasmid View';
      if (button.getAttribute('aria-pressed') !== String(open)) {
        if (window.i18nManager) window.i18nManager.bindMessage(button, hint, {}, 'data-tooltip');
        else button.dataset.tooltip = hint;
      }
      button.setAttribute('aria-pressed', String(open));
      el.plasmidModeBtn.disabled = !available;
    }
    if (el.plasmidMapControls) el.plasmidMapControls.hidden = !open;
    if (el.plasmidAnalysisSection) el.plasmidAnalysisSection.hidden = !(open && circular);
    for (const exportButton of [el.exportPlasmidGenbankBtn, el.exportPlasmidSvgBtn, el.exportPlasmidPngBtn]) {
      if (exportButton) exportButton.disabled = !(open && circular);
    }
    if (el.plasmidStatistics) el.plasmidStatistics.hidden = !(open && circular);
    if (el.plasmidViewMapActions) el.plasmidViewMapActions.hidden = !(open && circular);
    this.syncPaletteButton();
    if (!open) {
      el.plasmidEnzymeFilterPopover?.hidePopover?.();
      this._clearMapGestures();
      return;
    }

    const recordChanged =
      this.chromosome !== chromosome ||
      this.sequences !== sequences ||
      this.sequenceLength !== length;
    const viewChanged = this.viewState !== viewState;
    const needsViewRender = Boolean(this._needsViewRender);
    const contextChanged = recordChanged || viewChanged || needsViewRender;
    if (contextChanged) {
      this.showProductPreview(null);
      this._clearMapGestures();
      if (viewChanged && !needsViewRender && viewState?.plasmidState) {
        this.restoreViewState(viewState);
      }
      if (recordChanged) {
        this.selectedFeature = null;
        this.selectedEnzymeName = null;
        this.highlightedFragmentIndex = -1;
        this.featureTypeFilter = 'all';
        this.featureSearch = '';
        if (el.plasmidFeatureSearch) el.plasmidFeatureSearch.value = '';
        this.figure?.useRecord?.(chromosome, seq);
        this.digestEnzymeNames?.clear?.();
        this._gcProfileCacheKey = null;
        this._seqStatsCacheKey = null;
      }
      const owner = viewState || sequences;
      let filters = this.featureFiltersByView.get(owner);
      if (!filters || filters.sequences !== sequences) {
        filters = { sequences, records: new Map() };
        this.featureFiltersByView.set(owner, filters);
      }
      if (!filters.records.has(chromosome)) {
        const persistedHidden = viewState?.plasmidState?.hiddenFeatureTypesByRecord?.[chromosome];
        filters.records.set(
          chromosome,
          new Set(Array.isArray(persistedHidden) ? persistedHidden : PlasmidView.DEFAULT_HIDDEN_FEATURE_TYPES)
        );
      }
      this.hiddenFeatureTypes = filters.records.get(chromosome);
      this._enzymeCacheKey = null;
      this._enzymeCountsCacheKey = null;
      this._needsViewRender = false;
    }
    this.chromosome = chromosome;
    this.sequences = sequences;
    this.sequenceLength = length;
    this.viewState = viewState;

    if (el.plasmidTopologyControl) el.plasmidTopologyControl.hidden = Boolean(isGenBank);
    if (el.plasmidCircular) el.plasmidCircular.checked = circular;
    if (el.plasmidViewBody) el.plasmidViewBody.hidden = !circular;
    if (!circular) {
      this._clearMapGestures();
      el.plasmidEnzymeFilterPopover?.hidePopover?.();
      return;
    }

    const annotations = browser.currentAnnotations?.[chromosome];
    const primers = this._collectPrimers(chromosome);
    const primerKey = JSON.stringify(primers.map(({ source, ...display }) => display));
    const primersChanged = primerKey !== this._primerKey;
    this._primerKey = primerKey;
    this.primers = primers;
    const annotationsChanged =
      force || contextChanged || annotations !== this.annotations || annotations?.length !== this.annotationCount;
    const operonsChanged = this.loadedOperons !== browser.loadedOperons;
    this.loadedOperons = browser.loadedOperons;
    if (annotationsChanged || operonsChanged) {
      this.operons = browser.detectOperons?.(annotations || [], chromosome) || [];
    }

    if (annotationsChanged || primersChanged || operonsChanged) {
      this.annotations = annotations;
      this.annotationCount = annotations?.length;
      this.buildFeatureModel(chromosome, length);
      if (el.featuresSection) el.featuresSection.hidden = !this.features.length;
      if (!this.features.some(entry => entry.type === this.featureTypeFilter)) this.featureTypeFilter = 'all';
      this.renderFeatureList();
      this.updateEnzymes();
      if (el.plasmidTabCountPrimers) el.plasmidTabCountPrimers.textContent = this.primers.length.toLocaleString();
      this.renderMapLayers();
      this.renderLegend();
      this.renderTypeFilters();
      this.renderPrimerList();
      this.updateDigest();
      this.renderEnzymeCutChoices?.();
      this.selectFeature(
        this.features.find(entry => entry.feature === this.selectedFeature),
        undefined,
        {
          syncBrowser: false,
        }
      );
    }

    this.updateStatistics();
    this.updateSelectionOverlay();
    this.renderQueuedActions();
  }

  _getSequenceStats(chromosome, seq) {
    const key = `${chromosome}:${seq.length}`;
    if (this._seqStatsCacheKey !== key) {
      this._seqStatsCacheKey = key;
      this._seqStats = this.engine.computeSequenceStats(seq);
    }
    return this._seqStats;
  }

  _getGCProfile(chromosome, seq) {
    const key = `${chromosome}:${seq.length}`;
    if (this._gcProfileCacheKey !== key) {
      this._gcProfileCacheKey = key;
      this._gcProfile = this.engine.computeGCProfile(seq, 180);
    }
    return this._gcProfile;
  }

  _collectPrimers(chromosome) {
    const sites = this.browser.primerManager?.getRenderableBindingSites?.(chromosome);
    if (!Array.isArray(sites)) return [];
    const length = this.sequenceLength || 0;
    return sites
      .map(site => ({
        source: site,
        id: site.primerId || site.id || '',
        name: site.name || PlasmidView.featureLabel(site) || this._t('Primer'),
        start: Number(site.start),
        end: Number(site.end),
        strand: site.strand === -1 || site.strand === '-' ? -1 : 1,
        color: /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(site.color) ? site.color : null,
        mismatches: Array.isArray(site.mismatches) ? site.mismatches.length : Number(site.mismatches ?? 0),
        tm: site.tm ?? site.bindingTm ?? null,
      }))
      .filter(
        p => Number.isFinite(p.start) && Number.isFinite(p.end) && p.start >= 1 && p.end <= length && p.end >= p.start
      );
  }

  updateStatistics() {
    const el = this.elements;
    if (el.plasmidRecordStat) el.plasmidRecordStat.textContent = this.chromosome;
    if (el.plasmidWeightStat) {
      const stats = this._getSequenceStats(this.chromosome, this.sequences[this.chromosome]);
      el.plasmidWeightStat.textContent = `${Math.round(stats.mwKda).toLocaleString()} kDa`;
    }
    if (el.plasmidFeaturesStat) el.plasmidFeaturesStat.textContent = this.features.length.toLocaleString();
  }

  setFastaTopology() {
    const browser = this.browser;
    if (browser.currentSequence !== this.sequences || browser.currentChromosome !== this.chromosome) return;
    browser.sourceFeatures ||= {};
    browser.sourceFeatures[this.chromosome] ||= {};
    if (this.elements.plasmidCircular.checked) browser.sourceFeatures[this.chromosome].topology = 'circular';
    else delete browser.sourceFeatures[this.chromosome].topology;
    this.refresh(true);
  }

  buildFeatureModel(chromosome, length) {
    const Exporter = this.browser.exportManager.getGenBankExporter();
    const exporter = new Exporter(this.browser);
    this.features = [];

    for (const feature of this.browser.exportManager.getExportableFeatures(chromosome)) {
      if (feature.type === 'source') continue;
      const segments = PlasmidView.locationSegments(feature, length, exporter);
      if (!segments.length) continue;
      const index = this.features.length;
      const shortName = PlasmidView.featureLabel(feature);
      const label = `${shortName} (${feature.type})`;
      const primaryStrand = segments[0].strand ?? feature.strand;
      const direction = PlasmidView.featureDirection(primaryStrand);
      const totalLength = segments.reduce((sum, s) => sum + (s.end - s.start + 1), 0);
      const wrapsOrigin =
        segments.length > 1 &&
        segments.some((s, i) => s.end === length && segments[(i + 1) % segments.length].start === 1);

      this.features.push({
        index,
        feature,
        segments,
        shortName,
        styleKey: JSON.stringify([label, segments.map(s => [s.start, s.end, s.strand])]),
        label,
        type: feature.type || 'misc_feature',
        direction,
        strand: primaryStrand,
        // Leave room for the promoter elbow and for short directional tips.
        minGlyphWidth: PlasmidView.geneShapes.type(feature) === 'promoter'
          ? 14
          : Math.max(PlasmidView.geneShapes.minWidth(feature), direction === 'unknown' ? 4 : 6),
        totalLength,
        wrapsOrigin,
      });
    }
  }

  static featureDirection(strand) {
    const direction = PlasmidView.geneShapes.strand(strand);
    return direction === -1 ? 'reverse' : direction === 1 ? 'forward' : 'unknown';
  }

  syncPaletteButton() {
    const button = this.elements.plasmidMapPaletteBtn;
    if (!button) return;
    const presets = this.browser.chatManager?.pluginManager?.trackPresets;
    const available = Boolean(presets?.items?.size);
    button.hidden = !available;
    const active = Boolean(available && presets.palette?.());
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }

  refreshPalette() {
    this.syncPaletteButton();
    if (this.active && this.circular) {
      this.renderMapLayers();
      this.renderLegend();
      this.renderFeatureList();
      this.updateSelectionOverlay();
    }
  }

  getFeaturePaint(entry) {
    const shapes = PlasmidView.geneShapes;
    const operonInfo = shapes.operonInfo(this.browser, entry.feature, this.operons);
    const figureInk = this.figure.style(entry).Ink;
    if (figureInk) return shapes.paint(entry.feature, operonInfo, figureInk);
    if (this.colorMode === 'strand') {
      return shapes.paint(
        entry.feature,
        operonInfo,
        this.engine.featureColor(entry.feature, entry.direction, 'strand').fill
      );
    }
    const palette = this.browser.chatManager?.pluginManager?.trackPresets?.palette?.();
    if (palette) return shapes.trackPaint(entry.feature, operonInfo, palette);
    return shapes.paint(entry.feature, operonInfo);
  }

  // Coalesce adjacent same-strand pieces at the origin into one glyph.
  static featureGlyphSpans(entry, length) {
    const spans = entry.segments.map((segment, index) => ({
      ...segment,
      index,
      span: segment.end - segment.start + 1,
    }));
    if (!entry.wrapsOrigin) return spans;
    const before = spans.findIndex(segment => segment.end === length);
    const after = spans.findIndex(segment => segment.start === 1);
    if (before < 0 || after < 0 || before === after) return spans;
    const last = spans[before];
    const first = spans[after];
    if (PlasmidView.featureDirection(last.strand) !== PlasmidView.featureDirection(first.strand)) return spans;

    last.span += first.span;
    last.originIndex = first.index;
    // If the stored list is sorted numerically, follow the feature across
    // the origin before the rest of its segments when placing its arrowhead.
    if (after < before) return [last, ...spans.filter(span => span !== first && span !== last)];
    spans.splice(after, 1);
    return spans;
  }

  createMapFeatureGlyph(entry, segment, lane, map, color, headCap) {
    const shapes = PlasmidView.geneShapes;
    const { length, cx, cy, rot } = map;
    const direction = PlasmidView.featureDirection(segment.strand);
    const feature = { type: entry.type, strand: segment.strand };
    const height = lane.outerR - lane.innerR;
    const width = (segment.span / length) * 2 * Math.PI * lane.midR;
    const glyphWidth = Math.max(width, entry.minGlyphWidth);
    const angle = this.engine.baseToAngle(segment.start - 1, length, rot) - (glyphWidth - width) / (2 * lane.midR);
    const glyph = shapes.glyph(feature, glyphWidth, height, { circular: true, headCap: headCap && segment.span < length });
    // Promoters already rotate with the strand in the shared track geometry.
    const inward = direction === 'reverse' && shapes.type(feature) === 'terminator';
    const projection = { angle, radius: lane.midR, outerR: lane.outerR, inward, cx, cy };

    const group = this.root.createElementNS(PlasmidView.SVG_NS, 'g');
    group.setAttribute('class', `plasmid-feature plasmid-${direction} ${glyph.className}`);
    group.classList.toggle('is-selected', this.selectedFeature === entry.feature);
    group.dataset.feature = String(entry.index);
    if (shapes.type(feature) === 'promoter') group.setAttribute('pointer-events', 'bounding-box');
    group.dataset.segment = String(segment.index);
    group.innerHTML = glyph.parts
      .map(part => {
        const d = this.engine.projectFeaturePath(part.path, projection);
        return shapes.svgPart(part, color, Math.min(0.9, height * 0.09), color.fill, d);
      })
      .join('');
    if (segment.originIndex !== undefined) {
      // Keep each side independently clickable even though the outline is continuous.
      for (const index of [segment.index, segment.originIndex]) {
        const piece = entry.segments[index];
        const hit = this.root.createElementNS(PlasmidView.SVG_NS, 'path');
        hit.setAttribute(
          'd',
          this.engine.directionalArcPath({
            start0: piece.start - 1,
            span: piece.end - piece.start + 1,
            length,
            cx,
            cy,
            rotationDeg: rot,
            innerR: lane.innerR,
            outerR: lane.outerR,
            direction: 'unknown',
          })
        );
        hit.setAttribute('fill', 'transparent');
        hit.setAttribute('pointer-events', 'all');
        hit.dataset.segment = String(index);
        group.append(hit);
      }
    }
    const title = this.root.createElementNS(PlasmidView.SVG_NS, 'title');
    const end = segment.originIndex === undefined ? segment.end : entry.segments[segment.originIndex].end;
    title.textContent = `${entry.label} · ${segment.start.toLocaleString()}–${end.toLocaleString()}`;
    group.append(title);
    return group;
  }

  getFeatureEntry(feature) {
    const source = feature?._genbankSourceFeature || feature;
    return this.features.find(entry => entry.feature === source);
  }

  _isMacPlatform() {
    if (typeof navigator === 'undefined') return false;
    return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
  }

  _formatMenuShortcut(shortcut) {
    if (!shortcut) return '';
    return this._isMacPlatform() ? shortcut.mac : shortcut.other;
  }

  _showDialog(dialog) {
    if (!dialog) return;
    this._resetDialogPosition(dialog);
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  _resetDialogPosition(dialog) {
    if (!dialog) return;
    dialog.classList.remove('is-dragging');
    delete dialog.dataset.suppressBackdropClick;
    dialog.style.position = '';
    dialog.style.left = '';
    dialog.style.top = '';
    dialog.style.right = '';
    dialog.style.bottom = '';
    dialog.style.margin = '';
  }

  _makeDialogDraggable(dialog) {
    if (!dialog || dialog.dataset.draggableBound === 'true') return;
    const header = dialog.querySelector('.plasmid-enzyme-dialog-header');
    if (!header) return;

    dialog.dataset.draggableBound = 'true';
    dialog.classList.add('is-draggable');

    const doc = dialog.ownerDocument || this.root || document;
    const win = doc.defaultView || window;

    header.addEventListener('mousedown', event => {
      if (event.button !== 0) return;
      if (event.target.closest('button, input, select, textarea, a, [data-close-dialog]')) return;

      event.preventDefault();
      const rect = dialog.getBoundingClientRect();
      const startX = event.clientX;
      const startY = event.clientY;
      const offsetX = event.clientX - rect.left;
      const offsetY = event.clientY - rect.top;
      let moved = false;

      dialog.style.position = 'fixed';
      dialog.style.margin = '0';
      dialog.style.right = 'auto';
      dialog.style.bottom = 'auto';
      dialog.style.left = `${rect.left}px`;
      dialog.style.top = `${rect.top}px`;
      dialog.classList.add('is-dragging');

      const prevCursor = doc.body?.style.cursor ?? '';
      const prevUserSelect = doc.body?.style.userSelect ?? '';
      if (doc.body) {
        doc.body.style.cursor = 'grabbing';
        doc.body.style.userSelect = 'none';
      }

      const handleMouseMove = moveEvent => {
        moveEvent.preventDefault();
        if (Math.abs(moveEvent.clientX - startX) > 2 || Math.abs(moveEvent.clientY - startY) > 2) {
          moved = true;
        }
        const nextLeft = moveEvent.clientX - offsetX;
        const nextTop = moveEvent.clientY - offsetY;
        const currentRect = dialog.getBoundingClientRect();
        const width = currentRect.width || dialog.offsetWidth || 0;
        const height = currentRect.height || dialog.offsetHeight || 0;
        const viewportWidth = win?.innerWidth || 0;
        const viewportHeight = win?.innerHeight || 0;
        const maxLeft = viewportWidth > 0 ? Math.max(0, viewportWidth - width) : nextLeft;
        const maxTop = viewportHeight > 0 ? Math.max(0, viewportHeight - height) : nextTop;
        const clampedLeft = viewportWidth > 0 ? Math.min(Math.max(0, nextLeft), maxLeft) : nextLeft;
        const clampedTop = viewportHeight > 0 ? Math.min(Math.max(0, nextTop), maxTop) : nextTop;
        dialog.style.left = `${clampedLeft}px`;
        dialog.style.top = `${clampedTop}px`;
      };

      const stopDrag = () => {
        doc.removeEventListener('mousemove', handleMouseMove);
        doc.removeEventListener('mouseup', stopDrag);
        win?.removeEventListener('blur', stopDrag);
        dialog.removeEventListener('close', stopDrag);
        dialog.classList.remove('is-dragging');
        if (doc.body) {
          doc.body.style.cursor = prevCursor;
          doc.body.style.userSelect = prevUserSelect;
        }
        if (moved) {
          dialog.dataset.suppressBackdropClick = 'true';
          setTimeout(() => {
            delete dialog.dataset.suppressBackdropClick;
          }, 0);
        }
      };

      doc.addEventListener('mousemove', handleMouseMove);
      doc.addEventListener('mouseup', stopDrag);
      win?.addEventListener('blur', stopDrag);
      dialog.addEventListener('close', stopDrag);
    });
  }

  _closeDialog(dialog) {
    if (!dialog) return;
    if (typeof dialog.close === 'function') {
      if (dialog.open) dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  }

  applyEnzymePreferences(prefs = {}, { save = false, applyDefaultSet = false } = {}) {
    const defaults = PlasmidView.DEFAULT_ENZYME_PREFS;
    const validSets = new Set(PlasmidView.ENZYME_MENU_ITEMS.filter(item => item.id).map(item => item.id));
    const db = PlasmidView.getEnzymeDb();
    const validSupplierCodes = new Set(Object.keys(db?.supplierNames || { N: true, B: true }));
    const rawSuppliers = Array.isArray(prefs?.preferredSuppliers)
      ? prefs.preferredSuppliers.filter(code => validSupplierCodes.has(code))
      : defaults.preferredSuppliers;
    const next = {
      defaultSet:
        validSets.has(prefs?.defaultSet) ||
        (typeof prefs?.defaultSet === 'string' && prefs.defaultSet.startsWith('supplier:'))
          ? prefs.defaultSet
          : defaults.defaultSet,
      maxMapEnzymes:
        Number.isFinite(Number(prefs?.maxMapEnzymes)) && Number(prefs.maxMapEnzymes) >= 0
          ? Number(prefs.maxMapEnzymes)
          : defaults.maxMapEnzymes,
      minRecognitionLength: [4, 5, 6, 8].includes(Number(prefs?.minRecognitionLength))
        ? Number(prefs.minRecognitionLength)
        : defaults.minRecognitionLength,
      hideDegenerate: Boolean(prefs?.hideDegenerate),
      preferredSuppliers: [...new Set(rawSuppliers)],
    };
    this.enzymePrefs = next;
    this._enzymeCacheKey = null;
    this._enzymeCountsCacheKey = null;
    if (applyDefaultSet) {
      this.setEnzymeSet(next.defaultSet, { reveal: false, markUserSelection: false });
    } else if (this.active && this.circular) {
      this.updateEnzymes();
      this.renderMapLayers();
    }
    this.renderEnzymeCutChoices();
    if (save) {
      this.browser.configManager?.set('plasmidEnzymePrefs', next);
    }
  }

  _supplierCodeToSetId(code) {
    if (code === 'N') return 'neb';
    if (code === 'B') return 'thermo-fisher';
    return `supplier:${code}`;
  }

  _getEnzymeMenuGroups() {
    const db = PlasmidView.getEnzymeDb();
    const baseGroup1 = PlasmidView.ENZYME_MENU_GROUPS[0].slice(0, 2);
    const preferred = this.enzymePrefs?.preferredSuppliers ?? PlasmidView.DEFAULT_ENZYME_PREFS.preferredSuppliers;
    const supplierItems = preferred.map(code => ({
      id: this._supplierCodeToSetId(code),
      label: this.engine.getSupplierDisplayName(code, db),
      cutFilter: '0',
      supplierCode: code,
    }));
    return [[...baseGroup1, ...supplierItems], ...PlasmidView.ENZYME_MENU_GROUPS.slice(1)];
  }

  _populateSupplierScopeSelect(select) {
    if (!select) return;
    const db = PlasmidView.getEnzymeDb();
    const suppliers = this.engine.getCommercialSuppliers(db, {
      minRecognitionLength: this.enzymePrefs.minRecognitionLength,
      hideDegenerate: this.enzymePrefs.hideDegenerate,
    });
    let group = select.querySelector('optgroup[data-supplier-group]');
    if (!group) {
      group = this.root.createElement('optgroup');
      group.dataset.supplierGroup = 'true';
      group.label = this._t('Commercial Suppliers');
      select.append(group);
    }
    const existingValues = new Set(
      [...select.options].filter(opt => opt.parentElement !== group).map(opt => opt.value)
    );
    group.replaceChildren(
      ...suppliers
        .filter(s => !existingValues.has(this._supplierCodeToSetId(s.code)))
        .map(s => {
          const opt = this.root.createElement('option');
          opt.value = `supplier:${s.code}`;
          opt.textContent = `${s.name} (${s.count})`;
          return opt;
        })
    );
  }

  getEnzymeMenuCounts() {
    const seq = this.sequences?.[this.chromosome] || '';
    const { minRecognitionLength, hideDegenerate } = this.enzymePrefs;
    const cacheKey = `${this.chromosome}:${seq.length}:${minRecognitionLength}:${hideDegenerate}`;
    if (this._enzymeCountsCacheKey !== cacheKey || !this._enzymeMenuCounts) {
      this._enzymeCountsCacheKey = cacheKey;
      this._enzymeMenuCounts = this.engine.computeEnzymeMenuCounts(seq, PlasmidView.getEnzymeDb(), {
        minRecognitionLength,
        hideDegenerate,
      });
    }
    return this._enzymeMenuCounts;
  }

  bindEnzymeCutMenu() {
    const {
      plasmidLegendEnzymes: layer,
      plasmidEnzymeFilterButton: anchor,
      plasmidEnzymeFilterPopover: menu,
    } = this.elements;
    if (!menu || !layer) return;

    layer.addEventListener('contextmenu', event => {
      event.preventDefault();
      menu.showPopover?.();
    });
    menu.addEventListener('beforetoggle', event => {
      if (event.newState !== 'open') return;
      this.renderEnzymeCutChoices();
      const rect = layer.getBoundingClientRect();
      const menuWidth = Math.max(menu.offsetWidth || 0, 290);
      menu.style.bottom = `${window.innerHeight - rect.top + 6}px`;
      menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8))}px`;
    });
    menu.addEventListener('toggle', event => {
      const open = event.newState === 'open';
      anchor?.setAttribute('aria-expanded', String(open));
      if (open) {
        const focusTarget =
          menu.querySelector('[role="menuitemradio"][aria-checked="true"]') ||
          menu.querySelector('[role="menuitemradio"], [role="menuitem"]');
        focusTarget?.focus();
      }
    });
    menu.addEventListener('keydown', event => {
      const items = [...menu.querySelectorAll('[role="menuitemradio"], [role="menuitem"]')];
      if (!items.length) return;
      const idx = items.indexOf(this.root.activeElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        items[(idx + 1 + items.length) % items.length]?.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        items[(idx - 1 + items.length) % items.length]?.focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        items[0]?.focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        items[items.length - 1]?.focus();
      }
    });
    // A right-click can open the popover before pointerup. Dismiss on a separate outside press.
    this.root.addEventListener('pointerdown', event => {
      if (!menu.contains(event.target) && !layer.contains(event.target) && !anchor?.contains(event.target)) {
        menu.hidePopover?.();
      }
    });
    this.root.addEventListener(
      'keydown',
      event => {
        if (event.key === 'Escape' && menu.hidePopover && this._enzymeMenuIsOpen(menu)) {
          event.preventDefault();
          event.stopPropagation();
          menu.hidePopover();
          anchor?.focus();
          return;
        }
        this._handleEnzymeMenuShortcut(event);
      },
      { capture: true }
    );
    this._bindEnzymeDialogs();
    this._syncEnzymeFilterTriggerLabel();
    this.renderEnzymeCutChoices();
  }

  _enzymeMenuIsOpen(menu) {
    try {
      return menu.matches?.(':popover-open') === true;
    } catch {
      // jsdom's selector engine cannot compile ':popover-open'; fall back to the open attribute.
      return menu.hasAttribute?.('open') === true;
    }
  }

  _handleEnzymeMenuShortcut(event) {
    if (!this.active || !this.circular || event.defaultPrevented || event.isComposing) return;
    const target = event.target;
    if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || '')) {
      return;
    }
    const isMac = this._isMacPlatform();
    const primary = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    if (!primary) return;

    const match = PlasmidView.ENZYME_MENU_ITEMS.find(item => {
      const sc = item.shortcut;
      if (!sc) return false;
      return sc.code === event.code && Boolean(sc.alt) === event.altKey && Boolean(sc.shift) === event.shiftKey;
    });
    if (!match) return;

    event.preventDefault();
    event.stopPropagation();
    this.elements.plasmidEnzymeFilterPopover?.hidePopover?.();
    if (match.id) {
      this.setEnzymeSet(match.id, { reveal: true });
    } else if (match.action === 'choose') {
      this.openChooseEnzymesDialog();
    }
  }

  _syncEnzymeFilterTriggerLabel() {
    const button = this.elements.plasmidEnzymeFilterButton;
    if (!button) return;
    const activeItem = this._getEnzymeMenuGroups()
      .flat()
      .find(item => item.id === this.enzymeSet);
    const label =
      this.enzymeSet === 'custom'
        ? this._t('Custom Enzymes ({{count}})', { count: this.customEnzymeNames.size })
        : activeItem
          ? this._t(activeItem.label)
          : typeof this.enzymeSet === 'string' && this.enzymeSet.startsWith('supplier:')
            ? this.engine.getSupplierDisplayName(this.enzymeSet.slice('supplier:'.length), PlasmidView.getEnzymeDb())
            : this._t('Restriction enzyme sets');
    const title = `${this._t('Restriction sites')}: ${label}`;
    button.setAttribute('title', title);
    button.setAttribute('aria-label', title);
  }

  renderEnzymeCutChoices() {
    const container = this.elements.plasmidEnzymeMenuList;
    if (!container) return;
    const counts = this.getEnzymeMenuCounts();
    const frag = this.root.createDocumentFragment();
    const groups = this._getEnzymeMenuGroups();

    groups.forEach((group, groupIdx) => {
      if (groupIdx > 0) {
        const sep = this.root.createElement('div');
        sep.className = 'plasmid-enzyme-menu-separator';
        sep.setAttribute('role', 'separator');
        frag.append(sep);
      }

      for (const item of group) {
        const btn = this.root.createElement('button');
        btn.type = 'button';
        btn.className = 'plasmid-enzyme-menu-item';
        const isRadio = Boolean(item.id) || (item.action === 'choose' && this.enzymeSet === 'custom');
        const isChecked = item.id
          ? this.enzymeSet === item.id
          : item.action === 'choose' && this.enzymeSet === 'custom';
        btn.setAttribute('role', isRadio ? 'menuitemradio' : 'menuitem');
        if (isRadio) btn.setAttribute('aria-checked', String(isChecked));
        if (item.id) btn.dataset.enzymeSet = item.id;
        if (item.action) btn.dataset.enzymeAction = item.action;

        const check = this.root.createElement('span');
        check.className = 'plasmid-enzyme-menu-check';
        check.setAttribute('aria-hidden', 'true');
        check.textContent = isChecked ? '✓' : '';

        const labelWrap = this.root.createElement('span');
        labelWrap.className = 'plasmid-enzyme-menu-label';
        const labelText = this.root.createElement('span');
        labelText.textContent = this._t(item.label);
        labelWrap.append(labelText);

        let countVal = null;
        if (item.id && Object.hasOwn(counts, item.id)) {
          countVal = counts[item.id];
        } else if (item.action === 'choose' && this.enzymeSet === 'custom' && this.customEnzymeNames.size > 0) {
          countVal = this.customEnzymeNames.size;
        }
        if (countVal !== null) {
          const countEl = this.root.createElement('span');
          countEl.className = 'plasmid-enzyme-menu-count';
          countEl.textContent = `(${countVal})`;
          labelWrap.append(countEl);
        }

        btn.append(check, labelWrap);

        if (item.shortcut) {
          const shortcutEl = this.root.createElement('span');
          shortcutEl.className = 'plasmid-enzyme-menu-shortcut';
          shortcutEl.setAttribute('aria-hidden', 'true');
          shortcutEl.textContent = this._formatMenuShortcut(item.shortcut);
          btn.append(shortcutEl);
        }

        btn.addEventListener('click', () => {
          this.elements.plasmidEnzymeFilterPopover?.hidePopover?.();
          if (item.id) {
            this.setEnzymeSet(item.id, { reveal: true });
          } else if (item.action === 'choose') {
            this.openChooseEnzymesDialog();
          } else if (item.action === 'noncutters') {
            this.openNoncuttersDialog();
          } else if (item.action === 'preferences') {
            this.openEnzymePreferencesDialog();
          }
        });

        frag.append(btn);
      }
    });

    container.replaceChildren(frag);
  }

  setEnzymeSet(setId, { reveal = false, cutFilter = null, markUserSelection = true } = {}) {
    const isDynamicSupplier = typeof setId === 'string' && setId.startsWith('supplier:');
    const item = this._getEnzymeMenuGroups()
      .flat()
      .find(entry => entry.id === setId);
    if (!item && setId !== 'custom' && !isDynamicSupplier) return;
    if (markUserSelection) this._userSelectedEnzymeSet = true;
    this.enzymeSet = setId;
    this.enzymePreset = setId;
    const nextCutFilter = cutFilter ?? item?.cutFilter ?? '0';
    if (Object.hasOwn(PlasmidView.ENZYME_CUT_RANGES, nextCutFilter)) {
      this.enzymeCutFilter = nextCutFilter;
    }

    const { plasmidEnzymePreset: presetSelect, plasmidEnzymeMaxCuts: cutSelect } = this.elements;
    if (presetSelect) {
      const customOption = presetSelect.querySelector('option[value="custom"]');
      if (customOption) customOption.hidden = setId !== 'custom';
      if ([...presetSelect.options].some(opt => opt.value === setId)) {
        presetSelect.value = setId;
      }
    }
    if (cutSelect) cutSelect.value = this.enzymeCutFilter;
    this._syncEnzymeFilterTriggerLabel();
    this._enzymeCacheKey = null;
    this.updateEnzymes();
    if (reveal && !this.showEnzymes) {
      this.applyDisplaySettings({ ...this.displaySettings, showEnzymes: true }, { save: true });
    } else {
      this.renderMapLayers();
    }
    this.renderEnzymeCutChoices();
  }

  setEnzymeCutFilter(value, { reveal = false } = {}) {
    if (!Object.hasOwn(PlasmidView.ENZYME_CUT_RANGES, value)) return;
    this.enzymeCutFilter = value;
    const { plasmidEnzymeMaxCuts: select } = this.elements;
    if (select) select.value = value;

    // Keep enzymeSet in sync when cut filter is changed directly from sidebar
    if (this.enzymeSet === 'unique-cutters' || this.enzymeSet === 'unique-dual') {
      if (value === '1') this.enzymeSet = 'unique-cutters';
      else if (value === 'up-to-2') this.enzymeSet = 'unique-dual';
      else this.enzymeSet = null;
    } else if (this.enzymeSet === 'unique-six-plus' || this.enzymeSet === 'six-plus') {
      if (value === '1') this.enzymeSet = 'unique-six-plus';
      else if (value === '0') this.enzymeSet = 'six-plus';
      else this.enzymeSet = null;
    }

    this._syncEnzymeFilterTriggerLabel();
    this._enzymeCacheKey = null;
    this.updateEnzymes();
    if (reveal && !this.showEnzymes) {
      this.applyDisplaySettings({ ...this.displaySettings, showEnzymes: true }, { save: true });
    } else {
      this.renderMapLayers();
    }
    this.renderEnzymeCutChoices();
  }

  _bindEnzymeDialogs() {
    const el = this.elements;
    for (const dialog of [el.plasmidChooseEnzymesDialog, el.plasmidNoncuttersDialog, el.plasmidEnzymePrefsDialog]) {
      if (!dialog) continue;
      this._makeDialogDraggable(dialog);
      dialog.addEventListener('click', event => {
        if (event.target === dialog && dialog.dataset.suppressBackdropClick === 'true') {
          delete dialog.dataset.suppressBackdropClick;
          return;
        }
        if (event.target === dialog || event.target.closest('[data-close-dialog]')) {
          this._closeDialog(dialog);
        }
      });
    }

    el.plasmidChooseEnzymeSearch?.addEventListener('input', () => this._renderChooseEnzymesList());
    el.plasmidChooseEnzymeScope?.addEventListener('change', () => this._renderChooseEnzymesList());
    el.plasmidChooseSelectUnique?.addEventListener('click', () => {
      const seq = this.sequences?.[this.chromosome] || '';
      const uniques = this.engine.findCircularRestrictionSites(seq, {
        enzymeDb: PlasmidView.getEnzymeDb(),
        preset: 'unique-cutters',
        minCuts: 1,
        maxCuts: 1,
        minRecognitionLength: this.enzymePrefs.minRecognitionLength,
        hideDegenerate: this.enzymePrefs.hideDegenerate,
      });
      this._chooseDraftSelection = new Set(uniques.map(e => e.name));
      this._renderChooseEnzymesList();
    });
    el.plasmidChooseSelectVisible?.addEventListener('click', () => {
      for (const name of this._chooseVisibleNames || []) this._chooseDraftSelection.add(name);
      this._renderChooseEnzymesList();
    });
    el.plasmidChooseClearAll?.addEventListener('click', () => {
      this._chooseDraftSelection.clear();
      this._renderChooseEnzymesList();
    });
    el.plasmidChooseApplyBtn?.addEventListener('click', () => {
      this.customEnzymeNames = new Set(this._chooseDraftSelection);
      this._closeDialog(el.plasmidChooseEnzymesDialog);
      if (this.customEnzymeNames.size > 0) {
        this.setEnzymeSet('custom', { reveal: true, cutFilter: '0' });
      } else {
        this.setEnzymeSet(this.enzymePrefs.defaultSet, { reveal: true });
      }
    });

    el.plasmidNoncuttersSearch?.addEventListener('input', () => this._renderNoncuttersList());
    el.plasmidNoncuttersScope?.addEventListener('change', () => this._renderNoncuttersList());
    el.plasmidNoncuttersCopyBtn?.addEventListener('click', async () => {
      const text = (this._lastNoncutterNames || []).join(', ');
      if (!text) return;
      try {
        await navigator.clipboard?.writeText(text);
        this.browser.showNotification?.(
          this._t('Copied {{count}} noncutters to clipboard.', { count: this._lastNoncutterNames.length }),
          'success'
        );
      } catch {
        this.browser.showNotification?.(this._t('Could not copy noncutters list.'), 'warning');
      }
    });

    el.plasmidPrefOpenSettingsBtn?.addEventListener('click', () => {
      this._closeDialog(el.plasmidEnzymePrefsDialog);
      window.settingsCenter?.open('plasmid.layout');
    });
    el.plasmidPrefSaveBtn?.addEventListener('click', () => {
      const checkedSuppliers = [
        ...(el.plasmidPrefSuppliersList?.querySelectorAll('input[type="checkbox"]:checked') || []),
      ].map(cb => cb.value);
      const nextPrefs = {
        defaultSet: el.plasmidPrefDefaultSet?.value || PlasmidView.DEFAULT_ENZYME_PREFS.defaultSet,
        maxMapEnzymes: Number(el.plasmidPrefMaxMapEnzymes?.value ?? PlasmidView.DEFAULT_ENZYME_PREFS.maxMapEnzymes),
        minRecognitionLength: Number(
          el.plasmidPrefMinSiteLength?.value ?? PlasmidView.DEFAULT_ENZYME_PREFS.minRecognitionLength
        ),
        hideDegenerate: Boolean(el.plasmidPrefHideDegenerate?.checked),
        preferredSuppliers: checkedSuppliers,
      };
      const showEnzymeLabels = Boolean(el.plasmidPrefShowEnzymeLabels?.checked);
      this.applyEnzymePreferences(nextPrefs, { save: true, applyDefaultSet: false });
      if (showEnzymeLabels !== this.showEnzymeLabels) {
        this.applyDisplaySettings({ ...this.displaySettings, showEnzymeLabels }, { save: true });
      }
      this._closeDialog(el.plasmidEnzymePrefsDialog);
    });
  }

  openChooseEnzymesDialog() {
    const dialog = this.elements.plasmidChooseEnzymesDialog;
    if (!dialog) return;
    this._populateSupplierScopeSelect(this.elements.plasmidChooseEnzymeScope);
    this._chooseDraftSelection =
      this.enzymeSet === 'custom' && this.customEnzymeNames.size > 0
        ? new Set(this.customEnzymeNames)
        : new Set(this.enzymes.map(e => e.name));
    if (this.elements.plasmidChooseEnzymeSearch) this.elements.plasmidChooseEnzymeSearch.value = '';
    this._renderChooseEnzymesList();
    this._showDialog(dialog);
    this.elements.plasmidChooseEnzymeSearch?.focus();
  }

  _renderChooseEnzymesList() {
    const list = this.elements.plasmidChooseEnzymeList;
    const summary = this.elements.plasmidChooseEnzymeSummary;
    if (!list) return;

    const seq = this.sequences?.[this.chromosome] || '';
    const scope = this.elements.plasmidChooseEnzymeScope?.value || 'nonredundant-commercial';
    const query = (this.elements.plasmidChooseEnzymeSearch?.value || '').trim().toLowerCase();
    const db = PlasmidView.getEnzymeDb();
    const preset = scope === 'cutters-only' ? 'nonredundant-commercial' : scope;

    const scanned = this.engine.findCircularRestrictionSites(seq, {
      enzymeDb: db,
      preset,
      maxCuts: 0,
      includeZeroCuts: scope !== 'cutters-only',
    });

    const filtered = scanned
      .filter(entry => {
        if (!query) return true;
        const suppliers = (entry.enzyme?.suppliers || []).join(' ').toLowerCase();
        return (
          entry.name.toLowerCase().includes(query) ||
          entry.recognition.toLowerCase().includes(query) ||
          suppliers.includes(query)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    this._chooseVisibleNames = filtered.map(entry => entry.name);
    if (summary) {
      summary.textContent = this._t('{{selected}} selected · {{shown}} shown', {
        selected: this._chooseDraftSelection.size,
        shown: filtered.length,
      });
    }

    if (!filtered.length) {
      const empty = this.root.createElement('p');
      empty.className = 'plasmid-empty-state';
      empty.textContent = this._t('No enzymes match the current filter.');
      list.replaceChildren(empty);
      return;
    }

    const frag = this.root.createDocumentFragment();
    for (const entry of filtered.slice(0, 300)) {
      const row = this.root.createElement('label');
      row.className = 'plasmid-enzyme-dialog-row';

      const cb = this.root.createElement('input');
      cb.type = 'checkbox';
      cb.value = entry.name;
      cb.checked = this._chooseDraftSelection.has(entry.name);
      cb.addEventListener('change', () => {
        if (cb.checked) this._chooseDraftSelection.add(entry.name);
        else this._chooseDraftSelection.delete(entry.name);
        if (summary) {
          summary.textContent = this._t('{{selected}} selected · {{shown}} shown', {
            selected: this._chooseDraftSelection.size,
            shown: filtered.length,
          });
        }
      });

      const name = this.root.createElement('strong');
      name.textContent = entry.name;

      const motif = this.root.createElement('code');
      motif.textContent = entry.pattern || entry.recognition;

      const badge = this.root.createElement('span');
      badge.className = `plasmid-enzyme-dialog-badge${entry.cuts === 1 ? ' is-unique' : ''}`;
      badge.textContent =
        entry.cuts === 0
          ? this._t('0 cuts')
          : entry.cuts === 1
            ? this._t('1 cut')
            : this._t('{{count}} cuts', { count: entry.cuts });

      row.append(cb, name, motif, badge);
      frag.append(row);
    }
    list.replaceChildren(frag);
  }

  openNoncuttersDialog() {
    const dialog = this.elements.plasmidNoncuttersDialog;
    if (!dialog) return;
    this._populateSupplierScopeSelect(this.elements.plasmidNoncuttersScope);
    if (this.elements.plasmidNoncuttersSearch) this.elements.plasmidNoncuttersSearch.value = '';
    this._renderNoncuttersList();
    this._showDialog(dialog);
    this.elements.plasmidNoncuttersSearch?.focus();
  }

  _renderNoncuttersList() {
    const list = this.elements.plasmidNoncuttersList;
    const summary = this.elements.plasmidNoncuttersSummary;
    if (!list) return;

    const seq = this.sequences?.[this.chromosome] || '';
    const scope = this.elements.plasmidNoncuttersScope?.value || 'nonredundant-commercial';
    const query = (this.elements.plasmidNoncuttersSearch?.value || '').trim().toLowerCase();
    const db = PlasmidView.getEnzymeDb();

    const scanned = this.engine.findCircularRestrictionSites(seq, {
      enzymeDb: db,
      preset: scope,
      maxCuts: 0,
      includeZeroCuts: true,
      minRecognitionLength: this.enzymePrefs.minRecognitionLength,
      hideDegenerate: this.enzymePrefs.hideDegenerate,
    });

    const noncutters = scanned
      .filter(entry => entry.cuts === 0)
      .filter(entry => {
        if (!query) return true;
        return entry.name.toLowerCase().includes(query) || entry.recognition.toLowerCase().includes(query);
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    this._lastNoncutterNames = noncutters.map(entry => entry.name);
    if (summary) {
      summary.textContent = this._t('{{count}} noncutters on this sequence', { count: noncutters.length });
    }

    if (!noncutters.length) {
      const empty = this.root.createElement('p');
      empty.className = 'plasmid-empty-state';
      empty.textContent = this._t('No noncutting enzymes match this filter.');
      list.replaceChildren(empty);
      return;
    }

    const frag = this.root.createDocumentFragment();
    for (const entry of noncutters.slice(0, 400)) {
      const row = this.root.createElement('div');
      row.className = 'plasmid-enzyme-dialog-row plasmid-enzyme-dialog-row--readonly';

      const name = this.root.createElement('strong');
      name.textContent = entry.name;

      const motif = this.root.createElement('code');
      motif.textContent = entry.pattern || entry.recognition;

      const len = this.root.createElement('span');
      len.className = 'plasmid-enzyme-dialog-badge';
      len.textContent = `${entry.recognition.length} bp`;

      const end = this.root.createElement('span');
      end.className = 'plasmid-enzyme-dialog-badge';
      end.textContent = entry.nicking
        ? this._t('Nick')
        : entry.overhangType === 'blunt'
          ? this._t('Blunt')
          : entry.overhangType === "5'_overhang"
            ? '5′'
            : '3′';

      row.append(name, motif, len, end);
      frag.append(row);
    }
    list.replaceChildren(frag);
  }

  openEnzymePreferencesDialog() {
    const dialog = this.elements.plasmidEnzymePrefsDialog;
    if (!dialog) return;
    const el = this.elements;
    if (el.plasmidPrefDefaultSet) el.plasmidPrefDefaultSet.value = this.enzymePrefs.defaultSet;
    if (el.plasmidPrefMaxMapEnzymes) el.plasmidPrefMaxMapEnzymes.value = String(this.enzymePrefs.maxMapEnzymes);
    if (el.plasmidPrefMinSiteLength) el.plasmidPrefMinSiteLength.value = String(this.enzymePrefs.minRecognitionLength);
    if (el.plasmidPrefHideDegenerate) el.plasmidPrefHideDegenerate.checked = Boolean(this.enzymePrefs.hideDegenerate);
    if (el.plasmidPrefShowEnzymeLabels) el.plasmidPrefShowEnzymeLabels.checked = Boolean(this.showEnzymeLabels);
    if (el.plasmidPrefSuppliersList) {
      const db = PlasmidView.getEnzymeDb();
      const suppliers = this.engine.getCommercialSuppliers(db, {
        minRecognitionLength: this.enzymePrefs.minRecognitionLength,
        hideDegenerate: this.enzymePrefs.hideDegenerate,
      });
      const selected = new Set(
        this.enzymePrefs.preferredSuppliers ?? PlasmidView.DEFAULT_ENZYME_PREFS.preferredSuppliers
      );
      const frag = this.root.createDocumentFragment();
      for (const s of suppliers) {
        const label = this.root.createElement('label');
        label.className = 'plasmid-pref-supplier-item';
        label.title = `${s.name} (${s.count})`;
        const cb = this.root.createElement('input');
        cb.type = 'checkbox';
        cb.value = s.code;
        cb.checked = selected.has(s.code);
        const text = this.root.createElement('span');
        text.textContent = s.name;
        const count = this.root.createElement('span');
        count.className = 'plasmid-enzyme-menu-count';
        count.textContent = `(${s.count})`;
        label.append(cb, text, count);
        frag.append(label);
      }
      el.plasmidPrefSuppliersList.replaceChildren(frag);
    }
    this._showDialog(dialog);
  }

  updateEnzymes() {
    const seq = this.sequences?.[this.chromosome] || '';
    const [minCuts, maxCuts] = PlasmidView.ENZYME_CUT_RANGES[this.enzymeCutFilter] || [1, 0];
    const isCustom = this.enzymeSet === 'custom' && this.customEnzymeNames.size > 0 && !this.enzymeSearch;
    const customKey = isCustom ? [...this.customEnzymeNames].sort().join(',') : '';
    const { minRecognitionLength, hideDegenerate } = this.enzymePrefs;
    const cacheKey = `${this.chromosome}:${seq.length}:${this.enzymePreset}:${this.enzymeCutFilter}:${this.enzymeSearch}:${customKey}:${minRecognitionLength}:${hideDegenerate}`;
    if (this._enzymeCacheKey !== cacheKey) {
      this._enzymeCacheKey = cacheKey;
      this.enzymes = this.engine
        .findCircularRestrictionSites(seq, {
          enzymeDb: PlasmidView.getEnzymeDb(),
          preset: this.enzymePreset,
          minCuts: isCustom ? 1 : minCuts,
          maxCuts: isCustom ? 0 : maxCuts,
          query: this.enzymeSearch,
          specificEnzymes: isCustom ? Array.from(this.customEnzymeNames) : null,
          minRecognitionLength,
          hideDegenerate,
        })
        .filter(enzyme => enzyme.cuts >= (isCustom ? 1 : minCuts));
    }
    if (this.elements.plasmidTabCountEnzymes) {
      this.elements.plasmidTabCountEnzymes.textContent = String(this.enzymes.length);
    }
    if (this.elements.plasmidUniqueSitesStat) {
      const uniqueCount = this.enzymes.filter(enzyme => enzyme.isUnique).length;
      this.elements.plasmidUniqueSitesStat.textContent = uniqueCount.toLocaleString();
    }
    this.renderEnzymeList();
  }

  createArcLabel({ angle, radius, halfSweep, text, font, fill }) {
    const make = tag => this.root.createElementNS(PlasmidView.SVG_NS, tag);
    const group = make('g');
    const path = make('path');
    path.id = `plasmid-label-arc-${this._pathSeq++}`;
    path.setAttribute('fill', 'none');
    const { d } = this.engine.arcTextPath(PlasmidView.CENTER_X, PlasmidView.CENTER_Y, radius, angle, halfSweep);
    path.setAttribute('d', d);
    const label = make('text');
    label.setAttribute('text-anchor', 'middle');
    label.setAttribute('dominant-baseline', 'central');
    label.style.fontFamily = this.figure.family;
    label.style.fontSize = font + 'px';
    label.style.fontWeight = '600';
    if (fill) label.style.fill = fill;
    const content = make('textPath');
    content.setAttribute('href', '#' + path.id);
    content.setAttribute('startOffset', '50%');
    content.setAttribute('textLength', this.engine.estimateTextWidth(text, font));
    content.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    content.textContent = text;
    label.append(content);
    group.append(path, label);
    return group;
  }

  _selectMapEnzymes(maxMapEnzymes) {
    const pinned = [];
    const rest = [];
    for (const entry of this.enzymes) {
      if (this.digestEnzymeNames.has(entry.name) || this.selectedEnzymeName === entry.name) {
        pinned.push(entry);
      } else {
        rest.push(entry);
      }
    }
    pinned.sort((a, b) => {
      const aDigest = this.digestEnzymeNames.has(a.name) ? 1 : 0;
      const bDigest = this.digestEnzymeNames.has(b.name) ? 1 : 0;
      if (aDigest !== bDigest) return bDigest - aDigest;
      const aSel = this.selectedEnzymeName === a.name ? 1 : 0;
      const bSel = this.selectedEnzymeName === b.name ? 1 : 0;
      if (aSel !== bSel) return bSel - aSel;
      return a.cuts - b.cuts;
    });

    if (!(maxMapEnzymes > 0) || this.enzymes.length <= maxMapEnzymes) {
      return [...pinned, ...rest];
    }

    const remainingSlots = Math.max(0, maxMapEnzymes - pinned.length);
    if (remainingSlots === 0) return pinned.slice(0, maxMapEnzymes);

    const uniques = [];
    const multiCutters = [];
    for (const entry of rest) {
      if (entry.cuts === 1) uniques.push(entry);
      else multiCutters.push(entry);
    }

    // When the active enzyme set includes both unique and multi-cutters (e.g. Unique & Dual,
    // All Commercial, 6+ Cutters), reserve slots for multi-cutters so unique cutters do not
    // monopolize the map cap and hide the effect of switching enzyme sets.
    if (uniques.length > 0 && multiCutters.length > 0) {
      const multiQuota = Math.min(multiCutters.length, Math.max(1, Math.floor(remainingSlots * 0.4)));
      const uniqueQuota = Math.min(uniques.length, remainingSlots - multiQuota);
      const extraMulti = Math.min(
        multiCutters.length - multiQuota,
        remainingSlots - uniqueQuota - multiQuota
      );
      return [
        ...pinned,
        ...uniques.slice(0, uniqueQuota),
        ...multiCutters.slice(0, multiQuota + extraMulti),
      ];
    }

    return [...pinned, ...rest.slice(0, remainingSlots)];
  }

  renderMapLayers() {
    const el = this.elements;
    const seq = this.sequences?.[this.chromosome] || '';
    const length = seq.length || 0;
    if (!length || !el.plasmidMap) return;

    const ns = PlasmidView.SVG_NS;
    const cx = PlasmidView.CENTER_X;
    const cy = PlasmidView.CENTER_Y;
    const backboneR = PlasmidView.BACKBONE_R;
    const rot = this.rotationDeg;

    // 1. Center medallion
    const { Center, Font } = this.figure.options;
    const displayName =
      this.figure.record?.title || (this.chromosome.length > 22 ? `${this.chromosome.slice(0, 20)}…` : this.chromosome);
    if (el.plasmidMapName) el.plasmidMapName.textContent = this.showCenter ? displayName : '';
    if (el.plasmidMapLength) {
      el.plasmidMapLength.textContent = this.showCenter && Center !== 'name' ? `${length.toLocaleString()} bp` : '';
    }
    if (el.plasmidMapStats) {
      const stats = this._getSequenceStats(this.chromosome, seq);
      el.plasmidMapStats.textContent =
        this.showCenter && Center === 'stats'
          ? `GC ${stats.gcPercent.toFixed(1)}% · ${Math.round(stats.mwKda).toLocaleString()} kDa`
          : '';
    }

    for (const node of el.plasmidMap.querySelectorAll('#plasmidMapCenter text')) {
      node.style.fontFamily = this.figure.family;
    }

    // 2. Track stack. Features, primers, names and restriction sites share the rings outside
    // the backbone; `trackOrder` (inner → outer) decides how they are stacked.
    const visibleFeatures = this.features.filter(entry => !this.hiddenFeatureTypes.has(entry.type));
    const GAP = PlasmidView.TRACK_GAP;
    const order = PlasmidView.normalizeTrackOrder(this.displaySettings?.trackOrder);
    const trackNames = this.labelStyle !== 'callout';
    const nameFont = Math.max(7, Number(Font) * this._nameScale(this.zoom));
    this._pathSeq = 0;

    const featureInfo = visibleFeatures.map(entry => {
      const spans = PlasmidView.featureGlyphSpans(entry, length);
      const primary = spans.reduce((best, span) => (span.span > best.span ? span : best));
      return {
        entry,
        spans,
        primary,
        midPos0: (primary.start - 1 + primary.span / 2) % length,
        color: this.getFeaturePaint(entry),
      };
    });

    const laneOptions = { backboneR, bandThickness: 12, laneGap: 3.5, layout: this.featureLayout };
    const defaultOuterBaseR = backboneR + 4;
    const provisionalLanes = this.engine.assignFeatureLanes(visibleFeatures, length, laneOptions);

    // Use the smallest possible feature radius to avoid a circular dependency when
    // the names track precedes features. Never repeat a full inline name on the ring
    // or duplicate labels for overlapping annotations that share the same name
    // (e.g. gene + CDS + mat_peptide + sig_peptide for "bla").
    const nameCandidates = [];
    const labelCandidates = [];
    const inlineFont = Math.min(9.5, nameFont, provisionalLanes.thickness * 0.8);
    if (this.showLabels) {
      const featureTypeRank = type => {
        const t = String(type || '').toLowerCase();
        if (t === 'cds') return 400;
        if (t === 'gene') return 320;
        if (t === 'rep_origin' || t === 'promoter' || t === 'terminator') return 260;
        if (t === 'mat_peptide' || t === 'sig_peptide') return 120;
        return 150;
      };
      const segmentsOverlap = (segsA, segsB) =>
        segsA.some(a => segsB.some(b => a.start <= b.end && b.start <= a.end));

      const rankedFeatures = featureInfo
        .map((info, index) => {
          const { entry } = info;
          const selected = this.selectedFeature === entry.feature;
          const matched = Boolean(this.matchSet?.has(entry.index));
          const style = this.figure.style(entry);
          const manual = Number(style.Dx) || Number(style.Dy);
          const priority =
            (selected ? 100000 : 0) +
            (matched ? 50000 : 0) +
            (manual ? 20000 : 0) +
            featureTypeRank(entry.type) +
            (entry.totalLength / length) * 500;
          return { info, index, selected, matched, manual, priority };
        })
        .sort((a, b) => b.priority - a.priority || a.index - b.index);

      const labeledByName = new Map();
      for (const { info, index, selected, matched, manual, priority } of rankedFeatures) {
        const { entry, midPos0, color, primary } = info;
        const nameKey = String(entry.shortName || '')
          .trim()
          .toLowerCase();
        if (!selected && !matched && !manual && nameKey) {
          const existing = labeledByName.get(nameKey);
          if (existing && existing.some(segs => segmentsOverlap(segs, entry.segments))) {
            continue;
          }
          if (existing) existing.push(entry.segments);
          else labeledByName.set(nameKey, [entry.segments]);
        }

        const lane = provisionalLanes.laneMap.get(index);
        const angle = this.engine.baseToAngle(midPos0, length, rot);
        const width = this.engine.estimateTextWidth(entry.shortName, inlineFont);
        const sweep = Math.min(Math.PI, (primary.span / length) * 2 * Math.PI);
        if (this.labelStyle === 'inline' && inlineFont >= 7 && !manual && lane && width + 16 <= lane.midR * sweep) {
          info.inline = { angle, text: entry.shortName, font: inlineFont, halfSweep: sweep / 2 };
          continue;
        }
        const target = trackNames && !manual ? nameCandidates : labelCandidates;
        target.push({
          kind: 'feature',
          featureIndex: entry.index,
          segment: primary.index,
          text: entry.shortName.length > 22 ? `${entry.shortName.slice(0, 20)}…` : entry.shortName,
          fullText: entry.label,
          angle,
          color: color.fill,
          selected,
          priority,
        });
      }
      if (this.showPrimers) {
        this.primers.forEach((primer, idx) => {
          const selected = primer.source.id != null && this.browser.selectedPrimer?.id === primer.source.id;
          const target = trackNames ? nameCandidates : labelCandidates;
          target.push({
            kind: 'primer',
            primerIndex: idx,
            text: primer.name.length > 22 ? `${primer.name.slice(0, 20)}…` : primer.name,
            fullText: primer.name,
            angle: this.engine.baseToAngle((primer.start - 1 + primer.end) / 2, length, rot),
            color: primer.color || (primer.strand === -1 ? '#0d9488' : '#7c3aed'),
            selected,
            priority: selected ? 95000 : 600,
          });
        });
      }
    }

    const wantEnzymeBand = this.showEnzymes && this.enzymes.length > 0;
    let laneLayout = null;
    let primerLayout = null;
    let namesLayout = { placed: [], dropped: [] };
    let enzymeBand = null;
    let cursor = backboneR;
    order.forEach((track, trackIndex) => {
      if (track === 'features') {
        const outerBaseR = cursor > backboneR ? cursor + GAP : defaultOuterBaseR;
        laneLayout =
          outerBaseR === defaultOuterBaseR
            ? provisionalLanes
            : this.engine.assignFeatureLanes(visibleFeatures, length, { ...laneOptions, outerBaseR });
        cursor = Math.max(cursor, laneLayout.maxOuterR);
      } else if (track === 'primers') {
        const hugging = trackIndex === 1 && order[0] === 'features';
        const baseR = hugging || cursor <= backboneR ? defaultOuterBaseR : cursor + GAP;
        const obstacles = [];
        if (hugging && this.showPrimers && this.primers.length) {
          for (const [visibleIndex, entry] of visibleFeatures.entries()) {
            const lane = laneLayout.laneMap.get(visibleIndex);
            if (lane && lane.outerR > backboneR) obstacles.push({ segments: entry.segments, outerR: lane.outerR });
          }
        }
        primerLayout =
          this.showPrimers && this.primers.length
            ? this.engine.assignPrimerLanes(this.primers, length, {
                baseR,
                shaftWidth: 1.8,
                barbHeight: 4.2,
                laneGap: 2.8,
                obstacleGap: 3,
                obstacles,
              })
            : { laneMap: new Map(), laneCount: 0, maxOuterR: laneLayout?.maxOuterR ?? cursor };
        if (this.showPrimers && this.primers.length) cursor = Math.max(cursor, primerLayout.maxOuterR);
      } else if (track === 'names' && nameCandidates.length) {
        const laneH = nameFont + 3.5;
        const namesInnerR = cursor + GAP;
        const enzymesOutside = wantEnzymeBand && order.indexOf('enzymes') > trackIndex ? 14 : 0;
        const remaining = order.slice(trackIndex + 1);
        const featureSpace = remaining.includes('features') ? provisionalLanes.maxOuterR - backboneR : 0;
        const primerSpace = remaining.includes('primers') && this.showPrimers && this.primers.length ? 10 : 0;
        const available = cy - 4 - enzymesOutside - featureSpace - primerSpace - namesInnerR;
        const maxLanes = Math.min(2, Math.floor(available / laneH));
        if (maxLanes < 1) {
          // Keep labels within the exported viewBox even for very deep feature stacks.
          labelCandidates.push(...nameCandidates);
          nameCandidates.length = 0;
          return;
        }
        const sized = nameCandidates.map(item => ({
          ...item,
          widthPx: this.engine.estimateTextWidth(item.text, nameFont) + 6,
        }));
        const result = this.engine.layoutArcLabels(sized, {
          baseRadius: namesInnerR + laneH / 2,
          laneStep: laneH,
          maxLanes,
          gapPx: 5,
        });
        const lanesUsed = result.placed.reduce((max, item) => Math.max(max, item.lane + 1), 0);
        namesLayout = result;
        if (lanesUsed) cursor = namesInnerR + lanesUsed * laneH;
      } else if (track === 'enzymes' && wantEnzymeBand) {
        enzymeBand = { innerR: cursor + 3, outerR: cursor + 12 };
        cursor = enzymeBand.outerR;
      }
    });
    this._laneLayout = laneLayout;
    this._outerContentR = cursor;

    // 3. Per-tick local scale clearance & collision-free GC content / skew rings
    const defaultScaleLabelR = backboneR - 16;
    const tickMarginBases = Math.max(1, Math.round(length * 0.028));
    const innerObstacles = [];
    for (const [visibleIndex, info] of featureInfo.entries()) {
      const lane = laneLayout.laneMap.get(visibleIndex);
      if (lane && lane.innerR < backboneR - 2) {
        innerObstacles.push({ innerR: lane.innerR, segments: info.entry.segments });
      }
    }
    const tickLocalInnerR = pos => {
      let minR = backboneR;
      const pos0 = pos - 1;
      for (const obs of innerObstacles) {
        for (const seg of obs.segments) {
          const s0 = seg.start - 1;
          const e0 = seg.end - 1;
          const distStart = Math.min(Math.abs(pos0 - s0), length - Math.abs(pos0 - s0));
          const distEnd = Math.min(Math.abs(pos0 - e0), length - Math.abs(pos0 - e0));
          const inside = pos0 >= s0 && pos0 <= e0;
          if (inside || distStart <= tickMarginBases || distEnd <= tickMarginBases) {
            if (obs.innerR < minR) minR = obs.innerR;
            break;
          }
        }
      }
      return minR;
    };

    const nameText = this.showCenter ? displayName : '';
    const lengthText = this.showCenter && Center !== 'name' ? `${length.toLocaleString()} bp` : '';
    const statsText = this.showCenter && Center === 'stats' ? el.plasmidMapStats?.textContent || '' : '';
    const maxCenterHalfW =
      Math.max(
        nameText ? this.engine.estimateTextWidth(nameText, 15.5) : 0,
        lengthText ? this.engine.estimateTextWidth(lengthText, 12.2) : 0,
        statsText ? this.engine.estimateTextWidth(statsText, 10) : 0
      ) / 2;
    const centerHalfH = statsText ? 26 : lengthText ? 18 : nameText ? 10 : 0;
    const rawCenterClearR = this.showCenter
      ? Math.max(22, Math.hypot(maxCenterHalfW + 4, centerHalfH * 0.65) + 4)
      : 14;

    const scaleData = this.showScale ? this.engine.computeScaleTicks(length) : { major: [], minor: [] };
    const majorTickRadii = scaleData.major.map(tick => {
      const localInner = tickLocalInnerR(tick.pos);
      const r = localInner < backboneR ? Math.min(defaultScaleLabelR, localInner - 10) : defaultScaleLabelR;
      return Math.max(54, r);
    });
    const minScaleLabelR = majorTickRadii.length ? Math.min(...majorTickRadii) : defaultScaleLabelR;

    const centerGroup = el.plasmidMap.querySelector('#plasmidMapCenter');
    if (el.plasmidMapGC) {
      el.plasmidMapGC.replaceChildren();
      const ringCount = (this.showGC ? 1 : 0) + (this.showGCSkew ? 1 : 0);
      if (ringCount > 0 && length >= 12) {
        const gcOuterBound = Math.min(backboneR - 26, laneLayout.minInnerR - 8, minScaleLabelR - 9);
        const minBandNeeded = ringCount === 2 ? 28 : 16;
        const maxAllowedCenterR = Math.max(22, gcOuterBound - minBandNeeded);
        const centerScale =
          this.showCenter && rawCenterClearR > maxAllowedCenterR
            ? Math.max(0.68, maxAllowedCenterR / rawCenterClearR)
            : 1;
        const effectiveCenterClearR = rawCenterClearR * centerScale;
        if (centerGroup) {
          if (centerScale < 0.99) {
            centerGroup.setAttribute(
              'transform',
              `translate(${cx},${cy}) scale(${centerScale.toFixed(3)}) translate(${-cx},${-cy})`
            );
          } else {
            centerGroup.removeAttribute('transform');
          }
        }

        const innerFloor = effectiveCenterClearR + 4;
        const availableBand = Math.max(12, gcOuterBound - innerFloor);
        const profile = this._getGCProfile(this.chromosome, seq);
        const appendRing = (ringProfile, baseR, amplitude, classPrefix, track, scale) => {
          const { abovePath, belowPath, meanPath } = this.engine.buildGCRingPaths(
            ringProfile,
            cx,
            cy,
            baseR,
            amplitude,
            rot,
            scale
          );
          const group = this.root.createElementNS(ns, 'g');
          group.setAttribute('data-track', track);
          const meanEl = this.root.createElementNS(ns, 'path');
          meanEl.setAttribute('class', 'plasmid-gc-mean');
          meanEl.setAttribute('d', meanPath);
          const aboveEl = this.root.createElementNS(ns, 'path');
          aboveEl.setAttribute('class', `${classPrefix}-above`);
          aboveEl.setAttribute('fill-rule', 'evenodd');
          aboveEl.setAttribute('d', abovePath);
          const belowEl = this.root.createElementNS(ns, 'path');
          belowEl.setAttribute('class', `${classPrefix}-below`);
          belowEl.setAttribute('fill-rule', 'evenodd');
          belowEl.setAttribute('d', belowPath);
          group.append(aboveEl, belowEl, meanEl);
          el.plasmidMapGC.append(group);
        };

        if (ringCount === 1) {
          const amp = Math.min(11, Math.max(4, availableBand * 0.42));
          const baseR = innerFloor + availableBand / 2;
          if (this.showGC) appendRing(profile, baseR, amp, 'plasmid-gc', 'gc-content');
          else appendRing({ bins: profile.skewBins, mean: 0 }, baseR, amp, 'plasmid-gc-skew', 'gc-skew', 1);
        } else {
          const ringGap = 4;
          const perRing = Math.max(8, (availableBand - ringGap) / 2);
          const amp = Math.min(9.5, Math.max(3.5, perRing * 0.44));
          const skewBaseR = innerFloor + perRing / 2;
          const gcBaseR = innerFloor + perRing + ringGap + perRing / 2;
          appendRing(profile, gcBaseR, amp, 'plasmid-gc', 'gc-content');
          appendRing({ bins: profile.skewBins, mean: 0 }, skewBaseR, amp, 'plasmid-gc-skew', 'gc-skew', 1);
        }
      } else {
        centerGroup?.removeAttribute('transform');
      }
    }

    // 4. Coordinate scale ticks (placed neatly inside backbone with per-tick clearance)
    if (el.plasmidMapScale) {
      el.plasmidMapScale.replaceChildren();
      if (this.showScale) {
        const { major, minor } = scaleData;
        const tickFrag = this.root.createDocumentFragment();
        const tickOuterR = backboneR;
        const minorInnerR = backboneR - 3.5;
        const majorInnerR = backboneR - 7;

        for (const pos of minor) {
          const angle = this.engine.baseToAngle(pos - 1, length, rot);
          const p1 = this.engine.polarToCartesian(cx, cy, tickOuterR, angle);
          const p2 = this.engine.polarToCartesian(cx, cy, minorInnerR, angle);
          const line = this.root.createElementNS(ns, 'line');
          line.setAttribute('class', 'plasmid-tick-minor');
          line.setAttribute('x1', this.engine.formatCoord(p1.x));
          line.setAttribute('y1', this.engine.formatCoord(p1.y));
          line.setAttribute('x2', this.engine.formatCoord(p2.x));
          line.setAttribute('y2', this.engine.formatCoord(p2.y));
          tickFrag.append(line);
        }

        major.forEach((tick, idx) => {
          const angle = this.engine.baseToAngle(tick.pos - 1, length, rot);
          const p1 = this.engine.polarToCartesian(cx, cy, tickOuterR + 1.5, angle);
          const p2 = this.engine.polarToCartesian(cx, cy, majorInnerR, angle);
          const line = this.root.createElementNS(ns, 'line');
          line.setAttribute('class', tick.pos === 1 ? 'plasmid-tick-origin' : 'plasmid-tick-major');
          line.setAttribute('x1', this.engine.formatCoord(p1.x));
          line.setAttribute('y1', this.engine.formatCoord(p1.y));
          line.setAttribute('x2', this.engine.formatCoord(p2.x));
          line.setAttribute('y2', this.engine.formatCoord(p2.y));
          tickFrag.append(line);

          const lp = this.engine.polarToCartesian(cx, cy, majorTickRadii[idx], angle);
          const text = this.root.createElementNS(ns, 'text');
          text.setAttribute('class', tick.pos === 1 ? 'plasmid-tick-label is-origin' : 'plasmid-tick-label');
          text.setAttribute('x', this.engine.formatCoord(lp.x));
          text.setAttribute('y', this.engine.formatCoord(lp.y));
          text.setAttribute('text-anchor', 'middle');
          text.setAttribute('dominant-baseline', 'central');
          text.textContent = tick.label;
          tickFrag.append(text);
        });
        el.plasmidMapScale.append(tickFrag);
      }
    }

    // 5. Concentric track guide rings (for type / functional layouts), directional feature arrows & splice connectors
    if (el.plasmidMapTrackGuides) {
      el.plasmidMapTrackGuides.replaceChildren();
      const guides = laneLayout.trackGuides || [];
      if (guides.length > 0) {
        const guideFrag = this.root.createDocumentFragment();
        for (const guide of guides) {
          const ring = this.root.createElementNS(ns, 'circle');
          ring.setAttribute('class', 'plasmid-track-guide');
          ring.setAttribute('cx', String(cx));
          ring.setAttribute('cy', String(cy));
          ring.setAttribute('r', this.engine.formatCoord(guide.radius));
          ring.dataset.trackKey = guide.key;
          const title = this.root.createElementNS(ns, 'title');
          title.textContent = this._t(guide.label);
          ring.append(title);
          guideFrag.append(ring);
        }
        el.plasmidMapTrackGuides.append(guideFrag);
      }
    }

    const featureFrag = this.root.createDocumentFragment();
    const connectorFrag = this.root.createDocumentFragment();
    const inlineFrag = this.root.createDocumentFragment();
    const anchors = new Map();
    // In shared-ring layouts (backbone, type, functional), draw longer features beneath
    // shorter ones (and keep selected features on top) so nested features stay clickable.
    const sharedRingLayout = ['backbone', 'type', 'functional'].includes(this.featureLayout);
    const drawOrder = featureInfo.map((info, visibleIndex) => ({
      info,
      visibleIndex,
      selected: this.selectedFeature === info.entry.feature ? 1 : 0,
    }));
    if (sharedRingLayout) {
      drawOrder.sort(
        (a, b) =>
          a.selected - b.selected ||
          b.info.entry.totalLength - a.info.entry.totalLength ||
          a.visibleIndex - b.visibleIndex
      );
    }
    for (const { visibleIndex, info } of drawOrder) {
      const { entry, color, spans, inline } = info;
      const lane = laneLayout.laneMap.get(visibleIndex);
      if (!lane) continue;
      anchors.set(entry.index, lane);
      if (inline) {
        const group = this.createArcLabel({
          ...inline,
          radius: lane.midR,
          fill: this.engine.contrastTextColor(color.fill),
        });
        group.dataset.feature = String(entry.index);
        group.setAttribute('pointer-events', 'none');
        inlineFrag.append(group);
      }
      const map = { length, cx, cy, rot };
      const headIndex = entry.direction === 'reverse' ? 0 : spans.length - 1;
      spans.forEach((segment, i) => {
        featureFrag.append(this.createMapFeatureGlyph(entry, segment, lane, map, color, i === headIndex));
      });

      entry.segments.forEach((seg, segIdx) => {
        // Draw intron/splice connector between non-origin-adjacent segments
        if (segIdx < entry.segments.length - 1) {
          const nextSeg = entry.segments[segIdx + 1];
          const isOriginBridge = seg.end === length && nextSeg.start === 1;
          if (!isOriginBridge && nextSeg.start > seg.end + 1) {
            const conn = this.root.createElementNS(ns, 'path');
            conn.setAttribute('class', 'plasmid-intron-connector');
            conn.setAttribute(
              'd',
              this.engine.arcPath(seg.end, nextSeg.start - seg.end - 1, length, lane.midR, cx, cy, rot)
            );
            connectorFrag.append(conn);
          }
        }
      });
    }

    el.plasmidMapFeatures?.replaceChildren(featureFrag);
    el.plasmidMapInlineLabels?.replaceChildren(inlineFrag);
    el.plasmidMapConnectors?.replaceChildren(connectorFrag);

    // 6. Bound primers and their labels
    if (el.plasmidMapPrimers) {
      el.plasmidMapPrimers.replaceChildren();
      if (this.showPrimers && this.primers.length) {
        const primerFrag = this.root.createDocumentFragment();
        this.primers.forEach((primer, idx) => {
          const lane = primerLayout.laneMap.get(idx);
          if (!lane) return;
          const dir = primer.strand === -1 ? 'reverse' : 'forward';
          const selected = primer.source.id != null && this.browser.selectedPrimer?.id === primer.source.id;
          const color = primer.color || (dir === 'reverse' ? '#0d9488' : '#7c3aed');
          const path = this.root.createElementNS(ns, 'path');
          path.setAttribute('class', selected ? 'plasmid-primer-arrow is-selected' : 'plasmid-primer-arrow');
          path.setAttribute('fill', color);
          path.setAttribute(
            'd',
            this.engine.primerHalfArrowPath({
              start0: primer.start - 1,
              span: primer.end - primer.start + 1,
              length,
              radius: lane.innerR,
              direction: dir,
              cx,
              cy,
              rotationDeg: rot,
            })
          );
          path.dataset.primer = String(idx);
          const title = this.root.createElementNS(ns, 'title');
          title.textContent = `${primer.name} (${dir === 'reverse' ? '−' : '+'}) · ${primer.start}–${primer.end}`;
          path.append(title);
          primerFrag.append(path);
        });
        el.plasmidMapPrimers.append(primerFrag);
      }
    }

    const anchorLane = item =>
      item.kind === 'primer' ? primerLayout.laneMap.get(item.primerIndex) : anchors.get(item.featureIndex);
    for (const item of labelCandidates) item.anchorR = anchorLane(item).outerR;
    const namesFrag = this.root.createDocumentFragment();
    const leaders = this.root.createDocumentFragment();
    for (const item of namesLayout.placed) {
      const group = this.createArcLabel({ ...item, font: nameFont });
      group.setAttribute('class', 'plasmid-callout plasmid-track-name');
      group.classList.toggle('is-selected', item.selected);
      group.setAttribute('aria-label', item.fullText);
      if (item.kind === 'primer') group.dataset.primer = String(item.primerIndex);
      else {
        group.dataset.feature = String(item.featureIndex);
        group.dataset.segment = String(item.segment);
      }
      const lane = anchorLane(item);
      const outside = item.radius > lane.outerR;
      const origin = this.engine.polarToCartesian(cx, cy, outside ? lane.outerR : lane.innerR, item.angle);
      const end = this.engine.polarToCartesian(
        cx,
        cy,
        item.radius + (outside ? -1 : 1) * (nameFont / 2 + 1),
        item.angle
      );
      const line = this.root.createElementNS(ns, 'line');
      line.setAttribute('class', 'plasmid-leader-line');
      line.style.setProperty('--plasmid-callout-color', item.color);
      line.setAttribute('x1', origin.x);
      line.setAttribute('y1', origin.y);
      line.setAttribute('x2', end.x);
      line.setAttribute('y2', end.y);
      leaders.append(line);
      namesFrag.append(group);
    }
    el.plasmidMapConnectors?.append(leaders);
    el.plasmidMapNames?.replaceChildren(namesFrag);

    // 7. Restriction enzyme cut ticks & callout candidates
    const enzymeTickNodes = new Map();
    let shownMapEnzymeCount = 0;
    if (el.plasmidMapEnzymes) {
      el.plasmidMapEnzymes.replaceChildren();
      if (this.showEnzymes && this.enzymes.length) {
        const enzFrag = this.root.createDocumentFragment();
        const stemFrag = this.root.createDocumentFragment();
        const tickInnerR = enzymeBand.innerR;
        const tickOuterR = enzymeBand.outerR;
        const drawStems = tickInnerR > backboneR + 4;
        const maxMapEnzymes = this.enzymePrefs?.maxMapEnzymes ?? 24;
        const mapEnzymes = this._selectMapEnzymes(maxMapEnzymes);
        shownMapEnzymeCount = mapEnzymes.length;

        for (const entry of mapEnzymes) {
          const isDigest = this.digestEnzymeNames.has(entry.name);
          const isSelected = this.selectedEnzymeName === entry.name;
          entry.sites.forEach((site, siteIndex) => {
            const angle = this.engine.baseToAngle(site.topCut0, length, rot);
            const p1 = this.engine.polarToCartesian(cx, cy, tickInnerR, angle);
            const p2 = this.engine.polarToCartesian(cx, cy, tickOuterR, angle);
            const line = this.root.createElementNS(ns, 'line');
            const cls = ['plasmid-enzyme-tick'];
            if (entry.isUnique) cls.push('is-unique');
            if (isDigest) cls.push('is-digest');
            if (isSelected) cls.push('is-selected');
            line.setAttribute('class', cls.join(' '));
            line.setAttribute('x1', this.engine.formatCoord(p1.x));
            line.setAttribute('y1', this.engine.formatCoord(p1.y));
            line.setAttribute('x2', this.engine.formatCoord(p2.x));
            line.setAttribute('y2', this.engine.formatCoord(p2.y));
            line.dataset.enzyme = entry.name;
            line.dataset.siteIndex = String(siteIndex);
            const title = this.root.createElementNS(ns, 'title');
            title.textContent = `${entry.name} (${entry.pattern}) · ${site.cutPos.toLocaleString()}`;
            line.append(title);
            enzFrag.append(line);

            let stem = null;
            if (drawStems) {
              const p0 = this.engine.polarToCartesian(cx, cy, backboneR, angle);
              stem = this.root.createElementNS(ns, 'line');
              const stemCls = ['plasmid-enzyme-stem'];
              if (entry.isUnique) stemCls.push('is-unique');
              if (isDigest) stemCls.push('is-digest');
              if (isSelected) stemCls.push('is-selected');
              stem.setAttribute('class', stemCls.join(' '));
              stem.setAttribute('x1', this.engine.formatCoord(p0.x));
              stem.setAttribute('y1', this.engine.formatCoord(p0.y));
              stem.setAttribute('x2', this.engine.formatCoord(p1.x));
              stem.setAttribute('y2', this.engine.formatCoord(p1.y));
              stemFrag.append(stem);
            }
            enzymeTickNodes.set(`${entry.name}:${siteIndex}`, { tick: line, stem });

            if (this.showEnzymeLabels) {
              labelCandidates.push({
                kind: 'enzyme',
                enzymeName: entry.name,
                siteIndex,
                cutPos: site.cutPos,
                isUnique: entry.isUnique,
                isDigest,
                selected: isSelected,
                text: `${entry.name} (${site.cutPos.toLocaleString()})`,
                angle,
                anchorR: tickOuterR,
                priority: (isSelected ? 90000 : 0) + (isDigest ? 50000 : 0) + (entry.isUnique ? 300 : 100),
              });
            }
          });
        }
        if (drawStems) el.plasmidMapConnectors?.append(stemFrag);
        el.plasmidMapEnzymes.append(enzFrag);
      }
    }

    // 8. Anti-collision radial callout labels
    const isRadialLayout = this.displaySettings.enzymeLabelLayout === 'radial';
    const radialRadiusOffset = isRadialLayout
      ? this.engine.normalizeEnzymeLabelRadiusOffset(this.displaySettings.enzymeLabelRadiusOffset)
      : 0;
    const viewBoxPad = radialRadiusOffset > 0 ? radialRadiusOffset : 0;
    this._viewBoxPad = viewBoxPad;
    el.plasmidMap?.setAttribute(
      'viewBox',
      `${-viewBoxPad} ${-viewBoxPad} ${PlasmidView.VIEWBOX_W + viewBoxPad * 2} ${PlasmidView.VIEWBOX_H + viewBoxPad * 2}`
    );
    if (el.plasmidMapLabels) {
      el.plasmidMapLabels.replaceChildren();
      if (el.plasmidLabelCount) el.plasmidLabelCount.hidden = true;
      if (labelCandidates.length || namesLayout.dropped.length) {
        const effectiveCandidates = isRadialLayout
          ? this.engine.groupColocatedEnzymeCandidates(labelCandidates)
          : labelCandidates;
        const labelRadius = Math.max(cursor + 4, 170);
        const placed = this.engine.computeRadialLabels(effectiveCandidates, {
          cx,
          cy,
          labelRadius,
          enzymeLabelLayout: this.displaySettings.enzymeLabelLayout,
          enzymeLabelRadiusOffset: radialRadiusOffset,
          minY: 16 - viewBoxPad,
          maxY: 444 + viewBoxPad,
          minGap: Number(Font) + 3,
          maxPerSide: this.labelLimit(this.zoom),
          elbowLength: 8,
          leftEdge: 8 - viewBoxPad,
          rightEdge: 632 + viewBoxPad,
        });
        if (this.showEnzymeLabels && enzymeTickNodes.size) {
          const labeledEnzymes = new Set();
          for (const item of placed) {
            if (item.kind !== 'enzyme') continue;
            if (Array.isArray(item.members) && item.members.length) {
              for (const member of item.members) {
                labeledEnzymes.add(`${member.enzymeName}:${member.siteIndex}`);
              }
            } else {
              labeledEnzymes.add(`${item.enzymeName}:${item.siteIndex}`);
            }
          }
          for (const [key, nodes] of enzymeTickNodes.entries()) {
            if (!labeledEnzymes.has(key)) {
              nodes.tick.classList.add('is-unlabeled');
              nodes.stem?.classList.add('is-unlabeled');
            }
          }
        }
        const enzymesTruncated =
          this.showEnzymes && shownMapEnzymeCount > 0 && shownMapEnzymeCount < this.enzymes.length;
        if (el.plasmidLabelCount && (placed.length < effectiveCandidates.length || namesLayout.dropped.length)) {
          el.plasmidLabelCount.hidden = false;
          el.plasmidLabelCount.textContent = enzymesTruncated
            ? this._t(
                'Showing {{shown}} of {{total}} labels ({{shownEnzymes}} of {{totalEnzymes}} enzymes on map).',
                {
                  shown: placed.length + namesLayout.placed.length,
                  total: effectiveCandidates.length + nameCandidates.length,
                  shownEnzymes: shownMapEnzymeCount,
                  totalEnzymes: this.enzymes.length,
                }
              )
            : this._t('Showing {{shown}} of {{total}} labels. Search to prioritize matches.', {
                shown: placed.length + namesLayout.placed.length,
                total: effectiveCandidates.length + nameCandidates.length,
              });
        } else if (el.plasmidLabelCount && enzymesTruncated) {
          el.plasmidLabelCount.hidden = false;
          el.plasmidLabelCount.textContent = this._t(
            'Showing {{shown}} of {{total}} enzymes on map (change limit in Enzymes Preferences).',
            {
              shown: shownMapEnzymeCount,
              total: this.enzymes.length,
            }
          );
        }
        const fitLabelText = (rawText, maxPx, fontSize) => {
          if (this.engine.estimateTextWidth(rawText, fontSize) <= maxPx) return rawText;
          let lo = 3;
          let hi = rawText.length;
          while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2);
            if (this.engine.estimateTextWidth(rawText.slice(0, mid) + '…', fontSize) <= maxPx) lo = mid;
            else hi = mid - 1;
          }
          return rawText.slice(0, Math.max(3, lo)) + '…';
        };
        const appendRadialEnzymeSpans = (textEl, item, maxPx, fontSize) => {
          const isRight = item.textAnchor === 'start';
          const posStr = item.posText || '';
          const fullFits = this.engine.estimateTextWidth(item.text, fontSize) <= maxPx;
          if (!fullFits) {
            textEl.textContent = fitLabelText(item.text, maxPx, fontSize);
            return;
          }
          const makeSpan = (cls, content) => {
            const span = this.root.createElementNS(ns, 'tspan');
            span.setAttribute('class', cls);
            span.textContent = content;
            return span;
          };
          const appendMembers = () => {
            item.members.forEach((member, idx) => {
              if (idx > 0) textEl.append(makeSpan('plasmid-callout-sep', ' - '));
              const cls = ['plasmid-callout-enzyme-name'];
              if (member.isUnique) cls.push('is-unique');
              if (member.isDigest) cls.push('is-digest');
              if (member.selected) cls.push('is-selected');
              const span = makeSpan(cls.join(' '), member.enzymeName);
              span.dataset.enzyme = member.enzymeName;
              span.dataset.siteIndex = String(member.siteIndex);
              textEl.append(span);
            });
          };
          if (isRight) {
            appendMembers();
            if (posStr) textEl.append(makeSpan('plasmid-callout-pos', ` ${posStr}`));
          } else {
            if (posStr) textEl.append(makeSpan('plasmid-callout-pos', `${posStr} `));
            appendMembers();
          }
        };
        const labelFrag = this.root.createDocumentFragment();
        for (const item of placed) {
          const g = this.root.createElementNS(ns, 'g');
          const classes = ['plasmid-callout'];
          if (item.kind === 'enzyme') classes.push('is-enzyme');
          if (item.kind === 'primer') classes.push('is-primer');
          if (item.isUnique) classes.push('is-unique');
          if (item.isDigest) classes.push('is-digest');
          if (item.selected) classes.push('is-selected');
          if (isRadialLayout) classes.push('is-radial');
          g.setAttribute('class', classes.join(' '));
          if (item.kind === 'feature') {
            this.figure.position(item, this.features[item.featureIndex]);
            g.dataset.feature = String(item.featureIndex);
            g.dataset.segment = String(item.segment);
          } else if (item.kind === 'enzyme') {
            g.dataset.enzyme = item.enzymeName;
            g.dataset.siteIndex = String(item.siteIndex);
          } else if (item.kind === 'primer') {
            g.dataset.primer = String(item.primerIndex);
          }

          const poly = this.root.createElementNS(ns, 'polyline');
          const lineClasses = ['plasmid-leader-line'];
          if (item.kind === 'enzyme') lineClasses.push('is-enzyme');
          if (item.isUnique) lineClasses.push('is-unique');
          if (item.selected) lineClasses.push('is-selected');
          if (isRadialLayout) lineClasses.push('is-radial');
          poly.setAttribute('class', lineClasses.join(' '));
          poly.setAttribute('points', item.points);
          if (item.color) {
            poly.style.setProperty('--plasmid-callout-color', item.color);
          }

          const text = this.root.createElementNS(ns, 'text');
          const textClasses = ['plasmid-callout-text'];
          if (item.kind === 'enzyme') textClasses.push('is-enzyme');
          if (item.kind === 'primer') textClasses.push('is-primer');
          if (item.isUnique) textClasses.push('is-unique');
          if (item.isDigest) textClasses.push('is-digest');
          if (item.selected) textClasses.push('is-selected');
          if (isRadialLayout) textClasses.push('is-radial');
          text.setAttribute('class', textClasses.join(' '));
          text.setAttribute('x', this.engine.formatCoord(item.textX));
          text.setAttribute('y', this.engine.formatCoord(item.y));
          text.setAttribute('text-anchor', item.textAnchor);
          text.setAttribute('dominant-baseline', 'central');
          text.style.fontSize = Font + 'px';
          text.style.fontFamily = this.figure.family;
          const space = item.textAnchor === 'start' ? 634 + viewBoxPad - item.textX : item.textX - (6 - viewBoxPad);
          if (isRadialLayout && item.kind === 'enzyme' && Array.isArray(item.members) && item.members.length) {
            appendRadialEnzymeSpans(text, item, Math.max(24, space), Number(Font));
          } else {
            text.textContent = fitLabelText(item.text, Math.max(24, space), Number(Font));
          }
          g.setAttribute('aria-label', item.fullText || item.text);

          g.append(poly, text);
          labelFrag.append(g);
        }
        el.plasmidMapLabels.append(labelFrag);
      } else if (
        el.plasmidLabelCount &&
        this.showEnzymes &&
        shownMapEnzymeCount > 0 &&
        shownMapEnzymeCount < this.enzymes.length
      ) {
        el.plasmidLabelCount.hidden = false;
        el.plasmidLabelCount.textContent = this._t(
          'Showing {{shown}} of {{total}} enzymes on map (change limit in Enzymes Preferences).',
          {
            shown: shownMapEnzymeCount,
            total: this.enzymes.length,
          }
        );
      }
    }

    if (this.matchSet) {
      for (const node of el.plasmidMap.querySelectorAll('[data-feature]')) {
        node.classList.add(this.matchSet.has(Number(node.dataset.feature)) ? 'is-match' : 'is-muted');
      }
    }
    this.renderDigestArc();
    this.renderUnsavedDiffOverlay();
    this.renderQueuedActions();
  }

  invalidateAnalysisCaches() {
    this._enzymeCacheKey = null;
    this._enzymeCountsCacheKey = null;
    this._gcProfileCacheKey = null;
    this._seqStatsCacheKey = null;
  }

  renderUnsavedDiffOverlay() {
    const container = this.elements.plasmidMapUnsavedDiff;
    if (!container) return;
    container.replaceChildren();
    if (!this.active || !this.circular || !this.sequenceLength) return;

    const spans = this.browser.directEditSession?.getDiffSpans?.(this.chromosome);
    if (!Array.isArray(spans) || !spans.length) return;

    const length = this.sequenceLength;
    const { CENTER_X: cx, CENTER_Y: cy, BACKBONE_R: r, SVG_NS: ns } = PlasmidView;
    const frag = this.root.createDocumentFragment();
    for (const diff of spans) {
      if (diff.kind === 'delete_anchor') {
        const angle = this.engine.baseToAngle(Math.max(0, diff.start1 - 1), length, this.rotationDeg);
        const p1 = this.engine.polarToCartesian(cx, cy, r - 6, angle);
        const p2 = this.engine.polarToCartesian(cx, cy, r + 6, angle);
        const tick = this.root.createElementNS(ns, 'line');
        tick.setAttribute('class', 'plasmid-diff-anchor');
        tick.setAttribute('x1', this.engine.formatCoord(p1.x));
        tick.setAttribute('y1', this.engine.formatCoord(p1.y));
        tick.setAttribute('x2', this.engine.formatCoord(p2.x));
        tick.setAttribute('y2', this.engine.formatCoord(p2.y));
        tick.dataset.unsavedDiff = diff.kind;
        tick.dataset.diffLabel = diff.label || 'Deletion';
        tick.dataset.diffRange = `${diff.start1.toLocaleString()} bp`;
        const title = this.root.createElementNS(ns, 'title');
        title.textContent = `Unsaved: ${diff.label || 'Deletion'} @ ${diff.start1.toLocaleString()} bp`;
        tick.append(title);
        frag.append(tick);
      } else {
        const rawSpan = Math.max(1, diff.end1 - diff.start1 + 1);
        const minVisualSpan = Math.min(length, Math.max(rawSpan, length * 0.01));
        const start0 = (((diff.start1 - 1 - (minVisualSpan - rawSpan) / 2) % length) + length) % length;
        const arc = this.root.createElementNS(ns, 'path');
        arc.setAttribute('class', `plasmid-diff-arc is-${diff.kind}`);
        arc.setAttribute('d', this.engine.arcPath(start0, minVisualSpan, length, r, cx, cy, this.rotationDeg));
        arc.dataset.unsavedDiff = diff.kind;
        arc.dataset.diffLabel = diff.label || diff.kind;
        arc.dataset.diffRange = `${diff.start1.toLocaleString()}–${diff.end1.toLocaleString()} bp`;
        const title = this.root.createElementNS(ns, 'title');
        title.textContent = `Unsaved: ${diff.label || diff.kind} (${diff.start1.toLocaleString()}–${diff.end1.toLocaleString()} bp)`;
        arc.append(title);
        frag.append(arc);
      }
    }
    container.append(frag);
  }

  cloneDisplaySettings(settings = this.displaySettings) {
    if (!settings || typeof settings !== 'object') return null;
    return {
      ...settings,
      trackOrder: Array.isArray(settings.trackOrder) ? [...settings.trackOrder] : undefined,
    };
  }

  captureViewState(viewState = this.viewState || this.browser?.viewManager?.getCurrentViewState?.()) {
    const hiddenFeatureTypesByRecord = {};
    const filters = viewState ? this.featureFiltersByView?.get?.(viewState) : null;
    if (filters?.records) {
      for (const [chr, types] of filters.records) {
        hiddenFeatureTypesByRecord[chr] = [...types];
      }
    }
    const activeChr = this.chromosome || this.browser?.currentChromosome;
    if (
      activeChr &&
      this.hiddenFeatureTypes instanceof Set &&
      (!viewState || !this.viewState || this.viewState === viewState || filters?.records?.get?.(activeChr) === this.hiddenFeatureTypes)
    ) {
      hiddenFeatureTypesByRecord[activeChr] = [...this.hiddenFeatureTypes];
    }

    return {
      rotationDeg: Number.isFinite(this.rotationDeg) ? this.rotationDeg : 0,
      zoom: Number.isFinite(this.zoom) ? this.zoom : 1,
      pan: {
        x: Number.isFinite(this.pan?.x) ? this.pan.x : 0,
        y: Number.isFinite(this.pan?.y) ? this.pan.y : 0,
      },
      displaySettings: this.cloneDisplaySettings(this.displaySettings),
      activeTab: this.activeTab || 'enzymes',
      featureSearch: typeof this.featureSearch === 'string' ? this.featureSearch : '',
      featureTypeFilter: typeof this.featureTypeFilter === 'string' ? this.featureTypeFilter : 'all',
      enzymeSet: this.enzymeSet !== undefined ? this.enzymeSet : 'unique-cutters',
      enzymePreset: typeof this.enzymePreset === 'string' ? this.enzymePreset : 'unique-cutters',
      enzymeCutFilter: typeof this.enzymeCutFilter === 'string' ? this.enzymeCutFilter : '1',
      enzymeSearch: typeof this.enzymeSearch === 'string' ? this.enzymeSearch : '',
      customEnzymeNames: this.customEnzymeNames ? [...this.customEnzymeNames] : [],
      userSelectedEnzymeSet: Boolean(this._userSelectedEnzymeSet),
      digestEnzymeNames: this.digestEnzymeNames ? [...this.digestEnzymeNames] : [],
      highlightedFragmentIndex: Number.isInteger(this.highlightedFragmentIndex) ? this.highlightedFragmentIndex : -1,
      selectedEnzymeName: this.selectedEnzymeName || null,
      figureOptions: this.figure?.options ? { ...this.figure.options } : null,
      hiddenFeatureTypesByRecord,
    };
  }

  cloneViewState(state) {
    if (!state || typeof state !== 'object') return this.captureViewState();
    const hiddenFeatureTypesByRecord = {};
    if (state.hiddenFeatureTypesByRecord && typeof state.hiddenFeatureTypesByRecord === 'object') {
      for (const [chr, types] of Object.entries(state.hiddenFeatureTypesByRecord)) {
        if (Array.isArray(types)) hiddenFeatureTypesByRecord[chr] = [...types];
      }
    }
    return {
      rotationDeg: Number.isFinite(state.rotationDeg) ? state.rotationDeg : 0,
      zoom: Number.isFinite(state.zoom) ? state.zoom : 1,
      pan: {
        x: Number.isFinite(state.pan?.x) ? state.pan.x : 0,
        y: Number.isFinite(state.pan?.y) ? state.pan.y : 0,
      },
      displaySettings: state.displaySettings
        ? this.cloneDisplaySettings(state.displaySettings)
        : this.cloneDisplaySettings(this.displaySettings),
      activeTab: typeof state.activeTab === 'string' ? state.activeTab : 'enzymes',
      featureSearch: typeof state.featureSearch === 'string' ? state.featureSearch : '',
      featureTypeFilter: typeof state.featureTypeFilter === 'string' ? state.featureTypeFilter : 'all',
      enzymeSet: state.enzymeSet !== undefined ? state.enzymeSet : 'unique-cutters',
      enzymePreset: typeof state.enzymePreset === 'string' ? state.enzymePreset : 'unique-cutters',
      enzymeCutFilter: typeof state.enzymeCutFilter === 'string' ? state.enzymeCutFilter : '1',
      enzymeSearch: typeof state.enzymeSearch === 'string' ? state.enzymeSearch : '',
      customEnzymeNames: Array.isArray(state.customEnzymeNames) ? [...state.customEnzymeNames] : [],
      userSelectedEnzymeSet: Boolean(state.userSelectedEnzymeSet),
      digestEnzymeNames: Array.isArray(state.digestEnzymeNames) ? [...state.digestEnzymeNames] : [],
      highlightedFragmentIndex: Number.isInteger(state.highlightedFragmentIndex) ? state.highlightedFragmentIndex : -1,
      selectedEnzymeName: state.selectedEnzymeName || null,
      figureOptions: state.figureOptions && typeof state.figureOptions === 'object' ? { ...state.figureOptions } : null,
      hiddenFeatureTypesByRecord,
    };
  }

  saveViewState(viewState = this.viewState || this.browser?.viewManager?.getCurrentViewState?.()) {
    if (!viewState) return null;
    viewState.plasmidState = this.captureViewState(viewState);
    viewState._plasmidSelectedFeature = this.selectedFeature || null;
    return viewState.plasmidState;
  }

  _syncRotationControls() {
    const el = this.elements || {};
    const label = `${Math.round(this.rotationDeg || 0) % 360}°`;
    if (el.plasmidRotateReset) el.plasmidRotateReset.textContent = label;
    if (el.plasmidMapRotateInput && document.activeElement !== el.plasmidMapRotateInput) {
      el.plasmidMapRotateInput.value = label;
    }
  }

  _syncZoomControls() {
    const el = this.elements || {};
    const { MIN_ZOOM, MAX_ZOOM } = PlasmidView;
    const zoom = Number.isFinite(this.zoom) ? this.zoom : 1;
    const label = `${Math.round(zoom * 100)}%`;
    if (el.plasmidZoomReset) el.plasmidZoomReset.textContent = label;
    if (el.plasmidMapZoomInput && document.activeElement !== el.plasmidMapZoomInput) {
      el.plasmidMapZoomInput.value = label;
    }
    for (const button of [el.plasmidZoomIn, el.plasmidMapZoomIn]) {
      if (button) button.disabled = zoom === MAX_ZOOM;
    }
    for (const button of [el.plasmidZoomOut, el.plasmidMapZoomOut]) {
      if (button) button.disabled = zoom === MIN_ZOOM;
    }
    this._updateMapTransform?.();
  }

  _syncAnalysisTabUI(tabName) {
    const valid = ['enzymes', 'digest', 'primers'];
    const resolved = valid.includes(tabName) ? tabName : 'enzymes';
    this.activeTab = resolved;
    const el = this.elements || {};
    el.plasmidAnalysisSection?.querySelectorAll('[data-plasmid-tab]').forEach(btn => {
      const active = btn.dataset.plasmidTab === resolved;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    if (el.plasmidPanelEnzymes) el.plasmidPanelEnzymes.hidden = resolved !== 'enzymes';
    if (el.plasmidPanelDigest) el.plasmidPanelDigest.hidden = resolved !== 'digest';
    if (el.plasmidPanelPrimers) el.plasmidPanelPrimers.hidden = resolved !== 'primers';
  }

  _syncEnzymeControls() {
    const el = this.elements || {};
    if (el.plasmidEnzymePreset) {
      const customOption = el.plasmidEnzymePreset.querySelector?.('option[value="custom"]');
      if (customOption) customOption.hidden = this.enzymeSet !== 'custom';
      const targetVal = this.enzymePreset || this.enzymeSet || 'unique-cutters';
      if ([...(el.plasmidEnzymePreset.options || [])].some(opt => opt.value === targetVal)) {
        el.plasmidEnzymePreset.value = targetVal;
      }
    }
    if (el.plasmidEnzymeMaxCuts && Object.hasOwn(PlasmidView.ENZYME_CUT_RANGES, this.enzymeCutFilter)) {
      el.plasmidEnzymeMaxCuts.value = this.enzymeCutFilter;
    }
    if (el.plasmidEnzymeSearch) el.plasmidEnzymeSearch.value = this.enzymeSearch || '';
    if (this.engine && el.plasmidEnzymeFilterButton) {
      this._syncEnzymeFilterTriggerLabel?.();
    }
  }

  restoreViewState(viewState) {
    if (!viewState) return;
    if (this._rotationFrame !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._rotationFrame);
      this._rotationFrame = null;
    }
    this._clearMapGestures?.();

    const state = viewState.plasmidState;
    if (state && typeof state === 'object') {
      const rawDeg = Number.isFinite(state.rotationDeg) ? state.rotationDeg : 0;
      this.rotationDeg = ((rawDeg % 360) + 360) % 360;
      const { MIN_ZOOM, MAX_ZOOM } = PlasmidView;
      const rawZoom = Number.isFinite(state.zoom) ? state.zoom : 1;
      this.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(rawZoom * 100) / 100));
      this.pan = {
        x: Number.isFinite(state.pan?.x) ? state.pan.x : 0,
        y: Number.isFinite(state.pan?.y) ? state.pan.y : 0,
      };
      this._syncRotationControls();
      this._syncZoomControls();

      if (state.figureOptions && this.figure?.fields?.Preset && typeof this.figure.setOptions === 'function') {
        this.figure.setOptions(state.figureOptions);
        this.figure.sync?.();
      }
      if (state.displaySettings && this.engine) {
        this.applyDisplaySettings(state.displaySettings, { save: false, skipRender: true });
      }
      this._syncAnalysisTabUI(state.activeTab || 'enzymes');
      this.featureSearch = typeof state.featureSearch === 'string' ? state.featureSearch : '';
      if (this.elements?.plasmidFeatureSearch) this.elements.plasmidFeatureSearch.value = this.featureSearch;
      this.featureTypeFilter = typeof state.featureTypeFilter === 'string' ? state.featureTypeFilter : 'all';

      this.enzymeSet = state.enzymeSet !== undefined ? state.enzymeSet : 'unique-cutters';
      this.enzymePreset = typeof state.enzymePreset === 'string' ? state.enzymePreset : 'unique-cutters';
      this.enzymeCutFilter =
        typeof state.enzymeCutFilter === 'string' && Object.hasOwn(PlasmidView.ENZYME_CUT_RANGES, state.enzymeCutFilter)
          ? state.enzymeCutFilter
          : '1';
      this.enzymeSearch = typeof state.enzymeSearch === 'string' ? state.enzymeSearch : '';
      this.customEnzymeNames = new Set(Array.isArray(state.customEnzymeNames) ? state.customEnzymeNames : []);
      this._userSelectedEnzymeSet = Boolean(state.userSelectedEnzymeSet);
      this.digestEnzymeNames = new Set(Array.isArray(state.digestEnzymeNames) ? state.digestEnzymeNames : []);
      this.highlightedFragmentIndex = Number.isInteger(state.highlightedFragmentIndex)
        ? state.highlightedFragmentIndex
        : -1;
      this.selectedEnzymeName = state.selectedEnzymeName || null;
      this._syncEnzymeControls();

      const sequences = this.browser?.currentSequence;
      const chromosome = this.browser?.currentChromosome;
      if (this.featureFiltersByView) {
        let filters = this.featureFiltersByView.get(viewState);
        if (!filters || filters.sequences !== sequences) {
          const records = new Map();
          if (state.hiddenFeatureTypesByRecord && typeof state.hiddenFeatureTypesByRecord === 'object') {
            for (const [chr, types] of Object.entries(state.hiddenFeatureTypesByRecord)) {
              if (Array.isArray(types)) records.set(chr, new Set(types));
            }
          }
          filters = { sequences, records };
          this.featureFiltersByView.set(viewState, filters);
        }
        if (chromosome) {
          if (!filters.records.has(chromosome)) {
            const persistedHidden = state.hiddenFeatureTypesByRecord?.[chromosome];
            filters.records.set(
              chromosome,
              new Set(Array.isArray(persistedHidden) ? persistedHidden : PlasmidView.DEFAULT_HIDDEN_FEATURE_TYPES)
            );
          }
          this.hiddenFeatureTypes = filters.records.get(chromosome);
        }
      }
    }

    this.selectedFeature = viewState._plasmidSelectedFeature || null;
    this._enzymeCacheKey = null;
    this._enzymeCountsCacheKey = null;
    this._needsViewRender = true;
  }

  inheritFeatureFilters(sourceViewState, targetViewState) {
    if (!targetViewState) return;
    const sourceFilters = sourceViewState ? this.featureFiltersByView.get(sourceViewState) : null;
    const records = new Map();
    if (sourceFilters?.records) {
      for (const [chromosome, types] of sourceFilters.records) {
        records.set(chromosome, new Set(types));
      }
    }
    const chromosome = this.browser.currentChromosome;
    if (chromosome) {
      records.set(chromosome, new Set(this.hiddenFeatureTypes));
    }
    this.featureFiltersByView.set(targetViewState, {
      sequences: this.browser.currentSequence,
      records,
    });
    if (!targetViewState.plasmidState) {
      targetViewState.plasmidState = this.captureViewState(targetViewState);
    } else if (targetViewState.plasmidState.hiddenFeatureTypesByRecord) {
      for (const [chr, types] of records) {
        targetViewState.plasmidState.hiddenFeatureTypesByRecord[chr] = [...types];
      }
    }
  }

  setFeatureVisibility(visible, type = null) {
    const types = type === null ? new Set(this.features.map(entry => entry.type)) : [type];
    for (const key of types) {
      if (visible) this.hiddenFeatureTypes.delete(key);
      else this.hiddenFeatureTypes.add(key);
    }
    // Keep focus on the triggering button, including during keyboard navigation.
    for (const host of [this.elements.plasmidMapLegend, this.elements.plasmidFeatureControls]) {
      for (const button of host?.querySelectorAll('[data-plasmid-feature-type]') || []) {
        button.setAttribute('aria-pressed', String(!this.hiddenFeatureTypes.has(button.dataset.plasmidFeatureType)));
      }
    }
    this._hideTooltip();
    this.renderMapLayers();
  }

  renderLegend() {
    const legend = this.elements.plasmidMapLegend;
    if (!legend) return;
    const frag = this.root.createDocumentFragment();

    if (this.colorMode === 'strand') {
      const items = [
        { cls: 'plasmid-forward', label: this._t('Forward') },
        { cls: 'plasmid-reverse', label: this._t('Reverse') },
        { cls: 'plasmid-unknown', label: this._t('Unknown strand') },
      ];
      for (const item of items) {
        const li = this.root.createElement('li');
        li.className = item.cls;
        li.textContent = item.label;
        frag.append(li);
      }
    }
    const controls = this.root.createDocumentFragment();
    const colorsByType = new Map();
    for (const entry of this.features) {
      if (!colorsByType.has(entry.type)) colorsByType.set(entry.type, new Set());
      colorsByType.get(entry.type).add(this.getFeaturePaint(entry).fill);
    }
    for (const [type, colors] of colorsByType) {
      const li = this.root.createElement('li');
      li.className = 'plasmid-legend-swatch-item';
      const button = this.root.createElement('button');
      button.type = 'button';
      button.className = 'plasmid-legend-toggle';
      button.dataset.plasmidFeatureType = type;
      button.setAttribute('aria-pressed', String(!this.hiddenFeatureTypes.has(type)));
      const dot = this.root.createElement('span');
      dot.className = 'plasmid-legend-dot';
      if (this.colorMode === 'type') {
        const swatches = [...colors].slice(0, 3);
        dot.style.background = swatches.length === 1 ? swatches[0] : `linear-gradient(90deg, ${swatches.join(', ')})`;
      }
      button.append(dot, this.root.createTextNode(type));
      controls.append(button.cloneNode(true));
      li.append(button);
      frag.append(li);
    }
    legend.replaceChildren(frag);
    this.elements.plasmidFeatureControls?.replaceChildren(controls);
  }

  updateSelectionOverlay(previewRange = null) {
    if (!this.active || !this.circular) return;
    const length = this.sequenceLength;
    const ranges = [];
    const selection = this.browser.currentSequenceSelection;
    if (this._dragState?.moved) {
      ranges.push(this._getBackboneDragRange(this._dragState));
    } else if (previewRange && previewRange.span > 0) {
      ranges.push(previewRange);
    } else if (
      selection &&
      selection.active !== false &&
      (!selection.chromosome || selection.chromosome === this.chromosome)
    ) {
      const rawSegments =
        Array.isArray(selection.segments) && selection.segments.length
          ? selection.segments
          : Number.isFinite(Number(selection.start)) && Number.isFinite(Number(selection.end))
            ? [
                {
                  start: Number(selection.start) + (selection.coordinateSystem === 'zero-based-inclusive' ? 1 : 0),
                  end: Number(selection.end) + (selection.coordinateSystem === 'zero-based-inclusive' ? 1 : 0),
                },
              ]
            : [];
      for (const { start, end } of rawSegments) {
        const startPos = Math.max(1, Math.min(start, end));
        const endPos = Math.min(length, Math.max(start, end));
        if (endPos < startPos) continue;
        const span = endPos - startPos + 1;
        const previous = ranges.at(-1);
        if (previous && (previous.start0 + previous.span) % length === startPos - 1) {
          previous.span += span;
        } else {
          ranges.push({ start0: startPos - 1, span });
        }
      }
    }
    const { CENTER_X: cx, CENTER_Y: cy, BACKBONE_R: r } = PlasmidView;
    const arcs = ranges.map(({ start0, span }) =>
      this.engine.arcPath(start0, span, length, r, cx, cy, this.rotationDeg)
    );
    const arcPath = arcs.join(' ');
    const boundHalfLength = this.selectionStyle === 'minimal' ? 7.5 : 9;
    const bounds = ranges.flatMap(({ start0, span }) =>
      span >= length
        ? []
        : [this._backboneTick(start0, boundHalfLength), this._backboneTick(start0 + span, boundHalfLength)]
    );
    this.elements.plasmidSelectionHalo?.setAttribute('d', arcPath);
    this.elements.plasmidSelectionArc?.setAttribute('d', arcPath);
    this.elements.plasmidSelectionBounds?.setAttribute('d', bounds.join(' '));

    const cursorPos = !this._dragState?.moved ? (this.browser.sequenceUtils?.getCursorPosition?.() ?? -1) : -1;
    const cursorPath =
      Number.isInteger(cursorPos) &&
      cursorPos >= 0 &&
      cursorPos <= length &&
      !ranges.length &&
      !this._hasQueuedPointActionAt(cursorPos)
        ? this._backboneTick(cursorPos === length ? 0 : cursorPos, 10)
        : '';
    this.elements.plasmidInsertionCursor?.setAttribute('d', cursorPath);
  }

  _hasQueuedPointActionAt(offset) {
    const actionManager = this.browser.actionManager;
    const actions = actionManager?.actions;
    if (!Array.isArray(actions) || !actions.length || !this.sequenceLength) return false;
    const genomeSource = actionManager.getCurrentGenomeSource?.();
    const normalized = offset === this.sequenceLength ? 0 : offset;
    return (
      !this.browser.directEditSession?.editMode && this.showEdits &&
      actions.some(action => {
        if (action.genomeSource && genomeSource && action.genomeSource !== genomeSource) return false;
        if (!actionManager.isInsertionPointAction?.(action)) return false;
        const coords = actionManager.getActionCoordinates?.(action);
        if (!coords || coords.chromosome !== this.chromosome) return false;
        const actionOffset = Math.max(0, Math.min(this.sequenceLength, coords.start - 1));
        return (actionOffset === this.sequenceLength ? 0 : actionOffset) === normalized;
      })
    );
  }

  _getPointActionInsertLength(actionManager, action) {
    const rawDelta = actionManager?.getActionLengthDelta?.(action);
    if (Number.isFinite(rawDelta) && rawDelta > 0) return Math.round(rawDelta);
    if (action.type === 'insert_sequence') {
      const seq =
        actionManager?.getActionInsertSequence?.(action) ??
        action.metadata?.insertSequence ??
        action.parameters?.sequence ??
        '';
      return typeof seq === 'string' ? seq.length : 0;
    }
    if (action.type === 'paste_sequence') {
      const clipboard = actionManager?.getClipboardForAction?.(action);
      const seq = clipboard?.sequence ?? action.metadata?.insertSequence ?? action.parameters?.sequence ?? '';
      return typeof seq === 'string' ? seq.length : 0;
    }
    return 0;
  }

  _computeInsertionLengthScale(insertLength, sequenceLength) {
    if (!insertLength || insertLength <= 0) return 0;
    const ratio = insertLength / Math.max(1, sequenceLength || 1);
    return Math.min(1, Math.log10(1 + ratio * 40) / Math.log10(41));
  }

  _appendPointInsertionMarker(g, { kind, angle, insertLength, isRC, style, slot }) {
    const { CENTER_X: cx, CENTER_Y: cy, BACKBONE_R: r, SVG_NS: ns } = PlasmidView;
    const fmt = v => this.engine.formatCoord(v);
    const scale = this._computeInsertionLengthScale(insertLength, this.sequenceLength);
    const badgeText = insertLength > 0 ? `+${insertLength.toLocaleString()} bp${isRC ? ' RC' : ''}` : '+';
    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    const tx = -uy;
    const ty = ux;

    if (style === 'pill') {
      const stemLen = 9 + scale * 7 + slot * 18;
      const base = this.engine.polarToCartesian(cx, cy, r, angle);
      const tip = this.engine.polarToCartesian(cx, cy, r + stemLen, angle);

      const pillHeight = 13.5 + scale * 2;
      const textWidth = badgeText.length * 4.7 + 12;
      const pillWidth = Math.max(textWidth, 34 + scale * 28);
      const pillCx = tip.x + ux * (pillWidth / 2);
      const pillCy = tip.y + uy * (pillHeight / 2);
      const pillX = pillCx - pillWidth / 2;
      const pillY = pillCy - pillHeight / 2;
      const pillR = pillHeight / 2;

      const pin = this.root.createElementNS(ns, 'line');
      pin.setAttribute('class', `plasmid-queued-action-pin is-${kind}`);
      pin.setAttribute('x1', fmt(base.x));
      pin.setAttribute('y1', fmt(base.y));
      pin.setAttribute('x2', fmt(pillCx));
      pin.setAttribute('y2', fmt(pillCy));

      const anchor = this.root.createElementNS(ns, 'circle');
      anchor.setAttribute('class', `plasmid-queued-action-anchor is-${kind}`);
      anchor.setAttribute('cx', fmt(base.x));
      anchor.setAttribute('cy', fmt(base.y));
      anchor.setAttribute('r', '2.1');

      const clipId = `plasmidPillClip-${g.dataset.actionOrder || slot}`;
      const clipPath = this.root.createElementNS(ns, 'clipPath');
      clipPath.setAttribute('id', clipId);
      const clipRect = this.root.createElementNS(ns, 'rect');
      clipRect.setAttribute('x', fmt(pillX));
      clipRect.setAttribute('y', fmt(pillY));
      clipRect.setAttribute('width', fmt(pillWidth));
      clipRect.setAttribute('height', fmt(pillHeight));
      clipRect.setAttribute('rx', fmt(pillR));
      clipRect.setAttribute('ry', fmt(pillR));
      clipPath.append(clipRect);

      const pillBg = this.root.createElementNS(ns, 'rect');
      pillBg.setAttribute('class', `plasmid-queued-action-pill-bg is-${kind}`);
      pillBg.setAttribute('x', fmt(pillX));
      pillBg.setAttribute('y', fmt(pillY));
      pillBg.setAttribute('width', fmt(pillWidth));
      pillBg.setAttribute('height', fmt(pillHeight));
      pillBg.setAttribute('rx', fmt(pillR));
      pillBg.setAttribute('ry', fmt(pillR));

      const meterW = Math.max(4, pillWidth * (0.14 + 0.86 * scale));
      const meter = this.root.createElementNS(ns, 'rect');
      meter.setAttribute('class', `plasmid-queued-action-pill-meter is-${kind}`);
      meter.setAttribute('clip-path', `url(#${clipId})`);
      meter.setAttribute('x', fmt(pillX));
      meter.setAttribute('y', fmt(pillY));
      meter.setAttribute('width', fmt(meterW));
      meter.setAttribute('height', fmt(pillHeight));

      const pill = this.root.createElementNS(ns, 'rect');
      pill.setAttribute('class', `plasmid-queued-action-pill is-${kind}`);
      pill.setAttribute('x', fmt(pillX));
      pill.setAttribute('y', fmt(pillY));
      pill.setAttribute('width', fmt(pillWidth));
      pill.setAttribute('height', fmt(pillHeight));
      pill.setAttribute('rx', fmt(pillR));
      pill.setAttribute('ry', fmt(pillR));

      const text = this.root.createElementNS(ns, 'text');
      text.setAttribute('class', `plasmid-queued-action-pill-text is-${kind}`);
      text.setAttribute('x', fmt(pillCx));
      text.setAttribute('y', fmt(pillCy));
      text.setAttribute('text-anchor', 'middle');
      text.setAttribute('dominant-baseline', 'central');
      text.textContent = badgeText;

      g.append(clipPath, pin, anchor, pillBg, meter, pill, text);
      return;
    }

    // Default: refined outward omega insertion loop scaled by inserted fragment length
    const baseR = r + slot * 12;
    const backbonePt = this.engine.polarToCartesian(cx, cy, r, angle);
    const base = this.engine.polarToCartesian(cx, cy, baseR, angle);
    const loopHeight = 11 + scale * 17;
    const loopHalfW = 5 + scale * 10;

    const pt = (dr, dt) => `${fmt(base.x + ux * dr + tx * dt)},${fmt(base.y + uy * dr + ty * dt)}`;
    const loopD =
      `M ${fmt(base.x)},${fmt(base.y)} ` +
      `C ${pt(loopHeight * 0.18, -loopHalfW * 0.55)} ${pt(loopHeight * 0.92, -loopHalfW * 1.12)} ${pt(loopHeight, 0)} ` +
      `C ${pt(loopHeight * 0.92, loopHalfW * 1.12)} ${pt(loopHeight * 0.18, loopHalfW * 0.55)} ${fmt(base.x)},${fmt(base.y)} Z`;

    if (slot > 0) {
      const stem = this.root.createElementNS(ns, 'line');
      stem.setAttribute('class', `plasmid-queued-action-pin is-${kind}`);
      stem.setAttribute('x1', fmt(backbonePt.x));
      stem.setAttribute('y1', fmt(backbonePt.y));
      stem.setAttribute('x2', fmt(base.x));
      stem.setAttribute('y2', fmt(base.y));
      g.append(stem);
    }

    const loop = this.root.createElementNS(ns, 'path');
    loop.setAttribute('class', `plasmid-queued-action-loop is-${kind}`);
    loop.setAttribute('d', loopD);
    loop.dataset.loopHeight = fmt(loopHeight);
    loop.dataset.loopWidth = fmt(loopHalfW * 2);

    const anchor = this.root.createElementNS(ns, 'circle');
    anchor.setAttribute('class', `plasmid-queued-action-anchor is-${kind}`);
    anchor.setAttribute('cx', fmt(backbonePt.x));
    anchor.setAttribute('cy', fmt(backbonePt.y));
    anchor.setAttribute('r', '2.1');

    const labelPos = this.engine.polarToCartesian(cx, cy, baseR + loopHeight + 6, angle);
    const labelEl = this.root.createElementNS(ns, 'text');
    labelEl.setAttribute('class', `plasmid-queued-action-label is-${kind}`);
    labelEl.setAttribute('x', fmt(labelPos.x));
    labelEl.setAttribute('y', fmt(labelPos.y));
    const anchorMode = Math.abs(ux) < 0.28 ? 'middle' : ux > 0 ? 'start' : 'end';
    labelEl.setAttribute('text-anchor', anchorMode);
    labelEl.setAttribute('dominant-baseline', 'central');
    labelEl.textContent = badgeText;

    g.append(loop, anchor, labelEl);
  }

  // Bind each link to the queued snapshot. The live clipboard may already describe another fragment.
  _appendPasteLink(group, clip, target, isPoint, isRC, genomeSource, lane) {
    if (!clip || !['copy', 'cut'].includes(clip.type)) return false;
    if ((clip.genomeSource ?? null) !== (genomeSource ?? null)) return false;
    const { chromosome, start, end, strand } = clip;
    const length = this.sequenceLength;
    if (
      chromosome !== this.chromosome ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 1 ||
      end < start ||
      end > length
    ) {
      return false;
    }

    const { CENTER_X: cx, CENTER_Y: cy, BACKBONE_R: r, SVG_NS: ns } = PlasmidView;
    const angle = offset => this.engine.baseToAngle(offset, length, this.rotationDeg);
    const from = angle((start - 1 + end) / 2);
    const to = angle(isPoint ? target.start - 1 : (target.start - 1 + target.end) / 2);
    const delta = Math.atan2(Math.sin(to - from), Math.cos(to - from));
    const mid = from + delta / 2;
    const radius = r - 38 - (lane % 4) * 10;
    const point = (a, distance, tangent = 0) => {
      const x = cx + Math.cos(a) * distance - Math.sin(a) * tangent;
      const y = cy + Math.sin(a) * distance + Math.cos(a) * tangent;
      return [this.engine.formatCoord(x), this.engine.formatCoord(y)];
    };
    const link = this.root.createElementNS(ns, 'g');
    link.setAttribute('class', `plasmid-paste-link is-${clip.type}${isRC ? ' is-rc' : ''}`);
    const add = (tag, name, attrs) => {
      const element = this.root.createElementNS(ns, tag);
      element.setAttribute('class', `plasmid-paste-${name}`);
      for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
      link.append(element);
      return element;
    };

    // Follow the shorter inner arc, keeping the map title clear even for opposite sites.
    // For nearby endpoints use a hairpin so the two legs remain distinguishable.
    const source = point(from, r - 6);
    const dest = point(to, r - 11);
    const sign = Math.sign(delta) || 1;
    const path =
      Math.abs(delta) < 0.48
        ? `M ${source} C ${point(from, radius, -14 * sign)} ${point(mid, radius, -16 * sign)} ${point(mid, radius)}
         S ${point(to, radius, 14 * sign)} ${dest}`
        : `M ${source} Q ${point(from, radius)} ${point(from + sign * 0.12, radius)}
         A ${radius} ${radius} 0 0 ${delta > 0 ? 1 : 0} ${point(to - sign * 0.12, radius)}
         Q ${point(to, radius)} ${dest}`;
    add('path', 'route', { d: path });
    add('circle', 'source', { cx: source[0], cy: source[1], r: 3 });
    add('path', 'arrow', { d: `M ${point(to, r - 4)} L ${point(to, r - 13, 4)} L ${point(to, r - 13, -4)} Z` });
    const [x, y] = point(mid, radius);
    add('text', 'direction', { x, y, 'text-anchor': 'middle', 'dominant-baseline': 'central' }).textContent = isRC
      ? 'RC'
      : 'FWD';
    group.prepend(link);
    const operation = this._t(clip.type === 'cut' ? 'Cut' : 'Copy');
    const direction = this._t(isRC ? 'Reverse-complement paste' : 'Forward paste');
    const sourceRange = `${start.toLocaleString()}–${end.toLocaleString()} (${strand === '-' ? '−' : '+'})`;
    group.dataset.actionRange = `${operation} ${sourceRange} → ${direction} · ${group.dataset.actionRange}`;
    return true;
  }

  showProductPreview(preview) {
    const host = this.elements.plasmidProductPreview;
    if (!host) return;
    host.replaceChildren();
    host.hidden = !preview || !this.active || !this.circular;
    if (host.hidden) return;
    const close = this.root.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', this._t('Dismiss'));
    close.onclick = () => this.showProductPreview(null);
    host.append(preview.cloneNode(true), close);
  }

  _appendEditStep(group, order, offset, occupied) {
    const { CENTER_X: cx, CENTER_Y: cy, BACKBONE_R: r, SVG_NS: ns } = PlasmidView;
    const angle = this.engine.baseToAngle(offset, this.sequenceLength, this.rotationDeg);
    const width = Math.max(13, String(order).length * 5 + 5);
    let point;
    // Keep the insertion stem and paste arrow clear, staggering nearby steps along the rim.
    for (let slot = 0; slot <= occupied.length; slot++) {
      const shift = (slot % 2 ? -1 : 1) * (11 + Math.floor(slot / 2) * 17);
      point = this.engine.polarToCartesian(cx, cy, r, angle + shift / r);
      if (occupied.every(p => Math.hypot(p.x - point.x, p.y - point.y) > (p.width + width) / 2 + 1)) break;
    }
    occupied.push({ ...point, width });
    const badge = this.root.createElementNS(ns, 'g');
    badge.setAttribute('class', 'plasmid-edit-step');
    badge.setAttribute('transform', `translate(${point.x} ${point.y})`);
    const anchor = this.engine.polarToCartesian(cx, cy, r, angle);
    const leader = this.root.createElementNS(ns, 'line');
    leader.setAttribute('x2', anchor.x - point.x);
    leader.setAttribute('y2', anchor.y - point.y);
    const rect = this.root.createElementNS(ns, 'rect');
    rect.setAttribute('x', -width / 2);
    rect.setAttribute('y', -6.5);
    rect.setAttribute('width', width);
    rect.setAttribute('height', 13);
    rect.setAttribute('rx', 6.5);
    const text = this.root.createElementNS(ns, 'text');
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('dominant-baseline', 'central');
    text.textContent = String(order);
    badge.append(leader, rect, text);
    group.append(badge);
  }

  renderQueuedActions() {
    const container = this.elements.plasmidMapActions;
    if (!container) return;
    container.replaceChildren();
    if (!this.active || !this.circular || !this.sequenceLength) return;

    const actionManager = this.browser.actionManager;
    const actions = actionManager?.actions;
    if (this.browser.directEditSession?.editMode || !this.showEdits || !Array.isArray(actions) || !actions.length) {
      this.updateSelectionOverlay();
      return;
    }

    const genomeSource = actionManager.getCurrentGenomeSource?.();
    const length = this.sequenceLength;
    const { CENTER_X: cx, CENTER_Y: cy, BACKBONE_R: r, SVG_NS: ns } = PlasmidView;
    const style = this.insertionStyle === 'pill' ? 'pill' : 'loop';
    const pointSlots = new Map();
    const occupied = [];
    let pasteLane = 0;
    const kindMap = {
      cut_sequence: 'cut',
      delete_sequence: 'delete',
      copy_sequence: 'copy',
      paste_sequence: 'paste',
      insert_sequence: 'insert',
      replace_sequence: 'replace',
      sequence_edit: 'edit',
    };
    const labelMap = {
      cut_sequence: 'Cut',
      delete_sequence: 'Delete',
      copy_sequence: 'Copy',
      paste_sequence: 'Paste',
      insert_sequence: 'Insert',
      replace_sequence: 'Replace',
      sequence_edit: 'Edit',
    };

    const frag = this.root.createDocumentFragment();
    actions.forEach((action, index) => {
      if (action.genomeSource && genomeSource && action.genomeSource !== genomeSource) return;
      const coords = actionManager.getActionCoordinates?.(action);
      if (!coords || coords.chromosome !== this.chromosome) return;

      const kind = kindMap[action.type] || 'edit';
      const label = labelMap[action.type] || action.type;
      const isPoint = Boolean(actionManager.isInsertionPointAction?.(action));
      const g = this.root.createElementNS(ns, 'g');
      g.setAttribute('class', `plasmid-queued-action is-${kind}`);
      g.dataset.queuedAction = String(action.id ?? index + 1);
      g.dataset.actionOrder = String(index + 1);
      g.dataset.actionLabel = label;

      const flags = action.metadata ?? {};
      const isRC =
        kind === 'paste' &&
        (actionManager.isReverseComplementRequested?.(flags) ??
          Boolean(flags.reverseComplement ?? flags.reverse_complement ?? action.parameters?.reverseComplement));
      if (isPoint) {
        const insertLength = this._getPointActionInsertLength(actionManager, action);
        g.dataset.insertLength = String(insertLength);
        g.dataset.insertionStyle = style;
        g.dataset.actionRange =
          insertLength > 0
            ? `+${insertLength.toLocaleString()} bp${isRC ? ' (RC)' : ''} @ ${coords.start.toLocaleString()} bp`
            : `${coords.start.toLocaleString()} bp`;

        const offset = Math.max(0, Math.min(length, coords.start - 1));
        const slotKey = offset === length ? 0 : offset;
        const slot = pointSlots.get(slotKey) || 0;
        pointSlots.set(slotKey, slot + 1);
        const angle = this.engine.baseToAngle(slotKey, length, this.rotationDeg);
        this._appendPointInsertionMarker(g, { kind, angle, insertLength, isRC, style, slot });
      } else {
        const startPos = Math.max(1, Math.min(length, coords.start));
        const endPos = Math.max(startPos, Math.min(length, coords.end));
        const span = endPos - startPos + 1;
        g.dataset.actionRange = `${coords.start.toLocaleString()}–${coords.end.toLocaleString()} (${(coords.end - coords.start + 1).toLocaleString()} bp)`;
        const minVisualSpan = Math.min(length, Math.max(span, length * 0.008));
        const visualStart0 = (((startPos - 1 - (minVisualSpan - span) / 2) % length) + length) % length;
        const arc = this.root.createElementNS(ns, 'path');
        arc.setAttribute('class', `plasmid-queued-action-arc is-${kind}`);
        arc.setAttribute('d', this.engine.arcPath(visualStart0, minVisualSpan, length, r, cx, cy, this.rotationDeg));
        g.append(arc);
      }

      if (
        kind === 'paste' &&
        this._appendPasteLink(g, action.metadata?.clipboardData, coords, isPoint, isRC, genomeSource, pasteLane)
      ) {
        pasteLane++;
      }

      this._appendEditStep(g, index + 1, isPoint ? coords.start - 1 : (coords.start - 1 + coords.end) / 2, occupied);
      const title = this.root.createElementNS(ns, 'title');
      title.textContent = `#${index + 1} ${label} · ${g.dataset.actionRange}`;
      g.append(title);
      frag.append(g);
    });

    container.append(frag);
    this.updateSelectionOverlay();
  }

  _backboneTick(offset, halfLength) {
    const { CENTER_X: cx, CENTER_Y: cy, BACKBONE_R: radius } = PlasmidView;
    const angle = this.engine.baseToAngle(offset, this.sequenceLength, this.rotationDeg);
    const point = r => {
      const { x, y } = this.engine.polarToCartesian(cx, cy, r, angle);
      return `${this.engine.formatCoord(x)},${this.engine.formatCoord(y)}`;
    };
    return `M ${point(radius - halfLength)} L ${point(radius + halfLength)}`;
  }

  renderDigestArc() {
    const el = this.elements.plasmidDigestArc;
    if (!el) return;
    const length = this.sequenceLength || 0;
    const frag = this.digestResult?.fragments?.[this.highlightedFragmentIndex];
    if (!frag || !length) {
      el.setAttribute('d', '');
      return;
    }
    const r = (this._outerContentR || PlasmidView.BACKBONE_R + 14) + 5;
    const d = frag.segments
      .map(s =>
        this.engine.arcPath(
          s.start - 1,
          s.end - s.start + 1,
          length,
          r,
          PlasmidView.CENTER_X,
          PlasmidView.CENTER_Y,
          this.rotationDeg
        )
      )
      .join(' ');
    el.setAttribute('d', d);
  }

  renderTypeFilters() {
    const container = this.elements.plasmidTypeFilters;
    if (!container) return;
    const counts = new Map();
    for (const entry of this.features) {
      counts.set(entry.type, (counts.get(entry.type) || 0) + 1);
    }
    if (counts.size <= 1) {
      container.replaceChildren();
      return;
    }

    const frag = this.root.createDocumentFragment();
    const makeChip = (typeKey, label, count) => {
      const btn = this.root.createElement('button');
      btn.type = 'button';
      btn.className = `plasmid-type-chip${this.featureTypeFilter === typeKey ? ' is-active' : ''}`;
      btn.textContent = `${label} (${count})`;
      btn.addEventListener('click', () => {
        this.featureTypeFilter = typeKey;
        for (const chip of container.children) {
          chip.classList.toggle('is-active', chip === btn);
          chip.setAttribute('aria-pressed', String(chip === btn));
        }

        this.renderFeatureList();
        this.renderMapLayers();
      });
      btn.setAttribute('aria-pressed', String(this.featureTypeFilter === typeKey));
      return btn;
    };

    frag.append(makeChip('all', this._t('All'), this.features.length));
    const sortedTypes = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    for (const [typeName, count] of sortedTypes) {
      frag.append(makeChip(typeName, typeName, count));
    }
    container.replaceChildren(frag);
  }

  renderFeatureList() {
    const select = this.elements.plasmidFeature;
    if (!select) return;

    const query = this.featureSearch;
    const typeFilter = this.featureTypeFilter;
    const matches = this.features.filter(entry => {
      if (typeFilter !== 'all' && entry.type !== typeFilter) return false;
      if (!query) return true;
      const note = entry.feature.qualifiers?.note;
      const noteText = Array.isArray(note) ? note.join(' ') : String(note || '');
      const product = PlasmidView.firstQualifier(entry.feature.qualifiers?.product) || '';
      const haystack = `${entry.shortName} ${entry.type} ${product} ${noteText}`.toLowerCase();
      return haystack.includes(query);
    });

    this.matches = matches;
    this.matchSet = query || typeFilter !== 'all' ? new Set(matches.map(entry => entry.index)) : null;
    this.updateMatchControls();
    const placeholderText = matches.length
      ? 'Choose an annotation to inspect'
      : this.features.length
        ? 'No matching annotations'
        : 'No mapped annotations';
    const placeholder = new Option(this._t(placeholderText), '');
    placeholder.disabled = matches.length > 0;
    const options = matches.map(entry => {
      const location = entry.wrapsOrigin
        ? `${entry.segments[0].start.toLocaleString()}..${entry.segments.at(-1).end.toLocaleString()} ↻`
        : `${entry.segments[0].start.toLocaleString()}–${entry.segments.at(-1).end.toLocaleString()}`;
      return new Option(`${entry.label} · ${location}`, String(entry.index));
    });
    select.disabled = matches.length === 0;
    select.replaceChildren(placeholder, ...options);
    const selected = this.features.indexOf(this.getFeatureEntry(this.selectedFeature));
    select.value =
      selected >= 0 && matches.includes(this.getFeatureEntry(this.selectedFeature)) ? String(selected) : '';
  }

  updateMatchControls() {
    const el = this.elements;
    const matches = this.matches || [];
    const current = this.getFeatureEntry(this.selectedFeature);
    const index = matches.indexOf(current);
    if (el.plasmidMatches) {
      el.plasmidMatches.textContent =
        index < 0 ? this._t('{{count}} matches', { count: matches.length }) : `${index + 1} / ${matches.length}`;
    }
    if (el.plasmidFocus) el.plasmidFocus.disabled = !current;
    for (const button of [el.plasmidPrevious, el.plasmidNext]) if (button) button.disabled = !matches.length;
  }

  stepMatch(direction) {
    const matches = this.matches;
    if (!matches?.length) return;
    const current = matches.indexOf(this.getFeatureEntry(this.selectedFeature));
    const start = current < 0 && direction < 0 ? 0 : current;
    this.focusFeature(matches[(start + direction + matches.length) % matches.length]);
  }

  focusFeature(entry) {
    if (!entry) return;
    if (this.hiddenFeatureTypes.delete(entry.type)) this.renderLegend();
    const span = PlasmidView.featureGlyphSpans(entry, this.sequenceLength).reduce((a, b) => (a.span >= b.span ? a : b));
    const angle = (-360 * (span.start - 1 + span.span / 2)) / this.sequenceLength;
    const delta = ((((angle - this.rotationDeg) % 360) + 540) % 360) - 180;
    this.pan = { x: 0, y: 0 };
    this.setZoom(this.figure.options.AutoZoom ? 1.5 : this.zoom);
    if (this.zoom > 1.1) {
      this.pan.y = (this.zoom - 1) * PlasmidView.BACKBONE_R;
      this._updateMapTransform();
    }
    this.selectFeature(entry, entry.segments[span.index], { redraw: !delta });
    this.setRotation(angle);
    const stage = this.elements.plasmidMap;
    this.focusAnimation?.cancel();
    if (delta && stage?.animate && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      this.focusAnimation = stage.animate([{ rotate: `${-delta}deg` }, { rotate: '0deg' }], {
        duration: 220,
        easing: 'ease-out',
      });
    }
  }

  _syncEnzymeSelectionUI() {
    const el = this.elements;
    const selectedCount = this.digestEnzymeNames.size;
    if (el.plasmidRunDigestBtn) {
      el.plasmidRunDigestBtn.hidden = selectedCount === 0;
      el.plasmidRunDigestBtn.textContent = this._t('Virtual Digest ({{count}})', { count: selectedCount });
    }
    if (el.plasmidClearDigestBtn) el.plasmidClearDigestBtn.hidden = selectedCount === 0;
    if (el.plasmidTabCountDigest) el.plasmidTabCountDigest.textContent = String(selectedCount);

    el.plasmidEnzymeList?.querySelectorAll('[data-enzyme-row]').forEach(row => {
      const name = row.dataset.enzymeRow;
      row.classList.toggle('is-selected', this.selectedEnzymeName === name);
      const cb = row.querySelector('input[type="checkbox"]');
      if (cb) cb.checked = this.digestEnzymeNames.has(name);
    });
  }

  renderEnzymeList() {
    const list = this.elements.plasmidEnzymeList;
    const status = this.elements.plasmidEnzymeStatus;

    this._syncEnzymeSelectionUI();
    if (status) {
      const maxMapEnzymes = this.enzymePrefs?.maxMapEnzymes ?? 24;
      status.textContent =
        maxMapEnzymes > 0 && this.enzymes.length > maxMapEnzymes
          ? this._t('{{count}} enzymes match ({{shown}} shown on map)', {
              count: this.enzymes.length,
              shown: maxMapEnzymes,
            })
          : this._t('{{count}} enzymes match', { count: this.enzymes.length });
    }
    if (!list) return;

    if (!this.enzymes.length) {
      const empty = this.root.createElement('p');
      empty.className = 'plasmid-empty-state';
      empty.textContent = this._t('No matching restriction sites found on this record.');
      list.replaceChildren(empty);
      return;
    }

    const frag = this.root.createDocumentFragment();
    const visible = this.enzymes.slice(0, 120);
    for (const entry of visible) {
      const row = this.root.createElement('div');
      const isChecked = this.digestEnzymeNames.has(entry.name);
      const isSelected = this.selectedEnzymeName === entry.name;
      row.className = `plasmid-enzyme-row${isSelected ? ' is-selected' : ''}${entry.isUnique ? ' is-unique' : ''}`;
      row.dataset.enzymeRow = entry.name;

      const head = this.root.createElement('div');
      head.className = 'plasmid-enzyme-head';

      const checkLabel = this.root.createElement('label');
      checkLabel.className = 'plasmid-enzyme-check';
      const checkbox = this.root.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = isChecked;
      checkbox.setAttribute('aria-label', this._t('Include {{name}} in digest', { name: entry.name }));
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) this.digestEnzymeNames.add(entry.name);
        else this.digestEnzymeNames.delete(entry.name);
        this.updateDigest();
        this._syncEnzymeSelectionUI();
        this.renderMapLayers();
      });
      const nameEl = this.root.createElement('strong');
      nameEl.textContent = entry.name;
      const patternEl = this.root.createElement('code');
      patternEl.className = 'plasmid-motif';
      patternEl.textContent = entry.pattern;
      checkLabel.append(checkbox, nameEl, patternEl);

      const badges = this.root.createElement('span');
      badges.className = 'plasmid-enzyme-badges';
      const ovBadge = this.root.createElement('span');
      ovBadge.className = `plasmid-ov-badge plasmid-ov-${entry.overhangType === 'blunt' ? 'blunt' : entry.overhangType === "3'_overhang" ? '3p' : '5p'}`;
      ovBadge.textContent =
        entry.overhangType === 'blunt' ? 'Blunt' : entry.overhangType === "3'_overhang" ? '3′' : '5′';
      const cutBadge = this.root.createElement('span');
      cutBadge.className = `plasmid-cut-badge${entry.isUnique ? ' is-unique' : ''}`;
      cutBadge.textContent = `${entry.cuts}×`;
      badges.append(ovBadge, cutBadge);

      head.append(checkLabel, badges);

      const sitesBar = this.root.createElement('div');
      sitesBar.className = 'plasmid-site-pills';
      entry.sites.slice(0, 8).forEach((site, idx) => {
        const btn = this.root.createElement('button');
        btn.type = 'button';
        btn.className = 'plasmid-site-pill';
        btn.textContent = `${site.cutPos.toLocaleString()}${site.wrapsOrigin ? ' ↻' : ''}`;
        btn.title = `${entry.name} ${site.start}–${site.end}`;
        btn.addEventListener('click', () => this.selectEnzymeSite(entry.name, idx));
        sitesBar.append(btn);
      });
      if (entry.sites.length > 8) {
        const more = this.root.createElement('span');
        more.className = 'plasmid-muted-text';
        more.textContent = `+${entry.sites.length - 8}`;
        sitesBar.append(more);
      }

      row.append(head, sitesBar);
      frag.append(row);
    }
    list.replaceChildren(frag);
  }

  selectEnzymeSite(enzymeName, siteIndex = 0) {
    this.selectedEnzymeName = enzymeName;
    const entry = this.enzymes.find(e => e.name === enzymeName);
    const site = entry?.sites?.[siteIndex] || entry?.sites?.[0];
    this.renderMapLayers();
    this._syncEnzymeSelectionUI();
    if (site && site.segments?.length) {
      this.navigateToSegment(site.segments[0]);
    }
  }

  updateDigest() {
    const el = this.elements;
    const seq = this.sequences?.[this.chromosome] || '';
    const length = seq.length || 0;
    const names = Array.from(this.digestEnzymeNames);

    if (el.plasmidTabCountDigest) el.plasmidTabCountDigest.textContent = String(names.length);

    if (el.plasmidDigestEnzymes) {
      el.plasmidDigestEnzymes.replaceChildren(
        ...names.map(name => {
          const chip = this.root.createElement('span');
          chip.className = 'plasmid-digest-chip';
          chip.textContent = name;
          const remove = this.root.createElement('button');
          remove.type = 'button';
          remove.className = 'plasmid-chip-remove';
          remove.textContent = '×';
          remove.setAttribute('aria-label', this._t('Remove {{name}}', { name }));
          remove.addEventListener('click', () => {
            this.digestEnzymeNames.delete(name);
            this.highlightedFragmentIndex = -1;
            this.updateDigest();
            this._syncEnzymeSelectionUI();
            this.renderMapLayers();
          });
          chip.append(remove);
          return chip;
        })
      );
    }

    if (!names.length || !length) {
      this.digestResult = null;
      this.highlightedFragmentIndex = -1;
      if (el.plasmidDigestSummary) {
        el.plasmidDigestSummary.textContent = this._t(
          'Select one or more enzymes in the Enzymes tab to simulate a circular restriction digest.'
        );
      }
      if (el.plasmidDigestGel) el.plasmidDigestGel.replaceChildren();
      if (el.plasmidDigestFragments) el.plasmidDigestFragments.replaceChildren();
      this.renderDigestArc();
      return;
    }

    // Re-scan specifically for selected digest enzymes across full circular sequence (unlimited cuts)
    const enzymeMatches = this.engine.findCircularRestrictionSites(seq, {
      enzymeDb: PlasmidView.getEnzymeDb(),
      specificEnzymes: names,
      maxCuts: 0,
      includeZeroCuts: true,
    });
    const allSites = enzymeMatches.flatMap(e => e.sites);
    const digest = this.engine.computeCircularDigest(length, allSites);
    this.digestResult = digest;

    if (el.plasmidDigestSummary) {
      const stateLabel =
        digest.cuts.length === 0
          ? this._t('Uncut circular')
          : digest.cuts.length === 1
            ? this._t('Linearized (1 cut)')
            : this._t('{{cuts}} cuts → {{frags}} fragments', {
                cuts: digest.cuts.length,
                frags: digest.fragments.length,
              });
      el.plasmidDigestSummary.textContent = `${stateLabel} · ${length.toLocaleString()} bp`;
    }

    // Render mini virtual agarose gel
    if (el.plasmidDigestGel) {
      el.plasmidDigestGel.innerHTML = this.engine.buildMiniGelSvg(digest.fragments);
      el.plasmidDigestGel.querySelectorAll('[data-fragment]').forEach(band => {
        band.addEventListener('click', () => this.selectDigestFragment(Number(band.dataset.fragment)));
      });
    }

    // Render fragment table
    if (el.plasmidDigestFragments) {
      const table = this.root.createElement('table');
      table.className = 'plasmid-digest-table';
      const thead = this.root.createElement('thead');
      const headRow = this.root.createElement('tr');
      for (const h of ['#', this._t('Size'), this._t('Coordinates'), this._t('Ends')]) {
        const th = this.root.createElement('th');
        th.textContent = h;
        headRow.append(th);
      }
      thead.append(headRow);
      const tbody = this.root.createElement('tbody');

      digest.fragments.forEach((frag, idx) => {
        const tr = this.root.createElement('tr');
        tr.className = `plasmid-digest-row${this.highlightedFragmentIndex === idx ? ' is-selected' : ''}`;
        const c1 = this.root.createElement('td');
        c1.textContent = String(frag.index);
        const c2 = this.root.createElement('td');
        c2.className = 'plasmid-mono';
        c2.textContent = `${frag.length.toLocaleString()} bp`;
        const c3 = this.root.createElement('td');
        c3.className = 'plasmid-mono';
        c3.textContent = frag.wrapsOrigin
          ? `${frag.start.toLocaleString()}..${frag.end.toLocaleString()} ↻`
          : `${frag.start.toLocaleString()}–${frag.end.toLocaleString()}`;
        const c4 = this.root.createElement('td');
        c4.textContent = frag.leftEnzyme ? `${frag.leftEnzyme} / ${frag.rightEnzyme}` : this._t('Circular');
        tr.append(c1, c2, c3, c4);
        tr.addEventListener('click', () => this.selectDigestFragment(idx));
        tbody.append(tr);
      });

      table.append(thead, tbody);
      el.plasmidDigestFragments.replaceChildren(table);
    }
    this.renderDigestArc();
  }

  selectDigestFragment(index) {
    const frag = this.digestResult?.fragments?.[index];
    if (!frag) return;
    this.highlightedFragmentIndex = index;
    this.renderDigestArc();
    this.elements.plasmidDigestFragments?.querySelectorAll('.plasmid-digest-row').forEach((row, i) => {
      row.classList.toggle('is-selected', i === index);
    });
    if (frag.segments?.length) {
      this.navigateToSegment(frag.segments[0]);
    }
  }

  renderPrimerList() {
    const list = this.elements.plasmidPrimerList;
    const status = this.elements.plasmidPrimerStatus;
    if (status) {
      status.textContent = this._t('{{count}} bound primers', { count: this.primers.length });
    }
    if (!list) return;
    if (!this.primers.length) {
      const empty = this.root.createElement('p');
      empty.className = 'plasmid-empty-state';
      empty.textContent = this._t(
        'No primers bound to this sequence. Use Add Primer or the Primer Library to map oligos.'
      );
      list.replaceChildren(empty);
      return;
    }

    const frag = this.root.createDocumentFragment();
    for (const primer of this.primers) {
      const btn = this.root.createElement('button');
      btn.type = 'button';
      btn.className = 'plasmid-list-row';
      const swatch = this.root.createElement('span');
      swatch.className = 'plasmid-swatch plasmid-swatch-primer';
      const main = this.root.createElement('span');
      main.className = 'plasmid-row-main';
      const title = this.root.createElement('strong');
      title.className = 'plasmid-row-title';
      title.textContent = primer.name;
      const sub = this.root.createElement('span');
      sub.className = 'plasmid-row-sub';
      const tmPart =
        primer.tm != null && Number.isFinite(Number(primer.tm)) ? ` · Tm ${Number(primer.tm).toFixed(1)}°C` : '';
      const mmPart = primer.mismatches > 0 ? ` · ${primer.mismatches} mm` : '';
      sub.textContent = `${primer.strand === -1 ? '←' : '→'} ${primer.start.toLocaleString()}–${primer.end.toLocaleString()}${tmPart}${mmPart}`;
      main.append(title, sub);
      const size = this.root.createElement('span');
      size.className = 'plasmid-row-meta';
      size.textContent = `${(primer.end - primer.start + 1).toLocaleString()} nt`;
      btn.append(swatch, main, size);
      btn.addEventListener('click', () => this.selectPrimer(primer));
      frag.append(btn);
    }
    list.replaceChildren(frag);
  }

  selectPrimer(primer) {
    this.navigateToSegment({ start: primer.start, end: primer.end });
    this.browser.selectPrimer?.(primer.source || primer);
    this.renderMapLayers();
  }

  showLinearFeature(feature) {
    if (this.elements.plasmidView?.hidden || this.elements.plasmidViewBody?.hidden) return;
    const entry = this.getFeatureEntry(feature);
    if (entry && this.selectedFeature !== entry.feature) {
      this.selectFeature(entry, undefined, { syncBrowser: false });
    }
  }

  selectFeature(entry, segment, { syncBrowser = true, redraw = syncBrowser } = {}) {
    const el = this.elements;
    this.selectedFeature = entry?.feature || null;
    const selected = this.features.indexOf(entry);
    if (el.plasmidFeature) el.plasmidFeature.value = selected < 0 ? '' : String(selected);

    this.updateMatchControls();
    this.figure.sync();
    if (redraw) this.renderMapLayers();

    if (!entry || !syncBrowser) return;

    const browser = this.browser;
    if (browser.selectedGene?.gene !== entry.feature) browser.selectGene?.(entry.feature);
    if (segment) this.scrollToBase(segment.start);
    if (typeof browser.scheduleGeneDetailsPanelUpdate === 'function') {
      browser.scheduleGeneDetailsPanelUpdate(entry.feature);
    } else {
      browser.populateGeneDetails?.(entry.feature);
      browser.showGeneDetailsPanel?.();
    }
  }

  deleteSelectedAnnotation(feature = this.selectedFeature) {
    if (!feature) return;
    const entry = this.getFeatureEntry(feature);
    const sourceFeature = entry?.feature || feature;
    const name = entry?.shortName || PlasmidView.featureLabel(sourceFeature);
    if (typeof confirm === 'function') {
      const ok = confirm(this._t('Delete annotation "{{name}}"?', { name }));
      if (!ok) return;
    }

    const list = this.browser.currentAnnotations?.[this.chromosome];
    if (Array.isArray(list)) {
      const idx = list.indexOf(sourceFeature);
      if (idx >= 0) list.splice(idx, 1);
    }
    const userList = this.browser.userDefinedFeatures?.[this.chromosome];
    if (Array.isArray(userList)) {
      const uidx = userList.indexOf(sourceFeature);
      if (uidx >= 0) userList.splice(uidx, 1);
    }

    if ([feature, sourceFeature].includes(this.browser.selectedGene?.gene)) {
      this.browser.clearGeneSelection?.();
    }
    this.selectedFeature = null;
    this.browser.viewManager?.clearAllCache?.();
    this.refresh(true);
    this.browser.refreshTrackDisplay?.();
    this.browser.showNotification(this._t('Deleted annotation "{{name}}".', { name }), 'success');
  }

  navigateToSegment({ start, end }) {
    const browser = this.browser;
    const chromosome = this.chromosome;
    if (browser.currentChromosome !== chromosome || browser.currentSequence !== this.sequences) return;
    if (!this.active) {
      const result = browser.navigationManager.navigateToPosition(chromosome, start, end);
      if (!result.success) {
        browser.showNotification(result.error, 'error');
        return;
      }
    }
    browser.clearSequenceSelection();
    browser.finalizeSequenceSelection(
      { chromosome, position: start, displayPosition: start - 1 },
      { chromosome, position: end, displayPosition: end - 1 }
    );
    browser.sequenceUtils?.restoreSequenceHighlight();
    if (this.active) this.scrollToBase(start);
  }

  scrollToBase(position) {
    this.browser.sequenceUtils?.scrollToPosition(position - 1, 'instant');
  }

  _clientToViewBoxPoint(clientX, clientY) {
    const svg = this.elements.plasmidMap;
    if (!svg) return null;
    const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
    if (ctm && typeof DOMPoint !== 'undefined') {
      return new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    }
    const rect = svg.getBoundingClientRect?.();
    if (!rect || !rect.width || !rect.height) return null;
    const pad = this._viewBoxPad || 0;
    const width = PlasmidView.VIEWBOX_W + pad * 2;
    const height = PlasmidView.VIEWBOX_H + pad * 2;
    const scale = Math.min(rect.width / width, rect.height / height);
    return {
      x: -pad + (clientX - rect.left - (rect.width - width * scale) / 2) / scale,
      y: -pad + (clientY - rect.top - (rect.height - height * scale) / 2) / scale,
    };
  }

  _clientToSvgPoint(clientX, clientY) {
    const point = this._clientToViewBoxPoint(clientX, clientY);
    if (!point) return null;
    const { CENTER_X: cx, CENTER_Y: cy } = PlasmidView;
    return {
      x: cx + (point.x - cx - this.pan.x) / this.zoom,
      y: cy + (point.y - cy - this.pan.y) / this.zoom,
    };
  }

  _clearMapGestures() {
    this._flushRotation();
    this._dragState = null;
    this._mapRotate = null;
    this._mapPan = null;
    this.elements.plasmidMap?.closest('.plasmid-map-stage')?.classList.remove('is-panning', 'is-rotating');
    this._hideTooltip();
  }

  _startMapPan(event) {
    if (event.button !== 0 || this._mapPan || this._mapRotate || this._dragState) {
      return;
    }
    if (event.shiftKey && this.active && this.circular) {
      const point = this._clientToSvgPoint(event.clientX, event.clientY);
      if (!point) return;
      const { CENTER_X: cx, CENTER_Y: cy } = PlasmidView;
      if (Math.hypot(point.x - cx, point.y - cy) < 1) return;
      this._mapRotate = {
        pointerId: event.pointerId,
        startAngle: Math.atan2(point.y - cy, point.x - cx),
        startRotationDeg: this.rotationDeg,
        moved: false,
      };
      event.currentTarget.setPointerCapture?.(event.pointerId);
      event.currentTarget.classList.add('is-rotating');
      event.preventDefault();
      this._hideTooltip();
      return;
    }
    if (
      event.target.closest('#plasmidBackboneHit, [data-feature], [data-enzyme], [data-primer], [data-queued-action]')
    ) {
      return;
    }
    const point = this._clientToViewBoxPoint(event.clientX, event.clientY);
    if (!point) return;
    this._mapPan = { pointerId: event.pointerId, point, pan: { ...this.pan } };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.currentTarget.classList.add('is-panning');
    this._hideTooltip();
  }

  _moveMapPan(event) {
    if (this._mapRotate?.pointerId === event.pointerId) {
      const point = this._clientToSvgPoint(event.clientX, event.clientY);
      if (!point) return;
      const { CENTER_X: cx, CENTER_Y: cy } = PlasmidView;
      const dx = point.x - cx;
      const dy = point.y - cy;
      if (Math.hypot(dx, dy) < 1) return;
      const currentAngle = Math.atan2(dy, dx);
      const deltaDeg = ((currentAngle - this._mapRotate.startAngle) * 180) / Math.PI;
      if (Math.abs(deltaDeg) > 0.25) this._mapRotate.moved = true;
      this.setRotation(this._mapRotate.startRotationDeg + deltaDeg);
      const coord = this.elements.plasmidHoverCoord;
      if (coord) {
        coord.textContent = `${Math.round(this.rotationDeg) % 360}°`;
        coord.hidden = false;
      }
      return;
    }
    const drag = this._mapPan;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const point = this._clientToViewBoxPoint(event.clientX, event.clientY);
    if (!point) return;
    this.pan = {
      x: drag.pan.x + point.x - drag.point.x,
      y: drag.pan.y + point.y - drag.point.y,
    };
    this._updateMapTransform();
  }

  _handleBackbonePointerDown(event) {
    if (
      event.button !== 0 ||
      event.shiftKey ||
      this._dragState ||
      this._mapPan ||
      this._mapRotate ||
      !this.sequenceLength
    ) {
      return;
    }
    const offset = this._pointerBaseOffset(event);
    if (offset === null) return;

    this._dragState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startOffset: offset,
      endOffset: offset,
      moved: false,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.preventDefault();
    this.elements.plasmidBackboneCursor?.setAttribute('d', this._backboneTick(Math.floor(offset), 7));
  }

  _pointerBaseOffset(event) {
    const point = this._clientToSvgPoint(event.clientX, event.clientY);
    if (!point) return null;
    const { CENTER_X: cx, CENTER_Y: cy } = PlasmidView;
    if (Math.hypot(point.x - cx, point.y - cy) < 1) return null;
    return this.engine.pointToBaseOffset(point.x, point.y, cx, cy, this.sequenceLength, this.rotationDeg);
  }

  _moveBackboneSelection(event) {
    const drag = this._dragState;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const offset = this._pointerBaseOffset(event);
    if (offset === null) return;
    const length = this.sequenceLength;
    // Unwrap successive pointer positions to keep the direction through base 1.
    const turns = Math.round((drag.endOffset - offset) / length);
    drag.endOffset = offset + turns * length;
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 5) {
      drag.moved = true;
      this.elements.plasmidBackboneCursor?.setAttribute('d', '');
    }
    if (drag.moved) {
      this._showBackboneCoordinate(Math.floor(offset) + 1);
      this.updateSelectionOverlay();
    }
  }

  _getBackboneDragRange(drag) {
    const length = this.sequenceLength;
    const start = Math.floor(drag.startOffset);
    const end = Math.floor(drag.endOffset);
    const span = Math.min(length, Math.abs(end - start) + 1);
    const lower = end < start ? start - span + 1 : start;
    return { start0: ((lower % length) + length) % length, span };
  }

  _finishBackboneSelection(event, { cancel = false } = {}) {
    const drag = this._dragState;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!cancel) this._moveBackboneSelection(event);
    this._dragState = null;
    if (cancel) {
      this._hideTooltip();
      this.updateSelectionOverlay();
      return;
    }

    if (!drag.moved) {
      const base0 = Math.floor(drag.startOffset);
      if (this.selectedFeature) {
        this.selectFeature(null, undefined, { syncBrowser: false, redraw: true });
      }
      this.browser.clearGeneSelection?.({ renderCanvas: false, clearSequence: false, updateSidebar: false });
      this.browser.clearSequenceSelection?.();
      this.browser.sequenceUtils?.setCursorPosition?.(base0);
      this.scrollToBase(base0 + 1);
      this.updateSelectionOverlay();
      this.elements.plasmidBackboneCursor?.setAttribute('d', '');
      return;
    }

    const { start0, span } = this._getBackboneDragRange(drag);
    const browser = this.browser;
    if (this.selectedFeature) {
      this.selectFeature(null, undefined, { syncBrowser: false, redraw: true });
    }
    browser.clearGeneSelection?.({ renderCanvas: false, clearSequence: false, updateSidebar: false });
    browser.sequenceUtils?.clearCursor?.();
    const selection = browser.trackRenderer.createManualSelectionFromDisplayRange(
      start0,
      start0 + span - 1,
      'sequence-track',
      this.chromosome,
      { circular: true }
    );
    browser.clearSequenceSelection();
    browser.applyManualSequenceSelection(selection);
    this.scrollToBase(Math.floor(drag.startOffset) + 1);
    browser.sequenceUtils?.restoreSequenceHighlight();
    this._hideTooltip();
  }

  _showBackboneCoordinate(base) {
    const coord = this.elements.plasmidHoverCoord;
    if (coord) {
      coord.textContent = `${base.toLocaleString()} bp`;
      coord.hidden = false;
    }
  }

  _handleMapPointerMove(event) {
    if (this._mapPan || this._mapRotate || this._dragState) return;
    const tooltip = this.elements.plasmidTooltip;
    const coordEl = this.elements.plasmidHoverCoord;
    const stage = this.elements.plasmidMap?.closest('.plasmid-map-stage');
    const offset = event.target === this.elements.plasmidBackboneHit ? this._pointerBaseOffset(event) : null;
    if (offset !== null) {
      const base0 = Math.floor(offset);
      this._showBackboneCoordinate(base0 + 1);
      const cursorPos = this.browser.sequenceUtils?.getCursorPosition?.() ?? -1;
      const normalizedCursorPos = cursorPos === this.sequenceLength ? 0 : cursorPos;
      const insertionCursorVisible = Boolean(this.elements.plasmidInsertionCursor?.getAttribute('d'));
      const hoverPath = insertionCursorVisible && normalizedCursorPos === base0 ? '' : this._backboneTick(base0, 7);
      this.elements.plasmidBackboneCursor?.setAttribute('d', hoverPath);
    } else {
      if (coordEl) coordEl.hidden = true;
      this.elements.plasmidBackboneCursor?.setAttribute('d', '');
    }

    if (!tooltip || !stage) return;
    const featureEl = event.target.closest?.('[data-feature]');
    const enzymeEl = event.target.closest?.('[data-enzyme]');
    const primerEl = event.target.closest?.('[data-primer]');
    const diffEl = event.target.closest?.('[data-unsaved-diff]');
    const actionEl = event.target.closest?.('[data-queued-action]');

    let lines = null;
    if (actionEl) {
      lines = [
        `#${actionEl.dataset.actionOrder} ${this._t(actionEl.dataset.actionLabel)}`,
        `${actionEl.dataset.actionRange} · ${this._t('Click to open Edit Queue')}`,
      ];
    } else if (diffEl) {
      lines = [
        `${this._t('Unsaved edit')}: ${diffEl.dataset.diffLabel}`,
        diffEl.dataset.diffRange || '',
      ];
    } else if (featureEl) {
      const entry = this.features[Number(featureEl.dataset.feature)];
      if (entry) {
        const strandLabel = entry.direction === 'reverse' ? '−' : entry.direction === 'forward' ? '+' : '·';
        const loc =
          entry.feature.genbankLocation ||
          entry.feature.location ||
          `${entry.segments[0].start}–${entry.segments[0].end}`;
        lines = [
          `${entry.shortName} (${entry.type})`,
          `${strandLabel} ${entry.totalLength.toLocaleString()} bp · ${loc}`,
        ];
      }
    } else if (enzymeEl) {
      const entry = this.enzymes.find(e => e.name === enzymeEl.dataset.enzyme);
      const site = entry?.sites?.[Number(enzymeEl.dataset.siteIndex || 0)];
      if (entry && site) {
        const ov =
          entry.overhangType === 'blunt'
            ? 'Blunt'
            : entry.overhangType === "3'_overhang"
              ? '3′ overhang'
              : '5′ overhang';
        lines = [
          `${entry.name} · ${entry.pattern}`,
          `${this._t('Cut')}: ${site.cutPos.toLocaleString()} bp · ${ov} · ${entry.cuts}×`,
        ];
      }
    } else if (primerEl) {
      const primer = this.primers[Number(primerEl.dataset.primer)];
      if (primer) {
        lines = [
          `${primer.name} (${primer.strand === -1 ? '−' : '+'})`,
          `${primer.start.toLocaleString()}–${primer.end.toLocaleString()} (${primer.end - primer.start + 1} nt)`,
        ];
      }
    }

    if (!lines) {
      tooltip.hidden = true;
      return;
    }

    tooltip.replaceChildren(
      ...lines.map((line, i) => {
        const div = this.root.createElement('div');
        if (i === 0) div.className = 'plasmid-tooltip-title';
        div.textContent = line;
        return div;
      })
    );
    const rect = stage.getBoundingClientRect();
    const x = Math.min(rect.width - 190, Math.max(8, event.clientX - rect.left + 12));
    const y = Math.min(rect.height - 56, Math.max(8, event.clientY - rect.top - 48));
    tooltip.style.left = `${x}px`;
    tooltip.style.top = `${y}px`;
    tooltip.hidden = false;
  }

  _hideTooltip() {
    if (this.elements.plasmidTooltip) this.elements.plasmidTooltip.hidden = true;
    if (this.elements.plasmidHoverCoord) this.elements.plasmidHoverCoord.hidden = true;
    this.elements.plasmidBackboneCursor?.setAttribute('d', '');
  }

  _resolveThemeColors() {
    const view = this.elements.plasmidMap || this.elements.plasmidView;
    const cs = typeof getComputedStyle === 'function' && view ? getComputedStyle(view) : null;
    const read = (prop, fallback) => cs?.getPropertyValue(prop)?.trim() || fallback;
    return {
      background: read('--bg-primary', '#ffffff'),
      textPrimary: read('--text-primary', '#0f172a'),
      textSecondary: read('--text-secondary', '#475569'),
      border: read('--border-color', '#cbd5e1'),
      enzymeColor: read('--plasmid-enzyme', '#0369a1'),
      enzymeUnique: read('--plasmid-enzyme-unique', '#be123c'),
      primerColor: read('--plasmid-primer', '#7c3aed'),
    };
  }

  canExportMap() {
    const available = Boolean(this.available && this.circular && !this.elements.plasmidView?.hidden);
    if (!available) {
      this.browser.showNotification(this._t('Open a circular plasmid map before exporting.'), 'info');
    }
    return available;
  }

  async writeMap(filePath, content, context) {
    context?.signal?.throwIfAborted();
    const deadline = context?.commitNotAfter ?? context?.requestDeadline;
    const written = await window.electronAPI.writeFile(filePath, content, deadline, this.browser.loadedGenomePath);
    if (!written?.success) throw new Error(written?.error || 'Map export failed.');
    return { success: true, action: 'saved', filePath: written.filePath || filePath };
  }

  async exportSvg(filePath, context) {
    const svg = this.elements.plasmidMap;
    if (!svg || !this.chromosome || !this.canExportMap()) {
      return { success: false, error: 'No open circular plasmid map to export.' };
    }
    try {
      const options = this.figure.exportOptions();
      const content = this.engine.buildStandaloneSvg(svg, options.theme, options);
      const defaultPath = `${this.chromosome.replace(/[^a-z0-9._-]+/gi, '_')}_plasmid_map.svg`;
      if (filePath) return await this.writeMap(filePath, content, context);
      if (window.electronAPI?.showSaveDialog && window.electronAPI?.writeFile) {
        const result = await window.electronAPI.showSaveDialog({
          defaultPath,
          filters: [{ name: 'SVG Vector Image', extensions: ['svg'] }],
        });
        if (result.error) throw new Error(result.error);
        if (result.canceled) return { success: false, status: 'cancelled', error: 'SVG export cancelled.' };
        const written = await window.electronAPI.writeFile(result.filePath, content);
        if (!written.success) throw new Error(written.error);
        this.browser.showNotification(this._t('Plasmid SVG map exported.'), 'success');
        return { success: true, action: 'saved', filePath: result.filePath };
      }
      this._downloadBlob(new Blob([content], { type: 'image/svg+xml;charset=utf-8' }), defaultPath);
      this.browser.showNotification(this._t('Plasmid SVG map exported.'), 'success');
      return { success: true, action: 'download_started', filename: defaultPath };
    } catch (error) {
      this.browser.showNotification(this._t('Could not export SVG: {{error}}', { error: error.message }), 'error');
      return { success: false, error: error.message };
    }
  }

  async exportPng(filePath, context) {
    const svg = this.elements.plasmidMap;
    if (!svg || !this.chromosome || !this.canExportMap()) {
      return { success: false, error: 'No open circular plasmid map to export.' };
    }
    try {
      const options = this.figure.exportOptions();
      const content = this.engine.buildStandaloneSvg(svg, options.theme, options);
      const scale = Number(this.figure.options.Scale);
      const width = options.width * scale;
      const height = options.height * scale;
      const blob = new Blob([content], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      try {
        const img = await new Promise((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = () => reject(new Error('Failed to rasterize SVG'));
          image.src = url;
        });
        const canvas = this.root.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, options.width, options.height);
        const pngBlob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!pngBlob) throw new Error(this._t('PNG encoding failed'));
        const defaultPath = `${this.chromosome.replace(/[^a-z0-9._-]+/gi, '_')}_plasmid_map.png`;
        if (filePath) return await this.writeMap(filePath, new Uint8Array(await pngBlob.arrayBuffer()), context);
        this._downloadBlob(pngBlob, defaultPath);
        this.browser.showNotification(this._t('Plasmid PNG map exported.'), 'success');
        return { success: true, action: 'download_started', filename: defaultPath };
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch (error) {
      this.browser.showNotification(this._t('Could not export PNG: {{error}}', { error: error.message }), 'error');
      return { success: false, error: error.message };
    }
  }

  _downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = this.root.createElement('a');
    a.href = url;
    a.download = filename;
    this.root.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async saveGenBank() {
    if (this.saving || !this.canExportMap()) return;
    const browser = this.browser;
    const button = this.elements.exportPlasmidGenbankBtn;
    const chromosome = this.chromosome;
    const source = browser.loadedGenomePath;
    this.saving = true;
    if (button) button.disabled = true;
    try {
      const { content } = browser.exportManager.buildGenBankExport({ chromosomes: [chromosome] });
      const defaultPath = `${chromosome.replace(/[^a-z0-9._-]+/gi, '_')}_edited.gbk`;
      const result = await window.electronAPI.showSaveDialog({
        defaultPath,
        filters: [{ name: 'GenBank', extensions: ['gbk', 'gb', 'genbank'] }],
      });
      if (result.error) throw new Error(result.error);
      if (result.canceled) return;
      const written = await window.electronAPI.writeFile(result.filePath, content, undefined, source);
      if (!written.success) throw new Error(written.error);
      browser.showNotification(this._t('GenBank copy saved.'), 'success');
    } catch (error) {
      browser.showNotification(this._t('Could not save GenBank: {{error}}', { error: error.message }), 'error');
    } finally {
      this.saving = false;
      if (button) button.disabled = false;
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PlasmidView;
}

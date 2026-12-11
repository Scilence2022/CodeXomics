/* global PlasmidMapEngine, RestrictionEnzymeDatabase */

/**
 * Professional circular plasmid viewer & inspector integrated with CodeXomics.
 * The linear genome browser remains the owner of navigation, sequence selection,
 * and the sequence edit queue; PlasmidView provides a rich, circularly-aware
 * map with directional arrowheads, collision-free lanes, anti-collision radial
 * callouts, restriction enzyme mapping, circular virtual digests, GC% profile,
 * primer overlays, and publication-ready SVG/PNG/GenBank exports.
 */
class PlasmidView {
  static CENTER_X = 320;
  static CENTER_Y = 230;
  static BACKBONE_R = 138;
  static VIEWBOX_W = 640;
  static VIEWBOX_H = 460;
  static SVG_NS = 'http://www.w3.org/2000/svg';
  static _sharedEnzymeDb = null;

  static getEngine() {
    if (typeof PlasmidMapEngine !== 'undefined') return PlasmidMapEngine;
    if (typeof window !== 'undefined' && window.PlasmidMapEngine) return window.PlasmidMapEngine;
    if (typeof require === 'function') return require('./PlasmidMapEngine');
    throw new Error('PlasmidMapEngine is not loaded');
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

  constructor(browser, root = document) {
    this.browser = browser;
    this.root = root;
    this.engine = PlasmidView.getEngine();
    this.features = [];
    this.enzymes = [];
    this.primers = [];
    this.digestResult = null;
    this.selectedFeature = null;
    this.selectedEnzymeName = null;
    this.highlightedFragmentIndex = -1;
    this.saving = false;

    // Display & interaction state
    this.showLabels = true;
    this.showEnzymes = true;
    this.showGC = false;
    this.showPrimers = true;
    this.showScale = true;
    this.colorMode = 'type';
    this.rotationDeg = 0;
    this.zoom = 1;
    this.expanded = false;
    this.activeTab = 'features';
    this.featureSearch = '';
    this.featureTypeFilter = 'all';
    this.enzymePreset = 'unique';
    this.enzymeMaxCuts = 1;
    this.enzymeSearch = '';
    this.digestEnzymeNames = new Set();
    this._enzymeCacheKey = null;
    this._gcProfileCacheKey = null;
    this._gcProfile = null;
    this._seqStatsCacheKey = null;
    this._seqStats = null;
    this._laneLayout = null;
    this._dragState = null;

    const ids = [
      'plasmidViewControl',
      'plasmidViewToggle',
      'plasmidView',
      'plasmidViewRecord',
      'plasmidTopologyBadge',
      'plasmidMetaBadges',
      'plasmidViewActions',
      'plasmidViewBody',
      'plasmidTopologyControl',
      'plasmidCircular',
      'plasmidSaveGenBank',
      'plasmidExportSvg',
      'plasmidExportPng',
      'plasmidExpandToggle',
      'plasmidMapControls',
      'plasmidToggleLabels',
      'plasmidToggleEnzymes',
      'plasmidToggleGC',
      'plasmidTogglePrimers',
      'plasmidToggleScale',
      'plasmidColorMode',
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
      'plasmidViewportArc',
      'plasmidSelectionArc',
      'plasmidDigestArc',
      'plasmidMapConnectors',
      'plasmidMapFeatures',
      'plasmidMapPrimers',
      'plasmidMapEnzymes',
      'plasmidMapLabels',
      'plasmidTooltip',
      'plasmidHoverCoord',
      'plasmidMapLegend',
      'plasmidTabCountFeatures',
      'plasmidTabCountEnzymes',
      'plasmidTabCountDigest',
      'plasmidTabCountPrimers',
      'plasmidPanelFeatures',
      'plasmidPanelEnzymes',
      'plasmidPanelDigest',
      'plasmidPanelPrimers',
      'plasmidFeatureSearch',
      'plasmidTypeFilters',
      'plasmidFeature',
      'plasmidFeatureList',
      'plasmidFeatureDetail',
      'plasmidDetailSwatch',
      'plasmidDetailTitle',
      'plasmidDetailBadges',
      'plasmidFeatureLocation',
      'plasmidFeatureSegments',
      'plasmidFeatureQualifiers',
      'plasmidAnnotationNote',
      'plasmidEditAnnotation',
      'plasmidCopyDNA',
      'plasmidCopyAA',
      'plasmidDeleteAnnotation',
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
      'plasmidAddFeature',
      'plasmidEditQueue',
    ];
    this.elements = Object.fromEntries(ids.map(id => [id, root.getElementById(id)]));
    this._bindEvents();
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

    el.plasmidViewToggle?.addEventListener('click', () => {
      const next = el.plasmidView.hidden;
      const tab = browser.tabManager?.getCurrentTabState();
      if (tab) tab.plasmidViewOpen = next;
      else this.open = next;
      this.refresh();
    });

    el.plasmidCircular?.addEventListener('change', () => this.setFastaTopology());

    el.plasmidFeature?.addEventListener('change', () => {
      const feature = this.features[el.plasmidFeature.value];
      this.selectFeature(feature, feature?.segments[0]);
    });

    el.plasmidEditAnnotation?.addEventListener('click', () => {
      if (this.selectedFeature) browser.editGeneAnnotation(this.selectedFeature);
    });

    el.plasmidCopyDNA?.addEventListener('click', () => this.copySelectedSequence('dna'));
    el.plasmidCopyAA?.addEventListener('click', () => this.copySelectedSequence('aa'));
    el.plasmidDeleteAnnotation?.addEventListener('click', () => this.deleteSelectedAnnotation());

    el.plasmidAddFeature?.addEventListener('click', () => browser.showAddFeatureModal('misc_feature'));
    el.plasmidAddPrimer?.addEventListener('click', () => browser.showAddFeatureModal('primer'));
    el.plasmidEditQueue?.addEventListener('click', () => browser.actionManager?.showActionList());
    el.plasmidSaveGenBank?.addEventListener('click', () => this.saveGenBank());
    el.plasmidExportSvg?.addEventListener('click', () => this.exportSvg());
    el.plasmidExportPng?.addEventListener('click', () => this.exportPng());

    el.plasmidExpandToggle?.addEventListener('click', () => {
      this.expanded = !this.expanded;
      el.plasmidView?.classList.toggle('is-expanded', this.expanded);
      el.plasmidExpandToggle.setAttribute('aria-pressed', String(this.expanded));
      const icon = el.plasmidExpandToggle.querySelector('i');
      if (icon) icon.className = this.expanded ? 'fas fa-compress-alt' : 'fas fa-expand-alt';
    });

    // Layer toggles
    const bindToggle = (btn, prop, needsEnzymeScan = false) => {
      btn?.addEventListener('click', () => {
        this[prop] = !this[prop];
        btn.classList.toggle('is-active', this[prop]);
        btn.setAttribute('aria-pressed', String(this[prop]));
        if (needsEnzymeScan) this._enzymeCacheKey = null;
        this.renderMapLayers();
      });
    };
    bindToggle(el.plasmidToggleLabels, 'showLabels');
    bindToggle(el.plasmidToggleEnzymes, 'showEnzymes', true);
    bindToggle(el.plasmidToggleGC, 'showGC');
    bindToggle(el.plasmidTogglePrimers, 'showPrimers');
    bindToggle(el.plasmidToggleScale, 'showScale');

    el.plasmidColorMode?.addEventListener('change', () => {
      this.colorMode = el.plasmidColorMode.value === 'strand' ? 'strand' : 'type';
      this.renderMapLayers();
      this.renderFeatureList();
      if (this.selectedFeature) {
        this.selectFeature(this.features.find(item => item.feature === this.selectedFeature));
      }
    });

    // Rotation controls
    el.plasmidRotateCCW?.addEventListener('click', () => this.setRotation(this.rotationDeg - 45));
    el.plasmidRotateCW?.addEventListener('click', () => this.setRotation(this.rotationDeg + 45));
    el.plasmidRotateReset?.addEventListener('click', () => this.setRotation(0));

    // Zoom controls
    el.plasmidZoomOut?.addEventListener('click', () => this.setZoom(this.zoom - 0.25));
    el.plasmidZoomIn?.addEventListener('click', () => this.setZoom(this.zoom + 0.25));
    el.plasmidZoomReset?.addEventListener('click', () => this.setZoom(1));

    // Ctrl/Meta + wheel zoom on SVG map
    el.plasmidMap?.addEventListener(
      'wheel',
      event => {
        if (!event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        const delta = event.deltaY < 0 ? 0.15 : -0.15;
        this.setZoom(this.zoom + delta);
      },
      { passive: false }
    );

    // Inspector tabs
    el.plasmidView?.querySelectorAll('[data-plasmid-tab]').forEach(tabBtn => {
      tabBtn.addEventListener('click', () => this.setActiveTab(tabBtn.dataset.plasmidTab));
    });

    // Feature filtering
    el.plasmidFeatureSearch?.addEventListener('input', () => {
      this.featureSearch = el.plasmidFeatureSearch.value.trim().toLowerCase();
      this.renderFeatureList();
    });

    // Enzyme filtering & digest triggers
    el.plasmidEnzymePreset?.addEventListener('change', () => {
      this.enzymePreset = el.plasmidEnzymePreset.value;
      const defaultMax = { unique: 1, common: 3, typeIIs: 3, blunt: 2, all: 2 }[this.enzymePreset] ?? 3;
      this.enzymeMaxCuts = defaultMax;
      if (el.plasmidEnzymeMaxCuts) el.plasmidEnzymeMaxCuts.value = String(defaultMax);
      this._enzymeCacheKey = null;
      this.updateEnzymes();
      this.renderMapLayers();
    });

    el.plasmidEnzymeMaxCuts?.addEventListener('change', () => {
      this.enzymeMaxCuts = Number(el.plasmidEnzymeMaxCuts.value) || 0;
      this._enzymeCacheKey = null;
      this.updateEnzymes();
      this.renderMapLayers();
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
      const featureEl = event.target.closest('[data-feature]');
      if (featureEl) {
        const entry = this.features[Number(featureEl.dataset.feature)];
        if (!entry) return;
        const segIdx = featureEl.dataset.segment !== undefined ? Number(featureEl.dataset.segment) : 0;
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
        if (primer) this.navigateToSegment({ start: primer.start, end: primer.end });
      }
    });

    // Hover tooltips on SVG interactive elements
    el.plasmidMap?.addEventListener('mousemove', event => this._handleMapPointerMove(event));
    el.plasmidMap?.addEventListener('mouseleave', () => this._hideTooltip());

    // Backbone click-to-jump and drag-to-select
    el.plasmidBackboneHit?.addEventListener('pointerdown', event => this._handleBackbonePointerDown(event));
  }

  static firstQualifier(value) {
    return Array.isArray(value) ? value[0] : value;
  }

  static featureLabel(feature) {
    const { qualifiers = {}, type } = feature;
    return (
      PlasmidView.firstQualifier(qualifiers.label) ||
      feature.name ||
      PlasmidView.firstQualifier(qualifiers.gene) ||
      PlasmidView.firstQualifier(qualifiers.locus_tag) ||
      PlasmidView.firstQualifier(qualifiers.product) ||
      type
    );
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

  setRotation(deg) {
    this.rotationDeg = ((deg % 360) + 360) % 360;
    if (this.elements.plasmidRotateReset) {
      this.elements.plasmidRotateReset.textContent = `${this.rotationDeg}°`;
    }
    this.renderMapLayers();
    this.updateOverlayArcs();
  }

  setZoom(nextZoom) {
    this.zoom = Math.max(0.75, Math.min(2.25, Math.round(nextZoom * 100) / 100));
    if (this.elements.plasmidZoomReset) {
      this.elements.plasmidZoomReset.textContent = `${Math.round(this.zoom * 100)}%`;
    }
    if (this.elements.plasmidMapStage) {
      if (this.zoom === 1) {
        this.elements.plasmidMapStage.removeAttribute('transform');
      } else {
        const cx = PlasmidView.CENTER_X;
        const cy = PlasmidView.CENTER_Y;
        this.elements.plasmidMapStage.setAttribute(
          'transform',
          `translate(${cx},${cy}) scale(${this.zoom}) translate(${-cx},${-cy})`
        );
      }
    }
  }

  setActiveTab(tabName) {
    const valid = ['features', 'enzymes', 'digest', 'primers'];
    if (!valid.includes(tabName)) return;
    this.activeTab = tabName;
    const el = this.elements;
    el.plasmidView?.querySelectorAll('[data-plasmid-tab]').forEach(btn => {
      const active = btn.dataset.plasmidTab === tabName;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    if (el.plasmidPanelFeatures) el.plasmidPanelFeatures.hidden = tabName !== 'features';
    if (el.plasmidPanelEnzymes) el.plasmidPanelEnzymes.hidden = tabName !== 'enzymes';
    if (el.plasmidPanelDigest) el.plasmidPanelDigest.hidden = tabName !== 'digest';
    if (el.plasmidPanelPrimers) el.plasmidPanelPrimers.hidden = tabName !== 'primers';

    if (tabName === 'digest') this.updateDigest();
  }

  refresh(force = false) {
    const browser = this.browser;
    const el = this.elements;
    const chromosome = browser.currentChromosome;
    const sequences = browser.currentSequence;
    const seq = sequences?.[chromosome] || '';
    const length = seq.length || 0;
    const tab = browser.tabManager?.getCurrentTabState();
    const isGenBank = browser.genbankRecords?.has(chromosome);
    const circular = browser.sourceFeatures?.[chromosome]?.topology === 'circular';
    const available = length > 0 && (circular || !isGenBank);
    const open = available && (tab?.plasmidViewOpen ?? this.open ?? false);

    if (el.plasmidViewControl) el.plasmidViewControl.hidden = !available;
    if (el.plasmidView) el.plasmidView.hidden = !open;
    el.plasmidViewToggle?.setAttribute('aria-pressed', String(open));
    if (!open) return;

    const contextChanged =
      this.chromosome !== chromosome ||
      this.sequences !== sequences ||
      this.tab !== tab ||
      this.sequenceLength !== length;
    if (contextChanged) {
      this.selectedFeature = null;
      this.selectedEnzymeName = null;
      this.highlightedFragmentIndex = -1;
      this.featureTypeFilter = 'all';
      this.digestEnzymeNames.clear();
      this._enzymeCacheKey = null;
      this._gcProfileCacheKey = null;
      this._seqStatsCacheKey = null;
    }
    this.chromosome = chromosome;
    this.sequences = sequences;
    this.sequenceLength = length;
    this.tab = tab;

    const stats = this._getSequenceStats(chromosome, seq);
    if (el.plasmidViewRecord) {
      el.plasmidViewRecord.textContent = `${chromosome} · ${length.toLocaleString()} bp`;
    }
    if (el.plasmidTopologyBadge) {
      el.plasmidTopologyBadge.hidden = !circular;
    }
    if (el.plasmidTopologyControl) el.plasmidTopologyControl.hidden = Boolean(isGenBank);
    if (el.plasmidCircular) el.plasmidCircular.checked = circular;
    if (el.plasmidViewBody) el.plasmidViewBody.hidden = !circular;
    if (el.plasmidViewActions) el.plasmidViewActions.hidden = !circular;
    if (!circular) return;

    const annotations = browser.currentAnnotations?.[chromosome];
    const primers = this._collectPrimers(chromosome);
    const primersChanged = primers.length !== this.primers.length;
    const annotationsChanged =
      force || contextChanged || annotations !== this.annotations || annotations?.length !== this.annotationCount;

    if (annotationsChanged || primersChanged) {
      this.annotations = annotations;
      this.annotationCount = annotations?.length;
      this.primers = primers;
      this.buildFeatureModel(chromosome, length);
      this.updateEnzymes();
      this.updateMetaBadges(stats);
      this.renderMapLayers();
      this.renderTypeFilters();
      this.renderFeatureList();
      this.renderPrimerList();
      this.updateDigest();
      this.selectFeature(this.features.find(entry => entry.feature === this.selectedFeature));
    }

    this.updateOverlayArcs();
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
        id: site.primerId || site.id || '',
        name: site.name || site.qualifiers?.label || site.qualifiers?.gene || 'Primer',
        start: Number(site.start),
        end: Number(site.end),
        strand: site.strand === -1 || site.strand === '-' ? -1 : 1,
        mismatches: Number(site.mismatches ?? 0),
        tm: site.tm ?? site.bindingTm ?? null,
        sequence: site.sequence || site.oligo || '',
      }))
      .filter(
        p => Number.isFinite(p.start) && Number.isFinite(p.end) && p.start >= 1 && p.end <= length && p.end >= p.start
      );
  }

  updateMetaBadges(stats) {
    const el = this.elements;
    if (el.plasmidMetaBadges) {
      const uniqueCount = this.enzymes.filter(e => e.isUnique).length;
      const pills = [
        `${stats.gcPercent.toFixed(1)}% GC`,
        `${Math.round(stats.mwKda).toLocaleString()} kDa`,
        this._t('{{count}} features', { count: this.features.length }),
        this._t('{{count}} unique sites', { count: uniqueCount }),
      ];
      el.plasmidMetaBadges.replaceChildren(
        ...pills.map(text => {
          const span = this.root.createElement('span');
          span.className = 'plasmid-meta-pill';
          span.textContent = text;
          return span;
        })
      );
    }
    if (el.plasmidTabCountFeatures) el.plasmidTabCountFeatures.textContent = String(this.features.length);
    if (el.plasmidTabCountEnzymes) el.plasmidTabCountEnzymes.textContent = String(this.enzymes.length);
    if (el.plasmidTabCountPrimers) el.plasmidTabCountPrimers.textContent = String(this.primers.length);
    if (el.plasmidTabCountDigest) el.plasmidTabCountDigest.textContent = String(this.digestEnzymeNames.size);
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
    const options = this.root.createDocumentFragment();

    for (const feature of this.browser.exportManager.getExportableFeatures(chromosome)) {
      if (feature.type === 'source') continue;
      const segments = PlasmidView.locationSegments(feature, length, exporter);
      if (!segments.length) continue;
      const index = this.features.length;
      const shortName = PlasmidView.featureLabel(feature);
      const label = `${shortName} (${feature.type})`;
      const primaryStrand = segments[0].strand ?? feature.strand;
      const direction = [-1, '-'].includes(primaryStrand)
        ? 'reverse'
        : [1, '+'].includes(primaryStrand)
          ? 'forward'
          : 'unknown';
      const totalLength = segments.reduce((sum, s) => sum + (s.end - s.start + 1), 0);
      const wrapsOrigin =
        segments.length > 1 &&
        segments.some((s, i) => s.end === length && segments[(i + 1) % segments.length].start === 1);

      this.features.push({
        index,
        feature,
        segments,
        shortName,
        label,
        type: feature.type || 'misc_feature',
        direction,
        strand: primaryStrand,
        totalLength,
        wrapsOrigin,
      });
      options.append(new Option(`${label} · ${segments[0].start.toLocaleString()}`, String(index)));
    }

    const el = this.elements;
    if (el.plasmidFeature) {
      const empty = this.features.length ? 'Choose an annotation' : 'No mapped annotations';
      const placeholder = new Option(this._t(empty), '');
      placeholder.disabled = this.features.length > 0;
      el.plasmidFeature.disabled = this.features.length === 0;
      el.plasmidFeature.replaceChildren(placeholder, options);
    }
  }

  updateEnzymes() {
    const seq = this.sequences?.[this.chromosome] || '';
    const cacheKey = `${this.chromosome}:${seq.length}:${this.enzymePreset}:${this.enzymeMaxCuts}:${this.enzymeSearch}`;
    if (this._enzymeCacheKey !== cacheKey) {
      this._enzymeCacheKey = cacheKey;
      this.enzymes = this.engine.findCircularRestrictionSites(seq, {
        enzymeDb: PlasmidView.getEnzymeDb(),
        preset: this.enzymePreset,
        maxCuts: this.enzymeMaxCuts,
        query: this.enzymeSearch,
      });
    }
    if (this.elements.plasmidTabCountEnzymes) {
      this.elements.plasmidTabCountEnzymes.textContent = String(this.enzymes.length);
    }
    this.renderEnzymeList();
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
    const displayName = this.chromosome.length > 22 ? `${this.chromosome.slice(0, 20)}…` : this.chromosome;
    if (el.plasmidMapName) el.plasmidMapName.textContent = displayName;
    if (el.plasmidMapLength) el.plasmidMapLength.textContent = `${length.toLocaleString()} bp`;
    if (el.plasmidMapStats) {
      const stats = this._getSequenceStats(this.chromosome, seq);
      el.plasmidMapStats.textContent = `GC ${stats.gcPercent.toFixed(1)}% · ${Math.round(stats.mwKda).toLocaleString()} kDa`;
    }

    // 2. Lane packing for collision-free feature tracks
    const laneLayout = this.engine.assignFeatureLanes(this.features, length, {
      backboneR,
      bandThickness: 12,
      laneGap: 3.5,
    });
    this._laneLayout = laneLayout;

    // 3. GC% ring (placed safely inside scale tick labels so they never overlap)
    const scaleLabelR = Math.max(76, Math.min(backboneR - 16, laneLayout.minInnerR - 10));
    if (el.plasmidMapGC) {
      el.plasmidMapGC.replaceChildren();
      if (this.showGC && length >= 12) {
        const gcBaseR = Math.max(56, scaleLabelR - 18);
        const gcAmp = Math.min(11, Math.max(6, (gcBaseR - 42) * 0.5));
        const profile = this._getGCProfile(this.chromosome, seq);
        const { abovePath, belowPath, meanPath } = this.engine.buildGCRingPaths(profile, cx, cy, gcBaseR, gcAmp, rot);
        const frag = this.root.createDocumentFragment();
        const meanEl = this.root.createElementNS(ns, 'path');
        meanEl.setAttribute('class', 'plasmid-gc-mean');
        meanEl.setAttribute('d', meanPath);
        const aboveEl = this.root.createElementNS(ns, 'path');
        aboveEl.setAttribute('class', 'plasmid-gc-above');
        aboveEl.setAttribute('fill-rule', 'evenodd');
        aboveEl.setAttribute('d', abovePath);
        const belowEl = this.root.createElementNS(ns, 'path');
        belowEl.setAttribute('class', 'plasmid-gc-below');
        belowEl.setAttribute('fill-rule', 'evenodd');
        belowEl.setAttribute('d', belowPath);
        frag.append(aboveEl, belowEl, meanEl);
        el.plasmidMapGC.append(frag);
      }
    }

    // 4. Coordinate scale ticks (placed neatly inside backbone)
    if (el.plasmidMapScale) {
      el.plasmidMapScale.replaceChildren();
      if (this.showScale) {
        const { major, minor } = this.engine.computeScaleTicks(length);
        const tickFrag = this.root.createDocumentFragment();
        const tickOuterR = backboneR;
        const minorInnerR = backboneR - 3.5;
        const majorInnerR = backboneR - 7;
        const labelR = scaleLabelR;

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

        for (const tick of major) {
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

          const lp = this.engine.polarToCartesian(cx, cy, labelR, angle);
          const text = this.root.createElementNS(ns, 'text');
          text.setAttribute('class', tick.pos === 1 ? 'plasmid-tick-label is-origin' : 'plasmid-tick-label');
          text.setAttribute('x', this.engine.formatCoord(lp.x));
          text.setAttribute('y', this.engine.formatCoord(lp.y));
          text.setAttribute('text-anchor', 'middle');
          text.setAttribute('dominant-baseline', 'central');
          text.textContent = tick.label;
          tickFrag.append(text);
        }
        el.plasmidMapScale.append(tickFrag);
      }
    }

    // 5. Directional feature arrows & splice connectors
    const featureFrag = this.root.createDocumentFragment();
    const connectorFrag = this.root.createDocumentFragment();
    const labelCandidates = [];
    const legendTypes = new Map();

    for (const entry of this.features) {
      const lane = laneLayout.laneMap.get(entry.index);
      if (!lane) continue;
      const color = this.engine.featureColor(entry.feature, entry.direction, this.colorMode);
      entry.color = color;
      if (!legendTypes.has(color.key)) legendTypes.set(color.key, color.fill);

      const caps = this.engine.computeSegmentCaps(entry.segments, length, entry.direction);
      const isSelected = this.selectedFeature === entry.feature;

      entry.segments.forEach((seg, segIdx) => {
        const direction = [-1, '-'].includes(seg.strand)
          ? 'reverse'
          : [1, '+'].includes(seg.strand)
            ? 'forward'
            : 'unknown';
        const path = this.root.createElementNS(ns, 'path');
        const classes = ['plasmid-feature', `plasmid-${direction}`];
        if (isSelected) classes.push('is-selected');
        path.setAttribute('class', classes.join(' '));
        path.setAttribute(
          'd',
          this.engine.directionalArcPath({
            start0: seg.start - 1,
            span: seg.end - seg.start + 1,
            length,
            innerR: lane.innerR,
            outerR: lane.outerR,
            direction,
            cx,
            cy,
            rotationDeg: rot,
            headCap: caps[segIdx]?.headCap ?? true,
            tailCap: caps[segIdx]?.tailCap ?? true,
          })
        );
        path.setAttribute('fill', color.fill);
        path.setAttribute('stroke', color.stroke);
        path.dataset.feature = String(entry.index);
        path.dataset.segment = String(segIdx);
        const title = this.root.createElementNS(ns, 'title');
        title.textContent = `${entry.label} · ${seg.start.toLocaleString()}–${seg.end.toLocaleString()}`;
        path.append(title);
        featureFrag.append(path);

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

      // Compute midpoint angle of the feature (handling cross-origin features cleanly)
      let midPos0;
      if (entry.wrapsOrigin && entry.segments.length >= 2) {
        const s0 = entry.segments[0];
        const s1 = entry.segments[1];
        const combinedLen = s0.end - s0.start + 1 + (s1.end - s1.start + 1);
        midPos0 = (s0.start - 1 + combinedLen / 2) % length;
      } else {
        const primary = entry.segments.reduce((best, s) => (s.end - s.start > best.end - best.start ? s : best));
        midPos0 = (primary.start - 1 + primary.end) / 2;
      }

      if (this.showLabels) {
        labelCandidates.push({
          kind: 'feature',
          featureIndex: entry.index,
          text: entry.shortName.length > 22 ? `${entry.shortName.slice(0, 20)}…` : entry.shortName,
          fullText: entry.label,
          angle: this.engine.baseToAngle(midPos0, length, rot),
          anchorR: lane.outerR,
          color: color.fill,
          selected: isSelected,
          priority:
            (isSelected ? 100000 : 0) +
            (entry.type === 'CDS' ? 400 : 150) +
            (entry.totalLength / Math.max(1, length)) * 500,
        });
      }
    }

    el.plasmidMapFeatures?.replaceChildren(featureFrag);
    el.plasmidMapConnectors?.replaceChildren(connectorFrag);

    // 6. Bound primers overlay
    if (el.plasmidMapPrimers) {
      el.plasmidMapPrimers.replaceChildren();
      if (this.showPrimers && this.primers.length) {
        const primerFrag = this.root.createDocumentFragment();
        const primerR = Math.max(54, laneLayout.minInnerR - 9);
        this.primers.forEach((primer, idx) => {
          const dir = primer.strand === -1 ? 'reverse' : 'forward';
          const path = this.root.createElementNS(ns, 'path');
          path.setAttribute('class', 'plasmid-primer-arrow');
          path.setAttribute(
            'd',
            this.engine.directionalArcPath({
              start0: primer.start - 1,
              span: primer.end - primer.start + 1,
              length,
              innerR: primerR - 3,
              outerR: primerR + 3,
              direction: dir,
              cx,
              cy,
              rotationDeg: rot,
              flare: 1.8,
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

    // 7. Restriction enzyme cut ticks & callout candidates
    if (el.plasmidMapEnzymes) {
      el.plasmidMapEnzymes.replaceChildren();
      if (this.showEnzymes && this.enzymes.length) {
        const enzFrag = this.root.createDocumentFragment();
        const tickInnerR = laneLayout.maxOuterR + 3;
        const tickOuterR = tickInnerR + 9;
        // Prioritize enzymes selected for digest + unique cutters + top visible enzymes
        const maxMapEnzymes = 24;
        const mapEnzymes = [...this.enzymes]
          .sort((a, b) => {
            const aDigest = this.digestEnzymeNames.has(a.name) ? 1 : 0;
            const bDigest = this.digestEnzymeNames.has(b.name) ? 1 : 0;
            if (aDigest !== bDigest) return bDigest - aDigest;
            const aSel = this.selectedEnzymeName === a.name ? 1 : 0;
            const bSel = this.selectedEnzymeName === b.name ? 1 : 0;
            if (aSel !== bSel) return bSel - aSel;
            return a.cuts - b.cuts;
          })
          .slice(0, maxMapEnzymes);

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

            if (this.showLabels) {
              labelCandidates.push({
                kind: 'enzyme',
                enzymeName: entry.name,
                siteIndex,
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
        el.plasmidMapEnzymes.append(enzFrag);
      }
    }

    // 8. Anti-collision radial callout labels
    if (el.plasmidMapLabels) {
      el.plasmidMapLabels.replaceChildren();
      if (this.showLabels && labelCandidates.length) {
        const labelRadius = Math.max(laneLayout.maxOuterR + 16, 174);
        const placed = this.engine.computeRadialLabels(labelCandidates, {
          cx,
          cy,
          labelRadius,
          minY: 16,
          maxY: 444,
          minGap: 14,
          maxPerSide: 18,
          elbowLength: 12,
          leftEdge: 8,
          rightEdge: 632,
        });
        const labelFrag = this.root.createDocumentFragment();
        for (const item of placed) {
          const g = this.root.createElementNS(ns, 'g');
          const classes = ['plasmid-callout'];
          if (item.kind === 'enzyme') classes.push('is-enzyme');
          if (item.isUnique) classes.push('is-unique');
          if (item.isDigest) classes.push('is-digest');
          if (item.selected) classes.push('is-selected');
          g.setAttribute('class', classes.join(' '));
          if (item.kind === 'feature') {
            g.dataset.feature = String(item.featureIndex);
            g.dataset.segment = '0';
          } else if (item.kind === 'enzyme') {
            g.dataset.enzyme = item.enzymeName;
            g.dataset.siteIndex = String(item.siteIndex);
          }

          const poly = this.root.createElementNS(ns, 'polyline');
          const lineClasses = ['plasmid-leader-line'];
          if (item.kind === 'enzyme') lineClasses.push('is-enzyme');
          if (item.isUnique) lineClasses.push('is-unique');
          if (item.selected) lineClasses.push('is-selected');
          poly.setAttribute('class', lineClasses.join(' '));
          poly.setAttribute('points', item.points);
          if (item.kind === 'feature' && item.color) {
            poly.setAttribute('stroke', item.color);
          }

          const text = this.root.createElementNS(ns, 'text');
          const textClasses = ['plasmid-callout-text'];
          if (item.kind === 'enzyme') textClasses.push('is-enzyme');
          if (item.isUnique) textClasses.push('is-unique');
          if (item.isDigest) textClasses.push('is-digest');
          if (item.selected) textClasses.push('is-selected');
          text.setAttribute('class', textClasses.join(' '));
          text.setAttribute('x', this.engine.formatCoord(item.textX));
          text.setAttribute('y', this.engine.formatCoord(item.y));
          text.setAttribute('text-anchor', item.textAnchor);
          text.setAttribute('dominant-baseline', 'central');
          text.textContent = item.text;

          g.append(poly, text);
          labelFrag.append(g);
        }
        el.plasmidMapLabels.append(labelFrag);
      }
    }

    // 9. Dynamic legend
    this._renderLegend(legendTypes);
    this.renderDigestArc();
  }

  _renderLegend(legendTypes) {
    const legend = this.elements.plasmidMapLegend;
    if (!legend) return;
    const frag = this.root.createDocumentFragment();

    if (this.colorMode === 'strand') {
      const items = [
        { cls: 'plasmid-forward', label: this._t('Forward') },
        { cls: 'plasmid-reverse', label: this._t('Reverse') },
        { cls: 'plasmid-unknown', label: this._t('Unknown strand') },
        { cls: 'plasmid-visible', label: this._t('Linear viewport') },
      ];
      for (const item of items) {
        const li = this.root.createElement('li');
        li.className = item.cls;
        li.textContent = item.label;
        frag.append(li);
      }
    } else {
      let count = 0;
      for (const [typeName, fill] of legendTypes.entries()) {
        if (count >= 7) break;
        const li = this.root.createElement('li');
        li.className = 'plasmid-legend-swatch-item';
        const dot = this.root.createElement('span');
        dot.className = 'plasmid-legend-dot';
        dot.style.backgroundColor = fill;
        li.append(dot, this.root.createTextNode(typeName));
        frag.append(li);
        count++;
      }
      const vp = this.root.createElement('li');
      vp.className = 'plasmid-visible';
      vp.textContent = this._t('Linear viewport');
      frag.append(vp);
    }

    legend.replaceChildren(frag);
  }

  updateOverlayArcs() {
    const el = this.elements;
    const length = this.sequenceLength || 0;
    if (!length) return;
    const cx = PlasmidView.CENTER_X;
    const cy = PlasmidView.CENTER_Y;
    const rot = this.rotationDeg;
    const viewportR = PlasmidView.BACKBONE_R - 2;

    if (el.plasmidViewportArc && this.browser.currentPosition) {
      const { start, end } = this.browser.currentPosition;
      const span = Math.max(0, end - start);
      el.plasmidViewportArc.setAttribute('d', this.engine.arcPath(start, span, length, viewportR, cx, cy, rot));
    }

    if (el.plasmidSelectionArc) {
      const sel = this.browser.currentSequenceSelection;
      if (sel && sel.chromosome === this.chromosome && Array.isArray(sel.segments) && sel.segments.length) {
        const d = sel.segments
          .map(s =>
            this.engine.arcPath(s.start - 1, s.end - s.start + 1, length, PlasmidView.BACKBONE_R + 1, cx, cy, rot)
          )
          .join(' ');
        el.plasmidSelectionArc.setAttribute('d', d);
      } else {
        el.plasmidSelectionArc.setAttribute('d', '');
      }
    }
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
    const r = (this._laneLayout?.maxOuterR || PlasmidView.BACKBONE_R + 14) + 5;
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
        this.renderTypeFilters();
        this.renderFeatureList();
      });
      return btn;
    };

    frag.append(makeChip('all', this._t('All'), this.features.length));
    const sortedTypes = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
    for (const [typeName, count] of sortedTypes) {
      frag.append(makeChip(typeName, typeName, count));
    }
    container.replaceChildren(frag);
  }

  renderFeatureList() {
    const list = this.elements.plasmidFeatureList;
    if (!list) return;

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

    if (!matches.length) {
      const empty = this.root.createElement('p');
      empty.className = 'plasmid-empty-state';
      empty.textContent = this._t(this.features.length ? 'No matching annotations' : 'No mapped annotations');
      list.replaceChildren(empty);
      return;
    }

    const frag = this.root.createDocumentFragment();
    for (const entry of matches) {
      const item = this.root.createElement('button');
      item.type = 'button';
      item.role = 'option';
      const isSelected = entry.feature === this.selectedFeature;
      item.className = `plasmid-list-row${isSelected ? ' is-selected' : ''}`;
      item.setAttribute('aria-selected', String(isSelected));
      item.dataset.featureRow = String(entry.index);

      const swatch = this.root.createElement('span');
      swatch.className = 'plasmid-swatch';
      const color = entry.color || this.engine.featureColor(entry.feature, entry.direction, this.colorMode);
      swatch.style.backgroundColor = color.fill;

      const main = this.root.createElement('span');
      main.className = 'plasmid-row-main';
      const title = this.root.createElement('strong');
      title.className = 'plasmid-row-title';
      title.textContent = entry.shortName;
      const sub = this.root.createElement('span');
      sub.className = 'plasmid-row-sub';
      const strandIcon = entry.direction === 'reverse' ? '←' : entry.direction === 'forward' ? '→' : '·';
      const firstSeg = entry.segments[0];
      const lastSeg = entry.segments[entry.segments.length - 1];
      const coordText = entry.wrapsOrigin
        ? `${firstSeg.start.toLocaleString()}..${lastSeg.end.toLocaleString()} ↻`
        : `${firstSeg.start.toLocaleString()}–${lastSeg.end.toLocaleString()}`;
      sub.textContent = `${entry.type} · ${strandIcon} ${coordText}`;
      main.append(title, sub);

      const size = this.root.createElement('span');
      size.className = 'plasmid-row-meta';
      size.textContent = `${entry.totalLength.toLocaleString()} bp`;

      item.append(swatch, main, size);
      item.addEventListener('click', () => this.selectFeature(entry, entry.segments[0]));
      frag.append(item);
    }
    list.replaceChildren(frag);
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
      status.textContent = this._t('{{count}} enzymes match', { count: this.enzymes.length });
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
      const tmPart = Number.isFinite(Number(primer.tm)) ? ` · Tm ${Number(primer.tm).toFixed(1)}°C` : '';
      const mmPart = primer.mismatches > 0 ? ` · ${primer.mismatches} mm` : '';
      sub.textContent = `${primer.strand === -1 ? '←' : '→'} ${primer.start.toLocaleString()}–${primer.end.toLocaleString()}${tmPart}${mmPart}`;
      main.append(title, sub);
      const size = this.root.createElement('span');
      size.className = 'plasmid-row-meta';
      size.textContent = `${(primer.end - primer.start + 1).toLocaleString()} nt`;
      btn.append(swatch, main, size);
      btn.addEventListener('click', () => this.navigateToSegment({ start: primer.start, end: primer.end }));
      frag.append(btn);
    }
    list.replaceChildren(frag);
  }

  showLinearFeature(feature) {
    if (this.elements.plasmidView?.hidden || this.elements.plasmidViewBody?.hidden) return;
    const source = feature._genbankSourceFeature || feature;
    const entry = this.features.find(item => item.feature === source);
    if (entry && this.selectedFeature !== source) this.selectFeature(entry);
  }

  selectFeature(entry, segment) {
    const el = this.elements;
    this.selectedFeature = entry?.feature || null;
    const selected = this.features.indexOf(entry);
    if (el.plasmidFeature) el.plasmidFeature.value = selected < 0 ? '' : String(selected);

    el.plasmidMapFeatures?.querySelectorAll('.is-selected').forEach(node => node.classList.remove('is-selected'));
    el.plasmidMapLabels?.querySelectorAll('.is-selected').forEach(node => node.classList.remove('is-selected'));
    el.plasmidFeatureList?.querySelectorAll('.is-selected').forEach(node => {
      node.classList.remove('is-selected');
      node.setAttribute('aria-selected', 'false');
    });

    if (selected >= 0) {
      el.plasmidMapFeatures
        ?.querySelectorAll(`[data-feature="${selected}"]`)
        .forEach(node => node.classList.add('is-selected'));
      el.plasmidMapLabels
        ?.querySelectorAll(`[data-feature="${selected}"]`)
        .forEach(node => node.classList.add('is-selected'));
      const row = el.plasmidFeatureList?.querySelector(`[data-feature-row="${selected}"]`);
      if (row) {
        row.classList.add('is-selected');
        row.setAttribute('aria-selected', 'true');
      }
    }

    if (el.plasmidFeatureDetail) el.plasmidFeatureDetail.hidden = !entry;
    if (el.plasmidFeatureLocation) {
      el.plasmidFeatureLocation.textContent = entry
        ? entry.feature.genbankLocation || entry.feature.location || ''
        : '';
    }
    el.plasmidFeatureSegments?.replaceChildren();
    if (el.plasmidEditAnnotation) el.plasmidEditAnnotation.hidden = !entry;
    if (el.plasmidCopyDNA) el.plasmidCopyDNA.hidden = !entry;
    if (el.plasmidDeleteAnnotation) el.plasmidDeleteAnnotation.hidden = !entry;

    const note = entry?.feature.qualifiers?.note ?? entry?.feature.note;
    if (el.plasmidAnnotationNote) {
      el.plasmidAnnotationNote.textContent = Array.isArray(note) ? note.join('\n') : (note ?? '');
    }

    if (!entry) {
      if (el.plasmidCopyAA) el.plasmidCopyAA.hidden = true;
      el.plasmidFeatureQualifiers?.replaceChildren();
      return;
    }

    const seq = this.sequences?.[this.chromosome] || '';
    const featureDna = this.engine.extractFeatureSequence(seq, entry.segments, entry.strand);
    const featureStats = this.engine.computeSequenceStats(featureDna);
    const isCDS = entry.type.toLowerCase() === 'cds';
    if (el.plasmidCopyAA) el.plasmidCopyAA.hidden = !isCDS;

    if (el.plasmidDetailSwatch) {
      const color = entry.color || this.engine.featureColor(entry.feature, entry.direction, this.colorMode);
      el.plasmidDetailSwatch.style.backgroundColor = color.fill;
    }
    if (el.plasmidDetailTitle) el.plasmidDetailTitle.textContent = entry.shortName;
    if (el.plasmidDetailBadges) {
      const strandText = entry.direction === 'reverse' ? '−' : entry.direction === 'forward' ? '+' : '·';
      const badgeTexts = [
        entry.type,
        `${strandText} ${entry.totalLength.toLocaleString()} bp`,
        `${featureStats.gcPercent.toFixed(1)}% GC`,
      ];
      if (isCDS) {
        const aaLen = Math.floor(entry.totalLength / 3);
        badgeTexts.push(`${aaLen.toLocaleString()} aa`);
      }
      el.plasmidDetailBadges.replaceChildren(
        ...badgeTexts.map(text => {
          const span = this.root.createElement('span');
          span.className = 'plasmid-detail-pill';
          span.textContent = text;
          return span;
        })
      );
    }

    // Structured qualifier list (cleanly omitting verbose/internal keys)
    if (el.plasmidFeatureQualifiers) {
      const skip = new Set(['note', 'translation', 'apeinfo_fwdcolor', 'apeinfo_revcolor', 'apeinfo_graphicformat']);
      const dlFrag = this.root.createDocumentFragment();
      const qualifiers = entry.feature.qualifiers || {};
      for (const [key, rawVal] of Object.entries(qualifiers)) {
        if (skip.has(key.toLowerCase())) continue;
        const valText = Array.isArray(rawVal) ? rawVal.join('; ') : String(rawVal ?? '');
        if (!valText.trim()) continue;
        const dt = this.root.createElement('dt');
        dt.textContent = `/${key}`;
        const dd = this.root.createElement('dd');
        dd.textContent = valText;
        dlFrag.append(dt, dd);
      }
      el.plasmidFeatureQualifiers.replaceChildren(dlFrag);
    }

    if (el.plasmidFeatureSegments) {
      for (const range of entry.segments) {
        const button = this.root.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-sm';
        button.textContent = `${range.start.toLocaleString()}–${range.end.toLocaleString()}`;
        button.addEventListener('click', () => this.navigateToSegment(range));
        el.plasmidFeatureSegments.append(button);
      }
    }

    if (segment) this.navigateToSegment(segment);
  }

  async copySelectedSequence(kind = 'dna') {
    const entry = this.features.find(item => item.feature === this.selectedFeature);
    if (!entry) return;
    const seq = this.sequences?.[this.chromosome] || '';
    const dna = this.engine.extractFeatureSequence(seq, entry.segments, entry.strand);
    if (!dna) return;

    let payload = dna;
    let label = 'DNA';
    if (kind === 'aa') {
      const existing = PlasmidView.firstQualifier(entry.feature.qualifiers?.translation);
      const codonStart = Number(PlasmidView.firstQualifier(entry.feature.qualifiers?.codon_start) || 1);
      payload = existing || this.engine.translateDNA(dna, codonStart);
      label = 'protein';
    }

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(payload);
      }
      this.browser.showNotification(
        this._t('Copied {{name}} {{kind}} sequence ({{length}}).', {
          name: entry.shortName,
          kind: label,
          length: `${payload.length.toLocaleString()} ${kind === 'aa' ? 'aa' : 'bp'}`,
        }),
        'success'
      );
    } catch (error) {
      this.browser.showNotification(error.message, 'error');
    }
  }

  deleteSelectedAnnotation() {
    const feature = this.selectedFeature;
    if (!feature) return;
    const entry = this.features.find(item => item.feature === feature);
    const name = entry?.shortName || PlasmidView.featureLabel(feature);
    if (typeof confirm === 'function') {
      const ok = confirm(this._t('Delete annotation "{{name}}"?', { name }));
      if (!ok) return;
    }

    const list = this.browser.currentAnnotations?.[this.chromosome];
    if (Array.isArray(list)) {
      const idx = list.indexOf(feature);
      if (idx >= 0) list.splice(idx, 1);
    }
    const userList = this.browser.userDefinedFeatures?.[this.chromosome];
    if (Array.isArray(userList)) {
      const uidx = userList.indexOf(feature);
      if (uidx >= 0) userList.splice(uidx, 1);
    }

    if (this.browser.selectedGene?.gene === feature) {
      this.browser.clearGeneSelection?.();
    }
    this.selectedFeature = null;
    this.browser.tabManager?.clearAllCache?.();
    this.refresh(true);
    this.browser.refreshTrackDisplay?.();
    this.browser.showNotification(this._t('Deleted annotation "{{name}}".', { name }), 'success');
  }

  navigateToSegment({ start, end }) {
    const browser = this.browser;
    const chromosome = this.chromosome;
    if (browser.currentChromosome !== chromosome || browser.currentSequence !== this.sequences) return;
    const result = browser.navigationManager.navigateToPosition(chromosome, start, end);
    if (!result.success) {
      browser.showNotification(result.error, 'error');
      return;
    }
    browser.clearSequenceSelection();
    browser.finalizeSequenceSelection(
      { chromosome, position: start, displayPosition: start - 1 },
      { chromosome, position: end, displayPosition: end - 1 }
    );
    this.updateOverlayArcs();
  }

  _clientToSvgPoint(clientX, clientY) {
    const svg = this.elements.plasmidMap;
    if (!svg) return null;
    const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
    if (ctm && typeof DOMPoint !== 'undefined') {
      const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
      // Account for stage zoom around center
      if (this.zoom !== 1) {
        return {
          x: PlasmidView.CENTER_X + (pt.x - PlasmidView.CENTER_X) / this.zoom,
          y: PlasmidView.CENTER_Y + (pt.y - PlasmidView.CENTER_Y) / this.zoom,
        };
      }
      return { x: pt.x, y: pt.y };
    }
    const rect = svg.getBoundingClientRect?.();
    if (!rect || !rect.width || !rect.height) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * PlasmidView.VIEWBOX_W,
      y: ((clientY - rect.top) / rect.height) * PlasmidView.VIEWBOX_H,
    };
  }

  _handleBackbonePointerDown(event) {
    if (event.button !== 0 || !this.sequenceLength) return;
    const pt = this._clientToSvgPoint(event.clientX, event.clientY);
    if (!pt) return;
    const startBase = this.engine.pointToBase(
      pt.x,
      pt.y,
      PlasmidView.CENTER_X,
      PlasmidView.CENTER_Y,
      this.sequenceLength,
      this.rotationDeg
    );

    this._dragState = {
      startX: event.clientX,
      startY: event.clientY,
      startBase,
      endBase: startBase,
      moved: false,
    };

    const onMove = moveEvent => {
      if (!this._dragState) return;
      const dist = Math.hypot(moveEvent.clientX - this._dragState.startX, moveEvent.clientY - this._dragState.startY);
      if (dist > 5) this._dragState.moved = true;
      const curPt = this._clientToSvgPoint(moveEvent.clientX, moveEvent.clientY);
      if (!curPt) return;
      const curBase = this.engine.pointToBase(
        curPt.x,
        curPt.y,
        PlasmidView.CENTER_X,
        PlasmidView.CENTER_Y,
        this.sequenceLength,
        this.rotationDeg
      );
      this._dragState.endBase = curBase;

      if (this._dragState.moved && this.elements.plasmidSelectionArc) {
        const s = this._dragState.startBase;
        const e = curBase;
        const span = e >= s ? e - s + 1 : this.sequenceLength - s + 1 + e;
        this.elements.plasmidSelectionArc.setAttribute(
          'd',
          this.engine.arcPath(
            s - 1,
            span,
            this.sequenceLength,
            PlasmidView.BACKBONE_R + 1,
            PlasmidView.CENTER_X,
            PlasmidView.CENTER_Y,
            this.rotationDeg
          )
        );
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const state = this._dragState;
      this._dragState = null;
      if (!state) return;

      if (!state.moved) {
        // Click on backbone -> center linear viewer around clicked base
        const currentSpan = Math.max(
          20,
          (this.browser.currentPosition?.end || this.sequenceLength) - (this.browser.currentPosition?.start || 0)
        );
        const half = Math.min(Math.floor(this.sequenceLength / 2), Math.max(10, Math.floor(currentSpan / 2)));
        const start = Math.max(1, state.startBase - half);
        const end = Math.min(this.sequenceLength, Math.max(start, state.startBase + half));
        this.browser.navigationManager.navigateToPosition(this.chromosome, start, end);
        this.updateOverlayArcs();
        return;
      }

      const { startBase: s, endBase: e } = state;
      if (e >= s) {
        this.navigateToSegment({ start: s, end: e });
      } else {
        // Cross-origin drag: navigate to the larger side segment safely
        const rightLen = this.sequenceLength - s + 1;
        const leftLen = e;
        this.navigateToSegment(rightLen >= leftLen ? { start: s, end: this.sequenceLength } : { start: 1, end: e });
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  _handleMapPointerMove(event) {
    const tooltip = this.elements.plasmidTooltip;
    const coordEl = this.elements.plasmidHoverCoord;
    const stage = this.elements.plasmidMap?.closest('.plasmid-map-stage');
    const pt = this._clientToSvgPoint(event.clientX, event.clientY);

    if (coordEl && pt && this.sequenceLength) {
      const dist = Math.hypot(pt.x - PlasmidView.CENTER_X, pt.y - PlasmidView.CENTER_Y);
      if (dist >= 40 && dist <= 230) {
        const pos = this.engine.pointToBase(
          pt.x,
          pt.y,
          PlasmidView.CENTER_X,
          PlasmidView.CENTER_Y,
          this.sequenceLength,
          this.rotationDeg
        );
        coordEl.textContent = `${pos.toLocaleString()} bp`;
        coordEl.hidden = false;
      } else {
        coordEl.hidden = true;
      }
    }

    if (!tooltip || !stage) return;
    const featureEl = event.target.closest?.('[data-feature]');
    const enzymeEl = event.target.closest?.('[data-enzyme]');
    const primerEl = event.target.closest?.('[data-primer]');

    let lines = null;
    if (featureEl) {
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
  }

  _resolveThemeColors() {
    const view = this.elements.plasmidView;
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

  async exportSvg() {
    const svg = this.elements.plasmidMap;
    if (!svg || !this.chromosome) return;
    try {
      const content = this.engine.buildStandaloneSvg(svg, this._resolveThemeColors());
      const defaultPath = `${this.chromosome.replace(/[^a-z0-9._-]+/gi, '_')}_plasmid_map.svg`;
      if (window.electronAPI?.showSaveDialog && window.electronAPI?.writeFile) {
        const result = await window.electronAPI.showSaveDialog({
          defaultPath,
          filters: [{ name: 'SVG Vector Image', extensions: ['svg'] }],
        });
        if (result.error) throw new Error(result.error);
        if (result.canceled) return;
        const written = await window.electronAPI.writeFile(result.filePath, content);
        if (!written.success) throw new Error(written.error);
      } else {
        this._downloadBlob(new Blob([content], { type: 'image/svg+xml;charset=utf-8' }), defaultPath);
      }
      this.browser.showNotification(this._t('Plasmid SVG map exported.'), 'success');
    } catch (error) {
      this.browser.showNotification(this._t('Could not export SVG: {{error}}', { error: error.message }), 'error');
    }
  }

  async exportPng() {
    const svg = this.elements.plasmidMap;
    if (!svg || !this.chromosome) return;
    try {
      const content = this.engine.buildStandaloneSvg(svg, this._resolveThemeColors());
      const scale = 2;
      const width = PlasmidView.VIEWBOX_W * scale;
      const height = PlasmidView.VIEWBOX_H * scale;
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
        ctx.drawImage(img, 0, 0, PlasmidView.VIEWBOX_W, PlasmidView.VIEWBOX_H);
        const pngBlob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        const defaultPath = `${this.chromosome.replace(/[^a-z0-9._-]+/gi, '_')}_plasmid_map.png`;
        this._downloadBlob(pngBlob, defaultPath);
        this.browser.showNotification(this._t('Plasmid PNG map exported.'), 'success');
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch (error) {
      this.browser.showNotification(this._t('Could not export PNG: {{error}}', { error: error.message }), 'error');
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
    if (this.saving) return;
    const browser = this.browser;
    const button = this.elements.plasmidSaveGenBank;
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

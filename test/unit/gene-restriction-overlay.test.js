import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PlasmidMapEngine = require('../../src/renderer/modules/PlasmidMapEngine.js');
const RestrictionEnzymeDatabase = require('../../src/renderer/modules/chat/services/RestrictionEnzymeDatabase.js');
const GeneRestrictionOverlay = require('../../src/renderer/modules/tracks/GeneRestrictionOverlay.js');
const TrackSettingsTemplates = require('../../src/renderer/modules/tracks/TrackSettingsTemplates.js');
const TrackSettingsDialog = require('../../src/renderer/modules/tracks/TrackSettingsDialog.js');
const SequenceUtils = require('../../src/renderer/modules/SequenceUtils.js');

describe('Gene Track Restriction Enzyme Overlay', () => {
  afterEach(() => {
    GeneRestrictionOverlay.closeHeaderMenu();
    document.body.innerHTML = '';
  });

  it('guards large genome viewports in O(1) and scans only the visible window when zoomed in', () => {
    const db = new RestrictionEnzymeDatabase();
    // Simulate a 120 kb chromosome with EcoRI (GAATTC), NotI (GCGGCCGC), and dual BamHI (GGATCC) inside 50,000..52,000
    const prefix = 'A'.repeat(50100);
    const locus = 'GAATTC' + 'A'.repeat(200) + 'GCGGCCGC' + 'A'.repeat(200) + 'GGATCC' + 'A'.repeat(200) + 'GGATCC';
    const suffix = 'A'.repeat(70000);
    const seq = prefix + locus + suffix;

    // Zoomed out to 100 kb > 50 kb maxWindowBp -> skipped immediately
    const skipped = PlasmidMapEngine.findLinearRestrictionSitesInWindow(seq, 0, 100000, {
      enzymeDb: db,
      preset: 'unique-six-plus',
      maxWindowBp: 50000,
    });
    expect(skipped.skipped).toBe(true);
    expect(skipped.reason).toBe('window-too-large');
    expect(skipped.sites).toEqual([]);

    // Menu counts skip viewport-local scans when zoomed out
    const wideCounts = PlasmidMapEngine.computeLinearWindowMenuCounts(seq, 0, 100000, db, { maxWindowBp: 50000 });
    expect(wideCounts['unique-cutters']).toBeNull();
    expect(wideCounts['eight-plus']).toBeGreaterThan(5);

    // Zoomed in to 50,000..52,000 -> finds unique EcoRI and NotI, excludes dual BamHI in unique-six-plus
    const zoomed = PlasmidMapEngine.findLinearRestrictionSitesInWindow(seq, 50000, 52000, {
      enzymeDb: db,
      preset: 'unique-six-plus',
      maxWindowBp: 50000,
    });
    expect(zoomed.skipped).toBe(false);
    const names = zoomed.sites.map(s => s.enzyme);
    expect(names).toContain('EcoRI');
    expect(names).toContain('NotI');
    expect(names).not.toContain('BamHI');
    const eco = zoomed.sites.find(s => s.enzyme === 'EcoRI');
    expect(eco.start).toBe(50101);
    expect(eco.isUniqueInView).toBe(true);

    // 8+ Rare Cutters finds NotI only (not 6-bp EcoRI)
    const rare = PlasmidMapEngine.findLinearRestrictionSitesInWindow(seq, 50000, 52000, {
      enzymeDb: db,
      preset: 'eight-plus',
      maxWindowBp: 50000,
    });
    expect(rare.sites.map(s => s.enzyme)).toContain('NotI');
    expect(rare.sites.map(s => s.enzyme)).not.toContain('EcoRI');

    // Density cap limits output and sets capped=true
    const capped = PlasmidMapEngine.findLinearRestrictionSitesInWindow(seq, 50000, 52000, {
      enzymeDb: db,
      preset: 'six-plus',
      maxWindowBp: 50000,
      maxSites: 1,
    });
    expect(capped.capped).toBe(true);
    expect(capped.sites).toHaveLength(1);
    expect(capped.totalSites).toBeGreaterThan(1);
  });

  it('renders the large-genome guard bar and restriction site markers in the Gene Track strip', () => {
    const seq = 'A'.repeat(200) + 'GAATTC' + 'A'.repeat(200) + 'GCGGCCGC' + 'A'.repeat(100000);
    const navigateToRegion = vi.fn();
    const selectSequenceRegion = vi.fn();
    const trackRenderer = {
      genomeBrowser: {
        currentChromosome: 'chr1',
        currentSequence: { chr1: seq },
        navigationManager: { navigateToRegion },
        selectSequenceRegion,
      },
      getTrackSettings: () => ({
        showRestrictionSites: true,
        restrictionEnzymeSet: 'unique-six-plus',
        restrictionMaxWindowBp: 50000,
        restrictionMaxSites: 80,
        restrictionMinLength: 6,
        restrictionShowLabels: true,
      }),
      showTrackSettings: vi.fn(),
    };

    // 1. Zoomed out -> shows guard bar with Zoom to 50 kb action
    const wideContent = document.createElement('div');
    const h1 = GeneRestrictionOverlay.renderRestrictionStrip(
      trackRenderer,
      wideContent,
      'chr1',
      { start: 0, end: 80000 },
      trackRenderer.getTrackSettings(),
      0
    );
    expect(h1).toBe(34);
    const guardStrip = wideContent.querySelector('.genes-restriction-sites-strip.is-window-guard');
    expect(guardStrip).not.toBeNull();
    guardStrip.querySelector('.genes-restriction-inline-btn').click();
    expect(navigateToRegion).toHaveBeenCalledWith(15000, 65000);

    // 2. Zoomed in -> renders clickable EcoRI & NotI cut-site markers
    const zoomContent = document.createElement('div');
    GeneRestrictionOverlay.renderRestrictionStrip(
      trackRenderer,
      zoomContent,
      'chr1',
      { start: 0, end: 1000 },
      trackRenderer.getTrackSettings(),
      0
    );
    const ecoMarker = zoomContent.querySelector('.genes-restriction-site[data-enzyme="EcoRI"]');
    expect(ecoMarker).not.toBeNull();
    expect(ecoMarker.classList.contains('is-unique')).toBe(true);
    ecoMarker.click();
    expect(selectSequenceRegion).toHaveBeenCalledWith(201, 206, { source: 'gene-restriction-site' });
  });

  it('opens the header enzyme menu, applies a selected set, and collects Restriction Sites tab settings', () => {
    let settings = {
      showRestrictionSites: false,
      restrictionEnzymeSet: 'unique-six-plus',
      restrictionMaxWindowBp: 50000,
      restrictionMaxSites: 80,
      restrictionMinLength: 6,
      restrictionShowLabels: true,
      restrictionHideDegenerate: false,
      restrictionCustomEnzymes: [],
      layoutMode: 'packed',
    };
    const trackRenderer = {
      genomeBrowser: {
        currentChromosome: 'chr1',
        currentSequence: { chr1: 'AAAAAGAATTCAAAAAGCGGCCGCAAAAA' },
        configManager: { get: () => ({ preferredSuppliers: ['N', 'B', 'K'] }) },
      },
      getCurrentViewport: () => ({ start: 0, end: 29 }),
      getTrackSettings: () => ({ ...settings }),
      saveTrackSettings: vi.fn((_type, next) => {
        settings = next;
      }),
      updateGenesTrackDisplay: vi.fn(),
      normalizeLayoutMode: m => m || 'packed',
    };

    const anchor = document.createElement('button');
    document.body.append(anchor);
    GeneRestrictionOverlay.openHeaderMenu(trackRenderer, anchor);

    const menu = document.querySelector('.genes-restriction-menu');
    expect(menu).not.toBeNull();
    expect(menu.querySelector('[data-enzyme-set="supplier:K"]')?.textContent).toContain('TaKaRa');
    expect(menu.querySelector('[data-enzyme-set="eight-plus"]')?.textContent).toContain('8+ Rare Cutters');

    menu.querySelector('[data-enzyme-set="eight-plus"]').click();
    expect(settings.showRestrictionSites).toBe(true);
    expect(settings.restrictionEnzymeSet).toBe('eight-plus');
    expect(trackRenderer.updateGenesTrackDisplay).toHaveBeenCalledOnce();

    // Verify Gene Track Settings template & dialog form collection
    const modal = document.createElement('div');
    modal.innerHTML = TrackSettingsTemplates.createGenesSettingsContent(trackRenderer, settings);
    expect(modal.querySelector('#genes-restriction-tab')).not.toBeNull();
    modal.querySelector('#genesShowRestrictionSites').checked = true;
    modal.querySelector('#genesRestrictionEnzymeSet').value = 'type-iis';
    modal.querySelector('#genesRestrictionMaxWindowBp').value = '100000';
    modal.querySelector('#genesRestrictionMaxSites').value = '150';
    modal.querySelector('#genesRestrictionMinLength').value = '8';
    modal.querySelector('#genesRestrictionShowLabels').checked = false;
    modal.querySelector('#genesRestrictionHideDegenerate').checked = true;

    const collected = TrackSettingsDialog.collectSettingsFromModal(trackRenderer, 'genes', modal);
    expect(collected).toMatchObject({
      showRestrictionSites: true,
      restrictionEnzymeSet: 'type-iis',
      restrictionMaxWindowBp: 100000,
      restrictionMaxSites: 150,
      restrictionMinLength: 8,
      restrictionShowLabels: false,
      restrictionHideDegenerate: true,
    });
  });

  it('synchronizes restriction enzyme settings across Sequence Track, Gene Track, and Plasmid View', () => {
    const store = {
      genes: {
        showRestrictionSites: true,
        restrictionEnzymeSet: 'unique-six-plus',
        restrictionMaxWindowBp: 50000,
        restrictionMinLength: 6,
        restrictionHideDegenerate: false,
        restrictionCustomEnzymes: [],
      },
      sequence: {
        showRestrictionSites: false,
        restrictionEnzymeSet: 'unique-six-plus',
        restrictionMaxWindowBp: 50000,
        restrictionMinLength: 6,
        restrictionHideDegenerate: false,
        restrictionCustomEnzymes: [],
      },
    };
    const configStore = { plasmidEnzymePrefs: { preferredSuppliers: ['N', 'B'] } };
    const plasmidView = {
      enzymePrefs: { preferredSuppliers: ['N', 'B'], minRecognitionLength: 6, hideDegenerate: false },
      customEnzymeNames: new Set(),
      setEnzymeSet: vi.fn(),
      applyEnzymePreferences: vi.fn(),
    };
    const browser = {
      currentChromosome: 'chr1',
      currentSequence: { chr1: 'AAAAAGAATTCAAAAAGCGGCCGCAAAAA' },
      configManager: {
        get: (k, fb) => (k in configStore ? configStore[k] : fb),
        set: (k, v) => {
          configStore[k] = v;
        },
      },
      plasmidView,
      sequenceUtils: {
        updateSequenceToolbarButtons: vi.fn(),
        clearRenderCache: vi.fn(),
      },
      refreshSequenceTrack: vi.fn(),
    };
    const trackRenderer = {
      genomeBrowser: browser,
      getCurrentViewport: () => ({ start: 0, end: 29 }),
      getTrackSettings: type => ({ ...store[type] }),
      saveTrackSettings: vi.fn((type, next) => {
        store[type] = next;
      }),
      updateGenesTrackDisplay: vi.fn(),
    };
    browser.trackRenderer = trackRenderer;

    // 1. Choose "type-iis" from Sequence Track menu -> enables Sequence Track and syncs Gene Track + Plasmid View
    const anchor = document.createElement('button');
    document.body.append(anchor);
    GeneRestrictionOverlay.openHeaderMenu(trackRenderer, anchor, { targetTrack: 'sequence' });
    const menu = document.querySelector('.genes-restriction-menu');
    expect(menu.dataset.targetTrack).toBe('sequence');
    menu.querySelector('[data-enzyme-set="type-iis"]').click();

    expect(store.sequence.showRestrictionSites).toBe(true);
    expect(store.sequence.restrictionEnzymeSet).toBe('type-iis');
    expect(store.genes.restrictionEnzymeSet).toBe('type-iis');
    expect(configStore.plasmidEnzymePrefs.activeSet).toBe('type-iis');
    expect(plasmidView.setEnzymeSet).toHaveBeenCalledWith(
      'type-iis',
      expect.objectContaining({ reveal: false, skipSharedSync: true })
    );
    expect(trackRenderer.updateGenesTrackDisplay).toHaveBeenCalled();

    // 2. Verify Sequence Track settings template & collection
    const modal = document.createElement('div');
    modal.innerHTML = TrackSettingsTemplates.createSequenceSettingsContent(store.sequence);
    modal.querySelector('#sequenceShowRestrictionSites').checked = true;
    modal.querySelector('#sequenceRestrictionEnzymeSet').value = 'neb';
    modal.querySelector('#sequenceRestrictionMaxWindowBp').value = '25000';
    const seqCollected = TrackSettingsDialog.collectSettingsFromModal(trackRenderer, 'sequence', modal);
    expect(seqCollected).toMatchObject({
      showRestrictionSites: true,
      restrictionEnzymeSet: 'neb',
      restrictionMaxWindowBp: 25000,
    });
  });

  it('indexes restriction sites per Sequence Track line, accounts for virtual scroll offsets, and renders clickable markers', () => {
    const selectSequenceRegion = vi.fn();
    const utils = Object.create(SequenceUtils.prototype);
    utils.strandLabelWidth = 22;
    utils.genomeBrowser = { selectSequenceRegion };
    utils.lineFeatureCache = new Map();
    utils.performanceStats = { cacheHits: 0, cacheMisses: 0 };
    utils.isCircularModeEnabled = () => false;
    utils.getSequenceLength = () => 120;
    utils.getAnnotationHash = () => '0';
    utils.getPrimerRenderKey = () => '0';
    utils.shouldRenderAnnotationInSequence = () => false;

    const seq = 'A'.repeat(10) + 'GAATTC' + 'A'.repeat(104);
    const settings = {
      showRestrictionSites: true,
      restrictionEnzymeSet: 'unique-six-plus',
      restrictionMaxWindowBp: 50000,
      restrictionMaxSites: 120,
      restrictionMinLength: 6,
    };

    const scan = utils.getViewportRestrictionSites(seq, 0, 120, settings);
    expect(scan.skipped).toBe(false);
    expect(scan.sites.some(s => s.enzyme === 'EcoRI')).toBe(true);

    const lineIndex = utils.buildLineFeatureIndex([], 0, 120, 60, 'chr1', settings, [], 9.4, scan.sites);
    expect(lineIndex).toHaveLength(2);
    expect(lineIndex[0].restrictionSites.some(s => s.enzyme === 'EcoRI')).toBe(true);
    expect(lineIndex[1].restrictionSites).toHaveLength(0);

    // Line 0 gets +20px restrictionHeight; line 1 stays baseHeight
    const offsets = utils.getSequenceLineOffsets(lineIndex, {
      baseHeight: 36,
      proteinHeight: 16,
      primerHeight: 16,
      restrictionHeight: 20,
    });
    expect(offsets[1] - offsets[0]).toBe(56);
    expect(offsets[2] - offsets[1]).toBe(36);

    // Clicking the rendered EcoRI marker selects its recognition motif [11, 16]
    const row = utils.createSequenceRestrictionRow(lineIndex[0].restrictionSites, 0, 9.4);
    const ecoBtn = row.querySelector('.sequence-restriction-site[data-enzyme="EcoRI"]');
    expect(ecoBtn).not.toBeNull();
    expect(ecoBtn.classList.contains('is-unique')).toBe(true);
    ecoBtn.click();
    expect(selectSequenceRegion).toHaveBeenCalledWith(11, 16, { source: 'sequence-restriction-site' });
  });
});

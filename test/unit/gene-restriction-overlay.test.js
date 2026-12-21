import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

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
      applySettingsToTrack: vi.fn(),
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
    expect(trackRenderer.applySettingsToTrack).toHaveBeenCalledWith('genes', settings);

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

  it('keeps restriction enzyme settings independent across Sequence Track, Gene Track, and Plasmid View', () => {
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
      applySettingsToTrack: vi.fn(),
    };
    browser.trackRenderer = trackRenderer;

    // 1. Choose "type-iis" from Sequence Track menu -> only updates Sequence Track
    const anchor = document.createElement('button');
    document.body.append(anchor);
    GeneRestrictionOverlay.openHeaderMenu(trackRenderer, anchor, { targetTrack: 'sequence' });
    const menu = document.querySelector('.genes-restriction-menu');
    expect(menu.dataset.targetTrack).toBe('sequence');
    menu.querySelector('[data-enzyme-set="type-iis"]').click();

    expect(store.sequence.showRestrictionSites).toBe(true);
    expect(store.sequence.restrictionEnzymeSet).toBe('type-iis');
    expect(store.genes.restrictionEnzymeSet).toBe('unique-six-plus');
    expect(configStore.plasmidEnzymePrefs.activeSet).toBeUndefined();
    expect(plasmidView.setEnzymeSet).not.toHaveBeenCalled();
    expect(trackRenderer.applySettingsToTrack).not.toHaveBeenCalled();
    expect(browser.refreshSequenceTrack).toHaveBeenCalledOnce();

    // 2. Choose "neb" from Gene Track menu -> only updates Gene Track
    GeneRestrictionOverlay.openHeaderMenu(trackRenderer, anchor, { targetTrack: 'genes' });
    document.querySelector('.genes-restriction-menu [data-enzyme-set="neb"]').click();

    expect(store.genes.restrictionEnzymeSet).toBe('neb');
    expect(store.sequence.restrictionEnzymeSet).toBe('type-iis');
    expect(plasmidView.setEnzymeSet).not.toHaveBeenCalled();
    expect(trackRenderer.applySettingsToTrack).toHaveBeenCalledWith('genes', store.genes);

    // 3. Verify Sequence Track settings template & collection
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

  it('keeps enzyme names inside their row and unlabeled cut ticks pointer-accessible', () => {
    const css = readFileSync(require.resolve('../../src/renderer/css/sequence-tracks.css'), 'utf8');
    const style = document.createElement('style');
    // The app loads global track panel rules after the sequence stylesheet.
    const legacy = readFileSync(require.resolve('../../src/renderer/css/legacy/05-chatbox-settings.css'), 'utf8');
    style.textContent = css + '\n' + legacy;
    document.head.append(style);
    try {
      const utils = Object.create(SequenceUtils.prototype);
      utils.strandLabelWidth = 20;
      const site = { enzyme: 'Test', start: 1, end: 6, cutPos: 2, cutPos0: 1 };
      const row = utils.createSequenceRestrictionRow([site, { ...site, cutPos: 3, cutPos0: 2 }], 0, 9.4);
      document.body.append(row);
      const label = row.querySelector('.sequence-restriction-label');
      const tickOnly = row.querySelectorAll('button')[1];
      const lane = tickOnly.parentElement;
      expect(parseFloat(getComputedStyle(lane).marginBottom || '0')).toBe(0);
      expect(getComputedStyle(lane).height).toBe(getComputedStyle(row).height);
      expect(getComputedStyle(label).pointerEvents).toBe('auto');
      expect(tickOnly.querySelector('.sequence-restriction-label')).toBeNull();
      expect(parseFloat(getComputedStyle(tickOnly).width)).toBeGreaterThanOrEqual(8);
    } finally {
      style.remove();
    }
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

    const changed = scan.sites.map(site => ({ ...site, enzyme: 'Changed' }));
    const refreshed = utils.buildLineFeatureIndex([], 0, 120, 60, 'chr1', settings, [], 9.4, changed);
    expect(refreshed[0].restrictionSites[0].enzyme).toBe('Changed');

    // Line 0 gets +20px restrictionHeight; line 1 stays baseHeight
    const offsets = utils.getSequenceLineOffsets(lineIndex, {
      baseHeight: 36,
      proteinHeight: 16,
      primerHeight: 16,
      restrictionHeight: 20,
    });
    expect(offsets[1] - offsets[0]).toBe(56);
    expect(offsets[2] - offsets[1]).toBe(36);

    // Delegated click on the rendered EcoRI marker selects its recognition motif [11, 16]
    const sequenceView = document.createElement('div');
    const strandContainer = document.createElement('div');
    strandContainer.className = 'strand-container';
    // Isolate the marker so a neighbouring site cannot suppress its label.
    const ecoSite = lineIndex[0].restrictionSites.find(site => site.enzyme === 'EcoRI');
    const row = utils.createSequenceRestrictionRow([ecoSite], 0, 9.4);
    const mainRow = document.createElement('div');
    mainRow.className = 'strand-row main-strand-row';
    const basesDiv = document.createElement('div');
    basesDiv.className = 'sequence-bases';
    basesDiv.textContent = seq.slice(0, 60);
    mainRow.append(basesDiv);
    const compRow = document.createElement('div');
    compRow.className = 'strand-row complement-strand-row';
    strandContainer.append(row, mainRow, compRow);
    sequenceView.append(strandContainer);
    document.body.append(sequenceView);
    utils.bindSequenceRestrictionInteractions(sequenceView, seq);

    const ecoBtn = row.querySelector('.sequence-restriction-site[data-enzyme="EcoRI"]');
    expect(ecoBtn).not.toBeNull();
    expect(ecoBtn.classList.contains('is-unique')).toBe(true);
    ecoBtn.click();
    expect(selectSequenceRegion).toHaveBeenCalledWith(11, 16, { source: 'sequence-restriction-site' });

    // Hovering EcoRI renders inline staircase SVG overlay and floating double-stranded cleavage diagram
    const label = ecoBtn.querySelector('.sequence-restriction-label');
    label.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    const overlay = strandContainer.querySelector('.sequence-cleavage-overlay');
    expect(overlay).not.toBeNull();
    expect(overlay.querySelector('.sequence-cleavage-rec-box')).not.toBeNull();
    expect(overlay.querySelector('.sequence-cleavage-overhang-box')).not.toBeNull();
    expect(overlay.querySelector('.sequence-cleavage-path')?.getAttribute('d')).toContain('L ');

    const popover = document.querySelector('.sequence-cleavage-popover');
    expect(popover).not.toBeNull();
    expect(popover.textContent).toContain('EcoRI');
    expect(popover.textContent).toContain('5′ overhang (4 nt)');
    expect(popover.textContent).toContain('5′: AATT');
    expect(popover.querySelectorAll('.sequence-cleavage-cut-bar')).toHaveLength(2);

    label.dispatchEvent(new MouseEvent('mouseout', {
      bubbles: true, relatedTarget: ecoBtn.querySelector('.sequence-restriction-tick'),
    }));
    expect(document.querySelector('.sequence-cleavage-popover')).toBe(popover);

    // Mouseout cleans up both inline overlay and floating popover
    ecoBtn.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    expect(strandContainer.querySelector('.sequence-cleavage-overlay')).toBeNull();
    expect(document.querySelector('.sequence-cleavage-popover')).toBeNull();

    // A cached row has no listeners of its own. Test the same single-strand layout as the toolbar default.
    compRow.remove();
    const cached = row.cloneNode(true);
    row.replaceWith(cached);
    const clonedButton = cached.querySelector('[data-enzyme="EcoRI"]');
    clonedButton.focus();
    expect(strandContainer.querySelector('.sequence-cleavage-path')).not.toBeNull();
    expect(document.querySelector('.sequence-cleavage-popover').dataset.enzyme).toBe('EcoRI');
    sequenceView.dispatchEvent(new Event('scroll'));
    expect(document.querySelector('.sequence-cleavage-popover')).toBeNull();
    expect(strandContainer.querySelector('.sequence-cleavage-overlay')).toBeNull();
  });

  it('visualizes Type IIS genomic overhang, blunt end, and nicking endonuclease cleavage patterns on hover', () => {
    const db = new RestrictionEnzymeDatabase();
    const utils = Object.create(SequenceUtils.prototype);
    utils.strandLabelWidth = 22;
    utils.genomeBrowser = {};

    // Sequence containing BsaI (GGTCTC + 1bp A + 4bp TGCA overhang), EcoRV (GATATC), and Nb.BbvCI (CCTCAGC)
    const seq = 'AAAAAGGTCTCATGCAAAAAAAGATATCCAAAAACCTCAGCAAAAA';
    const scanBsaI = PlasmidMapEngine.findLinearRestrictionSitesInWindow(seq, 0, seq.length, {
      enzymeDb: db,
      specificEnzymes: ['BsaI', 'EcoRV', 'Nb.BbvCI'],
    });
    const bsaI = scanBsaI.sites.find(s => s.enzyme === 'BsaI');
    const ecoRV = scanBsaI.sites.find(s => s.enzyme === 'EcoRV');
    const nbBbvCI = scanBsaI.sites.find(s => s.enzyme === 'Nb.BbvCI');
    expect(bsaI.topCut0).toBe(12);
    expect(bsaI.bottomCut0).toBe(16);
    expect(ecoRV.topCut0).toBe(ecoRV.bottomCut0);
    expect(nbBbvCI.topCut0).toBeNull();
    expect(nbBbvCI.bottomCut0).not.toBeNull();

    const row = utils.createSequenceRestrictionRow([bsaI, ecoRV, nbBbvCI], 0, 9.4);
    document.body.append(row);

    // Type IIS BsaI displays actual downstream genomic 4-bp overhang (TGCA)
    utils.showRestrictionCleavagePreview(row.querySelector('[data-enzyme="BsaI"]'), seq);
    let popover = document.querySelector('.sequence-cleavage-popover');
    expect(popover.textContent).toContain('BsaI');
    expect(popover.textContent).toContain('5′: TGCA');

    // Blunt EcoRV displays Blunt badge without overhang sequence
    utils.showRestrictionCleavagePreview(row.querySelector('[data-enzyme="EcoRV"]'), seq);
    popover = document.querySelector('.sequence-cleavage-popover');
    expect(popover.textContent).toContain('EcoRV');
    expect(popover.textContent).toContain('Blunt');

    // Bottom-strand nickase Nb.BbvCI renders only 1 cut bar (on bottom strand) and Bottom-strand nick badge
    utils.showRestrictionCleavagePreview(row.querySelector('[data-enzyme="Nb.BbvCI"]'), seq);
    popover = document.querySelector('.sequence-cleavage-popover');
    expect(popover.classList.contains('is-nick')).toBe(true);
    expect(popover.textContent).toContain('Bottom-strand nick');
    expect(popover.querySelectorAll('.sequence-cleavage-cut-bar')).toHaveLength(1);
    expect(popover.querySelector('.sequence-cleavage-cut-bar.is-bottom')).not.toBeNull();

    utils.hideRestrictionCleavagePreview();
  });

  it('refreshes Sequence Track via displayEnhancedSequence when Sequence Track enzyme set changes without refreshSequenceTrack', () => {
    const seq = 'AAAAAGAATTCAAAAAGCGGCCGCAAAAA';
    const store = {
      genes: { showRestrictionSites: false, restrictionEnzymeSet: 'unique-six-plus' },
      sequence: { showRestrictionSites: true, restrictionEnzymeSet: 'unique-six-plus' },
    };
    const sequenceUtils = {
      syncSequenceHeaderToggleButtons: vi.fn(),
      clearRenderCache: vi.fn(),
      displayEnhancedSequence: vi.fn(),
      displayDetailedSequence: vi.fn(),
    };
    const browser = {
      currentChromosome: 'pUC19',
      currentSequence: { pUC19: seq },
      sequenceUtils,
    };
    const trackRenderer = {
      genomeBrowser: browser,
      getTrackSettings: type => ({ ...store[type] }),
      saveTrackSettings: vi.fn((type, next) => {
        store[type] = next;
      }),
      applySettingsToTrack: vi.fn(),
    };

    GeneRestrictionOverlay.applySettingsPatch(
      trackRenderer,
      { restrictionEnzymeSet: 'six-plus' },
      { targetTrack: 'sequence' }
    );

    expect(store.sequence.restrictionEnzymeSet).toBe('six-plus');
    expect(store.genes.restrictionEnzymeSet).toBe('unique-six-plus');
    expect(sequenceUtils.syncSequenceHeaderToggleButtons).toHaveBeenCalledWith(store.sequence);
    expect(sequenceUtils.clearRenderCache).toHaveBeenCalledOnce();
    expect(sequenceUtils.displayEnhancedSequence).toHaveBeenCalledWith('pUC19', seq);
    expect(sequenceUtils.displayDetailedSequence).not.toHaveBeenCalled();
  });

  it('guards performDetailedSequenceRender when fullSequence is undefined and unavailable', () => {
    const utils = Object.create(SequenceUtils.prototype);
    utils.genomeBrowser = { currentSequence: {} };
    utils.performanceStats = {};
    utils.hideRestrictionCleavagePreview = vi.fn();
    expect(() => utils.performDetailedSequenceRender('pUC19')).not.toThrow();
    expect(utils.hideRestrictionCleavagePreview).not.toHaveBeenCalled();
  });
});

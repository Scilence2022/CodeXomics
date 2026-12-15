import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PlasmidMapEngine = require('../../src/renderer/modules/PlasmidMapEngine.js');
const RestrictionEnzymeDatabase = require('../../src/renderer/modules/chat/services/RestrictionEnzymeDatabase.js');
const GeneRestrictionOverlay = require('../../src/renderer/modules/tracks/GeneRestrictionOverlay.js');
const TrackSettingsTemplates = require('../../src/renderer/modules/tracks/TrackSettingsTemplates.js');
const TrackSettingsDialog = require('../../src/renderer/modules/tracks/TrackSettingsDialog.js');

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
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const PlasmidView = require('../../src/renderer/modules/PlasmidView.js');
const FileManager = require('../../src/renderer/modules/FileManager.js');
const ExportManager = require('../../src/renderer/modules/ExportManager.js');

const workspaceHtml = readFileSync(require.resolve('../../src/renderer/index.html'), 'utf8');
const fixture = [
  'LOCUS       CIRCLE 24 bp DNA circular',
  'FEATURES             Location/Qualifiers',
  '     misc_feature    complement(join(21..24,1..3))',
  '                     /label="Existing label"',
  '                     /note="Primary note"',
  '                     /note="Second note"',
  '     misc_feature    REF000001.1:5..10',
  '                     /label="Remote"',
  'ORIGIN',
  '        1 acgtacgtacgtacgtacgtacgt',
  '//',
  'LOCUS       LINE 8 bp DNA linear',
  'ORIGIN',
  '        1 acgtacgt',
  '//',
].join('\n');

async function parse(data) {
  const browser = {
    populateChromosomeSelect() {},
    updateStatus() {},
    selectChromosome(chromosome) {
      this.currentChromosome = chromosome;
      this.currentPosition = { start: 0, end: this.currentSequence[chromosome].length };
    },
  };
  const loader = new FileManager(browser);
  loader.currentFile = { path: '/fixtures/sequence.gbk', data };
  loader.updateLoadedFilesList = () => {};
  await loader.parseGenBank();
  return browser;
}

function attachView(browser) {
  browser.exportManager = Object.assign(Object.create(ExportManager.prototype), { genomeBrowser: browser });
  const tabs = [{}, {}];
  let activeTab = tabs[0];
  browser.tabManager = {
    getCurrentTabState: () => activeTab,
    clearAllCache: vi.fn(),
  };
  Object.assign(browser, {
    showAddFeatureModal: vi.fn(),
    selectGene: vi.fn(gene => {
      browser.selectedGene = { gene, operonInfo: null };
    }),
    scheduleGeneDetailsPanelUpdate: vi.fn(),
    selectPrimer: vi.fn(),
    uiManager: { showPanel: vi.fn() },
    finalizeSequenceSelection: vi.fn(),
    clearSequenceSelection: vi.fn(),
    refreshCurrentView: vi.fn(),
    showNotification: vi.fn(),
    navigationManager: {
      navigateToPosition: vi.fn((chromosome, start, end) => {
        browser.currentPosition = { start: start - 1, end };
        view.refresh();
        return { success: true };
      }),
    },
  });
  const view = new PlasmidView(browser);
  view.refresh();
  return {
    view,
    activateTab(index) {
      activeTab = tabs[index];
      view.refresh();
    },
  };
}

const el = id => document.getElementById(id);

describe('Plasmid view', () => {
  beforeEach(() => {
    const markup = new DOMParser().parseFromString(workspaceHtml, 'text/html');
    document.body.replaceChildren(
      markup.getElementById('plasmidModeBtn').parentElement,
      markup.getElementById('plasmidSettingsModal'),
      markup.getElementById('statisticsSection'),
      markup.getElementById('plasmidDisplaySection'),
      markup.getElementById('plasmidAnalysisSection'),
      markup.getElementById('genomeViewerSection'),
      markup.getElementById('exportDropdownMenu')
    );
  });

  it('maps both sides of a reverse cross-origin feature to the matching linear intervals', async () => {
    const browser = await parse(fixture);
    const { view, activateTab } = attachView(browser);
    el('plasmidModeBtn').click();
    expect(el('plasmidTopologyControl').hidden).toBe(true);

    const arcs = [...el('plasmidMapFeatures').querySelectorAll('path')];
    expect(arcs).toHaveLength(2);
    expect(arcs.every(arc => arc.classList.contains('plasmid-reverse'))).toBe(true);
    arcs[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(browser.navigationManager.navigateToPosition).toHaveBeenLastCalledWith('CIRCLE', 1, 3);
    expect(browser.finalizeSequenceSelection).toHaveBeenLastCalledWith(
      { chromosome: 'CIRCLE', position: 1, displayPosition: 0 },
      { chromosome: 'CIRCLE', position: 3, displayPosition: 2 }
    );
    const feature = browser.currentAnnotations.CIRCLE[0];
    expect(browser.selectGene).toHaveBeenCalledWith(feature);
    expect(browser.scheduleGeneDetailsPanelUpdate).toHaveBeenCalledWith(feature);
    const entry = view.getFeatureEntry(feature);
    expect(entry.feature.genbankLocation || entry.feature.location).toBe('complement(join(21..24,1..3))');
    view.navigateToSegment(entry.segments[0]);
    expect(browser.navigationManager.navigateToPosition).toHaveBeenLastCalledWith('CIRCLE', 21, 24);

    activateTab(1);
    expect(el('plasmidView').hidden).toBe(true);
    expect(el('genomeViewer').hidden).toBe(false);
    activateTab(0);
    expect(el('plasmidView').hidden).toBe(false);
    expect(el('genomeViewer').hidden).toBe(true);
    browser.selectChromosome('LINE');
    view.refresh();
    expect(el('plasmidView').hidden).toBe(true);
    expect(el('genomeViewer').hidden).toBe(false);
  });

  it('switches between genome and plasmid browsing from the toolbar', async () => {
    const browser = await parse(fixture);
    const { view } = attachView(browser);
    expect(el('plasmidModeBtn').getAttribute('aria-pressed')).toBe('false');
    expect(el('plasmidModeBtn').disabled).toBe(false);

    el('plasmidModeBtn').click();
    expect(el('plasmidView').hidden).toBe(false);
    expect(el('genomeViewer').hidden).toBe(true);
    expect(el('plasmidModeBtn').getAttribute('aria-pressed')).toBe('true');
    expect(browser.uiManager.showPanel).toHaveBeenCalledWith('plasmidDisplaySection');

    expect(el('plasmidRecordStat').textContent).toBe('CIRCLE');
    expect(el('plasmidStatistics').hidden).toBe(false);

    el('plasmidModeBtn').click();
    expect(el('plasmidView').hidden).toBe(true);
    expect(el('genomeViewer').hidden).toBe(false);
    expect(el('plasmidModeBtn').getAttribute('aria-pressed')).toBe('false');
    expect(el('plasmidStatistics').hidden).toBe(true);

    browser.selectChromosome('LINE');
    view.refresh();
    expect(el('plasmidModeBtn').disabled).toBe(true);
  });

  it('restores saved map display options and saves live changes and resets', async () => {
    const browser = await parse(fixture);
    browser.configManager = {
      waitForInit: vi.fn().mockResolvedValue(),
      get: vi.fn().mockReturnValue({ showCenter: false, showViewport: false, colorMode: 'strand' }),
      set: vi.fn(),
    };
    attachView(browser);
    await browser.configManager.waitForInit();
    el('plasmidModeBtn').click();

    expect(el('plasmidColorMode').value).toBe('strand');
    expect(el('plasmidMapName').textContent).toBe('');
    expect(el('plasmidViewportArc').getAttribute('d')).toBe('');
    expect(browser.configManager.set).not.toHaveBeenCalled();

    el('plasmidToggleCenter').click();
    expect(el('plasmidMapName').textContent).toBe('CIRCLE');
    expect(browser.configManager.set).toHaveBeenLastCalledWith(
      'plasmidDisplay',
      expect.objectContaining({ showCenter: true, showViewport: false, colorMode: 'strand' })
    );

    el('plasmidResetDisplaySettings').click();
    expect(el('plasmidColorMode').value).toBe('type');
    expect(el('plasmidViewportArc').getAttribute('d')).not.toBe('');
    expect(browser.configManager.set).toHaveBeenLastCalledWith(
      'plasmidDisplay',
      expect.objectContaining({ showViewport: true, colorMode: 'type' })
    );
  });

  it('preserves feature qualifiers and compound locations in CRLF GenBank records', async () => {
    const browser = await parse(fixture.replace(/\n/g, '\r\n'));
    const feature = browser.currentAnnotations.CIRCLE[0];
    expect(feature.qualifiers).toMatchObject({ label: 'Existing label', note: ['Primary note', 'Second note'] });
    expect(feature.location).toBe('complement(join(21..24,1..3))');
  });

  it('uses explicit FASTA topology and enables the shared plasmid export controls', () => {
    const browser = {
      currentSequence: { CONTIG: 'acgt', OTHER: 'gggg' },
      currentChromosome: 'CONTIG',
      currentPosition: { start: 0, end: 4 },
    };
    attachView(browser);
    el('plasmidModeBtn').click();
    expect(el('plasmidViewBody').hidden).toBe(true);
    el('plasmidCircular').click();
    expect(el('plasmidViewBody').hidden).toBe(false);
    expect(browser.sourceFeatures.CONTIG.topology).toBe('circular');
    expect(browser.sourceFeatures.OTHER).toBeUndefined();
    expect(el('exportPlasmidGenbankBtn').disabled).toBe(false);
    expect(el('exportPlasmidSvgBtn').disabled).toBe(false);
    expect(el('exportPlasmidPngBtn').disabled).toBe(false);
    expect(browser.exportManager.buildGenBankExport({ chromosomes: ['CONTIG'] }).content).toMatch(/LOCUS.*circular/);
    el('plasmidCircular').click();
    expect(el('plasmidViewBody').hidden).toBe(true);
    expect(browser.sourceFeatures.CONTIG.topology).toBeUndefined();
  });

  it('uses shared feature inspection and saves only its record with the original compound coordinates', async () => {
    const browser = await parse(fixture);
    const { view } = attachView(browser);
    el('plasmidModeBtn').click();
    const feature = browser.currentAnnotations.CIRCLE[0];
    view.selectFeature(view.getFeatureEntry(feature));
    expect(browser.selectGene).toHaveBeenCalledWith(feature);
    expect(browser.scheduleGeneDetailsPanelUpdate).toHaveBeenCalledWith(feature);
    feature.qualifiers.label = 'Reviewed';
    feature.qualifiers.note[0] = 'New note';

    const electronAPI = {
      showSaveDialog: vi.fn().mockResolvedValue({ canceled: false, filePath: '/fixtures/copy.gbk' }),
      writeFile: vi.fn().mockResolvedValue({ success: true }),
    };
    vi.stubGlobal('electronAPI', electronAPI);
    try {
      await view.saveGenBank();
    } finally {
      vi.unstubAllGlobals();
    }
    const [[destination, content, , source]] = electronAPI.writeFile.mock.calls;
    expect(destination).toBe('/fixtures/copy.gbk');
    expect(source).toBe('/fixtures/sequence.gbk');
    const reopened = await parse(content);
    expect(Object.keys(reopened.currentSequence)).toEqual(['CIRCLE']);
    expect(reopened.currentSequence.CIRCLE).toBe(browser.currentSequence.CIRCLE);
    expect(reopened.sourceFeatures.CIRCLE.topology).toBe('circular');
    expect(reopened.currentAnnotations.CIRCLE.find(feature => feature.qualifiers?.label === 'Reviewed')).toMatchObject({
      strand: -1,
      location: 'complement(join(21..24,1..3))',
      qualifiers: { label: 'Reviewed', note: ['New note', 'Second note'] },
    });
  });

  it('supports sidebar layers, rotation, zoom, annotation filtering, shared inspection, and deletion', async () => {
    const richFixture = [
      'LOCUS       pTEST 120 bp DNA circular',
      'FEATURES             Location/Qualifiers',
      '     promoter        1..20',
      '                     /label="P_lac"',
      '     CDS             25..84',
      '                     /label="gfp"',
      '                     /product="Green fluorescent protein"',
      '     terminator      90..115',
      '                     /label="T7_term"',
      'ORIGIN',
      '        1 ttgacaattaatcatcggctcgtaatgaaaggagaagaacttttcactggagttgtccca',
      '       61 attcttgttgaattagatggtgatgtatgcgaattcggatccaagcttagatctctcgag',
      '//',
    ].join('\n');

    const browser = await parse(richFixture);
    browser.refreshTrackDisplay = vi.fn();
    const { view } = attachView(browser);
    el('plasmidModeBtn').click();

    // GC ring toggle renders GC paths
    expect(el('plasmidMapGC').children).toHaveLength(0);
    el('plasmidToggleGC').click();
    expect(el('plasmidMapGC').querySelectorAll('path')).toHaveLength(3);

    // Rotation and zoom update controls and SVG transform
    el('plasmidRotateCW').click();
    expect(el('plasmidRotateReset').textContent).toBe('45°');
    el('plasmidRotateReset').click();
    expect(el('plasmidRotateReset').textContent).toBe('0°');

    el('plasmidZoomIn').click();
    expect(el('plasmidZoomReset').textContent).toBe('125%');
    expect(el('plasmidMapStage').getAttribute('transform')).toContain('scale(1.25)');
    el('plasmidZoomReset').click();
    expect(el('plasmidMapStage').hasAttribute('transform')).toBe(false);

    // Feature filtering narrows the navigation choices; selection opens shared Gene Details.
    el('plasmidFeatureSearch').value = 'gfp';
    el('plasmidFeatureSearch').dispatchEvent(new Event('input'));
    expect(el('plasmidFeature').options).toHaveLength(2);
    const gfp = browser.currentAnnotations.pTEST.find(feature => feature.qualifiers?.label === 'gfp');
    el('plasmidFeature').value = String(view.getFeatureEntry(gfp).index);
    el('plasmidFeature').dispatchEvent(new Event('change'));
    expect(browser.selectGene).toHaveBeenCalledWith(gfp);
    expect(browser.scheduleGeneDetailsPanelUpdate).toHaveBeenCalledWith(gfp);

    // The shared inspector action removes the annotation and refreshes tracks.
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true)
    );
    try {
      view.deleteSelectedAnnotation({ ...gfp, _genbankSourceFeature: gfp });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(browser.currentAnnotations.pTEST.some(f => f.qualifiers?.label === 'gfp')).toBe(false);
    expect(browser.refreshTrackDisplay).toHaveBeenCalledOnce();
  });

  it('maps circular restriction sites, runs virtual circular digests, renders primers, and exports standalone SVG', async () => {
    const cloningFixture = [
      'LOCUS       pCLONE 120 bp DNA circular',
      'FEATURES             Location/Qualifiers',
      '     CDS             10..70',
      '                     /label="ori_gene"',
      'ORIGIN',
      '        1 aaaaaaaaagaattcaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaggatccaaaaaaaaaaa',
      '       61 aaaaaaaaaaaaaaaaaaaaaaaaagcttaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      '//',
    ].join('\n');

    const browser = await parse(cloningFixture);
    browser.primerManager = {
      getRenderableBindingSites: () => [
        { id: 'p1', name: 'Fwd_check', start: 5, end: 24, strand: 1, mismatches: 0, tm: 58.4 },
      ],
    };
    const { view } = attachView(browser);
    el('plasmidModeBtn').click();

    // Primers overlay & tab
    expect(el('plasmidMapPrimers').querySelectorAll('path')).toHaveLength(1);
    expect(el('plasmidTabCountPrimers').textContent).toBe('1');
    el('plasmidAnalysisSection').querySelector('[data-plasmid-tab="primers"]').click();
    expect(el('plasmidPrimerList').textContent).toContain('Fwd_check');
    el('plasmidPrimerList').querySelector('button').click();
    expect(browser.selectPrimer).toHaveBeenCalledWith(expect.objectContaining({ name: 'Fwd_check' }));

    // Enzymes tab finds EcoRI, BamHI, HindIII as unique cutters
    el('plasmidAnalysisSection').querySelector('[data-plasmid-tab="enzymes"]').click();
    const enzymeRows = [...el('plasmidEnzymeList').querySelectorAll('.plasmid-enzyme-row')];
    const ecoRow = enzymeRows.find(r => r.textContent.includes('EcoRI'));
    const bamRow = enzymeRows.find(r => r.textContent.includes('BamHI'));
    expect(ecoRow).toBeDefined();
    expect(bamRow).toBeDefined();

    // Clicking cut site pill navigates to EcoRI recognition site
    ecoRow.querySelector('.plasmid-site-pill').click();
    expect(browser.navigationManager.navigateToPosition).toHaveBeenLastCalledWith('pCLONE', 10, 15);

    // Check EcoRI + BamHI and run virtual circular digest
    ecoRow.querySelector('input[type="checkbox"]').click();
    bamRow.querySelector('input[type="checkbox"]').click();
    el('plasmidRunDigestBtn').click();

    expect(el('plasmidPanelDigest').hidden).toBe(false);
    const fragRows = [...el('plasmidDigestFragments').querySelectorAll('.plasmid-digest-row')];
    expect(fragRows).toHaveLength(2);
    expect(el('plasmidDigestGel').querySelector('svg')).not.toBeNull();

    // Clicking a fragment highlights its arc on the circular map
    fragRows[1].click();
    expect(el('plasmidDigestArc').getAttribute('d')).toContain('A ');

    // Export standalone SVG via electronAPI
    const electronAPI = {
      showSaveDialog: vi.fn().mockResolvedValue({ canceled: false, filePath: '/fixtures/pCLONE.svg' }),
      writeFile: vi.fn().mockResolvedValue({ success: true }),
    };
    vi.stubGlobal('electronAPI', electronAPI);
    try {
      await view.exportSvg();
    } finally {
      vi.unstubAllGlobals();
    }
    const [[svgPath, svgContent]] = electronAPI.writeFile.mock.calls;
    expect(svgPath).toBe('/fixtures/pCLONE.svg');
    expect(svgContent).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(svgContent).toContain('<style>');
    expect(svgContent).not.toContain('id="plasmidViewportArc"');
  });
});

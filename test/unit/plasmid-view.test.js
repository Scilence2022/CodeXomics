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
    editGeneAnnotation: vi.fn(),
    actionManager: { showActionList: vi.fn() },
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
    document.body.replaceChildren(markup.getElementById('plasmidViewControl'), markup.getElementById('plasmidView'));
  });

  it('maps both sides of a reverse cross-origin feature to the matching linear intervals', async () => {
    const browser = await parse(fixture);
    const { view, activateTab } = attachView(browser);
    expect(el('plasmidViewControl').hidden).toBe(false);
    el('plasmidViewToggle').click();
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
    expect(el('plasmidFeatureLocation').textContent).toBe('complement(join(21..24,1..3))');
    el('plasmidFeatureSegments').firstElementChild.click();
    expect(browser.navigationManager.navigateToPosition).toHaveBeenLastCalledWith('CIRCLE', 21, 24);

    activateTab(1);
    expect(el('plasmidView').hidden).toBe(true);
    activateTab(0);
    expect(el('plasmidView').hidden).toBe(false);
    browser.selectChromosome('LINE');
    view.refresh();
    expect(el('plasmidViewControl').hidden).toBe(true);
    expect(el('plasmidView').hidden).toBe(true);
  });

  it('uses explicit FASTA topology and the existing add annotation and edit queue controls', () => {
    const browser = {
      currentSequence: { CONTIG: 'acgt', OTHER: 'gggg' },
      currentChromosome: 'CONTIG',
      currentPosition: { start: 0, end: 4 },
    };
    attachView(browser);
    el('plasmidViewToggle').click();
    expect(el('plasmidViewBody').hidden).toBe(true);
    el('plasmidCircular').click();
    expect(el('plasmidViewBody').hidden).toBe(false);
    expect(browser.sourceFeatures.CONTIG.topology).toBe('circular');
    expect(browser.sourceFeatures.OTHER).toBeUndefined();
    el('plasmidAddFeature').click();
    el('plasmidEditQueue').click();
    expect(browser.showAddFeatureModal).toHaveBeenCalledWith('misc_feature');
    expect(browser.actionManager.showActionList).toHaveBeenCalledOnce();
    expect(browser.exportManager.buildGenBankExport({ chromosomes: ['CONTIG'] }).content).toMatch(/LOCUS.*circular/);
    el('plasmidCircular').click();
    expect(el('plasmidViewBody').hidden).toBe(true);
    expect(browser.sourceFeatures.CONTIG.topology).toBeUndefined();
  });

  it('opens the selected feature for editing and saves only its record with the original compound coordinates', async () => {
    const browser = await parse(fixture);
    const { view } = attachView(browser);
    el('plasmidViewToggle').click();
    const feature = browser.currentAnnotations.CIRCLE[0];
    view.showLinearFeature(feature);
    el('plasmidEditAnnotation').click();
    expect(browser.editGeneAnnotation).toHaveBeenCalledWith(feature);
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

  it('supports layer toggles, rotation, zoom, feature filtering, copy DNA/AA, and annotation deletion', async () => {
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
    attachView(browser);
    el('plasmidViewToggle').click();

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

    // Feature filtering narrows list
    el('plasmidFeatureSearch').value = 'gfp';
    el('plasmidFeatureSearch').dispatchEvent(new Event('input'));
    const rows = [...el('plasmidFeatureList').querySelectorAll('.plasmid-list-row')];
    expect(rows).toHaveLength(1);
    rows[0].click();

    // CDS selected -> Copy DNA and Copy AA available
    expect(el('plasmidCopyDNA').hidden).toBe(false);
    expect(el('plasmidCopyAA').hidden).toBe(false);
    expect(el('plasmidFeatureQualifiers').textContent).toContain('/product');

    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    try {
      el('plasmidCopyDNA').click();
      await Promise.resolve();
      expect(writeText).toHaveBeenCalledWith(browser.currentSequence.pTEST.slice(24, 84).toUpperCase());

      el('plasmidCopyAA').click();
      await Promise.resolve();
      expect(writeText.mock.calls[1][0]).toMatch(/^M/);
    } finally {
      vi.unstubAllGlobals();
    }

    // Delete annotation removes feature and refreshes tracks
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true)
    );
    try {
      el('plasmidDeleteAnnotation').click();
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
    el('plasmidViewToggle').click();

    // Primers overlay & tab
    expect(el('plasmidMapPrimers').querySelectorAll('path')).toHaveLength(1);
    expect(el('plasmidTabCountPrimers').textContent).toBe('1');
    el('plasmidView').querySelector('[data-plasmid-tab="primers"]').click();
    expect(el('plasmidPrimerList').textContent).toContain('Fwd_check');

    // Enzymes tab finds EcoRI, BamHI, HindIII as unique cutters
    el('plasmidView').querySelector('[data-plasmid-tab="enzymes"]').click();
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

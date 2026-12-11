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
});

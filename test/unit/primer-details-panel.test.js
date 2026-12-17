import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const PrimerDetailsPanel = require(path.join(process.cwd(), 'src/renderer/modules/PrimerDetailsPanel.js'));
const PrimerDesigner = require(path.join(process.cwd(), 'src/renderer/modules/PrimerDesigner.js'));
const PrimerLibraryUI = require(path.join(process.cwd(), 'src/renderer/modules/PrimerLibraryUI.js'));
const GenomeViewManager = require(path.join(process.cwd(), 'src/renderer/modules/GenomeViewManager.js'));

const TAIL = 'CCCGATCGCCAGGACC';
const ANNEAL = 'GGGCATTTTCAGGAAGGTTA';

function renderableSite(overrides = {}) {
  return {
    id: 'primer_1:site_1',
    type: 'primer_binding',
    origin: 'predicted',
    name: 'test111',
    sequence: `${TAIL}${ANNEAL}`,
    primerSequence: ANNEAL,
    fivePrimeTail: TAIL,
    bindingSequence: ANNEAL,
    chromosome: 'U00096',
    start: 3134855,
    end: 3134874,
    strand: '+',
    fivePrimePhosphate: false,
    qualifiers: {
      gene: 'test111',
      label: 'test111',
      sequence: `${TAIL}${ANNEAL}`,
      binding_sequence: ANNEAL,
      five_prime_phosphate: false,
      note: '',
    },
    ...overrides,
  };
}

describe('PrimerDetailsPanel.buildModel', () => {
  const panel = new PrimerDetailsPanel(null, { designer: PrimerDesigner });

  it('separates the 5-prime tail and compares only the annealing region to the genome', () => {
    const model = panel.buildModel(renderableSite());
    expect(model.tailLength).toBe(TAIL.length);
    expect(model.annealing).toBe(ANNEAL);
    expect(model.comparable).toBe(true);
    expect(model.mismatchPositions).toEqual([]);
    expect(model.quality.tm).toBeCloseTo(57.91, 1);
    expect(model.quality.fullTm).toBeGreaterThan(model.quality.tm);
  });

  it('collapses the genomic binding window for an exact match and allows it to expand', () => {
    document.body.innerHTML = panel.renderHtml(panel.buildModel(renderableSite()));
    const bindingWindow = document.querySelector('.primer-genome-binding-window');
    expect(bindingWindow.open).toBe(false);
    bindingWindow.querySelector('summary').click();
    expect(bindingWindow.open).toBe(true);
    expect(bindingWindow.querySelector('.primer-mismatch-summary').textContent).toContain('matches the loaded genome');
  });

  it('hides internal qualifiers from Additional Information', () => {
    const model = panel.buildModel(
      renderableSite({ qualifiers: { ...renderableSite().qualifiers, color: '#a21caf' } })
    );
    const labels = model.infoItems.map(item => item.label.toLowerCase());
    expect(labels).not.toContain('binding sequence');
    expect(labels).not.toContain('five prime phosphate');
    expect(labels).not.toContain('color');
  });

  it('numbers mismatches from the oligo 5-prime end and estimates the site Tm', () => {
    const genome = `${ANNEAL.slice(0, -2)}C${ANNEAL.slice(-1)}`; // mismatch 2 nt from the 3' end
    const model = panel.buildModel(renderableSite({ bindingSequence: genome }));
    expect(model.mismatchPositions).toEqual([ANNEAL.length - 2]);
    expect(model.threePrimeMismatches).toBe(1);
    expect(model.siteBinding.tm).toBeLessThan(model.quality.tm);
    document.body.innerHTML = panel.renderHtml(model);
    const bindingWindow = document.querySelector('.primer-genome-binding-window');
    expect(bindingWindow.open).toBe(true);
    const summary = bindingWindow.querySelector('.primer-mismatch-summary').textContent;
    expect(summary).toContain(`oligo position ${TAIL.length + ANNEAL.length - 1}`);
    expect(summary).toContain("within 5 nt of the 3' end");
  });

  it('reads the genome window from the chromosome when the site has none, reverse strand included', () => {
    const chromosomeSequence = `AAAA${PrimerDetailsPanel.reverseComplement(ANNEAL)}AAAA`;
    const model = panel.buildModel(
      { name: 'R1', sequence: ANNEAL, start: 5, end: 24, strand: -1, qualifiers: {} },
      { chromosome: 'chr1', chromosomeSequence }
    );
    expect(model.genomeWindow).toBe(ANNEAL);
    expect(model.mismatchPositions).toEqual([]);
  });

  it('falls back to Tm/GC parsed from the note when no designer is available', () => {
    const bare = new PrimerDetailsPanel(null, { designer: { notADesigner: true } });
    const model = bare.buildModel({
      name: 'legacy',
      start: 1,
      end: 20,
      strand: 1,
      description: 'Tm: 61.2 GC: 50',
      qualifiers: {},
    });
    expect(model.quality).toBeNull();
    expect(model.fallback).toEqual({ tm: 61.2, gcContent: 50 });
  });
});

describe('PrimerDetailsPanel.render', () => {
  let container;
  let genomeBrowser;

  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    document.body.innerHTML = '<div id="primerDetailsContent"></div>';
    container = document.getElementById('primerDetailsContent');
    genomeBrowser = {
      showNotification: vi.fn(),
      navigationManager: { navigateToPosition: vi.fn(() => ({ success: true })) },
    };
  });

  it('shows QC cards, conditions, tail legend and no leaked fields', () => {
    new PrimerDetailsPanel(genomeBrowser, { designer: PrimerDesigner }).render(container, renderableSite());
    const text = container.textContent;
    expect(text).toContain('Tm (annealing)');
    expect(text).toContain('Tm (full oligo)');
    expect(text).toContain('Mg²⁺');
    expect(text).toContain("16 nt 5' tail");
    expect(text).toContain('Predicted site');
    expect(text).not.toContain('Five Prime Phosphate');
    expect(container.querySelectorAll('.primer-base.primer-base-tail')).toHaveLength(TAIL.length);
    expect(container.querySelector('[data-check="hairpin"]')).toBeTruthy();
    expect(container.querySelector('[data-check="selfDimer"]')).toBeTruthy();
  });

  it('zooms on the primer chromosome, not the selected one', () => {
    new PrimerDetailsPanel(genomeBrowser, { designer: PrimerDesigner }).render(container, renderableSite());
    container.querySelector('.primer-zoom-btn').click();
    expect(genomeBrowser.navigationManager.navigateToPosition).toHaveBeenCalledWith(
      'U00096',
      3134855 - 200,
      3134874 + 200
    );
  });

  it('copies the full oligo and reports clipboard failures', async () => {
    const writeText = vi.fn(() => Promise.reject(new Error('denied')));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    new PrimerDetailsPanel(genomeBrowser, { designer: PrimerDesigner }).render(container, renderableSite());
    expect(container.querySelector('.primer-actions button').classList.contains('primer-edit-btn')).toBe(true);
    container.querySelector('.primer-sequence-heading .primer-copy-btn').click();
    await Promise.resolve();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith(`${TAIL}${ANNEAL}`);
    expect(genomeBrowser.showNotification).toHaveBeenCalledWith('Could not copy sequence: denied', 'error');
  });

  it('opens the inline editor inside Primer Details for the rendered binding site', () => {
    vi.useFakeTimers();
    const site = renderableSite({ primerId: 'primer_1', fivePrimePhosphate: true });
    const storedPrimer = {
      id: 'primer_1',
      name: 'Saved primer',
      sequence: site.sequence,
      fivePrimeTail: TAIL,
      tags: ['cloning', 'qPCR'],
      notes: 'original note',
      color: '#1d4ed8',
      fivePrimePhosphate: true,
    };
    genomeBrowser.primerManager = {
      getPrimer: vi.fn(() => storedPrimer),
      normalizeSequence: value => String(value || '').toUpperCase().replace(/[^ATCGN]/g, ''),
    };
    genomeBrowser.primerLibraryUI = new PrimerLibraryUI(genomeBrowser);
    new PrimerDetailsPanel(genomeBrowser).render(container, site);

    const editBtn = container.querySelector('.primer-edit-btn');
    editBtn.click();

    expect(genomeBrowser.primerManager.getPrimer).toHaveBeenCalledWith('primer_1');
    expect(document.getElementById('primerEditModal')).toBeNull();
    const host = container.querySelector('[data-role="inline-editor"]');
    expect(host.hidden).toBe(false);
    expect(editBtn.getAttribute('aria-expanded')).toBe('true');
    const editor = host.querySelector('.primer-inline-editor');
    expect(editor).toBeTruthy();
    expect(editor.querySelector('[data-role="f-id"]').value).toBe('primer_1');
    expect(editor.querySelector('[data-role="f-name"]').value).toBe('Saved primer');
    expect(editor.querySelector('[data-role="f-tail"]').value).toBe(TAIL);
    expect(editor.querySelector('[data-role="f-tags"]').value).toBe('cloning, qPCR');
    expect(editor.querySelector('[data-role="f-notes"]').value).toBe('original note');
    expect(editor.querySelector('[data-role="f-color"]').value).toBe('#1d4ed8');
    expect(editor.querySelector('[data-role="f-phos"]').checked).toBe(true);
    expect(container.querySelector('.primer-phosphate-badge').textContent).toBe('P');
    expect(editor.querySelector('.primer-phosphate-badge').textContent).toBe('P');

    // Clicking Cancel closes the inline editor
    editor.querySelector('[data-action="edit-cancel"]').click();
    expect(host.hidden).toBe(true);
    expect(editBtn.getAttribute('aria-expanded')).toBe('false');
  });

  it('supports reverse complement and saving changes directly from the inline editor', async () => {
    const site = renderableSite({ primerId: 'primer_1' });
    const storedPrimer = {
      id: 'primer_1',
      name: 'bla_Rev',
      sequence: ANNEAL,
      fivePrimeTail: '',
      tags: ['pcr'],
      notes: 'initial',
      color: '#1d4ed8',
      fivePrimePhosphate: false,
    };
    const updatedPrimer = { ...storedPrimer, name: 'bla_Rev_v2' };
    genomeBrowser.primerManager = {
      getPrimer: vi.fn(() => storedPrimer),
      updatePrimer: vi.fn(async () => updatedPrimer),
      normalizeSequence: value => String(value || '').toUpperCase().replace(/[^ATCGN]/g, ''),
      reverseComplement: seq => PrimerDetailsPanel.reverseComplement(seq),
    };
    genomeBrowser.refreshSelectedPrimer = vi.fn();
    genomeBrowser.primerLibraryUI = new PrimerLibraryUI(genomeBrowser);
    new PrimerDetailsPanel(genomeBrowser).render(container, site);

    container.querySelector('.primer-edit-btn').click();
    const editor = container.querySelector('.primer-inline-editor');

    // Reverse complement updates sequence input
    editor.querySelector('[data-action="edit-revcomp"]').click();
    const rcSeq = PrimerDetailsPanel.reverseComplement(ANNEAL);
    expect(editor.querySelector('[data-role="f-seq"]').value).toBe(rcSeq);

    // Edit fields and save
    editor.querySelector('[data-role="f-name"]').value = 'bla_Rev_v2';
    editor.querySelector('[data-role="f-tags"]').value = 'cloning, seq';
    editor.querySelector('[data-role="f-notes"]').value = 'updated note';
    editor.querySelector('[data-role="f-phos"]').checked = true;
    editor.querySelector('[data-action="edit-save"]').click();

    await vi.waitFor(() => {
      expect(genomeBrowser.primerManager.updatePrimer).toHaveBeenCalledWith('primer_1', {
        name: 'bla_Rev_v2',
        sequence: rcSeq,
        fivePrimeTail: '',
        color: '#1d4ed8',
        fivePrimePhosphate: true,
        tags: ['cloning', 'seq'],
        notes: 'updated note',
      });
    });
    expect(genomeBrowser.refreshSelectedPrimer).toHaveBeenCalledWith(updatedPrimer);
    expect(container.querySelector('[data-role="inline-editor"]').hidden).toBe(true);
  });

  it('lists saved binding sites on the inspected chromosome and navigates to them', () => {
    const site = renderableSite({ primerId: 'primer_1' });
    genomeBrowser.primerManager = {
      getPrimer: () => ({ id: 'primer_1' }),
      getSitesForPrimer: vi.fn(() => [site]),
    };
    genomeBrowser.primerLibraryUI = new PrimerLibraryUI(genomeBrowser);
    new PrimerDetailsPanel(genomeBrowser).render(container, site);

    const host = container.querySelector('[data-role="saved-binding-sites"]');
    expect(host.textContent).toContain('Binding sites on U00096');
    expect(host.querySelector('.primer-binding-count').textContent).toBe('1');
    host.querySelector('button').click();
    expect(genomeBrowser.navigationManager.navigateToPosition).toHaveBeenCalledWith(
      'U00096',
      site.start - PrimerLibraryUI.LOCATE_MIN_FLANK_BP,
      site.end + PrimerLibraryUI.LOCATE_MIN_FLANK_BP
    );
  });

  it('reports a missing primer without opening the inline editor or add dialog', () => {
    genomeBrowser.primerManager = { getPrimer: vi.fn(() => null) };
    genomeBrowser.primerLibraryUI = new PrimerLibraryUI(genomeBrowser);
    new PrimerDetailsPanel(genomeBrowser).render(container, renderableSite({ primerId: 'missing' }));

    container.querySelector('.primer-edit-btn').click();

    expect(container.querySelector('[data-role="inline-editor"]').hidden).toBe(true);
    expect(document.getElementById('primerEditModal')).toBeNull();
    expect(genomeBrowser.showNotification).toHaveBeenCalledWith('This primer is unavailable in the library', 'error');
  });
});

describe('GenomeViewManager primer panel restore', () => {
  it('re-renders the panel from the saved primer instead of restoring dead HTML', () => {
    document.body.innerHTML = `
      <div id="primerDetailsSection" style="display: block">
        <div id="primerDetailsContent"><button class="primer-zoom-btn"></button></div>
      </div>`;
    const site = renderableSite();
    const genomeBrowser = { selectedPrimer: site, populatePrimerDetails: vi.fn() };
    const context = { genomeBrowser, updateSidebarVisibilityForView: vi.fn() };
    const tabState = { id: 'tab-1' };

    GenomeViewManager.prototype.saveSidebarPanelStates.call(context, tabState);
    expect(tabState.sidebarPanels.primerDetailsSection.primer).toBe(site);

    genomeBrowser.selectedPrimer = null;
    document.getElementById('primerDetailsSection').style.display = 'none';
    GenomeViewManager.prototype.restoreSidebarPanelStates.call(context, tabState);

    expect(genomeBrowser.populatePrimerDetails).toHaveBeenCalledWith(site);
    expect(genomeBrowser.selectedPrimer).toBe(site);
    expect(document.getElementById('primerDetailsSection').style.display).toBe('block');
  });

  it('hides the panel and clears the selection for a tab without a primer', () => {
    document.body.innerHTML = '<div id="primerDetailsSection" style="display: block"></div>';
    const genomeBrowser = { selectedPrimer: renderableSite(), populatePrimerDetails: vi.fn() };
    GenomeViewManager.prototype.restoreSidebarPanelStates.call(
      { genomeBrowser, updateSidebarVisibilityForView: vi.fn() },
      { id: 'tab-2' }
    );
    expect(genomeBrowser.selectedPrimer).toBeNull();
    expect(genomeBrowser.populatePrimerDetails).not.toHaveBeenCalled();
    expect(document.getElementById('primerDetailsSection').style.display).toBe('none');
  });
});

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
    document.body.innerHTML = `
      <div id="primerDetailsSection">
        <div class="section-header">
          <h3>Primer Details</h3>
          <div class="section-header-buttons">
            <button type="button" id="primerDetailsEditBtn" disabled></button>
            <button type="button" id="primerDetailsSaveBtn" disabled></button>
          </div>
        </div>
        <div id="primerDetailsContent"></div>
      </div>`;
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
    expect(container.querySelector('.primer-actions')).toBeNull();
    container.querySelector('.primer-sequence-heading .primer-copy-btn').click();
    await Promise.resolve();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith(`${TAIL}${ANNEAL}`);
    expect(genomeBrowser.showNotification).toHaveBeenCalledWith('Could not copy sequence: denied', 'error');
  });

  it('toggles in-place editing from the header and activates Save only when dirty', () => {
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
      normalizeSequence: value =>
        String(value || '')
          .toUpperCase()
          .replace(/[^ATCGN]/g, ''),
    };
    genomeBrowser.primerLibraryUI = new PrimerLibraryUI(genomeBrowser);
    new PrimerDetailsPanel(genomeBrowser).render(container, site);

    const editBtn = document.getElementById('primerDetailsEditBtn');
    const saveBtn = document.getElementById('primerDetailsSaveBtn');
    expect(editBtn.disabled).toBe(false);
    expect(saveBtn.disabled).toBe(true);

    editBtn.click();

    expect(genomeBrowser.primerManager.getPrimer).toHaveBeenCalledWith('primer_1');
    expect(document.getElementById('primerEditModal')).toBeNull();
    expect(editBtn.getAttribute('aria-pressed')).toBe('true');
    expect(saveBtn.disabled).toBe(true);

    const nameInput = container.querySelector('.primer-name [data-field="name"]');
    const seqTextarea = container.querySelector('.primer-sequence-section [data-field="sequence"]');
    expect(nameInput.value).toBe('Saved primer');
    expect(seqTextarea.value).toBe(site.sequence);
    expect(container.querySelector('[data-field="fivePrimeTail"]').value).toBe(TAIL);
    expect(container.querySelector('[data-field="tags"]').value).toBe('cloning, qPCR');
    expect(container.querySelector('[data-field="notes"]').value).toBe('original note');
    expect(container.querySelector('[data-field="color"]').value).toBe('#1d4ed8');
    expect(container.querySelector('[data-field="fivePrimePhosphate"]').checked).toBe(true);

    // Editing name activates Save; reverting disables Save again
    nameInput.value = 'Renamed primer';
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(saveBtn.disabled).toBe(false);

    nameInput.value = 'Saved primer';
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(saveBtn.disabled).toBe(true);

    // Clicking Edit again exits in-place edit mode
    editBtn.click();
    expect(editBtn.getAttribute('aria-pressed')).toBe('false');
    expect(saveBtn.disabled).toBe(true);
    expect(container.querySelector('[data-field="name"]')).toBeNull();
  });

  it('supports reverse complement and saving in-place changes via the header Save button', async () => {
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
      normalizeSequence: value =>
        String(value || '')
          .toUpperCase()
          .replace(/[^ATCGN]/g, ''),
      reverseComplement: seq => PrimerDetailsPanel.reverseComplement(seq),
    };
    genomeBrowser.refreshSelectedPrimer = vi.fn();
    genomeBrowser.primerLibraryUI = new PrimerLibraryUI(genomeBrowser);
    new PrimerDetailsPanel(genomeBrowser).render(container, site);

    const editBtn = document.getElementById('primerDetailsEditBtn');
    const saveBtn = document.getElementById('primerDetailsSaveBtn');
    editBtn.click();

    // Reverse complement updates sequence textarea and activates Save
    container.querySelector('[data-action="revcomp"]').click();
    const rcSeq = PrimerDetailsPanel.reverseComplement(ANNEAL);
    expect(container.querySelector('[data-field="sequence"]').value).toBe(rcSeq);
    expect(saveBtn.disabled).toBe(false);

    // Edit fields in-place and click header Save
    container.querySelector('[data-field="name"]').value = 'bla_Rev_v2';
    container.querySelector('[data-field="tags"]').value = 'cloning, seq';
    container.querySelector('[data-field="notes"]').value = 'updated note';
    container.querySelector('[data-field="fivePrimePhosphate"]').checked = true;
    saveBtn.click();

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
    expect(editBtn.getAttribute('aria-pressed')).toBe('false');
    expect(saveBtn.disabled).toBe(true);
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

  it('reports a missing primer without entering edit mode or opening a modal', () => {
    genomeBrowser.primerManager = { getPrimer: vi.fn(() => null) };
    genomeBrowser.primerLibraryUI = new PrimerLibraryUI(genomeBrowser);
    new PrimerDetailsPanel(genomeBrowser).render(container, renderableSite({ primerId: 'missing' }));

    document.getElementById('primerDetailsEditBtn').click();

    expect(container.querySelector('[data-field="name"]')).toBeNull();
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

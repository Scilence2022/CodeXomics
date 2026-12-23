import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const SequenceUtils = require(path.join(process.cwd(), 'src/renderer/modules/SequenceUtils.js'));

function makePrimer(overrides = {}) {
  return {
    id: 'p1:site1',
    primerId: 'p1',
    bindingSiteId: 'site1',
    type: 'primer_binding',
    name: 'FwdPrimer_1',
    sequence: 'ATGGCTAGCTAGCTA',
    primerSequence: 'ATGGCTAGCTAGCTA',
    chromosome: 'chr1',
    start: 10,
    end: 24,
    strand: '+',
    tm: 58.4,
    mismatches: [],
    qualifiers: { label: 'FwdPrimer_1' },
    ...overrides,
  };
}

function createFixture(options = {}) {
  const primer = makePrimer(options.primer);
  const storedPrimer =
    options.storedPrimer !== undefined
      ? options.storedPrimer
      : { id: 'p1', name: primer.name, sequence: primer.sequence };
  const clipboardWriteText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: clipboardWriteText },
    configurable: true,
  });

  const primerManager = {
    getPrimer: vi.fn(id => (storedPrimer && id === storedPrimer.id ? storedPrimer : null)),
    getPairForPrimer: vi.fn(() => options.pair || null),
    removePrimer: vi.fn().mockResolvedValue(true),
    getRenderableBindingSites: vi.fn(() => [primer]),
  };

  const genomeBrowser = {
    currentChromosome: 'chr1',
    currentSequence: { chr1: 'A'.repeat(500) },
    selectedPrimer: options.selectedPrimer || null,
    visibleTracks: new Set(options.visibleTracks || ['genes', 'primers']),
    primerManager: options.noPrimerManager ? null : primerManager,
    primerDetailsPanel: {
      openInlineEditor: vi.fn(),
    },
    primerLibraryUI: {
      open: vi.fn(),
      openEdit: vi.fn(),
      refresh: vi.fn(),
    },
    navigationManager: {
      navigateToPosition: vi.fn(() => ({ success: true })),
    },
    trackRenderer: {
      getTrackSettings: () => ({}),
    },
    selectPrimer: vi.fn(),
    clearGeneSelection: vi.fn(),
    highlightGeneSequence: vi.fn(),
    showNotification: vi.fn(),
    displayGenomeView: vi.fn(),
    getQualifierValue: (qualifiers, key) => qualifiers?.[key] || '',
  };

  const utils = new SequenceUtils(genomeBrowser);
  utils.displayEnhancedSequence = vi.fn();
  utils.scrollToPosition = vi.fn();

  const container = document.createElement('div');
  container.id = 'sequenceContent';
  document.body.appendChild(container);

  const primerBox = document.createElement('div');
  primerBox.className = 'sequence-primer-binding-box primer-select-target';
  primerBox.dataset.primerId = primer.id;
  primerBox.dataset.primerStart = String(primer.start);
  primerBox.dataset.primerEnd = String(primer.end);
  primerBox.dataset.primerStrand = primer.strand === -1 || primer.strand === '-' ? '-' : '+';
  primerBox.dataset.chromosome = primer.chromosome;
  container.appendChild(primerBox);

  const plainBase = document.createElement('span');
  plainBase.className = 'sequence-base';
  container.appendChild(plainBase);

  utils.sequenceLayout = {
    container,
    chromosome: 'chr1',
    primerBindings: [primer],
  };
  utils.attachSequenceClickHandlers(container);

  return { utils, genomeBrowser, primerManager, primer, container, primerBox, plainBase, clipboardWriteText };
}

function dispatchContextMenu(target, clientX = 120, clientY = 180) {
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  });
  target.dispatchEvent(event);
  return event;
}

describe('Sequence Track primer right-click context menu', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('opens a context menu when right-clicking a primer target and ignores non-primer targets', () => {
    const { primerBox, plainBase } = createFixture();

    dispatchContextMenu(plainBase);
    expect(document.querySelector('.sequence-primer-context-menu')).toBeNull();

    const event = dispatchContextMenu(primerBox, 100, 140);
    expect(event.defaultPrevented).toBe(true);

    const menu = document.querySelector('.sequence-primer-context-menu');
    expect(menu).not.toBeNull();
    expect(menu.getAttribute('role')).toBe('menu');
    expect(menu.querySelector('.sequence-primer-context-menu-name').textContent).toBe('FwdPrimer_1');
    expect(menu.querySelector('.sequence-primer-context-menu-meta').textContent).toContain('chr1:10-24');
    expect(menu.querySelector('.sequence-primer-context-menu-meta').textContent).toContain('15 bp');
    expect(menu.querySelector('.sequence-primer-context-menu-meta').textContent).toContain('Tm 58.4°C');
  });

  it('triggers View Details, Edit Primer, Zoom, Highlight, and Open Primer Library actions', () => {
    const { genomeBrowser, primer, primerBox, utils } = createFixture();

    dispatchContextMenu(primerBox);
    document.querySelector('[data-action="view-details"]').click();
    expect(genomeBrowser.selectPrimer).toHaveBeenCalledWith(primer);
    expect(document.querySelector('.sequence-primer-context-menu')).toBeNull();

    dispatchContextMenu(primerBox);
    document.querySelector('[data-action="edit-primer"]').click();
    expect(genomeBrowser.selectPrimer).toHaveBeenCalledTimes(2);
    expect(genomeBrowser.primerDetailsPanel.openInlineEditor).toHaveBeenCalledTimes(1);

    dispatchContextMenu(primerBox);
    document.querySelector('[data-action="zoom-to-primer"]').click();
    expect(genomeBrowser.navigationManager.navigateToPosition).toHaveBeenCalledWith('chr1', 1, 224);
    expect(utils.scrollToPosition).toHaveBeenCalledWith(9, 'center');

    dispatchContextMenu(primerBox);
    document.querySelector('[data-action="highlight-binding"]').click();
    expect(genomeBrowser.highlightGeneSequence).toHaveBeenCalledWith(primer);

    dispatchContextMenu(primerBox);
    document.querySelector('[data-action="open-library"]').click();
    expect(genomeBrowser.primerLibraryUI.open).toHaveBeenCalledTimes(1);
  });

  it('copies sequence, reverse complement, and binding info to the clipboard', async () => {
    const { primerBox, clipboardWriteText } = createFixture();

    dispatchContextMenu(primerBox);
    document.querySelector('[data-action="copy-sequence"]').click();
    await Promise.resolve();
    expect(clipboardWriteText).toHaveBeenLastCalledWith('ATGGCTAGCTAGCTA');

    dispatchContextMenu(primerBox);
    document.querySelector('[data-action="copy-revcomp"]').click();
    await Promise.resolve();
    expect(clipboardWriteText).toHaveBeenLastCalledWith('TAGCTAGCTAGCCAT');

    dispatchContextMenu(primerBox);
    document.querySelector('[data-action="copy-info"]').click();
    await Promise.resolve();
    const infoText = clipboardWriteText.mock.calls.at(-1)[0];
    expect(infoText).toContain('Primer: FwdPrimer_1');
    expect(infoText).toContain("Sequence (5'-3'): ATGGCTAGCTAGCTA");
    expect(infoText).toContain('Position: chr1:10-24 (+)');
    expect(infoText).toContain('Tm: 58.4°C');
  });

  it('deletes the primer after confirmation, clears selection, and refreshes the sequence view', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const primerObj = makePrimer();
    const { genomeBrowser, primerManager, primerBox, utils } = createFixture({
      primer: primerObj,
      selectedPrimer: primerObj,
      pair: { id: 'pair1', forwardId: 'p1', reverseId: 'p2' },
    });

    dispatchContextMenu(primerBox);
    document.querySelector('[data-action="delete-primer"]').click();
    await vi.waitFor(() => {
      expect(primerManager.removePrimer).toHaveBeenCalledWith('p1');
    });

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('primer pair'));
    expect(genomeBrowser.clearGeneSelection).toHaveBeenCalledTimes(1);
    expect(genomeBrowser.primerLibraryUI.refresh).toHaveBeenCalledTimes(1);
    expect(utils.displayEnhancedSequence).toHaveBeenCalledWith('chr1', genomeBrowser.currentSequence.chr1);
    expect(genomeBrowser.showNotification).toHaveBeenCalledWith('Deleted primer "FwdPrimer_1"', 'success');
  });

  it('does not delete the primer when the user cancels confirmation', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { primerManager, primerBox } = createFixture();

    dispatchContextMenu(primerBox);
    document.querySelector('[data-action="delete-primer"]').click();
    await Promise.resolve();

    expect(primerManager.removePrimer).not.toHaveBeenCalled();
  });

  it('supports keyboard navigation and closes on Escape or outside click', () => {
    const { primerBox } = createFixture();

    dispatchContextMenu(primerBox);
    const menu = document.querySelector('.sequence-primer-context-menu');
    const items = Array.from(menu.querySelectorAll('.sequence-primer-context-menu-item:not(:disabled)'));
    expect(items.length).toBeGreaterThan(2);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(items[0]);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(items[1]);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('.sequence-primer-context-menu')).toBeNull();

    // Outside click dismissal
    dispatchContextMenu(primerBox);
    expect(document.querySelector('.sequence-primer-context-menu')).not.toBeNull();
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(document.querySelector('.sequence-primer-context-menu')).toBeNull();
  });
});

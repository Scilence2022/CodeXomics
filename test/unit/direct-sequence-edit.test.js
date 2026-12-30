// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const SequenceEditEngine = require('../../src/renderer/modules/editing/SequenceEditEngine');
const DirectSequenceEditSession = require('../../src/renderer/modules/editing/DirectSequenceEditSession');
const SequenceDirectEditorController = require('../../src/renderer/modules/editing/SequenceDirectEditorController');
const PlasmidView = require('../../src/renderer/modules/PlasmidView');
const PlasmidMapEngine = require('../../src/renderer/modules/PlasmidMapEngine');
const ExportManager = require('../../src/renderer/modules/ExportManager');
const GenBankExporter = require('../../src/renderer/modules/export/GenBankExporter');
const GeneticCodes = require('../../src/renderer/modules/GeneticCodes');

const workspaceHtml = readFileSync(require.resolve('../../src/renderer/index.html'), 'utf8');

function mountDirectEditDom() {
  const doc = new DOMParser().parseFromString(workspaceHtml, 'text/html');
  document.body.replaceChildren(
    doc.getElementById('sequenceEditToolbarControls'),
    doc.getElementById('genomeViewerSection'),
    doc.getElementById('sequenceDisplaySection'),
    doc.getElementById('plasmidDisplaySection'),
    doc.getElementById('plasmidAnalysisSection'),
    doc.getElementById('tracksSection'),
    doc.getElementById('featuresSection'),
    doc.getElementById('plasmidModeBtn').parentElement,
    doc.getElementById('statisticsSection')
  );
}

function createBrowser({ sequence = 'ATGGAATTTTTAGGGCCCCAAAA', circular = true, loadedPath = '/tmp/pTEST.gbk', sha = 'abc123' } = {}) {
  const chromosome = 'pTEST';
  const currentSequence = { [chromosome]: sequence };
  const currentAnnotations = {
    [chromosome]: [
      { type: 'source', start: 1, end: sequence.length },
      {
        type: 'CDS',
        name: 'bla',
        start: 1,
        end: 15,
        strand: 1,
        qualifiers: { gene: 'bla', transl_table: '11' },
      },
    ],
  };
  const sourceFeatures = { [chromosome]: circular ? { topology: 'circular' } : {} };
  const viewStateA = { currentChromosome: chromosome, currentPosition: { start: 0, end: sequence.length }, plasmidViewOpen: false };
  const browser = {
    currentChromosome: chromosome,
    currentSequence,
    currentAnnotations,
    sourceFeatures,
    genbankRecords: new Map([[chromosome, { name: chromosome, sequence, accessions: [], version: '' }]]),
    currentPosition: { start: 0, end: sequence.length },
    loadedGenomePath: loadedPath,
    loadedGenomeSourceSha256: sha,
    genomeLoadId: 'load-1',
    currentSequenceSelection: null,
    sequenceSelection: { start: null, end: null, active: false },
    currentReads: {},
    currentVariants: {},
    currentWIGTracks: {},
    viewManager: {
      viewStates: new Map([['v1', viewStateA]]),
      getCurrentViewState: () => viewStateA,
      clearAllCache: vi.fn(),
    },
    primerManager: {
      invalidateBindingCache: vi.fn(),
      getRenderableBindingSites: () => [],
    },
    sidecarManager: {
      clearCache: vi.fn(),
    },
    fileManager: {
      currentFile: { path: loadedPath, sourceSha256: sha, info: { size: 100 } },
    },
    uiManager: { showPanel: vi.fn() },
    showNotification: vi.fn(),
    updateStatistics: vi.fn(),
    updateFileInfo: vi.fn(),
    displayGenomeView: vi.fn(),
    refreshCurrentView: vi.fn(),
    showAddFeatureModal: vi.fn(),
    navigationManager: { navigateToPosition: vi.fn() },
    clearSequenceSelection: vi.fn(() => {
      browser.currentSequenceSelection = null;
      browser.sequenceSelection = { start: null, end: null, active: false };
    }),
    applyManualSequenceSelection: vi.fn(sel => {
      browser.currentSequenceSelection = sel;
      browser.sequenceSelection = { ...sel };
    }),
    actionManager: {
      actions: [],
      STATUS: { PENDING: 'pending' },
      ACTION_TYPES: { SEQUENCE_EDIT: 'sequence_edit' },
      getCurrentGenomeSource: () => sha,
      getActionCoordinates: a => a.metadata,
      addAction: vi.fn((type, target, details, metadata) => {
        browser.actionManager.actions.push({ id: 99, type, target, details, metadata, status: 'pending' });
        return 99;
      }),
      updateActionListUI: vi.fn(),
      updateStats: vi.fn(),
      notifyActionsTrackUpdate: vi.fn(),
      showActionList: vi.fn(),
    },
  };
  browser.exportManager = Object.assign(Object.create(ExportManager.prototype), { genomeBrowser: browser });
  let cursorPos = 0;
  browser.sequenceUtils = {
    getCursorPosition: () => cursorPos,
    setCursorPosition: vi.fn(pos => {
      cursorPos = pos;
    }),
    clearCursor: vi.fn(() => {
      cursorPos = -1;
    }),
    renderCursor: vi.fn(),
    clearRenderCache: vi.fn(),
    restoreSequenceHighlight: vi.fn(),
    displayEnhancedSequence: vi.fn(),
    scrollToPosition: vi.fn(),
  };
  browser.plasmidView = new PlasmidView(browser);
  browser.plasmidView.refresh();
  return browser;
}

describe('DirectSequenceEditSession & SequenceDirectEditorController', () => {
  beforeEach(() => {
    window.SequenceEditEngine = SequenceEditEngine;
    window.GenBankExporter = GenBankExporter;
    window.GeneticCodes = GeneticCodes;
    window.PlasmidMapEngine = PlasmidMapEngine;
    mountDirectEditDom();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.electronAPI;
    delete window.confirm;
  });

  it('keeps queue commands unavailable until the manager exists and preserves a draft on failure', async () => {
    require('../../src/renderer/modules/editing/SequenceEditingCoordinator');
    const b = createBrowser();
    const manager = b.actionManager;
    delete b.actionManager;
    const s = b.directEditSession = new DirectSequenceEditSession(b);
    const c = new SequenceDirectEditorController(b, s);
    const ui = b.sequenceEditing = new window.SequenceEditingCoordinator(b, s, c);
    const button = document.querySelector('[data-edit-command="queue"]');
    expect(button.disabled).toBe(true);
    await ui.dispatch('queue');
    expect(ui.mode).toBe('browse');
    b.actionSystemFailed = true;
    ui.sync();
    expect(button.title).toMatch(/unavailable/);
    b.actionManager = manager;
    ui.sync();
    expect(button.disabled).toBe(false);
    await ui.dispatch('queue');
    c.openQuickSequenceDialog({draft: 'T'});
    delete b.actionManager;
    const apply = document.querySelector('.direct-edit-quick-dialog .btn-primary');
    apply.click();
    expect(document.querySelector('.direct-edit-quick-dialog textarea').value).toBe('T');
    expect(document.querySelector('.direct-edit-validation-text').textContent).toMatch(/unavailable/);
    b.actionManager = manager;
    manager.createInsertAction = vi.fn();
    apply.click();
    expect(manager.createInsertAction).toHaveBeenCalledOnce();
    expect(apply.isConnected).toBe(false);
  });

  it('routes the same command by mode and keeps queue undo independent', async () => {
    require('../../src/renderer/modules/editing/SequenceEditingCoordinator');
    const b = createBrowser();
    const s = b.directEditSession = new DirectSequenceEditSession(b);
    const c = new SequenceDirectEditorController(b, s);
    const ui = b.sequenceEditing = new window.SequenceEditingCoordinator(b, s, c);
    const controls = document.getElementById('sequenceEditToolbarControls');
    const bar = document.getElementById('sequenceModeBar');
    expect(controls.hidden).toBe(false);
    expect(bar.hidden).toBe(true);
    expect(controls.querySelector('[data-edit-command="browse"]').getAttribute('aria-pressed')).toBe('true');
    const original = b.currentSequence.pTEST;
    b.currentSequenceSelection = { active: true, start: 1, end: 2, chromosome: 'pTEST' };
    b.actionManager.handleDeleteSequence = vi.fn(() => {
      b.actionManager.actions.push({ id: 1, status: 'pending' });
      ui.queueChanged();
    });
    b.actionManager.notifyActionsTrackUpdate = () => ui.queueChanged();
    await ui.dispatch('delete');
    expect(b.actionManager.handleDeleteSequence).not.toHaveBeenCalled();
    await ui.dispatch('queue');
    expect(bar.hidden).toBe(false);
    expect(controls.dataset.mode).toBe('queue');
    await ui.dispatch('delete');
    expect(b.currentSequence.pTEST).toBe(original);
    expect(bar.querySelector('[data-queue-count]').textContent).toBe('1');
    expect(controls.querySelector('[data-edit-command="undo"]').disabled).toBe(false);
    await ui.dispatch('undo');
    expect(b.actionManager.actions).toHaveLength(0);
    await ui.dispatch('redo');
    window.confirm = () => true;
    await ui.dispatch('immediate');
    expect(controls.dataset.mode).toBe('immediate');
    await ui.dispatch('delete');
    expect(b.currentSequence.pTEST).toBe(original.slice(2));
    expect(b.actionManager.actions).toHaveLength(1);
    await ui.dispatch('queue');
    expect(ui.mode).toBe('immediate');
    await ui.dispatch('undo');
    expect(b.currentSequence.pTEST).toBe(original);
  });

  it('allows direct editing up to 100kb in both Plasmid and Linear views and blocks >100kb', () => {
    const small = createBrowser();
    const session = new DirectSequenceEditSession(small);
    expect(session.canDirectEdit().allowed).toBe(true);
    expect(session.setEditMode(true)).toBe(true);

    // Works in Plasmid View too
    small.plasmidView.setOpen(true);
    expect(small.plasmidView.active).toBe(true);
    expect(session.isEditModeActive()).toBe(true);

    // Large genome > 100kb is refused
    const largeSeq = 'A'.repeat(DirectSequenceEditSession.MAX_DIRECT_EDIT_LENGTH + 1);
    const large = createBrowser({ sequence: largeSeq, circular: false });
    const largeSession = new DirectSequenceEditSession(large);
    expect(largeSession.canDirectEdit().allowed).toBe(false);
    expect(largeSession.canDirectEdit().reason).toBe('exceeds_max_length');
    expect(largeSession.setEditMode(true)).toBe(false);
    expect(large.showNotification).toHaveBeenCalled();
  });

  it('handles keyboard INS/OVR, Backspace/Delete, Undo/Redo, coalescing, and non-edit pass-through', () => {
    const browser = createBrowser({ sequence: 'ACGTACGT' });
    const session = new DirectSequenceEditSession(browser);
    const controller = new SequenceDirectEditorController(browser, session);
    browser.directEditSession = session;
    browser.directEditorController = controller;

    const seqEl = document.getElementById('sequenceContent');

    // Non-edit mode ignores base keys completely
    seqEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'A', bubbles: true }));
    expect(browser.currentSequence.pTEST).toBe('ACGTACGT');

    // Enable edit mode
    document.getElementById('toggleDirectEditBtn').click();
    expect(session.isEditModeActive()).toBe(true);
    expect(document.getElementById('directEditControlsGroup').hidden).toBe(false);

    // Type in INS mode at position 0 (two rapid chars coalesce into one Undo step)
    browser.sequenceUtils.setCursorPosition(0);
    seqEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
    seqEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
    expect(browser.currentSequence.pTEST).toBe('GGACGTACGT');
    expect(session.getStatusSummary().undoCount).toBe(1);
    expect(browser.viewManager.clearAllCache).toHaveBeenCalled();
    expect(browser.primerManager.invalidateBindingCache).toHaveBeenCalledWith(null, 'pTEST');

    // Switch to OVR mode via Insert key
    seqEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Insert', bubbles: true }));
    expect(session.typingMode).toBe('overwrite');
    expect(document.getElementById('directEditTypingModeBtn').textContent).toBe('OVR');
    seqEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'T', bubbles: true }));
    expect(browser.currentSequence.pTEST).toBe('GGTCGTACGT');

    // Undo / Redo
    seqEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    expect(browser.currentSequence.pTEST).toBe('GGACGTACGT');
    seqEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, bubbles: true }));
    expect(browser.currentSequence.pTEST).toBe('GGTCGTACGT');

    // Backspace deletes base before cursor
    browser.sequenceUtils.setCursorPosition(2);
    seqEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
    expect(browser.currentSequence.pTEST).toBe('GTCGTACGT');

    // Revert restores baseline
    window.confirm = vi.fn(() => true);
    session.revertToOriginal();
    expect(browser.currentSequence.pTEST).toBe('ACGTACGT');
    expect(session.isDirty()).toBe(false);
  });

  it('preserves edits across Plasmid/Genome switches, clamps viewport, and shows external track banner', () => {
    const browser = createBrowser({ sequence: 'ACGTACGTACGTACGT' });
    browser.currentReads.pTEST = [{ start: 1, end: 5 }];
    const session = new DirectSequenceEditSession(browser);
    const controller = new SequenceDirectEditorController(browser, session);
    browser.directEditSession = session;
    browser.directEditorController = controller;

    browser.plasmidView.setOpen(true);
    session.setEditMode(true, { interactive: false });
    session.applyOperation({ type: 'delete', start: 9, end: 16 }, { cursorAfter: 0, immediateRender: true });
    expect(browser.currentSequence.pTEST).toBe('ACGTACGT');
    expect(browser.currentPosition.end).toBe(8);
    expect(browser.viewManager.viewStates.get('v1').currentPosition.end).toBe(8);

    // Banner hidden while in Plasmid View, shown when switching to Linear Genome View
    expect(document.getElementById('genomeDirectEditBanner').hidden).toBe(true);
    browser.plasmidView.setOpen(false);
    controller.syncUI();
    const banner = document.getElementById('genomeDirectEditBanner');
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).toContain('Reads');
    expect(banner.textContent).toContain('-8 bp');
  });

  it('guards pending actions and preserves edits when conversion is unavailable', () => {
    const browser = createBrowser();
    browser.actionManager.actions = [{ id: 1, status: 'pending', metadata: { chromosome: 'pTEST', start: 1, end: 3 } }];
    const session = new DirectSequenceEditSession(browser);

    window.confirm = vi.fn(() => false);
    expect(session.setEditMode(true, { interactive: true })).toBe(false);
    expect(browser.actionManager.actions).toHaveLength(1);

    window.confirm = vi.fn(() => true);
    expect(session.setEditMode(true, { interactive: true })).toBe(true);
    expect(browser.actionManager.actions).toHaveLength(1);

    session.applyOperation({ type: 'insert', position: 1, sequence: 'AAA' }, { cursorAfter: 3, immediateRender: true });
    expect(session.convertToActionQueue().success).toBe(false);
    expect(session.isDirty()).toBe(true);
  });

  it('protects inactive sessions and checks unsaved state even before the first source capture', () => {
    const browser = createBrowser({ sha: '1'.repeat(64) });
    const session = browser.directEditSession = new DirectSequenceEditSession(browser);
    const op = { type: 'delete', start: 1, end: 1 };
    expect(() => session.applyOperation(op)).toThrow(/inactive/);
    session.setEditMode(true);
    session.applyOperation(op);
    const Source = require('../../src/renderer/modules/actions/workspace/ActionSourceContext');
    expect(Source.capture(browser).status).toBe('unverified');
  });

  it('never appends a product to the loaded source document', async () => {
    const browser = createBrowser();
    const Store = require('../../src/renderer/modules/cloning/CloningArtifactStore');
    await expect(Store.prototype.openInBrowser.call({ get: () => ({ name: 'test' }) }, 'id', browser))
      .rejects.toThrow(/separate/);
    expect(Object.keys(browser.currentSequence)).toEqual(['pTEST']);
  });

  it('keeps a linear record editable when deletion would leave it empty', () => {
    const b = createBrowser({ circular: false });
    const s = b.directEditSession = new DirectSequenceEditSession(b);
    s.setEditMode(true);
    const before = b.currentSequence.pTEST;
    expect(() => s.applyOperation({ type: 'delete', start: 1, end: before.length })).toThrow(/one base/);
    expect(b.currentSequence.pTEST).toBe(before);
    expect(s.isDirty()).toBe(false);
  });

  it('retains a dirty journal after exhausting bounded undo and blocks oversized results', () => {
    const b = createBrowser();
    const s = b.directEditSession = new DirectSequenceEditSession(b);
    s.setEditMode(true);
    const limit = DirectSequenceEditSession.MAX_UNDO_STEPS;
    try {
      DirectSequenceEditSession.MAX_UNDO_STEPS = 1;
      const insert = sequence => s.applyOperation({ type: 'insert', position: 1, sequence }, { immediateRender: true });
      insert('A');
      insert('C');
      s.undo();
      expect(s.undo()).toBe(false);
      expect(s.isDirty()).toBe(true);
      expect(() => insert('C'.repeat(100000))).toThrow(/limit/);
      expect(s.revertToOriginal('pTEST', { skipConfirm: true })).toBe(true);
      expect(s.isDirty()).toBe(false);
    } finally {
      DirectSequenceEditSession.MAX_UNDO_STEPS = limit;
    }
  });

  it('retains the product identity on GenBank Save As and ignores stale feature focus', () => {
    const b = createBrowser();
    b.molecularProductId = 'cst_sample_1';
    const s = b.directEditSession = new DirectSequenceEditSession(b);
    const editor = new SequenceDirectEditorController(b, s);
    b.actionManager.getActiveSelection = () => ({ start: 1, end: 3, hasSelection: true });
    expect(editor._getActiveSelectionForEdit()).toBeNull();
    expect(s.buildSerializedContent({ format: 'genbank' }).content).toContain('COMMENT     CodeXomics product cst_sample_1');
  });

  it('shares only verified private snapshots between successive undo steps', () => {
    const b = createBrowser();
    const session = new DirectSequenceEditSession(b);
    session.setEditMode(true);
    const insert = () => session.applyOperation({ type: 'insert', position: 1, sequence: 'A' }, { immediateRender: true });
    insert();
    insert();
    const [one, two] = session.getRecord().undoStack;
    expect(two.beforeAnnotations).toBe(one.afterAnnotations);
    expect(two.beforeSourceFeatures).toBe(one.afterSourceFeatures);
    expect(session.undo()).toBe(true);
    expect(b.currentAnnotations.pTEST).not.toBe(one.afterAnnotations);
    expect(session.redo()).toBe(true);
    expect(session.undo()).toBe(true);
    b.currentAnnotations.pTEST[0].name = 'external';
    expect(one.afterAnnotations[0].name).not.toBe('external');
    expect(session.redo()).toBe(false);
    expect(insert).toThrow(/outside the editor/);
  });

  it('blocks concurrent writes and rejects record changes during save', async () => {
    const b = createBrowser();
    const s = b.directEditSession = new DirectSequenceEditSession(b);
    s.resetAll();
    s.setEditMode(true);
    s.applyOperation({ type: 'insert', position: 1, sequence: 'A' }, { immediateRender: true });
    const writeFile = vi.fn();
    window.electronAPI = {
      writeFile,
      showSaveDialog: async () => {
        expect(s.undo()).toBe(false);
        b.currentSequence.extra = 'AC';
        return { filePath: '/tmp/copy.fa' };
      }
    };
    expect((await s.saveCopy({ format: 'fasta' })).success).toBe(false);
    expect(writeFile).not.toHaveBeenCalled();
    expect(s.isDirty()).toBe(true);
    expect(() => s.buildSerializedContent({ format: 'fasta' })).toThrow(/membership/);
  });

  it('enforces two-step confirmation for in-place overwrite and blocks .gz files', async () => {
    const browser = createBrowser({ loadedPath: '/tmp/pTEST.gbk', sha: 'old-sha' });
    const session = new DirectSequenceEditSession(browser);
    browser.directEditSession = session;
    session.setEditMode(true);
    session.applyOperation({ type: 'insert', position: 1, sequence: 'CCC' }, { cursorAfter: 3, immediateRender: true });

    window.electronAPI = {
      overwriteGenomeFile: vi.fn().mockResolvedValue({
        success: true,
        filePath: '/tmp/pTEST.gbk',
        backupPath: '/tmp/pTEST.gbk.bak',
        sourceSha256: 'new-sha',
        genomeId: 'gid-2',
        fileSize: 512,
      }),
    };

    // Cancel step 1 renderer review modal -> IPC must never be called
    const cancelPromise = session.saveInPlace();
    document.querySelector('.direct-edit-overwrite-dialog .btn-secondary').click();
    expect(await cancelPromise).toEqual({ success: false, canceled: true });
    expect(window.electronAPI.overwriteGenomeFile).not.toHaveBeenCalled();

    // Confirm step 1 -> calls IPC with expectedSourceSha256, updates SHA, clears sidecar cache & dirty state
    const savePromise = session.saveInPlace();
    document.querySelector('.direct-edit-overwrite-dialog .btn-danger').click();
    const res = await savePromise;
    expect(res.success).toBe(true);
    expect(window.electronAPI.overwriteGenomeFile).toHaveBeenCalledWith(
      expect.objectContaining({ filePath: '/tmp/pTEST.gbk', expectedSourceSha256: 'old-sha' })
    );
    expect(browser.loadedGenomeSourceSha256).toBe('new-sha');
    expect(browser.sidecarManager.clearCache).toHaveBeenCalledWith('/tmp/pTEST.gbk', 'old-sha');
    expect(session.isDirty()).toBe(false);

    // .gz files refuse in-place overwrite
    browser.loadedGenomePath = '/tmp/pTEST.gbk.gz';
    session.applyOperation({ type: 'insert', position: 1, sequence: 'A' }, { cursorAfter: 1 });
    const gzRes = await session.saveInPlace();
    expect(gzRes.success).toBe(false);
    expect(gzRes.reason).toBe('requires_save_copy');
  });

  it('supports Phase 4 Mutate Codon dialog, Edit Between Restriction Sites dialog, and unsaved Plasmid diff overlay', () => {
    const seq = 'ATGGAATTTTTAGGGCCCCAAAA';
    const browser = createBrowser({ sequence: seq, circular: true });
    const session = new DirectSequenceEditSession(browser);
    const controller = new SequenceDirectEditorController(browser, session);
    browser.directEditSession = session;
    browser.directEditorController = controller;

    session.setEditMode(true);
    // 1. Mutate Codon dialog: mutate codon #3 (TTT -> TTC) inside bla CDS
    const codonDialog = controller.openMutateCodonDialog(7);
    expect(codonDialog).toBeTruthy();
    const ttcRadio = codonDialog.querySelector('input[value="TTC"]');
    expect(ttcRadio).toBeTruthy();
    ttcRadio.checked = true;
    ttcRadio.dispatchEvent(new Event('change'));
    codonDialog.querySelector('.btn-primary').click();
    expect(browser.currentSequence.pTEST.slice(6, 9)).toBe('TTC'); // GAATTC EcoRI created!

    // 2. Unsaved diff overlay renders on Plasmid Map and is stripped in standalone SVG export
    browser.plasmidView.setOpen(true);
    browser.plasmidView.renderUnsavedDiffOverlay();
    expect(document.getElementById('plasmidMapUnsavedDiff').children.length).toBeGreaterThan(0);
    const standalone = PlasmidMapEngine.buildStandaloneSvg(document.getElementById('plasmidMap'), {}, {});
    expect(standalone).not.toContain('id="plasmidMapUnsavedDiff"');

    // 3. Edit Between Restriction Sites dialog (add two sites via sequence containing EcoRI & SmaI)
    browser.currentSequence.pTEST = 'AAAGAATTCAAAGGGCCCAAAAATTTTCCCCGGGG';
    browser.sourceFeatures.pTEST = { topology: 'circular' };
    expect(session.undo()).toBe(false);
    expect(() => session.applyOperation({ type: 'delete', start: 1, end: 1 })).toThrow(/outside the editor/);
    session.resetAll();
    session.setEditMode(true);
    const siteDialog = controller.openRestrictionSiteEditDialog();
    expect(siteDialog).toBeTruthy();
    siteDialog.querySelector('.btn-primary').click();
    expect(browser.currentSequence.pTEST.length).toBeLessThan('AAAGAATTCAAAGGGCCCAAAAATTTTCCCCGGGG'.length);
  });
});

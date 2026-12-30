import { rendererSource, runRendererScripts } from '../helpers/renderer-scripts.js';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

let ActionManager;
let vmContext;
let lastExport;

function loadRendererClass(relativePath) {
  const filePath = path.join(repoRoot, relativePath);
  const source = fs.readFileSync(filePath, 'utf8');
  vm.runInContext(source, vmContext, { filename: filePath });
}

function installFakeGenBankExporter() {
  lastExport = null;

  class FakeGenBankExporter {
    exportGenBank({ chromosomes, getSequence, getFeatures, executedActions, executionId }) {
      lastExport = {};
      for (const chr of chromosomes) {
        lastExport[chr] = {
          sequence: getSequence(chr),
          features: getFeatures(chr),
        };
      }

      return JSON.stringify({
        executionId,
        executedActionCount: executedActions.length,
        chromosomes: lastExport,
      });
    }
  }

  vmContext.GenBankExporter = FakeGenBankExporter;
  window.GenBankExporter = FakeGenBankExporter;
}

function createManager(sequence, features = []) {
  const genomeBrowser = {
    currentSequence: { chr1: sequence },
    currentAnnotations: { chr1: features.map(feature => ({ ...feature })) },
    currentVariants: {},
    currentReads: {},
    exportManager: {},
    fileManager: {
      currentFile: { path: '/tmp/source.gbk' },
    },
    showNotification: vi.fn(),
  };

  const manager = new ActionManager(genomeBrowser);
  manager.showConflictResolutionDialog = vi.fn(async () => true);
  manager.updateActionListUI = vi.fn();
  manager.updateStats = vi.fn();
  manager.notifyActionsTrackUpdate = vi.fn();
  manager.autoOpenGeneratedGBK = vi.fn(async () => {});

  return { genomeBrowser, manager };
}

beforeAll(() => {
  vmContext = vm.createContext({
    window,
    document,
    console,
    performance,
    Date,
    Error,
    JSON,
    Map,
    Math,
    Number,
    Object,
    RegExp,
    Set,
    String,
    clearTimeout: vi.fn(),
    setTimeout: callback => {
      callback();
      return 0;
    },
  });

  loadRendererClass('src/renderer/modules/GenomeDataProxy.js');
  loadRendererClass('src/renderer/modules/editing/SequenceEditEngine.js');
  loadRendererClass('src/renderer/modules/editing/DirectSequenceEditSession.js');
  runRendererScripts('modules/ActionManager.js', 'actions', vmContext);
  vmContext.GenomeDataProxy = window.GenomeDataProxy;
  ActionManager = window.ActionManager;
});

beforeEach(() => {
  document.body.innerHTML = '';
  installFakeGenBankExporter();
  vmContext.require = undefined;
  window.ipcRenderer = undefined;
  window.electronAPI = {
    writeFile: vi.fn(async () => ({ success: true })),
  };
});

describe('ActionManager execute_actions sequencing', () => {
  it('binds the sequence header copy button only once when action buttons are absent at startup', () => {
    document.body.innerHTML = '<button id="copySequenceHeaderBtn">Copy</button>';
    const copySequence = vi.fn();
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();

    new ActionManager({
      currentSequence: {},
      currentAnnotations: {},
      currentVariants: {},
      currentReads: {},
      sequenceUtils: { copySequence },
    });

    const clickEvent = new window.Event('click', { bubbles: true, cancelable: true });
    clickEvent.preventDefault = preventDefault;
    clickEvent.stopPropagation = stopPropagation;
    document.getElementById('copySequenceHeaderBtn').dispatchEvent(clickEvent);

    expect(copySequence).toHaveBeenCalledTimes(1);
    expect(copySequence).toHaveBeenCalledWith(clickEvent);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
  });

  it('routes file writes and dialogs through preload IPC in the hardened renderer', () => {
    const source = rendererSource('modules/ActionManager.js', 'actions');

    expect(source).toContain('getPathModule()');
    expect(source).toContain('window.electronAPI.writeFile');
    expect(source).toContain('window.electronAPI.showSaveDialog');
    expect(source).not.toMatch(/\brequire\(['"]fs['"]\)/);
    expect(source).not.toMatch(/\brequire\(['"]path['"]\)/);
    expect(source).not.toMatch(/\brequire\(['"]electron['"]\)/);
  });

  it('previews a large record without touching reference tracks and cancels stale work', async () => {
    const original = 'ACGT'.repeat(1250000);
    const { genomeBrowser: b, manager } = createManager(original);
    Object.defineProperty(b, 'currentReads', {
      get() {
        throw new Error('Reference tracks must stay out of preview');
      },
    });
    for (let position = 1; position <= 16; position++) {
      await manager.functionInsertSequence({ chromosome: 'chr1', position, sequence: 'T' });
    }
    let checks = 0;
    expect(await manager.previewQueue(16, () => ++checks > 8)).toBeNull();
    const preview = await manager.previewQueue();
    expect(preview.data.getSequence('chr1')).toHaveLength(original.length + 16);
    expect(b.currentSequence.chr1).toBe(original);
    expect(preview.current()).toBe(true);
    manager.actions.reverse();
    expect(preview.current()).toBe(false);
  });

  it('executes queued sequence edits against the working sequence and adjusts later coordinates', async () => {
    const { genomeBrowser, manager } = createManager('ACGTACGT');

    await manager.functionInsertSequence({ chromosome: 'chr1', position: 3, sequence: 'TT' });
    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 6, end: 6 });

    const before = JSON.stringify(manager.actions);
    const first = await manager.previewQueue(1);
    expect(first.data.getSequence('chr1')).toBe('ACTTGTACGT');
    const preview = await manager.previewQueue();
    expect(preview.steps[1].start).toBe(8);
    expect(JSON.stringify(manager.actions)).toBe(before);
    expect(window.electronAPI.writeFile).not.toHaveBeenCalled();
    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/ordered-actions.gbk' });
    expect(preview.data.getSequence('chr1')).toBe(lastExport.chr1.sequence);

    expect(result.success).toBe(true);
    expect(result.executedActions).toBe(2);
    expect(result.totalActions).toBe(2);
    expect(result.pendingActions).toBe(2);
    expect(result.remainingActions).toBe(0);
    expect(lastExport.chr1.sequence).toBe('ACTTGTAGT');
    expect(genomeBrowser.currentSequence.chr1).toBe('ACGTACGT');
    expect(manager.actions).toHaveLength(0);
    expect(manager.actionHistory[0].actions[1].target).toBe('chr1:8-8(+)');
  });

  it('exports feature annotations updated from the same working-copy modifications', async () => {
    const originalFeatures = [
      { type: 'gene', name: 'deleted_gene', start: 2, end: 3 },
      { type: 'gene', name: 'shifted_gene', start: 6, end: 7 },
    ];
    const { genomeBrowser, manager } = createManager('ACGTACGT', originalFeatures);

    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 2, end: 3 });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/features-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('ATACGT');
    expect(lastExport.chr1.features).toEqual([
      expect.objectContaining({
        name: 'shifted_gene',
        start: 4,
        end: 5,
      }),
    ]);
    expect(genomeBrowser.currentAnnotations.chr1).toEqual(originalFeatures);
  });

  it('opens generated GBK files in a new genome window when window creation is available', async () => {
    const { genomeBrowser, manager } = createManager('ACGT');
    manager.autoOpenGeneratedGBK = ActionManager.prototype.autoOpenGeneratedGBK.bind(manager);
    genomeBrowser.fileManager.parseGenBank = vi.fn(async () => {});
    window.electronAPI.createNewMainWindow = vi.fn(async () => ({ success: true, windowId: 'window-test' }));

    await manager.autoOpenGeneratedGBK('LOCUS test\n//\n', '/tmp/generated-actions.gbk');

    expect(window.electronAPI.createNewMainWindow).toHaveBeenCalledWith('/tmp/generated-actions.gbk');
    expect(genomeBrowser.fileManager.parseGenBank).not.toHaveBeenCalled();
    expect(genomeBrowser.fileManager.currentFile.path).toBe('/tmp/source.gbk');
  });

  it('uses safe IPC to open generated GBK files when preload APIs are unavailable', async () => {
    const { genomeBrowser, manager } = createManager('ACGT');
    const ipcRenderer = {
      invoke: vi.fn(async () => ({ success: true, windowId: 'window-ipc' })),
    };
    manager.autoOpenGeneratedGBK = ActionManager.prototype.autoOpenGeneratedGBK.bind(manager);
    genomeBrowser.fileManager.parseGenBank = vi.fn(async () => {});
    window.ipcRenderer = ipcRenderer;

    const opened = await manager.autoOpenGeneratedGBK('LOCUS test\n//\n', '/tmp/generated-actions.gbk');

    expect(opened).toBe(true);
    expect(ipcRenderer.invoke).toHaveBeenCalledWith('createNewMainWindow', '/tmp/generated-actions.gbk');
    expect(genomeBrowser.fileManager.parseGenBank).not.toHaveBeenCalled();
    expect(genomeBrowser.fileManager.currentFile.path).toBe('/tmp/source.gbk');
  });

  it('does not load generated GBK files into the current window when new-window opening fails', async () => {
    const { genomeBrowser, manager } = createManager('ACGT');
    manager.autoOpenGeneratedGBK = ActionManager.prototype.autoOpenGeneratedGBK.bind(manager);
    genomeBrowser.fileManager.parseGenBank = vi.fn(async () => {});
    window.electronAPI.createNewMainWindow = vi.fn(async () => ({ success: false, error: 'Window failed' }));

    const opened = await manager.autoOpenGeneratedGBK('LOCUS test\n//\n', '/tmp/generated-actions.gbk');

    expect(opened).toBe(false);
    expect(genomeBrowser.fileManager.parseGenBank).not.toHaveBeenCalled();
    expect(genomeBrowser.fileManager.currentFile.path).toBe('/tmp/source.gbk');
  });

  it('executes cut and later paste as an ordered move on the working sequence', async () => {
    const { genomeBrowser, manager } = createManager('AAAACCCC');

    await manager.functionCutSequence({ chromosome: 'chr1', start: 2, end: 4 });
    await manager.functionPasteSequence({ chromosome: 'chr1', position: 9 });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/cut-paste-actions.gbk' });

    expect(result.success).toBe(true);
    expect(result.executedActions).toBe(2);
    expect(lastExport.chr1.sequence).toBe('ACCCCAAA');
    expect(genomeBrowser.currentSequence.chr1).toBe('AAAACCCC');
    expect(manager.actionHistory[0].actions[1].target).toBe('chr1:6');
  });

  it('executes replace_sequence actions against the working sequence and removes replaced features', async () => {
    const { genomeBrowser, manager } = createManager('ACGTACGT', [
      { type: 'gene', name: 'replaced_gene', start: 3, end: 4, strand: '+' },
      { type: 'gene', name: 'shifted_gene', start: 7, end: 8, strand: '+' },
    ]);

    await manager.functionReplaceSequence({ chromosome: 'chr1', start: 3, end: 4, sequence: 'TTAA' });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/replace-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('ACTTAAACGT');
    expect(lastExport.chr1.features).toEqual([
      expect.objectContaining({
        name: 'shifted_gene',
        start: 9,
        end: 10,
      }),
    ]);
    expect(genomeBrowser.currentSequence.chr1).toBe('ACGTACGT');
  });

  it('converts reverse-strand replace_sequence replacements back to genomic orientation', async () => {
    const { manager } = createManager('AACCGG');

    await manager.functionReplaceSequence({
      chromosome: 'chr1',
      start: 2,
      end: 5,
      strand: '-',
      sequence: 'ATGC',
    });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/reverse-replace-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('AGCATG');
    expect(manager.actionHistory[0].actions[0].result).toEqual(
      expect.objectContaining({
        operation: 'replace',
        strand: '-',
        inputSequence: 'ATGC',
        newSequence: 'GCAT',
      })
    );
  });

  it('reverse-complements insert_sequence input before execute_actions applies it', async () => {
    const { manager } = createManager('AACCGG');

    await manager.functionInsertSequence({
      chromosome: 'chr1',
      position: 3,
      sequence: 'ATGC',
      reverse_complement: true,
    });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/reverse-insert-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('AAGCATCCGG');
    expect(manager.actionHistory[0].actions[0].result).toEqual(
      expect.objectContaining({
        operation: 'insert',
        reverseComplement: true,
        inputSequence: 'ATGC',
        insertedSequence: 'GCAT',
      })
    );
  });

  it('reverse-complements paste_sequence clipboard snapshots before execute_actions applies them', async () => {
    const { manager } = createManager('AACCGG');
    manager.clipboard = {
      type: 'copy',
      sequence: 'ATGC',
      source: 'manual',
      sourceInfo: { source: 'function_call' },
      comprehensiveData: { features: [], region: { chromosome: 'chr1', start: 1, end: 4, strand: '+' } },
    };

    await manager.functionPasteSequence({ chromosome: 'chr1', position: 3, reverse_complement: true });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/reverse-paste-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('AAGCATCCGG');
    expect(manager.clipboard.sequence).toBe('ATGC');
    expect(manager.actionHistory[0].actions[0].result).toEqual(
      expect.objectContaining({
        operation: 'paste-insert',
        reverseComplement: true,
        inputSequence: 'ATGC',
        pastedSequence: 'GCAT',
      })
    );
  });

  it('reports a clear error for reverse-strand replace_sequence actions missing replacement bases', async () => {
    const { manager } = createManager('AACCGG');
    const replaceAction = manager.createAction(
      manager.ACTION_TYPES.REPLACE_SEQUENCE,
      'chr1:2-5(-)',
      'Malformed reverse-strand replace',
      {
        chromosome: 'chr1',
        start: 2,
        end: 5,
        strand: '-',
      }
    );
    manager.addAction(replaceAction);

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/missing-replace-actions.gbk' });

    expect(result.success).toBe(false);
    expect(result.message).toContain('Replace sequence action missing sequence data');
    expect(window.electronAPI.writeFile).not.toHaveBeenCalled();
    expect(lastExport).toBeNull();
  });

  it('preserves the clipboard snapshot stored on queued paste actions', async () => {
    const { manager } = createManager('ACGTACGT');
    manager.clipboard = {
      type: 'copy',
      sequence: 'AA',
      source: 'manual-old',
      sourceInfo: { source: 'function_call' },
      comprehensiveData: { features: [], region: { chromosome: 'chr1', start: 1, end: 2, strand: '+' } },
    };

    await manager.functionPasteSequence({ chromosome: 'chr1', position: 3 });
    manager.clipboard = {
      type: 'copy',
      sequence: 'GGGG',
      source: 'manual-new',
      sourceInfo: { source: 'function_call' },
      comprehensiveData: { features: [], region: { chromosome: 'chr1', start: 1, end: 4, strand: '+' } },
    };

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/paste-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('ACAAGTACGT');
  });

  it('allows later insertions to adjust to the append boundary after earlier insertions', async () => {
    const { manager } = createManager('ACGTACGT');

    await manager.functionInsertSequence({ chromosome: 'chr1', position: 3, sequence: 'TT' });
    await manager.functionInsertSequence({ chromosome: 'chr1', position: 9, sequence: 'AA' });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/append-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('ACTTGTACGTAA');
    expect(manager.actionHistory[0].actions[1].target).toBe('chr1:11');
  });

  it('executes UI-created insert actions with the same 1-based coordinates used by tool actions', async () => {
    const { manager } = createManager('ACGTACGT');

    manager.createInsertAction('chr1', 8, 'AA');

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/ui-insert-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('ACGTACGTAA');
    expect(manager.actionHistory[0].actions[0].target).toBe('chr1:9');
    expect(manager.actionHistory[0].actions[0].metadata.position).toBe(9);
  });

  it('executes UI-created reverse-complement insert actions', async () => {
    const { manager } = createManager('AACCGG');

    manager.createInsertAction('chr1', 2, 'ATGC', { reverseComplement: true });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/ui-reverse-insert-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('AAGCATCCGG');
    expect(manager.actionHistory[0].actions[0].metadata.reverseComplement).toBe(true);
  });

  it('queues reverse-complement paste actions from the UI handler', () => {
    const { manager } = createManager('AACCGG');
    manager.cursorPosition = 3;
    manager.clipboard = {
      type: 'copy',
      sequence: 'ATGC',
      source: 'manual',
      sourceInfo: null,
      comprehensiveData: { features: [], region: { chromosome: 'chr1', start: 1, end: 4, strand: '+' } },
    };

    manager.handlePasteSequence(true);

    expect(manager.actions).toHaveLength(1);
    expect(manager.actions[0].metadata).toEqual(
      expect.objectContaining({
        pasteMode: 'insert',
        reverseComplement: true,
        reverse_complement: true,
      })
    );
  });

  it('applies sequence_edit actions to the exported working copy and shifts later coordinates', async () => {
    const { manager } = createManager('ACGTACGT');
    const sequenceEdit = manager.createAction(manager.ACTION_TYPES.SEQUENCE_EDIT, 'chr1:3-5(+)', 'Edit chr1:3-5', {
      chromosome: 'chr1',
      viewStart: 2,
      viewEnd: 5,
      originalSequence: 'GTA',
      changeSummary: {
        totalChanges: 2,
        substitutions: 0,
        insertions: 0,
        deletions: 1,
        originalLength: 3,
        newLength: 2,
        modifiedSequence: 'TT',
      },
    });
    manager.addAction(sequenceEdit);
    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 7, end: 7 });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/sequence-edit-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('ACTTCT');
    expect(manager.actionHistory[0].actions[1].target).toBe('chr1:6-6(+)');
  });

  it('converts reverse-strand sequence_edit replacements back to genomic orientation', async () => {
    const { manager } = createManager('AACCGG');
    const sequenceEdit = manager.createAction(
      manager.ACTION_TYPES.SEQUENCE_EDIT,
      'chr1:2-5(-)',
      'Edit chr1:2-5 on reverse strand',
      {
        chromosome: 'chr1',
        start: 2,
        end: 5,
        strand: '-',
        originalSequence: 'CGGT',
        changeSummary: {
          totalChanges: 4,
          substitutions: 4,
          insertions: 0,
          deletions: 0,
          originalLength: 4,
          newLength: 4,
          modifiedSequence: 'ATGC',
        },
      }
    );
    manager.addAction(sequenceEdit);

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/reverse-sequence-edit-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('AGCATG');
    expect(manager.actionHistory[0].actions[0].result).toEqual(
      expect.objectContaining({
        operation: 'sequence_edit',
        strand: '-',
        newLength: 4,
      })
    );
  });

  it('reverse-complements IUPAC ambiguity bases for reverse-strand sequence_edit actions', async () => {
    const { manager } = createManager('AACCGG');
    const sequenceEdit = manager.createAction(
      manager.ACTION_TYPES.SEQUENCE_EDIT,
      'chr1:2-5(-)',
      'Edit chr1:2-5 on reverse strand with ambiguity bases',
      {
        chromosome: 'chr1',
        start: 2,
        end: 5,
        strand: '-',
        originalSequence: 'CGGT',
        changeSummary: {
          totalChanges: 4,
          substitutions: 4,
          insertions: 0,
          deletions: 0,
          originalLength: 4,
          newLength: 4,
          modifiedSequence: 'RYKM',
        },
      }
    );
    manager.addAction(sequenceEdit);

    const result = await manager.executeAllActionsInternal({
      saveFile: '/tmp/reverse-sequence-edit-iupac-actions.gbk',
    });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('AKMRYG');
  });

  it('keeps insertions at a deleted locus executable while invalidating deleted range reads', async () => {
    const { manager } = createManager('ACGTACGT');

    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 3, end: 5 });
    await manager.functionInsertSequence({ chromosome: 'chr1', position: 4, sequence: 'AA' });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/delete-then-insert-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('ACAACGT');
    expect(manager.actionHistory[0].actions[1].target).toBe('chr1:3');
  });

  it('can rebuild a chromosome when a full deletion is followed by an insertion', async () => {
    const { manager } = createManager('AC');

    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 1, end: 2 });
    await manager.functionInsertSequence({ chromosome: 'chr1', position: 2, sequence: 'TT' });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/rebuild-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('TT');
    expect(manager.actionHistory[0].actions[1].target).toBe('chr1:1');
  });

  it('exports an intentionally empty chromosome after a full deletion', async () => {
    const { manager } = createManager('AC');

    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 1, end: 2 });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/delete-all-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('');
  });

  it('gives pasted annotations the same labels in Immediate, preview and execution', async () => {
    const features = [{ type: 'gene', name: 'label', start: 1, end: 2, strand: '+' },
      { type: 'gene', name: 'label_copy_1', start: 3, end: 4, strand: '+' }];
    const { genomeBrowser: b } = createManager('ACGT', features);
    b.currentChromosome = 'chr1';
    const session = b.directEditSession = new window.DirectSequenceEditSession(b);
    session.setEditMode(true);
    session.applyOperation({ type: 'insert', position: 5, sequence: 'AC',
      clipboardFeatures: [features[0]], clipboardRegion: { start: 1, end: 2, strand: '+' } }, { immediateRender: true });
    const { manager } = createManager('ACGT', features);
    await manager.functionCopySequence({ chromosome: 'chr1', start: 1, end: 2 });
    await manager.functionPasteSequence({ chromosome: 'chr1', position: 5 });
    const preview = await manager.previewQueue();
    expect(preview.data.getFeatures('chr1')).toEqual(b.currentAnnotations.chr1);
    expect(b.currentAnnotations.chr1.at(-1).name).toBe('label_copy_2');
    await manager.executeAllActionsInternal({ saveFile: '/tmp/copy-labels.gbk' });
    expect(lastExport.chr1.features).toEqual(b.currentAnnotations.chr1);
  });

  it('clips copied features to the selected region before pasting annotations', async () => {
    const { manager } = createManager('AACCGGTT', [
      { type: 'gene', name: 'partial_left', start: 2, end: 5, strand: '+' },
      { type: 'gene', name: 'inside', start: 4, end: 6, strand: '+' },
    ]);

    await manager.functionCopySequence({ chromosome: 'chr1', start: 3, end: 6, strand: '+' });
    await manager.functionPasteSequence({ chromosome: 'chr1', position: 9 });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/clipped-feature-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('AACCGGTTCCGG');

    const copiedPartial = lastExport.chr1.features.find(feature => feature.name?.startsWith('partial_left_copy_'));
    const copiedInside = lastExport.chr1.features.find(feature => feature.name?.startsWith('inside_copy_'));
    expect(copiedPartial).toEqual(expect.objectContaining({ start: 9, end: 11 }));
    expect(copiedPartial.note).toContain('Feature clipped');
    expect(copiedInside).toEqual(expect.objectContaining({ start: 10, end: 12 }));
  });

  it('reorients copied features when pasting reverse-strand selections', async () => {
    const { manager } = createManager('AAACCGTT', [
      { type: 'gene', name: 'rev_feature', start: 3, end: 4, strand: '+' },
    ]);

    await manager.functionCopySequence({ chromosome: 'chr1', start: 3, end: 6, strand: '-' });
    await manager.functionPasteSequence({ chromosome: 'chr1', position: 9 });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/reverse-feature-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('AAACCGTTCGGT');

    const copiedFeature = lastExport.chr1.features.find(feature => feature.name?.startsWith('rev_feature_copy_'));
    expect(copiedFeature).toEqual(expect.objectContaining({ start: 11, end: 12, strand: '-' }));
  });

  it('reorients copied features when pasting in reverse-complement mode', async () => {
    const { manager } = createManager('AAACCGTT', [
      { type: 'gene', name: 'rc_paste_feature', start: 3, end: 4, strand: '+' },
    ]);

    await manager.functionCopySequence({ chromosome: 'chr1', start: 3, end: 6, strand: '+' });
    await manager.functionPasteSequence({ chromosome: 'chr1', position: 9, reverse_complement: true });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/reverse-paste-feature-actions.gbk' });

    expect(result.success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('AAACCGTTCGGT');

    const copiedFeature = lastExport.chr1.features.find(feature => feature.name?.startsWith('rc_paste_feature_copy_'));
    expect(copiedFeature).toEqual(expect.objectContaining({ start: 11, end: 12, strand: '-' }));
  });

  it('does not execute or export actions that were invalidated by a prior edit', async () => {
    const { manager } = createManager('ACGTACGT');

    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 3, end: 5 });
    await manager.functionReplaceSequence({ chromosome: 'chr1', start: 4, end: 4, sequence: 'A' });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/failed-actions.gbk' });

    expect(result.success).toBe(false);
    expect(result.executedActions).toBe(1);
    expect(result.failedActions).toBe(1);
    expect(result.message).toContain('cannot execute');
    expect(window.electronAPI.writeFile).not.toHaveBeenCalled();
    expect(lastExport).toBeNull();
  });

  it('opens the replacement modal with the selected strand when replace uses manual region selection', async () => {
    const { manager } = createManager('AACCGG');
    document.body.innerHTML = `
      <select id="chromosomeSelectSeq"><option value="chr1" selected>chr1</option></select>
      <input id="startPositionSeq" value="2" />
      <input id="endPositionSeq" value="5" />
      <select id="strandSelectSeq"><option value="-">-</option></select>
    `;
    manager.currentOperation = 'replace';
    manager.closeSequenceSelectionModal = vi.fn();
    manager.showSequenceReplaceModal = vi.fn();

    await manager.confirmSequenceSelection();

    expect(manager.actions).toHaveLength(0);
    expect(manager.closeSequenceSelectionModal).toHaveBeenCalled();
    expect(manager.showSequenceReplaceModal).toHaveBeenCalledWith(
      expect.objectContaining({
        chromosome: 'chr1',
        start: 2,
        end: 5,
        strand: '-',
      })
    );
  });
});

describe('ActionManager manual selection coordinates', () => {
  it('returns canonical one-based coordinates unchanged', () => {
    const { genomeBrowser, manager } = createManager('AACCGGTT');
    genomeBrowser.currentSequenceSelection = {
      chromosome: 'chr1',
      start: 3,
      end: 6,
      coordinateSystem: 'one-based-inclusive',
    };

    expect(manager.getActiveSelection()).toEqual(
      expect.objectContaining({
        start: 3,
        end: 6,
        wrapsOrigin: false,
      })
    );
  });

  it('converts legacy zero-based coordinates exactly once', () => {
    const { genomeBrowser, manager } = createManager('AACCGGTT');
    genomeBrowser.currentSequenceSelection = {
      chromosome: 'chr1',
      start: 2,
      end: 5,
      coordinateSystem: 'zero-based-inclusive',
    };

    expect(manager.getActiveSelection()).toEqual(
      expect.objectContaining({
        start: 3,
        end: 6,
        wrapsOrigin: false,
      })
    );
  });
});

describe('Edit Queue regression coverage', () => {
  it('pastes before the first base at the cursor even when the clipboard has a source region', async () => {
    const { genomeBrowser, manager } = createManager('ACGT');
    await manager.functionCopySequence({ chromosome: 'chr1', start: 3, end: 4 });
    genomeBrowser.currentChromosome = 'chr1';
    genomeBrowser.sequenceUtils = { getCursorPosition: () => 0 };

    manager.handlePasteSequence();
    expect(manager.actions.at(-1)).toMatchObject({ target: 'chr1:1', metadata: { pasteMode: 'insert' } });

    expect((await manager.executeAllActionsInternal({ saveFile: '/tmp/cursor-paste.gbk' })).success).toBe(true);
    expect(lastExport.chr1.sequence).toBe('GTACGT');
  });

  it('asks for a paste destination when only the clipboard source is available', async () => {
    const { manager } = createManager('ACGT');
    await manager.functionCopySequence({ chromosome: 'chr1', start: 3, end: 4 });
    manager.showSequenceSelectionModal = vi.fn();

    manager.handlePasteSequence();

    expect(manager.showSequenceSelectionModal).toHaveBeenCalledWith('paste');
    expect(manager.actions).toHaveLength(1);
  });

  it('accepts a single-base manual range and rejects a fractional coordinate', async () => {
    const { manager } = createManager('ACGT');
    document.body.innerHTML = `
      <select id="chromosomeSelectSeq"><option value="chr1">chr1</option></select>
      <input id="startPositionSeq" value="2.5" />
      <input id="endPositionSeq" value="2" />
      <select id="strandSelectSeq"><option value="+">+</option></select>
    `;
    manager.currentOperation = 'delete';

    await manager.confirmSequenceSelection();
    expect(manager.actions).toHaveLength(0);

    document.getElementById('startPositionSeq').value = '2';
    await manager.confirmSequenceSelection();
    expect(manager.actions[0].target).toBe('chr1:2-2(+)');
  });

  it('rejects invalid insert bases instead of silently stripping them', () => {
    const { genomeBrowser, manager } = createManager('ACGT');
    document.body.innerHTML = `
      <select id="chromosomeSelectInsert"><option value="chr1">chr1</option></select>
      <input id="insertPositionSeq" value="1" />
      <textarea id="insertSequenceText">AT?CG</textarea>
    `;

    manager.confirmSequenceInsert();

    expect(manager.actions).toHaveLength(0);
    expect(genomeBrowser.showNotification).toHaveBeenCalledWith(expect.stringContaining('invalid characters'), 'error');
  });

  it.each([
    ['insert', { position: 4, sequence: 'TT' }, 'splits target region'],
    ['replace', { start: 4, end: 5, sequence: 'TT' }, 'overlaps replaced region'],
  ])('preserves the queue when a %s invalidates a later interval', async (operation, params, reason) => {
    const { manager } = createManager('ACGTACGT');
    await manager[operation + 'Sequence']({ chromosome: 'chr1', ...params });
    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 3, end: 6 });

    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/conflicting-edits.gbk' });

    expect(result.success).toBe(false);
    expect(result.message).toContain(reason);
    expect(manager.actions).toHaveLength(2);
    expect(window.electronAPI.writeFile).not.toHaveBeenCalled();
  });

  it('clips deletion boundaries and shifts an annotation spanning a deletion exactly once', async () => {
    const { manager } = createManager('ACGTACGTAC', [
      { type: 'gene', name: 'spanning', start: 1, end: 9 },
      { type: 'gene', name: 'left', start: 2, end: 4 },
      { type: 'gene', name: 'right', start: 5, end: 9 },
    ]);
    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 4, end: 5 });

    expect((await manager.executeAllActionsInternal({ saveFile: '/tmp/feature-boundaries.gbk' })).success).toBe(true);
    expect(lastExport.chr1.features).toMatchObject([
      { name: 'spanning', start: 1, end: 7 },
      { name: 'left', start: 2, end: 3 },
      { name: 'right', start: 4, end: 7 },
    ]);
  });

  it('restores original queued coordinates when reopening an execution', async () => {
    const { manager } = createManager('ACGTACGT');
    await manager.functionInsertSequence({ chromosome: 'chr1', position: 3, sequence: 'TT' });
    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 6, end: 6 });
    const options = { saveFile: '/tmp/replayed-edits.gbk' };

    expect((await manager.executeAllActionsInternal(options)).success).toBe(true);
    const originalResult = lastExport.chr1.sequence;
    manager.reopenFromHistory(manager.actionHistory[0].id);
    expect(manager.actions[1].target).toBe('chr1:6-6(+)');
    expect((await manager.executeAllActionsInternal(options)).success).toBe(true);
    expect(lastExport.chr1.sequence).toBe(originalResult);
  });

  it('rejects queued edits against another genome version with the same chromosome name', async () => {
    const { genomeBrowser, manager } = createManager('ACGT');
    genomeBrowser.loadedGenomeSourceSha256 = 'source-A';
    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 2, end: 2 });
    genomeBrowser.loadedGenomeSourceSha256 = 'source-B';
    genomeBrowser.currentSequence = { chr1: 'TGCA' };

    expect((await manager.functionDeleteSequence({ chromosome: 'chr1', start: 1, end: 1 })).success).toBe(false);
    const result = await manager.executeAllActionsInternal({ saveFile: '/tmp/wrong-source.gbk' });

    expect(result.success).toBe(false);
    expect(result.message).toContain('another genome');
    expect(manager.actions).toHaveLength(1);
    expect(window.electronAPI.writeFile).not.toHaveBeenCalled();
  });

  it('keeps the journal undoable when conversion fails during refresh', () => {
    const { genomeBrowser: b, manager } = createManager('ACGT');
    b.currentChromosome = 'chr1';
    b.actionManager = manager;
    b.sourceFeatures = { chr1: {} };
    const session = b.directEditSession = new window.DirectSequenceEditSession(b);
    session.setEditMode(true);
    session.applyOperation({ type: 'insert', position: 1, sequence: 'C' }, { immediateRender: true });
    b.clearSequenceSelection = vi.fn().mockImplementationOnce(() => {
      throw new Error('Interrupted');
    });
    expect(session.convertToActionQueue().success).toBe(false);
    expect(manager.actions).toHaveLength(0);
    expect(b.currentSequence.chr1).toBe('CACGT');
    expect(session.undo()).toBe(true);
    expect(b.currentSequence.chr1).toBe('ACGT');
  });

  it('preserves origin-spanning edits and circular topology through conversion and preview', async () => {
    const { genomeBrowser: b, manager } = createManager('ACGTACGT', [{ type: 'misc_feature', start: 4, end: 5 }]);
    b.currentChromosome = 'chr1';
    b.actionManager = manager;
    b.sourceFeatures = { chr1: { topology: 'circular' } };
    manager.showActionList = vi.fn();
    const session = b.directEditSession = new window.DirectSequenceEditSession(b);
    session.setEditMode(true);
    session.applyOperation({ type: 'delete', start: 8, end: 2, wrapsOrigin: true }, { immediateRender: true });
    const expected = { sequence: b.currentSequence.chr1, features: b.currentAnnotations.chr1 };
    expect(session.convertToActionQueue().success).toBe(true);
    const preview = await manager.previewQueue();
    expect(preview.data.getSequence('chr1')).toBe(expected.sequence);
    expect(preview.data.getFeatures('chr1')).toEqual(expected.features);
    expect((await manager.executeAllActionsInternal({ saveFile: '/tmp/circular-edit.gbk' })).success).toBe(true);
    expect(lastExport.chr1).toEqual(expected);
    expect(b.sourceFeatures.chr1.topology).toBe('circular');
    expect(b.currentSequence.chr1).toBe('ACGTACGT');
  });

  it('round-trips coalesced edits without losing unrelated annotations', async () => {
    const { genomeBrowser: b, manager } = createManager('ACGTACGT', [{ type: 'misc_feature', start: 4, end: 5 }]);
    b.currentChromosome = 'chr1';
    b.actionManager = manager;
    b.sourceFeatures = { chr1: {} };
    manager.showActionList = vi.fn();
    const session = b.directEditSession = new window.DirectSequenceEditSession(b);
    session.setEditMode(true);
    const insert = position => session.applyOperation({ type: 'insert', position, sequence: 'A' },
      { immediateRender: true, coalesceKey: 'type' });
    insert(1);
    insert(2);
    session.undo();
    session.redo();
    const sequence = b.currentSequence.chr1;
    const features = b.currentAnnotations.chr1;
    expect(session.convertToActionQueue().success).toBe(true);
    expect(manager.actions[0].metadata.operations).toHaveLength(2);
    expect(b.currentSequence.chr1).toBe('ACGTACGT');
    expect((await manager.executeAllActionsInternal({ saveFile: '/tmp/mock.gbk' })).success).toBe(true);
    expect(lastExport.chr1).toEqual({ sequence, features });
    expect(features[0].start).toBe(6);
  });

  it('rejects an in-place change to the reviewed record map', async () => {
    const { manager, genomeBrowser } = createManager('ACGT');
    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 1, end: 1 });
    manager.showConflictResolutionDialog = async () => {
      genomeBrowser.currentSequence.chr1 = 'TCGT';
      return true;
    };
    expect((await manager.executeAllActionsInternal({ saveFile: '/tmp/mock.gbk' })).success).toBe(false);
    expect(window.electronAPI.writeFile).not.toHaveBeenCalled();
  });

  it('locks execution during conflict confirmation and rejects changes to the source', async () => {
    const { genomeBrowser, manager } = createManager('ACGT');
    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 2, end: 3 });
    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 3, end: 4 });
    let confirm;
    manager.showConflictResolutionDialog = () =>
      new Promise(resolve => {
        confirm = resolve;
      });

    const pending = manager.executeAllActionsInternal();
    const concurrent = await manager.executeAllActionsInternal({ saveFile: '/tmp/concurrent-edits.gbk' });
    genomeBrowser.currentSequence = { chr1: 'TGCA' };
    confirm(true);

    expect(concurrent.message).toContain('already executing');
    expect((await pending).message).toContain('changed during confirmation');
    expect(manager.isExecuting).toBe(false);
    expect(genomeBrowser.currentSequence).toEqual({ chr1: 'TGCA' });
    expect(window.electronAPI.writeFile).not.toHaveBeenCalled();
  });

  it('keeps the new genome loaded when the source changes during the save dialog', async () => {
    const { genomeBrowser, manager } = createManager('ACGT');
    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 2, end: 2 });
    window.electronAPI.showSaveDialog = vi.fn(async () => {
      genomeBrowser.currentSequence = { chr1: 'AAAAAA' };
      return { canceled: false, filePath: '/tmp/stale-edit.gbk' };
    });

    const result = await manager.executeAllActionsInternal();

    expect(result.message).toContain('source genome changed during execution');
    expect(genomeBrowser.currentSequence).toEqual({ chr1: 'AAAAAA' });
    expect(window.electronAPI.writeFile).not.toHaveBeenCalled();
  });

  it('renders imported descriptions as text and only exposes working row controls', () => {
    const { manager } = createManager('ACGT');
    document.body.innerHTML = manager.renderActionItem(
      {
        id: 1,
        status: 'pending',
        type: 'delete_sequence',
        target: 'chr1:1-1',
        details: '<img src=x onerror="alert(1)">',
      },
      0
    );

    expect(document.querySelector('.action-details').textContent).toBe('<img src=x onerror="alert(1)">');
    expect(document.querySelector('img')).toBeNull();
    expect([...document.querySelectorAll('.action-controls button')].map(button => button.title)).toEqual(['Remove']);
  });
});

describe('Queue approval and audit', () => {
  it.each([{ auto_save: true, confirm: true }, { saveFile: '/tmp/request.gbk' }])(
    'requires review despite %j',
    async options => {
      const { manager } = createManager('ACGT');
      await manager.functionDeleteSequence({ chromosome: 'chr1', start: 1, end: 2 });
      await manager.functionDeleteSequence({ chromosome: 'chr1', start: 2, end: 3 });
      manager.showConflictResolutionDialog.mockResolvedValue(false);
      expect(await manager.executeAllActions(options)).toMatchObject({
        saved: false,
        outcome: 'Cancelled',
        processedActions: 0,
      });
      expect(manager.showConflictResolutionDialog.mock.calls[0][0].conflicts).toHaveLength(1);
      expect(manager.queueAudit[0].origins).toEqual(['AI / tool', 'AI / tool']);
      expect(manager.actions).toHaveLength(2);
      expect(window.electronAPI.writeFile).not.toHaveBeenCalled();
    }
  );

  it('rejects a changed description after approval and never writes output', async () => {
    const { manager } = createManager('ACGT');
    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 1, end: 2 });
    manager.showConflictResolutionDialog.mockImplementation(() => {
      manager.actions[0].details = 'changed';
      return true;
    });
    const result = await manager.executeAllActions({ saveFile: '/tmp/revision.gbk' });
    expect(result.message).toContain('changed during confirmation');
    expect(result.saved).toBe(false);
    expect(window.electronAPI.writeFile).not.toHaveBeenCalled();
  });

  it('keeps the queue after a write failure and distinguishes processed from saved', async () => {
    const { manager } = createManager('ACGT');
    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 1, end: 2 });
    window.electronAPI.writeFile.mockResolvedValue({ success: false, error: 'write refused' });
    expect(await manager.executeAllActions({ saveFile: '/tmp/failure.gbk' })).toMatchObject({
      outcome: 'Failed',
      processedActions: 1,
      savedActions: 0,
      saved: false,
    });
    expect(manager.actions).toHaveLength(1);
    expect(manager.actionHistory).toHaveLength(0);
  });

  it('honors cancellation before writing and cleans up progress', async () => {
    const { manager } = createManager('ACGT');
    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 1, end: 2 });
    const progress = manager.showExecutionProgress.bind(manager);
    manager.showExecutionProgress = (...args) => {
      progress(...args);
      document.querySelector('#actionProgress button').click();
    };
    expect(await manager.executeAllActions({ saveFile: '/tmp/cancel.gbk' })).toMatchObject({
      outcome: 'Cancelled',
      saved: false,
    });
    expect(window.electronAPI.writeFile).not.toHaveBeenCalled();
    expect(document.getElementById('actionProgress')).toBeNull();
    expect(manager.actions).toHaveLength(1);
  });

  it('does not grant approval to an imported document or replace the clipboard', async () => {
    const { manager, genomeBrowser } = createManager('ACGT');
    genomeBrowser.loadedGenomeSourceSha256 = 'first';
    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 1, end: 2 });
    const store = window.ActionQueueStore;
    const data = JSON.parse(JSON.stringify(store.document(manager)));
    data.clipboard = { secret: true };
    data.actions[0].approvedBy = 'user';
    expect(store.inspect(manager, data).duplicates).toBe(1);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      store.restore(manager, data);
      expect(manager.actions).toHaveLength(1);
      store.restore(manager, data);
      expect(manager.actions[1]).toMatchObject({ origin: 'imported', status: 'pending' });
      expect(manager.actions[1].approvedBy).toBeUndefined();
      expect(manager.clipboard).toBeNull();
      genomeBrowser.loadedGenomeSourceSha256 = 'second';
      expect(() => store.restore(manager, data)).toThrow(/mismatch/);
      expect(() => store.inspect(manager, { version: '99', actions: [] })).toThrow(/Invalid/);
    } finally {
      confirm.mockRestore();
    }
  });

  it('persists recovery only after opt-in and isolates plans by file identity', async () => {
    const { manager, genomeBrowser } = createManager('ACGT');
    const store = window.ActionQueueStore;
    genomeBrowser.loadedGenomeSourceSha256 = 'draft-test';
    const key = store.key(manager);
    try {
      await manager.functionDeleteSequence({ chromosome: 'chr1', start: 1, end: 2 });
      store.sync(manager);
      expect(store.read(manager)).toHaveLength(0);
      manager.draftKey = key;
      manager.draftName = 'test';
      store.sync(manager);
      store.save(manager, 'saved');
      expect(store.read(manager)).toHaveLength(2);
      manager.actions = [];
      store.sync(manager);
      expect(store.read(manager).map(p => p.name)).toEqual(['saved']);
      genomeBrowser.loadedGenomeSourceSha256 = 'second';
      store.sync(manager);
      expect(manager.draftKey).toBeNull();
      expect(store.read(manager)).toHaveLength(0);
    } finally {
      window.localStorage.removeItem(key);
    }
  });
});

describe('Queue workspace controls', () => {
  it('filters without changing the full review set, escapes untrusted details and removes only selected rows', async () => {
    const { manager, genomeBrowser } = createManager('ACGT');
    const html = fs.readFileSync(path.join(repoRoot, 'src/renderer/index.html'), 'utf8');
    document.body.innerHTML = html.slice(
      html.indexOf('<div id="actionListModal"'),
      html.indexOf('<div id="sessionCheckpointsModal"')
    );
    delete manager.updateActionListUI;
    genomeBrowser.chatManager = { conversationState: { currentRequestId: 'request-1' } };
    await manager.functionDeleteSequence({ chromosome: 'chr1', start: 1, end: 2 });
    manager.addAction('copy_sequence', 'Example', '<img src=x>');
    const origin = document.getElementById('queueOrigin');
    origin.value = 'AI / tool';
    origin.onchange();
    expect(document.querySelectorAll('.queue-row')).toHaveLength(1);
    expect(document.getElementById('actionListContent').textContent).toContain('request-1');
    manager.showConflictResolutionDialog.mockResolvedValue(false);
    await manager.executeAllActions();
    expect(manager.showConflictResolutionDialog.mock.calls[0][0].actions).toHaveLength(2);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    try {
      document.querySelector('.queue-row input').click();
      document.getElementById('queueRemove').click();
      expect(manager.actions).toHaveLength(1);
      origin.value = '';
      origin.onchange();
      expect(document.querySelector('.queue-row img')).toBeNull();
      expect(document.querySelector('.queue-row').textContent).toContain('<img src=x>');
    } finally {
      confirm.mockRestore();
    }
  });
});

describe('Plasmid View sequence editing safeguards', () => {
  it('cuts a selected plasmid region, syncs Plasmid View queued overlay, clears selection, and copies to clipboard', async () => {
    const { genomeBrowser, manager } = createManager('AACCGGTTAACCGGTT');
    genomeBrowser.loadedGenomeSourceSha256 = 'source-file';
    delete manager.notifyActionsTrackUpdate;
    genomeBrowser.currentChromosome = 'chr1';
    const renderQueuedActions = vi.fn();
    const copyToSystemClipboard = vi.fn(async () => {});
    genomeBrowser.plasmidView = { active: true, circular: true, renderQueuedActions };
    genomeBrowser.sequenceUtils = {
      getCursorPosition: () => -1,
      copyToSystemClipboard,
    };
    genomeBrowser.clearSequenceSelection = vi.fn(() => {
      genomeBrowser.currentSequenceSelection = null;
    });
    genomeBrowser.currentSequenceSelection = {
      chromosome: 'chr1',
      start: 3,
      end: 6,
      active: true,
      coordinateSystem: 'one-based-inclusive',
      segments: [{ start: 3, end: 6 }],
      wrapsOrigin: false,
    };

    await manager.handleCutSequence();

    expect(manager.actions).toHaveLength(1);
    expect(manager.actions[0]).toMatchObject({
      type: 'cut_sequence',
      target: 'chr1:3-6(+)',
    });
    expect(manager.clipboard).toMatchObject({
      type: 'cut',
      genomeSource: 'source-file',
      chromosome: 'chr1',
      start: 3,
      end: 6,
      strand: '+',
      sequence: 'CCGG',
    });
    expect(copyToSystemClipboard).toHaveBeenCalledWith('CCGG', expect.objectContaining({ start: 3, end: 6 }));
    expect(genomeBrowser.clearSequenceSelection).toHaveBeenCalledOnce();
    expect(renderQueuedActions).toHaveBeenCalled();
  });

  it('refuses cutting a cross-origin GenBank feature instead of cutting the entire plasmid', async () => {
    const { genomeBrowser, manager } = createManager('ACGTACGTACGTACGTACGTACGT');
    const crossOriginFeature = {
      type: 'misc_feature',
      name: 'ori_wrap',
      start: 1,
      end: 24,
      strand: -1,
      location: 'complement(join(21..24,1..3))',
      segments: [
        { start: 21, end: 24 },
        { start: 1, end: 3 },
      ],
    };
    genomeBrowser.selectedGene = { gene: crossOriginFeature };
    genomeBrowser.sequenceSelection = {
      active: true,
      source: 'gene',
      chromosome: 'chr1',
      start: 1,
      end: 24,
      strand: -1,
      geneName: 'ori_wrap',
    };

    await manager.handleCutSequence();

    expect(manager.actions).toHaveLength(0);
    expect(genomeBrowser.showNotification).toHaveBeenCalledWith(
      expect.stringContaining('crosses the circular origin'),
      'warning'
    );
  });

  it('ignores stale selections from another chromosome in getActiveSelection', () => {
    const { genomeBrowser, manager } = createManager('AACCGGTT');
    genomeBrowser.currentSequence.chr2 = 'TTTTAAAA';
    genomeBrowser.currentChromosome = 'chr2';
    genomeBrowser.currentSequenceSelection = {
      chromosome: 'chr1',
      start: 1,
      end: 4,
      active: true,
      coordinateSystem: 'one-based-inclusive',
    };

    expect(manager.getActiveSelection()).toEqual({ hasSelection: false, source: 'none' });
  });

  it('excludes source features, flips numeric GenBank strands, and cleans clipped CDS metadata on Cut + Reverse-Complement Paste', async () => {
    loadRendererClass('src/renderer/modules/export/GenBankExporter.js');
    const RealGenBankExporter = window.GenBankExporter;
    const { genomeBrowser, manager } = createManager('AAAATGGCTGAACCCCTAAAGGGG', [
      {
        type: 'source',
        start: 1,
        end: 24,
        strand: 1,
        location: '1..24',
        genbankLocationBounds: [1, 24, 1],
      },
      {
        type: 'CDS',
        name: 'lacZalpha',
        start: 4,
        end: 19,
        strand: -1,
        location: 'complement(4..19)',
        genbankLocationBounds: [4, 19, -1],
        qualifiers: { gene: 'lacZalpha', translation: 'MAE', protein_id: 'old_id' },
      },
      {
        type: 'gene',
        name: 'short_gene',
        start: 6,
        end: 9,
        strand: -1,
        location: 'complement(6..9)',
        genbankLocationBounds: [6, 9, -1],
        qualifiers: { gene: 'short_gene' },
      },
    ]);
    genomeBrowser.currentChromosome = 'chr1';
    genomeBrowser.sourceFeatures = { chr1: { topology: 'circular' } };
    let capturedFeatures = null;
    const origExport = RealGenBankExporter.prototype.exportGenBank;
    const exportSpy = vi.spyOn(RealGenBankExporter.prototype, 'exportGenBank').mockImplementation(function (params) {
      capturedFeatures = params.getFeatures('chr1');
      return origExport.call(this, params);
    });

    let result;
    try {
      await manager.functionCutSequence({ chromosome: 'chr1', start: 4, end: 11, strand: '+' });
      await manager.functionPasteSequence({ chromosome: 'chr1', position: 21, reverse_complement: true });
      result = await manager.executeAllActionsInternal({ saveFile: '/tmp/plasmid-cut-rc-paste.gbk' });
    } finally {
      exportSpy.mockRestore();
    }

    expect(result.success).toBe(true);
    expect(window.electronAPI.writeFile).toHaveBeenCalledOnce();
    const [, gbkContent] = window.electronAPI.writeFile.mock.calls[0];
    expect(gbkContent).toMatch(/LOCUS.*circular/);
    expect(gbkContent).not.toMatch(/\/translation=|\/protein_id=/);

    const exportedFeatures = capturedFeatures;
    // Never duplicate the record-level source feature on paste
    expect(exportedFeatures.filter(f => f.type === 'source')).toHaveLength(1);

    // Numeric strand (-1) on GenBank feature flips to +1 on reverse-complement paste and clears stale location metadata
    const pastedGene = exportedFeatures.find(f => f.name?.startsWith('short_gene_copy_'));
    expect(pastedGene).toBeDefined();
    expect(pastedGene.strand).toBe(1);
    expect(pastedGene.location).toBeUndefined();
    expect(pastedGene.genbankLocationBounds).toBeUndefined();

    // Clipped CDS becomes a misc_feature review annotation without stale translation/protein_id
    const pastedCds = exportedFeatures.find(f => f.name?.startsWith('lacZalpha_copy_'));
    expect(pastedCds).toBeDefined();
    expect(pastedCds.type).toBe('misc_feature');
    expect(pastedCds.strand).toBe(1);
    expect(pastedCds.qualifiers.translation).toBeUndefined();
    expect(pastedCds.qualifiers.protein_id).toBeUndefined();
  });

  it('uses Plasmid View full-record range in showSequenceSelectionModal when linear currentPosition previously wrapped origin', () => {
    const { genomeBrowser, manager } = createManager('AACCGGTT');
    genomeBrowser.currentChromosome = 'chr1';
    genomeBrowser.currentPosition = { start: 6, end: 10 };
    genomeBrowser.sequenceUtils = {
      getSequenceViewRange: () => ({ start: 0, end: 8 }),
      getCursorPosition: () => -1,
    };
    document.body.innerHTML = `
      <div id="sequenceSelectionModal" class="modal">
        <h3 id="sequenceSelectionTitle"></h3>
        <select id="chromosomeSelectSeq"></select>
        <input id="startPositionSeq" />
        <input id="endPositionSeq" />
        <select id="strandSelectSeq"><option value="+">+</option></select>
        <div id="sequencePreview"></div>
      </div>
    `;

    manager.showSequenceSelectionModal('cut');

    expect(document.getElementById('sequenceSelectionModal').classList.contains('show')).toBe(true);
    expect(document.getElementById('startPositionSeq').value).toBe('1');
    expect(document.getElementById('endPositionSeq').value).toBe('8');
    expect(genomeBrowser.showNotification).not.toHaveBeenCalled();
  });
});

// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
const Session = require('../../src/renderer/modules/editing/DirectSequenceEditSession');
const { parseFastaText } = require('../../src/main/headless-genome-parser');

function fixture(ext, text = '>9 样本 一\nACT\n>2 another record\nTGA\n>empty\nG\n') {
  const { sequences, fastaRecords } = parseFastaText(text);
  const browser = {
    currentSequence: sequences,
    currentChromosome: '9',
    currentAnnotations: {},
    sourceFeatures: {},
    loadedGenomePath: 'input.' + ext,
    loadedGenomeFormat: 'fasta',
    fastaRecords,
    loadedGenomeSourceSha256: 'original',
    fileManager: { currentFile: { path: 'track.bed' } },
  };
  const session = new Session(browser);
  session.resetAll();
  session.setEditMode(true);
  session.applyOperation({ type: 'insert', position: 1, sequence: 'C' }, { immediateRender: true });
  return { browser, session };
}
afterEach(() => {
  delete window.electronAPI;
});

it.each(['fa', 'fas', 'fasta', 'fna', 'FA', 'FAS', 'FASTA', 'FNA', 'fa.gz'])(
  'round trips titles and numeric record order in %s',
  ext => {
    for (const text of [undefined, '>9\nACT\n']) {
      const { session } = fixture(ext, text);
      const serialized = session.buildSerializedContent();
      expect(serialized.format).toBe('fasta');
      expect(serialized.content).toBe(text ? '>9\nCACT\n' : '>9 样本 一\nCACT\n>2 another record\nTGA\n>empty\nG\n');
    }
  }
);
it('refuses conflicting targets and silent annotation loss', async () => {
  const { browser, session } = fixture('fas');
  browser.currentAnnotations['9'] = [{ type: 'misc_feature' }];
  expect(await session.saveInPlace()).toMatchObject({ reason: 'requires_save_copy' });
  browser.currentAnnotations = {};
  for (const ext of ['gbk', 'unknown', 'fas.gz']) {
    browser.loadedGenomePath = 'source.' + ext;
    expect(await session.saveInPlace()).toMatchObject({ reason: 'requires_save_copy' });
  }
  expect(session.isDirty()).toBe(true);
});
it('retains binding and undo on failed verification, and adopts only a verified copy', async () => {
  const { browser, session } = fixture('fas');
  const content = session.buildSerializedContent().content;
  const writeFile = vi.fn(async () => ({ success: true }));
  window.electronAPI = { showSaveDialog: async () => ({ filePath: 'copy.fa' }), writeFile };
  for (const data of [null, 'wrong', content]) {
    window.electronAPI.readFile = async () => ({ success: true, data, sourceSha256: 'copy', genomeId: 'new' });
    const result = await session.saveCopy();
    if (data !== content) {
      expect(result).toMatchObject({ success: false, written: true, filePath: 'copy.fa' });
      expect(browser.loadedGenomePath).toBe('input.fas');
      expect(session.getStatusSummary()).toMatchObject({ dirty: true, undoCount: 1 });
    } else {
      expect(result).toMatchObject({ success: true, verified: true });
      expect(browser.loadedGenomePath).toBe('copy.fa');
      expect(session.isDirty()).toBe(false);
      expect(browser.fileManager.currentFile.path).toBe('track.bed');
      expect(session.buildSerializedContent().content).toBe(content);
    }
  }
});

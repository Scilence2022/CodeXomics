import { it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const FileManager = require('../../src/renderer/modules/FileManager');
const ExportManager = require('../../src/renderer/modules/ExportManager');
const Session = require('../../src/renderer/modules/editing/DirectSequenceEditSession');
const { parseGenBankText, parseFastaText } = require('../../src/main/headless-genome-parser');
const { record } = require('../../reports/improvement-2026-12-31/fixture.cjs');
require('../../src/renderer/modules/chat/services/FileOperationService');
afterEach(() => {
  delete window.electronAPI;
  vi.restoreAllMocks();
});

function loader(data) {
  const browser = {
    populateChromosomeSelect() {},
    selectChromosome(id) {
      this.currentChromosome = id;
    },
    updateStatus() {},
    currentSequence: { old: 'A' },
  };
  const manager = new FileManager(browser);
  manager.currentFile = { path: 'sample.gbk', data };
  manager.updateLoadedFilesList = () => {};
  browser.exportManager = new ExportManager(browser);
  return { browser, manager };
}

async function edited(text) {
  const { browser, manager } = loader(text);
  await manager.parseGenBank();
  const session = new Session(browser);
  session.resetAll();
  session.setEditMode(true, { interactive: false });
  session.applyOperation({ type: 'insert', position: 21, sequence: 'C' }, { immediateRender: true });
  return { browser, session };
}

it.each(["5'UTR", "3'UTR", 'D-loop', 'unknown-key'])(
  'preserves %s and its notes across editing and untouched records',
  async key => {
    const original = record('B', key).replaceAll('\n', '\r\n');
    const { session } = await edited(record('A', key) + original);
    const { content } = session.buildSerializedContent();
    expect(content.endsWith(original)).toBe(true);
    expect(content).toContain('COMMENT     Source note A');
    const parsed = parseGenBankText(content);
    for (const id of ['A', 'B']) {
      expect(parsed.annotations[id].slice(1).map(f => [f.type, f.qualifiers.note])).toEqual([
        ['misc_feature', 'left'],
        [key, 'middle'],
        ['misc_feature', 'right'],
      ]);
    }
    expect(parsed.sequences.A.length).toBe(25);
    expect(parsed.sequences.B.length).toBe(24);
  }
);

it('blocks unsupported sections before confirmation, backup or rebase', async () => {
  const { session } = await edited(record('A', 'misc_feature').replace('ORIGIN', 'BASE COUNT  24 a\nORIGIN'));
  session.browser.loadedGenomeSourceSha256 = 'source';
  const overwriteGenomeFile = vi.fn();
  window.electronAPI = { overwriteGenomeFile };
  expect((await session.saveInPlace()).error).toMatch(/Cannot safely save A: unsupported feature line/);
  expect(overwriteGenomeFile).not.toHaveBeenCalled();
  expect(session.isDirty()).toBe(true);
  expect(session.undo()).toBe(true);
});

it('yields to cancellation before publishing a sub-threshold import', async () => {
  const { browser, manager } = loader(
    record('A', 'misc_feature').replace('FEATURES', 'COMMENT     ' + 'x'.repeat(70000) + '\nFEATURES')
  );
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => (now += 12));
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 0);
  await expect(manager.parseGenBank({ signal: abort.signal })).rejects.toMatchObject({ name: 'AbortError' });
  expect(browser.currentSequence).toEqual({ old: 'A' });
});

it('preserves order, descriptions and sequence through every whole FASTA export', async () => {
  const text = '>b label 乙\nAAAA\n>10 ten\nCCCC\n>2 two\nTTTT\n';
  const { sequences, fastaRecords } = parseFastaText(text);
  const browser = { currentSequence: sequences, fastaRecords, loadedGenomePath: 'input.fas' };
  const menu = new ExportManager(browser);
  browser.exportManager = menu;
  const tool = new window.FileOperationService(browser, {});
  menu.downloadFile = vi.fn();
  tool.saveExportContent = vi.fn();
  menu.exportAsFasta();
  const receipt = await tool.exportFastaSequence();
  expect(menu.downloadFile.mock.calls[0][0]).toBe(text);
  expect(tool.saveExportContent.mock.calls[0][0]).toBe(text);
  expect(receipt.chromosomes).toEqual(['b', '10', '2']);
});

it('round trips compressed coordinate history and detects external annotation changes', () => {
  const features = Array.from({ length: 512 }, (_, i) => ({
    type: 'misc_feature',
    start: i + 3,
    end: i + 4,
    qualifiers: { note: String(i) },
  }));
  const browser = {
    currentChromosome: 'A',
    currentSequence: { A: 'A'.repeat(600) },
    currentAnnotations: { A: features },
    sourceFeatures: {},
  };
  const session = new Session(browser);
  session.resetAll();
  session.setEditMode(true, { interactive: false });
  for (let n = 0; n < 3; n++) {
    session.applyOperation({ type: 'insert', position: 1, sequence: 'C' }, { immediateRender: true });
  }
  const end = structuredClone(browser.currentAnnotations.A);
  expect(session.getRecord().undoStack[1].afterAnnotations.spans).toHaveLength(1024);
  for (let n = 0; n < 3; n++) expect(session.undo()).toBe(true);
  expect(browser.currentAnnotations.A).toEqual(features);
  for (let n = 0; n < 3; n++) expect(session.redo()).toBe(true);
  expect(browser.currentAnnotations.A).toEqual(end);
  browser.currentAnnotations.A[1].qualifiers.note = 'external';
  expect(session.undo()).toBe(false);
});

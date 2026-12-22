import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const FileManager = require('../../src/renderer/modules/FileManager.js');
const inputPath = '/incoming.gbk';

function record(locus, sequence, accession) {
  return [
    `LOCUS       ${locus} 4 bp DNA linear`,
    ...(accession ? [`ACCESSION   ${accession}`, `VERSION     ${accession}.1`] : []),
    'ORIGIN',
    `        1 ${sequence}`,
    '//',
    '',
  ].join('\n');
}

function importFixture(data) {
  const info = { path: inputPath, name: 'incoming.gbk', extension: '.gbk', size: data.length };
  vi.stubGlobal('ipcRenderer', {
    invoke: vi.fn(async channel => {
      if (channel === 'get-file-info') return { success: true, info };
      if (channel === 'read-file') return { success: true, data, sourceSha256: 'new-digest' };
      throw new Error(`Unexpected IPC request: ${channel}`);
    }),
    on: vi.fn(),
    removeListener: vi.fn(),
  });
  const notifyError = vi.fn();
  vi.stubGlobal('alert', vi.fn());

  const previous = {
    loadedGenomePath: '/previous.gbk',
    loadedGenomeSourceSha256: 'old-digest',
    currentSequence: { OLD: 'ATAT' },
    currentAnnotations: { OLD: [{ type: 'misc_feature' }] },
    currentChromosome: 'OLD',
    sourceFeatures: { OLD: { topology: 'linear' } },
    genbankRecords: new Map([['OLD', { sequence: 'ATAT', accessions: [] }]]),
    loadedFiles: [{ name: 'previous.gbk' }],
    loadedOperons: [{ name: 'previous operon' }],
  };
  const replayOverlay = vi.fn();
  const browser = {
    ...previous,
    showNotification: notifyError,
    chatManager: { services: { annotation: { restoreCommittedAnnotationOverlay: replayOverlay } } },
    showLoading: vi.fn(),
    updateStatus: vi.fn(),
    updateFileInfo: vi.fn(),
    hideWelcomeScreen: vi.fn(),
    populateChromosomeSelect: vi.fn(),
    selectChromosome: vi.fn(),
  };
  const manager = new FileManager(browser);
  const previousFile = { path: previous.loadedGenomePath };
  manager.currentFile = previousFile;
  return { browser, manager, notifyError, previous, previousFile, replayOverlay };
}

describe('GenBank duplicate locus import', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['distinct accessions', 'TOY001', 'TOY002'],
    ['no accessions', undefined, undefined],
  ])(
    'rejects duplicate names with %s without replacing the open genome',
    async (_, firstAccession, secondAccession) => {
      const { browser, manager, notifyError, previous, previousFile, replayOverlay } = importFixture(
        record('TOY', 'acgt', firstAccession) + record('TOY', 'tgca', secondAccession)
      );

      const result = await manager.loadFile(inputPath);

      expect(result).toMatchObject({ success: false, status: 'failed', filePath: inputPath });
      expect(result.error).toContain('Duplicate GenBank LOCUS "TOY" at record 2');
      expect(result.error).toContain('unique LOCUS names');
      if (firstAccession) expect(result.error).toContain(`${firstAccession}.1`);
      expect(notifyError).toHaveBeenCalledWith(`Failed to load file: ${result.error}`, 'error');
      expect(window.alert).not.toHaveBeenCalled();
      expect(manager.currentFile).toBe(previousFile);
      for (const [key, value] of Object.entries(previous)) expect(browser[key]).toBe(value);
      expect(replayOverlay).not.toHaveBeenCalled();
      expect(browser.populateChromosomeSelect).not.toHaveBeenCalled();
      expect(browser.selectChromosome).not.toHaveBeenCalled();
    }
  );

  it('still imports multiple distinct loci and their accession metadata', async () => {
    const { browser, manager } = importFixture(record('ONE', 'acgt', 'TOY001') + record('TWO', 'tgca', 'TOY002'));

    await expect(manager.loadFile(inputPath)).resolves.toMatchObject({ success: true, status: 'loaded' });
    expect(browser.currentSequence).toEqual({ ONE: 'ACGT', TWO: 'TGCA' });
    expect(browser.genbankRecords.get('ONE')).toEqual({
      sequence: 'ACGT',
      accessions: ['TOY001'],
      version: 'TOY001.1',
    });
    expect(browser.genbankRecords.get('TWO')).toEqual({
      sequence: 'TGCA',
      accessions: ['TOY002'],
      version: 'TOY002.1',
    });
    expect(browser.selectChromosome).toHaveBeenCalledWith('ONE');
  });
});

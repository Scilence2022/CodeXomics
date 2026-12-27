import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import path from 'path';

const require = createRequire(import.meta.url);
const EXPORT_MANAGER_PATH = path.join(process.cwd(), 'src/renderer/modules/ExportManager.js');

describe('ExportManager', () => {
  let ExportManager;
  let originalWindow;

  beforeEach(() => {
    originalWindow = global.window;
    global.window = global.window || {};
    ExportManager = require(EXPORT_MANAGER_PATH);
    vi.spyOn(global, 'alert').mockImplementation(() => {});
  });

  afterEach(() => {
    global.window = originalWindow;
    vi.restoreAllMocks();
  });

  it('exports Current View FASTA from the active browsing position', () => {
    const manager = new ExportManager({
      currentChromosome: 'chr1',
      currentSequence: { chr1: 'ACGTACGTACGT' },
      currentPosition: { start: 4, end: 8 },
    });
    const downloadSpy = vi.spyOn(manager, 'downloadFile').mockImplementation(() => {});

    manager.exportCurrentViewAsFasta();

    expect(downloadSpy).toHaveBeenCalledWith('>chr1:5-8\nACGT\n', 'chr1_5-8.fasta', 'text/plain');
  });

  it('exports full genome FASTA wrapped to 80 characters and alerts when no sequence is loaded', () => {
    const manager = new ExportManager({
      currentSequence: { chr1: 'A'.repeat(85), chr2: 'CCGG' },
    });
    const downloadSpy = vi.spyOn(manager, 'downloadFile').mockImplementation(() => {});

    manager.exportAsFasta();
    expect(downloadSpy).toHaveBeenCalledWith(
      `>chr1\n${'A'.repeat(80)}\n${'A'.repeat(5)}\n>chr2\nCCGG\n`,
      'genome.fasta',
      'text/plain'
    );

    const emptyManager = new ExportManager({ currentSequence: null });
    const emptyDownload = vi.spyOn(emptyManager, 'downloadFile').mockImplementation(() => {});
    emptyManager.exportAsFasta();
    expect(global.alert).toHaveBeenCalledWith(expect.stringContaining('No genome data'));
    expect(emptyDownload).not.toHaveBeenCalled();
  });

  it('exports GFF3 and BED annotations while filtering primer feature types', () => {
    const manager = new ExportManager({
      currentSequence: { chr1: 'ATGGCTTTATGGTAA' },
      currentAnnotations: {
        chr1: [
          { type: 'CDS', start: 0, end: 14, strand: 1, qualifiers: { gene: 'geneA', locus_tag: 'L1' } },
          { type: 'primer_bind', start: 0, end: 5, strand: 1, qualifiers: { label: 'P1' } },
        ],
      },
    });
    const downloadSpy = vi.spyOn(manager, 'downloadFile').mockImplementation(() => {});

    expect(manager.getExportableFeatures('chr1')).toHaveLength(1);

    manager.exportAsGFF();
    const gffArgs = downloadSpy.mock.calls[0];
    expect(gffArgs[1]).toBe('features.gff3');
    expect(gffArgs[0]).toContain('##gff-version 3');
    expect(gffArgs[0]).toContain('geneA');
    expect(gffArgs[0]).not.toContain('primer_bind');

    manager.exportAsBED();
    const bedArgs = downloadSpy.mock.calls[1];
    expect(bedArgs[1]).toBe('features.bed');
    expect(bedArgs[0]).toContain('track name="Genome Features"');
    expect(bedArgs[0]).toContain('chr1\t');
    expect(bedArgs[0]).not.toContain('primer_bind');
  });

  it('exports GenBank format and handles missing annotation/sequence errors gracefully', () => {
    const manager = new ExportManager({
      currentSequence: { chr1: 'ATGGCTTTATGGTAA' },
      currentAnnotations: {
        chr1: [{ type: 'CDS', start: 0, end: 14, strand: 1, qualifiers: { gene: 'geneA', product: 'Test' } }],
      },
    });
    const downloadSpy = vi.spyOn(manager, 'downloadFile').mockImplementation(() => {});

    manager.exportAsGenBank();
    expect(downloadSpy).toHaveBeenCalledWith(expect.stringContaining('LOCUS'), 'genome.gbk', 'text/plain');

    const empty = new ExportManager({ currentSequence: null, currentAnnotations: null });
    empty.exportAsGFF();
    empty.exportAsBED();
    empty.exportCDSAsFasta();
    empty.exportProteinAsFasta();
    expect(global.alert).toHaveBeenCalledTimes(4);
  });
});

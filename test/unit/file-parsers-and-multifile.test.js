/**
 * File Parsers & MultiFileManager Unit Tests
 *
 * Covers MultiFileManager (VCF parsing, metadata, renaming, removal, track visibility),
 * FileManager (parseVCF, parseBED, parseBEDTrackHeader, parseGFF/GTF, parseSAM, parseBAM),
 * and BamReader IPC fallback initialization when @gmod/bam is unavailable.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MultiFileManager = require('../../src/renderer/modules/MultiFileManager.js');
const FileManager = require('../../src/renderer/modules/FileManager.js');

describe('MultiFileManager', () => {
  let manager;

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    manager = new MultiFileManager({});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses VCF records, skips headers/short lines, converts coordinates, and normalizes missing fields', () => {
    const vcf = [
      '##fileformat=VCFv4.2',
      '#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO',
      'short\tline',
      'chr1\t10\trs1\tA\tG\t99.5\tPASS\tDP=20',
      'chr1\t25\t.\tATG\tA\t.\t.\tINDEL',
      'chr2\t5\trs2\tC\tT\t42\tLowQual\t.',
      '',
    ].join('\n');

    const variants = manager.parseVcfData(vcf);
    expect(Object.keys(variants)).toEqual(['chr1', 'chr2']);
    expect(variants.chr1).toEqual([
      { chromosome: 'chr1', start: 9, end: 10, id: 'rs1', ref: 'A', alt: 'G', quality: 99.5, filter: 'PASS', info: 'DP=20' },
      { chromosome: 'chr1', start: 24, end: 27, id: null, ref: 'ATG', alt: 'A', quality: null, filter: '.', info: 'INDEL' },
    ]);
    expect(variants.chr2).toHaveLength(1);
    expect(variants.chr2[0]).toMatchObject({ start: 4, end: 5, ref: 'C', alt: 'T', quality: 42 });
  });

  it('manages VCF lifecycle, renaming, track visibility defaults, summary, and clearAll', async () => {
    const added = await manager.addVcfFile(
      '/data/sample.variants.vcf',
      '#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\nchr1\t1\t.\tA\tT\t30\tPASS\t.\n'
    );
    expect(added.metadata.variantCount).toBe(1);
    expect(manager.hasFile(added.fileId)).toBe(true);
    expect(manager.getTrackVisibility(`variants_${added.fileId}`)).toBe(true);
    manager.setTrackVisibility(`variants_${added.fileId}`, false);
    expect(manager.getTrackVisibility(`variants_${added.fileId}`)).toBe(false);

    expect(() => manager.renameFile(added.fileId, '   ')).toThrow(/cannot be empty/i);
    expect(() => manager.renameFile('missing', 'new')).toThrow(/not found/i);
    expect(manager.renameFile(added.fileId, 'Renamed').name).toBe('Renamed');

    const summary = manager.getSummary();
    expect(summary).toMatchObject({ totalFiles: 1, bamFiles: 0, vcfFiles: 1, totalVariants: 1 });

    // Simulate a BAM entry to verify removeFile resets its reader.
    const reset = vi.fn();
    manager.bamFiles.set('bam_1', {
      reader: { reset },
      metadata: { id: 'bam_1', name: 'reads', type: 'bam', loadTime: new Date(), size: 10 },
      trackId: 'reads_bam_1',
    });
    manager.fileMetadata.set('bam_1', manager.bamFiles.get('bam_1').metadata);

    await manager.clearAll();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(manager.getSummary().totalFiles).toBe(0);
    expect(manager.fileCounter).toBe(0);
  });
});

describe('FileManager parsers', () => {
  let browser;
  let manager;
  let createdTracks;

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    createdTracks = [];
    document.body.innerHTML = '<select id="chromosomeSelect"><option value="chr1">chr1</option></select>';
    browser = {
      currentChromosome: 'chr1',
      currentSequence: { chr1: 'ACGT'.repeat(50) },
      currentAnnotations: {},
      visibleTracks: new Set(),
      updateStatus: vi.fn(),
      displayGenomeView: vi.fn(),
      multiFileManager: new MultiFileManager({}),
      readsManager: {
        initializeWithSAMData: vi.fn(async () => {}),
        initializeWithBAMReader: vi.fn(async () => {}),
        getCacheStats: () => ({ totalReads: 12 }),
      },
      viewManager: { onAdditionalFileLoaded: vi.fn() },
    };
    manager = new FileManager(browser);
    manager.autoEnableTracksForFileType = vi.fn();
    manager.updateLoadedFilesList = vi.fn();
    manager.createNewAnnotationTrack = (annotations, name, type) => createdTracks.push({ annotations, name, type });
  });

  afterEach(() => {
    document.body.innerHTML = '';
    delete globalThis.BamReader;
    vi.restoreAllMocks();
  });

  it('parses VCF via MultiFileManager, populates currentVariants, and refreshes view', async () => {
    manager.currentFile = {
      path: '/data/muts.vcf',
      info: { path: '/data/muts.vcf', name: 'muts.vcf' },
      data: '#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\nchr1\t5\t.\tA\tC\t50\tPASS\t.\n',
    };
    await manager.parseVCF();
    expect(browser.currentVariants.chr1).toHaveLength(1);
    expect(manager.autoEnableTracksForFileType).toHaveBeenCalledWith('.vcf');
    expect(browser.viewManager.onAdditionalFileLoaded).toHaveBeenCalledWith('vcf', browser.currentVariants, '/data/muts.vcf');
    expect(browser.displayGenomeView).toHaveBeenCalled();
  });

  it('parses BED track headers and BED3/BED6/BED12 records into 1-based annotations', async () => {
    const header = manager.parseBEDTrackHeader('track name=CHOPCHOP description="sgRNA targets" itemRgb="On"');
    expect(header.name).toBe('CHOPCHOP');
    expect(header.itemRgb).toBe('On');

    manager.currentFile = {
      info: { name: 'regions.bed', extension: '.bed' },
      data: [
        'track name=MyBed description=Demo',
        '# comment',
        'bad\trow',
        'chr1\t10\t20',
        'chr1\t30\t60\tfeat2\t100\t-\t35\t55\t255,0,0\t2\t10,10,\t0,20,',
      ].join('\n'),
    };
    await expect(manager.parseBED({ mergeWithExisting: false })).rejects.toThrow('Invalid BED row at line 3');
    expect(createdTracks).toHaveLength(0);
    expect(browser.currentAnnotations.chr1 ?? []).toHaveLength(0);
    manager.currentFile.data = manager.currentFile.data.replace('bad\trow\n', '');
    await manager.parseBED({ mergeWithExisting: false });
    expect(createdTracks).toHaveLength(1);
    expect(createdTracks[0].name).toBe('MyBed');
    expect(createdTracks[0].type).toBe('bed');
    expect(createdTracks[0].annotations.chr1[0]).toMatchObject({ start: 11, end: 20, strand: 0 });
    expect(createdTracks[0].annotations.chr1[1]).toMatchObject({
      start: 31,
      end: 60,
      strand: -1,
      score: 100,
      qualifiers: {
        name: 'feat2',
        thickStart: 36,
        thickEnd: 55,
        itemRgb: '255,0,0',
        blockCount: 2,
        blockSizes: [10, 10],
        blockStarts: [0, 20],
      },
    });

    await manager.parseBED({ mergeWithExisting: true });
    expect(browser.currentAnnotations.chr1).toHaveLength(2);
  });

  it('parses GFF3 multi-value attributes, GTF quoted attributes, and stops at ##FASTA', async () => {
    const restoreCommittedAnnotationOverlay = vi.fn(async () => {});
    browser.chatManager = { services: { annotation: { restoreCommittedAnnotationOverlay } } };
    manager.currentFile = {
      info: { name: 'mixed.gff', extension: '.gff' },
      data: [
        '##gff-version 3',
        'chr1\tRefSeq\tCDS\t10\t40\t0.9\t-\t0\tID=cds1;Parent=tx1,tx2;Name=alpha%2Cbeta',
        'chr1\tGENCODE\texon\t50\t80\t.\t+\t.\tgene_id "G1"; gene_name "lacZ"',
        'short\tline',
        '##FASTA',
        'chr1\tIgnored\tgene\t1\t5\t.\t+\t.\tID=after_fasta',
      ].join('\n'),
    };
    await expect(manager.parseGFF({ mergeWithExisting: true })).rejects.toThrow('Invalid GFF row at line 4');
    expect(restoreCommittedAnnotationOverlay).not.toHaveBeenCalled();
    expect(browser.currentAnnotations.chr1 ?? []).toHaveLength(0);
    manager.currentFile.data = manager.currentFile.data.replace('short\tline\n', '');
    await manager.parseGFF({ mergeWithExisting: true });
    expect(restoreCommittedAnnotationOverlay).toHaveBeenCalledTimes(1);
    expect(browser.currentAnnotations.chr1).toHaveLength(2);
    expect(browser.currentAnnotations.chr1[0]).toMatchObject({
      id: 'cds1',
      name: 'alpha,beta',
      phase: 0,
      strand: -1,
      gff3AttributeValues: { Parent: ['tx1', 'tx2'] },
    });
    expect(browser.currentAnnotations.chr1[1]).toMatchObject({
      id: 'G1',
      name: 'lacZ',
      phase: null,
      strand: 1,
    });
  });

  it('initializes ReadsManager on parseSAM and clears legacy currentReads', async () => {
    browser.currentReads = { stale: [] };
    manager.currentFile = { info: { path: '/data/reads.sam' }, data: '@HD\tVN:1.6\n' };
    await manager.parseSAM();
    expect(browser.readsManager.initializeWithSAMData).toHaveBeenCalledWith('@HD\tVN:1.6\n', '/data/reads.sam');
    expect(browser.currentReads).toEqual({});
    expect(manager.autoEnableTracksForFileType).toHaveBeenCalledWith('.sam');
  });

  it('handles parseBAM success (unindexed status) and helpful dependency/index error formatting', async () => {
    globalThis.BamReader = class {
      async initialize() {
        this.fileSize = 4096;
      }
      getStats() {
        return { hasIndex: false, references: [{ name: 'chr1' }] };
      }
      reset() {}
    };
    manager.currentFile = { path: '/data/reads.bam' };
    await manager.parseBAM();
    expect(browser.readsManager.initializeWithBAMReader).toHaveBeenCalledTimes(1);
    expect(browser.visibleTracks.has('reads')).toBe(true);
    expect(browser.updateStatus).toHaveBeenCalledWith(expect.stringContaining('no index'));

    // Dependency error path
    browser.multiFileManager.addBamFile = vi.fn().mockRejectedValue(new Error('Cannot resolve @gmod/bam'));
    await expect(manager.parseBAM()).rejects.toThrow(/samtools view -h/);

    // Index error path
    browser.multiFileManager.addBamFile = vi.fn().mockRejectedValue(new Error('Missing BAI index'));
    await expect(manager.parseBAM()).rejects.toThrow(/samtools index/);
  });
});

describe('BamReader IPC backend fallback', () => {
  it('activates IPC backend when @gmod/bam cannot be required and electronAPI.bamReader is exposed', async () => {
    const bamSource = fs.readFileSync(path.resolve('src/renderer/modules/BamReader.js'), 'utf8');
    const initialize = vi.fn(async () => ({
      success: true,
      readerId: 'reader-1',
      state: {
        isInitialized: true,
        hasIndex: true,
        references: [{ name: 'chr1', length: 500 }],
        header: { text: '@HD\n' },
        totalReads: 10,
        fileSize: 2048,
        indexType: 'bai',
        indexPath: '/data/a.bam.bai',
        indexSize: 128,
      },
    }));
    const sandbox = {
      window: { electronAPI: { bamReader: { initialize, destroy: vi.fn(async () => ({ success: true })) } } },
      module: { exports: {} },
      console: { log() {}, info() {}, warn() {}, error() {} },
      require: name => {
        if (name === '@gmod/bam') throw new Error('blocked in sandboxed renderer');
        throw new Error(`unexpected require: ${name}`);
      },
      AbortController,
      setTimeout,
      clearTimeout,
    };
    sandbox.exports = sandbox.module.exports;
    vm.createContext(sandbox);
    vm.runInContext(bamSource, sandbox, { filename: 'BamReader.js' });

    const BamReader = sandbox.module.exports;
    const reader = new BamReader();
    const res = await reader.initialize('/data/a.bam');
    expect(res.success).toBe(true);
    expect(initialize).toHaveBeenCalledWith('/data/a.bam', {});
    expect(reader.isInitialized).toBe(true);
    expect(reader.hasIndex).toBe(true);
    expect(reader.references).toEqual([{ name: 'chr1', length: 500 }]);
  });
});

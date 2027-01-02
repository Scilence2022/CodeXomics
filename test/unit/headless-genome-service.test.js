// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { parseFastaText, parseGenBankText, reverseComplement } from '../../src/main/headless-genome-parser';
import { HeadlessGenomeService } from '../../src/main/headless-genome-service';
import { ToolGateway } from '../../src/main/tool-gateway';
import GenomeRegistry from '../../src/shared/genome-registry';

const SAMPLE_FASTA = `>chr1 sample chromosome one
ATGGCCATTGTAATGGGCCGCTGAAAGGGTGCCCGATAG
>chr2 plasmid
GCGCGCATATAT
`;

const SAMPLE_GENBANK = `LOCUS       NC_TEST1                  48 bp    DNA     circular BCT 01-JAN-2026
DEFINITION  Synthetic test genome.
ACCESSION   NC_TEST1
VERSION     NC_TEST1.1
FEATURES             Location/Qualifiers
     source          1..48
                     /organism="Test bacterium"
     gene            1..24
                     /gene="dnaA"
                     /locus_tag="TST_0001"
     CDS             1..24
                     /gene="dnaA"
                     /locus_tag="TST_0001"
                     /EC_number="3.6.4.12"
                     /product="chromosomal replication initiator protein DnaA"
                     /note="Essential replication initiator"
                     /translation="MAIVMGR*"
     CDS             complement(28..45)
                     /gene="recA"
                     /locus_tag="TST_0002"
                     /product="recombinase RecA"
ORIGIN
        1 atggccattg taatgggccg ctgattttat ttcccatggg cccatata
//
`;

const tempDirs = [];

async function makeTempDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-headless-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('headless genome parser', () => {
  it('parses multi-record FASTA and computes per-chromosome statistics', () => {
    const parsed = parseFastaText(SAMPLE_FASTA);
    expect(parsed.format).toBe('fasta');
    expect(parsed.chromosomes).toEqual(['chr1', 'chr2']);
    expect(parsed.totalLength).toBe(39 + 12);
    expect(parsed.chromosomeStats.chr1.length).toBe(39);
    expect(parsed.chromosomeStats.chr2.gcPercent).toBe(50);
    expect(parsed.totalFeatures).toBe(0);
  });

  it('parses GenBank records with circular topology, complement locations, and qualifiers', () => {
    const parsed = parseGenBankText(SAMPLE_GENBANK);
    expect(parsed.format).toBe('genbank');
    expect(parsed.chromosomes).toEqual(['NC_TEST1']);
    expect(parsed.topology.NC_TEST1).toBe('circular');
    expect(parsed.totalLength).toBe(48);
    expect(parsed.totalFeatures).toBe(4);
    expect(parsed.featureCounts).toEqual({ source: 1, gene: 1, CDS: 2 });

    const cdsFeatures = parsed.annotations.NC_TEST1.filter(f => f.type === 'CDS');
    expect(cdsFeatures[0]).toMatchObject({
      start: 1,
      end: 24,
      strand: 1,
      qualifiers: {
        gene: 'dnaA',
        locus_tag: 'TST_0001',
        EC_number: '3.6.4.12',
        product: 'chromosomal replication initiator protein DnaA',
      },
    });
    expect(cdsFeatures[1]).toMatchObject({
      start: 28,
      end: 45,
      strand: -1,
      qualifiers: { gene: 'recA', locus_tag: 'TST_0002' },
    });
  });

  it('rejects empty FASTA and duplicate GenBank LOCUS names', () => {
    expect(() => parseFastaText('   \n')).toThrow(/No sequence records/);
    expect(() => parseGenBankText(SAMPLE_GENBANK + '\n' + SAMPLE_GENBANK)).toThrow(/Duplicate GenBank LOCUS/);
    expect(reverseComplement('ATGGCC')).toBe('GGCCAT');
  });
});

describe('HeadlessGenomeService', () => {
  it('loads FASTA, GenBank, and gzipped files, deduplicates identical loads, and never leaks paths', async () => {
    const dir = await makeTempDir();
    const fastaPath = path.join(dir, 'sample.fa');
    const gbPath = path.join(dir, 'sample.gbk.gz');
    await fs.writeFile(fastaPath, SAMPLE_FASTA, 'utf8');
    await fs.writeFile(gbPath, zlib.gzipSync(Buffer.from(SAMPLE_GENBANK, 'utf8')));

    const service = new HeadlessGenomeService();
    const d1 = await service.loadFromFile(fastaPath);
    const d1Again = await service.loadFromFile(fastaPath);
    expect(d1Again.windowId).toBe(d1.windowId);
    expect(d1Again.loadId).toBe(d1.loadId);

    const d2 = await service.loadFromFile(gbPath);
    expect(d2.format).toBe('genbank');
    expect(d2.totalFeatures).toBe(4);
    expect(service.list()).toHaveLength(2);
    expect(JSON.stringify(service.list())).not.toContain(dir);

    // Modifying the file on disk replaces the old dataset with a fresh windowId & loadId.
    await fs.writeFile(fastaPath, '>chr1\nACGTACGT\n', 'utf8');
    const d1Updated = await service.loadFromFile(fastaPath);
    expect(d1Updated.genomeId).toBe(d1.genomeId);
    expect(d1Updated.sourceSha256).not.toBe(d1.sourceSha256);
    expect(d1Updated.windowId).not.toBe(d1.windowId);
    expect(d1Updated.loadId).not.toBe(d1.loadId);
    expect(service.has(d1.windowId)).toBe(false);
    expect(service.list()).toHaveLength(2);
  });

  it('enforces dataset count and memory budget limits and frees memory on unload', async () => {
    const dir = await makeTempDir();
    const f1 = path.join(dir, 'g1.fa');
    const f2 = path.join(dir, 'g2.fa');
    await fs.writeFile(f1, '>c1\n' + 'A'.repeat(200) + '\n', 'utf8');
    await fs.writeFile(f2, '>c2\n' + 'G'.repeat(200) + '\n', 'utf8');

    const countLimited = new HeadlessGenomeService({ maxDatasets: 1 });
    const loaded1 = await countLimited.loadFromFile(f1);
    await expect(countLimited.loadFromFile(f2)).rejects.toThrow(/limit reached/i);
    expect(countLimited.unload(loaded1.windowId)).toBe(true);
    expect(countLimited.getStats().totalBytes).toBe(0);
    await expect(countLimited.loadFromFile(f2)).resolves.toMatchObject({ genomeName: 'g2.fa' });

    const byteLimited = new HeadlessGenomeService({ maxTotalBytes: 300 });
    await byteLimited.loadFromFile(f1);
    await expect(byteLimited.loadFromFile(f2)).rejects.toThrow(/memory budget exceeded/i);
  });

  it('retains GenBank label provenance in background lookup and broad search', async () => {
    const dir = await makeTempDir();
    const file = path.join(dir, 'labels.gbk');
    await fs.writeFile(
      file,
      SAMPLE_GENBANK.replace('/gene="recA"', '/label="Demo"').replace(
        '/organism=',
        '/label="Other"\n                     /organism='
      )
    );
    const service = new HeadlessGenomeService();
    const ds = await service.loadFromFile(file);
    const find = name => service.query(ds.windowId, 'find_gene_by_name', { name, exact_match: true }).result;
    expect(find('demo')).toMatchObject({ found: true, matchedField: 'label', genes: [{ name: 'Demo', start: 28 }] });
    expect(find('Other').found).toBe(false);
    const result = service.query(ds.windowId, 'search_features', { query: 'demo' }).result;
    expect(result.results[0].annotation.qualifiers.label).toBe('Demo');
  });

  it('executes sequence, GC, feature, gene, nearby, and motif queries and blocks mutating/view tools', async () => {
    const dir = await makeTempDir();
    const gbPath = path.join(dir, 'test_org.gbk');
    await fs.writeFile(gbPath, SAMPLE_GENBANK, 'utf8');

    const service = new HeadlessGenomeService();
    const ds = await service.loadFromFile(gbPath);

    const info = service.query(ds.windowId, 'get_genome_info');
    expect(info.executedVia).toBe('HeadlessGenomeService');
    expect(info.result.headlessGenome).toBe(true);
    expect(info.result.genomeInfo.length).toBe(48);
    expect(info.result.genomeInfo.annotations.totalFeatures).toBe(4);

    const chrs = service.query(ds.windowId, 'get_chromosome_list');
    expect(chrs.result.chromosomes).toEqual([
      { name: 'NC_TEST1', length: 48, topology: 'circular', isSelected: false },
    ]);

    const seq = service.query(ds.windowId, 'get_sequence', { start: 1, end: 9, strand: 'both' });
    expect(seq.result.sequence).toBe('ATGGCCATT');
    expect(seq.result.reverseComplement).toBe('AATGGCCAT');

    const seqMinus = service.query(ds.windowId, 'get_sequence', { start: 1, end: 6, strand: '-' });
    expect(seqMinus.result.sequence).toBe('GGCCAT');

    const gc = service.query(ds.windowId, 'calc_region_gc', { start: 1, end: 10 });
    expect(gc.result.length).toBe(10);
    expect(gc.result.gcCount).toBe(5);
    expect(gc.result.gcPercent).toBe(50);

    const search = service.query(ds.windowId, 'search_features', { query: 'replication', feature_type: 'CDS' });
    expect(search.result.count).toBe(1);
    expect(search.result.results[0].annotation.qualifiers.gene).toBe('dnaA');

    const found = service.query(ds.windowId, 'find_gene_by_name', { name: 'recA', exact_match: true });
    expect(found.result.found).toBe(true);
    expect(found.result.genes[0]).toMatchObject({ name: 'recA', strand: '-', start: 28, end: 45 });

    const details = service.query(ds.windowId, 'get_gene_details', { geneName: 'TST_0001' });
    expect(details.result.found).toBe(true);
    expect(details.result.qualifiers.EC_number).toBe('3.6.4.12');

    const nearby = service.query(ds.windowId, 'get_nearby_features', { position: 30, distance: 5 });
    expect(nearby.result.features.some(f => f.gene === 'recA')).toBe(true);

    const motif = service.query(ds.windowId, 'search_sequence_motif', { motif: 'GCCC', both_strands: true });
    expect(motif.result.count).toBeGreaterThanOrEqual(2);
    expect(motif.result.matches.some(m => m.strand === '+')).toBe(true);
    expect(motif.result.matches.some(m => m.strand === '-')).toBe(true);

    // Guards
    expect(() => service.query(ds.windowId, 'find_gene_by_name', { name: 'dnaA', navigate_to_gene: true })).toThrow(
      /no live view/i
    );
    expect(() => service.query(ds.windowId, 'get_genome_info', { expected_genome: 'wrong.gbk' })).toThrow(/mismatch/i);
    expect(() => service.query(ds.windowId, 'get_current_state', { targetViewId: 'view_1' })).toThrow(/no live view/i);
    for (const tool of ['navigate_to_position', 'open_new_view', 'create_annotation_changeset', 'export_data']) {
      expect(() => service.query(ds.windowId, tool)).toThrow(/read-only/i);
    }
  });
});

describe('ToolGateway + GenomeRegistry integration with headless datasets', () => {
  it('routes execute and mixed executeOnWindows across live tabs, headless datasets, and saved summaries', async () => {
    const dir = await makeTempDir();
    const gbPath = path.join(dir, 'bg.gbk');
    await fs.writeFile(gbPath, SAMPLE_GENBANK, 'utf8');

    const headless = new HeadlessGenomeService();
    const bg = await headless.loadFromFile(gbPath);

    const mockLiveWin = {
      isDestroyed: () => false,
      isFocused: () => true,
      isVisible: () => true,
      webContents: {
        send: (_channel, payload) => {
          setImmediate(() => {
            gateway.handleResponse({
              requestId: payload.requestId,
              success: true,
              result: { chromosome: 'live_chr', start: 1, end: 4, sequence: 'ACGT', length: 4 },
            });
          });
        },
      },
    };

    const registry = new Map([['win_1', { window: mockLiveWin, genomeName: 'live.fa', loadId: 'live_load_1' }]]);
    const gateway = new ToolGateway({
      getWindowRegistry: () => registry,
      headlessGenomeService: headless,
    });

    // Direct execute on headless dataset
    const direct = await gateway.execute({
      windowId: bg.windowId,
      toolName: 'get_sequence',
      parameters: { start: 1, end: 6 },
      executionContext: { expectedGenomeLoadId: bg.loadId },
      timeoutMs: 5000,
    });
    expect(direct._meta).toEqual({ windowId: bg.windowId, genomeName: 'bg.gbk' });
    expect(direct.result.sequence).toBe('ATGGCC');

    // Stale loadId rejected
    await expect(
      gateway.execute({
        windowId: bg.windowId,
        toolName: 'get_sequence',
        parameters: { start: 1, end: 6 },
        executionContext: { expectedGenomeLoadId: 'stale_load_id' },
        timeoutMs: 5000,
      })
    ).rejects.toThrow(/changed during this turn/i);

    // Mixed fan-out: live tab + headless dataset + saved summary
    const summaryId = 'summary_01234567-1234-1234-1234-012345678901';
    const summaries = new Map([
      [
        summaryId,
        {
          windowId: summaryId,
          genomeId: 'source_' + 'c'.repeat(64),
          sourceSha256: 'd'.repeat(64),
          genomeName: 'archived.fa',
          capturedAt: '2026-12-17T00:00:00.000Z',
          info: {
            name: 'archived.fa',
            length: 10,
            chromosomes: ['c1'],
            statistics: { chromosomeStats: { c1: { length: 10, gcPercent: 50 } } },
            annotations: { hasData: false, totalFeatures: 0, featureCounts: {} },
          },
        },
      ],
    ]);

    const fanout = await gateway.executeOnWindows({
      toolName: 'get_sequence',
      parameters: { start: 1, end: 4 },
      windowIds: ['win_1', bg.windowId, summaryId],
      summaries,
      expectedLoads: new Map([
        ['win_1', 'live_load_1'],
        [bg.windowId, bg.loadId],
      ]),
      timeoutMs: 5000,
    });
    expect(fanout).toMatchObject({ success: false, executionStatus: 'partial' });
    expect(fanout.tabCount).toBe(3);
    expect(fanout.succeeded).toBe(2);
    expect(fanout.failed).toBe(1);
    expect(fanout.results.find(r => r.windowId === 'win_1').result.sequence).toBe('ACGT');
    expect(fanout.results.find(r => r.windowId === bg.windowId).result.result.sequence).toBe('ATGG');
    expect(fanout.results.find(r => r.windowId === summaryId).error).toMatch(/Saved summaries/);
  });

  it('keeps live tab bindings and headless bindings isolated in GenomeRegistry', () => {
    const source = { genomeId: 'source_' + 'e'.repeat(64), sourceSha256: 'f'.repeat(64), genomeName: 'g.fa' };
    const liveTab = { ...source, windowId: 'win_1' };
    const headless1 = { ...source, windowId: 'headless_1', headlessGenome: true };
    const headless2 = { ...source, windowId: 'headless_2', headlessGenome: true };

    const liveReg = new GenomeRegistry([liveTab]);
    const headlessReg1 = new GenomeRegistry([headless1]);
    const headlessReg2 = new GenomeRegistry([headless2]);

    // Closed live tab does NOT silently downgrade to a read-only headless dataset
    expect(headlessReg1.resolve(liveReg.bind(['win_1'])).unresolvedCount).toBe(1);
    // Unloaded headless dataset does NOT silently bind to a live tab
    expect(liveReg.resolve(headlessReg1.bind(['headless_1'])).unresolvedCount).toBe(1);
    // Reloaded headless dataset with same genomeId + sourceSha256 DOES resolve
    expect(headlessReg2.resolve(headlessReg1.bind(['headless_1']))).toEqual({
      windowIds: ['headless_2'],
      unresolvedCount: 0,
    });
  });
});

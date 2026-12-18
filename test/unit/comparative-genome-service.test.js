import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { compareGenomes, computeWeightedGcPercent } from '../../src/main/comparative-genome-service';
import { HeadlessGenomeService } from '../../src/main/headless-genome-service';
import { ToolGateway } from '../../src/main/tool-gateway';
import { getProjectGenomeEntries } from '../../src/main/workspace-projects';

const GENBANK_A = `LOCUS       STRAIN_A                  40 bp    DNA     circular BCT 01-JAN-2026
FEATURES             Location/Qualifiers
     CDS             1..21
                     /gene="dnaA"
                     /locus_tag="A_0001"
                     /product="replication initiator DnaA"
     CDS             25..39
                     /gene="lacZ"
                     /locus_tag="A_0002"
                     /product="beta-galactosidase"
ORIGIN
        1 atggccattg taatgggccg ctgagggccc aaatttggcc
//
`;

const GENBANK_B = `LOCUS       STRAIN_B                  24 bp    DNA     circular BCT 01-JAN-2026
FEATURES             Location/Qualifiers
     CDS             1..18
                     /gene="dnaA"
                     /locus_tag="B_0001"
                     /product="replication initiator DnaA"
ORIGIN
        1 atggccattg taatgggccg ctga
//
`;

const tempDirs = [];

async function makeTempDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-compare-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('comparative-genome-service', () => {
  it('computes length-weighted GC% across multiple chromosomes', () => {
    const gc = computeWeightedGcPercent({
      statistics: {
        chromosomeStats: {
          chr1: { length: 1000, gcPercent: 60 },
          plasmid: { length: 100, gcPercent: 40 },
        },
      },
    });
    // (1000*60 + 100*40) / 1100 = 58.1818...
    expect(gc).toBe(58.18);
  });

  it('compares headless genomes and a saved summary with overview metrics, gene presence/absence matrix, and motif counts', async () => {
    const dir = await makeTempDir();
    const pathA = path.join(dir, 'strainA.gbk');
    const pathB = path.join(dir, 'strainB.gbk');
    await fs.writeFile(pathA, GENBANK_A, 'utf8');
    await fs.writeFile(pathB, GENBANK_B, 'utf8');

    const headless = new HeadlessGenomeService();
    const dsA = await headless.loadFromFile(pathA);
    const dsB = await headless.loadFromFile(pathB);

    const summaryId = 'summary_01234567-1234-1234-1234-012345678901';
    const summaries = new Map([
      [
        summaryId,
        {
          windowId: summaryId,
          genomeId: 'source_' + 'a'.repeat(64),
          sourceSha256: 'b'.repeat(64),
          genomeName: 'archived.fa',
          capturedAt: '2026-12-17T00:00:00.000Z',
          info: {
            name: 'archived.fa',
            length: 100,
            chromosomes: ['c1'],
            statistics: { chromosomeStats: { c1: { length: 100, gcPercent: 50 } } },
            annotations: { hasData: true, totalFeatures: 3, featureCounts: { CDS: 3 } },
          },
        },
      ],
    ]);

    const gateway = new ToolGateway({
      getWindowRegistry: () => new Map(),
      headlessGenomeService: headless,
    });

    const report = await compareGenomes({
      toolGateway: gateway,
      windowIds: [dsA.windowId, dsB.windowId, summaryId],
      genes: ['dnaA', 'lacZ', 'nonexistentGene'],
      motifs: ['GGCC'],
      summaries,
      expectedLoads: new Map([
        [dsA.windowId, dsA.loadId],
        [dsB.windowId, dsB.loadId],
      ]),
    });

    expect(report.success).toBe(true);
    expect(report.summary.comparedCount).toBe(3);
    expect(report.summary.failedCount).toBe(0);
    expect(report.summary.sourceBreakdown).toEqual({ liveTabs: 0, headless: 2, savedSummaries: 1 });
    expect(report.summary.length).toEqual({ min: 24, max: 100, mean: 54.67 });
    expect(report.summary.cdsCount).toEqual({ min: 1, max: 3, mean: 2 });

    // Gene matrix: dnaA is core across evaluated genomes; lacZ is accessory; saved summary is unsupported
    const dnaA = report.geneMatrix.find(g => g.gene === 'dnaA');
    expect(dnaA.presentCount).toBe(2);
    expect(dnaA.absentCount).toBe(0);
    expect(dnaA.unsupportedCount).toBe(1);
    expect(dnaA.core).toBe(true);
    expect(dnaA.byGenome[dsA.windowId]).toMatchObject({ status: 'present', locus_tag: 'A_0001' });
    expect(dnaA.byGenome[summaryId]).toMatchObject({ status: 'unsupported' });

    const lacZ = report.geneMatrix.find(g => g.gene === 'lacZ');
    expect(lacZ.presentCount).toBe(1);
    expect(lacZ.absentCount).toBe(1);
    expect(lacZ.core).toBe(false);
    expect(lacZ.byGenome[dsA.windowId].status).toBe('present');
    expect(lacZ.byGenome[dsB.windowId].status).toBe('absent');

    const missing = report.geneMatrix.find(g => g.gene === 'nonexistentGene');
    expect(missing.presentCount).toBe(0);
    expect(missing.absentCount).toBe(2);
    expect(missing.core).toBe(false);

    // Motif matrix
    expect(report.motifMatrix).toHaveLength(1);
    expect(report.motifMatrix[0].byGenome[dsA.windowId].count).toBeGreaterThanOrEqual(2);
    expect(report.motifMatrix[0].byGenome[dsB.windowId].count).toBeGreaterThanOrEqual(1);
    expect(report.motifMatrix[0].byGenome[summaryId].status).toBe('unsupported');
  });

  it('rejects oversized gene/motif lists and resolves project genome entries safely without path traversal', async () => {
    const gateway = new ToolGateway({ getWindowRegistry: () => new Map() });
    await expect(
      compareGenomes({
        toolGateway: gateway,
        windowIds: ['win_1'],
        genes: Array.from({ length: 26 }, (_, i) => `g${i}`),
      })
    ).rejects.toThrow(/at most 25/i);

    const dir = await makeTempDir();
    const dataRoot = path.join(dir, 'data');
    await fs.mkdir(dataRoot);
    await fs.writeFile(
      path.join(dir, 'projects.json'),
      JSON.stringify({
        projects: {
          p1: {
            name: 'Comparative Study',
            dataFolderPath: dataRoot,
            files: [
              { path: 'ok.gbk' },
              { path: '../escape.fa' },
              { path: 'notes.txt' },
            ],
          },
        },
      })
    );
    const project = await getProjectGenomeEntries(dir, 'p1');
    expect(project.name).toBe('Comparative Study');
    expect(project.entries).toHaveLength(1);
    expect(project.entries[0].filePath).toBe(path.join(dataRoot, 'ok.gbk'));
  });
});

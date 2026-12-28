import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const PrimerDesigner = require('../../src/renderer/modules/PrimerDesigner.js');
const PrimerManager = require('../../src/renderer/modules/PrimerManager.js');
const browserGlobals = { PrimerDesigner };
const serviceSource = readFileSync('src/renderer/modules/chat/services/PrimerService.js', 'utf8');
runInNewContext(serviceSource, { window: browserGlobals, document });
const { PrimerService } = browserGlobals;

function setup(strand = '+') {
  const chromosome = 'chr-test';
  const geneStart = 401;
  const codingSequence = Array.from(createHash('sha512').update('primer service test template').digest(), byte =>
    [6, 4, 2, 0].map(shift => 'ACGT'[(byte >> shift) & 3]).join('')
  ).join('');
  const geneEnd = geneStart + codingSequence.length - 1;
  const genomicSequence = strand === '-' ? PrimerDesigner.reverseComplement(codingSequence) : codingSequence;
  const app = {
    currentChromosome: chromosome,
    currentSequence: { [chromosome]: 'A'.repeat(geneStart - 1) + genomicSequence + 'A'.repeat(100) },
    visibleTracks: new Set(),
  };
  const persistence = { get: vi.fn(), set: vi.fn() };
  app.primerManager = new PrimerManager(app, persistence);
  const chat = {
    MicrobeFns: {
      getCodingSequence: vi.fn(() => ({ chromosome, start: geneStart, end: geneEnd, strand, codingSequence })),
    },
    getSequence: vi.fn(async ({ chromosome, start, end }) => ({
      chromosome,
      start,
      end,
      sequence: app.currentSequence[chromosome].slice(start - 1, end),
    })),
  };
  return { chromosome, geneStart, geneEnd, app, persistence, service: new PrimerService(app, chat) };
}

describe('ChatBox primer design and saving', () => {
  it.each(['+', '-'])(
    'saves both gene-designed primers on their genomic strands for a %s strand gene',
    async strand => {
      const { chromosome, geneStart, geneEnd, app, persistence, service } = setup(strand);
      const pair = await service.designPrimers({ geneName: 'example' });

      expect(pair.target).toMatchObject({ chromosome, geneStart, geneEnd, geneStrand: strand });
      expect(pair.forward.strand).toBe(strand);
      expect(pair.reverse.strand).toBe(strand === '+' ? '-' : '+');
      for (const [name, primer] of Object.entries({ forward: pair.forward, reverse: pair.reverse })) {
        expect(primer.genomicStart).toBeGreaterThanOrEqual(geneStart);
        expect(primer.genomicEnd).toBeLessThanOrEqual(geneEnd);
        const saved = await service.savePrimer({
          chromosome: pair.target.chromosome,
          name,
          start: primer.genomicStart,
          end: primer.genomicEnd,
          strand: primer.strand,
          sequence: primer.sequence,
        });
        expect(saved.primer.pinnedSites).toEqual([
          expect.objectContaining({ strand: primer.strand, bindingSequence: primer.sequence, mismatches: [] }),
        ]);
      }
      expect(app.visibleTracks.has('primers')).toBe(true);
      expect(persistence.set).toHaveBeenLastCalledWith(
        'primers.data',
        expect.arrayContaining([
          expect.objectContaining({ name: 'forward' }),
          expect.objectContaining({ name: 'reverse' }),
        ])
      );
    }
  );

  it('preserves genomic offsets across ambiguous bases in a coordinate-based design', async () => {
    const { chromosome, geneStart, geneEnd, app, service } = setup();
    const original = app.currentSequence[chromosome];
    const ambiguousOffset = geneStart + 120;
    const template = original.slice(0, ambiguousOffset) + 'NNNNN' + original.slice(ambiguousOffset + 5);
    app.currentSequence[chromosome] = template;
    const pair = await service.designPrimers({ chromosome, start: geneStart, end: geneEnd });

    expect(pair.target.chromosome).toBe(chromosome);
    expect(pair.reverse.genomicStart).toBeGreaterThan(ambiguousOffset + 5);
    const reverseSite = template.slice(pair.reverse.genomicStart - 1, pair.reverse.genomicEnd);
    expect(PrimerDesigner.reverseComplement(reverseSite)).toBe(pair.reverse.sequence);
  });

  it('reports a coordinate error before saving a template offset of zero', async () => {
    const { chromosome, persistence, service } = setup();
    await expect(service.savePrimer({ chromosome, name: 'forward', start: 0, end: 21 })).rejects.toMatchObject({
      message: expect.stringContaining('use genomicStart and genomicEnd'),
      sideEffectsOccurred: false,
    });
    expect(persistence.set).not.toHaveBeenCalled();
  });

  it('preserves strand-aware genomic coordinates and upstream coverage when designing primers via filePath', async () => {
    const { chromosome, geneStart, geneEnd, app } = setup('-');
    const fullSeq = app.currentSequence[chromosome];
    // Replace flanking regions with deterministic non-homopolymer sequence so primers can bind upstream
    const flankSeed = Array.from(createHash('sha512').update('primer filePath upstream flank').digest(), byte =>
      [6, 4, 2, 0].map(shift => 'ACGT'[(byte >> shift) & 3]).join('')
    ).join('');
    const chrSeq = flankSeed.slice(0, geneStart - 1) + fullSeq.slice(geneStart - 1, geneEnd) + flankSeed;
    const CloningArtifactStore = require('../../src/renderer/modules/cloning/CloningArtifactStore.js');
    const store = new CloningArtifactStore();
    const resolveSpy = vi.fn(async (ref, _app, opts) => {
      expect(opts).toEqual({ toolName: 'design_primers' });
      const virtualApp = {
        currentChromosome: chromosome,
        currentSequence: { [chromosome]: chrSeq },
        currentAnnotations: {
          [chromosome]: [{ type: 'CDS', name: 'lysC', start: geneStart, end: geneEnd, strand: -1, qualifiers: { gene: 'lysC' } }],
        },
      };
      return {
        ...store._resolveGeneFeature(virtualApp, ref.geneName, chromosome, {
          upstreamBp: ref.upstreamBp || 0,
          downstreamBp: ref.downstreamBp || 0,
        }),
        sourceFilePath: ref.filePath,
      };
    });
    const chat = {
      services: { cloning: { store: { resolveSequenceRefAsync: resolveSpy } } },
    };
    const service = new PrimerService({}, chat);

    const pair = await service.designPrimers({
      filePath: '/tmp/ECOLI.gbk',
      geneName: 'lysC',
      upstreamBp: 50,
    });

    expect(pair.error).toBeUndefined();
    expect(pair.target).toMatchObject({
      source: 'file_gene',
      chromosome,
      geneStart,
      geneEnd,
      geneStrand: '-',
      coversRequestedUpstream: true,
      coversGene: true,
    });
    expect(pair.target.upstreamIncludedBp).toBeGreaterThanOrEqual(50);
    expect(pair.forward.strand).toBe('-');
    expect(pair.reverse.strand).toBe('+');
    const fwdSlice = chrSeq.slice(pair.forward.genomicStart - 1, pair.forward.genomicEnd);
    const revSlice = chrSeq.slice(pair.reverse.genomicStart - 1, pair.reverse.genomicEnd);
    expect(PrimerDesigner.reverseComplement(fwdSlice)).toBe(pair.forward.sequence);
    expect(revSlice).toBe(pair.reverse.sequence);
  });

  it.each(['+', '-'])(
    'designs an internal amplicon when maxProductSize is smaller than a long %s strand gene',
    async strand => {
      const chromosome = 'chr-long';
      const geneStart = 401;
      // 3072bp deterministic template (comparable to E. coli lacZ)
      const codingSequence = Array.from({ length: 12 }, (_, idx) =>
        Array.from(createHash('sha512').update(`long-gene-chunk-${idx}`).digest(), byte =>
          [6, 4, 2, 0].map(shift => 'ACGT'[(byte >> shift) & 3]).join('')
        ).join('')
      ).join('');
      const geneEnd = geneStart + codingSequence.length - 1;
      const genomicSequence = strand === '-' ? PrimerDesigner.reverseComplement(codingSequence) : codingSequence;
      const app = {
        currentChromosome: chromosome,
        currentSequence: { [chromosome]: 'A'.repeat(geneStart - 1) + genomicSequence + 'A'.repeat(200) },
        visibleTracks: new Set(),
      };
      const chat = {
        MicrobeFns: {
          getCodingSequence: vi.fn(() => ({ chromosome, start: geneStart, end: geneEnd, strand, codingSequence })),
        },
        getSequence: vi.fn(async ({ chromosome: chr, start, end }) => ({
          chromosome: chr,
          start,
          end,
          sequence: app.currentSequence[chr].slice(start - 1, end),
        })),
      };
      const service = new PrimerService(app, chat);

      const pair = await service.designPrimers({
        geneName: 'lacZ',
        targetTm: 60,
        tmTolerance: 2,
        minPrimerLength: 18,
        maxPrimerLength: 25,
        minProductSize: 100,
        maxProductSize: 500,
      });

      expect(pair.error).toBeUndefined();
      expect(pair.productSize).toBeGreaterThanOrEqual(100);
      expect(pair.productSize).toBeLessThanOrEqual(500);
      expect(pair.forward.genomicStart).toBeGreaterThanOrEqual(geneStart);
      expect(pair.forward.genomicEnd).toBeLessThanOrEqual(geneEnd);
      expect(pair.reverse.genomicStart).toBeGreaterThanOrEqual(geneStart);
      expect(pair.reverse.genomicEnd).toBeLessThanOrEqual(geneEnd);

      const forwardSlice = app.currentSequence[chromosome].slice(
        pair.forward.genomicStart - 1,
        pair.forward.genomicEnd
      );
      const reverseSlice = app.currentSequence[chromosome].slice(
        pair.reverse.genomicStart - 1,
        pair.reverse.genomicEnd
      );
      expect(strand === '+' ? forwardSlice : PrimerDesigner.reverseComplement(forwardSlice)).toBe(
        pair.forward.sequence
      );
      expect(strand === '+' ? PrimerDesigner.reverseComplement(reverseSlice) : reverseSlice).toBe(
        pair.reverse.sequence
      );
    }
  );

  it('throws an actionable error when maxProductSize conflicts with a required flanking amplicon span', async () => {
    const chromosome = 'chr-long';
    const geneStart = 401;
    const codingSequence = Array.from({ length: 12 }, (_, idx) =>
      Array.from(createHash('sha512').update(`long-gene-flank-${idx}`).digest(), byte =>
        [6, 4, 2, 0].map(shift => 'ACGT'[(byte >> shift) & 3]).join('')
      ).join('')
    ).join('');
    const geneEnd = geneStart + codingSequence.length - 1;
    const app = {
      currentChromosome: chromosome,
      currentSequence: { [chromosome]: 'A'.repeat(geneStart - 1) + codingSequence + 'A'.repeat(200) },
      visibleTracks: new Set(),
    };
    const chat = {
      MicrobeFns: {
        getCodingSequence: vi.fn(() => ({ chromosome, start: geneStart, end: geneEnd, strand: '+', codingSequence })),
      },
      getSequence: vi.fn(async ({ chromosome: chr, start, end }) => ({
        chromosome: chr,
        start,
        end,
        sequence: app.currentSequence[chr].slice(start - 1, end),
      })),
    };
    const service = new PrimerService(app, chat);

    await expect(
      service.designPrimers({
        geneName: 'lacZ',
        upstreamBp: 50,
        downstreamBp: 50,
        minProductSize: 100,
        maxProductSize: 500,
      })
    ).rejects.toThrow(/maxProductSize \(500bp\) is smaller than the required amplicon span/);
  });

  it('annotates designed primers with duplicate-name conflicts and existing library matches', async () => {
    const { app, service } = setup('+');
    await app.primerManager.addPrimer({ name: 'example_F', sequence: 'AAAAAAAAAAAAAAAAAAAA' });

    const pair = await service.designPrimers({ geneName: 'example' });
    expect(pair.primerNameCheck.hasConflicts).toBe(true);
    expect(pair.forward.suggestedName).toBe('example_F_2');
    expect(pair.forward.nameConflict).toMatchObject({
      requestedName: 'example_F',
      suggestedName: 'example_F_2',
      conflictingPrimer: expect.objectContaining({ name: 'example_F' }),
    });
    expect(pair.reverse.suggestedName).toBe('example_R');
  });

  it('auto-disambiguates conflicting names on save_primer by default and supports strict onNameConflict="error"', async () => {
    const { chromosome, app, service } = setup('+');
    const pair = await service.designPrimers({ geneName: 'example' });
    const existing = await app.primerManager.addPrimer({
      name: 'lysC_RBS_F',
      sequence: 'AAAAAAAAAAAAAAAAAAAA',
    });

    // Strict mode still throws PRIMER_NAME_CONFLICT with suggestedName
    await expect(
      service.savePrimer({
        chromosome,
        name: 'lysC_RBS_F',
        start: pair.forward.genomicStart,
        end: pair.forward.genomicEnd,
        strand: pair.forward.strand,
        sequence: pair.forward.sequence,
        onNameConflict: 'error',
      })
    ).rejects.toMatchObject({
      errorCode: 'PRIMER_NAME_CONFLICT',
      sideEffectsOccurred: false,
      suggestedName: 'lysC_RBS_F_2',
    });

    // Default mode auto-disambiguates and preserves the existing record untouched
    const saved = await service.savePrimer({
      chromosome,
      name: 'lysC_RBS_F',
      start: pair.forward.genomicStart,
      end: pair.forward.genomicEnd,
      strand: pair.forward.strand,
      sequence: pair.forward.sequence,
    });
    expect(saved).toMatchObject({
      success: true,
      requestedName: 'lysC_RBS_F',
      savedName: 'lysC_RBS_F_2',
      renamedFrom: 'lysC_RBS_F',
      nameConflictDetected: true,
      reusedExisting: false,
    });
    expect(app.primerManager.getPrimer(existing.id).sequence).toBe('AAAAAAAAAAAAAAAAAAAA');

    // Saving the exact same sequence again under another conflicting name reuses the existing match accurately
    const reused = await service.savePrimer({
      chromosome,
      name: 'lysC_RBS_F',
      start: pair.forward.genomicStart,
      end: pair.forward.genomicEnd,
      strand: pair.forward.strand,
      sequence: pair.forward.sequence,
    });
    expect(reused).toMatchObject({
      success: true,
      savedName: 'lysC_RBS_F_2',
      reusedExisting: true,
      nameConflictDetected: true,
    });
    expect(reused.message).toContain('reused existing primer "lysC_RBS_F_2"');
  });
});

describe('ChatBox primer listing', () => {
  it('lists the same saved primers as the library, grouping sites by primer ID', async () => {
    const { app, chromosome, service } = setup();
    const manager = app.primerManager;
    const pinned = { chromosome, start: 10, end: 29, strand: '+' };
    const placed = await manager.addPrimer({ name: 'Example', sequence: 'A'.repeat(20), pinnedSites: [pinned] });
    const unplaced = await manager.addPrimer({ name: 'Example', sequence: 'C'.repeat(20) }, { mergeDuplicates: false });
    const predictedOnly = await manager.addPrimer({ name: 'Predicted only', sequence: 'G'.repeat(20) });
    const cachedSites = new Map([
      [
        placed.id,
        [
          { id: 'same-as-pinned', ...pinned },
          { id: 'another-site', ...pinned, start: 50, end: 69 },
        ],
      ],
      [predictedOnly.id, [{ id: 'prediction', ...pinned, start: 70, end: 89 }]],
    ]);
    const getCachedSites = id => cachedSites.get(id) || [];
    manager.setBindingService({ getCachedSites, predictForViewport: primer => getCachedSites(primer.id) });

    // The old unscoped listing called this with null and only saw the pinned site.
    expect(manager.getRenderableBindingSites(null)).toHaveLength(1);
    const result = await service.listPrimers();

    expect(result).toMatchObject({ success: true, chromosome, count: 3 });
    expect(result.primers.map(primer => primer.id)).toEqual(manager.listPrimers().map(primer => primer.id));
    expect(result.primers[0]).toMatchObject({
      id: placed.id,
      bindingSiteCount: 2,
      predictionsCached: true,
      bindingSites: [
        { chromosome, start: 10, end: 29, origin: 'pinned' },
        { chromosome, start: 50, end: 69, origin: 'predicted' },
      ],
    });
    expect(result.primers[1]).toMatchObject({
      id: unplaced.id,
      bindingSiteCount: 0,
      bindingSites: [],
      predictionsCached: true,
    });
    expect(result.primers[2]).toMatchObject({
      id: predictedOnly.id,
      bindingSiteCount: 1,
      bindingSites: [{ start: 70, end: 89, origin: 'predicted' }],
    });
  });

  it('scopes sites to the selected chromosome and filters primers by interval overlap', async () => {
    const { app, chromosome, service } = setup();
    const pinnedSites = [
      { chromosome, start: 10, end: 29, strand: '+' },
      { chromosome, start: 40, end: 59, strand: '+' },
      { chromosome: 'other', start: 1, end: 20, strand: '-' },
    ];
    const placed = await app.primerManager.addPrimer({ name: 'Placed', sequence: 'A'.repeat(20), pinnedSites });
    await app.primerManager.addPrimer({ name: 'Unplaced', sequence: 'C'.repeat(20) });
    app.primerManager.setBindingService({ getCachedSites: () => null, predictForViewport: () => [] });

    const scoped = await service.listPrimers({ chromosome: 'other' });
    expect(scoped.count).toBe(2);
    expect(scoped.primers[0]).toMatchObject({
      bindingSiteCount: 1,
      bindingSites: [{ chromosome: 'other' }],
      predictionsCached: false,
    });

    const regional = await service.listPrimerAnnotations({ start: 29, end: 35 });
    expect(regional).toMatchObject({
      chromosome,
      count: 1,
      primers: [{ id: placed.id, bindingSiteCount: 1, bindingSites: [{ start: 10, end: 29 }] }],
    });
  });
});

describe('ChatBox primer binding site search', () => {
  function setupStrictBindingSearch() {
    const { chromosome, geneStart, geneEnd, app } = setup();
    const chromosomeLength = app.currentSequence[chromosome].length;
    const chat = {
      app,
      getCurrentState: vi.fn(() => ({
        currentChromosome: chromosome,
        viewingRegion: { start: 1, end: chromosomeLength },
      })),
      getSequence: vi.fn(async ({ chromosome: chr, start, end }) => {
        const sequence = app.currentSequence[chr].slice(start - 1, end);
        if (typeof sequence !== 'string' || sequence.length !== end - start + 1) {
          throw new Error('Sequence retrieval did not cover the requested range');
        }
        return { chromosome: chr, start, end, sequence, length: sequence.length };
      }),
    };
    return { chromosome, chromosomeLength, geneStart, geneEnd, app, chat, service: new PrimerService(app, chat) };
  }

  it('clamps auto-padded viewport coordinates to chromosome length on small sequences', async () => {
    const { chromosome, chromosomeLength, geneStart, app, chat, service } = setupStrictBindingSearch();
    const primerSeq = app.currentSequence[chromosome].slice(geneStart - 1, geneStart - 1 + 20);

    const result = await service.findPrimerBindingSites({
      sequence: primerSeq,
      maxMismatches: 0,
    });

    expect(chat.getSequence).toHaveBeenCalledWith({
      chromosome,
      start: 1,
      end: chromosomeLength,
    });
    expect(result.sites.length).toBeGreaterThanOrEqual(1);
    expect(result.sites[0]).toMatchObject({
      chromosome,
      start: geneStart,
      end: geneStart + 19,
      strand: '+',
    });
  });

  it('defaults end to full chromosome length and clamps explicit end when chromosome is provided', async () => {
    const { chromosome, chromosomeLength, geneStart, app, chat, service } = setupStrictBindingSearch();
    const primerSeq = app.currentSequence[chromosome].slice(geneStart - 1, geneStart - 1 + 20);

    await service.findPrimerBindingSites({ sequence: primerSeq, chromosome, maxMismatches: 0 });
    expect(chat.getSequence).toHaveBeenLastCalledWith({
      chromosome,
      start: 1,
      end: chromosomeLength,
    });

    await service.findPrimerBindingSites({
      sequence: primerSeq,
      chromosome,
      start: 1,
      end: chromosomeLength + 5000,
      maxMismatches: 0,
    });
    expect(chat.getSequence).toHaveBeenLastCalledWith({
      chromosome,
      start: 1,
      end: chromosomeLength,
    });
  });

  it('scans a GenBank filePath, constructId, or cached parsed chromosome when no genome tab is loaded', async () => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const CloningArtifactStore = require(path.join(process.cwd(), 'src/renderer/modules/cloning/CloningArtifactStore.js'));
    const store = new CloningArtifactStore();

    const primerSeq = 'AAGTGGTGGAGCACTTCTGG';
    const seq = `${'GCTAGCTAGC'.repeat(5)}${primerSeq}${'TTGACCTGAC'.repeat(5)}`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-primer-bind-'));
    const gbkPath = path.join(tmpDir, 'ECOLI_MINI.gbk');
    const gbk = [
      `LOCUS       U00096                   ${seq.length} bp    DNA     circular BCT 01-JAN-2026`,
      'FEATURES             Location/Qualifiers',
      'ORIGIN',
      `        1 ${seq.toLowerCase()}`,
      '//',
      '',
    ].join('\n');
    fs.writeFileSync(gbkPath, gbk, 'utf8');

    try {
      const emptyApp = {
        currentChromosome: null,
        currentSequence: {},
        cloningArtifactStore: store,
      };
      const emptyChat = {
        app: emptyApp,
        services: { cloning: { store } },
        getCurrentState: vi.fn(() => ({ currentChromosome: null })),
        getSequence: vi.fn(async () => {
          throw new Error('No chromosome loaded');
        }),
      };
      const service = new PrimerService(emptyApp, emptyChat);

      // 1. Explicit filePath on an empty tab
      const byFile = await service.findPrimerBindingSites({
        sequence: primerSeq,
        filePath: gbkPath,
        maxMismatches: 0,
      });
      expect(byFile.sites).toHaveLength(1);
      expect(byFile.sites[0]).toMatchObject({
        chromosome: 'U00096',
        start: 51,
        end: 70,
        strand: '+',
      });

      // 2. Follow-up chromosome call without filePath hits the already-cached parsed file
      const byCachedChr = await service.findPrimerBindingSites({
        sequence: primerSeq,
        chromosome: 'U00096',
        maxMismatches: 0,
      });
      expect(byCachedChr.sites).toHaveLength(1);
      expect(byCachedChr.sites[0]).toMatchObject({
        chromosome: 'U00096',
        start: 51,
        end: 70,
        strand: '+',
      });

      // 3. Persistent constructId on an empty tab
      const saved = store.save({
        name: 'lysC_amplicon',
        sequence: seq,
        topology: 'linear',
        operation: 'pcr',
      });
      const byConstruct = await service.findPrimerBindingSites({
        sequence: primerSeq,
        constructId: saved.constructId,
        maxMismatches: 0,
      });
      expect(byConstruct.sites).toHaveLength(1);
      expect(byConstruct.sites[0]).toMatchObject({
        chromosome: 'lysC_amplicon',
        start: 51,
        end: 70,
        strand: '+',
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

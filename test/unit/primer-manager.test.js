import { describe, it, expect, vi } from 'vitest';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const PrimerManager = require(path.join(process.cwd(), 'src/renderer/modules/PrimerManager.js'));

describe('PrimerManager', () => {
  function createGenomeBrowser() {
    return {
      currentChromosome: 'chr1',
      currentSequence: {
        chr1: 'AAATGCGCTATCGGG',
      },
      currentAnnotations: {
        chr1: [],
      },
      fileManager: {
        currentFile: { path: '/tmp/example.gbk' },
      },
      visibleTracks: new Set(),
      getQualifierValue: (qualifiers, key) => qualifiers?.[key] || '',
      displayGenomeView: vi.fn(),
      sequenceUtils: {
        displayEnhancedSequence: vi.fn(),
      },
    };
  }

  function createSidecar() {
    const store = {};
    return {
      store,
      get: vi.fn(async (filePath, key) => store[key] || []),
      set: vi.fn(async (filePath, key, value) => {
        store[key] = value;
      }),
    };
  }

  it.each(['CCCC', 'GGGG'])('rejects a conflicting name for %s without modifying stored records', async sequence => {
    const sidecar = createSidecar();
    const manager = new PrimerManager(createGenomeBrowser(), null, sidecar);
    await manager.loadPrimers();
    // A prior sequence match must not hide a later name conflict.
    await manager.addPrimer({ name: 'Other', sequence: 'CCCC' });
    await manager.addPrimer({ name: 'Saved', sequence: 'AAAA' });
    const before = structuredClone(manager.listPrimers());
    const persisted = structuredClone(sidecar.store);
    sidecar.set.mockClear();

    await expect(
      manager.addPrimer({
        name: ' saved ',
        sequence,
        tags: ['new'],
        bindingSites: [{ chromosome: 'chr1', start: 1, end: 4, strand: '+' }],
      })
    ).rejects.toMatchObject({
      message: expect.stringMatching(/different sequence/),
      errorCode: 'PRIMER_NAME_CONFLICT',
      sideEffectsOccurred: false,
    });
    expect(manager.listPrimers()).toEqual(before);
    expect(sidecar.set).not.toHaveBeenCalled();
    expect(sidecar.store).toEqual(persisted);
  });

  it('keeps duplicate saves idempotent and preserves distinct sequences during migration', async () => {
    const manager = new PrimerManager(createGenomeBrowser(), null, createSidecar());
    await manager.loadPrimers();
    const saved = await manager.addPrimer({ name: 'Saved', sequence: 'AAAA' });
    const again = await manager.addPrimer({ name: 'saved', sequence: 'aaaa' });
    expect(again.id).toBe(saved.id);
    expect(manager.listPrimers()).toHaveLength(1);
    expect(manager.findDuplicatePrimerId({ name: 'Saved', sequence: 'CCCC' })).toBeNull();
  });

  it('stores primer oligos and binding sites in sidecar data', async () => {
    const genomeBrowser = createGenomeBrowser();
    const sidecar = createSidecar();
    const manager = new PrimerManager(genomeBrowser, null, sidecar);
    await manager.loadPrimers();

    const primer = await manager.addPrimer({
      name: 'F-test',
      sequence: 'ATGCGCTATC',
      bindingSites: [{ chromosome: 'chr1', start: 3, end: 12, strand: '+' }],
    });

    expect(primer.sequence).toBe('ATGCGCTATC');
    expect(primer.pinnedSites[0].bindingSequence).toBe('ATGCGCTATC');
    expect(sidecar.set).toHaveBeenCalledWith('/tmp/example.gbk', 'primers', expect.any(Array));
    expect(sidecar.store.primers[0].pinnedSites[0].chromosome).toBe('chr1');
  });

  it("persists color and 5' phosphorylation through add and update", async () => {
    const genomeBrowser = createGenomeBrowser();
    const sidecar = createSidecar();
    const manager = new PrimerManager(genomeBrowser, null, sidecar);
    await manager.loadPrimers();

    const primer = await manager.addPrimer({
      name: 'P1',
      sequence: 'ATGCGCTATC',
      color: '#123456',
      fivePrimePhosphate: true,
    });
    expect(primer.color).toBe('#123456');
    expect(primer.fivePrimePhosphate).toBe(true);
    expect(manager.listPrimers()[0].fivePrimePhosphate).toBe(true);

    await manager.updatePrimer(primer.id, { fivePrimePhosphate: false, color: '#abcdef' });
    const updated = manager.getPrimer(primer.id);
    expect(updated.fivePrimePhosphate).toBe(false);
    expect(updated.color).toBe('#abcdef');
  });

  it('orients reverse binding sequences for comparison to primer sequence', async () => {
    const genomeBrowser = createGenomeBrowser();
    const sidecar = createSidecar();
    const manager = new PrimerManager(genomeBrowser, null, sidecar);
    await manager.loadPrimers();

    const primer = await manager.addPrimer({
      name: 'R-test',
      sequence: 'GATAGCGCAT',
      bindingSites: [{ chromosome: 'chr1', start: 3, end: 12, strand: '-' }],
    });

    expect(primer.pinnedSites[0].bindingSequence).toBe('GATAGCGCAT');
    expect(primer.pinnedSites[0].mismatches).toEqual([]);
  });

  it('recomputes pinned site mismatches after editing primer sequence or loading stale mismatches', async () => {
    const genomeBrowser = createGenomeBrowser();
    const sidecar = createSidecar();
    const manager = new PrimerManager(genomeBrowser, null, sidecar);
    await manager.loadPrimers();

    const primer = await manager.addPrimer({
      name: 'bla_Rev',
      sequence: 'ATGCGCTATC',
      bindingSites: [{ chromosome: 'chr1', start: 3, end: 12, strand: '+', mismatches: [] }],
    });
    expect(primer.pinnedSites[0].mismatches).toEqual([]);

    // Edit primer sequence to introduce 2 mismatches at indices 1 and 5
    await manager.updatePrimer(primer.id, { sequence: 'AGGCGTTATC' });
    expect(primer.pinnedSites[0].mismatches.map(m => m.primerIndex)).toEqual([1, 5]);

    const sites = manager.getRenderableBindingSites('chr1');
    expect(sites).toHaveLength(1);
    expect(sites[0].mismatches.map(m => m.primerIndex)).toEqual([1, 5]);

    // Stale persisted mismatches: [] on a mismatched pinned site are also recomputed on render/load
    primer.pinnedSites[0].mismatches = [];
    const refreshed = manager.getRenderableBindingSites('chr1');
    expect(refreshed[0].mismatches.map(m => m.primerIndex)).toEqual([1, 5]);
  });

  it('imports and exports oligos via CSV (round-trip)', async () => {
    const genomeBrowser = createGenomeBrowser();
    const sidecar = createSidecar();
    const manager = new PrimerManager(genomeBrowser, null, sidecar);
    await manager.loadPrimers();

    const csv =
      'name,sequence,fivePrimeTail,fivePrimePhosphate,tags,notes\nF1,ATGCGCTATC,,true,cloning|qPCR,first primer\nR1,GATAGCGCAT,,false,,second';
    const imported = await manager.importFromCSV(csv);
    expect(imported).toBe(2);
    expect(manager.primers.size).toBe(2);
    expect(manager.listPrimers().find(primer => primer.name === 'F1')?.fivePrimePhosphate).toBe(true);

    const exported = manager.exportToCSV();
    expect(exported).toContain('fivePrimePhosphate');
    expect(exported).toContain('F1');
    expect(exported).toContain('ATGCGCTATC');
    expect(exported).toContain('true');
    expect(exported).toContain('cloning|qPCR');
  });

  it('imports oligos from FASTA', async () => {
    const genomeBrowser = createGenomeBrowser();
    const manager = new PrimerManager(genomeBrowser, null, createSidecar());
    await manager.loadPrimers();

    const fasta = '>primerA description here\nATGCGCTATC\n>primerB\nGATAGCGCAT';
    const imported = await manager.importFromFasta(fasta);
    expect(imported).toBe(2);
    const names = manager.listPrimers().map(p => p.name);
    expect(names).toContain('primerA');
    expect(names).toContain('primerB');
  });

  it('creates and persists primer pairs, removing them when an oligo is deleted', async () => {
    const genomeBrowser = createGenomeBrowser();
    const sidecar = createSidecar();
    const manager = new PrimerManager(genomeBrowser, null, sidecar);
    await manager.loadPrimers();

    const fwd = await manager.addPrimer({ name: 'F', sequence: 'ATGCGCTATC' });
    const rev = await manager.addPrimer({ name: 'R', sequence: 'GATAGCGCAT' });
    const pair = await manager.addPair({ name: 'amp1', forwardId: fwd.id, reverseId: rev.id });

    expect(manager.getPairForPrimer(fwd.id)?.id).toBe(pair.id);
    expect(sidecar.store.primerPairs).toHaveLength(1);

    await manager.removePrimer(fwd.id);
    expect(manager.listPairs()).toHaveLength(0); // pair removed with its primer
  });

  it('migrates legacy primer annotations and strips them from the genome', async () => {
    const genomeBrowser = createGenomeBrowser();
    genomeBrowser.currentAnnotations.chr1 = [
      {
        id: 'legacy1',
        type: 'primer',
        start: 3,
        end: 12,
        strand: 1,
        qualifiers: { gene: 'legacy-primer', sequence: 'ATGCGCTATC' },
      },
      {
        id: 'gene1',
        type: 'gene',
        start: 1,
        end: 15,
        strand: 1,
        qualifiers: { gene: 'realGene' },
      },
    ];
    genomeBrowser.userDefinedFeatures = { chr1: [...genomeBrowser.currentAnnotations.chr1] };
    const sidecar = createSidecar();
    const manager = new PrimerManager(genomeBrowser, null, sidecar);
    await manager.loadPrimers();

    const migrated = await manager.migrateLegacyPrimerAnnotations({ persist: true });
    const renderables = manager.getRenderableBindingSites('chr1');

    expect(migrated).toBe(1);
    expect(renderables).toHaveLength(1);
    expect(renderables[0].name).toBe('legacy-primer');
    // Primer feature is removed from the genome annotations (no GBK leak),
    // but real genes are left untouched.
    expect(genomeBrowser.currentAnnotations.chr1).toHaveLength(1);
    expect(genomeBrowser.currentAnnotations.chr1[0].type).toBe('gene');
    expect(genomeBrowser.userDefinedFeatures.chr1.some(f => f.type === 'primer')).toBe(false);
  });

  it("passes 5' phosphorylation through renderable primer binding sites", async () => {
    const genomeBrowser = createGenomeBrowser();
    const sidecar = createSidecar();
    const manager = new PrimerManager(genomeBrowser, null, sidecar);
    await manager.loadPrimers();

    await manager.addPrimer({
      name: 'P1',
      sequence: 'ATGCGCTATC',
      fivePrimePhosphate: true,
      bindingSites: [{ chromosome: 'chr1', start: 3, end: 12, strand: '+' }],
    });

    const [renderable] = manager.getRenderableBindingSites('chr1');
    expect(renderable.fivePrimePhosphate).toBe(true);
    expect(renderable.qualifiers.five_prime_phosphate).toBe(true);
  });

  it('detects duplicate names, increments numeric suffixes, and resolves batch conflicts', async () => {
    const manager = new PrimerManager(createGenomeBrowser(), null, createSidecar());
    await manager.loadPrimers();
    await manager.addPrimer({ name: 'lysC_RBS_F', sequence: 'AAAAAAAAAAAAAAAAAAAA' });
    await manager.addPrimer({ name: 'lysC_RBS_F_2', sequence: 'CCCCCCCCCCCCCCCCCCCC' });
    await manager.addPrimer({ name: 'lysC_F (existing)', sequence: 'TTTTTTTTTTTTTTTTTTTT' });

    const conflict = manager.checkNameConflict('lysC_RBS_F', 'GGGGGGGGGGGGGGGGGGGG');
    expect(conflict).toMatchObject({
      status: 'name_conflict',
      conflict: true,
      suggestedName: 'lysC_RBS_F_3',
      existingPrimer: expect.objectContaining({ name: 'lysC_RBS_F' }),
    });

    const sameSeq = manager.checkNameConflict('lysC_RBS_F', 'TTTTTTTTTTTTTTTTTTTT');
    expect(sameSeq).toMatchObject({
      status: 'name_conflict',
      conflict: true,
      suggestedName: 'lysC_RBS_F_3',
      sameSequencePrimer: expect.objectContaining({ name: 'lysC_F (existing)' }),
    });

    const batch = manager.checkPrimerNames([
      { role: 'forward', name: 'lysC_RBS_F', sequence: 'GGGGGGGGGGGGGGGGGGGG' },
      { role: 'forward_alt', name: 'lysC_RBS_F', sequence: 'ACGTACGTACGTACGTACGT' },
      { role: 'reverse', name: 'lysC_RBS_R', sequence: 'TGCATGCATGCATGCATGCA' },
    ]);
    expect(batch.hasConflicts).toBe(true);
    expect(batch.items.map(i => i.name)).toEqual(['lysC_RBS_F_3', 'lysC_RBS_F_4', 'lysC_RBS_R']);
  });

  it('auto-disambiguates conflicting names when onNameConflict="rename" while preserving existing records', async () => {
    const manager = new PrimerManager(createGenomeBrowser(), null, createSidecar());
    await manager.loadPrimers();
    const original = await manager.addPrimer({ name: 'lysC_RBS_F', sequence: 'AAAAAAAAAAAAAAAAAAAA' });

    const renamed = await manager.addPrimer(
      { name: 'lysC_RBS_F', sequence: 'GGGGGGGGGGGGGGGGGGGG' },
      { onNameConflict: 'rename', returnMeta: true }
    );
    expect(renamed).toMatchObject({
      reusedExisting: false,
      requestedName: 'lysC_RBS_F',
      savedName: 'lysC_RBS_F_2',
      nameConflictDetected: true,
      renamedFrom: 'lysC_RBS_F',
      conflictingPrimer: expect.objectContaining({ id: original.id, name: 'lysC_RBS_F' }),
    });
    expect(manager.getPrimer(original.id).sequence).toBe('AAAAAAAAAAAAAAAAAAAA');
    expect(manager.listPrimers()).toHaveLength(2);
  });

  it('rejects renaming an existing primer in updatePrimer to a conflicting name', async () => {
    const manager = new PrimerManager(createGenomeBrowser(), null, createSidecar());
    await manager.loadPrimers();
    await manager.addPrimer({ name: 'Primer_A', sequence: 'AAAAAAAAAAAAAAAAAAAA' });
    const b = await manager.addPrimer({ name: 'Primer_B', sequence: 'CCCCCCCCCCCCCCCCCCCC' });

    await expect(manager.updatePrimer(b.id, { name: 'primer_a' })).rejects.toMatchObject({
      errorCode: 'PRIMER_NAME_CONFLICT',
      sideEffectsOccurred: false,
      suggestedName: 'primer_a_2',
    });
    expect(manager.getPrimer(b.id).name).toBe('Primer_B');
  });
});

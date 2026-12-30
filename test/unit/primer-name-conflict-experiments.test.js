import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const PrimerDesigner = require('../../src/renderer/modules/PrimerDesigner.js');
const PrimerManager = require('../../src/renderer/modules/PrimerManager.js');
const CloningArtifactStore = require('../../src/renderer/modules/cloning/CloningArtifactStore.js');
const CloningService = require('../../src/renderer/modules/chat/services/CloningService.js');

function makeSequence(seed, repeats = 6) {
  return Array.from({ length: repeats }, (_, idx) =>
    Array.from(createHash('sha512').update(`${seed}-${idx}`).digest(), byte =>
      [6, 4, 2, 0].map(shift => 'ACGT'[(byte >> shift) & 3]).join('')
    ).join('')
  ).join('');
}

function createEnv() {
  const chromosome = 'U00096';
  const seq = makeSequence('cloning-primer-conflict-seq', 8);
  const app = {
    currentChromosome: chromosome,
    currentSequence: { [chromosome]: seq },
    currentAnnotations: {
      [chromosome]: [
        { type: 'CDS', name: 'lysC', start: 201, end: 1100, strand: 1, qualifiers: { gene: 'lysC' } },
      ],
    },
    visibleTracks: new Set(),
    displayGenomeView: vi.fn(),
  };
  const persistence = { get: vi.fn(), set: vi.fn() };
  app.primerManager = new PrimerManager(app, persistence);
  const service = new CloningService(app, {});
  return { chromosome, seq, app, service };
}

describe('Duplicate primer-name detection across all primer-design experiments', () => {
  it('disambiguates conflicting PCR primer names in simulate_cloning(pcr)', async () => {
    const { chromosome, seq, app, service } = createEnv();
    const fwdSeq = seq.slice(200, 222);
    const revSeq = PrimerDesigner.reverseComplement(seq.slice(978, 1000));

    await app.primerManager.addPrimer({ name: 'lysC_RBS_F', sequence: 'AAAAAAAAAAAAAAAAAAAAAA' });
    await app.primerManager.addPrimer({ name: 'lysC_RBS_R', sequence: 'CCCCCCCCCCCCCCCCCCCCCC' });

    const res = await service.simulateCloning({
      operation: 'pcr',
      template: { chromosome },
      forward: fwdSeq,
      reverse: revSeq,
      forwardName: 'lysC_RBS_F',
      reverseName: 'lysC_RBS_R',
      name: 'lysC_RBS_amplicon',
    });

    expect(res.success).toBe(true);
    expect(res.primers.map(p => p.name)).toEqual(['lysC_RBS_F_2', 'lysC_RBS_R_2']);
    expect(res.primers[0].renamedFrom).toBe('lysC_RBS_F');
    expect(res.primers[1].renamedFrom).toBe('lysC_RBS_R');
  });

  it('disambiguates conflicting cloning primer names in design_cloning_primers', async () => {
    const { app, service } = createEnv();
    await app.primerManager.addPrimer({ name: 'lysC_clone_F', sequence: 'AAAAAAAAAAAAAAAAAAAAAA' });

    const res = await service.designCloningPrimers({
      geneName: 'lysC',
      method: 'restriction',
      leftEnzyme: 'EcoRI',
      rightEnzyme: 'BamHI',
    });

    expect(res.success).toBe(true);
    expect(res.best.forward.suggestedName).toBe('lysC_clone_F_2');
    expect(res.best.forward.renamedFrom).toBe('lysC_clone_F');
    expect(res.primerNameConflicts).toHaveLength(1);
  });

  it('disambiguates conflicting Sanger / Colony PCR primer names in design_verification_primers', async () => {
    const { app, service } = createEnv();
    const constructSeq = makeSequence('verification-construct-seq', 10);
    await app.primerManager.addPrimer({ name: 'Seq_5p_Junction_F', sequence: 'AAAAAAAAAAAAAAAAAAAAAA' });

    const res = await service.designVerificationPrimers({
      construct: { name: 'pTest_lysC', sequence: constructSeq, topology: 'circular' },
      insertStart: 400,
      insertEnd: 1100,
    });

    const renamedSanger = (res.sangerPrimers || []).find(p => p.renamedFrom === 'Seq_5p_Junction_F');
    expect(renamedSanger).toBeDefined();
    expect(renamedSanger.name).toBe('Seq_5p_Junction_F_2');
    expect(res.primerNameConflicts?.some(c => c.requestedName === 'Seq_5p_Junction_F')).toBe(true);
  });

  it('preserves existing primers and saves construct primers under disambiguated names in CloningArtifactStore.openConstructInTab', async () => {
    const { app } = createEnv();
    const existing = await app.primerManager.addPrimer({
      name: 'lysC_clone_F',
      sequence: 'AAAAAAAAAAAAAAAAAAAAAA',
    });

    const store = new CloningArtifactStore();
    const saved = store.save({
      name: 'pET28a_lysC',
      sequence: makeSequence('open-tab-construct', 4),
      topology: 'circular',
      operation: 'gibson',
      primers: [
        { role: 'forward', name: 'lysC_clone_F', sequence: 'GGGGGGGGGGGGGGGGGGGGGG', tm: 60.5 },
        { role: 'reverse', name: 'lysC_clone_R', sequence: 'TTTTTTTTTTTTTTTTTTTTTT', tm: 60.2 },
      ],
    });

    await expect(store.openInBrowser(saved.constructId, app)).rejects.toThrow(/separate/);
    expect(app.primerManager.listPrimers()).toHaveLength(1);
    // A blank target tab may already contain library entries with the same names.
    app.currentSequence = {};
    app.currentAnnotations = {};
    const result = await store.openInBrowser(saved.constructId, app, { openPlasmidView: false });
    expect(result.success).toBe(true);
    expect(result.savedPrimerCount).toBe(2);
    expect(app.primerManager.getPrimer(existing.id).sequence).toBe('AAAAAAAAAAAAAAAAAAAAAA');
    expect(app.primerManager.listPrimers().map(p => p.name)).toEqual([
      'lysC_clone_F',
      'lysC_clone_F_2',
      'lysC_clone_R',
    ]);
  });
});

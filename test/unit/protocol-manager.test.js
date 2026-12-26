import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const { ProtocolRegistryService } = require('../../src/main/protocol-registry-service');
const ProtocolSchema = require('../../src/shared/protocol-schema');
const ProtocolRecipeEvaluator = require('../../src/renderer/modules/protocol/ProtocolRecipeEvaluator');
const ProtocolService = require('../../src/renderer/modules/chat/services/ProtocolService');
const PrimerDesigner = require('../../src/renderer/modules/PrimerDesigner');
const CloningProtocolGenerator = require('../../src/renderer/modules/cloning/CloningProtocolGenerator');
const CloningStrategyPlanner = require('../../src/renderer/modules/cloning/CloningStrategyPlanner');
const ClosedLoopRefiner = require('../../src/renderer/modules/cloning/ClosedLoopRefiner');

describe('Protocol Registry & Experimental Design Integration', () => {
  let tmpUserDir;
  let registry;

  beforeEach(() => {
    tmpUserDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codexomics-protocols-test-'));
    registry = new ProtocolRegistryService({ userRoot: tmpUserDir });
  });

  afterEach(() => {
    fs.rmSync(tmpUserDir, { recursive: true, force: true });
  });

  describe('ProtocolRegistryService (built-in catalog + user CRUD/fork/import/export)', () => {
    it('loads the built-in commercial enzyme & kit catalog cleanly with zero diagnostics', async () => {
      const snap = await registry.getSnapshot({ force: true });
      expect(snap.success).toBe(true);
      expect(snap.diagnostics).toEqual([]);
      expect(snap.counts.builtin).toBeGreaterThanOrEqual(25);
      expect(snap.counts.user).toBe(0);
      expect(snap.protocolsById.neb_q5_2x_master_mix).toBeDefined();
      expect(snap.protocolsById.vazyme_clonexpress_ii_c112).toBeDefined();
      expect(snap.protocolsById.takara_primestar_max).toBeDefined();
      expect(snap.protocolsById.thermo_fastdigest_t4_ligation).toBeDefined();
      expect(snap.builtinPresets.map(p => p.id)).toEqual(
        expect.arrayContaining(['neb_standard', 'vazyme_routine', 'takara_fast'])
      );
    });

    it('lists every catalog entry and distinguishes user copies without a skill per record', async () => {
      const service = new ProtocolService({}, {});
      await service.ensureSnapshot();
      service._localRegistry = registry;
      const original = (await registry.getSnapshot()).protocols[0];
      const copy = await registry.forkProtocol(original.id, { id: 'catalog_test_copy', name: 'Catalog test copy' });
      expect(copy.success).toBe(true);
      await service.reload();
      const all = await service.listProtocols();
      expect(all.catalogIncomplete).toBe(false);
      expect(all.protocols.map(p => p.id).sort()).toEqual(Object.keys(copy.snapshot.protocolsById).sort());
      const matches = await service.listProtocols({ query: 'catalog_test_copy' });
      expect(matches.protocols).toEqual([
        expect.objectContaining({ id: 'catalog_test_copy', source: 'user', basedOn: original.id }),
      ]);
    });

    it('distinguishes failed and partial catalog reads from a successful empty search', async () => {
      const service = new ProtocolService({}, {});
      await service.ensureSnapshot();
      service.snapshot = service.createEmptySnapshot('Unavailable');
      expect((await service.listProtocols()).success).toBe(false);
      service.snapshot = { ...service.snapshot, success: true, diagnostics: [{ severity: 'error' }] };
      expect(await service.listProtocols()).toMatchObject({ success: true, catalogIncomplete: true, count: 0 });
    });

    it('fetches full protocol details and rejects unsafe ids', async () => {
      const res = await registry.getProtocol('vazyme_clonexpress_ii_c112');
      expect(res.success).toBe(true);
      expect(res.protocol.vendor).toBe('Vazyme');
      expect(res.protocol.designConstraints.overlapLength.recommended).toBe(18);
      expect(res.protocol.compatibility.partCountRange).toEqual([1, 1]);

      const bad = await registry.getProtocol('../etc/passwd');
      expect(bad.success).toBe(false);
    });

    it('prevents overwriting or deleting built-in protocols and allows forking into user library', async () => {
      const overwriteRes = await registry.saveUserProtocol({
        id: 'neb_q5_2x_master_mix',
        name: 'Hijacked Q5',
        category: 'pcr_polymerase',
      });
      expect(overwriteRes.success).toBe(false);
      expect(overwriteRes.error).toMatch(/Cannot overwrite built-in/i);

      const delBuiltin = await registry.deleteUserProtocol('neb_q5_2x_master_mix');
      expect(delBuiltin.success).toBe(false);

      const forked = await registry.forkProtocol('neb_q5_2x_master_mix', {
        id: 'lab_q5_half_volume',
        name: 'Lab Q5 Half-Volume (25 uL)',
        benchTemplate: { reactionVolumeUl: 25 },
      });
      expect(forked.success).toBe(true);
      expect(forked.protocol.id).toBe('lab_q5_half_volume');
      expect(forked.protocol.basedOn).toBe('neb_q5_2x_master_mix');
      expect(forked.protocol.source).toBe('user');
      expect(forked.snapshot.counts.user).toBe(1);

      const exported = await registry.exportProtocolsToText(['lab_q5_half_volume'], 'yaml');
      expect(exported.success).toBe(true);
      expect(exported.content).toContain('lab_q5_half_volume');

      const deleted = await registry.deleteUserProtocol('lab_q5_half_volume');
      expect(deleted.success).toBe(true);
      expect(deleted.snapshot.counts.user).toBe(0);

      // Re-import from exported YAML
      const reimported = await registry.importProtocolsFromText(exported.content, 'yaml');
      expect(reimported.success).toBe(true);
      expect(reimported.importedIds).toEqual(['lab_q5_half_volume']);
    });

    it('validates schema constraints strictly', () => {
      const invalid = ProtocolSchema.validateProtocolDefinition({ id: 'bad_cat', name: 'Bad', category: 'unknown' });
      expect(invalid.valid).toBe(false);
      expect(invalid.errors.join(' ')).toContain('category');
    });
  });

  describe('ProtocolRecipeEvaluator (Ta, extension, stoichiometry & Master Mix scaling)', () => {
    it('computes polymerase-specific annealing temperatures and extension speeds accurately', async () => {
      const q5 = (await registry.getProtocol('neb_q5_2x_master_mix')).protocol;
      const onetaq = (await registry.getProtocol('neb_onetaq_2x_master_mix')).protocol;
      const primestar = (await registry.getProtocol('takara_primestar_max')).protocol;

      // Q5: min(60, 62) + 3 = 63 C, 30 s/kb => 90 s for 3 kb
      expect(ProtocolRecipeEvaluator.calculateRecommendedTa([60, 62], q5)).toBe(63);
      expect(ProtocolRecipeEvaluator.calcExtensionSeconds(3000, q5)).toBe(90);

      // OneTaq: min(60, 62) - 4 = 56 C, 60 s/kb => 180 s for 3 kb
      expect(ProtocolRecipeEvaluator.calculateRecommendedTa([60, 62], onetaq)).toBe(56);
      expect(ProtocolRecipeEvaluator.calcExtensionSeconds(3000, onetaq)).toBe(180);

      // PrimeSTAR Max: 55 C fixed default, 5 s/kb => 15 s for 3 kb
      expect(ProtocolRecipeEvaluator.calculateRecommendedTa([60, 62], primestar)).toBe(55);
      expect(ProtocolRecipeEvaluator.calcExtensionSeconds(3000, primestar)).toBe(15);
    });

    it('scales N-reaction Master Mix with overage and fills remaining ddH2O volume', async () => {
      const phanta = (await registry.getProtocol('vazyme_phanta_max_p525')).protocol;
      const mix = ProtocolRecipeEvaluator.calculateMix(phanta, {
        reactions: 6,
        overagePercent: 10,
        ampliconLengthBp: 2400,
        tmForward: 61,
        tmReverse: 63,
      });

      expect(mix.success).toBe(true);
      expect(mix.scaleFactor).toBe(6.6);
      expect(mix.reactionVolumeUl).toBe(50);
      expect(mix.recommendedTa).toBe(61);
      expect(mix.extensionSec).toBe(72);

      const masterMixRow = mix.components.find(c => c.name.includes('Phanta Max'));
      expect(masterMixRow.perReactionUl).toBe(25);
      expect(masterMixRow.masterMixUl).toBe(165); // 25 * 6.6

      const waterRow = mix.components.find(c => c.role === 'diluent');
      expect(waterRow.perReactionUl).toBe(20); // 50 - (25 + 2 + 2 + 1)
      expect(mix.markdown).toContain('Vazyme 2x Phanta Max Master Mix');
    });

    it('computes molar stoichiometry and exact DNA volumes when concentrations are given', async () => {
      const ce2 = (await registry.getProtocol('vazyme_clonexpress_ii_c112')).protocol;
      const mix = ProtocolRecipeEvaluator.calculateMix(ce2, {
        vectorLengthBp: 4000,
        insertLengthBp: 1000,
        vectorMassNg: 50,
        vectorConcNgPerUl: 25,
        insertConcNgPerUl: 25,
      });

      expect(mix.stoichiometry.molarRatio).toBe('1:2 (vector:insert)');
      expect(mix.stoichiometry.insertMassNg).toBe(25); // 50 * 2 * (1000/4000)
      const vecRow = mix.components.find(c => c.role === 'vector');
      const insRow = mix.components.find(c => c.role === 'insert');
      const waterRow = mix.components.find(c => c.role === 'diluent');
      expect(vecRow.perReactionUl).toBe(2);
      expect(insRow.perReactionUl).toBe(1);
      expect(waterRow.perReactionUl).toBe(11); // 20 - (4 + 2 + 2 + 1)
    });
  });

  describe('Design Engine Integration (PrimerDesigner, StrategyPlanner, ClosedLoopRefiner, CloningProtocolGenerator)', () => {
    it('applies polymerase protocol salt/oligo conditions in PrimerDesigner', async () => {
      const q5 = (await registry.getProtocol('neb_q5_2x_master_mix')).protocol;
      const conds = PrimerDesigner.resolveConditionsFromProtocol(q5);
      expect(conds.mgConcentration).toBe(0.002);
      expect(conds.primerConcentration).toBe(500e-9);

      const ta = PrimerDesigner.calculateRecommendedTa(60, 62, q5);
      expect(ta).toBe(63);
    });

    it('generates kit-specific cloning protocols and warns when partCount exceeds kit rating', async () => {
      const pcr = (await registry.getProtocol('vazyme_phanta_max_p525')).protocol;
      const assembly = (await registry.getProtocol('vazyme_clonexpress_ii_c112')).protocol;
      const transformation = (await registry.getProtocol('ecoli_dh5a_heat_shock')).protocol;

      const report = CloningProtocolGenerator.generate({
        construct: { name: 'pET28a_lacZ', length: 6500, topology: 'circular', operation: 'nebuilder' },
        method: 'nebuilder',
        vectorLengthBp: 5300,
        insertLengthBp: 1200,
        primers: [
          { name: 'F', sequence: 'ATGCGTACGTAGCTAGCTAG', role: 'forward', tm: 61 },
          { name: 'R', sequence: 'TTACGTACGTAGCTAGCTAG', role: 'reverse', tm: 62 },
        ],
        partCount: 3, // exceeds ClonExpress II single-fragment rating [1, 1]
        includeGelFigure: false,
        protocols: { pcr, assembly, transformation },
      });

      expect(report.success).toBe(true);
      expect(report.protocolsUsed.pcr.id).toBe('vazyme_phanta_max_p525');
      expect(report.protocolsUsed.assembly.id).toBe('vazyme_clonexpress_ii_c112');
      expect(report.markdown).toContain('Vazyme 2x Phanta Max Master Mix');
      expect(report.markdown).toContain('Vazyme ClonExpress II One Step Cloning Kit');
      expect(report.warnings.some(w => w.includes('rated for 1–1 insert'))).toBe(true);
    });

    it('honors protocol overlapLength constraints in ClosedLoopRefiner', async () => {
      // Deterministic synthetic vector & insert without internal EcoRI/XhoI to force seamless assembly
      const mkSeq = (seed, len) => {
        const bases = 'ACGT';
        let s = '';
        let x = seed;
        for (let i = 0; i < len; i++) {
          x = (x * 1103515245 + 12345) & 0x7fffffff;
          s += bases[(x >> 16) & 3];
        }
        return s;
      };
      const vectorSeq = mkSeq(42, 2400);
      const insertSeq = 'ATG' + mkSeq(99, 450) + 'TAA';
      const infusion = (await registry.getProtocol('takara_infusion_snap_638947')).protocol; // recommended overlap = 15 bp

      const resultWithInfusion = ClosedLoopRefiner.run({
        vector: { name: 'pTest', sequence: vectorSeq, topology: 'circular' },
        insert: { name: 'geneX', sequence: insertSeq },
        method: 'in_fusion',
        protocols: { assembly: infusion },
        maxIterations: 1,
      });

      const resultDefault = ClosedLoopRefiner.run({
        vector: { name: 'pTest', sequence: vectorSeq, topology: 'circular' },
        insert: { name: 'geneX', sequence: insertSeq },
        method: 'in_fusion',
        maxIterations: 1,
      });

      expect(resultWithInfusion.primers).toBeTruthy();
      expect(resultWithInfusion.primers.forward.fivePrimeTail.length).toBe(15);
      expect(resultWithInfusion.primers.reverse.fivePrimeTail.length).toBe(15);
      expect(resultDefault.primers.forward.fivePrimeTail.length).toBe(24);
    });

    it('annotates matched protocols and boosts favorite kits in CloningStrategyPlanner', async () => {
      const vecSeq = 'A'.repeat(200) + 'GAATTC' + 'C'.repeat(40) + 'CTCGAG' + 'T'.repeat(2000);
      const insSeq = 'ATG' + 'GCT'.repeat(120) + 'TAA';
      const digest = (await registry.getProtocol('thermo_fastdigest_t4_ligation')).protocol;
      const assembly = (await registry.getProtocol('vazyme_clonexpress_ii_c112')).protocol;

      const plan = CloningStrategyPlanner.planStrategy({
        vector: { sequence: vecSeq, topology: 'circular' },
        insert: { sequence: insSeq },
        protocols: { digest, assembly },
        favoriteProtocolIds: ['vazyme_clonexpress_ii_c112'],
      });

      const seamless = plan.strategies.find(s => s.method === 'nebuilder');
      expect(seamless.matchedProtocol.id).toBe('vazyme_clonexpress_ii_c112');
      expect(seamless.matchedProtocol.favorite).toBe(true);
    });

    it('suppresses protocol prompt context and custom presets during benchmark mode in ProtocolService', async () => {
      const store = { protocols: { activePresetId: 'vazyme_routine', favoriteIds: ['vazyme_phanta_max_p525'], activeProtocols: {} } };
      let benchmark = false;
      const fakeChatManager = {
        isBenchmarkMode: () => benchmark,
        configManager: {
          waitForInit: async () => {},
          get: (k, d) => (k === 'protocols' ? store.protocols : d),
          set: async (k, v) => {
            if (k === 'protocols') store.protocols = v;
          },
          saveConfig: async () => ({ success: true }),
        },
      };

      const service = new ProtocolService({}, fakeChatManager);
      service._localRegistry = registry;
      await service.ensureSnapshot({ force: true });

      const normalHint = service.getProtocolsContextForPrompt();
      expect(normalHint).toContain('Vazyme Routine Lab Suite');

      const listed = await service.listProtocols({ vendor: 'Vazyme' });
      expect(listed.success).toBe(true);
      expect(listed.count).toBeGreaterThanOrEqual(4);

      const mix = await service.calculateProtocolMix({
        protocolId: 'vazyme_phanta_max_p525',
        reactions: 4,
        ampliconLengthBp: 1500,
      });
      expect(mix.success).toBe(true);
      expect(mix.scaleFactor).toBe(4.4);

      // In benchmark mode, prompt hint and implicit preset resolution stay silent
      benchmark = true;
      expect(service.getProtocolsContextForPrompt()).toBe('');
      expect(await service.resolveDesignProtocols({ method: 'nebuilder' })).toBeNull();
    });
  });
});

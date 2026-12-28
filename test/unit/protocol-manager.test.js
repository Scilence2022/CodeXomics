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
const CloningService = require('../../src/renderer/modules/chat/services/CloningService');
const PrimerService = require('../../src/renderer/modules/chat/services/PrimerService');
const ToolExecutionService = require('../../src/renderer/modules/chat/services/ToolExecutionService');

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

    it('honors user @ protocol references & protocolIds to pin Golden Gate (BsmBI), In-Fusion, Gibson, and Restriction Digest without mutating active preset', async () => {
      const mkSeq = (seed, len) => {
        const bases = ['A', 'C', 'G', 'T'];
        let x = seed;
        let out = '';
        for (let i = 0; i < len; i++) {
          x = (x * 1664525 + 1013904223) >>> 0;
          out += bases[(x >>> 24) & 3];
        }
        return out;
      };
      // Scrub common Type IIS & EcoRI/XhoI motifs so tests are deterministic
      const scrub = (s, motifs) => {
        let out = s;
        for (const m of motifs) {
          let idx = out.indexOf(m);
          while (idx !== -1) {
            out = out.slice(0, idx) + (m[0] === 'A' ? 'C' : 'A') + out.slice(idx + 1);
            idx = out.indexOf(m);
          }
        }
        return out;
      };
      const motifs = ['GAATTC', 'CTCGAG', 'GGTCTC', 'GAGACC', 'CGTCTC', 'GAGACG', 'GAAGAC', 'GTCTTC'];
      const vectorSeq = scrub(mkSeq(77, 2200), motifs);
      const insertSeq = 'ATG' + scrub(mkSeq(88, 450), motifs) + 'TAA';

      const store = { protocols: { activePresetId: 'neb_standard', favoriteIds: [], activeProtocols: {} } };
      const fakeChatManager = {
        isBenchmarkMode: () => false,
        activeTurnProtocolReferences: [],
        configManager: {
          waitForInit: async () => {},
          get: (k, d) => (k === 'protocols' ? store.protocols : d),
          set: async (k, v) => {
            if (k === 'protocols') store.protocols = v;
          },
          saveConfig: async () => ({ success: true }),
        },
        services: {},
      };
      const protoSvc = new ProtocolService({}, fakeChatManager);
      protoSvc._localRegistry = registry;
      await protoSvc.ensureSnapshot({ force: true });
      fakeChatManager.services.protocol = protoSvc;
      const cloningSvc = new CloningService({}, fakeChatManager);

      // 1. User @-references NEB Golden Gate BsmBI-v2 + Vazyme Phanta Max PCR:
      //    method='auto' must select golden_gate with BsmBI (not default NEBuilder 92!)
      fakeChatManager.activeTurnProtocolReferences = ['neb_golden_gate_bsmbi_v2', 'vazyme_phanta_max_p525'];
      const ggPlan = await cloningSvc.planCloningStrategy({
        vector: { name: 'pVec', sequence: vectorSeq, topology: 'circular' },
        insert: { name: 'targetGene', sequence: insertSeq },
      });
      expect(ggPlan.strategySelectionMode).toBe('protocol_pinned');
      expect(ggPlan.recommended.method).toBe('golden_gate');
      expect(ggPlan.recommended.enzyme).toBe('BsmBI');
      expect(ggPlan.pinnedProtocol.id).toBe('neb_golden_gate_bsmbi_v2');
      expect(ggPlan.pinnedProtocol.source).toBe('turn_reference');

      const ggRun = await cloningSvc.designAndVerifyCloning({
        vector: { name: 'pVec', sequence: vectorSeq, topology: 'circular' },
        insert: { name: 'targetGene', sequence: insertSeq },
        method: 'auto',
        maxIterations: 2,
      });
      expect(ggRun.method).toBe('golden_gate');
      expect(ggRun.strategySelectionSource).toBe('user_protocol_reference');
      expect(ggRun.pinnedProtocol.id).toBe('neb_golden_gate_bsmbi_v2');

      const ggReport = await cloningSvc.exportCloningProtocol({
        constructId: ggRun.constructId,
        saveToFile: false,
        openInTab: false,
      });
      expect(ggReport.markdown).toContain('| **Cloning Strategy** | `golden_gate` |');
      expect(ggReport.markdown).toContain('User `@` protocol reference');
      expect(ggReport.markdown).toContain('NEB Golden Gate BsmBI-v2');
      expect(ggReport.markdown).toContain('Vazyme Phanta Max');

      // Persisted active preset must NEVER be mutated by @ references
      expect(store.protocols.activePresetId).toBe('neb_standard');
      expect(store.protocols.activeProtocols).toEqual({});

      // 2. User @-references Takara In-Fusion Snap: method='auto' selects in_fusion with 15 bp initial tails
      fakeChatManager.activeTurnProtocolReferences = ['takara_infusion_snap_638947'];
      const infRun = await cloningSvc.designAndVerifyCloning({
        vector: { name: 'pVec', sequence: vectorSeq, topology: 'circular' },
        insert: { name: 'targetGene', sequence: insertSeq },
        method: 'auto',
        maxIterations: 1,
      });
      expect(infRun.method).toBe('in_fusion');
      expect(infRun.primers.forward.fivePrimeTail.length).toBe(15);
      expect(infRun.primers.reverse.fivePrimeTail.length).toBe(15);

      // 3. Explicit protocolIds (AI-selected kit): NEB Gibson Assembly selects gibson with 25 bp initial tails
      fakeChatManager.activeTurnProtocolReferences = [];
      const gibRun = await cloningSvc.designAndVerifyCloning({
        vector: { name: 'pVec', sequence: vectorSeq, topology: 'circular' },
        insert: { name: 'targetGene', sequence: insertSeq },
        method: 'auto',
        protocolIds: ['neb_gibson_assembly_e2611'],
        maxIterations: 1,
      });
      expect(gibRun.method).toBe('gibson');
      expect(gibRun.strategySelectionSource).toBe('protocol_pinned');
      expect(gibRun.primers.forward.fivePrimeTail.length).toBe(25);

      // 4. PCR-only @ reference does NOT constrain cloning strategy; active preset remains intact
      fakeChatManager.activeTurnProtocolReferences = ['vazyme_phanta_max_p525'];
      const pcrOnlyPlan = await cloningSvc.planCloningStrategy({
        vector: { name: 'pVec', sequence: vectorSeq, topology: 'circular' },
        insert: { name: 'targetGene', sequence: insertSeq },
      });
      expect(pcrOnlyPlan.strategySelectionMode).toBe('auto_ranked');
      expect(pcrOnlyPlan.pinnedProtocol).toBeNull();

      // 5. Pairing @ Restriction Digest + @ Seamless Assembly keeps seamless assembly while honoring digest slot
      fakeChatManager.activeTurnProtocolReferences = ['neb_rcutsmart_t4_ligation', 'vazyme_clonexpress_ii_c112'];
      const pairedPlan = await cloningSvc.planCloningStrategy({
        vector: { name: 'pVec', sequence: vectorSeq, topology: 'circular' },
        insert: { name: 'targetGene', sequence: insertSeq },
      });
      expect(pairedPlan.strategySelectionMode).toBe('protocol_pinned');
      expect(pairedPlan.pinnedProtocol.id).toBe('vazyme_clonexpress_ii_c112');
      expect(pairedPlan.recommended.overlapLength).toBe(18);

      // 6a. Feasible pinned Restriction Digest: vector with clean EcoRI + XhoI MCS
      const mcsVec = vectorSeq.slice(0, 1000) + 'GAATTC' + 'ACGTTGCATGCA' + 'CTCGAG' + vectorSeq.slice(1000);
      fakeChatManager.activeTurnProtocolReferences = ['neb_rcutsmart_t4_ligation'];
      const feasibleDigestPlan = await cloningSvc.planCloningStrategy({
        vector: { name: 'pMcs', sequence: mcsVec, topology: 'circular' },
        insert: { name: 'targetGene', sequence: insertSeq },
      });
      expect(feasibleDigestPlan.strategySelectionMode).toBe('protocol_pinned');
      expect(feasibleDigestPlan.recommended.method).toBe('restriction_insertion');
      expect(feasibleDigestPlan.pinnedProtocol.feasible).toBe(true);

      // 6b. Infeasible pinned Restriction Digest (no usable unique cutters outside essential features):
      //     strict mode fails with PINNED_PROTOCOL_INFEASIBLE; fallback escalates transparently
      const noCutterVec = {
        name: 'pNoCutter',
        sequence: vectorSeq,
        topology: 'circular',
        features: [{ type: 'rep_origin', name: 'ori', start: 1, end: vectorSeq.length, strand: 1 }],
      };
      const strictFail = await cloningSvc.designAndVerifyCloning({
        vector: noCutterVec,
        insert: { name: 'targetGene', sequence: insertSeq },
        method: 'auto',
        allowStrategyFallback: false,
      });
      expect(strictFail.success).toBe(false);
      expect(strictFail.verification.diagnostics.some(d => d.code === 'PINNED_PROTOCOL_INFEASIBLE')).toBe(true);

      const fallbackRun = await cloningSvc.designAndVerifyCloning({
        vector: noCutterVec,
        insert: { name: 'targetGene', sequence: insertSeq },
        method: 'auto',
        allowStrategyFallback: true,
        maxIterations: 2,
      });
      expect(fallbackRun.strategyEscalated).toBe(true);
      expect(fallbackRun.escalationReason).toContain('NEB rCutSmart');
      expect(fallbackRun.method).toBe('nebuilder');

      // 7. AI-decided explicit method (no @ reference): picks method directly with strategySelectionSource='explicit_method'
      fakeChatManager.activeTurnProtocolReferences = [];
      const aiExplicit = await cloningSvc.designAndVerifyCloning({
        vector: { name: 'pVec', sequence: vectorSeq, topology: 'circular' },
        insert: { name: 'targetGene', sequence: insertSeq },
        method: 'golden_gate',
        maxIterations: 2,
      });
      expect(aiExplicit.method).toBe('golden_gate');
      expect(aiExplicit.strategySelectionSource).toBe('explicit_method');
      expect(aiExplicit.pinnedProtocol).toBeNull();
    });

    it('propagates activeTurnProtocolReferences across workspace gateway dispatch in ToolExecutionService (and suppresses in benchmark mode)', async () => {
      const forwarded = [];
      let benchmark = false;
      const chat = {
        isWorkspaceChatMode: () => true,
        isBenchmarkMode: () => benchmark,
        activeTurnProtocolReferences: ['neb_golden_gate_bsai_hfv2'],
        executeToolViaWorkspaceGateway: async (toolName, params) => {
          forwarded.push({ toolName, params });
          return { success: true };
        },
        resolveScopedWindowIds: () => ['win_1'],
      };
      const execSvc = new ToolExecutionService({}, chat);

      await execSvc.execute('plan_cloning_strategy', { insertGeneName: 'lacZ' });
      expect(forwarded).toHaveLength(1);
      expect(forwarded[0].params.referencedProtocolIds).toEqual(['neb_golden_gate_bsai_hfv2']);

      // Primer design & PCR simulation also receive turn-scoped @ protocol references
      await execSvc.execute('design_primers', { geneName: 'lacZ' });
      expect(forwarded[1].params.referencedProtocolIds).toEqual(['neb_golden_gate_bsai_hfv2']);
      await execSvc.execute('simulate_cloning', { operation: 'pcr', forward: 'ATGC', reverse: 'TTAA' });
      expect(forwarded[2].params.referencedProtocolIds).toEqual(['neb_golden_gate_bsai_hfv2']);

      // Non-cloning/primer tools are untouched
      await execSvc.execute('get_sequence', { start: 1, end: 10 });
      expect(forwarded[3].params.referencedProtocolIds).toBeUndefined();

      // Benchmark mode suppresses turn protocol reference injection
      benchmark = true;
      await execSvc.execute('design_and_verify_cloning', { insertGeneName: 'lacZ' });
      expect(forwarded[4].params.referencedProtocolIds).toBeUndefined();
      await execSvc.execute('design_primers', { geneName: 'lacZ' });
      expect(forwarded[5].params.referencedProtocolIds).toBeUndefined();
    });

    it('runs end-to-end PCR primer design -> in-silico PCR -> open amplicon tab -> PCR report honoring @ protocol references', async () => {
      const mkSeq = (seed, len) => {
        const bases = ['A', 'C', 'G', 'T'];
        let x = seed;
        let out = '';
        for (let i = 0; i < len; i++) {
          x = (x * 1664525 + 1013904223) >>> 0;
          out += bases[(x >>> 24) & 3];
        }
        return out;
      };
      const chromosome = 'U00096';
      const templateSeq = mkSeq(515, 2500);
      const geneStart = 401;
      const geneEnd = 1000;
      const geneSeq = templateSeq.slice(geneStart - 1, geneEnd);

      const store = { protocols: { activePresetId: 'neb_standard', favoriteIds: [], activeProtocols: {} } };
      const savedPrimersOnTab = [];
      const createdTabs = [];
      const writtenFiles = [];
      const prevElectronAPI = window.electronAPI;
      const prevIpcRenderer = window.ipcRenderer;
      const prevPrimerDesigner = window.PrimerDesigner;
      const prevProjectArtifacts = window.ProjectArtifacts;
      window.PrimerDesigner = PrimerDesigner;
      window.ProjectArtifacts = { versionedBase: (stem, id) => `${stem}__${id}` };
      window.ipcRenderer = {
        invoke: async channel => {
          if (channel === 'window-tabs:list') return { tabs: [] };
          return { success: true };
        },
      };
      window.electronAPI = {
        writeNewFile: async (filePath, content) => {
          writtenFiles.push({ filePath, content });
          return { success: true, filePath };
        },
        openMarkdownViewer: async opts => ({ success: true, documentId: 91, windowTitle: opts.title }),
      };

      try {
        const app = {
          currentChromosome: chromosome,
          currentSequence: { [chromosome]: templateSeq },
          loadedGenomePath: '/proj/genomes/ECOLI.gbk',
          visibleTracks: new Set(),
        };
        const fakeChatManager = {
          isBenchmarkMode: () => false,
          activeTurnProtocolReferences: ['vazyme_phanta_max_p525'],
          configManager: {
            waitForInit: async () => {},
            get: (k, d) => (k === 'protocols' ? store.protocols : d),
            set: async (k, v) => {
              if (k === 'protocols') store.protocols = v;
            },
            saveConfig: async () => ({ success: true }),
          },
          MicrobeFns: {
            getCodingSequence: async () => ({
              chromosome,
              start: geneStart,
              end: geneEnd,
              strand: '+',
              geneName: 'demoGene',
              codingSequence: geneSeq,
            }),
          },
          getSequence: async ({ start, end }) => ({
            chromosome,
            start,
            end,
            sequence: templateSeq.slice(start - 1, end),
          }),
          createGenomeTab: async ({ filePath }) => {
            const win = { success: true, windowId: `win_${createdTabs.length + 2}`, filePath, chromosome: 'demoGene_PCR' };
            createdTabs.push(win);
            return win;
          },
          executeToolViaWorkspaceGateway: async (toolName, params) => {
            if (toolName === 'save_primer') savedPrimersOnTab.push(params);
            return { success: true };
          },
          services: {},
        };

        const protoSvc = new ProtocolService(app, fakeChatManager);
        protoSvc._localRegistry = registry;
        await protoSvc.ensureSnapshot({ force: true });
        fakeChatManager.services.protocol = protoSvc;

        const primerSvc = new PrimerService(app, fakeChatManager);
        const cloningSvc = new CloningService(app, fakeChatManager);
        fakeChatManager.services.primer = primerSvc;
        fakeChatManager.services.cloning = cloningSvc;

        // 1. Design primers honoring @Vazyme Phanta Max
        const pair = await primerSvc.designPrimers({ geneName: 'demoGene' });
        expect(pair.forward?.sequence).toBeTruthy();
        expect(pair.reverse?.sequence).toBeTruthy();
        expect(pair.protocolUsed?.id).toBe('vazyme_phanta_max_p525');
        expect(pair.protocolUsed?.source).toBe('turn_reference');
        expect(pair.protocolUsed?.recommendedTaC).toBeTypeOf('number');
        expect(store.protocols.activePresetId).toBe('neb_standard');

        // 2. Independently simulate PCR -> verified linear constructId
        const pcrSim = await cloningSvc.simulateCloning({
          operation: 'pcr',
          name: 'demoGene_PCR',
          forward: pair.forward.sequence,
          reverse: pair.reverse.sequence,
          forwardName: 'demoGene_F',
          reverseName: 'demoGene_R',
        });
        expect(pcrSim.success).toBe(true);
        expect(pcrSim.topology).toBe('linear');
        expect(pcrSim.length).toBe(pair.productSize);
        expect(pcrSim.primers).toHaveLength(2);
        expect(pcrSim.verification?.checks).toHaveLength(4);
        expect(pcrSim.strategySelectionSource).toBe('user_protocol_reference');
        expect(pcrSim.pinnedProtocol?.id).toBe('vazyme_phanta_max_p525');

        // 3. Open the designed PCR fragment in a dedicated tab (saved under amplicons/, primers pinned)
        const opened = await cloningSvc.openConstructInTab({
          constructId: pcrSim.constructId,
          openPlasmidView: false,
          newTab: true,
          openSourceFiles: false,
        });
        expect(opened.success).toBe(true);
        expect(opened.topology).toBe('linear');
        expect(opened.plasmidViewOpened).toBe(false);
        expect(opened.filePath).toContain('/proj/amplicons/');
        expect(savedPrimersOnTab).toHaveLength(2);
        expect(savedPrimersOnTab[0]).toMatchObject({ chromosome: 'demoGene_PCR', start: 1, strand: 1 });
        expect(savedPrimersOnTab[1]).toMatchObject({ chromosome: 'demoGene_PCR', end: pcrSim.length, strand: -1 });

        // 4. Generate & open the complete PCR experimental design report (no NEBuilder/transformation!)
        const report = await cloningSvc.exportCloningProtocol({
          constructId: pcrSim.constructId,
          format: 'all',
          includeGelFigure: true,
          openInTab: true,
        });
        expect(report.success).toBe(true);
        expect(report.openedInTab).toBe(true);
        expect(report.reportFilePath).toContain('/proj/reports/');
        expect(report.reportFilePath).toContain('_pcr_report.md');
        expect(report.markdown).toContain('## 2. Independent PCR Verification Results');
        expect(report.markdown).toContain('Vazyme Phanta Max');
        expect(report.markdown).toContain('User `@` protocol reference');
        expect(report.markdown).toContain('Agarose Gel Verification & Product Purification');
        expect(report.markdown).not.toContain('NEBuilder HiFi DNA Assembly');
        expect(report.markdown).not.toContain('Transformation, Screening');
        expect(report.gelSvg).toContain('NTC (No Template)');
        expect(report.gelSvg).toContain('No band');
        expect(report.csvOligoSheet).toContain('demoGene_F');
        expect(report.csvOligoSheet).toContain('demoGene_R');
      } finally {
        if (prevElectronAPI === undefined) delete window.electronAPI;
        else window.electronAPI = prevElectronAPI;
        if (prevIpcRenderer === undefined) delete window.ipcRenderer;
        else window.ipcRenderer = prevIpcRenderer;
        if (prevPrimerDesigner === undefined) delete window.PrimerDesigner;
        else window.PrimerDesigner = prevPrimerDesigner;
        if (prevProjectArtifacts === undefined) delete window.ProjectArtifacts;
        else window.ProjectArtifacts = prevProjectArtifacts;
      }
    });
  });
});

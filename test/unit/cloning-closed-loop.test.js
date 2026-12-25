import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const CloningOperations = require('../../src/renderer/modules/CloningOperations');
const PrimerDesigner = require('../../src/renderer/modules/PrimerDesigner');
const CloningStrategyPlanner = require('../../src/renderer/modules/cloning/CloningStrategyPlanner');
const ClosedLoopRefiner = require('../../src/renderer/modules/cloning/ClosedLoopRefiner');
const CloningService = require('../../src/renderer/modules/chat/services/CloningService');

// Deterministic well-balanced pseudo-random DNA generator (avoids accidental homopolymers & sites)
const makeDna = (length, seed = 101) => {
  let state = ((seed * 2654435761) % 2147483648) | 0 || 1;
  const bases = 'ACGT';
  let out = '';
  for (let i = 0; i < length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state |= 0;
    out += bases[(state >>> 7) % 4];
  }
  return out;
};

// Build a clean coding sequence (ATG + sense codons + TAA) free of internal stop codons
const makeCds = (codonCount, seed = 17, forbiddenMotifs = []) => {
  const safeCodons = [
    'GCT', 'GCC', 'GCA', 'GCG', 'CGT', 'CGC', 'AAC', 'GAT', 'GAC', 'TGC',
    'CAG', 'GAA', 'GAG', 'GGT', 'GGC', 'CAT', 'CAC', 'ATC', 'CTG', 'AAA',
    'AAG', 'TTC', 'CCG', 'CCA', 'AGC', 'TCT', 'ACC', 'ACG', 'TGG', 'TAC', 'GTG', 'GTT',
  ];
  let state = seed * 1103515245 + 12345;
  let seq = 'ATG';
  for (let i = 0; i < codonCount - 2; i++) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    let codon = safeCodons[(state >>> 16) % safeCodons.length];
    // Prevent accidentally forming a forbidden motif at the tail
    const trial = seq + codon;
    if (forbiddenMotifs.some(m => trial.slice(-12).includes(m))) {
      codon = safeCodons[((state >>> 16) + 7) % safeCodons.length];
    }
    seq += codon;
  }
  return seq + 'TAA';
};

// Strip any accidental occurrence of given 6-bp sites from background vector DNA
const scrubSites = (seq, motifs) => {
  let out = seq;
  for (const m of motifs) {
    const rc = CloningOperations.reverseComplement(m);
    for (const pat of [m, rc]) {
      let idx = out.indexOf(pat);
      while (idx !== -1) {
        const replacement = pat[0] === 'A' ? 'C' : 'A';
        out = out.slice(0, idx) + replacement + out.slice(idx + 1);
        idx = out.indexOf(pat);
      }
    }
  }
  return out;
};

describe('CloningStrategyPlanner & Domestication', () => {
  const forbidden = ['GAATTC', 'CTCGAG', 'GGATCC', 'AAGCTT', 'GGTCTC', 'CGTCTC', 'GAAGAC'];
  const vecBg1 = scrubSites(makeDna(600, 11), forbidden);
  const vecBg2 = scrubSites(makeDna(600, 12), forbidden);
  const vectorSeq = vecBg1 + 'GAATTC' + 'ACGTACGTACGT' + 'CTCGAG' + 'TTTTCCCC' + 'GGATCC' + 'GGGGAAAA' + 'AAGCTT' + vecBg2;
  const insertSeq = makeCds(120, 21, forbidden);

  it('profiles vector MCS/unique cutters and ranks cloning strategies', () => {
    const plan = CloningStrategyPlanner.planStrategy({
      vector: {
        sequence: vectorSeq,
        topology: 'circular',
        features: [{ type: 'rep_origin', name: 'ColE1', start: 50, end: 400, strand: 1 }],
      },
      insert: { sequence: insertSeq },
    });
    expect(plan.success).toBe(true);
    expect(plan.vectorProfile.mcsRegion).not.toBeNull();
    expect(plan.vectorProfile.usableUniqueCutters).toEqual(expect.arrayContaining(['EcoRI', 'XhoI', 'BamHI', 'HindIII']));
    expect(plan.strategies.some(s => s.method === 'restriction_insertion' && s.feasible)).toBe(true);
    expect(plan.strategies.some(s => s.method === 'nebuilder' && s.feasible)).toBe(true);
  });

  it('domesticates internal BsaI and EcoRI sites via minimal synonymous mutations while preserving 100% protein identity', () => {
    const baseCds = makeCds(90, 31, ['GGTCTC', 'GAATTC']);
    // Inject an in-frame BsaI (GGT CTC = Gly-Leu) and EcoRI (GAA TTC = Glu-Phe)
    const dirtyCds = baseCds.slice(0, 60) + 'GGTCTC' + baseCds.slice(66, 120) + 'GAATTC' + baseCds.slice(126);
    const originalProtein = CloningStrategyPlanner.translateDNA(dirtyCds, 0);

    const dom = CloningStrategyPlanner.domesticateSequence(dirtyCds, ['BsaI', 'EcoRI'], { host: 'ecoli' });
    expect(dom.success).toBe(true);
    expect(dom.remainingSiteCount).toBe(0);
    expect(dom.proteinPreserved).toBe(true);
    expect(dom.mutationCount).toBeGreaterThanOrEqual(2);
    expect(CloningStrategyPlanner.translateDNA(dom.domesticatedSequence, 0)).toBe(originalProtein);
  });
});

describe('Closed-Loop Autonomous Cloning Design -> Simulation -> Verification -> Refinement', () => {
  const mcsEnzymes = ['GAATTC', 'CTCGAG', 'GGATCC', 'AAGCTT', 'GGTCTC', 'CGTCTC', 'GAAGAC'];
  const baseVec =
    scrubSites(makeDna(700, 41), mcsEnzymes) +
    'GAATTC' +
    'ATGCTAGCTAGC' +
    'CTCGAG' +
    'TACGTACGTACG' +
    'GGATCC' +
    'CGTACGTACGTA' +
    'AAGCTT' +
    scrubSites(makeDna(700, 42), mcsEnzymes);

  it('Case 1 (Internal restriction site conflict): detects INTERNAL_ENZYME_SITE and automatically switches enzymes to pass all gates', () => {
    const cleanCds = makeCds(110, 51, mcsEnzymes);
    // Inject internal EcoRI site into insert while requesting EcoRI + XhoI!
    const insertWithEcoRI = cleanCds.slice(0, 90) + 'GAATTC' + cleanCds.slice(96);
    const expectedProtein = CloningStrategyPlanner.translateDNA(insertWithEcoRI, 0).replace(/\*$/, '');

    const result = ClosedLoopRefiner.run({
      vector: {
        name: 'pTestMCS',
        sequence: baseVec,
        topology: 'circular',
        features: [{ type: 'rep_origin', name: 'ColE1', start: 50, end: 400, strand: 1 }],
      },
      insert: { name: 'geneEco', sequence: insertWithEcoRI },
      method: 'restriction_insertion',
      enzymes: ['EcoRI', 'XhoI'],
      expectedProtein,
      maxIterations: 6,
    });

    expect(result.success).toBe(true);
    expect(result.repaired).toBe(true);
    expect(result.totalIterations).toBeGreaterThanOrEqual(2);
    expect(result.iterations[0].diagnostics).toContain('INTERNAL_ENZYME_SITE');
    expect(result.verification.passed).toBe(true);
    expect(result.construct.topology).toBe('circular');
    expect(result.verification.recommendedDiagnosticDigest).toBeTruthy();
  });

  it('Case 2 (Restriction cloning infeasible): automatically escalates to NEBuilder HiFi seamless assembly and passes verification', () => {
    // Vector has NO common MCS cutters at all!
    const bareVec = scrubSites(makeDna(1500, 61), [
      'GAATTC', 'GGATCC', 'AAGCTT', 'CTCGAG', 'CATATG', 'CCATGG', 'GCTAGC', 'TCTAGA',
      'GTCGAC', 'ACTAGT', 'GCGGCCGC', 'GGTACC', 'GAGCTC', 'CTGCAG', 'ACCGGT', 'AGATCT',
      'ATCGAT', 'ACGCGT', 'GCATGC', 'CCTAGG', 'TTAATTAA', 'CCTGCAGG', 'GGCGCGCC', 'GATATC', 'CCCGGG',
    ]);
    const insertSeq = makeCds(100, 62, mcsEnzymes);
    const expectedProtein = CloningStrategyPlanner.translateDNA(insertSeq, 0).replace(/\*$/, '');

    const result = ClosedLoopRefiner.run({
      vector: { name: 'pBare', sequence: bareVec, topology: 'circular' },
      insert: { name: 'geneBare', sequence: insertSeq },
      method: 'restriction_insertion',
      enzymes: ['EcoRI', 'XhoI'],
      expectedProtein,
      allowStrategyFallback: true,
      maxIterations: 6,
    });

    expect(result.success).toBe(true);
    expect(result.strategyEscalated).toBe(true);
    expect(result.method).toBe('nebuilder');
    expect(result.verification.passed).toBe(true);
  });

  it('Case 3 (N-terminal fusion frameshift): detects FRAMESHIFT_AT_JUNCTION and automatically pads 5-prime junction to restore exact reading frame', () => {
    // Place an N-terminal His-tag sequence ending 1 nt out of frame right before insertionPosition
    const hisTag = 'ATGCACCACCACCACCACCAC' + 'A'; // 21 + 1 = 22 nt (offset by +1!)
    const pre = scrubSites(makeDna(600, 71), mcsEnzymes);
    const post = scrubSites(makeDna(700, 72), mcsEnzymes);
    const vecWithTag = pre + hisTag + post;
    const insertionPosition = pre.length + hisTag.length + 1;

    const insertSeq = makeCds(100, 73, mcsEnzymes);
    const insertProt = CloningStrategyPlanner.translateDNA(insertSeq, 0).replace(/\*$/, '');

    const result = ClosedLoopRefiner.run({
      vector: { name: 'pHisTag', sequence: vecWithTag, topology: 'circular' },
      insert: { name: 'geneFusion', sequence: insertSeq },
      method: 'nebuilder',
      insertionPosition,
      fusionLeadingSeq: hisTag,
      expectedProtein: insertProt,
      maxIterations: 6,
    });

    expect(result.success).toBe(true);
    expect(result.repaired).toBe(true);
    expect(result.iterations[0].diagnostics).toContain('FRAMESHIFT_AT_JUNCTION');
    expect(result.verification.passed).toBe(true);
    // Independently confirm the simulated construct translates both His-tag and insert in-frame!
    const tagIdx = result.construct.sequence.indexOf(hisTag);
    expect(tagIdx).toBeGreaterThanOrEqual(0);
    const translated = CloningStrategyPlanner.translateDNA(result.construct.sequence.slice(tagIdx), 0);
    expect(translated.startsWith('MHHHHHH')).toBe(true);
    expect(translated).toContain(insertProt);
  });

  it('Case 4 (Golden Gate palindromic overhang + internal BsaI site): detects both faults, domesticates insert, replaces overhangs, and achieves 100% fidelity', () => {
    const cleanCds = makeCds(100, 81, ['GGTCTC']);
    const insertWithBsaI = cleanCds.slice(0, 90) + 'GGTCTC' + cleanCds.slice(96);
    const expectedProtein = CloningStrategyPlanner.translateDNA(insertWithBsaI, 0).replace(/\*$/, '');
    const vecClean = scrubSites(makeDna(1400, 82), ['GGTCTC']);

    const result = ClosedLoopRefiner.run({
      vector: { name: 'pGG', sequence: vecClean, topology: 'circular' },
      insert: { name: 'geneGG', sequence: insertWithBsaI },
      method: 'golden_gate',
      ggEnzyme: 'BsaI',
      ggOverhangs: ['AATT', 'GATC'], // Both are palindromic!
      expectedProtein,
      allowDomestication: true,
      maxIterations: 6,
    });

    expect(result.success).toBe(true);
    expect(result.repaired).toBe(true);
    expect(result.domestication.length).toBeGreaterThanOrEqual(1);
    expect(result.construct.residualSiteCount).toBe(0);
    expect(result.construct.palindromicOverhangs).toHaveLength(0);
    expect(result.construct.fidelityScore).toBe(100);
    expect(result.verification.passed).toBe(true);
  });

  it('Case 5 (C-terminal fusion premature stop codon): strips native stop codon to keep continuous fusion ORF', () => {
    const vecClean = scrubSites(makeDna(1400, 91), mcsEnzymes);
    const insertSeq = makeCds(95, 92, mcsEnzymes); // ends with TAA
    const trailingTag = 'GGCGGCAGCCACCACCACCACCACCACTGA'; // GGS-His6*
    const insertNoStopProt = CloningStrategyPlanner.translateDNA(insertSeq.slice(0, -3), 0);
    const expectedFusionProt = insertNoStopProt + 'GGSHHHHHH';

    // Put trailingTag right at insertionPosition so insert is fused upstream of it
    const pos0 = 600;
    const vecWithCtag = vecClean.slice(0, pos0) + trailingTag + vecClean.slice(pos0);

    const result = ClosedLoopRefiner.run({
      vector: { name: 'pCTag', sequence: vecWithCtag, topology: 'circular' },
      insert: { name: 'geneCterm', sequence: insertSeq },
      method: 'nebuilder',
      insertionPosition: pos0 + 1,
      fusionTrailingSeq: trailingTag,
      expectedProtein: expectedFusionProt,
      stripStopCodon: false, // Intentionally omit stripStopCodon so verification catches PREMATURE_STOP_CODON!
      maxIterations: 6,
    });

    expect(result.success).toBe(true);
    expect(result.repaired).toBe(true);
    expect(result.iterations[0].diagnostics).toContain('PREMATURE_STOP_CODON');
    expect(result.verification.passed).toBe(true);
  });

  it('Case 6 (End-to-end CloningService + CloningArtifactStore + openInBrowser): persists constructId, verifies, exports GenBank, and loads into PlasmidView', async () => {
    let plasmidOpened = false;
    const mockApp = {
      currentChromosome: 'pVec',
      currentSequence: { pVec: baseVec },
      currentAnnotations: { pVec: [{ type: 'rep_origin', name: 'ColE1', start: 50, end: 400, strand: 1 }] },
      sourceFeatures: { pVec: { topology: 'circular' } },
      plasmidView: {
        active: false,
        setOpen(open) {
          this.active = Boolean(open);
          plasmidOpened = this.active;
          return this.active;
        },
      },
      selectChromosome(chr) {
        this.currentChromosome = chr;
      },
    };

    const service = new CloningService(mockApp, null);
    const insertSeq = makeCds(90, 99, mcsEnzymes);

    const res = await service.designAndVerifyCloning({
      insertSequence: insertSeq,
      insertName: 'gfp',
      method: 'auto',
    });

    expect(res.success).toBe(true);
    expect(res.constructId).toMatch(/^cst_/);
    expect(res.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(res.verification.passed).toBe(true);

    // Retrieve stored construct in GenBank format
    const fetched = await service.getCloningConstruct({ constructId: res.constructId, format: 'genbank' });
    expect(fetched.success).toBe(true);
    expect(fetched.genbank).toContain('LOCUS');
    expect(fetched.genbank).toContain('circular');

    // Re-run independent verifyCloningConstruct by constructId
    const verified = await service.verifyCloningConstruct({ constructId: res.constructId });
    expect(verified.passed).toBe(true);

    // Load construct into genome browser & open PlasmidView
    const opened = await service.openConstructInTab({ constructId: res.constructId, openPlasmidView: true });
    expect(opened.success).toBe(true);
    expect(plasmidOpened).toBe(true);
    expect(mockApp.currentSequence[opened.recordKey]).toHaveLength(res.constructLength);
    expect(mockApp.sourceFeatures[opened.recordKey].topology).toBe('circular');

    // List constructs
    const listed = await service.listCloningConstructs();
    expect(listed.total).toBeGreaterThanOrEqual(1);
    expect(listed.constructs[0].constructId).toBe(res.constructId);
  });

  it('PrimerDesigner.designPrimerCandidates ranks multiple pairs and filters severe 3-prime hetero-dimers', () => {
    const seq = makeCds(150, 123);
    const candidates = PrimerDesigner.designPrimerCandidates(seq, { topN: 5 });
    expect(candidates.length).toBeGreaterThanOrEqual(2);
    expect(candidates[0].designScore).toBeLessThanOrEqual(candidates[1].designScore);
    expect(candidates[0].heteroDimer).toBeDefined();
  });
});

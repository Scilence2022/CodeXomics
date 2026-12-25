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

  it('Case 7 (Multi-part 3-fragment Golden Gate): domesticates internal BsaI site in part 2, simulates all PCRs + 4-part assembly, and passes verification', async () => {
    const vecClean = scrubSites(makeDna(1400, 131), ['GGTCTC', 'CGTCTC', 'GAAGAC']);
    const part1 = makeCds(60, 132, ['GGTCTC', 'CGTCTC', 'GAAGAC']);
    const rawPart2 = makeCds(70, 133, ['GGTCTC', 'CGTCTC', 'GAAGAC']);
    // Inject internal BsaI site into part 2!
    const part2Dirty = rawPart2.slice(0, 60) + 'GGTCTC' + rawPart2.slice(66);
    const part2OrigProt = CloningStrategyPlanner.translateDNA(part2Dirty, 0);
    const part3 = makeCds(55, 134, ['GGTCTC', 'CGTCTC', 'GAAGAC']);

    const mockApp = {
      currentChromosome: 'pDestGG',
      currentSequence: { pDestGG: vecClean },
      currentAnnotations: { pDestGG: [{ type: 'rep_origin', name: 'ColE1', start: 50, end: 400, strand: 1 }] },
      sourceFeatures: { pDestGG: { topology: 'circular' } },
    };
    const service = new CloningService(mockApp, null);

    const res = await service.designAndVerifyCloning({
      method: 'golden_gate',
      ggEnzyme: 'BsaI',
      parts: [
        { name: 'promoter_part', sequence: part1 },
        { name: 'cds_part', sequence: part2Dirty },
        { name: 'terminator_part', sequence: part3 },
      ],
      allowDomestication: true,
    });

    expect(res.success).toBe(true);
    expect(res.method).toBe('golden_gate');
    expect(res.partCount).toBe(3);
    expect(res.constructId).toMatch(/^cst_/);
    expect(res.domestication.length).toBeGreaterThanOrEqual(1);
    expect(res.partPrimers).toHaveLength(3); // 1 primer pair per insert part
    expect(res.verification.passed).toBe(true);
    // Confirm domesticated part 2 preserved 100% amino acid identity
    const savedRecord = service.store.get(res.constructId);
    expect(savedRecord.topology).toBe('circular');
    expect(savedRecord.sequence).not.toContain('GGTCTC');
    expect(savedRecord.sequence).not.toContain(CloningOperations.reverseComplement('GGTCTC'));
    expect(CloningStrategyPlanner.translateDNA(res.domestication[0].domesticatedSequence || part2Dirty, 0)).toBe(
      part2OrigProt
    );
  });

  it('Case 8 (Closed-loop Site-Directed Mutagenesis): resolves amino-acid mutation shorthand (e.g. K15A), designs Q5 primers, simulates circular SDM, and verifies exact mutant', async () => {
    const pre = scrubSites(makeDna(500, 141), mcsEnzymes);
    const cds = makeCds(100, 142, mcsEnzymes);
    // Ensure residue 15 (1-based codon index 15 => nt offset 14*3 = 42) is Lysine ('AAA')
    const cdsWithK15 = cds.slice(0, 42) + 'AAA' + cds.slice(45);
    const post = scrubSites(makeDna(600, 143), mcsEnzymes);
    const plasmid = pre + cdsWithK15 + post;
    const cdsStart = pre.length + 1;
    const cdsEnd = pre.length + cdsWithK15.length;

    const wtProt = CloningStrategyPlanner.translateDNA(cdsWithK15, 0);
    expect(wtProt[14]).toBe('K');

    const mockApp = {
      currentChromosome: 'pWt',
      currentSequence: { pWt: plasmid },
      currentAnnotations: {
        pWt: [
          { type: 'rep_origin', name: 'ColE1', start: 30, end: 350, strand: 1 },
          { type: 'CDS', name: 'targetGene', start: cdsStart, end: cdsEnd, strand: 1 },
        ],
      },
      sourceFeatures: { pWt: { topology: 'circular' } },
    };
    const service = new CloningService(mockApp, null);

    const res = await service.designAndVerifyCloning({
      method: 'mutagenesis',
      mutationSpec: {
        aaMutation: 'K15A',
        cdsStart,
        cdsEnd,
        strand: 1,
      },
      host: 'ecoli',
    });

    expect(res.success).toBe(true);
    expect(res.method).toBe('mutagenesis');
    expect(res.exactMutantMatch).toBe(true);
    expect(res.mutation.aaMutation).toBe('K15A');
    expect(res.primers.forward.sequence.length).toBeGreaterThanOrEqual(18);
    expect(res.primers.reverse.sequence.length).toBeGreaterThanOrEqual(18);
    expect(res.verification.passed).toBe(true);

    // Independently check translated protein in saved mutant construct
    const savedMutant = service.store.get(res.constructId);
    expect(savedMutant.sequence.length).toBe(plasmid.length);
    // Circular rotation-invariant check: locate pre.slice(-24) then translate CDS
    const doubled = savedMutant.sequence + savedMutant.sequence;
    const anchorIdx = doubled.indexOf(pre.slice(-24));
    expect(anchorIdx).toBeGreaterThanOrEqual(0);
    const mutantCds = doubled.slice(anchorIdx + 24, anchorIdx + 24 + cdsWithK15.length);
    const mutantProt = CloningStrategyPlanner.translateDNA(mutantCds, 0);
    expect(mutantProt[14]).toBe('A');
    expect(mutantProt.slice(0, 14) + 'K' + mutantProt.slice(15)).toBe(wtProt);
  });

  it('Case 9 (Colony PCR & Sanger Verification Primers + Sidecar Persistence + Auto-Primer Registration)', async () => {
    const savedPrimers = [];
    const sidecarStore = new Map();
    const mockApp = {
      currentChromosome: 'pVec2',
      currentSequence: { pVec2: baseVec },
      currentAnnotations: { pVec2: [{ type: 'rep_origin', name: 'ColE1', start: 50, end: 400, strand: 1 }] },
      sourceFeatures: { pVec2: { topology: 'circular' } },
      primerManager: {
        addPrimer(entry) {
          savedPrimers.push(entry);
        },
      },
      sidecarManager: {
        async set(filePath, key, data) {
          sidecarStore.set(`${filePath}::${key}`, JSON.stringify(data));
        },
        async get(filePath, key) {
          const k = `${filePath}::${key}`;
          return sidecarStore.has(k) ? JSON.parse(sidecarStore.get(k)) : null;
        },
      },
      selectChromosome(chr) {
        this.currentChromosome = chr;
      },
    };

    const service = new CloningService(mockApp, null);
    const insertSeq = makeCds(180, 151, mcsEnzymes); // 540 bp insert

    const res = await service.designAndVerifyCloning({
      insertSequence: insertSeq,
      insertName: 'lacZ_frag',
      method: 'nebuilder',
    });

    expect(res.success).toBe(true);
    expect(res.verificationPrimers).toBeTruthy();
    expect(res.verificationPrimers.colonyPcrPairs.length).toBeGreaterThanOrEqual(1);
    expect(res.verificationPrimers.sangerPrimers.length).toBeGreaterThanOrEqual(2);

    // Verify dedicated design_verification_primers tool with emptyVector comparison
    const vp = await service.designVerificationPrimers({
      constructId: res.constructId,
      emptyVector: { chromosome: 'pVec2' },
    });
    expect(vp.success).toBe(true);
    const junctionPair = vp.colonyPcrPairs.find(p => p.label.includes('Junction Colony PCR'));
    expect(junctionPair).toBeDefined();
    expect(junctionPair.expectedConstructBandBp).toBeGreaterThan(150);
    expect(junctionPair.expectedEmptyVectorBandBp).toBe(0); // Empty vector produces NO band!

    // openInBrowser should auto-save cloning primers into primerManager
    const opened = await service.openConstructInTab({ constructId: res.constructId, openPlasmidView: false });
    expect(opened.success).toBe(true);
    expect(opened.savedPrimerCount).toBe(2);
    expect(savedPrimers).toHaveLength(2);

    // Sidecar persistence round-trip into a fresh CloningArtifactStore
    const CloningArtifactStore = require('../../src/renderer/modules/cloning/CloningArtifactStore');
    const persisted = await service.store.persistToSidecar('/tmp/mock-cloning-sidecar.json');
    expect(persisted).toBe(true);
    const freshStore = new CloningArtifactStore({ sidecarManager: mockApp.sidecarManager });
    const loadedCount = await freshStore.loadFromSidecar('/tmp/mock-cloning-sidecar.json');
    expect(loadedCount).toBeGreaterThanOrEqual(1);
    expect(freshStore.get(res.constructId)?.sha256).toBe(res.sha256);
  });

  it('Case 10 (Closed-Loop CRISPR sgRNA Oligo Annealing): designs pX330 BbsI overhangs + 5-prime G, simulates duplex annealing & circular ligation, and eliminates BbsI sites', async () => {
    // Construct a realistic pX330-like BbsI cassette:
    //   [U6 promoter] + CACC + [2nt] + GTCTTC (BbsI rc, cuts 2/6 nt upstream into CACC!) + stuffer + GAAGAC (BbsI fwd, cuts 2/6 nt downstream into GTTT!) + [2nt] + GTTT + [gRNA scaffold]
    const bbsForbidden = ['GAAGAC', 'GTCTTC'];
    const u6Flank = scrubSites(makeDna(600, 161), bbsForbidden);
    const stuffer = scrubSites(makeDna(120, 162), bbsForbidden);
    const scaffoldFlank = scrubSites(makeDna(600, 163), bbsForbidden);
    const pX330Mock = u6Flank + 'CACC' + 'GG' + 'GTCTTC' + stuffer + 'GAAGAC' + 'TT' + 'GTTT' + scaffoldFlank;

    // 20-nt spacer starting with T (so prependGForU6 should prepend 'G')
    const spacer = 'TCAGTGCTACGATCGTACGA';

    const mockApp = {
      currentChromosome: 'pX330_mock',
      currentSequence: { pX330_mock: pX330Mock },
      currentAnnotations: { pX330_mock: [{ type: 'rep_origin', name: 'ColE1', start: 40, end: 380, strand: 1 }] },
      sourceFeatures: { pX330_mock: { topology: 'circular' } },
    };
    const service = new CloningService(mockApp, null);

    const res = await service.designAndVerifyCloning({
      method: 'oligo_annealing',
      spacerSequence: spacer,
      insertName: 'sgTP53',
      enzymes: ['BbsI'],
      prependGForU6: true,
    });

    expect(res.success).toBe(true);
    expect(res.method).toBe('oligo_annealing');
    expect(res.prependedG).toBe(true);
    expect(res.primers.forward.sequence).toBe(`CACCG${spacer}`);
    expect(res.primers.reverse.sequence).toBe(`AAAC${CloningOperations.reverseComplement(`G${spacer}`)}`);
    expect(res.verification.passed).toBe(true);

    // Independently check the circular construct has exact seamless U6 -> CACC + G + spacer + GTTT junction and 0 BbsI sites!
    const saved = service.store.get(res.constructId);
    const doubled = saved.sequence + saved.sequence;
    expect(doubled).toContain(`${u6Flank.slice(-16)}CACCG${spacer}GTTT${scaffoldFlank.slice(0, 16)}`);
    expect(CloningOperations.findCuts(saved.sequence, ['BbsI'], CloningOperations.enzymeDatabase(), { topology: 'circular' })).toHaveLength(0);

    // Export bench protocol for oligo_annealing
    const proto = await service.exportCloningProtocol({ constructId: res.constructId, format: 'all' });
    expect(proto.success).toBe(true);
    expect(proto.markdown).toContain('T4 Polynucleotide Kinase');
    expect(proto.csvOligoSheet).toContain(`CACCG${spacer}`);
  });

  it('Case 11 (Wet-Lab Protocol & Oligo Order Sheet Export): calculates exact ng/pmol stoichiometries, PCR cycling, KLD/rSAP mitigations, and CSV order sheet', async () => {
    const mockApp = {
      currentChromosome: 'pVecProto',
      currentSequence: { pVecProto: baseVec },
      currentAnnotations: { pVecProto: [{ type: 'rep_origin', name: 'ColE1', start: 50, end: 400, strand: 1 }] },
      sourceFeatures: { pVecProto: { topology: 'circular' } },
    };
    const service = new CloningService(mockApp, null);
    const insertSeq = makeCds(200, 171, mcsEnzymes); // 600 bp

    const res = await service.designAndVerifyCloning({
      insertSequence: insertSeq,
      insertName: 'mCherry',
      method: 'nebuilder',
    });
    expect(res.success).toBe(true);

    const proto = await service.exportCloningProtocol({
      constructId: res.constructId,
      format: 'all',
      vectorMassNg: 50,
    });
    expect(proto.success).toBe(true);
    expect(proto.stoichiometry.vectorMassNg).toBe(50);
    // Expected insert ng at 1:2 molar ratio = 50 * 2 * (600 / baseVec.length)
    const expectedNg = Number((50 * 2 * (insertSeq.length / baseVec.length)).toFixed(1));
    expect(proto.stoichiometry.insertMassNg).toBeCloseTo(expectedNg, 1);
    expect(proto.steps.length).toBe(3);
    expect(proto.markdown).toContain('NEBuilder HiFi');
    expect(proto.markdown).toContain('Oligo Order Sheet');
    expect(proto.csvOligoSheet).toContain('Name,Sequence_5_to_3,Length_nt');
    expect(proto.oligoCount).toBeGreaterThanOrEqual(4); // 2 cloning primers + verification primers

    const csvOnly = await service.exportCloningProtocol({ constructId: res.constructId, format: 'csv' });
    expect(csvOnly.csvOligoSheet).toBe(proto.csvOligoSheet);
  });

  it('Case 12 (Multi-Agent Routing): routes all cloning & primer-dimer tools cleanly to AnalysisAgent', () => {
    const MultiAgentSystem = require('../../src/renderer/modules/MultiAgentSystem');
    const cloningTools = [
      'check_primer_dimer',
      'plan_cloning_strategy',
      'design_cloning_primers',
      'design_verification_primers',
      'simulate_cloning',
      'verify_cloning_construct',
      'design_and_verify_cloning',
      'domesticate_sequence',
      'export_cloning_protocol',
      'list_cloning_constructs',
      'get_cloning_construct',
      'open_construct_in_tab',
    ];
    for (const tool of cloningTools) {
      expect(MultiAgentSystem.prototype.isSpecializedAgent.call({}, 'AnalysisAgent', tool)).toBe(true);
    }
  });

  it('Case 13 (Off-Target PCR Auto-Repair): detects OFF_TARGET_AMPLICON on a paralogous template and automatically extends primer length to achieve single-amplicon specificity', () => {
    const insertSeq = makeCds(110, 181, mcsEnzymes);
    // Construct a template containing BOTH the true gene AND a paralog sharing the exact first 21 nt and last 21 nt!
    // At minPrimerLength=18..20, primers amplify BOTH loci (OFF_TARGET_AMPLICON); extending past 21 nt escapes the repeat!
    const paralogInner = makeDna(240, 182);
    const paralog = insertSeq.slice(0, 21) + paralogInner + insertSeq.slice(-21);
    const genomeTemplate = makeDna(300, 183) + insertSeq + makeDna(400, 184) + paralog + makeDna(300, 185);
    const expectedProtein = CloningStrategyPlanner.translateDNA(insertSeq, 0).replace(/\*$/, '');

    const result = ClosedLoopRefiner.run({
      vector: {
        name: 'pVecOffTarget',
        sequence: baseVec,
        topology: 'circular',
        features: [{ type: 'rep_origin', name: 'ColE1', start: 50, end: 400, strand: 1 }],
      },
      insert: { name: 'targetCopy', sequence: insertSeq },
      pcrTemplate: { name: 'chrWithParalog', sequence: genomeTemplate, topology: 'linear' },
      method: 'nebuilder',
      expectedProtein,
      minPrimerLength: 18,
      maxPrimerLength: 28,
      maxIterations: 8,
    });

    expect(result.success).toBe(true);
    expect(result.repaired).toBe(true);
    expect(result.iterations[0].diagnostics).toContain('OFF_TARGET_AMPLICON');
    expect(result.pcrAmplicon.offTargetAmplicons).toHaveLength(0);
    expect(result.pcrAmplicon.ampliconCount).toBe(1);
    expect(result.verification.passed).toBe(true);
  });

  it('Case 14 (Closed-Loop Gateway BP -> LR): designs attB1/attB2 primers, simulates BP into pDONR Entry Clone, LR into pDEST Expression Clone, and exports Gateway protocols', async () => {
    // Build realistic pDONR (attP1...ccdB...attP2) and pDEST (attR1...ccdB...attR2) plasmids matching CloningOperations cores
    const p1Arm = makeDna(CloningOperations.P1L_ARM + 20, 191);
    const p2Arm = makeDna(CloningOperations.P2L_ARM + 20, 192);
    const ccdB = makeDna(300, 193);
    const pDonrBackbone = makeDna(800, 194);
    const pDonrSeq =
      p1Arm +
      CloningOperations.CORE1 +
      ccdB +
      CloningOperations.reverseComplement(CloningOperations.CORE2) +
      p2Arm +
      pDonrBackbone;

    const r1Arm = makeDna(110, 195);
    const r2Arm = makeDna(110, 196);
    const pDestBackbone = makeDna(900, 197);
    const pDestSeq =
      r1Arm +
      CloningOperations.CORE1 +
      ccdB +
      CloningOperations.reverseComplement(CloningOperations.CORE2) +
      r2Arm +
      pDestBackbone;

    const insertSeq = makeCds(90, 198, mcsEnzymes);
    const expectedProtein = CloningStrategyPlanner.translateDNA(insertSeq, 0).replace(/\*$/, '');

    const mockApp = {
      currentChromosome: 'pDONR221',
      currentSequence: { pDONR221: pDonrSeq, pDEST17: pDestSeq },
      currentAnnotations: {
        pDONR221: [{ type: 'rep_origin', name: 'ColE1', start: pDonrSeq.length - 500, end: pDonrSeq.length - 100, strand: 1 }],
        pDEST17: [{ type: 'rep_origin', name: 'ColE1', start: pDestSeq.length - 500, end: pDestSeq.length - 100, strand: 1 }],
      },
      sourceFeatures: { pDONR221: { topology: 'circular' }, pDEST17: { topology: 'circular' } },
    };
    const service = new CloningService(mockApp, null);

    // Step 1: Gateway BP (insert -> Entry Clone in pDONR221)
    const bp = await service.designAndVerifyCloning({
      vector: { chromosome: 'pDONR221' },
      insert: { name: 'egfp', sequence: insertSeq },
      method: 'gateway_bp',
      expectedProtein,
    });
    expect(bp.success).toBe(true);
    expect(bp.method).toBe('gateway_bp');
    expect(bp.primers.forward.fivePrimeTail).toContain('ACAAGTTTGTACAAAAAAGCAGGCT');
    expect(bp.primers.reverse.fivePrimeTail).toContain('ACCACTTTGTACAAGAAAGCTGGGT');
    expect(bp.verification.passed).toBe(true);

    const bpProto = await service.exportCloningProtocol({ constructId: bp.constructId, format: 'all' });
    expect(bpProto.markdown).toContain('BP Clonase II');
    expect(bpProto.markdown).toContain('PEG');

    // Step 2: Gateway LR (Entry Clone constructId -> Expression Clone in pDEST17)
    const lr = await service.designAndVerifyCloning({
      vector: { chromosome: 'pDEST17' },
      insert: { constructId: bp.constructId },
      method: 'gateway_lr',
      expectedProtein,
    });
    expect(lr.success).toBe(true);
    expect(lr.method).toBe('gateway_lr');
    expect(lr.verification.passed).toBe(true);

    const lrProto = await service.exportCloningProtocol({ constructId: lr.constructId, format: 'markdown' });
    expect(lrProto.markdown).toContain('LR Clonase II');
  });

  it('Case 15 (Cross-Surface MCP, CLI, and Side-Effect Parity): exposes all 12 cloning/dimer tools on MCP tools mode, keeps agent mode minimal, and classifies side effects accurately', () => {
    const ToolsIntegrator = require('../../src/mcp-tools/ToolsIntegrator');
    const { isReadOnlyToolName } = require('../../src/shared/tool-side-effects');
    const integrator = new ToolsIntegrator({});

    const expectedReadOnly = [
      'check_primer_dimer',
      'plan_cloning_strategy',
      'design_cloning_primers',
      'design_verification_primers',
      'simulate_cloning',
      'verify_cloning_construct',
      'design_and_verify_cloning',
      'domesticate_sequence',
      'export_cloning_protocol',
      'list_cloning_constructs',
      'get_cloning_construct',
    ];
    for (const name of expectedReadOnly) {
      expect(Boolean(integrator.getToolByName(name)), `Expected MCP tools mode to expose ${name}`).toBe(true);
      expect(isReadOnlyToolName(name), `Expected ${name} to be read-only for CLI`).toBe(true);
    }
    expect(Boolean(integrator.getToolByName('open_construct_in_tab'))).toBe(true);
    expect(isReadOnlyToolName('open_construct_in_tab')).toBe(false); // Mutates active browser view/primers
  });

  it('Case 16 (Direct filePath GenBank Resolution): resolves circular plasmid and complement-strand gene directly from two separate GenBank files without opening extra tabs', async () => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codexomics-cloning-'));
    try {
      // Build a circular GenBank vector file and a linear bacterial genome GenBank file with a minus-strand CDS
      const vecPath = path.join(tmpDir, 'mock_pBR322.gb');
      const genomePath = path.join(tmpDir, 'mock_ecoli.gbk');
      const targetCds = makeCds(110, 211, mcsEnzymes);
      const rcCds = CloningOperations.reverseComplement(targetCds);
      const flankL = makeDna(300, 212);
      const flankR = makeDna(300, 213);
      const genomeSeq = flankL + rcCds + flankR;
      const geneStart = flankL.length + 1;
      const geneEnd = flankL.length + rcCds.length;

      const vecGb = CloningOperations.toGenBank({
        name: 'pMock322',
        topology: 'circular',
        sequence: baseVec,
        features: [{ type: 'rep_origin', name: 'ColE1', start: 50, end: 400, strand: 1 }],
      });
      const genomeGb = [
        `LOCUS       MOCK_ECOLI              ${genomeSeq.length} bp    DNA     linear   BCT 01-JAN-2026`,
        'FEATURES             Location/Qualifiers',
        `     CDS             complement(${geneStart}..${geneEnd})`,
        '                     /gene="lysC"',
        '                     /product="aspartate kinase III"',
        'ORIGIN',
        `        1 ${genomeSeq.toLowerCase()}`,
        '//',
      ].join('\n');

      fs.writeFileSync(vecPath, vecGb, 'utf8');
      fs.writeFileSync(genomePath, genomeGb, 'utf8');

      // Empty browser (0 loaded files!) — CloningService resolves both directly from filePath!
      const emptyApp = { currentChromosome: null, currentSequence: {}, currentAnnotations: {}, sourceFeatures: {} };
      const service = new CloningService(emptyApp, null);

      const plan = await service.planCloningStrategy({
        vector: { filePath: vecPath },
        insert: { filePath: genomePath, geneName: 'lysC' },
      });
      expect(plan.success).toBe(true);
      expect(plan.vectorProfile.topology).toBe('circular');

      const expectedProt = CloningStrategyPlanner.translateDNA(targetCds, 0).replace(/\*$/, '');
      const res = await service.designAndVerifyCloning({
        vector: { filePath: vecPath },
        insert: { filePath: genomePath, geneName: 'lysC' },
        pcrTemplate: { filePath: genomePath },
        method: 'auto',
        expectedProtein: expectedProt,
      });
      expect(res.success).toBe(true);
      expect(res.verification.passed).toBe(true);
      expect(res.constructTopology).toBe('circular');
      expect(res.pcrAmplicon.ampliconCount).toBe(1);
      expect(res.pcrAmplicon.offTargetAmplicons).toHaveLength(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Case 17 (Workspace Tab Opening): openInBrowser dismisses welcome screen & updates tab title, and openConstructInTab opens source genome, source plasmid, and new construct Plasmid View tabs', async () => {
    const events = [];
    const mockApp = {
      currentChromosome: null,
      currentSequence: {},
      currentAnnotations: {},
      sourceFeatures: {},
      fileManager: {
        hasLoadedGenome: () => false,
        autoEnableTracksForFileType: ext => events.push(['tracks', ext]),
        updateLoadedFilesList: () => events.push(['loadedList']),
      },
      viewManager: {
        onGenomeLoaded: () => events.push(['viewLoaded']),
      },
      hideWelcomeScreen: () => events.push(['hideWelcome']),
      updateFileInfo: () => events.push(['updateFileInfo']),
      updateAppTitle: () => events.push(['updateAppTitle']),
      plasmidView: {
        active: false,
        setOpen(open) {
          this.active = Boolean(open);
          return this.active;
        },
      },
      selectChromosome(chr) {
        this.currentChromosome = chr;
      },
    };

    // 1. Test in-tab fallback UI hooks (when multi-tab IPC is not active)
    const service = new CloningService(mockApp, null);
    const saved = service.store.save({
      name: 'pBR322-lysC',
      sequence: baseVec,
      topology: 'circular',
      operation: 'nebuilder',
      primers: [{ role: 'forward', name: 'lysC_F', sequence: 'ATGCGTACGTACGTACGTAC', tm: 60 }],
      metadata: {
        sourceFiles: {
          insertFilePath: '/proj/genomes/ECOLI.gbk',
          vectorFilePath: '/proj/genomes/PBR322.gb',
        },
      },
    });
    const inTabRes = await service.openConstructInTab({ constructId: saved.constructId, newTab: false });
    expect(inTabRes.success).toBe(true);
    expect(inTabRes.plasmidViewOpened).toBe(true);
    expect(mockApp.currentGenomeName).toBe('pBR322-lysC');
    expect(events).toEqual(
      expect.arrayContaining([
        ['viewLoaded'],
        ['updateFileInfo'],
        ['hideWelcome'],
        ['tracks', '.gbk'],
        ['loadedList'],
        ['updateAppTitle'],
      ])
    );

    // 2. Test full multi-tab Electron orchestration (source genome + source plasmid + new construct Plasmid View tab)
    const createdTabs = [];
    const gatewayCalls = [];
    const switchedTabs = [];
    const writtenFiles = [];
    let blankActive = true;
    const multiTabChat = {
      services: {
        fileOperations: {
          async loadGenomeFile({ filePath }) {
            blankActive = false;
            createdTabs.push({ target: 'active_tab', filePath });
            return { success: true, filePath, genomeName: filePath.split('/').pop() };
          },
        },
      },
      async createGenomeTab({ filePath }) {
        const windowId = `win_${createdTabs.length + 2}`;
        createdTabs.push({ target: 'new_tab', windowId, filePath });
        return { success: true, windowId, filePath, genomeName: filePath.split('/').pop() };
      },
      async executeToolViaWorkspaceGateway(toolName, params) {
        gatewayCalls.push({ toolName, params });
        return { result: { success: true } };
      },
    };
    const multiTabApp = {
      fileManager: { hasLoadedGenome: () => !blankActive },
      cloningArtifactStore: service.store,
    };
    const prevIpc = globalThis.window?.ipcRenderer;
    const prevApi = globalThis.window?.electronAPI;
    globalThis.window = globalThis.window || {};
    globalThis.window.ipcRenderer = {
      invoke: async (channel, arg) => {
        if (channel === 'window-tabs:list') return { tabs: [] };
        if (channel === 'window-tabs:switch') {
          switchedTabs.push(arg);
          return { success: true };
        }
        return { success: true };
      },
      send: () => {},
    };
    globalThis.window.electronAPI = {
      writeFile: async (filePath, content) => {
        writtenFiles.push({ filePath, length: content.length });
        return { success: true, filePath };
      },
    };
    try {
      const multiSvc = new CloningService(multiTabApp, multiTabChat);
      const multiRes = await multiSvc.openConstructInTab({
        constructId: saved.constructId,
        openPlasmidView: true,
        openSourceFiles: true,
        newTab: true,
      });
      expect(multiRes.success).toBe(true);
      expect(multiRes.plasmidViewOpened).toBe(true);
      expect(multiRes.filePath).toBe('/proj/plasmids/pBR322-lysC.gbk');
      expect(writtenFiles[0].filePath).toBe('/proj/plasmids/pBR322-lysC.gbk');
      expect(createdTabs.map(t => t.filePath)).toEqual([
        '/proj/genomes/ECOLI.gbk',
        '/proj/genomes/PBR322.gb',
        '/proj/plasmids/pBR322-lysC.gbk',
      ]);
      const plasmidModeCalls = gatewayCalls.filter(
        c => c.toolName === 'set_display_mode' && c.params.mode === 'plasmid'
      );
      expect(plasmidModeCalls).toHaveLength(2); // Both source PBR322.gb AND new pBR322-lysC.gbk open in Plasmid View!
      expect(gatewayCalls.some(c => c.toolName === 'save_primer')).toBe(true);
      expect(switchedTabs).toEqual([multiRes.windowId]);
    } finally {
      globalThis.window.ipcRenderer = prevIpc;
      globalThis.window.electronAPI = prevApi;
    }
  });
});

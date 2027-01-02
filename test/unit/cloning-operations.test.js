import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const CloningOperations = require('../../src/renderer/modules/CloningOperations.js');
const FileManager = require('../../src/renderer/modules/FileManager.js');

const random = (length, seed = 7) => {
  let value = ((seed * 2654435761) % 2147483648) | 0 || 1;
  const bases = 'ACGT';
  let out = '';
  for (let i = 0; i < length; i++) {
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    value |= 0;
    out += bases[(value >>> 7) % 4];
  }
  return out;
};

async function parseGenBank(data) {
  const browser = {
    populateChromosomeSelect() {},
    selectChromosome() {},
    updateStatus() {},
  };
  const loader = new FileManager(browser);
  loader.currentFile = { path: '/product.gbk', data };
  loader.updateLoadedFilesList = () => {};
  await loader.parseGenBank();
  return browser;
}

describe('sequence utilities', () => {
  it('reverse complements and cleans pasted sequences', () => {
    expect(CloningOperations.reverseComplement('AAACGTTN')).toBe('NAACGTTT');
    expect(CloningOperations.cleanSequence('>sc\nacgtgg45/2\nTTT', 'x')).toBe('ACGTGGTTT');
    expect(() => CloningOperations.cleanSequence('acgu', 'x')).toThrow(/outside A\/C\/G\/T\/N/);
    expect(() => CloningOperations.cleanSequence('  ', 'x')).toThrow(/required/);
  });
});

describe('restriction digest and cloning', () => {
  const vector = random(40, 3) + 'GAATTC' + random(30, 5) + 'CTCGAG' + random(40, 9);

  it('cuts a circular vector into two fragments with exact EcoRI/XhoI overhangs', () => {
    const { fragments } = CloningOperations.digest(vector, ['EcoRI', 'XhoI'], { topology: 'circular' });
    expect(fragments).toHaveLength(2);
    const [stuffer, backbone] = fragments.sort((a, b) => a.top.length - b.top.length);
    expect(backbone.top.length).toBe(vector.length - 36);
    expect(backbone.top).toBe(vector.slice(77) + vector.slice(0, 41));
    expect(backbone.leftEnd).toEqual({ len: 4, strand: 'top', seq: 'TCGA' });
    expect(backbone.rightEnd).toEqual({ len: 4, strand: 'bottom', seq: 'AATT' });
    expect(stuffer.top).toBe(vector.slice(41, 77));
    expect(stuffer.leftEnd).toEqual({ len: 4, strand: 'top', seq: 'AATT' });
    expect(CloningOperations.endsPair(backbone.rightEnd, stuffer.leftEnd).compatible).toBe(true);
  });

  it('tracks 3-prime overhangs for PstI-style cuts', () => {
    const linear = random(10, 61) + 'CTGCAG' + 'ACGT'.repeat(5);
    const { fragments } = CloningOperations.digest(linear, ['PstI'], { topology: 'linear' });
    expect(fragments).toHaveLength(2);
    expect(fragments[0].rightEnd).toEqual({ len: 4, strand: 'top', seq: linear.slice(11, 15) });
    expect(fragments[1].leftEnd).toEqual({
      len: 4,
      strand: 'bottom',
      seq: CloningOperations.reverseComplement(linear.slice(11, 15)),
    });
    expect(CloningOperations.endsPair(fragments[0].rightEnd, fragments[1].leftEnd).compatible).toBe(true);
  });

  it('ligates a digested insert into the backbone and keeps annotations', () => {
    const feature = { type: 'CDS', name: 'geneA', start: 5, end: 25, strand: 1 };
    const product = CloningOperations.restrictionCloning(
      {
        enzymes: 'EcoRI, XhoI',
        insertSequence: 'GAATTC' + random(24, 11) + 'CTCGAG',
      },
      { sequence: vector, topology: 'circular', chromosome: 'plasmid', features: [feature] }
    );
    expect(product.sequence.length).toBe(vector.length - 36 + 30);
    expect(product.topology).toBe('circular');
    expect(product.features[0].start).toBe(50);
    expect(product.features[0].end).toBe(70);
    // Verify feature coordinates actually point to the exact original geneA sequence!
    expect(product.sequence.slice(product.features[0].start - 1, product.features[0].end)).toBe(vector.slice(4, 25));
    expect(product.summary.join(' ')).toMatch(/EcoRI\/XhoI/);
  });

  it('keeps exact feature coordinates on both sides of linear restriction cloning', () => {
    const linear = 'TTTT' + 'GAATTC' + random(20, 4) + 'CTCGAG' + 'GGGGAAAACCCC';
    const rightFeat = { type: 'CDS', name: 'rightGene', start: 38, end: 46, strand: 1 };
    const product = CloningOperations.restrictionCloning(
      { enzymes: 'EcoRI, XhoI', insertSequence: 'GAATTC' + 'ACGT'.repeat(4) + 'CTCGAG' },
      { sequence: linear, topology: 'linear', chromosome: 'frag', features: [rightFeat] }
    );
    const mapped = product.features.find(f => f.name === 'rightGene');
    expect(product.sequence.slice(mapped.start - 1, mapped.end)).toBe(linear.slice(37, 46));
  });

  it('supports single-enzyme circular cloning and flags non-directional & self-ligation risks', () => {
    const singleCutVec = random(40, 71) + 'GAATTC' + random(40, 72);
    const ins = 'GAATTC' + random(24, 73) + 'GAATTC';
    const product = CloningOperations.restrictionCloning(
      { enzymes: 'EcoRI', insertSequence: ins },
      { sequence: singleCutVec, topology: 'circular', chromosome: 'vec', features: [] }
    );
    expect(product.topology).toBe('circular');
    expect(product.nonDirectional).toBe(true);
    expect(product.vectorSelfLigationRisk).toBe(true);
    expect(product.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it('rejects incompatible ends and wrong cut counts', () => {
    expect(() =>
      CloningOperations.restrictionCloning(
        { enzymes: 'EcoRI', insertSequence: 'GAATTCTTTT' },
        { sequence: vector, topology: 'circular' }
      )
    ).toThrow(/exactly 2/);
    expect(() =>
      CloningOperations.restrictionCloning(
        { enzymes: 'EcoRI, XhoI', insertSequence: 'GAATTC' + 'CTCGAG', insertEnzymes: 'EcoRI, BamHI' },
        { sequence: vector, topology: 'circular' }
      )
    ).toThrow(/exactly 2/);
  });

  it('replaces the middle fragment on linear records', () => {
    const linear = 'TTTT' + 'GAATTC' + random(20, 4) + 'CTCGAG' + 'GGGG';
    const product = CloningOperations.restrictionCloning(
      { enzymes: 'EcoRI, XhoI', insertSequence: 'GAATTC' + 'ACGT'.repeat(4) + 'CTCGAG' },
      { sequence: linear, topology: 'linear', chromosome: 'frag', features: [] }
    );
    expect(product.topology).toBe('linear');
    expect(product.sequence).toBe('TTTT' + 'GAATTC' + 'ACGT'.repeat(4) + 'CTCGAG' + 'GGGG');
  });
});

describe('PCR simulation', () => {
  const template = random(200, 13);

  it('amplifies between two primers and carries 5-prime tails', () => {
    const forward = 'GGGG' + template.slice(10, 30);
    const reverse = 'AAAA' + CloningOperations.reverseComplement(template.slice(150, 170));
    const product = CloningOperations.pcr(
      { forward, reverse },
      { sequence: template, topology: 'linear', chromosome: 'chr', features: [] }
    );
    expect(product.sequence).toBe('GGGG' + template.slice(10, 170) + 'TTTT');
    expect(product.summary.join(' ')).toMatch(/anneal 20 nt/);
  });

  it('amplifies across the origin of a circular record', () => {
    const forward = template.slice(180, 200);
    const reverse = CloningOperations.reverseComplement(template.slice(10, 30));
    const product = CloningOperations.pcr(
      { forward, reverse },
      { sequence: template, topology: 'circular', chromosome: 'chr', features: [] }
    );
    expect(product.sequence).toBe(template.slice(180) + template.slice(0, 30));
    expect(product.summary.join(' ')).toMatch(/181\.\.200,1\.\.30/);
  });

  it('amplifies when a primer has an internal mismatch allowed by the system binding predictor', () => {
    const forward = template.slice(10, 30);
    const exactReverse = CloningOperations.reverseComplement(template.slice(150, 170));
    const mutate = base => (base === 'A' ? 'G' : 'A');
    // Mismatch at 1-based oligo position 13 (index 12), inside the old 11-nt exact 3' anchor.
    const reverse = exactReverse.slice(0, 12) + mutate(exactReverse[12]) + exactReverse.slice(13);

    const product = CloningOperations.pcr(
      { forward, reverse },
      { sequence: template, topology: 'linear', chromosome: 'chr', features: [] }
    );
    expect(product.sequence).toBe(template.slice(10, 150) + CloningOperations.reverseComplement(reverse));
    expect(product.summary.join(' ')).toMatch(/Reverse binds the bottom strand at 151 \(anneal 20 nt, 1 mismatch\)/);

    // Honors PrimerBindingService stringency from the browser context.
    expect(() =>
      CloningOperations.pcr(
        { forward, reverse },
        {
          sequence: template,
          topology: 'linear',
          chromosome: 'chr',
          features: [],
          browser: { primerBindingService: { getStringency: () => ({ maxMismatches: 0, max3PrimeMismatches: 0 }) } },
        }
      )
    ).toThrow(/No binding site was found on this record for the reverse primer/);
  });

  it('uses library fivePrimeTail metadata alongside mismatch-tolerant binding', () => {
    const forward = template.slice(10, 30);
    const exactReverse = CloningOperations.reverseComplement(template.slice(150, 170));
    const mutate = base => (base === 'A' ? 'G' : 'A');
    const tail = 'GAATTC';
    const reverse = tail + exactReverse.slice(0, 12) + mutate(exactReverse[12]) + exactReverse.slice(13);

    const product = CloningOperations.pcr(
      { forward, reverse },
      {
        sequence: template,
        topology: 'linear',
        chromosome: 'chr',
        features: [],
        browser: {
          primerManager: {
            listPrimers: () => [{ id: 'p_rev', name: 'Rev', sequence: reverse, fivePrimeTail: tail }],
          },
        },
      }
    );
    expect(product.sequence).toBe(template.slice(10, 150) + CloningOperations.reverseComplement(reverse));
    expect(product.summary.join(' ')).toMatch(/anneal 20 nt, 1 mismatch, 5′ tail 6 nt/);
  });

  it.each([
    ['the forward primer', 'ACGTACGTACGT', template.slice(20, 40)],
    ['the reverse primer', template.slice(20, 40), 'ACGTACGTACGT'],
    ['either primer', 'ACGTACGTACGT', 'ACGTACGTACGT'],
  ])('reports missing binding sites for %s', (label, forward, reverse) => {
    expect(() => CloningOperations.pcr({ forward, reverse }, { sequence: template, topology: 'linear' })).toThrow(
      `No binding site was found on this record for ${label} under the current binding stringency.`
    );
  });
});

describe('overlap assembly', () => {
  it('stitches fragments through unique overlaps and closes circular products', () => {
    const a = random(40, 17) + random(20, 18);
    const b = random(20, 18) + random(40, 19) + random(20, 20);
    const c = random(20, 20) + random(40, 21) + random(40, 17).slice(0, 20);
    const product = CloningOperations.overlapAssembly([`>a\n${a}`, `>b\n${b}`, `>c\n${c}`].join('\n'), {
      minOverlap: 20,
      topology: 'circular',
    });
    expect(product.sequence).toBe(a + random(40, 19) + random(20, 20) + random(40, 21));
    expect(product.topology).toBe('circular');
    expect(product.detail.join(';')).toMatch(/closes the circle/);
  });

  it('flips a fragment when the overlap is antiparallel and fails without overlaps', () => {
    const a = random(30, 23);
    const tail = random(20, 24);
    const b = CloningOperations.reverseComplement(a.slice(-20) + tail);
    const product = CloningOperations.overlapAssembly([a, b].join('\n'), { minOverlap: 20, topology: 'linear' });
    expect(product.sequence).toBe(a + tail);
    expect(product.detail.join(';')).toMatch(/reverse complement/);
    expect(() =>
      CloningOperations.overlapAssembly([a, random(40, 25)].join('\n'), { minOverlap: 20, topology: 'linear' })
    ).toThrow(/No unique terminal overlap/);
  });
});

describe('mutagenesis', () => {
  const plasmid = random(150, 29);
  const feature = { type: 'gene', name: 'x', start: 100, end: 120, strand: 1 };

  it('edits bases and shifts annotations', () => {
    const product = CloningOperations.mutagenesis(
      { mode: 'edit', position: 50, length: 2, replacement: 'GGGG' },
      { sequence: plasmid, topology: 'circular', features: [feature] }
    );
    expect(product.sequence).toBe(plasmid.slice(0, 49) + 'GGGG' + plasmid.slice(51));
    expect(product.sequence.length).toBe(plasmid.length + 2);
    expect(product.features[0].start).toBe(102);
  });

  it('drops annotations that overlap the edit', () => {
    const product = CloningOperations.mutagenesis(
      { mode: 'edit', position: 110, length: 5, replacement: '' },
      { sequence: plasmid, topology: 'circular', features: [feature] }
    );
    expect(product.features).toHaveLength(0);
    expect(product.summary.join(' ')).toMatch(/1 dropped/);
  });

  it('circularizes whole-plasmid amplicons from opposing primers preserving both primer tails and annealing regions', () => {
    const left = 'CCCC' + CloningOperations.reverseComplement(plasmid.slice(45, 60));
    const right = 'GGGG' + plasmid.slice(60, 75);
    const product = CloningOperations.mutagenesisPrimers(
      { mode: 'primers', forward: left, reverse: right, circularize: true },
      { sequence: plasmid, topology: 'circular', features: [] }
    );
    // Top strand = right primer (tail GGGG + 60..75) + template (75..end + 0..45) + rc(left primer: 45..60 + GGGG)
    expect(product.sequence).toBe('GGGG' + plasmid.slice(60) + plasmid.slice(0, 60) + 'GGGG');
    expect(product.topology).toBe('circular');
    expect(() =>
      CloningOperations.mutagenesisPrimers(
        { mode: 'primers', forward: left, reverse: 'GGGG' + plasmid.slice(120, 135), circularize: true },
        { sequence: plasmid, topology: 'circular', features: [] }
      )
    ).toThrow(/abut \(Q5 SDM\) or overlap \(QuikChange\)|primers must/);
  });

  it('rejects same-strand primers in PCR and reports off-target amplicons', () => {
    const core = random(40, 81);
    const dupTemplate = random(20, 82) + core + random(30, 83) + core + random(20, 84);
    const fwd = core.slice(0, 18);
    const rev = CloningOperations.reverseComplement(core.slice(22, 40));
    const res = CloningOperations.pcr(
      { forward: fwd, reverse: rev },
      { sequence: dupTemplate, topology: 'linear', chromosome: 'dup', features: [{ type: 'CDS', name: 'f1', start: 25, end: 50, strand: 1 }] }
    );
    expect(res.ampliconCount).toBeGreaterThan(1);
    expect(res.offTargetAmplicons.length).toBeGreaterThanOrEqual(1);
    // Verify feature coordinate accuracy (no off-by-one shift!)
    expect(res.sequence.slice(res.features[0].start - 1, res.features[0].end)).toBe(dupTemplate.slice(24, 50));

    // Same-strand primers must NOT amplify
    expect(() =>
      CloningOperations.pcr(
        { forward: dupTemplate.slice(5, 23), reverse: dupTemplate.slice(60, 78) },
        { sequence: dupTemplate, topology: 'linear' }
      )
    ).toThrow(/convergent/);
  });

  it('simulates Golden Gate BsaI multi-part scarless assembly with auto-ordering and fidelity checks', () => {
    const partA = 'GCATGGTCTCA' + 'GGAG' + random(40, 91) + 'TACT' + 'TGAGACCATGC';
    const partB = 'GCATGGTCTCA' + 'TACT' + random(40, 92) + 'CGCT' + 'TGAGACCATGC';
    const partC = 'GCATGGTCTCA' + 'CGCT' + random(40, 93) + 'GGAG' + 'TGAGACCATGC';
    // Deliberately pass parts out of order (A, C, B) to verify topological auto-ordering!
    const product = CloningOperations.goldenGate({
      enzyme: 'BsaI',
      topology: 'circular',
      parts: [
        { name: 'partA', sequence: partA, topology: 'linear' },
        { name: 'partC', sequence: partC, topology: 'linear' },
        { name: 'partB', sequence: partB, topology: 'linear' },
      ],
    });
    expect(product.topology).toBe('circular');
    expect(product.residualSiteCount).toBe(0);
    expect(product.palindromicOverhangs).toHaveLength(0);
    expect(product.fidelityScore).toBe(100);
    expect(product.sequence.length).toBe(44 * 3);
  });

  it('produces sticky-end duplex metadata from oligo annealing for CRISPR sgRNA cloning', () => {
    const guide = 'GCTAGCTAGCTAGCTAGCTA';
    const oligo1 = 'CACC' + guide;
    const oligo2 = 'AAAC' + CloningOperations.reverseComplement(guide);
    const duplex = CloningOperations.annealOligos({ oligo1, oligo2 });
    expect(duplex.leftEnd).toEqual({ len: 4, strand: 'top', polarity: "5'_overhang", seq: 'CACC', enzyme: null });
    expect(duplex.rightEnd).toEqual({ len: 4, strand: 'bottom', polarity: "5'_overhang", seq: 'AAAC', enzyme: null });
  });
});

describe('TA/GC and TOPO insertion', () => {
  it('inserts an A-overhang PCR product into a T-vector', () => {
    const product = CloningOperations.overhangInsertion(
      { vector: random(50, 31), insertSequence: random(30, 32), insertEnd: 'A', vectorEnd: 'T' },
      {}
    );
    expect(product.sequence.length).toBe(82);
    expect(product.summary.join(' ')).toMatch(/TA cloning/);
    expect(() =>
      CloningOperations.overhangInsertion(
        { vector: random(50, 31), insertSequence: random(30, 32), insertEnd: 'A', vectorEnd: 'C' },
        {}
      )
    ).toThrow(/does not pair/);
  });

  it('joins blunt TOPO products without extra bases', () => {
    const product = CloningOperations.overhangInsertion(
      { vector: random(50, 33), insertSequence: random(30, 34), insertEnd: 'blunt', vectorEnd: 'blunt' },
      {}
    );
    expect(product.sequence.length).toBe(80);
  });
});

describe('oligo annealing', () => {
  it('builds a duplex from complementary oligos', () => {
    const oligo = random(40, 37);
    const product = CloningOperations.annealOligos({
      oligo1: oligo,
      oligo2: CloningOperations.reverseComplement(oligo),
    });
    expect(product.sequence).toBe(oligo);
    expect(product.summary.join(' ')).toMatch(/40 nt annealed, 0 mismatch/);
    expect(() => CloningOperations.annealOligos({ oligo1: oligo, oligo2: random(40, 38) })).toThrow(
      /not complementary/
    );
  });
});

describe('Gateway BP and LR reactions', () => {
  const P2L = random(80, 41);
  const p2lRc = CloningOperations.reverseComplement(P2L);
  const donor =
    random(60, 39) +
    CloningOperations.CORE1 +
    random(80, 40) + // arc_B head (P1R side)
    random(60, 42) + // ccdB cassette
    CloningOperations.reverseComplement(random(50, 43)) + // rc(P2R) tail of arc_B
    CloningOperations.reverseComplement(CloningOperations.CORE2) +
    p2lRc +
    random(70, 44);
  const cargo = random(60, 45);
  const insert = CloningOperations.ATT_B1 + cargo + CloningOperations.reverseComplement(CloningOperations.ATT_B2);

  it('simulates BP into an entry clone with attL junctions', () => {
    const product = CloningOperations.gatewayBP(
      { sequence: insert, label: 'pasted sequence' },
      { sequence: donor, label: 'donor' }
    );
    const entry = product.sequence;
    expect(product.topology).toBe('circular');
    expect(entry).toContain(cargo);
    const core1At = entry.indexOf(CloningOperations.CORE1);
    const rcCore2At = entry.indexOf(CloningOperations.reverseComplement(CloningOperations.CORE2));
    expect(core1At).toBe(70 + 60); // random70 + random60 precede core1 after rotation
    expect(entry.slice(0, core1At)).toBe(donor.slice(360) + donor.slice(0, 60));
    expect(entry.slice(core1At + 15, core1At + 20)).toBe('AGGCT');
    expect(entry.slice(core1At + 20, rcCore2At - 5)).toBe(cargo);
    expect(entry.slice(rcCore2At - 5, rcCore2At)).toBe('ACCCA');
    expect(entry.slice(rcCore2At + 15)).toBe(p2lRc);
    expect(product.features.map(f => f.name)).toEqual(['attL1', 'insert', 'attL2']);
    expect(product.features[1].end - product.features[1].start + 1).toBe(cargo.length);
  });

  it('simulates LR into an expression clone with attB junctions', () => {
    const bp = CloningOperations.gatewayBP({ sequence: insert, label: 'pasted' }, { sequence: donor, label: 'donor' });
    const destination =
      random(50, 47) +
      CloningOperations.CORE1 +
      random(60, 48) +
      random(40, 49) +
      CloningOperations.reverseComplement(random(45, 51)) +
      CloningOperations.reverseComplement(CloningOperations.CORE2) +
      'AGTGGT' +
      random(65, 52);
    const product = CloningOperations.gatewayLR(
      { sequence: bp.sequence, label: 'entry' },
      { sequence: destination, label: 'destination' }
    );
    const expression = product.sequence;
    const core1At = expression.indexOf(CloningOperations.CORE1);
    const rcCore2At = expression.indexOf(CloningOperations.reverseComplement(CloningOperations.CORE2));
    expect(expression.slice(core1At + 20, rcCore2At - 5)).toBe(cargo);
    expect(expression.slice(rcCore2At - 5, rcCore2At)).toBe('ACCCA');
    expect(expression.slice(rcCore2At + 15, rcCore2At + 21)).toBe('AGTGGT');
    expect(expression).toContain(random(65, 52));
    expect(product.features.map(f => f.name)).toEqual(['attB1', 'cargo', 'attB2']);
    expect(product.features[1].end - product.features[1].start + 1).toBe(cargo.length);
  });

  it('rejects layouts without exactly one att core per site', () => {
    expect(() => CloningOperations.normalizeGateway(random(200, 53), 'Donor')).toThrow(/crossover core/);
    const doubled = donor.slice(0, 40) + CloningOperations.CORE1 + donor.slice(40);
    expect(() => CloningOperations.normalizeGateway(doubled, 'Donor')).toThrow(/exactly one is required/);
  });
});

describe('GenBank export', () => {
  it('writes GenBank that the application importer parses back', async () => {
    const template = random(200, 57);
    const product = CloningOperations.pcr(
      {
        forward: 'GGGG' + template.slice(30, 50),
        reverse: 'AAAA' + CloningOperations.reverseComplement(template.slice(120, 140)),
      },
      { sequence: template, topology: 'linear', chromosome: 'chr', features: [] }
    );
    product.features = [{ type: 'CDS', name: 'orf', start: 5, end: 60, strand: -1 }];
    const genbank = CloningOperations.toGenBank(product);
    expect(genbank).toMatch(/LOCUS +pcr-product +\d+ bp +DNA +linear/);
    const browser = await parseGenBank(genbank);
    expect(browser.currentSequence['pcr-product']).toBe(product.sequence);
    const cds = browser.currentAnnotations['pcr-product'].find(feature => feature.type === 'CDS');
    expect(cds.strand).toBe(-1);
    expect(CloningOperations.toFasta(product)).toMatch(/^>pcr-product /);
  });

  it('strips each primer own 5-prime tail and honors bindingStringency Tm conditions for minus-strand (R+F) PCR', () => {
    const PrimerDesigner = require('../../src/renderer/modules/PrimerDesigner');
    const template = random(1800, 91);
    // Minus-strand target gene encoded on the bottom strand of `template`
    const senseInsert = CloningOperations.reverseComplement(template.slice(400, 1200));
    const fwdTail = 'ATGCGTACGT'; // 10 bp
    const revTail = 'GCTAGCTAGCATCGATCGAT'; // 20 bp (asymmetric vs fwdTail!)
    const fwdAnneal = senseInsert.slice(0, 20);
    const revAnneal = CloningOperations.reverseComplement(senseInsert.slice(-20));
    const q5Conds = { naConcentration: 0.05, mgConcentration: 0.002, dntpConcentration: 0.0008, primerConcentration: 5e-7 };

    const product = CloningOperations.pcr(
      {
        forward: fwdTail + fwdAnneal,
        reverse: revTail + revAnneal,
        forwardTail: fwdTail,
        reverseTail: revTail,
      },
      {
        sequence: template,
        topology: 'linear',
        chromosome: 'chr1',
        features: [],
        bindingStringency: q5Conds,
      }
    );

    expect(product.sequence).toBe(fwdTail + senseInsert + CloningOperations.reverseComplement(revTail));
    const expectedFTm = Number(PrimerDesigner.calculateTm(fwdAnneal, q5Conds).toFixed(2));
    const expectedRTm = Number(PrimerDesigner.calculateTm(revAnneal, q5Conds).toFixed(2));
    expect(product.thermodynamics.forwardAnnealTm).toBe(expectedFTm);
    expect(product.thermodynamics.reverseAnnealTm).toBe(expectedRTm);
    expect(product.thermodynamics.tmDifference).toBe(Number(Math.abs(expectedFTm - expectedRTm).toFixed(2)));
  });
});

describe('arbitrary part-count assembly scaling', () => {
  it('generates unique non-palindromic RC-disjoint Golden Gate overhangs beyond the curated 20/12 pools', () => {
    for (const [len, count] of [
      [4, 26],
      [3, 18],
    ]) {
      const overhangs = CloningOperations.getHighFidelityOverhangs(len, count);
      expect(overhangs).toHaveLength(count);
      const seen = new Set();
      for (const oh of overhangs) {
        expect(oh).toHaveLength(len);
        const rc = CloningOperations.reverseComplement(oh);
        expect(oh).not.toBe(rc); // non-palindromic
        expect(seen.has(oh)).toBe(false);
        expect(seen.has(rc)).toBe(false);
        seen.add(oh);
        seen.add(rc);
      }
    }
    expect(() => CloningOperations.getHighFidelityOverhangs(4, 121)).toThrow(/Cannot generate/);
    expect(() => CloningOperations.getHighFidelityOverhangs(3, 33)).toThrow(/Cannot generate/);
  });

  it('auto-orders and circularly assembles 12 unordered fragments in overlapAssembly', () => {
    const count = 12;
    const overlap = 24;
    const cores = Array.from({ length: count }, (_, i) => random(120, 700 + i));
    const orderedPieces = cores.map((core, i) => ({
      name: `frag_${i + 1}`,
      sequence: core + cores[(i + 1) % count].slice(0, overlap),
    }));
    // Deterministic permutation keeping frag_1 first and shuffling fragments 2..12
    const shuffled = [
      orderedPieces[0],
      orderedPieces[7],
      orderedPieces[3],
      orderedPieces[10],
      orderedPieces[1],
      orderedPieces[5],
      orderedPieces[11],
      orderedPieces[2],
      orderedPieces[8],
      orderedPieces[4],
      orderedPieces[9],
      orderedPieces[6],
    ];
    const assembled = CloningOperations.overlapAssembly(shuffled, { minOverlap: 20, topology: 'circular' });
    expect(assembled.topology).toBe('circular');
    expect(assembled.reordered).toBe(true);
    expect(assembled.junctions).toHaveLength(count);
    expect(assembled.sequence).toBe(cores.join(''));
  });

  it('assembles a 22-part Golden Gate circular construct cleanly using extended overhangs', () => {
    const count = 22; // 21 inserts + 1 backbone (> curated 20-overhang pool)
    const overhangs = CloningOperations.getHighFidelityOverhangs(4, count);
    const scrubBsaI = seq => seq.replace(/GGTCTC|GAGACC/g, 'GATCTC');
    const cores = Array.from({ length: count }, (_, i) => scrubBsaI(random(90, 800 + i)));
    const parts = cores.map((core, i) => {
      const leftOh = overhangs[i];
      const rightOh = overhangs[(i + 1) % count];
      return {
        name: `gg_part_${i + 1}`,
        sequence: 'GCATGGTCTCA' + leftOh + core + rightOh + 'TGAGACCATGC',
        topology: 'linear',
      };
    });
    const product = CloningOperations.goldenGate({ enzyme: 'BsaI', topology: 'circular', parts });
    expect(product.topology).toBe('circular');
    expect(product.overhangs).toHaveLength(count);
    expect(product.duplicateOverhangs).toEqual([]);
    expect(product.palindromicOverhangs).toEqual([]);
    expect(product.sequence).toBe(cores.map((c, i) => overhangs[i] + c).join(''));
  });
});

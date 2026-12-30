// @vitest-environment node
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const SequenceEditEngine = require('../../src/renderer/modules/editing/SequenceEditEngine');
const GenBankExporter = require('../../src/renderer/modules/export/GenBankExporter');
const GeneticCodes = require('../../src/renderer/modules/GeneticCodes');
const PlasmidMapEngine = require('../../src/renderer/modules/PlasmidMapEngine');
const RestrictionEnzymeDatabase = require('../../src/renderer/modules/chat/services/RestrictionEnzymeDatabase');

describe('SequenceEditEngine', () => {
  it('normalizes DNA sequences, strips FASTA headers, validates IUPAC, and rejects invalid characters', () => {
    expect(SequenceEditEngine.normalizeSequence('>pUC19 fragment\nacgt tg\n  cn')).toBe('ACGTTGCN');
    expect(SequenceEditEngine.normalizeSequence('ATGRY', { allowIupac: true })).toBe('ATGRY');
    expect(() => SequenceEditEngine.normalizeSequence('ATGRY', { allowIupac: false })).toThrow(/Invalid DNA/);
    expect(() => SequenceEditEngine.normalizeSequence('   ')).toThrow(/empty/);
    expect(SequenceEditEngine.normalizeSequence('', { allowEmpty: true })).toBe('');
  });

  it('performs linear insert, delete, and replace with feature remapping and translation clearing', () => {
    const exporter = new GenBankExporter({ sourceFeatures: {}, currentAnnotations: {} });
    const record = {
      chromosome: 'PLASMID',
      sequence: 'ATGAAACCCGGGTTTAGCTAG',
      circular: true,
      features: [
        { type: 'source', start: 1, end: 21 },
        {
          type: 'CDS',
          name: 'orfA',
          start: 1,
          end: 15,
          strand: 1,
          location: '1..15',
          genbankLocation: '1..15',
          genbankLocationBounds: [1, 15, 1],
          genbankLocationSpan: [1, 15],
          qualifiers: { gene: 'orfA', translation: 'MKPGF' },
        },
        {
          type: 'promoter',
          name: 'P1',
          start: 16,
          end: 21,
          strand: 1,
        },
      ],
    };

    const inserted = SequenceEditEngine.applyEdit(
      record,
      { type: 'insert', position: 4, sequence: 'TTT' },
      { exporter }
    );
    expect(inserted.sequence).toBe('ATGTTTAAACCCGGGTTTAGCTAG');
    const cdsAfterIns = inserted.features.find(f => f.name === 'orfA');
    const promAfterIns = inserted.features.find(f => f.name === 'P1');
    expect(cdsAfterIns.start).toBe(1);
    expect(cdsAfterIns.end).toBe(18);
    expect(cdsAfterIns.qualifiers.translation).toBeUndefined();
    expect(promAfterIns.start).toBe(19);
    expect(promAfterIns.end).toBe(24);
    expect(inserted.features.find(f => f.type === 'source').end).toBe(24);

    // Reverse-complement insert
    const rcIns = SequenceEditEngine.applyEdit(
      record,
      { type: 'insert', position: 1, sequence: 'GAAT', reverseComplement: true },
      { exporter }
    );
    expect(rcIns.sequence.startsWith('ATTC')).toBe(true);

    // Linear replace removing contained promoter
    const replaced = SequenceEditEngine.applyEdit(
      record,
      { type: 'replace', start: 16, end: 21, sequence: 'CC' },
      { exporter }
    );
    expect(replaced.sequence).toBe('ATGAAACCCGGGTTTCC');
    expect(replaced.features.find(f => f.name === 'P1')).toBeUndefined();
    expect(replaced.summary.removedFeaturesCount).toBe(1);

    // Linear delete inside sequence
    const deleted = SequenceEditEngine.applyEdit(
      record,
      { type: 'delete', start: 16, end: 21 },
      { exporter }
    );
    expect(deleted.sequence).toBe('ATGAAACCCGGGTTT');
    expect(deleted.features.find(f => f.name === 'P1')).toBeUndefined();
  });

  it('supports origin-wrapping delete and replace on circular plasmids', () => {
    const exporter = new GenBankExporter({ sourceFeatures: {}, currentAnnotations: {} });
    const record = {
      chromosome: 'CIRC',
      sequence: 'AAAATTTTCCCCGGGG', // 16 bp
      circular: true,
      features: [
        { type: 'source', start: 1, end: 16 },
        {
          type: 'misc_feature',
          name: 'mid',
          start: 5,
          end: 12,
          strand: 1,
        },
        {
          type: 'CDS',
          name: 'wrapCds',
          start: 1,
          end: 16,
          strand: 1,
          location: 'join(14..16,1..3)',
          genbankLocation: 'join(14..16,1..3)',
          genbankLocationBounds: [1, 16, 1],
          genbankLocationSpan: [1, 16],
          segments: [
            { start: 14, end: 16 },
            { start: 1, end: 3 },
          ],
          genbankLocalSegments: [
            { start: 14, end: 16 },
            { start: 1, end: 3 },
          ],
          wrapsOrigin: true,
        },
      ],
    };

    // Delete 15..16 and 1..2 (4 bp total across origin)
    const deleted = SequenceEditEngine.applyEdit(
      record,
      { type: 'delete', start: 15, end: 2, wrapsOrigin: true },
      { exporter }
    );
    expect(deleted.sequence).toBe('AATTTTCCCCGG'); // old bases 3..14 (12 bp)
    expect(deleted.summary.delta).toBe(-4);
    expect(deleted.features.find(f => f.name === 'mid')).toMatchObject({ start: 3, end: 10 });

    // Replace 15..2 with 'ATGC' (4 bp) -> new sequence starts with ATGC + old 3..14
    const replaced = SequenceEditEngine.applyEdit(
      record,
      { type: 'replace', start: 15, end: 2, sequence: 'ATGC', wrapsOrigin: true },
      { exporter }
    );
    expect(replaced.sequence).toBe('ATGCAATTTTCCCCGG');
    expect(replaced.features.find(f => f.name === 'mid')).toMatchObject({ start: 7, end: 14 });

    // Linear records reject origin-wrapping edits
    expect(() =>
      SequenceEditEngine.applyEdit({ ...record, circular: false }, { type: 'delete', start: 15, end: 2, wrapsOrigin: true })
    ).toThrow(/circular/);

    // Cannot delete entire circular sequence
    expect(() =>
      SequenceEditEngine.applyEdit(record, { type: 'delete', start: 1, end: 16, wrapsOrigin: true })
    ).toThrow(/entire circular/);
  });

  it('rotates origin (set_origin) splitting and collapsing cross-origin features cleanly', () => {
    const seq = 'AAAACCCCGGGGTTTT'; // 16 bp
    const record = {
      chromosome: 'CIRC',
      sequence: seq,
      circular: true,
      features: [
        { type: 'source', start: 1, end: 16 },
        {
          type: 'CDS',
          name: 'crossesNew',
          start: 3,
          end: 8,
          strand: 1,
          qualifiers: { gene: 'crossesNew', translation: 'KP' },
        },
        {
          type: 'CDS',
          name: 'crossesOld',
          start: 1,
          end: 16,
          strand: -1,
          segments: [
            { start: 15, end: 16, strand: -1 },
            { start: 1, end: 2, strand: -1 },
          ],
          genbankLocalSegments: [
            { start: 15, end: 16, strand: -1 },
            { start: 1, end: 2, strand: -1 },
          ],
          genbankLocation: 'complement(join(15..16,1..2))',
          wrapsOrigin: true,
        },
      ],
    };

    // Move position 5 to position 1: sequence rotates left by 4
    const rotated = SequenceEditEngine.applyEdit(record, { type: 'set_origin', position: 5 });
    expect(rotated.sequence).toBe('CCCCGGGGTTTTAAAA');

    const split = rotated.features.find(f => f.name === 'crossesNew');
    expect(split.wrapsOrigin).toBe(true);
    expect(split.segments.map(s => [s.start, s.end])).toEqual([
      [15, 16],
      [1, 4],
    ]);
    expect(split.genbankLocation).toBe('join(15..16,1..4)');
    expect(split.qualifiers.translation).toBe('KP');

    const collapsed = rotated.features.find(f => f.name === 'crossesOld');
    expect(collapsed.wrapsOrigin).toBe(false);
    expect(collapsed.start).toBe(11);
    expect(collapsed.end).toBe(14);
    expect(collapsed.genbankLocation).toBe('complement(11..14)');
  });

  it('reverse-complements an entire plasmid and mirrors coordinates and strands', () => {
    const record = {
      chromosome: 'CIRC',
      sequence: 'ATGCCCGGGTAA', // 12 bp
      circular: true,
      features: [
        { type: 'source', start: 1, end: 12 },
        { type: 'CDS', name: 'f1', start: 1, end: 6, strand: 1, qualifiers: { gene: 'f1', translation: 'MP' } },
      ],
    };

    const rc = SequenceEditEngine.applyEdit(record, { type: 'reverse_complement_record' });
    expect(rc.sequence).toBe('TTACCCGGGCAT');
    const f1 = rc.features.find(f => f.name === 'f1');
    expect(f1.start).toBe(7);
    expect(f1.end).toBe(12);
    expect(f1.strand).toBe(-1);
    expect(f1.genbankLocation).toBe('complement(7..12)');
    expect(f1.qualifiers.translation).toBe('MP');
  });

  it('pastes clipboard features with partial clipping and CDS downgrade', () => {
    const record = {
      chromosome: 'PLASMID',
      sequence: 'AAAAAAAAAABBBBBBBBBB',
      circular: true,
      features: [{ type: 'source', start: 1, end: 20 }],
    };

    const pasted = SequenceEditEngine.applyEdit(record, {
      type: 'insert',
      position: 5,
      sequence: 'GGGGGG',
      clipboardRegion: { start: 10, end: 15, strand: '+' },
      clipboardFeatures: [
        {
          type: 'CDS',
          name: 'partialCds',
          start: 8,
          end: 18,
          strand: 1,
          qualifiers: { gene: 'partialCds', translation: 'XXX', protein_id: 'WP_1' },
        },
      ],
    });
    expect(pasted.summary.addedFeaturesCount).toBe(1);
    const frag = pasted.features.find(f => f.name === 'partialCds');
    expect(frag.type).toBe('misc_feature');
    expect(frag.start).toBe(5);
    expect(frag.end).toBe(10);
    expect(frag.qualifiers.translation).toBeUndefined();
    expect(frag.qualifiers.protein_id).toBeUndefined();
  });

  it('transforms unsaved diff spans across insert, delete, replace, set_origin, and RC', () => {
    let spans = SequenceEditEngine.transformDiffSpans(
      [],
      { type: 'insert', start1: 5, insertLength: 3, delta: 3, oldLength: 20, newLength: 23 },
      23
    );
    expect(spans).toMatchObject([{ kind: 'insert', start1: 5, end1: 7 }]);

    // Shift downstream after earlier insert
    spans = SequenceEditEngine.transformDiffSpans(
      spans,
      { type: 'insert', start1: 1, insertLength: 2, delta: 2, oldLength: 23, newLength: 25 },
      25
    );
    expect(spans.map(s => [s.kind, s.start1, s.end1])).toEqual([
      ['insert', 1, 2],
      ['insert', 7, 9],
    ]);

    // Rotate origin
    spans = SequenceEditEngine.transformDiffSpans(
      [{ kind: 'replace', start1: 2, end1: 4, delta: 0 }],
      { type: 'set_origin', position: 4, oldLength: 10, newLength: 10 },
      10
    );
    expect(spans.map(s => [s.start1, s.end1])).toEqual([
      [1, 1],
      [9, 10],
    ]);

    // Reverse complement mirrors spans
    spans = SequenceEditEngine.transformDiffSpans(
      [{ kind: 'replace', start1: 2, end1: 4, delta: 0 }],
      { type: 'reverse_complement_record', oldLength: 10, newLength: 10 },
      10
    );
    expect(spans.map(s => [s.start1, s.end1])).toEqual([[7, 9]]);
  });

  it('finds CDS codon contexts (+ strand, - strand, cross-origin, /codon_start) and previews enzyme deltas', () => {
    const enzymeDb = new RestrictionEnzymeDatabase();
    // Contains GAATTC (EcoRI) created by mutating GAA TTT -> GAA TTC (Phe: TTT -> TTC, silent!)
    const seq = 'ATGGAATTTTTAGGG'; // codons: ATG (M), GAA (E), TTT (F), TTA (L), GGG (G)
    const features = [
      {
        type: 'CDS',
        name: 'testOrf',
        start: 1,
        end: 15,
        strand: 1,
        qualifiers: { transl_table: '11' },
      },
    ];

    const contexts = SequenceEditEngine.findCodonContexts(seq, features, 7, {
      circular: true,
      geneticCodes: GeneticCodes,
    });
    expect(contexts).toHaveLength(1);
    expect(contexts[0].codingCodon).toBe('TTT');
    expect(contexts[0].currentAminoAcid).toBe('F');
    expect(contexts[0].codonIndex1).toBe(3);
    expect(contexts[0].tableId).toBe(11);

    const preview = SequenceEditEngine.previewCodonMutation(seq, contexts[0], 'TTC', {
      circular: true,
      mapEngine: PlasmidMapEngine,
      enzymeDb,
    });
    expect(preview.mutationClass).toBe('synonymous');
    expect(preview.genomicReplacement).toBe('TTC');
    expect(preview.gainedEnzymes).toContain('EcoRI');

    // Minus-strand CDS check
    const revSeq = SequenceEditEngine.reverseComplement(seq);
    const revFeatures = [{ type: 'CDS', name: 'revOrf', start: 1, end: 15, strand: -1 }];
    const revContexts = SequenceEditEngine.findCodonContexts(revSeq, revFeatures, 15 - 8, {
      circular: true,
      geneticCodes: GeneticCodes,
    });
    expect(revContexts[0].codingCodon).toBe('TTT');
    expect(revContexts[0].currentAminoAcid).toBe('F');

    // Cross-origin CDS check (join(19..21,1..6))
    const crossSeq = 'GAATTTTAA' + 'CCCCCCCCCC' + 'ATG'; // len 22 -> positions 20..22 = ATG, 1..6 = GAATTT
    const crossFeatures = [
      {
        type: 'CDS',
        name: 'crossOrf',
        start: 1,
        end: 22,
        strand: 1,
        segments: [
          { start: 20, end: 22 },
          { start: 1, end: 6 },
        ],
        wrapsOrigin: true,
      },
    ];
    const crossCtx = SequenceEditEngine.findCodonContexts(crossSeq, crossFeatures, 1, {
      circular: true,
      geneticCodes: GeneticCodes,
    });
    expect(crossCtx[0].codonIndex1).toBe(2);
    expect(crossCtx[0].codingCodon).toBe('GAA');

    // /codon_start=2 shifts reading frame by 1
    const shiftCtx = SequenceEditEngine.findCodonContexts('AATGTTTAA', [{ type: 'CDS', name: 'cs', start: 1, end: 9, strand: 1, qualifiers: { codon_start: '2' } }], 2, {
      circular: false,
      geneticCodes: GeneticCodes,
    });
    expect(shiftCtx[0].codingCodon).toBe('ATG');
  });

  it('computes inter-restriction-site ranges for linear and circular Arc A / Arc B', () => {
    const fwd = SequenceEditEngine.computeInterSiteRange(1000, 100, 400, { circular: true, arc: 'forward' });
    expect(fwd).toEqual({ start: 101, end: 400, wrapsOrigin: false, length: 300 });

    const rev = SequenceEditEngine.computeInterSiteRange(1000, 100, 400, { circular: true, arc: 'reverse' });
    expect(rev).toEqual({ start: 401, end: 100, wrapsOrigin: true, length: 700 });

    const linearNormalized = SequenceEditEngine.computeInterSiteRange(1000, 400, 100, { circular: false, arc: 'forward' });
    expect(linearNormalized).toEqual({ start: 101, end: 400, wrapsOrigin: false, length: 300 });
  });
});

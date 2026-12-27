/**
 * VariantAnalyzer Unit Tests
 *
 * Tests real GeneticCodes.js + VariantAnalyzer.js across variant classification,
 * genomic location/overlap detection, +/- strand CDS impact prediction,
 * non-coding feature handling, multi-gene highest-severity selection,
 * and XSS-safe HTML report generation.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import { loadScript } from '../helpers/load-script.js';

const require = createRequire(import.meta.url);
const UnifiedSequenceProcessing = require('../../src/renderer/modules/UnifiedSequenceProcessing.js');

function loadVariantAnalyzer() {
  const win = {};
  loadScript('src/renderer/modules/GeneticCodes.js', { window: win });
  win.UnifiedSequenceProcessing = UnifiedSequenceProcessing;
  loadScript('src/renderer/modules/VariantAnalyzer.js', { window: win });
  return { VariantAnalyzer: win.VariantAnalyzer, GeneticCodes: win.GeneticCodes, win };
}

function createBrowser(annotations = {}, sequences = {}) {
  return {
    currentAnnotations: annotations,
    getSequenceForRegion: vi.fn(async (chr, start, end) => {
      const seq = sequences[chr];
      if (!seq) return null;
      return seq.slice(start, end + 1);
    }),
    escapeHtml: value =>
      String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;'),
    getQualifierValue: (qualifiers, key) => qualifiers?.[key] ?? null,
  };
}

describe('VariantAnalyzer', () => {
  let prevGeneticCodes;
  let VariantAnalyzer;

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    prevGeneticCodes = window.GeneticCodes;
    const loaded = loadVariantAnalyzer();
    window.GeneticCodes = loaded.GeneticCodes;
    VariantAnalyzer = loaded.VariantAnalyzer;
  });

  afterEach(() => {
    if (prevGeneticCodes === undefined) delete window.GeneticCodes;
    else window.GeneticCodes = prevGeneticCodes;
    vi.restoreAllMocks();
  });

  describe('classifyVariantType', () => {
    it('classifies SNV, MNV, Insertion, Deletion, Symbolic, and Complex alleles', () => {
      const analyzer = new VariantAnalyzer(createBrowser());
      expect(analyzer.classifyVariantType({ ref: 'A', alt: 'G' })).toMatchObject({ type: 'SNV', lengthChange: 0 });
      expect(analyzer.classifyVariantType({ ref: 'AC', alt: 'GT' })).toMatchObject({ type: 'MNV', lengthChange: 0 });
      expect(analyzer.classifyVariantType({ ref: 'A', alt: 'ATGT' })).toMatchObject({
        type: 'Insertion',
        lengthChange: 3,
      });
      expect(analyzer.classifyVariantType({ ref: 'ATGT', alt: 'A' })).toMatchObject({
        type: 'Deletion',
        lengthChange: -3,
      });
      expect(analyzer.classifyVariantType({ ref: 'A', alt: '<DEL>' })).toMatchObject({
        type: 'Symbolic',
        lengthChange: null,
      });
      expect(analyzer.classifyVariantType({ ref: 'A', alt: '*' })).toMatchObject({
        type: 'Complex',
        lengthChange: null,
      });
      expect(analyzer.classifyVariantType({ ref: 'A', alt: 'G,T' })).toMatchObject({
        type: 'Complex',
        lengthChange: null,
      });
    });
  });

  describe('getVariantLocation and getOverlapType', () => {
    it('returns intergenic when no features overlap and detects all overlap types', async () => {
      const feature = { type: 'CDS', start: 10, end: 29, qualifiers: { gene: 'lacZ' } };
      const analyzer = new VariantAnalyzer(createBrowser({ chr1: [feature] }));

      expect(await analyzer.getVariantLocation({ chromosome: 'chr1', start: 50, end: 50 })).toMatchObject({
        region: 'Intergenic',
        features: [],
      });
      expect(await analyzer.getVariantLocation({ chromosome: 'chr1', start: 15, end: 15 })).toMatchObject({
        region: 'CDS',
        description: 'Within CDS: lacZ',
      });

      expect(analyzer.getOverlapType({ start: 12, end: 14 }, feature)).toBe('within');
      expect(analyzer.getOverlapType({ start: 5, end: 35 }, feature)).toBe('encompasses');
      expect(analyzer.getOverlapType({ start: 8, end: 12 }, feature)).toBe('upstream_overlap');
      expect(analyzer.getOverlapType({ start: 25, end: 32 }, feature)).toBe('downstream_overlap');
      expect(analyzer.getOverlapType({ start: 40, end: 42 }, feature)).toBe('adjacent');
    });
  });

  describe('CDS impact prediction on + strand', () => {
    // Codons: ATG (M) | GCT (A) | TTA (L) | TGG (W) | TAA (*)
    const plusSeq = 'ATGGCTTTATGGTAA';
    const plusCds = {
      type: 'CDS',
      start: 0,
      end: plusSeq.length - 1,
      strand: '+',
      qualifiers: { gene: 'geneA', product: 'Test protein' },
    };

    it('predicts Synonymous (Low), Missense (Moderate), Nonsense (High), and Stop-loss (High)', async () => {
      const analyzer = new VariantAnalyzer(createBrowser({ chr1: [plusCds] }, { chr1: plusSeq }));

      // GCT -> GCA (Ala -> Ala) at pos 5
      const syn = await analyzer.analyzeVariant({ chromosome: 'chr1', start: 5, end: 5, ref: 'T', alt: 'A' });
      expect(syn.impact.severity).toBe('Low');
      expect(syn.impact.description).toMatch(/Synonymous/i);

      // GCT -> CCT (Ala -> Pro) at pos 3
      const mis = await analyzer.analyzeVariant({ chromosome: 'chr1', start: 3, end: 3, ref: 'G', alt: 'C' });
      expect(mis.impact.severity).toBe('Moderate');
      expect(mis.impact.description).toMatch(/Missense/i);

      // TGG -> TAG (Trp -> *) at pos 10
      const non = await analyzer.analyzeVariant({ chromosome: 'chr1', start: 10, end: 10, ref: 'G', alt: 'A' });
      expect(non.impact.severity).toBe('High');
      expect(non.impact.description).toMatch(/Nonsense/i);

      // TAA -> TCA (* -> Ser) at pos 13
      const stopLoss = await analyzer.analyzeVariant({ chromosome: 'chr1', start: 13, end: 13, ref: 'A', alt: 'C' });
      expect(stopLoss.impact.severity).toBe('High');
      expect(stopLoss.impact.description).toMatch(/Stop codon loss/i);
    });

    it('predicts Frameshift (High) with premature stop and In-frame InDel (Moderate)', async () => {
      const analyzer = new VariantAnalyzer(createBrowser({ chr1: [plusCds] }, { chr1: plusSeq }));

      // Delete T at pos 5 -> ATG GC(T->) TTA TGG TAA => ATG GCT TAT GGT AA (or insert A at pos 3 -> ATG AGC TTT ATG GTA A)
      // Deleting 'G' at pos 3 turns ATG GCT TTA TGG TAA into ATG CTT TAT GGT AA; try inserting 'TA' at pos 3 -> ATG TA GCT -> ATG TAG (*) premature stop!
      const fs = await analyzer.analyzeVariant({ chromosome: 'chr1', start: 3, end: 3, ref: 'G', alt: 'TAG' });
      expect(fs.impact.severity).toBe('High');
      expect(fs.impact.description).toMatch(/Frameshift/i);
      expect(fs.impact.details.some(d => d.includes('Premature stop'))).toBe(true);

      // In-frame insertion (+3 bp)
      const ins = await analyzer.analyzeVariant({ chromosome: 'chr1', start: 3, end: 3, ref: 'G', alt: 'GGGG' });
      expect(ins.impact.severity).toBe('Moderate');
      expect(ins.impact.description).toMatch(/In-frame insertion/i);

      // In-frame deletion (-3 bp)
      const del = await analyzer.analyzeVariant({ chromosome: 'chr1', start: 3, end: 6, ref: 'GCTT', alt: 'T' });
      expect(del.impact.severity).toBe('Moderate');
      expect(del.impact.description).toMatch(/In-frame deletion/i);
    });
  });

  describe('CDS impact prediction on - strand, non-coding, symbolic, and multi-gene selection', () => {
    it('translates minus-strand CDS using reverse complement and selects highest severity across overlapping features', async () => {
      // Coding strand: ATG GCT TAA -> reverse complement stored on + strand: TTA GCC AT -> TT AGCC AT? Wait: revComp('ATGGCTTAA') = 'TTAAGCCAT'
      const revSeq = UnifiedSequenceProcessing.reverseComplement('ATGGCTTAA', {
        caseSensitive: true,
        validateInput: false,
      }).sequence;
      const minusCds = {
        type: 'CDS',
        start: 0,
        end: revSeq.length - 1,
        strand: '-',
        qualifiers: { gene: 'revGene', product: 'Reverse protein' },
      };
      const lowGene = {
        type: 'gene',
        start: 0,
        end: revSeq.length - 1,
        strand: '-',
        qualifiers: { gene: 'revGene' },
      };
      const analyzer = new VariantAnalyzer(createBrowser({ chr1: [lowGene, minusCds] }, { chr1: revSeq }));

      // In revSeq 'TTAAGCCAT', index 4 is 'G' (complement of coding 'C' in GCT, codon 2 base 2).
      // Replacing pos 4 (working pos = 9 - 4 - 1 = 4) G->T changes GCT (Ala) -> GTT (Val) [Wait: VariantAnalyzer applies variant.ref/alt directly on workingSequence]
      const res = await analyzer.analyzeVariant({ chromosome: 'chr1', start: 4, end: 4, ref: 'C', alt: 'A' });
      expect(res.affectedGenes).toHaveLength(2);
      // CDS Missense/Moderate should beat gene/Low
      expect(res.impact.severity).toBe('Moderate');
      expect(res.impact.type).toBe('CDS');
    });

    it('returns Moderate for rRNA/tRNA genes and Unknown for symbolic alleles', async () => {
      const rrna = { type: 'rRNA', start: 0, end: 20, strand: '+', qualifiers: { gene: 'rrsA' } };
      const trna = { type: 'tRNA', start: 30, end: 50, strand: '+', qualifiers: { gene: 'trnA' } };
      const analyzer = new VariantAnalyzer(createBrowser({ chr1: [rrna, trna] }, { chr1: 'ACGT'.repeat(20) }));

      const rRes = analyzer.analyzeNonCodingImpact({}, rrna);
      expect(rRes.severity).toBe('Moderate');
      expect(rRes.description).toMatch(/rRNA/i);

      const tRes = analyzer.analyzeNonCodingImpact({}, trna);
      expect(tRes.severity).toBe('Moderate');
      expect(tRes.description).toMatch(/tRNA/i);

      const sym = await analyzer.analyzeVariant({ chromosome: 'chr1', start: 5, end: 5, ref: 'A', alt: '<DEL>' });
      expect(sym.impact.severity).toBe('Unknown');
      expect(sym.location.region).toBe('Unresolved');
    });

    it('generates XSS-escaped HTML report', async () => {
      const analyzer = new VariantAnalyzer(createBrowser({ chr1: [] }, { chr1: 'ACGT'.repeat(10) }));
      const analysis = await analyzer.analyzeVariant({
        chromosome: 'chr1',
        start: 2,
        end: 2,
        ref: 'G',
        alt: 'A',
        id: '<script>alert(1)</script>',
        filter: 'PASS',
        quality: 99,
      });
      const html = analyzer.generateVariantReport(analysis);
      expect(html).not.toContain('<script>');
      expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(html).toContain('chr1:3');
    });
  });
});

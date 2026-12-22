import { describe, it, expect, vi, beforeEach } from 'vitest';
import BlastTrackRenderer from '../../src/renderer/modules/tracks/BlastTrackRenderer.js';
import BlastManager from '../../src/renderer/modules/BlastManager.js';
import TrackRenderer from '../../src/renderer/modules/TrackRenderer.js';

function createMockTrackRenderer(hits = [], viewport = { start: 0, end: 1000 }, settingsOverride = {}) {
  const genomeBrowser = {
    currentPosition: { ...viewport },
    currentSequence: { chr1: 'A'.repeat(5000) },
    displayGenomeView: vi.fn(),
    makeDraggable: vi.fn(),
    genomeNavigationBar: { update: vi.fn() },
    viewManager: { updateCurrentViewPosition: vi.fn() },
    visibleTracks: new Set(['blast']),
    updateStatus: vi.fn(),
    blastManager: {
      searchResults: { hits },
      getAllBlastResults: vi.fn(() => hits),
      showResultDetails: vi.fn(),
      showBlastModal: vi.fn(),
      showResultsModal: vi.fn(),
    },
  };

  const trackRenderer = new TrackRenderer(genomeBrowser);
  trackRenderer.trackSettings.blast = {
    ...trackRenderer._getDefaultTrackSettings('blast'),
    ...settingsOverride,
  };
  return { trackRenderer, genomeBrowser };
}

describe('BlastTrackRenderer', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  describe('Normalization & Metric Formatting', () => {
    it('normalizes local BLAST string percentages without double-percent bugs', () => {
      const normalized = BlastTrackRenderer.normalizeHit({
        accession: 'NC_000913.3',
        description: 'Escherichia coli K-12',
        score: '312.4 bits',
        bitScore: 312.4,
        evalue: '1.5e-85',
        identity: '98.5%',
        coverage: '100.0%',
        hitRange: { from: 100, to: 500 },
        queryRange: { from: 1, to: 400 },
      });

      expect(normalized.identityPercent).toBeCloseTo(98.5);
      expect(normalized.identityFormatted).toBe('98.5%');
      expect(normalized.coverageFormatted).toBe('100.0%');
      expect(normalized.bitScore).toBeCloseTo(312.4);
      expect(normalized.evalueNum).toBeCloseTo(1.5e-85);
      expect(normalized.evalueFormatted).toBe('1.5e-85');
      expect(normalized.isForward).toBe(true);
    });

    it('detects reverse-strand alignments and preserves multi-HSP blocks', () => {
      const normalized = BlastTrackRenderer.normalizeHit({
        accession: 'MULTI_HSP_1',
        description: 'Split alignment',
        bitScore: 150,
        evalue: 1e-30,
        identityPercent: 92.3,
        coverage: 88,
        hitRange: { from: 900, to: 200 },
        hsps: [
          { hitFrom: 900, hitTo: 700, queryFrom: 1, queryTo: 201, bitScore: 95, alignLen: 201, identity: 190 },
          { hitFrom: 400, hitTo: 200, queryFrom: 202, queryTo: 402, bitScore: 55, alignLen: 201, identity: 180 },
        ],
      });

      expect(normalized.isForward).toBe(false);
      expect(normalized.hsps).toHaveLength(2);
      expect(normalized.hsps[0].start).toBe(200);
      expect(normalized.hsps[1].start).toBe(700);
      expect(normalized.spanStart).toBe(200);
      expect(normalized.spanEnd).toBe(900);
    });
  });

  describe('Color Schemes', () => {
    const highHit = BlastTrackRenderer.normalizeHit({
      accession: 'H1',
      bitScore: 250,
      evalue: '1e-60',
      identityPercent: 99.1,
      hitRange: { from: 10, to: 300 },
    });
    const lowRevHit = BlastTrackRenderer.normalizeHit({
      accession: 'H2',
      bitScore: 32,
      evalue: '0.5',
      identityPercent: 72.0,
      hitRange: { from: 300, to: 10 },
    });

    it('applies NCBI bit-score colors by default', () => {
      expect(BlastTrackRenderer.getHitColor(highHit, { colorScheme: 'score' }).fill).toBe('#dc2626');
      expect(BlastTrackRenderer.getHitColor(lowRevHit, { colorScheme: 'score' }).fill).toBe('#64748b');
    });

    it('applies identity, evalue, and strand color schemes', () => {
      expect(BlastTrackRenderer.getHitColor(highHit, { colorScheme: 'identity' }).fill).toBe('#059669');
      expect(BlastTrackRenderer.getHitColor(lowRevHit, { colorScheme: 'identity' }).fill).toBe('#dc2626');

      expect(BlastTrackRenderer.getHitColor(highHit, { colorScheme: 'evalue' }).fill).toBe('#dc2626');
      expect(BlastTrackRenderer.getHitColor(lowRevHit, { colorScheme: 'evalue' }).fill).toBe('#64748b');

      expect(BlastTrackRenderer.getHitColor(highHit, { colorScheme: 'strand' }).fill).toBe('#2563eb');
      expect(BlastTrackRenderer.getHitColor(lowRevHit, { colorScheme: 'strand' }).fill).toBe('#ea580c');
    });
  });

  describe('Filtering & Sorting', () => {
    const hits = [
      BlastTrackRenderer.normalizeHit({
        accession: 'A',
        bitScore: 100,
        evalue: '1e-20',
        identityPercent: 85,
        hitRange: { from: 500, to: 700 },
      }),
      BlastTrackRenderer.normalizeHit({
        accession: 'B',
        bitScore: 220,
        evalue: '1e-60',
        identityPercent: 98,
        hitRange: { from: 100, to: 350 },
      }),
      BlastTrackRenderer.normalizeHit({
        accession: 'C',
        bitScore: 60,
        evalue: '0.01',
        identityPercent: 95,
        hitRange: { from: 250, to: 450 },
      }),
    ];

    it('filters by minIdentity and maxEvalue', () => {
      const filtered = BlastTrackRenderer.filterAndSortHits(hits, { minIdentity: 90, maxEvalue: 1e-10 });
      expect(filtered.map(h => h.accession)).toEqual(['B']);
    });

    it('sorts by score, evalue, identity, and position', () => {
      expect(BlastTrackRenderer.filterAndSortHits(hits, { sortBy: 'score' }).map(h => h.accession)).toEqual([
        'B',
        'A',
        'C',
      ]);
      expect(BlastTrackRenderer.filterAndSortHits(hits, { sortBy: 'identity' }).map(h => h.accession)).toEqual([
        'B',
        'C',
        'A',
      ]);
      expect(BlastTrackRenderer.filterAndSortHits(hits, { sortBy: 'position' }).map(h => h.accession)).toEqual([
        'B',
        'C',
        'A',
      ]);
    });
  });

  describe('Mismatch & Gap Extraction', () => {
    it('extracts genomic coordinates of mismatches and gaps for forward and reverse strands', () => {
      const fwd = BlastTrackRenderer.extractAlignmentVariations({
        hitFrom: 100,
        hitTo: 105,
        isForward: true,
        querySeq: 'ATG-CA',
        hitSeq: 'ACGTC-',
      });
      expect(fwd.mismatches).toEqual([{ pos: 101, queryBase: 'T', subjectBase: 'C' }]);
      expect(fwd.gaps).toEqual([
        { pos: 103, type: 'deletion', subjectBase: 'T' },
        { pos: 105, type: 'insertion', queryBase: 'A' },
      ]);

      const rev = BlastTrackRenderer.extractAlignmentVariations({
        hitFrom: 205,
        hitTo: 202,
        isForward: false,
        querySeq: 'ATGC',
        hitSeq: 'AAGC',
      });
      expect(rev.mismatches).toEqual([{ pos: 204, queryBase: 'T', subjectBase: 'A' }]);
    });
  });

  describe('Interval Packing & Track Rendering', () => {
    it('packs overlapping hits into separate lanes and respects maxRows overflow', () => {
      const placements = [
        { boxStart: 10, boxEnd: 120 },
        { boxStart: 50, boxEnd: 180 },
        { boxStart: 150, boxEnd: 260 },
        { boxStart: 60, boxEnd: 160 },
      ];

      const packed = BlastTrackRenderer.packPlacementsIntoRows(placements, { maxRows: 2 });
      expect(packed.rows).toHaveLength(2);
      // Row 0 gets [10..120] and [150..260] (gap >= 10), Row 1 gets [50..180], 4th overflows
      expect(packed.rows[0]).toHaveLength(2);
      expect(packed.rows[1]).toHaveLength(1);
      expect(packed.overflowCount).toBe(1);
    });

    it('renders SVG multi-HSP connectors, mismatch ticks, toolbar legend, and collapsible out-of-view drawer', () => {
      const hits = [
        {
          accession: 'HIT_VISIBLE',
          description: 'Visible multi-HSP hit',
          bitScore: 240,
          evalue: '1e-70',
          identity: '95.0%',
          coverage: '100%',
          hitRange: { from: 100, to: 600 },
          queryRange: { from: 1, to: 200 },
          hsps: [
            {
              hitFrom: 100,
              hitTo: 250,
              queryFrom: 1,
              queryTo: 151,
              bitScore: 140,
              querySeq: 'ATGCTAGCTA',
              hitSeq: 'ACGCTAGCTA',
            },
            {
              hitFrom: 450,
              hitTo: 600,
              queryFrom: 152,
              queryTo: 302,
              bitScore: 100,
              querySeq: 'GGCTA',
              hitSeq: 'GGCTA',
            },
          ],
        },
        {
          accession: 'HIT_OUTSIDE',
          description: 'Outside viewport hit',
          bitScore: 120,
          evalue: '1e-25',
          identity: '91.2%',
          coverage: '80%',
          hitRange: { from: 3200, to: 2900 },
          queryRange: { from: 1, to: 300 },
        },
      ];

      const { trackRenderer, genomeBrowser } = createMockTrackRenderer(hits, { start: 0, end: 1000 });
      const track = trackRenderer.createBlastTrack('chr1');

      expect(track.querySelector('.blast-track-toolbar')).not.toBeNull();
      expect(track.querySelector('.blast-track-legend')).not.toBeNull();
      expect(track.querySelectorAll('.blast-hit-element')).toHaveLength(1);
      expect(track.querySelectorAll('.blast-hit-arrow')).toHaveLength(2);
      expect(track.querySelectorAll('.blast-hsp-connector')).toHaveLength(1);
      expect(track.querySelectorAll('.blast-mismatch-tick')).toHaveLength(1);

      const drawer = track.querySelector('details.out-of-view-blast-section');
      expect(drawer).not.toBeNull();
      expect(drawer.open).toBe(false);
      expect(drawer.querySelectorAll('.out-of-view-blast-item')).toHaveLength(1);

      // Clicking Jump navigates safely to the reverse-strand out-of-view hit
      const jumpBtn = drawer.querySelector('.out-of-view-blast-item .blast-nav-btn');
      jumpBtn.click();
      expect(genomeBrowser.displayGenomeView).toHaveBeenCalled();
      expect(genomeBrowser.currentPosition.start).toBeGreaterThanOrEqual(2500);
      expect(genomeBrowser.currentPosition.end).toBeLessThanOrEqual(3600);
    });

    it('renders a clean empty state with Run BLAST button when no results exist', () => {
      const { trackRenderer, genomeBrowser } = createMockTrackRenderer([], { start: 0, end: 1000 });
      const track = trackRenderer.createBlastTrack('chr1');

      const runBtn = track.querySelector('.blast-empty-state .blast-track-action-btn');
      expect(runBtn).not.toBeNull();
      runBtn.click();
      expect(genomeBrowser.blastManager.showBlastModal).toHaveBeenCalledTimes(1);
    });
  });

  describe('Safe Navigation Calculation', () => {
    it('centers reverse-strand hits and clamps within chromosome bounds', () => {
      const range = BlastTrackRenderer.computeNavigationRange(
        { hitRange: { from: 4950, to: 4850 } },
        { start: 0, end: 1000 },
        5000
      );
      expect(range.start).toBe(4000);
      expect(range.end).toBe(5000);
    });
  });

  describe('BlastManager.showResultDetails dialog', () => {
    it('renders formatted alignment without [object Object] or double percent signs', () => {
      const manager = Object.create(BlastManager.prototype);
      manager.app = { genomeBrowser: null };

      const dialog = manager.showResultDetails({
        accession: 'NC_000913.3',
        description: 'Test <script>alert(1)</script> hit',
        score: '210.5 bits',
        bitScore: 210.5,
        evalue: '2.1e-55',
        identity: '97.4%',
        coverage: '99.0%',
        mismatches: 2,
        gaps: 0,
        hitRange: { from: 100, to: 109 },
        queryRange: { from: 1, to: 10 },
        alignment: {
          query: 'ATGCTAGCTA',
          subject: 'ACGCTAGCTA',
          match: '| ||||||||',
        },
      });

      expect(dialog).not.toBeNull();
      expect(dialog.className).toBe('blast-detail-dialog');
      expect(dialog.textContent).toContain('97.4%');
      expect(dialog.textContent).not.toContain('97.4%%');
      expect(dialog.textContent).not.toContain('[object Object]');
      expect(dialog.querySelector('script')).toBeNull();
      expect(dialog.querySelector('pre').textContent).toContain('ATGCTAGCTA');
      dialog.remove();
    });
  });
});

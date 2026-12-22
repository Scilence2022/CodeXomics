import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PlasmidMapEngine = require('../../src/renderer/modules/PlasmidMapEngine.js');
const RestrictionEnzymeDatabase = require('../../src/renderer/modules/chat/services/RestrictionEnzymeDatabase.js');

describe('PlasmidMapEngine', () => {
  it('packs names across the angular seam by priority and flips lower arcs for readability', () => {
    const items = [1, 2, 3].map(priority => ({
      angle: priority === 1 ? 0.01 : 2 * Math.PI - 0.01,
      widthPx: 40,
      priority,
    }));
    const { placed, dropped } = PlasmidMapEngine.layoutArcLabels(items);
    expect(placed.map(item => item.priority)).toEqual([3, 2]);
    expect(dropped).toEqual([items[0]]);
    expect(PlasmidMapEngine.arcTextPath(0, 0, 100, Math.PI / 2, 0.2).flipped).toBe(true);
    expect(PlasmidMapEngine.arcTextPath(0, 0, 100, -Math.PI / 2, 0.2).flipped).toBe(false);
    expect(PlasmidMapEngine.contrastTextColor('#fff')).toBe('#1f2937');
    expect(PlasmidMapEngine.contrastTextColor('#113355')).toBe('#ffffff');
  });

  it('computes sequence composition, MW, and circular sliding-window GC profile', () => {
    const stats = PlasmidMapEngine.computeSequenceStats('GGCCATAT');
    expect(stats.length).toBe(8);
    expect(stats.gcPercent).toBeCloseTo(50, 5);
    expect(stats.atPercent).toBeCloseTo(50, 5);
    expect(stats.mwKda).toBeCloseTo((8 * 617.96) / 1000, 3);

    const seq = 'GGGGGGGGGG' + 'AAAAAAAAAA'.repeat(4) + 'GGGGGGGGGG';
    const profile = PlasmidMapEngine.computeGCProfile(seq, 24);
    expect(profile.bins).toHaveLength(24);
    expect(profile.max).toBeGreaterThan(0.75);
    expect(profile.min).toBeLessThan(0.25);
    expect(profile.skewBins).toHaveLength(24);
    expect(Math.max(...profile.skewBins)).toBe(1);
    expect(Math.min(...profile.skewBins)).toBe(0);

    const rings = PlasmidMapEngine.buildGCRingPaths(profile, 310, 280, 90, 14, 0);
    expect(rings.abovePath).toContain('M ');
    expect(rings.abovePath).toContain('Z');
    expect(rings.belowPath).toContain('M ');
    expect(rings.meanPath).toContain('A 90,90');

    const skewRings = PlasmidMapEngine.buildGCRingPaths({ bins: profile.skewBins, mean: 0 }, 310, 280, 70, 10, 0, 1);
    expect(skewRings.abovePath).toContain('L ');
    expect(skewRings.meanPath).toContain('A 70,70');
  });

  it('extracts cross-origin compound feature DNA, reverse-complements minus strand, and translates CDS', () => {
    // 1..3 = CAT, 10..15 = GGATCC (1-based)
    const seq = 'CATAAAAAAAGGATCC';
    // Forward cross-origin: 14..16 (TCC) + 1..3 (CAT) = TCCCAT
    const fwd = PlasmidMapEngine.extractFeatureSequence(
      seq,
      [
        { start: 14, end: 16 },
        { start: 1, end: 3 },
      ],
      1
    );
    expect(fwd).toBe('TCCCAT');

    // Reverse cross-origin: complement of TCCCAT = ATGGGA -> translates to MG
    const rev = PlasmidMapEngine.extractFeatureSequence(
      seq,
      [
        { start: 14, end: 16 },
        { start: 1, end: 3 },
      ],
      -1
    );
    expect(rev).toBe('ATGGGA');
    expect(PlasmidMapEngine.translateDNA(rev)).toBe('MG');
  });

  it('resolves feature colors by type, custom GenBank ApEinfo qualifier, or strand', () => {
    const cdsColor = PlasmidMapEngine.featureColor({ type: 'CDS', qualifiers: {} }, 'forward', 'type');
    expect(cdsColor.fill).toBe('#10b981');

    const custom = PlasmidMapEngine.featureColor(
      { type: 'misc_feature', qualifiers: { ApEinfo_fwdcolor: '#ff6600' } },
      'forward',
      'type'
    );
    expect(custom.fill).toBe('#ff6600');

    const strandRev = PlasmidMapEngine.featureColor({ type: 'CDS', qualifiers: {} }, 'reverse', 'strand');
    expect(strandRev.fill).toBe('#10b981');
    const strandFwd = PlasmidMapEngine.featureColor({ type: 'CDS', qualifiers: {} }, 'forward', 'strand');
    expect(strandFwd.fill).toBe('#3b82f6');
  });

  it('packs overlapping features into distinct concentric lanes while sharing lanes when non-overlapping', () => {
    const entries = [
      { segments: [{ start: 10, end: 400 }], direction: 'forward' },
      { segments: [{ start: 100, end: 300 }], direction: 'forward' }, // overlaps #0
      { segments: [{ start: 500, end: 800 }], direction: 'forward' }, // disjoint from #0
      {
        segments: [
          { start: 950, end: 1000 },
          { start: 1, end: 50 },
        ],
        direction: 'forward', // wraps origin and overlaps #0 (starts at 10)
      },
      { segments: [{ start: 200, end: 600 }], direction: 'reverse' },
    ];
    const layout = PlasmidMapEngine.assignFeatureLanes(entries, 1000, { backboneR: 148 });
    const l0 = layout.laneMap.get(0);
    const l1 = layout.laneMap.get(1);
    const l2 = layout.laneMap.get(2);
    const l3 = layout.laneMap.get(3);
    const l4 = layout.laneMap.get(4);

    expect(l0.lane).toBe(0);
    expect(l1.lane).toBe(1);
    expect(l2.lane).toBe(0);
    expect(l3.lane).toBeGreaterThan(0); // cross-origin overlap with #0
    expect(l4.outerR).toBeLessThan(148); // reverse sits inside backbone
    expect(l0.innerR).toBeGreaterThan(148); // forward sits outside backbone
  });

  it('generates directional arrow paths with flush caps on cross-origin joins and valid coordinates', () => {
    const capsFwd = PlasmidMapEngine.computeSegmentCaps(
      [
        { start: 90, end: 100 },
        { start: 1, end: 15 },
      ],
      100,
      'forward'
    );
    expect(capsFwd).toEqual([
      { headCap: false, tailCap: true },
      { headCap: true, tailCap: false },
    ]);

    const capsRev = PlasmidMapEngine.computeSegmentCaps(
      [
        { start: 90, end: 100 },
        { start: 1, end: 15 },
      ],
      100,
      'reverse'
    );
    expect(capsRev).toEqual([
      { headCap: true, tailCap: false },
      { headCap: false, tailCap: true },
    ]);

    const dFwd = PlasmidMapEngine.directionalArcPath({
      start0: 0,
      span: 20,
      length: 100,
      innerR: 152,
      outerR: 164,
      direction: 'forward',
    });
    expect(dFwd).toMatch(/^M /);
    expect(dFwd).not.toContain('NaN');
    expect(dFwd).toMatch(/Z$/);

    const dFull = PlasmidMapEngine.directionalArcPath({
      start0: 0,
      span: 100,
      length: 100,
      innerR: 152,
      outerR: 164,
      direction: 'forward',
    });
    expect(dFull).not.toContain('NaN');
    expect(dFull).toMatch(/Z$/);

    // Round-trip angle <-> base coordinate conversion
    const pt = PlasmidMapEngine.polarToCartesian(310, 280, 148, PlasmidMapEngine.baseToAngle(250, 1000, 0));
    expect(PlasmidMapEngine.pointToBase(pt.x, pt.y, 310, 280, 1000, 0)).toBe(251);
  });

  it('lays out radial callout labels without vertical overlap on either hemisphere', () => {
    // 10 tightly clustered labels near 3 o'clock (angle ~ 0)
    const items = Array.from({ length: 10 }, (_, i) => ({
      text: `Feature_${i}`,
      angle: -0.1 + i * 0.02,
      anchorR: 165,
      priority: 10 - i,
    }));
    const placed = PlasmidMapEngine.computeRadialLabels(items, {
      cx: 310,
      cy: 280,
      labelRadius: 190,
      minY: 20,
      maxY: 540,
      minGap: 14,
    });
    expect(placed).toHaveLength(10);
    const ys = placed.map(p => p.y).sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i++) {
      expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(13.9);
    }
    expect(ys[0]).toBeGreaterThanOrEqual(20);
    expect(ys[ys.length - 1]).toBeLessThanOrEqual(540);
  });

  it('finds circular restriction sites including origin-spanning motifs and non-palindromic Type IIS sites', () => {
    const db = new RestrictionEnzymeDatabase();
    // Place EcoRI (GAATTC) across origin: 'TC' at 1..2 and 'GAAT' at end (len-3..len)
    // Place BamHI (GGATCC) at position 21..26
    // Place reverse-strand BsaI (GAGACC = rc of GGTCTC) at position 50..55
    const seq = 'TC' + 'A'.repeat(18) + 'GGATCC' + 'T'.repeat(23) + 'GAGACC' + 'A'.repeat(20) + 'GAAT';
    const matches = PlasmidMapEngine.findCircularRestrictionSites(seq, {
      enzymeDb: db,
      specificEnzymes: ['EcoRI', 'BamHI', 'BsaI'],
      maxCuts: 0,
    });

    const ecoRI = matches.find(e => e.name === 'EcoRI');
    expect(ecoRI).toBeDefined();
    expect(ecoRI.cuts).toBe(1);
    expect(ecoRI.sites[0].wrapsOrigin).toBe(true);
    expect(ecoRI.sites[0].segments).toEqual([
      { start: seq.length - 3, end: seq.length },
      { start: 1, end: 2 },
    ]);

    const bamHI = matches.find(e => e.name === 'BamHI');
    expect(bamHI.cuts).toBe(1);
    expect(bamHI.sites[0].start).toBe(21);
    expect(bamHI.sites[0].wrapsOrigin).toBe(false);

    const bsaI = matches.find(e => e.name === 'BsaI');
    expect(bsaI.cuts).toBe(1);
    expect(bsaI.sites[0].strand).toBe('-');
  });

  it('computes exact circular virtual digests for 0, 1, and N cuts with wrap-around fragments', () => {
    const length = 1000;

    // 0 cuts -> 1 intact circular molecule
    const uncut = PlasmidMapEngine.computeCircularDigest(length, []);
    expect(uncut.circular).toBe(true);
    expect(uncut.fragments).toHaveLength(1);
    expect(uncut.fragments[0].length).toBe(1000);

    // 1 cut -> 1 linearized full-length fragment spanning origin
    const single = PlasmidMapEngine.computeCircularDigest(length, [
      { enzyme: 'EcoRI', topCut0: 250, overhangType: "5'_overhang", overhangLength: 4 },
    ]);
    expect(single.circular).toBe(false);
    expect(single.fragments).toHaveLength(1);
    expect(single.fragments[0].length).toBe(1000);
    expect(single.fragments[0].wrapsOrigin).toBe(true);
    expect(single.fragments[0].segments).toEqual([
      { start: 251, end: 1000 },
      { start: 1, end: 250 },
    ]);

    // 2 cuts -> 2 linear fragments summing to 1000 bp (one wraps origin)
    const double = PlasmidMapEngine.computeCircularDigest(length, [
      { enzyme: 'EcoRI', topCut0: 200, overhangType: "5'_overhang", overhangLength: 4 },
      { enzyme: 'BamHI', topCut0: 700, overhangType: "5'_overhang", overhangLength: 4 },
    ]);
    expect(double.fragments).toHaveLength(2);
    expect(double.fragments.map(f => f.length)).toEqual([500, 500]);
    expect(double.fragments[0].wrapsOrigin).toBe(false);
    expect(double.fragments[1].wrapsOrigin).toBe(true);
    expect(double.fragments[1].segments).toEqual([
      { start: 701, end: 1000 },
      { start: 1, end: 200 },
    ]);

    const gel = PlasmidMapEngine.buildMiniGelSvg(double.fragments);
    expect(gel).toContain('<svg');
    expect(gel).toContain('data-fragment="0"');
    expect(gel).toContain('data-fragment="1"');
  });

  it('packs primers into outer concentric lanes and generates outer half-arrow paths', () => {
    const primers = [
      { start: 100, end: 120, strand: 1 },
      { start: 110, end: 130, strand: -1 }, // overlaps #0
      { start: 500, end: 520, strand: 1 }, // disjoint from #0 and #1
    ];
    const layout = PlasmidMapEngine.assignPrimerLanes(primers, 1000, { baseR: 152 });
    const l0 = layout.laneMap.get(0);
    const l1 = layout.laneMap.get(1);
    const l2 = layout.laneMap.get(2);

    expect(l0.innerR).toBe(152);
    expect(l1.lane).toBe(1);
    expect(l1.innerR).toBeGreaterThan(l0.outerR);
    expect(l2.lane).toBe(0);
    expect(layout.maxOuterR).toBe(l1.outerR);

    const dFwd = PlasmidMapEngine.primerHalfArrowPath({
      start0: 99,
      span: 21,
      length: 1000,
      radius: l0.innerR,
      direction: 'forward',
      cx: 320,
      cy: 230,
    });
    const dRev = PlasmidMapEngine.primerHalfArrowPath({
      start0: 109,
      span: 21,
      length: 1000,
      radius: l1.innerR,
      direction: 'reverse',
      cx: 320,
      cy: 230,
    });
    expect(dFwd).toMatch(/^M /);
    expect(dFwd).toMatch(/Z$/);
    expect(dFwd).not.toContain('NaN');
    expect(dFwd).toContain('A 152.00,152.00');
    expect(dFwd).toContain('A 153.80,153.80');
    expect(dRev).toMatch(/^M /);
    expect(dRev).toMatch(/Z$/);
    expect(dRev).not.toContain('NaN');

    // Local obstacle avoidance: primers hug baseR where open, stepping outside only where overlapping an outer feature
    const withObstacles = PlasmidMapEngine.assignPrimerLanes(
      [
        { start: 100, end: 120, strand: 1 }, // overlaps outer feature at 80..150
        { start: 500, end: 520, strand: 1 }, // clear region -> hugs backbone baseR
      ],
      1000,
      {
        baseR: 142,
        obstacleGap: 3,
        obstacles: [{ segments: [{ start: 80, end: 150 }], outerR: 154 }],
      }
    );
    expect(withObstacles.laneMap.get(0).innerR).toBe(157);
    expect(withObstacles.laneMap.get(1).innerR).toBe(142);
  });

  it('resolves commercial, supplier, Type IIS, and nicking enzyme sets and computes menu counts', () => {
    const db = new RestrictionEnzymeDatabase();
    const allCommercial = PlasmidMapEngine.getEnzymeSetCandidates(db, 'all-commercial');
    const nonredundant = PlasmidMapEngine.getEnzymeSetCandidates(db, 'nonredundant-commercial');
    const neb = PlasmidMapEngine.getEnzymeSetCandidates(db, 'neb');
    const thermo = PlasmidMapEngine.getEnzymeSetCandidates(db, 'thermo-fisher');
    const sixPlus = PlasmidMapEngine.getEnzymeSetCandidates(db, 'six-plus');
    const typeIIs = PlasmidMapEngine.getEnzymeSetCandidates(db, 'type-iis');
    const nicking = PlasmidMapEngine.getEnzymeSetCandidates(db, 'nicking');

    expect(allCommercial.length).toBeGreaterThan(nonredundant.length);
    expect(neb.length).toBeGreaterThan(150);
    expect(thermo.length).toBeGreaterThan(150);
    const suppliers = PlasmidMapEngine.getCommercialSuppliers(db);
    expect(suppliers.some(s => s.code === 'K' && s.name === 'TaKaRa' && s.count > 50)).toBe(true);
    const takara = PlasmidMapEngine.getEnzymeSetCandidates(db, 'supplier:K');
    expect(takara.length).toBeGreaterThan(50);
    expect(takara.every(e => e.supplierCodes.includes('K'))).toBe(true);
    expect(sixPlus.every(e => e.recognitionLength >= 6)).toBe(true);
    expect(typeIIs.some(e => e.name === 'BsaI')).toBe(true);
    expect(nicking.length).toBe(12);

    // Sequence containing unique EcoRI (GAATTC), dual BamHI (GGATCC x2), and Nb.BbvCI (CCTCAGC)
    const seq = 'AAAAAGAATTCAAAAAGGATCCAAAAACCTCAGCAAAAAGGATCCAAAAA';
    const counts = PlasmidMapEngine.computeEnzymeMenuCounts(seq, db);
    expect(counts['all-commercial']).toBe(allCommercial.length);
    expect(counts['nonredundant-commercial']).toBe(nonredundant.length);
    expect(counts.nicking).toBe(12);
    expect(counts['unique-cutters']).toBeGreaterThanOrEqual(1);
    expect(counts['unique-dual']).toBeGreaterThanOrEqual(counts['unique-cutters']);
    expect(counts['unique-six-plus']).toBeGreaterThanOrEqual(1);
    expect(counts.noncutters).toBeGreaterThan(0);

    // Nicking endonucleases scan circularly and are excluded from dsDNA digest fragmentation
    const nickHits = PlasmidMapEngine.findCircularRestrictionSites(seq, {
      enzymeDb: db,
      preset: 'nicking',
      maxCuts: 0,
    });
    const nbBbvCI = nickHits.find(e => e.name === 'Nb.BbvCI');
    expect(nbBbvCI).toBeDefined();
    expect(nbBbvCI.nicking).toBe(true);
    expect(nbBbvCI.cuts).toBe(1);
    expect(Number.isFinite(nbBbvCI.sites[0].cutPos)).toBe(true);

    const digest = PlasmidMapEngine.computeCircularDigest(seq.length, nbBbvCI.sites);
    expect(digest.cuts).toHaveLength(0);
    expect(digest.fragments[0].circular).toBe(true);
  });

  it('caps radial lane explosion for dense point-feature clusters and shares outward lanes for unknown-strand features', () => {
    const length = 4361;
    const entries = [
      // 8 clustered 1-bp forward features and 8 reverse features near origin
      ...Array.from({ length: 8 }, (_, i) => ({ segments: [{ start: 1 + i, end: 1 + i }], direction: 'forward' })),
      ...Array.from({ length: 8 }, (_, i) => ({ segments: [{ start: 1 + i, end: 1 + i }], direction: 'reverse' })),
      // An unknown-strand repeat far from origin should share lane 0 instead of stacking outside all forward lanes
      { segments: [{ start: 2200, end: 2230 }], direction: 'unknown' },
    ];
    const layout = PlasmidMapEngine.assignFeatureLanes(entries, length, { backboneR: 138, bandThickness: 12 });
    expect(layout.maxOuterR).toBeLessThan(190);
    expect(layout.minInnerR).toBeGreaterThan(85);
    expect(layout.thickness).toBeGreaterThanOrEqual(9);
    // Unknown-strand feature at 2200 shares lane 0 (closest to backbone)
    expect(layout.laneMap.get(16).lane).toBe(0);
  });

  it('keeps mixed inner-feature and outer-enzyme radial callouts in strict angular order with radial stubs', () => {
    const items = [
      { text: 'OuterTop', angle: -0.35, anchorR: 185, priority: 300 },
      { text: 'InnerMid', angle: -0.25, anchorR: 148, priority: 400 },
      { text: 'OuterBot', angle: -0.15, anchorR: 185, priority: 300 },
    ];
    const placed = PlasmidMapEngine.computeRadialLabels(items, {
      cx: 320,
      cy: 230,
      labelRadius: 176,
      minY: 16,
      maxY: 444,
      minGap: 14,
      elbowLength: 8,
      leftEdge: 8,
      rightEdge: 632,
    });
    const byName = Object.fromEntries(placed.map(p => [p.text, p]));
    expect(byName.OuterTop.y).toBeLessThan(byName.InnerMid.y);
    expect(byName.InnerMid.y).toBeLessThan(byName.OuterBot.y);
    // Inner anchor routes through 4 points (anchor -> radial stub -> knee -> text)
    expect(byName.InnerMid.points.split(/\s+/)).toHaveLength(4);
  });

  it('supports backbone, outward, inward, type, and functional feature layout modes', () => {
    const length = 4000;
    const entries = [
      { type: 'CDS', segments: [{ start: 100, end: 1100 }], direction: 'forward' },
      { type: 'gene', segments: [{ start: 100, end: 1150 }], direction: 'forward' },
      { type: 'CDS', segments: [{ start: 1800, end: 2700 }], direction: 'reverse' },
      { type: 'promoter', segments: [{ start: 60, end: 95 }], direction: 'forward' },
      { type: 'rep_origin', segments: [{ start: 3000, end: 3500 }], direction: 'reverse' },
      { type: 'misc_feature', segments: [{ start: 1400, end: 1600 }], direction: 'unknown' },
    ];
    const baseOpts = { backboneR: 138, bandThickness: 12, laneGap: 3.5 };

    // 1. backbone (single compact ring straddling backbone)
    const backbone = PlasmidMapEngine.assignFeatureLanes(entries, length, { ...baseOpts, layout: 'backbone' });
    expect(backbone.trackGuides).toEqual([]);
    for (let i = 0; i < entries.length; i++) {
      const l = backbone.laneMap.get(i);
      expect(l.lane).toBe(0);
      expect(l.midR).toBeCloseTo(138, 4);
    }

    // 2. outward (all strands packed outside backbone)
    const outward = PlasmidMapEngine.assignFeatureLanes(entries, length, { ...baseOpts, layout: 'outward' });
    for (let i = 0; i < entries.length; i++) {
      expect(outward.laneMap.get(i).innerR).toBeGreaterThan(138);
    }
    expect(outward.laneMap.get(0).lane).not.toBe(outward.laneMap.get(1).lane); // overlapping CDS & gene separate

    // 3. inward (all strands packed inside backbone)
    const inward = PlasmidMapEngine.assignFeatureLanes(entries, length, { ...baseOpts, layout: 'inward' });
    for (let i = 0; i < entries.length; i++) {
      expect(inward.laneMap.get(i).outerR).toBeLessThan(138);
    }
    expect(inward.laneMap.get(0).lane).not.toBe(inward.laneMap.get(1).lane);

    // 4. type (one dedicated concentric ring per feature type in biological priority order)
    const byType = PlasmidMapEngine.assignFeatureLanes(entries, length, { ...baseOpts, layout: 'type' });
    expect(byType.trackGuides.map(g => g.key)).toEqual(['cds', 'gene', 'rep_origin', 'promoter', 'misc_feature']);
    expect(byType.laneMap.get(0).lane).toBe(byType.laneMap.get(2).lane); // both CDS share ring 0
    expect(byType.laneMap.get(1).lane).toBe(1); // gene on ring 1
    expect(byType.laneMap.get(4).lane).toBe(2); // rep_origin on ring 2
    expect(byType.laneMap.get(3).lane).toBe(3); // promoter on ring 3
    expect(byType.laneMap.get(5).lane).toBe(4); // misc_feature on ring 4
    expect(byType.laneMap.get(0).midR).toBeLessThan(byType.laneMap.get(5).midR);

    // 5. functional (groups into biological tiers, omitting empty ones)
    const functional = PlasmidMapEngine.assignFeatureLanes(entries, length, { ...baseOpts, layout: 'functional' });
    expect(functional.trackGuides.map(g => g.key)).toEqual(['coding', 'replication', 'regulatory', 'other']);
    expect(functional.laneMap.get(0).lane).toBe(0); // CDS -> coding
    expect(functional.laneMap.get(1).lane).toBe(0); // gene -> coding
    expect(functional.laneMap.get(2).lane).toBe(0); // reverse CDS -> coding
    expect(functional.laneMap.get(4).lane).toBe(1); // rep_origin -> replication
    expect(functional.laneMap.get(3).lane).toBe(2); // promoter -> regulatory
    expect(functional.laneMap.get(5).lane).toBe(3); // misc_feature -> other

    // 6. unknown layout falls back to strand
    const fallback = PlasmidMapEngine.assignFeatureLanes(entries, length, { ...baseOpts, layout: 'nonexistent' });
    expect(fallback.laneMap.get(0).innerR).toBeGreaterThan(138);
    expect(fallback.laneMap.get(2).outerR).toBeLessThan(138);
  });

  it('follows an arc by default and aligns enzyme labels on each side in vertical mode', () => {
    const items = [-1, 0, 0.65, 2, 3, 4].map(angle => ({ kind: 'enzyme', angle, anchorR: 185 }));
    const arc = PlasmidMapEngine.computeRadialLabels(items);
    const columns = PlasmidMapEngine.computeRadialLabels(items, { enzymeLabelLayout: 'vertical' });
    expect(columns.map(p => p.y)).toEqual(arc.map(p => p.y));
    for (const side of ['left', 'right']) {
      const curved = arc.filter(p => p.side === side);
      const aligned = columns.filter(p => p.side === side);
      expect(new Set(curved.map(p => p.textX)).size).toBe(3);
      expect(new Set(aligned.map(p => p.textX)).size).toBe(1);
      for (const label of [...curved, ...aligned]) {
        const [x, y] = label.points.split(' ').at(-1).split(',').map(Number);
        expect(x).toBeCloseTo(label.textX + (side === 'left' ? 3 : -3), 1);
        expect(y).toBeCloseTo(label.y, 1);
      }
    }
  });

  it.each(['arc', 'vertical', 'radial'])('keeps dense %s leaders clear across rotations', enzymeLabelLayout => {
    const length = 4361;
    const cx = 320;
    const cy = 230;
    const enzymeAnchorR = 206;

    const orient = (ax, ay, bx, by, cx0, cy0) => (bx - ax) * (cy0 - ay) - (by - ay) * (cx0 - ax);
    const segmentsCross = (a, b, c, d) => {
      if (
        Math.hypot(a[0] - c[0], a[1] - c[1]) < 0.5 ||
        Math.hypot(a[0] - d[0], a[1] - d[1]) < 0.5 ||
        Math.hypot(b[0] - c[0], b[1] - c[1]) < 0.5 ||
        Math.hypot(b[0] - d[0], b[1] - d[1]) < 0.5
      ) {
        return false;
      }
      const o1 = orient(a[0], a[1], b[0], b[1], c[0], c[1]);
      const o2 = orient(a[0], a[1], b[0], b[1], d[0], d[1]);
      const o3 = orient(c[0], c[1], d[0], d[1], a[0], a[1]);
      const o4 = orient(c[0], c[1], d[0], d[1], b[0], b[1]);
      return o1 * o2 < -1e-4 && o3 * o4 < -1e-4;
    };

    const buildItems = rot => {
      const ang = pos => PlasmidMapEngine.baseToAngle(pos - 1, length, rot);
      const enzymes = [
        ['EcoRV (187)', 187],
        ['NheI (229)', 229],
        ['BmtI (233)', 233],
        ['BamHI (375)', 375],
        ['SgrAI (410)', 410],
        ['SphI (566)', 566],
        ['BstENI (626)', 626],
        ['SalI (651)', 651],
        ['BoxI (716)', 716],
        ['EagI (939)', 939],
        ['NruI (974)', 974],
        ['Acc36I (1,054)', 1054],
        ['BsmI (1,359)', 1359],
        ['BssT1I (1,369)', 1369],
        ['BspEI (1,664)', 1664],
        ['PvuII (2,066)', 2066],
        ['NdeI (2,296)', 2296],
        ['PstI (3,611)', 3611],
        ['PvuI (3,736)', 3736],
        ['ScaI (3,846)', 3846],
        ['AatII (4,288)', 4288],
        ['EcoRI (4,359)', 4359],
        ['ClaI (24)', 24],
        ['HindIII (29)', 29],
      ].map(([text, pos]) => ({ kind: 'enzyme', text, angle: ang(pos), anchorR: enzymeAnchorR, priority: 300 }));

      const features = [
        ['tet', 680, 154],
        ['ROP protein', 2000, 172],
        ['misc_feature', 2380, 178],
        ['misc_binding', 2520, 168],
        ['rep_origin', 2600, 162],
        ['repeat_region', 3220, 200],
        ['bla', 3720, 154],
        ['mobile_element', 3900, 198],
        ['promoter', 4180, 188],
        ['promoter2', 4355, 188],
        ['promoter3', 10, 188],
      ].map(([text, pos, anchorR]) => ({ kind: 'feature', text, angle: ang(pos), anchorR, priority: 400 }));

      return [...enzymes, ...features];
    };

    for (const rot of [354, 0, 45, 90, 180, 270]) {
      const placed = PlasmidMapEngine.computeRadialLabels(buildItems(rot), {
        enzymeLabelLayout,
        cx,
        cy,
        labelRadius: 210,
        minY: 16,
        maxY: 444,
        minGap: 13,
        maxPerSide: 24,
        elbowLength: 8,
        leftEdge: 8,
        rightEdge: 632,
      });

      const polys = placed.map(p => p.points.split(/\s+/).map(pair => pair.split(',').map(Number)));
      for (let i = 0; i < polys.length; i++) {
        const pts = polys[i];
        // Every non-radial connector segment stays outside the enzyme anchor ring
        for (let s = 1; s < pts.length - 1; s++) {
          const minDist = PlasmidMapEngine._segmentMinOriginDist(
            pts[s][0] - cx,
            pts[s][1] - cy,
            pts[s + 1][0] - cx,
            pts[s + 1][1] - cy
          );
          expect(minDist).toBeGreaterThanOrEqual(enzymeAnchorR - 0.5);
        }
        // No two leader polylines intersect anywhere
        let crossings = 0;
        for (let j = i + 1; j < polys.length; j++) {
          for (let sa = 0; sa < pts.length - 1; sa++) {
            for (let sb = 0; sb < polys[j].length - 1; sb++) {
              if (segmentsCross(pts[sa], pts[sa + 1], polys[j][sb], polys[j][sb + 1])) {
                crossings++;
              }
            }
          }
        }
        expect(crossings).toBe(0);
      }
    }
  });

  it('uses isotonic minimum-displacement vertical packing to expand clusters symmetrically into available headroom', () => {
    const ys = PlasmidMapEngine._packVerticalPositions([200, 202, 204], 16, 444, 14);
    expect(ys).toHaveLength(3);
    // Centered around mean target 202 instead of anchoring at 200 and pushing purely downward
    expect(ys[0]).toBeCloseTo(188, 4);
    expect(ys[1]).toBeCloseTo(202, 4);
    expect(ys[2]).toBeCloseTo(216, 4);

    // Near top boundary: uses headroom between minY=16 and first target=22
    const topYs = PlasmidMapEngine._packVerticalPositions([22, 23, 24], 16, 444, 14);
    expect(topYs[0]).toBeCloseTo(16, 4);
    expect(topYs[1]).toBeCloseTo(30, 4);
    expect(topYs[2]).toBeCloseTo(44, 4);
  });

  it('groups co-located enzymes at identical cut sites and mirrors radial enzyme labels by hemisphere', () => {
    expect(PlasmidMapEngine.normalizeEnzymeLabelLayout('radial')).toBe('radial');
    expect(PlasmidMapEngine.normalizeEnzymeLabelLayout('vertical')).toBe('vertical');
    expect(PlasmidMapEngine.normalizeEnzymeLabelLayout('unknown')).toBe('arc');

    const raw = [
      { kind: 'enzyme', enzymeName: 'ClaI', siteIndex: 0, cutPos: 24, isUnique: true, angle: -1.4, anchorR: 155, priority: 300 },
      { kind: 'enzyme', enzymeName: 'BspDI', siteIndex: 0, cutPos: 24, isUnique: true, angle: -1.4, anchorR: 155, priority: 300 },
      { kind: 'enzyme', enzymeName: 'EcoRI', siteIndex: 0, cutPos: 4359, isUnique: true, angle: -1.7, anchorR: 155, priority: 300 },
      { kind: 'enzyme', enzymeName: 'ApoI', siteIndex: 0, cutPos: 4359, isUnique: true, angle: -1.7, anchorR: 155, priority: 300 },
      { kind: 'enzyme', enzymeName: 'EcoRV', siteIndex: 0, cutPos: 187, isUnique: true, angle: -0.6, anchorR: 155, priority: 300 },
      { kind: 'feature', text: 'origin', angle: 2.3, anchorR: 145, priority: 400 },
    ];

    const grouped = PlasmidMapEngine.groupColocatedEnzymeCandidates(raw);
    expect(grouped).toHaveLength(4);
    const rightGroup = grouped.find(item => item.cutPos === 24);
    expect(rightGroup.enzymeNamesText).toBe('BspDI - ClaI');
    expect(rightGroup.posText).toBe('(24)');
    expect(rightGroup.members.map(m => m.enzymeName)).toEqual(['BspDI', 'ClaI']);

    const placed = PlasmidMapEngine.computeRadialLabels(grouped, {
      enzymeLabelLayout: 'radial',
      cx: 320,
      cy: 230,
      labelRadius: 170,
      minY: 16,
      maxY: 444,
      minGap: 13,
      leftEdge: 8,
      rightEdge: 632,
    });

    const bspdi = placed.find(p => p.cutPos === 24);
    const apoi = placed.find(p => p.cutPos === 4359);
    const ecorv = placed.find(p => p.cutPos === 187);

    // Right side puts enzyme name before position; left side mirrors position before enzyme name
    expect(bspdi.side).toBe('right');
    expect(bspdi.text).toBe('BspDI - ClaI (24)');
    expect(apoi.side).toBe('left');
    expect(apoi.text).toBe('(4,359) ApoI - EcoRI');
    expect(ecorv.side).toBe('right');
    expect(ecorv.text).toBe('EcoRV (187)');

    // Normal uncrowded radial labels use straight 3-point rays (anchor -> stub -> label edge) with no horizontal elbow
    for (const label of [bspdi, apoi, ecorv]) {
      const pts = label.points.split(/\s+/).map(pair => pair.split(',').map(Number));
      expect(pts).toHaveLength(3);
      const [endX, endY] = pts[2];
      expect(endX).toBeCloseTo(label.textX + (label.side === 'left' ? 4 : -4), 1);
      expect(endY).toBeCloseTo(label.y, 1);
    }
  });

  it('adapts leader curvature by angular position with smooth radial departure and horizontal landing', () => {
    const length = 4361;
    const cx = 320;
    const cy = 230;
    const anchorR = 175;
    const ang = pos => PlasmidMapEngine.baseToAngle(pos - 1, length, 0);
    const items = [
      ['ClaI (24)', 24],
      ['HindIII (29)', 29],
      ['EcoRV (187)', 187],
      ['NheI (229)', 229],
      ['BmtI (233)', 233],
      ['BamHI (375)', 375],
      ['SgrAI (410)', 410],
      ['SphI (566)', 566],
      ['BstENI (626)', 626],
      ['SalI (651)', 651],
      ['EagI (939)', 939],
      ['NruI (974)', 974],
      ['BspEI (1,664)', 1664],
      ['PvuII (2,066)', 2066],
    ].map(([text, pos]) => ({ kind: 'enzyme', text, angle: ang(pos), anchorR, priority: 300 }));

    const placed = PlasmidMapEngine.computeRadialLabels(items, {
      cx,
      cy,
      labelRadius: 178,
      enzymeLabelLayout: 'vertical',
      minY: 16,
      maxY: 444,
      minGap: 13,
      maxPerSide: 24,
      elbowLength: 8,
      leftEdge: 8,
      rightEdge: 632,
    });

    const angleBetween = (a, b) => {
      const la = Math.hypot(a[0], a[1]);
      const lb = Math.hypot(b[0], b[1]);
      if (la < 1e-6 || lb < 1e-6) return 0;
      const dot = Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / (la * lb)));
      return (Math.acos(dot) * 180) / Math.PI;
    };

    for (const label of placed) {
      const pts = label.points.split(/\s+/).map(pair => pair.split(',').map(Number));
      const startKink = angleBetween(
        [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]],
        [pts[2][0] - pts[1][0], pts[2][1] - pts[1][1]]
      );
      const endKink = angleBetween(
        [pts[pts.length - 2][0] - pts[pts.length - 3][0], pts[pts.length - 2][1] - pts[pts.length - 3][1]],
        [pts[pts.length - 1][0] - pts[pts.length - 2][0], pts[pts.length - 1][1] - pts[pts.length - 2][1]]
      );
      // Smooth radial launch off every enzyme tick (eliminates sharp 50°-78° kinks)
      expect(startKink).toBeLessThan(12);
      // Smooth horizontal arrival into the elbow (tightest near equator and mid-latitudes)
      expect(endKink).toBeLessThan(20);
      // Never crosses the vertical meridian into the opposite hemisphere
      for (let i = 1; i < pts.length; i++) {
        expect(pts[i][0]).toBeGreaterThanOrEqual(cx - 0.05);
      }
    }

    // Equatorial labels keep a tighter horizontal knee than a tall polar circle would force,
    // while polar labels keep a wide horizontal shoulder instead of pinching back to cx.
    const eagi = placed.find(p => p.text === 'EagI (939)');
    const clai = placed.find(p => p.text === 'ClaI (24)');
    expect(eagi.kneeX - cx).toBeLessThan(Math.abs(clai.y - cy));
    expect(clai.kneeX - cx).toBeGreaterThan((eagi.kneeX - cx) * 0.55);
  });

  it('adjusts radial enzyme outer ring distance and dynamically updates leader line nodes', () => {
    expect(PlasmidMapEngine.normalizeEnzymeLabelRadiusOffset(undefined)).toBe(0);
    expect(PlasmidMapEngine.normalizeEnzymeLabelRadiusOffset('bad')).toBe(0);
    expect(PlasmidMapEngine.normalizeEnzymeLabelRadiusOffset(-100)).toBe(-20);
    expect(PlasmidMapEngine.normalizeEnzymeLabelRadiusOffset(200)).toBe(80);
    expect(PlasmidMapEngine.normalizeEnzymeLabelRadiusOffset(24.4)).toBe(24);

    const cx = 320;
    const cy = 230;
    const items = [
      { kind: 'enzyme', enzymeName: 'ClaI', siteIndex: 0, cutPos: 24, isUnique: true, angle: -1.2, anchorR: 155, priority: 300 },
      { kind: 'enzyme', enzymeName: 'EcoRV', siteIndex: 0, cutPos: 187, isUnique: true, angle: 0.1, anchorR: 155, priority: 300 },
      { kind: 'enzyme', enzymeName: 'EcoRI', siteIndex: 0, cutPos: 4359, isUnique: true, angle: -2.0, anchorR: 155, priority: 300 },
      { kind: 'enzyme', enzymeName: 'PstI', siteIndex: 0, cutPos: 3611, isUnique: true, angle: 3.0, anchorR: 155, priority: 300 },
    ];
    const grouped = PlasmidMapEngine.groupColocatedEnzymeCandidates(items);

    const runAtOffset = offset => {
      const pad = Math.max(0, offset);
      return PlasmidMapEngine.computeRadialLabels(grouped, {
        enzymeLabelLayout: 'radial',
        enzymeLabelRadiusOffset: offset,
        cx,
        cy,
        labelRadius: 170,
        minY: 16 - pad,
        maxY: 444 + pad,
        minGap: 13,
        leftEdge: 8 - pad,
        rightEdge: 632 + pad,
      });
    };

    const inner = runAtOffset(-16);
    const baseline = runAtOffset(0);
    const outer = runAtOffset(48);

    const distFromCenter = item => Math.hypot(item.kneeX - cx, item.y - cy);
    for (const cutPos of [24, 187, 4359, 3611]) {
      const a = inner.find(p => p.cutPos === cutPos);
      const b = baseline.find(p => p.cutPos === cutPos);
      const c = outer.find(p => p.cutPos === cutPos);

      expect(distFromCenter(a)).toBeLessThan(distFromCenter(b));
      expect(distFromCenter(c)).toBeGreaterThan(distFromCenter(b) + 30);

      // Leader line start stays pinned to tick anchor and end node tracks the updated label position
      for (const placed of [a, b, c]) {
        const pts = placed.points.split(/\s+/).map(pair => pair.split(',').map(Number));
        const [startX, startY] = pts[0];
        const [endX, endY] = pts[pts.length - 1];
        expect(startX).toBeCloseTo(placed.anchorX, 1);
        expect(startY).toBeCloseTo(placed.anchorY, 1);
        expect(endX).toBeCloseTo(placed.kneeX, 1);
        expect(endY).toBeCloseTo(placed.y, 1);
        expect(endX).toBeCloseTo(placed.textX + (placed.side === 'left' ? 4 : -4), 1);
      }
    }
  });
});

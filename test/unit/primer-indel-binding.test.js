import { describe, it, expect, vi } from 'vitest';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const PrimerDesigner = require(path.join(process.cwd(), 'src/renderer/modules/PrimerDesigner.js'));
const PrimerBindingService = require(path.join(process.cwd(), 'src/renderer/modules/PrimerBindingService.js'));
const PrimerManager = require(path.join(process.cwd(), 'src/renderer/modules/PrimerManager.js'));
const PrimerDetailsPanel = require(path.join(process.cwd(), 'src/renderer/modules/PrimerDetailsPanel.js'));
const PrimerTrackRenderer = require(path.join(process.cwd(), 'src/renderer/modules/tracks/PrimerTrackRenderer.js'));

describe('Primer Indel (Insertion & Deletion) Matching', () => {
  // 20-nt realistic primer sequence (unique, balanced GC)
  const BASE_PRIMER = 'GCTAGCATCGAATTCCGATG';
  const FLANK_L = 'TTTTTTTTTTCCCCAAAAAGGGG';
  const FLANK_R = 'GGGGAAAAACCCTTTTTTTTTTT';

  describe('PrimerDesigner.alignPrimerToTemplate', () => {
    it('aligns a 1-bp insertion in the primer accurately', () => {
      // Primer has an extra 'A' at index 8
      const primerWithIns = `${BASE_PRIMER.slice(0, 8)}A${BASE_PRIMER.slice(8)}`;
      const template = `${FLANK_L}${BASE_PRIMER}${FLANK_R}`;
      const aln = PrimerDesigner.alignPrimerToTemplate(primerWithIns, template, { semiGlobal: true });

      expect(aln).toBeTruthy();
      expect(aln.totalMismatches).toBe(0);
      expect(aln.insertions).toBe(1);
      expect(aln.deletions).toBe(0);
      expect(aln.indels).toBe(1);
      expect(aln.alignedPrimer).toBe(primerWithIns);
      expect(aln.alignedTemplate).toBe(`${BASE_PRIMER.slice(0, 8)}-${BASE_PRIMER.slice(8)}`);
      expect(aln.cigar).toBe('8=1I12=');
      expect(aln.templateStart).toBe(FLANK_L.length);
      expect(aln.templateEnd).toBe(FLANK_L.length + BASE_PRIMER.length);
    });

    it('aligns a 1-bp deletion in the primer accurately', () => {
      // Template has an extra 'T' at offset 10 (deleted in primer)
      const templateSite = `${BASE_PRIMER.slice(0, 10)}T${BASE_PRIMER.slice(10)}`;
      const template = `${FLANK_L}${templateSite}${FLANK_R}`;
      const aln = PrimerDesigner.alignPrimerToTemplate(BASE_PRIMER, template, { semiGlobal: true });

      expect(aln).toBeTruthy();
      expect(aln.totalMismatches).toBe(0);
      expect(aln.insertions).toBe(0);
      expect(aln.deletions).toBe(1);
      expect(aln.indels).toBe(1);
      expect(aln.alignedPrimer).toBe(`${BASE_PRIMER.slice(0, 10)}-${BASE_PRIMER.slice(10)}`);
      expect(aln.alignedTemplate).toBe(templateSite);
      expect(aln.cigar).toBe('10=1D10=');
      expect(aln.templateStart).toBe(FLANK_L.length);
      expect(aln.templateEnd).toBe(FLANK_L.length + templateSite.length);
    });

    it('prefers a contiguous multi-base gap over split gaps (affine gap scoring)', () => {
      // 3-bp deletion in primer (codon insertion in template)
      const templateSite = `${BASE_PRIMER.slice(0, 9)}CAG${BASE_PRIMER.slice(9)}`;
      const aln = PrimerDesigner.alignPrimerToTemplate(BASE_PRIMER, templateSite, { semiGlobal: false });

      expect(aln).toBeTruthy();
      expect(aln.totalMismatches).toBe(0);
      expect(aln.deletions).toBe(3);
      expect(aln.indelDetails).toHaveLength(1);
      expect(aln.indelDetails[0]).toMatchObject({
        type: 'deletion',
        length: 3,
        bases: 'CAG',
      });
      expect(aln.cigar).toBe('9=3D11=');
    });
  });

  describe('PrimerDesigner.findBindingSites with indels', () => {
    it('detects a 1-bp insertion in the primer on the + strand', () => {
      const primerWithIns = `${BASE_PRIMER.slice(0, 9)}G${BASE_PRIMER.slice(9)}`;
      const template = `${FLANK_L}${BASE_PRIMER}${FLANK_R}`;

      const sites = PrimerDesigner.findBindingSites(primerWithIns, template, 2, { maxIndels: 2 });
      const hit = sites.find(s => s.strand === '+' && s.start === FLANK_L.length);

      expect(hit).toBeDefined();
      expect(hit.end).toBe(FLANK_L.length + BASE_PRIMER.length);
      expect(hit.mismatches).toBe(0);
      expect(hit.insertions).toBe(1);
      expect(hit.deletions).toBe(0);
      expect(hit.indels).toBe(1);
      expect(hit.hasIndels).toBe(true);
      expect(hit.cigar).toBe('9=1I11=');
      expect(hit.indelDetails).toHaveLength(1);
      expect(hit.indelDetails[0].type).toBe('insertion');
      expect(hit.indelDetails[0].bases).toBe('G');
    });

    it('detects a 1-bp deletion in the primer on the + strand', () => {
      const templateSite = `${BASE_PRIMER.slice(0, 10)}T${BASE_PRIMER.slice(10)}`;
      const template = `${FLANK_L}${templateSite}${FLANK_R}`;

      const sites = PrimerDesigner.findBindingSites(BASE_PRIMER, template, 2, { maxIndels: 2 });
      const hit = sites.find(s => s.strand === '+' && s.start === FLANK_L.length);

      expect(hit).toBeDefined();
      expect(hit.end).toBe(FLANK_L.length + templateSite.length);
      expect(hit.mismatches).toBe(0);
      expect(hit.insertions).toBe(0);
      expect(hit.deletions).toBe(1);
      expect(hit.indels).toBe(1);
      expect(hit.hasIndels).toBe(true);
      expect(hit.cigar).toBe('10=1D10=');
    });

    it('detects insertions and deletions on the - (reverse) strand', () => {
      // Primer has 1-bp insertion at index 8; template holds revcomp(BASE_PRIMER)
      const primerWithIns = `${BASE_PRIMER.slice(0, 8)}A${BASE_PRIMER.slice(8)}`;
      const revTarget = PrimerDesigner.reverseComplement(BASE_PRIMER);
      const template = `${FLANK_L}${revTarget}${FLANK_R}`;

      const sites = PrimerDesigner.findBindingSites(primerWithIns, template, 2, { maxIndels: 2 });
      const hit = sites.find(s => s.strand === '-' && s.start === FLANK_L.length);

      expect(hit).toBeDefined();
      expect(hit.end).toBe(FLANK_L.length + revTarget.length);
      expect(hit.mismatches).toBe(0);
      expect(hit.insertions).toBe(1);
      expect(hit.deletions).toBe(0);
      expect(hit.alignedPrimer).toBe(primerWithIns);
      expect(hit.alignedTemplate).toBe(`${BASE_PRIMER.slice(0, 8)}-${BASE_PRIMER.slice(8)}`);
    });

    it('detects a combined mismatch + indel site', () => {
      // 1 mismatch at index 2 (T->C) + 1 deletion in primer at index 10 (extra 'G' in template)
      const mutatedPrimer = `${BASE_PRIMER.slice(0, 2)}C${BASE_PRIMER.slice(3)}`;
      const templateSite = `${BASE_PRIMER.slice(0, 10)}G${BASE_PRIMER.slice(10)}`;
      const template = `${FLANK_L}${templateSite}${FLANK_R}`;

      const sites = PrimerDesigner.findBindingSites(mutatedPrimer, template, 2, { maxIndels: 2 });
      const hit = sites.find(s => s.strand === '+' && s.start === FLANK_L.length);

      expect(hit).toBeDefined();
      expect(hit.mismatches).toBe(1);
      expect(hit.deletions).toBe(1);
      expect(hit.totalEdits).toBe(2);
    });

    it('supports maxMismatches = 0 with explicit maxIndels > 0', () => {
      const templateSite = `${BASE_PRIMER.slice(0, 10)}T${BASE_PRIMER.slice(10)}`;
      const template = `${FLANK_L}${templateSite}${FLANK_R}`;

      const withoutIndels = PrimerDesigner.findBindingSites(BASE_PRIMER, template, 0);
      expect(withoutIndels).toHaveLength(0);

      const withIndels = PrimerDesigner.findBindingSites(BASE_PRIMER, template, 0, { maxIndels: 1 });
      expect(withIndels).toHaveLength(1);
      expect(withIndels[0].mismatches).toBe(0);
      expect(withIndels[0].deletions).toBe(1);
    });

    it('respects max3PrimeMismatches for indels near the 3-prime end', () => {
      // 1-bp deletion 2 bases before the 3' end
      const templateSite = `${BASE_PRIMER.slice(0, 18)}C${BASE_PRIMER.slice(18)}`;
      const template = `${FLANK_L}${templateSite}${FLANK_R}`;

      const strict = PrimerDesigner.findBindingSites(BASE_PRIMER, template, 2, {
        maxIndels: 2,
        max3PrimeMismatches: 0,
      });
      expect(strict.find(s => s.start === FLANK_L.length)).toBeUndefined();

      const relaxed = PrimerDesigner.findBindingSites(BASE_PRIMER, template, 2, {
        maxIndels: 2,
        max3PrimeMismatches: 1,
      });
      const hit = relaxed.find(s => s.start === FLANK_L.length);
      expect(hit).toBeDefined();
      expect(hit.threePrimeIndels).toBe(1);
    });

    it('computes realistic bulge-loop thermodynamics (Tm drops with bulge size)', () => {
      const perfectTemplate = `${FLANK_L}${BASE_PRIMER}${FLANK_R}`;
      const del1Template = `${FLANK_L}${BASE_PRIMER.slice(0, 10)}T${BASE_PRIMER.slice(10)}${FLANK_R}`;
      const del2Template = `${FLANK_L}${BASE_PRIMER.slice(0, 10)}TC${BASE_PRIMER.slice(10)}${FLANK_R}`;

      const [perfect] = PrimerDesigner.findBindingSites(BASE_PRIMER, perfectTemplate, 0, {
        scoringMode: 'thermodynamic',
      });
      const [del1] = PrimerDesigner.findBindingSites(BASE_PRIMER, del1Template, 1, {
        maxIndels: 2,
        scoringMode: 'thermodynamic',
      });
      const [del2] = PrimerDesigner.findBindingSites(BASE_PRIMER, del2Template, 1, {
        maxIndels: 2,
        scoringMode: 'thermodynamic',
      });

      expect(perfect.bindingTm).toBeGreaterThan(del1.bindingTm);
      expect(del1.bindingTm).toBeGreaterThan(del2.bindingTm);
      expect(del1.bindingDeltaG).toBeGreaterThan(perfect.bindingDeltaG); // less negative = less stable
      expect(del2.bindingDeltaG).toBeGreaterThan(del1.bindingDeltaG);
    });

    it('scores perfect > 5-prime mismatch > 5-prime indel > 3-prime indel', () => {
      const perfect = PrimerDesigner.findBindingSites(BASE_PRIMER, `${FLANK_L}${BASE_PRIMER}${FLANK_R}`, 0)[0];
      const mm5 = PrimerDesigner.findBindingSites(
        `A${BASE_PRIMER.slice(1)}`,
        `${FLANK_L}${BASE_PRIMER}${FLANK_R}`,
        2,
        { maxIndels: 2 }
      )[0];
      const indel5 = PrimerDesigner.findBindingSites(
        BASE_PRIMER,
        `${FLANK_L}${BASE_PRIMER.slice(0, 4)}A${BASE_PRIMER.slice(4)}${FLANK_R}`,
        2,
        { maxIndels: 2 }
      )[0];
      const indel3 = PrimerDesigner.findBindingSites(
        BASE_PRIMER,
        `${FLANK_L}${BASE_PRIMER.slice(0, 18)}A${BASE_PRIMER.slice(18)}${FLANK_R}`,
        2,
        { maxIndels: 2, max3PrimeMismatches: 1 }
      )[0];

      expect(perfect.bindingScore).toBe(100);
      expect(perfect.bindingScore).toBeGreaterThan(mm5.bindingScore);
      expect(mm5.bindingScore).toBeGreaterThan(indel5.bindingScore);
      expect(indel5.bindingScore).toBeGreaterThan(indel3.bindingScore);
    });
  });

  describe('PrimerBindingService + PrimerManager indel integration', () => {
    it('normalizes gapped sites and invalidates cache when maxIndels changes', async () => {
      const templateSite = `${BASE_PRIMER.slice(0, 10)}T${BASE_PRIMER.slice(10)}`;
      const template = `${FLANK_L}${templateSite}${FLANK_R}`;
      const gb = {
        currentChromosome: 'chr1',
        currentSequence: { chr1: template },
      };

      const svc = new PrimerBindingService(gb, {
        useWorker: false,
        stringency: { maxMismatches: 2, maxIndels: 0 },
      });
      const primer = { id: 'p_indel', sequence: BASE_PRIMER };

      const noIndelSites = await svc.ensureSites(primer, 'chr1');
      expect(noIndelSites).toHaveLength(0);

      svc.setStringency({ maxIndels: 2 });
      expect(svc.getCachedSites('p_indel', 'chr1')).toBeNull();

      const indelSites = await svc.ensureSites(primer, 'chr1');
      expect(indelSites).toHaveLength(1);
      const site = indelSites[0];
      expect(site.start).toBe(FLANK_L.length + 1);
      expect(site.end).toBe(FLANK_L.length + templateSite.length);
      expect(site.indelCount).toBe(1);
      expect(site.deletions).toBe(1);
      expect(site.alignedPrimer).toContain('-');
      expect(site.cigar).toBe('10=1D10=');

      const summary = svc.getOffTargetSummary(primer, 'chr1');
      expect(summary.total).toBe(1);
      expect(summary.perfect).toBe(0);
    });

    it('computes gapped alignment for pinned sites when primer length differs from genome window', async () => {
      const templateSite = `${BASE_PRIMER.slice(0, 10)}T${BASE_PRIMER.slice(10)}`;
      const template = `${FLANK_L}${templateSite}${FLANK_R}`;
      const gb = {
        currentChromosome: 'chr1',
        currentSequence: { chr1: template },
        currentAnnotations: { chr1: [] },
        fileManager: { currentFile: { path: '/tmp/indel.gbk' } },
        visibleTracks: new Set(),
      };
      const store = {};
      const sidecar = {
        get: vi.fn(async (_, k) => store[k] || []),
        set: vi.fn(async (_, k, v) => {
          store[k] = v;
        }),
      };

      const manager = new PrimerManager(gb, null, sidecar);
      await manager.loadPrimers();
      const primer = await manager.addPrimer({
        name: 'IndelPinned',
        sequence: BASE_PRIMER,
        bindingSites: [
          {
            chromosome: 'chr1',
            start: FLANK_L.length + 1,
            end: FLANK_L.length + templateSite.length,
            strand: '+',
          },
        ],
      });

      const [pinned] = primer.pinnedSites;
      expect(pinned.indelCount).toBe(1);
      expect(pinned.deletions).toBe(1);
      expect(pinned.alignedPrimer).toBe(`${BASE_PRIMER.slice(0, 10)}-${BASE_PRIMER.slice(10)}`);
      expect(pinned.cigar).toBe('10=1D10=');
    });
  });

  describe('PrimerDetailsPanel & PrimerTrackRenderer indel visualization', () => {
    it('renders gapped alignment and indel summary in PrimerDetailsPanel', () => {
      const panel = new PrimerDetailsPanel(null, { designer: PrimerDesigner });
      const templateSite = `${BASE_PRIMER.slice(0, 10)}T${BASE_PRIMER.slice(10)}`;
      const model = panel.buildModel({
        id: 'p1:s1',
        name: 'DelPrimer',
        sequence: BASE_PRIMER,
        primerSequence: BASE_PRIMER,
        bindingSequence: templateSite,
        chromosome: 'chr1',
        start: 100,
        end: 100 + templateSite.length - 1,
        strand: '+',
        origin: 'predicted',
      });

      expect(model.comparable).toBe(true);
      expect(model.hasIndels).toBe(true);
      expect(model.deletions).toBe(1);
      expect(model.siteBinding).toBeTruthy();
      expect(model.siteBinding.tm).toBeLessThan(model.quality.tm);

      document.body.innerHTML = panel.renderHtml(model);
      const bindingWindow = document.querySelector('.primer-genome-binding-window');
      expect(bindingWindow.open).toBe(true);
      expect(document.querySelectorAll('.primer-base-gap.primer-base-deletion')).toHaveLength(1);
      const summary = bindingWindow.querySelector('.primer-mismatch-summary').textContent;
      expect(summary).toContain('1 deletion (-T)');
      expect(summary).toContain('Predicted binding at this site');
    });

    it('reports indel counts in PrimerTrackRenderer.getPrimerSiteMismatches', () => {
      const res = PrimerTrackRenderer.getPrimerSiteMismatches(
        {},
        {
          mismatches: [{ primerIndex: 2 }],
          indels: [{ type: 'insertion', primerIndex: 8, length: 1, bases: 'A' }],
          indelCount: 1,
        },
        BASE_PRIMER
      );
      expect(res.count).toBe(2);
      expect(res.mismatchCount).toBe(1);
      expect(res.indelCount).toBe(1);
      expect(res.positions).toEqual([2, 8]);
    });
  });
});

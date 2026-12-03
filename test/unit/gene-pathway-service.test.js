import { describe, expect, it, vi } from 'vitest';
import pathwayService from '../../src/main/gene-pathway-service.js';

const { GenePathwayService } = pathwayService;
const base = { goIds: [], ecNumbers: [], koIds: [], useKegg: false };
const lysineMap = [
  'ENTRY       map00300                    Pathway',
  'NAME        Lysine biosynthesis',
  'DBLINKS     GO: 0009085',
  '///',
].join('\n');

function fixture(routes) {
  const request = vi.fn(async url => {
    const key = [...Object.keys(routes)].find(suffix => url.endsWith(suffix));
    if (!key) throw new Error(`Unexpected request: ${url}`);
    const result = routes[key];
    if (typeof result === 'number') return new Response(null, { status: result });
    return new Response(result);
  });
  return { service: new GenePathwayService(request), request };
}

describe('Gene Pathway lookup', () => {
  it('finds GO biological process associations without enabling KEGG', async () => {
    const terms = [
      { id: 'GO:0009085', name: 'L-lysine biosynthetic process', aspect: 'biological_process' },
      { id: 'GO:0004072', name: 'aspartate kinase activity', aspect: 'molecular_function' },
    ];
    const { service, request } = fixture({
      metacyc2go: [
        'MetaCyc:DAPLYSINESYN-PWY > GO:L-lysine biosynthetic process ; GO:0009085',
        'MetaCyc:ASPARTATEKIN-RXN > GO:aspartate kinase activity ; GO:0004072',
      ].join('\n'),
      'GO:0009085,GO:0004072': JSON.stringify({ results: terms }),
    });
    const result = await service.query({ ...base, goIds: ['GO:0009085', 'GO:0004072'] });
    expect(result.unavailable).toEqual([]);
    expect(result.pathways).toMatchObject([
      {
        id: 'DAPLYSINESYN-PWY',
        source: 'MetaCyc',
        geneLinked: false,
        evidence: ['GO:0009085 · L-lysine biosynthetic process'],
      },
    ]);
    expect(request.mock.calls.every(([url]) => !url.includes('rest.kegg.jp'))).toBe(true);
  });

  it('uses GO molecular function to find reference pathways with no EC numbers', async () => {
    const { service } = fixture({
      metacyc2go: '',
      kegg_reaction2go: 'KEGG_REACTION:R00480 > GO:aspartate kinase activity ; GO:0004072\n',
      'link/pathway/rn:R00480': 'rn:R00480\tpath:map00300\n',
      'get/map00300': lysineMap,
    });
    const result = await service.query({ ...base, goIds: ['GO:0004072'], useKegg: true });
    expect(result.pathways).toMatchObject([
      {
        id: 'map00300',
        source: 'KEGG',
        geneLinked: false,
        evidence: ['GO:0004072 → R00480'],
      },
    ]);
  });

  it('keeps shared EC links as candidates when the genome cannot be identified', async () => {
    const { service, request } = fixture({
      'link/pathway/ec:2.7.2.4': 'ec:2.7.2.4\tpath:map00300\n',
      'get/map00300': lysineMap,
    });
    const result = await service.query({ ...base, ecNumbers: ['2.7.2.4'], useKegg: true, locus: 'b4024' });
    expect(result.pathways).toMatchObject([
      {
        id: 'map00300',
        title: 'Lysine biosynthesis',
        geneLinked: false,
        evidence: ['EC 2.7.2.4'],
      },
    ]);
    expect(request.mock.calls.some(([url]) => url.includes('b4024'))).toBe(false);
  });

  it('merges reference and strain-specific evidence while keeping overview maps last', async () => {
    const { service } = fixture({
      metacyc2go: 'MetaCyc:DAPLYSINESYN-PWY > GO:L-lysine biosynthetic process ; GO:0009085',
      'terms/GO:0009085': JSON.stringify({
        results: [{ id: 'GO:0009085', name: 'L-lysine biosynthetic process', aspect: 'biological_process' }],
      }),
      kegg_reaction2go: 'KEGG_REACTION:R00480 > GO:aspartate kinase activity ; GO:0004072',
      'link/genome/taxid:511145': 'taxid:511145\tgn:eco\n',
      'get/eco:b4024': [
        'ENTRY       b4024               CDS       T00007',
        'ORGANISM    eco  Escherichia coli K-12 MG1655',
        'PATHWAY     eco00300  Lysine biosynthesis',
        '            eco01100  Metabolic pathways',
      ].join('\n'),
      'link/pathway/ec:2.7.2.4+rn:R00480': 'ec:2.7.2.4\tpath:map00300\nrn:R00480\tpath:map00300\n',
      'get/map00300+map01100': lysineMap,
    });
    const result = await service.query({
      ...base,
      goIds: ['GO:0009085', 'GO:0004072'],
      ecNumbers: ['2.7.2.4'],
      useKegg: true,
      taxon: '511145',
      locus: 'b4024',
    });
    expect(result.unavailable).toEqual([]);
    expect(result.pathways.map(pathway => pathway.id)).toEqual(['eco00300', 'DAPLYSINESYN-PWY', 'eco01100']);
    expect(result.pathways[0]).toMatchObject({
      geneLinked: true,
      processMatch: true,
      evidence: ['KEGG gene eco:b4024', 'EC 2.7.2.4', 'GO:0004072 → R00480', 'GO:0009085 · pathway cross-reference'],
    });
  });

  it('returns partial results when one source fails and rejects invalid query identifiers', async () => {
    const { service, request } = fixture({
      metacyc2go: 503,
      kegg_reaction2go: '',
      'link/pathway/ec:2.7.2.4': 'ec:2.7.2.4\tpath:map00300\n',
      'get/map00300': lysineMap,
    });
    await expect(service.query({ ...base, ecNumbers: ['2.7.2.-'], useKegg: true })).rejects.toThrow('Invalid pathway');
    expect(request).not.toHaveBeenCalled();

    const result = await service.query({ ...base, goIds: ['GO:0009085'], ecNumbers: ['2.7.2.4'], useKegg: true });
    expect(result.unavailable).toEqual(['GO → MetaCyc']);
    expect(result.pathways).toMatchObject([{ id: 'map00300', geneLinked: false }]);
  });
});

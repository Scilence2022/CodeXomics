/**
 * calc_region_gc tool contract tests
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const GenomeAnalysisService = require('../../src/renderer/modules/chat/services/GenomeAnalysisService');

function createService() {
  const app = {
    currentChromosome: 'chr1',
    currentPosition: { start: 0, end: 5 },
    currentSequence: {
      chr1: 'ATGCGCNN',
      chr2: 'AAAA',
    },
    getSequenceForRegion: async (chromosome, start, end) => app.currentSequence[chromosome].substring(start - 1, end),
  };
  return new GenomeAnalysisService(app, {});
}

describe('calc_region_gc tool', () => {
  it('calculates GC content from explicit genomic coordinates', async () => {
    const service = createService();

    const result = await service.calcRegionGc({ chromosome: 'chr1', start: 2, end: 5 });

    expect(result).toMatchObject({
      success: true,
      chromosome: 'chr1',
      start: 2,
      end: 5,
      region: 'chr1:2-5',
      length: 4,
      gcContent: 75,
      atContent: 25,
      gcCount: 3,
      atCount: 1,
      sequence: 'TGCG',
    });
  });

  it('uses current chromosome and current visible region when parameters are omitted', async () => {
    const service = createService();

    const result = await service.calcRegionGc({});

    expect(result.region).toBe('chr1:1-5');
    expect(result.sequence).toBe('ATGCG');
    expect(result.gcContent).toBe(60);
  });

  it('fails early for coordinates outside the loaded chromosome', async () => {
    const service = createService();

    await expect(service.calcRegionGc({ chromosome: 'chr2', start: 1, end: 10 })).rejects.toThrow(
      'outside chromosome bounds'
    );
  });
});

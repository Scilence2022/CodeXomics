import { describe, expect, it, vi } from 'vitest';
import { captureSummary, normalizeSummaries, querySummary } from '../../src/main/genome-summaries';
import GenomeRegistry from '../../src/shared/genome-registry';

const target = {
  genomeName: 'fixture.fa',
  windowId: 'win_1',
  genomeId: 'source_' + 'a'.repeat(64),
  sourceSha256: 'b'.repeat(64),
  loadId: 'first',
};
const info = {
  chromosomes: ['fixture'],
  statistics: { chromosomeStats: { fixture: { length: 4, gcPercent: 50 } } },
  annotations: { hasData: true, totalFeatures: 0, featureCounts: {} },
};
const sample = {
  ...target,
  windowId: 'summary_01234567-1234-1234-1234-012345678901',
  capturedAt: '2026-12-17T00:00:00.000Z',
  info,
};

describe('read-only genome summaries', () => {
  it('pins the active load and refuses a renderer reply from a replaced genome', async () => {
    const registry = new Map([[target.windowId, { ...target }]]);
    const gateway = {
      execute: vi.fn(async request => {
        expect(request.executionContext.expectedGenomeLoadId).toBe('first');
        registry.get(target.windowId).loadId = 'second';
        return { result: { genomeInfo: info } };
      }),
    };
    await expect(captureSummary(gateway, registry, target)).rejects.toThrow(/changed/);
    await expect(captureSummary(gateway, registry, { ...target, genomeId: 'different' })).rejects.toThrow(/changed/);
    expect(gateway.execute).toHaveBeenCalledTimes(1);
  });

  it('allows only bounded metadata and never retains source paths, sequences or arbitrary tool fields', async () => {
    const gateway = {
      execute: async () => ({
        result: {
          genomeInfo: {
            ...info,
            loadedFiles: [{ path: '/private/file' }],
            sequence: 'omitted',
            annotations: { ...info.annotations, records: ['omitted'] },
          },
        },
      }),
    };
    const summary = await captureSummary(gateway, new Map([[target.windowId, target]]), target);
    expect(JSON.stringify(summary)).not.toMatch(/private|omitted/);
    expect(querySummary(summary, 'get_chromosome_list').result).toMatchObject({
      savedSummary: true,
      chromosomes: [{ name: 'fixture', length: 4, isSelected: false }],
    });
    expect(
      querySummary(summary, 'get_genome_info', { include_statistics: false }).result.genomeInfo.statistics
    ).toBeUndefined();
    expect(querySummary(summary, 'get_genome_info').result.genomeInfo.statistics).toEqual(info.statistics);
    expect(() => querySummary(summary, 'get_genome_info', { expected_genome: 'other' })).toThrow(/mismatch/);
    expect(() => querySummary(summary, 'get_current_state', { targetViewId: 'view' })).toThrow(/no live view/);
    for (const tool of ['get_sequence', 'open_new_view', 'export_data', 'execute_actions']) {
      expect(() => querySummary(summary, tool)).toThrow(/Saved summaries/);
    }
    expect(
      normalizeSummaries([
        { ...sample, windowId: 'win_1' },
        { ...sample, genomeName: 'x'.repeat(256 * 1024) },
        { ...sample, info: { ...info, statistics: {} } },
      ]).size
    ).toBe(0);
  });

  it('never substitutes a saved summary for a missing tab or a live tab for a removed summary', () => {
    const saved = { ...sample, savedSummary: true };
    const live = new GenomeRegistry([target]);
    const archived = new GenomeRegistry([saved]);
    expect(live.resolve(archived.bind([saved.windowId])).unresolvedCount).toBe(1);
    expect(archived.resolve(live.bind([target.windowId])).unresolvedCount).toBe(1);
    expect(
      new GenomeRegistry([saved, { ...target, windowId: 'reopened' }]).resolve(live.bind([target.windowId])).windowIds
    ).toEqual(['reopened']);
  });
});

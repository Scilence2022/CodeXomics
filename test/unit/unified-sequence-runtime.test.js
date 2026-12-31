import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const Processing = require('../../src/renderer/modules/UnifiedSequenceProcessing');
const Translation = require('../../src/renderer/modules/UnifiedDNATranslation');
const Microbe = require('../../src/renderer/modules/MicrobeGenomicsFunctions');
const SequenceTools = require('../../src/mcp-tools/sequence/SequenceTools');
describe('shared biological sequence runtime', () => {
  it.each(['ARYN', 'ATGCRYSWKMBDHVN', 'aryswkmbdhvn', ''])('preserves IUPAC complements for %s', sequence => {
    const expected = Processing.legacyReverseComplement(sequence);
    expect(Microbe.reverseComplement(sequence)).toBe(expected);
    expect(new SequenceTools({}).reverseComplement(sequence).toUpperCase()).toBe(expected);
    expect(Translation.reverseComplement(sequence)).toBe(expected);
  });
  it('maps ARYN to NRYT', () => expect(Microbe.reverseComplement('ARYN')).toBe('NRYT'));
  it('preserves legacy stop and ambiguous codon output', () => {
    expect(Microbe.translateDNA('ATGTAAATGNNN')).toBe('M*MX');
    expect(Microbe.translateDNA('AATG', 1)).toBe('M');
    expect(Microbe.translateDNA('AT')).toBe('');
  });
  it('preserves unrounded GC percentages', () => expect(Processing.legacyComputeGC('GATN')).toBeCloseTo(100 / 3, 12));
});

describe('sequence tool dispatch without MicrobeFns or a genome', () => {
  const ChatManager = require('../../src/renderer/modules/ChatManager');
  const { HeadlessGenomeService } = require('../../src/main/headless-genome-service');
  const manager = Object.create(ChatManager.prototype);
  const mcp = new SequenceTools({});
  const headless = new HeadlessGenomeService();
  headless.datasets.set('demo', { genomeName: 'demo', data: { chromosomes: ['chr'], sequences: { chr: 'AAAA' } } });

  it.each([
    ['GGGG', 100], ['gcuu', 50], ['GATN', 100 / 3], [' A T N ', 0],
  ])('computes supplied %s consistently across entry points', async (sequence, expected) => {
    const result = await manager.executeLocalTool('compute_gc', { sequence });
    expect(result.gcContent).toBeCloseTo(expected, 10);
    expect(result.value).toBe(result.gcContent);
    expect(mcp.calculateGCContent(sequence)).toBe(expected.toFixed(2));
    expect(headless.query('demo', 'compute_gc', { sequence }).result.gcContent).toBe(result.gcContent);
    expect(headless.query('demo', 'calc_region_gc', {}).result.gcPercent).toBe(0);
  });

  it.each(['', 'NNN', '123'])('rejects undefined GC for %s', async sequence => {
    await expect(manager.executeLocalTool('compute_gc', { sequence })).rejects.toThrow();
    expect(() => headless.query('demo', 'compute_gc', { sequence })).toThrow();
    expect(() => mcp.calculateGCContent(sequence)).toThrow();
  });

  it.each(['translate_dna', 'translate_sequence'])('preserves frame and code through %s', async tool => {
    const params = { dna: 'AATGTGA', reading_frame: 2, genetic_code: 4 };
    expect(await manager.executeLocalTool(tool, params)).toMatchObject({ success: true, value: 'MW' });
  });

  it('shares statistics, reverse complement and weight implementations', async () => {
    const sequence = 'ACGT';
    expect((await manager.executeLocalTool('calculate_entropy', { sequence })).value).toBe(2);
    expect(await manager.executeLocalTool('reverse_complement', { dna: 'ACG' })).toEqual(mcp.reverseComplement('ACG'));
    const weight = await manager.executeLocalTool('calculate_molecular_weight', { protein: 'MK', type: 'protein' });
    expect(weight.value).toBe(mcp.calculateMolecularWeight('MK', 'protein'));
  });

  it('passes the translated protein by reference into a subsequent calculation', async () => {
    const result = await manager.executeLocalTool('translate_dna', { dna: 'ATGAAA' });
    const params = manager.resolveToolParameterReferences(
      { sequence: '{translate_dna.protein}', type: 'protein' },
      [{ success: true, tool: 'translate_dna', result }]
    );
    expect(params.sequence).toBe('MK');
    expect((await manager.executeLocalTool('calculate_molecular_weight', params)).value)
      .toBe(mcp.calculateMolecularWeight('MK', 'protein'));
  });
});

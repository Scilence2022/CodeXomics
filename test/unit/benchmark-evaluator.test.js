/**
 * BenchmarkEvaluatorBase Unit Tests
 *
 * Exercises the real src/renderer/modules/benchmark-suites/BenchmarkEvaluatorBase.js class.
 */
import { describe, it, expect } from 'vitest';
import '../../src/renderer/modules/benchmark-suites/BenchmarkEvaluatorBase.js';

const BenchmarkEvaluatorBase = window.BenchmarkEvaluatorBase;

describe('BenchmarkEvaluatorBase', () => {
  it('normalizes tool names from camelCase and kebab-case to snake_case', () => {
    const evaluator = new BenchmarkEvaluatorBase();
    expect(evaluator.normalizeToolName('searchGeneByName')).toBe('search_gene_by_name');
    expect(evaluator.normalizeToolName('find-gene-by-name')).toBe('find_gene_by_name');
    expect(evaluator.normalizeToolName('')).toBe('');
    expect(evaluator.normalizeToolName(null)).toBe('');
  });

  it('canonicalizes legacy tool aliases', () => {
    const evaluator = new BenchmarkEvaluatorBase();
    expect(evaluator.canonicalizeToolName('captureScreenshot')).toBe('capture_snapshot');
    expect(evaluator.canonicalizeToolName('load_fasta')).toBe('load_genome_file');
    expect(evaluator.canonicalizeToolName('load_bed_file')).toBe('load_annotation_file');
    expect(evaluator.canonicalizeToolName('load-wig')).toBe('load_wig_tracks');
    expect(evaluator.canonicalizeToolName('get_current_state')).toBe('get_current_state');
  });

  it('matches exact, normalized, alias, and array alternative tool names', () => {
    const evaluator = new BenchmarkEvaluatorBase();
    expect(evaluator.matchToolName('zoom_to_gene', 'zoom_to_gene')).toBe('exact');
    expect(evaluator.matchToolName('zoomToGene', 'zoom_to_gene')).toBe('normalized');
    expect(evaluator.matchToolName('load_gbk', 'load_genome_file')).toBe('alias');
    expect(evaluator.matchToolName('zoom_to_gene', ['jump_to_gene', 'zoom_to_gene'])).toBe('exact');
    expect(evaluator.matchToolName('get_sequence', 'zoom_to_gene')).toBe(false);
  });

  it('wraps and unwraps schemaDefault and anyOfParameters expectations', () => {
    const evaluator = new BenchmarkEvaluatorBase();
    const wrapped = evaluator.schemaDefault('blastn');
    expect(evaluator.isSchemaDefaultExpectation(wrapped)).toBe(true);
    expect(evaluator.unwrapExpectedValue(wrapped)).toBe('blastn');
    expect(evaluator.isSchemaDefaultExpectation('blastn')).toBe(false);
    expect(evaluator.unwrapExpectedValue('blastn')).toBe('blastn');

    const anyOf = evaluator.anyOfParameters({ id: 'h1' }, { start: 10, end: 20 }, null);
    expect(evaluator.isAnyOfExpectationKey('benchmarkAnyOf')).toBe(true);
    expect(evaluator.isAnyOfExpectationKey('other')).toBe(false);
    expect(anyOf.benchmarkAnyOf).toEqual([{ id: 'h1' }, { start: 10, end: 20 }]);
  });

  it('normalizes abbreviated organism names', () => {
    const evaluator = new BenchmarkEvaluatorBase();
    expect(evaluator.normalizeOrganismValue('E. coli')).toBe('escherichia coli');
    expect(evaluator.normalizeOrganismValue('B. subtilis')).toBe('bacillus subtilis');
    expect(evaluator.normalizeOrganismValue('S. cerevisiae')).toBe('saccharomyces cerevisiae');
    expect(evaluator.normalizeOrganismValue('H. sapiens')).toBe('homo sapiens');
    expect(evaluator.normalizeOrganismValue('M. musculus')).toBe('mus musculus');
    expect(evaluator.normalizeOrganismValue(null)).toBe('');
  });

  it('orders tests by preferred order and stamps stable 1-based numbers', () => {
    class OrderedEvaluator extends BenchmarkEvaluatorBase {
      getPreferredTestOrder() {
        return ['c', 'a'];
      }
    }
    const evaluator = new OrderedEvaluator();
    const ordered = evaluator.orderTestsForStableExecution([{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]);
    expect(ordered.map(t => t.id)).toEqual(['c', 'a', 'b', 'd']);

    const numbered = evaluator.numberTests(ordered);
    expect(numbered.map(t => [t.id, t.number])).toEqual([
      ['c', 1],
      ['a', 2],
      ['b', 3],
      ['d', 4],
    ]);
  });
});

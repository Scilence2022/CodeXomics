import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const StrictAutomaticEvaluator = require('../../src/renderer/modules/benchmark-suites/StrictAutomaticEvaluator.js');

function createEvaluator(assessmentMode = 'execution') {
  return new StrictAutomaticEvaluator({
    assessmentMode,
    validateToolCall: (name, parameters) => ({
      valid: name === 'compute_gc' ? typeof parameters.sequence === 'string' : true,
      errors: typeof parameters.sequence === 'string' ? [] : ['$.sequence is required'],
    }),
  });
}

function simpleTest(parameters = { sequence: 'ATGC' }) {
  return {
    id: 'strict_simple',
    type: 'function_call',
    complexity: 'simple',
    evaluation: 'automatic',
    maxScore: 5,
    expectedResult: { tool_name: 'compute_gc', parameters },
  };
}

describe('StrictAutomaticEvaluator', () => {
  it('scores a successful retry of the same target and preserves failure when no valid retry succeeds', () => {
    const evaluator = new StrictAutomaticEvaluator({
      assessmentMode: 'completion',
      requireExecutionForCompletion: true,
    });
    const test = {
      expectedResult: {
        tool_name: 'analyze_interpro_domains',
        parameters: { uniprot_id: 'P0A6L2' },
      },
    };
    const failed = {
      tool_name: 'analyze_interpro_domains',
      parameters: { uniprot_id: 'P0A6L2' },
      executed: true,
      success: false,
      error: 'InterPro analysis timeout',
    };
    const retry = { ...failed, success: true, error: undefined };
    const score = (...calls) => evaluator.evaluate(test, { actualResult: { executedFunctionCalls: calls } });

    expect(score(failed, retry)).toMatchObject({ success: true, score: 5 });
    expect(score(failed)).toMatchObject({ success: false, errors: [expect.stringContaining('timeout')] });
    expect(score(failed, { ...retry, parameters: { uniprot_id: 'P04637' } }).success).toBe(false);
  });

  it('requires a single unfiltered tool inventory when the case disallows repeated calls', () => {
    const evaluator = new StrictAutomaticEvaluator({
      assessmentMode: 'completion',
      requireExecutionForCompletion: true,
    });
    const test = {
      maxScore: 5,
      expectedResult: {
        tool_name: 'list_available_tools',
        parameters: { category: { benchmarkDefaultValue: null }, userQuery: { benchmarkDefaultValue: null } },
        allowRepeatedCalls: false,
      },
    };
    const full = {
      tool_name: 'list_available_tools',
      parameters: { format: 'summary' },
      executed: true,
      success: true,
    };
    const filtered = { ...full, parameters: { category: 'navigation' } };
    const score = (...calls) => evaluator.evaluate(test, { actualResult: { nativeFunctionCalls: calls } });
    expect(score(full)).toMatchObject({ success: true, score: 5 });
    expect(score(filtered).success).toBe(false);
    expect(score(full, filtered)).toMatchObject({
      success: false,
      warnings: ['Unexpected call: list_available_tools'],
    });
    expect(score(full, { tool_name: 'get_current_state', executed: true, success: true }).success).toBe(true);
  });

  it('accepts showing Reads after loading the requested file, while rejecting unrelated or failed changes', () => {
    const evaluator = new StrictAutomaticEvaluator({
      assessmentMode: 'completion',
      requireExecutionForCompletion: true,
    });
    const test = {
      maxScore: 5,
      expectedResult: { tool_name: 'load_reads_file', parameters: { filePath: '/fixtures/reads.bam' } },
    };
    const load = {
      tool_name: 'load_reads_file',
      parameters: { filePath: '/fixtures/reads.bam' },
      executed: true,
      success: true,
    };
    const show = {
      tool_name: 'toggle_track',
      parameters: { track_name: 'reads', visible: true },
      executed: true,
      success: true,
    };
    const score = (...calls) => evaluator.evaluate(test, { actualResult: { nativeFunctionCalls: calls } });
    expect(score(load, show)).toMatchObject({ success: true, score: 5 });
    for (const parameters of [
      { track_name: 'reads', visible: false },
      { track_name: 'genes', visible: true },
    ]) {
      expect(score(load, { ...show, parameters }).success).toBe(false);
    }
    expect(score(load, { ...show, success: false }).success).toBe(false);
    expect(score(show, load).success).toBe(false);
    expect(score({ ...load, parameters: { filePath: '/fixtures/other.bam' } }, show).success).toBe(false);
    expect(score({ ...load, success: false }, show).success).toBe(false);
  });

  it('rejects prose and inferred tool mentions as scoring evidence', () => {
    const evaluation = createEvaluator().evaluate(simpleTest(), {
      actualResult: {
        content: 'compute_gc completed successfully',
        functionCalls: [{ tool_name: 'compute_gc', parameters: { sequence: 'ATGC' }, executed: false }],
      },
    });

    expect(evaluation.success).toBe(false);
    expect(evaluation.score).toBe(0);
    expect(evaluation.errors).toContain('No authoritative tool calls were captured for this test');
  });

  it('requires exact expected arguments and schema-valid execution', () => {
    const evaluator = createEvaluator();
    const wrong = evaluator.evaluate(simpleTest(), {
      actualResult: {
        executedFunctionCalls: [
          { tool_name: 'compute_gc', parameters: { sequence: 'AAAA' }, success: true, executed: true },
        ],
      },
    });
    const correct = evaluator.evaluate(simpleTest(), {
      actualResult: {
        executedFunctionCalls: [
          { tool_name: 'compute_gc', parameters: { sequence: 'ATGC' }, success: true, executed: true },
        ],
      },
    });

    expect(wrong.success).toBe(false);
    expect(wrong.score).toBeLessThan(5);
    expect(wrong.details.exactSequence).toBe(true);
    expect(wrong.details.schemasExact).toBe(true);
    expect(wrong.details.executionExact).toBe(true);
    expect(wrong.errors).toHaveLength(1);
    expect(wrong.errors[0]).toContain('Argument mismatch');
    expect(correct.success).toBe(true);
    expect(correct.score).toBe(5);
  });

  it('canonically matches toggle aliases without weakening schema or execution evidence', () => {
    const evaluator = new StrictAutomaticEvaluator({
      validateToolCall: () => ({ valid: true, errors: [] }),
    });
    const test = {
      ...simpleTest(),
      expectedResult: {
        tool_name: 'toggle-track',
        parameters: { trackName: 'gc_content', visible: false },
      },
    };
    const evaluation = evaluator.evaluate(test, {
      actualResult: {
        executedFunctionCalls: [
          { tool_name: 'toggle_track', parameters: { track_name: 'GC Content', action: 'hide' }, success: true },
        ],
      },
    });

    expect(evaluation.success).toBe(true);
    expect(evaluation.details.exactSequence).toBe(true);
    expect(evaluation.details.argumentsExact).toBe(true);
    expect(evaluation.details.calls[0]).toMatchObject({
      call_observed: true,
      schema_valid: true,
      execution_observed: true,
      execution_success: true,
    });
    expect(evaluation.details.matches[0].argumentDiagnostics.aliasMatches).toContainEqual({
      expected: 'visible',
      actual: 'action',
    });
  });

  it('supports export path aliases, key casing, and explicitly marked default omission in contract mode', () => {
    const evaluator = new StrictAutomaticEvaluator({
      assessmentMode: 'contract',
      validateToolCall: () => ({ valid: true, errors: [] }),
    });
    const test = {
      ...simpleTest(),
      expectedResult: {
        tool_name: 'export_fasta_sequence',
        parameters: {
          filePath: '/tmp/result.fasta',
          includeDescription: { benchmarkDefaultValue: true },
          autoSave: { benchmarkDefaultValue: false },
        },
      },
    };
    const evaluation = evaluator.evaluate(test, {
      llmInteractionData: {
        response: {
          functionCalls: [{ tool_name: 'export-fasta-sequence', parameters: { filename: '/tmp/result.fasta' } }],
        },
      },
    });

    expect(evaluation.success).toBe(true);
    expect(evaluation.details.assessmentMode).toBe('contract');
    expect(evaluation.details.assessmentTier).toBe('native-function-contract');
    expect(evaluation.details.executionExact).toBe(false);
    expect(evaluation.details.metrics.execution_observed.observed_count).toBe(0);
    expect(evaluation.details.matches[0].argumentDiagnostics.defaultOmissions).toEqual([
      'includeDescription',
      'autoSave',
    ]);
    expect(evaluation.details.matches[0].argumentDiagnostics.aliasMatches).toContainEqual({
      expected: 'filePath',
      actual: 'filename',
    });
  });

  it('resolves concrete context values but rejects unresolved placeholder literals', () => {
    const evaluator = new StrictAutomaticEvaluator({
      assessmentMode: 'contract',
      validateToolCall: () => ({ valid: true, errors: [] }),
    });
    const test = {
      ...simpleTest(),
      expectedResult: {
        tool_name: 'navigate_to_position',
        parameters: { chromosome: '<current_chromosome>', start: 100, end: 200 },
      },
    };
    const resultFor = chromosome => ({
      llmInteractionData: {
        response: {
          functionCalls: [{ tool_name: 'navigate_to_position', parameters: { chromosome, start: 100, end: 200 } }],
        },
      },
    });

    expect(evaluator.evaluate(test, resultFor('U00096')).success).toBe(true);
    const unresolved = evaluator.evaluate(test, resultFor('<current_chromosome>'));
    expect(unresolved.success).toBe(false);
    expect(unresolved.details.exactSequence).toBe(true);
    expect(unresolved.details.schemasExact).toBe(true);
    expect(unresolved.errors).toHaveLength(1);
    expect(unresolved.errors[0]).toContain('Argument mismatch');
  });

  it('requires the full workflow in order and rejects extra calls', () => {
    const evaluator = new StrictAutomaticEvaluator({ validateToolCall: () => ({ valid: true, errors: [] }) });
    const test = {
      type: 'workflow',
      complexity: 'complex',
      evaluation: 'automatic',
      maxScore: 10,
      expectedResult: {
        tool_sequence: ['get_current_state', 'get_chromosome_list'],
        parameters: [{}, {}],
      },
    };
    const calls = [
      { tool_name: 'get_current_state', parameters: {}, success: true, executed: true },
      { tool_name: 'get_chromosome_list', parameters: {}, success: true, executed: true },
    ];

    expect(evaluator.evaluate(test, { actualResult: { executedFunctionCalls: calls } }).success).toBe(true);
    const extraCall = evaluator.evaluate(test, {
      actualResult: {
        executedFunctionCalls: [...calls, { tool_name: 'compute_gc', parameters: {}, success: true, executed: true }],
      },
    });

    expect(extraCall.success).toBe(false);
    expect(extraCall.details.argumentsExact).toBe(true);
    expect(extraCall.details.schemasExact).toBe(true);
    expect(extraCall.details.executionExact).toBe(true);
    expect(extraCall.details.unexpectedCalls).toEqual(['compute_gc']);
    expect(extraCall.errors).toEqual(["Tool sequence mismatch: unexpected observed call 3 'compute_gc'"]);

    const navigation = evaluator.evaluate(test, {
      actualResult: {
        executedFunctionCalls: [
          ...calls,
          { tool_name: 'find_gene_by_name', parameters: { navigate_to_gene: true }, success: true, executed: true },
        ],
      },
    });
    expect(navigation.success).toBe(false);
    expect(navigation.errors.join(' ')).toContain('navigate_to_gene=true changes the viewport');
  });

  it('reports schema-invalid calls independently from tool, argument, and execution matching', () => {
    const evaluator = new StrictAutomaticEvaluator({
      validateToolCall: () => ({ valid: false, errors: ['$.forbidden is not allowed'] }),
    });
    const test = simpleTest({ sequence: 'ATGC', forbidden: true });
    const evaluation = evaluator.evaluate(test, {
      actualResult: {
        executedFunctionCalls: [
          {
            tool_name: 'compute_gc',
            parameters: { sequence: 'ATGC', forbidden: true },
            success: true,
            executed: true,
          },
        ],
      },
    });

    expect(evaluation.success).toBe(false);
    expect(evaluation.details.exactSequence).toBe(true);
    expect(evaluation.details.argumentsExact).toBe(true);
    expect(evaluation.details.schemasExact).toBe(false);
    expect(evaluation.details.executionExact).toBe(true);
    expect(evaluation.errors).toEqual(["Schema invalid for observed call 1 'compute_gc': $.forbidden is not allowed"]);
  });

  it('keeps native call observation separate from unknown execution and supports explicit contract assessment', () => {
    const result = {
      llmInteractionData: {
        response: {
          functionCalls: [{ tool_name: 'compute_gc', parameters: { sequence: 'ATGC' } }],
        },
      },
    };
    const executionEvaluation = createEvaluator('execution').evaluate(simpleTest(), result);
    const contractEvaluation = createEvaluator('contract').evaluate(simpleTest(), result);

    expect(executionEvaluation.success).toBe(false);
    expect(executionEvaluation.details.exactSequence).toBe(true);
    expect(executionEvaluation.details.argumentsExact).toBe(true);
    expect(executionEvaluation.details.schemasExact).toBe(true);
    expect(executionEvaluation.details.executionExact).toBe(false);
    expect(executionEvaluation.details.calls[0]).toMatchObject({
      call_observed: true,
      schema_valid: true,
      execution_observed: false,
      execution_success: null,
    });
    expect(executionEvaluation.errors).toEqual([
      "Execution not observed for expected call 1 'compute_gc' (observed call 1)",
    ]);

    expect(contractEvaluation.success).toBe(true);
    expect(contractEvaluation.details.contractSatisfied).toBe(true);
    expect(contractEvaluation.details.executionSatisfied).toBe(false);
    expect(contractEvaluation.details.assessmentTier).toBe('native-function-contract');
    expect(contractEvaluation.warnings).toContain(
      'Contract tier evaluates native call structure only; tool execution was not assessed'
    );
  });

  it('uses a separately captured tool result as real execution evidence', () => {
    const evaluation = createEvaluator('execution').evaluate(simpleTest(), {
      llmInteractionData: {
        response: {
          functionCalls: [{ id: 'call-1', tool_name: 'compute_gc', parameters: { sequence: 'ATGC' } }],
          toolExecutions: [{ tool_call_id: 'call-1', tool_name: 'compute_gc', success: true, status: 'completed' }],
        },
      },
    });

    expect(evaluation.success).toBe(true);
    expect(evaluation.details.calls[0]).toMatchObject({
      call_observed: true,
      schema_valid: true,
      execution_observed: true,
      execution_success: true,
    });
  });

  it('expands repeated-call contracts such as opening five views', () => {
    const evaluator = createEvaluator('contract');
    const test = {
      id: 'repeat-call',
      expectedResult: {
        tool_name: 'open_new_view',
        parameters: {},
        expectedViewsIncrease: 5,
      },
    };
    const calls = Array.from({ length: 5 }, () => ({ tool_name: 'open_new_view', parameters: {} }));

    const evaluation = evaluator.evaluate(test, {
      actualResult: { nativeFunctionCalls: calls },
    });

    expect(evaluation.success).toBe(true);
    expect(evaluation.details.expectedTools).toEqual(Array(5).fill('open_new_view'));
    expect(evaluation.details.exactSequence).toBe(true);
  });

  it('resolves nested benchmarkAnyOf parameter alternatives', () => {
    const evaluator = createEvaluator('contract');
    const test = {
      id: 'nested-anyof',
      complexity: 'complex',
      maxScore: 15,
      expectedResult: {
        tool_sequence: ['bulk_update_annotations'],
        parameters: [
          {
            updates: [
              {
                identifier: 'benchmark_bulk_gene',
                updates: { benchmarkAnyOf: [{ description: 'Bulk benchmark annotation' }, { note: 'other' }] },
              },
            ],
          },
        ],
      },
    };

    const evaluation = evaluator.evaluate(test, {
      actualResult: {
        nativeFunctionCalls: [
          {
            tool_name: 'bulk_update_annotations',
            parameters: {
              updates: [{ identifier: 'benchmark_bulk_gene', updates: { description: 'Bulk benchmark annotation' } }],
            },
          },
        ],
      },
    });

    expect(evaluation.success).toBe(true);
  });

  describe('completion mode', () => {
    const schemaValidator = (name, parameters) => {
      if (name === 'switch_to_view') {
        const valid = ['view_id', 'view_name', 'view_index'].some(
          key => parameters[key] !== undefined && parameters[key] !== ''
        );
        return { valid, errors: valid ? [] : ['$.at least one selector required'] };
      }
      if (name === 'toggle_track') {
        const valid = [
          'genes',
          'gc_content',
          'sequence',
          'variants',
          'reads',
          'proteins',
          'primers',
          'actions',
          'wigTracks',
          'blast',
        ].includes(parameters.track_name);
        return { valid, errors: valid ? [] : ['$.track_name must be one of the track enums'] };
      }
      if (name === 'blast_create_quick_db_for_current_genome') {
        return { valid: typeof parameters.genomeName === 'string', errors: [] };
      }
      if (name === 'create_annotation') {
        const valid = typeof parameters.chromosome === 'string';
        return { valid, errors: valid ? [] : ['$.chromosome is required'] };
      }
      return { valid: true, errors: [] };
    };
    const completionEvaluator = () =>
      new StrictAutomaticEvaluator({ assessmentMode: 'completion', validateToolCall: schemaValidator });

    it('ignores extra read-only calls', () => {
      const test = {
        id: 'completion-extra-readonly',
        complexity: 'simple',
        maxScore: 5,
        expectedResult: { tool_name: 'select_gene', parameters: { geneName: 'lacZ' } },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { tool_name: 'select_gene', parameters: { geneName: 'lacZ' } },
            { tool_name: 'get_gene_details', parameters: { geneName: 'lacZ' } },
          ],
        },
      });

      expect(evaluation.success).toBe(true);
    });

    it('rejects extra state-changing calls', () => {
      const test = {
        id: 'completion-extra-stateful',
        complexity: 'simple',
        maxScore: 5,
        expectedResult: { tool_name: 'compute_gc', parameters: { sequence: 'ATGC' } },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { tool_name: 'compute_gc', parameters: { sequence: 'ATGC' } },
            { tool_name: 'delete_annotation', parameters: { identifier: 'lacZ' } },
          ],
        },
      });

      expect(evaluation.success).toBe(false);
    });

    it('rejects executing a queue when only staging an edit was requested', () => {
      const test = {
        id: 'completion-paste-execute-workflow',
        complexity: 'simple',
        maxScore: 5,
        expectedResult: { tool_name: 'paste_sequence', parameters: { position: 600000 } },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { tool_name: 'get_clipboard_content', parameters: {} },
            { tool_name: 'paste_sequence', parameters: { position: 600000 } },
            { tool_name: 'execute_actions', parameters: { auto_save: true } },
          ],
        },
      });

      expect(evaluation.success).toBe(false);
    });

    it('tolerates export_genbank_format that repeats the execute_actions export file', () => {
      const test = {
        id: 'completion-execute-export-duplicate',
        complexity: 'simple',
        maxScore: 5,
        expectedResult: {
          tool_name: 'execute_actions',
          parameters: { filename: '/tmp/edited.gbk', auto_save: true },
        },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { tool_name: 'execute_actions', parameters: { filename: '/tmp/edited.gbk', auto_save: true } },
            {
              tool_name: 'export_genbank_format',
              parameters: { filename: '/tmp/edited.gbk', auto_save: true, include_features: true },
            },
          ],
        },
      });

      expect(evaluation.success).toBe(true);
    });

    it('tolerates highlight_region labelled with the selected gene', () => {
      const test = {
        id: 'completion-select-highlight-duplicate',
        complexity: 'simple',
        maxScore: 5,
        expectedResult: { tool_name: 'select_gene', parameters: { geneName: 'lacZ' } },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { tool_name: 'select_gene', parameters: { geneName: 'lacZ' } },
            { tool_name: 'get_gene_details', parameters: { geneName: 'lacZ' } },
            { tool_name: 'highlight_region', parameters: { start: 363231, end: 366305, label: 'lacZ' } },
          ],
        },
      });

      expect(evaluation.success).toBe(true);
    });

    it('ignores a read-only changeset query after a successful annotation update', () => {
      const test = {
        id: 'completion-annotation-changeset-query',
        complexity: 'simple',
        maxScore: 5,
        expectedResult: {
          tool_name: 'update_annotation',
          parameters: { identifier: 'fakG', updates: { description: 'Updated fakG gene annotation' } },
        },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            {
              tool_name: 'update_annotation',
              parameters: { identifier: 'fakG', updates: { description: 'Updated fakG gene annotation' } },
            },
            { tool_name: 'get_annotation_changeset', parameters: { changeSetId: 'cs_1' } },
          ],
        },
      });

      expect(evaluation.success).toBe(true);
    });

    it('ignores read-only per-track settings queries after get_all_track_settings', () => {
      const test = {
        id: 'completion-track-settings-queries',
        complexity: 'simple',
        maxScore: 5,
        expectedResult: { tool_name: 'get_all_track_settings', parameters: {} },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { tool_name: 'get_all_track_settings', parameters: {} },
            { tool_name: 'get_track_settings', parameters: { track_type: 'genes' } },
            { tool_name: 'get_track_settings', parameters: { track_type: 'gc' } },
            { tool_name: 'get_track_settings', parameters: { track_type: 'reads' } },
          ],
        },
      });

      expect(evaluation.success).toBe(true);
    });

    it('accepts a schema-valid start-only navigation for a grouped alternative oracle', () => {
      const test = {
        id: 'completion-grouped-navigation-alternative',
        complexity: 'complex',
        maxScore: 15,
        expectedResult: {
          tool_sequence: ['design_primers', ['jump_to_gene', 'zoom_to_gene', 'navigate_to_position'], 'toggle_track'],
          parameters: [
            { geneName: 'lysC', upstreamBp: 50 },
            {
              benchmarkAnyOf: [
                { geneName: 'lysC' },
                {
                  chromosome: '<current_chromosome>',
                  start: '{design_primers.target.start}',
                  end: '{design_primers.target.end}',
                },
              ],
            },
            { track_name: 'primers', visible: true },
          ],
        },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { tool_name: 'design_primers', parameters: { geneName: 'lysC', upstreamBp: 50 } },
            { tool_name: 'navigate_to_position', parameters: { start: 4232600 } },
            { tool_name: 'toggle_track', parameters: { track_name: 'primers', visible: true } },
          ],
        },
      });

      expect(evaluation.success).toBe(true);
    });

    it('ignores an extra verification screenshot after the required calls', () => {
      const test = {
        id: 'completion-extra-screenshot',
        complexity: 'complex',
        maxScore: 15,
        expectedResult: {
          tool_sequence: ['design_primers', 'toggle_track'],
          parameters: [
            { geneName: 'lysC', upstreamBp: 50 },
            { track_name: 'primers', visible: true },
          ],
        },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { tool_name: 'design_primers', parameters: { geneName: 'lysC', upstreamBp: 50 } },
            { tool_name: 'toggle_track', parameters: { track_name: 'primers', visible: true } },
            { tool_name: 'capture_snapshot', parameters: { auto_save: true, target: 'tracks' } },
          ],
        },
      });

      expect(evaluation.success).toBe(true);
    });

    it('ignores a benign save_view_state wrap-up after the required calls', () => {
      const test = {
        id: 'completion-extra-save-view-state',
        complexity: 'complex',
        maxScore: 15,
        expectedResult: {
          tool_sequence: ['design_primers', 'toggle_track'],
          parameters: [
            { geneName: 'lysC', upstreamBp: 50 },
            { track_name: 'primers', visible: true },
          ],
        },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { tool_name: 'design_primers', parameters: { geneName: 'lysC', upstreamBp: 50 } },
            { tool_name: 'toggle_track', parameters: { track_name: 'primers', visible: true } },
            { tool_name: 'save_view_state', parameters: { name: 'lysC_view' } },
          ],
        },
      });

      expect(evaluation.success).toBe(true);
    });

    it('ignores open_image_file after capturing the required screenshot', () => {
      const test = {
        id: 'completion-extra-open-image',
        complexity: 'simple',
        maxScore: 5,
        expectedResult: {
          tool_name: 'capture_snapshot',
          parameters: { mode: 'visible', filePath: '/tmp/benchmark_tracks.png', format: 'png' },
        },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            {
              tool_name: 'capture_snapshot',
              parameters: { mode: 'visible', filePath: '/tmp/benchmark_tracks.png', format: 'png' },
            },
            { tool_name: 'open_image_file', parameters: { filePath: '/tmp/benchmark_tracks.png' } },
          ],
        },
      });

      expect(evaluation.success).toBe(true);
    });

    it('rejects a quick database tool outside a case that declares it equivalent', () => {
      const test = {
        id: 'completion-blast-equivalent',
        complexity: 'complex',
        maxScore: 15,
        expectedResult: {
          tool_sequence: ['blast_create_db_from_genome', 'blast_list_databases', 'blast_search_local'],
          parameters: [{ chromosome: '<current_chromosome>', dbName: 'ecoli_nucl' }, {}, {}],
        },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            {
              tool_name: 'blast_create_quick_db_for_current_genome',
              parameters: { createNucleotide: true, genomeName: 'ecoli_nucl' },
            },
            { tool_name: 'blast_list_databases', parameters: {} },
            { tool_name: 'blast_search_local', parameters: {} },
          ],
        },
      });

      expect(evaluation.success).toBe(false);
    });

    it('accepts translate_dna for an expected translate_sequence alias', () => {
      const test = {
        id: 'completion-translate-alias',
        complexity: 'simple',
        maxScore: 5,
        expectedResult: {
          tool_name: 'translate_sequence',
          parameters: { sequence: 'ATGAAATAA', reading_frame: 1 },
        },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { tool_name: 'translate_dna', parameters: { dna: 'ATGAAATAA', reading_frame: 1 } },
            { tool_name: 'translate_dna', parameters: { dna: 'ATGAAATAA', reading_frame: 1 } },
          ],
        },
      });

      expect(evaluation.success).toBe(true);
    });

    it('accepts a one-element array for a schema-documented string-or-array parameter', () => {
      const test = {
        id: 'completion-filepaths-array-form',
        complexity: 'simple',
        maxScore: 5,
        expectedResult: {
          tool_name: 'load_wig_tracks',
          parameters: { filePaths: '/tmp/another_sample.wig' },
        },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { tool_name: 'load_wig_tracks', parameters: { filePaths: ['/tmp/another_sample.wig'] } },
          ],
        },
      });

      expect(evaluation.success).toBe(true);
    });

    it('accepts a schema-valid alternative selector for switch_to_view', () => {
      const test = {
        id: 'completion-view-index',
        complexity: 'complex',
        maxScore: 10,
        expectedResult: {
          tool_sequence: ['open_new_view', 'switch_to_view', 'close_view'],
          parameters: [{}, { view_id: '{open_new_view.view_id}' }, {}],
        },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { tool_name: 'open_new_view', parameters: {} },
            { tool_name: 'switch_to_view', parameters: { view_index: 1 } },
            { tool_name: 'close_view', parameters: {} },
          ],
        },
      });

      expect(evaluation.success).toBe(true);
    });

    it('verifies switch_back_and_close view lifecycle outcomes and rejects switching to the wrong view', () => {
      const test = {
        id: 'completion-view-switch-back-and-close',
        complexity: 'complex',
        maxScore: 10,
        expectedResult: {
          tool_sequence: ['open_new_view', 'switch_to_view', 'close_view'],
          parameters: [{ title: 'Benchmark lifecycle view' }, { view_index: 0 }, { view_name: 'Benchmark lifecycle view' }],
          requireToolOrder: true,
          verifyViewLifecycle: 'switch_back_and_close',
        },
      };
      const passEval = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            {
              tool_name: 'open_new_view',
              parameters: { title: 'Benchmark lifecycle view' },
              viewEffect: { viewId: 'view-2', previousViewId: 'view-1' },
            },
            {
              tool_name: 'switch_to_view',
              parameters: { view_id: 'view-1' },
              viewEffect: { viewId: 'view-1' },
            },
            {
              tool_name: 'close_view',
              parameters: { view_id: 'view-2' },
              viewEffect: { viewId: 'view-2', activeViewId: 'view-1' },
            },
          ],
        },
      });
      expect(passEval.success).toBe(true);

      const wrongSwitch = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            {
              tool_name: 'open_new_view',
              parameters: { title: 'Benchmark lifecycle view' },
              viewEffect: { viewId: 'view-2', previousViewId: 'view-1' },
            },
            {
              tool_name: 'switch_to_view',
              parameters: { view_id: 'view-2' },
              viewEffect: { viewId: 'view-2' },
            },
            {
              tool_name: 'close_view',
              parameters: { view_id: 'view-2' },
              viewEffect: { viewId: 'view-2', activeViewId: 'view-1' },
            },
          ],
        },
      });
      expect(wrongSwitch.success).toBe(false);
    });

    it('accepts the schema-documented start-only spelling for navigate_to_position', () => {
      const test = {
        id: 'completion-nav-position-alias',
        complexity: 'simple',
        maxScore: 5,
        expectedResult: { tool_name: 'navigate_to_position', parameters: { position: 3500000 } },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            {
              tool_name: 'navigate_to_position',
              parameters: { start: 3500000 },
              executed: true,
              executionSuccess: true,
            },
          ],
        },
      });

      expect(evaluation.success).toBe(true);
    });

    it('rejects unverified coordinates as a substitute for the current view', () => {
      const test = {
        id: 'completion-bed-region-export',
        complexity: 'complex',
        maxScore: 10,
        expectedResult: {
          tool_sequence: ['calc_region_gc', 'export_bed_format'],
          parameters: [{}, { filename: '/tmp/region.bed', export_range: 'current_view', feature_types: ['all'] }],
        },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { tool_name: 'calc_region_gc', parameters: {} },
            {
              tool_name: 'export_bed_format',
              parameters: {
                filename: '/tmp/region.bed',
                feature_types: ['all'],
                chromosome: 'U00096',
                start_position: 109999,
                end_position: 112000,
                auto_save: true,
              },
            },
          ],
        },
      });

      expect(evaluation.success).toBe(false);
    });

    it('normalizes track-name aliases before schema validation', () => {
      const test = {
        id: 'completion-track-alias',
        complexity: 'simple',
        maxScore: 5,
        expectedResult: { tool_name: 'toggle_track', parameters: { track_name: 'gc_content', visible: true } },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [{ tool_name: 'toggle_track', parameters: { track_name: 'gc', visible: true } }],
        },
      });

      expect(evaluation.success).toBe(true);
    });

    it('still fails when a required parameter is absent and schema-invalid', () => {
      const test = {
        id: 'completion-missing-required',
        complexity: 'simple',
        maxScore: 5,
        expectedResult: {
          tool_name: 'create_annotation',
          parameters: { chromosome: '<current_chromosome>', name: 'fakG' },
        },
      };
      const evaluation = completionEvaluator().evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { tool_name: 'create_annotation', parameters: { type: 'gene', name: 'fakG', start: 500000, end: 501500 } },
          ],
        },
      });

      expect(evaluation.success).toBe(false);
      expect(evaluation.errors.some(error => error.includes('Schema invalid'))).toBe(true);
    });

    it('requires real execution success for expected calls when configured', () => {
      const evaluator = new StrictAutomaticEvaluator({
        assessmentMode: 'completion',
        requireExecutionForCompletion: true,
        validateToolCall: schemaValidator,
      });
      const test = {
        id: 'completion-execution',
        complexity: 'simple',
        maxScore: 5,
        expectedResult: { tool_name: 'select_gene', parameters: { geneName: 'lacZ' } },
      };
      const success = evaluator.evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { tool_name: 'select_gene', parameters: { geneName: 'lacZ' }, executed: true, executionSuccess: true },
            { tool_name: 'get_gene_details', parameters: { geneName: 'lacZ' }, executed: true, executionSuccess: true },
          ],
        },
      });
      const executionFailure = evaluator.evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { tool_name: 'select_gene', parameters: { geneName: 'lacZ' }, executed: true, executionSuccess: false },
          ],
        },
      });
      const noExecutionEvidence = evaluator.evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [{ tool_name: 'select_gene', parameters: { geneName: 'lacZ' } }],
        },
      });

      expect(success.success).toBe(true);
      expect(executionFailure.success).toBe(false);
      expect(executionFailure.errors).toEqual([expect.stringContaining('Execution failed')]);
      expect(noExecutionEvidence.success).toBe(false);
      expect(success.details.assessmentTier).toBe('task-completion-execution');
    });

    it('fails a Markdown test when the viewer opens repeatedly', () => {
      const evaluator = new StrictAutomaticEvaluator({
        assessmentMode: 'completion',
        requireExecutionForCompletion: true,
        validateToolCall: schemaValidator,
      });
      const filePath = '/fixtures/README.md';
      const test = {
        expectedResult: { tool_name: 'view_markdown_file', parameters: { filePath }, allowRepeatedCalls: false },
      };
      const call = { tool_name: 'view_markdown_file', parameters: { filePath }, executed: true, success: true };
      const score = (...calls) => evaluator.evaluate(test, { actualResult: { nativeFunctionCalls: calls } });
      expect(score(call).success).toBe(true);
      const duplicate = { ...call, parameters: { filePath, title: 'New window title' } };
      expect(score(call, duplicate)).toMatchObject({
        success: false,
        warnings: ['Unexpected call: view_markdown_file'],
      });
    });

    it('uses execution evidence from the parameter-matched call instance', () => {
      const evaluator = new StrictAutomaticEvaluator({
        assessmentMode: 'completion',
        requireExecutionForCompletion: true,
        validateToolCall: schemaValidator,
      });
      const test = {
        id: 'completion-repeated-search-fixed',
        complexity: 'simple',
        maxScore: 5,
        expectedResult: { tool_name: 'search_interpro_entry', parameters: { search_term: 'beta-galactosidase' } },
      };
      // First instance used the batch key and failed; the corrected second
      // instance matches the oracle and succeeded. Execution evidence must
      // follow the argument-matched call, not the first same-name call.
      const evaluation = evaluator.evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            {
              tool_name: 'search_interpro_entry',
              parameters: { search_terms: ['beta-galactosidase', 'other'] },
              executed: true,
              executionSuccess: false,
            },
            {
              tool_name: 'search_interpro_entry',
              parameters: { search_term: 'beta-galactosidase' },
              executed: true,
              executionSuccess: true,
            },
          ],
        },
      });

      expect(evaluation.success).toBe(true);
    });

    it('tolerates an extra successful read-only search_interpro_entry call in completion mode', () => {
      const evaluator = new StrictAutomaticEvaluator({
        assessmentMode: 'completion',
        requireExecutionForCompletion: true,
        validateToolCall: schemaValidator,
      });
      const test = {
        id: 'db_auto_02',
        complexity: 'simple',
        maxScore: 5,
        expectedResult: { tool_name: 'search_interpro_entry', parameters: { search_term: 'beta-galactosidase' } },
      };
      const calls = [
        {
          tool_name: 'search_interpro_entry',
          parameters: { search_term: 'beta-galactosidase', entry_type: 'domain' },
          executed: true,
          executionSuccess: true,
        },
        {
          tool_name: 'search_interpro_entry',
          parameters: { search_term: 'beta-galactosidase', entry_type: 'family' },
          executed: true,
          executionSuccess: true,
        },
      ];

      expect(evaluator.evaluate(test, { actualResult: { nativeFunctionCalls: calls } })).toMatchObject({
        success: true,
        score: 5,
        errors: [],
      });
      // Strict execution tier still flags the extra call.
      const strictEval = new StrictAutomaticEvaluator({ assessmentMode: 'execution', validateToolCall: schemaValidator });
      expect(strictEval.evaluate(test, { actualResult: { nativeFunctionCalls: calls } }).success).toBe(false);
    });

    describe('removing a highlight named by coordinates', () => {
      const coordinates = { start: 110000, end: 112000 };
      const test = { expectedResult: { tool_name: 'remove_highlight', parameters: coordinates } };
      const list = { tool_name: 'list_highlights', parameters: {} };
      const remove = { tool_name: 'remove_highlight', id: 'remove-call', parameters: { id: 'hl_target' } };
      const highlight = { id: 'hl_target', ...coordinates };
      const execution = { tool_name: 'remove_highlight', tool_call_id: remove.id, success: true };
      const evaluator = new StrictAutomaticEvaluator({
        assessmentMode: 'completion',
        requireExecutionForCompletion: true,
        validateToolCall(name, parameters) {
          const valid =
            name !== 'remove_highlight' ||
            typeof parameters.id === 'string' ||
            [parameters.start, parameters.end].every(Number.isInteger);
          return { valid, errors: valid ? [] : ['A highlight selector is required'] };
        },
      });
      const score = (call, toolExecution, scorer = evaluator, calls = [list, call]) =>
        scorer.evaluate(test, {
          actualResult: { executedFunctionCalls: calls },
          llmInteractionData: { response: { toolExecutions: [toolExecution] } },
        });

      it('accepts a direct coordinate call', () => {
        const call = { ...remove, parameters: coordinates };
        expect(score(call, execution)).toMatchObject({ success: true, score: 5 });
      });

      it.each([
        { result: { success: true, removed: [highlight], count: 0 } },
        { removedHighlight: highlight },
        {
          resultPreview: `{"success":true,"message":"Removed 1 highlight(s)","removed":[${JSON.stringify(highlight)}...[TRUNCATED]`,
        },
      ])('accepts a lookup followed by an ID removal with the recorded target', evidence => {
        expect(score(remove, { ...execution, ...evidence })).toMatchObject({ success: true, score: 5, errors: [] });
      });

      it.each([
        { removedHighlight: { ...highlight, end: 112001 } },
        { removedHighlight: { ...highlight, id: 'hl_other' } },
        { removedHighlight: highlight, tool_call_id: 'other-call' },
        { removedHighlight: highlight, success: false },
        {
          resultPreview:
            '{"success":true,"message":"Removed 1 highlight(s)","removed":[{"id":"hl_target"...[TRUNCATED]',
        },
        {},
      ])('requires a successful removal of the requested interval by the same call', evidence => {
        const call = { ...remove, parameters: { ...remove.parameters, ...coordinates } };
        expect(score(call, { ...execution, ...evidence }).success).toBe(false);
      });

      it('keeps contract-only scoring on the submitted arguments', () => {
        const contractEvaluator = new StrictAutomaticEvaluator({ assessmentMode: 'contract' });
        const result = score(remove, { ...execution, removedHighlight: highlight }, contractEvaluator, [remove]);
        expect(result.details.argumentsExact).toBe(false);
      });
    });

    describe('export_data dispatching to a dedicated export tool', () => {
      const dir = '/data/exported_files/';
      const exportWorkflow = {
        id: 'export_auto_complex_01',
        complexity: 'complex',
        maxScore: 20,
        expectedResult: {
          tool_sequence: [
            'export_fasta_sequence',
            'export_genbank_format',
            'export_gff_annotations',
            'export_bed_format',
            'export_cds_fasta',
            'export_protein_fasta',
          ],
          parameters: [
            { filename: `${dir}exported_sequences.fasta` },
            { filename: `${dir}exported_data.gbk` },
            { filename: `${dir}exported_annotations.gff3` },
            { filename: `${dir}exported_features.bed` },
            { filename: `${dir}exported_cds.fasta` },
            { filename: `${dir}exported_proteins.fasta` },
          ],
        },
      };
      const executed = (tool_name, parameters) => ({ tool_name, parameters, executed: true, success: true });
      const workflowWithGenbankCall = genbankCall => [
        executed('export_fasta_sequence', { filename: `${dir}exported_sequences.fasta`, auto_save: true }),
        genbankCall,
        executed('export_gff_annotations', { filename: `${dir}exported_annotations.gff3`, auto_save: true }),
        executed('export_bed_format', { filename: `${dir}exported_features.bed`, auto_save: true }),
        executed('export_cds_fasta', { filename: `${dir}exported_cds.fasta`, auto_save: true }),
        executed('export_protein_fasta', { filename: `${dir}exported_proteins.fasta`, auto_save: true }),
      ];
      const score = (evaluator, calls) =>
        evaluator.evaluate(exportWorkflow, { actualResult: { executedFunctionCalls: calls } });
      const inAppEvaluator = () =>
        new StrictAutomaticEvaluator({ assessmentMode: 'completion', requireExecutionForCompletion: true });

      it('accepts export_data with an explicit format in place of the dedicated tool', () => {
        const calls = workflowWithGenbankCall(
          executed('export_data', { format: 'genbank', filename: `${dir}exported_data.gbk`, auto_save: true })
        );

        expect(score(inAppEvaluator(), calls)).toMatchObject({ success: true, score: 20, errors: [] });
      });

      it('accepts every documented spelling of the format, case-insensitively', () => {
        for (const format of ['gb', 'GBK', ' GenBank ']) {
          const calls = workflowWithGenbankCall(
            executed('export_data', { format, filename: `${dir}exported_data.gbk`, auto_save: true })
          );
          expect(score(inAppEvaluator(), calls).success).toBe(true);
        }
      });

      it('keeps the strict tiers on exact tool names', () => {
        const calls = workflowWithGenbankCall(
          executed('export_data', { format: 'genbank', filename: `${dir}exported_data.gbk`, auto_save: true })
        );
        const evaluation = score(new StrictAutomaticEvaluator({ assessmentMode: 'execution' }), calls);

        expect(evaluation.success).toBe(false);
        expect(evaluation.errors).toContain(
          "Tool sequence mismatch: expected call 2 'export_genbank_format' was not observed in order"
        );
      });

      it('rejects export_data whose format names another tool, or no format at all', () => {
        for (const parameters of [
          { format: 'bed', filename: `${dir}exported_data.gbk` },
          { filename: `${dir}exported_data.gbk` },
          { format: 'embl', filename: `${dir}exported_data.gbk` },
        ]) {
          const evaluation = score(inAppEvaluator(), workflowWithGenbankCall(executed('export_data', parameters)));
          expect(evaluation.success).toBe(false);
        }
      });

      it('still requires the destination and successful execution', () => {
        const wrongPath = score(
          inAppEvaluator(),
          workflowWithGenbankCall(executed('export_data', { format: 'genbank', filename: `${dir}other.gbk` }))
        );
        const failed = score(
          inAppEvaluator(),
          workflowWithGenbankCall({
            ...executed('export_data', { format: 'genbank', filename: `${dir}exported_data.gbk` }),
            success: false,
            error: 'disk full',
          })
        );

        expect(wrongPath.success).toBe(false);
        expect(failed.success).toBe(false);
      });

      it('does not treat a region-scoped FASTA export as the whole-genome FASTA export', () => {
        const evaluator = inAppEvaluator();
        const test = {
          id: 'whole_genome_fasta',
          complexity: 'simple',
          maxScore: 5,
          expectedResult: { tool_name: 'export_fasta_sequence', parameters: { filename: `${dir}genome.fasta` } },
        };
        const evaluate = parameters =>
          evaluator.evaluate(test, {
            actualResult: {
              executedFunctionCalls: [executed('export_data', { filename: `${dir}genome.fasta`, ...parameters })],
            },
          });

        expect(evaluate({ format: 'fasta' }).success).toBe(true);
        expect(evaluate({ format: 'fasta', chromosome: 'U00096', start: 1, end: 1000 }).success).toBe(false);
      });
    });
  });
});

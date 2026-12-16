/* eslint-disable no-new-func */
/**
 * Regressions from a production-parity run (deepseek-v4.1-flash):
 *
 * - nav_auto_16 removed the right highlight by the id list_highlights
 *   returned, but function_call results dropped the call id, so the scorer
 *   could not tie the removed interval to the call and scored 3/5.
 * - protein_auto_complex_02 timed out while a round was still executing. The
 *   recovered record counted the finished calls twice, dropped which tool
 *   was still running, and reported 0 rounds and a 0 ms response time.
 */
import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const StrictAutomaticEvaluator = require('../../src/renderer/modules/benchmark-suites/StrictAutomaticEvaluator.js');

function loadMethods(relativePath, signatures) {
  const source = fs.readFileSync(path.join(process.cwd(), relativePath), 'utf8');
  const bodies = signatures.map(signature => {
    const start = source.indexOf(`\n  ${signature} {`);
    if (start === -1) throw new Error(`Unable to locate ${signature} in ${relativePath}`);
    const end = source.indexOf('\n  }\n', start);
    if (end === -1) throw new Error(`Unable to bound ${signature} in ${relativePath}`);
    return source.slice(start + 1, end + 4);
  });
  return new Function(`return class Extracted {\n${bodies.join('\n')}\n}`)();
}

const FRAMEWORK = 'src/renderer/modules/LLMBenchmarkFramework.js';

describe('function_call results keep the call id (nav_auto_16)', () => {
  const Framework = loadMethods(FRAMEWORK, [
    'toObservedExecutedCall(call)',
    'parseFunctionCallResponse(response, parsedResponse = null, options = {})',
  ]);
  const test = {
    id: 'nav_auto_16',
    type: 'function_call',
    complexity: 'simple',
    evaluation: 'automatic',
    maxScore: 5,
    expectedResult: { tool_name: 'remove_highlight', parameters: { start: 110000, end: 112000 } },
  };
  const highlight = { id: 'hl_1795936852915_1', chromosome: 'U00096', start: 110000, end: 112000 };
  // Shapes copied from the recorded interaction.
  const functionCalls = [
    { tool_name: 'list_highlights', parameters: {}, id: 'call_00_9jis019y1p5z5itdx57ah1qw', round: 1 },
    { tool_name: 'remove_highlight', parameters: { id: highlight.id }, id: 'call_1fedf6d8b0154b53b129beb3', round: 2 },
  ];
  const toolExecutions = [
    { tool_name: 'list_highlights', success: true, id: null, call_id: functionCalls[0].id },
    {
      tool_name: 'remove_highlight',
      success: true,
      id: null,
      call_id: functionCalls[1].id,
      tool_call_id: functionCalls[1].id,
      removedHighlight: { id: highlight.id, start: highlight.start, end: highlight.end },
    },
  ];

  function frameworkWith(calls) {
    const framework = new Framework();
    framework.chatManager = { getLastExecutionData: () => ({ startTime: Date.now(), functionCalls: calls }) };
    return framework;
  }

  const evaluator = new StrictAutomaticEvaluator({ assessmentMode: 'completion', requireExecutionForCompletion: true });

  it('passes a lookup followed by removal by id', () => {
    const actualResult = frameworkWith(functionCalls).parseFunctionCallResponse('Removed.', {}, { test });

    expect(actualResult.map(call => call.id)).toEqual(functionCalls.map(call => call.id));
    const evaluation = evaluator.evaluate(test, {
      actualResult,
      llmInteractionData: { response: { functionCalls, toolExecutions } },
    });
    expect(evaluation).toMatchObject({ success: true, score: 5, errors: [] });
  });

  it('still fails a removal by id that removed a different interval', () => {
    const actualResult = frameworkWith(functionCalls).parseFunctionCallResponse('Removed.', {}, { test });
    const wrong = [toolExecutions[0], { ...toolExecutions[1], removedHighlight: { ...highlight, end: 113000 } }];

    const evaluation = evaluator.evaluate(test, {
      actualResult,
      llmInteractionData: { response: { functionCalls, toolExecutions: wrong } },
    });
    expect(evaluation.success).toBe(false);
  });

  it('keeps the id on a single executed call', () => {
    const actualResult = frameworkWith([functionCalls[1]]).parseFunctionCallResponse('Removed.', {}, { test });

    expect(actualResult).toMatchObject({ tool_name: 'remove_highlight', id: functionCalls[1].id, executed: true });
  });
});

describe('timeout recovery record (protein_auto_complex_02)', () => {
  const Framework = loadMethods(FRAMEWORK, [
    'reconstructInteractionDataFromPartialExecution(\n    test,\n    functionCalls,\n    toolResults,\n    trackerExecutions,\n    error,\n    executionData = null\n  )',
  ]);
  const test = { id: 'protein_auto_complex_02', name: 'Protein Domain & Structure Workflow', instruction: '…' };
  const uniprotSearch = { searchType: 'gene_name', search_query: 'dapA', organism: 'Escherichia coli', limit: 10 };
  const pdbSearch = { geneName: 'dapA', organism: 'Escherichia coli', max_results: 15 };
  const now = Date.now();
  // Round 1 finished; round 3 was still executing when the test timed out.
  const requestCalls = [
    { tool_name: 'search_uniprot_database', parameters: uniprotSearch, id: 'call_00_a', round: 1 },
    { tool_name: 'search_pdb_structures', parameters: pdbSearch, id: 'call_01_b', round: 1 },
  ];
  const toolResults = [
    { tool: 'search_uniprot_database', success: true, call_id: 'call_00_a' },
    { tool: 'search_pdb_structures', success: true, call_id: 'call_01_b' },
  ];
  const tracker = [
    {
      executionId: 'exec_1',
      toolName: 'search_uniprot_database',
      parameters: uniprotSearch,
      status: 'completed',
      duration: 1121,
    },
    {
      executionId: 'exec_2',
      toolName: 'search_pdb_structures',
      parameters: { ...pdbSearch },
      status: 'completed',
      duration: 1530,
    },
    {
      executionId: 'exec_3',
      toolName: 'get_uniprot_entry',
      parameters: { uniprotId: 'P0A6L2' },
      status: 'completed',
      duration: 640,
    },
    {
      executionId: 'exec_4',
      toolName: 'analyze_interpro_domains',
      parameters: { uniprot_id: 'P0A6L2', applications: ['Pfam'] },
      status: 'running',
      startTime: now - 275000,
      timestamp: new Date(now - 275000).toISOString(),
    },
  ];
  const executionData = { rounds: 3, startTime: now - 300000 };

  function reconstruct(trackerEntries = tracker) {
    return new Framework().reconstructInteractionDataFromPartialExecution(
      test,
      requestCalls,
      toolResults,
      trackerEntries,
      new Error('Test timeout after 300000ms'),
      executionData
    );
  }

  it('counts each call once and keeps the still-running tool', () => {
    const { response } = reconstruct();

    expect(response.functionCalls.map(call => call.tool_name)).toEqual([
      'search_uniprot_database',
      'search_pdb_structures',
      'get_uniprot_entry',
      'analyze_interpro_domains',
    ]);
    expect(response.functionCalls[3]).toMatchObject({ status: 'running', detectionMethod: 'tracker_execution' });
    expect(response.functionCalls[3].durationMs).toBeGreaterThanOrEqual(275000);
    expect(response.pendingTools).toEqual(['analyze_interpro_domains']);
  });

  it('reports the rounds and how long the turn ran instead of 0', () => {
    const { response } = reconstruct();

    expect(response.executionRounds).toBe(3);
    expect(response.responseTime).toBeNull();
    expect(response.totalExecutionTime).toBeGreaterThanOrEqual(300000);
  });

  it('pairs a finished call whose executed arguments were rewritten', () => {
    const resolved = [{ ...tracker[0], parameters: { ...uniprotSearch, limit: 25 } }, ...tracker.slice(1)];

    expect(reconstruct(resolved).response.functionCalls).toHaveLength(4);
  });

  it('never pairs a running execution with a finished call', () => {
    const rerun = [
      ...tracker,
      { executionId: 'exec_5', toolName: 'search_pdb_structures', parameters: pdbSearch, status: 'running' },
    ];

    const names = reconstruct(rerun).response.functionCalls.map(call => call.tool_name);
    expect(names.filter(name => name === 'search_pdb_structures')).toHaveLength(2);
  });
});

describe('benchmark summary response time', () => {
  const UI = loadMethods('src/renderer/modules/BenchmarkUI.js', ['formatSummaryResponseTime(summary)']);
  const ui = new UI();

  it('says how long a timed-out test ran', () => {
    expect(
      ui.formatSummaryResponseTime({ responseTime: null, analysisErrorType: 'timeout', totalExecutionTime: 300004 })
    ).toBe('timed out after 300004ms');
    expect(ui.formatSummaryResponseTime({ responseTime: 0, analysisErrorType: 'timeout' })).toBe('timed out');
  });

  it('keeps a real response time and does not invent one', () => {
    expect(ui.formatSummaryResponseTime({ responseTime: 14718 })).toBe('14718ms');
    expect(ui.formatSummaryResponseTime({})).toBe('N/A');
  });
});

describe('completed annotation workflow with a timed-out final reply', () => {
  const Framework = loadMethods(FRAMEWORK, [
    'isTestTimeoutError(error)',
    'evaluateCompletedWorkflowOnTimeout(test, error, execution)',
    'reconstructInteractionDataFromPartialExecution(\n    test,\n    functionCalls,\n    toolResults,\n    trackerExecutions,\n    error,\n    executionData = null\n  )',
  ]);
  const test = {
    id: 'annotation_auto_complex_01',
    scoreCompletedWorkflowOnTimeout: true,
    maxScore: 15,
    expectedResult: {
      tool_sequence: ['create_annotation', 'update_annotation', 'list_annotations'],
      requireToolOrder: true,
      verifyResultReferences: true,
      parameters: [{ name: 'regulatory_region_A' }, { identifier: '{create_annotation.featureId}' }, {}],
      resultAssertions: [
        { step: 1, path: 'changeSet.status', equals: 'awaiting_approval' },
        { step: 1, path: 'applied', equals: false },
        { step: 2, path: 'annotations.*.id', includes: '{create_annotation.featureId}' },
      ],
    },
  };
  const requestId = 'annotation-turn';
  const error = new Error('Test timeout after 300000ms');
  const args = [{ name: 'regulatory_region_A' }, { identifier: 'new-feature' }, {}];
  const data = {
    requestId,
    functionCalls: test.expectedResult.tool_sequence.map((tool_name, index) => ({
      tool_name,
      parameters: args[index],
      id: `call-${index}`,
      round: index ? 2 : 1,
    })),
    toolResults: [
      { featureId: 'new-feature' },
      { changeSet: { status: 'awaiting_approval' }, applied: false },
      { annotations: [{ id: 'new-feature' }] },
    ].map((result, index) => ({
      tool: test.expectedResult.tool_sequence[index],
      result,
      success: true,
      call_id: `call-${index}`,
    })),
  };

  function recover(executionData, tracked = [], owner = requestId) {
    const framework = new Framework();
    framework.strictAutomaticEvaluator = new StrictAutomaticEvaluator({
      assessmentMode: 'completion',
      requireExecutionForCompletion: true,
    });
    framework.chatManager = {
      getLastExecutionData: () => executionData,
      toolExecutionTracker: { getTestExecutions: () => tracked },
    };
    return framework.evaluateCompletedWorkflowOnTimeout(test, error, { conversation: { requestId: owner } });
  }

  it('verifies the executed workflow and retains timeout diagnostics', () => {
    const { interactionData, evaluation } = recover(data);
    expect(evaluation).toMatchObject({ success: true, score: 15 });
    expect(interactionData.analysis).toMatchObject({ timeoutOccurred: true, errorType: 'timeout' });
    expect(interactionData.response.rawResponse).toBeNull();
  });

  it('cannot use another turn, unfinished execution, or mismatched result evidence', () => {
    expect(recover(data, [], 'other-turn')).toBeNull();
    expect(recover({ ...data, toolResults: data.toolResults.slice(0, 2) }).evaluation.success).toBe(false);
    expect(recover(data, [{ toolName: 'update_annotation', status: 'running' }]).evaluation.success).toBe(false);
    const wrong = { ...data.toolResults[2], result: { annotations: [{ id: 'different-feature' }] } };
    expect(recover({ ...data, toolResults: [...data.toolResults.slice(0, 2), wrong] }).evaluation.success).toBe(false);
  });
});

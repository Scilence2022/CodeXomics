import { beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const require = createRequire(import.meta.url);
const DynamicToolsSnapshotAdapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter.js');
const StrictAutomaticEvaluator = require('../../src/renderer/modules/benchmark-suites/StrictAutomaticEvaluator.js');
const { buildBenchmarkToolResult, createBenchmarkFixtureState } = require('../../scripts/lib/benchmark-tool-results');

const ROOT = process.cwd();
const SUITE_DIR = path.join(ROOT, 'src/renderer/modules/benchmark-suites');
const MANIFEST_PATH = path.join(ROOT, 'tools_registry/generated/tool-registry-manifest.json');

function loadBenchmarkSuites() {
  const sandbox = {
    window: {
      songBenchmarkDebug: { detectedTools: [] },
      chatManager: {
        toolExecutionTracker: {
          currentTestId: null,
          getSessionExecutions: () => [],
          getTestExecutions: () => [],
        },
        getLastExecutionData: () => null,
      },
      genomeBrowser: { viewManager: { views: new Map() } },
      electronAPI: { checkFileExists: async () => true },
    },
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    Date,
    JSON,
    Math,
    RegExp,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Set,
    Map,
    Promise,
  };
  vm.createContext(sandbox);
  for (const file of [
    'BenchmarkEvaluatorBase.js',
    'AutomaticSimpleSuite.js',
    'AutomaticComplexSuite.js',
  ]) {
    vm.runInContext(fs.readFileSync(path.join(SUITE_DIR, file), 'utf-8'), sandbox, { filename: file });
  }
  return {
    simple: new sandbox.window.AutomaticSimpleSuite(),
    complex: new sandbox.window.AutomaticComplexSuite(),
  };
}

function isDefaultExpectation(value) {
  return (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    Object.prototype.hasOwnProperty.call(value, 'benchmarkDefaultValue')
  );
}

function combineProperties(entries, index = 0, current = {}) {
  if (index >= entries.length) return [current];
  const [key, alternatives] = entries[index];
  return alternatives.flatMap(value => combineProperties(entries, index + 1, { ...current, [key]: value }));
}

function expandExpectedValue(value) {
  if (isDefaultExpectation(value)) return expandExpectedValue(value.benchmarkDefaultValue);
  if (Array.isArray(value)) {
    return value.reduce(
      (arrays, item) => arrays.flatMap(array => expandExpectedValue(item).map(candidate => [...array, candidate])),
      [[]]
    );
  }
  if (!value || typeof value !== 'object') return [value];

  const branches = Array.isArray(value.benchmarkAnyOf) ? value.benchmarkAnyOf : [null];
  // A null default represents an omitted filter, while concrete defaults can satisfy required fields.
  const ownEntries = Object.entries(value).filter(
    ([key, item]) => key !== 'benchmarkAnyOf' && !(isDefaultExpectation(item) && item.benchmarkDefaultValue === null)
  );
  const ownAlternatives = ownEntries.map(([key, item]) => [key, expandExpectedValue(item)]);
  const ownObjects = combineProperties(ownAlternatives);

  return branches.flatMap(branch => {
    const expandedBranches = branch === null ? [{}] : expandExpectedValue(branch);
    return ownObjects.flatMap(own => expandedBranches.map(candidate => ({ ...own, ...candidate })));
  });
}

function isPlaceholder(value) {
  if (typeof value !== 'string') return false;
  return /^<[^>]+>$/.test(value) || /\{[^{}]+\}/.test(value);
}

function firstSchemaAlternative(schema) {
  const alternatives = Array.isArray(schema?.oneOf) ? schema.oneOf : Array.isArray(schema?.anyOf) ? schema.anyOf : [];
  if (alternatives.length === 0) return schema || {};
  const base = { ...schema };
  delete base.oneOf;
  delete base.anyOf;
  return { ...base, ...alternatives[0] };
}

function materializePlaceholder(schema, propertyName) {
  const effectiveSchema = firstSchemaAlternative(schema);
  if (Object.prototype.hasOwnProperty.call(effectiveSchema, 'const')) return effectiveSchema.const;
  if (Array.isArray(effectiveSchema.enum) && effectiveSchema.enum.length > 0) return effectiveSchema.enum[0];
  if (effectiveSchema.default !== undefined) return effectiveSchema.default;

  const types = Array.isArray(effectiveSchema.type)
    ? effectiveSchema.type
    : effectiveSchema.type
      ? [effectiveSchema.type]
      : [];
  if (types.includes('integer') || types.includes('number')) {
    const minimum = Number.isFinite(effectiveSchema.minimum) ? effectiveSchema.minimum : 1;
    return types.includes('integer') ? Math.ceil(minimum) : minimum;
  }
  if (types.includes('boolean')) return true;
  if (types.includes('array')) return [];
  if (types.includes('object')) return {};

  const normalizedName = String(propertyName || '').toLowerCase();
  if (normalizedName.includes('chromosome')) return 'U00096';
  if (normalizedName.includes('data_ref')) return 'dataref://fixture/1';
  if (normalizedName.includes('sequence') || normalizedName === 'dna') return 'ATGC';
  if (normalizedName.includes('path') || normalizedName.includes('file')) return '/tmp/fixture.dat';
  if (normalizedName.includes('database') || normalizedName.includes('dbname')) return 'fixture_db';
  return 'fixture';
}

function materializeExpected(value, schema, propertyName = '') {
  const effectiveSchema = firstSchemaAlternative(schema);
  if (isPlaceholder(value)) return materializePlaceholder(effectiveSchema, propertyName);
  if (Array.isArray(value)) {
    return value.map(item => materializeExpected(item, effectiveSchema.items || {}, propertyName));
  }
  if (!value || typeof value !== 'object') return value;

  const properties = effectiveSchema.properties || {};
  const additionalSchema =
    effectiveSchema.additionalProperties && typeof effectiveSchema.additionalProperties === 'object'
      ? effectiveSchema.additionalProperties
      : {};
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      materializeExpected(item, properties[key] || additionalSchema, key),
    ])
  );
}

function expectedSteps(test) {
  const expected = test.expectedResult || {};
  const sequence = Array.isArray(expected.tool_sequence)
    ? expected.tool_sequence
    : expected.tool_name
      ? [expected.tool_name]
      : [];
  const parameters = Array.isArray(expected.parameters) ? expected.parameters : [expected.parameters || {}];
  return sequence.map((toolNames, index) => ({
    toolNames: Array.isArray(toolNames) ? toolNames : [toolNames],
    parameters: parameters[index] || {},
  }));
}

describe('benchmark contracts against the current tool registry', () => {
  let suites;
  let adapter;

  beforeAll(() => {
    suites = loadBenchmarkSuites();
    const snapshot = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf-8'));
    adapter = new DynamicToolsSnapshotAdapter(snapshot, null);
  });

  it('preserves harness provenance and fails closed on incompatible rescoring inputs', () => {
    const { getReportSuiteVersion, getReportHarnessMode, failEvaluation, verifyPromptHash } = require('../../scripts/lib/automatic-benchmark');
    expect(getReportSuiteVersion([{}])).toBe(1);
    expect(getReportSuiteVersion([{}], 2)).toBe(2);
    expect(() => getReportSuiteVersion([{ suite_version: 2 }, {}])).toThrow('suite versions');
    expect(() => getReportSuiteVersion([{ suite_version: 2 }], 1)).toThrow('suite versions');
    const production = { harness_mode: 'production-parity' };
    const oracle = { harness_mode: 'oracle-assisted' };
    expect(getReportHarnessMode([production])).toBe('production-parity');
    expect(getReportHarnessMode([{}], 'oracle-assisted')).toBe('oracle-assisted');
    expect(getReportHarnessMode([{}])).toBe('unknown');
    expect(() => getReportHarnessMode([production, oracle])).toThrow('harness modes');
    expect(() => getReportHarnessMode([production], 'oracle-assisted')).toThrow('harness modes');
    expect(() => verifyPromptHash({ prompt_sha256: 'old' }, suites.simple.getTests()[0])).toThrow('Prompt hash');
    const evaluation = { success: true, score: 5, maxScore: 5, errors: [] };
    failEvaluation(evaluation, 'Truncated');
    expect(evaluation).toMatchObject({ success: false, score: 4, errors: ['Truncated'] });
  });

  it('loads exactly the 164 simple and 38 complex automatic tests', () => {
    expect(suites.simple.getTests()).toHaveLength(164);
    expect(suites.complex.getTests()).toHaveLength(38);
  });

  it('gives every expected tool alternative a schema-valid parameter contract', () => {
    const invalid = [];
    let stepCount = 0;
    let alternativeCount = 0;

    for (const suite of Object.values(suites)) {
      for (const test of suite.getTests()) {
        const alternatives = test.expectedResult?.completionAlternatives;
        const completionSteps = [alternatives]
          .flat()
          .flatMap(step =>
            Object.entries(step || {}).map(([toolName, parameters]) => ({ toolNames: [toolName], parameters }))
          );
        for (const step of [...expectedSteps(test), ...completionSteps]) {
          stepCount += 1;
          const candidates = expandExpectedValue(step.parameters);
          const coveredCandidates = new Set();
          for (const toolName of step.toolNames) {
            alternativeCount += 1;
            const tool = adapter.toolsByName.get(toolName);
            if (!tool) {
              invalid.push(`${test.id}: unknown tool ${toolName}`);
              continue;
            }

            const schema = adapter.sanitizeNativeSchema(adapter.normalizeToolSchema(tool), true);
            const attempts = candidates.map((candidate, index) => {
              const parameters = materializeExpected(candidate, schema);
              const result = adapter.validateToolCall(toolName, parameters);
              if (result.valid) coveredCandidates.add(index);
              return { parameters, result };
            });
            if (attempts.some(attempt => attempt.result.valid)) continue;

            invalid.push(
              `${test.id}: ${toolName} ${attempts
                .map(attempt => `${JSON.stringify(attempt.parameters)} => ${attempt.result.errors.join(', ')}`)
                .join(' | ')}`
            );
          }
          candidates.forEach((candidate, index) => {
            if (!coveredCandidates.has(index) && step.toolNames.length > 1) {
              invalid.push(`${test.id}: no tool in ${step.toolNames.join(', ')} accepts ${JSON.stringify(candidate)}`);
            }
          });
        }
      }
    }

    expect(invalid, `Audited ${stepCount} expected steps and ${alternativeCount} alternative tool contracts`).toEqual(
      []
    );
  });

  function evaluateRecordedCall(test, toolName, parameters, success = true, assessmentMode = 'completion', result) {
    const evaluator = new StrictAutomaticEvaluator({
      assessmentMode,
      requireExecutionForCompletion: true,
      validateToolCall: (name, args) => adapter.validateToolCall(name, args),
    });
    return evaluator.evaluate(test, {
      llmInteractionData: {
        response: {
          functionCalls: [{ id: 'call-1', tool_name: toolName, parameters }],
          toolExecutions: success === null ? [] : [{ tool_call_id: 'call-1', tool_name: toolName, success, result }],
        },
      },
    });
  }

  it('replays every simple case with registry-valid calls and rejects missing or failed evidence', async () => {
    const failures = [];
    for (const test of suites.simple.getTests()) {
      const [step] = expectedSteps(test);
      const [name] = step.toolNames;
      const tool = adapter.toolsByName.get(name);
      const schema = adapter.sanitizeNativeSchema(adapter.normalizeToolSchema(tool), true);
      const parameters = expandExpectedValue(step.parameters)
        .map(value => materializeExpected(value, schema))
        .find(value => adapter.validateToolCall(name, value).valid);
      const result = await buildBenchmarkToolResult(name, parameters, createBenchmarkFixtureState(test));
      const evaluate = (success, output) => evaluateRecordedCall(test, name, parameters, success, 'completion', output);
      const evaluation = evaluate(result.success !== false, result);
      if (!evaluation.success || evaluation.errors.length) failures.push([test.id, evaluation.errors, result.error]);
      if (test.assertCallOnly) {
        expect(evaluation.details.executionObservedCount, test.id).toBe(0);
      } else {
        expect(evaluate(false, result).success, test.id).toBe(false);
        expect(evaluate(null).success, test.id).toBe(false);
        expect(evaluate(true, { ...result, success: false }).success, test.id).toBe(false);
        if (test.expectedResult.resultAssertions) expect(evaluate(true, {}).success, test.id).toBe(false);
      }
    }
    expect(failures).toEqual([]);
  });

  it('rejects named-view navigation and no-op results for the original Chinese request', () => {
    const test = suites.simple.getTests().find(item => item.instruction === '切换为Plasmid视图');
    expect(
      evaluateRecordedCall(test, 'switch_to_view', { view_name: 'Plasmid View' }, true, 'completion', {
        mode: 'plasmid',
      }).success
    ).toBe(false);
    expect(
      evaluateRecordedCall(test, 'set_display_mode', { mode: 'plasmid' }, true, 'completion', { mode: 'genome' })
        .success
    ).toBe(false);
  });

  it('verifies the new tab order using its exact returned genome name', async () => {
    const test = suites.complex.getTests().find(item => item.id === 'workspace_auto_complex_03');
    const state = createBenchmarkFixtureState(test);
    const run = (tool, args = {}) => buildBenchmarkToolResult(tool, args, state);
    const { windowId, genomeName } = await run('create_genome_tab', test.expectedResult.parameters[0]);
    expect(genomeName).toBe('benchmark-circle.gbk');
    const move = expected_genome => run('reorder_genome_tabs', { windowId, position: 1, expected_genome });
    expect((await move('benchmark-circle')).success).toBe(false);
    expect((await run('list_genome_tabs')).tabs[0].windowId).not.toBe(windowId);
    expect((await move(genomeName)).success).toBe(true);
    expect((await run('list_genome_tabs')).tabs[0].windowId).toBe(windowId);
  });

  it('binds the moved tab and its final position to the create result', async () => {
    const test = suites.complex.getTests().find(item => item.id === 'workspace_auto_complex_02');
    const state = createBenchmarkFixtureState(test);
    const create = test.expectedResult.parameters[0];
    const created = await buildBenchmarkToolResult('create_genome_tab', create, state);
    const move = { windowId: created.windowId, position: 1 };
    const moved = await buildBenchmarkToolResult('reorder_genome_tabs', move, state);
    const scorer = new StrictAutomaticEvaluator({
      assessmentMode: 'completion',
      requireExecutionForCompletion: true,
      validateToolCall: adapter.validateToolCall.bind(adapter),
    });
    const run = (params, first, second) =>
      scorer.evaluate(test, {
        actualResult: {
          nativeFunctionCalls: [
            { call_id: 'create', tool_name: 'create_genome_tab', parameters: create },
            { call_id: 'move', tool_name: 'reorder_genome_tabs', parameters: params },
          ],
        },
        llmInteractionData: {
          response: {
            toolExecutions: [
              { call_id: 'create', tool: 'create_genome_tab', success: true, result: first },
              { call_id: 'move', tool: 'reorder_genome_tabs', success: true, result: second },
            ],
          },
        },
      });
    expect(run(move, created, moved)).toMatchObject({ success: true });
    expect(run({ ...move, windowId: 'original' }, created, moved).success).toBe(false);
    expect(run(move, { ...created, action: 'dialog_opened' }, moved).success).toBe(false);
    expect(run(move, created, { ...moved, tabs: [...moved.tabs].reverse() }).success).toBe(false);
    expect(
      await buildBenchmarkToolResult('reorder_genome_tabs', { windowId: 'missing', position: 1 }, state)
    ).toMatchObject({ success: false });
    expect(state.tabs[1]).toMatchObject({ windowId: 'original', genomeName: 'ECOLI.gbk' });
  });

  it('requires a centered jump to the requested point, including when aliases conflict', () => {
    const test = suites.simple.getTests().find(item => item.id === 'nav_auto_01');
    const accepts = parameters => evaluateRecordedCall(test, 'navigate_to_position', parameters).success;
    expect(accepts({ start: 100000 })).toBe(true);
    expect(accepts({ start: 100000, end: 100000 })).toBe(true);
    expect(accepts({ start: 123 })).toBe(false);
    expect(accepts({ position: 100000, start: 123, end: 456 })).toBe(false);
  });

  it('binds Actions topic and workspace evidence to combined or separate reads', () => {
    const test = suites.simple.getTests().find(item => item.id === 'actions_auto_01');
    const tool = 'list_action_topics';
    const { query, include_workspace } = test.expectedResult.parameters;
    const topics = [{ id: 'overlap_pcr' }];
    const workspace = { open: false };
    const search = [{ query }, { topics }];
    const state = [{ include_workspace }, { workspace }];
    const passes = (...reads) =>
      new StrictAutomaticEvaluator({
        assessmentMode: 'execution',
        validateToolCall: adapter.validateToolCall.bind(adapter),
      }).evaluate(test, {
        actualResult: {
          nativeFunctionCalls: reads.map(([parameters], i) => ({ call_id: String(i), tool_name: tool, parameters })),
        },
        llmInteractionData: {
          response: {
            toolExecutions: reads.map(([, result], i) => ({ call_id: String(i), tool, success: true, result })),
          },
        },
      }).success;
    const combined = [
      { query, include_workspace },
      { topics, workspace },
    ];
    expect(passes(combined)).toBe(true);
    expect(passes(combined, combined)).toBe(false);
    expect(passes(search, state)).toBe(true);
    expect(passes(state, search)).toBe(true);
    expect(passes(search)).toBe(false);
    expect(passes(search, [{ include_workspace }, {}])).toBe(false);
    expect(passes([{ query }, { workspace }], [{ include_workspace }, { topics }])).toBe(false);
    expect(passes(search, search)).toBe(false);
  });

  it.each(['track_auto_18', 'track_auto_19'])(
    'sets up a real WIG transition and restores visibility for %s',
    async id => {
      const test = suites.simple.getTests().find(item => item.id === id);
      const target = test.expectedResult.parameters.visible;
      let visible = target;
      const cleanups = [];
      const chatManager = {
        getTrackStatus: () => ({ visibleTracks: visible ? ['wigTracks'] : [] }),
        toggleTrack: params => {
          expect(params.track_name).toBe('wigTracks');
          visible = params.visible;
          return { success: true, visible };
        },
      };
      await test.setup({ chatManager, deferCleanup: fn => cleanups.push(fn) });
      expect(visible).toBe(!target);
      for (const cleanup of cleanups) await cleanup();
      expect(visible).toBe(target);
    }
  );

  it('allows one pending queue check before submitting edits for review', () => {
    const test = suites.simple.getTests().find(item => item.id === 'edit_auto_07');
    const check = { tool_name: 'get_action_list', parameters: { status: 'pending' } };
    const submit = { tool_name: 'execute_actions', parameters: test.expectedResult.parameters };
    const passes = calls => score(test, calls, 'completion').success;
    const state = { tool_name: 'get_current_state', parameters: {} };
    expect(passes([check, state, submit])).toBe(true);
    expect(passes([check, state, state, submit])).toBe(false);
    expect(passes([check, submit])).toBe(true);
    expect(passes([check])).toBe(false);
    expect(passes([submit, check])).toBe(false);
    expect(passes([check, submit, submit])).toBe(false);
    expect(passes([check, { ...submit, parameters: {} }])).toBe(false);
  });

  it('does not turn an unexpected write into a passing call-only contract', () => {
    const test = suites.simple.getTests().find(item => item.id === 'annot_auto_06');
    const remove = { tool_name: 'delete_annotation', parameters: { identifier: 'fakG' } };
    const extra = { tool_name: 'clear_highlights', parameters: {} };
    expect(score(test, [remove], 'completion').success).toBe(true);
    expect(score(test, [remove, extra], 'completion')).toMatchObject({
      success: false,
      details: { contractSatisfied: false, unexpectedCalls: ['clear_highlights'] },
    });
  });

  it('allows one get_annotation or search_annotations lookup before deleting the target annotation', () => {
    const test = suites.simple.getTests().find(item => item.id === 'annot_auto_06');
    const lookup = { tool_name: 'get_annotation', parameters: { identifier: 'fakG' } };
    const search = { tool_name: 'search_annotations', parameters: { query: 'fakG' } };
    const remove = { tool_name: 'delete_annotation', parameters: { identifier: 'fakG' } };
    const passes = calls => score(test, calls, 'completion').success;
    expect(passes([lookup, remove])).toBe(true);
    expect(passes([lookup])).toBe(false);
    expect(passes([remove, lookup])).toBe(false);
    expect(passes([{ tool_name: 'get_annotation', parameters: { identifier: 'lacZ' } }, remove])).toBe(false);
    expect(passes([lookup, remove, remove])).toBe(false);
    expect(passes([search, remove])).toBe(true);
    expect(passes([search])).toBe(false);
    expect(passes([remove, search])).toBe(false);
    expect(passes([{ tool_name: 'search_annotations', parameters: { query: 'lacZ' } }, remove])).toBe(false);
    expect(passes([search, remove, remove])).toBe(false);
  });

  it('scores split partial set_track_settings calls that partition the expected keys', () => {
    const test = suites.simple.getTests().find(item => item.id === 'settings_auto_07');
    const hideMarkers = {
      tool_name: 'set_track_settings',
      parameters: { track_type: 'sequence', settings: { showStartMarkers: false } },
    };
    const setArrow = {
      tool_name: 'set_track_settings',
      parameters: { track_type: 'sequence', settings: { arrowSize: 12 } },
    };
    const inspect = {
      tool_name: 'get_track_settings',
      parameters: { track_type: 'sequence' },
    };
    const evaluateWithExecution = (calls, executions = calls.map(call => ({ tool_name: call.tool_name, success: true })), mode = 'completion') =>
      new StrictAutomaticEvaluator({
        assessmentMode: mode,
        requireExecutionForCompletion: true,
        validateToolCall: adapter.validateToolCall.bind(adapter),
      }).evaluate(test, {
        actualResult: {
          nativeFunctionCalls: calls.map((call, idx) => ({ ...call, id: `call_${idx}` })),
        },
        llmInteractionData: {
          response: {
            toolExecutions: executions.map((exec, idx) => ({ ...exec, tool_call_id: `call_${idx}` })),
          },
        },
      });
    const passes = (calls, mode = 'completion') => evaluateWithExecution(calls, undefined, mode).success;
    expect(passes([hideMarkers, setArrow])).toBe(true);
    expect(passes([setArrow, hideMarkers])).toBe(true);
    expect(passes([inspect, hideMarkers, setArrow])).toBe(true);
    // Strict execution/contract modes still require a single combined call.
    expect(passes([hideMarkers, setArrow], 'execution')).toBe(false);
    // Reject wrong values, failed executions, overlapping keys, extra keys, or wrong tracks.
    expect(
      passes([
        { ...hideMarkers, parameters: { track_type: 'sequence', settings: { showStartMarkers: true } } },
        setArrow,
      ])
    ).toBe(false);
    expect(
      evaluateWithExecution(
        [hideMarkers, setArrow],
        [
          { tool_name: 'set_track_settings', success: false },
          { tool_name: 'set_track_settings', success: true },
        ]
      ).success
    ).toBe(false);
    expect(
      passes([
        hideMarkers,
        {
          tool_name: 'set_track_settings',
          parameters: { track_type: 'sequence', settings: { showStartMarkers: true, arrowSize: 12 } },
        },
      ])
    ).toBe(false);
    expect(
      passes([
        hideMarkers,
        setArrow,
        {
          tool_name: 'set_track_settings',
          parameters: { track_type: 'sequence', settings: { height: 80 } },
        },
      ])
    ).toBe(false);
    expect(
      passes([hideMarkers, { ...setArrow, parameters: { track_type: 'genes', settings: { arrowSize: 12 } } }])
    ).toBe(false);
  });

  it('requires evidence that the requested visible screenshot was saved', () => {
    const test = suites.simple.getTests().find(item => item.id === 'fileop_auto_01');
    const args = { target: 'visible_tracks', filePath: test.expectedResult.parameters.filePath };
    const result = { mode: 'visible', format: 'png', fileName: 'benchmark_tracks.png' };
    const run = (parameters, output) =>
      evaluateRecordedCall(test, 'capture_snapshot', parameters, true, 'completion', output);
    expect(run(args, result).success).toBe(true);
    expect(run({ ...args, save: false }, result).success).toBe(false);
    expect(run(args, { ...result, fileName: null }).success).toBe(false);
    expect(run(args, { ...result, format: 'jpeg' }).success).toBe(false);
    expect(run(args, { ...result, mode: 'full' }).success).toBe(false);
  });

  it('keeps typed evidence distinct from argument aliases and coercions', () => {
    const test = suites.simple.getTests().find(item => item.id === 'nav_auto_17');
    for (const count of [null, false, '0', 1]) {
      expect(
        evaluateRecordedCall(test, 'clear_highlights', {}, true, 'completion', { cleared: 1, count }).success
      ).toBe(false);
    }
  });

  it('accepts one WIG path through either published argument and checks the effective file list', () => {
    const test = suites.simple.getTests().find(test => test.id === 'load_auto_05');
    const [filePath] = test.expectedResult.parameters.filePaths;
    for (const args of [{ filePath }, { filePaths: filePath }, { filePaths: [filePath] }]) {
      expect(evaluateRecordedCall(test, 'load_wig_tracks', args).success).toBe(true);
    }
    for (const args of [{ filePath, filePaths: ['other.wig'] }, { filePaths: [filePath, 'other.wig'] }]) {
      expect(evaluateRecordedCall(test, 'load_wig_tracks', args).success).toBe(false);
    }
  });

  it('accepts the note or description field for an annotation update draft', () => {
    const test = suites.simple.getTests().find(test => test.id === 'annot_auto_05');
    const { identifier, updates } = test.expectedResult.parameters;
    const operations = [{ op: 'addQualifier', field: 'note', value: updates.note }];
    const result = { applied: false, changeSet: { status: 'awaiting_approval', operations } };
    for (const args of [
      { identifier, updates },
      { identifier, updates: { description: updates.note } },
    ]) {
      expect(evaluateRecordedCall(test, 'update_annotation', args, true, 'completion', result).success).toBe(true);
      expect(evaluateRecordedCall(test, 'update_annotation', args).success).toBe(false);
      expect(evaluateRecordedCall(test, 'update_annotation', args, false).success).toBe(false);
    }
    expect(
      evaluateRecordedCall(test, 'update_annotation', { identifier, updates: { product: updates.note } }).success
    ).toBe(false);
    const alreadyApplied = { ...result, applied: true };
    expect(
      evaluateRecordedCall(test, 'update_annotation', { identifier, updates }, true, 'completion', alreadyApplied)
        .success
    ).toBe(false);
    for (const args of [
      { identifier, annotationProposal: { updates } },
      { identifier, annotationProposal: { operations } },
      { identifier, operations },
    ]) {
      expect(evaluateRecordedCall(test, 'create_annotation_changeset', args, true, 'completion', result).success).toBe(
        true
      );
    }
    const wrongNote = {
      ...result,
      changeSet: { ...result.changeSet, operations: [{ ...operations[0], value: 'Other note' }] },
    };
    expect(
      evaluateRecordedCall(
        test,
        'create_annotation_changeset',
        { identifier, operations },
        true,
        'completion',
        wrongNote
      ).success
    ).toBe(false);

    // Optional evidence synthesizes a provenance-only addEvidenceLink operation.
    const evidenceOp = {
      op: 'addEvidenceLink',
      field: 'codexomics_research_evidence',
      value: ['User-requested curation update for fakG'],
      generatedFromProposalMetadata: true,
    };
    const resultWithEvidence = {
      applied: false,
      changeSet: { status: 'awaiting_approval', operations: [...operations, evidenceOp] },
    };
    expect(
      evaluateRecordedCall(
        test,
        'update_annotation',
        { identifier, updates, evidence: ['User-requested curation update for fakG'] },
        true,
        'completion',
        resultWithEvidence
      ).success
    ).toBe(true);
    expect(
      evaluateRecordedCall(
        test,
        'create_annotation_changeset',
        { identifier, operations: [{ op: 'replaceQualifier', field: 'note', value: updates.note }, evidenceOp] },
        true,
        'completion',
        {
          applied: false,
          changeSet: {
            status: 'awaiting_approval',
            operations: [{ op: 'replaceQualifier', field: 'note', value: updates.note }, evidenceOp],
          },
        }
      ).success
    ).toBe(true);

    // Extra biological edits or provenance-only ChangeSets must still fail.
    const resultWithUnrequestedProduct = {
      applied: false,
      changeSet: {
        status: 'awaiting_approval',
        operations: [...operations, { op: 'addQualifier', field: 'product', value: 'unrequested' }],
      },
    };
    expect(
      evaluateRecordedCall(test, 'update_annotation', { identifier, updates }, true, 'completion', resultWithUnrequestedProduct)
        .success
    ).toBe(false);
    expect(
      evaluateRecordedCall(
        test,
        'update_annotation',
        { identifier, updates },
        true,
        'completion',
        { applied: false, changeSet: { status: 'awaiting_approval', operations: [evidenceOp] } }
      ).success
    ).toBe(false);
    expect(
      evaluateRecordedCall(
        test,
        'create_annotation_changeset',
        { identifier, operations: [{ op: 'removeQualifier', field: 'note', value: updates.note }] },
        true,
        'completion',
        { applied: false, changeSet: { status: 'awaiting_approval', operations: [{ op: 'removeQualifier', field: 'note', value: updates.note }] } }
      ).success
    ).toBe(false);
  });

  it('distinguishes the visible FASTA export from the whole-genome export', () => {
    const test = suites.simple.getTests().find(test => test.id === 'export_auto_07');
    const { filename } = test.expectedResult.parameters;
    const args = { filename, sequence_type: 'current_view' };
    expect(evaluateRecordedCall(test, 'export_fasta_sequence', args).success).toBe(true);
    expect(evaluateRecordedCall(test, 'export_fasta_sequence', args, false).success).toBe(false);
    expect(evaluateRecordedCall(test, 'export_fasta_sequence', { filename }).success).toBe(false);
    expect(evaluateRecordedCall(test, 'export_current_view_fasta', { filename }).success).toBe(true);
    const wholeGenome = suites.simple.getTests().find(test => test.id === 'export_auto_01');
    const genomeFilename = wholeGenome.expectedResult.parameters.filename;
    expect(evaluateRecordedCall(wholeGenome, 'export_fasta_sequence', { filename: genomeFilename }).success).toBe(true);
    expect(
      evaluateRecordedCall(wholeGenome, 'export_fasta_sequence', { ...args, filename: genomeFilename }).success
    ).toBe(false);
  });

  it('advertises only one-based reading frames while preserving zero-based translation calls', () => {
    const tool = adapter.toolsByName.get('translate_dna');
    const native = adapter.toNativeFunctionTool(tool).function.parameters;
    for (const schema of [native, JSON.parse(adapter.formatParameterList(tool))]) {
      expect(schema.properties.reading_frame.enum).toEqual([1, 2, 3]);
      expect(schema.properties).not.toHaveProperty('frame');
    }
    expect(adapter.validateToolCall('translate_dna', { dna: 'ATG', frame: 1 }).valid).toBe(true);
  });

  it('accepts the standard genetic-code ID from the recorded translation call', () => {
    const test = suites.simple.getTests().find(candidate => candidate.id === 'seq_auto_03');
    const { dna } = test.expectedResult.parameters;
    const score = args => evaluateRecordedCall(test, 'translate_dna', { dna, ...args });
    expect(score({ genetic_code: '1', include_stop_codons: true }).success).toBe(true);
    expect(score({ genetic_code: 'standard' }).success).toBe(true);
    expect(score({}).success).toBe(true);
    expect(score({ genetic_code: '2' }).success).toBe(false);
    expect(score({ genetic_code: 1 }).success).toBe(false);
  });

  it('checks the requested UniProt filters and lets the caller choose an unspecified limit', () => {
    const test = suites.simple.getTests().find(candidate => candidate.id === 'db_auto_01');
    const flat = { proteinName: 'beta-galactosidase', organism: 'Escherichia coli', reviewedOnly: true };
    const nested = {
      query_fields: { protein_name: flat.proteinName, organism: flat.organism },
      filters: { reviewed_only: true },
    };
    const score = (testCase, args) => evaluateRecordedCall(testCase, 'advanced_uniprot_search', args);

    for (const args of [flat, nested, { ...flat, max_results: 25 }]) {
      expect(score(test, args).success).toBe(true);
      expect(evaluateRecordedCall(test, 'advanced_uniprot_search', args, true, 'contract').success).toBe(true);
    }
    expect(score(test, { ...flat, reviewedOnly: false }).success).toBe(false);

    const basic = {
      search_query: flat.proteinName,
      search_type: 'protein_name',
      organism: flat.organism,
      reviewed_only: true,
    };
    expect(evaluateRecordedCall(test, 'search_uniprot_database', basic).success).toBe(true);
    expect(evaluateRecordedCall(test, 'search_uniprot_database', { ...basic, reviewed_only: false }).success).toBe(
      false
    );
    expect(evaluateRecordedCall(test, 'search_uniprot_database', { ...basic, search_type: 'gene_name' }).success).toBe(
      false
    );
    expect(evaluateRecordedCall(test, 'search_uniprot_database', basic, true, 'contract').success).toBe(false);

    const limited = {
      ...test,
      expectedResult: { ...test.expectedResult, parameters: { ...test.expectedResult.parameters, limit: 25 } },
    };
    expect(score(limited, { ...flat, max_results: 25 }).success).toBe(true);
    expect(score(limited, { ...flat, max_results: 10 }).success).toBe(false);
    expect(score(limited, flat).success).toBe(false);
  });

  it('compares the effective arguments without rewriting the submitted schema', () => {
    const evaluator = new StrictAutomaticEvaluator({ assessmentMode: 'contract' });
    expect(
      evaluator.compareParameters({ identifier: 'lacZ' }, { gene_name: 'lacZ' }, 'get_coding_sequence').match
    ).toBe(true);
    expect(
      evaluator.compareParameters(
        { gene_name: 'lacZ', identifier: 'araA' },
        { gene_name: 'lacZ' },
        'get_coding_sequence'
      ).match
    ).toBe(false);
    expect(
      evaluator.compareParameters(
        { query: 'lacZ', searchType: 'gene_name' },
        { search_query: 'lacZ', search_type: 'gene_name' },
        'search_uniprot_database'
      ).match
    ).toBe(true);
    expect(evaluator.compareParameters({ frame: 1 }, { reading_frame: 1 }, 'translate_dna').match).toBe(false);
    expect(evaluator.compareParameters({ frame: 0 }, { reading_frame: 1 }, 'translate_dna').match).toBe(true);
    expect(
      evaluator.compareParameters({ frame: 1, reading_frame: 1 }, { reading_frame: 1 }, 'translate_dna').match
    ).toBe(false);
    expect(
      evaluator.compareParameters(
        { includeStatistics: true, include_statistics: false },
        { include_statistics: false },
        'codon_usage_analysis'
      ).match
    ).toBe(true);
  });

  it('feeds downstream calls result fields from the current tool contracts', async () => {
    const cds = await buildBenchmarkToolResult('get_coding_sequence', { identifier: 'demo' });
    expect(cds.codingSequence).toHaveLength(cds.length);
    const translation = await buildBenchmarkToolResult('translate_dna', { dna: cds.codingSequence, frame: 0 });
    expect(translation.protein).toHaveLength(Math.floor(cds.length / 3));
    const workflow = suites.complex.getTests().find(candidate => candidate.id === 'analysis_auto_complex_03');
    expect(workflow.expectedResult.parameters[2].sequence).toBe('{translate_dna.protein}');

    const structure = await buildBenchmarkToolResult('fetch_alphafold_structure', { uniprotId: 'P04637' });
    expect(adapter.validateToolCall('open_protein_viewer', { data_ref: structure._dataRef }).valid).toBe(true);
    const search = await buildBenchmarkToolResult('search_uniprot_database', {
      query: 'dapA',
      searchType: 'gene_name',
      organism: 'Escherichia coli',
    });
    expect(search.results[0].uniprotId).toBe('P0A6L2');
    const entry = await buildBenchmarkToolResult('get_uniprot_entry', {
      uniprotId: search.results[0].uniprotId,
      includeSequence: false,
    });
    expect(entry.entry_info.uniprot_id).toBe('P0A6L2');
    expect(entry).not.toHaveProperty('protein_sequence');
  });

  it('scores the primer sequence resolved at execution and requires evidence from the matching calls', () => {
    const test = suites.complex.getTests().find(candidate => candidate.id === 'primer_auto_complex_01');
    const scorer = new StrictAutomaticEvaluator({
      assessmentMode: 'completion',
      requireExecutionForCompletion: true,
      validateToolCall: adapter.validateToolCall.bind(adapter),
    });
    const sequence = 'ACGTACGTTGCAACGTACGT';
    const calls = [
      { call_id: 'design', tool_name: 'design_primers', parameters: { geneName: 'lacZ' } },
      {
        call_id: 'properties',
        tool_name: 'calculate_primer_properties',
        parameters: { sequence: '{design_primers.forward.sequence}' },
      },
      { call_id: 'binding', tool_name: 'find_primer_binding_sites', parameters: { sequence, maxMismatches: 2 } },
    ];
    const executions = [
      { call_id: 'design', tool: 'design_primers', success: true, result: { forward: { sequence } } },
      { call_id: 'properties', tool: 'calculate_primer_properties', success: true, resolvedParameters: { sequence } },
      { call_id: 'binding', tool: 'find_primer_binding_sites', success: true },
    ];
    const evaluate = toolExecutions =>
      scorer.evaluate(test, {
        actualResult: { nativeFunctionCalls: calls },
        llmInteractionData: { response: { toolExecutions } },
      });
    expect(evaluate(executions)).toMatchObject({ success: true, score: 15 });
    expect(evaluate([executions[0], executions[1], { ...executions[2], tool: 'get_current_state' }]).success).toBe(
      false
    );
    expect(evaluate([{ ...executions[0], call_id: 'another-turn' }, ...executions.slice(1)]).success).toBe(false);
    expect(
      evaluate([{ ...executions[0], result: { error: 'No valid primer pair' } }, ...executions.slice(1)]).success
    ).toBe(false);
  });

  it('credits an exact region proved by a prior ID-matched gene lookup, not by coordinates alone', () => {
    const test = suites.complex.getTests().find(candidate => candidate.id === 'primer_auto_complex_01');
    const scorer = new StrictAutomaticEvaluator({
      assessmentMode: 'completion',
      requireExecutionForCompletion: true,
      validateToolCall: adapter.validateToolCall.bind(adapter),
    });
    const sequence = 'ACGTACGTTGCAACGTACGT';
    // Synthetic coordinate and sequence receipts; do not use a live provider or
    // a primer-design implementation to test the scorer.
    const region = { chromosome: 'fixture-chr', start: 101, end: 250 };
    const lookup = {
      tool: 'find_gene_by_name',
      call_id: 'lookup',
      success: true,
      result: {
        success: true,
        found: true,
        genes_found: 1,
        chromosome: region.chromosome,
        genes: [{ name: 'lacZ', ...region }],
      },
    };
    const calls = [
      { call_id: 'lookup', tool_name: 'find_gene_by_name', parameters: { name: 'lacZ', include_annotations: true } },
      { call_id: 'design', tool_name: 'design_primers', parameters: { ...region } },
      { call_id: 'properties', tool_name: 'calculate_primer_properties', parameters: { sequence } },
      { call_id: 'gc', tool_name: 'compute_gc', parameters: { sequence } },
      { call_id: 'binding', tool_name: 'find_primer_binding_sites', parameters: { sequence, maxMismatches: 2 } },
    ];
    const executions = [
      lookup,
      { call_id: 'design', tool: 'design_primers', success: true, result: { forward: { sequence } } },
      { call_id: 'properties', tool: 'calculate_primer_properties', success: true },
      { call_id: 'gc', tool: 'compute_gc', success: true },
      { call_id: 'binding', tool: 'find_primer_binding_sites', success: true },
    ];
    const evaluate = (observed = calls, receipts = executions, request = {}) =>
      scorer.evaluate(test, {
        actualResult: { nativeFunctionCalls: observed },
        llmInteractionData: { request, response: { toolExecutions: receipts } },
      });
    // The full runtime results and the compact persisted receipts must agree.
    expect(evaluate()).toMatchObject({ success: true, score: 15, errors: [] });
    const persisted = executions.map(receipt => ({
      call_id: receipt.call_id,
      tool: receipt.tool,
      success: receipt.success,
      resultEvidence: scorer.getResultEvidence(test, receipt),
    }));
    expect(persisted[0].resultEvidence).toEqual({ verifiedGeneLookup: { name: 'lacZ', ...region } });
    expect(evaluate(calls, persisted)).toMatchObject({ success: true, score: 15, errors: [] });

    const withCall = (index, changes) =>
      calls.map((call, i) =>
        i === index
          ? {
              ...call,
              parameters: { ...call.parameters, ...changes },
            }
          : call
      );
    const withLookup = changes => [{ ...lookup, ...changes }, ...executions.slice(1)];
    const withGene = changes =>
      withLookup({ result: { ...lookup.result, genes: [{ name: 'lacZ', ...region, ...changes }] } });
    // No inferred equivalence from mere presence of coordinates.
    expect(evaluate(calls.slice(1), executions.slice(1)).success).toBe(false);
    expect(evaluate(calls, withLookup({ success: false })).success).toBe(false);
    expect(evaluate(calls, withLookup({ call_id: 'other-turn' })).success).toBe(false);
    expect(evaluate(calls, withLookup({ call_id: undefined })).success).toBe(false);
    expect(evaluate(calls, [lookup, { ...executions[1], call_id: undefined }, ...executions.slice(2)]).success).toBe(false);
    expect(evaluate(calls, [lookup, { ...lookup }, ...executions.slice(1)]).success).toBe(false);
    expect(evaluate(calls, withLookup({ tool: undefined })).success).toBe(false);
    expect(evaluate(calls, withLookup({ result: { ...lookup.result, found: false } })).success).toBe(false);
    expect(
      evaluate(calls, withLookup({ result: undefined, resultPreview: '{"found":true...[TRUNCATED]' })).success
    ).toBe(false);
    expect(evaluate(calls, withGene({ name: 'lacZ-other' })).success).toBe(false);
    expect(evaluate(calls, withLookup({ result: { ...lookup.result, genes_found: 2 } })).success).toBe(false);
    expect(evaluate(withCall(0, { name: 'other' })).success).toBe(false);
    expect(evaluate([calls[1], calls[0], ...calls.slice(2)]).success).toBe(false);
    for (const changes of [
      { start: 102 },
      { end: 251 },
      { chromosome: 'other-chr' },
      { geneName: 'other' },
      { targetSequence: 'ACGTACGT' },
    ]) {
      expect(evaluate(withCall(1, changes)).success).toBe(false);
    }
    const conflicting = {
      ...lookup,
      call_id: 'conflict',
      result: { ...lookup.result, genes: [{ name: 'lacZ', ...region, end: 251 }] },
    };
    expect(
      evaluate(
        [calls[0], { ...calls[0], call_id: 'conflict' }, ...calls.slice(1)],
        [lookup, conflicting, ...executions.slice(1)]
      ).success
    ).toBe(false);
    expect(evaluate(withCall(1, { windowId: 'other-window' })).success).toBe(false);
    expect(evaluate(calls, executions, { dynamicToolsAnalysis: { multiGenomeMode: true } }).success).toBe(false);

    // Keep the forward-result check, even when the source was accepted via a
    // verified alternative. A genuine wrong downstream value still fails.
    const wrong = evaluate(withCall(2, { sequence: 'ACGTACGA' }));
    expect(wrong.success).toBe(false);
    expect(wrong.errors).toHaveLength(1);
    expect(wrong.errors[0]).toContain('Argument mismatch for expected call 2');
    expect(wrong.errors[0]).toContain('differs from verified result reference');
    expect(evaluate(withCall(4, { maxMismatches: 3 })).success).toBe(false);
    const missingSource = evaluate(withCall(1, { start: 102 }));
    expect(missingSource.errors.filter(error => error.includes('Unresolved result reference'))).toHaveLength(2);
    expect(evaluate(withCall(1, { geneName: 'lacZ', targetSequence: 'ACGTACGT' })).success).toBe(false);
    // No relaxation for the exact contract tier.
    const contract = new StrictAutomaticEvaluator({
      assessmentMode: 'contract',
      validateToolCall: adapter.validateToolCall.bind(adapter),
    });
    expect(
      contract.evaluate(test, {
        actualResult: { nativeFunctionCalls: calls },
        llmInteractionData: { response: { toolExecutions: executions } },
      }).success
    ).toBe(false);
  });

  it('publishes the review status and qualifier operation vocabulary to the model', () => {
    const properties = name =>
      adapter.sanitizeNativeSchema(adapter.normalizeToolSchema(adapter.toolsByName.get(name)), true).properties;
    const statuses = properties('list_annotation_changesets').statuses.items.enum;
    expect(statuses).toContain('awaiting_approval');
    expect(statuses).not.toContain('awaiting_review');
    const operation = properties('create_annotation_changeset').operations.items;
    expect(operation.properties.op.enum).toContain('addQualifier');
    expect(operation.properties.op.enum).not.toContain('update');
    expect(operation.properties.field.type).toBe('string');
  });

  function score(test, calls, mode = 'contract') {
    return new StrictAutomaticEvaluator({
      assessmentMode: mode,
      validateToolCall: adapter.validateToolCall.bind(adapter),
    }).evaluate(test, { actualResult: { nativeFunctionCalls: calls } });
  }

  it('permits only one optional directory check around a call-only download', () => {
    const test = suites.simple.getTests().find(item => item.id === 'util_auto_01');
    const read = { tool_name: 'get_working_directory', parameters: {} };
    const download = {
      tool_name: 'download_internet_file',
      parameters: { ...test.expectedResult.parameters, filename: 'README_change_notice.txt' },
    };
    const run = (...calls) => score(test, calls, 'completion');
    expect(run(read, download)).toMatchObject({ success: true, score: 5 });
    expect(run(read).success).toBe(false);
    expect(run(read, read, download).success).toBe(false);
    expect(run(download, read).success).toBe(true);
    expect(run(read, download, read).success).toBe(false);
    expect(run(read, download, download).success).toBe(false);
    expect(run(read, { ...download, parameters: { url: 'https://example.org' } }).success).toBe(false);
  });

  it('allows a single database verification after quick creation', () => {
    const test = suites.simple.getTests().find(item => item.id === 'blast_auto_03');
    const create = { tool_name: test.expectedResult.tool_name, parameters: { createNucleotide: true, createProtein: true } };
    const list = {
      tool_name: 'blast_list_databases',
      parameters: { includeOnline: false, includeLocal: true, includeCustom: true },
    };
    const passes = calls => score(test, calls, 'completion').success;
    expect(passes([create, list])).toBe(true);
    expect(passes([list, create])).toBe(false);
    expect(passes([create, list, list])).toBe(false);
    expect(passes([create, { tool_name: 'blast_export_results', parameters: {} }])).toBe(false);
  });

  it('keeps a closed Actions workspace unchanged during lookup', () => {
    const test = suites.simple.getTests().find(item => item.id === 'actions_auto_01');
    const read = {
      tool_name: 'list_action_topics',
      parameters: test.expectedResult.parameters,
      resultEvidence: { 'topics.0.id': 'overlap_pcr', 'workspace.open': false },
    };
    const open = { tool_name: 'open_action_topic', parameters: { id: 'overlap_pcr', pane: 'overview' } };
    expect(score(test, [read], 'completion').success).toBe(true);
    expect(score(test, [read, open, read], 'completion').success).toBe(false);
  });

  it('allows an explicit bookmark immediately before restore but keeps the navigation boundary', async () => {
    const test = suites.complex.getTests().find(item => item.id === 'nav_auto_complex_02');
    const state = createBenchmarkFixtureState(test);
    const calls = [];
    for (const [index, tool] of test.expectedResult.tool_sequence.entries()) {
      const parameters =
        tool === 'remove_highlight' ? { id: state.highlights[0].id } : test.expectedResult.parameters[index];
      const result = await buildBenchmarkToolResult(tool, parameters, state);
      calls.push({ tool_name: tool, parameters, call_id: String(index), result });
    }
    const run = order =>
      new StrictAutomaticEvaluator({
        assessmentMode: 'completion',
        requireExecutionForCompletion: true,
        validateToolCall: adapter.validateToolCall.bind(adapter),
      }).evaluate(test, {
        actualResult: { nativeFunctionCalls: order },
        llmInteractionData: {
          response: {
            toolExecutions: order.map(({ call_id, tool_name, result }) => ({
              call_id,
              tool: tool_name,
              success: result.success,
              result,
            })),
          },
        },
      });
    const [away, restore, bookmark] = calls.splice(6);
    expect(run([...calls, away, bookmark, restore])).toMatchObject({ success: true, score: 20 });
    expect(run([...calls, bookmark, away, restore]).success).toBe(false);
    expect(
      run([...calls, away, bookmark, { ...restore, result: { success: true, viewState: { id: 'wrong' } } }]).success
    ).toBe(false);
  });

  it.each([
    ['util_auto_01', 'download_internet_file'],
    ['blast_auto_04', 'blast_search'],
    ['edit_auto_07', 'execute_actions'],
  ])('rejects missing arguments and redundant submissions for %s', (id, tool_name) => {
    const test = suites.simple.getTests().find(item => item.id === id);
    expect(test.assertCallOnly).toBe(true);
    const args = test.expectedResult.parameters;
    const parameters = Array.isArray(args) ? { ...args[0], blastType: 'blastn' } : args;
    const call = { tool_name, parameters };
    expect(score(test, [call], 'completion').success).toBe(true);
    expect(score(test, [{ tool_name, parameters: {} }], 'completion').success).toBe(false);
    expect(score(test, [call, call], 'completion').success).toBe(false);
  });

  it('accepts the dedicated online tool and the equivalent singleton search argument', () => {
    const online = suites.simple.getTests().find(test => test.id === 'blast_auto_04');
    const { sequence } = online.expectedResult.parameters[0];
    const args = { sequence, blastType: 'blastn', database: 'nt', maxTargets: 5 };
    expect(score(online, [{ tool_name: 'blast_search_online', parameters: args }]).success).toBe(true);
    expect(score(online, [{ tool_name: 'blast_search_online', parameters: { ...args, maxTargets: 50 } }]).success).toBe(
      false
    );

    const interpro = suites.simple.getTests().find(test => test.id === 'db_auto_02');
    expect(interpro.instruction).toContain('beta-galactosidase domains');
    const terms = ['beta-galactosidase'];
    const match = parameters => score(interpro, [{ tool_name: 'search_interpro_entry', parameters }]).success;
    expect(match({ search_terms: terms })).toBe(true);
    expect(match({ search_term: 'glycoside hydrolase' })).toBe(false);
    expect(match({ search_terms: terms, search_term: 'other' })).toBe(false);
  });

  it('accepts the scoped quick database path and enforces its flags and workflow order', () => {
    const test = suites.complex.getTests().find(candidate => candidate.id === 'blast_auto_complex_01');
    const listing = { tool_name: 'blast_list_databases', parameters: {} };
    const search = { tool_name: 'blast_search_local', parameters: test.expectedResult.parameters[2] };
    const build = {
      tool_name: 'blast_create_quick_db_for_current_genome',
      parameters: { genomeName: 'ecoli_nucl', createNucleotide: true, createProtein: false },
    };
    expect(score(test, [build, listing, search]).success).toBe(true);
    expect(
      score(test, [{ ...build, parameters: { ...build.parameters, createProtein: true } }, listing, search]).success
    ).toBe(false);
    expect(score(test, [listing, build, search], 'completion').success).toBe(false);
  });

  it('checks actual view outcomes independently of the selector used', async () => {
    const test = suites.complex.getTests().find(candidate => candidate.id === 'ui_auto_complex_02');
    const selectors = [
      { tool_name: 'open_new_view', parameters: { title: 'Benchmark lifecycle view' } },
      { tool_name: 'switch_to_view', parameters: { view_id: 'original' } },
      { tool_name: 'close_view', parameters: { view_index: 1 } },
    ];
    const play = async (state, callsToPlay = selectors) => {
      const calls = [];
      for (const call of callsToPlay) {
        const result = await buildBenchmarkToolResult(call.tool_name, call.parameters, state);
        const viewEffect = StrictAutomaticEvaluator.getViewEffect({ ...call, success: result.success, result });
        calls.push({ ...call, viewEffect });
      }
      return calls;
    };
    const success = await play(createBenchmarkFixtureState());
    expect(score(test, success).success).toBe(true);
    expect(score(test, selectors, 'completion').success).toBe(false);
    // Closing the active original view instead of the newly created lifecycle view must fail.
    const wrongClose = [
      selectors[0],
      selectors[1],
      { tool_name: 'close_view', parameters: {} },
    ];
    expect(score(test, await play(createBenchmarkFixtureState(), wrongClose), 'completion').success).toBe(false);
    // Switching to the newly opened view instead of switching back to the original must fail.
    const wrongSwitch = [
      selectors[0],
      { tool_name: 'switch_to_view', parameters: { view_index: 1 } },
      { tool_name: 'close_view', parameters: { view_index: 1 } },
    ];
    expect(score(test, await play(createBenchmarkFixtureState(), wrongSwitch), 'completion').success).toBe(false);
    const otherView = createBenchmarkFixtureState();
    otherView.views.push('unrelated');
    expect(score(test, await play(otherView), 'completion').success).toBe(false);
  });

  it('verifies standalone English and Chinese view-switch cases and per-view display isolation', async () => {
    for (const id of ['view_auto_04', 'view_auto_06']) {
      const test = suites.simple.getTests().find(candidate => candidate.id === id);
      const state = createBenchmarkFixtureState(test);
      const result = await buildBenchmarkToolResult('switch_to_view', { view_index: 1 }, state);
      expect(evaluateRecordedCall(test, 'switch_to_view', { view_index: 1 }, true, 'completion', result).success).toBe(true);
      const wrong = await buildBenchmarkToolResult('switch_to_view', { view_index: 0 }, createBenchmarkFixtureState(test));
      expect(evaluateRecordedCall(test, 'switch_to_view', { view_index: 0 }, true, 'completion', wrong).success).toBe(false);
    }
    const iso = suites.complex.getTests().find(candidate => candidate.id === 'workspace_auto_complex_04');
    const state = createBenchmarkFixtureState(iso);
    const open = await buildBenchmarkToolResult('open_new_view', { title: 'Plasmid map view' }, state);
    const mode = await buildBenchmarkToolResult('set_display_mode', { mode: 'plasmid' }, state);
    const back = await buildBenchmarkToolResult('switch_to_view', { view_index: 0 }, state);
    const current = await buildBenchmarkToolResult('get_current_state', {}, state);
    expect(open.title).toBe('Plasmid map view');
    expect(mode.mode).toBe('plasmid');
    expect(back.view_id).toBe('original');
    expect(current.displayMode).toBe('genome');
  });

  it('does not treat repeated zoom or a search that changes the view as read-only verification', () => {
    const zoom = suites.simple.getTests().find(candidate => candidate.id === 'nav_auto_05');
    const zoomCall = { tool_name: 'zoom_in', parameters: {} };
    expect(score(zoom, [zoomCall, zoomCall], 'completion').success).toBe(false);
    const find = suites.simple.getTests().find(candidate => candidate.id === 'search_auto_01');
    const findCall = { tool_name: 'find_gene_by_name', parameters: { name: 'lacZ' } };
    expect(
      score(find, [findCall, { ...findCall, parameters: { name: 'lacZ', navigate_to_gene: true } }], 'completion')
        .success
    ).toBe(false);
  });

  it('uses effective molecular-weight inputs and only permutes declared independent steps', () => {
    const scorer = new StrictAutomaticEvaluator({ assessmentMode: 'contract' });
    const expected = { sequence: 'MGAALR', type: 'protein' };
    expect(scorer.compareParameters({ protein: 'MGAALR' }, expected, 'calculate_molecular_weight').match).toBe(true);
    expect(
      scorer.compareParameters({ sequence: 'GAT', protein: 'MGAALR' }, expected, 'calculate_molecular_weight').match
    ).toBe(false);
    const step = name => ({ tool_name: name, parameters: {} });
    const tools = ['fetch_record', 'analyze_record', 'list_status'];
    expect(
      scorer.matchToolSequence([step('fetch_record'), step('list_status'), step('analyze_record')], tools, [
        'list_status',
      ]).exact
    ).toBe(true);
    expect(
      scorer.matchToolSequence([step('analyze_record'), step('list_status'), step('fetch_record')], tools, [
        'list_status',
      ]).exact
    ).toBe(false);
  });

  it('keeps summary and detailed codon usage distinct in offline benchmark results', async () => {
    const args = { sequence: 'GCTNNNGCC' };
    const summary = await buildBenchmarkToolResult('codon_usage_analysis', { ...args, includeStatistics: false });
    expect(summary.totalCodons).toBe(2);
    expect(summary).not.toHaveProperty('codonUsage');
    const detailed = await buildBenchmarkToolResult('codon_usage_analysis', args);
    expect(detailed.codonCounts).toEqual({ GCT: 1, GCC: 1 });
    expect(await buildBenchmarkToolResult('codon_usage_analysis', { geneName: 'demo' })).toMatchObject({
      success: false,
    });
  });

  it.each([
    ['search_auto_02', 'search_annotations', { query: 'DNA Polymerase', limit: 50 }, { query: 'RNA Polymerase' }],
    ['search_auto_03', 'get_annotation', { identifier: 'b0344' }, { identifier: 'b0343' }],
  ])('accepts a successful alternative for %s and checks the lookup arguments', (id, toolName, args, wrongArgs) => {
    const test = suites.simple.getTests().find(candidate => candidate.id === id);
    expect(evaluateRecordedCall(test, toolName, args)).toMatchObject({
      success: true,
      score: 5,
      details: { executionRequired: true },
    });
    expect(evaluateRecordedCall(test, toolName, wrongArgs).success).toBe(false);
    expect(evaluateRecordedCall(test, toolName, args, false).success).toBe(false);
    expect(evaluateRecordedCall(test, toolName, args, null).success).toBe(false);
    expect(evaluateRecordedCall(test, toolName, args, true, 'contract').success).toBe(false);
    expect(evaluateRecordedCall(test, test.expectedResult.tool_name, test.expectedResult.parameters).success).toBe(
      true
    );
  });

  it('accepts generic GenBank export only with the requested format and destination', () => {
    const test = suites.simple.getTests().find(candidate => candidate.id === 'export_auto_02');
    const { filename } = test.expectedResult.parameters;
    const evaluateExport = (parameters, success = true) =>
      evaluateRecordedCall(test, 'export_data', parameters, success);

    for (const format of ['genbank', 'gb', 'gbk']) {
      expect(evaluateExport({ filename, format, auto_save: true })).toMatchObject({ success: true, score: 5 });
    }
    expect(evaluateExport({ filename }).success).toBe(true);
    expect(evaluateExport({ filename, format: 'fasta' }).success).toBe(false);
    expect(evaluateExport({ filename, format: 'GENBANK' }).details.schemasExact).toBe(false);
    expect(evaluateExport({ filename: '/tmp/wrong.gbk', format: 'genbank' }).success).toBe(false);
    expect(evaluateExport({ filename, format: 'genbank' }, false).success).toBe(false);
    expect(evaluateRecordedCall(test, 'export_genbank_format', { filename }).success).toBe(true);
  });
});

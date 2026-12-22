#!/usr/bin/env node
'use strict';
/* eslint-disable no-new-func */

/**
 * Re-score stored benchmark records under the task-completion contract.
 *
 * The strict contract requires the exact oracle tool sequence and canonically
 * equivalent arguments. Task-completion mode instead asks: did the observed
 * plan cover every expected capability with schema-valid calls? It accepts
 * equivalent tools, alternative-but-equivalent parameter keys, different step
 * orders, and extra read-only calls. This is an audit tier for deciding
 * whether a failure is a genuine task failure or oracle strictness.
 */

const fs = require('fs');
const path = require('path');
const {
  failEvaluation,
  getReportHarnessMode,
  verifyPromptHash,
  loadAutomaticTests,
  isRetiredAutomaticTest,
} = require('./lib/automatic-benchmark');
const DynamicToolsSnapshotAdapter = require('../src/renderer/modules/DynamicToolsSnapshotAdapter.js');
const StrictAutomaticEvaluator = require('../src/renderer/modules/benchmark-suites/StrictAutomaticEvaluator.js');

const REPO_ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(REPO_ROOT, 'tools_registry', 'generated', 'tool-registry-manifest.json');

function parseArgs(argv) {
  const options = { input: null, output: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--input') options.input = path.resolve(argv[++index]);
    else if (arg === '--output') options.output = path.resolve(argv[++index]);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!options.input || !options.output) throw new Error('--input and --output are required');
  if (options.input === options.output) throw new Error('Refusing to overwrite the source report');
  return options;
}

function summarize(records) {
  const passed = records.filter(record => record.evaluation.success).length;
  return {
    tests: records.length,
    passed,
    failed: records.length - passed,
    accuracy: records.length ? passed / records.length : 0,
  };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const input = JSON.parse(fs.readFileSync(options.input, 'utf8'));
  if (!Array.isArray(input.records)) throw new Error('Input file has no records array');
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const adapter = new DynamicToolsSnapshotAdapter(manifest, { agentSystemEnabled: false });
  const evaluator = new StrictAutomaticEvaluator({
    assessmentMode: 'completion',
    validateToolCall: (name, parameters, validateOptions) =>
      adapter.validateToolCall(name, parameters, validateOptions),
  });
  // Simple and complex suites share test ids (nav_auto_01, primer_auto_01,
  // restrict_auto_01, ...), so the lookup key must include the suite id.
  const tests = new Map(loadAutomaticTests().map(test => [`${test.suiteId}:${test.id}`, test]));

  const harnessMode = getReportHarnessMode(input.records, input.summary?.harness_mode);
  const retired = input.records.filter(record => isRetiredAutomaticTest(record.suite_id, record.test_id));
  const records = input.records
    .filter(record => !isRetiredAutomaticTest(record.suite_id, record.test_id))
    .map(record => {
      const test = tests.get(`${record.suite_id}:${record.test_id}`);
      if (!test) throw new Error(`Unknown test ${record.suite_id}:${record.test_id}`);
      verifyPromptHash(record, test);
      const calls = Array.isArray(record.calls) ? record.calls : [];
      const evaluation = evaluator.evaluate(test, {
        actualResult: { nativeFunctionCalls: calls },
        llmInteractionData: {
          request: { dynamicToolsAnalysis: { selectedToolNames: record.selected_tools || [] } },
          response: { functionCalls: calls, toolExecutions: [] },
        },
      });
      if (record.api_error || record.truncated_turns > 0) {
        failEvaluation(evaluation, record.api_error || 'Model output was truncated');
      }
      if (harnessMode === 'production-parity' && !test.assertCallOnly && record.final_response_received === false) {
        failEvaluation(evaluation, 'The model did not finish with a final response');
      }
      return { ...record, harness_mode: harnessMode, evaluation };
    });

  const summary = {
    schema_version: '1.0',
    scorer: StrictAutomaticEvaluator.scoringMode,
    harness_mode: harnessMode,
    assessment_tier: 'task-completion-audit',
    authoritative_benchmark:
      'The official CodeXomics Benchmark runs the real application loop with ' +
      'completion scoring that requires execution evidence. This file is an offline audit: it re-scores ' +
      'previously recorded native calls with task-completion tolerances ' +
      '(equivalent tools, read-only extras, placeholders) and must not be ' +
      'reported as benchmark accuracy.',
    source: options.input,
    retired_tests: retired.map(record => `${record.suite_id}/${record.test_id}`),
    source_overall: input.summary?.overall || null,
    overall: summarize(records),
    automatic_simple: summarize(records.filter(record => record.suite_id === 'automatic_simple')),
    automatic_complex: summarize(records.filter(record => record.suite_id === 'automatic_complex')),
  };
  const report = { summary, records };
  fs.writeFileSync(options.output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));
}

if (require.main === module) main();

module.exports = { loadAutomaticTests };

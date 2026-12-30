#!/usr/bin/env node
'use strict';
/* eslint-disable no-new-func */

const fs = require('fs');
const path = require('path');
const { failEvaluation, loadAutomaticTests, BENCHMARK_SCOPE } = require('./lib/automatic-benchmark');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const ChatManager = require('../src/renderer/modules/ChatManager.js');
const DynamicToolsSnapshotAdapter = require('../src/renderer/modules/DynamicToolsSnapshotAdapter.js');
const StrictAutomaticEvaluator = require('../src/renderer/modules/benchmark-suites/StrictAutomaticEvaluator.js');
const { buildBenchmarkToolResult, createBenchmarkFixtureState } = require('./lib/benchmark-tool-results.js');

const REPO_ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(REPO_ROOT, 'tools_registry', 'generated', 'tool-registry-manifest.json');
const DEFAULT_OUTPUT_ROOT = path.join(REPO_ROOT, 'finetuning', 'qwen3.5-4b', 'metrics');
const OLLAMA_CHAT_URL = 'http://127.0.0.1:11434/api/chat';
const CANDIDATE_LIMIT = 24;
const digest = value => createHash('sha256').update(value).digest('hex');
// The shipped loop bounds a turn by `llm.functionCallRounds` (default 10) and
// has no idea how many steps a request needs. Oracle-derived budgets and
// "you have N steps left" nudges are grading assistance the app cannot give.
const PRODUCTION_MAX_ROUNDS = require('../src/renderer/modules/chat/AgentExecutionSettings.js').defaults().functionCallRounds;
const PRODUCTION_TOOL_GUIDANCE =
  'These steps are done. Calling one of them again with the same parameters will be rejected. ' +
  'If the request has remaining steps, emit the next tool call(s); otherwise reply with the final answer.';

function parseArgs(argv) {
  const options = {
    model: 'qwen3.5:4b',
    output: null,
    concurrency: 1,
    limit: Infinity,
    suite: 'all',
    tag: '',
    // Run the harness the way the app runs: fixed round budget, no oracle
    // step-count nudge, production result guidance.
    productionParity: false,
    thinking: true,
    inventory: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--model') options.model = argv[++index];
    else if (arg === '--output') options.output = path.resolve(argv[++index]);
    else if (arg === '--concurrency') options.concurrency = Number(argv[++index]);
    else if (arg === '--limit') options.limit = Number(argv[++index]);
    else if (arg === '--suite') options.suite = argv[++index];
    else if (arg === '--tag') options.tag = argv[++index];
    else if (arg === '--production-parity') options.productionParity = true;
    else if (arg === '--no-think') options.thinking = false;
    else if (arg === '--inventory') options.inventory = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!['all', 'simple', 'complex'].includes(options.suite)) throw new Error('Invalid --suite value');
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1) throw new Error('Invalid concurrency');
  if (!options.output) {
    const safeModel = options.model.replace(/[^a-zA-Z0-9._-]+/g, '_');
    // Simple and complex runs share the same model+tag, so the suite must be
    // part of the default filename or one run silently overwrites the other.
    const suiteSuffix = options.suite === 'all' ? '' : `-${options.suite}`;
    const suffix = options.tag ? `-${options.tag}` : '';
    options.output = path.join(DEFAULT_OUTPUT_ROOT, `${safeModel}${suiteSuffix}${suffix}.json`);
  }
  return options;
}

function normalizeArguments(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string' || !value.trim()) return {};
  try {
    return JSON.parse(value);
  } catch (_error) {
    return { __invalid_json_arguments: value };
  }
}

async function ollamaChat(model, messages, tools, runOptions) {
  const response = await fetch(OLLAMA_CHAT_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(180_000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      messages,
      tools,
      stream: false,
      think: runOptions.thinking,
      keep_alive: '30m',
      options: {
        temperature: 0,
        seed: 42,
        num_ctx: 32768,
        num_predict: 8192,
      },
    }),
  });
  if (!response.ok) throw new Error(`Ollama ${response.status}: ${await response.text()}`);
  return response.json();
}

function buildSummary(model, records, startedAt, completedAt, runOptions = {}) {
  const summarize = (subset, key = 'evaluation') => {
    const passed = subset.filter(record => record[key].success).length;
    const totalDuration = subset.reduce((sum, record) => sum + record.duration_ms, 0);
    return {
      tests: subset.length,
      passed,
      failed: subset.length - passed,
      accuracy: subset.length ? passed / subset.length : 0,
      average_score_ratio: subset.length
        ? subset.reduce((sum, record) => sum + record[key].score / record[key].maxScore, 0) / subset.length
        : 0,
      average_duration_ms: subset.length ? totalDuration / subset.length : 0,
      prompt_tokens: subset.reduce((sum, record) => sum + record.prompt_eval_count, 0),
      generated_tokens: subset.reduce((sum, record) => sum + record.eval_count, 0),
    };
  };
  return {
    schema_version: '1.0',
    scorer: StrictAutomaticEvaluator.scoringMode,
    app_commit: runOptions.appCommit,
    registry_sha256: runOptions.registryDigest,
    assessment_tier: 'native-function-contract',
    model,
    started_at: startedAt,
    completed_at: completedAt,
    tool_result_mode: 'domain-shaped-contract',
    // Oracle-assisted runs give the model information the shipped app cannot:
    // the expected step count and a round budget derived from it. Numbers from
    // the two modes are not comparable and must not be merged.
    suite_version: 3,
    harness_mode: runOptions.productionParity ? 'production-parity' : 'oracle-assisted',
    harness_assistance: runOptions.productionParity
      ? {
          expected_step_count_disclosed: false,
          oracle_round_budget: false,
          oracle_early_stop: false,
          max_rounds: PRODUCTION_MAX_ROUNDS,
        }
      : {
          expected_step_count_disclosed: true,
          oracle_round_budget: true,
          oracle_early_stop: true,
          max_rounds: 'expected_steps + 4',
        },
    deterministic_options: {
      temperature: 0,
      seed: 42,
      stream: false,
      candidate_limit: CANDIDATE_LIMIT,
      thinking: runOptions.thinking ? 'enabled' : 'disabled',
      num_predict: 8192,
    },
    benchmark_scope: BENCHMARK_SCOPE,
    overall: summarize(records),
    task_completion_contract: summarize(records, 'completion_evaluation'),
    final_responses: records.filter(record => record.final_response_received).length,
    automatic_simple: summarize(records.filter(record => record.suite_id === 'automatic_simple')),
    automatic_complex: summarize(records.filter(record => record.suite_id === 'automatic_complex')),
  };
}

function selectFixtureTools(test, adapter) {
  const selected = adapter.selectRelevantTools(test.instruction, {}, CANDIDATE_LIMIT);
  const tools = selected
    .map(tool => adapter.toNativeFunctionTool(tool))
    .filter(Boolean)
    .map(tool => ({ type: tool.type, function: { ...tool.function, strict: undefined } }));
  return { selected, tools };
}

async function evaluateTest(test, model, adapter, evaluators, runOptions = {}) {
  const { contract, completion } = evaluators;
  const { selected, tools } = selectFixtureTools(test, adapter);
  const state = createBenchmarkFixtureState(test);
  const messages = [
    {
      role: 'system',
      content:
        'Use only the supplied CodeXomics tools. Call tools instead of describing calls. Ground all arguments in the user request, this fixture context, or prior tool results. ' +
        (state.workspace && (test.complexity === 'simple' || state.allowViewTools)
          ? state.tabs.length > 1
            ? `Two temporary genome tabs (${state.tabs.map(t => `${t.windowId}: ${t.genomeName}`).join(', ')}) are open in scope. `
            : `A circular BENCHCIRCLE record is loaded in ${state.displayMode} display mode. `
          : 'Deterministic fixture context: genome ECOLI.gbk is loaded; active chromosome is U00096; current view is U00096:100000-101000; annotations and UI state are available through tools. ') +
        'Do not invent values that are absent from all three sources. ' +
        'The request may contain several steps. Track every requested step and keep calling tools until all of them are done; ' +
        'do not stop, repeat completed steps, or switch to a different action after partial progress. ' +
        'Choose the tool that performs the requested action (an analysis or editing tool), not a read-only inspection tool. ' +
        'Supply every parameter the request implies even when the tool defines a default; relying on a default that changes the outcome is wrong. ' +
        'Before ending the turn, review the original request and complete every remaining step, including verification steps ("check again", "confirm") and final steps ("delete", "list again"). ' +
        'When a request asks to check or confirm after a modification, the verification must be its own tool call after the modification. ' +
        'A status check performed before changes does not verify the changes made after it. ' +
        'A successful modification is not the verification itself; if the request asks to confirm the result, perform the confirmation call too. ' +
        'Example: for "load the file, then search it", call the load tool, wait for its result, then call the search tool, and only then give the final answer - never stop after the first result.',
    },
    { role: 'user', content: test.instruction },
  ];
  const expectedTools = contract.getExpectedTools(test);
  const expectedCount = expectedTools.length;
  const calls = [];
  let promptEvalCount = 0;
  let evalCount = 0;
  let truncatedTurns = 0;
  const started = Date.now();
  let apiError = null;
  let termination = 'round_budget';

  const productionParity = runOptions.productionParity === true;

  try {
    // The oracle budget (expectedCount + 4) is not something the app can know.
    const maxTurns = productionParity ? PRODUCTION_MAX_ROUNDS : Math.max(1, expectedCount + 4);
    for (let turn = 0; turn < maxTurns; turn += 1) {
      const response = await ollamaChat(model, messages, tools, runOptions);
      promptEvalCount += Number(response.prompt_eval_count || 0);
      evalCount += Number(response.eval_count || 0);
      if (response.done_reason === 'length') truncatedTurns += 1;
      const assistant = response.message || { role: 'assistant', content: '' };
      messages.push(assistant);
      const responseCalls = assistant.tool_calls || [];
      const usedBeforeTurn = new Set();
      const coverageBeforeTurn = expectedTools.filter(tool => {
        const matchIndex = calls.findIndex(
          (call, index) => !usedBeforeTurn.has(index) && contract.toolMatches(call.tool_name, tool)
        );
        if (matchIndex === -1) return false;
        usedBeforeTurn.add(matchIndex);
        return true;
      }).length;
      if (responseCalls.length === 0) {
        const usedCallIndexes = new Set();
        const coveredExpected = expectedTools.filter(tool => {
          const matchIndex = calls.findIndex(
            (call, index) => !usedCallIndexes.has(index) && contract.toolMatches(call.tool_name, tool)
          );
          if (matchIndex === -1) return false;
          usedCallIndexes.add(matchIndex);
          return true;
        }).length;
        if (!productionParity && coveredExpected < expectedCount && turn < maxTurns - 1) {
          // Oracle nudge: it hands the model the expected step count, which the
          // shipped loop never has. Excluded under --production-parity.
          messages.push({
            role: 'user',
            content:
              `You have completed ${coveredExpected} of ${expectedCount} requested steps; ${expectedCount - coveredExpected} are still missing. ` +
              'The missing steps are the final steps of the request (verification, confirmation, cleanup, search, or query). ' +
              'Emit the next tool call NOW for the next missing step; do not reply with text only. ' +
              'Give the final answer only after every requested step is done.',
          });
          continue;
        }
        termination = assistant.content?.trim() ? 'final_response' : 'empty_response';
        break;
      }

      for (const toolCall of responseCalls) {
        const toolName = toolCall.function?.name;
        const parameters = normalizeArguments(toolCall.function?.arguments);
        const validation = adapter.validateToolCall(toolName, parameters);
        const result = validation.valid
          ? await buildBenchmarkToolResult(toolName, parameters, state)
          : { success: false, error: validation.errors.join(', ') };
        const viewEffect = StrictAutomaticEvaluator.getViewEffect({
          tool_name: toolName,
          success: result.success,
          result,
        });
        const resultEvidence = contract.getResultEvidence(test, {
          tool_name: toolName,
          result,
          success: result.success,
        });
        calls.push({
          tool_name: toolName,
          parameters,
          schema_valid: validation.valid,
          ...(viewEffect && { viewEffect }),
          ...(resultEvidence && { resultEvidence }),
        });
        messages.push({
          role: 'tool',
          tool_name: toolName,
          content:
            JSON.stringify(result) +
            '\n' +
            (productionParity
              ? PRODUCTION_TOOL_GUIDANCE
              : 'If the request has remaining steps, emit the next tool call(s); otherwise reply with the final answer. ' +
                'If the request asked to confirm or verify a change, that verification step is still pending.'),
        });
      }
      const usedCallIndexes = new Set();
      const coveredExpected = expectedTools.filter(tool => {
        const matchIndex = calls.findIndex(
          (call, index) => !usedCallIndexes.has(index) && contract.toolMatches(call.tool_name, tool)
        );
        if (matchIndex === -1) return false;
        usedCallIndexes.add(matchIndex);
        return true;
      }).length;
      if (
        !productionParity &&
        coveredExpected < expectedCount &&
        coveredExpected <= coverageBeforeTurn &&
        turn < maxTurns - 1
      ) {
        messages.push({
          role: 'user',
          content:
            `You have completed ${coveredExpected} of ${expectedCount} requested steps; ${expectedCount - coveredExpected} are still missing. ` +
            'The missing steps are the final steps of the request (verification, confirmation, cleanup, search, or query). ' +
            'Emit the next tool call NOW for the next missing step; do not reply with text only. ' +
            'Give the final answer only after every requested step is done.',
        });
      }
      if (!productionParity && coveredExpected >= expectedCount) {
        termination = 'oracle_early_stop';
        break;
      }
    }
  } catch (error) {
    apiError = error.message;
    termination = 'provider_error';
  }

  const testResult = {
    actualResult: { nativeFunctionCalls: calls },
    llmInteractionData: {
      request: { dynamicToolsAnalysis: { selectedToolNames: selected.map(tool => tool.name) } },
      response: { functionCalls: calls, toolExecutions: [] },
    },
  };
  const evaluation = contract.evaluate(test, testResult);
  const completionEvaluation = completion.evaluate(test, testResult);
  if (productionParity && !test.assertCallOnly && termination !== 'final_response') {
    failEvaluation(completionEvaluation, 'The model did not finish with a final response');
  }
  if (apiError || truncatedTurns > 0) {
    for (const result of [evaluation, completionEvaluation]) {
      failEvaluation(result, apiError || 'Model output was truncated');
    }
  }
  return {
    test_id: test.id,
    prompt_sha256: digest(test.instruction),
    tool_schema_sha256: digest(JSON.stringify(tools)),
    suite_id: test.suiteId,
    category: test.category,
    type: test.type,
    duration_ms: Date.now() - started,
    prompt_eval_count: promptEvalCount,
    eval_count: evalCount,
    selected_tools: selected.map(tool => tool.name),
    calls,
    api_error: apiError,
    truncated_turns: truncatedTurns,
    suite_version: 3,
    harness_mode: productionParity ? 'production-parity' : 'oracle-assisted',
    evaluation,
    completion_evaluation: completionEvaluation,
    final_response_received: termination === 'final_response',
    termination,
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const manifestText = fs.readFileSync(MANIFEST_PATH, 'utf8');
  options.registryDigest = digest(manifestText);
  options.appCommit = execFileSync('git', ['-C', REPO_ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const adapter = new DynamicToolsSnapshotAdapter(JSON.parse(manifestText), {
    agentSystemEnabled: false,
    getRequestedGelOperation: ChatManager.prototype.getRequestedGelOperation,
  });
  const evaluators = Object.fromEntries(
    ['contract', 'completion'].map(assessmentMode => [
      assessmentMode,
      new StrictAutomaticEvaluator({
        assessmentMode,
        validateToolCall: (name, parameters) => adapter.validateToolCall(name, parameters),
      }),
    ])
  );
  let tests = loadAutomaticTests();
  if (options.suite !== 'all') {
    const suiteId = options.suite === 'simple' ? 'automatic_simple' : 'automatic_complex';
    tests = tests.filter(test => test.suiteId === suiteId);
  }
  tests = tests.slice(0, options.limit);
  if (options.inventory) {
    fs.mkdirSync(path.dirname(options.output), { recursive: true });
    const inventory = tests.map(test => {
      const { selected, tools } = selectFixtureTools(test, adapter);
      return {
        test_id: test.id,
        suite_id: test.suiteId,
        prompt_sha256: digest(test.instruction),
        selected_tools: selected.map(tool => tool.name),
        tool_schema_sha256: digest(JSON.stringify(tools)),
        expected_tools: evaluators.contract.getExpectedTools(test),
      };
    });
    fs.writeFileSync(options.output, JSON.stringify(inventory, null, 2) + '\n');
    return;
  }
  const startedAt = new Date().toISOString();
  const records = new Array(tests.length);
  let cursor = 0;
  let completed = 0;

  fs.mkdirSync(path.dirname(options.output), { recursive: true });
  const worker = async () => {
    while (cursor < tests.length) {
      const index = cursor;
      cursor += 1;
      records[index] = await evaluateTest(tests[index], options.model, adapter, evaluators, options);
      completed += 1;
      const record = records[index];
      console.log(
        `[${completed}/${tests.length}] ${record.test_id}: ${record.evaluation.success ? 'PASS' : 'FAIL'} ` +
          `${record.duration_ms}ms calls=${record.calls.map(call => call.tool_name).join(',') || 'none'}`
      );
      const partial = records.filter(Boolean);
      fs.writeFileSync(
        `${options.output}.partial`,
        JSON.stringify(
          {
            summary: buildSummary(options.model, partial, startedAt, new Date().toISOString(), options),
            records: partial,
          },
          null,
          2
        )
      );
    }
  };
  await Promise.all(Array.from({ length: options.concurrency }, () => worker()));
  const report = {
    summary: buildSummary(options.model, records, startedAt, new Date().toISOString(), options),
    records,
  };
  fs.writeFileSync(options.output, JSON.stringify(report, null, 2) + '\n');
  if (fs.existsSync(`${options.output}.partial`)) fs.unlinkSync(`${options.output}.partial`);
  console.log(JSON.stringify(report.summary, null, 2));
}

main().catch(error => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});

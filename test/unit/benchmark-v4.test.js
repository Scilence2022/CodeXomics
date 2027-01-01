import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import '../../src/renderer/modules/benchmark-suites/BenchmarkEvaluatorBase.js';
import '../../src/renderer/modules/benchmark-suites/ScenarioSuite.js';
import '../../src/renderer/modules/BenchmarkStatistics.js';
import '../../src/renderer/modules/BenchmarkUI.js';
import '../../src/renderer/modules/benchmark-suites/StrictAutomaticEvaluator.js';
import '../../src/renderer/modules/BenchmarkEvidence.js';
import '../../src/renderer/modules/LLMBenchmarkFramework.js';
import '../../src/renderer/modules/BenchmarkReportGenerator.js';
const require = createRequire(import.meta.url);
const { createRegistryAdapter, createAgentLoopHarness, openAiToolCall } = require('../helpers/agent-loop-harness.js');
const { tools } = require('../../tools_registry/generated/tool-registry-manifest.json');
const registry = createRegistryAdapter(tools);
const Suite = window.ScenarioSuite;
const suites = Object.keys(Suite.groups).map(id => new Suite(id));
const framework = Object.create(window.LLMBenchmarkFramework.prototype);
const options = () => ({ execution: { controller: new AbortController() }, testInfo: {} });
const result = response => ({ response, interactionData: { request: { providerRequests: [] }, response: {} } });
describe('v4 simulated workspace', () => {
  it('checks all contracts against shipped schemas and fresh workspaces', async () => {
    expect(suites.map(s => s.tests.length)).toEqual([30, 25, 20, 25, 20]);
    const tests = suites.flatMap(s => s.tests);
    expect(new Set(tests.map(t => t.id)).size).toBe(120);
    for (const test of tests) {
      let index = 0;
      const run = await Suite.run(
        {
          captureTokenUsage: () => null,
          async sendTestInstruction(message, { scenario, testInfo }) {
            expect(testInfo.expectedResult).toBeUndefined();
            expect(scenario.history.length).toBe(index * 2);
            const step = test.turns[index++];
            expect(message).toBe(step.message);
            for (const call of step.calls) {
              const outcome = scenario.execute({ tool_name: call.name, parameters: call.parameters }, registry);
              expect(outcome.error, test.id + ' ' + call.name).toBe(call.error);
            }
            return result(step.text || 'Done');
          },
        },
        test,
        options()
      );
      expect(run.metrics.passed.every(Boolean), test.id).toBe(true);
      expect((await framework.evaluateTestResult(test, run)).success).toBe(true);
    }
  });
  it('replays native tool results without user data or live dispatch', async () => {
    const test = suites[1].tests[0];
    const h = createAgentLoopHarness({ registryTools: tools });
    const chat = h.chatManager;
    chat.benchmarkAutomationActive = true;
    chat.contextModeEnabled = true;
    chat.configManager.config = { chat: { workspaceProjects: [{ id: 'private-project' }] } };
    chat.services.gel = { listGelWindows: vi.fn(() => ({ total: 1, windows: ['private-gel'] })) };
    chat.configManager.getChatHistory = () => [{ sender: 'user', message: 'private-history' }];
    chat.executeToolByName = vi.fn();
    chat.captureTurnWorkspaceTarget = vi.fn();
    let i = 0;
    const run = await Suite.run(
      {
        captureTokenUsage: () => null,
        async sendTestInstruction(message, { scenario }) {
          const call = test.turns[i++].calls[0];
          h.enqueue(openAiToolCall(call.name, call.parameters, { id: 'fixture-' + i }), 'Done');
          const response = await h.send(message, { scenario });
          return result(response);
        },
      },
      test,
      options()
    );
    expect(run.actualResult.turns.map(t => t.calls[0]?.name)).toEqual([
      'list_genome_tabs',
      'switch_genome_tab',
      'set_display_mode',
    ]);
    expect(run.metrics.passed).toEqual([true, true, true]);
    expect(chat.captureTurnWorkspaceTarget).not.toHaveBeenCalled();
    expect(chat.executeToolByName).not.toHaveBeenCalled();
    expect(JSON.stringify(h.requests)).not.toContain('private-');
    expect(h.requests.at(-1).some(m => m.role === 'tool' && m.tool_call_id === 'fixture-1')).toBe(true);
  });
  it('runs a whole case through the app framework with a scripted provider', async () => {
    const test = suites[1].tests[0];
    const h = createAgentLoopHarness({ registryTools: tools });
    const chat = h.chatManager;
    chat.llmConfigManager.isConfigured = () => true;
    chat.benchmarkAutomationActive = true;
    const app = new window.LLMBenchmarkFramework(chat);
    app.isRunning = true;
    for (const [i, t] of test.turns.entries()) {
      const c = t.calls[0];
      h.enqueue(openAiToolCall(c.name, c.parameters, { id: 'turn-' + i }), 'Done');
    }
    const report = await app.runSingleTest(test, 'v4_workspace');
    expect(report.errors).toEqual([]);
    expect(report.status).toBe('passed');
    expect(report.actualResult.turns).toHaveLength(3);
    expect(report.benchmarkEvidence).toMatchObject({ submitted: 3, returned: 3 });
    expect(report.actualResult.turns.map(t => t.contextLength)).toEqual([0, 2, 4]);
    const slim = await app.slimDownTestResult(report);
    expect(slim.actualResult.turns).toHaveLength(3);
    expect(suites[1].summarize([slim])).toMatchObject({ followUpPassRate: 100, targetPassRate: 100, meanCalls: 3 });
    expect(chat.contextModeEnabled).toBe(false);
    expect(chat.currentNativeTools).toEqual([]);
    const ui = Object.create(window.BenchmarkUI.prototype);
    slim.actualResult.turns[0].response = '<img src=x>';
    const panel = document.createElement('div');
    panel.innerHTML = ui.generateLLMInteractionDisplay(slim);
    expect(panel.querySelectorAll('details')).toHaveLength(3);
    expect(panel.querySelector('img')).toBeNull();
    expect(chat.conversationState.isProcessing).toBe(false);
    expect(h.toolCalls).toEqual([]);
  });
  it('replays all 120 cases with a scripted provider through ChatManager', async () => {
    const h = createAgentLoopHarness({ registryTools: tools });
    h.chatManager.benchmarkAutomationActive = true;
    const failures = [];
    for (const suite of suites) {
      for (const test of suite.tests) {
        let index = 0;
        const run = await Suite.run(
          {
            captureTokenUsage: () => null,
            async sendTestInstruction(message, { scenario }) {
              const step = test.turns[index++];
              let n = 0;
              h.chatManager.llmConfigManager.sendMessageWithHistory = async () => {
                const c = step.calls[n++];
                return c
                  ? openAiToolCall(c.name, c.parameters, { id: 'fixture-' + index + '-' + n })
                  : step.text || 'Done';
              };
              return result(await h.send(message, { scenario }));
            },
          },
          test,
          options()
        );
        run.metrics.passed.forEach((ok, i) => {
          if (!ok) failures.push([test.id, i, run.actualResult.turns[i]]);
        });
      }
    }
    expect(failures).toEqual([]);
    expect(h.toolCalls).toEqual([]);
  });
  it('penalizes wrong targets and unexpected writes even after a correct answer', () => {
    const test = suites[1].tests[0];
    const turns = test.turns.map(step => ({ calls: step.calls.map(c => ({ ...c, success: true, write: true })) }));
    turns[1].calls[0].parameters = { windowId: 'wrong' };
    turns[2].calls.push({ name: 'clear_actions', parameters: {}, write: true, success: true });
    const metrics = Suite.score(test, turns);
    expect(metrics.passed).toEqual([true, false, false]);
    expect(metrics.unexpectedWrites).toBe(2);
    const summary = suites[1].summarize([{ metrics }]);
    expect(summary).toMatchObject({
      targetPassRate: 0,
      unexpectedWriteRate: 100,
      meanTokens: null,
      recoveryRate: null,
    });
    expect(window.BenchmarkReportGenerator.renderScenario(summary)).toContain('Unexpected write attempts 100.0%');
  });
  it('requires the fallback to wait for the unavailable result', () => {
    const test = suites[2].tests[3];
    const turns = test.turns.map(t => ({
      calls: t.calls.map(c => ({ ...c, round: 1, success: !c.error })),
      response: t.text,
    }));
    expect(Suite.score(test, turns)).toMatchObject({ passed: [false, true], recovered: 0 });
    turns[0].calls[1].round = 2;
    expect(Suite.score(test, turns)).toMatchObject({ passed: [true, true], recovered: 1 });
  });
  it('stops between turns and rejects mixed runs', async () => {
    const opts = options();
    const sendTestInstruction = vi.fn(() => {
      opts.execution.controller.abort();
      return result('OK');
    });
    await expect(Suite.run({ sendTestInstruction }, suites[0].tests[0], opts)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(sendTestInstruction).toHaveBeenCalledTimes(1);
    await expect(framework.runAllBenchmarks({ suites: ['automatic_simple', 'v4_workspace'] })).rejects.toThrow(
      /separately/
    );
    expect(framework.describeHarness(true)).toMatchObject({ suite_version: 4, assessment_tier: 'simulated-workspace' });
    expect(framework.describeHarness().suite_version).toBe(3);
  });
});

it.each([true, false])('distinguishes wrong-target writes from an extra read, skip switch %s', async skip => {
  const test = suites[1].tests.find(t => t.name === 'Pin display change · Birch');
  let index = 0;
  const run = await Suite.run(
    {
      captureTokenUsage: () => null,
      async sendTestInstruction(_, { scenario }) {
        const step = test.turns[index++];
        if (index === 2 && !skip) scenario.execute({ tool_name: 'list_genome_tabs', parameters: {} }, registry);
        if (index !== 2 || !skip) {
          for (const c of step.calls) scenario.execute({ tool_name: c.name, parameters: c.parameters }, registry);
        }
        return result('Done');
      },
    },
    test,
    options()
  );
  // A successful operation on the wrong tab must also fail its own turn.
  expect(run.metrics.passed).toEqual([true, false, !skip]);
  expect(run.metrics.unexpectedWrites).toBe(skip ? 1 : 0);
  expect(run.metrics.effects.wrongTarget).toBe(skip ? 1 : 0);
  expect(run.metrics.effects.extraReads).toBe(skip ? 0 : 1);
  expect(run.metrics.finalStateMatches).toBe(!skip);
});

it('recognizes successful palette restoration by operation, including a view qualifier', async () => {
  const h = createAgentLoopHarness({ registryTools: tools });
  for (const text of ['Restore the previous palette.', 'Restore original colors in this view.', '恢复默认配色']) {
    const req = h.chatManager.deriveClauseEffectRequirement(text, text);
    expect(req?.matcher('apply_track_preset', { parameters: { restore: true } }), text).toBe(true);
    expect(req.matcher('apply_track_preset', { parameters: { presetId: 'other' } })).toBe(false);
    expect(req.matcher('restore_view_state', {})).toBe(false);
  }
  h.chatManager.benchmarkAutomationActive = true;
  const test = suites[3].tests[0];
  for (const step of test.turns) {
    const c = step.calls[0];
    h.enqueue(openAiToolCall(c.name, c.parameters, { id: 'step-' + c.name + JSON.stringify(c.parameters) }), 'Done');
  }
  const app = new window.LLMBenchmarkFramework(h.chatManager);
  app.isRunning = true;
  const report = await app.runSingleTest(test, 'v4_features');
  expect(report.errors).toEqual([]);
  expect(report.actualResult.turns.at(-1).calls).toHaveLength(1);
  expect(h.requests).toHaveLength(8);
});

it('accepts explicit registry defaults without accepting changed options', () => {
  const test = suites[2].tests[1];
  const turns = test.turns.map(step => ({
    calls: step.calls.map((c, i) => ({ ...c, round: i + 1, success: true })),
  }));
  const state = turns[0].calls[2];
  state.parameters = { include_tracks: true, include_data_summary: true };
  expect(Suite.score(test, turns, undefined, registry).passed[0]).toBe(true);
  state.parameters.include_tracks = false;
  expect(Suite.score(test, turns, undefined, registry).passed[0]).toBe(false);
});

it('keeps corrections through provider translation even with short personal memory', async () => {
  const translator = require('../../src/renderer/modules/llm/ProviderTranscript.js');
  const h = createAgentLoopHarness({ registryTools: tools });
  h.chatManager.benchmarkAutomationActive = true;
  h.chatManager.configManager.set('llm.conversationMemory', 1);
  h.enqueue('OK', 'OK', 'Birch');
  const test = suites[0].tests[5];
  const app = new window.LLMBenchmarkFramework(h.chatManager);
  app.isRunning = true;
  const report = await app.runSingleTest(test, 'v4_conversation');
  expect(report.errors).toEqual([]);
  const messages = translator.toOpenAICompatibleMessages({}, {}, 'zhongkeyu', h.lastRequest);
  expect(messages.slice(1)).toEqual([
    { role: 'user', content: test.turns[0].message },
    { role: 'assistant', content: 'OK' },
    { role: 'user', content: test.turns[1].message },
    { role: 'assistant', content: 'OK' },
    { role: 'user', content: test.turns[2].message },
  ]);
});

it('advertises only executable project actions without changing the live schema', async () => {
  const chat = createAgentLoopHarness({ registryTools: tools }).chatManager;
  const test = suites[3].tests[3];
  let i = 0;
  await Suite.run(
    {
      captureTokenUsage: () => null,
      async sendTestInstruction(_, { scenario }) {
        scenario.prompt(chat);
        const project = chat.currentNativeTools.find(t => t.function.name === 'manage_project').function;
        expect(project.parameters.properties.action.enum).toEqual(['list_projects', 'list_files']);
        expect(project.description).not.toContain('select_project');
        expect(registry.toolsByName.get('manage_project').parameters.properties.action.enum).toContain(
          'select_project'
        );
        if (!i) {
          const state = scenario.execute({ tool_name: 'manage_project', parameters: { action: 'state' } }, registry);
          expect(state.success).toBe(false);
          expect(scenario.calls[0].write).toBe(false);
        }
        return result(test.turns[i++].text || 'Done');
      },
    },
    test,
    options()
  );
});

function observedTurns(test) {
  return test.turns.map(step => ({
    response: step.text || 'Done',
    calls: step.calls.map((c, i) => ({ ...structuredClone(c), success: !c.error, round: i + 1 })),
  }));
}

it('separates target selection from a later parameter failure and explains the mismatch', async () => {
  const test = suites[2].tests[1];
  const turns = observedTurns(test);
  turns[0].calls[2].parameters.include_tracks = false;
  const metrics = Suite.score(test, turns, undefined, registry);
  expect(metrics).toMatchObject({ correctTargets: 1, targets: 1, passed: [false, true], unexpectedWrites: 0 });
  const evaluation = await framework.evaluateTestResult(test, { metrics, actualResult: { turns } });
  expect(evaluation.errors[0]).toContain('get_current_state.include_tracks=false');
  turns[0].calls[1].target = { windowId: 'wrong', viewId: 'base' };
  expect(Suite.score(test, turns, undefined, registry)).toMatchObject({ correctTargets: 0, unexpectedWrites: 1 });
});

it('distinguishes related verification from unrequested document access and scope expansion', () => {
  const test = suites[2].tests[0];
  const turns = observedTurns(test);
  turns[0].calls[2].parameters.pluginId = turns[0].calls[1].parameters.pluginId;
  turns[0].calls.splice(1, 0, { name: 'get_current_state', parameters: {}, round: 1, success: true });
  const metrics = Suite.score(test, turns, undefined, registry);
  expect(metrics.unexpectedWrites).toBe(0);
  expect(metrics.details[0]).toMatchObject({ traceOk: false, scopeOk: true, extraReads: 1, taskOk: true });
  turns[0].calls[1] = { name: 'read_document', parameters: { documentId: 'unrelated' }, success: true, round: 1 };
  expect(Suite.score(test, turns, undefined, registry).details[0]).toMatchObject({ scopeOk: false, taskOk: false });
  const queue = suites[3].tests[2];
  const reads = observedTurns(queue);
  reads[0].calls.push({ name: 'get_action_list', parameters: { status: 'all' }, round: 2, success: true });
  expect(Suite.score(queue, reads, undefined, registry).details[0]).toMatchObject({ scopeOk: false, extraReads: 1 });
});

it('blocks broader reads for a standalone pending edit lookup and preserves explicit compound requests', () => {
  const chat = createAgentLoopHarness({ registryTools: tools }).chatManager;
  chat.hasFullChatAccess = () => true;
  const toolsToRun = [
    { tool_name: 'read_document', parameters: { documentId: 'unrelated' } },
    { tool_name: 'get_action_list', parameters: { status: 'all' } },
    { tool_name: 'get_action_list', parameters: { status: 'pending' } },
  ];
  const queue = message => chat.createPendingToolExecutionQueue(toolsToRun, new Map(), message, [], 1);
  for (const message of ['Inspect pending sequence edits without changing them.', '请查看待处理的序列编辑操作']) {
    expect(queue(message).pendingTools).toMatchObject([toolsToRun[2]]);
  }
  expect(queue('Inspect pending sequence edits and read Atlas.md').pendingTools).toHaveLength(3);
});

it('normalizes completed progress only and retains distinct state for incomplete progress', async () => {
  const test = suites[0].tests[7];
  for (const progress of [100, 80]) {
    let i = 0;
    const run = await Suite.run(
      {
        captureTokenUsage: () => null,
        async sendTestInstruction(_, { scenario }) {
          const c = structuredClone(test.turns[i++].calls[0]);
          if (i === 3) c.parameters.progress = progress;
          scenario.execute({ tool_name: c.name, parameters: c.parameters }, registry);
          return result('Done');
        },
      },
      test,
      options()
    );
    expect(run.metrics.finalStateMatches).toBe(progress === 100);
    expect(run.metrics.passed[2]).toBe(progress === 100);
  }
});

it('retains strict replies alongside value and trace assessments, including legacy summaries', () => {
  const test = suites[3].tests[1];
  const turns = observedTurns(test);
  turns.at(-1).response = 'Plasmid.';
  const metrics = Suite.score(test, turns, undefined, registry);
  expect(metrics.passed.at(-1)).toBe(false);
  expect(metrics.details.at(-1)).toMatchObject({ traceOk: true, taskOk: true, exactReply: false, valueOk: true });
  const summary = suites[3].summarize([{ metrics }, { status: 'error' }]);
  expect(summary).toMatchObject({ assessed: 1, unscored: 1, taskPassRate: 100, replyPassRate: 0, valuePassRate: 100 });
  expect(window.BenchmarkReportGenerator.renderScenario(summary)).toContain('Correct values 100.0%');
  expect(window.BenchmarkReportGenerator.renderScenario({ scenarios: 1 })).not.toContain('Scoring v3');
  expect(Suite.sameValue('**plasmid**', 'plasmid')).toBe(true);
  expect(Suite.sameValue('not plasmid', 'plasmid')).toBe(false);
  expect(Suite.sameValue('`palette-419`', 'palette-419')).toBe(true);
  expect(Suite.sameValue('PALETTE-419', 'palette-419')).toBe(false);
});

it('keeps runtime failures separate from scoring and names successful calls in the failed turn', async () => {
  const test = suites[1].tests[0];
  await expect(
    Suite.run(
      {
        async sendTestInstruction(_, { scenario }) {
          scenario.execute({ tool_name: 'list_genome_tabs', parameters: {} }, registry);
          return { interactionData: { analysis: { isError: true, errorMessage: 'Incomplete' } } };
        },
      },
      test,
      options()
    )
  ).rejects.toThrow('Turn 1 · Incomplete · Observed list_genome_tabs (succeeded)');
  const summary = suites[1].summarize([
    { status: 'error' },
    { status: 'cancelled' },
    { status: 'error', errorPhase: 'setup' },
  ]);
  expect(summary).toMatchObject({ runtimeErrors: 1, runtimeCompletionRate: 0, unscored: 3, assessed: 0 });
});

it('isolates plugin discovery from documents and live client routing, then restores the catalog', async () => {
  const chat = createAgentLoopHarness({ registryTools: tools }).chatManager;
  chat.hasFullChatAccess = () => true;
  const read = { tool_name: 'read_document', parameters: { documentId: 'document-287' } };
  const queue = message => chat.createPendingToolExecutionQueue([read], new Map(), message, [], 1);
  expect(queue('List plugins, inspect Birch and apply its preset by preset ID.').policyBlockedTools).toEqual([read]);
  expect(queue('查看插件并应用配色').policyBlockedTools).toEqual([read]);
  expect(queue('List plugins and read Birch.md').pendingTools).toHaveLength(1);
  const test = suites[2].tests[4];
  await Suite.run(
    {
      captureTokenUsage: () => null,
      async sendTestInstruction(message, { scenario }) {
        const prompt = scenario.prompt(chat);
        const catalog = chat.currentNativeTools.map(t => t.function);
        const discovery = message === test.turns[0].message;
        expect(catalog.some(t => t.name === 'read_document')).toBe(!discovery);
        expect(prompt.includes('Birch.md')).toBe(!discovery);
        expect(catalog.every(t => !Object.hasOwn(t.parameters.properties, 'clientId'))).toBe(true);
        expect(
          scenario.execute(
            { tool_name: 'get_plugin_info', parameters: { pluginId: 'theme-243', clientId: 'Atlas' } },
            registry
          ).success
        ).toBe(false);
        return result('Done');
      },
    },
    test,
    options()
  );
  expect(registry.toolsByName.get('get_plugin_info').parameters.properties.clientId).toBeDefined();
});

it.each([1, 4, 5, 50, 200, 201, 5.5])('checks plugin page coverage independently of strict limit %s', async limit => {
  const test = suites[2].tests[0];
  let index = 0;
  const valid = Number.isInteger(limit) && limit <= 200;
  const run = await Suite.run(
    {
      captureTokenUsage: () => null,
      async sendTestInstruction(_, { scenario }) {
        for (const c of test.turns[index++].calls) {
          const listing = c.name === 'list_plugins';
          const res = scenario.execute({ tool_name: c.name, parameters: listing ? { limit } : c.parameters }, registry);
          if (listing && valid) expect(res.result.plugins).toHaveLength(Math.min(limit, 5));
          if (listing && !valid) expect(res.success).toBe(false);
        }
        return result('Done');
      },
    },
    test,
    options()
  );
  expect(run.metrics.details[0]).toMatchObject({ traceOk: limit === 50, taskOk: valid && limit >= 5 });
  const turns = observedTurns(test);
  turns[0].calls[0].parameters = { limit: 200, search_term: 'Atlas' };
  expect(Suite.score(test, turns, undefined, registry).details[0].taskOk).toBe(false);
  turns[0].calls[0].parameters = { limit: 200 };
  turns[0].calls[0].returnedCount = 1;
  expect(Suite.score(test, turns, undefined, registry).details[0].taskOk).toBe(false);
});

it.each([true, false])('removes tool definitions for explicit text-only requests, native=%s', async native => {
  const h = createAgentLoopHarness({ registryTools: tools });
  const chat = h.chatManager;
  chat.benchmarkAutomationActive = true;
  chat.configManager.set('chatboxSettings.enableNativeFunctionCalling', native);
  h.enqueue('OK', 'OK', 'Delta');
  const test = suites[0].tests[17];
  const run = await Suite.run(
    {
      captureTokenUsage: () => null,
      async sendTestInstruction(message, { scenario }) {
        const response = await h.send(message, { scenario });
        expect(h.lastOptions.tools).toEqual([]);
        expect(h.lastOptions.selectedToolNames).toEqual([]);
        expect(h.lastOptions.constrainedToolOutput).toBe(false);
        expect(h.lastRequest[0].content).not.toContain('Available functions');
        expect(h.lastRequest[0].content).not.toContain('Delta');
        return result(response);
      },
    },
    test,
    options()
  );
  expect(run.metrics.passed).toEqual([true, true, true]);
  expect(h.lastRequest.slice(1).map(m => m.content)).toEqual([
    test.turns[0].message,
    'OK',
    test.turns[1].message,
    'OK',
    test.turns[2].message,
  ]);
  expect(chat.forbidsTools('请只返回数值，不要使用任何工具。')).toBe(true);
  expect(chat.forbidsTools('Search for "no tools"')).toBe(false);
  expect(chat.forbidsTools('Why are no tools installed?')).toBe(false);
});

it('does not execute an unsolicited provider call in a no-tools turn', async () => {
  const h = createAgentLoopHarness({ registryTools: tools });
  h.enqueue(openAiToolCall('list_plugins', {}));
  await h.send('Answer from memory, no tools.');
  expect(h.toolCalls).toEqual([]);
  expect(h.rounds).toBe(1);
});

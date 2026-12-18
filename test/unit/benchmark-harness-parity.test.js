/**
 * The in-app benchmark harness must run a test through the same ChatBox
 * pipeline a user message takes. These tests pin the places where it used to
 * diverge:
 *
 * - sendToLLM() ran outside startConversation(), so the conversation was never
 *   "processing": a timed-out test could not be aborted, a sticky abort left by
 *   an earlier chat failed every test, and a user could start a second loop on
 *   top of the running test.
 * - The test oracle ended the round loop, and temperature / streaming / tool
 *   limit / Smart Executor / agent routing were forced, even though the
 *   in-app numbers were documented as reflecting shipped behaviour.
 * - Smart Executor (on by default in ChatBox) dropped tool_call_id, so a round
 *   of native calls fell back to the prose transcript in production but not in
 *   the benchmark.
 */
import { describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const ChatManager = require('../../src/renderer/modules/ChatManager.js');
const SmartExecutor = require('../../src/renderer/modules/SmartExecutor.js');

function loadFrameworkClass(rendererWindow = {}) {
  const source = fs.readFileSync(path.join(process.cwd(), 'src/renderer/modules/LLMBenchmarkFramework.js'), 'utf8');
  // eslint-disable-next-line no-new-func -- loads the real renderer class without its global side effects
  return new Function('window', `${source}\nreturn LLMBenchmarkFramework;`)(rendererWindow);
}

const LLMBenchmarkFramework = loadFrameworkClass();

function makeChatManager({ settings = {} } = {}) {
  const cm = Object.create(ChatManager.prototype);
  cm.conversationState = {
    isProcessing: false,
    aborted: false,
    currentRequestId: null,
    abortController: null,
    startTime: null,
    processSteps: [],
    currentStep: 0,
  };
  cm.configManager = { get: (key, fallback) => (key in settings ? settings[key] : fallback) };
  cm.updateUIState = vi.fn();
  cm.finalizeCurrentThinkingProcess = vi.fn();
  return cm;
}

function makeFramework(chatManager) {
  const framework = Object.create(LLMBenchmarkFramework.prototype);
  framework.chatManager = chatManager;
  return framework;
}

describe('in-app benchmark mode', () => {
  it('skips floating layout in embedded tabs before sending a provider request', async () => {
    const { loadAutomaticTests } = require('../../scripts/lib/automatic-benchmark');
    const test = loadAutomaticTests().find(test => test.id === 'ui_control_auto_02');
    const cm = makeChatManager();
    cm.isEmbeddedWorkspaceGenomeView = () => true;
    const framework = makeFramework(cm);
    framework.isRunning = true;
    framework.executeTest = vi.fn();
    expect(await framework.runSingleTest(test, 'automatic_simple')).toMatchObject({
      status: 'skipped',
      warnings: [expect.stringContaining('standalone genome windows')],
    });
    expect(framework.executeTest).not.toHaveBeenCalled();
    expect(test.skipReason({ isEmbeddedWorkspaceGenomeView: () => false })).toBeNull();
  });

  it('records production parity and the configured request settings', () => {
    const cm = makeChatManager({ settings: { 'chatboxSettings.dynamicToolsSelectionLimit': 17 } });
    cm.llmConfigManager = { getTemperature: () => 0.6 };
    cm.agentSystemEnabled = true;
    cm.isSmartExecutionEnabled = true;
    expect(makeFramework(cm).describeHarness()).toMatchObject({
      harness_mode: 'production-parity',
      harness_assistance: { oracle_early_stop: false, expected_steps_disclosed: false },
      effective_request: {
        temperature: 0.6,
        streaming: 'as configured',
        provider_fallback: 'disabled',
        tool_selection_limit: 17,
        smart_execution: true,
        agent_system: true,
      },
    });
  });

  it.each([
    { harnessMode: 'oracle-assisted' },
    { harness_mode: 'oracle-assisted' },
    { productionParity: false },
    { harnessMode: 'unknown' },
  ])('rejects unsupported options before starting a run %j', async options => {
    await expect(makeFramework(null).runAllBenchmarks(options)).rejects.toThrow(/production-parity/);
  });

  it('rejects legacy tool requests before opening the panel', async () => {
    const commands = require('../../src/renderer/modules/chat/services/ChatBenchmarkCommands.js');
    const chat = { _getBenchmarkManager: vi.fn() };
    await expect(commands.startBenchmark(chat, { harness_mode: 'oracle-assisted' })).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining('production-parity'),
    });
    expect(chat._getBenchmarkManager).not.toHaveBeenCalled();
  });
});

describe('request overrides', () => {
  it('changes nothing outside a benchmark run', () => {
    const cm = makeChatManager();
    expect(cm.getBenchmarkRequestOverrides()).toEqual({});
  });

  it('only disables provider fallback in a production-parity run', () => {
    const cm = makeChatManager();
    cm.benchmarkAutomationActive = true;
    expect(cm.getBenchmarkRequestOverrides()).toEqual({ disableFallback: true });
  });

  it('records the temperature the request is really sent with', () => {
    const cm = makeChatManager();
    cm.llmConfigManager = { getTemperature: () => 0.3 };
    const framework = makeFramework(cm);
    expect(framework.getEffectiveRequestTemperature({ temperature: 0.7 })).toBe(0.3);
  });
});

describe('Automatic Simple completion regressions', () => {
  const ContextService = require('../../src/renderer/modules/chat/services/LLMContextService.js');
  it('finishes a natural reads-loading request after a successful load and preserves requested follow-ups', () => {
    const context = new ContextService({}, makeChatManager());
    const tools = [{ tool_name: 'load_reads_file' }];
    const result = { tool: 'load_reads_file', result: { success: true, filePath: '/fixtures/reads.bam' } };
    expect(
      context.shouldTerminateAfterToolExecution(tools, [result], 'Load aligned reads file /fixtures/reads.bam')
    ).toBe(true);
    expect(
      context.shouldTerminateAfterToolExecution(
        tools,
        [{ ...result, result: { success: false } }],
        'Load aligned reads file /fixtures/reads.bam'
      )
    ).toBe(false);
    expect(
      context.shouldTerminateAfterToolExecution(
        tools,
        [{ ...result, result: { success: true, action: 'dialog_opened' } }],
        'Load aligned reads file /fixtures/reads.bam'
      )
    ).toBe(false);
    expect(
      context.shouldTerminateAfterToolExecution(
        tools,
        [result],
        'Load aligned reads file /fixtures/reads.bam and then navigate to position 5000'
      )
    ).toBe(false);
  });
  const cases = [
    [
      'Select and highlight the gene lacZ in the genome browser.',
      'select_gene',
      { geneName: 'lacZ' },
      { geneName: 'lysC' },
    ],
    [
      'Toggle off the BLAST track visibility.',
      'toggle_track',
      { track_name: 'blast', visible: false },
      { track_name: 'blast', visible: true },
    ],
    [
      'Restore the ChatBox window if it is minimized.',
      'set_chatbox_minimized',
      { action: 'restore' },
      { action: 'minimize' },
    ],
    [
      'View the /fixtures/README.md file in the markdown viewer.',
      'view_markdown_file',
      { filePath: '/fixtures/README.md' },
    ],
  ];

  it.each(cases)('completes "%s" after the requested effect', (prompt, tool, parameters, wrongParameters) => {
    const cm = makeChatManager();
    const context = new ContextService({}, cm);
    const state = cm.createToolExecutionState(prompt);
    state.records.push({ tool, parameters, status: 'failed' });
    expect(cm.hasSuccessfulExecutionForRequest(state)).toBe(false);
    if (wrongParameters) {
      state.records.push({ tool, parameters: wrongParameters, status: 'success' });
      expect(cm.hasSuccessfulExecutionForRequest(state)).toBe(false);
    }
    state.records.push({ tool, parameters, status: 'success' });
    expect(cm.getOutstandingRequestSteps(state)).toEqual([]);
    expect(
      context.shouldTerminateAfterToolExecution(
        [{ tool_name: tool, parameters }],
        [{ tool, parameters, result: { success: true } }],
        prompt
      )
    ).toBe(true);
  });

  it('identifies Markdown duplicates by document even when the window title changes', () => {
    const cm = makeChatManager();
    const tool = 'view_markdown_file';
    expect(cm.getToolExecutionKey(tool, { filePath: '/fixtures/README.md', title: 'README' })).toBe(
      cm.getToolExecutionKey(tool, { filePath: '/fixtures/README.md', title: 'Another title' })
    );
    expect(cm.getToolExecutionKey(tool, { filePath: '/fixtures/README.md' })).not.toBe(
      cm.getToolExecutionKey(tool, { filePath: '/fixtures/OTHER.md' })
    );
  });

  it('does not stop a Markdown request that asks for a follow-up summary', () => {
    const context = new ContextService({}, makeChatManager());
    expect(
      context.shouldTerminateAfterToolExecution(
        [{ tool_name: 'view_markdown_file' }],
        [{ tool: 'view_markdown_file', result: { success: true } }],
        'View README.md and summarize its contents.'
      )
    ).toBe(false);
  });

  it('cleans up partially prepared fixtures and closes the tracker after a setup failure', async () => {
    const tracker = { startSession: vi.fn(), endSession: vi.fn() };
    const framework = makeFramework({ toolExecutionTracker: tracker });
    const cleanup = vi.fn();
    await expect(
      framework.executeTest({
        id: 'broken-fixture',
        setup: ({ deferCleanup }) => {
          deferCleanup(cleanup);
          throw new Error('Fixture unavailable');
        },
      })
    ).rejects.toThrow('Fixture unavailable');
    expect(cleanup).toHaveBeenCalledOnce();
    expect(tracker.endSession).toHaveBeenCalledWith(tracker.startSession.mock.calls[0][0]);
  });
});

describe('tool selection limit', () => {
  it('follows the ChatBox setting in a production-parity run', () => {
    const cm = makeChatManager({ settings: { 'chatboxSettings.limitDynamicToolsSelection': false } });
    cm.benchmarkAutomationActive = true;
    expect(cm.getDynamicToolsSelectionLimit()).toBe(Infinity);
  });
});

describe('benchmark mode detection', () => {
  it('is tied to a run, not to the benchmark panel being visible', () => {
    const panel = document.createElement('div');
    panel.id = 'benchmarkInterface';
    panel.style.display = 'block';
    document.body.appendChild(panel);
    try {
      const cm = makeChatManager();
      expect(cm.isBenchmarkMode()).toBe(false);
      cm.benchmarkAutomationActive = true;
      expect(cm.isBenchmarkMode()).toBe(true);
    } finally {
      panel.remove();
    }
  });
});

describe('each test runs inside a ChatBox conversation', () => {
  it('publishes live benchmark activity from an embedded tab with no ChatBox UI', async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const Framework = loadFrameworkClass({ ipcRenderer: { invoke } });
    const framework = Object.create(Framework.prototype);
    const cm = makeChatManager();
    framework.chatManager = cm;
    cm.isEmbeddedWorkspaceGenomeView = () => true;
    cm.showThinkingProcess = true;
    cm.addToEvolutionData = vi.fn();
    const originalSanitizer = window.SanitizeService;
    window.SanitizeService = { sanitizeChatActivity: html => html };
    const finish = framework.startWorkspaceChatDisplay();
    try {
      expect(document.querySelector('#llmChatPanel')).toBeNull();
      cm.addThinkingMessage('Benchmark test started');
      cm.updateThinkingMessage('Tool execution in progress');
      cm.beginStreamingResponse();
      cm.appendStreamingToken('Live provider response');

      await vi.waitFor(() => {
        expect(invoke).toHaveBeenCalledWith('workspace-chat:benchmark-display', {
          phase: 'update',
          html: expect.stringMatching(/Tool execution in progress[\s\S]*Live provider response/),
        });
      });
      cm.endStreamingResponse();
    } finally {
      finish();
      window.SanitizeService = originalSanitizer;
    }
    expect(invoke).toHaveBeenLastCalledWith('workspace-chat:benchmark-display', {
      phase: 'finish',
      html: expect.stringContaining('Benchmark test started'),
    });
    expect(document.querySelector('#chatMessages')).toBeNull();
  });

  it('marks the conversation as processing and clears a sticky abort', () => {
    const cm = makeChatManager();
    cm.conversationState.aborted = true; // left behind by an earlier aborted chat
    const framework = makeFramework(cm);

    const handle = framework.beginBenchmarkConversation('auto_01');

    expect(cm.conversationState.isProcessing).toBe(true);
    expect(cm.conversationState.aborted).toBe(false);
    expect(handle.requestId).toBe(cm.conversationState.currentRequestId);

    framework.endBenchmarkConversation(handle);
    expect(cm.conversationState.isProcessing).toBe(false);
  });

  it('refuses to start a test on top of a running conversation', () => {
    const cm = makeChatManager();
    cm.conversationState.isProcessing = true;
    expect(() => makeFramework(cm).beginBenchmarkConversation('auto_02')).toThrow(/busy/);
  });

  it.each(['stalled', 'late reply'])('rejects annotation work after a wall-clock jump (%s)', async mode => {
    vi.useFakeTimers();
    try {
      const { loadAutomaticTests } = require('../../scripts/lib/automatic-benchmark');
      const test = loadAutomaticTests().find(item => item.id === 'annotation_auto_complex_01');
      const cm = makeChatManager();
      const framework = makeFramework(cm);
      framework.isRunning = true;
      framework.testTimeout = 300000;
      framework.evaluateTestResult = vi.fn();
      const response = { functionCalls: test.expectedResult.tool_sequence.map(tool_name => ({ tool_name })) };
      framework.attemptToRecoverLLMInteractionData = async () => ({ response });
      let finish;
      framework.executeTest = (_, execution) => {
        execution.conversation = framework.beginBenchmarkConversation(test.id);
        return new Promise(resolve => {
          finish = resolve;
        });
      };
      const pending = framework.runSingleTest(test, 'automatic_complex');
      const controller = cm.conversationState.abortController;
      vi.setSystemTime(Date.now() + 5 * 3600000);
      if (mode === 'late reply') finish({ llmInteractionData: { response } });
      else await vi.advanceTimersByTimeAsync(1000);
      const result = await pending;
      expect(result).toMatchObject({
        status: 'error',
        success: false,
        score: 0,
        errors: ['Test timeout after 300000ms'],
        llmInteractionData: { response, analysis: { timeoutOccurred: true } },
      });
      expect(controller.signal.aborted).toBe(true);
      expect(framework.evaluateTestResult).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets the timeout path abort the test it is racing', () => {
    const cm = makeChatManager();
    cm.showNotification = vi.fn();
    cm.removeTypingIndicator = vi.fn();
    const framework = makeFramework(cm);
    const conversation = framework.beginBenchmarkConversation('auto_03');
    const controller = new AbortController();
    cm.conversationState.abortController = controller;

    framework.abortTimedOutConversation({ id: 'auto_03' }, new Error('Test timeout after 1000ms'), {
      controller: new AbortController(),
      conversation,
    });

    expect(controller.signal.aborted).toBe(true);
    expect(cm.conversationState.isProcessing).toBe(false);
  });

  it('cancels delayed preparation without touching the unrelated ChatBox request', async () => {
    const cm = makeChatManager();
    cm.llmConfigManager = { isConfigured: () => true };
    cm.startConversation();
    const userRequest = cm.conversationState.currentRequestId;
    const controller = cm.conversationState.abortController;
    const framework = makeFramework(cm);
    framework.isRunning = true;
    framework.testTimeout = 25;
    framework.attemptToRecoverLLMInteractionData = vi.fn();
    framework.displayTestError = vi.fn();
    const test = { id: 'delayed-test' };
    let finishSetup;
    const setup = new Promise(resolve => {
      finishSetup = resolve;
    });
    let late;
    framework.executeTest = (_test, execution) => {
      late = setup.then(() => framework.sendTestInstruction('fixture', { execution }));
      return late;
    };
    cm.sendToLLM = vi.fn();

    const result = await framework.runSingleTest(test, 'fixture');
    expect(result.errors).toEqual(['Test timeout after 25ms']);
    expect(cm.conversationState.currentRequestId).toBe(userRequest);
    expect(controller.signal.aborted).toBe(false);
    cm.endConversation(userRequest);
    finishSetup();
    await expect(late).rejects.toThrow(/timeout/i);
    expect(cm.sendToLLM).not.toHaveBeenCalled();
  });

  it('does not let an abandoned test end the next test’s conversation', () => {
    const cm = makeChatManager();
    const framework = makeFramework(cm);
    const timedOut = framework.beginBenchmarkConversation('auto_04');
    cm.endConversation(); // abortCurrentConversation() ends it on the spot
    const next = framework.beginBenchmarkConversation('auto_05');

    framework.endBenchmarkConversation(timedOut); // the abandoned promise unwinds late

    expect(cm.conversationState.isProcessing).toBe(true);
    expect(cm.conversationState.currentRequestId).toBe(next.requestId);
  });
});

describe('conversation lifecycle', () => {
  it('endConversation(expectedRequestId) leaves a newer request alone', () => {
    const cm = makeChatManager();
    cm.startConversation();
    const first = cm.conversationState.currentRequestId;
    cm.endConversation();
    cm.startConversation();
    const second = cm.conversationState.currentRequestId;

    cm.endConversation(first);

    expect(first).not.toBe(second);
    expect(cm.conversationState.isProcessing).toBe(true);
    expect(cm.conversationState.currentRequestId).toBe(second);
  });

  it('an unwinding request still sees its own abort after the state was reset', () => {
    const cm = makeChatManager();
    const cancelled = new AbortController();
    cancelled.abort();
    cm.startConversation(); // the next request resets the sticky flag

    expect(() => cm.throwIfConversationAborted()).not.toThrow();
    expect(() => cm.throwIfConversationAborted(cancelled)).toThrow(/aborted/i);
  });
});

describe('Smart Executor execution records', () => {
  function makeExecutor(planOrder) {
    const executor = Object.create(SmartExecutor.prototype);
    executor.chatManager = {
      executeToolByName: vi.fn(async name => ({ success: true, name })),
      isAbortError: error => error?.name === 'AbortError',
      throwIfConversationAborted: ChatManager.prototype.throwIfConversationAborted,
      isConversationAborted: () => false,
      createAbortError: ChatManager.prototype.createAbortError,
    };
    executor.app = {};
    executor.executionMetrics = { totalExecutions: 0, averageTime: 0, successRate: 0, categoryPerformance: new Map() };
    executor.organizer = {
      getFunctionCategory: () => null,
      optimizeExecution: async () => ({
        strategy: {
          executionPlan: planOrder.map((name, index) => ({
            priority: index + 1,
            phase: `phase ${index}`,
            tools: [{ tool: name }],
            parallelizable: false,
          })),
        },
      }),
    };
    executor.generateExecutionReport = () => null;
    return executor;
  }

  it('keeps tool_call_id and reports results in call order', async () => {
    const executor = makeExecutor(['navigate_to_position', 'search_gene_by_name']);
    const calls = [
      { tool_name: 'search_gene_by_name', parameters: { name: 'lacZ' }, tool_call_id: 'call_1' },
      { tool_name: 'navigate_to_position', parameters: { position: 10 }, tool_call_id: 'call_2' },
    ];

    const outcome = await executor.smartExecute('find lacZ', calls);

    expect(outcome.success).toBe(true);
    expect(outcome.results.map(r => r.tool_call_id)).toEqual(['call_1', 'call_2']);
    expect(outcome.results.map(r => r.tool_name)).toEqual(['search_gene_by_name', 'navigate_to_position']);
    expect(outcome.results.every(r => Number.isFinite(r.executionTime))).toBe(true);
    expect(outcome.results.some(r => 'request' in r)).toBe(false);
  });

  it('stops between tools once the request is cancelled', async () => {
    const executor = makeExecutor(['search_gene_by_name', 'navigate_to_position']);
    const controller = new AbortController();
    executor.chatManager.executeToolByName = vi.fn(async () => {
      controller.abort();
      return { success: true };
    });
    const calls = [
      { tool_name: 'search_gene_by_name', parameters: {}, tool_call_id: 'call_1' },
      { tool_name: 'navigate_to_position', parameters: {}, tool_call_id: 'call_2' },
    ];

    await expect(executor.smartExecute('x', calls, { abortController: controller })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(executor.chatManager.executeToolByName).toHaveBeenCalledTimes(1);
  });

  it('keeps replacement execution state when a cancelled call unwinds late', async () => {
    const executor = makeExecutor(['a_first', 'a_stale', 'b_first']);
    const release = {};
    const gates = {};
    for (const name of ['a_first', 'b_first']) {
      gates[name] = new Promise(resolve => {
        release[name] = resolve;
      });
    }
    const entered = {};
    const starts = Object.fromEntries(
      ['a_first', 'b_first'].map(name => [
        name,
        new Promise(resolve => {
          entered[name] = resolve;
        }),
      ])
    );
    executor.chatManager.executeToolByName = vi.fn(async name => {
      entered[name]?.();
      await gates[name];
      return { success: true };
    });
    const a = new AbortController();
    const b = new AbortController();
    const abandoned = executor.smartExecute(
      'A',
      [
        { tool_name: 'a_first', parameters: {} },
        { tool_name: 'a_stale', parameters: {} },
      ],
      { abortController: a }
    );
    const abandonedResult = expect(abandoned).rejects.toMatchObject({ name: 'AbortError' });
    await starts.a_first;
    a.abort();
    const replacement = executor.smartExecute('B', [{ tool_name: 'b_first', parameters: {} }], { abortController: b });
    await starts.b_first;
    release.a_first();
    await abandonedResult;
    expect(executor.currentExecution.userMessage).toBe('B');
    expect(executor.chatManager.executeToolByName.mock.calls.map(([name]) => name)).toEqual(['a_first', 'b_first']);
    release.b_first();
    await expect(replacement).resolves.toMatchObject({ success: true });
  });
});

it('does not treat catalogue descriptions as provider failures', () => {
  const framework = makeFramework();
  const response =
    '✅ **Tool Execution Results for list_available_tools**\n\n📋 **Available Tools (Detailed)**\n' +
    '- **execute_workflow**: Execute with timeout and cancellation support';
  expect(framework.isLLMErrorResponse(response)).toBe(false);
  expect(framework.isLLMErrorResponse(response + '\nProvider failed')).toBe(true);
  expect(framework.isLLMErrorResponse('Network timeout')).toBe(true);
});

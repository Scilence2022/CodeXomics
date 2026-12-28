import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createAgentLoopHarness, openAiToolCall } = require('../helpers/agent-loop-harness');
const LLMConfigManager = require('../../src/renderer/modules/LLMConfigManager');
const ToolResult = require('../../src/shared/tool-result');
const RuntimeReceipt = require('../../src/renderer/modules/chat/services/RuntimeReceipt');
const ChatDebugReport = require('../../src/renderer/modules/chat/services/ChatDebugReport');

const cut = (reason = 'length') => ({
  role: 'assistant',
  content: 'Incomplete fragment',
  reasoning_content: 'private thinking',
  finish_reason: reason,
});

describe('response truncation', () => {
  it('recovers a Chinese explanation after one read without replaying a partial answer or any tool', async () => {
    const harness = createAgentLoopHarness({
      config: { 'llm.maxContextTokens': 1000000 },
      responses: [openAiToolCall('get_current_state'), cut(), '根据读取结果，目前没有打开的文件。'],
      tools: { get_current_state: () => ({ success: true, fileCount: 0 }) },
    });
    harness.chatManager.currentNativeTools = [{ type: 'function', function: { name: 'get_current_state' } }];
    const result = await harness.send('为什么没有显示文件？');
    expect(result).toContain('根据读取结果');
    expect(harness.rounds).toBe(3);
    expect(harness.toolCalls).toHaveLength(1);
    expect(harness.lastOptions).toMatchObject({
      contextTokenBudget: 1000000,
      recoveryMode: 'answer-only',
      constrainedToolOutput: false,
      tools: [],
      selectedToolNames: [],
    });
    expect(harness.lastRequest.some(m => m.role === 'tool' && m.content.includes('fileCount'))).toBe(true);
    expect(JSON.stringify(harness.lastRequest)).not.toMatch(/Incomplete fragment|Tool Protocol Repair/);
  });

  it.each(['length', 'max_tokens', 'max_output_tokens', 'incomplete', 'model_context_window_exceeded'])(
    'bounds %s retries, localizes failure, and filters the app notice from replay',
    async stop => {
      const harness = createAgentLoopHarness({ responses: [cut(stop), cut(stop), 'Unexpected'] });
      const result = await harness.send('为什么会这样？');
      expect(harness.rounds).toBe(2);
      expect(result).toContain('模型回复被截断');
      expect(result).not.toContain('valid tool call');
      expect(harness.chatManager.isAppGeneratedNotice(result)).toBe(true);
      expect(harness.chatManager.getRuntimeReceipt().stopCode).toBe('provider_truncated');
    }
  );

  it('preserves refusal semantics if a provider declines the retry', async () => {
    const harness = createAgentLoopHarness({ responses: [cut(), { ...cut('content_filter'), content: '' }] });
    await harness.send('Why did this happen?');
    expect(harness.chatManager.getRuntimeReceipt().stopCode).toBe('provider_refusal');
    expect(harness.rounds).toBe(2);
  });

  it('does not issue a hidden extra request when the configured round limit is reached', async () => {
    const harness = createAgentLoopHarness({ config: { 'llm.functionCallRounds': 1 }, responses: [cut()] });
    expect(await harness.send('Why?')).toContain('cut short');
    expect(harness.rounds).toBe(1);
  });

  it('rejects calls from a no-tools retry even with Full Access', async () => {
    const harness = createAgentLoopHarness({
      config: { 'chatboxSettings.toolPermissionMode': 'full_access' },
      responses: [cut(), openAiToolCall('close_view', { viewId: 'a' })],
    });
    expect(await harness.send('Why was this view hidden?')).toContain('cut short');
    expect(harness.toolCalls).toEqual([]);
  });

  it('withholds a clipped native batch and allows only a complete resubmission to execute', async () => {
    const harness = createAgentLoopHarness({
      responses: [
        openAiToolCall('get_current_state', {}, { finishReason: 'length' }),
        openAiToolCall('get_current_state'),
        'The viewer is empty.',
      ],
      tools: { get_current_state: () => ({ success: true }) },
    });
    await harness.send('Check the current viewer state.');
    expect(harness.toolCalls).toHaveLength(1);
    expect(harness.requests[1].at(-1).content).toContain('No call from that response ran');
    expect(harness.requests[1].some(m => m.tool_calls)).toBe(false);
  });

  it('preserves outstanding effects and does not repeat a completed action after truncation', async () => {
    const harness = createAgentLoopHarness({
      responses: [openAiToolCall('select_gene', { geneName: 'abc' }), cut(), cut()],
      tools: { select_gene: () => ({ success: true, geneName: 'abc' }) },
    });
    const result = await harness.send('Select the abc gene and then open a new view.');
    expect(harness.lastOptions.recoveryMode).toBe('resume');
    expect(harness.toolCalls).toHaveLength(1);
    expect(result).toContain('Successful tool calls reported: 1');
  });

  it('compacts an older exchange on explicit overflow and protects the latest result and retry instruction', () => {
    const service = createAgentLoopHarness().chatManager.getTranscriptService();
    const messages = [
      { role: 'system', content: 'system' },
      { role: 'assistant', tool_calls: [{ id: 'old' }] },
      { role: 'tool', tool_call_id: 'old', content: 'x'.repeat(20000) },
      service.createTurnStartMessage('Why?'),
      { role: 'assistant', tool_calls: [{ id: 'new' }] },
      { role: 'tool', tool_call_id: 'new', content: 'y'.repeat(4000) },
      service.createRecoveryMessage('Answer only'),
    ];
    const report = service.enforceConversationTokenBudget(messages, {
      contextTokenBudget: 1000000,
      contextExceeded: true,
      outputTokens: 4000,
    });
    expect(report.compactedResults).toBe(1);
    expect(messages.at(-2).content).toHaveLength(4000);
    expect(messages.at(-1).content).toBe('Answer only');
  });
});

describe('retry budgets and request evidence', () => {
  const createManager = () => new LLMConfigManager({}, { get: (_key, fallback) => fallback });
  it('runs the real request budgeting and payload builders across a thinking-only stop', async () => {
    const harness = createAgentLoopHarness();
    const cm = harness.chatManager;
    const manager = createManager();
    cm.llmConfigManager = manager;
    const selection = { providerKey: 'deepseek', model: 'deepseek-v4-flash' };
    manager.isConfigured = () => true;
    manager.getRequestModelSelection = () => selection;
    const provider = manager.providers.deepseek;
    Object.assign(provider, { enabled: true, model: selection.model, maxTokens: 4000 });
    const budgets = vi.spyOn(cm, 'enforceConversationTokenBudget');
    const attempts = [];
    manager.sendDeepSeekMessageWithHistory = async (deployment, history, _context, _memory, options) => {
      attempts.push(manager.buildOpenAICompatiblePayload(deployment, history, options, {}, 'deepseek'));
      return attempts.length === 1
        ? manager.normalizeOpenAICompatibleResponse(
            {
              choices: [
                {
                  message: { role: 'assistant', reasoning_content: 'private thinking', content: '' },
                  finish_reason: 'length',
                },
              ],
            },
            'deepseek'
          )
        : '原因尚不确定。';
    };
    const answer = await harness.send('为什么会失败？');
    expect(answer).toBe('原因尚不确定。');
    expect(attempts.map(payload => payload.max_tokens)).toEqual([4000, 8192]);
    expect(attempts[1].thinking).toEqual({ type: 'disabled' });
    expect(budgets.mock.calls.map(([, options]) => [options.contextTokenBudget, options.outputTokens])).toEqual([
      [1000000, 4000],
      [1000000, 8192],
    ]);
  });

  it('recomputes the output limit for a fallback and does not pass the primary override to an alias', async () => {
    const manager = createManager();
    manager.getRequestModelSelection = () => ({ providerKey: 'deepseek', model: 'deepseek-v4-flash' });
    manager.getFallbackProvider = () => 'openai';
    manager.providers.openai.model = 'custom-alias';
    manager.sendMessageWithProvider = vi
      .fn()
      .mockRejectedValueOnce(new Error('HTTP 503'))
      .mockResolvedValueOnce('answer');
    await manager.sendMessageWithHistory([], null, null, {
      maxOutputTokensOverride: 8192,
      recoveryStop: 'length',
      reasoningEffort: 'off',
      configuredEffort: 'default',
    });
    const fallback = manager.sendMessageWithProvider.mock.calls[1][4];
    expect(fallback.maxOutputTokensOverride).toBeUndefined();
    expect(fallback.reasoningEffort).toBe('default');
  });

  it('separates a 1M context from the reported output cap and uses the same budget in the payload', () => {
    const manager = createManager();
    const selection = { providerKey: 'deepseek', model: 'deepseek-v4-flash' };
    const provider = manager.providers.deepseek;
    provider.maxTokens = 4000;
    provider.modelOutputLimits = { [selection.model]: 6000 };
    provider.modelsFingerprint = manager.getProviderCredentialFingerprint(provider);
    const retry = manager.getTruncationRetryOptions(selection, 'default', 'length', 1000000);
    expect(retry).toEqual({ reasoningEffort: 'off', maxOutputTokensOverride: 6000 });
    const output = manager.getRequestOutputTokens('deepseek', selection.model, retry.reasoningEffort, provider, retry);
    const payload = manager.buildOpenAICompatiblePayload(
      { ...provider, model: selection.model },
      [],
      retry,
      {},
      'deepseek'
    );
    expect(payload.max_tokens).toBe(output);
    expect(payload.thinking.type).toBe('disabled');
    expect(provider.maxTokens).toBe(4000);
    expect(
      manager.getTruncationRetryOptions(selection, 'default', 'model_context_window_exceeded', 1000000)
    ).not.toHaveProperty('maxOutputTokensOverride');
  });

  it('does not invent reasoning controls for unknown deployments or increase output for a small context', () => {
    const manager = createManager();
    expect(
      manager.getTruncationRetryOptions({ providerKey: 'openai', model: 'alias' }, 'default', 'length', 1000000)
    ).toEqual({});
    const selection = { providerKey: 'openai', model: 'gpt-5.5' };
    expect(manager.getTruncationRetryOptions(selection, 'high', 'length', 1000000).reasoningEffort).toBe('low');
    expect(manager.getTruncationRetryOptions(selection, 'default', 'length', 8000).reasoningEffort).toBe('default');
  });

  it('shows the serialized output limit and reported reasoning tokens without logging response content', async () => {
    const manager = createManager();
    const receipt = new RuntimeReceipt('test', 'chatbox', 'risk');
    manager.fetchWithGuards = vi.fn(async () => ({
      usage: { prompt_tokens: 300, completion_tokens: 80, completion_tokens_details: { reasoning_tokens: 70 } },
    }));
    await manager.requestHistoryPayload(
      'unused',
      {},
      'openai',
      'alias',
      { max_completion_tokens: 4000 },
      {
        contextTokenBudget: 1000000,
        reasoningEffort: 'low',
        recoveryMode: 'answer-only',
        onProviderRequest: request => receipt.providerRequest(2, null, request),
      },
      false
    );
    receipt.round(2);
    receipt.response(2, { text: 'answer', reasoningText: 'private thinking', stopReason: 'stop' }, 40);
    const report = ChatDebugReport.receiptText(receipt.snapshot());
    expect(report).toContain('context 1000000, output 4000');
    expect(report).toContain('reasoning 70');
    expect(report).toContain('recovery answer-only');
    expect(report).toContain('answer 6, reasoning 16');
    expect(report).not.toContain('private thinking');
  });
});

describe('failure evidence in the transcript', () => {
  it('retains the last failed attempt when no candidate exists without reporting a completed check', () => {
    const Refiner = require('../../src/renderer/modules/cloning/ClosedLoopRefiner');
    const Service = require('../../src/renderer/modules/chat/services/CloningService');
    // Test only control flow and reporting. All calculations are replaced by fixtures.
    class FailedAttempt extends Refiner {
      static _getDeps() {
        return {
          Cloning: { cleanSequence: () => 'fixture', HIGH_FIDELITY_4BP_OVERHANGS: [] },
          Planner: { planStrategy: () => ({ strategies: [] }), deriveProtocolStrategyConstraint: () => null },
        };
      }
      static _designAndSimulateOnce() {
        throw new Error('private exception body');
      }
      static _classifySimulationError() {
        return { severity: 'fail', code: 'FIXTURE_FAILURE', message: 'private' };
      }
      static _applyFeedbackRepair() {
        return false;
      }
    }
    const outcome = FailedAttempt.run({
      method: 'fixture',
      database: {},
      maxIterations: 8,
      allowStrategyFallback: false,
    });
    expect(outcome.success).toBe(false);
    expect(outcome.totalIterations).toBe(1);
    expect(outcome.verification.checks).toEqual([]);
    const fields = Service.failureFields(outcome);
    expect(fields).toMatchObject({ phase: 'simulation', errorCode: 'FIXTURE_FAILURE' });
    expect(fields.error).toContain('Iterations performed: 1');
    expect(fields.error).not.toContain('private');
    expect(Service.failureFields({ ...outcome, totalIterations: 0 }).phase).toBe('planning');
    expect(Service.failureFields({ ...outcome, construct: {} }).phase).toBe('verification');
    expect(Service.failureFields({ success: true })).toEqual({});
  });

  it('preserves observed counts and codes from workspace errors without replaying payloads or inferring checks', async () => {
    const failure = {
      success: false,
      error: 'Simulation failed',
      phase: 'simulation',
      errorCode: 'SIMULATION_ERROR',
      totalIterations: 1,
      maxIterations: 8,
      verification: {
        diagnostics: [
          {
            severity: 'fail',
            code: 'SIMULATION_ERROR',
            gate: 'G1_mock',
            data: 'private-detail',
            message: 'private-detail',
          },
          { severity: 'fail', code: '/private-detail' },
        ],
      },
    };
    const wrapped = ToolResult.normalize({ success: false, executedVia: 'ChatManager', result: failure });
    const harness = createAgentLoopHarness({
      responses: [openAiToolCall('get_current_state'), 'Failed.'],
      tools: { get_current_state: () => wrapped },
    });
    await harness.send('Check the current state.');
    const tool = harness.history.find(m => m.role === 'tool');
    expect(JSON.parse(tool.content)).toMatchObject({
      success: false,
      phase: 'simulation',
      actualIterations: 1,
      diagnostics: [{ code: 'SIMULATION_ERROR' }],
    });
    const result = harness.chatManager.lastExecutionData.toolResults[0];
    expect(result.result).toBeNull();
    const fallback = [];
    harness.chatManager.getTranscriptService().buildToolRound(fallback, {
      toolsToExecute: [{ tool_name: 'get_current_state' }],
      toolResults: [result],
    });
    expect(fallback.at(-1).content).toContain('"actualIterations":1');
    expect(JSON.stringify([tool, fallback])).not.toMatch(/private-detail|G1_mock|maxIterations/);
  });
});

import { describe, expect, it } from 'vitest';
import '../../src/renderer/modules/BenchmarkEvidence.js';
import '../../src/renderer/modules/BenchmarkStatistics.js';
import '../../src/renderer/modules/BenchmarkReportGenerator.js';
import '../../src/renderer/modules/LLMBenchmarkFramework.js';
import '../../src/renderer/modules/BenchmarkUI.js';

const Evidence = window.BenchmarkEvidence;
const synthetic = (overrides = {}) => ({
  status: 'passed',
  score: 5,
  maxScore: 5,
  duration: 120,
  llmInteractionData: {
    request: {
      configuredPermission: 'risk',
      providerRequests: [
        {
          outcome: 'completed',
          estimatedInputTokens: 10,
          tokenUsage: { promptTokens: 9, completionTokens: 2, totalTokens: 11 },
        },
        { outcome: 'failed', estimatedInputTokens: 12 },
      ],
    },
    response: {
      responseTime: 100,
      executionEvidence: Evidence.captureExecution(
        {
          terminationReason: 'interactive_approval_required',
          functionCalls: [{ parameters: { text: 'sensitive-marker' } }, {}, {}, {}],
          toolResults: [
            { success: true, result: { text: 'sensitive-marker' } },
            { success: true, result: { callOnly: true } },
            { success: false, error: 'sensitive-marker' },
            { result: {} },
          ],
        },
        { mode: 'dynamic', selectedToolCount: 7 }
      ),
    },
    analysis: { isError: false },
  },
  ...overrides,
});

describe('Benchmark evidence-only reporting', () => {
  it('keeps runtime outcome, grade, and observed result counts independent without exposing payloads', () => {
    const result = synthetic();
    const receipt = Evidence.projectResult(result);
    expect(receipt).toMatchObject({
      outcome: 'blocked',
      evaluatorStatus: 'passed',
      source: 'request_ledger',
      submitted: 4,
      returned: 4,
      results: { completed: 1, failed: 1, callOnly: 1, unknown: 1 },
      configuredPermission: 'risk',
      approvalDecision: 'unknown',
      selectedTools: 7,
      elapsedMs: 120,
      responseMs: 100,
      usage: {
        status: 'partial',
        attempts: 2,
        completedRequests: 1,
        reportedRequests: 1,
        reportedTotals: { totalTokens: 11 },
        inputEstimate: 22,
        cost: 'unknown',
      },
    });
    expect(JSON.stringify(receipt)).not.toContain('sensitive-marker');
    expect(result.score).toBe(5);
    expect(result.status).toBe('passed');
  });

  it('does not assume absent response or recovered tool evidence is complete', () => {
    const result = synthetic();
    result.llmInteractionData.request.recovered = true;
    result.llmInteractionData.analysis.timeoutOccurred = true;
    const receipt = Evidence.projectResult(result);
    expect(receipt).toMatchObject({
      outcome: 'timed_out',
      evaluatorStatus: 'passed',
      source: 'recovered_unverified',
      submitted: null,
      returned: null,
      results: null,
      responseMs: null,
      elapsedMs: 120,
    });
    expect(Evidence.projectResult({ status: 'cancelled', duration: 0 })).toMatchObject({
      outcome: 'cancelled',
      elapsedMs: 0,
      responseMs: null,
      submitted: null,
      usage: { status: 'unknown', attempts: null },
    });
    expect(Evidence.projectResult({ status: 'failed' }).outcome).toBe('unknown');
    const recovered = synthetic();
    recovered.llmInteractionData.request.recovered = true;
    expect(Evidence.projectResult(recovered)).toMatchObject({
      outcome: 'unknown',
      source: 'recovered_unverified',
      responseMs: null,
      usage: { status: 'unknown' },
    });
    const legacy = { status: 'passed', llmInteractionData: { response: { responseTime: 12345 } } };
    expect(Evidence.projectResult(legacy)).toMatchObject({ outcome: 'unknown', responseMs: null });
  });

  it('does not add absent token fields, nor treat incomplete provider attempts as fully reported', () => {
    const framework = Object.create(window.LLMBenchmarkFramework.prototype);
    expect(
      framework.captureTokenUsage([
        {
          outcome: 'completed',
          tokenUsage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
          estimatedInputTokens: 1,
        },
        { outcome: 'failed', estimatedInputTokens: 2 },
      ])
    ).toMatchObject({ estimated: true, promptTokens: 3 });
    expect(framework.captureTokenUsage([{ outcome: 'completed', tokenUsage: {} }])).toBeNull();
    expect(
      Evidence.tokenUsage([
        { outcome: 'failed', tokenUsage: { promptTokens: -1, completionTokens: 2, totalTokens: 1 } },
      ])
    ).toMatchObject({
      status: 'unknown',
      reportedRequests: 0,
      reportedTotals: null,
    });
  });

  it('renders summary through Benchmark UI and aggregates/exports only bounded receipt metadata', () => {
    const result = synthetic();
    result.benchmarkEvidence = Evidence.projectResult(result);
    const ui = Object.create(window.BenchmarkUI.prototype);
    const node = document.createElement('div');
    node.innerHTML = ui.generateLLMInteractionDisplay({
      llmInteractionDataSummary: {
        requestProvider: 'fixture',
        requestModel: 'fixture',
        benchmarkEvidence: result.benchmarkEvidence,
      },
      benchmarkEvidence: result.benchmarkEvidence,
    });
    expect(node.textContent).toContain('Evaluator: Passed · Runtime: Blocked');
    expect(node.textContent).toContain('Call-only: 1');
    expect(node.textContent).toContain('Requests with usage: 1 / 2');
    expect(node.textContent).toContain('Billing cost: Unknown');
    expect(node.textContent).not.toContain('sensitive-marker');
    expect(ui.renderBenchmarkEvidence(null)).toContain('unknown');
    const generator = new window.BenchmarkReportGenerator();
    const legacy = {
      status: 'failed',
      llmInteractionData: { analysis: {}, response: { responseTime: 12345, tokenUsage: { totalTokens: 900 } } },
    };
    const run = { testSuiteResults: [{ testResults: [result, legacy] }] };
    const analysis = generator.generateLLMInteractionAnalysis(run);
    expect(analysis.summary).toMatchObject({
      averageResponseTime: 100,
      responseTimeCount: 1,
      totalTokensUsed: 11,
      usageCount: 1,
      successfulInteractions: 1,
      unassessedInteractions: 1,
      runtimeOutcomes: { blocked: 1, unknown: 1 },
    });
    const csv = generator.generateCSVReport(run);
    expect(csv).toContain('Provider usage coverage');
    expect(csv).toContain('"blocked","request_ledger","100","4","4","1","1","1","1"');
    expect(csv).not.toContain('sensitive-marker');
    const stats = new window.BenchmarkStatistics().calculatePerformanceStatistics([result, legacy]);
    expect(stats.tokenUsage).toMatchObject({ total: 11, reportedCount: 1, totalTests: 2 });
    expect(stats.responseTime).toMatchObject({ mean: 100, observedCount: 1, totalTests: 2 });
    const missing = new window.BenchmarkStatistics().calculatePerformanceStatistics([legacy]);
    expect(missing.duration).toMatchObject({ mean: null, observedCount: 0 });
    expect(missing.throughput.testsPerSecond).toBeNull();
  });
});

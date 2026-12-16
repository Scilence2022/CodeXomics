import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const REPORT_GENERATOR_PATH = path.join(process.cwd(), 'src/renderer/modules/BenchmarkReportGenerator.js');

function loadBenchmarkReportGenerator() {
  const source = fs.readFileSync(REPORT_GENERATOR_PATH, 'utf-8');
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return sandbox.window.BenchmarkReportGenerator;
}

describe('BenchmarkReportGenerator', () => {
  it('excludes skipped layouts from failure and partial-progress counts', () => {
    const generator = new (loadBenchmarkReportGenerator())();
    const testResults = [
      { status: 'skipped', success: false, actualResult: { tool_name: 'set_chatbox_layout' } },
      { status: 'failed', success: false },
    ];
    const results = { testSuiteResults: [{ testResults }] };
    expect(generator.generateScoreDistributionChart(results).data.values).toEqual([1, 0, 0, 0, 0]);
    expect(generator.generateTrendChart(results).data.values).toEqual([0]);
    expect(generator.assessErrorSeverity(results)).toMatchObject({ skipped: 1, failures: 1 });
    expect(generator.analyzeErrorRecovery(results)).toEqual({
      totalFailed: 1,
      failedWithPartialProgress: 0,
    });
  });

  it('retains the harness and model in CSV exports', () => {
    const generator = new (loadBenchmarkReportGenerator())();
    const results = {
      testSuiteResults: [
        {
          suiteName: 'Fixture',
          testResults: [
            {
              testId: 'fixture',
              testName: 'Quote "fixture"',
              success: true,
              score: 1,
              maxScore: 1,
              errors: [],
              warnings: [],
              llmInteractionData: { request: { provider: 'local', model: 'fixture-model' } },
            },
          ],
        },
      ],
    };
    const production = generator.generateCSVReport({
      ...results,
      harness: { run_id: 'p', harness_mode: 'production-parity' },
    });
    const oracle = generator.generateCSVReport({
      ...results,
      harness: { run_id: 'o', harness_mode: 'oracle-assisted' },
    });
    expect(production).toContain('"Run ID","Harness Mode","Provider","Model"');
    expect(production).toContain('"p","production-parity","local","fixture-model"');
    expect(production).toContain('"Quote ""fixture"""');
    expect(oracle).toContain('"o","oracle-assisted","local","fixture-model"');
  });

  it('generates suite analysis for setup failures with minimal stats', () => {
    const BenchmarkReportGenerator = loadBenchmarkReportGenerator();
    const generator = new BenchmarkReportGenerator();

    const analysis = generator.generateDetailedAnalysis({
      overallStats: {
        trendAnalysis: {},
        correlationAnalysis: { insights: [] },
      },
      testSuiteResults: [
        {
          suiteId: 'automatic_simple',
          suiteName: 'Automatic Simple',
          testResults: [],
          stats: { totalTests: 0, passedTests: 0, failedTests: 0, averageScore: 0 },
          error: "Blocked renderer require('fs') after security hardening",
        },
      ],
    });

    expect(analysis.testSuiteBreakdown).toHaveLength(1);
    expect(analysis.testSuiteBreakdown[0].summary.averageScore).toBe(0);
    expect(analysis.testSuiteBreakdown[0].strengths).not.toContain('Low error rate');
    expect(analysis.testSuiteBreakdown[0].weaknesses).toContain('High error rate');
    expect(analysis.categoryAnalysis.Other.testCount).toBe(0);
    expect(analysis.categoryAnalysis.Other.averageDuration).toBe(0);
  });

  it('filters LLM interaction analysis to failed interactions when requested', () => {
    const BenchmarkReportGenerator = loadBenchmarkReportGenerator();
    const generator = new BenchmarkReportGenerator();

    const benchmarkResults = {
      testSuiteResults: [
        {
          suiteId: 'automatic_simple',
          suiteName: 'Automatic Simple',
          testResults: [
            {
              testId: 'pass_01',
              testName: 'Passing test',
              success: true,
              status: 'passed',
              llmInteractionData: {
                testId: 'pass_01',
                request: { provider: 'openai', model: 'gpt-test' },
                response: { responseTime: 100, tokenUsage: { totalTokens: 10 } },
                analysis: { isError: false, confidence: 90 },
              },
            },
            {
              testId: 'error_01',
              testName: 'Errored interaction',
              success: false,
              status: 'failed',
              llmInteractionData: {
                testId: 'error_01',
                request: { provider: 'openai', model: 'gpt-test' },
                response: { responseTime: 200, tokenUsage: { totalTokens: 20 } },
                analysis: { isError: true, confidence: 0 },
              },
            },
            {
              testId: 'score_fail_01',
              testName: 'Failed evaluation',
              success: false,
              status: 'failed',
              llmInteractionData: {
                testId: 'score_fail_01',
                request: { provider: 'anthropic', model: 'claude-test' },
                response: { responseTime: 300, tokenUsage: { totalTokens: 30 } },
                analysis: { isError: false, confidence: 55 },
              },
            },
          ],
        },
      ],
    };

    const analysis = generator.generateLLMInteractionAnalysis(benchmarkResults, { failedOnly: true });

    expect(analysis.summary.totalInteractions).toBe(2);
    expect(analysis.summary.successfulInteractions).toBe(1);
    expect(analysis.summary.failedInteractions).toBe(1);
    expect(analysis.providerAnalysis.openai.interactions).toBe(1);
    expect(analysis.providerAnalysis.anthropic.interactions).toBe(1);
  });
});

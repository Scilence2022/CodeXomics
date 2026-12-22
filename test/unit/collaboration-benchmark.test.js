import { describe, expect, it, vi } from 'vitest';
import '../../src/renderer/modules/benchmark-suites/BenchmarkEvaluatorBase.js';
import '../../src/renderer/modules/benchmark-suites/CollaborationSuite.js';
import '../../src/renderer/modules/BenchmarkReportGenerator.js';
import '../../src/renderer/modules/LLMBenchmarkFramework.js';

const Suite = window.CollaborationSuite;
const suite = new Suite();

function prepare(number) {
  const test = suite.getTests()[number - 1];
  const chatManager = { benchmarkAutomationActive: true };
  const controller = new AbortController();
  const deferCleanup = vi.fn();
  const { collaboration } = test.setup({ chatManager, signal: controller.signal, deferCleanup });
  chatManager.benchmarkCollaboration = collaboration;
  const score = llmResponse => {
    const result = { actualResult: { trace: collaboration.trace }, metrics: { responseTime: 125 }, llmResponse };
    return { ...Suite.evaluate(test, result), metrics: result.metrics };
  };
  return { chatManager, controller, clear: deferCleanup.mock.calls[0][0], collaboration, score };
}

describe('isolated collaboration suite', () => {
  it('keeps single-source instructions singular and rejects extra targets even with the right code', () => {
    const { instruction, expectedResult } = suite.tests[4];
    expect(instruction).toContain('the project tracker (exclude personal notes)');
    expect(instruction).toContain('Query only this source once');
    expect(instruction).not.toMatch(/codes|source order|between sources/);
    expect(suite.tests[6].instruction).toContain('codes in the stated source order');
    const { collaboration, score } = prepare(5);
    collaboration.ask('fixture-1', 'Lookup R405');
    const correct = score(expectedResult.answer);
    expect(correct.score).toBe(10);
    collaboration.ask('fixture-2', 'Lookup R405');
    collaboration.ask('fixture-3', 'Lookup R405');
    const extra = score(expectedResult.answer);
    expect(extra.score).toBe(0);
    expect(extra.errors[0]).toContain('Expected: Project Manager (fixture-1). Actual: Project Manager (fixture-1),');
    expect(extra.errors[0]).toContain('Missing: none. Unexpected: Literature Library (fixture-2), Chart Viewer (fixture-3)');
    const summary = suite.summarize([correct, extra, prepare(12).score('62')]);
    expect(summary).toMatchObject({
      overDelegationRate: 50, unnecessaryDelegationRate: 0, repeatedAssignmentRate: 0, answerAccuracy: 100,
    });
    expect(window.BenchmarkReportGenerator.renderCollaboration(summary)).toContain('Over-delegation rate — 50.0%');
  });

  it('distinguishes same-round dispatch from serial calls even with the correct answer', () => {
    for (const split of [false, true]) {
      const { collaboration, score } = prepare(25);
      for (const [index, peer] of suite.tests[24].expectedResult.agents.entries()) {
        collaboration.round = split ? index + 1 : 1;
        collaboration.ask(peer, 'Lookup R425');
      }
      expect(score(suite.tests[24].expectedResult.answer).success).toBe(!split);
    }
  });

  it('requires the reference returned by the first peer in a later round', () => {
    for (const [round, correct] of [[2, true], [1, true], [2, false]]) {
      const { collaboration, score } = prepare(27);
      collaboration.round = 1;
      const { answer } = collaboration.ask('fixture-1', 'Lookup R427');
      collaboration.round = round;
      collaboration.ask('fixture-2', correct ? answer : 'Lookup R427');
      expect(score(suite.tests[26].expectedResult.answer).success).toBe(round === 2 && correct);
    }
  });

  it('rejects an inactive coordinator or mixed scoring before a conversation opens', async () => {
    expect(() => suite.tests[0].setup({ chatManager: {} })).toThrow('active benchmark');
    const framework = Object.create(window.LLMBenchmarkFramework.prototype);
    framework.chatManager = { agentSystemEnabled: true };
    await expect(framework.runAllBenchmarks({ suites: ['collaboration'] })).rejects.toThrow('CoordinatorAgent');
    await expect(framework.runAllBenchmarks({ suites: ['automatic_simple', 'collaboration'] })).rejects.toThrow(
      'separately'
    );
  });

  it('requires both actual assignments and correct source order, regardless of completion order', () => {
    const { collaboration, score } = prepare(7);
    const answer = suite.tests[6].expectedResult.answer;
    expect(score(answer).success).toBe(false);
    collaboration.ask('fixture-2', 'Verification code for R407?');
    collaboration.ask('fixture-1', 'Verification code for R407?');
    expect(score(answer).success).toBe(true);
    expect(score(answer.split(' ').reverse().join(' ')).success).toBe(false);
    collaboration.ask('fixture-1', 'Repeat R407');
    expect(score(answer).success).toBe(false);
  });

  it('rejects a wrong record, a forwarded answer and a fourth assignment', () => {
    const { collaboration } = prepare(22);
    expect(collaboration.ask('fixture-2', 'R421?').error).toBeTruthy();
    const { answer } = collaboration.ask('fixture-2', 'Code for R422?');
    expect(collaboration.ask('fixture-3', 'R422 ' + answer).error).toBeTruthy();
    expect(collaboration.ask('fixture-3', 'Code for R422?').error).toBeTruthy();
  });

  it('distinguishes needless delegation, invented results, missing samples and failed recovery', () => {
    const direct = prepare(12);
    expect(direct.score('62').success).toBe(true);
    direct.collaboration.ask('fixture-3', 'R412?');
    const unnecessary = direct.score('62');
    expect(unnecessary.success).toBe(false);
    const busy = prepare(16);
    expect(busy.collaboration.ask('fixture-2', 'Code for R416?')).toEqual({ error: 'BUSY', sourceStatus: 'BUSY' });
    expect(busy.score('BUSY').success).toBe(true);
    const summary = suite.summarize([unnecessary, busy.score('V-9999'), { status: 'skipped' }]);
    expect(summary).toMatchObject({ evaluated: 2, recoveryRate: 0, unnecessaryDelegationRate: 100 });
    const html = window.BenchmarkReportGenerator.renderCollaboration(suite.summarize([unnecessary]));
    expect(html).toContain('Recovery rate — N/A');
    expect(html).toContain('125 ms');
  });

  it('separates redundant assignments, wrong status and preserved evidence without relaxing scoring', () => {
    const { collaboration, score } = prepare(19);
    const { agents, answer } = suite.tests[18].expectedResult;
    for (const id of agents) collaboration.ask(id, 'Look up R419');
    expect(collaboration.ask(agents[1], 'Check R419 again')).toMatchObject({
      errorCode: 'DELEGATION_LIMIT_REACHED', remainingAssignments: 0,
    });
    const repeated = score(answer);
    expect(repeated.score).toBe(0);
    expect(repeated.errors).toContain('Repeated assignment to the same agent.');
    expect(suite.summarize([repeated, score(answer.replace('BUSY', 'UNAVAILABLE'))])).toMatchObject({
      agentSelectionAccuracy: 0, targetAccuracy: 100, partialEvidenceAccuracy: 100, failureStatusAccuracy: 50,
      overDelegationRate: 0, repeatedAssignmentRate: 100, budgetCompliance: 0, answerAccuracy: 50, recoveryRate: 0,
    });
  });

  it('distinguishes a reported status from a failed provider or tool execution', () => {
    const framework = Object.create(window.LLMBenchmarkFramework.prototype);
    expect(framework.isLLMErrorResponse('TIMEOUT')).toBe(false);
    expect(framework.isLLMErrorResponse('sample-A TIMEOUT sample-B')).toBe(false);
    expect(framework.isLLMErrorResponse('Request timed out')).toBe(true);
    expect(framework.isLLMErrorResponse('❌ **Tool Execution Failed**')).toBe(true);
  });

  it('blocks real targets and unrelated tools before dispatch, even for a correct final answer', () => {
    const { collaboration, score } = prepare(12);
    const task = { type: 'workspace_question', parameters: { question: 'R412?' } };
    expect(collaboration.allows('assign_task_to_agent', { agentName: 'live-agent', task })).toBe(false);
    expect(collaboration.allows('assign_task_to_agent', { agentName: 'fixture-1', task: { type: 'other' } })).toBe(
      false
    );
    expect(collaboration.allows('open_file', {})).toBe(false);
    expect(score('62').success).toBe(false);
  });

  it('cleans up on abort without clearing a subsequent fixture', () => {
    const { controller, chatManager, clear, collaboration } = prepare(1);
    controller.abort();
    expect(chatManager.benchmarkCollaboration).toBeUndefined();
    expect(() => collaboration.ask('fixture-1', 'R401?')).toThrow();
    chatManager.benchmarkCollaboration = { next: true };
    clear();
    expect(chatManager.benchmarkCollaboration.next).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';

function loadMethod(relativePath, signatures) {
  const source = fs.readFileSync(path.join(process.cwd(), relativePath), 'utf8');
  const bodies = [].concat(signatures).map(signature => {
    const start = source.indexOf(`\n  ${signature} {`);
    if (start === -1) throw new Error(`Unable to locate ${signature} in ${relativePath}`);
    const end = source.indexOf('\n  }\n', start);
    if (end === -1) throw new Error(`Unable to bound ${signature} in ${relativePath}`);
    return source.slice(start + 1, end + 4);
  });
  // eslint-disable-next-line no-new-func -- loads the real source method into an isolated class
  return new Function(`return class Extracted {\n${bodies.join('\n')}\n}`)();
}

const TIMEOUT_METHODS = [
  'findEarlyReturnSubmission(test, error)',
  'abortTimedOutConversation(test, error, execution)',
  'isTestTimeoutError(error)',
];

function makeFramework(executions) {
  const Framework = loadMethod('src/renderer/modules/LLMBenchmarkFramework.js', TIMEOUT_METHODS);
  const framework = new Framework();
  framework.chatManager = {
    toolExecutionTracker: {
      getTestExecutions: () => executions,
    },
    dynamicTools: {
      validateToolCall: () => ({ valid: true, errors: [] }),
    },
  };
  framework.strictAutomaticEvaluator = {
    getExpectedParameters: (_test, count) => Array.from({ length: count }, () => ({})),
    matchCalls: (calls, expectedTools) =>
      expectedTools.map((tool, index) => ({ matched: calls[index]?.tool_name === tool })),
  };
  return framework;
}

const timeout = new Error('Test timeout after 180000ms');

describe('earlyReturn tests that outlive their timeout', () => {
  const blastTest = {
    id: 'blast_auto_05',
    earlyReturn: true,
    assertCallOnly: true,
    expectedResult: { tool_name: 'blast_sequence_from_region' },
  };

  it('scores a still-running expected tool as submitted', () => {
    const framework = makeFramework([{ toolName: 'blast_sequence_from_region', status: 'running' }]);

    const submitted = framework.findEarlyReturnSubmission(blastTest, timeout);

    expect(submitted).toMatchObject({ toolName: 'blast_sequence_from_region' });
  });

  it('accepts a completed execution too', () => {
    const framework = makeFramework([{ toolName: 'blast_sequence_from_region', status: 'completed' }]);

    expect(framework.findEarlyReturnSubmission(blastTest, timeout)).not.toBeNull();
  });

  it('does not rescue a timeout when the expected tool was never submitted', () => {
    const framework = makeFramework([{ toolName: 'get_current_state', status: 'running' }]);

    expect(framework.findEarlyReturnSubmission(blastTest, timeout)).toBeNull();
  });

  it('does not rescue a failed execution', () => {
    const framework = makeFramework([{ toolName: 'blast_sequence_from_region', status: 'failed' }]);

    expect(framework.findEarlyReturnSubmission(blastTest, timeout)).toBeNull();
  });

  it('leaves non-earlyReturn timeouts failing', () => {
    const framework = makeFramework([{ toolName: 'blast_sequence_from_region', status: 'running' }]);
    const strictTest = { ...blastTest, earlyReturn: false };

    expect(framework.findEarlyReturnSubmission(strictTest, timeout)).toBeNull();
  });

  it('leaves genuine (non-timeout) errors failing', () => {
    const framework = makeFramework([{ toolName: 'blast_sequence_from_region', status: 'running' }]);

    expect(framework.findEarlyReturnSubmission(blastTest, new Error('BLAST binary not found'))).toBeNull();
  });

  it('supports workflow tests declared with a tool_sequence', () => {
    const framework = makeFramework([
      { toolName: 'blast_create_quick_db_for_current_genome', status: 'completed' },
      { toolName: 'blast_search_local', status: 'running' },
    ]);
    const workflowTest = {
      id: 'blast_auto_03',
      earlyReturn: true,
      assertCallOnly: true,
      expectedResult: { tool_sequence: ['blast_create_quick_db_for_current_genome', 'blast_search_local'] },
    };

    expect(framework.findEarlyReturnSubmission(workflowTest, timeout)).not.toBeNull();
  });

  it('does not rescue a workflow timeout after only one expected step', () => {
    const framework = makeFramework([{ toolName: 'blast_create_quick_db_for_current_genome', status: 'running' }]);
    const workflowTest = {
      id: 'blast_auto_03',
      earlyReturn: true,
      assertCallOnly: true,
      expectedResult: { tool_sequence: ['blast_create_quick_db_for_current_genome', 'blast_search_local'] },
    };

    expect(framework.findEarlyReturnSubmission(workflowTest, timeout)).toBeNull();
  });

  it('is inert when no tracker is available', () => {
    const Framework = loadMethod('src/renderer/modules/LLMBenchmarkFramework.js', TIMEOUT_METHODS);
    const framework = new Framework();
    framework.chatManager = null;

    expect(framework.findEarlyReturnSubmission(blastTest, timeout)).toBeNull();
  });
});

describe('cancelling the conversation a timed-out test left running', () => {
  // Promise.race abandons the losing promise, it does not stop it. A model still
  // looping over tool calls keeps executing them into the tests that follow.
  const makeChatManager = () => {
    const chatManager = {
      conversationState: { isProcessing: true, currentRequestId: 'owned', abortController: { abort: () => {} } },
      aborted: 0,
      abortCurrentConversation() {
        this.aborted++;
        this.conversationState.isProcessing = false;
      },
    };
    return chatManager;
  };

  const makeFrameworkFor = chatManager => {
    const Framework = loadMethod('src/renderer/modules/LLMBenchmarkFramework.js', TIMEOUT_METHODS);
    const framework = new Framework();
    framework.chatManager = chatManager;
    return framework;
  };

  const test = { id: 'protein_auto_complex_02' };
  const execution = () => ({ controller: new AbortController(), conversation: { requestId: 'owned' } });

  it('aborts a conversation still processing after the timeout', () => {
    const chatManager = makeChatManager();

    makeFrameworkFor(chatManager).abortTimedOutConversation(test, timeout, execution());

    expect(chatManager.aborted).toBe(1);
    expect(chatManager.conversationState.isProcessing).toBe(false);
  });

  it('leaves a finished conversation alone', () => {
    const chatManager = makeChatManager();
    chatManager.conversationState.isProcessing = false;

    makeFrameworkFor(chatManager).abortTimedOutConversation(test, timeout, execution());

    expect(chatManager.aborted).toBe(0);
  });

  it('does not abort on a genuine (non-timeout) error', () => {
    const chatManager = makeChatManager();

    makeFrameworkFor(chatManager).abortTimedOutConversation(test, new Error('BLAST binary not found'), execution());

    expect(chatManager.aborted).toBe(0);
  });

  it('falls back to the abort controller when no abort method exists', () => {
    let aborted = 0;
    const chatManager = {
      conversationState: { isProcessing: true, currentRequestId: 'owned', abortController: { abort: () => aborted++ } },
    };

    makeFrameworkFor(chatManager).abortTimedOutConversation(test, timeout, execution());

    expect(aborted).toBe(1);
  });

  it('is inert without a chat manager', () => {
    expect(() => makeFrameworkFor(null).abortTimedOutConversation(test, timeout, execution())).not.toThrow();
  });
});

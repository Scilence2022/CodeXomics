import { describe, expect, it } from 'vitest';
import TurnRecovery from '../../src/renderer/modules/chat/services/TurnRecovery.js';

describe('terminal recovery notice', () => {
  it('reports suppression without asserting user intent or that prior calls did not run', () => {
    const state = {
      originalMessage: 'Update the display',
      protocolRecoveryAttempts: 2,
      records: [{ tool: 'neutral_view', status: 'success' }],
    };
    const chat = {
      requestRequiresToolExecutionAnywhere: () => true,
      getOutstandingRequestSteps: () => [{ capability: 'display' }],
    };
    const decision = TurnRecovery.getModelTurnRecoveryDecision(
      chat,
      {
        text: '',
        toolCalls: [],
        hasToolCallIntent: true,
        invalidToolCalls: [],
        suppressedToolCalls: [
          { tool_name: 'neutral_view', reason: 'Model did not find explicit intent for the proposed change' },
        ],
      },
      state,
      5,
      20
    );

    expect(decision.action).toBe('fail');
    expect(decision.reason).toBe('the proposed action did not match a clear request to execute it');
    expect(decision.finalResponse).toContain('The application withheld one or more proposed tool calls.');
    expect(decision.finalResponse).toContain('Earlier calls may have run; requested completion is not verified.');
    expect(decision.finalResponse).toContain('Unverified requested step(s): display.');
    expect(decision.finalResponse).not.toContain('request to execute them was not clear');
    expect(state.protocolRecoveryAttempts).toBe(2);
    expect(state.records).toEqual([{ tool: 'neutral_view', status: 'success' }]);
  });
});

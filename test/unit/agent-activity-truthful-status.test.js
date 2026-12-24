import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const AgentActivityView = require('../../src/renderer/modules/chat/services/AgentActivityView');

function fixture() {
  document.body.innerHTML = '<div id="chatMessages"></div>';
  return {
    addToEvolutionData: vi.fn(),
    conversationState: { currentRequestId: 'neutral-turn' },
    getAgentIcon: () => '◆',
    formatAgentResult: () => '<span>Neutral receipt</span>',
  };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('Legacy agent activity status is not fabricated', () => {
  it('does not turn a selection into a completed execution on a timer', () => {
    vi.useFakeTimers();
    const chat = fixture();
    AgentActivityView.addAgentDecisionMessage(chat, 'Test agent', 'neutral_operation', 'Selected');
    const status = document.querySelector('.agent-decision .status-text');
    expect(status.textContent).toContain('execution unverified');
    vi.advanceTimersByTime(60000);
    expect(status.textContent).toContain('execution unverified');
    expect(document.querySelector('.agent-decision .status-dot.completed')).toBeNull();
    expect(chat.addToEvolutionData).toHaveBeenCalledOnce();
  });

  it.each([
    [{ success: true }, 'Reported success', true],
    [{ success: false }, 'Reported failure', false],
    [{ value: 1 }, 'Outcome not verified', false],
    ['returned text', 'Outcome not verified', false],
  ])('reports only a known boolean result status', (receipt, label, completed) => {
    const chat = fixture();
    AgentActivityView.addAgentExecutionResult(chat, 'Test agent', 'neutral_operation', receipt, 5);
    expect(document.querySelector('.agent-result .status-text').textContent).toBe(label);
    expect(Boolean(document.querySelector('.agent-result .status-dot.completed'))).toBe(completed);
  });
});

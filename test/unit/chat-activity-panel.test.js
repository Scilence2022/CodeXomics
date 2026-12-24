/**
 * The activity panel (formerly "AI Thinking Process") groups each round into a
 * collapsible block and collapses itself to a summary line when the request
 * finishes. These tests cover the grouping, the summaries, the failure
 * exemption that keeps detail on screen when it matters, the compact detail
 * level, and manual header expand/collapse without mutating the auto-collapse
 * setting.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import '../../src/renderer/modules/chat/services/UIService.js';
import ChatManager from '../../src/renderer/modules/ChatManager.js';
import RuntimeReceipt from '../../src/renderer/modules/chat/services/RuntimeReceipt.js';

describe('activity panel', () => {
  let cm;
  let settings;

  beforeEach(() => {
    document.body.innerHTML = '<div id="chatMessages"></div>';

    settings = {};
    cm = Object.create(ChatManager.prototype);
    cm.showThinkingProcess = true;
    cm.autoScrollToBottom = false;
    cm.showTimestamps = false;
    cm.activityDetailLevel = 'detailed';
    cm.activityAutoCollapse = true;
    cm.activityRoundState = null;
    cm.activityTotals = { rounds: 0, tools: 0, failures: 0 };
    cm.activityPanelElement = null;
    cm.activityPanelSeq = 0;
    cm.conversationState = { currentRequestId: 'req1', startTime: Date.now() };
    // A finalized UI element alone isn't proof of a completed request. Seed
    // actual terminal evidence for these success-presentation fixtures.
    cm.runtimeReceipt = new RuntimeReceipt('req1', 'chatbox', 'risk');
    cm.runtimeReceipt.finish('completed', 'final_response');
    cm.addToEvolutionData = vi.fn();
    cm.chatBoxSettingsManager = {
      setSetting: vi.fn((key, value) => {
        settings[key] = value;
      }),
    };
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  const panel = () => document.querySelector('.thinking-process');
  const rounds = () => [...document.querySelectorAll('.activity-round')];

  it('removes the history modal Escape listener after every close', () => {
    cm.configManager = {
      getChatHistory: () => [{ sender: 'user', message: 'test', timestamp: new Date().toISOString() }],
    };
    cm.formatMessage = message => message;
    cm.services = { ui: new window.UIService(null, cm) };
    const close = vi.spyOn(cm, 'closeChatHistoryModal');
    for (let i = 0; i < 3; i++) {
      cm.showChatHistoryModal();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(document.getElementById('chatHistoryModal')).toBeNull();
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(close).toHaveBeenCalledTimes(3);
  });

  describe('round grouping', () => {
    it('routes steps into the round group that is currently open', () => {
      cm.addThinkingMessage('preamble');

      cm.beginActivityRound(1, 20);
      cm.updateThinkingMessage('first round step');
      cm.beginActivityRound(2, 20);
      cm.updateThinkingMessage('second round step');

      expect(rounds()).toHaveLength(2);
      expect(rounds()[0].textContent).toContain('first round step');
      expect(rounds()[0].textContent).not.toContain('second round step');
      expect(rounds()[1].textContent).toContain('second round step');
    });

    it('keeps pre-round steps in the panel body rather than a round group', () => {
      cm.addThinkingMessage('starting request processing');
      cm.updateThinkingMessage('context info');

      expect(rounds()).toHaveLength(0);
      expect(panel().querySelector('.thinking-content').textContent).toContain('context info');
    });

    it('creates the panel when a round starts without one', () => {
      expect(panel()).toBeNull();

      cm.beginActivityRound(1, 20);

      expect(panel()).not.toBeNull();
      expect(rounds()).toHaveLength(1);
    });

    it('collapses a finished round into a summary naming its tools', () => {
      cm.addThinkingMessage('');
      cm.beginActivityRound(1, 20);
      cm.noteActivityRoundTools(['blast_search']);
      cm.noteActivityRoundOutcome(1, 0);
      cm.closeActivityRound();

      const round = rounds()[0];
      expect(round.open).toBe(false);
      expect(round.querySelector('summary').textContent).toContain('Round 1');
      expect(round.querySelector('summary').textContent).toContain('blast_search');
      expect(round.querySelector('summary').textContent).toContain('✅');
    });

    it('leaves a round with a failed tool expanded and flagged', () => {
      cm.addThinkingMessage('');
      cm.beginActivityRound(1, 20);
      cm.noteActivityRoundTools(['blast_export_results']);
      cm.noteActivityRoundOutcome(0, 1);
      cm.closeActivityRound();

      const round = rounds()[0];
      expect(round.open).toBe(true);
      expect(round.classList.contains('activity-round-failed')).toBe(true);
      expect(round.querySelector('summary').textContent).toContain('1 failed');
    });

    it('truncates a long tool list in the round summary', () => {
      cm.addThinkingMessage('');
      cm.beginActivityRound(1, 20);
      cm.noteActivityRoundTools(['a', 'b', 'c', 'd', 'e']);
      cm.closeActivityRound();

      expect(rounds()[0].querySelector('summary').textContent).toContain('a, b, c +2 more');
    });
  });

  describe('completion summary', () => {
    it.each([
      ['unknown', null, 'Outcome unverified'],
      ['blocked', 'approval_required', 'Blocked'],
      ['cancelled', 'user_cancelled', 'Cancelled'],
    ])('does not report a %s turn as completed', (status, code, label) => {
      cm.runtimeReceipt = code ? new RuntimeReceipt('req1', 'chatbox', 'risk') : null;
      if (code) cm.runtimeReceipt.finish(status, code);
      cm.addThinkingMessage('');
      cm.finalizeCurrentThinkingProcess('req1');
      expect(panel().dataset.runtimeStatus).toBe(status);
      expect(panel().querySelector('.activity-summary').textContent).toContain(label);
      expect(panel().querySelector('.activity-status').classList.contains('fa-check-circle')).toBe(false);
      expect(panel().classList.contains('activity-collapsed')).toBe(false);
    });

    it('reports rounds, tools, and elapsed time, then collapses', () => {
      cm.addThinkingMessage('');
      cm.beginActivityRound(1, 20);
      cm.noteActivityRoundTools(['blast_search', 'blast_filter_results']);
      cm.noteActivityRoundOutcome(2, 0);

      cm.finalizeCurrentThinkingProcess('req1');

      const summary = document.querySelector('.activity-summary').textContent;
      expect(summary).toContain('1 round');
      expect(summary).toContain('2 tools');
      expect(document.querySelector('.thinking-process').classList.contains('activity-collapsed')).toBe(true);
      expect(document.querySelector('.thinking-header').getAttribute('aria-expanded')).toBe('false');
    });

    it('stays expanded and flags the panel when a tool failed', () => {
      cm.addThinkingMessage('');
      cm.beginActivityRound(1, 20);
      cm.noteActivityRoundTools(['blast_export_results']);
      cm.noteActivityRoundOutcome(0, 1);

      cm.finalizeCurrentThinkingProcess('req1');

      const finished = document.querySelector('.thinking-process');
      expect(finished.classList.contains('activity-collapsed')).toBe(false);
      expect(finished.classList.contains('activity-failed')).toBe(true);
      expect(document.querySelector('.activity-summary').textContent).toContain('1 failed');
      expect(finished.querySelector('.activity-status').classList.contains('fa-exclamation-circle')).toBe(true);
    });

    it('honours the auto-collapse setting being off', () => {
      cm.activityAutoCollapse = false;
      cm.addThinkingMessage('');
      cm.beginActivityRound(1, 20);

      cm.finalizeCurrentThinkingProcess('req1');

      expect(document.querySelector('.thinking-process').classList.contains('activity-collapsed')).toBe(false);
    });

    it('removes the panel when hideThinkingAfterConversation is on', () => {
      vi.useFakeTimers();
      cm.hideThinkingAfterConversation = true;
      cm.addThinkingMessage('');
      cm.beginActivityRound(1, 20);

      cm.finalizeCurrentThinkingProcess('req1');
      vi.advanceTimersByTime(600);

      expect(document.querySelector('.thinking-process')).toBeNull();
      vi.useRealTimers();
    });

    it('keeps the panel when hideThinkingAfterConversation is off', () => {
      vi.useFakeTimers();
      cm.hideThinkingAfterConversation = false;
      cm.addThinkingMessage('');
      cm.beginActivityRound(1, 20);

      cm.finalizeCurrentThinkingProcess('req1');
      vi.advanceTimersByTime(600);

      expect(document.querySelector('.thinking-process')).not.toBeNull();
      vi.useRealTimers();
    });

    it('seals the open round so its summary is filled in', () => {
      cm.addThinkingMessage('');
      cm.beginActivityRound(1, 20);
      cm.noteActivityRoundTools(['blast_search']);

      cm.finalizeCurrentThinkingProcess('req1');

      expect(rounds()[0].querySelector('summary').textContent).toContain('blast_search');
      expect(cm.activityRoundState).toBeNull();
    });
  });

  // The benchmark runner calls sendToLLM() directly instead of going through
  // startConversation(), so there is no request id to scope panel lookups by for
  // the whole run. Steps have to keep landing in the panel that is open at the
  // bottom of the transcript, not the first one ever created.
  describe('requests with no conversation id (benchmark runs)', () => {
    const panels = () => [...document.querySelectorAll('.thinking-process')];
    let clock;

    beforeEach(() => {
      cm.conversationState = { currentRequestId: null, startTime: Date.now() };
      // Move the clock on between calls, the way a real run does across LLM
      // round trips. Panels opened inside one tick share a timestamp, which
      // would let a timestamp-keyed lookup find the right panel by luck.
      let tick = 1_700_000_000_000;
      clock = vi.spyOn(Date, 'now').mockImplementation(() => (tick += 1000));
    });

    afterEach(() => clock.mockRestore());

    it('appends steps to the newest panel, not the oldest', () => {
      cm.addThinkingMessage('test progress');
      cm.addThinkingMessage('llm request');
      cm.updateThinkingMessage('response received');

      expect(panels()).toHaveLength(2);
      expect(panels()[0].textContent).toContain('test progress');
      expect(panels()[0].textContent).not.toContain('response received');
      expect(panels()[1].textContent).toContain('response received');
    });

    it('gives each panel its own id so same-tick panels do not replace each other', () => {
      // Two panels inside one millisecond — back-to-back narration between
      // awaits. Keying the id off the clock made the second panel reuse the
      // first one's id, and opening it deleted the first along with its steps.
      clock.mockReturnValue(1_700_000_000_000);

      cm.addThinkingMessage('first');
      cm.addThinkingMessage('second');

      const ids = panels().map(p => p.id);
      expect(panels()).toHaveLength(2);
      expect(new Set(ids).size).toBe(2);
      // The benchmark sweeps stale panels with this prefix between tests.
      expect(ids.every(id => id.startsWith('thinkingProcess_'))).toBe(true);
    });

    it('routes steps into the open round of the newest panel', () => {
      cm.addThinkingMessage('earlier test');
      cm.addThinkingMessage('current test');
      cm.beginActivityRound(1, 20);
      cm.updateThinkingMessage('round step');

      expect(rounds()).toHaveLength(1);
      expect(panels()[1].contains(rounds()[0])).toBe(true);
      expect(panels()[0].textContent).not.toContain('round step');
    });

    it('starts a fresh panel after the transcript is cleared between tests', () => {
      cm.addThinkingMessage('previous test');
      cm.configManager = { clearChatHistory: vi.fn() };
      cm.clearChat();

      cm.updateThinkingMessage('next test');

      expect(cm.activityPanelElement).not.toBeNull();
      expect(panels()).toHaveLength(1);
      expect(panels()[0].textContent).toContain('next test');
    });
  });

  describe('detail level', () => {
    it('drops verbose steps when compact but still records them', () => {
      cm.activityDetailLevel = 'compact';
      cm.addThinkingMessage('');
      cm.beginActivityRound(1, 20);

      cm.updateThinkingMessage('Sending request to LLM...', { verbose: true });
      cm.updateThinkingMessage('Execution completed: 1 successful, 0 failed');

      const text = panel().textContent;
      expect(text).not.toContain('Sending request to LLM');
      expect(text).toContain('Execution completed');

      // The full trace still reaches Evolution, so export and the detailed
      // level are never missing steps the compact view skipped.
      const recorded = cm.addToEvolutionData.mock.calls.map(([entry]) => entry);
      const verboseEntry = recorded.find(e => String(e.content).includes('Sending request to LLM'));
      expect(verboseEntry).toBeDefined();
      expect(verboseEntry.visible).toBe(false);
      expect(verboseEntry.metadata.verbose).toBe(true);
    });

    it('renders verbose steps when detailed', () => {
      cm.activityDetailLevel = 'detailed';
      cm.addThinkingMessage('');
      cm.beginActivityRound(1, 20);

      cm.updateThinkingMessage('Sending request to LLM...', { verbose: true });

      expect(panel().textContent).toContain('Sending request to LLM');
    });
  });

  describe('header toggle', () => {
    it('expands a collapsed panel on click', () => {
      cm.addThinkingMessage('');
      cm.finalizeCurrentThinkingProcess('req1');
      const finished = document.querySelector('.thinking-process');
      expect(finished.classList.contains('activity-collapsed')).toBe(true);

      finished.querySelector('.thinking-header').click();

      expect(finished.classList.contains('activity-collapsed')).toBe(false);
      expect(finished.querySelector('.activity-chevron').classList.contains('fa-chevron-down')).toBe(true);
    });

    it('does not disable auto-collapse when a finished panel is manually expanded', () => {
      cm.addThinkingMessage('');
      cm.finalizeCurrentThinkingProcess('req1');

      document.querySelector('.thinking-process .thinking-header').click();

      expect(cm.activityAutoCollapse).toBe(true);
      expect(cm.chatBoxSettingsManager.setSetting).not.toHaveBeenCalled();
      expect(settings.activityAutoCollapse).toBeUndefined();

      cm.conversationState = { currentRequestId: 'req2', startTime: Date.now() };
      cm.runtimeReceipt = new RuntimeReceipt('req2', 'chatbox', 'risk');
      cm.runtimeReceipt.finish('completed', 'final_response');
      cm.addThinkingMessage('');
      cm.finalizeCurrentThinkingProcess('req2');

      const panels = document.querySelectorAll('.thinking-process');
      expect(panels).toHaveLength(2);
      expect(panels[0].classList.contains('activity-collapsed')).toBe(false);
      expect(panels[1].classList.contains('activity-collapsed')).toBe(true);
    });

    it('does not collapse the whole panel when a round group is toggled', () => {
      cm.addThinkingMessage('');
      cm.beginActivityRound(1, 20);
      cm.noteActivityRoundTools(['blast_search']);
      cm.closeActivityRound();

      rounds()[0].querySelector('summary').click();

      expect(panel().classList.contains('activity-collapsed')).toBe(false);
      expect(cm.chatBoxSettingsManager.setSetting).not.toHaveBeenCalled();
    });

    it('does not persist a toggle made while the request is still running', () => {
      cm.addThinkingMessage('');

      panel().querySelector('.thinking-header').click();

      expect(panel().classList.contains('activity-collapsed')).toBe(true);
      expect(cm.chatBoxSettingsManager.setSetting).not.toHaveBeenCalled();
      expect(cm.activityAutoCollapse).toBe(true);
    });
  });

  describe('duration formatting', () => {
    it('scales the unit to the magnitude', () => {
      expect(cm.formatActivityDuration(940)).toBe('940ms');
      expect(cm.formatActivityDuration(12400)).toBe('12.4s');
      expect(cm.formatActivityDuration(125000)).toBe('2m 05s');
      expect(cm.formatActivityDuration(-1)).toBe('');
    });

    it('carries a rounded-up remainder into the minute instead of printing 60s', () => {
      expect(cm.formatActivityDuration(119600)).toBe('2m 00s');
      expect(cm.formatActivityDuration(179800)).toBe('3m 00s');
      expect(cm.formatActivityDuration(119400)).toBe('1m 59s');
    });
  });
});

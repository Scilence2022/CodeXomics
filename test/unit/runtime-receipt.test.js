import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
import RuntimeReceipt from '../../src/renderer/modules/chat/services/RuntimeReceipt.js';
const require = createRequire(import.meta.url);
const { createAgentLoopHarness, openAiToolCall } = require('../helpers/agent-loop-harness.js');

describe('local runtime receipt contract', () => {
  it('projects only verified catalog IDs and finite status metadata, caps records and copies snapshots', () => {
    const receipt = new RuntimeReceipt('turn-neutral', 'chatbox', 'risk');
    receipt.begin('selected', 2, 'enabled', 10);
    receipt.round(1);
    const source = {
      dynamicTools: {
        toolsByName: new Map([
          ['list_skills', {}],
          ['list_plugins', {}],
          ['assign_task_to_agent', {}],
          ['neutral_marker', {}],
        ]),
      },
      lastSystemPromptMetadata: { selectedTools: [{ name: 'verified_extension', source: 'plugin' }] },
    };
    const make = (tool, status, extra = {}) => ({
      tool,
      status,
      parameters: { token: 'private-input' },
      resultSummary: { text: 'private-output' },
      error: 'private-error',
      updatedAt: '2026-12-24T12:00:00.000Z',
      ...extra,
    });
    const records = [
      ...Array.from({ length: 105 }, () => make('neutral_marker', 'queued')),
      make('list_skills', 'success'),
      make('list_plugins', 'failed'),
      make('assign_task_to_agent', 'blocked'),
      make('verified_extension', 'success'),
      make('arbitrary-private-model-value', 'suppressed'),
      make('neutral_marker', 'success', { resultSummary: { callOnly: true, executed: false } }),
    ];
    receipt.ledger(records, source);
    const snap = receipt.snapshot();
    expect(snap.records).toHaveLength(100);
    expect(snap.omittedCount).toBe(11);
    expect(snap.totals).toMatchObject({ pending: 105, completed: 2, failed: 1, blocked: 2, unknown: 1 });
    expect(snap.records.slice(-6).map(x => [x.domain, x.status])).toEqual([
      ['skill', 'completed'],
      ['plugin', 'failed'],
      ['multi_agent', 'blocked'],
      ['plugin', 'completed'],
      ['chatbox', 'blocked'],
      ['chatbox', 'unknown'],
    ]);
    expect(JSON.stringify(snap)).not.toMatch(
      /private-input|private-output|private-error|arbitrary-private-model-value/
    );
    snap.records[0].status = 'failed';
    expect(receipt.snapshot().records[0].status).toBe('pending');
    receipt.finish('cancelled', 'user_cancelled');
    expect(receipt.snapshot().totals).toMatchObject({ pending: 0, running: 0, unknown: 106 });
    expect(receipt.snapshot().records.every(record => record.status !== 'pending')).toBe(true);
  });

  it('classifies exact stop evidence without retaining arbitrary reasons', () => {
    expect(RuntimeReceipt.turnOutcome('action approval declined')).toEqual(['cancelled', 'approval_declined']);
    expect(RuntimeReceipt.turnOutcome('non-retryable tool execution exception')).toEqual([
      'failed',
      'execution_failure',
    ]);
    expect(RuntimeReceipt.turnOutcome('tool execution policy')).toEqual(['blocked', 'tool_policy']);
    expect(RuntimeReceipt.turnOutcome('final conversational response')).toEqual(['completed', 'final_response']);
    expect(RuntimeReceipt.turnOutcome('arbitrary private error')).toEqual(['unknown', 'termination_unclassified']);
    const receipt = new RuntimeReceipt('neutral', 'chatbox', 'risk');
    receipt.approval('pending', 1);
    receipt.finish('cancelled', 'user_cancelled');
    expect(receipt.snapshot().approval.status).toBe('unknown');
  });
});

describe('real request loop observation (neutral scripted provider)', () => {
  it('distinguishes the actual pending approval and decline from an executed action', async () => {
    const name = 'set_panel_layout';
    let duringReview;
    const harness = createAgentLoopHarness({
      config: { 'chatboxSettings.toolPermissionMode': 'ask' },
      advertisedTools: [name],
      responses: [openAiToolCall(name, { panel: 'chatbox', position: 'left' })],
      tools: { [name]: () => ({ success: true }) },
      approveActions() {
        duringReview = harness.chatManager.getRuntimeReceipt();
        return false;
      },
    });
    await harness.send('Move ChatBox to the left.');
    expect(duringReview).toMatchObject({
      status: 'awaiting_approval',
      approval: { status: 'pending', count: 1 },
      permissionMode: 'ask',
      totals: { pending: 1 },
    });
    expect(harness.toolCalls).toEqual([]);
    expect(harness.chatManager.getRuntimeReceipt()).toMatchObject({
      status: 'cancelled',
      stopCode: 'approval_declined',
      approval: { status: 'declined', count: 1 },
      totals: { cancelled: 1, pending: 0, completed: 0 },
    });
  });

  it('observes actual response and lookup receipts without sending private data through the DTO', async () => {
    const name = 'get_working_directory';
    const harness = createAgentLoopHarness({
      advertisedTools: [name],
      responses: [openAiToolCall(name, {}), 'Directory lookup ended.'],
      tools: { [name]: () => ({ success: true, directory: 'private-path-marker' }) },
    });
    const event = vi.fn();
    window.addEventListener('codexomics:runtime-receipt', event);
    try {
      await harness.send('What is my working directory?');
      const receipt = harness.chatManager.getRuntimeReceipt();
      expect(receipt.status).toBe('completed');
      expect(receipt.stopCode).toMatch(/final_response|verified_completion/);
      expect(receipt.totals.completed).toBe(1);
      expect(receipt.records[0]).toMatchObject({ name, status: 'completed', domain: 'chatbox' });
      expect(receipt.endedAt).toBeTruthy();
      expect(JSON.stringify(receipt)).not.toContain('private-path-marker');
      expect(event).toHaveBeenCalled();
      expect(event.mock.calls.every(([e]) => e.detail == null)).toBe(true);
    } finally {
      window.removeEventListener('codexomics:runtime-receipt', event);
    }
  });

  it('does not confuse an unconfigured provider or an unobserved direct send with completion', async () => {
    const harness = createAgentLoopHarness({ responses: ['Not used.'] });
    harness.chatManager.llmConfigManager.isConfigured = () => false;
    await harness.send('Check status.');
    expect(harness.chatManager.getRuntimeReceipt()).toMatchObject({
      status: 'blocked',
      stopCode: 'provider_unconfigured',
    });
    const direct = createAgentLoopHarness({ responses: ['Observed response in direct diagnostic.'] });
    await direct.sendRaw('Check status.');
    expect(direct.chatManager.getRuntimeReceipt()).toBeNull();
  });

  it('rejects old ledger updates after cancellation/new turn and clears receipt on reset', () => {
    const { chatManager: cm } = createAgentLoopHarness({ advertisedTools: ['get_working_directory'] });
    cm.clearPendingAttachments = vi.fn();
    cm.startConversation('chatbox');
    const firstId = cm.conversationState.currentRequestId;
    const oldLedger = cm.createToolExecutionState('private original', firstId);
    cm.recordToolExecutionState(oldLedger, { tool_name: 'get_working_directory', parameters: {} }, 'queued');
    cm.abortCurrentConversation();
    expect(cm.getRuntimeReceipt()).toMatchObject({ status: 'cancelled', totals: { pending: 0, unknown: 1 } });
    cm.startConversation('programmatic');
    const newId = cm.conversationState.currentRequestId;
    cm.updateToolExecutionStateRecord(oldLedger, oldLedger.records[0].id, { status: 'success' });
    expect(cm.getRuntimeReceipt()).toMatchObject({
      turnId: newId,
      source: 'programmatic',
      status: 'pending',
      records: [],
    });
    cm.endConversation(newId);
    expect(cm.getRuntimeReceipt()).toMatchObject({ status: 'unknown', stopCode: 'no_terminal_evidence' });
    cm.resetChatDisplay();
    expect(cm.getRuntimeReceipt()).toBeNull();
  });
});

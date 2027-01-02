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

  it('copies only neutral preference observation and bounded confirmation summaries', () => {
    const preference = {
      state: 'saved',
      notification: 'sent_unverified',
      observedAt: '2026-12-25T00:00:00.000Z',
      privateValue: 'secret-marker',
    };
    const receipt = new RuntimeReceipt('neutral', 'chatbox', 'ask', preference);
    preference.state = 'save_failed';
    receipt.approval('pending', 1);
    receipt.approval('pending', 1);
    receipt.approval('declined', 1);
    const first = receipt.snapshot();
    expect(first.preferenceObservation).toEqual({
      state: 'saved',
      notification: 'sent_unverified',
      observedAt: '2026-12-25T00:00:00.000Z',
    });
    expect(first.confirmationObservations.map(({ status, count }) => [status, count])).toEqual([
      ['pending', 1],
      ['declined', 1],
    ]);
    expect(JSON.stringify(first)).not.toContain('secret-marker');
    for (let i = 0; i < 30; i++) receipt.approval('pending', i + 2);
    const snapshot = receipt.snapshot();
    expect(snapshot.confirmationObservations).toHaveLength(24);
    expect(snapshot.omittedConfirmationObservations).toBe(8);
    expect(snapshot.approval).toEqual({ status: 'pending', count: 31 });
    expect(
      RuntimeReceipt.preferenceObservation({ state: 'private', observedAt: 'private', notification: 'private' })
    ).toEqual({ state: 'unknown', observedAt: null, notification: 'unknown' });
  });

  it('bounds provider and round metadata, records only observed counts, and discards private details', () => {
    const receipt = new RuntimeReceipt('neutral', 'chatbox', 'risk');
    for (let i = 1; i <= 103; i++) {
      receipt.round(i);
      receipt.response(
        i,
        {
          stopReason: i === 103 ? 'length' : 'unrecognized-private-stop',
          toolCalls: [{ parameters: 'private-parameter' }],
          invalidToolCalls: [{ raw: 'private-invalid' }],
          suppressedToolCalls: [{ reason: 'private-suppression' }],
          text: 'private-text',
          reasoningText: 'private-reasoning',
        },
        i
      );
      receipt.providerRequest(i, null, {
        provider: 'neutral-provider',
        model: i === 103 ? 'https://example.test/private-model' : 'neutral-model',
        streaming: true,
        outcome: 'completed',
        durationMs: i,
        tokenUsage: { promptTokens: 5, completionTokens: 0, totalTokens: 5 },
        request: 'private-payload',
        toolNames: ['private-tool-name'],
        result: 'private-result',
      });
    }
    const snap = receipt.snapshot();
    expect(snap.rounds).toHaveLength(100);
    expect(snap.omittedRounds).toBe(3);
    expect(snap.providerAttempts).toHaveLength(100);
    expect(snap.providerAttemptCount).toBe(103);
    expect(snap.omittedProviderAttempts).toBe(3);
    expect(snap.rounds[0].stopReason).toBe('unknown');
    expect(snap.rounds.at(-1)).toEqual({
      round: 103,
      responseObserved: true,
      responseWaitMs: 103,
      answerChars: 12,
      reasoningChars: 17,
      stopReason: 'length',
      acceptedCalls: 1,
      invalidCalls: 1,
      suppressedCalls: 1,
    });
    expect(snap.providerAttempts.at(-1)).toMatchObject({
      round: 103,
      provider: 'neutral-provider',
      model: null,
      transport: 'completed',
      durationMs: 103,
      usage: { promptTokens: 5, completionTokens: 0, totalTokens: 5 },
    });
    expect(JSON.stringify(snap)).not.toMatch(/private-/);
    receipt.round(104);
    receipt.providerRequest(104, null, {
      provider: 'sk-private123456',
      outcome: 'failed',
      failure: { kind: 'http', status: 503, message: 'private-error' },
    });
    expect(receipt.snapshot().rounds.at(-1)).toMatchObject({ responseObserved: false, responseWaitMs: null });
    expect(receipt.snapshot().providerAttempts.at(-1)).toMatchObject({
      provider: null,
      model: null,
      transport: 'failed',
      httpStatus: 503,
      usage: { promptTokens: null, completionTokens: null, totalTokens: null },
    });
  });

  it('retains only allowlisted activity event counts once per observed round', () => {
    const receipt = new RuntimeReceipt('neutral', 'chatbox', 'risk');
    receipt.round(1);
    receipt.activityEvent(1, 'catalog_retry', { addedCount: 2, names: ['private-catalog-name'] });
    receipt.activityEvent(1, 'catalog_retry', { addedCount: 3 });
    receipt.activityEvent(1, 'queue', {
      detectedCount: 2,
      queuedCount: 1,
      duplicateSuppressedCount: NaN,
      policyBlockedCount: 0,
      raw: 'private-queue-parameters',
    });
    receipt.activityEvent(1, 'execution_outcome', {
      reportedSuccessCount: 1,
      reportedFailureCount: 0,
      result: 'private-result',
    });
    receipt.activityEvent(1, 'private-event-kind', { message: 'private-event-message' });
    receipt.activityEvent(2, 'queue', { detectedCount: 100 });
    const events = receipt.snapshot().rounds[0].activityEvents;
    expect(events).toEqual([
      { kind: 'catalog_retry', addedCount: 2 },
      { kind: 'queue', detectedCount: 2, queuedCount: 1, duplicateSuppressedCount: null, policyBlockedCount: 0 },
      { kind: 'execution_outcome', reportedSuccessCount: 1, reportedFailureCount: 0 },
    ]);
    expect(JSON.stringify(events)).not.toContain('private-');
  });

  it('labels file authorization errors only for the exact verified caller and drops private details', () => {
    const receipt = new RuntimeReceipt('neutral', 'chatbox', 'risk');
    const source = { dynamicTools: { toolsByName: new Map([['neutral_tool', {}]]) } };
    const error = 'Unsupported file-loading tool: neutral_tool';
    receipt.ledger(
      [
        { tool: 'neutral_tool', status: 'failed', error },
        { tool: 'neutral_tool', status: 'failed', error: error + '/private-marker' },
        { tool: 'neutral_tool', status: 'failed', error: 'Unsupported file-loading tool: other' },
        { tool: 'unknown_tool', status: 'failed', error: 'Unsupported file-loading tool: unknown_tool' },
        { tool: 'neutral_tool', status: 'completed', error },
      ],
      source
    );
    const records = receipt.snapshot().records;
    expect(records.map(record => record.errorCategory)).toEqual([
      'file_load_not_authorized',
      'unknown',
      'unknown',
      'unknown',
      null,
    ]);
    expect(JSON.stringify(records)).not.toMatch(/private-marker|Unsupported file-loading tool/);
  });

  it('recognizes genome mismatches by code without copying private filenames or trusting prose', () => {
    const receipt = new RuntimeReceipt('neutral', 'chatbox', 'risk');
    const record = { tool: 'find_gene_by_name', status: 'failed', error: 'Genome mismatch: private-file' };
    receipt.ledger([record, { ...record, errorCode: 'GENOME_MISMATCH' }], {
      dynamicTools: { toolsByName: new Map([[record.tool, {}]]) },
    });
    const { records } = receipt.snapshot();
    expect(records.map(item => item.errorCategory)).toEqual(['unknown', 'genome_mismatch']);
    expect(JSON.stringify(records)).not.toContain('private-file');
  });

  it('classifies only the exact known document reader error and retains no exception payload', () => {
    const receipt = new RuntimeReceipt('neutral', 'chatbox', 'risk');
    const source = {
      dynamicTools: {
        toolsByName: new Map([
          ['read_document', {}],
          ['neutral_tool', {}],
        ]),
      },
    };
    const known =
      'Unsupported document format. Supported formats: PDF (.pdf), Word (.docx), Excel (.xlsx), PowerPoint (.pptx), Markdown (.md), Text (.txt), CSV/TSV, HTML, XML, JSON, YAML, RTF.';
    receipt.ledger(
      [
        { tool: 'read_document', status: 'failed', errorCode: 'UNSUPPORTED_DOCUMENT_FORMAT' },
        { tool: 'read_document', status: 'failed', error: known },
        { tool: 'read_document', status: 'failed', error: known + 'private-error-marker' },
        { tool: 'neutral_tool', status: 'failed', error: known },
        { tool: 'read_document', status: 'success', error: known },
      ],
      source
    );
    const records = receipt.snapshot().records;
    expect(records.map(record => record.errorCategory)).toEqual([
      'unsupported_document_format',
      'unsupported_document_format',
      'unknown',
      'unknown',
      null,
    ]);
    expect(JSON.stringify(records)).not.toContain(known);
    expect(JSON.stringify(records)).not.toContain('private-error-marker');
  });

  it('classifies the fixed scope rejection only for catalog-identified failed calls', () => {
    const receipt = new RuntimeReceipt('neutral', 'chatbox', 'risk');
    const known = 'This scope has no genome target. Select a genome tab to use genome tools.';
    const source = { dynamicTools: { toolsByName: new Map([['neutral_tool', {}]]) } };
    receipt.ledger(
      [
        { tool: 'neutral_tool', status: 'failed', error: known },
        { tool: 'neutral_tool', status: 'failed', error: known + 'private-marker' },
        { tool: 'unverified-marker', status: 'failed', error: known },
        { tool: 'neutral_tool', status: 'success', error: known },
      ],
      source
    );
    const records = receipt.snapshot().records;
    expect(records.map(record => record.errorCategory)).toEqual(['scope_target_missing', 'unknown', 'unknown', null]);
    expect(JSON.stringify(records)).not.toContain(known);
    expect(JSON.stringify(records)).not.toContain('private-marker');
  });

  it('classifies a context consistency failure without exposing the error or changing outcomes', () => {
    const receipt = new RuntimeReceipt('neutral', 'chatbox', 'full');
    const known = 'Genome changed during this turn. Check the selection and submit again.';
    const source = { dynamicTools: { toolsByName: new Map([['neutral_tool', {}]]) } };
    receipt.ledger(
      [
        { tool: 'neutral_tool', status: 'failed', error: known },
        { tool: 'neutral_tool', status: 'failed', error: known + 'private-marker' },
        { tool: 'unverified-marker', status: 'failed', error: known },
        { tool: 'neutral_tool', status: 'success', error: known },
      ],
      source
    );
    const records = receipt.snapshot().records;
    expect(records.map(record => record.errorCategory)).toEqual([
      'context_consistency_failed',
      'unknown',
      'unknown',
      null,
    ]);
    expect(records[0].status).toBe('failed');
    expect(JSON.stringify(records)).not.toContain(known);
    expect(JSON.stringify(records)).not.toContain('private-marker');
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
    expect(
      RuntimeReceipt.turnOutcome('an actionable request ended without a verified successful tool execution')
    ).toEqual(['unknown', 'requested_action_unverified']);
    expect(RuntimeReceipt.turnOutcome('the response announced an action without issuing a valid tool call')).toEqual([
      'unknown',
      'action_announced_without_call',
    ]);
    expect(RuntimeReceipt.turnOutcome('missing final answer after tool execution')).toEqual([
      'unknown',
      'final_answer_missing',
    ]);
    expect(RuntimeReceipt.turnOutcome('provider requested continuation')).toEqual([
      'unknown',
      'provider_continuation_unfinished',
    ]);
    expect(RuntimeReceipt.turnOutcome('the proposed action did not match a clear request to execute it')).toEqual([
      'blocked',
      'action_not_authorized',
    ]);
    expect(RuntimeReceipt.turnOutcome('a tool call did not match the requested panel and position')).toEqual([
      'blocked',
      'action_target_mismatch',
    ]);
    expect(
      RuntimeReceipt.turnOutcome('an actionable request ended without a verified successful tool execution: secret')
    ).toEqual(['unknown', 'termination_unclassified']);
    expect(RuntimeReceipt.turnOutcome('truncated model response (length)')).toEqual(['failed', 'provider_truncated']);
    expect(RuntimeReceipt.turnOutcome('provider refusal or safety stop')).toEqual(['blocked', 'provider_refusal']);
    expect(RuntimeReceipt.turnOutcome('provider rejected the tool protocol (malformed_function_call)')).toEqual([
      'failed',
      'provider_protocol',
    ]);
    expect(RuntimeReceipt.turnOutcome('truncated model response (private detail)')).toEqual([
      'unknown',
      'termination_unclassified',
    ]);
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

  it('does not treat an unrelated successful tool as completion of the requested action', async () => {
    const harness = createAgentLoopHarness({
      advertisedTools: ['get_working_directory', 'open_settings_modal'],
      responses: [
        openAiToolCall('get_working_directory', {}),
        'The requested operation has completed.',
        'The requested operation has completed.',
        'The requested operation has completed.',
      ],
      tools: { get_working_directory: () => ({ success: true, directory: 'private-path-marker' }) },
    });
    harness.chatManager.showThinkingProcess = true;
    await harness.send('Open the settings modal.');
    const receipt = harness.chatManager.getRuntimeReceipt();
    expect(receipt).toMatchObject({
      status: 'unknown',
      stopCode: 'requested_action_unverified',
      totals: { completed: 1 },
      records: [{ name: 'get_working_directory', status: 'completed' }],
    });
    expect(harness.toolCalls.map(call => call.tool_name)).toEqual(['get_working_directory']);
    expect(JSON.stringify(receipt)).not.toContain('private-path-marker');
    expect(receipt.rounds[0].activityEvents).toEqual([
      { kind: 'queue', detectedCount: 1, queuedCount: 1, duplicateSuppressedCount: 0, policyBlockedCount: 0 },
      { kind: 'execution_outcome', reportedSuccessCount: 1, reportedFailureCount: 0 },
    ]);
  });

  it('observes an existing neutral catalog retry event without retaining the advertised tool names', async () => {
    const name = 'get_working_directory';
    const harness = createAgentLoopHarness({
      advertisedTools: ['list_available_tools'],
      registryTools: ['list_available_tools', name],
      responses: [openAiToolCall(name, {}), openAiToolCall(name, {}), 'Directory lookup ended.'],
      tools: { [name]: () => ({ success: true, directory: 'private-path-marker' }) },
    });
    harness.chatManager.showThinkingProcess = true;
    await harness.send('What is my working directory?');
    const receipt = harness.chatManager.getRuntimeReceipt();
    expect(receipt.rounds[0].activityEvents).toEqual([{ kind: 'catalog_retry', addedCount: 1 }]);
    expect(JSON.stringify(receipt.rounds[0].activityEvents)).not.toContain(name);
    expect(harness.toolCalls.map(call => call.tool_name)).toEqual([name]);
  });

  it('reports the known announcement-without-call termination without inventing execution', async () => {
    const harness = createAgentLoopHarness({
      advertisedTools: ['open_settings_modal'],
      responses: [
        'I will open the settings modal.',
        'I will open the settings modal.',
        'I will open the settings modal.',
      ],
    });
    await harness.send('Open the settings modal.');
    expect(harness.chatManager.getRuntimeReceipt()).toMatchObject({
      status: 'unknown',
      stopCode: 'action_announced_without_call',
      records: [],
    });
    expect(harness.toolCalls).toEqual([]);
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

  it('observes transport through the actual request loop without replacing external provider observers', async () => {
    const providerRequest = {
      provider: 'neutral-provider',
      model: 'neutral-model',
      streaming: false,
      outcome: 'completed',
      durationMs: 7,
      tokenUsage: { promptTokens: 3, completionTokens: 1, totalTokens: 4 },
    };
    const callback = vi.fn();
    const harness = createAgentLoopHarness({
      responses: [
        ({ options }) => {
          options.onProviderRequest(providerRequest);
          return { role: 'assistant', content: 'Neutral response.', finish_reason: 'stop', provider: 'openai' };
        },
      ],
    });
    await harness.send('Check status.', { onProviderRequest: callback });
    expect(callback).toHaveBeenCalledWith({ round: 1, ...providerRequest });
    const receipt = harness.chatManager.getRuntimeReceipt();
    expect(receipt.providerAttempts).toEqual([
      {
        attempt: 1,
        round: 1,
        purpose: 'round-response',
        provider: 'neutral-provider',
        model: 'neutral-model',
        transport: 'completed',
        durationMs: 7,
        streaming: false,
        failureKind: 'unknown',
        httpStatus: null,
        usage: { promptTokens: 3, completionTokens: 1, totalTokens: 4 },
      },
    ]);
    expect(receipt.rounds).toEqual([
      expect.objectContaining({
        round: 1,
        responseObserved: true,
        responseWaitMs: expect.any(Number),
        stopReason: 'stop',
        acceptedCalls: 0,
      }),
    ]);
    expect(JSON.stringify(receipt)).not.toContain('Neutral response.');
    expect(harness.requests).toHaveLength(1);
    expect(harness.toolCalls).toHaveLength(0);
  });

  it('observes normal provider callbacks even if no external observer is configured', async () => {
    const harness = createAgentLoopHarness({
      responses: [
        ({ options }) => {
          options.onProviderRequest({
            provider: 'neutral-provider',
            model: 'neutral-model',
            outcome: 'completed',
            durationMs: 1,
          });
          return 'Neutral response.';
        },
      ],
    });
    await harness.send('Check status.');
    expect(harness.chatManager.getRuntimeReceipt()).toMatchObject({
      providerAttempts: [
        {
          provider: 'neutral-provider',
          model: 'neutral-model',
          usage: { promptTokens: null, completionTokens: null, totalTokens: null },
        },
      ],
      rounds: [{ round: 1, responseObserved: true, stopReason: 'unknown' }],
    });
    expect(harness.rounds).toBe(1);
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

it('limits incomplete categories to identified failed tools with structured codes', () => {
  const tool = 'run_experiment_design_workflow';
  const failed = { tool, status: 'failed', errorCode: 'DELIVERY_INCOMPLETE', error: 'private-marker' };
  const receipt = new RuntimeReceipt('neutral', 'chatbox', 'risk');
  receipt.ledger([
    failed,
    { ...failed, errorCode: 'VERIFICATION_INCOMPLETE' },
    { ...failed, tool: 'neutral_tool' },
    { ...failed, errorCode: undefined, error: 'DELIVERY_INCOMPLETE' },
    { ...failed, status: 'success' },
  ], { dynamicTools: { toolsByName: new Map([[tool, {}], ['neutral_tool', {}]]) } });
  const { records } = receipt.snapshot();
  expect(records.map(record => record.errorCategory)).toEqual([
    'delivery_incomplete', 'verification_incomplete', 'unknown', 'unknown', null,
  ]);
  expect(JSON.stringify(records)).not.toContain('private-marker');
});

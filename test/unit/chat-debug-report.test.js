import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import ChatDebugReport from '../../src/renderer/modules/chat/services/ChatDebugReport.js';

const bubble = (role, message, extra = '') =>
  `<div class="message ${role}-message" ${extra}><div class="message-content"><div class="message-text" data-selectable-text>${message}</div><button>Copy</button></div><div class="message-time">10:02:03</div></div>`;
const panel = `<div class="message assistant-message thinking-process thinking-completed activity-collapsed">
  <div class="message-content"><div class="message-text">
    <div class="thinking-header"><span class="activity-summary">· Failed · 2 rounds · 1 tool · 1 failed · 2.3s</span></div>
    <div class="thinking-content"><details class="activity-round"><summary class="activity-round-summary">Round 1 · neutral_tool · 1 failed ❌ · 52ms</summary><div class="activity-round-body">private-reasoning-marker <pre>private-parameter-marker</pre></div></details>
    <details class="activity-round"><summary class="activity-round-summary">Round 2 · unverified-private-name · no tools · 15ms</summary></details></div>
  </div></div>
</div>`;

function render(contents) {
  document.body.innerHTML = `<div id="llmChatPanel"><div id="chatMessages">${contents}</div><button id="copyChatContextBtn">Copy report</button></div><div id="otherSession">${bubble('user', 'other-session-marker')}</div>`;
  return document.getElementById('chatMessages');
}

function chat() {
  return {
    dynamicTools: { toolsByName: new Map([['neutral_tool', {}]]) },
    getRuntimeReceipt: vi.fn(() => ({
      version: 1,
      status: 'failed',
      round: 2,
      maxRounds: 20,
      permissionMode: 'risk',
      approval: { status: 'not_requested', count: 0 },
      scope: { mode: 'active', targetCount: 1 },
      coordination: 'enabled',
      stopCode: 'execution_failure',
      totals: { failed: 1 },
      records: [{ name: 'neutral_tool', status: 'failed', round: 1, parameters: 'private-args' }],
      turnId: 'private-session-id',
      hidden: 'private-receipt-payload',
    })),
    configManager: {
      getChatHistory: vi.fn(() => {
        throw new Error('must not be called');
      }),
    },
    showNotification: vi.fn(),
  };
}

describe('current ChatBox debug copy', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('copies nested activity and workflow text in display order without expanding the UI', () => {
    const c = chat();
    c.getRuntimeReceipt.mockReturnValue(null);
    const container = render(
      bubble('user', '检查状态<div class="message-attachments">attachment-marker</div>') +
        '<div class="message system-message multi-agent-activation">Multi-Agent coordination active</div>' +
        `<div class="message assistant-message thinking-process activity-collapsed">
          <div class="message-content"><div class="message-text">
            <div class="thinking-header"><span>Agent Activity</span><span class="activity-summary">· Failed</span></div>
            <div class="thinking-content" style="display:none">Starting request processing
              <details><summary>Selected Tools (1)</summary><details><summary>utility</summary><code>check_status</code></details></details>
              <details class="activity-round"><summary>Round 1 · check_status</summary>
                <div class="activity-round-body">
                  <details class="reasoning-stream"><summary>Model reasoning</summary><div class="reasoning-stream-body">Displayed step</div></details>
                  Executing tool calls:<br><em>Parameters:</em> <code>{"count": 3, "token": "secret-marker", "path": "/Users/example/My Project/private.txt"}</code>
                  <details><summary>Show detailed data</summary><table><tr><td>item</td><td>42</td></tr></table></details>
                </div>
              </details>
              <details><summary>Round 2 · 1 failed</summary>Error: fixture failure</details>
              <span hidden>hidden-marker</span><span style="display:none">css-marker</span>
            </div>
          </div></div>
        </div>` +
        '<div class="message agent-decision"><div class="agent-parameters">Input 42</div></div>' +
        '<div class="message agent-result"><div class="result-content">Result 43</div></div>' +
        bubble('assistant', 'Tool Execution Failed') +
        bubble('assistant', 'hidden-message-marker', 'aria-hidden="true"')
    );
    container.insertAdjacentHTML(
      'afterend',
      '<details id="workflowProgressPanel"><summary>Workflow progress</summary><dl><dt>Stop reason</dt><dd>Execution failed</dd></dl></details>' +
        '<select><option>permission-menu-marker</option></select>'
    );
    const original = document.body.innerHTML;
    const result = ChatDebugReport.build(c, container, { contextOnly: true });
    let previous = -1;
    for (const marker of [
      'User [10:02:03]:\n检查状态',
      'Multi-Agent coordination active',
      'Agent Activity · Failed',
      'Starting request processing',
      'Selected Tools (1)',
      'utility',
      'check_status',
      'Round 1',
      'Displayed step',
      'Parameters: {"count": 3',
      '[redacted]',
      '[redacted local path]',
      'Show detailed data',
      'item\t42',
      'Round 2',
      'Error: fixture failure',
      'Input 42',
      'Result 43',
      'Assistant [10:02:03]:\nTool Execution Failed',
      'Workflow progress',
      'Stop reason: Execution failed',
    ]) {
      expect(result.indexOf(marker), marker).toBeGreaterThan(previous);
      previous = result.indexOf(marker);
    }
    expect(result).not.toMatch(/-marker|private\.txt|<details>/);
    expect(document.body.innerHTML).toBe(original);
    expect(c.configManager.getChatHistory).not.toHaveBeenCalled();
  });

  it('retains earlier messages and the end of large rounds beyond the debug report limits', () => {
    const c = chat();
    const contents = Array.from({ length: 255 }, (_, i) => bubble('user', 'turn-' + i)).join('');
    const activity = panel.replace('private-parameter-marker', 'x'.repeat(250000) + 'last tool error');
    const result = ChatDebugReport.build(c, render(contents + activity + bubble('assistant', 'Done')), {
      contextOnly: true,
    });
    expect(result).toContain('turn-0\n');
    expect(result).toContain('turn-254');
    expect(result).toContain('last tool error');
    expect(result).toContain('Done');
    expect(result).toContain('Stop code: execution_failure');
    expect(result).not.toMatch(/truncated|omitted for clipboard size|private-args|private-session-id/);
    expect(ChatDebugReport.build(c, render(panel), { contextOnly: true })).toContain('Round 2');
    expect(
      ChatDebugReport.build(c, render('<div class="welcome-message">Welcome</div>'), { contextOnly: true })
    ).toBeNull();
  });

  it('collects displayed current messages and collapsed activity summary in chronological order', () => {
    const c = chat();
    const container = render(
      '<div class="welcome-message">welcome-marker</div>' +
        bubble('user', '<p>My question</p><div class="message-attachments">attachment-marker</div>') +
        panel +
        bubble(
          'assistant',
          '<p>First line</p><p>Second line</p><details><summary>Folded</summary>private-folded-marker</details>'
        ) +
        bubble('assistant', 'hidden-reply-marker', 'hidden') +
        bubble('assistant', 'css-hidden-marker', 'style="display:none"') +
        bubble('system', 'system-marker') +
        '<div class="message assistant-message agent-result"><div class="message-content"><div class="message-text" data-selectable-text>raw-agent-result-marker</div></div></div>'
    );
    const original = container.innerHTML;
    const result = ChatDebugReport.build(c, container);
    expect(result).toContain('CodeXomics ChatBox debug report');
    expect(result).toContain('User [10:02:03]:\nMy question');
    expect(result).toContain(
      'Agent Activity (displayed summary; not independent execution evidence)\nFailed\n2 rounds\n1 tool\n1 failed\n2.3s'
    );
    expect(result).toContain('Round 1 · neutral_tool · 1 failed ❌ · 52ms');
    expect(result).toContain('Round 2 · no tools · 15ms');
    expect(result).toContain('First line\n\nSecond line');
    expect(result).toContain('Configured permission: risk');
    expect(result).toContain('Stop code: execution_failure');
    expect(result).toContain('neutral_tool · failed · round 1');
    expect(result.indexOf('My question')).toBeLessThan(result.indexOf('Agent Activity (displayed'));
    expect(result.indexOf('Agent Activity (displayed')).toBeLessThan(result.indexOf('First line'));
    for (const marker of [
      'welcome-marker',
      'attachment-marker',
      'private-reasoning-marker',
      'private-parameter-marker',
      'private-folded-marker',
      'hidden-reply-marker',
      'css-hidden-marker',
      'system-marker',
      'raw-agent-result-marker',
      'other-session-marker',
      'private-args',
      'private-receipt-payload',
      'private-session-id',
      'unverified-private-name',
    ]) {
      expect(result).not.toContain(marker);
    }
    expect(c.configManager.getChatHistory).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe(original);
  });

  it('reports per-tool success separately from unverified requested action and only a bounded error category', () => {
    const c = chat();
    c.getRuntimeReceipt.mockReturnValue({
      ...c.getRuntimeReceipt(),
      status: 'unknown',
      stopCode: 'requested_action_unverified',
      totals: { completed: 2, failed: 3 },
      records: [
        { name: 'neutral_tool', status: 'completed', round: 1 },
        { name: 'neutral_tool', status: 'failed', errorCategory: 'file_load_not_authorized', round: 2 },
        {
          name: 'read_document',
          status: 'failed',
          errorCategory: 'unsupported_document_format',
          error: 'private-error-marker',
          round: 2,
        },
        { name: 'neutral_tool', status: 'failed', errorCategory: 'private-untrusted-category', round: 2 },
      ],
    });
    const result = ChatDebugReport.build(c, render(bubble('user', 'Check status.')));
    expect(result).toContain('Status: unknown (incomplete; requested action completion not verified)');
    expect(result).toContain('Stop code: requested_action_unverified');
    expect(result).toContain('Requested action completion: not verified.');
    expect(result).toContain('Request outcome: Requested action completion not verified');
    expect(result).toContain('reported tool success: 2');
    expect(result).toContain('neutral_tool · reported tool success · round 1');
    expect(result).toContain('error category file_load_not_authorized');
    expect(result).toContain('error category unsupported_document_format');
    expect(result).toContain('error category unknown');
    expect(result).toContain(
      'Tool-reported success is not requested action completion. Termination does not establish rollback.'
    );
    expect(result).not.toMatch(/private-error-marker|private-untrusted-category/);
  });

  it('separates candidate suppression, ledger failure, configured permission and previous success', () => {
    const c = chat();
    c.getRuntimeReceipt.mockReturnValue({
      ...c.getRuntimeReceipt(),
      status: 'blocked',
      stopCode: 'action_not_authorized',
      permissionMode: 'full',
      totals: { completed: 1, blocked: 0, failed: 1 },
      rounds: [
        { round: 1, responseObserved: true, suppressedCalls: 0 },
        { round: 2, responseObserved: true, suppressedCalls: 2 },
        { round: 3, responseObserved: false, suppressedCalls: 9 },
      ],
      records: [
        {
          name: 'neutral_tool',
          status: 'failed',
          errorCategory: 'scope_target_missing',
          error: 'private-error',
        },
      ],
    });
    const result = ChatDebugReport.build(c, render(bubble('user', 'Check status.')));
    expect(result).toContain('Configured permission: full');
    expect(result).toContain('Approval: not_requested; count: 0');
    expect(result).toContain('Suppressed call candidates (retained rounds): 2; observed round counts: 2 / 3');
    expect(result).toContain('blocked: 0; reported tool success: 1; failed: 1');
    expect(result).toContain('error category scope_target_missing');
    expect(result).toContain('This does not establish that earlier calls did not run.');
    expect(result).toContain('Conversation entries are in displayed order');
    expect(result).not.toContain('private-error');
  });

  it('preserves full_access in configured permission debug report text', () => {
    const report = ChatDebugReport.receiptText({
      ...chat().getRuntimeReceipt(),
      permissionMode: 'full_access',
    });
    expect(report).toContain('Configured permission: full_access');
  });

  it('exports a context consistency failure as fixed metadata, not an approval refusal', () => {
    const c = chat();
    c.getRuntimeReceipt.mockReturnValue({
      ...c.getRuntimeReceipt(),
      permissionMode: 'full',
      status: 'failed',
      totals: { failed: 1 },
      records: [
        {
          name: 'neutral_tool',
          status: 'failed',
          errorCategory: 'context_consistency_failed',
          error: 'private-marker',
        },
      ],
    });
    const result = ChatDebugReport.build(c, render(bubble('user', 'Inspect displayed status.')));
    expect(result).toContain('Configured permission: full');
    expect(result).toContain('error category context_consistency_failed');
    expect(result).not.toContain('private-marker');
  });

  it('exports a fixed preference observation and previous confirmation summaries without private values', () => {
    const c = chat();
    c.getRuntimeReceipt.mockReturnValue({
      ...c.getRuntimeReceipt(),
      preferenceObservation: {
        state: 'saved',
        observedAt: '2026-12-25T00:00:00.000Z',
        notification: 'sent_unverified',
        data: 'private-marker',
      },
      confirmationObservations: [
        { status: 'pending', count: 1, observedAt: '2026-12-25T00:00:01.000Z' },
        { status: 'declined', count: 1, observedAt: '2026-12-25T00:00:02.000Z', private: 'private-marker' },
      ],
      omittedConfirmationObservations: 4,
    });
    const result = ChatDebugReport.build(c, render(bubble('user', 'Inspect displayed status.')));
    expect(result).toContain('Preference observed at turn start: Local save confirmed');
    expect(result).toContain('Preference notification observation: Notification sent; receivers unverified');
    expect(result).toContain('Confirmation observations (local summaries; not authorization records)');
    expect(result).toContain('declined · count 1 · observed 2026-12-25T00:00:02.000Z');
    expect(result).toContain('[Earlier confirmation observations omitted: 4]');
    expect(result).not.toContain('private-marker');
  });

  it('includes bounded actual round and transport metadata with unknown usage, excluding arbitrary payloads', () => {
    const c = chat();
    const receipt = c.getRuntimeReceipt();
    c.getRuntimeReceipt.mockReturnValue({
      ...receipt,
      stopCode: 'provider_truncated',
      startedAt: '2026-12-25T00:00:00.000Z',
      updatedAt: '2026-12-25T00:00:02.000Z',
      endedAt: '2026-12-25T00:00:02.000Z',
      providerAttemptCount: 6,
      rounds: [
        {
          round: 1,
          responseObserved: true,
          responseWaitMs: 12,
          stopReason: 'length',
          acceptedCalls: 0,
          invalidCalls: 1,
          suppressedCalls: 0,
          text: 'private-round-text',
          activityEvents: [
            { kind: 'catalog_retry', addedCount: 2, names: ['private-advertised-name'] },
            {
              kind: 'queue',
              detectedCount: 3,
              queuedCount: 1,
              duplicateSuppressedCount: 1,
              policyBlockedCount: 1,
              text: 'private-event-text',
            },
            {
              kind: 'execution_outcome',
              reportedSuccessCount: 0,
              reportedFailureCount: 1,
              result: 'private-event-result',
            },
          ],
        },
        { round: 2, responseObserved: false, stopReason: 'private-unverified-stop' },
      ],
      omittedRounds: 3,
      providerAttempts: [
        {
          attempt: 1,
          round: 1,
          purpose: 'round-response',
          provider: 'neutral-provider',
          model: 'neutral-model',
          transport: 'completed',
          durationMs: 10,
          streaming: true,
          usage: { promptTokens: 8, completionTokens: 2, totalTokens: 10 },
          request: 'private-transport-payload',
        },
        {
          attempt: 2,
          round: 2,
          purpose: 'round-response',
          provider: 'https://example.test/private-endpoint',
          model: 'sk-secret1234567890',
          transport: 'failed',
          failureKind: 'http',
          httpStatus: 503,
        },
      ],
      omittedProviderAttempts: 4,
    });
    const result = ChatDebugReport.build(
      c,
      render(bubble('user', 'Check status.') + bubble('assistant', 'Incomplete.'))
    );
    expect(result).toContain('Stop code: provider_truncated');
    expect(result).toContain('Elapsed to end: 2000 ms');
    expect(result).toContain('ended: 2026-12-25T00:00:02.000Z');
    expect(result).toContain('Recorded provider attempts: 6 observed; 2 retained.');
    expect(result).toContain(
      'Round 1 · response observed · wait 12 ms · stop length · accepted candidates 0, invalid 1, suppressed 0'
    );
    expect(result).toContain('Round 2 · response not observed');
    expect(result).toContain('Earlier round observations omitted: 3');
    expect(result).toContain('Activity: Now advertising 2 tool addition(s); retry event observed.');
    expect(result).toContain('Activity: Detected 3 tool call(s), queued 1; duplicate suppressed 1, policy blocked 1.');
    expect(result).toContain('Activity: Execution completed (reported tool outcomes): 0 successful, 1 failed.');
    expect(result).not.toMatch(/private-advertised-name|private-event-text|private-event-result/);
    expect(result).toContain('observed provider neutral-provider / model neutral-model · transport completed');
    expect(result).toContain('Provider-reported tokens: prompt 8, completion 2, total 10');
    expect(result).toContain('observed provider unknown / model unknown · transport failed (http HTTP 503)');
    expect(result).toContain('Provider-reported tokens: prompt unknown, completion unknown, total unknown');
    expect(result).toContain('Earlier provider attempts omitted: 4');
    expect(result).not.toMatch(
      /private-round-text|private-unverified-stop|private-endpoint|private-transport-payload|sk-secret/
    );
  });

  it('retains the latest bounded receipt even when it exceeds the normal message entry cap', () => {
    const c = chat();
    c.getRuntimeReceipt.mockReturnValue({
      ...c.getRuntimeReceipt(),
      rounds: Array.from({ length: 100 }, (_, index) => ({
        round: index + 1,
        responseObserved: true,
        responseWaitMs: 123,
        stopReason: 'length',
        acceptedCalls: 0,
        invalidCalls: 1,
        suppressedCalls: 2,
        activityEvents: [
          { kind: 'catalog_retry', addedCount: 1 },
          { kind: 'queue', detectedCount: 10, queuedCount: 5, duplicateSuppressedCount: 2, policyBlockedCount: 3 },
          { kind: 'execution_outcome', reportedSuccessCount: 2, reportedFailureCount: 3 },
        ],
      })),
      providerAttempts: Array.from({ length: 100 }, (_, index) => ({
        attempt: index + 1,
        round: index + 1,
        purpose: 'round-response',
        provider: 'provider-' + 'x'.repeat(80),
        model: 'model-' + 'y'.repeat(80),
        transport: 'completed',
        durationMs: 15,
        usage: { promptTokens: 10, completionTokens: 0, totalTokens: 10 },
      })),
      providerAttemptCount: 100,
    });
    const result = ChatDebugReport.build(c, render(bubble('user', 'Check status.')));
    expect(result.length).toBeGreaterThan(ChatDebugReport.MAX_ENTRY_CHARS);
    expect(result.length).toBeLessThan(ChatDebugReport.MAX_REPORT_CHARS);
    expect(result).toContain('Round 100 · response observed');
    expect(result).toContain('Attempt 100 · round 100');
    expect(result).not.toContain('Entry truncated for clipboard size.');
  });

  it('masks common credentials and local paths without claiming arbitrary prose is safe', () => {
    const result = ChatDebugReport.build(
      chat(),
      render(
        bubble(
          'user',
          'api_key="secret-fixture-value" Bearer auth-fixture-value sk-placeholder123456 /Users/example/secret.txt https://example.test?token=secret-query-value'
        )
      )
    );
    for (const marker of [
      'secret-fixture-value',
      'auth-fixture-value',
      'sk-placeholder123456',
      '/Users/example/secret.txt',
      'secret-query-value',
    ]) {
      expect(result).not.toContain(marker);
    }
    expect(result).toContain('https://example.test?token=[redacted]');
    expect(result).toContain('Review before sharing');
    expect(result).toContain('may still be confidential');
  });

  it('bounds the report and explicitly labels omitted earlier data', () => {
    const contents = Array.from({ length: 270 }, (_, i) => bubble('user', 'entry-' + i + ' ' + 'x'.repeat(30000))).join(
      ''
    );
    const result = ChatDebugReport.build(chat(), render(contents));
    expect(result.length).toBeLessThanOrEqual(ChatDebugReport.MAX_REPORT_CHARS);
    expect(result).toContain('Earlier entries omitted');
    expect(result).toContain('Entry truncated');
    expect(result).toContain('entry-269');
    expect(result).not.toContain('entry-0 ');
  });

  it('returns no report for an empty/reset session and ignores synthetic clicks', () => {
    const c = chat();
    expect(ChatDebugReport.build(c, render('<div class="welcome-message">Welcome</div>'))).toBeNull();
    expect(c.getRuntimeReceipt).not.toHaveBeenCalled();
    render(bubble('user', 'Visible'));
    const button = document.getElementById('copyChatContextBtn');
    ChatDebugReport.bind(c, button);
    ChatDebugReport.bind(c, button);
    button.click();
    expect(c.getRuntimeReceipt).not.toHaveBeenCalled();
    expect(c.showNotification).not.toHaveBeenCalled();
  });
});

it('masks unquoted paths with spaces without swallowing the next sentence or line', () => {
  const text = [
    'Found at /Users/example/My Projects/private folder/secret.txt. Next sentence.',
    '文件在 C:\\Users\\example\\My Projects\\secret.txt。下一句。',
    'Path: /home/user/My Projects/secret.txt',
    'Status: failed',
  ].join('\n');
  expect(ChatDebugReport.redact(text)).toBe([
    'Found at [redacted local path]. Next sentence.',
    '文件在 [redacted local path]。下一句。',
    'Path: [redacted local path]',
    'Status: failed',
  ].join('\n'));
});

it('retains fixed incomplete categories without including the error payload', () => {
  const c = chat();
  c.getRuntimeReceipt.mockReturnValue({
    ...c.getRuntimeReceipt(),
    records: ['delivery_incomplete', 'verification_incomplete'].map(errorCategory => ({
      name: 'neutral_tool', status: 'failed', errorCategory, error: 'private-marker',
    })),
  });
  const result = ChatDebugReport.build(c, render(bubble('user', 'Status')));
  expect(result).toContain('error category delivery_incomplete');
  expect(result).toContain('error category verification_incomplete');
  expect(result).not.toContain('private-marker');
});

describe('Copy Context request diagnostics', () => {
  it('copies the latest redacted provider input and nested results only with their owning turn', () => {
    const c = chat();
    const container = render(bubble('user', 'Question'));
    const receipt = { live: id => id === 1, snapshot: () => ({ source: 'chatbox' }) };
    c.runtimeReceipt = receipt;
    c.activeTurnTarget = { targetIds: ['document-plot', 'A'], workspaceFocus: { kind: 'circular', ownerWindowId: 'A' } };
    c.lastSystemPromptMetadata = { selectionReasons: { get_circular_genome_settings: 'visible tab' } };
    const trace = ChatDebugReport.beginDiagnostics(c, 1);
    trace.input(1, { messages: [{ role: 'user', content: 'old-input' }] });
    trace.input(2, {
      messages: [
        { role: 'system', content: 'actual system text' },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Request\n<attached_file name="test">private-file</attached_file>' },
            { type: 'image_url', image_url: { url: 'private-image' } },
          ],
        },
        {
          role: 'assistant',
          reasoning_content: 'private-reasoning',
          tool_calls: [{ function: { name: 'lookup', arguments: '{"apiKey":"private-key"}' } }],
        },
        { role: 'tool', content: '{"detail":5,"token":"private-token"}' },
      ],
      tools: [{ function: { name: 'lookup' } }],
    });
    trace.results(1, [
      {
        tool: 'lookup',
        success: true,
        result: {
          nested: { a: 1, b: 2, c: 3, fourth: 'complete result' },
          headers: { other: 'private-header' },
          password: 'private-password',
          file: '/Users/example/private-path/file.txt',
        },
      },
    ]);
    const copy = () => ChatDebugReport.build(c, container, { contextOnly: true });
    const value = copy();
    expect(value).toContain('actual system text');
    expect(value).toContain('get_circular_genome_settings');
    expect(value).toContain('ownerWindowId');
    expect(value).toContain('complete result');
    expect(value).toContain('"round": 2');
    expect(value).not.toMatch(/private-|old-input/);
    expect(ChatDebugReport.build(c, container)).not.toContain('complete result');
    trace.input(3, {
      systemInstruction: { parts: [{ text: 'translated system' }] },
      contents: [
        {
          role: 'model',
          parts: [
            { text: 'private-thought', thought: true },
            { inlineData: { data: 'private-image' } },
            { functionCall: { name: 'lookup', args: { item: 'target' } }, thoughtSignature: 'private-signature' },
          ],
        },
      ],
    });
    expect(copy()).toContain('translated system');
    expect(copy()).toContain('"item": "target"');
    expect(copy()).not.toMatch(/private-|actual system text/);
    c.runtimeReceipt = { ...receipt };
    trace.results(2, [{ tool: 'lookup', result: 'stale' }]);
    expect(copy()).not.toMatch(/complete result|translated system|stale/);
    expect(ChatDebugReport.beginDiagnostics(c, 2)).toBeNull();
    c.runtimeReceipt = { ...receipt, snapshot: () => ({ source: 'mcp_agent' }) };
    expect(ChatDebugReport.beginDiagnostics(c, 1)).toBeNull();
  });

  it('marks oversized and unserializable diagnostics explicitly', () => {
    const cyclic = {};
    cyclic.self = cyclic;
    expect(ChatDebugReport.diagnosticJSON(cyclic, 5000)).toContain('unserializable');
    expect(ChatDebugReport.diagnosticJSON({ text: 'x'.repeat(100) }, 50)).toContain('size limit');
  });
});

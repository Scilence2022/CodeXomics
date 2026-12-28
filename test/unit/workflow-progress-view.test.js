import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../src/renderer/modules/chat/services/WorkflowProgressView.js';
import ChatDebugReport from '../../src/renderer/modules/chat/services/ChatDebugReport.js';

const query = selector => document.querySelector(selector);
const update = () =>
  window.dispatchEvent(new CustomEvent('codexomics:runtime-receipt', { detail: { untrusted: true } }));
let receipt;
const makeReceipt = overrides => ({
  version: 1,
  status: 'running',
  turnId: 'not-for-display',
  source: 'chatbox',
  round: 2,
  maxRounds: 8,
  permissionMode: 'risk',
  scope: { mode: 'active', targetCount: 1 },
  approval: { status: 'not_requested', count: 0 },
  coordination: 'disabled',
  updatedAt: '2026-01-01T08:00:00Z',
  stopCode: null,
  records: [],
  totals: { pending: 0, running: 0, completed: 0, failed: 0, blocked: 0, cancelled: 0, unknown: 0 },
  ...overrides,
});

beforeEach(() => {
  document.body.innerHTML =
    '<div id="llmChatPanel"><div id="chatMessages"></div><div class="chat-input-container"><button id="abortChatBtn">Stop</button></div></div>';
  receipt = null;
  window.chatManager = { getRuntimeReceipt: vi.fn(() => receipt) };
  delete window.genomeBrowser;
});
afterEach(() => {
  delete window.chatManager;
  delete window.i18nManager;
  delete window.genomeBrowser;
});

describe('Workflow receipt view', () => {
  it('copies every retained workflow record while the dock stays abbreviated and collapsed', () => {
    receipt = makeReceipt({
      records: Array.from({ length: 13 }, (_, index) => ({
        name: 'fixture_tool_' + (index + 1),
        domain: 'chatbox',
        round: index + 1,
        status: 'completed',
        parameters: 'private-marker',
      })),
      confirmationObservations: Array.from({ length: 6 }, (_, index) => ({ status: 'pending', count: index + 1 })),
    });
    update();
    const panel = query('#workflowProgressPanel');
    panel.open = false;
    expect(panel.textContent).toContain('Earlier records not shown: 5');
    expect(panel.textContent).toContain('Earlier confirmation observations not shown: 1');
    const messages = query('#chatMessages');
    messages.innerHTML = '<div class="message multi-agent-activation">Multi-Agent coordination active</div>';
    const before = document.body.innerHTML;
    const copy = ChatDebugReport.build(window.chatManager, messages, { contextOnly: true });
    expect(panel.querySelector('.workflow-progress-title').textContent).toBe('Progress');
    expect(copy).toContain('Progress');
    expect(copy.match(/fixture_tool_\d+/g)).toHaveLength(13);
    expect(copy).not.toMatch(/not shown|private-marker|not-for-display/);
    expect(document.body.innerHTML).toBe(before);
  });

  it('does not fabricate a panel before an observed turn and displays running metadata independently of transcript', () => {
    update();
    expect(query('#workflowProgressPanel')).toBeNull();
    receipt = makeReceipt();
    update();
    const panel = query('#workflowProgressPanel');
    expect(panel.open).toBe(false);
    expect(panel.dataset.status).toBe('running');
    expect(
      [...panel.querySelectorAll('.workflow-progress-block')].map(el => [el.dataset.aspect, el.dataset.state])
    ).toEqual([
      ['preference', 'completed'],
      ['scope', 'completed'],
      ['rounds', 'running'],
      ['provider', 'running'],
      ['approval', 'idle'],
      ['execution', 'idle'],
      ['safeguards', 'idle'],
      ['outcome', 'running'],
    ]);
    expect(panel.textContent).toContain('Request outcomeIn progress');
    expect(panel.textContent).toContain('Observed round / limit2 / 8');
    expect(panel.textContent).toContain('Recorded scope / targetsActive Tab / 1');
    expect(panel.textContent).toContain('Recorded confirmation preferenceAsk by risk');
    expect(panel.textContent).toContain('No execution records observed yet.');
    expect(panel.textContent).toContain('Pause and resume are unavailable.');
    expect(panel.textContent).not.toContain('not-for-display');
    expect(panel.nextElementSibling.className).toBe('chat-input-container');
    expect(query('#chatMessages').textContent).toBe('');
    expect(panel.querySelectorAll('button')).toHaveLength(0);
    expect(query('#abortChatBtn')).toBeTruthy();
  });

  it.each([
    ['display_failed', 'approval_display_failed', 'Approval dialog unavailable'],
    ['timed_out', 'approval_timeout', 'Approval prompt timed out'],
  ])('shows %s in the dock and debug report', (status, stopCode, label) => {
    receipt = makeReceipt({
      status: 'blocked',
      approval: { status, count: 1 },
      stopCode,
      confirmationObservations: [{ status, count: 1 }],
    });
    update();
    const panel = query('#workflowProgressPanel');
    expect(panel.textContent).toContain(label);
    expect(panel.textContent).not.toContain('Approval not granted');
    expect(panel.querySelector('[data-aspect="approval"]').dataset.state).toBe('blocked');
    const copy = ChatDebugReport.receiptText(receipt);
    expect(copy).toContain(stopCode);
    expect(copy).toContain('Approval: ' + status);
    expect(copy).toContain(status + ' · count 1');
  });

  it('shows pending confirmation and reported terminal state without inventing success, keeping one panel', () => {
    receipt = makeReceipt({ status: 'awaiting_approval', approval: { status: 'pending', count: 2 } });
    update();
    const first = query('#workflowProgressPanel');
    expect(first.dataset.status).toBe('awaiting_approval');
    expect(first.textContent).toContain('ConfirmationPending · 2');
    expect(first.textContent).toContain('Review the existing confirmation dialog.');
    first.open = true;
    receipt = makeReceipt({
      status: 'blocked',
      approval: { status: 'declined', count: 2 },
      stopCode: 'approval_declined',
      records: [{ name: 'set_panel_layout', domain: 'chatbox', status: 'blocked', round: 2, updatedAt: 0 }],
      totals: { blocked: 1, completed: 0 },
    });
    update();
    expect(query('#workflowProgressPanel')).toBe(first);
    expect(first.open).toBe(true);
    expect(first.dataset.status).toBe('blocked');
    expect(
      [...first.querySelectorAll('.workflow-progress-block')].map(el => [el.dataset.aspect, el.dataset.state])
    ).toEqual([
      ['preference', 'completed'],
      ['scope', 'completed'],
      ['rounds', 'blocked'],
      ['provider', 'idle'],
      ['approval', 'blocked'],
      ['execution', 'blocked'],
      ['safeguards', 'blocked'],
      ['outcome', 'blocked'],
    ]);
    expect(first.textContent).toContain('Approval not granted');
    expect(first.textContent).toContain('set_panel_layout · Blocked');
    expect(first.textContent).toContain('Blocked: 1');
    expect(first.textContent).not.toContain('Completed (reported):');
    expect(first.querySelector('.workflow-progress-state').textContent).toBe('Blocked');
  });

  it('presents candidate suppression independently from execution records and approval', () => {
    receipt = makeReceipt({
      status: 'blocked',
      stopCode: 'action_not_authorized',
      permissionMode: 'full',
      totals: { completed: 1, failed: 1, blocked: 0 },
      rounds: [
        { responseObserved: true, suppressedCalls: 2 },
        { responseObserved: false, suppressedCalls: 99 },
      ],
      records: [{ name: 'neutral_tool', status: 'failed', domain: 'chatbox', errorCategory: 'scope_target_missing' }],
    });
    update();
    const panel = query('#workflowProgressPanel');
    expect(panel.textContent).toContain('Suppressed call candidates (retained rounds)2');
    expect(panel.textContent).toContain('Round counts observed / retained1 / 2');
    expect(panel.textContent).toContain('Tool reported success: 1');
    expect(panel.textContent).toContain('Error category: Scope target rejected');
    expect(panel.textContent).toContain('Configured permission is not an approval receipt.');
    expect(panel.textContent).toContain('This does not establish that earlier calls did not run.');
  });

  it('presents a context-consistency failure independently of confirmation preference', () => {
    receipt = makeReceipt({
      status: 'failed',
      permissionMode: 'full',
      totals: { failed: 1 },
      records: [{ name: 'neutral_tool', status: 'failed', errorCategory: 'context_consistency_failed' }],
    });
    update();
    const panel = query('#workflowProgressPanel');
    expect(panel.textContent).toContain('Error category: Data context consistency check failed');
    expect(panel.textContent).toContain('No confirmation prompts');
    expect(panel.dataset.status).toBe('failed');
  });

  it('renders Full Access label for full_access permissionMode alongside legacy full', () => {
    receipt = makeReceipt({
      status: 'completed',
      permissionMode: 'full_access',
      totals: { completed: 1 },
    });
    update();
    const panel = query('#workflowProgressPanel');
    expect(panel.textContent).toContain('Full Access');
  });

  it('renders the captured preference observation and recent confirmation summaries separately', () => {
    receipt = makeReceipt({
      preferenceObservation: { state: 'loaded', notification: 'not_observed', observedAt: '2026-12-25T00:00:00.000Z' },
      confirmationObservations: [
        { status: 'pending', count: 1 },
        { status: 'declined', count: 1 },
      ],
      omittedConfirmationObservations: 3,
    });
    update();
    const panel = query('#workflowProgressPanel');
    expect(panel.textContent).toContain('Preference observed at turn startConfiguration loaded');
    expect(panel.textContent).toContain('Preference notification observationNot observed');
    expect(panel.querySelector('[aria-label="Recent confirmation observations"]').textContent).toContain(
      'Not approved · 1'
    );
    expect(panel.textContent).toContain('Earlier confirmation observations not shown: 3');
    expect(panel.textContent).toContain('Confirmation observations are local summaries, not authorization records.');
  });

  it('distinguishes reported tool success from an unverified requested action and labels only known errors', () => {
    receipt = makeReceipt({
      status: 'unknown',
      stopCode: 'requested_action_unverified',
      totals: { completed: 2, failed: 2 },
      records: [
        { name: 'neutral_tool', domain: 'chatbox', status: 'completed', round: 1 },
        { name: 'neutral_tool', status: 'failed', errorCategory: 'file_load_not_authorized', round: 2 },
        {
          name: 'read_document',
          domain: 'chatbox',
          status: 'failed',
          errorCategory: 'unsupported_document_format',
          error: 'private-error-marker',
          round: 2,
        },
      ],
    });
    update();
    const panel = query('#workflowProgressPanel');
    expect(panel.dataset.status).toBe('unknown');
    expect(panel.querySelector('.workflow-progress-state').textContent).toBe('Incomplete (action unverified)');
    expect(panel.dataset.displayStatus).toBe('incomplete');
    expect(panel.textContent).toContain('Request outcomeRequested action completion not verified');
    expect(panel.textContent).toContain('Requested action completion not verified');
    expect(panel.textContent).toContain('Tool reported success: 2');
    expect(panel.textContent).toContain('neutral_tool · Tool reported success');
    expect(panel.textContent).toContain('Error category: Tool not authorized to load files');
    expect(panel.textContent).toContain('Error category: Unsupported document format');
    expect(panel.textContent).toContain(
      'Tool-reported success is not requested action completion. Termination does not establish rollback.'
    );
    expect(panel.textContent).not.toContain('private-error-marker');
  });

  it('shows known incomplete responses separately from unknown outcomes, including after a language change', () => {
    receipt = makeReceipt({ status: 'unknown', stopCode: 'final_answer_missing' });
    update();
    const panel = query('#workflowProgressPanel');
    expect(panel.dataset.status).toBe('unknown');
    expect(panel.dataset.displayStatus).toBe('incomplete_response');
    expect(panel.querySelector('[role="status"]').textContent).toBe('Incomplete (response unverified)');
    expect(panel.textContent).toContain('Request outcomeResponse incomplete; completion not verified');
    window.i18nManager = {
      copy: value => (value === 'Incomplete (response unverified)' ? '未完成（回应未核实）' : value),
    };
    window.dispatchEvent(new CustomEvent('app-language-changed'));
    expect(panel.querySelector('[role="status"]').textContent).toBe('未完成（回应未核实）');
    receipt = makeReceipt({ status: 'unknown', stopCode: 'termination_unclassified' });
    update();
    expect(panel.querySelector('[role="status"]').textContent).toBe('Unknown');
    expect(panel.dataset.displayStatus).toBe('unknown');
  });

  it('limits evidence metadata, maps untrusted fields to unknown, and does not render payloads', () => {
    const untrusted = '<img src=x onerror="alert(1)">';
    receipt = makeReceipt({
      status: 'failed',
      stopCode: untrusted,
      source: untrusted,
      maxRounds: null,
      approval: { status: untrusted, count: 'invalid' },
      records: Array.from({ length: 10 }, () => ({
        name: untrusted,
        domain: untrusted,
        status: untrusted,
        round: 'secret',
        result: 'private result',
        parameters: 'private parameters',
        reason: 'private error',
      })),
      omittedCount: 2,
    });
    update();
    const panel = query('#workflowProgressPanel');
    expect(panel.textContent).toContain('Stop reasonUnknown');
    expect(panel.textContent).toContain('Request sourceUnknown');
    expect(panel.textContent).toContain('Unverified tool');
    expect(panel.querySelectorAll('li')).toHaveLength(8);
    expect(panel.textContent).toContain('Earlier records not shown: 4');
    expect(panel.innerHTML).not.toContain(untrusted);
    expect(panel.textContent).not.toContain('private result');
    expect(panel.textContent).not.toContain('private parameters');
    expect(panel.textContent).not.toContain('private error');
  });

  it('clears stale state on receipt reset and reads only the current manager rather than event detail', () => {
    receipt = makeReceipt({ status: 'completed', stopCode: 'final_response' });
    update();
    expect(query('#workflowProgressPanel').dataset.status).toBe('completed');
    expect(query('#workflowProgressPanel .workflow-progress-state').textContent).toBe('Finished');
    expect(
      [...query('#workflowProgressPanel').querySelectorAll('.workflow-progress-block')].map(el => el.dataset.state)
    ).toEqual(['completed', 'completed', 'completed', 'completed', 'completed', 'completed', 'completed', 'completed']);
    expect(query('#workflowProgressPanel').textContent).toContain('not a plan or scientific validation');
    receipt = null;
    update();
    expect(query('#workflowProgressPanel')).toBeNull();
    window.chatManager = { getRuntimeReceipt: () => ({ version: 2 }) };
    update();
    expect(query('#workflowProgressPanel')).toBeNull();
    delete window.chatManager;
    window.genomeBrowser = {
      chatManager: { getRuntimeReceipt: () => makeReceipt({ status: 'cancelled', stopCode: 'user_cancelled' }) },
    };
    update();
    expect(query('#workflowProgressPanel').textContent).toContain('Cancelled by user');
  });

  it('re-renders live language changes without adding another panel', () => {
    receipt = makeReceipt();
    update();
    window.i18nManager = {
      copy: value =>
        ({
          Progress: '进度',
          'Progress overview': '各方面进展',
          'Scope & targets': '范围与目标',
          'Confirmation preference': '确认偏好',
          Finished: '已完成',
        })[value] || value,
    };
    window.dispatchEvent(new CustomEvent('app-language-changed'));
    expect(document.querySelectorAll('#workflowProgressPanel')).toHaveLength(1);
    expect(query('.workflow-progress-title').textContent).toBe('进度');
    expect(query('.workflow-progress-blocks').getAttribute('aria-label')).toBe('各方面进展');
    expect(query('.workflow-progress-block[data-aspect="preference"]').getAttribute('title')).toContain('确认偏好');
    expect(query('.workflow-progress-block[data-aspect="scope"]').getAttribute('title')).toContain('范围与目标');
  });

  it('maps aspect progress blocks across running tools, failures, and unverified outcomes without fabricating completion', () => {
    receipt = makeReceipt({
      status: 'running',
      approval: { status: 'approved', count: 1 },
      rounds: [{ round: 2, responseObserved: true }],
      totals: { running: 1, completed: 1 },
    });
    update();
    const blockStates = () =>
      [...query('#workflowProgressPanel').querySelectorAll('.workflow-progress-block')].map(el => [
        el.dataset.aspect,
        el.dataset.state,
      ]);
    expect(blockStates()).toEqual([
      ['preference', 'completed'],
      ['scope', 'completed'],
      ['rounds', 'running'],
      ['provider', 'completed'],
      ['approval', 'completed'],
      ['execution', 'running'],
      ['safeguards', 'idle'],
      ['outcome', 'running'],
    ]);

    receipt = makeReceipt({
      status: 'unknown',
      stopCode: 'requested_action_unverified',
      totals: { completed: 1, failed: 1 },
    });
    update();
    expect(blockStates()).toEqual([
      ['preference', 'completed'],
      ['scope', 'completed'],
      ['rounds', 'warning'],
      ['provider', 'idle'],
      ['approval', 'idle'],
      ['execution', 'failed'],
      ['safeguards', 'idle'],
      ['outcome', 'warning'],
    ]);

    receipt = makeReceipt({
      status: 'blocked',
      stopCode: 'round_limit',
      rounds: [{ round: 8, responseObserved: true, suppressedCalls: 1 }],
      records: [{ name: 'neutral_tool', status: 'failed', errorCategory: 'context_consistency_failed' }],
      totals: { failed: 1 },
    });
    update();
    expect(blockStates()).toEqual([
      ['preference', 'completed'],
      ['scope', 'failed'],
      ['rounds', 'blocked'],
      ['provider', 'completed'],
      ['approval', 'idle'],
      ['execution', 'failed'],
      ['safeguards', 'blocked'],
      ['outcome', 'blocked'],
    ]);
  });
});

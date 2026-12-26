import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ToolCallReview = require('../../src/renderer/modules/chat/services/ToolCallReview');
const ChatManager = require('../../src/renderer/modules/ChatManager');
const effects = require('../../src/shared/tool-side-effects');
const { createAgentLoopHarness, openAiToolCall } = require('../helpers/agent-loop-harness');

const requests = [
  { tool_name: 'save_view_state', parameters: { token: 'private-value' }, requiresIntentApproval: true },
];
const card = () => document.querySelector('dialog.chat-tool-authorization');

const originalShowModal = HTMLDialogElement.prototype.showModal;
beforeEach(() => {
  // jsdom does not implement the browser's modal top layer.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  HTMLDialogElement.prototype.showModal = originalShowModal;
  card()?.remove();
});

describe('Interactive tool approval', () => {
  it('waits beyond the old deadline, keeps sensitive fields redacted and lets the user cancel', async () => {
    vi.useFakeTimers();
    const pending = ToolCallReview.reviewApproval(requests, undefined, '', {
      revealWorkspace: async () => ({ success: true, chatVisible: true }),
    });
    await vi.advanceTimersByTimeAsync(120000);
    expect(card()?.open).toBe(true);
    expect(card().textContent).not.toContain('private-value');
    expect(card().textContent).toContain('[redacted]');
    card().querySelector('.btn-secondary').click();
    await expect(pending).resolves.toBe(false);
    expect(card()).toBeNull();
  });

  it('aborts a pending review and never opens a stale card after a late workspace reply', async () => {
    const controller = new AbortController();
    let resolve;
    const promise = new Promise(done => {
      resolve = done;
    });
    const pending = ToolCallReview.reviewApproval(requests, controller.signal, '', { revealWorkspace: () => promise });
    await Promise.resolve();
    controller.abort();
    await expect(pending).resolves.toBe(false);
    resolve({ success: true, chatVisible: true });
    await promise;
    expect(card()).toBeNull();
  });

  it('cleans up a visible card on conversation abort', async () => {
    const controller = new AbortController();
    const pending = ToolCallReview.reviewApproval(requests, controller.signal);
    expect(card()?.open).toBe(true);
    controller.abort();
    await expect(pending).resolves.toBe(false);
    expect(card()).toBeNull();
  });

  it('reports unexpected removal as a display failure', async () => {
    const pending = ToolCallReview.reviewApproval(requests);
    card().remove();
    await expect(pending).rejects.toThrow(/unavailable/);
  });

  it('bounds a stalled workspace reveal without putting a deadline on consent', async () => {
    vi.useFakeTimers();
    const pending = ToolCallReview.reviewApproval(requests, undefined, '', {
      revealWorkspace: () => new Promise(() => {}),
    });
    const failure = expect(pending).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(10000);
    await failure;
    expect(card()).toBeNull();
  });

  it.each([
    ['display_failed', 'approval_display_failed', 'dialog was unavailable'],
    ['timed_out', 'approval_timeout', 'did not open in time'],
  ])('records %s separately from decline and blocks dispatch', async (status, stopCode, message) => {
    const name = 'set_panel_layout';
    const harness = createAgentLoopHarness({
      config: { 'chatboxSettings.toolPermissionMode': 'ask' },
      advertisedTools: [name],
      responses: [openAiToolCall(name, { panel: 'chatbox', position: 'left' })],
      tools: { [name]: () => ({ success: true }) },
      approveActions(tools) {
        if (status === 'timed_out') throw new DOMException('IPC timeout', 'TimeoutError');
        vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(() => {
          throw new Error('unavailable');
        });
        return ToolCallReview.reviewApproval(tools);
      },
    });
    expect(await harness.send('Move ChatBox to the left.')).toContain(message);
    expect(harness.toolCalls).toEqual([]);
    expect(card()).toBeNull();
    expect(harness.chatManager.getRuntimeReceipt()).toMatchObject({
      status: 'blocked',
      stopCode,
      approval: { status, count: 1 },
      totals: { blocked: 1, pending: 0, completed: 0 },
    });
  });
});

describe('Shared read-only classification', () => {
  const chat = Object.create(ChatManager.prototype);
  const pure = [
    'plan_cloning_strategy',
    'design_primers',
    'check_primer_dimer',
    'design_cloning_primers',
    'design_verification_primers',
    'domesticate_sequence',
  ];
  const writes = [
    'export_cloning_protocol',
    'simulate_cloning',
    'verify_cloning_construct',
    'design_and_verify_cloning',
  ];
  chat.builtInToolsMap = new Set([...pure, ...writes]);

  it.each(['risk', 'read_only', 'ask'])('respects %s for pure reads, saved artifacts and view changes', mode => {
    chat.chatBoxSettingsManager = { getSetting: () => mode };
    for (const tool_name of pure) {
      expect(effects.isReadOnlyToolCall(tool_name, {})).toBe(true);
      expect(chat.isReadOnlyToolForInformationalRequest(tool_name, {})).toBe(true);
      expect(chat.getChatToolPermission({ tool_name })).toBe('allow');
    }
    const expected = mode === 'read_only' ? 'block' : 'ask';
    for (const tool_name of writes) expect(chat.getChatToolPermission({ tool_name })).toBe(expected);
    expect(chat.getChatToolPermission({ tool_name: pure[0], parameters: { targetViewId: 'v' } })).toBe(expected);
  });
});

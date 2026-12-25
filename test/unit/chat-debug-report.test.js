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
  document.body.innerHTML = `<div id="llmChatPanel"><div id="chatMessages">${contents}</div><button id="copyChatDebugBtn">Copy report</button></div><div id="otherSession">${bubble('user', 'other-session-marker')}</div>`;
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
    const button = document.getElementById('copyChatDebugBtn');
    ChatDebugReport.bind(c, button);
    ChatDebugReport.bind(c, button);
    button.click();
    expect(c.getRuntimeReceipt).not.toHaveBeenCalled();
    expect(c.showNotification).not.toHaveBeenCalled();
  });
});

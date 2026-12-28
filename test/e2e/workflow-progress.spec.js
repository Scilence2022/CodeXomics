'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

test('Workflow progress observes a real ChatBox turn and stops only through its existing control', async () => {
  const root = path.join(__dirname, '..', '..');
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-workflow-progress-')));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  const fixture = path.join(profile, 'fixture.fa');
  let app;
  try {
    await fs.writeFile(
      bootstrap,
      `const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setAppPath(${JSON.stringify(root)});
require(${JSON.stringify(path.join(root, 'src/main.js'))});`
    );
    await fs.writeFile(fixture, '>neutral\nACGT\n');
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', fixture],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    let chat;
    await expect
      .poll(() => {
        chat = app.windows().find(p => new URL(p.url()).pathname.endsWith('/renderer/workspace-chat.html'));
        return Boolean(chat);
      })
      .toBe(true);
    await chat.waitForFunction(() =>
      Boolean(window.workspaceChatHost?.chatManager?.workspaceWindows?.some(w => w.genomeId))
    );
    await chat.evaluate(async () => {
      const cm = window.workspaceChatHost.chatManager;
      await cm.chatHistoryReady;
      // The existing lifecycle, scope guard and renderer are real. A deterministic
      // provider reply prevents network or research/tool operations in this test.
      cm.llmConfigManager.isConfigured = () => true;
      cm.showThinkingProcess = true;
      cm.getChatboxModelSelection = () => ({ providerKey: 'local', model: 'stub' });
      cm.llmConfigManager.sendMessageWithHistory = async (_history, _context, _memory, options) =>
        new Promise(resolve => {
          window.workflowFinishProvider = value => {
            options.onProviderRequest?.({
              provider: 'neutral-fixture',
              model: 'local-stub',
              outcome: 'completed',
              durationMs: 17,
              streaming: false,
              tokenUsage: { promptTokens: 5, completionTokens: 3, totalTokens: 8 },
            });
            resolve(value);
          };
        });
      window.startWorkflowFixture = message => {
        window.workflowFinishProvider = null;
        window.workflowTurn = cm.sendMessageProgrammatically(message);
      };
      window.startWorkflowFixture('Hello; say hello without tools.');
    });
    await chat.waitForFunction(() => typeof window.workflowFinishProvider === 'function');
    const panel = chat.locator('#workflowProgressPanel');
    await expect(panel).not.toHaveAttribute('open', '');
    await expect(panel).toHaveAttribute('data-status', 'running');
    await expect(panel.locator('.workflow-progress-block')).toHaveCount(8);
    await expect(panel.locator('.workflow-progress-block[data-aspect="preference"]')).toHaveAttribute(
      'data-state',
      'completed'
    );
    await expect(panel.locator('.workflow-progress-block[data-aspect="scope"]')).toHaveAttribute(
      'data-state',
      'completed'
    );
    await expect(panel.locator('.workflow-progress-block[data-aspect="outcome"]')).toHaveAttribute(
      'data-state',
      'running'
    );
    await expect(panel).toContainText('Observed round / limit');
    await expect(panel).toContainText('Request outcome');
    await expect(panel).toContainText('In progress');
    await expect(panel).toContainText('Pause and resume are unavailable');
    await expect(panel.locator('button')).toHaveCount(0);
    await chat.evaluate(async () => {
      window.workflowFinishProvider('Hello. No operations performed.');
      await window.workflowTurn;
    });
    await expect(panel).toHaveAttribute('data-status', 'completed');
    await expect(panel.locator('.workflow-progress-state')).toHaveText('Finished');
    await expect(panel.locator('.workflow-progress-block[data-state="completed"]')).toHaveCount(8);
    await expect(panel).not.toHaveAttribute('open', '');
    await expect(panel).toContainText('Final response reported');
    await expect(panel).toContainText('not a plan or scientific validation');
    await expect(chat.locator('#chatMessages')).toContainText('Hello. No operations performed.');
    // Exercise the real one-click UI using a clipboard spy, without touching
    // the host clipboard or transmitting conversation content.
    await chat.evaluate(() => {
      navigator.clipboard.writeText = async text => {
        window.chatDebugCopy = text;
      };
      const messages = document.getElementById('chatMessages');
      const reasoning = document.createElement('pre');
      reasoning.hidden = true;
      reasoning.textContent = 'hidden-fixture-reasoning';
      const activity = messages.querySelector('.thinking-process');
      activity.querySelector('.thinking-content').appendChild(reasoning);
      const round = activity.querySelector('.activity-round');
      round.open = false;
      round
        .querySelector('.activity-round-body')
        .insertAdjacentHTML(
          'beforeend',
          '<details><summary>Show detailed data</summary><div>nested fixture result</div></details>'
        );
      window.workspaceChatHost.chatManager.setActivityPanelCollapsed(activity, true);
      document.getElementById('workflowProgressPanel').open = false;
    });
    for (const [id, label] of [
      ['newChatBtn', 'New Chat'],
      ['chatHistoryBtn', 'History'],
    ]) {
      const button = chat.locator('#' + id);
      await expect(button).toHaveText('');
      await expect(button).toHaveAttribute('title', label);
      await expect(button).toHaveAccessibleName(label);
    }
    await expect(chat.locator('#copyChatContextBtn')).toBeHidden();
    await chat.locator('#chatMoreBtn').click();
    await chat.locator('#copyChatContextBtn').click();
    await expect.poll(() => chat.evaluate(() => window.chatDebugCopy)).toContain('Hello. No operations performed.');
    const debugCopy = await chat.evaluate(() => window.chatDebugCopy);
    expect(debugCopy).toContain('Hello; say hello without tools.');
    await expect(chat.locator('#copyChatContextBtn')).toBeHidden();
    expect(debugCopy).toContain('Agent Activity');
    expect(debugCopy).toContain('Round 1');
    expect(debugCopy).toContain('nested fixture result');
    expect(debugCopy).toContain('Progress');
    expect(debugCopy).toContain('Request outcome: Final response reported');
    expect(debugCopy).not.toContain('hidden-fixture-reasoning');
    await expect(chat.locator('#chatMessages .thinking-content')).toBeHidden();
    await expect(panel).not.toHaveAttribute('open', '');
    await panel.locator('summary').click();
    await expect(panel).toContainText('Suppressed call candidates (retained rounds)');
    await expect(panel).toContainText(
      'Tool-reported success is not requested action completion. Termination does not establish rollback.'
    );

    await chat.evaluate(() => window.startWorkflowFixture('Say hello again without tools.'));
    await chat.waitForFunction(() => typeof window.workflowFinishProvider === 'function');
    await expect(panel).toHaveAttribute('data-status', 'running');
    await expect(chat.locator('#abortChatBtn')).toBeVisible();
    await chat.locator('#abortChatBtn').evaluate(button => button.click());
    await expect(panel).toHaveAttribute('data-status', 'cancelled');
    await expect(panel).toContainText('Cancelled by user');
    await chat.evaluate(async () => {
      // The postponed mock provider can finish after cancellation. It cannot
      // replace the already observed terminal state or revive the receipt.
      window.workflowFinishProvider('Late reply');
      await window.workflowTurn;
    });
    await expect(panel).toHaveAttribute('data-status', 'cancelled');

    await chat.evaluate(() => window.workspaceChatHost.resetSession());
    await expect(panel).toHaveCount(0);
    await chat.evaluate(() => {
      window.chatDebugCopy = 'unchanged-clipboard';
    });
    await chat.locator('#chatMoreBtn').click();
    await chat.locator('#copyChatContextBtn').click();
    await expect.poll(() => chat.evaluate(() => window.chatDebugCopy)).toBe('unchanged-clipboard');
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

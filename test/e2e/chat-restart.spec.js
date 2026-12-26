'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

test('relaunch starts fresh and history restores activity and tool exchanges on demand', async () => {
  const root = path.join(__dirname, '..', '..');
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-chat-restart-'));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  const fixture = path.join(profile, 'test.fa');
  let app;
  const launch = async () => {
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', fixture],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    let view;
    await expect
      .poll(() => {
        view = app.windows().find(page => new URL(page.url()).pathname.endsWith('/renderer/workspace-chat.html'));
        return Boolean(view);
      })
      .toBe(true);
    await view.waitForFunction(() => Boolean(window.genomeBrowser?.chatManager?.chatHistoryReady));
    await view.evaluate(() => window.genomeBrowser.chatManager.chatHistoryReady);
    return view;
  };

  try {
    await fs.writeFile(
      bootstrap,
      `const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setAppPath(${JSON.stringify(root)});
require(${JSON.stringify(path.join(root, 'src/main.js'))});
`
    );
    await fs.writeFile(fixture, '>fixture\nACGT\n');
    let view = await launch();
    await view.waitForFunction(() => window.genomeBrowser.chatManager.workspaceWindows?.some(tab => tab.genomeId));
    const original = await view.evaluate(() => {
      const cm = window.genomeBrowser.chatManager;
      return cm.setWorkspaceScope({ mode: 'selected', windowIds: [cm.workspaceActiveWindowId] }).bindings[0];
    });
    expect(original.sourceSha256).toMatch(/^[a-f0-9]{64}$/);
    await view.evaluate(async () => {
      const cm = window.genomeBrowser.chatManager;
      document.querySelector('#contextModeToggle').click();
      const names = ['get_current_state', 'get_genome_info'];
      let round = 0;
      cm.llmConfigManager.isConfigured = () => true;
      cm.llmConfigManager.sendMessageWithHistory = async () => {
        const name = names[round++];
        return name
          ? {
              role: 'assistant',
              content: null,
              finish_reason: 'tool_calls',
              provider: 'openai',
              tool_calls: [{ id: 'call_' + round, type: 'function', function: { name, arguments: '{}' } }],
            }
          : 'Both checks are complete.';
      };
      cm.buildSystemMessage = async () => {
        cm.lastSystemPromptMetadata = { selectedTools: names.map(name => ({ name })) };
        return 'Run the requested checks.';
      };
      cm.shouldTerminateAfterToolExecution = () => false;
      cm.isSmartExecutionEnabled = false;
      cm.executeToolByName = async name => ({ success: true, value: 'saved-' + name });
      await cm.sendMessageProgrammatically('Check the current state and get genome info.');
    });
    await expect(view.locator('#chatMessages .activity-round')).toHaveCount(3);
    await expect(view.locator('#chatMessages')).toContainText('Both checks are complete.');
    await app.close();
    app = null;

    view = await launch();
    await expect(view.locator('#chatMessages .user-message')).toHaveCount(0);
    await expect(view.locator('[data-scope-mode="active"]')).toHaveAttribute('aria-selected', 'true');
    await view.evaluate(() => window.workspaceChatHost.openSessionsDrawer());
    await view.locator('.workspace-session-card').filter({ hasText: 'Check the current state' }).click();
    await view.waitForFunction(() => window.genomeBrowser.chatManager.getWorkspaceScope().unresolvedCount === 0);
    const rebound = await view.evaluate(() => window.genomeBrowser.chatManager.getWorkspaceScope());
    expect(rebound.windowIds).toEqual([rebound.activeWindowId]);
    expect(rebound.activeWindowId).not.toBe(original.windowId);
    expect(rebound.windows[0].genomeId).toBe(original.genomeId);
    const panel = view.locator('#chatMessages .thinking-process');
    await expect(panel).toHaveCount(1);
    await expect(panel.locator('.activity-round')).toHaveCount(3);
    await expect(panel).toContainText('saved-get_genome_info');
    await panel.locator('.thinking-header').evaluate(header => header.click());
    await expect(panel.locator('.thinking-header')).toHaveAttribute('aria-expanded', 'true');
    await expect(view.locator('#contextModeToggle')).not.toBeChecked();
    const history = await view.evaluate(async () => {
      const cm = window.genomeBrowser.chatManager;
      let request;
      cm.llmConfigManager.isConfigured = () => true;
      cm.llmConfigManager.sendMessageWithHistory = async messages => {
        request ??= structuredClone(messages);
        return 'The two saved values are saved-get_current_state and saved-get_genome_info.';
      };
      await cm.sendMessageProgrammatically('What did the two checks report?');
      return request;
    });
    expect(history.map(msg => msg.role)).toEqual([
      'system',
      'user',
      'assistant',
      'tool',
      'assistant',
      'tool',
      'assistant',
      'user',
    ]);
    expect(history.filter(msg => msg.tool_calls).map(msg => msg.tool_calls[0].id)).toEqual(['call_1', 'call_2']);
    expect(history.filter(msg => msg.role === 'tool').map(msg => msg.tool_call_id)).toEqual(['call_1', 'call_2']);
    expect(history[3].content).toContain('saved-get_current_state');
    expect(history[5].content).toContain('saved-get_genome_info');

    await view.evaluate(async () => {
      const cm = window.genomeBrowser.chatManager;
      cm.startNewChat();
      cm.configManager.addChatMessage('Second conversation', 'user');
      await cm.configManager.writeChatCheckpoint();
    });
    await app.close();
    app = null;
    view = await launch();
    await expect(view.locator('#chatMessages .user-message')).toHaveCount(0);
    await view.evaluate(() => window.workspaceChatHost.openSessionsDrawer());
    await expect(view.locator('.workspace-session-card')).toHaveCount(2);
    await view.locator('.workspace-session-card').filter({ hasText: 'Second conversation' }).click();
    await expect(view.locator('#chatMessages')).toContainText('Second conversation');
    await expect(view.locator('#chatMessages')).not.toContainText('Both checks are complete.');
    const originalView = app.windows().find(page => new URL(page.url()).pathname.endsWith('/renderer/index.html'));
    const otherOpened = app.waitForEvent('window', page =>
      new URL(page.url()).pathname.endsWith('/renderer/workspace-chat.html')
    );
    await app.evaluate(({ Menu }) => {
      const file = Menu.getApplicationMenu().items.find(item => item.label === 'File');
      const create = file.submenu.items.find(item => item.label === 'New Window');
      create.click(create);
    });
    const other = await otherOpened;
    await other.waitForFunction(() => Boolean(window.genomeBrowser?.chatManager?.chatHistoryReady));
    await other.evaluate(() => window.genomeBrowser.chatManager.chatHistoryReady);
    await expect(other.locator('#chatMessages')).not.toContainText('Second conversation');
    await view.evaluate(async () => {
      const config = window.genomeBrowser.chatManager.configManager;
      config.config.app.maxRecentFiles = 27;
      await config.saveConfig();
    });
    const saved = await other.evaluate(async () => {
      const config = window.genomeBrowser.chatManager.configManager;
      config.config.app.autoBackup = false;
      config.addChatMessage('Other window', 'user');
      await config.saveConfig();
      return (await window.electronAPI.loadConfigData()).config;
    });
    expect(saved.app).toMatchObject({ maxRecentFiles: 27, autoBackup: false });
    expect(saved.chat.history.map(message => message.message)).toEqual(['Other window']);
    const primary = await view.evaluate(async () => (await window.electronAPI.loadConfigData()).config.chat);
    expect(primary.history.at(-1).message).toBe('Second conversation');

    // The sessions drawer must replace the model's history as well as the DOM.
    await view.evaluate(() => window.workspaceChatHost.openSessionsDrawer());
    await view
      .locator('.workspace-session-card')
      .filter({ hasText: 'Check the current state' })
      .evaluate(card => card.click());
    await expect(view.locator('#workspaceSessionsDrawer')).not.toHaveClass(/open/);
    const restored = await view.evaluate(async () => {
      const host = window.workspaceChatHost;
      const cm = host.chatManager;
      cm.buildSystemMessage = async () => 'System';
      const messages = await cm.buildConversationHistory('Follow up on the original session');
      return {
        messages,
        scope: cm.configManager.getChatHistory()[0].scope,
        sessionId: host.currentSessionId,
      };
    });
    expect(restored.sessionId).not.toBe(primary.workspaceSessionId);
    expect(restored.scope.mode).toBe('selected');
    expect(restored.scope.bindings).toEqual([original]);
    expect(restored.scope.windowIds).toHaveLength(1);
    expect(restored.messages.filter(msg => msg.role === 'tool').map(msg => msg.tool_call_id)).toEqual([
      'call_1',
      'call_2',
    ]);
    expect(JSON.stringify(restored.messages)).not.toContain('Second conversation');
    await expect(view.locator('#chatMessages')).toContainText('Both checks are complete.');
    await expect(view.locator('#chatMessages')).not.toContainText('Second conversation');
    // Three rounds in the first turn and one in the follow-up.
    await expect(view.locator('#chatMessages .activity-round')).toHaveCount(4);

    // Dispatch through real IPC with another genome window open.
    const scoped = await view.evaluate(async () => {
      const cm = window.workspaceChatHost.chatManager;
      const target = await cm.captureTurnWorkspaceTarget();
      cm.activeTurnTarget = target;
      try {
        const result = await cm.runOnTabs({ tool: 'get_current_state' });
        const otherId = target.windows.find(tab => tab.windowId !== target.activeWindowId).windowId;
        const denied = await cm.runOnTabs({ tool: 'get_current_state', windowIds: [otherId] });
        return { count: result.tabCount, succeeded: result.succeeded, denied: denied.success };
      } finally {
        await window.ipcRenderer.invoke('workspace-chat:end-turn', target.turnId);
        cm.activeTurnTarget = null;
      }
    });
    expect(scoped).toEqual({ count: 1, succeeded: 1, denied: false });

    // A new revision at the same path invalidates both a pinned turn and the saved selection.
    const pin = await view.evaluate(() => window.workspaceChatHost.chatManager.captureTurnWorkspaceTarget());
    await fs.writeFile(fixture, '>fixture\nTGCA\n');
    // Use a window-bound import to load the new revision of the already open file.
    const reloaded = await originalView.evaluate(
      file => window.genomeBrowser.fileManager.loadFile(file, { reportErrors: false }),
      fixture
    );
    expect(reloaded.success).toBe(true);
    await expect(view.locator('#workspaceScopeHint')).toContainText('Selection unavailable');
    const stale = await view.evaluate(
      target =>
        window.ipcRenderer.invoke('workspace-chat:execute-tool', {
          toolName: 'get_current_state',
          windowId: target.targetIds[0],
          turnId: target.turnId,
        }),
      pin
    );
    expect(stale.error).toMatch(/Genome changed/);
    await expect(
      view.evaluate(() => window.workspaceChatHost.chatManager.captureTurnWorkspaceTarget())
    ).rejects.toThrow(/scope unavailable/);

    // Two live ChatBoxes can resume one conversation. Concurrent continuations
    // retain both transcripts, and queued saves follow the ID of the copy.
    const resume = (page, id) => page.evaluate(id => window.workspaceChatHost.loadSession(id), id);
    await resume(other, restored.sessionId);
    await expect(other.locator('#chatMessages')).toContainText('Both checks are complete.');
    const append = (page, text) =>
      page.evaluate(async text => {
        const host = window.workspaceChatHost;
        host.configManager.addChatMessage(text, 'user');
        const first = host.flushSessionSave();
        host.configManager.addChatMessage(text + ' reply', 'assistant');
        await Promise.all([first, host.flushSessionSave()]);
        await host.configManager.writeChatCheckpoint();
        return host.currentSessionId;
      }, text);
    expect(await append(view, 'Primary edit')).toBe(restored.sessionId);
    await expect(other.locator('#workspaceChatToastHost')).toContainText('Chat changed elsewhere');
    const copyId = await append(other, 'Independent edit');
    expect(copyId).not.toBe(restored.sessionId);
    await resume(view, copyId);
    await expect(view.locator('#chatMessages')).toContainText('Independent edit reply');
    await expect(view.locator('#chatMessages')).not.toContainText('Primary edit');
    await resume(view, restored.sessionId);
    await expect(view.locator('#chatMessages')).toContainText('Primary edit reply');
    await expect(view.locator('#chatMessages')).not.toContainText('Independent edit');
    await view.evaluate(() => window.workspaceChatHost.configManager.writeChatCheckpoint());
    await resume(other, restored.sessionId);
    expect(await append(other, 'Remote follow-up')).toBe(restored.sessionId);
    await app.close();
    app = null;
    view = await launch();
    await expect(view.locator('#chatMessages .user-message')).toHaveCount(0);
    await resume(view, restored.sessionId);
    await expect(view.locator('#chatMessages')).toContainText('Remote follow-up reply');
    await expect(view.locator('#chatMessages')).not.toContainText('Independent edit');
    await expect(view.locator('#workspaceScopeHint')).toContainText('Selection unavailable');
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

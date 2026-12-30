'use strict';

const settingsDocument = require('./settings-document');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

test('genome prompts reach the workspace and protect the target against CLI changes', async () => {
  const root = path.join(__dirname, '..', '..');
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-chat-restart-'));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  const fixture = path.join(profile, 'test.fa');
  let app;
  const cliDir = path.join(profile, 'cli');
  const launch = async () => {
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', fixture],
      env: { ...process.env, CODEXOMICS_CLI_DIR: cliDir, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    let tab;
    await expect
      .poll(() => {
        tab = app.windows().find(page => page.url().includes('/renderer/index.html'));
        return Boolean(tab);
      })
      .toBe(true);
    await tab.waitForFunction(() => window.chatManager?.configManager?.isInitialized);
    await tab.evaluate(() => window.chatManager.chatHistoryReady);
    await tab.waitForFunction(async () => {
      const state = await window.ipcRenderer.invoke('workspace-chat:get-state');
      return state.windows?.some(tab => tab.genomeId && tab.loadId);
    });
    expect(app.windows().some(page => page.url().includes('/renderer/workspace-chat.html'))).toBe(false);
    const draft = await tab.evaluate(() =>
      window.ipcRenderer.invoke('workspace-chat:submit', { kind: 'draft', text: 'Cold start draft' })
    );
    expect(draft.success, draft.error).toBe(true);
    let view;
    await expect
      .poll(() => {
        view = app.windows().find(page => new URL(page.url()).pathname.endsWith('/renderer/workspace-chat.html'));
        return Boolean(view);
      })
      .toBe(true);
    await view.waitForFunction(() => Boolean(window.genomeBrowser?.chatManager?.chatHistoryReady));
    await view.evaluate(() => window.genomeBrowser.chatManager.chatHistoryReady);
    await expect(view.locator('#chatInput')).toHaveValue('Cold start draft');
    await expect(view.locator('#chatMessages .user-message')).toHaveCount(0);
    await view.locator('#chatInput').fill('');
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
    const legacy = path.join(profile, 'config', 'chat-history.json');
    const prior = { visible: false, history: [{ message: 'Old tab transcript', sender: 'user' }] };
    await fs.mkdir(path.dirname(legacy), { recursive: true });
    await fs.writeFile(legacy, JSON.stringify(prior));
    const view = await launch();
    await view.waitForFunction(() => window.genomeBrowser.chatManager.workspaceWindows?.some(tab => tab.genomeId));

    const tab = app.windows().find(page => page.url().includes('/renderer/index.html'));
    expect(
      await tab.evaluate(async () => {
        const manager = window.chatManager;
        await manager.chatHistoryReady;
        await manager.configManager.saveConfig();
        return {
          panel: Boolean(document.getElementById('llmChatPanel')),
          modelSelector: Boolean(window.chatModelSelector),
          history: manager.configManager.getChatHistory(),
          conversations: ['history', 'context', 'transcript', 'intent', 'visualPerception'].filter(
            k => manager.services[k]
          ),
          agents: Boolean(manager.multiAgentSystem || manager.smartExecutor || manager.toolExecutionTracker),
          ready: !!window.genomeBrowser.toolExecutor,
        };
      })
    ).toEqual({ panel: false, modelSelector: false, history: [], conversations: [], agents: false, ready: true });
    expect(JSON.parse(await fs.readFile(legacy, 'utf8'))).toEqual(prior);
    await view.evaluate(() => {
      const m = window.chatManager;
      m.llmConfigManager.isConfigured = () => true;
      m.llmConfigManager.sendMessageWithHistory = async () =>
        window.completeResponse
          ? 'Done.'
          : new Promise(resolve => {
              window.completeResponse = () => resolve('Workspace reply.');
            });
    });
    const dockedWidth = await tab.evaluate(() => window.innerWidth);
    await tab.evaluate(() => window.ipcRenderer.invoke('workspace-chat:set-visible', { visible: false }));
    await expect.poll(() => tab.evaluate(() => window.innerWidth)).toBeGreaterThan(dockedWidth);
    await tab.evaluate(() => window.genomeBrowser.searchPDBStructures('example'));
    await expect.poll(() => tab.evaluate(() => window.innerWidth)).toBe(dockedWidth);
    await view.waitForFunction(() => !!window.completeResponse, null, { timeout: 8000 });
    await expect(view.locator('#chatMessages .user-message')).toHaveCount(1);
    expect(await tab.evaluate(() => window.chatManager.configManager.getChatHistory())).toEqual([]);
    const { spawnSync } = require('node:child_process');
    const cli = tool =>
      spawnSync(
        process.execPath,
        [
          'bin/codexomics.js',
          'call',
          tool,
          '--json',
          ...(tool === 'navigate_to_position' ? ['--param', 'start=1'] : []),
        ],
        {
          env: { ...process.env, CODEXOMICS_CLI_DIR: cliDir },
          encoding: 'utf8',
          timeout: 5000,
        }
      );
    const busy = await tab.evaluate(() => window.chatManager.sendMessageProgrammatically('Do not queue me'));
    expect(busy.success).toBe(false);
    expect(busy.error).toMatch(/busy/i);
    const result = cli('navigate_to_position');
    expect(JSON.parse(result.stdout).error.code).toBe('BUSY');
    expect(cli('get_current_state').status).toBe(0);
    await view.evaluate(() => window.completeResponse());
    await view.waitForFunction(() => !window.chatManager.conversationState.isProcessing);
    await expect(view.locator('#chatMessages .assistant-message').last()).toBeVisible();

    await tab.evaluate(() => {
      const owner = window.chatManager;
      owner.llmConfigManager.isConfigured = () => true;
      window.agentRequests = [];
      owner.llmConfigManager.sendMessageWithHistory = async messages => {
        window.agentRequests.push(messages.filter(m => m.role === 'user').map(m => m.content));
        return 'Isolated answer.';
      };
    });
    for (const question of ['first question', 'second question']) {
      const reply = spawnSync(process.execPath, ['bin/codexomics.js', 'chat', question, '--json'], {
        env: { ...process.env, CODEXOMICS_CLI_DIR: cliDir },
        encoding: 'utf8',
        timeout: 10000,
      });
      expect(JSON.parse(reply.stdout).data?.response, reply.stdout).toBe('Isolated answer.');
    }
    const isolated = await tab.evaluate(async () => {
      const browser = window.genomeBrowser;
      const manager = await browser.initializeBenchmarkSystemOnDemand();
      return {
        requests: window.agentRequests,
        local: browser.configManager.getChatHistory(),
        separate: manager.chatManager !== browser.chatManager && browser.chatManager === window.chatManager,
        benchmark: manager.chatManager.configManager.getChatHistory(),
      };
    });
    expect(isolated.separate).toBe(true);
    expect(isolated.local).toEqual([]);
    expect(isolated.benchmark).toEqual([]);
    expect(JSON.stringify(isolated.requests.at(-1))).not.toContain('first question');
    await view.evaluate(() => window.workspaceChatHost.setChatDetached(true));
    await expect(view.locator('body')).toHaveAttribute('data-detached', 'true');
    const draft = await tab.evaluate(() =>
      window.ipcRenderer.invoke('workspace-chat:submit', { kind: 'draft', text: 'Detached draft' })
    );
    expect(draft.success, draft.error).toBe(true);
    await expect(view.locator('#chatInput')).toHaveValue('Detached draft');
    await expect(view.locator('#chatMessages .user-message')).toHaveCount(1);
    await view.locator('#chatModelMenuTrigger').click();
    await view.locator('.chat-model-menu-settings').click();
    await expect(view.locator('#chatModelMenuPopover')).toBeHidden();
    const settings = await settingsDocument(app);
    await expect.poll(() => settings.evaluate(() => window.settingsCenter.activePaneId)).toBe('ai.providers');
    await expect(settings.locator('#llmConfigModal')).toBeVisible();
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

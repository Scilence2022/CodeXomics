'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

test('Workspace AI searches approved files through a real tool round', async () => {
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
    const view = await launch();
    const settingsDocument = require('./settings-document');
    await view.locator('.workspace-search-bar select').selectOption('local');
    await view.locator('.workspace-search-bar button').first().click();
    const file = path.join(profile, 'notes.txt');
    await fs.writeFile(file, 'The blue atlas has forty maps.');
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ filePaths: [file] });
    }, file);
    await view.locator('[data-files="choose"]').click();
    await expect(view.locator('.workspace-search-panel .files')).toHaveText('notes.txt');
    await view.keyboard.press('Escape');
    const result = await view.evaluate(async () => {
      const cm = window.chatManager;
      cm.llmConfigManager.isConfigured = () => true;
      let calls = 0;
      let transcript = '';
      cm.llmConfigManager.sendMessageWithHistory = async messages => {
        transcript = JSON.stringify(messages.slice(-2));
        if (calls++) return 'Forty maps [S1].';
        return {
          role: 'assistant',
          content: null,
          finish_reason: 'tool_calls',
          provider: 'openai',
          tool_calls: [
            {
              id: 'search',
              type: 'function',
              function: {
                name: 'search_workspace',
                arguments: JSON.stringify({ query: 'blue atlas', sources: ['documents'] }),
              },
            },
          ],
        };
      };
      await cm.sendMessageProgrammatically('Search my documents for blue atlas.');
      return { transcript, log: cm.searchSession?.log };
    });
    expect(result.transcript, JSON.stringify(result.log)).toContain('forty maps');
    await expect(view.locator('#chatMessages')).toContainText('notes.txt');
    await view.locator('.workspace-search-bar select').selectOption('deep');
    await fs.writeFile(file, 'The blue atlas now has fifty maps. Check edition two.');
    const deep = await view.evaluate(async () => {
      const cm = window.chatManager;
      let calls = 0;
      cm.llmConfigManager.sendMessageWithHistory = async () => {
        calls++;
        if (calls === 2) return 'Preliminary count [S1].';
        if (calls > 3) return 'Verified count [S1], see [S42].';
        return {
          role: 'assistant',
          content: null,
          finish_reason: 'tool_calls',
          provider: 'openai',
          tool_calls: [
            {
              id: 'query_' + calls,
              type: 'function',
              function: {
                name: 'search_workspace',
                arguments: JSON.stringify({ query: calls === 1 ? 'atlas' : 'edition two', sources: ['documents'] }),
              },
            },
          ],
        };
      };
      const answer = await cm.sendMessageProgrammatically('Research the atlas editions in my documents.');
      return { answer, calls, first: cm.searchSession.refs.get('S1')?.text, log: cm.searchSession.log };
    });
    expect(deep.calls, JSON.stringify(deep)).toBe(4);
    expect(deep.first).toContain('fifty maps');
    expect(deep.answer).toContain('[unverified source]');
    await view.locator('.workspace-search-bar button').first().click();
    await expect(view.getByText('Save Markdown report')).toBeVisible();
    await view.evaluate(dir => {
      window.chatManager.currentWorkingDirectory = dir;
      window.chatManager.defaultDownloadDirectory = dir;
    }, profile);
    await view.getByText('Save Markdown report').click();
    await expect(view.locator('.workspace-search-bar span')).toHaveText('Report saved');
    const report = (await fs.readdir(profile)).find(name => /^research-.*\.md$/.test(name));
    const saved = await fs.readFile(path.join(profile, report), 'utf8');
    expect(saved).toContain('notes.txt');
    expect(saved).toContain('S1 · notes.txt');
    expect(saved).toContain('p. 1');
    expect(saved).toContain('distinct records 1');
    expect(saved).toContain('[unverified source]');
    expect(saved).not.toContain(profile);
    await view.locator('[data-files="clear"]').click();
    await expect(view.locator('.workspace-search-panel .files')).toHaveText('No additional files');
    await view.keyboard.press('Escape');
    await view.locator('.workspace-search-bar button').last().click();
    const tab = await settingsDocument(app);
    await expect(tab.locator('#aiSearchOnline')).toBeVisible();
    await tab.locator('#aiSearchOnline').check();
    await tab.locator('#saveAiSearch').evaluate(el => el.click());
    await expect
      .poll(() => tab.evaluate(async () => (await window.ipcRenderer.invoke('workspace-search:settings')).online))
      .toBe(true);
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

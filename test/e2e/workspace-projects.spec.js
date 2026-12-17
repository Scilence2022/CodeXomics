'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

test('Project Manager opens linked conversations and project scope survives restart', async () => {
  const root = path.join(__dirname, '..', '..');
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-project-chat-')));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  const fixture = path.join(profile, 'fixture.fa');
  let app;
  const launch = async () => {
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
    await chat.waitForFunction(() => window.workspaceChatHost?.chatManager?.workspaceWindows?.some(w => w.genomeId));
    return chat;
  };
  try {
    await fs.writeFile(
      bootstrap,
      `const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setAppPath(${JSON.stringify(root)});
require(${JSON.stringify(path.join(root, 'src/main.js'))});`
    );
    await fs.writeFile(fixture, '>fixture\nACGT\n');
    const project = {
      name: 'Sample',
      dataFolderPath: profile,
      files: [{ id: '1', name: 'fixture.fa', path: 'fixture.fa' }],
      folders: [],
      metadata: {},
    };
    const projects = { alpha: project, beta: { ...project, dataFolderPath: path.join(profile, 'other') } };
    await fs.writeFile(path.join(profile, 'projects.json'), JSON.stringify({ projects }));
    let chat = await launch();
    await app.evaluate(({ Menu, BrowserWindow }) => {
      const group = Menu.getApplicationMenu().items.find(item => item.label === 'Project');
      const item = group.submenu.items.find(entry => entry.label === 'Project Manager');
      item.click(item, BrowserWindow.getFocusedWindow(), {});
    });
    let manager;
    await expect
      .poll(() => {
        manager = app.windows().find(p => p.url().endsWith('/project-manager.html'));
        return Boolean(manager);
      })
      .toBe(true);
    await manager.locator('[data-project-id="alpha"] .tree-label').click();
    await manager.locator('#projectChatsBtn').click();
    await expect(chat.locator('#workspaceProjectFilter')).toHaveValue('alpha');
    await expect(chat.locator('#workspaceProjectSummary')).toContainText('1 of 1');
    await chat.locator('#newSessionFromDrawerBtn').evaluate(button => button.click());
    await expect(chat.locator('#workspaceChatProjects')).toContainText('Sample');
    await chat.evaluate(async () => {
      const host = window.workspaceChatHost;
      host.configManager.addChatMessage('Project note', 'user');
      await host.openSessionsDrawer();
    });
    await chat.locator('#workspaceProjectFilter').selectOption('beta');
    await expect(chat.locator('#workspaceProjectSummary')).toContainText('0 of 1');
    await expect(chat.locator('.workspace-session-card')).toHaveCount(0);
    await chat.locator('#workspaceProjectLink').evaluate(button => button.click());
    await expect(chat.locator('.workspace-session-card')).toHaveCount(1);
    await chat.evaluate(() => window.workspaceChatHost.configManager.writeChatCheckpoint());
    await app.close();
    app = null;
    chat = await launch();
    await expect(chat.locator('#chatMessages')).toContainText('Project note');
    const restored = await chat.evaluate(() => {
      const host = window.workspaceChatHost;
      const scope = host.chatManager.getWorkspaceScope();
      return { ids: host.conversation.projects.map(p => p.id), mode: scope.mode, count: scope.windowIds.length };
    });
    expect(restored).toEqual({ ids: ['alpha', 'beta'], mode: 'selected', count: 1 });
    await chat.evaluate(() => window.workspaceChatHost.openSessionsDrawer('beta'));
    await chat.locator('#workspaceProjectLink').evaluate(button => button.click());
    await expect(chat.locator('.workspace-session-card')).toHaveCount(0);
    await chat.locator('#newSessionFromDrawerBtn').evaluate(button => button.click());
    await expect(
      chat.evaluate(() => window.workspaceChatHost.chatManager.captureTurnWorkspaceTarget())
    ).rejects.toThrow(/scope unavailable/);
    await chat.evaluate(() => window.workspaceChatHost.openSessionsDrawer('alpha'));
    await expect(chat.locator('.workspace-session-card')).toContainText('Project note');
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

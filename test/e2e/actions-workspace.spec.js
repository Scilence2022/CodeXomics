'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

test('Actions projects restore private notes and report copies after relaunch', async () => {
  const root = path.join(__dirname, '..', '..');
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-actions-'));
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
        view = app.windows().find(page => new URL(page.url()).pathname.endsWith('/renderer/index.html'));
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
    await view.waitForFunction(() =>
      Boolean(
        window.genomeBrowser?.currentChromosome &&
        window.genomeBrowser?.currentSequence?.[window.genomeBrowser.currentChromosome]
      )
    );
    const waitForActionsPanel = async () => {
      let panelPage;
      await expect
        .poll(async () => {
          for (const page of app.windows()) {
            if (page.isClosed()) continue;
            if (await page.locator('#actionReferenceModal').count()) {
              panelPage = page;
              return true;
            }
          }
          return false;
        })
        .toBe(true);
      return panelPage;
    };
    const open = async pane => {
      await view.evaluate(pane => window.actionReference.open({ id: 'protein', pane }), pane);
      return waitForActionsPanel();
    };
    let panel = await open('notes');
    const host = app.windows().find(page => page.url().includes('/workspace-host.html'));
    const actionsTab = host.locator('[data-document-id]').filter({ hasText: 'Molecular Actions' });
    await expect(actionsTab).toBeVisible();
    // The visible workbench remains metadata-only. Selecting a tab for scope
    // through the existing controls does not focus that tab or run an action.
    let chat;
    await expect
      .poll(() => {
        chat = app.windows().find(page => page.url().includes('/workspace-chat.html'));
        return Boolean(chat);
      })
      .toBe(true);
    await expect(chat.locator('#workspaceCurrentTab')).toContainText('Molecular Actions');
    await expect(chat.locator('#workspaceCurrentTab')).toContainText('metadata only');
    // Workspace tab labels use filenames, not the FASTA record identifier.
    await expect(chat.locator('#workspaceAssociatedTab')).toContainText(path.basename(fixture));
    await expect(chat.locator('#workspaceAssociatedTab')).toHaveAttribute('data-context-status', 'out_of_scope');
    await expect(chat.locator('#workspacePermissionStatus')).toHaveAttribute('data-permission-mode', 'risk');
    await chat.locator('#chatPermissionSelect').selectOption('read_only');
    await expect(chat.locator('#workspacePermissionStatus')).toHaveAttribute('data-permission-mode', 'read_only');
    await expect(chat.locator('#workspaceAssociatedTab')).toHaveAttribute('data-context-status', 'out_of_scope');
    await chat.locator('[data-scope-mode="selected"]').evaluate(button => button.click());
    await expect(chat.locator('.workspace-genome-pill.in-scope')).toHaveCount(0);
    await chat.locator('.workspace-genome-pill[data-context-kind="genome"]').evaluate(button => button.click());
    await expect(chat.locator('#workspaceAssociatedTab')).toHaveAttribute('data-context-status', 'not_queried');
    await expect(chat.locator('#workspaceCurrentTab')).toContainText('Molecular Actions');
    await expect(chat.locator('#workspaceCurrentTab')).toHaveAttribute('data-context-status', 'out_of_scope');
    await expect(chat.locator('.workspace-genome-pill.is-active[data-context-kind="document"]')).toHaveCount(1);
    await chat.locator('[data-scope-mode="active"]').evaluate(button => button.click());
    await expect(chat.locator('#workspaceAssociatedTab')).toHaveAttribute('data-context-status', 'out_of_scope');
    await chat.locator('#chatPermissionSelect').selectOption('risk');
    await expect(chat.locator('#workspacePermissionStatus')).toHaveAttribute('data-permission-mode', 'risk');
    expect(await panel.evaluate(() => document.compatMode)).toBe('CSS1Compat');
    await expect(panel.locator('.aw-genome')).toContainText('fixture');
    await panel.locator('.action-notes').fill('Private draft');
    await panel.locator('.aw-note-chat').click();
    await panel.locator('.aw-share textarea').fill('Reviewed excerpt');
    await panel.locator('.aw-copy').click();
    await expect(chat.locator('#chatInput')).toHaveValue('Reviewed excerpt');
    await expect(chat.locator('#chatMessages .user-message')).toHaveCount(0);
    await panel.locator('.aw-version').click();
    await panel.locator('[data-pane=reports]').click();
    const file = path.join(profile, 'local.csv');
    await fs.writeFile(file, 'Name,Count\nAlpha,10\nBeta,2');
    await panel.locator('.action-reference input[type=file]').first().setInputFiles(file);
    await expect(panel.locator('.aw-table tbody tr')).toHaveCount(2);
    await panel.locator('.aw-table th button').last().click();
    await expect(panel.locator('.aw-table tbody tr').first()).toContainText('Beta');
    await panel.locator('.aw-toggle').click();
    await expect(panel.locator('.aw-inspector')).toBeVisible();
    await panel.locator('.aw-toggle').click();
    await panel.locator('[data-pane=library]').click();
    await expect(panel.locator('.topic-heading')).toHaveText('Library');
    await expect(panel.locator('.aw-evidence')).toBeVisible();
    await expect(panel.locator('.aw-evidence-row')).toHaveCount(1);
    await expect(panel.locator('.aw-evidence-row')).toHaveAttribute('data-reference-status', 'not_recorded');
    await expect(panel.locator('.aw-evidence-row')).toHaveAttribute('data-review-status', 'not_recorded');
    await expect(panel.locator('.aw-evidence-row')).toContainText('CSV');
    await expect(panel.locator('.aw-evidence-source')).toContainText('Not a recorded source for these reports');
    await expect(panel.locator('.aw-evidence-storage')).toHaveAttribute('data-storage-status', 'session_only');
    await panel.locator('.aw-evidence-row button').click();
    await expect(panel.locator('.aw-table tbody tr')).toHaveCount(2);
    await panel.locator('[data-pane=library]').click();
    await expect(panel.locator('.aw-evidence-row')).toHaveAttribute('data-review-status', 'not_recorded');
    await panel.locator('.aw-new').fill('Local project');
    await panel.locator('.aw-create').click();
    await expect(panel.locator('.aw-save')).toHaveText('Saved');
    await expect(panel.locator('.aw-evidence-storage')).toHaveAttribute('data-storage-status', 'saved_revision');
    await expect(panel.locator('.aw-evidence-storage')).toContainText('Saved notebook revision');
    await panel.locator('[data-pane=notes]').click();
    await panel.locator('.action-notes').fill('Edited draft');
    await expect(panel.locator('.aw-save')).toHaveText('Saved');
    const conflict = await view.evaluate(async () => {
      const store = new window.ActionProjectStore();
      const record = await store.read('Local project');
      try {
        await store.write('Local project', record.revision - 1, record);
        return false;
      } catch {
        return true;
      }
    });
    expect(conflict).toBe(true);
    await app.close();
    app = null;
    await fs.unlink(file);
    view = await launch();
    panel = await open('library');
    await expect(panel.locator('.aw-projects')).toHaveValue('Local project');
    panel.once('dialog', dialog => dialog.accept());
    await panel.locator('.aw-open').click();
    await expect(panel.locator('.aw-name')).toHaveText('Local project');
    await panel.locator('[data-pane=notes]').click();
    await expect(panel.locator('.action-notes')).toHaveValue('Edited draft');
    await panel.locator('.aw-versions button').first().click();
    await expect(panel.locator('.action-notes')).toHaveValue('Private draft');
    await panel.locator('[data-pane=reports]').click();
    await expect(panel.locator('.aw-table tbody tr')).toHaveCount(2);
    await panel.locator('.aw-sidebar-toggle').click();
    await expect(panel.locator('.topic-sidebar')).toBeHidden();
    await panel.locator('.aw-sidebar-toggle').click();
    await expect(panel.locator('.topic-sidebar')).toBeVisible();
    await panel.locator('[data-pane=library]').click();
    const archive = await view.evaluate(async () => {
      const workspace = Object.create(window.ActionWorkspace.prototype);
      workspace.topics = window.actionReference.list().topics;
      const store = new window.ActionProjectStore();
      const data = await store.read('Local project');
      Object.assign(workspace, data, { serial: () => data.serial });
      let blob;
      workspace.download = file => {
        blob = file;
      };
      await workspace.exportArchive();
      const restored = workspace.decode(JSON.parse(await blob.text()));
      return { file: await restored.reports.get('R1').file.text(), note: restored.notes.get('protein') };
    });
    expect(archive.file).toContain('Beta,2');
    expect(archive.note).toBe('Private draft');
    panel.once('dialog', dialog => dialog.accept());
    await panel.locator('.aw-blank').click();
    await expect(panel.locator('.aw-name')).toHaveText('Session only');
    await expect(panel.locator('.action-notes')).toHaveValue('');
    // The labels update before switchProject releases its busy guard.
    await expect(panel.locator('.action-reference-layout')).toHaveJSProperty('inert', false);
    const inventory = await view.evaluate(() => window.actionReference.listReports());
    expect(inventory).toMatchObject({ success: true, count: 0, reports: [] });
    const state = await view.evaluate(() => window.actionReference.list({ include_workspace: true }));
    expect(state.success).toBe(true);
    expect(JSON.stringify(state)).not.toMatch(/Private draft|Edited draft|local.csv|Local project/);
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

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
    const open = async pane => view.evaluate(pane => window.actionReference.open({ id: 'protein', pane }), pane);
    await open('notes');
    await view.locator('.action-notes').fill('Private draft');
    await view.locator('.aw-version').click();
    await view.locator('[data-pane=reports]').click();
    const file = path.join(profile, 'local.csv');
    await fs.writeFile(file, 'Name,Count\nAlpha,10\nBeta,2');
    await view.locator('.action-reference input[type=file]').first().setInputFiles(file);
    await expect(view.locator('.aw-table tbody tr')).toHaveCount(2);
    await view.locator('.aw-table th button').last().click();
    await expect(view.locator('.aw-table tbody tr').first()).toContainText('Beta');
    await view.locator('.aw-toggle').click();
    await expect(view.locator('.aw-inspector')).toBeVisible();
    await view.locator('.aw-toggle').click();
    await view.locator('[data-pane=library]').click();
    await view.locator('.aw-new').fill('Local project');
    await view.locator('.aw-create').click();
    await expect(view.locator('.aw-save')).toHaveText('Saved');
    await view.locator('[data-pane=notes]').click();
    await view.locator('.action-notes').fill('Edited draft');
    await expect(view.locator('.aw-save')).toHaveText('Saved');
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
    await open('library');
    await expect(view.locator('.aw-projects')).toHaveValue('Local project');
    view.once('dialog', dialog => dialog.accept());
    await view.locator('.aw-open').click();
    await expect(view.locator('.aw-name')).toHaveText('Local project');
    await view.locator('[data-pane=notes]').click();
    await expect(view.locator('.action-notes')).toHaveValue('Edited draft');
    await view.locator('.aw-versions button').first().click();
    await expect(view.locator('.action-notes')).toHaveValue('Private draft');
    await view.locator('[data-pane=reports]').click();
    await expect(view.locator('.aw-table tbody tr')).toHaveCount(2);
    await view.locator('.action-reference .modal-content').evaluate(el => {
      el.style.width = '380px';
    });
    await expect(view.locator('.action-topic')).toBeVisible();
    await expect(view.locator('.topic-sidebar')).toBeHidden();
    await view.locator('[data-pane=library]').click();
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
    view.once('dialog', dialog => dialog.accept());
    await view.locator('.aw-blank').click();
    await expect(view.locator('.aw-name')).toHaveText('Session only');
    await expect(view.locator('.action-notes')).toHaveValue('');
    expect(await view.evaluate(() => window.actionReference.listReports().count)).toBe(0);
    const state = await view.evaluate(() => window.actionReference.list({ include_workspace: true }));
    expect(JSON.stringify(state)).not.toMatch(/Private draft|Edited draft|local.csv|Local project/);
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

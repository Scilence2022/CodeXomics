'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

test('Actions notebook links are explicit metadata, persist, and do not modify the catalog', async () => {
  test.setTimeout(120000);
  const root = path.join(__dirname, '..', '..');
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-action-link-'));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  const catalog = path.join(profile, 'projects.json');
  const original = { projects: { 'catalog-a': { id: 'catalog-a', name: 'Catalog A', files: [] } } };
  let app;
  const launch = async () => {
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', ...(process.platform === 'linux' && !process.env.DISPLAY ? ['--ozone-platform=headless'] : [])],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    let view;
    await expect.poll(() => {
      view = app.windows().find(page => new URL(page.url()).pathname.endsWith('/renderer/index.html'));
      return Boolean(view);
    }).toBe(true);
    await view.waitForFunction(() => Boolean(window.actionReference));
    await view.evaluate(() => window.actionReference.open({ id: 'protein', pane: 'library' }));
    let panel;
    await expect.poll(async () => {
      for (const page of app.windows()) {
        if (!page.isClosed() && await page.locator('#actionReferenceModal').count()) {
          panel = page;
          return true;
        }
      }
      return false;
    }).toBe(true);
    return { view, panel };
  };
  try {
    await fs.writeFile(catalog, JSON.stringify(original));
    await fs.writeFile(bootstrap, `const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setAppPath(${JSON.stringify(root)});
require(${JSON.stringify(path.join(root, 'src/main.js'))});`);
    let { view, panel } = await launch();
    await panel.locator('.aw-new').fill('Independent notebook');
    await panel.locator('.aw-create').click();
    await expect(panel.locator('.aw-save')).toHaveText('Saved');
    await expect(panel.locator('.aw-catalog-project option[value="catalog-a"]')).toHaveCount(1);
    await panel.locator('.aw-catalog-project').selectOption('catalog-a');
    await panel.locator('.aw-catalog-link').click();
    await expect(panel.locator('.aw-catalog-status')).toContainText('Catalog A');
    const persisted = await view.evaluate(async () => new window.ActionProjectStore().read('Independent notebook'));
    expect(persisted.catalogProjectId).toBe('catalog-a');
    const toolState = await view.evaluate(() => window.actionReference.list({ include_workspace: true }));
    expect(JSON.stringify(toolState)).not.toContain('catalog-a');
    expect(JSON.parse(await fs.readFile(catalog, 'utf8')).projects).toEqual(original.projects);
    await app.close();
    app = null;
    ({ view, panel } = await launch());
    await expect(panel.locator('.aw-projects')).toHaveValue('Independent notebook');
    // Mock only the native confirmation response (headless Electron has no modal surface).
    await panel.evaluate(() => {
      window.confirm = () => true;
    });
    await panel.locator('.aw-open').click();
    await expect(panel.locator('.aw-catalog-project')).toHaveValue('catalog-a');
    await panel.locator('.aw-catalog-clear').click();
    await expect(panel.locator('.aw-catalog-status')).toHaveText('No catalog association');
    expect((await view.evaluate(async () => new window.ActionProjectStore().read('Independent notebook'))).catalogProjectId).toBeNull();
    expect(JSON.parse(await fs.readFile(catalog, 'utf8')).projects).toEqual(original.projects);
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

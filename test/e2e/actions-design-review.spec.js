'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

test('local design record review persists administrative versions only and rejects stale notebook writes', async () => {
  test.setTimeout(120000);
  const root = path.join(__dirname, '..', '..');
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-design-review-'));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  let app;
  const launch = async () => {
    app = await electron.launch({
      args: [
        bootstrap,
        '--no-sandbox',
        '--disable-gpu',
        ...(process.platform === 'linux' && !process.env.DISPLAY ? ['--ozone-platform=headless'] : []),
      ],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    let view;
    await expect
      .poll(() => {
        view = app.windows().find(page => new URL(page.url()).pathname.endsWith('/renderer/index.html'));
        return Boolean(view);
      })
      .toBe(true);
    await view.waitForFunction(() => Boolean(window.actionReference));
    await view.evaluate(() => window.actionReference.open({ id: 'protein', pane: 'library' }));
    let panel;
    await expect
      .poll(async () => {
        for (const page of app.windows()) {
          if (!page.isClosed() && (await page.locator('#actionReferenceModal').count())) {
            panel = page;
            return true;
          }
        }
        return false;
      })
      .toBe(true);
    await panel.evaluate(() => {
      window.confirm = () => true;
    });
    return { view, panel };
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
    let { view, panel } = await launch();
    await expect(panel.locator('.aw-dr-create')).toBeDisabled();
    await panel.locator('.aw-new').fill('Administrative notebook');
    await panel.locator('.aw-create').click();
    await expect(panel.locator('.aw-dr-create')).toBeEnabled();
    await panel.locator('.aw-dr-title').fill('Private label');
    await panel.locator('.aw-dr-reference').fill('Local label');
    await panel.locator('.aw-dr-create').click();
    await expect(panel.locator('.aw-dr-current')).toContainText('Draft');
    await panel.locator('.aw-dr-submit').click();
    await expect(panel.locator('.aw-dr-current')).toContainText('To review');
    await panel.locator('.aw-dr-reviewer').fill('Local reviewer');
    await expect(panel.locator('.aw-dr-review')).toBeDisabled();
    await panel.locator('.aw-dr-attest').check();
    await panel.locator('.aw-dr-review').click();
    await expect(panel.locator('.aw-dr-current')).toContainText('Reviewed (record only)');
    await panel.locator('.aw-dr-revise').click();
    await expect(panel.locator('.aw-dr-current')).toContainText('Version 2 · Draft');
    await expect(panel.locator('.aw-dr-history')).toContainText('Historical version');
    await expect(panel.locator('.aw-dr-history')).toContainText('Local reviewer');
    const state = await view.evaluate(() => window.actionReference.list({ include_workspace: true }));
    expect(JSON.stringify(state)).not.toMatch(/Private label|Local reviewer|designReview/);
    await app.close();
    app = null;
    ({ view, panel } = await launch());
    await expect(panel.locator('.aw-projects')).toHaveValue('Administrative notebook');
    await panel.locator('.aw-open').click();
    await expect(panel.locator('.aw-dr-current')).toContainText('Version 2 · Draft');
    const before = await view.evaluate(
      async () => (await new window.ActionProjectStore().read('Administrative notebook')).designReview
    );
    expect(before[0].versions[0].status).toBe('reviewed');
    expect(before[0].versions[1].status).toBe('draft');

    // Another notebook window is simulated by a separate CAS transaction
    // using the real IndexedDB store, with no external scientific data.
    await view.evaluate(async () => {
      const store = new window.ActionProjectStore();
      const data = await store.read('Administrative notebook');
      const next = window.ActionDesignReview.apply(data.designReview, { type: 'submit', id: 'D1', version: 2 });
      await store.updateDesignReview('Administrative notebook', data.revision, next);
    });
    await panel.locator('.aw-dr-submit').click();
    await expect(panel.locator('.aw-dr-status')).toContainText('not saved');
    await expect(panel.locator('.aw-dr-current')).toContainText('Version 2 · Draft');
    await panel.locator('.aw-open').click();
    await expect(panel.locator('.aw-dr-current')).toContainText('Version 2 · To review');
    await panel.locator('.aw-dr-archive').click();
    await expect(panel.locator('.aw-dr-current')).toContainText('Version 2 · Archived');
    await expect(panel.locator('.aw-dr-review')).toHaveCount(0);
    await panel.locator('.aw-new').fill('Independent notebook');
    await panel.locator('.aw-create').click();
    await expect(panel.locator('.aw-dr-current')).toHaveText('No design review records');
    const original = await view.evaluate(
      async () => (await new window.ActionProjectStore().read('Administrative notebook')).designReview
    );
    expect(original[0].archivedAt).not.toBeNull();
    expect(original[0].versions).toHaveLength(2);
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

test('activity survives relaunch and clearing removes saved history', async () => {
  const root = path.join(__dirname, '..', '..');
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-activity-'));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  const fixture = path.join(profile, 'example.fa');
  let app;
  async function launch() {
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', fixture],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    let page;
    await expect
      .poll(() => {
        page = app.windows().find(view => new URL(view.url()).pathname.endsWith('/renderer/index.html'));
        return Boolean(page);
      })
      .toBe(true);
    await page.waitForFunction(() => Boolean(window.genomeBrowser?.activityLog));
    await page.evaluate(() => window.genomeBrowser.activityLog.ready);
    await page.locator('#activityLogBtn').click();
    return page;
  }

  try {
    await fs.writeFile(
      bootstrap,
      `const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setAppPath(${JSON.stringify(root)});
require(${JSON.stringify(path.join(root, 'src/main.js'))});`
    );
    await fs.writeFile(fixture, '>test\nACGT\n');
    let page = await launch();
    const list = '#activityLogDialog ol';
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('llmConfigurationChanged', { detail: { key: 'private-value' } }));
    });
    await page.selectOption('#activityCategory', 'settings');
    await expect(page.locator(list + ' li')).toHaveCount(1);
    await expect(page.locator(list)).not.toContainText('private-value');
    expect(await page.evaluate(() => JSON.stringify(window.genomeBrowser.activityLog.entries))).not.toContain(
      'private-value'
    );
    await page.evaluate(() => {
      window.confirm = () => true;
      window.genomeBrowser.activityLog.position('drag', 'pending-region', 10, 90);
    });
    await page.locator('#activityClear').click();
    await expect(page.locator(list + ' li')).toHaveCount(0);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
    await expect(page.locator(list)).not.toContainText('pending-region');

    await page.evaluate(async () => {
      const log = window.genomeBrowser.activityLog;
      // Exercise eviction with a small limit in this isolated renderer.
      window.ActivityLog.limit = 3;
      await log.record('tool', 'success', 'evicted-event');
      await log.record('tool', 'success', 'retained-event');
      const other = new window.ActivityLog();
      await Promise.all([log.record('tool', 'success', 'first-event'), other.record('tool', 'failed', 'second-event')]);
    });
    await expect(page.locator(list)).toContainText('first-event');
    await expect(page.locator(list)).toContainText('second-event');
    await expect(page.locator(list)).not.toContainText('evicted-event');
    await app.close();
    app = null;

    page = await launch();
    await expect(page.locator(list)).not.toContainText('evicted-event');
    await expect(page.locator(list)).toContainText('first-event');
    await expect(page.locator(list)).toContainText('second-event');
    await page.evaluate(() => {
      window.confirm = () => true;
    });
    await page.locator('#activityClear').click();
    await expect(page.locator(list)).not.toContainText('first-event');
    await page.reload();
    await page.waitForFunction(() => Boolean(window.genomeBrowser?.activityLog));
    await page.evaluate(() => window.genomeBrowser.activityLog.ready);
    await page.locator('#activityLogBtn').click();
    await expect(page.locator(list)).not.toContainText('second-event');
    const warning = page.locator('#activityLogDialog [role="alert"]');
    await expect(warning).toBeHidden();
    await page.evaluate(async () => {
      const log = window.genomeBrowser.activityLog;
      (await log.database).close();
      await log.record('tool', 'success', 'memory-only');
    });
    await expect(warning).toBeVisible();
    await expect(page.locator(list)).toContainText('memory-only');
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

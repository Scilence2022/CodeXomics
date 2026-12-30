'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

test('Immediate typing and queue preview are isolated from the source file', async () => {
  const root = path.join(__dirname, '..', '..');
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-edit-'));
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
    const view = await launch();
    await view.waitForFunction(() =>
      Boolean(
        window.genomeBrowser?.currentChromosome &&
        window.genomeBrowser?.currentSequence?.[window.genomeBrowser.currentChromosome]
      )
    );
    const controls = view.locator('#sequenceEditToolbarControls');
    const bar = view.locator('#sequenceModeBar');
    await expect(controls).toBeVisible();
    await expect(bar).toBeHidden();
    const command = name => view.locator('[data-edit-command="' + name + '"]');
    const bases = () =>
      view.evaluate(() => {
        const b = window.genomeBrowser;
        return b.currentSequence[b.currentChromosome];
      });
    await command('immediate').click();
    await expect(controls).toHaveAttribute('data-mode', 'immediate');
    await expect(bar).toBeVisible();
    await expect(bar).toHaveAttribute('data-mode', 'immediate');
    const type = async key => {
      await view.evaluate(() => window.genomeBrowser.sequenceUtils.setCursorPosition(0));
      await view.locator('#sequenceContent').press(key);
    };
    await type('A');
    expect(await bases()).toBe('AACGT');
    await command('undo').click();
    expect(await bases()).toBe('ACGT');
    await command('queue').click();
    await type('T');
    await view.locator('.direct-edit-quick-dialog .btn-primary').click();
    expect(await bases()).toBe('ACGT');
    await command('list').click();
    await view.locator('#previewQueueBtn').click();
    await expect(view.locator('.edit-queue-preview')).toContainText('TACGT');
    expect(await bases()).toBe('ACGT');
    await view.locator('.edit-queue-preview button').click();
    await view.locator('#actionListModal .modal-footer .modal-close').click();
    await command('undo').click();
    await command('immediate').click();
    await type('C');
    await command('convert').click();
    await expect(view.locator('#actionListModal')).toBeVisible();
    await view.locator('#previewQueueBtn').click();
    await expect(view.locator('.edit-queue-preview')).toContainText('CACGT');
    expect(await bases()).toBe('ACGT');
    await view.locator('.edit-queue-preview button').click();
    await view.locator('#actionListModal .modal-footer .modal-close').click();
    const opened = await view.evaluate(async () => {
      const b = window.genomeBrowser;
      const service = new window.CloningService(b, b.chatManager);
      const record = service.store.save({ name: 'review', sequence: 'ACGT', topology: 'linear', features: [] });
      const result = await service.openConstructInTab({
        constructId: record.constructId,
        openSourceFiles: false,
        newTab: true,
        openPlasmidView: false,
      });
      return { success: result.success, id: record.constructId, sourceRecords: Object.keys(b.currentSequence) };
    });
    expect(opened.success).toBe(true);
    expect(opened.sourceRecords).toEqual(['fixture']);
    const product = app
      .windows()
      .find(page => page !== view && new URL(page.url()).pathname.endsWith('/renderer/index.html'));
    await expect(product.locator('#sequenceModeBar')).toContainText(opened.id);
    expect(await product.evaluate(() => window.genomeBrowser.actionManager?.actions?.length ?? 0)).toBe(0);
    const destination = path.join(profile, 'product.gbk');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, destination);
    const saved = await product.evaluate(async () => {
      const b = window.genomeBrowser;
      const result = await b.directEditSession.saveCopy({ format: 'genbank' });
      return { result, path: b.loadedGenomePath };
    });
    expect(saved.result.success).toBe(true);
    expect(saved.path).toBe(destination);
    expect(await fs.readFile(destination, 'utf8')).toContain('COMMENT     CodeXomics product ' + opened.id);
    expect(await view.evaluate(() => window.genomeBrowser.actionManager.actions.length)).toBe(1);
    expect(await fs.readFile(fixture, 'utf8')).toBe('>fixture\nACGT\n');
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

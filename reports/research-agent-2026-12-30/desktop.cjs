'use strict';

// Same Settings surface as test/e2e/backup-recovery.spec.js, with both catalog backends.
// Each app launches in an empty disposable profile. Native dialogs are substituted.
delete process.env.ELECTRON_RUN_AS_NODE;
const { expect, _electron: electron } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { isDeepStrictEqual } = require('node:util');
const { ProjectRepository } = require('../../src/main/project-catalog');
const { ensureDefaultSqliteStorage } = require('../../src/main/project-catalog-migration');
const settingsDocument = require('../../test/e2e/settings-document');
const root = path.resolve(__dirname, '../..');

async function check(backend) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-record-desktop-')));
  const folder = path.join(dir, 'backups');
  const bootstrap = path.join(dir, 'bootstrap.cjs');
  let app;
  try {
    await fs.mkdir(folder);
    if (backend === 'sqlite') await ensureDefaultSqliteStorage(dir);
    const repo = new ProjectRepository(dir);
    const source = { id: 'p', name: 'Neutral record', files: [] };
    await repo.patch({ changes: [{ id: 'p', expected: null, project: source }] }, fs.writeFile, fs.writeFile);
    await fs.writeFile(
      bootstrap,
      [
        "const { app } = require('electron');",
        "app.setPath('userData', " + JSON.stringify(dir) + ');',
        "app.setPath('temp', " + JSON.stringify(dir) + ');',
        'app.setAppPath(' + JSON.stringify(root) + ');',
        'require(' + JSON.stringify(path.join(root, 'src/main.js')) + ');',
      ].join('\n')
    );
    app = await electron.launch({
      args: [
        bootstrap,
        '--disable-gpu',
        ...(process.platform === 'linux' && !process.env.DISPLAY ? ['--ozone-platform=headless'] : []),
      ],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
      timeout: 30000,
    });
    let view;
    await expect
      .poll(
        () => {
          view = app.windows().find(page => new URL(page.url()).pathname.endsWith('/renderer/index.html'));
          return Boolean(view);
        },
        { timeout: 20000 }
      )
      .toBe(true);
    await view.waitForFunction(() => Boolean(window.settingsCenter && window.genomeBrowser), undefined, {
      timeout: 20000,
    });
    await view.evaluate(() => window.settingsCenter.open('projects.backup-recovery'));
    const settings = await settingsDocument(app);
    settings.setDefaultTimeout(15000);
    const status = settings.locator('#recoveryStatus');
    const action = name => settings.locator('[data-recovery-action="' + name + '"]').click();
    await expect(settings.locator('#recoveryContext')).not.toBeChecked();
    await app.evaluate(({ dialog }, name) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [name] });
    }, folder);
    await action('choose-location');
    await expect(settings.locator('#recoveryLocation')).toHaveText(folder);
    await action('run');
    await expect(status).toContainText('Verified backup saved:', { timeout: 15000 });
    const [backup] = await fs.readdir(folder);
    const file = path.join(folder, backup);
    const originalBackup = await fs.readFile(file);
    await app.evaluate(({ dialog }, name) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [name] });
      dialog.showMessageBox = async options => ({
        response: options.title === 'Verified project recovery backup' ? 1 : 0,
      });
    }, file);
    await action('restore');
    await expect(status).toHaveText(/Restored |Restore stopped/, { timeout: 15000 });
    const message = await status.innerText();
    const electronVersion = await app.evaluate(() => process.versions.electron);
    await app.close();
    app = null;
    const { catalog, backend: observedBackend } = await repo.load(fs.writeFile, fs.readFile);
    expect(observedBackend).toBe(backend);
    const copies = Object.values(catalog.projects).filter(item => item.id !== source.id);
    return {
      electronVersion,
      backend,
      statusMessage: message.replace(/proj_[\da-f-]{36}/gi, '[copy]'),
      originalUnchanged: isDeepStrictEqual(source, catalog.projects.p),
      backupUnchanged: originalBackup.equals(await fs.readFile(file)),
      persistedCopyStatuses: copies.map(item => item.metadata?.recoveryStatus),
    };
  } finally {
    await app?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

(async () => {
  const outcomes = [];
  for (const backend of ['json', 'sqlite']) outcomes.push(await check(backend));
  console.log(JSON.stringify(outcomes, null, 2));
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

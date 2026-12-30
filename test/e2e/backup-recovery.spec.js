'use strict';

const settingsDocument = require('./settings-document');

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

const { ProjectRepository } = require('../../src/main/project-catalog');
const { ensureDefaultSqliteStorage } = require('../../src/main/project-catalog-migration');

const ROOT = path.join(__dirname, '..', '..');
for (const backend of ['json', 'sqlite']) {
  test('backup settings are opt-in and native preview restores an independent project copy on ' + backend, async () => {
    await verifyRecovery(backend);
  });
}

async function verifyRecovery(backend) {
  test.setTimeout(120000);
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-recovery-e2e-')));
  const directory = path.join(profile, 'backups');
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  let app;
  try {
    await fs.mkdir(directory);
    if (backend === 'sqlite') await ensureDefaultSqliteStorage(profile);
    const project = { id: 'example', name: 'Example', files: [] };
    const repository = new ProjectRepository(profile);
    await repository.patch({ changes: [{ id: project.id, project, expected: null }] }, fs.writeFile, fs.writeFile);
    await fs.writeFile(
      bootstrap,
      `
const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setAppPath(${JSON.stringify(ROOT)});
require(${JSON.stringify(path.join(ROOT, 'src/main.js'))});
`
    );
    app = await electron.launch({
      args: [
        bootstrap,
        '--no-sandbox',
        '--disable-gpu',
        ...(process.platform === 'linux' && !process.env.DISPLAY ? ['--ozone-platform=headless'] : []),
      ],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    let genome;
    await expect
      .poll(() => {
        genome = app.windows().find(page => new URL(page.url()).pathname.endsWith('/renderer/index.html'));
        return Boolean(genome);
      })
      .toBe(true);
    await genome.waitForFunction(() => Boolean(window.settingsCenter && window.genomeBrowser));
    await genome.evaluate(() => window.settingsCenter.open('projects.general'));
    genome = await settingsDocument(app);
    await expect(genome.locator('#settingsCenterPaneTitle')).toHaveText('Projects');
    await expect(genome.locator('#settingsProjectDefaultDirectory')).toBeVisible();
    await genome.evaluate(() => window.settingsCenter.open('projects.storage'));
    genome = await settingsDocument(app);
    await expect(genome.locator('#settingsCenterPaneTitle')).toHaveText('Storage');
    await expect(genome.locator('[data-group="projects"] .settings-center-nav-item')).toHaveCount(3);
    await genome.evaluate(() => window.settingsCenter.open('projects.backup-recovery'));
    genome = await settingsDocument(app);
    await expect(genome.locator('#settingsCenterPaneTitle')).toHaveText('Backup & Recovery');
    await expect(genome.locator('#recoveryAutomatic')).not.toBeChecked();
    await expect(genome.locator('#recoveryContext')).not.toBeChecked();
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, directory);
    await genome.locator('[data-recovery-action="choose-location"]').click();
    await expect(genome.locator('#recoveryLocation')).toHaveText(directory);
    await genome.locator('#recoveryAutomatic').check();
    // Manual backup must not implicitly enable automatic scheduling.
    await genome.locator('[data-recovery-action="run"]').click();
    await expect(genome.locator('#recoveryStatus')).toContainText('Verified backup saved:');
    expect(JSON.parse(await fs.readFile(path.join(profile, 'backup-recovery-settings.json'), 'utf8')).automatic).toBe(
      false
    );
    const [file] = await fs.readdir(directory);
    const backupBytes = await fs.readFile(path.join(directory, file));
    await app.evaluate(
      ({ dialog }, backup) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [backup] });
        dialog.showMessageBox = async () => ({ response: 0 });
      },
      path.join(directory, file)
    );
    await genome.locator('[data-recovery-action="restore"]').click();
    await expect(genome.locator('#recoveryStatus')).toContainText('Canceled');
    expect((await repository.read()).projects).toEqual({ example: project });
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1 });
    });
    await genome.locator('[data-recovery-action="restore"]').click();
    await expect(genome.locator('#recoveryStatus')).toContainText('Restored 1 independent project copies.');
    await app.close();
    app = null;
    const reopened = await new ProjectRepository(profile).load(fs.writeFile, fs.readFile);
    expect(reopened.backend).toBe(backend);
    const { example, ...copies } = reopened.catalog.projects;
    expect(example).toEqual(project);
    expect(Object.values(copies).map(copy => copy.metadata.recoveryStatus)).toEqual(['complete']);
    expect(await fs.readFile(path.join(directory, file))).toEqual(backupBytes);
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
}

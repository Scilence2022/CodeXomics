'use strict';

const settingsDocument = require('./settings-document');
/* global projectManagerWindow */

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

const ROOT = path.join(__dirname, '..', '..');

test('project defaults persist and apply to new projects; storage retains one maintenance entry', async () => {
  test.setTimeout(120_000);
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-project-defaults-e2e-')));
  const profile = path.join(root, 'profile');
  const documents = path.join(root, 'documents');
  const destination = path.join(root, 'chosen-projects');
  const fixture = path.join(root, 'fixture.fa');
  const bootstrap = path.join(root, 'bootstrap.cjs');
  let app;
  let genome;
  const launch = async () => {
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', fixture],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    await expect
      .poll(() => {
        genome = app.windows().find(p => new URL(p.url()).pathname.endsWith('/renderer/index.html'));
        return Boolean(genome);
      })
      .toBe(true);
    await genome.waitForFunction(() => Boolean(window.settingsCenter));
  };
  const settings = async pane => {
    await genome.evaluate(id => window.settingsCenter.open(id), pane);
    genome = await settingsDocument(app);
    await expect(genome.locator('#settingsCenterPaneTitle')).toHaveText(
      pane === 'projects.general' ? 'Projects' : 'Storage'
    );
  };
  try {
    await Promise.all([fs.mkdir(profile), fs.mkdir(documents), fs.mkdir(destination)]);
    await fs.writeFile(fixture, '>fixture\nACGT\n');
    // Stub only the native picker result; the actual Settings and main-process
    // validation/persistence code execute unchanged.
    await fs.writeFile(
      bootstrap,
      `
const { app, dialog } = require('electron');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setPath('documents', ${JSON.stringify(documents)});
app.setAppPath(${JSON.stringify(ROOT)});
dialog.showOpenDialog = async (_win, options) =>
  ({ canceled: false, filePaths: [options?.title === 'Default location for new projects'
    ? ${JSON.stringify(destination)}
    : ${JSON.stringify(fixture)}] });
require(${JSON.stringify(path.join(ROOT, 'src/main.js'))});
`
    );
    await launch();
    await settings('projects.general');
    await expect(genome.locator('#settingsProjectImportMode')).toHaveValue('copy');
    await genome.locator('#settingsChooseProjectDirectory').click();
    await expect(genome.locator('#settingsProjectDefaultDirectory')).toHaveValue(destination);
    await genome.locator('#settingsProjectImportMode').selectOption('reference');
    await expect
      .poll(() => genome.evaluate(async () => (await window.electronAPI.getProjectDefaults()).importMode))
      .toBe('reference');
    await app.close();
    app = null;
    await launch();
    await settings('projects.general');
    await expect(genome.locator('#settingsProjectDefaultDirectory')).toHaveValue(destination);
    await expect(genome.locator('#settingsProjectImportMode')).toHaveValue('reference');

    // Legacy Caching links still open the rehomed storage health/caching page.
    await settings('system.caching');
    await expect(genome.locator('#workspaceStorageStatusList')).toContainText('Project Catalog');
    await expect(genome.locator('#workspaceStorageStatusList')).toContainText('Chat Sessions');
    await expect(genome.locator('#workspaceStorageStatusList')).toContainText('Memory & Knowledge Base');
    await expect(genome.locator('#enableFileCache')).toBeVisible();
    await expect(genome.locator('#workspaceFileCacheStatus')).toContainText('current window RAM');
    await genome.getByRole('button', { name: 'Project Manager Maintenance…' }).click();
    let manager;
    await expect
      .poll(() => {
        manager = app.windows().find(p => new URL(p.url()).pathname.endsWith('/project-manager.html'));
        return Boolean(manager);
      })
      .toBe(true);
    await expect(manager.locator('#storageHealthModal')).toBeVisible();
    await manager.locator('#storageHealthModal .modal-close').click();
    await manager.getByRole('button', { name: 'New Project', exact: true }).first().click();
    await expect(manager.locator('#projectLocation')).toHaveValue(destination);
    await manager.locator('#projectName').fill('Synthetic project');
    await manager.locator('#newProjectModal').getByRole('button', { name: 'Create Project' }).click();
    await expect
      .poll(async () =>
        Boolean(await fs.stat(path.join(destination, 'Synthetic project', 'Project.GAI')).catch(() => null))
      )
      .toBe(true);
    const extraFolders = ['plasmids', 'alignments', 'metadata', 'documents'];
    for (const folder of extraFolders) {
      const folderPath = path.join(destination, 'Synthetic project', folder);
      expect((await fs.stat(folderPath)).isDirectory()).toBe(true);
      await expect(manager.locator(`[data-folder-path='["${folder}"]']`)).toBeVisible();
    }
    // Simulate an older catalog without the new default folders on the isolated
    // project, then use the actual Project Manager context menu to complete it.
    await manager.evaluate(async extra => {
      const pm = projectManagerWindow;
      pm.currentProject.folders = pm.currentProject.folders.filter(folder => !extra.includes(folder.path[0]));
      await pm.persistProjectEdit('Synthetic legacy project');
    }, extraFolders);
    for (const folder of extraFolders) {
      await expect(manager.locator(`[data-folder-path='["${folder}"]']`)).toHaveCount(0);
    }
    await manager.locator('.tree-item.project.active > .tree-item-content .tree-action-btn').click();
    await manager.locator('#addStandardProjectFolders').click();
    for (const folder of extraFolders) {
      await expect(manager.locator(`[data-folder-path='["${folder}"]']`)).toBeVisible();
    }
    await expect
      .poll(async () => {
        const xml = await fs.readFile(path.join(destination, 'Synthetic project', 'Project.GAI'), 'utf8');
        return extraFolders.every(folder => xml.includes(folder));
      })
      .toBe(true);
    // Move a neutral local project file through actual pointer drag/drop,
    // using grid → folder row, then tree row → project root. The physical file
    // on disk should actually move between directories without duplicating records.
    const notePath = path.join(destination, 'Synthetic project', 'neutral-note.txt');
    const movedNotePath = path.join(destination, 'Synthetic project', 'documents', 'neutral-note.txt');
    await fs.writeFile(notePath, 'neutral catalog fixture');
    const fileId = await manager.evaluate(async filePath => {
      const pm = projectManagerWindow;
      if (pm.isCompactMode) pm.toggleCompactMode();
      pm.setViewMode('grid');
      const result = await pm.processSelectedFiles([filePath], [], pm.currentProject, 'internal');
      if (!result.saved) throw new Error('Could not seed neutral catalog record');
      return result.added[0];
    }, notePath);
    const initialFileCount = await manager.evaluate(() => projectManagerWindow.currentProject.files.length);
    const gridFile = manager.locator(`#fileGrid [data-file-id="${fileId}"]`);
    const targetFolder = manager.locator(`#projectTree [data-folder-path='["documents"]'] > .tree-item-content`);
    await gridFile.dragTo(targetFolder);
    await expect
      .poll(() => manager.evaluate(id => projectManagerWindow.findFileById(id).folder, fileId))
      .toEqual(['documents']);
    await expect
      .poll(async () => {
        const xml = await fs.readFile(path.join(destination, 'Synthetic project', 'Project.GAI'), 'utf8');
        return /<FolderPath>\s*<Segment>documents<\/Segment>\s*<\/FolderPath>/.test(xml);
      })
      .toBe(true);
    expect(await manager.evaluate(() => projectManagerWindow.currentProject.files.length)).toBe(initialFileCount);
    expect(await fs.readFile(movedNotePath, 'utf8')).toBe('neutral catalog fixture');
    expect(await fs.stat(notePath).catch(() => null)).toBeNull();
    expect(await manager.evaluate(id => projectManagerWindow.findFileById(id).path, fileId)).toBe(movedNotePath);
    const treeFile = manager.locator(`#projectTree [data-file-id="${fileId}"]`);
    const rootRow = manager.locator('.tree-item.project.active > .tree-item-content');
    await treeFile.dragTo(rootRow);
    await expect.poll(() => manager.evaluate(id => projectManagerWindow.findFileById(id).folder, fileId)).toEqual([]);
    await expect
      .poll(async () => {
        const xml = await fs.readFile(path.join(destination, 'Synthetic project', 'Project.GAI'), 'utf8');
        return !/<FolderPath>\s*<Segment>documents<\/Segment>\s*<\/FolderPath>/.test(xml);
      })
      .toBe(true);
    expect(await manager.evaluate(() => projectManagerWindow.currentProject.files.length)).toBe(initialFileCount);
    await expect(gridFile).toBeVisible();
    await expect(
      manager.locator(`.tree-item.project.active > .tree-children > .file-group > [data-file-id="${fileId}"]`)
    ).toBeVisible();
    expect(await fs.readFile(notePath, 'utf8')).toBe('neutral catalog fixture');
    expect(await fs.stat(movedNotePath).catch(() => null)).toBeNull();
    expect(await manager.evaluate(id => projectManagerWindow.findFileById(id).path, fileId)).toBe(notePath);

    // Check the staged Add Files UI default, while retaining the user's explicit
    // choice for the current import. No external file is actually copied.
    await manager.getByRole('button', { name: 'Add Files', exact: true }).click();
    await expect(manager.locator('input[name="fileHandling"][value="reference"]')).toBeChecked();
    await manager.locator('input[name="fileHandling"][value="copy"]').check();
    await expect(manager.locator('input[name="fileHandling"][value="copy"]')).toBeChecked();
  } finally {
    await app?.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

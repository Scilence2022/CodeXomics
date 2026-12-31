'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const { genomeSourceId } = require('../../src/main/genome-source');

test('Project Manager inspects captured metadata without opening missing sources or reports', async () => {
  const root = path.join(__dirname, '..', '..');
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-lineage-e2e-')));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  const folder = path.join(profile, 'neutral');
  const source = path.join(folder, 'missing.fa');
  const outsideSource = path.join(folder, 'outside.fa');
  const sourceId = genomeSourceId(source);
  const outsideId = genomeSourceId(outsideSource);
  const first = 'a'.repeat(64);
  const second = 'b'.repeat(64);
  const outside = 'c'.repeat(64);
  let app;
  try {
    await fs.mkdir(folder);
    await fs.writeFile(
      path.join(profile, 'projects.json'),
      JSON.stringify({
        projects: {
          alpha: {
            id: 'alpha',
            name: 'Neutral project',
            dataFolderPath: folder,
            files: [{ id: 'f1', name: 'missing.fa', absolutePath: source, path: 'missing.fa' }],
            folders: [],
            metadata: {},
          },
        },
      })
    );
    const archivePath = path.join(profile, 'workspace-analysis-runs.json');
    const archive = JSON.stringify({
      schemaVersion: 1,
      runs: [
        {
          runId: 'run_one',
          projectIds: ['alpha'],
          conversationId: 'missing_or_external',
          createdAt: '2026-01-01T00:00:00.000Z',
          sha256: 'd'.repeat(64),
          inputs: [
            { genomeId: sourceId, sourceSha256: first, genomeName: 'PRIVATE INPUT' },
            { genomeId: outsideId, sourceSha256: outside, genomeName: 'PRIVATE OUTSIDE' },
          ],
        },
        {
          runId: 'run_two',
          projectIds: ['alpha'],
          sha256: 'e'.repeat(64),
          inputs: [{ genomeId: sourceId, sourceSha256: second }],
        },
      ],
    });
    await fs.writeFile(archivePath, archive);
    await fs.writeFile(
      bootstrap,
      `const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setAppPath(${JSON.stringify(root)});
require(${JSON.stringify(path.join(root, 'src/main.js'))});`
    );
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu'],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    // Wait for the initial native window before evaluating in the main process.
    await app.firstWindow();
    await expect
      .poll(() => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.some(item => item.label === 'Project')))
      .toBe(true);
    await app.evaluate(({ Menu, BrowserWindow }) => {
      const group = Menu.getApplicationMenu().items.find(item => item.label === 'Project');
      const item = group.submenu.items.find(entry => entry.label === 'Project Manager');
      item.click(item, BrowserWindow.getFocusedWindow(), {});
    });
    let manager;
    await expect
      .poll(() => {
        manager = app.windows().find(page => page.url().includes('/project-manager.html'));
        return Boolean(manager);
      })
      .toBe(true);
    await manager.locator('[data-project-id="alpha"] .tree-action-btn').click();
    await manager.locator('#projectContextMenu').getByText('Linked History', { exact: true }).click();
    const inspector = manager.locator('#projectEvidenceInspector');
    await expect(inspector).toBeVisible();
    await expect(inspector).toContainText('Read-only captured metadata');
    await expect(inspector).toContainText('2 recorded versions differ');
    await manager.locator('#projectHistoryGenomeIdInput').fill(sourceId);
    await manager.locator('#projectHistoryShaInput').fill(first);
    await manager.locator('#projectHistoryModal').getByRole('button', { name: 'Filter' }).click();
    await expect(inspector).toContainText('Matches supplied reference');
    await expect(inspector).toContainText('Differs from supplied reference');
    await expect(inspector).not.toContainText(outsideId);
    await expect(inspector).not.toContainText(outside);
    await expect(inspector).not.toContainText('PRIVATE');
    expect(await fs.readFile(archivePath, 'utf8')).toBe(archive);
    await expect(fs.stat(source)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

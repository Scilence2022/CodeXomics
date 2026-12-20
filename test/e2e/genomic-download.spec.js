'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

const APP_ROOT = path.join(__dirname, '..', '..');

test('Project Manager download menu opens the genomic downloader and previews a search result', async () => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-genomic-download-'));
  let app;
  try {
    const bootstrap = path.join(profile, 'bootstrap.cjs');
    await fs.writeFile(
      bootstrap,
      `const { app, dialog } = require('electron');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setAppPath(${JSON.stringify(APP_ROOT)});
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [${JSON.stringify(profile)}] });

// Capture the actual menu the application builds when it opens the Project Manager.
// Electron exposes no BrowserWindow.getMenu(), and the global menu depends on focus.
const menuBuilder = require(${JSON.stringify(path.join(APP_ROOT, 'src/main/menu-builder.js'))});
const buildProjectMenu = menuBuilder.createProjectManagerMenu;
const projectMenus = new WeakMap();
menuBuilder.createProjectManagerMenu = window => {
  const menu = buildProjectMenu(window);
  projectMenus.set(window, menu);
  return menu;
};
globalThis.projectMenuForSmoke = window => projectMenus.get(window);

require(${JSON.stringify(path.join(APP_ROOT, 'src/main.js'))});
`
    );
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu'],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });

    await expect
      .poll(() => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.some(item => item.label === 'Project')))
      .toBe(true);
    const findWindow = async filename => {
      let page;
      await expect
        .poll(() => {
          page = app.windows().find(candidate => new URL(candidate.url()).pathname.endsWith(`/${filename}`));
          return Boolean(page);
        })
        .toBe(true);
      return page;
    };

    await app.evaluate(({ Menu, BrowserWindow }) => {
      const group = Menu.getApplicationMenu().items.find(item => item.label === 'Project');
      const item = group.submenu.items.find(entry => entry.label === 'Project Manager');
      item.click(item, BrowserWindow.getFocusedWindow(), {});
    });
    const manager = await findWindow('project-manager.html');
    await manager.waitForLoadState('domcontentloaded');

    const host = await findWindow('workspace-host.html');
    await host.locator('.workspace-tab:has(.fa-folder-open)').click();
    await app.evaluate(({ BrowserWindow }) => {
      const managerWindow = BrowserWindow.getAllWindows().find(window =>
        window.__activeDocument?.kind === 'project'
      ).__activeDocument;
      const menu = globalThis.projectMenuForSmoke(managerWindow);
      const group = menu.items.find(item => item.label.includes('Download'));
      const item = group.submenu.items.find(entry => entry.label === 'NCBI Databases');
      item.click(item, managerWindow, {});
    });
    const download = await findWindow('genomic-data-download.html');
    await expect(download.locator('#downloadTitle')).toContainText('NCBI Databases Download');
    await expect(download.locator('[data-project-status-banner="none"]')).toBeVisible();
    expect(
      await download.evaluate(() => [
        typeof window.genomicDownload?.downloadFile,
        typeof window.electronAPI?.ipcRenderer,
        typeof require,
      ])
    ).toEqual(['function', 'undefined', 'undefined']);

    await download.locator('#selectDirBtn').click();
    await expect(download.locator('#outputDir')).toHaveValue(profile);

    const title = 'Study <i>Alpha</i> & Omega';
    await download.evaluate(fixtureTitle => {
      window.fetch = async url => {
        const response = new URL(url).pathname.endsWith('/esearch.fcgi')
          ? { esearchresult: { idlist: ['1'] } }
          : { result: { 1: { caption: 'NC_000913.3', title: fixtureTitle, organism: 'Escherichia coli', slen: 100 } } };
        return new Response(JSON.stringify(response), { headers: { 'Content-Type': 'application/json' } });
      };
    }, title);
    await download.locator('#searchTerm').fill('Escherichia coli');
    await download.locator('#searchForm button[type="submit"]').click();
    await expect(download.locator('.result-title')).toHaveText(title);
    await download.getByRole('checkbox', { name: 'Select for download' }).check();
    await expect(download.locator('#downloadSelectedBtn')).toBeEnabled();
    await download.getByRole('button', { name: '👁️ Preview' }).click();
    await expect(download.locator('.modal-header h3')).toContainText(title);
    await expect(download.locator('.modal-header i')).toHaveCount(0);
    await download.getByRole('button', { name: 'Close preview' }).click();
    await expect(download.locator('.modal')).toHaveCount(0);
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

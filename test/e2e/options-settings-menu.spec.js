'use strict';

const settingsDocument = require('./settings-document');

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

const ROOT = path.join(__dirname, '..', '..');

test('Options menu shortcuts open their canonical pages in the same Settings window', async () => {
  test.setTimeout(120_000);
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-options-menu-')));
  const fixture = path.join(profile, 'fixture.fa');
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  let app;
  let genome;
  try {
    await fs.writeFile(fixture, '>fixture\nACGT\n');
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

    // Invoke actual Electron menu items, including the main-to-renderer IPC path.
    const getMenu = async () =>
      app.evaluate(({ Menu }) => {
        const options = Menu.getApplicationMenu()?.items.find(item => item.label === 'Options');
        return options?.submenu.items.map(item => (item.type === 'separator' ? 'separator' : item.label));
      });
    await expect
      .poll(getMenu)
      .toEqual(['Settings…', 'separator', 'Model Providers…', 'ChatBox…', 'Agents…', 'Skills…', 'MCP Servers…']);
    const click = async label =>
      app.evaluate(({ Menu, BrowserWindow }, name) => {
        const item = Menu.getApplicationMenu()
          .items.find(menu => menu.label === 'Options')
          .submenu.items.find(menu => menu.label === name);
        item.click(item, BrowserWindow.getFocusedWindow(), {});
      }, label);
    await click('Settings…');
    const source = genome;
    genome = await settingsDocument(app);
    await expect(genome.locator('#settingsCenterPaneTitle')).toHaveText('Appearance');
    const original = await genome.locator('#settingsCenterModal').elementHandle();
    try {
      for (const [label, pane, title] of [
        ['Model Providers…', 'ai.providers', 'Model Providers'],
        ['ChatBox…', 'ai.chatbox', 'ChatBox'],
        ['Agents…', 'ai.agents', 'Agents'],
        ['Skills…', 'ai.skills', 'Skills'],
        ['MCP Servers…', 'ai.mcp', 'MCP Servers'],
      ]) {
        await click(label);
        await expect(genome.locator('#settingsCenterPaneTitle')).toHaveText(title);
        await expect.poll(() => genome.evaluate(() => window.settingsCenter.activePaneId)).toBe(pane);
        expect(
          await genome.locator('#settingsCenterModal').evaluate((modal, before) => modal === before, original)
        ).toBe(true);
      }
      // General settings are still available in the same full window.
      await genome.locator('.settings-center-nav-item[data-pane="general.appearance"]').click();
      await expect(genome.locator('#settingsCenterPaneTitle')).toHaveText('Appearance');
    } finally {
      await original.dispose();
    }
    await genome.locator('.settings-center-nav-item[data-pane="general.sidebar"]').click();
    await genome.locator('#sidebarPref-side').selectOption('right');
    await expect(source.locator('#mainContent')).toHaveAttribute('data-sidebar-side', 'right');
    await genome.locator('.sidebar-pref-row[data-panel="inspect"] button').first().click();
    await expect(source.locator('#sidebarRail [data-view]').first()).toHaveAttribute('data-view', 'inspect');
    await genome.locator('.sidebar-pref-row[data-panel="info"] input').uncheck();
    await expect(source.locator('#sidebarRail [data-view="info"]')).toBeHidden();

    const host = app.windows().find(page => page.url().endsWith('/workspace-host.html'));
    await genome.locator('#settingsCenterSearch').fill('sidebar');
    await host.locator('.workspace-tab:not([data-document-id])').first().click();
    await source.evaluate(() => window.settingsCenter.open());
    await expect(host.locator('.workspace-tab[data-document-id].active')).toHaveCount(1);
    await expect(genome.locator('#settingsCenterSearch')).toHaveValue('sidebar');
    await genome.locator('#settingsPlacement').click();
    await expect.poll(() => genome.evaluate(() => window.settingsCenter.detached)).toBe(true);
    await source.evaluate(() => window.settingsCenter.open('ai.promptTemplates'));
    await expect(genome.locator('#deepGeneResearchPrompt')).toBeVisible();
    await genome.locator('#deepGeneResearchPrompt').fill('Unsaved template');
    await genome.locator('#settingsPlacement').click();
    await expect.poll(() => genome.evaluate(() => window.settingsCenter.detached)).toBe(false);
    await expect(genome.locator('#deepGeneResearchPrompt')).toHaveValue('Unsaved template');
    await host.locator('.workspace-tab[data-document-id] .workspace-tab-close').click();
    await genome.locator('.settings-confirm button').first().click();
    await expect(genome.locator('#deepGeneResearchPrompt')).toHaveValue('Unsaved template');
    await genome.locator('.settings-center-close').click();
    await genome.locator('.settings-confirm button').nth(1).click();
    await expect.poll(() => genome.isClosed()).toBe(true);
    await source.evaluate(() => window.settingsCenter.open('general.sidebar'));
    genome = await settingsDocument(app);
    await expect(genome.locator('#sidebarPref-side')).toHaveValue('right');
    await expect(genome.locator('.sidebar-pref-row[data-panel="info"] input')).not.toBeChecked();
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

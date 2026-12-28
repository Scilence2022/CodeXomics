'use strict';

const settingsDocument = require('./settings-document');

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

const ROOT = path.join(__dirname, '..', '..');
const URLS = ['https://alpha.example.invalid/', 'https://beta.example.invalid/', 'https://gamma.example.invalid/'];
const IDS = ['extToolDeepGeneUrl', 'extToolChopchopUrl', 'extToolProGenFixerUrl'];

test('legacy Service URLs links open External Tools, whose settings persist across restart', async () => {
  test.setTimeout(120_000);
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-external-settings-')));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  const fixture = path.join(profile, 'fixture.fa');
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
    await genome.waitForFunction(() => Boolean(window.settingsCenter && window.genomeBrowser?.generalSettingsManager));
  };
  const open = async (id, options = {}) => {
    await genome.evaluate(([pane, opts]) => window.settingsCenter.open(pane, opts), [id, options]);
    genome = await settingsDocument(app);
    await expect(genome.locator('#settingsCenterPaneTitle')).toHaveText('External Tools');
    await expect(genome.locator('#extToolDeepGeneUrl')).toBeVisible();
    await expect.poll(() => genome.evaluate(() => !window.settingsCenter.loadingHosts.has('external'))).toBe(true);
  };
  try {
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
    await fs.writeFile(fixture, '>fixture\nACGT\n');
    await launch();
    await open('tools.urls');
    await expect(genome.locator('#settingsCenterModal button').filter({ hasText: /^Service URLs$/ })).toHaveCount(0);
    await expect(genome.locator('#deepGeneResearchUrl, #chopchopUrl, #progenFixerUrl')).toHaveCount(0);
    for (let i = 0; i < IDS.length; i++) await genome.locator('#' + IDS[i]).fill(URLS[i]);
    await genome.locator('#addCustomToolBtn').click();
    await genome.locator('#customToolName0').fill('Synthetic Custom');
    await genome.locator('#customToolUrl0').fill('https://custom.example.invalid/');
    await genome.locator('#settingsCenterSaveBtn').click();
    await expect(genome.locator('#settingsCenterSaveBtn')).toBeDisabled();
    expect(
      await genome.evaluate(() => window.genomeBrowser.generalSettingsManager.getSettings().deepGeneResearchUrl)
    ).toBe(URLS[0]);
    await genome.evaluate(async () => window.genomeBrowser.generalSettingsManager.restoreDefaultSettings());
    expect(
      await genome.evaluate(() => window.genomeBrowser.generalSettingsManager.getSettings().deepGeneResearchUrl)
    ).toBe(URLS[0]);
    await app.close();
    app = null;
    await launch();
    await open('general.appearance', { tab: 'toolUrls' });
    for (let i = 0; i < IDS.length; i++) await expect(genome.locator('#' + IDS[i])).toHaveValue(URLS[i]);
    await expect(genome.locator('#customToolName0')).toHaveValue('Synthetic Custom');
    await expect(genome.locator('#customToolUrl0')).toHaveValue('https://custom.example.invalid/');
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

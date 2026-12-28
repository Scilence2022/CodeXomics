'use strict';

const settingsDocument = require('./settings-document');

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

const ROOT = path.join(__dirname, '..', '..');

test('existing template settings are a ChatBox subpage and preserve saved preferences', async () => {
  test.setTimeout(120_000);
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-chatbox-template-')));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  const fixture = path.join(profile, 'fixture.fa');
  const preference = 'Neutral settings persistence test';
  let app;
  let view;
  const launch = async () => {
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', fixture],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    await expect
      .poll(() => {
        view = app.windows().find(p => new URL(p.url()).pathname.endsWith('/renderer/index.html'));
        return Boolean(view);
      })
      .toBe(true);
    await view.waitForFunction(() => Boolean(window.settingsCenter && window.chatBoxSettingsManager));
  };
  const openLegacy = async () => {
    await view.evaluate(() => window.settingsCenter.open('view.geneDetails'));
    view = await settingsDocument(app);
    await expect(view.locator('#settingsCenterPaneTitle')).toHaveText('ChatBox');
    await expect(view.locator('#deepGeneResearchPrompt')).toBeVisible();
    await expect.poll(() => view.evaluate(() => !window.settingsCenter.loadingHosts.has('geneDetails'))).toBe(true);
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
    await view.evaluate(() => window.settingsCenter.open('ai.chatbox'));
    view = await settingsDocument(app);
    await expect(view.locator('#settingsCenterPaneTitle')).toHaveText('ChatBox');
    await expect(view.locator('#settingsCenterNav [data-pane="view.geneDetails"]')).toHaveCount(0);
    await expect(view.locator('#settingsCenterNav [data-pane="ai.promptTemplates"]')).toHaveCount(0);
    await view.locator('[data-subpane="ai.promptTemplates"]').click();
    const template = view.locator('#deepGeneResearchPrompt');
    await expect(template).toBeVisible();
    await template.fill(preference);
    await view.locator('[data-subpane="ai.chatbox"]').click();
    await view.locator('[data-subpane="ai.promptTemplates"]').click();
    await expect(template).toHaveValue(preference);
    await expect(view.locator('#settingsCenterNav [data-pane="ai.chatbox"]')).toHaveAttribute('aria-current', 'page');
    await view.locator('#settingsCenterSaveBtn').click();
    await expect(view.locator('#settingsCenterSaveBtn')).toBeDisabled();
    await app.close();
    app = null;
    await launch();
    await openLegacy();
    await expect(view.locator('#deepGeneResearchPrompt')).toHaveValue(preference);
    await view.locator('#resetDeepGenePromptBtn').click();
    await expect(view.locator('#deepGeneResearchPrompt')).not.toHaveValue(preference);
    const resetValue = await view.locator('#deepGeneResearchPrompt').inputValue();
    expect(resetValue.length).toBeGreaterThan(0);
    await view.locator('#settingsCenterSaveBtn').click();
    await expect(view.locator('#settingsCenterSaveBtn')).toBeDisabled();
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

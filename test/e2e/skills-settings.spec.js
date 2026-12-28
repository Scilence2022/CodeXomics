'use strict';

const settingsDocument = require('./settings-document');

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

const ROOT = path.join(__dirname, '..', '..');
const SKILL_ID = 'settings-test-workflow';

test('Skills is a peer settings page, survives restart, and retains both assistant entry points', async () => {
  test.setTimeout(120_000);
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-skill-settings-')));
  const fixture = path.join(profile, 'fixture.fa');
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  let app;
  let genome;
  let chat;
  const launch = async () => {
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', fixture],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    await expect
      .poll(() => {
        const windows = app.windows();
        genome = windows.find(p => new URL(p.url()).pathname.endsWith('/renderer/index.html'));
        chat = windows.find(p => new URL(p.url()).pathname.endsWith('/renderer/workspace-chat.html'));
        return Boolean(genome && chat);
      })
      .toBe(true);
    await genome.waitForFunction(() => Boolean(window.settingsCenter && window.skillsSettingsManager?.skillService));
    await chat.waitForFunction(() => Boolean(window.workspaceChatHost?.chatManager?.services?.skill));
  };
  const toggle = () => genome.locator(`#skillsList .skill-toggle[data-skill-id="${SKILL_ID}"]`);
  const disabled = () =>
    chat.evaluate(id => !window.workspaceChatHost.chatManager.services.skill.isEnabled(id), SKILL_ID);
  const open = async (pane, options = {}) => {
    await genome.evaluate(([id, opts]) => window.settingsCenter.open(id, opts), [pane, options]);
    genome = await settingsDocument(app);
  };
  try {
    const folder = path.join(profile, 'skills', SKILL_ID);
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(
      path.join(folder, 'SKILL.md'),
      '---\nname: settings-test-workflow\ndescription: Format a short generic notebook summary.\n---\n\nUse one concise heading.\n'
    );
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
    await launch();

    await open('ai.agents');
    await expect(genome.locator('#settingsCenterPaneTitle')).toHaveText('Agents');
    await expect(genome.locator('#multiAgentSettingsModal')).toBeVisible();
    await expect(genome.locator('#multiAgentSettingsModal [data-tab="skills"]')).toHaveCount(0);
    await expect(genome.locator('#skillsSettingsSection')).not.toBeVisible();

    // Navigate by the actual sidebar item, not an artificial duplicate modal.
    await genome.locator('.settings-center-nav-item[data-pane="ai.skills"]').click();
    await expect(genome.locator('#settingsCenterPaneTitle')).toHaveText('Skills');
    await expect(genome.locator('#skillsSettingsSection')).toBeVisible();
    await expect(genome.locator('#multiAgentSettingsModal')).not.toBeVisible();
    await expect(toggle()).toBeChecked();
    await genome.locator('#skillsSearchInput').fill(SKILL_ID);
    await expect(genome.locator('#skillsList .skill-card')).toHaveCount(1);
    const card = genome.locator('#skillsList .skill-card');
    await card.locator('summary').click();
    await expect(card.locator('pre')).toContainText('Use one concise heading.');
    await toggle().uncheck();
    await expect.poll(disabled).toBe(true);
    await expect(toggle()).not.toBeChecked();
    await expect(genome.locator('#settingsCenterSaveBtn')).toBeDisabled();

    // Agent reset cannot reset separately owned skill preferences.
    await open('ai.agents');
    genome.once('dialog', dialog => dialog.accept());
    await genome.locator('#resetMultiAgentSettingsBtn').click();
    await expect(genome.locator('#settingsCenterSaveBtn')).toBeDisabled();
    await expect.poll(disabled).toBe(true);

    // Existing deep links still work, and the choice survives process restart.
    await app.close();
    app = null;
    await launch();
    await open('ai.agents', { tab: 'skills' });
    await expect(genome.locator('#settingsCenterPaneTitle')).toHaveText('Skills');
    await expect(toggle()).not.toBeChecked();
    await expect.poll(disabled).toBe(true);
    await genome.locator('.settings-center-close').click();
    await expect.poll(() => genome.isClosed()).toBe(true);

    // The Workspace Chat menu forwards the canonical Skills pane to the genome.
    await chat.locator('#chatMoreBtn').click();
    await chat.locator('#chatSkillsBtn').click();
    genome = await settingsDocument(app);
    await expect(genome.locator('#settingsCenterPaneTitle')).toHaveText('Skills');
    await expect(genome.locator('#skillsSettingsSection')).toBeVisible();
    await toggle().check();
    await expect.poll(disabled).toBe(false);
    await expect(toggle()).toBeChecked();
    await expect(genome.locator('#settingsCenterSaveBtn')).toBeDisabled();

    // The old short alias is accepted, and the manager remains single-instance.
    await open('skills');
    await expect(genome.locator('#settingsCenterPaneTitle')).toHaveText('Skills');
    await expect(genome.locator('#skillsList')).toHaveCount(1);
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

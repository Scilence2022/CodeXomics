'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

test('confirmation preference display is saved and failure remains visible without executing tools', async () => {
  test.setTimeout(120_000);
  const root = path.join(__dirname, '..', '..');
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-confirmation-pref-')));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  const fixture = path.join(profile, 'fixture.fa');
  let app;
  let chat;
  const launch = async () => {
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', fixture],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    await expect
      .poll(() => {
        chat = app.windows().find(p => new URL(p.url()).pathname.endsWith('/renderer/workspace-chat.html'));
        return Boolean(chat);
      })
      .toBe(true);
    await chat.waitForFunction(() => window.workspaceChatHost?._permissionSettingsReady === true);
  };
  try {
    await fs.writeFile(
      bootstrap,
      `
const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setAppPath(${JSON.stringify(root)});
require(${JSON.stringify(path.join(root, 'src/main.js'))});
`
    );
    await fs.writeFile(fixture, '>neutral\nACGT\n');
    await launch();
    const preference = chat.getByRole('combobox', { name: 'Confirmation preference' });
    await expect(preference).toHaveValue('risk');
    await expect(preference.locator('option[value="full_access"]')).toHaveText('Full Access');
    const warning = chat.locator('dialog.tool-confirmation:modal');
    await preference.selectOption('full_access');
    await expect(warning).toContainText('Enable Full Access?');
    await expect(preference).toBeDisabled();
    await expect(preference).toHaveValue('risk');
    await warning.getByRole('button', { name: 'Cancel' }).click();
    await expect(preference).toBeEnabled();
    await expect(preference).toHaveValue('risk');
    await preference.selectOption('full_access');
    await warning.getByRole('button', { name: 'Confirm' }).click();
    await expect(warning).toHaveCount(0);
    await expect(chat.locator('#workspacePermissionStatus')).toHaveText('Full Access');
    await preference.selectOption('ask');
    await expect(chat.locator('#workspacePermissionStatus')).toHaveText('Ask before changes');
    await expect(chat.locator('#workspacePermissionObservationStatus')).toContainText('Local save confirmed');
    await expect
      .poll(() => chat.locator('#workspacePermissionObservationStatus').textContent())
      .toContain('receivers unverified');
    await app.close();
    app = null;
    await launch();
    await expect(chat.getByRole('combobox', { name: 'Confirmation preference' })).toHaveValue('ask');
    await expect(chat.locator('#workspacePermissionObservationStatus')).toContainText('Configuration loaded');

    await chat.evaluate(() => {
      window.workspaceChatHost.chatManager.chatBoxSettingsManager.configManager.saveConfig = async () => ({
        success: false,
      });
    });
    await chat.getByRole('combobox', { name: 'Confirmation preference' }).selectOption('read_only');
    await expect(chat.locator('#workspacePermissionObservationStatus')).toContainText(
      'Save failed; previous preference retained'
    );
    await expect(chat.getByRole('combobox', { name: 'Confirmation preference' })).toHaveValue('ask');
    await expect(chat.locator('#workspacePermissionStatus')).toHaveText('Ask before changes');
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

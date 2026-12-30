'use strict';

const settingsDocument = require('./settings-document');

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

const ROOT = path.join(__dirname, '..', '..');
const ID = 'inert-notebook-metadata';
const NAME = 'Notebook <em>metadata</em>';

test('Plugin Management distinguishes inert metadata from callable code', async () => {
  test.setTimeout(120000);
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-plugin-trust-'));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  let app;
  try {
    await fs.writeFile(
      bootstrap,
      `const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setAppPath(${JSON.stringify(ROOT)});
require(${JSON.stringify(path.join(ROOT, 'src/main.js'))});`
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
    await expect
      .poll(() => genome.evaluate(() => Boolean(window.settingsCenter && window.pluginManagerV2?.isInitialized)), {
        timeout: 45_000,
      })
      .toBe(true);
    expect(
      await genome.evaluate(async () => {
        const manager = window.pluginManagerV2;
        const service = manager.extensionService;
        if (
          !service ||
          manager.commandRegistry !== service.commands ||
          manager.contributionRegistry !== service.contributions ||
          manager.activationService !== service.activation
        )
          return null;
        let activations = 0;
        await manager.registerPlugin('localFixture', {
          name: 'Local fixture',
          description: 'Activation test',
          version: '1.0.0',
          type: 'utility',
          activate: async () => {
            activations++;
          },
          functions: { ping: { description: 'Ping', executor: () => ({ success: false, error: 'fixture' }) } },
        });
        const before = activations;
        const results = await Promise.all(
          [1, 2].map(() => window.genomeBrowser.chatManager.executeToolByName('localFixture.ping', {}))
        );
        await manager.uninstallPlugin('localFixture', { keepFiles: true });
        return {
          before,
          activations,
          results: results.map(item => item.executionStatus),
          removed: !service.commands.hasCommand('localFixture.ping'),
        };
      })
    ).toEqual({ before: 0, activations: 1, results: ['failed', 'failed'], removed: true });
    await genome.evaluate(() => window.settingsCenter.open('tools.plugins'));
    genome = await settingsDocument(app);
    await expect.poll(() => genome.evaluate(() => Boolean(window.pluginManagementUI?.pluginManager))).toBe(true);
    // Synthetic runtime metadata fixture, not an install or a verified disk receipt.
    // No source module, executor, actual researcher data or provider is involved.
    await genome.evaluate(
      async ([id, name]) => {
        const ui = window.pluginManagementUI;
        await ui.pluginManager.registerPlugin(id, {
          id,
          name,
          version: '1.0.0',
          description: 'Plain text fixture; no executable implementation.',
          type: 'function',
          enabled: true,
          codeExecutionBlocked: true,
          functions: {
            summarize: {
              description: 'Declared metadata only.',
              parameters: { type: 'object', properties: {} },
            },
          },
        });
        ui.refreshPluginLists();
      },
      [ID, NAME]
    );
    await genome.locator('#pluginManagementModal [data-tab="installed"]').click();
    const card = genome.locator(`#functionPluginsList .plugin-card[data-plugin-id="${ID}"]`);
    await expect(card).toBeVisible();
    await expect(card.locator('.plugin-name')).toContainText(NAME);
    await expect(card.locator('.plugin-name em')).toHaveCount(0);
    await expect(card).toHaveAttribute('data-plugin-status', /^(metadata-only|blocked|unverified)$/);
    await expect(card.locator('.plugin-evidence')).toContainText('No package receipt');
    await expect(card.locator('.plugin-actions button')).toHaveCount(1);
    const available = await genome.evaluate(
      id =>
        window.pluginManagementUI.pluginManager
          .getAvailableFunctions()
          .some(entry => entry.plugin?.id === id || entry.name?.startsWith(id + '.')),
      ID
    );
    expect(available).toBe(false);
    await card.locator('.plugin-diagnostics').click();
    const details = genome.locator('#plugin-center-details');
    await expect(details).toBeVisible();
    await expect(details).toContainText(ID);
    await expect(details).toContainText('No package receipt');
    await expect(details).toContainText('not a fresh disk audit or execution test');
    await expect(
      details.locator('[contenteditable="true"], textarea:not([readonly]), input:not([readonly])')
    ).toHaveCount(0);
    await expect(genome.locator('#enablePluginSandbox')).toHaveCount(0);
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

test('Inert manual package installation and removal persist real receipts across restart', async () => {
  test.setTimeout(120_000);
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-plugin-receipts-'));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  const archive = path.join(profile, 'fixture.zip');
  let primary;
  const id = 'inert-receipt-fixture';
  const manifest = {
    id,
    name: 'Inert receipt fixture',
    description: 'Metadata fixture only',
    version: '1.0.0',
    type: 'utility',
  };
  const zip = new (require('adm-zip'))();
  zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest)));
  zip.addFile('fixture.txt', Buffer.from('An inert document'));
  await fs.writeFile(archive, zip.toBuffer());
  await fs.writeFile(
    bootstrap,
    `const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setAppPath(${JSON.stringify(ROOT)});
require(${JSON.stringify(path.join(ROOT, 'src/main.js'))});`
  );
  let app;
  const launch = async () => {
    app = await electron.launch({
      args: [
        bootstrap,
        '--no-sandbox',
        '--disable-gpu',
        ...(process.platform === 'linux' && !process.env.DISPLAY ? ['--ozone-platform=headless'] : []),
      ],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    let view;
    await expect
      .poll(() => {
        view = app.windows().find(p => new URL(p.url()).pathname.endsWith('/renderer/index.html'));
        return Boolean(view);
      })
      .toBe(true);
    await expect
      .poll(() => view.evaluate(() => Boolean(window.settingsCenter && window.pluginManagerV2?.isInitialized)), {
        timeout: 45_000,
      })
      .toBe(true);
    primary = view;
    await view.evaluate(() => window.settingsCenter.open('tools.plugins'));
    view = await settingsDocument(app);
    await expect
      .poll(() => view.evaluate(() => Boolean(window.pluginManagementUI?.pluginManager?.isInitialized)))
      .toBe(true);
    return view;
  };
  const read = view =>
    view.evaluate(id => {
      const ui = window.pluginManagementUI;
      const marketplace = ui.getMarketplace();
      const entry = marketplace.installedPlugins.get(id);
      return {
        entry: entry
          ? {
              verificationStatus: entry.verificationStatus,
              packageSha256: entry.packageSha256,
              installedSha256: entry.installedSha256,
            }
          : null,
        status: ui.pluginManager.getPluginStatus(id),
        callable: ui.pluginManager.getAvailableFunctions().some(x => x.plugin?.id === id),
      };
    }, id);
  try {
    let view = await launch();
    // Only the actual native file selection and the user's confirmation are
    // mocked; the existing UI method and main-process package IPC are real.
    await app.evaluate(({ dialog }, selected) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] });
    }, archive);
    await view.evaluate(async () => {
      window.confirm = () => true;
      await window.pluginManagementUI.loadPluginFromFile();
    });
    await expect
      .poll(() =>
        primary.evaluate(async key => {
          const chat = window.genomeBrowser.chatManager;
          const result = await chat.executeToolByName('get_plugin_info', { pluginId: key });
          return result.plugin;
        }, id)
      )
      .toMatchObject({ status: 'metadata-only', callable: false, integrity: 'verified' });
    const first = await read(view);
    expect(first.status).toBe('metadata-only');
    expect(first.callable).toBe(false);
    expect(first.entry?.verificationStatus).toBe('verified');
    expect(first.entry.packageSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(first.entry.installedSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(await fs.readFile(path.join(profile, 'plugins', id, 'fixture.txt'), 'utf8')).toBe('An inert document');
    await app.close();
    app = null;
    view = await launch();
    expect(await read(view)).toEqual(first);
    await view.evaluate(async id => {
      window.confirm = () => true;
      await window.pluginManagementUI.uninstallPlugin(id, 'utility');
    }, id);
    await expect.poll(() => read(view)).toEqual({ entry: null, status: 'missing', callable: false });
    await expect.poll(() => primary.evaluate(key => window.pluginManagerV2.getPluginStatus(key), id)).toBe('missing');
    await expect(fs.access(path.join(profile, 'plugins', id))).rejects.toThrow();
    await app.close();
    app = null;
    view = await launch();
    expect(await read(view)).toEqual({ entry: null, status: 'missing', callable: false });
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

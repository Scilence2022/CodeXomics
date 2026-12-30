/* global projectManagerWindow */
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
        ) {
          return null;
        }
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

    // Close diagnostics dialog and verify Plugin Marketplace is integrated inside Plugin Management
    await details.locator('button').last().click();
    await expect(details).not.toBeVisible();
    await genome.locator('#pluginManagementModal [data-tab="marketplace"]').click();
    await expect(genome.locator('#marketplace-plugins-tab')).toHaveClass(/active/);
    await expect(genome.locator('#pluginMarketplaceMount #plugin-search')).toBeVisible();
    await expect(genome.locator('#pluginMarketplaceMount #connection-status')).toBeVisible();
    await expect(genome.locator('#plugin-marketplace-window')).toHaveCount(0);
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

async function pluginDesktop(profile) {
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  let primary;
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
  return {
    launch,
    get app() {
      return app;
    },
    get primary() {
      return primary;
    },
    async close() {
      await app?.close();
      app = null;
    },
  };
}

test('Inert manual package installation and removal persist real receipts across restart', async () => {
  test.setTimeout(120_000);
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-plugin-receipts-'));
  const archive = path.join(profile, 'fixture.zip');
  const id = 'inert-receipt-fixture';
  const manifest = { ...require('../../examples/plugins/lab-contrast/plugin.json'), id };
  const zip = new (require('adm-zip'))();
  zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest)));
  zip.addFile('README.txt', Buffer.from('An inert document'));
  await fs.writeFile(archive, zip.toBuffer());
  const desktop = await pluginDesktop(profile);
  const launch = desktop.launch;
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
    await desktop.app.evaluate(({ dialog }, selected) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] });
    }, archive);
    await view.evaluate(async () => {
      window.confirm = () => true;
      await window.pluginManagementUI.loadPluginFromFile();
    });
    await expect
      .poll(() =>
        desktop.primary.evaluate(async key => {
          const chat = window.genomeBrowser.chatManager;
          const result = await chat.executeToolByName('get_plugin_info', { pluginId: key });
          return result.plugin;
        }, id)
      )
      .toMatchObject({
        status: 'metadata-only',
        execution: 'data',
        callable: false,
        integrity: 'verified',
        trackPresets: 2,
      });
    await expect.poll(() => desktop.primary.evaluate(() => window.pluginManagerV2.trackPresets.items.size)).toBe(2);
    // Plasmid View palette button reflects preset availability and active state
    await expect
      .poll(() => desktop.primary.evaluate(() => document.getElementById('plasmidMapPaletteBtn')?.hidden))
      .toBe(false);
    // Built-in AI tool apply_track_preset applies and restores verified presets cleanly
    const aiApplied = await desktop.primary.evaluate(
      ({ pluginId, presetId }) =>
        window.genomeBrowser.chatManager.executeToolByName('apply_track_preset', { pluginId, presetId }),
      { pluginId: id, presetId: manifest.contributes.trackPresets[0].id }
    );
    expect(aiApplied).toMatchObject({ success: true, applied: true, pluginId: id, presetId: manifest.contributes.trackPresets[0].id });
    expect(await desktop.primary.evaluate(() => document.getElementById('plasmidMapPaletteBtn')?.getAttribute('aria-pressed'))).toBe('true');
    const aiRestored = await desktop.primary.evaluate(() =>
      window.genomeBrowser.chatManager.executeToolByName('apply_track_preset', { restore: true })
    );
    expect(aiRestored).toMatchObject({ success: true, restored: true });
    expect(await desktop.primary.evaluate(() => document.getElementById('plasmidMapPaletteBtn')?.getAttribute('aria-pressed'))).toBe('false');
    await desktop.primary.evaluate(() => window.pluginManagerV2.trackPresets.open());
    await desktop.primary.locator('.plugin-preset-picker button').first().click();
    const mode = await desktop.primary.evaluate(() =>
      document.documentElement.dataset.uiStyle === 'midnight' ? 'dark' : 'light'
    );
    expect(await desktop.primary.evaluate(() => window.pluginManagerV2.trackPresets.palette())).toEqual(
      manifest.contributes.trackPresets[0][mode]
    );
    await desktop.primary.evaluate(() => window.pluginManagerV2.trackPresets.open());
    await desktop.primary.locator('.plugin-preset-picker button').nth(2).click();
    expect(await desktop.primary.evaluate(() => window.pluginManagerV2.trackPresets.palette())).toBeUndefined();
    expect(
      await desktop.primary.evaluate(async () =>
        (await window.genomeBrowser.chatManager.executeToolByName('list_plugins', { status: 'installed' })).plugins.map(
          p => p.id
        )
      )
    ).toContain(id);
    for (const disabled of [true, false]) {
      await view.evaluate(
        ({ id, disabled }) => window.pluginManagerV2.marketplace.setPreference(id, 'presetsDisabled', disabled),
        { id, disabled }
      );
      await expect
        .poll(() => desktop.primary.evaluate(() => window.pluginManagerV2.trackPresets.items.size))
        .toBe(disabled ? 0 : 2);
    }
    const first = await read(view);
    expect(first.status).toBe('metadata-only');
    expect(first.callable).toBe(false);
    expect(first.entry?.verificationStatus).toBe('verified');
    expect(first.entry.packageSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(first.entry.installedSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(await fs.readFile(path.join(profile, 'plugins', id, 'README.txt'), 'utf8')).toBe('An inert document');
    await desktop.close();
    view = await launch();
    expect(await read(view)).toEqual(first);
    await view.evaluate(async id => {
      window.confirm = () => true;
      await window.pluginManagementUI.uninstallPlugin(id, 'visualization');
    }, id);
    await expect.poll(() => read(view)).toEqual({ entry: null, status: 'missing', callable: false });
    await expect
      .poll(() => desktop.primary.evaluate(key => window.pluginManagerV2.getPluginStatus(key), id))
      .toBe('missing');
    await expect.poll(() => desktop.primary.evaluate(() => window.pluginManagerV2.trackPresets.items.size)).toBe(0);
    await expect(fs.access(path.join(profile, 'plugins', id))).rejects.toThrow();
    await desktop.close();
    view = await launch();
    expect(await read(view)).toEqual({ entry: null, status: 'missing', callable: false });
  } finally {
    await desktop.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

test('Approved palette releases install, pin, update and restore across windows', async () => {
  test.setTimeout(90000);
  const { startServer, token } = require('../helpers/marketplace-server.cjs');
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-market-desktop-'));
  const desktop = await pluginDesktop(profile);
  const manifest = require('../../examples/plugins/feature-colors/plugin.json');
  const { id } = manifest;
  let server;
  try {
    const keyFile = path.join(profile, 'test-key.pem');
    const config = path.join(profile, 'publishers.json');
    const { privateKey, publicKey } = require('node:crypto').generateKeyPairSync('ed25519');
    await fs.writeFile(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    const trust = JSON.stringify({
      fixture: { publicKey: publicKey.export({ type: 'spki', format: 'pem' }), plugins: [id] },
    });
    await fs.writeFile(config, trust);
    await fs.writeFile(
      path.join(profile, 'projects.json'),
      JSON.stringify({
        projects: { alpha: { id: 'alpha', name: 'Example project', files: [], folders: [], metadata: {} } },
      })
    );
    server = await startServer(path.join(profile, 'market'), config);
    const { endpoint } = server;
    const publish = async version => {
      const release = { ...manifest, version };
      const zip = new (require('adm-zip'))();
      zip.addFile('plugin.json', Buffer.from(JSON.stringify(release)));
      const bytes = zip.toBuffer();
      const form = new FormData();
      form.append('metadata', JSON.stringify(release));
      form.append('files', new Blob([bytes]), 'palette.zip');
      expect((await fetch(endpoint + '/plugins/submit', { method: 'POST', body: form })).status).toBe(403);
      const archive = path.join(profile, 'release.zip');
      await fs.writeFile(archive, bytes);
      const submit = key =>
        require('node:util').promisify(require('node:child_process').execFile)(process.execPath, [
          'scripts/publish-plugin.js',
          endpoint,
          'fixture',
          key,
          archive,
        ]);
      const wrong = path.join(profile, 'wrong.pem');
      await fs.writeFile(
        wrong,
        require('node:crypto').generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }),
        { mode: 0o600 }
      );
      await expect(submit(wrong)).rejects.toThrow(/not authorized/);
      const result = JSON.parse((await submit(keyFile)).stdout);
      const approve = () =>
        fetch(endpoint + '/submissions/' + result.submissionId + '/approve', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ sha256: require('node:crypto').createHash('sha256').update(bytes).digest('hex') }),
        });
      await fs.writeFile(config, '{}');
      expect((await approve()).status).toBe(403);
      await fs.writeFile(config, trust);
      const approval = await approve();
      expect(approval.status, await approval.text()).toBe(200);
    };
    await publish('1.0.0');
    const view = await desktop.launch();
    const version = () => desktop.primary.evaluate(id => window.pluginManagerV2.getPlugin(id)?.version, id);
    await view.evaluate(
      async ({ id, endpoint }) => {
        const market = window.pluginManagerV2.marketplace;
        market.marketplaceSources.set('fixture', {
          id: 'fixture',
          url: endpoint,
          enabled: true,
          priority: 1,
          plugins: new Map(),
        });
        const plugin = await market.findPluginInSource('fixture', id);
        await market.installPlugin(id, { plugin, reviewPlan: () => true });
        await market.setPreference(id, 'pinned', true);
      },
      { id, endpoint }
    );
    await expect.poll(version).toBe('1.0.0');
    await desktop.app.evaluate(({ Menu, BrowserWindow }) => {
      const group = Menu.getApplicationMenu().items.find(item => item.label === 'Project');
      const item = group.submenu.items.find(entry => entry.label === 'Project Manager');
      item.click(item, BrowserWindow.getFocusedWindow(), {});
    });
    let manager;
    await expect
      .poll(() => {
        manager = desktop.app.windows().find(page => page.url().includes('/project-manager.html'));
        return Boolean(manager);
      })
      .toBe(true);
    await manager.locator('[data-project-id="alpha"]').first().waitFor();
    await manager.evaluate(() => projectManagerWindow.selectProject('alpha'));
    const openLocks = () => manager.locator('[data-resource="pluginLocks"]').click();
    await openLocks();
    const dialog = manager.locator('#projectPluginDialog');
    await expect(dialog).toContainText('1.0.0 · fixture · fixture');
    await dialog.locator('select').selectOption('local');
    await dialog.locator('.btn-primary').click();
    await expect(dialog).not.toBeVisible();
    const stored = JSON.parse(await fs.readFile(path.join(profile, 'projects.json'), 'utf8'));
    expect(stored.projects.alpha.pluginLocks[0]).toMatchObject({ id, version: '1.0.0', publisherId: 'fixture' });
    expect(JSON.stringify(stored.projects.alpha.pluginLocks)).not.toContain(endpoint);
    await openLocks();
    await expect(dialog).toContainText('Matched');
    await dialog.locator('.btn').first().click();
    await publish('1.1.0');
    expect(
      await view.evaluate(async id => {
        const market = window.pluginManagerV2.marketplace;
        return (await market.updateManager.checkPluginUpdate(id, market.installedPlugins.get(id))).reason;
      }, id)
    ).toBe('Version pinned');
    await view.evaluate(async id => {
      const market = window.pluginManagerV2.marketplace;
      await market.setPreference(id, 'pinned', false);
      const reviewed = await market.findPluginInSource('fixture', id);
      await market.updateManager.updatePlugin(id, { reviewed, reviewPlan: () => true });
    }, id);
    await expect.poll(version).toBe('1.1.0');
    await openLocks();
    await expect(dialog).toContainText('Version changed');
    await dialog.locator('select').selectOption('local');
    await view.evaluate(async id => {
      await window.pluginManagerV2.marketplace.updateManager.rollbackPlugin(id, '1.0.0');
    }, id);
    await expect.poll(version).toBe('1.0.0');
    await dialog.locator('.btn-primary').click();
    await expect(dialog).toContainText('Installation changed');
    await dialog.locator('.btn').first().click();
    await openLocks();
    await expect(dialog).toContainText('Matched');
    await desktop.close();
    await desktop.launch();
    await expect.poll(version).toBe('1.0.0');
    expect(await desktop.primary.evaluate(() => window.pluginManagerV2.trackPresets.items.size)).toBe(1);
  } finally {
    server?.child.kill();
    await desktop.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

test('Projects coexist on distinct plugin versions and restore complete environments atomically', async () => {
  test.setTimeout(120_000);
  const { startServer, token } = require('../helpers/marketplace-server.cjs');
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-proj-coexist-'));
  const desktop = await pluginDesktop(profile);
  const baseManifest = require('../../examples/plugins/feature-colors/plugin.json');
  const { id } = baseManifest;
  let server;
  try {
    const keyFile = path.join(profile, 'test-key.pem');
    const config = path.join(profile, 'publishers.json');
    const { privateKey, publicKey } = require('node:crypto').generateKeyPairSync('ed25519');
    await fs.writeFile(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    const trust = JSON.stringify({
      fixture: { publicKey: publicKey.export({ type: 'spki', format: 'pem' }), plugins: [id] },
    });
    await fs.writeFile(config, trust);
    await fs.writeFile(
      path.join(profile, 'projects.json'),
      JSON.stringify({
        projects: {
          alpha: { id: 'alpha', name: 'Project Alpha', files: [], folders: [], metadata: {} },
          beta: { id: 'beta', name: 'Project Beta', files: [], folders: [], metadata: {} },
        },
      })
    );
    server = await startServer(path.join(profile, 'market'), config);
    const { endpoint } = server;
    await fs.mkdir(path.join(profile, 'config'), { recursive: true });
    await fs.writeFile(
      path.join(profile, 'config', 'marketplace-settings.json'),
      JSON.stringify({ sources: [{ id: 'fixture', url: endpoint, enabled: true, priority: 0 }] })
    );

    const publish = async (version, fillHex) => {
      const release = structuredClone(baseManifest);
      release.version = version;
      release.contributes.trackPresets[0].light.fill = fillHex;
      release.contributes.trackPresets[0].dark.fill = fillHex;
      const zip = new (require('adm-zip'))();
      zip.addFile('plugin.json', Buffer.from(JSON.stringify(release)));
      const bytes = zip.toBuffer();
      const archive = path.join(profile, `release-${version}.zip`);
      await fs.writeFile(archive, bytes);
      const { stdout } = await require('node:util').promisify(require('node:child_process').execFile)(
        process.execPath,
        ['scripts/publish-plugin.js', endpoint, 'fixture', keyFile, archive]
      );
      const result = JSON.parse(stdout);
      const approval = await fetch(endpoint + '/submissions/' + result.submissionId + '/approve', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sha256: require('node:crypto').createHash('sha256').update(bytes).digest('hex') }),
      });
      expect(approval.status, await approval.text()).toBe(200);
    };

    await publish('1.0.0', '#1144AA');
    const view = await desktop.launch();
    await view.evaluate(
      async ({ id, endpoint }) => {
        const market = window.pluginManagerV2.marketplace;
        market.marketplaceSources.set('fixture', {
          id: 'fixture',
          url: endpoint,
          enabled: true,
          priority: 1,
          plugins: new Map(),
        });
        const plugin = await market.findPluginInSource('fixture', id);
        await market.installPlugin(id, { plugin, reviewPlan: () => true });
      },
      { id, endpoint }
    );
    await expect.poll(() => desktop.primary.evaluate(key => window.pluginManagerV2.getPlugin(key)?.version, id)).toBe('1.0.0');

    // Open Project Manager and lock alpha to 1.0.0
    await desktop.app.evaluate(({ Menu, BrowserWindow }) => {
      const group = Menu.getApplicationMenu().items.find(item => item.label === 'Project');
      const item = group.submenu.items.find(entry => entry.label === 'Project Manager');
      item.click(item, BrowserWindow.getFocusedWindow(), {});
    });
    let manager;
    await expect
      .poll(() => {
        manager = desktop.app.windows().find(page => page.url().includes('/project-manager.html'));
        return Boolean(manager);
      })
      .toBe(true);
    await manager.locator('[data-project-id="alpha"]').first().waitFor();
    await manager.evaluate(() => projectManagerWindow.selectProject('alpha'));
    const openLocks = () => manager.locator('[data-resource="pluginLocks"]').click();
    const dialog = manager.locator('#projectPluginDialog');
    await openLocks();
    await dialog.locator('select').selectOption('local');
    await dialog.locator('.btn-primary').click();
    await expect(dialog).not.toBeVisible();

    // Publish 1.1.0, upgrade global profile to 1.1.0, and lock beta to 1.1.0
    await publish('1.1.0', '#CC5500');
    await view.evaluate(async id => {
      const market = window.pluginManagerV2.marketplace;
      const reviewed = await market.findPluginInSource('fixture', id);
      await market.updateManager.updatePlugin(id, { reviewed, reviewPlan: () => true });
    }, id);
    await expect.poll(() => desktop.primary.evaluate(key => window.pluginManagerV2.getPlugin(key)?.version, id)).toBe('1.1.0');

    await manager.evaluate(() => projectManagerWindow.selectProject('beta'));
    await openLocks();
    await dialog.locator('select').selectOption('local');
    await dialog.locator('.btn-primary').click();
    await expect(dialog).not.toBeVisible();

    // Uninstall from global profile AND remove vaulted files to verify genuine marketplace one-click restore!
    await view.evaluate(async id => {
      window.confirm = () => true;
      await window.pluginManagementUI.uninstallPlugin(id, 'visualization');
    }, id);
    await expect
      .poll(() => desktop.primary.evaluate(key => window.pluginManagerV2.getPluginStatus(key), id))
      .toBe('missing');
    await fs.rm(path.join(profile, 'plugin-versions'), { recursive: true, force: true });

    // One-click restore alpha (1.0.0) and beta (1.1.0)
    await manager.evaluate(() => projectManagerWindow.selectProject('alpha'));
    await openLocks();
    await expect(dialog).toContainText('Missing or unverified');
    await dialog.locator('[data-action="restore-environment"]').click();
    await expect(dialog).toContainText('Project plugin environment restored.');
    await expect(dialog).toContainText('Isolated ready');
    await dialog.locator('.btn').first().click();

    await manager.evaluate(() => projectManagerWindow.selectProject('beta'));
    await openLocks();
    await dialog.locator('[data-action="restore-environment"]').click();
    await expect(dialog).toContainText('Project plugin environment restored.');
    await expect(dialog).toContainText('Isolated ready');
    await dialog.locator('.btn').first().click();

    // Verify failed restore preserves alpha's working 1.0.0 environment atomically
    const failedRestore = await manager.evaluate(async () => {
      const alpha = projectManagerWindow.projects.get('alpha');
      return window.electronAPI.restoreProjectPluginEnvironment({
        projectId: 'alpha',
        locks: [
          ...alpha.pluginLocks,
          {
            id: 'missing-pkg',
            version: '9.9.9',
            source: 'fixture',
            sourceHash: alpha.pluginLocks[0].sourceHash,
            publisherId: 'fixture',
            packageSha256: 'a'.repeat(64),
          },
        ],
      });
    });
    expect(failedRestore.success).toBe(false);
    expect(failedRestore.error).toMatch(/missing-pkg@9\.9\.9/);

    // Verify simultaneous multi-version coexistence in Genome Browser across two views
    await expect
      .poll(() =>
        desktop.primary.evaluate(() => {
          const tp = window.pluginManagerV2.trackPresets;
          return {
            globalCount: window.pluginManagerV2.marketplace.installedPlugins.size,
            alphaVer: tp.forProject('alpha')?.packages?.[0]?.version || null,
            betaVer: tp.forProject('beta')?.packages?.[0]?.version || null,
          };
        })
      )
      .toEqual({ globalCount: 0, alphaVer: '1.0.0', betaVer: '1.1.0' });

    const rendered = await desktop.primary.evaluate(() => {
      const tp = window.pluginManagerV2.trackPresets;
      const vAlpha = {};
      const vBeta = {};
      tp.setViewProject('alpha', vAlpha);
      tp.setViewProject('beta', vBeta);
      const [alphaKey] = tp.presetsForView(vAlpha).keys();
      const [betaKey] = tp.presetsForView(vBeta).keys();
      return {
        alphaFill: tp.presetsForView(vAlpha).get(alphaKey).light.fill,
        betaFill: tp.presetsForView(vBeta).get(betaKey).light.fill,
      };
    });
    expect(rendered).toEqual({ alphaFill: '#1144AA', betaFill: '#CC5500' });

    // Both project environments survive a complete app restart with 0 global plugins
    await desktop.close();
    await desktop.launch();
    await expect
      .poll(() =>
        desktop.primary.evaluate(() => {
          const tp = window.pluginManagerV2.trackPresets;
          return {
            globalCount: window.pluginManagerV2.marketplace.installedPlugins.size,
            alphaVer: tp.forProject('alpha')?.packages?.[0]?.version || null,
            betaVer: tp.forProject('beta')?.packages?.[0]?.version || null,
          };
        })
      )
      .toEqual({ globalCount: 0, alphaVer: '1.0.0', betaVer: '1.1.0' });
  } finally {
    server?.child.kill();
    await desktop.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

'use strict';

// Run from the repository with the pinned development dependencies installed.
// Only fixture data is written to the temporary Electron profile.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { _electron: electron } = require('@playwright/test');
const ResourceManager = require('../../src/renderer/modules/PluginResourceManager');
const root = path.resolve(__dirname, '../..');

async function observeSlots() {
  const original = console.log;
  console.log = console.error;
  const manager = new ResourceManager({ maxConcurrentExecutions: 1 });
  const burst = new ResourceManager({ maxConcurrentExecutions: 1 });
  try {
    const first = await manager.requestExecution('fixture', 'first');
    const second = await manager.requestExecution('fixture', 'second');
    const before = manager.getResourceStats().current;
    manager.releaseExecution(first.executionId);
    await new Promise(resolve => setImmediate(resolve));
    const parallel = await Promise.all(['a', 'b', 'c'].map(name => burst.requestExecution('fixture', name)));
    return {
      limit: 1,
      secondGranted: second.granted,
      beforeRelease: before,
      afterRelease: manager.getResourceStats().current,
      deniedIdNowActive: manager.activeExecutions.has(second.executionId),
      parallelGranted: parallel.filter(slot => slot.granted).length,
    };
  } finally {
    console.log = original;
    manager.destroy();
    burst.destroy();
  }
}

async function observeReleases() {
  const { spawn } = require('node:child_process');
  const { randomUUID, createHash } = require('node:crypto');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-release-report-'));
  const token = randomUUID();
  const child = spawn(process.execPath, ['packages/marketplace-server/plugin-marketplace-server.js'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      ...process.env,
      PORT: '0',
      CODEXOMICS_MARKETPLACE_HOST: '127.0.0.1',
      CODEXOMICS_MARKETPLACE_DATA_DIR: dir,
      CODEXOMICS_MARKETPLACE_ADMIN_TOKEN: token,
      CODEXOMICS_MARKETPLACE_ADMIN_ID: 'fixture',
    },
  });
  const exited = new Promise(resolve => child.once('close', resolve));
  try {
    const url = await new Promise((resolve, reject) => {
      let log = '';
      const timer = setTimeout(() => reject(new Error('Local test server unavailable')), 8000);
      child.once('error', reject);
      child.stdout.on('data', chunk => {
        log += chunk;
        const match = log.match(/Server running on (http:\/\/127\.0\.0\.1:\d+)/);
        if (match) {
          clearTimeout(timer);
          resolve(match[1] + '/api/v1');
        }
      });
    });
    async function submit(version) {
      const metadata = {
        name: 'Fixture Label',
        version,
        description: 'Metadata only',
        author: 'Local test',
        category: 'visualization',
        type: 'utility',
      };
      const zip = new AdmZip();
      zip.addFile(
        'plugin.json',
        Buffer.from(
          JSON.stringify({ ...metadata, id: 'fixture-label', functions: { label: { description: 'Label only' } } })
        )
      );
      const bytes = zip.toBuffer();
      const form = new FormData();
      form.append('metadata', JSON.stringify(metadata));
      form.append('files', new Blob([bytes]), 'fixture.zip');
      const response = await fetch(url + '/plugins/submit', { method: 'POST', body: form });
      return {
        status: response.status,
        body: await response.json(),
        sha256: createHash('sha256').update(bytes).digest('hex'),
      };
    }
    const first = await submit('1.0.0');
    const approval = await fetch(url + '/submissions/' + first.body.data.submissionId + '/approve', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sha256: first.sha256 }),
    });
    const next = await submit('1.0.1');
    return {
      firstSubmission: first.status,
      approval: approval.status,
      nextSubmission: next.status,
      message: next.body.error || next.body.message,
    };
  } finally {
    child.kill();
    await exited;
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function observeDesktop() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-plugin-report-'));
  const bootstrap = path.join(dir, 'bootstrap.cjs');
  const archive = path.join(dir, 'example.zip');
  let app;
  try {
    const guide = await fs.readFile(path.join(root, 'docs/developer-guides/PLUGIN_DEVELOPMENT_GUIDE.md'), 'utf8');
    const manifest = JSON.parse(guide.split('```json')[1].split('```')[0]);
    await fs.writeFile(
      bootstrap,
      `const {app} = require('electron');
      app.setPath('userData', ${JSON.stringify(dir)});
      app.setPath('temp', ${JSON.stringify(dir)});
      app.setAppPath(${JSON.stringify(root)});
      require(${JSON.stringify(path.join(root, 'src/main.js'))});`
    );
    const env = { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' };
    delete env.ELECTRON_RUN_AS_NODE;
    app = await electron.launch({ args: [bootstrap, '--disable-gpu'], env });
    async function getPage(settings) {
      for (let i = 0; i < 300; i++) {
        const page = app.windows().find(p => {
          const url = new URL(p.url());
          return url.pathname.endsWith('/renderer/index.html') && url.searchParams.has('settingsDocument') === settings;
        });
        if (page) {
          await page.waitForFunction(() => window.pluginManagerV2?.isInitialized && window.settingsCenter);
          return page;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error('Window did not load');
    }
    const main = await getPage(false);
    const startup = await main.evaluate(() => {
      const m = window.pluginManagerV2;
      return {
        initialized: m.isInitialized,
        newArchitectureOption: m.options.enableNewArchitecture,
        activeComponents: ['commandRegistry', 'contributionRegistry', 'extensionService', 'activationService'].filter(
          key => m[key] != null
        ),
        registered: m.getTotalPluginCount(),
        callable: m.getAvailableFunctions().length,
        enabledSources: [...m.marketplace.marketplaceSources.keys()],
      };
    });
    await main.evaluate(() => window.settingsCenter.open('tools.plugins'));
    const settings = await getPage(true);
    await settings.waitForFunction(() => window.pluginManagementUI?.pluginManager?.isInitialized);
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, archive);
    async function install(data, filename = 'plugin.json') {
      const zip = new AdmZip();
      zip.addFile(filename, Buffer.from(JSON.stringify(data)));
      zip.addFile('README.txt', Buffer.from('Metadata only.'));
      await fs.writeFile(archive, zip.toBuffer());
      return settings.evaluate(async () => {
        const ui = window.pluginManagementUI;
        const original = ui.showMessage;
        const confirm = window.confirm;
        const messages = [];
        ui.showMessage = (message, type) => messages.push({ type, message });
        window.confirm = () => true;
        try {
          await ui.loadPluginFromFile();
          return messages;
        } finally {
          window.confirm = confirm;
          ui.showMessage = original;
        }
      });
    }
    const manifestImport = await install(manifest, 'manifest.json');
    const guideImport = await install(manifest);
    const id = 'inert-display-example';
    const controlImport = await install({ ...manifest, id, functions: { label: { description: 'Label only' } } });
    const status = page =>
      page.evaluate(key => {
        const manager = window.pluginManagerV2;
        return {
          status: manager.getPluginStatus(key),
          receipt: manager.marketplace.installedPlugins.get(key)?.verificationStatus ?? null,
          callable: manager.getAvailableFunctions().some(f => f.plugin.id === key),
        };
      }, id);
    const settingsStatus = await status(settings);
    await new Promise(resolve => setTimeout(resolve, 2000));
    const mainStatusAfter2s = await status(main);
    const closed = settings.waitForEvent('close', { timeout: 10000 });
    await settings.evaluate(() => window.settingsCenter.close());
    await closed;
    await new Promise(resolve => setTimeout(resolve, 2000));
    const mainStatusAfterClose = await status(main);
    const managementTools = await main.evaluate(() => {
      const dynamic = window.genomeBrowser.chatManager.dynamicTools;
      return (
        dynamic?.snapshot?.tools
          .filter(t => t.category === 'plugin_management')
          .map(t => t.name)
          .sort() ?? null
      );
    });
    const listPlugins = await main.evaluate(async () => {
      const chat = window.genomeBrowser.chatManager;
      try {
        const result = await chat.executeToolByName('list_plugins', { status: 'installed' });
        return { success: result?.success, error: result?.error, count: result?.plugins?.length };
      } catch (error) {
        return { threw: error.message, code: error.code };
      }
    });
    const registration = await main.evaluate(async () => {
      const manager = window.pluginManagerV2;
      const id = 'inert-event-test';
      const visible = () => manager.getAvailableFunctions().some(f => f.plugin.id === id);
      let duringEvent;
      manager.on('plugin-registered', event => {
        if (event.pluginId === id) duringEvent = visible();
      });
      // A local test double only. No code is read from either archive.
      await manager.registerPlugin(id, {
        name: 'Test double',
        version: '1.0.0',
        description: 'Event timing',
        type: 'function',
        functions: { label: { executor: () => ({ success: false, error: 'fixture' }) } },
      });
      const afterRegistration = visible();
      const integrator = window.genomeBrowser.chatManager.pluginFunctionCallsIntegrator;
      const reply = await integrator.executePluginFunction(id + '.label', {});
      const dispatch = await window.genomeBrowser.chatManager.executeToolByName(id + '.label', {});
      return {
        duringEvent,
        afterRegistration,
        outerSuccess: reply.success,
        innerSuccess: reply.result.success,
        dispatchStatus: dispatch.executionStatus,
        dispatchSuccess: dispatch.success,
        dispatchedInnerSuccess: dispatch.result?.success,
      };
    });
    return {
      startup,
      manifestImport,
      guideImport,
      controlImport,
      settingsStatus,
      mainStatusAfter2s,
      mainStatusAfterClose,
      managementTools,
      listPlugins,
      registration,
    };
  } finally {
    await app?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

(async () => {
  const releases = await observeReleases();
  const slots = await observeSlots();
  const desktop = await observeDesktop();
  process.stdout.write(JSON.stringify({ releases, slots, desktop }, null, 2) + '\n');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

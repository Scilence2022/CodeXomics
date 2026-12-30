'use strict';

// Run only against disposable, synthetic fixtures. Both review steps still run.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { _electron: electron, expect } = require('@playwright/test');
const { parseFastaText } = require('../../src/main/headless-genome-parser');
const { getGenomeFileFormat } = require('../../src/shared/genome-file-formats');
const root = path.resolve(__dirname, '../..');
const original = '>first demo 01\nTTTACGTAGG\n>second demo 02\nCCGG\n';

async function queueObservation(page) {
  const command = name => page.locator('[data-edit-command="' + name + '"]');
  const type = async key => {
    await page.evaluate(() => window.genomeBrowser.sequenceUtils.setCursorPosition(0));
    await page.locator('#sequenceContent').press(key);
  };
  await command('immediate').click();
  await type('A');
  await command('undo').click();
  await command('queue').click();
  await type('T');
  const inspect = () =>
    page.evaluate(() => ({
      dialogs: document.querySelectorAll('.direct-edit-quick-dialog[open]').length,
      status: document.querySelector('.direct-edit-quick-dialog .direct-edit-validation-text')?.textContent,
      actions: window.genomeBrowser.actionManager?.actions?.length ?? null,
      manager: typeof window.genomeBrowser.actionManager,
      managerClass: typeof window.ActionManager,
      draft: document.querySelector('.direct-edit-quick-dialog textarea')?.value,
      sequence: window.genomeBrowser.currentSequence.fixture,
    }));
  const before = await inspect();
  await page.locator('.direct-edit-quick-dialog .btn-primary').click();
  const after = await inspect();
  if (after.dialogs && after.actions === null) {
    await page.waitForFunction(() => Boolean(window.genomeBrowser.actionManager), null, { timeout: 5000 });
    const ready = await inspect();
    if (ready.dialogs && ready.actions === 0) {
      await page.locator('.direct-edit-quick-dialog .btn-primary').click();
      return { before, after, ready, retried: await inspect() };
    }
    return { before, after, ready };
  }
  return { before, after };
}

async function observe(ext, queue = false) {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-report-'));
  const fixture = path.join(profile, 'case.' + ext);
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  let app;
  try {
    await fs.writeFile(fixture, queue ? '>fixture\nACGT\n' : original);
    await fs.writeFile(
      bootstrap,
      [
        "const {app} = require('electron');",
        'app.setPath("userData", ' + JSON.stringify(profile) + ');',
        'app.setPath("temp", ' + JSON.stringify(profile) + ');',
        'app.setAppPath(' + JSON.stringify(root) + ');',
        'require(' + JSON.stringify(path.join(root, 'src/main.js')) + ');',
      ].join('\n')
    );
    const env = {
      ...process.env,
      NODE_ENV: 'test',
      CODEXOMICS_E2E: '1',
      CODEXOMICS_CLI_DIR: path.join(profile, 'cli'),
    };
    delete env.ELECTRON_RUN_AS_NODE;
    app = await electron.launch({ args: [bootstrap, '--disable-gpu', fixture], env });
    const target = p => new URL(p.url()).pathname.endsWith('/renderer/index.html');
    await expect.poll(() => app.windows().some(target), { timeout: 15000 }).toBe(true);
    const page = app.windows().find(target);
    await page.waitForFunction(() => Boolean(window.genomeBrowser?.chatManager?.chatHistoryReady));
    await page.evaluate(() => window.genomeBrowser.chatManager.chatHistoryReady);
    if (queue) {
      await page.waitForFunction(() => Boolean(window.genomeBrowser?.currentSequence?.fixture));
      return await queueObservation(page);
    }
    await page.waitForFunction(
      () =>
        window.genomeBrowser?.currentSequence?.first &&
        window.genomeBrowser?.directEditSession &&
        window.genomeBrowser.viewManager?.activeViewId &&
        !window.genomeBrowser.directEditSession.busy()
    );
    await app.evaluate(({ dialog }, file) => {
      dialog.showMessageBox = async (...args) => {
        const options = args.at(-1);
        return {
          response:
            options.title === 'Confirm Overwriting Original File' && options.detail.split('\n')[0] === file ? 1 : 0,
        };
      };
    }, fixture);
    const state = await page.evaluate(async file => {
      const b = window.genomeBrowser;
      if (b.loadedGenomePath !== file || b.currentChromosome !== 'first') throw Error('Unexpected input');
      const nav = b.navigationManager,
        vm = b.viewManager,
        session = b.directEditSession;
      const opts = {
        searchSequence: true,
        searchProtein: false,
        includeReverseComplement: false,
        minLength: 3,
        saveHistory: false,
      };
      const query = 'ACGTA';
      const search = () => nav.performSearch(query, opts);
      const snapshot = () => ({
        actual: b.currentSequence.first.indexOf(query),
        stored: vm.getCurrentViewSearchResults().map(hit => hit.position),
        displayed: nav.searchResults.map(hit => hit.position),
      });
      const firstView = vm.activeViewId;
      search();
      const before = snapshot();
      vm.createNewView('Review');
      session.setEditMode(true, { interactive: false });
      session.applyOperation({ type: 'insert', position: 1, sequence: 'C' }, { immediateRender: true });
      vm.switchToView(firstView);
      const restored = snapshot();
      const selected = nav.navigateToSearchResult(0)?.result;
      const highlightedText = selected && b.currentSequence.first.slice(selected.position, selected.end);
      search();
      const refreshed = snapshot();
      const format = session.buildSerializedContent().format;
      const saving = session.saveInPlace();
      const button = document.querySelector('.direct-edit-overwrite-dialog .btn-danger');
      if (button) button.click();
      const result = await saving;
      return {
        before,
        restored,
        highlightedText,
        refreshed,
        format,
        overwrite: result.success,
        error: result.error,
        dirty: session.hasAnyUnsavedEdits(),
      };
    }, fixture);
    const content = await fs.readFile(fixture, 'utf8');
    let reopened;
    try {
      const parsed = parseFastaText(content);
      reopened = { titles: Object.values(parsed.fastaRecords).map(r => r.title), sequences: parsed.sequences };
    } catch (error) {
      reopened = { error: error.message };
    }
    return {
      ext,
      loader: getGenomeFileFormat(fixture),
      ...state,
      firstToken: content.split(/\s/)[0],
      backupMatches: (await fs.readFile(fixture + '.bak', 'utf8').catch(() => null)) === original,
      reopened,
    };
  } finally {
    try {
      if (app) {
        const closed = app.waitForEvent('close', { timeout: 10000 });
        await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
        await closed;
      }
    } finally {
      await fs.rm(profile, { recursive: true, force: true });
    }
  }
}

(async () => {
  const results = [];
  for (const ext of ['fa', 'fas']) results.push(await observe(ext));
  const queue = await observe('fa', true);
  console.log(JSON.stringify({ original, results, queue }, null, 2));
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});

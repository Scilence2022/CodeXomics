'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

test('Immediate typing and queue preview are isolated from the source file', async () => {
  const root = path.join(__dirname, '..', '..');
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-edit-'));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  const fixture = path.join(profile, 'test.fa');
  let app;
  const launch = async () => {
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', fixture],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    let view;
    await expect
      .poll(() => {
        view = app.windows().find(page => new URL(page.url()).pathname.endsWith('/renderer/index.html'));
        return Boolean(view);
      })
      .toBe(true);
    await view.waitForFunction(() => Boolean(window.genomeBrowser?.chatManager?.chatHistoryReady));
    await view.evaluate(() => window.genomeBrowser.chatManager.chatHistoryReady);
    return view;
  };

  try {
    await fs.writeFile(
      bootstrap,
      `const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setAppPath(${JSON.stringify(root)});
require(${JSON.stringify(path.join(root, 'src/main.js'))});
`
    );
    await fs.writeFile(fixture, '>fixture\nACGT\n');
    const view = await launch();
    await view.waitForFunction(() =>
      Boolean(
        window.genomeBrowser?.currentChromosome &&
        window.genomeBrowser?.currentSequence?.[window.genomeBrowser.currentChromosome]
      )
    );
    const controls = view.locator('#sequenceEditToolbarControls');
    const bar = view.locator('#sequenceModeBar');
    await expect(controls).toBeVisible();
    await expect(bar).toBeHidden();
    const command = name => view.locator('[data-edit-command="' + name + '"]');
    const bases = () =>
      view.evaluate(() => {
        const b = window.genomeBrowser;
        return b.currentSequence[b.currentChromosome];
      });
    await command('immediate').click();
    await expect(controls).toHaveAttribute('data-mode', 'immediate');
    await expect(bar).toBeVisible();
    await expect(bar).toHaveAttribute('data-mode', 'immediate');
    const type = async key => {
      await view.evaluate(() => window.genomeBrowser.sequenceUtils.setCursorPosition(0));
      await view.locator('#sequenceContent').press(key);
    };
    await type('A');
    expect(await bases()).toBe('AACGT');
    await command('undo').click();
    expect(await bases()).toBe('ACGT');
    await command('queue').click();
    await type('T');
    await view.locator('.direct-edit-quick-dialog .btn-primary').click();
    await expect(view.locator('.direct-edit-quick-dialog')).toHaveCount(0);
    expect(await view.evaluate(() => window.genomeBrowser.actionManager.actions.length)).toBe(1);
    expect(await bases()).toBe('ACGT');
    await command('list').click();
    await view.locator('#previewQueueBtn').click();
    await expect(view.locator('.edit-queue-preview')).toContainText('TACGT');
    expect(await bases()).toBe('ACGT');
    await view.locator('.edit-queue-preview button').click();
    await view.locator('#actionListModal .modal-footer .modal-close').click();
    await command('undo').click();
    await command('immediate').click();
    await type('C');
    await command('convert').click();
    await expect(view.locator('#actionListModal')).toBeVisible();
    await view.locator('#previewQueueBtn').click();
    await expect(view.locator('.edit-queue-preview')).toContainText('CACGT');
    expect(await bases()).toBe('ACGT');
    await view.locator('.edit-queue-preview button').click();
    await view.locator('#actionListModal .modal-footer .modal-close').click();
    const opened = await view.evaluate(async () => {
      const b = window.genomeBrowser;
      const service = new window.CloningService(b, b.chatManager);
      const record = service.store.save({ name: 'review', sequence: 'ACGT', topology: 'linear', features: [] });
      const result = await service.openConstructInTab({
        constructId: record.constructId,
        openSourceFiles: false,
        newTab: true,
        openPlasmidView: false,
      });
      return { success: result.success, id: record.constructId, sourceRecords: Object.keys(b.currentSequence) };
    });
    expect(opened.success).toBe(true);
    expect(opened.sourceRecords).toEqual(['fixture']);
    const product = app
      .windows()
      .find(page => page !== view && new URL(page.url()).pathname.endsWith('/renderer/index.html'));
    await expect(product.locator('#sequenceModeBar')).toContainText(opened.id);
    expect(await product.evaluate(() => window.genomeBrowser.actionManager?.actions?.length ?? 0)).toBe(0);
    const destination = path.join(profile, 'product.gbk');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, destination);
    const saved = await product.evaluate(async () => {
      const b = window.genomeBrowser;
      const result = await b.directEditSession.saveCopy({ format: 'genbank' });
      return { result, path: b.loadedGenomePath };
    });
    expect(saved.result.success).toBe(true);
    expect(saved.path).toBe(destination);
    expect(await fs.readFile(destination, 'utf8')).toContain('COMMENT     CodeXomics product ' + opened.id);
    expect(await view.evaluate(() => window.genomeBrowser.actionManager.actions.length)).toBe(1);
    expect(await fs.readFile(fixture, 'utf8')).toBe('>fixture\nACGT\n');
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('edits invalidate every view and .fas overwrites preserve all headers and record order', async () => {
  const root = path.resolve(__dirname, '../..');
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-roundtrip-'));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  const file = path.join(profile, 'sample.fas');
  const input = '>first 样本 一\nTTTACGTAGG\n>second demo\nCCGG\n';
  let app;
  try {
    await fs.writeFile(file, input);
    await fs.writeFile(
      bootstrap,
      `const {app}=require('electron');
      app.setPath('userData', ${JSON.stringify(profile)});
      app.setPath('temp', ${JSON.stringify(profile)});
      app.setAppPath(${JSON.stringify(root)});
      require(${JSON.stringify(path.join(root, 'src/main.js'))});`
    );
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', file],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1', CODEXOMICS_CLI_DIR: path.join(profile, 'cli') },
    });
    let view;
    await expect
      .poll(() => Boolean((view = app.windows().find(p => p.url().includes('/renderer/index.html')))))
      .toBe(true);
    await view.waitForFunction(
      () =>
        window.genomeBrowser?.viewManager?.activeViewId &&
        window.genomeBrowser?.currentSequence?.first &&
        !window.genomeBrowser.directEditSession.busy()
    );
    await app.evaluate(({ dialog }, file) => {
      dialog.showMessageBox = async (...args) => ({ response: args.at(-1).detail?.split('\n')[0] === file ? 1 : 0 });
    }, file);
    const observed = await view.evaluate(async () => {
      const b = window.genomeBrowser;
      const vm = b.viewManager;
      const nav = b.navigationManager;
      const s = b.directEditSession;
      const initial = vm.activeViewId;
      const search = () =>
        nav.performSearch('ACGTA', {
          searchSequence: true,
          searchProtein: false,
          minLength: 3,
          saveHistory: false,
          includeReverseComplement: false,
        }).results[0]?.position;
      const before = search();
      vm.createNewView('second');
      s.setEditMode(true, { interactive: false });
      const edit = op => s.applyOperation(op, { immediateRender: true });
      edit({ type: 'insert', position: 1, sequence: 'C' });
      vm.switchToView(initial);
      const empty = () =>
        !vm.getCurrentViewSearchResults().length && !nav.searchResults.length && !nav.navigateToSearchResult(0);
      const invalidated = [empty()];
      const query = vm.getCurrentViewState().searchQuery;
      const after = search();
      edit({ type: 'replace', start: 5, end: 5, sequence: 'G' });
      invalidated.push(empty());
      s.undo();
      search();
      s.redo();
      invalidated.push(empty());
      s.undo();
      const saving = s.saveInPlace();
      document.querySelector('.direct-edit-overwrite-dialog .btn-danger')?.click();
      return { before, after, query, invalidated, saved: (await saving).success };
    });
    expect(observed).toEqual({ before: 3, after: 4, query: 'ACGTA', invalidated: [true, true, true], saved: true });
    expect(await fs.readFile(file, 'utf8')).toBe(input.replace('TTT', 'CTTT'));
    expect(await fs.readFile(file + '.bak', 'utf8')).toBe(input);
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('GenBank overwrite preserves unrelated records and qualifiers on disk', async () => {
  const { record } = require('../../reports/improvement-2026-12-31/fixture.cjs');
  const root = path.resolve(__dirname, '../..');
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-genbank-')));
  const bootstrap = path.join(profile, 'start.cjs');
  const file = path.join(profile, 'sample.gbk');
  const untouched = record('UNTOUCHED', "5'UTR");
  const input = record('EDITED', 'D-loop') + untouched;
  let app;
  try {
    await fs.writeFile(file, input);
    await fs.writeFile(
      bootstrap,
      `const {app}=require('electron');
      app.setPath('userData', ${JSON.stringify(profile)});
      app.setPath('temp', ${JSON.stringify(profile)});
      app.setAppPath(${JSON.stringify(root)});
      require(${JSON.stringify(path.join(root, 'src/main.js'))});`
    );
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', file],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1', CODEXOMICS_CLI_DIR: path.join(profile, 'cli') },
    });
    let view;
    await expect
      .poll(() => Boolean((view = app.windows().find(p => p.url().includes('/renderer/index.html')))))
      .toBe(true);
    await view.waitForFunction(
      () =>
        window.genomeBrowser?.viewManager?.activeViewId &&
        window.genomeBrowser?.currentSequence?.UNTOUCHED &&
        !window.genomeBrowser.directEditSession.busy()
    );
    await app.evaluate(({ dialog }, file) => {
      dialog.showMessageBox = async (...args) => ({ response: args.at(-1).detail?.split('\n')[0] === file ? 1 : 0 });
    }, file);

    const saved = await view.evaluate(async () => {
      const b = window.genomeBrowser;
      const editor = b.directEditSession;
      editor.setEditMode(true, { interactive: false });
      editor.applyOperation({ type: 'insert', position: 21, sequence: 'C' }, { immediateRender: true });
      const pending = editor.saveInPlace();
      document.querySelector('.direct-edit-overwrite-dialog .btn-danger')?.click();
      return pending;
    });
    expect(saved).toMatchObject({ success: true, verified: true });
    expect(await fs.readFile(file + '.bak', 'utf8')).toBe(input);
    const text = await fs.readFile(file, 'utf8');
    expect(text.endsWith(untouched)).toBe(true);
    const parsed = require('../../src/main/headless-genome-parser').parseGenBankText(text);
    expect(parsed.sequences.EDITED).toHaveLength(25);
    expect(parsed.annotations.EDITED[2]).toMatchObject({ type: 'D-loop', qualifiers: { note: 'middle' } });
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

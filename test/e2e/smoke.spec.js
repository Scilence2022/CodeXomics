'use strict';

const fs = require('node:fs/promises');
const http = require('node:http');
const { once } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const { test, expect, _electron: electron } = require('@playwright/test');

const APP_ROOT = path.join(__dirname, '..', '..');

async function verifyAnalysisWindowControls(app, genomeView) {
  const action = (tool, state, gelWindowId) =>
    genomeView.evaluate(
      ([name, parameters]) => window.genomeBrowser.chatManager.executeToolByName(name, parameters),
      [tool, { action: state, ...(gelWindowId ? { gelWindowId } : {}) }]
    );
  async function panel(selector) {
    let page;
    await expect.poll(async () => {
      for (const candidate of app.windows()) {
        if (candidate.url() !== 'about:blank') continue;
        if (await candidate.locator(selector).count().catch(() => 0)) {
          page = candidate;
          return true;
        }
      }
      return false;
    }).toBe(true);
    return page.locator(selector);
  }
  await app.evaluate(({ BrowserWindow, Menu }) => {
    const tools = Menu.getApplicationMenu().items.find(item => item.label === 'Tools').submenu;
    const item = tools.items.find(entry => entry.label === 'Gel Electrophoresis');
    item.click(item, BrowserWindow.getFocusedWindow(), {});
  });
  const gel = await panel('#gelElectrophoresisModal');
  await expect(gel.locator('#gelResultsEmpty')).toBeVisible();
  expect(await action('toggle_gel_electrophoresis', 'close')).toMatchObject({ new_state: 'closed' });
  await expect.poll(() => gel.page().isClosed()).toBe(true);

  const simulate = parameters =>
    genomeView.evaluate(
      args => window.genomeBrowser.chatManager.executeToolByName('simulate_gel_electrophoresis', args),
      parameters
    );
  const first = await simulate({ fragments: [500, 800, 1100], laneLabel: 'First gel' });
  const second = await simulate({ fragments: [500, 800, 1100], laneLabel: 'Second gel' });
  const firstGel = await panel(`[data-gel-window-id="${first.gelWindowId}"]`);
  let secondGel = await panel(`[data-gel-window-id="${second.gelWindowId}"]`);
  await expect(firstGel.getByText('First gel', { exact: true })).toBeVisible();
  await expect(secondGel.getByText('Second gel', { exact: true })).toBeVisible();
  expect(firstGel.page()).not.toBe(secondGel.page());

  await expect(simulate({ gelWindowId: first.gelWindowId, gelPercentage: 2 })).resolves.toMatchObject({
    gelWindowId: first.gelWindowId,
    totalFragments: 3,
  });
  await expect(firstGel.getByText('2%', { exact: true })).toBeVisible();
  await expect(secondGel.getByText('1%', { exact: true })).toBeVisible();
  await action('toggle_gel_electrophoresis', 'close', first.gelWindowId);
  await expect.poll(() => firstGel.page().isClosed()).toBe(true);
  await expect(secondGel).toBeVisible();

  const followUp = await genomeView.evaluate(async ({ gelWindowId }) => {
    const manager = window.genomeBrowser.chatManager;
    const query = '把第一张凝胶的浓度改成 2.5%';
    const previous = manager.currentMessage;
    manager.currentMessage = query;
    try {
      const history = await manager.buildConversationHistory(query);
      const args = { gelWindowId, gelPercentage: 2.5 };
      return {
        context: history.at(-1).content,
        tools: manager.currentNativeTools.map(tool => tool.function.name),
        validation: manager.dynamicTools.validateToolCall('simulate_gel_electrophoresis', args),
      };
    } finally {
      manager.currentMessage = previous;
    }
  }, first);
  expect(followUp.context).toContain(`"gelWindowId":"${first.gelWindowId}","windowNumber":1,"state":"closed"`);
  expect(followUp.context).toContain(second.gelWindowId);
  expect(followUp.tools).toContain('simulate_gel_electrophoresis');
  expect(followUp.validation.valid).toBe(true);

  await action('toggle_gel_electrophoresis', 'close');
  await expect.poll(() => secondGel.page().isClosed()).toBe(true);
  expect(await action('toggle_gel_electrophoresis', 'open')).toMatchObject({ new_state: 'open' });
  secondGel = await panel(`[data-gel-window-id="${second.gelWindowId}"]`);
  await expect(secondGel.getByText('Second gel', { exact: true })).toBeVisible();
  await action('toggle_gel_electrophoresis', 'close');

  for (const [tool, dialog] of [
    ['toggle_dna_marker_browser', '#dnaMarkerBrowserModal'],
    ['toggle_restriction_enzyme_browser', '#enzymeBrowserModal'],
  ]) {
    expect(await action(tool, 'open')).toMatchObject({ new_state: 'open' });
    const browser = await panel(dialog);
    await expect(browser).toBeVisible();
    await expect(browser.page().locator(`${dialog}.floating-tool-window:not(:modal)`)).toBeVisible();
    if (tool === 'toggle_restriction_enzyme_browser') {
      const search = browser.getByRole('searchbox');
      const set = browser.getByRole('combobox', { name: 'Enzyme set' });
      const rows = browser.getByRole('radio');
      await expect(browser.locator('[data-field="count"]')).toHaveText(/7\d\d of 7\d\d enzymes/);

      await search.fill('EcoRI GAATTC');
      await expect(rows).toHaveCount(2);
      await set.selectOption('nonredundant');
      await expect(rows).toHaveCount(1);

      await set.selectOption('nicking');
      await search.fill('Nt.BspQI');
      await expect(rows).toHaveCount(1);
      await expect(browser.locator('[data-field="bottomCut"]')).toHaveText('No cut');
      await expect(browser.locator('.enzyme-browser-cut')).toHaveCount(1);

      await set.selectOption('outside');
      await browser.getByRole('combobox', { name: 'Supplier' }).selectOption('B');
      await search.fill('FokI');
      await expect(rows).toHaveCount(1);
      await expect(browser.locator('[data-field="topCut"]')).toHaveText('14 nt');
      await expect(browser.locator('[data-field="source"]')).toContainText('REBASE ID');
    }
    expect(await action(tool, 'close')).toMatchObject({ new_state: 'closed' });
    await expect.poll(() => browser.page().isClosed()).toBe(true);
  }

  const plotterCount = () => app.windows().filter(page => new URL(page.url()).pathname.endsWith('/circos-plotter.html')).length;
  const plotSettings = (name, input = {}) =>
    genomeView.evaluate(
      ([tool, params]) => window.genomeBrowser.chatManager.executeToolByName(tool, params),
      [name, input]
    );
  await expect(plotSettings('get_circular_genome_settings')).resolves.toMatchObject({ success: true, state: 'closed' });
  expect(plotterCount()).toBe(0);
  const patch = {
    theme: 'ocean',
    radius: 310,
    startAngle: 45,
    innerRadiusRatio: 0.65,
    chromosomeWidth: 18,
    chromosomeGap: 3.5,
    showLabels: false,
    showTicks: true,
    labelDistance: 30,
    chromosomeOrder: 'name',
    renderingMode: 'svg',
    showGenes: true,
    geneHeight: 12,
    cdsDensityTracks: 4,
    showLinks: false,
    linkOpacity: 0.4,
    showGCContent: true,
    showGCSkew: true,
    gcTrackStyle: 'area',
    gcWindowSize: 2000,
    wigTrackHeight: 35,
    showWigData: false,
    trackColors: { gc_content: '#123456', gc_skew: '#aabbcc', wig: '#345678' },
    backgroundColor: '#fafafa',
    strokeColor: '#567890',
    strokeWidth: 1.5,
    showLegend: true,
    legendPosition: 'bottom-left',
    legendOpacity: 0.75,
    exportResolution: 3,
    zoom: 1.5,
    chromosomeColors: [{ chromosome: 'SMOKE', color: '#abcd12' }],
  };
  const gene = { track: 'tRNA', color: '#fedcba', enabled: false };
  const changed = await plotSettings('set_circular_genome_settings', { ...patch, geneTracks: [gene] });
  expect(changed).toMatchObject({ success: true, source: 'genome', computedWindowSize: 2000, settings: patch });
  expect(changed.settings.geneTracks).toContainEqual(gene);
  const plot = app.windows().find(page => new URL(page.url()).pathname.endsWith('/circos-plotter.html'));
  await expect(plot.locator('svg.circos-view')).toBeVisible();
  const host = app.windows().find(page => page.url().endsWith('/workspace-host.html'));
  const plotTab = host.locator('.workspace-tab:has(.fa-circle-notch)');
  await expect(plotTab).toHaveClass(/active/);
  await plotTab.evaluate(tab => window.electronAPI.documentTabAction('detach', Number(tab.dataset.documentId)));
  await expect.poll(() => app.windows().filter(page => page.url().endsWith('/workspace-host.html')).length).toBe(2);
  const detached = app.windows().find(page => page !== host && page.url().endsWith('/workspace-host.html'));
  await detached.locator('[data-document-id]').evaluate(tab => {
    // Returning the only tab destroys this renderer before the IPC promise resolves.
    setTimeout(() => window.electronAPI.documentTabAction('return', Number(tab.dataset.documentId)), 0);
  });
  await expect(plotTab).toHaveClass(/active/);
  await expect.poll(() => detached.isClosed()).toBe(true);
  await expect(plot.locator('#radiusSlider')).toHaveValue('310');
  await expect(plot.locator('#track-tRNA')).not.toBeChecked();
  await expect(plot.locator('#trackColorPicker-tRNA')).toHaveValue(gene.color);
  await expect(plot.locator('#zoomValue')).toHaveText('150%');
  await expect(plot.locator('#exportResolutionSelect')).toHaveValue('3');
  await expect(plot.locator('#gcTrackStyleSelect')).toHaveValue('area');

  const center = await plot.evaluate(() => {
    const plotter = window.circosPlotter;
    const rect = plotter.view.getBoundingClientRect();
    const [x, y] = plotter.sceneTransform(plotter.zoomTransform).apply([0, 0]);
    return { x: rect.left + (x * rect.width) / plotter.width, y: rect.top + (y * rect.height) / plotter.height };
  });
  await plot.mouse.move(center.x + 80, center.y);
  await plot.keyboard.down('Shift');
  await plot.mouse.down();
  await plot.mouse.move(center.x, center.y + 80, { steps: 8 });
  await plot.mouse.up();
  await plot.keyboard.up('Shift');
  await expect.poll(() => plot.evaluate(() => window.circosPlotter.rotationDeg)).toBeCloseTo(90, 0);
  expect(await plot.evaluate(() => window.circosPlotter.zoomTransform.k)).toBe(1.5);
  await expect(plot.locator('#startAngleSlider')).toHaveValue('45');

  await plot.locator('#tracksTab').click();
  await plot.locator('#gcTrackStyleSelect').selectOption('bars');
  await expect(plotSettings('get_circular_genome_settings')).resolves.toMatchObject({
    settings: { gcTrackStyle: 'bars' },
  });
  await plot.locator('#gcTrackStyleSelect').selectOption('area');
  await plot.locator('#layoutTab').click();
  await plot.locator('#showTicksCheck').click();
  await expect(plotSettings('get_circular_genome_settings')).resolves.toMatchObject({
    settings: { ...patch, showTicks: false },
  });
  await expect(plotSettings('set_circular_genome_settings', { theme: 'sunset', radius: 317 })).resolves.toMatchObject({
    success: false,
    error: expect.stringContaining('radius'),
  });
  await expect(plotSettings('get_circular_genome_settings')).resolves.toMatchObject({
    settings: { theme: 'ocean', radius: 310 },
  });
  await expect(plotSettings('set_circular_genome_settings', { reset: true, showLegend: false })).resolves.toMatchObject(
    {
      settings: {
        theme: 'scientific',
        radius: 250,
        zoom: 1,
        showLegend: false,
        renderingMode: 'canvas',
        gcTrackStyle: 'area',
      },
    }
  );
  expect(await plot.evaluate(() => window.circosPlotter.rotationDeg)).toBe(0);
  await expect(plot.locator('canvas.circos-view')).toBeVisible();
  expect(await action('toggle_circular_genome_plotter', 'open')).toMatchObject({ new_state: 'open' });
  expect(await action('toggle_circular_genome_plotter', 'open')).toMatchObject({ new_state: 'open' });
  await expect.poll(plotterCount).toBe(1);
  expect(await action('toggle_circular_genome_plotter', 'close')).toMatchObject({ new_state: 'closed' });
  await expect.poll(plotterCount).toBe(0);
}

async function verifyDownloadPublication(genomeView, fixtureDirectory) {
  const filename = 'download.gbk';
  const destination = path.join(fixtureDirectory, filename);
  const requests = [];
  const cancelledConnections = [];
  const server = http.createServer((request, response) => {
    requests.push(request.url);
    switch (request.url) {
      case '/redirect':
        response.writeHead(302, { location: '/success' }).end();
        break;
      case '/missing':
        response.writeHead(404).end('missing');
        break;
      case '/interrupted':
        response.writeHead(200, { 'content-length': 100 }).write('partial');
        setImmediate(() => response.destroy());
        break;
      case '/deadline':
      case '/cancel':
        response.on('close', () => cancelledConnections.push(request.url));
        response.writeHead(200, { 'content-length': 100 }).write('partial');
        break;
      default:
        response.end('new download');
    }
  });
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const options = { filename, destinationPath: fixtureDirectory };
    const download = (endpoint, commitNotAfter) =>
      genomeView.evaluate(args => window.electronAPI.downloadInternetFile(args), {
        ...options,
        url: baseUrl + endpoint,
        commitNotAfter,
      });
    const expectPreservedDestination = async (content = 'previous download') => {
      expect(await fs.readFile(destination, 'utf8')).toBe(content);
      expect((await fs.readdir(fixtureDirectory)).filter(name => /^\.codexomics-.*\.tmp$/.test(name))).toEqual([]);
    };
    await fs.writeFile(destination, 'previous download', { mode: 0o640 });
    expect(await download('/missing')).toMatchObject({ success: false, error: expect.stringMatching(/404/) });
    expect(await download('/redirect')).toMatchObject({ success: false, redirectUrl: '/success' });
    expect(await download('/interrupted')).toMatchObject({ success: false });
    await expectPreservedDestination();
    expect(await download('/expired', Date.now() - 1)).toMatchObject({
      success: false,
      error: expect.stringMatching(/deadline/),
    });
    expect(requests).toEqual(['/missing', '/redirect', '/interrupted', '/interrupted']);

    expect(await download('/deadline', Date.now() + 1000)).toMatchObject({
      success: false,
      error: expect.stringMatching(/deadline/),
    });
    await expectPreservedDestination();

    const cancelled = await genomeView.evaluate(
      async ({ parameters, destination }) => {
        const mcp = window.genomeBrowser.internalMCPServer;
        const requestId = crypto.randomUUID();
        let concurrentWrite;
        const onProgress = async (_event, progress) => {
          if (progress.url !== parameters.url) return;
          window.ipcRenderer.removeListener('download-progress', onProgress);
          concurrentWrite = await window.electronAPI.writeFile(destination, 'concurrent export');
          mcp.cancelRequest(requestId);
        };
        window.ipcRenderer.on('download-progress', onProgress);
        try {
          await mcp.executeRequest({
            requestId,
            method: 'downloadInternetFile',
            parameters,
            executionContext: { requestDeadline: Date.now() + 5000 },
          });
          return null;
        } catch (error) {
          return { error: error.name, concurrentWrite };
        } finally {
          window.ipcRenderer.removeListener('download-progress', onProgress);
        }
      },
      { parameters: { ...options, url: baseUrl + '/cancel' }, destination }
    );
    expect(cancelled).toMatchObject({ error: 'AbortError', concurrentWrite: { success: true } });
    await expect.poll(() => cancelledConnections).toEqual(['/deadline', '/cancel']);
    await expectPreservedDestination('concurrent export');

    expect(await download('/success')).toMatchObject({ success: true, filePath: destination, fileSize: 12 });
    expect(await fs.readFile(destination, 'utf8')).toBe('new download');
    if (process.platform !== 'win32') expect((await fs.stat(destination)).mode & 0o777).toBe(0o640);
  } finally {
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }
}

async function verifyBenchmarkStyleIsolation(genomeView) {
  await genomeView.evaluate(() => document.fonts.ready.then(() => undefined));
  const toolbar = genomeView.locator('.header-right .btn');
  // Finish any layout transitions before comparing styles.
  await toolbar.evaluateAll(buttons => {
    for (const button of buttons) {
      for (const animation of button.getAnimations()) animation.finish();
    }
  });
  const buttonStyles = () =>
    toolbar.evaluateAll(buttons =>
      buttons.map(button => {
        const { padding, fontWeight } = getComputedStyle(button);
        const { width, height } = button.getBoundingClientRect();
        return { padding, fontWeight, width: width.toFixed(3), height: height.toFixed(3) };
      })
    );
  const before = await buttonStyles();

  const toggle = genomeView.locator('#benchmarkBtn');
  const benchmark = genomeView.locator('#benchmarkInterface');
  const startButton = benchmark.locator('#startBenchmark');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(benchmark).toBeVisible();
  // The compact Benchmark controls are styled without changing the surrounding toolbar.
  await expect(startButton).toHaveCSS('padding', '7px 13px');
  expect(await buttonStyles()).toEqual(before);

  // The toolbar now hides the panel instead of minimizing it to a collapsed header.
  const originalPanel = await benchmark.elementHandle();
  try {
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(benchmark).toBeHidden();
    await expect(benchmark).toHaveCount(1);
    expect(await buttonStyles()).toEqual(before);

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(benchmark).toBeVisible();
    expect(await benchmark.evaluate((panel, original) => panel === original, originalPanel)).toBe(true);
    expect(await buttonStyles()).toEqual(before);
  } finally {
    await originalPanel.dispose();
  }

  await benchmark.locator('.hide-benchmark-btn').click();
  await expect(benchmark).toBeHidden();
  await expect(benchmark).toHaveCount(1);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(await buttonStyles()).toEqual(before);
}

test('genome view opens compressed GenBank at launch and isolates companion data after replacement', async () => {
  const fixtureDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-smoke-'));
  const outsideDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-outside-'));
  let app;
  try {
    const fixture = path.join(fixtureDirectory, 'smoke.gbk.gz');
    const original =
      'LOCUS       SMOKE                     12 bp    DNA     linear   UNK 01-JAN-2000\n' +
      'FEATURES             Location/Qualifiers\n' +
      '     gene            2..8\n' +
      '                     /gene="fixture_gene"\n' +
      '     CDS             join(2..4,AB123.1:500..510)\n' +
      '                     /note="remove this note"\n' +
      '                     /db_xref="first:1"\n' +
      '                     /db_xref="second:2"\n' +
      '                     /old_qualifier="remove this value"\n' +
      'ORIGIN\n' +
      '        1 acgtacgtacgt\n' +
      '//\n';
    await fs.writeFile(fixture, gzipSync(original));
    const legacyDirectory = path.join(fixtureDirectory, '.codexomics');
    await fs.mkdir(legacyDirectory);
    const legacyPath = path.join(legacyDirectory, 'smoke.gbk.gz.CodeXomics');
    const legacyData = JSON.stringify({
      _originalPath: await fs.realpath(fixture),
      geneNotes: { fixture: { content: 'old notes' } },
    });
    await fs.writeFile(legacyPath, legacyData);
    const bootstrap = path.join(fixtureDirectory, 'electron-bootstrap.cjs');
    await fs.writeFile(
      bootstrap,
      `const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(fixtureDirectory)});
app.setPath('temp', ${JSON.stringify(fixtureDirectory)});
app.setAppPath(${JSON.stringify(APP_ROOT)});
globalThis.openedPathwayEntries = [];
require('electron').shell.openExternal = async url => {
  globalThis.openedPathwayEntries.push(url);
};
const fetchRequest = globalThis.fetch;
const pathwayFixtures = new Map([
  [
    'https://current.geneontology.org/ontology/external2go/metacyc2go',
    'MetaCyc:DAPLYSINESYN-PWY > GO:L-lysine biosynthetic process ; GO:0009085\\n',
  ],
  [
    'https://www.ebi.ac.uk/QuickGO/services/ontology/go/terms/GO:0009085',
    JSON.stringify({
      results: [{ id: 'GO:0009085', name: 'L-lysine biosynthetic process', aspect: 'biological_process' }],
    }),
  ],
  ['https://rest.kegg.jp/link/pathway/ec:2.7.2.4', 'ec:2.7.2.4\\tpath:map00300\\n'],
  ['https://rest.kegg.jp/get/map00300', 'ENTRY       map00300\\nNAME        Lysine biosynthesis\\n///\\n'],
]);
globalThis.fetch = (input, options) => pathwayFixtures.has(String(input))
  ? Promise.resolve(new Response(pathwayFixtures.get(String(input))))
  : fetchRequest(input, options);
require(${JSON.stringify(path.join(APP_ROOT, 'src/main.js'))});
`
    );
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', fixture],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });

    let genomeView;
    await expect
      .poll(() => {
        genomeView = app.windows().find(page => new URL(page.url()).pathname.endsWith('/renderer/index.html'));
        return Boolean(genomeView);
      })
      .toBe(true);
    await expect(genomeView.locator('#genomeViewer')).toHaveCount(1);
    await expect
      .poll(() =>
        genomeView.evaluate(() => {
          const genome = window.genomeBrowser;
          const mixed = genome?.currentAnnotations?.SMOKE?.find(item => item.type === 'CDS');
          return {
            chromosome: genome?.currentChromosome,
            sequence: genome?.currentSequence?.SMOKE,
            feature: genome?.currentAnnotations?.SMOKE?.find(item => item.type === 'gene')?.qualifiers?.gene,
            rendered: Number(genome?.genomeViewRenderSeq) > 0,
            localSegments: mixed
              ? genome.trackRenderer?.projectLocalGenBankFeature(mixed).map(({ start, end }) => [start, end])
              : undefined,
          };
        })
      )
      .toEqual({
        chromosome: 'SMOKE',
        sequence: 'ACGTACGTACGT',
        feature: 'fixture_gene',
        rendered: true,
        localSegments: [[2, 4]],
      });

    const previousRender = await genomeView.evaluate(() => {
      const genome = window.genomeBrowser;
      const gene = genome.currentAnnotations.SMOKE.find(feature => feature.type === 'CDS');
      genome.trackRenderer.showGeneDetails(gene);
      return genome.genomeViewRenderSeq;
    });
    await genomeView.locator('#geneDetailsEditBtn').click();
    const geneDetailsContent = genomeView.locator('#geneDetailsContent');
    await expect(genomeView.locator('#geneDetailsSaveBtn')).toBeDisabled();
    await geneDetailsContent.locator('[data-field="gene"]').fill('edited_fixture');
    await geneDetailsContent.locator('[data-field="note"]').clear();
    await geneDetailsContent
      .locator('.gene-inline-qualifier-row:has(input[value="old_qualifier"]) [data-action="remove-qualifier"]')
      .click();
    await expect(genomeView.locator('#geneDetailsSaveBtn')).toBeEnabled();
    await genomeView.locator('#geneDetailsSaveBtn').click();
    await expect(genomeView.locator('#geneDetailsContent .gene-name')).toHaveText('edited_fixture');
    await expect
      .poll(() => genomeView.evaluate(() => window.genomeBrowser.genomeViewRenderSeq))
      .toBeGreaterThan(previousRender);
    await expect(genomeView.locator('#statusText')).toContainText('Updated annotation for edited_fixture');
    await genomeView.locator('#geneDetailsEditBtn').click();
    await expect(geneDetailsContent.locator('[data-field="gene"]')).toHaveValue('edited_fixture');
    await expect(geneDetailsContent.locator('[data-field="note"]')).toHaveValue('');
    await expect(
      geneDetailsContent.locator('.gene-inline-qualifier-row:has(input[value="old_qualifier"])')
    ).toHaveCount(0);
    await genomeView.locator('#geneDetailsEditBtn').click();

    const editedGenBank = await genomeView.evaluate(
      () => window.genomeBrowser.exportManager.buildGenBankExport().content
    );
    expect(editedGenBank).toContain('join(2..4,AB123.1:500..510)');
    expect(editedGenBank).toContain('/gene="edited_fixture"');
    expect(editedGenBank).toContain('/db_xref="first:1"');
    expect(editedGenBank).toContain('/db_xref="second:2"');
    expect(editedGenBank).not.toContain('/old_qualifier=');
    expect(editedGenBank).not.toContain('/note="remove this note"');

    await genomeView.locator('#bookmarksBtn').click();
    const bookmarks = genomeView.locator('#bookmarksSection');
    const currentView = bookmarks.getByRole('button', { name: 'Current View' });
    const bookmarkDialog = genomeView.getByRole('dialog', { name: 'Bookmark Current View' });
    await currentView.click();
    await expect(bookmarkDialog.getByLabel('Bookmark name')).toHaveValue('SMOKE:1-12');
    await bookmarkDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(bookmarkDialog).toHaveCount(0);
    await expect(bookmarks.getByText('No region bookmarks saved')).toBeVisible();
    await currentView.click();
    await bookmarkDialog.getByLabel('Bookmark name').fill('Smoke bookmark');
    await bookmarkDialog.getByRole('button', { name: 'Save' }).click();
    await expect(bookmarkDialog).toHaveCount(0);
    await expect(bookmarks.getByText('Smoke bookmark', { exact: true })).toBeVisible();
    await expect(bookmarks.getByText('SMOKE:1-12', { exact: true })).toBeVisible();

    const originalBinding = await genomeView.evaluate(async () => {
      const { loadedGenomePath, loadedGenomeSourceSha256, sidecarManager } = window.genomeBrowser;
      return {
        digest: loadedGenomeSourceSha256,
        notes: await sidecarManager.get(loadedGenomePath, 'geneNotes'),
      };
    });
    expect(originalBinding.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(originalBinding.notes.fixture.content).toBe('old notes');

    const replacement = original.replace('acgtacgtacgt', 'tgcatgcatgca');
    await fs.writeFile(fixture + '.replacement', gzipSync(replacement));
    await fs.rename(fixture + '.replacement', fixture);

    const staleSave = await genomeView.evaluate(async () => {
      const genome = window.genomeBrowser;
      try {
        await genome.sidecarManager.set(genome.loadedGenomePath, 'geneNotes', { stale: { content: 'stale edit' } });
      } catch (error) {
        return error.code;
      }
      return 'saved';
    });
    expect(staleSave).toBe('GENOME_SOURCE_CHANGED');

    const reopen = () =>
      genomeView.evaluate(async () => {
        const genome = window.genomeBrowser;
        const result = await genome.fileManager.loadFile(genome.loadedGenomePath, { reportErrors: false });
        genome.sidecarManager.clearCache(genome.loadedGenomePath);
        return {
          status: result.status,
          digest: genome.loadedGenomeSourceSha256,
          notes: await genome.sidecarManager.get(genome.loadedGenomePath, 'geneNotes'),
        };
      });
    const newBinding = await reopen();
    expect(newBinding.status).toBe('loaded');
    expect(newBinding.digest).not.toBe(originalBinding.digest);
    expect(newBinding.notes).toEqual({});
    await genomeView.evaluate(async () => {
      const genome = window.genomeBrowser;
      await genome.sidecarManager.set(genome.loadedGenomePath, 'geneNotes', { replacement: { content: 'new notes' } });
    });
    await fs.writeFile(fixture, gzipSync(original));
    expect(await reopen()).toEqual({ ...originalBinding, status: 'loaded' });
    expect(await fs.readFile(legacyPath, 'utf8')).toBe(legacyData);
    const expired = await genomeView.evaluate(async destination => {
      const genome = window.genomeBrowser;
      const api = window.electronAPI;
      const source = await api.loadSidecarFile(genome.loadedGenomePath, genome.loadedGenomeSourceSha256);
      const deadline = Date.now() - 1;
      return {
        export: await api.writeFile(destination, 'expired export', deadline),
        annotation: await api.saveSidecarFile(
          genome.loadedGenomePath,
          source.data,
          genome.loadedGenomeSourceSha256,
          deadline
        ),
      };
    }, fixture + '.expired-export');
    expect(expired.export).toMatchObject({ success: false, error: expect.stringMatching(/deadline/) });
    expect(expired.annotation).toMatchObject({ success: false, error: expect.stringMatching(/deadline/) });
    await expect(fs.stat(fixture + '.expired-export')).rejects.toMatchObject({ code: 'ENOENT' });
    const directoryLink = path.join(fixtureDirectory, 'outside-link');
    await fs.symlink(outsideDirectory, directoryLink, process.platform === 'win32' ? 'junction' : 'dir');
    const escapedWrite = await genomeView.evaluate(
      destination => window.electronAPI.writeFile(destination, 'outside'),
      path.join(directoryLink, 'export.gbk')
    );
    expect(escapedWrite).toMatchObject({ success: false, error: expect.stringMatching(/Blocked write file/) });
    await expect(fs.stat(path.join(outsideDirectory, 'export.gbk'))).rejects.toMatchObject({ code: 'ENOENT' });

    const exportPath = path.join(fixtureDirectory, 'stable-export.gbk');
    await fs.writeFile(exportPath, 'previous export', { mode: 0o640 });
    const failed = await genomeView.evaluate(
      destination => window.electronAPI.writeFile(destination, { invalid: true }),
      exportPath
    );
    expect(failed.success).toBe(false);
    expect(await fs.readFile(exportPath, 'utf8')).toBe('previous export');
    expect(
      (await fs.readdir(fixtureDirectory)).filter(name => name.startsWith('.codexomics-') && name.endsWith('.tmp'))
    ).toEqual([]);
    const written = await genomeView.evaluate(
      destination => window.electronAPI.writeFile(destination, 'new export'),
      exportPath
    );
    expect(written).toMatchObject({ success: true, filePath: exportPath, fileSize: 10 });
    expect(await fs.readFile(exportPath, 'utf8')).toBe('new export');
    if (process.platform !== 'win32') expect((await fs.stat(exportPath)).mode & 0o777).toBe(0o640);
    await test.step('Controls analysis windows from the Tools menu and ChatBox', () =>
      verifyAnalysisWindowControls(app, genomeView));
    await test.step('Keeps Benchmark styles inside its window', () => verifyBenchmarkStyleIsolation(genomeView));
    await verifyDownloadPublication(genomeView, fixtureDirectory);

    const pluginSource = path.join(fixtureDirectory, 'plugin-source');
    const pluginDestination = path.join(fixtureDirectory, 'plugins', 'smoke-plugin');
    await fs.mkdir(path.join(pluginSource, 'assets'), { recursive: true });
    await fs.writeFile(path.join(pluginSource, 'assets', 'index.js'), 'module.exports = {};');
    await fs.mkdir(pluginDestination, { recursive: true });
    await fs.symlink(
      outsideDirectory,
      path.join(pluginDestination, 'assets'),
      process.platform === 'win32' ? 'junction' : 'dir'
    );
    const copyPlugin = () =>
      genomeView.evaluate(({ source, destination }) => window.electronAPI.copyPluginDirectory(source, destination), {
        source: pluginSource,
        destination: pluginDestination,
      });
    expect(await copyPlugin()).toMatchObject({ success: false, error: expect.stringMatching(/escapes allowed root/) });
    await expect(fs.stat(path.join(outsideDirectory, 'index.js'))).rejects.toMatchObject({ code: 'ENOENT' });
    await fs.unlink(path.join(pluginDestination, 'assets'));
    expect(await copyPlugin()).toEqual({ success: true });
    expect(await fs.readFile(path.join(pluginDestination, 'assets', 'index.js'), 'utf8')).toBe('module.exports = {};');

    const sam = path.join(fixtureDirectory, 'reads.sam');
    const smallSam = path.join(fixtureDirectory, 'small.sam');
    const samRecord = 'read\t0\tSMOKE\t1\t60\t1M\t*\t0\t0\tA\t*\n';
    await fs.writeFile(sam, samRecord.repeat(400_000));
    await fs.writeFile(smallSam, samRecord);
    const samQueries = await genomeView.evaluate(
      async ({ sam, smallSam }) => {
        const api = window.electronAPI;
        const id = globalThis.crypto.randomUUID();
        const pending = api.getSamReadsForRange(sam, 'SMOKE', 0, 1, {}, id);
        await api.cancelSamRegionQuery(id);
        const cancelled = await pending;
        const next = await api.getSamReadsForRange(smallSam, 'SMOKE', 0, 1, {}, id);

        const ReadsManager = window.genomeBrowser.readsManager.constructor;
        const manager = new ReadsManager({});
        await manager.initializeWithStreamingSAM(sam);
        const controller = new AbortController();
        const oldViewport = manager.getReadsForRegion('SMOKE', 0, 1, {}, controller.signal).then(
          () => null,
          error => error.name
        );
        controller.abort();
        const replacement = await manager.getReadsForRegion('SMOKE', 10, 11);
        return {
          cancelled,
          reads: next.reads.map(read => read.id),
          cancelledViewport: await oldViewport,
          replacement,
          cachedQueries: manager.cache.size,
        };
      },
      { sam, smallSam }
    );
    expect(samQueries).toEqual({
      cancelled: null,
      reads: ['read'],
      cancelledViewport: 'AbortError',
      replacement: [],
      cachedQueries: 1,
    });

    const quotedReadName = `read'"<em>`;
    const qualityMarkup = '<img/id=codexomics-quality-probe>';
    const readFixture = path.join(fixtureDirectory, 'read-details.sam');
    const alignment = [
      quotedReadName,
      0,
      'SMOKE',
      1,
      60,
      `${qualityMarkup.length}M`,
      '*',
      0,
      0,
      'A'.repeat(qualityMarkup.length),
      qualityMarkup,
    ].join('\t');
    await fs.writeFile(readFixture, alignment + '\n');
    const readDetails = await genomeView.evaluate(async filePath => {
      const api = window.electronAPI;
      const query = await api.getSamReadsForRange(filePath, 'SMOKE', 0, 1, {}, globalThis.crypto.randomUUID());
      const read = { ...query.reads[0], tags: { zz: '<em id=codexomics-read-tag-probe>sample</em>' } };
      const genome = window.genomeBrowser;
      const copy = genome.copySpecificReadSequence;
      const select = genome.selectReadById;
      const actions = [];
      try {
        genome.copySpecificReadSequence = (...args) => actions.push(args);
        genome.selectReadById = id => actions.push(['select', id]);
        genome.populateReadDetails(read);
        const details = document.querySelector('#readDetailsContent');
        const quality = details.querySelector('.quality-full-line');
        const section = quality.closest('.read-sequence-section');
        const toggle = section.querySelector('.toggle-read-sequence-btn');
        toggle.click();
        const expanded = quality.closest('.read-sequence-full').style.display === 'block';
        toggle.click();
        const collapsed = quality.closest('.read-sequence-full').style.display === 'none';
        section.querySelector('[data-read-copy="quality"]').click();
        const mutation = { type: 'substitution', position: 2, refSequence: 'A', sequence: 'T' };
        genome.selectMutation(read, mutation);
        document.querySelector('.read-mutation-view-btn').click();
        document.querySelector('#readDetailsSection').style.display = 'block';
        const state = { selectedRead: genome.selectedRead };
        genome.viewManager.saveSidebarPanelStates(state);
        const savedReadAsData = state.sidebarPanels.readDetailsSection.content === null;
        const savedMutationAsData = state.sidebarPanels.variantDetailsSection.readMutation?.read.id === read.id;
        state.sidebarPanels.readDetailsSection.content = '<em id=codexomics-legacy-read-probe>stored HTML</em>';
        details.replaceChildren();
        document.querySelector('#variantDetailsContent').replaceChildren();
        genome.viewManager.restoreSidebarPanelStates(state);
        details.querySelector('[data-read-copy="quality"]').click();
        document.querySelector('.read-mutation-view-btn').click();
        genome.showReadSelectionFeedback(read);
        const notification = document.querySelector('#statusText');
        return {
          readName: details.querySelector('.read-name').textContent,
          quality: details.querySelector('.quality-full-line').textContent,
          tag: [...details.querySelectorAll('.read-attribute-value')].at(-1).textContent,
          parsedMarkup: Boolean(
            details.querySelector(
              '#codexomics-quality-probe, #codexomics-read-tag-probe, #codexomics-legacy-read-probe'
            ) || notification.querySelector('em')
          ),
          notification: notification.textContent,
          savedReadAsData,
          savedMutationAsData,
          expanded,
          collapsed,
          actions,
        };
      } finally {
        genome.copySpecificReadSequence = copy;
        genome.selectReadById = select;
      }
    }, readFixture);
    expect(readDetails).toEqual({
      readName: quotedReadName,
      quality: qualityMarkup,
      tag: '<em id=codexomics-read-tag-probe>sample</em>',
      parsedMarkup: false,
      notification: `Selected read: ${quotedReadName} at 1-${qualityMarkup.length}`,
      savedReadAsData: true,
      savedMutationAsData: true,
      expanded: true,
      collapsed: true,
      actions: [
        ['quality', quotedReadName],
        ['select', quotedReadName],
        ['quality', quotedReadName],
        ['select', quotedReadName],
      ],
    });

    const fasta = path.join(fixtureDirectory, 'refseq.fna.gz');
    const fastaText = '>REFSEQ\r\nACGT';
    await fs.writeFile(fasta, gzipSync(fastaText));
    const fastaImport = await genomeView.evaluate(async filePath => {
      const genome = window.genomeBrowser;
      const chat = genome.chatManager;
      const incompatible = await chat.loadGenomeFile({ filePath, fileType: 'genbank' });
      const loaded = await chat.loadGenomeFile({ filePath, fileType: 'fasta' });
      return {
        incompatible,
        loaded,
        sequence: genome.currentSequence.REFSEQ,
        digest: genome.loadedGenomeSourceSha256,
        type: genome.loadedFiles.find(file => file.path === filePath)?.type,
      };
    }, fasta);
    expect(fastaImport).toMatchObject({
      incompatible: { success: false, error: 'Expected a genbank genome file' },
      loaded: { success: true, filePath: fasta },
      sequence: 'ACGT',
      digest: createHash('sha256').update(fastaText).digest('hex'),
      type: 'FASTA',
    });

    const viewTitle = '<img id=codexomics-view-probe src=missing> annotation & position';
    const renderedView = await genomeView.evaluate(title => {
      const view = window.genomeBrowser.viewManager.createViewElement('view-security-test', title);
      return {
        title: view.querySelector('.view-title').textContent,
        parsedMarkup: Boolean(view.querySelector('#codexomics-view-probe')),
        closeButton: Boolean(view.querySelector('.view-close-button')),
      };
    }, viewTitle);
    expect.soft(renderedView).toEqual({ title: viewTitle, parsedMarkup: false, closeButton: true });

    if (process.platform !== 'win32') {
      const filename = '<img id=codexomics-filename-probe src=missing>.fa';
      const injectedNamePath = path.join(fixtureDirectory, filename);
      await fs.writeFile(injectedNamePath, fastaText);
      const importedName = await genomeView.evaluate(async filePath => {
        const result = await window.genomeBrowser.chatManager.loadGenomeFile({ filePath });
        const details = document.querySelector('#fileInfo');
        return {
          success: result.success,
          text: details.textContent,
          parsedMarkup: Boolean(details.querySelector('#codexomics-filename-probe')),
        };
      }, injectedNamePath);
      expect(importedName).toMatchObject({ success: true, parsedMarkup: false });
      expect(importedName.text).toContain(filename);
    }

    const geneName = "target's <em id=codexomics-gene-probe>gene</em> & note";
    const geneFile = path.join(fixtureDirectory, 'gene-details.gbk');
    await fs.writeFile(geneFile, original.replace('fixture_gene', geneName));
    const geneDetails = await genomeView.evaluate(async filePath => {
      const genome = window.genomeBrowser;
      const imported = await genome.chatManager.loadGenomeFile({ filePath });
      const gene = genome.currentAnnotations.SMOKE.find(feature => feature.type === 'gene');
      const panel = document.querySelector('#geneDetailsSection');
      const details = panel.querySelector('#geneDetailsContent');
      const attachments = genome.geneAttachmentsManager;
      const attachmentId = `attachment'"&id`;
      const geneId = attachments.getGeneIdentifier(gene);
      const originals = {
        getAttachmentsForGene: attachments.getAttachmentsForGene,
        openDeepGeneResearch: genome.openDeepGeneResearch,
        saveGeneNote: genome.saveGeneNote,
        openGeneAttachment: genome.openGeneAttachment,
        copySpecificSequence: genome.copySpecificSequence,
      };
      const actions = [];
      try {
        attachments.getAttachmentsForGene = () => [{ id: attachmentId, filename: '<em>example</em>.txt' }];
        genome.openDeepGeneResearch = name => actions.push(['research', name]);
        genome.saveGeneNote = id => actions.push(['note', id]);
        genome.openGeneAttachment = (id, target) => actions.push(['attachment', id, target]);
        genome.copySpecificSequence = (type, name) => actions.push(['copy', type, name]);
        genome.selectedGene = { gene, operonInfo: { name: '<em>operon</em>', color: '#00ff00' } };
        genome.populateGeneDetails(gene, genome.selectedGene.operonInfo);
        details.querySelector('.gene-tab-btn[data-tab="sequence"]').click();
        panel.style.display = 'block';
        const state = { selectedGene: genome.selectedGene };
        genome.viewManager.saveSidebarPanelStates(state);
        const storedAsData = state.sidebarPanels.geneDetailsSection.content === null;
        state.sidebarPanels.geneDetailsSection.content = '<em id=codexomics-legacy-gene-probe>stored HTML</em>';
        details.replaceChildren();
        genome.viewManager.restoreSidebarPanelStates(state);
        details.querySelector('.gene-deep-research-btn').click();
        details.querySelector('.copy-sequence-btn').click();
        details.querySelector('#geneNoteTextarea').dispatchEvent(new Event('blur'));
        details.querySelector('.gene-attachment-item .open-btn').click();
        return {
          imported: imported.success,
          name: details.querySelector('.gene-name').textContent,
          parsedMarkup: Boolean(details.querySelector('#codexomics-gene-probe, #codexomics-legacy-gene-probe')),
          storedAsData,
          activeTab: details.querySelector('.gene-tab-btn.active').dataset.tab,
          color: details.querySelector('.gene-operon-color').style.backgroundColor,
          attachmentId,
          geneId,
          actions,
        };
      } finally {
        attachments.getAttachmentsForGene = originals.getAttachmentsForGene;
        genome.openDeepGeneResearch = originals.openDeepGeneResearch;
        genome.saveGeneNote = originals.saveGeneNote;
        genome.openGeneAttachment = originals.openGeneAttachment;
        genome.copySpecificSequence = originals.copySpecificSequence;
      }
    }, geneFile);
    expect(geneDetails).toMatchObject({
      imported: true,
      name: geneName,
      parsedMarkup: false,
      storedAsData: true,
      activeTab: 'sequence',
      color: 'rgb(0, 255, 0)',
      actions: [
        ['research', geneName],
        ['copy', 'dna', geneName],
        ['note', geneDetails.geneId],
        ['attachment', geneDetails.attachmentId, geneDetails.geneId],
      ],
    });

    const geneSequences = await genomeView.evaluate(() => {
      const genome = window.genomeBrowser;
      const details = document.querySelector('#geneDetailsContent');
      const originalSequence = genome.currentSequence.SMOKE;
      const writeText = navigator.clipboard.writeText;
      const copied = [];
      const gene = {
        type: 'CDS',
        start: 1,
        end: 104,
        strand: -1,
        location: 'complement(join(1..95,99..104))',
        genbankLocationBounds: [1, 104, -1],
        qualifiers: {
          gene: 'reverse_fixture',
          locus_tag: 'FIX_001',
          product: 'Fixture protein',
          codon_start: ['2'],
          translation: ['MS E*I'],
        },
      };
      const openSequence = () => details.querySelector('[data-tab="sequence"]').click();
      const readSequence = type => details.querySelector(`#gene-sequence-${type}`).textContent.replace(/\s/g, '');
      try {
        navigator.clipboard.writeText = async text => copied.push(text);
        genome.currentSequence.SMOKE = `${'T'.repeat(95)}CCGTTACAT`;
        genome.populateGeneDetails(gene);
        const general = [...details.querySelectorAll('#tab-general .gene-attribute-label')].map(
          element => element.textContent
        );
        const sequenceWasLazy = !details.querySelector('.gene-sequence-card');
        openSequence();
        const preview = readSequence('cds');
        details.querySelector('#tab-sequence [aria-expanded="false"]').click();
        const expanded = readSequence('cds');
        const annotated = readSequence('translation');
        const source = details.querySelector('#gene-sequence-translation').parentElement.textContent;
        details.querySelector('[aria-label="Copy Coding DNA as FASTA"]').click();
        details.querySelector('[aria-label="Copy Protein Translation as FASTA"]').click();
        details.querySelector('#tab-sequence [aria-expanded="true"]').click();
        const collapsed = readSequence('cds');

        genome.currentSequence.SMOKE = 'AGTGAAATGA';
        genome.populateGeneDetails({
          type: 'CDS',
          start: 1,
          end: 10,
          strand: 1,
          qualifiers: { gene: 'partial_fixture', codon_start: '2', transl_table: '4' },
        });
        openSequence();
        const computed = readSequence('translation');

        delete genome.currentSequence.SMOKE;
        genome.populateGeneDetails(gene);
        openSequence();
        const annotationOnly = readSequence('translation');
        const annotationOnlyCopyCount = details.querySelectorAll('.copy-sequence-btn').length;
        return {
          general,
          sequenceWasLazy,
          preview,
          expanded,
          collapsed,
          annotated,
          source,
          computed,
          annotationOnly,
          annotationOnlyCopyCount,
          copied,
        };
      } finally {
        navigator.clipboard.writeText = writeText;
        genome.currentSequence.SMOKE = originalSequence;
        genome.populateGeneDetails(genome.selectedGene.gene, genome.selectedGene.operonInfo);
        openSequence();
      }
    });
    const orientedDna = `ATGTAA${'A'.repeat(95)}`;
    expect(geneSequences).toMatchObject({
      general: ['locus tag', 'product'],
      sequenceWasLazy: true,
      preview: orientedDna.slice(0, 90),
      expanded: orientedDna,
      collapsed: orientedDna.slice(0, 90),
      annotated: 'MSE*I',
      computed: 'VKW',
      annotationOnly: 'MSE*I',
      annotationOnlyCopyCount: 1,
      copied: [
        `>reverse_fixture_CDS SMOKE:1-104 (- strand)\n${orientedDna}`,
        '>reverse_fixture_TRANSLATION SMOKE:1-104 (- strand)\nMSE*I',
      ],
    });
    expect(geneSequences.source).toContain('From annotation · Codon start: 2');

    await genomeView.evaluate(() => {
      const genome = window.genomeBrowser;
      const gene = genome.selectedGene.gene;
      genome.populateGeneDetails({
        ...gene,
        qualifiers: { ...gene.qualifiers, GO_process: 'GO:0009085 - L-lysine biosynthetic process' },
      });
      document.querySelector('#geneDetailsContent [data-tab="pathways"]').click();
    });
    const pathways = genomeView.locator('#tab-pathways');
    const lookup = pathways.getByRole('button', { name: 'Find pathways' });
    await expect(pathways.getByRole('link', { name: 'DAPLYSINESYN-PWY' })).toHaveAttribute(
      'href',
      'https://metacyc.org/pathway?orgid=META&id=DAPLYSINESYN-PWY'
    );
    await expect(lookup).toHaveClass(/\bbtn-primary\b/);
    expect(await lookup.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');

    await genomeView.evaluate(() => {
      const genome = window.genomeBrowser;
      const gene = genome.selectedGene.gene;
      genome.populateGeneDetails({
        ...gene,
        qualifiers: { ...gene.qualifiers, EC_number: ['2.7.2.-', 'EC:2.7.2.4'], pathway: 'Recorded pathway' },
      });
      document.querySelector('#geneDetailsContent [data-tab="pathways"]').click();
    });
    await expect(pathways.getByText('Recorded pathway', { exact: true })).toBeVisible();
    await expect(lookup).toBeDisabled();
    await pathways.getByLabel('Include KEGG (academic use)').check();
    await expect(pathways.getByRole('link', { name: 'Lysine biosynthesis' })).toHaveAttribute(
      'href',
      'https://www.kegg.jp/entry/map00300'
    );
    await expect(pathways.getByText('KEGG · Reference candidate')).toBeVisible();
    await expect(pathways.getByText('EC 2.7.2.4', { exact: true })).toBeVisible();
    await pathways.getByRole('link', { name: 'Lysine biosynthesis' }).click();
    await expect
      .poll(() => app.evaluate(() => globalThis.openedPathwayEntries))
      .toEqual(['https://www.kegg.jp/entry/map00300']);
    await expect(
      genomeView.evaluate(() =>
        window.ipcRenderer.invoke('gene-pathways:open-entry', 'https://www.kegg.jp.example.org/entry/map00300')
      )
    ).rejects.toThrow('Unsupported pathway entry URL');
    await genomeView.evaluate(() => {
      const genome = window.genomeBrowser;
      const gene = genome.selectedGene.gene;
      genome.populateGeneDetails({
        ...gene,
        qualifiers: { ...gene.qualifiers, EC_number: ['EC:2.7.2.4'] },
      });
      document.querySelector('#geneDetailsContent [data-tab="pathways"]').click();
    });
    await expect(pathways.getByLabel('Include KEGG (academic use)')).toBeChecked();
    await expect(pathways.getByRole('link', { name: 'Lysine biosynthesis' })).toBeVisible();
    await lookup.click();
    await expect(pathways.getByRole('link', { name: 'Lysine biosynthesis' })).toBeVisible();

    const vcf = path.join(fixtureDirectory, 'variants.vcf');
    await fs.writeFile(
      vcf,
      '##fileformat=VCFv4.2\n' +
        '#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\n' +
        'SMOKE\t3\tstructural\tG\t<DEL>\t60\tPASS\tSVTYPE=DEL;SVLEN=-2;END=5\n' +
        'SMOKE\t3\tpoint\tG\tA\t60\tPASS\t.\n'
    );
    const variantDetails = await genomeView.evaluate(async filePath => {
      const genome = window.genomeBrowser;
      const imported = await genome.fileManager.loadFile(filePath, { reportErrors: false });
      const renderer = genome.trackRenderer;
      const analyzer = new window.VariantAnalyzer(genome);
      renderer.variantAnalyzer = analyzer;
      const [symbolic, explicit] = genome.currentVariants.SMOKE;
      const report = document.querySelector('#variantDetailsContent');
      const symbolicAnalysis = await analyzer.analyzeVariant(symbolic);
      renderer.displayVariantAnalysis(symbolicAnalysis);
      const symbolicAlt = report.querySelector('[data-field="alt"]').textContent;
      const symbolicMarkup = Boolean(report.querySelector('del'));
      const longAlt = 'ACGT'.repeat(16);
      renderer.displayVariantAnalysis(await analyzer.analyzeVariant({ ...symbolic, alt: longAlt, quality: 0 }));
      const quality = report.querySelector('[data-field="qual"]').textContent;
      const allele = report.querySelector('[data-field="alt"] details');
      allele.querySelector('summary').click();
      const expanded = allele.open && allele.textContent.includes(longAlt);
      renderer.displayVariantAnalysis(await analyzer.analyzeVariant(explicit));
      const explicitText = report.textContent;
      const explicitMarkup = Boolean(report.querySelector('#codexomics-gene-probe'));
      const error = '<em id=codexomics-variant-error>file error</em>';
      renderer.showVariantAnalysisError(error);
      const errorText = report.querySelector('.error-details').textContent;
      const errorMarkup = Boolean(report.querySelector('#codexomics-variant-error'));
      genome.viewManager.restoreSidebarPanelStates({
        sidebarPanels: {
          variantDetailsSection: {
            visible: true,
            content: '<p id="codexomics-cached-variant" onclick="void 0">Saved report</p>',
          },
        },
      });
      const cached = document.querySelector('#codexomics-cached-variant');
      return {
        imported: imported.success,
        symbolicAlt,
        quality,
        expanded,
        symbolicMarkup,
        severity: symbolicAnalysis.impact.severity,
        affectedGenes: symbolicAnalysis.affectedGenes.length,
        explicitText,
        explicitMarkup,
        errorText,
        errorMarkup,
        cached: cached?.textContent,
        cachedHandler: cached?.hasAttribute('onclick'),
      };
    }, vcf);
    expect(variantDetails).toMatchObject({
      imported: true,
      symbolicMarkup: false,
      quality: '0',
      expanded: true,
      severity: 'Unknown',
      affectedGenes: 0,
      explicitMarkup: false,
      errorText: '<em id=codexomics-variant-error>file error</em>',
      errorMarkup: false,
      cached: 'Saved report',
      cachedHandler: false,
    });
    expect(variantDetails.symbolicAlt).toBe('<DEL>');
    expect(variantDetails.explicitText).toContain(geneName);

    const searchMarkup = `"<em id=codexomics-search-probe>query</em>&`;
    const searchDetails = await genomeView.evaluate(query => {
      const genome = window.genomeBrowser;
      const navigation = genome.navigationManager;
      const advanced = genome.advancedSearchManager;
      const gene = genome.currentAnnotations.SMOKE.find(feature => feature.type === 'gene');
      const results = [
        { type: 'gene', name: 'First', position: 0, end: 1, details: 'First result' },
        { type: 'gene', name: gene.qualifiers.gene, position: 1, end: 8, details: query },
      ];
      const list = document.querySelector('#searchResultsList');
      const originalNavigate = navigation.navigateToSearchResult;
      const originalSearch = advanced.performSearch;
      const originalHistory = advanced.searchHistory;
      const clicks = [];
      try {
        navigation.navigateToSearchResult = index => {
          clicks.push(index);
          return originalNavigate.call(navigation, index);
        };
        advanced.performSearch = type => clicks.push(type);
        advanced.searchHistory = [{ query, type: 'gene' }];
        navigation.populateSearchResults(results, query);
        list.querySelector('[data-index="1"]').click();
        const state = { searchResults: results, searchQuery: query };
        genome.viewManager.saveSidebarPanelStates(state);
        const savedAsData = state.sidebarPanels.searchResultsSection.content === null;
        state.sidebarPanels.searchResultsSection.content = '<em id=codexomics-legacy-search-probe>old markup</em>';
        list.replaceChildren();
        genome.viewManager.restoreSidebarPanelStates(state);
        const restoredIndex = list.querySelector('.search-result-item.selected').dataset.index;
        list.querySelector('[data-index="0"]').click();
        advanced.displayResults(results, 'gene');
        advanced.updateHistoryDisplay();
        const preview = document.querySelector('#geneResultsPreview');
        const history = document.querySelector('#geneSearchHistory');
        history.querySelector('.search-history-item').click();
        return {
          savedAsData,
          restoredIndex,
          clicks,
          sidebar: list.textContent,
          preview: preview.textContent,
          history: history.textContent.trim(),
          historyInput: document.querySelector('#geneSearchInput').value,
          parsedMarkup: [list, preview, history].some(element =>
            element.querySelector('#codexomics-search-probe, #codexomics-legacy-search-probe, #codexomics-gene-probe')
          ),
        };
      } finally {
        navigation.navigateToSearchResult = originalNavigate;
        advanced.performSearch = originalSearch;
        advanced.searchHistory = originalHistory;
      }
    }, searchMarkup);
    expect(searchDetails).toMatchObject({
      savedAsData: true,
      restoredIndex: '1',
      clicks: [1, 0, 'gene'],
      history: searchMarkup,
      historyInput: searchMarkup,
      parsedMarkup: false,
    });
    expect(searchDetails.sidebar).toContain(searchMarkup);
    expect(searchDetails.preview).toContain(geneName);

    const searchInput = genomeView.locator('#searchInput');
    await searchInput.fill("target's");
    await searchInput.press('Enter');
    const searchList = genomeView.locator('#searchResultsList');
    await expect(searchList.getByRole('button').first()).toBeVisible();
    await expect(genomeView.locator('#searchResultNavigation')).toBeHidden();
    await searchList.getByRole('button').first().press('Enter');
    await expect(genomeView.locator('#geneDetailsSection')).toBeVisible();
    await expect(genomeView.locator('#geneDetailsContent')).toContainText(geneName);
    await expect(genomeView.locator('#searchResultOrdinal')).toHaveText('Result 1 of 1');
    await expect(genomeView.locator('#previousSearchResult')).toBeDisabled();
    await expect(genomeView.locator('#nextSearchResult')).toBeDisabled();

    await genomeView.evaluate(() => {
      const genome = window.genomeBrowser;
      const gene = genome.currentAnnotations.SMOKE.find(item => item.type === 'gene');
      genome.navigationManager.populateSearchResults(
        [
          ...Array.from({ length: 12 }, (_, index) => ({
            type: 'sequence',
            position: 0,
            end: 4,
            name: `Sequence match ${index + 1}`,
          })),
          { type: 'gene', position: gene.start, end: gene.end, annotation: gene, name: gene.qualifiers.gene },
        ],
        'fixture'
      );
    });
    await searchList.getByRole('button', { name: /Sequence match 12/ }).click();
    const savedScroll = await genomeView.evaluate(
      () => window.genomeBrowser.navigationManager.searchResultsScroll.list
    );
    expect(savedScroll).toBeGreaterThan(0);
    await expect(genomeView.locator('#searchMatchSection')).toBeVisible();
    await expect(genomeView.locator('#searchResultOrdinal')).toHaveText('Result 12 of 13');
    await genomeView.locator('#nextSearchResult').click();
    await expect(genomeView.locator('#geneDetailsContent')).toContainText(geneName);
    await expect(genomeView.locator('#searchResultOrdinal')).toHaveText('Result 13 of 13');
    await expect(genomeView.locator('#nextSearchResult')).toBeDisabled();
    await genomeView.locator('#previousSearchResult').click();
    await expect(genomeView.locator('#searchMatchName')).toHaveText('Sequence match 12');
    const views = await genomeView.evaluate(() => {
      const manager = window.genomeBrowser.viewManager;
      const resultView = manager.activeViewId;
      return { resultView, otherView: manager.createNewView('Search isolation') };
    });
    await expect(genomeView.locator('#searchResultNavigation')).toBeHidden();
    await genomeView.evaluate(({ resultView, otherView }) => {
      const manager = window.genomeBrowser.viewManager;
      manager.switchToView(resultView);
      manager.closeView(otherView);
    }, views);
    await expect(genomeView.locator('#searchResultOrdinal')).toHaveText('Result 12 of 13');
    await expect(genomeView.locator('#searchMatchName')).toBeVisible();
    await genomeView.locator('#returnToSearchResults').click();
    await expect(searchList.locator('[aria-current="true"]')).toContainText('Sequence match 12');
    expect(await searchList.evaluate(list => list.scrollTop)).toBe(savedScroll);

    await genomeView.locator('#toggleTracks').click();
    await genomeView.locator('#manageTracks').click();
    await expect(genomeView.locator('#sidebarViewDisplay #tracksSection')).toBeVisible();
    await genomeView.locator('#toggleFeatureFilters').click();
    await genomeView.locator('#manageFeatureFilters').click();
    await expect(genomeView.locator('#sidebarViewDisplay #featuresSection')).toBeVisible();

    await genomeView.waitForFunction(() => !window.genomeBrowser.genomeViewRenderController);
    const concurrentRender = await genomeView.evaluate(async () => {
      const genome = window.genomeBrowser;
      const renderer = genome.trackRenderer;
      const chromosome = genome.currentChromosome;
      const sequence = genome.currentSequence[chromosome];
      const viewer = document.getElementById('genomeViewer');
      const committed = viewer.firstElementChild;
      const previousPosition = genome.currentPosition;
      const readsWereVisible = genome.visibleTracks.has('reads');
      const createReadsTrack = renderer.createReadsTrack;
      let notifyFirstRead;
      const firstRead = new Promise(resolve => {
        notifyFirstRead = resolve;
      });
      let releaseFirstRead;
      const heldRead = new Promise(resolve => {
        releaseFirstRead = resolve;
      });
      renderer.createReadsTrack = async (_chromosome, signal) => {
        const start = genome.currentPosition.start;
        if (start === 0) {
          notifyFirstRead(signal);
          await heldRead;
        }
        const track = document.createElement('div');
        track.className = 'reads-track';
        track.dataset.probeViewportStart = String(start);
        return track;
      };

      try {
        genome.visibleTracks.add('reads');
        genome.currentPosition = { start: 0, end: 6 };
        const earlierRender = genome.displayGenomeView(chromosome, sequence);
        const earlierSignal = await firstRead;
        const keptCommittedView = viewer.firstElementChild === committed;
        genome.currentPosition = { start: 4, end: 10 };
        await genome.displayGenomeView(chromosome, sequence);
        const readViewport = () =>
          Array.from(viewer.querySelectorAll('[data-probe-viewport-start]'), track => track.dataset.probeViewportStart);
        const displayedBeforeEarlierCompletion = readViewport();
        releaseFirstRead();
        await earlierRender;
        return {
          keptCommittedView,
          cancelled: earlierSignal?.aborted === true,
          displayedBeforeEarlierCompletion,
          displayedAfterEarlierCompletion: readViewport(),
        };
      } finally {
        releaseFirstRead();
        renderer.createReadsTrack = createReadsTrack;
        genome.currentPosition = previousPosition;
        if (!readsWereVisible) genome.visibleTracks.delete('reads');
      }
    });
    expect(concurrentRender).toEqual({
      keptCommittedView: true,
      cancelled: true,
      displayedBeforeEarlierCompletion: ['4'],
      displayedAfterEarlierCompletion: ['4'],
    });
  } finally {
    if (app) await app.close();
    await fs.rm(fixtureDirectory, { recursive: true, force: true });
    await fs.rm(outsideDirectory, { recursive: true, force: true });
  }
});

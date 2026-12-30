'use strict';

// Desktop microbenchmark. Each measurement runs in a fresh, disposable profile.
const { _electron: electron, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

async function measure(settings) {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-typing-'));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  const fixture = path.join(profile, 'sample.fa');
  const env = { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1', CODEXOMICS_CLI_DIR: path.join(profile, 'cli') };
  delete env.ELECTRON_RUN_AS_NODE;
  let app;
  try {
    await fs.writeFile(fixture, '>sample\n' + 'A'.repeat(50000) + '\n');
    await fs.writeFile(
      bootstrap,
      `const {app}=require('electron');
      app.setPath('userData', ${JSON.stringify(profile)});
      app.setPath('temp', ${JSON.stringify(profile)});
      app.setAppPath(${JSON.stringify(root)});
      require(${JSON.stringify(path.join(root, 'src/main.js'))});`
    );
    app = await electron.launch({
      args: [
        bootstrap,
        '--no-sandbox',
        '--disable-gpu',
        '--enable-precise-memory-info',
        '--js-flags=--expose-gc',
        fixture,
      ],
      env,
    });
    let view;
    await expect
      .poll(() => Boolean((view = app.windows().find(p => p.url().includes('/renderer/index.html')))), {
        timeout: 15000,
      })
      .toBe(true);
    await view.waitForFunction(
      () =>
        window.genomeBrowser?.viewManager?.activeViewId &&
        window.genomeBrowser?.currentSequence?.sample &&
        !window.genomeBrowser.directEditSession.busy()
    );
    return await view.evaluate(async ({ annotations, merged, views, tracks }) => {
      const b = window.genomeBrowser;
      const editor = b.directEditSession;
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const heap = () => {
        window.gc();
        return performance.memory.usedJSHeapSize;
      };
      b.currentAnnotations.sample = Array.from({ length: annotations }, (_, i) => ({
        type: 'misc_feature',
        start: 100 + i * 10,
        end: 104 + i * 10,
        strand: 1,
        qualifiers: { note: 'Annotation ' + i },
      }));
      b.visibleTracks = new Set(tracks);
      b.currentPosition = { start: 0, end: 200 };
      b.displayGenomeView('sample', b.currentSequence.sample);
      if (views === 2) b.viewManager.createNewView('Review');
      editor.setEditMode(true, { interactive: false });
      b.sequenceUtils.setCursorPosition(0);
      await frame();
      await frame();
      const longTasks = [];
      const observer = new PerformanceObserver(list => longTasks.push(...list.getEntries().map(t => t.duration)));
      observer.observe({ type: 'longtask' });
      const before = heap();
      const samples = [];
      for (let i = 0; i < 100; i++) {
        if (!merged) editor.getRecord().lastCoalesceKey = null;
        await frame();
        const start = performance.now();
        document
          .getElementById('sequenceContent')
          .dispatchEvent(new KeyboardEvent('keydown', { key: 'C', bubbles: true, cancelable: true }));
        const sync = performance.now() - start;
        await frame();
        samples.push([+sync.toFixed(2), +(performance.now() - start).toFixed(2)]);
      }
      await new Promise(resolve => setTimeout(resolve, 250));
      observer.disconnect();
      const stack = editor.getRecord().undoStack;
      if (b.currentSequence.sample.length !== 50100) throw Error('Not all 100 edits were applied');
      const retained = heap();
      const steps = stack.length;
      const stackBytes = new TextEncoder().encode(JSON.stringify(stack)).byteLength;
      editor.revertToOriginal('sample', { skipConfirm: true });
      stack.length = 0;
      editor.resetAll();
      await frame();
      return { before, retained, reset: heap(), steps, stackBytes, longTasks, samples };
    }, settings);
  } finally {
    if (app) {
      const closed = app.waitForEvent('close', { timeout: 10000 });
      await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
      await closed;
    }
    await fs.rm(profile, { recursive: true, force: true });
  }
}

(async () => {
  const rounds = Number(process.argv[2] || 5);
  const cases = [
    { annotations: 0, merged: true, views: 1, tracks: ['sequence'] },
    { annotations: 2000, merged: true, views: 1, tracks: ['sequence'] },
    { annotations: 2000, merged: false, views: 1, tracks: ['sequence'] },
    { annotations: 2000, merged: false, views: 2, tracks: ['genes', 'sequence', 'gcContent'] },
  ];
  for (let round = 0; round < rounds; round++) {
    for (const settings of cases) {
      const observation = await measure(settings);
      console.log(JSON.stringify({ round, settings, ...observation }));
    }
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

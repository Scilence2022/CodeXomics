'use strict';

const settingsDocument = require('./settings-document');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { test, expect, _electron: electron } = require('@playwright/test');
const source = path.resolve(__dirname, '../..');
const root = process.env.CODEXOMICS_E2E_APP_ROOT || source;

test('a sandboxed genome view reads BigWig ranges and keeps export menus independent', async () => {
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-optimization-')));
  let app;
  try {
    const bootstrap = path.join(profile, 'bootstrap.cjs');
    const fasta = path.join(profile, 'sample.fa');
    const bw = path.join(profile, 'sample.bw');
    await fs.writeFile(fasta, '>chr1\tlabel\n' + 'A'.repeat(100));
    await fs.copyFile(path.join(source, 'test/fixtures/two-intervals.bw'), bw);
    await fs.writeFile(
      bootstrap,
      [
        "const {app,BrowserWindow}=require('electron');",
        "const firstShow=setInterval(()=>{",
        "if(BrowserWindow.getAllWindows().some(win=>win.isVisible()))app.firstShowMs ??= process.uptime()*1000;",
        "if(app.firstShowMs || process.uptime()>10)clearInterval(firstShow);",
        "},20);firstShow.unref();",
        "app.on('browser-window-created',(_event,win)=>{",
        'const shown=()=>{app.firstShowMs ??= process.uptime()*1000;};',
        "if(win.isVisible())shown();else win.once('show',shown);",
        '});',
        "app.setPath('userData'," + JSON.stringify(profile) + ');',
        "app.setPath('temp'," + JSON.stringify(profile) + ');',
        'app.setAppPath(' + JSON.stringify(root) + ');',
        'require(' +
          JSON.stringify(path.join(root, 'src/main/security-utils.js')) +
          ').rememberApprovedPath(' +
          JSON.stringify(bw) +
          ');',
        'require(' + JSON.stringify(path.join(root, 'src/main.js')) + ');',
      ].join('\n')
    );
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', fasta],
      env: { ...process.env, CODEXOMICS_CLI_DIR: path.join(profile, 'cli'), NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    let view;
    await expect
      .poll(() => {
        view = app.windows().find(p => new URL(p.url()).pathname.endsWith('/renderer/index.html'));
        return !!view;
      })
      .toBe(true);
    await view.waitForFunction(
      () =>
        window.genomeBrowser?.currentSequence?.chr1 &&
        !window.genomeBrowser.fileManager.isLoadingFile &&
        window.settingsCenter
    );
    if (process.env.CODEXOMICS_RENDER_BENCHMARK === '1') {
      let chat;
      await expect
        .poll(() => {
          chat = app.windows().find(page => new URL(page.url()).pathname.endsWith('/renderer/workspace-chat.html'));
          return Boolean(chat);
        })
        .toBe(true);
      await expect(chat.locator('#chatInput')).toBeEditable();
      console.log(
        'Chat input observed editable (ms from chat navigation)',
        await chat.evaluate(() => performance.now())
      );
    }
    const unapproved = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-denied-'));
    try {
      const outside = path.join(unapproved, 'unapproved.bw');
      await fs.copyFile(bw, outside);
      await expect(view.evaluate(file => window.ipcRenderer.invoke('bigwig:read', file), outside)).rejects.toThrow(
        /outside approved/
      );
    } finally {
      await fs.rm(unapproved, { recursive: true, force: true });
    }
    const result = await view.evaluate(async file => {
      const genome = window.genomeBrowser;
      const load = () => genome.fileManager.loadFile(file, { reportErrors: false });
      const first = await load();
      if (!first.success) return first;
      const read = (start, end) => window.ipcRenderer.invoke('bigwig:read', file, { chromosome: 'chr1', start, end });
      const a = await read(0, 10);
      const b = await read(18, 40);
      window.confirm = () => true;
      genome.trackRenderer.removeWIGTrack('sample');
      const removed = !genome.currentWIGTracks.sample;
      const reopened = await load();
      return { a, b, removed, reopened: reopened.success, track: genome.currentWIGTracks.sample.bigWigFile };
    }, bw);
    expect(result).toMatchObject({
      a: [{ value: 1.5 }],
      b: [{ value: 3.5 }],
      removed: true,
      reopened: true,
      track: bw,
    });
    await expect(view.locator('.wig-track-data[data-track-name="sample"] .wig-value-range').first()).toHaveText(
      '1.50 - 3.50'
    );
    // Force two rapid viewport changes and a zoom. Only the latest read
    // may paint, including the single-value case where min equals max.
    const chart = await view.evaluate(async () => {
      const renderer = window.genomeBrowser.trackRenderer;
      const original = renderer.getCurrentViewport;
      let region = { start: 0, end: 10 };
      try {
        renderer.getCurrentViewport = () => region;
        const previous = renderer.createWIGTrack('chr1');
        document.body.appendChild(previous);
        region = { start: 19, end: 31 };
        const latest = renderer.createWIGTrack('chr1');
        document.body.appendChild(latest);
        try {
          for (let i = 0; i < 100 && !latest.querySelector('.wig-value-range'); i++) {
            await new Promise(resolve => setTimeout(resolve, 20));
          }
          const rect = latest.querySelector('rect');
          return {
            stale: !!previous.querySelector('.wig-track-data'),
            range: latest.querySelector('.wig-value-range')?.textContent,
            height: Number(rect?.getAttribute('height')),
          };
        } finally {
          previous.remove();
          latest.remove();
        }
      } finally {
        renderer.getCurrentViewport = original;
      }
    });
    expect(chart).toMatchObject({ stale: false, range: '3.50 - 3.50' });
    expect(chart.height).toBeGreaterThan(0);
    await expect(view.locator('#prevBtnGenome')).toHaveAccessibleName(/Previous region|上一区域/);
    await expect(view.locator('#nextBtnGenome')).toHaveAccessibleName(/Next region|下一区域/);
    if (process.env.CODEXOMICS_RENDER_BENCHMARK === '1') {
      const bench = await view.evaluate(async () => {
        const renderer = window.genomeBrowser.trackRenderer;
        const holder = document.createElement('div');
        holder.style.cssText = 'width:1000px;height:300px;position:fixed;top:0;left:0';
        document.body.appendChild(holder);
        const rows = Array.from({ length: 100000 }, (_, i) => ({
          type: 'gene',
          start: i * 20 + 1,
          end: i * 20 + 11,
          strand: 1,
          qualifiers: {},
          name: 'item' + i,
        }));
        const out = {};
        try {
          for (const renderingMode of ['svg', 'canvas']) {
            const settings = {
              ...renderer.getTrackSettings('genes'),
              renderingMode,
              showOperonsSameRow: false,
              showSequence: false,
            };
            const work = [];
            const frames = [];
            const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
            let last = await frame();
            for (let i = 0; i < 65; i++) {
              const start = i * 300;
              const viewport = { start, end: start + 2000 };
              const begin = performance.now();
              holder.replaceChildren();
              const visible = renderer.filterGeneAnnotations(rows, viewport);
              renderer.renderGeneElements(holder, visible, viewport, [], settings);
              if (!holder.querySelector(renderingMode)) throw Error('Missing ' + renderingMode);
              const elapsed = performance.now() - begin;
              const now = await frame();
              if (i >= 5) {
                work.push(elapsed);
                frames.push(now - last);
              }
              last = now;
            }
            const pct = (times, p) =>
              Number([...times].sort((a, b) => a - b)[Math.ceil(times.length * p) - 1].toFixed(2));
            out[renderingMode] = {
              workP50: pct(work, 0.5),
              workP95: pct(work, 0.95),
              frameP50: pct(frames, 0.5),
              frameP95: pct(frames, 0.95),
              above25ms: frames.filter(x => x > 25).length,
            };
          }
          return out;
        } finally {
          renderer.cleanupCanvasRenderer('genes');
          holder.remove();
        }
      });
      console.log('Synthetic track rendering', JSON.stringify(bench));
    }
    await view.evaluate(() => window.settingsCenter.open('ai.mcp'));
    const settingsPage = await settingsDocument(app);
    await expect(settingsPage.locator('#exportDropdownMenu')).toHaveCount(1);
    const toggle = settingsPage.locator('#exportJsonServersBtn');
    await toggle.click();
    await expect(settingsPage.locator('#mcpExportDropdownMenu')).toBeVisible();
    await expect(settingsPage.locator('#exportDropdownMenu')).toBeHidden();
    await toggle.press('Escape');
    await expect(settingsPage.locator('#mcpExportDropdownMenu')).toBeHidden();
    await expect(toggle).toBeFocused();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await settingsPage.locator('#settingsCenterModal').click({ position: { x: 8, y: 8 } });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    console.log(
      'First native window (ms from process start)',
      await app.evaluate(({ app }) => app.firstShowMs ?? 'no visible window observed'),
      'Startup marks (ms from navigation)',
      await view.evaluate(() =>
        performance
          .getEntriesByType('mark')
          .filter(x => x.name.startsWith('codexomics:'))
          .map(x => [x.name, Math.round(x.startTime)])
      )
    );
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

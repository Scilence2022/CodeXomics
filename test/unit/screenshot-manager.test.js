import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const ScreenshotManager = require('../../src/renderer/modules/ScreenshotManager.js');
// Loaded at the top level: this pulls in the whole main-process module chain and can
// exceed the 5s test timeout under CI load if required lazily inside a test body.
const { registerScreenshotsIpcHandlers } = require('../../src/main/ipc-screenshots');

describe('ScreenshotManager', () => {
  function createManager() {
    const manager = new ScreenshotManager({
      showNotification: vi.fn(),
      currentChromosome: 'chr1',
      currentPosition: { start: 0, end: 100 },
    });
    manager.waitForPaint = vi.fn().mockResolvedValue(undefined);
    return manager;
  }

  function setRect(element, rect) {
    element.getBoundingClientRect = () => rect;
  }

  it('excludes the pan controls from native and full track snapshots without removing live buttons', async () => {
    const manager = createManager();
    document.body.innerHTML = `<div id="tracks"><div id="genomeNavigation">
      <button id="prevBtnGenome"></button><button id="nextBtnGenome"></button></div>Genes</div>`;
    expect(manager.hasVisibleCaptureOverlay()).toBe(true);
    manager.inlineComputedStyles = () => new Set();
    manager.loadSvgImage = vi.fn().mockRejectedValue(new Error('stop after serialization'));
    await expect(manager.renderElementToDataUrl(document.querySelector('#tracks'), {
      mode: 'full', background: '#fff',
    })).rejects.toThrow('stop after serialization');
    const svg = manager.loadSvgImage.mock.calls[0][0];
    expect(svg).toContain('Genes');
    expect(svg).not.toMatch(/prevBtnGenome|nextBtnGenome/);
    expect(document.querySelectorAll('#genomeNavigation button')).toHaveLength(2);
    document.body.innerHTML = '';

    const modalsCss = readFileSync(resolve(__dirname, '../../src/renderer/css/modals.css'), 'utf8');
    const captureRule = modalsCss.match(/:root\.capture-genome-content #genomeNavigation[\s\S]*?\{([\s\S]*?)\}/);
    expect(captureRule).toBeTruthy();
    expect(captureRule[1]).toContain('visibility: hidden !important;');
    expect(captureRule[1]).toContain('transition: none !important;');

    const mainInterfaceCss = readFileSync(
      resolve(__dirname, '../../src/renderer/css/legacy/01-main-interface.css'),
      'utf8'
    );
    const navBtnRule = mainInterfaceCss.match(/\.nav-btn\s*\{([\s\S]*?)\}/);
    expect(navBtnRule).toBeTruthy();
    expect(navBtnRule[1]).not.toMatch(/transition:\s*all\b/);
  });

  it.each(['visible_tracks', 'track', 'plasmid_view'])(
    'excludes floating tool windows during a native %s capture and restores them before saving',
    async target => {
      const manager = createManager();
      document.body.innerHTML = `
        <div class="modal floating-tool-window show is-front">Gel A</div>
        <div class="modal floating-tool-window show">Gel B</div>
      `;
      const rect = { x: 10, y: 20, width: 200, height: 100 };
      manager.getSnapshotElement = async () => document.body;
      manager.getVisibleCaptureRect = () => rect;
      manager.invokeCapture = vi.fn(async options => {
        const hidden = document.documentElement.classList.contains('capture-genome-content');
        if (options.imageDataUrl) {
          expect(hidden).toBe(false);
          return { success: true, filePath: options.filePath, format: options.format };
        }
        expect(hidden).toBe(options.target !== 'full_application');
        return { success: true, imageData: 'AAAA' };
      });

      await Promise.all([
        manager.captureScreenshot({ target, mode: 'visible', format: 'jpeg', filePath: 'tracks.jpg' }),
        manager.captureFullApplicationScreenshot({ format: 'png', save: false }),
      ]);

      expect(manager.invokeCapture).toHaveBeenCalledWith(
        expect.objectContaining({ rect, format: 'png', save: false, returnImageData: true })
      );
      expect(manager.invokeCapture).toHaveBeenCalledWith(
        expect.objectContaining({ imageDataUrl: 'data:image/png;base64,AAAA', format: 'jpeg', filePath: 'tracks.jpg' })
      );
      expect(document.querySelectorAll('.floating-tool-window.show')).toHaveLength(2);
      expect(document.querySelector('.floating-tool-window.is-front').textContent).toBe('Gel A');
      expect(document.documentElement.classList.contains('capture-genome-content')).toBe(false);
    }
  );

  it('honors an explicit no-save request even if a file path was supplied', async () => {
    const handlers = new Map();
    const resolveIpcFileAccess = vi.fn(() => {
      throw new Error('Unexpected file access');
    });
    registerScreenshotsIpcHandlers({
      ipcMain: { handle: (key, handler) => handlers.set(key, handler) },
      resolveIpcFileAccess,
      nativeImage: {
        createFromDataURL: () => ({
          isEmpty: () => false,
          getSize: () => ({ width: 1, height: 1 }),
          toPNG: () => Buffer.from('image'),
        }),
      },
    });
    const result = await handlers.get('screenshot:capture')(
      {},
      {
        imageDataUrl: 'data:image/png;base64,AAAA',
        save: false,
        returnImageData: true,
        filePath: '/tmp/unused.png',
      }
    );
    expect(result).toMatchObject({ success: true, filePath: null, imageDataEncoding: 'base64' });
    expect(resolveIpcFileAccess).not.toHaveBeenCalled();
  });

  it('restores the tool windows when the cropped pixel capture fails', async () => {
    const manager = createManager();
    document.body.innerHTML = '<div class="modal floating-tool-window show">Gel</div>';
    manager.invokeCapture = vi.fn().mockRejectedValue(new Error('Capture failed'));

    await expect(manager.captureNativeScreenshot({ target: 'visible_tracks', mode: 'visible' })).rejects.toThrow(
      'Capture failed'
    );
    expect(document.documentElement.classList.contains('capture-genome-content')).toBe(false);
    expect(document.querySelector('.floating-tool-window.show')).toBeTruthy();
  });

  it.each([
    ['floating ChatBox', '<div id="llmChatPanel" class="chat-panel resizable-movable">Chat</div>'],
    ['benchmark overlay', '<div id="benchmarkInterface" class="benchmark-interface">Benchmark</div>'],
    ['open modal', '<div id="actionListModal" class="modal show">Actions</div>'],
    [
      'active toast notification',
      '<div class="notification-container"><div class="notification-toast">Done</div></div>',
    ],
  ])('excludes a visible %s during genome capture and restores it afterward', async (_label, markup) => {
    const manager = createManager();
    document.body.innerHTML = markup;
    const states = [];
    manager.invokeCapture = vi.fn(async options => {
      states.push(document.documentElement.classList.contains('capture-genome-content'));
      return options.imageDataUrl
        ? { success: true, filePath: options.filePath, format: options.format }
        : { success: true, imageData: 'AAAA' };
    });

    await manager.captureNativeScreenshot({ target: 'visible_tracks', mode: 'visible', filePath: 'clean.png' });

    expect(states).toEqual([true, false]);
    expect(document.documentElement.classList.contains('capture-genome-content')).toBe(false);
  });

  it('skips the overlay-hiding pass when only docked ChatBox or hidden overlays exist', async () => {
    const manager = createManager();
    document.body.innerHTML = `
      <div id="llmChatPanel" class="chat-panel resizable-movable docked">Docked Chat</div>
      <div id="llmChatPanelHidden" class="chat-panel resizable-movable" style="display: none;">Hidden Chat</div>
      <div class="notification-container"></div>
    `;
    manager.invokeCapture = vi.fn(async () => ({
      success: true,
      filePath: 'direct.png',
      format: 'png',
    }));

    await manager.captureNativeScreenshot({ target: 'visible_tracks', mode: 'visible', filePath: 'direct.png' });

    expect(manager.invokeCapture).toHaveBeenCalledTimes(1);
    expect(document.documentElement.classList.contains('capture-genome-content')).toBe(false);
  });

  it('captures each visible track when target=track and trackType=all', async () => {
    const manager = createManager();
    document.body.innerHTML = `
      <div id="genomeViewerSection"></div>
      <div id="genomeViewer">
        <div class="genome-browser-container">
          <div class="gene-track" data-track-type="genes"><span class="track-title">Genes</span></div>
          <div class="reads-track">
            <div class="track-header"><span class="track-title">Sample reads</span></div>
            <div class="track-content"><canvas class="reads-canvas" width="600" height="120"></canvas></div>
          </div>
        </div>
      </div>
      <div id="sequenceDisplaySection" style="display: flex;">
        <div class="sequence-header"><h4>Sequence View</h4></div>
        <div id="sequenceContent"></div>
      </div>
    `;
    const genesTrack = document.querySelector('[data-track-type="genes"]');
    const readsCanvas = document.querySelector('.reads-canvas');
    const sequencePanel = document.getElementById('sequenceDisplaySection');
    setRect(genesTrack, { left: 10, top: 20, right: 210, bottom: 120, width: 200, height: 100 });
    setRect(readsCanvas, { left: 30, top: 150, right: 630, bottom: 270, width: 600, height: 120 });
    setRect(sequencePanel, { left: 15, top: 300, right: 515, bottom: 500, width: 500, height: 200 });

    manager.captureNativeScreenshot = vi.fn(async options => ({
      success: true,
      target: options.target,
      mode: options.mode,
      filePath: options.filePath,
    }));

    const result = await manager.captureScreenshot({
      target: 'track',
      trackType: 'all',
      mode: 'visible',
      auto_save: true,
    });

    expect(result.success).toBe(true);
    expect(result.trackType).toBe('all');
    expect(result.tracks.map(track => track.trackType)).toEqual(['genes', 'reads', 'sequence']);
    expect(manager.captureNativeScreenshot).toHaveBeenCalledTimes(3);
    expect(manager.captureNativeScreenshot).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        target: 'track',
        mode: 'visible',
        rect: { x: 10, y: 20, width: 200, height: 100 },
      })
    );
    expect(manager.captureNativeScreenshot).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        target: 'track',
        mode: 'visible',
        rect: { x: 30, y: 150, width: 600, height: 120 },
      })
    );
    expect(manager.captureNativeScreenshot).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        target: 'track',
        mode: 'visible',
        rect: { x: 15, y: 300, width: 500, height: 200 },
      })
    );
  });

  it('captures the reads drawing element instead of the reads track header', async () => {
    const manager = createManager();
    document.body.innerHTML = `
      <div class="reads-track">
        <div class="track-header"><span class="track-title">Sample reads</span></div>
        <div class="track-content"><canvas class="reads-canvas" width="800" height="180"></canvas></div>
      </div>
    `;
    const readsCanvas = document.querySelector('.reads-canvas');
    setRect(readsCanvas, { left: 40, top: 80, right: 840, bottom: 260, width: 800, height: 180 });
    manager.renderElementToDataUrl = vi.fn().mockResolvedValue('data:image/png;base64,AAAA');
    manager.saveRenderedScreenshot = vi.fn(async options => ({
      success: true,
      target: options.target,
      mode: options.mode,
      filePath: options.filePath,
    }));

    const result = await manager.captureScreenshot({
      target: 'track',
      trackType: 'reads',
      auto_save: true,
    });

    expect(result.success).toBe(true);
    expect(manager.renderElementToDataUrl).toHaveBeenCalledWith(
      readsCanvas,
      expect.objectContaining({
        target: 'track',
        mode: 'full',
      })
    );
  });

  it('waits for reads rendering before selecting the capture element', async () => {
    const manager = createManager();
    document.body.innerHTML = `
      <div class="reads-track">
        <div class="track-header"><span class="track-title">Sample reads</span></div>
        <div class="track-content"></div>
      </div>
    `;

    const trackContent = document.querySelector('.track-content');
    let paintCalls = 0;
    manager.waitForPaint = vi.fn(async () => {
      paintCalls += 1;
      if (paintCalls === 2) {
        const canvas = document.createElement('canvas');
        canvas.className = 'reads-canvas';
        canvas.width = 700;
        canvas.height = 140;
        setRect(canvas, { left: 50, top: 90, right: 750, bottom: 230, width: 700, height: 140 });
        trackContent.appendChild(canvas);
      }
    });
    manager.renderElementToDataUrl = vi.fn().mockResolvedValue('data:image/png;base64,AAAA');
    manager.saveRenderedScreenshot = vi.fn(async options => ({
      success: true,
      target: options.target,
      mode: options.mode,
      filePath: options.filePath,
    }));

    const result = await manager.captureScreenshot({
      target: 'track',
      trackType: 'reads',
      renderWaitMs: 500,
      auto_save: true,
    });

    expect(result.success).toBe(true);
    expect(manager.renderElementToDataUrl).toHaveBeenCalledWith(
      document.querySelector('.reads-canvas'),
      expect.objectContaining({
        target: 'track',
        mode: 'full',
      })
    );
  });

  it('adds per-track suffixes when capturing all tracks to an explicit path', async () => {
    const manager = createManager();
    const genesTrack = document.createElement('div');
    const sequencePanel = document.createElement('div');
    manager.getCapturableTrackElements = vi.fn(() => [
      { type: 'genes', label: 'Genes', element: genesTrack },
      { type: 'sequence', label: 'Bottom Sequence Panel', element: sequencePanel },
    ]);
    manager.captureElementScreenshot = vi.fn(async (element, options) => ({
      success: true,
      target: options.target,
      mode: options.mode,
      filePath: options.filePath,
      fileSize: 10,
    }));

    const result = await manager.captureScreenshot({
      target: 'track',
      trackType: 'all',
      filePath: 'screenshots/tracks.png',
      auto_save: true,
    });

    expect(result.success).toBe(true);
    expect(result.filePaths).toEqual(['screenshots/tracks-genes.png', 'screenshots/tracks-sequence.png']);
    expect(manager.captureElementScreenshot).toHaveBeenNthCalledWith(
      1,
      genesTrack,
      expect.objectContaining({
        target: 'track',
        mode: 'full',
        filePath: 'screenshots/tracks-genes.png',
      })
    );
    expect(manager.captureElementScreenshot).toHaveBeenNthCalledWith(
      2,
      sequencePanel,
      expect.objectContaining({
        target: 'track',
        mode: 'full',
        filePath: 'screenshots/tracks-sequence.png',
      })
    );
  });

  it('keeps auto-save default screenshot names relative when the renderer has no writable cwd', async () => {
    const manager = createManager();
    manager.captureNativeScreenshot = vi.fn(async options => ({
      success: true,
      target: options.target,
      mode: options.mode,
      filePath: options.filePath,
    }));

    const result = await manager.captureScreenshot({
      target: 'full_application',
      auto_save: true,
      aiInitiated: true,
    });

    expect(result.success).toBe(true);
    const captureOptions = manager.captureNativeScreenshot.mock.calls[0][0];
    expect(captureOptions.filePath).toMatch(/^codexomics-full-application-chr1-1-100-\d{8}-\d{6}\.png$/);
    expect(captureOptions.filePath).not.toMatch(/^(?:\/|[A-Za-z]:[\\/])/);
  });

  it('falls back to native visible capture when full track composition is blocked', async () => {
    const manager = createManager();
    const trackElement = document.createElement('div');
    setRect(trackElement, { left: 25, top: 40, right: 225, bottom: 140, width: 200, height: 100 });
    manager.renderElementToDataUrl = vi
      .fn()
      .mockRejectedValue(new Error("Failed to execute 'toDataURL': Tainted canvases may not be exported."));
    manager.captureNativeScreenshot = vi.fn(async options => ({
      success: true,
      target: options.target,
      mode: options.mode,
      filePath: options.filePath,
    }));

    const result = await manager.captureElementScreenshot(trackElement, {
      target: 'track',
      mode: 'full',
      format: 'png',
      quality: 92,
      filePath: '/screenshots/track.png',
    });

    expect(result.success).toBe(true);
    expect(manager.captureNativeScreenshot).toHaveBeenCalledWith(
      expect.objectContaining({
        target: 'track',
        mode: 'full',
        rect: { x: 25, y: 40, width: 200, height: 100 },
        fallback: 'native_visible',
      })
    );
  });

  it('passes autoOpen and AI initiation flags to native captures', async () => {
    const manager = createManager();
    manager.captureNativeScreenshot = vi.fn(async options => ({
      success: true,
      target: options.target,
      mode: options.mode,
    }));

    const result = await manager.captureScreenshot({
      target: 'full_application',
      autoOpen: true,
      aiInitiated: true,
      auto_save: true,
    });

    expect(result.success).toBe(true);
    expect(manager.captureNativeScreenshot).toHaveBeenCalledWith(
      expect.objectContaining({
        autoOpen: true,
        aiInitiated: true,
      })
    );
  });

  it('returns image data without forcing a file save', async () => {
    const manager = createManager();
    const previousElectronAPI = window.electronAPI;
    window.electronAPI = {
      captureScreenshot: vi.fn(async options => ({
        success: true,
        target: options.target,
        mode: options.mode,
        format: 'png',
        mimeType: 'image/png',
        width: 320,
        height: 200,
        imageSizeBytes: 4,
        imageData: 'AAAA',
        imageDataEncoding: 'base64',
        maxImageBytes: options.maxImageBytes,
      })),
    };

    try {
      const result = await manager.captureScreenshot({
        target: 'full_application',
        returnImageData: true,
        maxImageBytes: 12345,
      });

      expect(result.success).toBe(true);
      expect(result.imageData).toBe('AAAA');
      expect(result.mimeType).toBe('image/png');
      expect(window.electronAPI.captureScreenshot).toHaveBeenCalledWith(
        expect.objectContaining({
          target: 'full_application',
          returnImageData: true,
          maxImageBytes: 12345,
          filePath: null,
          save: false,
        })
      );
    } finally {
      window.electronAPI = previousElectronAPI;
    }
  });

  it('renders the composed SVG from a data URL so the export canvas stays untainted', async () => {
    const manager = createManager();
    manager.loadImage = vi.fn().mockResolvedValue({});

    await manager.loadSvgImage('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

    expect(manager.loadImage).toHaveBeenCalledTimes(1);
    expect(manager.loadImage.mock.calls[0][0]).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
  });

  it('falls back to a blob URL when the SVG data URL cannot be loaded', async () => {
    const manager = createManager();
    manager.loadImage = vi
      .fn()
      .mockRejectedValueOnce(new Error('Unable to render screenshot image'))
      .mockResolvedValueOnce({});
    const createObjectURL = vi.fn(() => 'blob:fallback');
    const revokeObjectURL = vi.fn();
    const previousURL = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;

    try {
      await manager.loadSvgImage('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      expect(manager.loadImage).toHaveBeenNthCalledWith(2, 'blob:fallback');
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:fallback');
    } finally {
      URL.createObjectURL = previousURL.createObjectURL;
      URL.revokeObjectURL = previousURL.revokeObjectURL;
    }
  });

  it('materializes ::before content so icon glyphs survive the composition', () => {
    const manager = createManager();
    const source = document.createElement('button');
    const clone = document.createElement('button');
    const pseudoStyle = {
      display: 'inline-block',
      visibility: 'visible',
      getPropertyValue: property => (property === 'content' ? '"\uf013"' : ''),
      [Symbol.iterator]: function* () {
        yield 'content';
        yield 'font-family';
      },
    };
    const previousGetComputedStyle = window.getComputedStyle;
    window.getComputedStyle = (node, pseudo) => (pseudo ? pseudoStyle : previousGetComputedStyle(node));

    try {
      manager.inlinePseudoElement(source, clone, '::before');
    } finally {
      window.getComputedStyle = previousGetComputedStyle;
    }

    expect(clone.firstChild.textContent).toBe('\uf013');
    expect(clone.firstChild.getAttribute('style')).not.toContain('content:');
  });

  it('decodes escaped pseudo element content', () => {
    const manager = createManager();
    expect(manager.parsePseudoContent('"\\f013"')).toBe('\uf013');
    expect(manager.parsePseudoContent('none')).toBe('');
    expect(manager.parsePseudoContent('attr(data-label)')).toBe('');
  });

  it('reports visible_tracks captures as visible mode', () => {
    const manager = createManager();
    expect(manager.normalizeMode(undefined, 'visible_tracks')).toBe('visible');
    expect(manager.normalizeMode('full', 'visible_tracks')).toBe('visible');
    expect(manager.normalizeMode(undefined, 'track')).toBe('full');
  });

  it('never resolves a track to the hidden Settings tab that shares its data-track-type', () => {
    const manager = createManager();
    document.body.innerHTML = `
      <div id="settingsCenterModal" class="modal">
        <div class="settings-center-track-tabs">
          <button data-track-type="genes"></button>
          <button data-track-type="variants"></button>
        </div>
      </div>
      <div id="genomeViewer">
        <div class="gene-track" data-track-type="genes">
          <div class="track-header" data-track-type="genes"></div>
        </div>
      </div>
    `;
    const genesTrack = document.querySelector('#genomeViewer .gene-track');
    setRect(genesTrack, { left: 0, top: 10, right: 300, bottom: 110, width: 300, height: 100 });

    expect(manager.getTrackElement('genes')).toBe(genesTrack);
    expect(() => manager.getTrackElement('variants')).toThrow('Track "variants" is not displayed in the current view');
  });

  it('clips the visible capture rect to scrolling ancestors so neighbouring UI is not captured', () => {
    const manager = createManager();
    document.body.innerHTML = `
      <div id="genomeViewer" style="overflow: hidden;">
        <div class="gc-track" data-track-type="gc"></div>
      </div>
    `;
    const viewer = document.getElementById('genomeViewer');
    const track = viewer.querySelector('.gc-track');
    setRect(viewer, { left: 26, top: 227.33, right: 830.33, bottom: 390.66, width: 804.33, height: 163.33 });
    Object.defineProperty(viewer, 'clientWidth', { configurable: true, value: 802.33 });
    Object.defineProperty(viewer, 'clientHeight', { configurable: true, value: 161.33 });
    Object.defineProperty(viewer, 'clientLeft', { configurable: true, value: 1 });
    Object.defineProperty(viewer, 'clientTop', { configurable: true, value: 1 });
    setRect(track, { left: 27.33, top: 300, right: 829, bottom: 474, width: 801.67, height: 174 });

    const rect = manager.getVisibleCaptureRect(track);

    expect(rect.x).toBeCloseTo(27.33);
    expect(rect.y).toBeCloseTo(300);
    expect(rect.width).toBeCloseTo(829 - 27.33);
    // Clipped at the viewer's padding box bottom (228.33 + 161.33), not the track's 474.
    expect(rect.y + rect.height).toBeCloseTo(389.66);
  });

  it('restores every scroll position that bringing a track into view changed', async () => {
    const manager = createManager();
    document.body.innerHTML = `
      <div id="genomeViewer">
        <div class="gc-track" data-track-type="gc"></div>
      </div>
    `;
    const viewer = document.getElementById('genomeViewer');
    const track = viewer.querySelector('.gc-track');
    setRect(track, { left: 10, top: 20, right: 210, bottom: 120, width: 200, height: 100 });
    track.scrollIntoView = vi.fn(() => {
      viewer.scrollTop = 194;
    });
    let scrollTopDuringCapture = null;
    manager.captureNativeScreenshot = vi.fn(async options => {
      scrollTopDuringCapture = viewer.scrollTop;
      return { success: true, target: options.target, mode: options.mode };
    });

    await manager.captureElementScreenshot(track, { target: 'track', mode: 'visible', format: 'png' });

    expect(track.scrollIntoView).toHaveBeenCalled();
    expect(scrollTopDuringCapture).toBe(194);
    expect(viewer.scrollTop).toBe(0);
  });

  it('serializes scrolling and restoration across simultaneous track and application captures', async () => {
    const manager = createManager();
    document.body.innerHTML = '<div id="genomeViewer"><div id="first"></div><div id="second"></div></div>';
    const viewer = document.getElementById('genomeViewer');
    viewer.scrollTop = 17;
    const seen = [];
    for (const [track, offset] of [
      ['first', 110],
      ['second', 220],
    ]) {
      const element = document.getElementById(track);
      element.scrollIntoView = () => {
        viewer.scrollTop = offset;
      };
      setRect(element, { left: 5, top: 10, right: 205, bottom: 110, width: 200, height: 100 });
    }
    manager.getSnapshotElement = async (_, track) => document.getElementById(track);
    manager.invokeCapture = async () => {
      seen.push(viewer.scrollTop);
      return { success: true, imageData: 'AAAA' };
    };
    const track = trackType => manager.captureScreenshot({ target: 'track', trackType, mode: 'visible' });
    const results = await Promise.all([track('first'), track('second'), manager.captureFullApplicationScreenshot()]);
    expect(results.every(result => result.success)).toBe(true);
    expect(seen).toEqual([110, 220, 17]);
    expect(viewer.scrollTop).toBe(17);
  });

  it('restores scroll positions even when the native capture fails', async () => {
    const manager = createManager();
    document.body.innerHTML = '<div id="genomeViewer"><div class="gc-track"></div></div>';
    const viewer = document.getElementById('genomeViewer');
    const track = viewer.querySelector('.gc-track');
    setRect(track, { left: 10, top: 20, right: 210, bottom: 120, width: 200, height: 100 });
    track.scrollIntoView = vi.fn(() => {
      viewer.scrollTop = 50;
    });
    manager.captureNativeScreenshot = vi.fn().mockRejectedValue(new Error('UnknownVizError'));

    await expect(
      manager.captureElementScreenshot(track, { target: 'track', mode: 'visible', format: 'png' })
    ).rejects.toThrow('UnknownVizError');
    expect(viewer.scrollTop).toBe(0);
  });

  it('carries inner scroll offsets into the composed clone', () => {
    const manager = createManager();
    const source = document.createElement('div');
    source.innerHTML = `
      <div class="sequence-header">Header</div>
      <div id="sequenceContent"><div class="row" style="display: block;">row 1</div>loose text<span style="display: inline;">inline</span></div>
    `;
    document.body.appendChild(source);
    const content = source.querySelector('#sequenceContent');
    content.scrollTop = 400;
    content.scrollLeft = 12;

    const clone = source.cloneNode(true);
    const scrolled = manager.collectScrollOffsets(source, clone);
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0]).toMatchObject({ left: 12, top: 400 });

    const cloneContent = clone.querySelector('#sequenceContent');
    cloneContent.querySelector('.row').setAttribute('style', 'display:block;translate:none;');
    cloneContent.querySelector('span').setAttribute('style', 'display:inline;position:static;');
    manager.applyScrollOffsets(scrolled);

    expect(manager.getInlineStyleValue(cloneContent.querySelector('.row'), 'translate')).toBe('-12px -400px');
    const [, wrappedText, inlineSpan] = cloneContent.childNodes;
    expect(wrappedText.textContent).toBe('loose text');
    expect(wrappedText.getAttribute('style')).toContain('top:-400px');
    expect(manager.getInlineStyleValue(inlineSpan, 'position')).toBe('relative');
    expect(manager.getInlineStyleValue(inlineSpan, 'top')).toBe('-400px');
    expect(manager.getInlineStyleValue(inlineSpan, 'left')).toBe('-12px');
    // The header outside the scrolled container keeps its place.
    expect(clone.querySelector('.sequence-header').getAttribute('style')).toBeNull();
    source.remove();
  });

  it('composes the scroll shift with an existing translate', () => {
    const manager = createManager();
    expect(manager.composeTranslate('none', 5, 10)).toBe('-5px -10px');
    expect(manager.composeTranslate('', 0, 10)).toBe('0px -10px');
    expect(manager.composeTranslate('20px', 5, 10)).toBe('calc(20px - 5px) calc(0px - 10px)');
    expect(manager.composeTranslate('calc(50% + 2px) 4px 1px', 5, 10)).toBe(
      'calc(calc(50% + 2px) - 5px) calc(4px - 10px) 1px'
    );
  });

  it('renders composites at the device pixel ratio unless a scale is requested', () => {
    const manager = createManager();
    const previousRatio = window.devicePixelRatio;
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });
    try {
      expect(manager.resolveRenderScale(undefined, 1000 * 500, 64000000)).toBe(2);
      expect(manager.resolveRenderScale(1, 1000 * 500, 64000000)).toBe(1);
      // Shrinks toward 1x to stay within the pixel budget.
      expect(manager.resolveRenderScale(undefined, 4000 * 4000, 32000000)).toBeCloseTo(Math.sqrt(2));
      expect(manager.resolveRenderScale(undefined, 10000 * 10000, 32000000)).toBe(1);
    } finally {
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: previousRatio });
    }
  });

  it('reports the visible mode when full composition fell back to a native capture', () => {
    const manager = createManager();

    const result = manager.formatResult({ filePath: '/screenshots/track.png' }, 'track', 'full', {
      notify: false,
      fallback: 'native_visible',
    });

    expect(result.mode).toBe('visible');
    expect(result.requestedMode).toBe('full');
    expect(result.fallback).toBe('native_visible');
    expect(result.warning).toMatch(/visible part/i);
  });
});

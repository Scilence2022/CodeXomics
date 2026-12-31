import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ThemeManager from '../../src/renderer/modules/ThemeManager.js';
import CanvasSequenceRenderer from '../../src/renderer/modules/CanvasSequenceRenderer.js';
import ChatWindowCommands from '../../src/renderer/modules/chat/services/ChatWindowCommands.js';
import GeneralSettingsManager from '../../src/renderer/modules/GeneralSettingsManager.js';
import SequenceUtils from '../../src/renderer/modules/SequenceUtils.js';

describe('ThemeManager', () => {
  const root = document.documentElement;

  beforeEach(() => {
    localStorage.clear();
    root.removeAttribute('style');
    delete root.dataset.uiStyle;
    document.body.className = '';
    document.body.innerHTML = '';
  });

  it('applies the same complete palette to the genome renderer and a secondary document', () => {
    const child = document.implementation.createHTMLDocument();
    const variables = Object.keys(ThemeManager.stylePresets.default.variables);
    for (const [uiStyle, preset] of Object.entries(ThemeManager.stylePresets)) {
      const appearance = { uiStyle };
      ThemeManager.applyToDocument(document, appearance);
      ThemeManager.applyToDocument(child, appearance);
      expect(root.dataset.uiStyle).toBe(uiStyle);
      const scheme = uiStyle === 'macos-dark' ? 'dark' : 'light';
      for (const doc of [document, child]) {
        expect(doc.documentElement.dataset.theme).toBe(scheme);
        expect(doc.documentElement.style.colorScheme).toBe(scheme);
        expect(doc.body.classList.contains(`style-${uiStyle}`)).toBe(true);
        expect([...doc.body.classList].filter(name => name.startsWith('theme-'))).toEqual([`theme-${scheme}`]);
      }
      expect([...document.body.classList].filter(name => name.startsWith('style-'))).toHaveLength(1);
      for (const variable of variables) {
        expect(root.style.getPropertyValue(variable)).toBe(preset.variables[variable]);
        expect(child.documentElement.style.getPropertyValue(variable)).toBe(preset.variables[variable]);
      }
    }
    expect(ThemeManager.stylePresets.macos.variables['--bg-primary']).toBe('#ffffff');
  });

  it('places macOS Dark immediately after Light and restores the light scheme on switching back', async () => {
    const page = new DOMParser().parseFromString(readFileSync('src/renderer/index.html', 'utf8'), 'text/html');
    const light = page.querySelector('.style-preset-card[data-style="macos"]');
    expect(light.nextElementSibling.dataset.style).toBe('macos-dark');
    const manager = new ThemeManager(null, null);
    await manager.switchStyle('macos-dark');
    expect(ThemeManager.readHint()).toEqual({ uiStyle: 'macos-dark', accentColor: null });
    expect(new ThemeManager(null, null).getCurrentStyle()).toBe('macos-dark');
    expect(root.style.getPropertyValue('--bg-primary')).toBe('#1c1c1e');
    await manager.switchStyle('macos');
    expect(root.style.getPropertyValue('--bg-primary')).toBe('#ffffff');
    expect(root.style.colorScheme).toBe('light');
    expect(document.body.classList.contains('theme-dark')).toBe(false);
    expect(document.body.classList.contains('style-macos-dark')).toBe(false);
  });

  it('reports the selected color scheme when ChatBox switches or queries the style', async () => {
    vi.stubGlobal('themeManager', new ThemeManager(null, null));
    try {
      const dark = { style_name: 'macos-dark', dark_mode: true, success: true };
      expect(await ChatWindowCommands.switchUiStyle({ style_name: 'macos-dark' })).toMatchObject(dark);
      expect(await ChatWindowCommands.switchUiStyle()).toMatchObject(dark);
      expect(await ChatWindowCommands.switchUiStyle({ style_name: 'macos' })).toMatchObject({
        style_name: 'macos',
        dark_mode: false,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('offers Glacier separately from Midnight and restores the default chrome when switching back', async () => {
    const manager = new ThemeManager(null, null);
    expect(manager.getCurrentStyle()).toBe('midnight');
    await manager.switchStyle('glacier');
    expect(ThemeManager.readHint()).toEqual({ uiStyle: 'glacier', accentColor: null });
    expect(root.style.getPropertyValue('--welcome-gradient')).not.toBe(
      ThemeManager.stylePresets.midnight.variables['--welcome-gradient']
    );
    await manager.switchStyle('midnight');
    expect(root.style.getPropertyValue('--chrome-control')).toBe('rgba(255, 255, 255, 0.14)');
    expect(document.body.classList.contains('style-glacier')).toBe(false);
  });

  it('exposes the same presets in ChatBox and the theme manager', () => {
    const registry = JSON.parse(readFileSync('tools_registry/generated/tool-registry-manifest.json', 'utf8'));
    const styles = registry.toolsByName.switch_ui_style.parameters.properties.style_name.enum;
    expect([...styles].sort()).toEqual(Object.keys(ThemeManager.stylePresets).sort());
  });

  it('restores cached custom accent at startup and clears its effects when switching palettes', async () => {
    const manager = new ThemeManager(null, null);
    await manager.setAppearance({ uiStyle: 'default', accentColor: '#225588' });
    expect(root.style.getPropertyValue('--primary-rgb')).toBe('34, 85, 136');
    expect(root.style.getPropertyValue('--selection-bg')).toBe('#225588');
    expect(ThemeManager.readHint()).toEqual({ uiStyle: 'default', accentColor: '#225588' });

    await manager.switchStyle('macos');
    expect(root.style.getPropertyValue('--primary-rgb')).toBe('50, 92, 132');
    expect(root.style.getPropertyValue('--chrome-text')).toBe('var(--text-primary)');
    await manager.switchStyle('midnight');
    expect(root.style.getPropertyValue('--chrome-text')).toBe('#ffffff');
    expect(ThemeManager.readHint()).toEqual({ uiStyle: 'midnight', accentColor: null });
  });

  it('rejects corrupt or inherited style ids and ignores invalid or preset-owned accents', () => {
    expect(ThemeManager.normalize({ uiStyle: 'constructor' })).toEqual({ uiStyle: 'midnight', accentColor: null });
    expect(ThemeManager.normalize({ uiStyle: 'default', accentColor: 'red' }).accentColor).toBeNull();
    expect(ThemeManager.normalize({ uiStyle: 'macos', accentColor: '#ff0000' }).accentColor).toBeNull();
  });

  it('keeps a newer broadcast when the initial snapshot arrives late', async () => {
    let deliver;
    let resolveSnapshot;
    const ipc = {
      on: vi.fn((_channel, listener) => {
        deliver = listener;
      }),
      invoke: vi.fn(
        () =>
          new Promise(resolve => {
            resolveSnapshot = resolve;
          })
      ),
    };
    const apply = vi.fn();
    const connected = ThemeManager.connect(ipc, apply);
    deliver(null, { uiStyle: 'macos' });
    resolveSnapshot({ uiStyle: 'pastel' });
    await connected;

    expect(apply.mock.calls).toEqual([[{ uiStyle: 'macos' }]]);
  });

  it('marks the selected preset without offering a custom accent', () => {
    const page = new DOMParser().parseFromString(readFileSync('src/renderer/index.html', 'utf8'), 'text/html');
    expect(page.querySelector('#accentColor, #resetAccentColor')).toBeNull();
    const macos = page.querySelector('.style-preset-card[data-style="macos"]');
    const dynamic = page.querySelector('.style-preset-card[data-style="default"]');
    document.body.replaceChildren(macos, dynamic);
    const manager = new GeneralSettingsManager(null);
    manager.settings.uiStyle = 'macos';
    manager.updateAppearanceControls();
    expect(macos.getAttribute('aria-pressed')).toBe('true');

    manager.settings.uiStyle = 'default';
    manager.updateAppearanceControls();
    expect(macos.getAttribute('aria-pressed')).toBe('false');
    expect(dynamic.getAttribute('aria-pressed')).toBe('true');
  });

  it('previews each shipped palette independently and keeps white action text readable', async () => {
    const page = new DOMParser().parseFromString(readFileSync('src/renderer/index.html', 'utf8'), 'text/html');
    document.body.replaceChildren(page.querySelector('#stylePresetCards'));
    const manager = new ThemeManager(null, null);
    await manager.init();
    await manager.switchStyle('macos');
    for (const [key, { variables }] of Object.entries(ThemeManager.stylePresets)) {
      const card = document.querySelector(`[data-style="${key}"]`);
      expect(card.style.getPropertyValue('--preview-header')).toBe(variables['--header-gradient']);
      expect(card.style.getPropertyValue('--preview-accent')).toBe(variables['--primary-color']);
      const [red, green, blue] = variables['--button-primary-bg']
        .slice(1)
        .match(/../g)
        .map(hex => {
          const channel = Number.parseInt(hex, 16) / 255;
          return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        });
      const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      expect(1.05 / (luminance + 0.05), key).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('uses paper gray canvas automatically for macOS Dark and preserves light presets by default', async () => {
    const manager = new ThemeManager(null, null);
    await manager.switchStyle('macos-dark');
    expect(root.dataset.dataCanvas).toBe('light');
    expect(root.style.getPropertyValue('--canvas-surface')).toBe('#edf0f4');
    expect(root.style.getPropertyValue('--canvas-text')).toBe('#202935');
    expect(root.style.getPropertyValue('--canvas-a')).toBe('#ac2925');

    await manager.switchStyle('macos');
    expect(root.dataset.dataCanvas).toBe('theme');
    expect(root.style.getPropertyValue('--canvas-surface')).toBe('');
    expect(root.style.getPropertyValue('--canvas-a')).toBe('');
  });

  it('resets Data Canvas to auto when switching across light/dark schemes while preserving it within the same scheme', async () => {
    const manager = new ThemeManager(null, null);
    await manager.setAppearance({ uiStyle: 'macos-dark', dataCanvas: 'dark' });
    expect(root.dataset.dataCanvas).toBe('dark');
    expect(root.style.getPropertyValue('--canvas-surface')).toBe('#202124');
    expect(root.style.getPropertyValue('--canvas-t')).toBe('#8acbff');
    expect(ThemeManager.readHint()).toEqual({ uiStyle: 'macos-dark', accentColor: null, dataCanvas: 'dark' });

    // Switching from dark chrome (macos-dark) to a light preset must not bleed the dark canvas into light styles.
    await manager.switchStyle('macos');
    expect(manager.appearance.dataCanvas).toBe('auto');
    expect(root.dataset.dataCanvas).toBe('theme');
    expect(root.style.getPropertyValue('--canvas-surface')).toBe('');

    // Explicit Data Canvas selection on a light preset still applies and persists across light presets.
    await manager.setAppearance({ dataCanvas: 'dark' });
    expect(root.dataset.dataCanvas).toBe('dark');
    expect(root.style.getPropertyValue('--canvas-surface')).toBe('#202124');

    await manager.switchStyle('glacier');
    expect(manager.appearance.dataCanvas).toBe('dark');
    expect(root.dataset.dataCanvas).toBe('dark');
    expect(root.style.getPropertyValue('--canvas-surface')).toBe('#202124');

    await manager.setAppearance({ dataCanvas: 'light' });
    expect(root.dataset.dataCanvas).toBe('light');
    expect(root.style.getPropertyValue('--canvas-surface')).toBe('#edf0f4');

    await manager.setAppearance({ dataCanvas: 'auto' });
    expect(root.dataset.dataCanvas).toBe('theme');
    expect(ThemeManager.normalize({ uiStyle: 'macos-dark', dataCanvas: 'bogus' }).dataCanvas).toBe('auto');
  });

  it('syncs and validates the Data Canvas setting in GeneralSettingsManager', () => {
    const page = new DOMParser().parseFromString(readFileSync('src/renderer/index.html', 'utf8'), 'text/html');
    const select = page.querySelector('#dataCanvas');
    expect(select).not.toBeNull();
    expect([...select.options].map(option => option.value)).toEqual(['auto', 'light', 'dark']);

    document.body.replaceChildren(select);
    const manager = new GeneralSettingsManager(null);
    manager.settings.dataCanvas = 'dark';
    manager.updateAppearanceControls();
    expect(select.value).toBe('dark');

    expect(manager.validateSettings({ dataCanvas: 'light' }).dataCanvas).toBe('light');
    expect(manager.validateSettings({ dataCanvas: 'invalid' }).dataCanvas).toBe('auto');
  });

  it('draws CanvasSequenceRenderer bases with the active Data Canvas palette', () => {
    const fills = [];
    const ctx = {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      fillText: vi.fn(() => fills.push(ctx.fillStyle)),
      measureText: vi.fn(() => ({ width: 8, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 2 })),
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      fillStyle: '',
      font: '',
      textAlign: '',
      textBaseline: '',
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
      width: 200,
      height: 30,
      top: 0,
      left: 0,
      right: 200,
      bottom: 30,
    });
    const raf = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(() => 1);
    try {
      const renderer = new CanvasSequenceRenderer(container, 'ATGC', { start: 0, end: 4 }, { forceLetters: true });
      renderer.setupCanvas();

      ThemeManager.applyToDocument(document, { uiStyle: 'macos-dark', dataCanvas: 'auto' });
      renderer.render();
      expect(fills.splice(0)).toEqual(['#ac2925', '#0c599d', '#006449', '#894900']);

      ThemeManager.applyToDocument(document, { uiStyle: 'macos-dark', dataCanvas: 'dark' });
      renderer.render();
      expect(fills.splice(0)).toEqual(['#ff9b93', '#8acbff', '#6ee7b7', '#ffd285']);

      ThemeManager.applyToDocument(document, { uiStyle: 'macos', dataCanvas: 'auto' });
      renderer.render();
      expect(fills.splice(0)).toEqual(['#e74c3c', '#3498db', '#2ecc71', '#f39c12']);
      renderer.destroy();
    } finally {
      raf.mockRestore();
      vi.restoreAllMocks();
    }
  });

  it('maintains WCAG AA contrast for all light and dark Data Canvas text and base colors', () => {
    const luminance = hex => {
      const [r, g, b] = hex
        .slice(1)
        .match(/../g)
        .map(pair => {
          const c = Number.parseInt(pair, 16) / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a, b) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };

    for (const [mode, palette] of Object.entries(ThemeManager.CANVAS_PALETTES)) {
      for (const token of ['text', 'muted', 'a', 't', 'g', 'c']) {
        expect(contrast(palette[token], palette.surface), `${mode}.${token}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('covers critical dark-mode surfaces in macos-dark.css and data-canvas.css', () => {
    const macosDarkCss = readFileSync('src/renderer/css/themes/macos-dark.css', 'utf8');
    const dataCanvasCss = readFileSync('src/renderer/css/themes/data-canvas.css', 'utf8');

    expect(macosDarkCss).toContain(".track-header[draggable='true']:hover");
    expect(macosDarkCss).toContain('#llmChatPanel #sendChatBtn:disabled');
    expect(macosDarkCss).toContain('.llm-config-modal .modal-footer');
    expect(macosDarkCss).toContain('.track-resize-handle');
    expect(dataCanvasCss).toContain('.primer-legend-chip.strong');
    expect(dataCanvasCss).toContain('.aa-cat-hydrophobic');
    expect(dataCanvasCss).not.toMatch(/#genomeViewer\s*\{/);

    // Every selector branch in macos-dark.css must remain strictly scoped to macos-dark
    // so it cannot leak into any other UI style.
    const stripped = macosDarkCss.replace(/\/\*[\s\S]*?\*\//g, '');
    const unscoped = [];
    for (const match of stripped.matchAll(/([^{}]+)\{/g)) {
      const selector = match[1].trim().replace(/\s+/g, ' ');
      let depth = 0;
      let part = '';
      for (const ch of `${selector},`) {
        if (ch === '(' || ch === '[') depth += 1;
        else if (ch === ')' || ch === ']') depth -= 1;
        else if (ch === ',' && depth === 0) {
          const branch = part.trim();
          if (branch && !branch.includes('macos-dark')) unscoped.push(branch);
          part = '';
          continue;
        }
        part += ch;
      }
    }
    expect(unscoped).toEqual([]);
  });

  it('styles protein translation residues via CSS category classes without inline light backgrounds', () => {
    const utils = new SequenceUtils({
      currentSequence: { chr1: 'ATGAAAGATTAA' },
      currentAnnotations: { chr1: [] },
    });
    const rows = utils.createAlignedProteinRows(
      12,
      0,
      'chr1',
      [{ type: 'CDS', name: 'tet', start: 1, end: 12, strand: 1 }],
      8
    );
    expect(rows).toHaveLength(1);
    const markers = [...rows[0].querySelectorAll('.sequence-aligned-marker')];
    expect(markers.map(node => node.textContent)).toEqual(['M', 'K', 'D', '*']);
    expect(markers[0].classList.contains('aa-cat-hydrophobic')).toBe(true);
    expect(markers[1].classList.contains('aa-cat-basic')).toBe(true);
    expect(markers[2].classList.contains('aa-cat-acidic')).toBe(true);
    expect(markers[3].classList.contains('aa-cat-stop')).toBe(true);
    for (const marker of markers) {
      expect(marker.style.background).toBe('');
      expect(marker.style.color).toBe('');
      expect(marker.style.borderColor).toBe('');
    }
  });
});

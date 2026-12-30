import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const PlasmidView = require('../../src/renderer/modules/PlasmidView.js');
const FileManager = require('../../src/renderer/modules/FileManager.js');
const ExportManager = require('../../src/renderer/modules/ExportManager.js');
const SequenceUtils = require('../../src/renderer/modules/SequenceUtils.js');
const TrackRenderer = require('../../src/renderer/modules/TrackRenderer.js');

const workspaceHtml = readFileSync(require.resolve('../../src/renderer/index.html'), 'utf8');
const fixture = [
  'LOCUS       CIRCLE 24 bp DNA circular',
  'FEATURES             Location/Qualifiers',
  '     misc_feature    complement(join(21..24,1..3))',
  '                     /label="Existing label"',
  '                     /note="Primary note"',
  '                     /note="Second note"',
  '     misc_feature    REF000001.1:5..10',
  '                     /label="Remote"',
  'ORIGIN',
  '        1 acgtacgtacgtacgtacgtacgt',
  '//',
  'LOCUS       LINE 8 bp DNA linear',
  'ORIGIN',
  '        1 acgtacgt',
  '//',
].join('\n');

async function parse(data) {
  const browser = {
    populateChromosomeSelect() {},
    updateStatus() {},
    selectChromosome(chromosome) {
      this.currentChromosome = chromosome;
      this.currentPosition = { start: 0, end: this.currentSequence[chromosome].length };
    },
  };
  const loader = new FileManager(browser);
  loader.currentFile = { path: '/fixtures/sequence.gbk', data };
  loader.updateLoadedFilesList = () => {};
  await loader.parseGenBank();
  return browser;
}

function attachView(browser) {
  browser.exportManager = Object.assign(Object.create(ExportManager.prototype), { genomeBrowser: browser });
  const views = [{}, {}];
  let activeView = views[0];
  browser.viewManager = {
    getCurrentViewState: () => activeView,
    clearAllCache: vi.fn(),
  };
  Object.assign(browser, {
    showAddFeatureModal: vi.fn(),
    selectGene: vi.fn(gene => {
      browser.selectedGene = { gene, operonInfo: null };
    }),
    scheduleGeneDetailsPanelUpdate: vi.fn(),
    selectPrimer: vi.fn(),
    uiManager: { showPanel: vi.fn() },
    finalizeSequenceSelection: vi.fn(),
    clearSequenceSelection: vi.fn(),
    refreshCurrentView: vi.fn(),
    showNotification: vi.fn(),
    navigationManager: { navigateToPosition: vi.fn() },
  });
  const view = new PlasmidView(browser);
  browser.plasmidView = view;
  browser.sequenceUtils = {
    scrollToPosition: vi.fn(),
    restoreSequenceHighlight: vi.fn(),
  };
  view.refresh();
  return {
    view,
    activateView(index) {
      activeView = views[index];
      view.refresh();
    },
  };
}

const el = id => document.getElementById(id);

function pointer(target, type, clientX, clientY, extra = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY, ...extra });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  target.dispatchEvent(event);
}

describe('Plasmid view', () => {
  beforeEach(() => {
    const markup = new DOMParser().parseFromString(workspaceHtml, 'text/html');
    document.body.replaceChildren(
      markup.getElementById('plasmidModeBtn').parentElement,
      markup.getElementById('plasmidSettingsModal'),
      markup.getElementById('statisticsSection'),
      markup.getElementById('tracksSection'),
      markup.getElementById('featuresSection'),
      markup.getElementById('plasmidDisplaySection'),
      markup.getElementById('plasmidAnalysisSection'),
      markup.getElementById('genomeViewerSection'),
      markup.getElementById('sequenceDisplaySection'),
      markup.getElementById('exportDropdownMenu')
    );
  });

  it('opens an analysis panel and reports SVG cancellation and write failures to chat', async () => {
    const ChatManager = require('../../src/renderer/modules/ChatManager');
    const browser = await parse(fixture);
    const { view } = attachView(browser);
    const manager = Object.assign(Object.create(ChatManager.prototype), { app: browser });
    const open = panel => manager.executeLocalTool('open_plasmid_analysis', { panel });
    expect((await open('unknown')).success).toBe(false);
    expect((await open('digest')).success).toBe(true);
    expect(view.activeTab).toBe('digest');
    expect(browser.uiManager.showPanel).toHaveBeenCalledWith('plasmidAnalysisSection');
    const showSaveDialog = vi.fn().mockResolvedValueOnce({ canceled: true }).mockResolvedValue({ filePath: 'map.svg' });
    const writeFile = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'Write failed' })
      .mockResolvedValue({ success: true });
    vi.stubGlobal('electronAPI', { showSaveDialog, writeFile });
    try {
      const save = () => manager.executeLocalTool('export_plasmid_map', { format: 'svg' });
      expect(await save()).toMatchObject({ success: false, status: 'cancelled' });
      expect(writeFile).not.toHaveBeenCalled();
      expect(await save()).toMatchObject({ success: false, error: 'Write failed' });
      expect(await save()).toMatchObject({ success: true, action: 'saved', filePath: 'map.svg' });
      showSaveDialog.mockClear();
      expect(
        await manager.executeLocalTool('export_plasmid_map', { format: 'svg', filePath: '/tmp/view.svg' })
      ).toMatchObject({ success: true, action: 'saved', filePath: '/tmp/view.svg' });
      expect(showSaveDialog).not.toHaveBeenCalled();
      expect(writeFile.mock.calls.at(-1)[0]).toBe('/tmp/view.svg');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('places short feature names inside enzyme ticks and persists changes to track order', async () => {
    const browser = await parse(fixture);
    browser.currentSequence.CIRCLE = 'GAATTC' + 'A'.repeat(994);
    browser.currentAnnotations.CIRCLE.push({
      type: 'CDS',
      start: 400,
      end: 402,
      strand: 1,
      qualifiers: { label: 'Tiny' },
    });
    const { view } = attachView(browser);
    browser.configManager = { set: vi.fn() };
    el('plasmidModeBtn').click();
    const names = el('plasmidMapNames');
    const inline = el('plasmidMapInlineLabels');
    expect(el('plasmidLabelStyle').value).toBe('inline');
    expect(names.textContent).toContain('Tiny');
    const radius = () =>
      Number(
        names
          .querySelector('path')
          .getAttribute('d')
          .match(/A ([\d.]+)/)[1]
      );
    const enzymeRadius = () => {
      const tick = el('plasmidMapEnzymes').querySelector('line');
      return Math.hypot(tick.getAttribute('x1') - PlasmidView.CENTER_X, tick.getAttribute('y1') - PlasmidView.CENTER_Y);
    };
    expect(radius()).toBeLessThan(enzymeRadius());
    el('plasmidTrackOrderList').querySelector('button[data-track="names"][data-track-move="1"]').click();
    expect(radius()).toBeGreaterThan(enzymeRadius());
    const saved = browser.configManager.set.mock.calls.at(-1)[1];
    expect(saved.trackOrder).toEqual(['features', 'primers', 'enzymes', 'names']);
    el('plasmidResetDisplaySettings').click();
    expect(radius()).toBeLessThan(enzymeRadius());
    view.applyDisplaySettings(saved);
    expect(radius()).toBeGreaterThan(enzymeRadius());
    el('plasmidToggleLabels').click();
    expect(names.children).toHaveLength(0);
    expect(inline.children).toHaveLength(0);
  });

  it('saves, resets and restores the enzyme label layout independently of feature labels', async () => {
    const browser = await parse(fixture);
    const { view } = attachView(browser);
    browser.configManager = { set: vi.fn() };
    el('plasmidModeBtn').click();
    const layout = el('plasmidEnzymeLabelLayout');
    expect(layout.value).toBe('arc');
    layout.value = 'vertical';
    layout.dispatchEvent(new Event('change'));
    const saved = browser.configManager.set.mock.calls.at(-1)[1];
    expect(saved.enzymeLabelLayout).toBe('vertical');
    expect(saved.labelStyle).toBe('inline');
    el('plasmidResetDisplaySettings').click();
    expect(layout.value).toBe('arc');
    view.applyDisplaySettings(saved);
    expect(layout.value).toBe('vertical');
    layout.value = 'radial';
    layout.dispatchEvent(new Event('change'));
    const savedRadial = browser.configManager.set.mock.calls.at(-1)[1];
    expect(savedRadial.enzymeLabelLayout).toBe('radial');
    el('plasmidResetDisplaySettings').click();
    expect(layout.value).toBe('arc');
    view.applyDisplaySettings(savedRadial);
    expect(layout.value).toBe('radial');
  });

  it('groups co-located enzymes with interactive tspans and mirrored text in radial enzyme layout', async () => {
    const browser = await parse(fixture);
    const { view } = attachView(browser);
    el('plasmidModeBtn').click();
    // Inject two co-located enzymes on the right hemisphere and two on the left hemisphere
    view.enzymes = [
      {
        name: 'ClaI',
        pattern: 'AT^CGAT',
        overhangType: "5'_overhang",
        cuts: 1,
        isUnique: true,
        sites: [{ cutPos: 4, topCut0: 3 }],
      },
      {
        name: 'BspDI',
        pattern: 'AT^CGAT',
        overhangType: "5'_overhang",
        cuts: 1,
        isUnique: true,
        sites: [{ cutPos: 4, topCut0: 3 }],
      },
      {
        name: 'EcoRI',
        pattern: 'G^AATTC',
        overhangType: "5'_overhang",
        cuts: 1,
        isUnique: true,
        sites: [{ cutPos: 20, topCut0: 19 }],
      },
      {
        name: 'ApoI',
        pattern: 'R^AATTY',
        overhangType: "5'_overhang",
        cuts: 1,
        isUnique: true,
        sites: [{ cutPos: 20, topCut0: 19 }],
      },
    ];
    view.applyDisplaySettings({ ...view.displaySettings, enzymeLabelLayout: 'radial', showEnzymes: true, showEnzymeLabels: true });

    const callouts = [...el('plasmidMapLabels').querySelectorAll('.plasmid-callout.is-enzyme')];
    expect(callouts).toHaveLength(2);
    const texts = callouts.map(g => g.querySelector('text').textContent);
    expect(texts).toContain('BspDI - ClaI (4)');
    expect(texts).toContain('(20) ApoI - EcoRI');

    // Individual enzymes within a grouped label remain selectable via their tspan data-enzyme attributes
    const nameSpans = [...el('plasmidMapLabels').querySelectorAll('tspan.plasmid-callout-enzyme-name')];
    expect(nameSpans.map(s => s.dataset.enzyme).sort()).toEqual(['ApoI', 'BspDI', 'ClaI', 'EcoRI']);

    // None of the grouped enzyme ticks are falsely dimmed as unlabeled
    const unlabeledTicks = el('plasmidMapEnzymes').querySelectorAll('.plasmid-enzyme-tick.is-unlabeled');
    expect(unlabeledTicks).toHaveLength(0);

    // Switching back to arc layout preserves individual ungrouped enzyme labels
    view.applyDisplaySettings({ ...view.displaySettings, enzymeLabelLayout: 'arc', showEnzymes: true, showEnzymeLabels: true });
    const arcCallouts = [...el('plasmidMapLabels').querySelectorAll('.plasmid-callout.is-enzyme')];
    expect(arcCallouts).toHaveLength(4);
  });

  it('controls radial enzyme outer ring distance, updates leader nodes and viewBox, and persists/resets settings', async () => {
    const browser = await parse(fixture);
    const { view } = attachView(browser);
    browser.configManager = { set: vi.fn() };
    el('plasmidModeBtn').click();

    const radiusGroup = el('plasmidEnzymeLabelRadiusGroup');
    const radiusInput = el('plasmidEnzymeLabelRadius');
    const radiusValue = el('plasmidEnzymeLabelRadiusValue');
    const layoutSelect = el('plasmidEnzymeLabelLayout');

    // Hidden in default arc layout
    expect(radiusGroup.hidden).toBe(true);
    expect(el('plasmidMap').getAttribute('viewBox')).toBe('0 0 640 460');

    view.enzymes = [
      {
        name: 'EcoRV',
        pattern: 'GAT^ATC',
        overhangType: 'blunt',
        cuts: 1,
        isUnique: true,
        sites: [{ cutPos: 6, topCut0: 5 }],
      },
      {
        name: 'EcoRI',
        pattern: 'G^AATTC',
        overhangType: "5'_overhang",
        cuts: 1,
        isUnique: true,
        sites: [{ cutPos: 18, topCut0: 17 }],
      },
    ];

    // Switching to radial reveals the outer ring distance control
    layoutSelect.value = 'radial';
    layoutSelect.dispatchEvent(new Event('change'));
    expect(radiusGroup.hidden).toBe(false);
    expect(radiusInput.value).toBe('0');
    expect(radiusValue.textContent).toBe('0 px');

    const measureEnzyme = name => {
      const callout = [...el('plasmidMapLabels').querySelectorAll('.plasmid-callout.is-enzyme')].find(
        g => g.dataset.enzyme === name
      );
      const text = callout.querySelector('text');
      const poly = callout.querySelector('polyline');
      const pts = poly
        .getAttribute('points')
        .trim()
        .split(/\s+/)
        .map(pair => pair.split(',').map(Number));
      const x = Number(text.getAttribute('x'));
      const y = Number(text.getAttribute('y'));
      return {
        x,
        y,
        dist: Math.hypot(x - 320, y - 230),
        start: pts[0],
        end: pts[pts.length - 1],
      };
    };

    const baselineRight = measureEnzyme('EcoRV');
    const baselineLeft = measureEnzyme('EcoRI');

    // Live drag (input event) moves outer ring outward and dynamically updates leader end nodes without saving yet
    const callsBeforeInput = browser.configManager.set.mock.calls.length;
    radiusInput.value = '40';
    radiusInput.dispatchEvent(new Event('input'));
    expect(radiusValue.textContent).toBe('+40 px');
    expect(browser.configManager.set.mock.calls.length).toBe(callsBeforeInput);
    expect(el('plasmidMap').getAttribute('viewBox')).toBe('-40 -40 720 540');

    const expandedRight = measureEnzyme('EcoRV');
    const expandedLeft = measureEnzyme('EcoRI');
    expect(expandedRight.dist).toBeGreaterThan(baselineRight.dist + 25);
    expect(expandedLeft.dist).toBeGreaterThan(baselineLeft.dist + 25);
    // Start node stays pinned to tick; end node follows the shifted label position
    expect(expandedRight.start[0]).toBeCloseTo(baselineRight.start[0], 1);
    expect(expandedRight.start[1]).toBeCloseTo(baselineRight.start[1], 1);
    expect(expandedRight.end[0]).toBeCloseTo(expandedRight.x - 4, 1);
    expect(expandedRight.end[1]).toBeCloseTo(expandedRight.y, 1);
    expect(expandedLeft.end[0]).toBeCloseTo(expandedLeft.x + 4, 1);
    expect(expandedLeft.end[1]).toBeCloseTo(expandedLeft.y, 1);

    // Committing (change event) persists the setting
    radiusInput.dispatchEvent(new Event('change'));
    const saved = browser.configManager.set.mock.calls.at(-1)[1];
    expect(saved.enzymeLabelRadiusOffset).toBe(40);

    // Standalone SVG export preserves the expanded negative-origin viewBox and background rect
    const standalone = view.engine.buildStandaloneSvg(el('plasmidMap'), {}, view.figure.exportOptions());
    expect(standalone).toContain('viewBox="-40 -40 720 540"');
    expect(standalone).toContain('x="-40" y="-40" width="720" height="540"');

    // Negative offset pulls enzyme labels inward and restores standard viewBox
    radiusInput.value = '-16';
    radiusInput.dispatchEvent(new Event('change'));
    expect(radiusValue.textContent).toBe('-16 px');
    expect(el('plasmidMap').getAttribute('viewBox')).toBe('0 0 640 460');
    const compactRight = measureEnzyme('EcoRV');
    expect(compactRight.dist).toBeLessThan(baselineRight.dist);

    // Restore Defaults resets both layout and outer ring distance
    el('plasmidResetDisplaySettings').click();
    expect(radiusInput.value).toBe('0');
    expect(radiusValue.textContent).toBe('0 px');
    expect(radiusGroup.hidden).toBe(true);
    expect(el('plasmidMap').getAttribute('viewBox')).toBe('0 0 640 460');
  });

  it('labels the joined origin feature only once and can move its name to a separate track', async () => {
    const { view } = attachView(await parse(fixture));
    el('plasmidModeBtn').click();
    const inline = el('plasmidMapInlineLabels');
    const label = inline.querySelector('textPath');
    expect(label.textContent).toBe('Existing label');
    expect(label.getAttribute('startOffset')).toBe('50%');
    expect(inline.querySelector(label.getAttribute('href'))).not.toBeNull();
    expect(el('plasmidMapNames').textContent).not.toContain('Existing label');
    el('plasmidLabelStyle').value = 'track';
    el('plasmidLabelStyle').dispatchEvent(new Event('change'));
    expect(inline.children).toHaveLength(0);
    expect(el('plasmidMapNames').textContent).toContain('Existing label');
    view.applyDisplaySettings({ trackOrder: ['names', 'bad', 'names'] });
    expect(view.displaySettings.trackOrder).toEqual(['names', 'features', 'primers', 'enzymes']);
  });

  it('reveals more callouts at higher zoom and keeps the selected annotation labeled', async () => {
    const browser = await parse(fixture);
    browser.currentSequence.CIRCLE = 'A'.repeat(1000);
    browser.currentAnnotations.CIRCLE = Array.from({ length: 28 }, (_, i) => ({
      type: 'misc_feature',
      start: i * 15 + 1,
      end: i * 15 + 9,
      strand: 1,
      qualifiers: { label: 'Item ' + i },
    }));
    const { view } = attachView(browser);
    el('plasmidModeBtn').click();
    view.applyDisplaySettings({ labelStyle: 'callout' });
    const labels = () => el('plasmidMapLabels').querySelectorAll('[data-feature]');
    expect(labels()).toHaveLength(18);
    expect(el('plasmidLabelCount').hidden).toBe(false);
    view.selectFeature(view.features[27]);
    expect(el('plasmidMapLabels').querySelector('[data-feature="27"].is-selected')).not.toBeNull();
    view.setZoom(2);
    expect(labels()).toHaveLength(28);
    expect(el('plasmidLabelCount').hidden).toBe(true);
    view.setZoom(1);
    expect(labels()).toHaveLength(18);
  });

  it('switches display panels and keeps per-view map filters synchronized with the legend', async () => {
    const browser = await parse(fixture);
    const { view, activateView } = attachView(browser);
    const chip = host => el(host).querySelector('[data-plasmid-feature-type="misc_feature"]');
    expect(el('plasmidDisplaySection').hidden).toBe(true);
    el('tracksSection').style.display = 'none';
    view.setOpen(true);
    expect(el('tracksSection').hidden).toBe(true);
    expect(el('trackFeatureControls').hidden).toBe(true);
    expect(el('plasmidDisplaySection').hidden).toBe(false);
    expect(el('plasmidFeatureControls').hidden).toBe(false);
    chip('plasmidFeatureControls').click();
    expect(chip('plasmidMapLegend').getAttribute('aria-pressed')).toBe('false');
    expect(el('plasmidMapFeatures').querySelector('[data-feature]')).toBeNull();
    activateView(1);
    expect(el('tracksSection').hidden).toBe(false);
    expect(el('tracksSection').style.display).toBe('none');
    expect(el('trackFeatureControls').hidden).toBe(false);
    expect(el('sidebarShowMiscFeature').checked).toBe(true);
    view.setOpen(true);
    expect(chip('plasmidFeatureControls').getAttribute('aria-pressed')).toBe('true');
    activateView(0);
    expect(chip('plasmidFeatureControls').getAttribute('aria-pressed')).toBe('false');
    chip('plasmidMapLegend').click();
    expect(chip('plasmidFeatureControls').getAttribute('aria-pressed')).toBe('true');
    view.setFeatureVisibility(false);
    expect(chip('plasmidFeatureControls').getAttribute('aria-pressed')).toBe('false');
    view.setFeatureVisibility(true);
    expect(el('plasmidMapFeatures').querySelector('[data-feature]')).not.toBeNull();
  });

  it('hides gene features by default while keeping CDS and manual toggles available', async () => {
    const browser = await parse(fixture);
    browser.currentSequence.CIRCLE = 'GAATTC' + 'A'.repeat(3994);
    browser.currentAnnotations.CIRCLE = [
      { type: 'gene', start: 1, end: 60, strand: 1, qualifiers: { gene: 'bla', label: 'bla' } },
      { type: 'CDS', start: 1, end: 60, strand: 1, qualifiers: { gene: 'bla', label: 'bla' } },
      { type: 'rRNA', start: 100, end: 200, strand: -1, qualifiers: { label: 'rrn' } },
    ];
    const { view, activateView } = attachView(browser);
    el('plasmidModeBtn').click();
    const geneChip = host => el(host).querySelector('[data-plasmid-feature-type="gene"]');
    const renderedTypes = () =>
      [...el('plasmidMapFeatures').querySelectorAll('[data-feature]')].map(
        node => view.features[Number(node.dataset.feature)].type
      );

    expect(view.hiddenFeatureTypes.has('gene')).toBe(true);
    expect(geneChip('plasmidMapLegend').getAttribute('aria-pressed')).toBe('false');
    expect(renderedTypes()).toEqual(expect.arrayContaining(['CDS', 'rRNA']));
    expect(renderedTypes()).not.toContain('gene');

    activateView(1);
    expect(view.hiddenFeatureTypes.has('gene')).toBe(true);
    activateView(0);
    expect(view.hiddenFeatureTypes.has('gene')).toBe(true);

    geneChip('plasmidMapLegend').click();
    expect(view.hiddenFeatureTypes.has('gene')).toBe(false);
    expect(renderedTypes()).toContain('gene');

    view.setFeatureVisibility(false);
    view.setFeatureVisibility(true);
    expect(view.hiddenFeatureTypes.has('gene')).toBe(false);
  });

  it('cycles through live matches, reveals hidden types and clears highlighting', async () => {
    const browser = await parse(fixture);
    browser.currentAnnotations.CIRCLE = Array.from({ length: 8 }, (_, i) => ({
      type: 'type_' + i,
      start: 1 + i * 3,
      end: 2 + i * 3,
      strand: 1,
      qualifiers: { label: 'Item ' + i, note: i > 5 ? 'shared' : 'other' },
    }));
    const { view } = attachView(browser);
    el('plasmidModeBtn').click();
    expect(el('plasmidTypeFilters').children).toHaveLength(9);
    el('plasmidTypeFilters').lastElementChild.click();
    expect(view.matches).toHaveLength(1);
    el('plasmidTypeFilters').firstElementChild.click();
    const input = el('plasmidFeatureSearch');
    input.value = 'SHARED';
    input.dispatchEvent(new Event('input'));
    expect(el('plasmidMapFeatures').querySelectorAll('.is-match')).toHaveLength(2);
    expect(el('plasmidMapFeatures').querySelectorAll('.is-muted')).toHaveLength(6);
    el('plasmidMapLegend').querySelector('[data-plasmid-feature-type="type_7"]').click();
    el('plasmidAutoZoom').click();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    expect(view.selectedFeature).toBe(view.features[7].feature);
    expect(view.hiddenFeatureTypes.has('type_7')).toBe(false);
    expect(
      el('plasmidFeatureControls').querySelector('[data-plasmid-feature-type="type_7"]').getAttribute('aria-pressed')
    ).toBe('true');
    expect(view.zoom).toBe(1.5);
    expect(el('plasmidMatches').textContent).toBe('2 / 2');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(view.selectedFeature).toBe(view.features[6].feature);
    input.value = 'absent';
    input.dispatchEvent(new Event('input'));
    expect(el('plasmidNext').disabled).toBe(true);
    input.value = '';
    input.dispatchEvent(new Event('input'));
    expect(el('plasmidMap').querySelector('.is-muted, .is-match')).toBeNull();
  });

  it('restores figure presets and record-specific edits without changing annotations', async () => {
    const browser = await parse(fixture);
    const saved = {};
    browser.configManager = {
      waitForInit: async () => {},
      get: key => saved[key],
      set: (key, value) => {
        saved[key] = structuredClone(value);
      },
    };
    const { view } = attachView(browser);
    await browser.configManager.waitForInit();
    el('plasmidModeBtn').click();
    const change = (id, value, event = 'change') => {
      el(id).value = value;
      el(id).dispatchEvent(new Event(event));
    };
    change('plasmidPreset', 'paper');
    expect(view.showHints).toBe(false);
    change('plasmidPresetName', 'My style', 'input');
    el('plasmidSavePreset').click();
    change('plasmidPreset', 'explore');
    change('plasmidPreset', '0');
    expect(view.figure.options.Scale).toBe('4');
    expect(view.showHints).toBe(false);
    const entry = view.features[0];
    const original = JSON.stringify(entry.feature);
    view.focusFeature(entry);
    change('plasmidLabelStyle', 'callout');
    const leader = () => el('plasmidMapLabels').querySelector('[data-feature] polyline').getAttribute('points');
    const before = leader();
    change('plasmidDy', '40', 'input');
    expect(leader()).not.toBe(before);
    change('plasmidInk', '#123abc', 'input');
    change('plasmidTitle', 'My figure', 'input');
    expect(el('plasmidMapName').textContent).toBe('My figure');
    expect(view.getFeaturePaint(entry).fill).toBe('#123abc');
    expect(JSON.stringify(entry.feature)).toBe(original);
    view.figure.load(saved.plasmidFigures);
    view.figure.useRecord('CIRCLE', 'T'.repeat(24));
    expect(view.figure.style(entry)).toEqual({});
    view.figure.useRecord('CIRCLE', browser.currentSequence.CIRCLE);
    expect(view.figure.style(entry).Ink).toBe('#123abc');
    el('plasmidClearStyle').click();
    expect(view.figure.style(entry)).toEqual({});
    el('plasmidPreset').value = '0';
    el('plasmidPreset').dispatchEvent(new Event('change'));
    el('plasmidDeletePreset').click();
    expect(saved.plasmidFigures.presets).toHaveLength(0);
  });

  it('sizes the figure key and removes transient styles and backgrounds from transparent exports', async () => {
    const { view } = attachView(await parse(fixture));
    el('plasmidModeBtn').click();
    view.focusFeature(view.features[0]);
    Object.assign(view.figure.options, { Background: 'transparent', Key: 'right' });
    const options = view.figure.exportOptions();
    const content = view.engine.buildStandaloneSvg(el('plasmidMap'), options.theme, options);
    const doc = new DOMParser().parseFromString(content, 'image/svg+xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    expect(doc.documentElement.getAttribute('viewBox')).toBe('0 0 820 460');
    expect(doc.querySelector('svg > rect, .is-selected')).toBeNull();
    expect(doc.querySelector('.figure-key text').textContent).toBe('misc_feature');
    expect(el('plasmidMap').querySelector('.is-selected')).not.toBeNull();
    view.figure.options.Key = 'bottom';
    expect(view.figure.exportOptions().height).toBe(482);
  });

  it.each(['promoter', 'terminator'])('orients %s stems toward the backbone on both strands in exports', async type => {
    const browser = await parse(fixture);
    browser.currentSequence.CIRCLE = 'A'.repeat(4361);
    browser.currentAnnotations.CIRCLE = [1, -1].map(strand => ({ type, strand, start: 1, end: 1 }));
    const { view } = attachView(browser);
    el('plasmidModeBtn').click();
    const options = view.figure.exportOptions();
    const svg = view.engine.buildStandaloneSvg(el('plasmidMap'), options.theme, options);
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const backbone = doc.querySelector('#plasmidBackbone');
    const cx = Number(backbone.getAttribute('cx'));
    const cy = Number(backbone.getAttribute('cy'));
    for (const entry of view.features) {
      const lane = view._laneLayout.laneMap.get(entry.index);
      const path = doc.querySelector(`.plasmid-${entry.direction}.gene-${type} path`).getAttribute('d');
      const [, x, y] = path.match(/^M ([\d.-]+),([\d.-]+)/);
      const radius = Math.hypot(x - cx, y - cy);
      // The promoter starts at its foot, the terminator at its cap.
      const side = type === 'promoter' ? -1 : 1;
      expect((radius - lane.midR) * entry.strand * side).toBeGreaterThan(1);
      if (type === 'promoter') {
        const paths = doc.querySelectorAll(`.plasmid-${entry.direction}.gene-promoter path`);
        expect(paths).toHaveLength(1);
        const head = paths[0];
        expect(head.getAttribute('stroke')).toBe('none');
        expect(path).toContain(' A ');
        const [, tx, ty] = [...path.matchAll(/L ([\d.-]+),([\d.-]+)/g)][2];
        expect((tx - cx) * entry.strand).toBeGreaterThan(6);
        expect((Math.hypot(tx - cx, ty - cy) - lane.midR) * entry.strand).toBeGreaterThan(0.5);
      }
    }
  });

  it('separates nearby short reverse promoters across the origin', async () => {
    const browser = await parse(fixture);
    browser.currentSequence.CIRCLE = 'A'.repeat(4361);
    browser.currentAnnotations.CIRCLE = [15, 4346].map(start => ({ type: 'promoter', strand: -1, start, end: start }));
    const { view } = attachView(browser);
    el('plasmidModeBtn').click();
    const { laneMap } = view._laneLayout;
    expect(laneMap.get(0).lane).not.toBe(laneMap.get(1).lane);
  });

  it('maps both sides of a reverse cross-origin feature to the matching linear intervals', async () => {
    const browser = await parse(fixture);
    browser.currentPosition = { start: 7, end: 12 };
    const { view, activateView } = attachView(browser);
    el('plasmidModeBtn').click();
    expect(el('plasmidTopologyControl').hidden).toBe(true);

    const glyph = el('plasmidMapFeatures').querySelector('.plasmid-feature');
    expect(glyph.classList.contains('plasmid-reverse')).toBe(true);
    expect(glyph.classList.contains('gene-comment')).toBe(true);
    expect(el('plasmidMapFeatures').querySelectorAll('.plasmid-feature')).toHaveLength(1);
    glyph.querySelector('[data-segment="1"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(browser.sequenceUtils.scrollToPosition).toHaveBeenLastCalledWith(0, 'instant');
    expect(browser.navigationManager.navigateToPosition).not.toHaveBeenCalled();
    expect(browser.currentPosition).toEqual({ start: 7, end: 12 });
    const feature = browser.currentAnnotations.CIRCLE[0];
    expect(browser.selectGene).toHaveBeenCalledWith(feature);
    expect(browser.scheduleGeneDetailsPanelUpdate).toHaveBeenCalledWith(feature);
    const entry = view.getFeatureEntry(feature);
    expect(entry.feature.genbankLocation || entry.feature.location).toBe('complement(join(21..24,1..3))');
    view.navigateToSegment(entry.segments[0]);
    expect(browser.sequenceUtils.scrollToPosition).toHaveBeenLastCalledWith(20, 'instant');
    expect(browser.finalizeSequenceSelection).toHaveBeenLastCalledWith(
      { chromosome: 'CIRCLE', position: 21, displayPosition: 20 },
      { chromosome: 'CIRCLE', position: 24, displayPosition: 23 }
    );

    activateView(1);
    expect(el('plasmidView').hidden).toBe(true);
    expect(el('genomeViewer').hidden).toBe(false);
    activateView(0);
    expect(el('plasmidView').hidden).toBe(false);
    expect(el('genomeViewer').hidden).toBe(true);
    browser.selectChromosome('LINE');
    view.refresh();
    expect(el('plasmidView').hidden).toBe(true);
    expect(el('genomeViewer').hidden).toBe(false);
  });

  it('switches between genome and plasmid browsing from the toolbar', async () => {
    const browser = await parse(fixture);
    browser.currentPosition = { start: 5, end: 10 };
    const { view } = attachView(browser);
    const sequenceUtils = new SequenceUtils(browser);
    const render = vi.spyOn(sequenceUtils, 'displayDetailedSequence').mockImplementation(() => {});
    el('sequenceDisplaySection').style.display = '';
    expect(el('plasmidModeBtn').getAttribute('aria-pressed')).toBe('false');
    expect(el('plasmidModeBtn').disabled).toBe(false);

    el('plasmidModeBtn').click();
    expect(el('plasmidView').hidden).toBe(false);
    expect(el('genomeViewer').hidden).toBe(true);
    expect(el('plasmidModeBtn').getAttribute('aria-pressed')).toBe('true');
    expect(browser.uiManager.showPanel).toHaveBeenCalledWith('plasmidDisplaySection');

    expect(el('plasmidRecordStat').textContent).toBe('CIRCLE');
    expect(el('plasmidStatistics').hidden).toBe(false);
    sequenceUtils.displayEnhancedSequence('CIRCLE', browser.currentSequence.CIRCLE);
    expect(render).toHaveBeenLastCalledWith('CIRCLE', browser.currentSequence.CIRCLE, 0, 24);

    el('plasmidModeBtn').click();
    expect(el('plasmidView').hidden).toBe(true);
    expect(el('genomeViewer').hidden).toBe(false);
    expect(el('plasmidModeBtn').getAttribute('aria-pressed')).toBe('false');
    expect(el('plasmidStatistics').hidden).toBe(true);
    sequenceUtils.displayEnhancedSequence('CIRCLE', browser.currentSequence.CIRCLE);
    expect(render).toHaveBeenLastCalledWith('CIRCLE', browser.currentSequence.CIRCLE, 5, 10);

    browser.selectChromosome('LINE');
    view.refresh();
    expect(el('plasmidModeBtn').disabled).toBe(true);
  });

  it('confirms large records before rendering and honors cancellation', () => {
    const length = PlasmidView.LARGE_SEQUENCE_LENGTH + 1;
    const browser = {
      currentSequence: { LARGE: 'A'.repeat(length), SMALL: 'ACGT' },
      currentChromosome: 'SMALL',
      currentPosition: { start: 0, end: 4 },
    };
    const { view } = attachView(browser);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    try {
      el('plasmidModeBtn').click();
      expect(confirm).not.toHaveBeenCalled();
      browser.currentChromosome = 'LARGE';
      view.refresh();
      expect(confirm).not.toHaveBeenCalled();
      expect(view.needsLargeRecordApproval).toBe(true);
      el('plasmidModeBtn').click();
      expect(confirm).toHaveBeenCalledOnce();
      expect(el('plasmidView').hidden).toBe(true);
      expect(view.getSequenceViewRange('LARGE')).toBeNull();
      expect(browser.refreshCurrentView).toHaveBeenCalledOnce();

      el('plasmidModeBtn').click();
      view.refresh();
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(view.getSequenceViewRange('LARGE')).toEqual({ start: 0, end: length });
    } finally {
      confirm.mockRestore();
    }
  });

  it('zooms on unmodified wheel input, pans from empty space, and resets from the header', async () => {
    const browser = await parse(fixture);
    const { view } = attachView(browser);
    el('plasmidModeBtn').click();
    const map = el('plasmidMap');
    const surface = map.closest('.plasmid-map-stage');
    vi.spyOn(map, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 640, height: 460 });
    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100, clientX: 100, clientY: 80 });
    const beforeZoom = view._clientToSvgPoint(100, 80);
    map.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(el('plasmidZoomReset').textContent).toBe('110%');
    expect(view._clientToSvgPoint(100, 80)).toEqual(beforeZoom);

    map.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 20, clientX: 100, clientY: 80 }));
    expect(view.zoom).toBe(1.08);
    const beforePan = { ...view.pan };
    pointer(el('plasmidMapFeatures').querySelector('path'), 'pointerdown', 100, 80);
    pointer(surface, 'pointermove', 140, 105);
    expect(view.pan).toEqual(beforePan);
    pointer(map, 'pointerdown', 100, 80);
    pointer(surface, 'pointermove', 140, 105);
    expect(view.pan).toEqual({ x: beforePan.x + 40, y: beforePan.y + 25 });
    expect(surface.classList.contains('is-panning')).toBe(true);
    pointer(surface, 'pointercancel', 140, 105);
    expect(surface.classList.contains('is-panning')).toBe(false);

    el('plasmidMapRotateCW').click();
    el('plasmidMapZoomOut').click();
    expect(el('plasmidRotateReset').textContent).toBe('45°');
    expect(el('plasmidZoomReset').textContent).toBe('83%');
    el('plasmidMapReset').click();
    expect(el('plasmidRotateReset').textContent).toBe('0°');
    expect(el('plasmidMapStage').hasAttribute('transform')).toBe(false);
  });

  it('edits map zoom and rotation in place and restores cancelled or invalid edits', async () => {
    const { view } = attachView(await parse(fixture));
    el('plasmidModeBtn').click();
    const zoom = el('plasmidMapZoomInput');
    const rotation = el('plasmidMapRotateInput');
    zoom.focus();
    expect(zoom.value).toBe('100');
    expect(zoom.selectionEnd - zoom.selectionStart).toBe(3);
    zoom.value = '160';
    zoom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(view.zoom).toBe(1.6);
    expect(zoom.value).toBe('160%');
    expect(el('plasmidZoomReset').textContent).toBe('160%');
    rotation.focus();
    rotation.value = '-30°';
    rotation.blur();
    expect(view.rotationDeg).toBe(330);
    expect(rotation.value).toBe('330°');
    expect(el('plasmidRotateReset').textContent).toBe('330°');
    rotation.focus();
    rotation.value = '42';
    rotation.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(rotation.value).toBe('330°');
    for (const text of ['', 'bad', '45x']) {
      zoom.focus();
      zoom.value = text;
      zoom.blur();
      expect(zoom.value).toBe('160%');
    }
    zoom.focus();
    zoom.value = '300%';
    zoom.blur();
    expect(zoom.value).toBe('225%');
    el('plasmidMapReset').click();
    expect(zoom.value).toBe('100%');
    expect(rotation.value).toBe('0°');
  });

  it('keeps both toolbars in sync and limits keyboard navigation to the map', async () => {
    const { view } = attachView(await parse(fixture));
    el('plasmidModeBtn').click();
    const map = el('plasmidMap');
    const key = (key, options = {}) =>
      map.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
    expect(map.tabIndex).toBe(0);
    expect(key('+', { ctrlKey: true })).toBe(true);
    expect(view.zoom).toBe(1);
    expect(key('+')).toBe(false);
    key('[');
    key('ArrowRight');
    expect(view.pan.x).toBeGreaterThan(0);
    expect(el('plasmidMapRotateInput').value).toBe('315°');
    expect(el('plasmidMapZoomInput').value).toBe('125%');
    el('plasmidZoomReset').click();
    expect(view.pan.x).toBe(0);
    expect(el('plasmidZoomReset').textContent).toBe('100%');
    expect(view.rotationDeg).toBe(315);
    view.setZoom(5);
    expect(el('plasmidMapZoomIn').disabled).toBe(true);
    expect(el('plasmidZoomIn').disabled).toBe(true);
    el('plasmidRotateReset').click();
    expect(view.rotationDeg).toBe(0);
    expect(view.zoom).toBe(2.25);
    view.setZoom(0);
    expect(el('plasmidMapZoomOut').disabled).toBe(true);
    expect(el('plasmidZoomOut').disabled).toBe(true);
    key(']');
    key('Home');
    expect(view.zoom).toBe(1);
    expect(view.rotationDeg).toBe(0);
    expect(el('plasmidMapZoomOut').disabled).toBe(false);
  });

  it('batches rotation redraws, flushes on release and clears interrupted gestures', async () => {
    const { view } = attachView(await parse(fixture));
    el('plasmidModeBtn').click();
    const map = el('plasmidMap');
    const surface = map.closest('.plasmid-map-stage');
    vi.spyOn(map, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 640, height: 460 });
    const render = vi.spyOn(view, 'renderMapLayers');
    const frame = vi.fn(() => 17);
    const cancel = vi.fn();
    vi.stubGlobal('requestAnimationFrame', frame);
    vi.stubGlobal('cancelAnimationFrame', cancel);
    try {
      pointer(map, 'pointerdown', 320, 100, { shiftKey: true });
      pointer(surface, 'pointermove', 450, 230);
      pointer(surface, 'pointermove', 320, 360);
      expect(frame).toHaveBeenCalledOnce();
      expect(render).not.toHaveBeenCalled();
      expect(el('plasmidMapRotateInput').value).toBe('180°');
      frame.mock.calls[0][0]();
      expect(render).toHaveBeenCalledOnce();
      pointer(surface, 'pointermove', 190, 230);
      pointer(surface, 'pointerup', 190, 230);
      expect(cancel).toHaveBeenCalledWith(17);
      expect(render).toHaveBeenCalledTimes(2);
      expect(view.rotationDeg).toBe(270);
      pointer(map, 'pointerdown', 50, 50);
      expect(surface.classList.contains('is-panning')).toBe(true);
      el('plasmidModeBtn').click();
      expect(surface.classList.contains('is-panning')).toBe(false);
      expect(view._mapPan).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rotates around the plasmid center on Shift+drag without panning or selecting backbone', async () => {
    const browser = await parse(fixture);
    const { view } = attachView(browser);
    el('plasmidModeBtn').click();
    const map = el('plasmidMap');
    const surface = map.closest('.plasmid-map-stage');
    const backbone = el('plasmidBackboneHit');
    vi.spyOn(map, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 640, height: 460 });

    const { CENTER_X: cx, CENTER_Y: cy, BACKBONE_R: r } = PlasmidView;
    const beforePan = { ...view.pan };

    // Shift+drag from 12 o'clock (cx, cy - r) clockwise to 3 o'clock (cx + r, cy) -> +90°
    pointer(backbone, 'pointerdown', cx, cy - r, { shiftKey: true });
    expect(surface.classList.contains('is-rotating')).toBe(true);
    expect(view._dragState).toBeNull();

    pointer(surface, 'pointermove', cx + r, cy, { shiftKey: true });
    expect(view.rotationDeg).toBeCloseTo(90, 1);
    expect(el('plasmidRotateReset').textContent).toBe('90°');
    expect(el('plasmidHoverCoord').textContent).toBe('90°');
    expect(view.pan).toEqual(beforePan);

    pointer(surface, 'pointerup', cx + r, cy, { shiftKey: true });
    expect(surface.classList.contains('is-rotating')).toBe(false);
    expect(el('plasmidHoverCoord').hidden).toBe(true);
  });

  it.each([
    [23, 3],
    [3, 23],
  ])('keeps a drag from %i to %i aligned across base 1', async (start, end) => {
    const browser = await parse(fixture);
    const { view } = attachView(browser);
    browser.trackRenderer = new TrackRenderer(browser);
    browser.applyManualSequenceSelection = selection => {
      browser.currentSequenceSelection = selection;
      view.updateSelectionOverlay();
    };
    el('plasmidModeBtn').click();
    view.setRotation(45);
    view.setZoom(1.5);
    vi.spyOn(el('plasmidMap'), 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 640, height: 460 });
    const ring = el('plasmidBackboneHit');
    const send = (type, base) => {
      const { CENTER_X: cx, CENTER_Y: cy, BACKBONE_R: radius } = PlasmidView;
      const angle = view.engine.baseToAngle(base - 0.5, 24, 45);
      const { x, y } = view.engine.polarToCartesian(cx, cy, radius * 1.5, angle);
      pointer(ring, type, x, y);
    };
    send('pointermove', start);
    expect(el('plasmidHoverCoord').textContent).toBe(`${start} bp`);
    expect(el('plasmidBackboneCursor').getAttribute('d')).toContain(' L ');
    send('pointerdown', start);
    send('pointermove', end);
    const arc = el('plasmidSelectionArc');
    const preview = arc.getAttribute('d');
    expect(preview).toContain('A 138,138 0 0 1');
    expect(el('plasmidSelectionBounds').getAttribute('d').match(/M /g)).toHaveLength(2);
    send('pointerup', end);
    expect(arc.getAttribute('d')).toBe(preview);
    expect(browser.currentSequenceSelection).toMatchObject({
      length: 5,
      wrapsOrigin: true,
      segments: [
        { start: 23, end: 24 },
        { start: 1, end: 3 },
      ],
    });
    expect(browser.sequenceUtils.scrollToPosition).toHaveBeenLastCalledWith(start - 1, 'instant');
    expect(browser.navigationManager.navigateToPosition).not.toHaveBeenCalled();

    send('pointerdown', start);
    send('pointermove', 12);
    send('pointercancel', 12);
    expect(arc.getAttribute('d')).toBe(preview);
    expect(el('plasmidBackboneCursor').getAttribute('d')).toBe('');
  });

  it('restores saved map display options and saves live changes and resets', async () => {
    const browser = await parse(fixture);
    browser.configManager = {
      waitForInit: vi.fn().mockResolvedValue(),
      get: vi.fn().mockReturnValue({
        showCenter: false,
        showViewport: false,
        colorMode: 'strand',
        selectionStyle: 'minimal',
      }),
      set: vi.fn(),
    };
    attachView(browser);
    await browser.configManager.waitForInit();
    el('plasmidModeBtn').click();

    expect(el('plasmidColorMode').value).toBe('strand');
    expect(el('plasmidSelectionStyle').value).toBe('minimal');
    expect(el('plasmidSelectionOverlay').getAttribute('data-selection-style')).toBe('minimal');
    expect(el('plasmidInsertionStyle').value).toBe('loop');
    expect(el('plasmidMapName').textContent).toBe('');
    expect(el('plasmidViewportArc')).toBeNull();
    expect(browser.configManager.set).not.toHaveBeenCalled();

    el('plasmidToggleCenter').click();
    expect(el('plasmidMapName').textContent).toBe('CIRCLE');
    expect(browser.configManager.set).toHaveBeenLastCalledWith(
      'plasmidDisplay',
      expect.objectContaining({ showCenter: true, colorMode: 'strand' })
    );
    expect(browser.configManager.set.mock.lastCall[1]).not.toHaveProperty('showViewport');

    el('plasmidResetDisplaySettings').click();
    expect(el('plasmidColorMode').value).toBe('type');
    expect(el('plasmidSelectionStyle').value).toBe('solid');
    expect(el('plasmidSelectionOverlay').getAttribute('data-selection-style')).toBe('solid');
    expect(el('plasmidInsertionStyle').value).toBe('loop');
    expect(browser.configManager.set).toHaveBeenLastCalledWith(
      'plasmidDisplay',
      expect.objectContaining({ showCenter: true, colorMode: 'type', selectionStyle: 'solid', insertionStyle: 'loop' })
    );
  });

  it('uses the same operon and custom annotation colors as the Sequence Track indicator', async () => {
    const browser = await parse(fixture);
    const gene = { type: 'CDS', start: 4, end: 13, strand: 1, qualifiers: {} };
    browser.currentAnnotations.CIRCLE = [gene];
    const { view } = attachView(browser);
    const operons = [{ name: 'example' }];
    browser.detectOperons = vi.fn(() => operons);
    browser.getGeneOperonInfo = vi.fn(() => ({ color: '#123456' }));
    browser.sequenceUtils = new SequenceUtils(browser);
    el('plasmidModeBtn').click();

    const mapColor = () => el('plasmidMapFeatures').querySelector('path').getAttribute('fill');
    const indicator = () => browser.sequenceUtils.createGeneIndicator(gene, 0, 24, 10, 8, operons);
    expect(mapColor()).toBe('#123456');
    expect(indicator()).toContain('fill="#123456"');

    gene.qualifiers.ApEinfo_fwdcolor = ['#f80'];
    view.refresh(true);
    expect(mapColor()).toBe('#ff8800');
    expect(indicator()).toContain('fill="#ff8800"');
    el('plasmidColorMode').value = 'strand';
    el('plasmidColorMode').dispatchEvent(new Event('change'));
    expect(mapColor()).toBe('#3b82f6');
  });

  it('opens and synchronizes the SnapGene-style enzyme set menu, shortcuts, and dialogs from the footer', async () => {
    const browser = await parse(fixture);
    const saved = {};
    browser.configManager = {
      waitForInit: vi.fn().mockResolvedValue(),
      get: vi.fn((key, fallback) => (key in saved ? saved[key] : fallback)),
      set: vi.fn((key, val) => {
        saved[key] = val;
      }),
    };
    const { view } = attachView(browser);
    const mockFind = vi
      .spyOn(view.engine, 'findCircularRestrictionSites')
      .mockImplementation((_seq, { preset, maxCuts, includeZeroCuts, specificEnzymes }) => {
        const all = [
          {
            name: 'EcoRI',
            recognition: 'GAATTC',
            pattern: 'G^AATTC',
            overhangType: "5'_overhang",
            cuts: 1,
            isUnique: true,
            sites: [{ topCut0: 1, cutPos: 2 }],
            enzyme: { suppliers: ['New England Biolabs'] },
          },
          {
            name: 'BamHI',
            recognition: 'GGATCC',
            pattern: 'G^GATCC',
            overhangType: "5'_overhang",
            cuts: 2,
            isUnique: false,
            sites: [
              { topCut0: 4, cutPos: 5 },
              { topCut0: 12, cutPos: 13 },
            ],
            enzyme: { suppliers: ['New England Biolabs', 'Thermo Fisher Scientific'] },
          },
          {
            name: 'NotI',
            recognition: 'GCGGCCGC',
            pattern: 'GC^GGCCGC',
            overhangType: "5'_overhang",
            cuts: 0,
            isUnique: false,
            sites: [],
            enzyme: { suppliers: ['New England Biolabs'] },
          },
          {
            name: 'BsaI',
            recognition: 'GGTCTC',
            pattern: 'GGTCTC (1/5)',
            overhangType: "5'_overhang",
            cuts: 4,
            isUnique: false,
            sites: [
              { topCut0: 1, cutPos: 2 },
              { topCut0: 6, cutPos: 7 },
              { topCut0: 11, cutPos: 12 },
              { topCut0: 16, cutPos: 17 },
            ],
            enzyme: { suppliers: ['New England Biolabs'] },
          },
        ];
        if (Array.isArray(specificEnzymes) && specificEnzymes.length) {
          const wanted = new Set(specificEnzymes);
          return all.filter(e => wanted.has(e.name) && (includeZeroCuts || e.cuts > 0));
        }
        return all.filter(e => {
          if (e.cuts === 0 && !includeZeroCuts) return false;
          if (preset === 'type-iis') return e.name === 'BsaI';
          if (maxCuts && e.cuts > maxCuts) return false;
          return true;
        });
      });
    try {
      el('plasmidModeBtn').click();
      const layer = el('plasmidLegendEnzymes');
      const popup = el('plasmidEnzymeFilterPopover');
      const menuList = el('plasmidEnzymeMenuList');
      popup.showPopover = vi.fn();
      popup.hidePopover = vi.fn();
      const setBtn = id => menuList.querySelector(`[data-enzyme-set="${id}"]`);
      const actionBtn = action => menuList.querySelector(`[data-enzyme-action="${action}"]`);
      const visibleCuts = () => [...el('plasmidMapEnzymes').querySelectorAll('line')].map(line => line.dataset.enzyme);

      // Verify all 5 menu groups separated by 4 dividers and default Unique Cutters check
      expect(menuList.querySelectorAll('[role="separator"]')).toHaveLength(4);
      expect(setBtn('unique-cutters')?.getAttribute('aria-checked')).toBe('true');
      expect(setBtn('all-commercial')?.textContent).toContain('All Commercial');
      expect(setBtn('nonredundant-commercial')?.textContent).toContain('Nonredundant Commercial');
      expect(setBtn('neb')?.textContent).toContain('New England Biolabs');
      expect(setBtn('thermo-fisher')?.textContent).toContain('Thermo Fisher (Fermentas)');
      expect(setBtn('nicking')?.textContent).toContain('(12)');
      expect(visibleCuts()).toEqual(['EcoRI']);

      // Toggle off enzymes, then right-click to open popover and pick Unique & Dual Cutters
      layer.click();
      expect(layer.getAttribute('aria-pressed')).toBe('false');
      expect(visibleCuts()).toEqual([]);
      layer.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
      expect(popup.showPopover).toHaveBeenCalledOnce();
      setBtn('unique-dual').click();
      expect(layer.getAttribute('aria-pressed')).toBe('true');
      expect(el('plasmidEnzymeMaxCuts').value).toBe('up-to-2');
      expect(setBtn('unique-dual')?.getAttribute('aria-checked')).toBe('true');
      expect(visibleCuts()).toEqual(['EcoRI', 'BamHI', 'BamHI']);

      // Sidebar cut filter change syncs cleanly
      el('plasmidEnzymeMaxCuts').value = '4+';
      el('plasmidEnzymeMaxCuts').dispatchEvent(new Event('change'));
      expect(visibleCuts()).toEqual(['BsaI', 'BsaI', 'BsaI', 'BsaI']);

      // Keyboard shortcut switches to Type IIS Enzymes (Ctrl+Alt+8 on non-Mac)
      document.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'Digit8', ctrlKey: true, altKey: true, bubbles: true })
      );
      expect(view.enzymeSet).toBe('type-iis');
      expect(setBtn('type-iis')?.getAttribute('aria-checked')).toBe('true');

      // Choose Enzymes... dialog applies custom selection
      actionBtn('choose').click();
      expect(el('plasmidChooseEnzymesDialog').hasAttribute('open')).toBe(true);
      el('plasmidChooseClearAll').click();
      const bamCheckbox = el('plasmidChooseEnzymeList').querySelector('input[value="BamHI"]');
      bamCheckbox.checked = true;
      bamCheckbox.dispatchEvent(new Event('change'));
      el('plasmidChooseApplyBtn').click();
      expect(view.enzymeSet).toBe('custom');
      expect(visibleCuts()).toEqual(['BamHI', 'BamHI']);
      expect(actionBtn('choose')?.getAttribute('aria-checked')).toBe('true');
      expect(actionBtn('choose')?.textContent).toContain('(1)');

      // Noncutters dialog lists zero-cut enzymes
      actionBtn('noncutters').click();
      expect(el('plasmidNoncuttersDialog').hasAttribute('open')).toBe(true);
      expect(el('plasmidNoncuttersList').textContent).toContain('NotI');

      // Enzymes Preferences... dialog persists settings and preferred suppliers to ConfigManager
      actionBtn('preferences').click();
      expect(el('plasmidEnzymePrefsDialog').hasAttribute('open')).toBe(true);
      el('plasmidPrefMaxMapEnzymes').value = '36';
      el('plasmidPrefHideDegenerate').checked = true;
      const takaraCb = el('plasmidPrefSuppliersList').querySelector('input[value="K"]');
      expect(takaraCb).not.toBeNull();
      takaraCb.checked = true;
      el('plasmidPrefSaveBtn').click();
      expect(view.enzymePrefs.maxMapEnzymes).toBe(36);
      expect(view.enzymePrefs.hideDegenerate).toBe(true);
      expect(view.enzymePrefs.preferredSuppliers).toContain('K');
      expect(setBtn('supplier:K')?.textContent).toContain('TaKaRa');
      expect(saved.plasmidEnzymePrefs).toMatchObject({
        maxMapEnzymes: 36,
        hideDegenerate: true,
        preferredSuppliers: expect.arrayContaining(['N', 'B', 'K']),
      });
    } finally {
      mockFind.mockRestore();
    }
  });

  it('keeps Plasmid View enzyme sets independent from linear tracks and surfaces multi-cutters under maxMapEnzymes', async () => {
    const browser = await parse(fixture);
    const trackStore = {
      genes: { showRestrictionSites: true, restrictionEnzymeSet: 'unique-six-plus' },
      sequence: { showRestrictionSites: true, restrictionEnzymeSet: 'unique-six-plus' },
    };
    browser.trackRenderer = {
      getTrackSettings: type => ({ ...trackStore[type] }),
      saveTrackSettings: vi.fn((type, next) => {
        trackStore[type] = next;
      }),
      applySettingsToTrack: vi.fn(),
    };

    const makeUnique = (name, pos) => ({
      name,
      recognition: 'GAATTC',
      pattern: 'G^AATTC',
      cuts: 1,
      isUnique: true,
      sites: [{ topCut0: pos, cutPos: pos + 1 }],
    });
    const makeDual = (name, p1, p2) => ({
      name,
      recognition: 'GGATCC',
      pattern: 'G^GATCC',
      cuts: 2,
      isUnique: false,
      sites: [
        { topCut0: p1, cutPos: p1 + 1 },
        { topCut0: p2, cutPos: p2 + 1 },
      ],
    });
    const uniques = Array.from({ length: 6 }, (_, i) => makeUnique(`Uni${i + 1}`, i * 2));
    const duals = Array.from({ length: 4 }, (_, i) => makeDual(`Dual${i + 1}`, i * 2 + 1, i * 2 + 12));

    const { view } = attachView(browser);
    const mockFind = vi.spyOn(view.engine, 'findCircularRestrictionSites').mockImplementation((_, opts = {}) => {
      if (opts.maxCuts === 1) return uniques;
      return [...uniques, ...duals];
    });
    try {
      el('plasmidModeBtn').click();
      view.applyEnzymePreferences({ ...view.enzymePrefs, maxMapEnzymes: 4 }, { save: false });

      const mapEnzymeNames = () =>
        [...new Set([...el('plasmidMapEnzymes').querySelectorAll('line')].map(line => line.dataset.enzyme))];

      // On unique-cutters, only unique cutters are shown and truncation is reported
      view.setEnzymeSet('unique-cutters', { reveal: true });
      expect(mapEnzymeNames()).toEqual(['Uni1', 'Uni2', 'Uni3', 'Uni4']);
      expect(el('plasmidEnzymeStatus').textContent).toContain('6 enzymes match (4 shown on map)');
      expect(el('plasmidLabelCount').hidden).toBe(false);
      expect(el('plasmidLabelCount').textContent).toContain('4 of 6 enzymes on map');

      // Switching to unique-dual surfaces dual cutters on the map instead of keeping the exact same 4 uniques
      view.setEnzymeSet('unique-dual', { reveal: true });
      const dualMapNames = mapEnzymeNames();
      expect(dualMapNames).toHaveLength(4);
      expect(dualMapNames.some(name => name.startsWith('Dual'))).toBe(true);
      expect(dualMapNames.some(name => name.startsWith('Uni'))).toBe(true);
      expect(el('plasmidEnzymeStatus').textContent).toContain('10 enzymes match (4 shown on map)');

      // Linear track settings remain untouched
      expect(trackStore.genes.restrictionEnzymeSet).toBe('unique-six-plus');
      expect(trackStore.sequence.restrictionEnzymeSet).toBe('unique-six-plus');
      expect(browser.trackRenderer.saveTrackSettings).not.toHaveBeenCalled();
    } finally {
      mockFind.mockRestore();
    }
  });

  it('preserves feature qualifiers and compound locations in CRLF GenBank records', async () => {
    const browser = await parse(fixture.replace(/\n/g, '\r\n'));
    const feature = browser.currentAnnotations.CIRCLE[0];
    expect(feature.qualifiers).toMatchObject({ label: 'Existing label', note: ['Primary note', 'Second note'] });
    expect(feature.location).toBe('complement(join(21..24,1..3))');
  });

  it('uses explicit FASTA topology and enables the shared plasmid export controls', () => {
    const browser = {
      currentSequence: { CONTIG: 'acgt', OTHER: 'gggg' },
      currentChromosome: 'CONTIG',
      currentPosition: { start: 0, end: 4 },
    };
    attachView(browser);
    el('plasmidModeBtn').click();
    expect(el('plasmidViewBody').hidden).toBe(true);
    el('plasmidCircular').click();
    expect(el('plasmidViewBody').hidden).toBe(false);
    expect(browser.sourceFeatures.CONTIG.topology).toBe('circular');
    expect(browser.sourceFeatures.OTHER).toBeUndefined();
    expect(el('exportPlasmidGenbankBtn').disabled).toBe(false);
    expect(el('exportPlasmidSvgBtn').disabled).toBe(false);
    expect(el('exportPlasmidPngBtn').disabled).toBe(false);
    expect(browser.exportManager.buildGenBankExport({ chromosomes: ['CONTIG'] }).content).toMatch(/LOCUS.*circular/);
    el('plasmidCircular').click();
    expect(el('plasmidViewBody').hidden).toBe(true);
    expect(browser.sourceFeatures.CONTIG.topology).toBeUndefined();
  });

  it('opens a record loaded as a plasmid in the map, marking only FASTA records circular', async () => {
    const browser = await parse(fixture);
    const { view, activateView } = attachView(browser);
    browser.selectChromosome('LINE');
    view.refresh();
    expect(view.openLoadedPlasmid()).toBe(false);
    expect(browser.sourceFeatures.LINE.topology).toBe('linear');
    expect(browser.showNotification).toHaveBeenCalledWith(
      'Load a circular GenBank record or a FASTA record first.',
      'info'
    );
    expect(el('plasmidView').hidden).toBe(true);

    browser.selectChromosome('CIRCLE');
    view.refresh();
    expect(view.openLoadedPlasmid()).toBe(true);
    expect(el('plasmidView').hidden).toBe(false);
    expect(el('genomeViewer').hidden).toBe(true);
    expect(browser.sourceFeatures.CIRCLE.topology).toBe('circular');
    expect(browser.refreshCurrentView).toHaveBeenCalled();
    expect(browser.uiManager.showPanel).toHaveBeenCalledWith('plasmidDisplaySection');
    activateView(1);
    expect(el('plasmidView').hidden).toBe(true);
    activateView(0);
    expect(el('plasmidView').hidden).toBe(false);

    activateView(1);
    browser.genbankRecords = new Map();
    browser.sourceFeatures = {};
    view.refresh();
    expect(el('plasmidView').hidden).toBe(true);
    expect(view.openLoadedPlasmid()).toBe(true);
    expect(browser.sourceFeatures.CIRCLE.topology).toBe('circular');
    expect(el('plasmidView').hidden).toBe(false);
    expect(el('plasmidViewBody').hidden).toBe(false);
    expect(el('plasmidCircular').checked).toBe(true);
    expect(el('exportPlasmidSvgBtn').disabled).toBe(false);
  });

  it('loads a plasmid file as a sequence record and switches to the map only after a successful import', async () => {
    const browser = { uiManager: { closeFileDropdown: vi.fn() } };
    const loader = Object.create(FileManager.prototype);
    Object.assign(loader, {
      genomeBrowser: browser,
      showOpenFileDialog: vi.fn(async () => ({ canceled: false, filePaths: ['/fixtures/pUC19.gb'] })),
      loadFile: vi.fn(async () => ({ success: true, status: 'loaded' })),
    });
    browser.plasmidView = { openLoadedPlasmid: vi.fn() };

    await loader.openSpecificFileType('plasmid');
    expect(browser.uiManager.closeFileDropdown).toHaveBeenCalled();
    expect(loader.showOpenFileDialog).toHaveBeenCalledWith('plasmid', {});
    expect(loader.loadFile).toHaveBeenCalledWith('/fixtures/pUC19.gb', { expectedGenomeFormat: 'auto' });
    expect(browser.plasmidView.openLoadedPlasmid).toHaveBeenCalledOnce();

    loader.loadFile.mockResolvedValueOnce({ success: false, status: 'failed' });
    await loader.openSpecificFileType('plasmid');
    expect(browser.plasmidView.openLoadedPlasmid).toHaveBeenCalledOnce();

    const options = loader.getOpenDialogOptions('plasmid');
    expect(options.title).toBe('Open Plasmid File');
    expect(options.properties).toEqual(['openFile']);
    expect(options.filters[0].extensions).toEqual(
      expect.arrayContaining(['gb', 'gbk', 'gbff', 'genbank', 'fasta', 'fa', 'fas', 'fna'])
    );
  });

  it('uses shared feature inspection and saves only its record with the original compound coordinates', async () => {
    const browser = await parse(fixture);
    const { view } = attachView(browser);
    el('plasmidModeBtn').click();
    const feature = browser.currentAnnotations.CIRCLE[0];
    view.selectFeature(view.getFeatureEntry(feature));
    expect(browser.selectGene).toHaveBeenCalledWith(feature);
    expect(browser.scheduleGeneDetailsPanelUpdate).toHaveBeenCalledWith(feature);
    feature.qualifiers.label = 'Reviewed';
    feature.qualifiers.note[0] = 'New note';

    const electronAPI = {
      showSaveDialog: vi.fn().mockResolvedValue({ canceled: false, filePath: '/fixtures/copy.gbk' }),
      writeFile: vi.fn().mockResolvedValue({ success: true }),
    };
    vi.stubGlobal('electronAPI', electronAPI);
    try {
      await view.saveGenBank();
    } finally {
      vi.unstubAllGlobals();
    }
    const [[destination, content, , source]] = electronAPI.writeFile.mock.calls;
    expect(destination).toBe('/fixtures/copy.gbk');
    expect(source).toBe('/fixtures/sequence.gbk');
    const reopened = await parse(content);
    expect(Object.keys(reopened.currentSequence)).toEqual(['CIRCLE']);
    expect(reopened.currentSequence.CIRCLE).toBe(browser.currentSequence.CIRCLE);
    expect(reopened.sourceFeatures.CIRCLE.topology).toBe('circular');
    expect(reopened.currentAnnotations.CIRCLE.find(feature => feature.qualifiers?.label === 'Reviewed')).toMatchObject({
      strand: -1,
      location: 'complement(join(21..24,1..3))',
      qualifiers: { label: 'Reviewed', note: ['New note', 'Second note'] },
    });
  });

  it('supports sidebar layers, rotation, zoom, annotation filtering, shared inspection, and deletion', async () => {
    const richFixture = [
      'LOCUS       pTEST 120 bp DNA circular',
      'FEATURES             Location/Qualifiers',
      '     promoter        1..20',
      '                     /label="P_lac"',
      '     CDS             25..84',
      '                     /label="gfp"',
      '                     /product="Green fluorescent protein"',
      '     terminator      90..115',
      '                     /label="T7_term"',
      'ORIGIN',
      '        1 ttgacaattaatcatcggctcgtaatgaaaggagaagaacttttcactggagttgtccca',
      '       61 attcttgttgaattagatggtgatgtatgcgaattcggatccaagcttagatctctcgag',
      '//',
    ].join('\n');

    const browser = await parse(richFixture);
    browser.refreshTrackDisplay = vi.fn();
    const { view } = attachView(browser);
    el('plasmidModeBtn').click();

    // GC content and skew rings have independent settings and footer controls
    expect(el('plasmidMapGC').children).toHaveLength(0);
    el('plasmidToggleGC').click();
    expect(el('plasmidMapGC').querySelectorAll('[data-track="gc-content"] path')).toHaveLength(3);
    el('plasmidLegendGCSkew').click();
    expect(el('plasmidLegendGCSkew').getAttribute('aria-pressed')).toBe('true');
    expect(el('plasmidMapGC').querySelectorAll('[data-track="gc-skew"] path')).toHaveLength(3);
    expect(el('plasmidMapGC').querySelectorAll('path')).toHaveLength(6);
    el('plasmidLegendGC').click();
    expect(el('plasmidMapGC').querySelectorAll('[data-track="gc-content"]')).toHaveLength(0);
    expect(el('plasmidMapGC').querySelectorAll('[data-track="gc-skew"] path')).toHaveLength(3);
    el('plasmidLegendGCSkew').click();
    expect(el('plasmidMapGC').children).toHaveLength(0);

    // Rotation and zoom update controls and SVG transform
    el('plasmidRotateCW').click();
    expect(el('plasmidRotateReset').textContent).toBe('45°');
    el('plasmidRotateReset').click();
    expect(el('plasmidRotateReset').textContent).toBe('0°');

    el('plasmidZoomIn').click();
    expect(el('plasmidZoomReset').textContent).toBe('125%');
    expect(el('plasmidMapStage').getAttribute('transform')).toContain('scale(1.25)');
    el('plasmidZoomReset').click();
    expect(el('plasmidMapStage').hasAttribute('transform')).toBe(false);

    // Each map legend button toggles its type without changing other types.
    const typeButton = type => el('plasmidMapLegend').querySelector(`[data-plasmid-feature-type="${type}"]`);
    const visibleFeatureNames = () =>
      [...el('plasmidMapFeatures').querySelectorAll('[data-feature]')].map(
        path => view.features[path.dataset.feature].shortName
      );
    expect(el('plasmidMapFeatures').querySelector('.gene-promoter')).not.toBeNull();
    expect(el('plasmidMapFeatures').querySelector('.gene-terminator')).not.toBeNull();
    expect(el('plasmidMapFeatures').querySelector('.gene-arrow')).not.toBeNull();
    typeButton('promoter').click();
    expect(typeButton('promoter').getAttribute('aria-pressed')).toBe('false');
    expect(visibleFeatureNames()).toEqual(['gfp', 'T7_term']);
    typeButton('terminator').click();
    expect(visibleFeatureNames()).toEqual(['gfp']);
    typeButton('promoter').click();
    expect(visibleFeatureNames()).toEqual(['P_lac', 'gfp']);
    expect(typeButton('terminator').getAttribute('aria-pressed')).toBe('false');

    // Feature filtering narrows the navigation choices; selection opens shared Gene Details.
    el('plasmidFeatureSearch').value = 'gfp';
    el('plasmidFeatureSearch').dispatchEvent(new Event('input'));
    expect(el('plasmidFeature').options).toHaveLength(2);
    const gfp = browser.currentAnnotations.pTEST.find(feature => feature.qualifiers?.label === 'gfp');
    el('plasmidFeature').value = String(view.getFeatureEntry(gfp).index);
    el('plasmidFeature').dispatchEvent(new Event('change'));
    expect(browser.selectGene).toHaveBeenCalledWith(gfp);
    expect(browser.scheduleGeneDetailsPanelUpdate).toHaveBeenCalledWith(gfp);

    // The shared inspector action removes the annotation and refreshes tracks.
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true)
    );
    try {
      view.deleteSelectedAnnotation({ ...gfp, _genbankSourceFeature: gfp });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(browser.currentAnnotations.pTEST.some(f => f.qualifiers?.label === 'gfp')).toBe(false);
    expect(browser.refreshTrackDisplay).toHaveBeenCalledOnce();
  });

  it('maps circular restriction sites, runs virtual circular digests, renders primers, and exports standalone SVG', async () => {
    const cloningFixture = [
      'LOCUS       pCLONE 120 bp DNA circular',
      'FEATURES             Location/Qualifiers',
      '     CDS             10..70',
      '                     /label="ori_gene"',
      'ORIGIN',
      '        1 aaaaaaaaagaattcaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaggatccaaaaaaaaaaa',
      '       61 aaaaaaaaaaaaaaaaaaaaaaaaagcttaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      '//',
    ].join('\n');

    const browser = await parse(cloningFixture);
    const binding = {
      id: 'p1',
      name: 'Fwd_check',
      start: 5,
      end: 24,
      strand: 1,
      color: '#4477aa',
      mismatches: [{}],
      tm: 58.4,
    };
    browser.primerManager = {
      getRenderableBindingSites: () => [binding],
    };
    const { view } = attachView(browser);
    el('plasmidModeBtn').click();

    // Primers overlay & tab (rendered outside the plasmid DNA circle as half-arrows)
    const primerPath = el('plasmidMapPrimers').querySelector('path');
    expect(el('plasmidMapPrimers').querySelectorAll('path')).toHaveLength(1);
    expect(primerPath.getAttribute('fill')).toBe('#4477aa');
    const primerArcRadii = [...primerPath.getAttribute('d').matchAll(/A ([0-9.]+),/g)].map(m => Number(m[1]));
    expect(primerArcRadii.length).toBeGreaterThanOrEqual(2);
    expect(Math.min(...primerArcRadii)).toBeGreaterThan(PlasmidView.BACKBONE_R);
    expect(el('plasmidTabCountPrimers').textContent).toBe('1');
    const primerCallout = () => el('plasmidMapNames').querySelector('[data-primer="0"]');
    expect(primerCallout().textContent).toBe('Fwd_check');
    binding.name = 'Renamed';
    view.refresh();
    expect(primerCallout().textContent).toBe('Renamed');
    el('plasmidLegendPrimers').click();
    expect(el('plasmidTogglePrimers').checked).toBe(false);
    expect(primerCallout()).toBeNull();
    expect(el('plasmidMapPrimers').children).toHaveLength(0);
    el('plasmidLegendPrimers').click();
    primerCallout().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(browser.selectPrimer).toHaveBeenCalledWith(binding);
    el('plasmidAnalysisSection').querySelector('[data-plasmid-tab="primers"]').click();
    expect(el('plasmidPrimerList').textContent).toContain('Renamed');
    expect(el('plasmidPrimerList').textContent).toContain('1 mm');
    el('plasmidPrimerList').querySelector('button').click();
    expect(browser.selectPrimer).toHaveBeenCalledWith(binding);

    // Enzymes tab finds EcoRI, BamHI, HindIII as unique cutters
    el('plasmidAnalysisSection').querySelector('[data-plasmid-tab="enzymes"]').click();
    const enzymeRows = [...el('plasmidEnzymeList').querySelectorAll('.plasmid-enzyme-row')];
    const ecoRow = enzymeRows.find(r => r.textContent.includes('EcoRI'));
    const bamRow = enzymeRows.find(r => r.textContent.includes('BamHI'));
    expect(ecoRow).toBeDefined();
    expect(bamRow).toBeDefined();

    // Clicking cut site pill navigates to EcoRI recognition site
    ecoRow.querySelector('.plasmid-site-pill').click();
    expect(browser.sequenceUtils.scrollToPosition).toHaveBeenLastCalledWith(9, 'instant');

    // Check EcoRI + BamHI and run virtual circular digest
    ecoRow.querySelector('input[type="checkbox"]').click();
    bamRow.querySelector('input[type="checkbox"]').click();
    el('plasmidRunDigestBtn').click();

    expect(el('plasmidPanelDigest').hidden).toBe(false);
    const fragRows = [...el('plasmidDigestFragments').querySelectorAll('.plasmid-digest-row')];
    expect(fragRows).toHaveLength(2);
    expect(el('plasmidDigestGel').querySelector('svg')).not.toBeNull();

    // Clicking a fragment highlights its arc on the circular map
    fragRows[1].click();
    expect(el('plasmidDigestArc').getAttribute('d')).toContain('A ');

    // Export standalone SVG via electronAPI
    const electronAPI = {
      showSaveDialog: vi.fn().mockResolvedValue({ canceled: false, filePath: '/fixtures/pCLONE.svg' }),
      writeFile: vi.fn().mockResolvedValue({ success: true }),
    };
    vi.stubGlobal('electronAPI', electronAPI);
    try {
      view.setZoom(1.5, { x: 200, y: 50 });
      const exportSvg = vi.spyOn(view, 'exportSvg');
      el('plasmidMapExportSvg').click();
      await exportSvg.mock.results[0].value;
    } finally {
      vi.unstubAllGlobals();
    }
    const [[svgPath, svgContent]] = electronAPI.writeFile.mock.calls;
    expect(svgPath).toBe('/fixtures/pCLONE.svg');
    expect(svgContent).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(svgContent).toContain('<style>');
    expect(svgContent).toContain('href="#plasmid-label-arc-');
    expect(svgContent).toContain('>ori_gene</textPath>');
    expect(svgContent).not.toContain('plasmidMapHint');
    expect(svgContent).not.toContain('tabindex=');
    expect(svgContent).not.toContain('id="plasmidViewportArc"');
    expect(svgContent).not.toContain('id="plasmidSelectionOverlay"');
    expect(svgContent).not.toContain('id="plasmidMapStage" transform=');
  });

  it('fills the viewer with the map instead of a bordered card that leaves strips around it', () => {
    const css = readFileSync(require.resolve('../../src/renderer/css/plasmid-view.css'), 'utf8');
    const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const declarations = selector => {
      const pattern = new RegExp('(?:^|\\n)' + escapeRegExp(selector) + '\\s*\\{([^}]*)\\}');
      return pattern.exec(css)?.[1] || '';
    };
    const map = declarations('#plasmidMap');
    expect(map).toContain('width: 100%;');
    expect(map).toContain('height: 100%;');
    expect(map).not.toMatch(/max-height/);
    expect(declarations('.plasmid-map-pane')).not.toMatch(/border|box-shadow|background/);
    expect(declarations('.plasmid-map-stage')).not.toMatch(/padding/);
    expect(css).not.toContain('is-expanded');
    expect(workspaceHtml).not.toContain('plasmidExpandToggle');
  });

  it('renders a prominent selection halo, wider arc, and light-safe dark-mode scoping', async () => {
    const css = readFileSync(require.resolve('../../src/renderer/css/plasmid-view.css'), 'utf8');
    expect(css).toContain(":root:not([data-ui-style]):not([data-theme='light']) .plasmid-view");
    expect(css).toMatch(/\.plasmid-selection\s*\{[^}]*stroke-width:\s*6\.5/);
    expect(css).toMatch(/\.plasmid-selection-halo\s*\{[^}]*stroke-width:\s*14/);

    const browser = await parse(fixture);
    const { view } = attachView(browser);
    el('plasmidModeBtn').click();

    // Supports manual selections even when segments is omitted
    browser.currentSequenceSelection = {
      chromosome: 'CIRCLE',
      start: 4,
      end: 10,
      active: true,
      coordinateSystem: 'one-based-inclusive',
    };
    view.updateSelectionOverlay();
    const arcD = el('plasmidSelectionArc').getAttribute('d');
    expect(arcD).toContain('A 138,138');
    expect(el('plasmidSelectionHalo').getAttribute('d')).toBe(arcD);
    expect(el('plasmidSelectionBounds').getAttribute('d').match(/M /g)).toHaveLength(2);

    // Live preview range (e.g. while dragging in the bottom Sequence Track) updates halo and arc
    browser.currentSequenceSelection = null;
    view.updateSelectionOverlay({ start0: 2, span: 6 });
    expect(el('plasmidSelectionArc').getAttribute('d')).toContain('A 138,138');
    expect(el('plasmidSelectionHalo').getAttribute('d')).toBe(el('plasmidSelectionArc').getAttribute('d'));
  });

  it('switches between solid and minimal selection styles and saves the preference', async () => {
    const css = readFileSync(require.resolve('../../src/renderer/css/plasmid-view.css'), 'utf8');
    expect(css).toMatch(
      /\.plasmid-selection-overlay\[data-selection-style='minimal'\] \.plasmid-selection-halo\s*\{[^}]*stroke:\s*#3b82f6;[^}]*stroke-width:\s*12;[^}]*stroke-opacity:\s*0\.32;/
    );
    expect(css).toMatch(
      /\.plasmid-selection-overlay\[data-selection-style='minimal'\] \.plasmid-selection\s*\{[^}]*display:\s*none;/
    );
    expect(css).toMatch(
      /\.plasmid-selection-overlay\[data-selection-style='minimal'\] \.plasmid-selection-bounds\s*\{[^}]*stroke:\s*#1e3a8a;[^}]*stroke-width:\s*1\.5;/
    );

    const browser = await parse(fixture);
    const { view } = attachView(browser);
    browser.configManager = { set: vi.fn() };
    el('plasmidModeBtn').click();
    browser.currentSequenceSelection = {
      chromosome: 'CIRCLE',
      start: 4,
      end: 10,
      active: true,
      coordinateSystem: 'one-based-inclusive',
    };
    view.updateSelectionOverlay();

    const overlay = el('plasmidSelectionOverlay');
    const styleSelect = el('plasmidSelectionStyle');
    const bounds = el('plasmidSelectionBounds');
    const solidBounds = bounds.getAttribute('d');
    expect([...styleSelect.options].map(option => option.value)).toEqual(['solid', 'minimal']);
    expect(styleSelect.value).toBe('solid');
    expect(overlay.getAttribute('data-selection-style')).toBe('solid');

    styleSelect.value = 'minimal';
    styleSelect.dispatchEvent(new Event('change'));
    expect(styleSelect.value).toBe('minimal');
    expect(overlay.getAttribute('data-selection-style')).toBe('minimal');
    expect(bounds.getAttribute('d')).not.toBe(solidBounds);
    expect(bounds.getAttribute('d')).toBe([view._backboneTick(3, 7.5), view._backboneTick(10, 7.5)].join(' '));
    expect(el('plasmidSelectionHalo').getAttribute('d')).toBe(el('plasmidSelectionArc').getAttribute('d'));
    expect(browser.configManager.set).toHaveBeenLastCalledWith(
      'plasmidDisplay',
      expect.objectContaining({ selectionStyle: 'minimal' })
    );

    styleSelect.value = 'solid';
    styleSelect.dispatchEvent(new Event('change'));
    expect(overlay.getAttribute('data-selection-style')).toBe('solid');
    expect(bounds.getAttribute('d')).toBe(solidBounds);
    expect(browser.configManager.set).toHaveBeenLastCalledWith(
      'plasmidDisplay',
      expect.objectContaining({ selectionStyle: 'solid' })
    );
  });

  it('places a blinking insertion cursor on backbone click, clears selection on Escape, and renders queued edits on the map', async () => {
    const browser = await parse(fixture);
    const { view } = attachView(browser);
    let cursorPos = -1;
    browser.sequenceUtils = {
      scrollToPosition: vi.fn(),
      restoreSequenceHighlight: vi.fn(),
      setCursorPosition: vi.fn(pos => {
        cursorPos = pos;
        view.updateSelectionOverlay();
      }),
      getCursorPosition: () => cursorPos,
      clearCursor: vi.fn(() => {
        cursorPos = -1;
        view.updateSelectionOverlay();
      }),
    };
    browser.clearSequenceSelection = vi.fn(() => {
      browser.currentSequenceSelection = null;
      browser.sequenceSelection = { start: null, end: null, active: false };
      view.updateSelectionOverlay();
    });
    browser.clearGeneSelection = vi.fn(() => {
      browser.selectedGene = null;
    });
    browser.actionManager = {
      actions: [
        {
          id: 1,
          type: 'cut_sequence',
          target: 'CIRCLE:3-8(+)',
          metadata: { chromosome: 'CIRCLE', start: 3, end: 8, strand: '+' },
        },
        {
          id: 2,
          type: 'insert_sequence',
          target: 'CIRCLE:14',
          metadata: { chromosome: 'CIRCLE', position: 14, start: 14, end: 14, insertSequence: 'AAAA' },
        },
      ],
      getCurrentGenomeSource: () => null,
      getActionCoordinates: action => ({
        chromosome: action.metadata.chromosome,
        start: action.metadata.start,
        end: action.metadata.end,
        strand: action.metadata.strand || '+',
      }),
      isInsertionPointAction: action => action.type === 'insert_sequence',
      showActionList: vi.fn(),
    };

    el('plasmidModeBtn').click();
    vi.spyOn(el('plasmidMap'), 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 640, height: 460 });

    // Queued edits appear on the circular map and open Edit Queue when clicked
    const queued = el('plasmidMapActions').querySelectorAll('[data-queued-action]');
    expect(queued).toHaveLength(2);
    expect([...queued].map(g => g.querySelector('.plasmid-edit-step text').textContent)).toEqual(['1', '2']);
    expect(queued[0].classList.contains('is-cut')).toBe(true);
    expect(queued[1].classList.contains('is-insert')).toBe(true);
    queued[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(browser.actionManager.showActionList).toHaveBeenCalledOnce();

    // Publication SVG export strips queued action overlays
    const options = view.figure.exportOptions();
    const standalone = view.engine.buildStandaloneSvg(el('plasmidMap'), options.theme, options);
    expect(standalone).not.toContain('id="plasmidMapActions"');
    el('plasmidLegendEdits').click();
    expect(el('plasmidLegendEdits').getAttribute('aria-pressed')).toBe('false');
    expect(el('plasmidMapActions').children).toHaveLength(0);
    expect(browser.actionManager.actions).toHaveLength(2);
    el('plasmidToggleEdits').click();
    expect(el('plasmidMapActions').querySelectorAll('.plasmid-edit-step')).toHaveLength(2);
    const preview = document.createElement('div');
    preview.textContent = 'Simulation result';
    view.showProductPreview(preview);
    expect(el('plasmidProductPreview').hidden).toBe(false);
    el('plasmidProductPreview').querySelector('button').click();
    expect(el('plasmidProductPreview').hidden).toBe(true);

    // Clicking the backbone without dragging clears existing selection and places the insertion cursor
    browser.currentSequenceSelection = {
      chromosome: 'CIRCLE',
      start: 2,
      end: 6,
      active: true,
      segments: [{ start: 2, end: 6 }],
    };
    view.updateSelectionOverlay();
    const ring = el('plasmidBackboneHit');
    const angle = view.engine.baseToAngle(12 - 0.5, 24, 0);
    const { x, y } = view.engine.polarToCartesian(
      PlasmidView.CENTER_X,
      PlasmidView.CENTER_Y,
      PlasmidView.BACKBONE_R,
      angle
    );
    pointer(ring, 'pointerdown', x, y);
    pointer(ring, 'pointerup', x, y);

    expect(browser.clearSequenceSelection).toHaveBeenCalled();
    expect(browser.sequenceUtils.setCursorPosition).toHaveBeenCalledWith(11);
    expect(el('plasmidSelectionArc').getAttribute('d')).toBe('');
    expect(el('plasmidInsertionCursor').getAttribute('d')).toContain(' L ');
    expect(el('plasmidBackboneCursor').getAttribute('d')).toBe('');
    pointer(ring, 'pointermove', x, y);
    expect(el('plasmidBackboneCursor').getAttribute('d')).toBe('');

    const nextAngle = view.engine.baseToAngle(13 - 0.5, 24, 0);
    const nextPoint = view.engine.polarToCartesian(
      PlasmidView.CENTER_X,
      PlasmidView.CENTER_Y,
      PlasmidView.BACKBONE_R,
      nextAngle
    );
    pointer(ring, 'pointermove', nextPoint.x, nextPoint.y);
    expect(el('plasmidBackboneCursor').getAttribute('d')).toContain(' L ');

    const css = readFileSync(require.resolve('../../src/renderer/css/plasmid-view.css'), 'utf8');
    expect(css).toMatch(
      /\.plasmid-insertion-cursor\s*\{[^}]*animation:\s*plasmid-insertion-cursor-blink\s+1s\s+step-end\s+infinite;/
    );
    expect(css).toMatch(/@keyframes\s+plasmid-insertion-cursor-blink\s*\{/);

    // Pressing Escape on the plasmid map clears the insertion cursor
    el('plasmidMap').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(browser.sequenceUtils.clearCursor).toHaveBeenCalled();
    expect(el('plasmidInsertionCursor').getAttribute('d')).toBe('');
  });

  it('makes the Noncutters dialog draggable by its header and resets position on reopen', async () => {
    const browser = await parse(fixture);
    const view = new PlasmidView(browser);
    browser.plasmidView = view;

    const dialog = el('plasmidNoncuttersDialog');
    const header = dialog.querySelector('.plasmid-enzyme-dialog-header');
    const closeBtn = header.querySelector('.plasmid-enzyme-dialog-close');

    expect(dialog.classList.contains('is-draggable')).toBe(true);

    view.openNoncuttersDialog();
    expect(dialog.hasAttribute('open')).toBe(true);

    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({
      left: 200,
      top: 120,
      width: 500,
      height: 400,
      right: 700,
      bottom: 520,
    });

    // Drag from header
    header.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 250, clientY: 140, bubbles: true }));
    expect(dialog.classList.contains('is-dragging')).toBe(true);
    expect(dialog.style.position).toBe('fixed');
    expect(dialog.style.left).toBe('200px');
    expect(dialog.style.top).toBe('120px');

    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 370, clientY: 220, bubbles: true }));
    expect(dialog.style.left).toBe('320px');
    expect(dialog.style.top).toBe('200px');

    // Clamps to viewport bounds (jsdom default 1024x768)
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 2000, clientY: -50, bubbles: true }));
    expect(dialog.style.left).toBe(`${window.innerWidth - 500}px`);
    expect(dialog.style.top).toBe('0px');

    document.dispatchEvent(new MouseEvent('mouseup', { clientX: 2000, clientY: -50, bubbles: true }));
    expect(dialog.classList.contains('is-dragging')).toBe(false);

    // Backdrop click immediately following drag does not close the dialog
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(dialog.hasAttribute('open')).toBe(true);

    // Clicking close button does not initiate drag and closes the dialog
    closeBtn.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 680, clientY: 140, bubbles: true }));
    expect(dialog.classList.contains('is-dragging')).toBe(false);
    closeBtn.click();
    expect(dialog.hasAttribute('open')).toBe(false);

    // Reopening resets inline drag coordinates so the dialog re-centers
    view.openNoncuttersDialog();
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.style.left).toBe('');
    expect(dialog.style.top).toBe('');
    expect(dialog.style.position).toBe('');
  });

  it('scales queued insertion markers by fragment length in both loop and pill styles and avoids cursor overlap', async () => {
    const browser = await parse(fixture);
    let cursorPos = 13; // same 0-based offset as 1-based position 14
    browser.configManager = {
      waitForInit: vi.fn().mockResolvedValue(),
      get: vi.fn().mockReturnValue({}),
      set: vi.fn(),
    };
    const { view } = attachView(browser);
    await browser.configManager.waitForInit();
    browser.sequenceUtils = {
      scrollToPosition: vi.fn(),
      restoreSequenceHighlight: vi.fn(),
      getCursorPosition: () => cursorPos,
    };
    browser.actionManager = {
      actions: [
        {
          id: 10,
          type: 'paste_sequence',
          target: 'CIRCLE:6',
          parameters: { pasteMode: 'insert', position: 6, reverseComplement: false },
          metadata: { chromosome: 'CIRCLE', position: 6, start: 6, end: 6, insertSequence: 'AT' },
        },
        {
          id: 11,
          type: 'paste_sequence',
          target: 'CIRCLE:14',
          parameters: { pasteMode: 'insert', position: 14, reverseComplement: true },
          metadata: {
            chromosome: 'CIRCLE',
            position: 14,
            start: 14,
            end: 14,
            insertSequence: 'ATGC'.repeat(6),
          },
        },
      ],
      getCurrentGenomeSource: () => null,
      getActionCoordinates: action => ({
        chromosome: action.metadata.chromosome,
        start: action.metadata.start,
        end: action.metadata.end,
        strand: '+',
      }),
      isInsertionPointAction: action => action.type === 'paste_sequence' && action.parameters?.pasteMode === 'insert',
      getActionLengthDelta: action => action.metadata.insertSequence.length,
      showActionList: vi.fn(),
    };

    el('plasmidModeBtn').click();

    // Default style is outward loop scaled by inserted fragment length
    expect(el('plasmidInsertionStyle').value).toBe('loop');
    const loopGroups = [...el('plasmidMapActions').querySelectorAll('[data-queued-action]')];
    expect(loopGroups).toHaveLength(2);
    expect(loopGroups[0].dataset.insertionStyle).toBe('loop');
    expect(loopGroups[0].dataset.insertLength).toBe('2');
    expect(loopGroups[0].dataset.actionRange).toBe('+2 bp @ 6 bp');
    expect(loopGroups[0].querySelector('.plasmid-queued-action-label').textContent).toBe('+2 bp');
    expect(loopGroups[1].dataset.insertLength).toBe('24');
    expect(loopGroups[1].dataset.actionRange).toBe('+24 bp (RC) @ 14 bp');
    expect(loopGroups[1].querySelector('.plasmid-queued-action-label').textContent).toBe('+24 bp RC');

    const smallLoop = loopGroups[0].querySelector('.plasmid-queued-action-loop');
    const largeLoop = loopGroups[1].querySelector('.plasmid-queued-action-loop');
    expect(Number(largeLoop.dataset.loopHeight)).toBeGreaterThan(Number(smallLoop.dataset.loopHeight));
    expect(Number(largeLoop.dataset.loopWidth)).toBeGreaterThan(Number(smallLoop.dataset.loopWidth));

    // Insertion cursor is suppressed when a queued point insertion sits at the exact same base
    expect(el('plasmidInsertionCursor').getAttribute('d')).toBe('');
    el('plasmidLegendEdits').click();
    expect(browser.configManager.set).toHaveBeenLastCalledWith(
      'plasmidDisplay',
      expect.objectContaining({ showEdits: false })
    );
    expect(el('plasmidInsertionCursor').getAttribute('d')).toContain(' L ');
    el('plasmidLegendEdits').click();
    cursorPos = 9;
    view.updateSelectionOverlay();
    expect(el('plasmidInsertionCursor').getAttribute('d')).toContain(' L ');

    // Switching the setting to capsule badge ('pill') persists and scales capsule + meter width by length
    el('plasmidInsertionStyle').value = 'pill';
    el('plasmidInsertionStyle').dispatchEvent(new Event('change'));
    expect(browser.configManager.set).toHaveBeenLastCalledWith(
      'plasmidDisplay',
      expect.objectContaining({ insertionStyle: 'pill' })
    );
    const pillGroups = [...el('plasmidMapActions').querySelectorAll('[data-queued-action]')];
    expect(pillGroups[0].dataset.insertionStyle).toBe('pill');
    expect(pillGroups[0].querySelector('.plasmid-queued-action-loop')).toBeNull();
    const smallPill = pillGroups[0].querySelector('.plasmid-queued-action-pill');
    const largePill = pillGroups[1].querySelector('.plasmid-queued-action-pill');
    const smallMeter = pillGroups[0].querySelector('.plasmid-queued-action-pill-meter');
    const largeMeter = pillGroups[1].querySelector('.plasmid-queued-action-pill-meter');
    expect(Number(largePill.getAttribute('width'))).toBeGreaterThan(Number(smallPill.getAttribute('width')));
    expect(Number(largeMeter.getAttribute('width'))).toBeGreaterThan(Number(smallMeter.getAttribute('width')));
    expect(pillGroups[1].querySelector('.plasmid-queued-action-pill-text').textContent).toBe('+24 bp RC');
  });

  it('links each paste to its own local snapshot and distinguishes forward and reverse-complement routes', async () => {
    const browser = await parse(fixture);
    const { view } = attachView(browser);
    const copy = { type: 'copy', chromosome: 'CIRCLE', genomeSource: 'file1', start: 2, end: 5, strand: '+' };
    const cut = { ...copy, type: 'cut', start: 12, end: 15, strand: '-' };
    const paste = (clip, start, end, rc) => ({
      type: 'paste_sequence',
      metadata: { chromosome: 'CIRCLE', start, end, clipboardData: clip, reverse_complement: rc },
    });
    browser.actionManager = {
      clipboard: cut,
      actions: [
        paste(copy, 16, 16, false),
        paste(cut, 2, 6, true),
        paste(copy, 5, 5, true),
        paste({ ...copy, genomeSource: 'file2' }, 7, 7, false),
        paste({ ...copy, chromosome: 'LINE' }, 8, 8, true),
      ],
      getCurrentGenomeSource: () => 'file1',
      getActionCoordinates: action => action.metadata,
      isInsertionPointAction: ({ metadata }) => metadata.start === metadata.end,
      getActionLengthDelta: () => 4,
    };
    el('plasmidModeBtn').click();
    const overlay = el('plasmidMapActions');
    const routes = overlay.querySelectorAll('.plasmid-paste-link');
    expect(routes).toHaveLength(3);
    expect(routes[0].matches('.is-copy:not(.is-rc)')).toBe(true);
    expect(routes[0].textContent).toBe('FWD');
    expect(routes[0].parentNode.dataset.actionRange).toContain('Copy 2–5 (+) → Forward paste');
    expect(routes[1].matches('.is-cut.is-rc')).toBe(true);
    expect(routes[1].textContent).toBe('RC');
    expect(routes[1].parentNode.querySelector('title').textContent).toContain(
      'Cut 12–15 (−) → Reverse-complement paste'
    );
    expect(routes[2].parentNode.querySelector('.plasmid-queued-action-label').textContent).toBe('+4 bp RC');
    expect(routes[2].querySelector('.plasmid-paste-route').getAttribute('d')).toContain(' C ');
    const arrow = routes[0].querySelector('.plasmid-paste-arrow').getAttribute('d');
    view.rotationDeg += 90;
    view.renderQueuedActions();
    expect(overlay.querySelector('.plasmid-paste-arrow').getAttribute('d')).not.toBe(arrow);
    browser.actionManager.actions = [];
    view.renderQueuedActions();
    expect(overlay.children).toHaveLength(0);
  });

  it('keeps dense pBR322-like maps clean: inline labels survive, duplicate overlapping names dedupe, GC clears center, and enzyme ticks anchor cleanly', async () => {
    const browser = await parse(fixture);
    const length = 4361;
    // Construct a 4,361 bp circular sequence with EcoRI at 1, BamHI at 375, Acc36I (ACCTGC) at 1089
    const chars = Array.from({ length }, (_, i) => 'ATGC'[i % 4]);
    const write = (pos0, motif) => {
      for (let i = 0; i < motif.length; i++) chars[pos0 + i] = motif[i];
    };
    write(0, 'GAATTC');
    write(374, 'GGATCC');
    write(1088, 'ACCTGC');
    browser.currentSequence.CIRCLE = chars.join('');
    browser.currentAnnotations.CIRCLE = [
      // Dense 1-bp point cluster near origin (8 forward, 8 reverse)
      ...Array.from({ length: 8 }, (_, i) => ({
        type: 'misc_difference',
        start: 1 + i,
        end: 1 + i,
        strand: 1,
        qualifiers: { label: `diff_f_${i}` },
      })),
      ...Array.from({ length: 8 }, (_, i) => ({
        type: 'old_sequence',
        start: 1 + i,
        end: 1 + i,
        strand: -1,
        qualifiers: { label: `old_r_${i}` },
      })),
      // Large genes + overlapping same-name bla annotations
      { type: 'CDS', start: 86, end: 1276, strand: 1, qualifiers: { gene: 'tet' } },
      { type: 'gene', start: 3293, end: 4153, strand: -1, qualifiers: { gene: 'bla' } },
      { type: 'CDS', start: 3293, end: 4153, strand: -1, qualifiers: { gene: 'bla' } },
      { type: 'mat_peptide', start: 3296, end: 4084, strand: -1, qualifiers: { gene: 'bla' } },
      { type: 'sig_peptide', start: 4085, end: 4153, strand: -1, qualifiers: { gene: 'bla' } },
    ];

    const { view } = attachView(browser);
    el('plasmidModeBtn').click();
    view.applyDisplaySettings({ ...view.displaySettings, showGC: true, showGCSkew: true, showEnzymes: true });

    // 1. Inline labels survive dense point clusters for large genes (tet, bla)
    const inlineTexts = [...el('plasmidMapInlineLabels').querySelectorAll('textPath')].map(n => n.textContent);
    expect(inlineTexts).toContain('tet');
    expect(inlineTexts).toContain('bla');

    // 2. Overlapping same-name "bla" annotations are labeled only once across inline + names + callouts
    const allBlaLabels = [
      ...el('plasmidMapInlineLabels').querySelectorAll('textPath'),
      ...el('plasmidMapNames').querySelectorAll('textPath'),
      ...el('plasmidMapLabels').querySelectorAll('.plasmid-callout-text'),
    ].filter(n => n.textContent === 'bla');
    expect(allBlaLabels).toHaveLength(1);

    // 3. Scale labels at clear positions (e.g. 2 kb) stay close to backbone instead of collapsing to center
    const tick2kb = [...el('plasmidMapScale').querySelectorAll('.plasmid-tick-label')].find(
      n => n.textContent === '2 kb'
    );
    expect(tick2kb).toBeDefined();
    const tick2kbR = Math.hypot(
      Number(tick2kb.getAttribute('x')) - PlasmidView.CENTER_X,
      Number(tick2kb.getAttribute('y')) - PlasmidView.CENTER_Y
    );
    expect(tick2kbR).toBeGreaterThanOrEqual(115);

    // 4. Both GC Content and GC Skew rings render and stay outside center medallion
    const gcMean = el('plasmidMapGC').querySelector('[data-track="gc-content"] .plasmid-gc-mean');
    const skewMean = el('plasmidMapGC').querySelector('[data-track="gc-skew"] .plasmid-gc-mean');
    expect(gcMean).not.toBeNull();
    expect(skewMean).not.toBeNull();
    const gcR = Number(gcMean.getAttribute('d').match(/A ([\d.]+)/)[1]);
    const skewR = Number(skewMean.getAttribute('d').match(/A ([\d.]+)/)[1]);
    expect(gcR).toBeGreaterThan(skewR);
    expect(skewR).toBeGreaterThanOrEqual(40);

    // 5. Enzyme ticks have anchoring stems and enzyme coordinates are not aggressively truncated
    expect(el('plasmidMapConnectors').querySelectorAll('.plasmid-enzyme-stem').length).toBeGreaterThan(0);
    const enzymeLabels = [...el('plasmidMapLabels').querySelectorAll('.plasmid-callout-text.is-enzyme')].map(
      n => n.textContent
    );
    expect(enzymeLabels.some(t => /^EcoRI \(\d/.test(t) && !t.endsWith('…'))).toBe(true);
    expect(enzymeLabels.some(t => /^BamHI \(\d/.test(t) && !t.endsWith('…'))).toBe(true);
  });

  it('switches between feature layout modes, syncs toolbar and settings, renders guide rings, and resets to default', async () => {
    const browser = await parse(fixture);
    browser.currentSequence.CIRCLE = 'GAATTC' + 'A'.repeat(3994);
    browser.currentAnnotations.CIRCLE = [
      { type: 'gene', start: 100, end: 1150, strand: 1, qualifiers: { gene: 'tet' } },
      { type: 'CDS', start: 120, end: 1100, strand: 1, qualifiers: { gene: 'tet' } },
      { type: 'CDS', start: 1800, end: 2600, strand: -1, qualifiers: { gene: 'bla' } },
      { type: 'promoter', start: 60, end: 95, strand: 1, qualifiers: { label: 'Ptet' } },
      { type: 'rep_origin', start: 3000, end: 3500, strand: -1, qualifiers: { label: 'ori' } },
    ];
    const { view } = attachView(browser);
    browser.configManager = { set: vi.fn() };
    el('plasmidModeBtn').click();
    view.setFeatureVisibility(true, 'gene');

    const toolbarSelect = el('plasmidMapLayout');
    const settingsSelect = el('plasmidFeatureLayout');
    const guides = el('plasmidMapTrackGuides');

    expect(toolbarSelect.value).toBe('strand');
    expect(settingsSelect.value).toBe('strand');
    expect(guides.querySelectorAll('.plasmid-track-guide')).toHaveLength(0);

    // Switch via toolbar to "type" -> concentric rings per type + guide circles + persisted setting
    toolbarSelect.value = 'type';
    toolbarSelect.dispatchEvent(new Event('change', { bubbles: true }));
    expect(view.featureLayout).toBe('type');
    expect(settingsSelect.value).toBe('type');
    expect(browser.configManager.set).toHaveBeenLastCalledWith(
      'plasmidDisplay',
      expect.objectContaining({ featureLayout: 'type' })
    );
    const typeGuides = [...guides.querySelectorAll('.plasmid-track-guide')];
    expect(typeGuides.map(n => n.dataset.trackKey)).toEqual(['cds', 'gene', 'rep_origin', 'promoter']);

    // Standalone SVG export includes track guide styling and guide circles
    const svgOut = view.engine.buildStandaloneSvg(el('plasmidMap'));
    expect(svgOut).toContain('.plasmid-track-guide');
    expect(svgOut).toContain('data-track-key="cds"');

    // Switch via Settings to "functional" -> grouped biological tiers
    settingsSelect.value = 'functional';
    settingsSelect.dispatchEvent(new Event('change', { bubbles: true }));
    expect(toolbarSelect.value).toBe('functional');
    expect([...guides.querySelectorAll('.plasmid-track-guide')].map(n => n.dataset.trackKey)).toEqual([
      'coding',
      'replication',
      'regulatory',
    ]);

    // Switch to "backbone" -> no guide rings, all features on backbone, shorter nested features rendered after longer ones
    toolbarSelect.value = 'backbone';
    toolbarSelect.dispatchEvent(new Event('change', { bubbles: true }));
    expect(guides.querySelectorAll('.plasmid-track-guide')).toHaveLength(0);
    for (const lane of view._laneLayout.laneMap.values()) {
      expect(lane.midR).toBeCloseTo(PlasmidView.BACKBONE_R, 4);
    }
    const renderedIndices = [...el('plasmidMapFeatures').querySelectorAll('.plasmid-feature')].map(n =>
      Number(n.dataset.feature)
    );
    // Longer gene (index 0, 1051 bp) is drawn before shorter nested CDS (index 1, 981 bp)
    expect(renderedIndices.indexOf(0)).toBeLessThan(renderedIndices.indexOf(1));

    // Switch to "inward" -> all features inside backbone
    toolbarSelect.value = 'inward';
    toolbarSelect.dispatchEvent(new Event('change', { bubbles: true }));
    for (const lane of view._laneLayout.laneMap.values()) {
      expect(lane.outerR).toBeLessThan(PlasmidView.BACKBONE_R);
    }

    // Switch to "outward" -> all features outside backbone
    toolbarSelect.value = 'outward';
    toolbarSelect.dispatchEvent(new Event('change', { bubbles: true }));
    for (const lane of view._laneLayout.laneMap.values()) {
      expect(lane.innerR).toBeGreaterThan(PlasmidView.BACKBONE_R);
    }

    // Restore Defaults resets featureLayout back to 'strand'
    el('plasmidResetDisplaySettings').click();
    expect(view.featureLayout).toBe('strand');
    expect(toolbarSelect.value).toBe('strand');
    expect(settingsSelect.value).toBe('strand');
  });
});

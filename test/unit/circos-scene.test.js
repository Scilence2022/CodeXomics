import fs from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import * as d3 from 'd3';
import { loadScript } from '../helpers/load-script';

function plotter(gcTrackStyle) {
  return {
    data: {
      chromosomes: [{ name: 'chr1', length: 100 }],
      genes: [],
      links: [],
      metadata: { totalLength: 100 },
    },
    multiTrackManager: {
      trackOrder: ['gc_content', 'gc_skew', 'wig'],
      groupGenesByType: () => new Map(),
      geneTracks: {},
    },
    trackData: {
      gc_content: [
        { chromosome: 'chr1', start: 0, end: 25, value: 40 },
        { chromosome: 'chr1', start: 25, end: 50, value: 60 },
        { chromosome: 'chr1', start: 50, end: 75, value: null },
        { chromosome: 'chr1', start: 75, end: 100, value: 50 },
      ],
    },
    getCurrentTheme: () => ({
      chromosomes: ['#1f77b4'],
      stroke: '#2c3e50',
      tracks: { baseline: '#bdc3c7' },
      ticks: '#7f8c8d',
      text: '#2c3e50',
    }),
    getTrackColor: () => '#27ae60',
    radius: 100,
    innerRadiusRatio: 0.8,
    chromosomeWidth: 10,
    chromosomeGap: 2,
    startAngle: -90,
    rotationDeg: 0,
    showLinks: false,
    showTicks: false,
    showGenes: false,
    showGCContent: true,
    showGCSkew: false,
    showWigData: false,
    showLabels: false,
    gcTrackStyle,
    wigTrackHeight: 30,
    linkOpacity: 0.6,
    strokeColor: '#2c3e50',
    strokeWidth: 1,
    geneHeight: 8,
    labelDistance: 20,
  };
}

function layout(style) {
  const { sandbox } = loadScript('src/circos-scene.js', { d3 });
  return sandbox.window.CircosScene.layout(plotter(style));
}

describe('Circos GC scene geometry', () => {
  it('connects window midpoints into continuous area bands and breaks at missing data', () => {
    const scene = layout('area');
    const areas = scene.paths.filter(path => ['#27ae60', '#7f8c8d'].includes(path.fill));
    expect(areas).toHaveLength(4);
    for (const path of areas) {
      expect(path.d).toContain('L');
      expect(path.d).not.toContain('A');
      expect(path.d.endsWith('Z')).toBe(true);
    }
    const gcHits = scene.hitBands.flatMap(band => band.regions).filter(region => region.tooltip[0] === 'GC content');
    expect(gcHits).toHaveLength(3);
  });

  it('preserves independent annular sectors in windowed bar mode', () => {
    const scene = layout('bars');
    const bars = scene.paths.filter(path => ['#27ae60', '#7f8c8d', '#bdc3c7'].includes(path.fill));
    expect(bars).toHaveLength(3);
    for (const path of bars) expect(path.d).toContain('A');
  });

  it('rotates scene geometry without changing the configured start angle', () => {
    const { sandbox } = loadScript('src/circos-scene.js', { d3 });
    const plot = plotter('area');
    const initial = sandbox.window.CircosScene.layout(plot).paths[0].d;
    plot.rotationDeg = 90;
    const rotated = sandbox.window.CircosScene.layout(plot).paths[0].d;
    expect(rotated).not.toBe(initial);
    expect(plot.startAngle).toBe(-90);
  });
});

describe('Circos track order', () => {
  it('moves controls, legend and hit bands together and restores saved order', () => {
    const doc = new DOMParser().parseFromString(fs.readFileSync('src/circos-plotter.html', 'utf8'), 'text/html');
    const { sandbox } = loadScript('src/circos-plotter-multi-track.js', { document: doc, d3, structuredClone });
    for (const file of ['circos-scene', 'circos-plotter']) {
      vm.runInContext(fs.readFileSync(`src/${file}.js`, 'utf8'), sandbox);
    }
    const plot = Object.assign(vm.runInContext('Object.create(CircosPlotter.prototype)', sandbox), plotter('area'));
    plot.getCurrentTheme = () => ({ genes: { default: '#123456' }, tracks: {}, chromosomes: ['blue'] });
    plot.trackColors = {};
    plot.showGenes = plot.showGCSkew = true;
    plot.data.genes = [
      { chromosome: 'chr1', start: 0, end: 5, type: 'CDS', track: 'protein_coding', name: 'A', segments: [] },
    ];
    plot.trackData.gc_skew = [{ chromosome: 'chr1', start: 0, end: 100, value: 0.1 }];
    const manager = (plot.multiTrackManager = new sandbox.window.MultiTrackGeneManager(plot));
    let scene;
    plot.redrawPlot = () => {
      scene = sandbox.window.CircosScene.layout(plot);
    };
    const bands = () =>
      scene.hitBands
        .slice(1)
        .sort((a, b) => a.lower - b.lower)
        .map(band => band.regions[0].tooltip[0]);
    plot.redrawPlot();
    expect(bands()).toEqual(['GC content', 'GC skew', 'A']);
    expect(doc.getElementById('track-gc_content-up').disabled).toBe(true);
    doc.getElementById('track-protein_coding-up').click();
    expect(bands()).toEqual(['GC content', 'A', 'GC skew']);
    expect(scene.legend[1].label).toBe('Protein coding');
    const saved = JSON.parse(JSON.stringify(plot.plotParameters()));
    manager.setTrackOrder();
    expect(manager.trackOrder[1]).toBe('gc_skew');
    plot.restoreSettings(saved);
    expect(doc.querySelector('#controls').children[1].dataset.track).toBe('protein_coding');
    manager.setTrackOrder(saved.trackOrder.map(() => 'wig'));
    expect(manager.trackOrder).toEqual(manager.defaultOrder);
  });
});

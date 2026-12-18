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
    multiTrackManager: { groupGenesByType: () => new Map(), geneTracks: {} },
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

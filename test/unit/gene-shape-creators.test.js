import { describe, expect, it, vi } from 'vitest';
import GeneShapeCreators from '../../src/renderer/modules/tracks/GeneShapeCreators.js';

describe('Shared feature glyphs', () => {
  it.each([1, -1])('keeps both clipped edges inside a one-pixel glyph on strand %s', strand => {
    const { parts, className } = GeneShapeCreators.glyph({ strand }, 1, 24, { clipLeft: true, clipRight: true });
    const points = parts[0].path.filter(command => command[0] !== 'Z').map(([, x, y]) => [x, y]);
    expect(points.every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 24)).toBe(true);
    expect(points).toContainEqual([0.5, 4]);
    expect(points).toContainEqual([0.5, 20]);
    expect(className).toBe('gene-arrow left-truncated right-truncated');
  });

  it.each(['-', '-1', -1])('points an unclipped reverse-strand glyph at the left edge for strand %s', strand => {
    const { parts } = GeneShapeCreators.glyph({ type: 'CDS', strand }, 30, 10);
    expect(parts[0].path).toContainEqual(['L', 0, 5]);
    expect(parts[0].path).not.toContainEqual(['L', 30, 5]);
  });

  it('draws only the true directional tip across adjacent circular viewports', () => {
    const feature = { type: 'CDS', strand: -1, start: 95, end: 10 };
    const [before] = GeneShapeCreators.project(feature, { start: 88, end: 100 }, 100);
    const [after] = GeneShapeCreators.project(feature, { start: 0, end: 12 }, 100);
    expect(before).toMatchObject({ start: 95, end: 110, _genbankSourceFeature: feature });
    expect(after).toMatchObject({ start: -5, end: 10, _genbankSourceFeature: feature });

    const beforePath = GeneShapeCreators.glyph(before, 30, 10, { clipRight: true }).parts[0].path;
    const afterPath = GeneShapeCreators.glyph(after, 30, 10, { clipLeft: true }).parts[0].path;
    expect(beforePath).toContainEqual(['L', 0, 5]);
    expect(afterPath).not.toContainEqual(['L', 0, 5]);
  });

  it('uses default feature colors, source annotation colors, user-defined green and operon colors', () => {
    const operon = { color: '#123456' };
    expect(GeneShapeCreators.paint({ type: 'CDS' }, operon).fill).toBe('#123456');
    expect(GeneShapeCreators.paint({ type: 'promoter' }, operon)).toMatchObject({
      fill: '#2563eb',
      accent: '#a855f7',
    });
    const source = { type: 'rRNA', qualifiers: { ApEinfo_fwdcolor: ['#f80'] } };
    expect(GeneShapeCreators.paint({ _genbankSourceFeature: source }, operon).fill).toBe('#ff8800');
    source.userDefined = true;
    expect(GeneShapeCreators.paint(source, operon).fill).toBe('#10b981');
    expect(GeneShapeCreators.paint(source, operon, '#3b82f6').fill).toBe('#3b82f6');
  });

  it('traces the same multipart promoter in Canvas and SVG', () => {
    const feature = { type: 'promoter', strand: -1 };
    const glyph = GeneShapeCreators.glyph(feature, 30, 10);
    const paint = GeneShapeCreators.paint(feature);
    const traced = [];
    const gradient = { addColorStop: vi.fn() };
    const ctx = {
      globalAlpha: 1,
      createLinearGradient: () => gradient,
      beginPath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      moveTo: (...points) => traced.push(['M', ...points]),
      lineTo: (...points) => traced.push(['L', ...points]),
      bezierCurveTo: (...points) => traced.push(['C', ...points]),
      closePath: () => traced.push(['Z']),
    };

    GeneShapeCreators.drawCanvas(ctx, glyph, paint, 1, 10);
    expect(traced).toEqual(glyph.parts.flatMap(part => part.path));
    expect(ctx.fill).toHaveBeenCalledTimes(1);
    expect(ctx.stroke).toHaveBeenCalledTimes(1);
    expect(gradient.addColorStop).toHaveBeenCalledWith(0, paint.fill);
    expect(ctx.lineWidth).toBe(1);
    expect(ctx.strokeStyle).toBe(paint.fill);
    expect(ctx.fillStyle).toBe(paint.fill);
    const svg = GeneShapeCreators.svgPaths(glyph, paint, 0);
    expect(svg).toContain(`fill="none" stroke="${paint.fill}" stroke-width="1"`);
    expect(svg).toContain(`fill="${paint.fill}" stroke="none"`);
  });

  it('draws repeat regions as a horizontal row of ovals whose count grows with width', () => {
    const h = 12;
    const medium = GeneShapeCreators.glyph({ type: 'repeat_region' }, 40, h);
    const wide = GeneShapeCreators.glyph({ type: 'repeat_region' }, 120, h);
    const veryWide = GeneShapeCreators.glyph({ type: 'repeat_region' }, 240, h);

    expect(medium.className).toBe('gene-repeat');
    expect(medium.parts.length).toBeGreaterThanOrEqual(2);
    expect(wide.parts.length).toBeGreaterThan(medium.parts.length);
    expect(veryWide.parts.length).toBeGreaterThan(wide.parts.length);

    // Every part is a closed cubic-Bezier ellipse spanning [0, w] horizontally
    for (const part of wide.parts) {
      expect(part.path[0][0]).toBe('M');
      expect(part.path.filter(cmd => cmd[0] === 'C')).toHaveLength(4);
      expect(part.path[part.path.length - 1]).toEqual(['Z']);
    }

    const xs = wide.parts.flatMap(part =>
      part.path.filter(cmd => cmd[0] !== 'Z').map(cmd => cmd[cmd.length - 2])
    );
    expect(Math.min(...xs)).toBeCloseTo(0, 5);
    expect(Math.max(...xs)).toBeCloseTo(120, 5);

    // Ovals are ordered left-to-right without overlapping
    const ranges = wide.parts.map(part => {
      const partXs = part.path.filter(cmd => cmd[0] !== 'Z').map(cmd => cmd[cmd.length - 2]);
      return [Math.min(...partXs), Math.max(...partXs)];
    });
    for (let i = 1; i < ranges.length; i++) {
      expect(ranges[i][0]).toBeGreaterThan(ranges[i - 1][1]);
    }
  });

  it('falls back to three stacked capsules for very short repeat regions', () => {
    const h = 12;
    const shortRepeat = GeneShapeCreators.glyph({ type: 'repeat_region' }, 16, h);
    expect(shortRepeat.className).toBe('gene-repeat');
    expect(shortRepeat.parts).toHaveLength(3);

    // Stacked vertically: each capsule spans the full width and sits below the previous one
    const yRanges = shortRepeat.parts.map(part => {
      const ys = part.path.filter(cmd => cmd[0] !== 'Z').map(cmd => cmd[cmd.length - 1]);
      return [Math.min(...ys), Math.max(...ys)];
    });
    expect(yRanges[0][1]).toBeLessThan(yRanges[1][0]);
    expect(yRanges[1][1]).toBeLessThan(yRanges[2][0]);
  });

  it('uses jagged clipped edges at truncated ends of repeat regions', () => {
    const clipped = GeneShapeCreators.glyph({ type: 'repeat_region' }, 120, 12, {
      clipLeft: true,
      clipRight: true,
    });
    expect(clipped.className).toBe('gene-repeat left-truncated right-truncated');
    expect(clipped.parts.length).toBeGreaterThanOrEqual(3);
    // Clipped outer units use jagged bands (L commands), interior units remain ellipses (C commands)
    expect(clipped.parts[0].path.some(cmd => cmd[0] === 'L')).toBe(true);
    expect(clipped.parts[1].path.filter(cmd => cmd[0] === 'C')).toHaveLength(4);
    expect(clipped.parts[clipped.parts.length - 1].path.some(cmd => cmd[0] === 'L')).toBe(true);
  });
});

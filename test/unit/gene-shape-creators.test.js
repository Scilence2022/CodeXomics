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
    expect(ctx.lineWidth).toBe(1.6);
    expect(ctx.strokeStyle).toBe(paint.fill);
    expect(ctx.fillStyle).toBe(paint.fill);
    const svg = GeneShapeCreators.svgPaths(glyph, paint, 0);
    expect(svg).toContain(`fill="none" stroke="${paint.fill}" stroke-width="1.6"`);
    expect(svg).toContain(`fill="${paint.fill}" stroke="none"`);
  });

  it.each([1, -1])(
    'draws a baseline for promoter span and a fixed-size arrow independent of width on strand %s',
    strand => {
      const h = 12;
      const short = GeneShapeCreators.glyph({ type: 'promoter', strand }, 8, h);
      const wide = GeneShapeCreators.glyph({ type: 'promoter', strand }, 120, h);

      for (const [glyph, w] of [
        [short, 8],
        [wide, 120],
      ]) {
        expect(glyph.parts).toHaveLength(2);
        const line = glyph.parts[0].path;
        const head = glyph.parts[1].path;
        const baseY = h * (strand === -1 ? 0.12 : 0.88);
        const startX = strand === -1 ? w : 0;
        const endX = strand === -1 ? 0 : w;
        expect(line[0][0]).toBe('M');
        expect(line[0][1]).toBeCloseTo(startX, 5);
        expect(line[0][2]).toBeCloseTo(baseY, 5);
        expect(line[1][0]).toBe('L');
        expect(line[1][1]).toBeCloseTo(endX, 5);
        expect(line[1][2]).toBeCloseTo(baseY, 5);
        const tipX = head[1][1];
        expect((tipX - endX) * strand).toBeCloseTo(GeneShapeCreators.promoterArrowLength(h), 5);
      }

      // Arrowhead geometry is identical regardless of promoter span width
      const headSpan = glyph => {
        const xs = glyph.parts[1].path.slice(0, -1).map(([, x]) => x);
        const ys = glyph.parts[1].path.slice(0, -1).map(([, , y]) => y);
        return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
      };
      expect(headSpan(short).w).toBeCloseTo(headSpan(wide).w, 5);
      expect(headSpan(short).h).toBeCloseTo(headSpan(wide).h, 5);

      // When the 3' end is clipped, only the baseline is drawn
      const clipped = GeneShapeCreators.glyph({ type: 'promoter', strand }, 40, h, {
        clipRight: strand === 1,
        clipLeft: strand === -1,
      });
      expect(clipped.parts).toHaveLength(1);
      expect(clipped.parts[0].path).toHaveLength(2);
    }
  );

  it('offsets promoter SVG labels away from the baseline on each strand', () => {
    const fwd = GeneShapeCreators.createSVGGeneText(
      { type: 'promoter', strand: 1, qualifiers: { label: 'P_tet' } },
      80,
      20,
      {}
    );
    const rev = GeneShapeCreators.createSVGGeneText(
      { type: 'promoter', strand: -1, qualifiers: { label: 'P_bla' } },
      80,
      20,
      {}
    );
    expect(Number(fwd.querySelector('text').getAttribute('y'))).toBeCloseTo(20 * 0.38, 5);
    expect(Number(rev.querySelector('text').getAttribute('y'))).toBeCloseTo(20 * 0.62, 5);
  });

  it('draws repeat regions as a horizontal row of upright rounded rectangles whose count grows with width', () => {
    const h = 12;
    const medium = GeneShapeCreators.glyph({ type: 'repeat_region' }, 40, h);
    const wide = GeneShapeCreators.glyph({ type: 'repeat_region' }, 120, h);
    const veryWide = GeneShapeCreators.glyph({ type: 'repeat_region' }, 240, h);

    expect(medium.className).toBe('gene-repeat');
    expect(medium.parts.length).toBeGreaterThanOrEqual(2);
    expect(wide.parts.length).toBeGreaterThan(medium.parts.length);
    expect(veryWide.parts.length).toBeGreaterThan(wide.parts.length);

    for (const part of wide.parts) {
      expect(part.path[0][0]).toBe('M');
      expect(part.path.filter(cmd => cmd[0] === 'Q')).toHaveLength(4);
      expect(part.path[part.path.length - 1]).toEqual(['Z']);
    }

    const xs = wide.parts.flatMap(part => part.path.filter(cmd => cmd[0] !== 'Z').map(cmd => cmd[cmd.length - 2]));
    expect(Math.min(...xs)).toBeCloseTo(0, 5);
    expect(Math.max(...xs)).toBeCloseTo(120, 5);

    // Tiles are ordered left-to-right without overlapping
    const ranges = wide.parts.map(part => {
      const partXs = part.path.filter(cmd => cmd[0] !== 'Z').map(cmd => cmd[cmd.length - 2]);
      expect(Math.max(...partXs) - Math.min(...partXs)).toBeLessThan(h);
      return [Math.min(...partXs), Math.max(...partXs)];
    });
    for (let i = 1; i < ranges.length; i++) {
      expect(ranges[i][0]).toBeGreaterThan(ranges[i - 1][1]);
    }
  });

  it('keeps even a single clipped tile within its visible span', () => {
    const { parts } = GeneShapeCreators.glyph({ type: 'repeat_region' }, 1, 12, {
      clipLeft: true,
      clipRight: true,
    });
    expect(parts).toHaveLength(1);
    const xs = parts[0].path.slice(0, -1).map(([, x]) => x);
    expect(Math.min(...xs)).toBe(0);
    expect(Math.max(...xs)).toBe(1);
    expect(xs).toContain(0.5);
  });
});

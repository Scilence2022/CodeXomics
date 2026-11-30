import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  sanitizeScreenshotRect,
  scaleScreenshotRectByZoom,
  getWebContentsZoomFactor,
  resolveCaptureRect,
} = require('../../src/main/screenshot-rect.js');

describe('screenshot rect conversion', () => {
  it('sanitizes renderer supplied rects without rounding them yet', () => {
    expect(sanitizeScreenshotRect({ x: 4.25, y: 10.7, width: 100.2, height: 0 })).toEqual({
      x: 4.25,
      y: 10.7,
      width: 100.2,
      height: 0,
    });
    expect(sanitizeScreenshotRect(undefined)).toBeUndefined();
    expect(sanitizeScreenshotRect('nope')).toBeUndefined();
    expect(sanitizeScreenshotRect({ x: Infinity, y: 0, width: 10, height: 10 })).toBeUndefined();
  });

  it('trims an off-screen origin instead of shifting the capture area', () => {
    // The area spans x -5..95; moving the origin to 0 and keeping the width would capture 0..100.
    expect(sanitizeScreenshotRect({ x: -5, y: -2, width: 100, height: 50 })).toEqual({
      x: 0,
      y: 0,
      width: 95,
      height: 48,
    });
  });

  it('rounds edges in capture pixels so a fractional zoomed rect does not grab a neighbouring row', () => {
    // getBoundingClientRect() under 150% zoom: 327.3333 * 1.5 is 490.99999…, which is pixel 491.
    const rect = { x: 327.3333333, y: 263.6666667, width: 1401.6666667, height: 154 };
    expect(resolveCaptureRect(rect, { getZoomFactor: () => 1.5 })).toEqual({
      x: 491,
      y: 395,
      width: 2103,
      height: 232, // 395.5..626.5 rounds outward to 395..627
    });
    expect(resolveCaptureRect({ x: 10.5, y: 3.25, width: 20, height: 4.5 }, { getZoomFactor: () => 1 })).toEqual({
      x: 10,
      y: 3,
      width: 21,
      height: 5,
    });
  });

  it('keeps CSS pixels unchanged while the page is not zoomed', () => {
    const rect = { x: 150, y: 200, width: 220, height: 90 };
    expect(scaleScreenshotRectByZoom(rect, 1)).toEqual(rect);
  });

  it('converts CSS pixels into the zoomed view pixels capturePage expects', () => {
    expect(scaleScreenshotRectByZoom({ x: 100, y: 120, width: 200, height: 80 }, 1.5)).toEqual({
      x: 150,
      y: 180,
      width: 300,
      height: 120,
    });
    expect(scaleScreenshotRectByZoom({ x: 100, y: 120, width: 200, height: 80 }, 0.75)).toEqual({
      x: 75,
      y: 90,
      width: 150,
      height: 60,
    });
  });

  it('rounds outward so a zoomed capture never crops the target', () => {
    const scaled = scaleScreenshotRectByZoom({ x: 10, y: 10, width: 101, height: 101 }, 1.1);
    expect(scaled.x).toBe(11);
    expect(scaled.y).toBe(11);
    expect(scaled.x + scaled.width).toBeGreaterThanOrEqual((10 + 101) * 1.1);
    expect(scaled.y + scaled.height).toBeGreaterThanOrEqual((10 + 101) * 1.1);
  });

  it('falls back to an unscaled rect for unusable zoom factors', () => {
    const rect = { x: 4, y: 6, width: 8, height: 10 };
    for (const factor of [0, -2, Number.NaN, undefined, null]) {
      expect(scaleScreenshotRectByZoom(rect, factor)).toEqual(rect);
    }
    expect(scaleScreenshotRectByZoom(undefined, 2)).toBeUndefined();
  });

  it('reads the zoom factor defensively', () => {
    expect(getWebContentsZoomFactor({ getZoomFactor: () => 2 })).toBe(2);
    expect(getWebContentsZoomFactor({ getZoomFactor: () => 0 })).toBe(1);
    expect(
      getWebContentsZoomFactor({
        getZoomFactor: () => {
          throw new Error('destroyed');
        },
      })
    ).toBe(1);
    expect(getWebContentsZoomFactor(null)).toBe(1);
  });

  it('resolves a capture rect for a zoomed webContents', () => {
    const webContents = { getZoomFactor: () => 1.25 };
    expect(resolveCaptureRect({ x: 40, y: 80, width: 200, height: 100 }, webContents)).toEqual({
      x: 50,
      y: 100,
      width: 250,
      height: 125,
    });
  });

  it('captures the whole page when no rect was requested', () => {
    expect(resolveCaptureRect(undefined, { getZoomFactor: () => 1.5 })).toBeUndefined();
  });
});

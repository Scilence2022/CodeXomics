'use strict';

/**
 * Screenshot rects are measured in the renderer with getBoundingClientRect(), so they arrive
 * in CSS pixels. webContents.capturePage() expects device-independent pixels of the view, and
 * the two only agree while the page zoom factor is 1 — after the user zooms the interface
 * (View > Zoom In/Out) every CSS pixel covers `zoomFactor` device-independent pixels.
 *
 * Renderer rects stay fractional until they are in capture pixels: rounding a zoomed CSS rect
 * first and scaling it afterwards drifts its edges by up to one zoomed pixel.
 */

// getBoundingClientRect() values such as 327.3333 times 1.5 land a hair below the integer they
// stand for; without a tolerance the outward rounding would grab a neighbouring pixel row.
const EDGE_EPSILON = 1e-3;

function sanitizeScreenshotRect(rect) {
  if (!rect || typeof rect !== 'object') return undefined;

  const x = Number(rect.x) || 0;
  const y = Number(rect.y) || 0;
  const width = Number(rect.width) || 0;
  const height = Number(rect.height) || 0;
  if (![x, y, width, height].every(Number.isFinite)) return undefined;

  // Clamp the edges, not the origin: moving a negative origin to 0 while keeping the width
  // would shift the whole capture area instead of trimming the off-screen part.
  const left = Math.max(0, x);
  const top = Math.max(0, y);
  const right = Math.max(left, x + Math.max(0, width));
  const bottom = Math.max(top, y + Math.max(0, height));

  return { x: left, y: top, width: right - left, height: bottom - top };
}

function normalizeZoomFactor(zoomFactor) {
  const factor = Number(zoomFactor);
  return Number.isFinite(factor) && factor > 0 ? factor : 1;
}

/**
 * Scale a CSS-pixel rect to capture pixels and snap it to whole pixels. The edges are scaled
 * and rounded outward rather than the size, so rounding never trims content off the far edge.
 */
function scaleScreenshotRectByZoom(rect, zoomFactor) {
  if (!rect) return undefined;

  const factor = normalizeZoomFactor(zoomFactor);
  const left = Math.max(0, Math.floor(rect.x * factor + EDGE_EPSILON));
  const top = Math.max(0, Math.floor(rect.y * factor + EDGE_EPSILON));
  const right = Math.ceil((rect.x + rect.width) * factor - EDGE_EPSILON);
  const bottom = Math.ceil((rect.y + rect.height) * factor - EDGE_EPSILON);

  return {
    x: left,
    y: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
}

function getWebContentsZoomFactor(webContents) {
  try {
    if (!webContents || typeof webContents.getZoomFactor !== 'function') return 1;
    return normalizeZoomFactor(webContents.getZoomFactor());
  } catch {
    return 1;
  }
}

/**
 * Convert a renderer-supplied CSS-pixel rect into the capture rect for a given webContents.
 * Returns undefined when no rect was requested so the whole page is captured.
 */
function resolveCaptureRect(rect, webContents) {
  return scaleScreenshotRectByZoom(sanitizeScreenshotRect(rect), getWebContentsZoomFactor(webContents));
}

module.exports = {
  sanitizeScreenshotRect,
  scaleScreenshotRectByZoom,
  getWebContentsZoomFactor,
  resolveCaptureRect,
};

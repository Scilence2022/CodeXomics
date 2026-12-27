/**
 * CanvasRendererBase Unit Tests
 *
 * Exercises the real src/renderer/modules/tracks/CanvasRendererBase.js class.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const CanvasRendererBase = require('../../src/renderer/modules/tracks/CanvasRendererBase.js');

class TestCanvasRenderer extends CanvasRendererBase {
  constructor(container, viewport, genomeBrowser, options = {}) {
    super(container, viewport, genomeBrowser, options);
    this.renderCalls = 0;
  }

  render() {
    const start = this._startTiming();
    this.renderCalls++;
    if (this.ctx) {
      this.ctx.fillStyle = 'red';
      this.ctx.fillRect(0, 0, 10, 10);
    }
    this._endTiming(start);
  }

  _onResize() {
    this._applySize();
    this.render();
  }
}

function createContainer(width = 800, height = 600) {
  const el = document.createElement('div');
  el.getBoundingClientRect = () => ({ width, height, top: 0, left: 0, right: width, bottom: height });
  return el;
}

describe('CanvasRendererBase', () => {
  let container;
  let renderer;
  let mockCtx;
  let originalResizeObserver;
  let originalDpr;

  beforeEach(() => {
    originalResizeObserver = globalThis.ResizeObserver;
    originalDpr = window.devicePixelRatio;
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });
    mockCtx = { scale: vi.fn(), fillRect: vi.fn(), fillStyle: '' };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
      cb(0);
      return 42;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    container = createContainer();
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (renderer) {
      renderer.destroy();
      renderer = null;
    }
    if (container && container.parentNode) {
      container.parentNode.removeChild(container);
    }
    if (originalResizeObserver === undefined) delete globalThis.ResizeObserver;
    else globalThis.ResizeObserver = originalResizeObserver;
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: originalDpr });
    vi.restoreAllMocks();
  });

  it('creates and appends canvas with configured class and context options', () => {
    renderer = new TestCanvasRenderer(container, { start: 0, end: 1000 }, null, {
      canvasClassName: 'custom-track-canvas',
      alpha: false,
      contextOptions: { willReadFrequently: true },
    });
    expect(renderer.canvas).toBeInstanceOf(HTMLCanvasElement);
    expect(renderer.canvas.className).toBe('custom-track-canvas');
    expect(container.querySelector('canvas')).toBe(renderer.canvas);
    expect(HTMLCanvasElement.prototype.getContext).toHaveBeenCalledWith('2d', {
      alpha: false,
      willReadFrequently: true,
    });
  });

  it('sets container position to relative and overflow to hidden when static/visible', () => {
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ position: 'static', overflow: 'visible' });
    renderer = new TestCanvasRenderer(container, { start: 0, end: 1000 }, null);
    expect(container.style.position).toBe('relative');
    expect(container.style.overflow).toBe('hidden');
  });

  it('sizes canvas using devicePixelRatio, scales context, and fires onReady callback', () => {
    const onReady = vi.fn();
    renderer = new TestCanvasRenderer(container, { start: 0, end: 1000 }, null, { onReady });
    expect(renderer.canvasWidth).toBe(800);
    expect(renderer.canvasHeight).toBe(600);
    expect(renderer.canvas.width).toBe(1600);
    expect(renderer.canvas.height).toBe(1200);
    expect(renderer.canvas.style.width).toBe('800px');
    expect(renderer.canvas.style.height).toBe('600px');
    expect(mockCtx.scale).toHaveBeenCalledWith(2, 2);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('defers sizing with requestAnimationFrame when container has zero dimensions', () => {
    const empty = createContainer(0, 0);
    document.body.appendChild(empty);
    window.requestAnimationFrame.mockImplementation(() => 99);
    try {
      renderer = new TestCanvasRenderer(empty, { start: 0, end: 1000 }, null);
      renderer._applySize();
      expect(window.requestAnimationFrame).toHaveBeenCalledTimes(2);
      expect(renderer._pendingInitialRender).toBe(99);
      renderer.destroy();
      expect(window.cancelAnimationFrame).toHaveBeenCalledWith(99);
      renderer = null;
    } finally {
      empty.remove();
    }
  });

  it('uses ResizeObserver when available and disconnects it on destroy', () => {
    let observerCallback = null;
    const observe = vi.fn();
    const disconnect = vi.fn();
    globalThis.ResizeObserver = class {
      constructor(cb) {
        observerCallback = cb;
      }
      observe(target) {
        observe(target);
      }
      disconnect() {
        disconnect();
      }
    };
    renderer = new TestCanvasRenderer(container, { start: 0, end: 1000 }, null);
    expect(observe).toHaveBeenCalledWith(container);
    observerCallback([{ target: container }]);
    expect(renderer.renderCalls).toBe(1);
    renderer.destroy();
    expect(disconnect).toHaveBeenCalledTimes(1);
    renderer = null;
  });

  it('falls back to window resize listener when ResizeObserver is unavailable', () => {
    delete globalThis.ResizeObserver;
    renderer = new TestCanvasRenderer(container, { start: 0, end: 1000 }, null);
    window.dispatchEvent(new Event('resize'));
    expect(renderer.renderCalls).toBe(1);
    renderer.destroy();
    window.dispatchEvent(new Event('resize'));
    expect(renderer.renderCalls).toBe(1);
    renderer = null;
  });

  it('tracks render count and timing via getPerformanceReport()', () => {
    renderer = new TestCanvasRenderer(container, { start: 0, end: 1000 }, null);
    expect(renderer.getPerformanceReport()).toEqual({ renderCount: 0, lastRenderTime: 0 });
    renderer.render();
    const report = renderer.getPerformanceReport();
    expect(report.renderCount).toBe(1);
    expect(report.lastRenderTime).toBeGreaterThanOrEqual(0);
  });

  it('throws when subclass does not implement render()', () => {
    class AbstractChild extends CanvasRendererBase {}
    renderer = new AbstractChild(container, { start: 0, end: 100 }, null);
    expect(() => renderer.render()).toThrow('must be implemented');
  });

  it('handles double destroy safely and releases DOM/references', () => {
    renderer = new TestCanvasRenderer(container, { start: 0, end: 1000 }, null);
    renderer.destroy();
    expect(renderer.canvas).toBeNull();
    expect(renderer.ctx).toBeNull();
    expect(renderer.container).toBeNull();
    expect(container.querySelector('canvas')).toBeNull();
    expect(() => renderer.destroy()).not.toThrow();
    renderer = null;
  });
});

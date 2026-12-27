/**
 * Disposable Resource Pattern Unit Tests
 *
 * Exercises all 6 real classes exported by src/renderer/modules/core/Disposable.js.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  Disposable,
  DisposableStore,
  MutableDisposable,
  RefCountedDisposable,
  AsyncDisposable,
  DisposableMap,
} = require('../../src/renderer/modules/core/Disposable.js');

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Disposable', () => {
  it('calls cleanup exactly once and tracks isDisposed', () => {
    const fn = vi.fn();
    const d = new Disposable(fn);
    expect(d.isDisposed).toBe(false);
    d.dispose();
    d.dispose();
    expect(d.isDisposed).toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('supports Disposable.NONE and missing cleanup function', () => {
    expect(() => Disposable.NONE.dispose()).not.toThrow();
    expect(() => new Disposable(null).dispose()).not.toThrow();
  });

  it('rethrows disposal errors while marking disposed and clearing callback', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const boom = vi.fn(() => {
      throw new Error('dispose boom');
    });
    const d = new Disposable(boom);
    expect(() => d.dispose()).toThrow('dispose boom');
    expect(d.isDisposed).toBe(true);
    expect(d._callOnDispose).toBeNull();
    expect(() => d.dispose()).not.toThrow();
    expect(boom).toHaveBeenCalledTimes(1);
  });

  it('Disposable.from combines items, skips invalid values, and continues after sibling errors', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fn1 = vi.fn();
    const fn2 = vi.fn();
    const bad = {
      dispose: vi.fn(() => {
        throw new Error('sibling failure');
      }),
    };
    const combined = Disposable.from(new Disposable(fn1), null, undefined, { dispose: 'nope' }, bad, new Disposable(fn2));
    expect(() => combined.dispose()).not.toThrow();
    expect(fn1).toHaveBeenCalledTimes(1);
    expect(bad.dispose).toHaveBeenCalledTimes(1);
    expect(fn2).toHaveBeenCalledTimes(1);
  });
});

describe('DisposableStore', () => {
  it('manages add, delete, deleteAndDispose, clear, and dispose', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = new DisposableStore();
    const fn1 = vi.fn();
    const fn2 = vi.fn();
    const fn3 = vi.fn();
    const d1 = store.add(new Disposable(fn1));
    const d2 = store.add(new Disposable(fn2));
    const d3 = store.add(new Disposable(fn3));
    expect(store.size).toBe(3);

    expect(store.delete(d1)).toBe(true);
    expect(fn1).not.toHaveBeenCalled();

    store.deleteAndDispose(d2);
    expect(fn2).toHaveBeenCalledTimes(1);
    expect(store.size).toBe(1);

    store.dispose();
    expect(store.isDisposed).toBe(true);
    expect(fn3).toHaveBeenCalledTimes(1);
    expect(store.size).toBe(0);

    // Adding after disposal disposes immediately.
    const late = vi.fn();
    store.add(new Disposable(late));
    expect(late).toHaveBeenCalledTimes(1);
    expect(d3.isDisposed).toBe(true);
  });

  it('clears items without disposing on clear() and disposes remaining items on clearAndDisposeAll()', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = new DisposableStore();
    const kept = vi.fn();
    store.add(new Disposable(kept));
    store.clear();
    expect(store.size).toBe(0);
    expect(kept).not.toHaveBeenCalled();

    const failing = {
      dispose: vi.fn(() => {
        throw new Error('err');
      }),
    };
    const next = vi.fn();
    store.add(failing);
    store.add(new Disposable(next));
    expect(() => store.clearAndDisposeAll()).not.toThrow();
    expect(next).toHaveBeenCalledTimes(1);
    expect(store.size).toBe(0);
  });
});

describe('MutableDisposable', () => {
  it('disposes previous value on replacement, ignores same value, and disposes late assignments', () => {
    const md = new MutableDisposable();
    const fn1 = vi.fn();
    const fn2 = vi.fn();
    const d1 = new Disposable(fn1);
    const d2 = new Disposable(fn2);

    md.value = d1;
    md.value = d1;
    expect(fn1).not.toHaveBeenCalled();

    md.value = d2;
    expect(fn1).toHaveBeenCalledTimes(1);
    expect(md.value).toBe(d2);

    const detached = md.clear();
    expect(detached).toBe(d2);
    expect(fn2).not.toHaveBeenCalled();

    md.value = d2;
    md.dispose();
    expect(md.isDisposed).toBe(true);
    expect(md.value).toBeUndefined();
    expect(fn2).toHaveBeenCalledTimes(1);

    const late = vi.fn();
    md.value = new Disposable(late);
    expect(late).toHaveBeenCalledTimes(1);
  });
});

describe('RefCountedDisposable', () => {
  it('disposes underlying resource only when all references are released', () => {
    const fn = vi.fn();
    const ref = new RefCountedDisposable(new Disposable(fn));
    expect(ref.refCount).toBe(1);
    ref.acquire();
    expect(ref.refCount).toBe(2);
    ref.dispose();
    expect(ref.refCount).toBe(1);
    expect(fn).not.toHaveBeenCalled();
    ref.dispose();
    expect(ref.refCount).toBe(0);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('AsyncDisposable', () => {
  it('runs async cleanup once and shares the disposal promise across concurrent calls', async () => {
    let calls = 0;
    const ad = new AsyncDisposable(async () => {
      calls++;
      await Promise.resolve();
    });
    const p1 = ad.dispose();
    const p2 = ad.dispose();
    await Promise.all([p1, p2]);
    expect(ad.isDisposed).toBe(true);
    expect(calls).toBe(1);
  });

  it('propagates errors from async cleanup', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const ad = new AsyncDisposable(async () => {
      throw new Error('async dispose failed');
    });
    await expect(ad.dispose()).rejects.toThrow('async dispose failed');
  });
});

describe('DisposableMap', () => {
  it('disposes overwritten, deleted, cleared, and post-dispose entries', () => {
    const map = new DisposableMap();
    const fn1 = vi.fn();
    const fn2 = vi.fn();
    const fn3 = vi.fn();
    const d1 = new Disposable(fn1);
    const d2 = new Disposable(fn2);
    const d3 = new Disposable(fn3);

    map.set('a', d1);
    expect(map.has('a')).toBe(true);
    expect(map.get('a')).toBe(d1);
    expect(map.size).toBe(1);
    expect([...map.keys()]).toEqual(['a']);
    expect([...map.values()]).toEqual([d1]);
    expect([...map.entries()]).toEqual([['a', d1]]);

    map.set('a', d2);
    expect(fn1).toHaveBeenCalledTimes(1);

    map.set('b', d3);
    expect(map.delete('a')).toBe(true);
    expect(fn2).toHaveBeenCalledTimes(1);

    map.dispose();
    expect(fn3).toHaveBeenCalledTimes(1);
    expect(map.size).toBe(0);

    const late = vi.fn();
    map.set('c', new Disposable(late));
    expect(late).toHaveBeenCalledTimes(1);
  });
});

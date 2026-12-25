import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProjectDirectoryWatcher, isIgnoredProjectEntry } from '../../src/main/project-directory-watcher';

describe('ProjectDirectoryWatcher', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('debounces recursive changes and ignores catalog metadata and temporary files', async () => {
    const watched = [];
    const watcher = new EventEmitter();
    watcher.close = vi.fn();
    const fsModule = {
      watch: vi.fn((directory, options, callback) => {
        watched.push({ directory, options, callback });
        return watcher;
      }),
    };
    const onChange = vi.fn();
    const directoryWatcher = new ProjectDirectoryWatcher({
      root: '/project',
      onChange,
      debounceMs: 100,
      fsModule,
    });

    expect(await directoryWatcher.start()).toBe('recursive');
    const { callback } = watched[0];
    callback('change', 'Project.GAI');
    callback('change', 'plasmids/.codexomics-write.tmp');
    vi.advanceTimersByTime(150);
    expect(onChange).not.toHaveBeenCalled();

    callback('rename', 'plasmids/pBR322-lysC.gbk');
    callback('change', 'plasmids/pBR322-lysC.gbk');
    vi.advanceTimersByTime(99);
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onChange).toHaveBeenCalledOnce();

    directoryWatcher.stop();
    expect(watcher.close).toHaveBeenCalledOnce();
  });

  it('falls back to a directory tree and picks up newly created folders', async () => {
    const watched = [];
    const directories = new Map([
      ['/project', ['plasmids']],
      ['/project/plasmids', []],
    ]);
    const fsModule = {
      promises: {
        readdir: vi.fn(async directory => {
          if (!directories.has(directory)) {
            const error = new Error('Missing directory');
            error.code = 'ENOENT';
            throw error;
          }
          return directories.get(directory).map(name => ({
            name,
            isDirectory: () => true,
            isSymbolicLink: () => false,
          }));
        }),
      },
      watch: vi.fn((directory, options, callback) => {
        if (options?.recursive) {
          const error = new Error('Recursive watching is unavailable');
          error.code = 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM';
          throw error;
        }
        if (typeof options === 'function') callback = options;
        const watcher = new EventEmitter();
        watcher.close = vi.fn();
        watched.push({ directory, callback, watcher });
        return watcher;
      }),
    };
    const onChange = vi.fn();
    const directoryWatcher = new ProjectDirectoryWatcher({
      root: '/project',
      onChange,
      debounceMs: 100,
      fsModule,
    });

    expect(await directoryWatcher.start()).toBe('directory-tree');
    expect(watched.map(entry => entry.directory)).toEqual(['/project', '/project/plasmids']);

    directories.set('/project', ['plasmids', 'results']);
    directories.set('/project/results', []);
    watched[0].callback('rename', 'results');
    await vi.advanceTimersByTimeAsync(100);
    await Promise.resolve();

    expect(onChange).toHaveBeenCalledOnce();
    expect(watched.map(entry => entry.directory)).toContain('/project/results');
    directoryWatcher.stop();
    expect(watched.every(entry => entry.watcher.close.mock.calls.length === 1)).toBe(true);
  });

  it('recognizes the same excluded entries as the project scanner', () => {
    expect(isIgnoredProjectEntry('Project.GAI')).toBe(true);
    expect(isIgnoredProjectEntry('nested/legacy.prj.gai')).toBe(true);
    expect(isIgnoredProjectEntry('nested/.hidden/result.gbk')).toBe(true);
    expect(isIgnoredProjectEntry('plasmids/pBR322-lysC.gbk')).toBe(false);
    expect(isIgnoredProjectEntry(null)).toBe(false);
  });

  it('observes a real nested file creation on every supported platform', async () => {
    vi.useRealTimers();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codexomics-project-watch-'));
    fs.mkdirSync(path.join(root, 'plasmids'));
    const onChange = vi.fn();
    const directoryWatcher = new ProjectDirectoryWatcher({ root, onChange, debounceMs: 25 });
    try {
      await directoryWatcher.start();
      const target = path.join(root, 'plasmids', 'pBR322-lysC.gbk');
      fs.writeFileSync(target, 'LOCUS');
      await vi.waitFor(
        () => {
          fs.appendFileSync(target, '\n');
          expect(onChange).toHaveBeenCalled();
        },
        { timeout: 8000, interval: 50 }
      );
    } finally {
      directoryWatcher.stop();
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 10000);
});

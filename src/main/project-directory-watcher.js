'use strict';

const fs = require('node:fs');
const path = require('node:path');

const RECURSIVE_WATCH_FALLBACK_CODES = new Set([
  'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM',
  'ERR_INVALID_ARG_VALUE',
  'EINVAL',
  'ENOSYS',
  'EOPNOTSUPP',
  'ENOTSUP',
]);

function isIgnoredProjectEntry(relativePath) {
  if (relativePath === null || relativePath === undefined) return false;
  const normalized = String(relativePath).replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  return parts.some(
    part =>
      part.startsWith('.') ||
      part.startsWith('~') ||
      part.includes('.tmp') ||
      part.includes('.temp') ||
      /^(?:project\.gai|.*\.(?:prj\.gai|genomeproj))$/i.test(part)
  );
}

class ProjectDirectoryWatcher {
  constructor({ root, onChange, onError, debounceMs = 150, fsModule = fs }) {
    this.root = path.resolve(root);
    this.onChange = onChange;
    this.onError = onError;
    this.debounceMs = debounceMs;
    this.fs = fsModule;
    this.watchers = new Map();
    this.mode = null;
    this.timer = null;
    this.stopped = true;
    this.refreshTree = false;
  }

  async start() {
    this.stopped = false;
    try {
      const watcher = this.fs.watch(this.root, { recursive: true }, (eventType, filename) => {
        this.handleChange(this.root, eventType, filename);
      });
      this.attachErrorHandler(this.root, watcher);
      this.watchers.set(this.root, watcher);
      this.mode = 'recursive';
    } catch (error) {
      if (!RECURSIVE_WATCH_FALLBACK_CODES.has(error.code)) {
        this.stop();
        throw error;
      }
      try {
        await this.startDirectoryTree();
      } catch (fallbackError) {
        this.stop();
        throw fallbackError;
      }
    }
    return this.mode;
  }

  async startDirectoryTree() {
    this.mode = 'directory-tree';
    await this.syncDirectoryWatchers();
  }

  attachErrorHandler(directory, watcher) {
    watcher.on('error', error => {
      if (this.stopped) return;
      this.onError?.(error);
      if (this.mode === 'directory-tree') {
        this.refreshTree = true;
        this.schedule();
      }
    });
  }

  async syncDirectoryWatchers() {
    const directories = new Set();
    const visit = async directory => {
      if (this.stopped) return;
      let entries;
      try {
        entries = await this.fs.promises.readdir(directory, { withFileTypes: true });
      } catch (error) {
        if (error.code === 'ENOENT' && directory !== this.root) return;
        throw error;
      }
      directories.add(directory);
      for (const entry of entries) {
        if (entry.isSymbolicLink() || !entry.isDirectory() || isIgnoredProjectEntry(entry.name)) continue;
        await visit(path.join(directory, entry.name));
      }
    };

    await visit(this.root);
    if (this.stopped) return;

    for (const [directory, watcher] of this.watchers) {
      if (!directories.has(directory)) {
        watcher.close();
        this.watchers.delete(directory);
      }
    }
    for (const directory of directories) {
      if (this.watchers.has(directory)) continue;
      const watcher = this.fs.watch(directory, (eventType, filename) => {
        this.handleChange(directory, eventType, filename);
      });
      this.attachErrorHandler(directory, watcher);
      this.watchers.set(directory, watcher);
    }
    this.refreshTree = false;
  }

  handleChange(directory, eventType, filename) {
    if (this.stopped) return;
    const relativePath =
      filename === null || filename === undefined
        ? null
        : path.relative(this.root, path.resolve(directory, String(filename)));
    if (isIgnoredProjectEntry(relativePath)) return;
    if (this.mode === 'directory-tree' && eventType === 'rename') this.refreshTree = true;
    this.schedule();
  }

  schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.stopped) return;
      if (this.refreshTree && this.mode === 'directory-tree') {
        this.syncDirectoryWatchers().catch(error => this.onError?.(error));
      }
      this.onChange?.();
    }, this.debounceMs);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = null;
    for (const watcher of this.watchers.values()) watcher.close();
    this.watchers.clear();
  }
}

module.exports = {
  ProjectDirectoryWatcher,
  isIgnoredProjectEntry,
};

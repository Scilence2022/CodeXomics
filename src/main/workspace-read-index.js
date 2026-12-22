'use strict';

const path = require('node:path');
const { Worker } = require('node:worker_threads');

// The on-disk index is disposable. Worker startup failure (including a runtime
// without node:sqlite), timeout or a failed refresh uses the original readers.
class WorkspaceReadIndex {
  constructor(directory, { timeoutMs = 15000, idleMs = 60000 } = {}) {
    this.directory = directory;
    this.timeoutMs = timeoutMs;
    this.idleMs = idleMs;
    this.requests = new Map();
    this.nextId = 0;
  }

  start() {
    const worker = new Worker(path.join(__dirname, 'workspace-read-worker.js'), {
      workerData: { directory: this.directory },
    });
    this.worker = worker;
    worker.on('message', ({ id, value, error }) => {
      if (this.worker !== worker) return;
      const pending = this.requests.get(id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.requests.delete(id);
      pending.resolve(error ? null : value);
      if (!this.requests.size) {
        this.idleTimer = setTimeout(() => this.close(), this.idleMs);
        this.idleTimer.unref?.();
      }
    });
    const stop = () => {
      if (this.worker === worker) this.close();
    };
    worker.once('error', stop);
    worker.once('exit', stop);
    worker.unref();
  }

  query(kind, filter = {}) {
    clearTimeout(this.idleTimer);
    return new Promise(resolve => {
      try {
        if (!this.worker) this.start();
        const id = ++this.nextId;
        const timer = setTimeout(() => this.close(), this.timeoutMs);
        this.requests.set(id, { resolve, timer });
        this.worker.postMessage({ id, kind, filter });
      } catch {
        this.close();
        resolve(null);
      }
    });
  }

  close() {
    clearTimeout(this.idleTimer);
    const worker = this.worker;
    this.worker = null;
    for (const pending of this.requests.values()) {
      clearTimeout(pending.timer);
      pending.resolve(null);
    }
    this.requests.clear();
    worker?.terminate().catch(() => {});
  }
}

module.exports = { WorkspaceReadIndex };

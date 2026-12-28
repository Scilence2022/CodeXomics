'use strict';

const path = require('node:path');
const { Worker } = require('node:worker_threads');

// The on-disk index is disposable. Worker startup failure (including a runtime
// without node:sqlite), timeout or a failed refresh uses the original readers.
// A worker crash or transient refresh error retries once before falling back,
// so concurrent clients sharing one workspace do not lose the fast path.
const MAX_ATTEMPTS = 2;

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
      if (error && pending.tries + 1 < MAX_ATTEMPTS) {
        pending.tries += 1;
        worker.postMessage({ id, kind: pending.kind, filter: pending.filter });
        return;
      }
      this.settle(pending, error ? null : value);
      if (!this.requests.size) {
        this.idleTimer = setTimeout(() => this.close(), this.idleMs);
        this.idleTimer.unref?.();
      }
    });
    const stop = () => {
      if (this.worker !== worker) return;
      this.worker = null;
      const retryable = [];
      for (const pending of this.requests.values()) {
        if (pending.tries + 1 < MAX_ATTEMPTS) {
          pending.tries += 1;
          retryable.push(pending);
        } else {
          this.settle(pending, null);
        }
      }
      if (!retryable.length) {
        this.close();
        return;
      }
      try {
        this.start();
        for (const pending of retryable) {
          this.worker.postMessage({ id: pending.id, kind: pending.kind, filter: pending.filter });
        }
      } catch {
        this.close();
      }
    };
    worker.once('error', stop);
    worker.once('exit', stop);
    worker.unref();
  }

  settle(pending, value) {
    clearTimeout(pending.timer);
    this.requests.delete(pending.id);
    pending.resolve(value);
  }

  query(kind, filter = {}) {
    clearTimeout(this.idleTimer);
    return new Promise(resolve => {
      try {
        if (!this.worker) this.start();
        const id = ++this.nextId;
        const timer = setTimeout(() => this.close(), this.timeoutMs);
        this.requests.set(id, { id, resolve, timer, kind, filter, tries: 0 });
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

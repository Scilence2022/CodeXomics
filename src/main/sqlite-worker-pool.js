'use strict';

const { Worker } = require('node:worker_threads');

// Reuse a single worker thread per SQLite engine script with an idle timeout.
// Each transaction still opens and closes its own DatabaseSync handle so no
// SQLite file lock or handle is ever held open between operations.
class WorkerClient {
  constructor(scriptPath, { timeoutMs = 30000, idleMs = 30000, label = 'SQLite' } = {}) {
    this.label = label;
    this.scriptPath = scriptPath;
    this.timeoutMs = timeoutMs;
    this.idleMs = idleMs;
    this.worker = null;
    this.idleTimer = null;
    this.nextId = 0;
    this.pending = new Map();
  }

  _start() {
    const worker = new Worker(this.scriptPath, { workerData: { pooled: true } });
    this.worker = worker;
    worker.on('message', ({ id, value, error }) => {
      if (this.worker !== worker) return;
      const entry = this.pending.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(id);
      if (error) {
        entry.reject(new Error(error));
      } else {
        entry.resolve(value);
      }
      this._scheduleIdle();
    });
    const failAll = err => {
      if (this.worker !== worker) return;
      this._teardown(err || new Error(this.label + ' worker exited unexpectedly'));
    };
    worker.once('error', failAll);
    worker.once('exit', code => {
      if (this.worker === worker) {
        failAll(new Error(this.label + ` worker exited with code ${code}`));
      }
    });
  }

  _scheduleIdle() {
    clearTimeout(this.idleTimer);
    if (this.pending.size || !this.worker) return;
    this.worker.unref();
    this.idleTimer = setTimeout(() => this.close(), this.idleMs);
    this.idleTimer.unref?.();
  }

  _teardown(error) {
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
    const worker = this.worker;
    this.worker = null;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
    worker?.terminate().catch(() => {});
  }

  run(payload) {
    clearTimeout(this.idleTimer);
    return new Promise((resolve, reject) => {
      try {
        if (!this.worker) this._start();
        this.worker.ref();
        const id = ++this.nextId;
        const timer = setTimeout(() => {
          this._teardown(new Error(this.label + ' worker operation timed out'));
        }, this.timeoutMs);
        timer.unref?.();
        this.pending.set(id, { resolve, reject, timer });
        this.worker.postMessage({ id, ...payload });
      } catch (error) {
        this._teardown(error);
        reject(error);
      }
    });
  }

  close() {
    this._teardown(new Error(this.label + ' worker closed'));
  }
}

module.exports = { WorkerClient, SqliteWorkerClient: WorkerClient };

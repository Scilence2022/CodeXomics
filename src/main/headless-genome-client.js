'use strict';
const { Worker } = require('node:worker_threads');
const fs = require('node:fs/promises');
const path = require('node:path');
const { genomeSourceId, statVersion, genomeSourceChanged } = require('./genome-source');
const { DEFAULT_MAX_DATASETS, DEFAULT_MAX_TOTAL_BYTES } = require('./headless-genome-service');

// One resident worker owns each parsed source. A replacement is staged in
// isolation, so a timeout, crash or cancellation cannot evict a working copy.
class DatasetWorker {
  constructor(limits, onExit) {
    this.pending = new Map();
    this.nextId = 0;
    this.onExit = onExit;
    const worker = new Worker(path.join(__dirname, 'headless-genome-worker.js'), { workerData: limits });
    this.worker = worker;
    worker.on('message', ({ id, value, error }) => {
      this.pending.get(id)?.(error ? new Error(error) : null, value);
    });
    worker.once('error', error => this.close(error));
    worker.once('exit', () => this.close(new Error('Background genome worker exited')));
  }
  close(error = new Error('Background genome worker closed')) {
    if (this.closed) return;
    this.closed = true;
    this.onExit();
    for (const finish of this.pending.values()) finish(error);
    this.worker.terminate().catch(() => {});
  }
  run(action, args, { signal, timeoutMs = 120000 } = {}) {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      if (this.closed) throw new Error('Background genome worker closed');
      this.worker.ref();
      const id = ++this.nextId;
      const abort = () => finish(signal.reason || new Error('Cancelled'));
      const finish = (error, value) => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (!this.pending.size) this.worker.unref();
        if (error) reject(error);
        else resolve(value);
      };
      const timer = setTimeout(() => finish(new Error('Background genome ' + action + ' timeout')), timeoutMs);
      this.pending.set(id, finish);
      signal?.addEventListener('abort', abort, { once: true });
      try {
        this.worker.postMessage({ id, action, args });
      } catch (error) {
        finish(error);
      }
    });
  }
}

async function identity(file) {
  const canonical = await fs.realpath(file);
  const stats = await fs.stat(canonical, { bigint: true });
  return { genomeId: genomeSourceId(canonical), version: statVersion(stats) };
}

class HeadlessGenomeClient {
  constructor({ maxDatasets = DEFAULT_MAX_DATASETS, maxTotalBytes = DEFAULT_MAX_TOTAL_BYTES } = {}) {
    this.limits = { maxDatasets, maxTotalBytes };
    this.datasets = new Map();
    this.loads = new Map();
    this.queue = Promise.resolve();
    this.generation = 0;
  }
  get(id) {
    return this.datasets.get(id)?.descriptor || null;
  }
  has(id) {
    return this.datasets.has(id);
  }
  list() {
    return Array.from(this.datasets.values(), item => item.descriptor);
  }
  getStats() {
    const totalBytes = this.list().reduce((total, item) => total + item.estimatedBytes, 0);
    return { ...this.limits, count: this.datasets.size, totalBytes };
  }
  close() {
    this.generation++;
    this.staging?.close();
    for (const { worker } of this.datasets.values()) worker.close();
    this.loads.clear();
  }
  async loadFromFile(file, options = {}) {
    const generation = this.generation;
    options.signal?.throwIfAborted();
    const source = await identity(file);
    const key = JSON.stringify([file, source.version]);
    // Independently cancellable requests share only committed revisions.
    const shared = !options.signal && !options.timeoutMs;
    if (shared && this.loads.has(key)) return this.loads.get(key);
    const load = this.queue.then(() => this.stage(file, source, options, generation));
    this.queue = load.catch(() => {});
    if (shared) this.loads.set(key, load);
    try {
      return await load;
    } finally {
      if (this.loads.get(key) === load) this.loads.delete(key);
    }
  }
  async stage(file, source, options, generation) {
    options.signal?.throwIfAborted();
    if (this.generation !== generation) throw new Error('Background genome client closed');
    const old = this.list().find(item => item.genomeId === source.genomeId);
    if (old && this.datasets.get(old.windowId).version === source.version) return old;
    if (!old && this.datasets.size >= this.limits.maxDatasets) {
      throw new Error('Headless genome limit reached. Unload an unused background genome before loading another.');
    }
    const remaining = this.limits.maxTotalBytes - this.getStats().totalBytes + (old?.estimatedBytes || 0);
    let descriptor;
    const worker = new DatasetWorker({ maxDatasets: 1, maxTotalBytes: remaining }, () => {
      if (descriptor) this.datasets.delete(descriptor.windowId);
    });
    this.staging = worker;
    try {
      const loaded = await worker.run('load', [file], options);
      const current = await identity(file);
      options.signal?.throwIfAborted();
      if (
        worker.closed ||
        this.generation !== generation ||
        current.genomeId !== source.genomeId ||
        current.version !== source.version ||
        loaded.version !== source.version ||
        loaded.descriptor.genomeId !== source.genomeId ||
        (old && !this.has(old.windowId))
      ) {
        throw genomeSourceChanged();
      }
      descriptor = loaded.descriptor;
      if (old) this.unload(old.windowId);
      this.datasets.set(descriptor.windowId, { descriptor, worker, version: source.version });
      return descriptor;
    } catch (error) {
      worker.close();
      throw error;
    } finally {
      this.staging = null;
    }
  }
  unload(id) {
    const dataset = this.datasets.get(id);
    if (!dataset) return false;
    dataset.worker.close();
    return true;
  }
  async query(id, name, params, options) {
    const item = this.datasets.get(id);
    if (!item) throw new Error('Background genome is not loaded');
    const result = await item.worker.run('query', [id, name, params], options);
    if (this.datasets.get(id) !== item) throw new Error('Genome changed during query');
    return result;
  }
}
module.exports = { HeadlessGenomeClient };

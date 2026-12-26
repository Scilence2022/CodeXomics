'use strict';
// Local synthetic input, no project or profile data. Includes file I/O.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { performance, monitorEventLoopDelay } = require('node:perf_hooks');
const { HeadlessGenomeClient } = require('../../src/main/headless-genome-client');

const quantile = (samples, fraction) =>
  Number([...samples].sort((a, b) => a - b)[Math.ceil(samples.length * fraction) - 1].toFixed(2));
async function measure(directory, mib) {
  const service = new HeadlessGenomeClient();
  const file = path.join(directory, 'test.fa');
  const row = 'A'.repeat(80) + '\n';
  await fs.writeFile(file, '>fixture\n' + row.repeat(Math.floor((mib * 1024 * 1024) / row.length)));
  const cold = [],
    hot = [],
    delays = [];
  const timer = monitorEventLoopDelay({ resolution: 5 });
  let peak = 0;
  const sampler = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage.rss());
  }, 20);
  try {
    for (let i = 0; i < 30; i++) {
      timer.reset();
      timer.enable();
      const start = performance.now();
      const descriptor = await service.loadFromFile(file);
      cold.push(performance.now() - start);
      const again = performance.now();
      if ((await service.loadFromFile(file)).windowId !== descriptor.windowId) throw Error('Cache miss');
      hot.push(performance.now() - again);
      timer.disable();
      delays.push(timer.max / 1e6);
      service.unload(descriptor.windowId);
    }
    return {
      mib,
      n: cold.length,
      coldWorkerMedianMs: quantile(cold, 0.5),
      hotMedianMs: quantile(hot, 0.5),
      p95OfMaxDelayMs: quantile(delays, 0.95),
      peakProcessRssMiB: Math.round(peak / 1024 / 1024),
    };
  } finally {
    clearInterval(sampler);
    timer.disable();
    service.close();
  }
}
async function main() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-bench-'));
  try {
    for (const size of [32, 64]) console.log(JSON.stringify(await measure(directory, size)));
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

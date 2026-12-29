'use strict';

// Invoke the renderer method in Node, excluding disk I/O, IPC, and drawing.
const FileManager = require('../../src/renderer/modules/FileManager');
const line = 'N'.repeat(80) + '\n';
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const ms = n => Math.round(n * 10) / 10;

async function measure(mib) {
  const length = mib * 1024 * 1024;
  const text = '>x\n' + line.repeat(Math.ceil(length / line.length)).slice(0, length - 3);
  // Flatten the input before starting the timer.
  text.charCodeAt(length - 1);
  const manager = new FileManager({ populateChromosomeSelect() {}, selectChromosome() {} });
  manager.updateLoadedFilesList = () => {};
  manager.currentFile = { data: text };
  const start = performance.now();
  const nextTimer = new Promise(resolve => setTimeout(() => resolve(performance.now() - start), 0));
  await manager.parseFasta();
  const elapsed = performance.now() - start;
  const timer = await nextTimer;
  return { elapsed: ms(elapsed), timer: ms(timer) };
}

async function main() {
  const samples = { 8: [], 31: [], 32: [], 48: [] };
  for (const size of Object.keys(samples)) await measure(Number(size));
  for (let i = 0; i < 7; i++) {
    const order = Object.keys(samples);
    if (i % 2) order.reverse();
    for (const size of order) samples[size].push(await measure(Number(size)));
  }
  for (const [size, runs] of Object.entries(samples)) {
    console.log(
      JSON.stringify({
        mib: Number(size),
        medianParseMs: median(runs.map(r => r.elapsed)),
        medianFirstTimerMs: median(runs.map(r => r.timer)),
        runs,
      })
    );
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

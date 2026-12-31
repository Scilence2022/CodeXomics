'use strict';

// Renderer parser timing in a standalone Node process. Excludes reading, IPC and painting.
const path = require('node:path');
const fs = require('node:fs/promises');
const FileManager = require('../../src/renderer/modules/FileManager');
console.log = () => {};

async function measure(data, method, mode) {
  const initial = { previous: 'A' };
  const browser = { currentSequence: initial, populateChromosomeSelect() {}, selectChromosome() {}, updateStatus() {} };
  const loader = new FileManager(browser);
  loader.currentFile = { data };
  loader.updateLoadedFilesList = () => {};
  const controller = new AbortController();
  if (mode === 'before') controller.abort();
  let timerMs;
  const begin = performance.now();
  const elapsed = () => +(performance.now() - begin).toFixed(2);
  const timer = new Promise(resolve =>
    setTimeout(() => {
      timerMs = elapsed();
      if (mode === 'queued') controller.abort();
      resolve();
    }, 0)
  );
  let outcome = 'completed';
  try {
    await loader[method]({ signal: controller.signal });
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
    outcome = error.name;
  }
  const totalMs = elapsed();
  const published = browser.currentSequence !== initial;
  const timerRanBeforeReturn = timerMs !== undefined;
  await timer;
  return { method, mode, outcome, published, totalMs, timerMs, timerRanBeforeReturn };
}

async function main() {
  const gbk = await fs.readFile(path.resolve(__dirname, '../../test_data/ECOLI.gbk'), 'utf8');
  const fasta = '>demo\n' + 'A'.repeat(gbk.length - 6);
  const rounds = [];
  for (let i = 0; i < 5; i++) {
    const observations = [];
    for (const [method, input] of [
      ['parseGenBank', gbk],
      ['parseFasta', fasta],
    ]) {
      for (const mode of ['baseline', 'queued', 'before']) observations.push(await measure(input, method, mode));
    }
    rounds.push(observations);
  }
  return { node: process.version, codeUnits: gbk.length, threshold: 32 * 1024 * 1024, rounds };
}
main()
  .then(data => process.stdout.write(JSON.stringify(data, null, 2) + '\n'))
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  });

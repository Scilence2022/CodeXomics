'use strict';

// Derive each workload independently. A run is the unit of replication for editor percentiles.
const fs = require('node:fs/promises');
const path = require('node:path');
const directory = process.argv[2] ? path.resolve(process.argv[2]) : __dirname;
const read = file => fs.readFile(path.join(directory, file), 'utf8');

function quantile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(p * sorted.length) - 1];
}
const median = values => quantile(values, 0.5);
const round = n => Number(n.toFixed(2));

function typing(rows) {
  return Object.values(Object.groupBy(rows, row => JSON.stringify(row.settings))).map(group => {
    const sync = group.map(row => row.samples.map(([ms]) => ms));
    const frames = group.map(row => row.samples.map(([, ms]) => ms));
    const syncP95 = sync.map(values => quantile(values, 0.95));
    const frameP95 = frames.map(values => quantile(values, 0.95));
    const retained = group.map(row => (row.retained - row.before) / 1048576);
    return {
      settings: group[0].settings,
      steps: group.map(row => row.steps),
      sampleSizes: sync.map(values => values.length),
      longTasks: group.flatMap(row => row.longTasks).length,
      syncP50Ms: median(sync.map(median)),
      syncP95Ms: median(syncP95),
      frameP95Ms: median(frameP95),
      retainedMiB: round(median(retained)),
      byRun: { syncP95Ms: syncP95, frameP95Ms: frameP95, retainedMiB: retained.map(round) },
    };
  });
}

function imports(rounds) {
  return Object.values(Object.groupBy(rounds.flat(), row => row.method + '/' + row.mode)).map(group => {
    const times = group.map(row => row.totalMs);
    const timers = group.map(row => row.timerMs).filter(Number.isFinite);
    return {
      method: group[0].method,
      mode: group[0].mode,
      count: group.length,
      aborted: group.filter(row => row.outcome === 'AbortError').length,
      published: group.filter(row => row.published).length,
      minMs: round(Math.min(...times)),
      medianMs: round(median(times)),
      maxMs: round(Math.max(...times)),
      timerMedianMs: timers.length ? round(median(timers)) : null,
    };
  });
}

async function main() {
  const rows = (await read('editor.ndjson')).trim().split('\n').map(JSON.parse);
  const { rounds } = JSON.parse(await read('import.json'));
  console.log(JSON.stringify({ typing: typing(rows), imports: imports(rounds) }, null, 2));
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

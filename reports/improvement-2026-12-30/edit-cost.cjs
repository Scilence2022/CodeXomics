'use strict';

// Synthetic document operations only. No DOM, rendering, disk writes or network.
const Session = require('../../src/renderer/modules/editing/DirectSequenceEditSession');
function measure(count, coalesce) {
  const browser = {
    currentChromosome: 'sample',
    genomeLoadId: 'run',
    currentSequence: { sample: 'A'.repeat(50000) },
    currentAnnotations: {
      sample: Array.from({ length: count }, (_, i) => ({
        type: 'misc_feature',
        start: 100 + i * 10,
        end: 104 + i * 10,
        strand: 1,
        qualifiers: { note: 'Example annotation ' + i },
      })),
    },
    sourceFeatures: { sample: {} },
  };
  const session = new Session(browser);
  session.setEditMode(true, { interactive: false });
  const times = [];
  for (let i = 0; i < 45; i++) {
    const start = performance.now();
    session.applyOperation(
      { type: 'insert', position: i + 1, sequence: 'C' },
      { immediateRender: true, coalesceKey: coalesce ? 'run' : null }
    );
    const elapsed = performance.now() - start;
    if (i >= 5) times.push(elapsed);
  }
  times.sort((a, b) => a - b);
  const stack = session.getRecord().undoStack;
  const snapshotCount = stack.reduce((n, row) => n + row.beforeAnnotations.length + row.afterAnnotations.length, 0);
  return {
    count,
    coalesce,
    steps: stack.length,
    snapshotCount,
    medianMs: +((times[19] + times[20]) / 2).toFixed(3),
    p95Ms: +times[37].toFixed(3),
  };
}

const rounds = [];
for (let i = 0; i < 3; i++) {
  const round = [];
  for (const n of [0, 250, 2000]) for (const merge of [false, true]) round.push(measure(n, merge));
  rounds.push(round);
}
console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch, rounds }, null, 2));

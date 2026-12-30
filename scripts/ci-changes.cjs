'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');

// Actions checks out the synthetic PR merge. Compare its actual tree with its first parent.
// Count both sides of a rename so moving a shipped file out of src still exercises packaging.
function affectsPackaging(file) {
  return /^(?:package(?:-lock)?\.json$|src\/|\.agent\/skills\/|tools_registry\/|assets\/|test_data\/|build\/|bin\/|packages\/[^/]+\/package\.json$|scripts\/(?:generate-dmg-|update-version\.js|generate-tool-registry-manifest\.js|ci-changes\.cjs|check-packaged-app\.cjs)|\.github\/workflows\/ci\.yml$)/.test(
    file
  );
}

function changedCoverage(diff, lcov) {
  const changes = new Map();
  let lines;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) lines = null;
    if (line.startsWith('+++ b/src/')) {
      lines = new Set();
      changes.set(line.slice(6), lines);
    }
    const range = line.match(/^@@ -[0-9,]+ \+(\d+)(?:,(\d+))? @@/);
    if (range && lines) {
      for (let i = 0; i < Number(range[2] ?? 1); i++) lines.add(Number(range[1]) + i);
    }
  }
  const rows = [];
  for (const record of lcov.split('end_of_record')) {
    const file = record.match(/^SF:(.+)/m)?.[1]?.replaceAll('\\', '/');
    const changed = changes.get(file);
    if (!changed) continue;
    const measured = [...record.matchAll(/^DA:(\d+),(\d+)/gm)].filter(row => changed.has(+row[1]));
    const missing = measured.filter(row => +row[2] === 0).map(row => Number(row[1]));
    if (measured.length) rows.push({ file, measured: measured.length, missing });
  }
  return rows.sort((a, b) => b.missing.length - a.missing.length);
}

async function main(mode, base = 'HEAD^1') {
  const diff = (...args) =>
    execFileSync('git', ['diff', '--no-renames', ...args, base, 'HEAD', '--'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  if (mode === 'packaging') {
    const required = diff('--name-only', '-z').split('\0').some(affectsPackaging);
    console.log('packaging=' + required);
    return;
  }
  if (mode !== 'coverage') throw Error('Expected packaging or coverage');
  const rows = changedCoverage(diff('--unified=0'), await fs.readFile('coverage/lcov.info', 'utf8'));
  const total = rows.reduce((n, r) => n + r.measured, 0);
  const missed = rows.reduce((n, r) => n + r.missing.length, 0);
  console.log('## Changed source lines in Vitest coverage');
  console.log(
    total
      ? `${total - missed} of ${total} measured lines hit. Electron tests run separately.`
      : 'No changed lines in the coverage report.'
  );
  for (const row of rows.filter(r => r.missing.length).slice(0, 20)) {
    const name = row.file.replace(/[^A-Za-z0-9_./-]/g, '_');
    console.log(
      `- ${name} missed ${row.missing.length} of ${row.measured} lines (first misses ${row.missing.slice(0, 8).join(', ')})`
    );
  }
}
if (require.main === module) {
  main(...process.argv.slice(2)).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
module.exports = { affectsPackaging, changedCoverage };

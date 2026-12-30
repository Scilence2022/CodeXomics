'use strict';

// Run after npm run test:coverage on the source snapshot being compared.
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const cwd = path.resolve(__dirname, '../..');
const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trimEnd();
const base = git('rev-parse', 'e1fd684f');
const head = git('rev-parse', 'HEAD');

async function collect() {
  const files = git('ls-files', 'src/*.js').split('\n');
  const sizes = [];
  for (const file of files)
    sizes.push({ file, lines: (await fs.readFile(path.join(cwd, file), 'utf8')).split('\n').length - 1 });
  const touches = new Map();
  for (const file of git(
    'log',
    '--first-parent',
    '--format=',
    '--name-only',
    base + '..' + head,
    '--',
    'src/*.js'
  ).split('\n')) {
    if (file) touches.set(file, (touches.get(file) || 0) + 1);
  }
  const changes = new Map();
  let changed;
  for (const line of git('diff', '--unified=0', base, head, '--', 'src/*.js').split('\n')) {
    if (line.startsWith('+++ b/')) {
      changed = new Set();
      changes.set(line.slice(6), changed);
    }
    const hunk = line.match(/^@@ -[0-9,]+ \+(\d+)(?:,(\d+))? @@/);
    if (hunk) for (let i = 0; i < Number(hunk[2] ?? 1); i++) changed.add(Number(hunk[1]) + i);
  }
  const coverage = new Map();
  for (const record of (await fs.readFile(path.join(cwd, 'coverage/lcov.info'), 'utf8')).split('end_of_record')) {
    const file = record.match(/^SF:(.+)/m)?.[1]?.replaceAll('\\', '/');
    if (!file) continue;
    const entries = [...record.matchAll(/^DA:(\d+),(\d+)/gm)];
    const hit = rows => rows.filter(row => Number(row[2]) > 0).length;
    const delta = entries.filter(row => changes.get(file)?.has(+row[1]));
    coverage.set(file, { lines: entries.length, hit: hit(entries), changed: delta.length, changedHit: hit(delta) });
  }
  const rows = sizes.map(r => ({ ...r, touches: touches.get(r.file) || 0, coverage: coverage.get(r.file) }));
  const sum = key => rows.reduce((n, r) => n + (r.coverage?.[key] || 0), 0);
  const byMiss = (a, b) => b.coverage.changed - b.coverage.changedHit - (a.coverage.changed - a.coverage.changedHit);
  return {
    base,
    head,
    commits: +git('rev-list', '--first-parent', '--count', base + '..' + head),
    src: git('diff', '--shortstat', base, head, '--', 'src').trim(),
    files: rows.length,
    newlines: rows.reduce((n, r) => n + r.lines, 0),
    above2000: rows.filter(r => r.lines > 2000).length,
    changedLines: sum('changed'),
    changedHit: sum('changedHit'),
    noCoverageEntry: [...changes.keys()].filter(file => !coverage.has(file)),
    highChurn: rows.sort((a, b) => b.touches - a.touches).slice(0, 10),
    missed: rows
      .filter(r => r.coverage?.changed)
      .sort(byMiss)
      .slice(0, 12),
    surfaces: require('../../tools_registry/generated/tool-surfaces.json').counts,
  };
}
collect()
  .then(result => console.log(JSON.stringify(result, null, 2)))
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  });

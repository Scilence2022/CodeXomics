'use strict';

// Isolated storage experiment. Run with Electron in Node mode, see README.md.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { AnalysisRunStore, computeRunSha256 } = require('../../src/main/analysis-run-store');
const { WorkspaceReadIndex } = require('../../src/main/workspace-read-index');
const { WorkspaceChatSessionStore } = require('../../src/main/workspace-chat-session-store');

async function time(operation) {
  const samples = [];
  for (let i = -3; i < 30; i++) {
    const start = performance.now();
    await operation();
    if (i >= 0) samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return { p50: +samples[14].toFixed(3), p95: +samples[28].toFixed(3) };
}

async function measureRuns(dir, count, kib) {
  const storageFilePath = path.join(dir, 'workspace-analysis-runs.json');
  const store = new AnalysisRunStore({ storageFilePath });
  const runs = Array.from({ length: count }, (_, i) => {
    const run = {
      runId: 'run_' + i,
      kind: 'compare_genomes',
      createdAt: new Date(100000 - i).toISOString(),
      conversationId: 'c' + (i % 5),
      projectIds: ['p' + (i % 2)],
      parameters: {},
      inputs: [],
      summary: { comparedCount: 1 },
      genomes: [{ genomeName: 'sample', padding: 'x'.repeat(kib * 1024) }],
    };
    run.sha256 = computeRunSha256(run);
    return run;
  });
  await fs.writeFile(storageFilePath, JSON.stringify({ schemaVersion: 1, runs }, null, 2));
  const limit = 15;
  const list = () => store.listRuns({ projectId: 'p0', limit });
  const summaries = runs.map(run => store.toSummary(run));
  const cached = () => structuredClone(summaries.filter(s => s.projectIds.includes('p0')).slice(0, limit));
  const readIndex = new WorkspaceReadIndex(dir);
  const indexedStore = new AnalysisRunStore({ storageFilePath, readIndex });
  const workerList = () => indexedStore.listRuns({ projectId: 'p0', limit });
  const db = new DatabaseSync(path.join(dir, 'list-' + count + '-' + kib + '.sqlite'));
  try {
    db.exec(`CREATE TABLE runs (seq INTEGER PRIMARY KEY, summary TEXT, payload TEXT);
      CREATE TABLE projects (project TEXT, seq INTEGER, PRIMARY KEY (project, seq));
      BEGIN`);
    const insert = db.prepare('INSERT INTO runs VALUES (?, ?, ?)');
    const link = db.prepare('INSERT INTO projects VALUES (?, ?)');
    runs.forEach((run, i) => {
      insert.run(count - i, JSON.stringify(summaries[i]), JSON.stringify(run));
      link.run(run.projectIds[0], count - i);
    });
    db.exec('COMMIT');
    const stmt = db.prepare(`SELECT summary FROM projects JOIN runs USING(seq)
        WHERE project = ? ORDER BY seq DESC LIMIT ?`);
    const query = () => stmt.all('p0', limit).map(row => JSON.parse(row.summary));
    assert.deepEqual(query(), await list());
    assert.deepEqual(cached(), await list());
    const started = performance.now();
    const first = await workerList();
    const workerFirstMs = +(performance.now() - started).toFixed(3);
    assert.deepEqual(first, await list());
    assert.deepEqual(await readIndex.query('runs', { projectId: 'p0', limit }), first);
    return {
      count,
      kib,
      archiveBytes: (await fs.stat(storageFilePath)).size,
      list: await time(list),
      cache: await time(cached),
      sqlite: await time(query),
      workerFirstMs,
      worker: await time(workerList),
    };
  } finally {
    readIndex.close();
    db.close();
  }
}

async function measureChat(dir, count) {
  const storageFilePath = path.join(dir, 'sessions.json');
  const messages = Array.from({ length: 100 }, (_, i) => ({
    id: 'm' + i,
    timestamp: new Date(i).toISOString(),
    sender: i % 2 ? 'assistant' : 'user',
    message: 'x'.repeat(1024),
  }));
  const sessions = Array.from({ length: count }, (_, i) => ({ id: 's' + i, revision: 1, messages }));
  await fs.writeFile(storageFilePath, JSON.stringify({ version: 2, sessions }));
  const store = new WorkspaceChatSessionStore({ storageFilePath });
  let revision = 1;
  const save = await time(async () => {
    const saved = await store.saveSession({ id: 's0', expectedRevision: revision, messages });
    assert.equal(saved.id, 's0');
    assert.equal(saved.revision, ++revision);
  });
  return { count, archiveBytes: (await fs.stat(storageFilePath)).size, save };
}

async function main() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-storage-'));
  try {
    const runtime = new DatabaseSync(':memory:');
    const sqlite = runtime.prepare('SELECT sqlite_version() AS version').get().version;
    runtime.close();
    const runs = [],
      chat = [];
    for (const [count, kib] of [
      [10, 4],
      [100, 4],
      [100, 128],
      [100, 480],
    ]) {
      runs.push(await measureRuns(dir, count, kib));
    }
    for (const count of [1, 10, 100]) chat.push(await measureChat(dir, count));
    console.log(
      JSON.stringify(
        {
          platform: process.platform,
          arch: process.arch,
          electron: process.versions.electron,
          node: process.versions.node,
          sqlite,
          unit: 'ms',
          runs,
          chat,
        },
        null,
        2
      )
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

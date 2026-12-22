'use strict';

const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const { openIndex, transaction } = require('./workspace-index-db');
const { AnalysisRunStore } = require('./analysis-run-store');
const { projectSummaries } = require('./project-references');

const directory = workerData.directory;
const store = new AnalysisRunStore({ storageFilePath: path.join(directory, 'workspace-analysis-runs.json') });
let db;

// The stores replace their files atomically. Include inode and change time to
// detect another process replacing a same-size snapshot between requests.
function fingerprint(file) {
  try {
    const stat = fs.statSync(file, { bigint: true });
    return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function rebuild(kind, data) {
  if (kind === 'projects') {
    db.exec('DELETE FROM projects');
    const insert = db.prepare('INSERT INTO projects VALUES (?,?)');
    for (const [position, project] of projectSummaries(data).entries()) {
      insert.run(position, JSON.stringify(project));
    }
    return;
  }
  db.exec('DELETE FROM membership; DELETE FROM runs;');
  const insert = db.prepare('INSERT INTO runs VALUES (?,?,?)');
  const link = db.prepare('INSERT OR IGNORE INTO membership VALUES (?,?)');
  for (const [position, run] of (data?.runs ?? []).entries()) {
    const summary = store.toSummary(run);
    insert.run(position, summary.conversationId, JSON.stringify(summary));
    for (const project of summary.projectIds) link.run(project, position);
  }
}

function query(kind, filter) {
  if (kind !== 'projects' && kind !== 'runs') throw new Error('Unsupported workspace query');
  const file = kind === 'projects' ? path.join(directory, 'projects.json') : store.storageFilePath;
  const stamp = fingerprint(file);
  const current = () => db.prepare('SELECT fingerprint FROM sources WHERE kind=?').get(kind)?.fingerprint === stamp;
  // Keep the version check and rows in the same snapshot, even with multiple app instances.
  const hit = transaction(db, false, () => (current() ? select(kind, filter) : null));
  if (hit) return hit;
  const data = stamp === null ? null : JSON.parse(fs.readFileSync(file, 'utf8'));
  return transaction(db, true, () => {
    if (fingerprint(file) !== stamp) throw new Error('Snapshot changed during read');
    if (!current()) {
      rebuild(kind, data);
      db.prepare('INSERT OR REPLACE INTO sources VALUES (?,?)').run(kind, stamp);
      if (fingerprint(file) !== stamp) throw new Error('Snapshot changed during indexing');
    }
    return select(kind, filter);
  });
}

function select(kind, { projectId, conversationId, limit }) {
  if (kind === 'projects') {
    return db
      .prepare('SELECT summary FROM projects ORDER BY position')
      .all()
      .map(row => JSON.parse(row.summary));
  }
  const args = [];
  let sql = 'SELECT summary FROM runs';
  if (projectId) {
    sql += ' JOIN membership USING(position) WHERE project=?';
    args.push(projectId);
  }
  if (conversationId) {
    sql += projectId ? ' AND conversation=?' : ' WHERE conversation=?';
    args.push(conversationId);
  }
  return db
    .prepare(sql + ' ORDER BY position LIMIT ?')
    .all(...args, limit)
    .map(row => JSON.parse(row.summary));
}

openIndex(directory).then(
  connection => {
    db = connection;
    parentPort.on('message', ({ id, kind, filter }) => {
      try {
        parentPort.postMessage({ id, value: query(kind, filter) });
      } catch {
        parentPort.postMessage({ id, error: true });
      }
    });
  },
  () => parentPort.close()
);

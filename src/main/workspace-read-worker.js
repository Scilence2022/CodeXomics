'use strict';

const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { AnalysisRunStore } = require('./analysis-run-store');
const { projectSummaries } = require('./workspace-projects');

const directory = workerData.directory;
const store = new AnalysisRunStore({ storageFilePath: path.join(directory, 'workspace-analysis-runs.json') });
const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE runs (position INTEGER PRIMARY KEY, conversation TEXT, summary TEXT NOT NULL);
  CREATE INDEX by_chat ON runs(conversation, position);
  CREATE TABLE membership (project TEXT, position INTEGER, PRIMARY KEY(project,position));`);
const insert = db.prepare('INSERT INTO runs VALUES (?,?,?)');
const link = db.prepare('INSERT OR IGNORE INTO membership VALUES (?,?)');
const versions = new Map();
let projects = [];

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

function refresh(file, build) {
  const before = fingerprint(file);
  if (versions.get(file) === before) return;
  const data = before === null ? null : JSON.parse(fs.readFileSync(file, 'utf8'));
  if (fingerprint(file) !== before) throw new Error('Snapshot changed during read');
  build(data);
  versions.set(file, before);
}

function indexRuns(data) {
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM membership; DELETE FROM runs;');
    for (const [position, run] of (data?.runs ?? []).entries()) {
      const summary = store.toSummary(run);
      insert.run(position, summary.conversationId, JSON.stringify(summary));
      for (const project of summary.projectIds) link.run(project, position);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function query(kind, { projectId, conversationId, limit }) {
  if (kind === 'projects') {
    refresh(path.join(directory, 'projects.json'), data => {
      projects = projectSummaries(data);
    });
    return projects;
  }
  if (kind !== 'runs') throw new Error('Unsupported workspace query');
  refresh(store.storageFilePath, indexRuns);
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

parentPort.on('message', ({ id, kind, filter }) => {
  try {
    parentPort.postMessage({ id, value: query(kind, filter) });
  } catch {
    parentPort.postMessage({ id, error: true });
  }
});

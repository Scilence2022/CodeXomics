'use strict';

// Isolated pilot. Only the verification harness invokes this worker. No userData
// lookup, renderer IPC or automatic migration on application startup.
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const path = require('node:path');

function runCatalogPilot(directory, request) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { directory, request } });
    let response;
    worker.once('message', value => {
      response = value;
    });
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code || !response) reject(new Error('Project catalog worker exited without a result'));
      else resolve(response);
    });
  });
}

function execute(db, request) {
  switch (request.action) {
    case 'import': {
      const { projects, recentProjects = [], ...metadata } = request.catalog;
      if (!projects || typeof projects !== 'object' || Array.isArray(projects)) {
        throw new Error('Invalid project catalog');
      }
      db.exec(`CREATE TABLE catalog_meta (snapshot TEXT NOT NULL);
        CREATE TABLE projects (id TEXT PRIMARY KEY, version INTEGER NOT NULL, snapshot TEXT NOT NULL);
        CREATE TABLE recent (seq INTEGER PRIMARY KEY, id TEXT UNIQUE REFERENCES projects(id) ON DELETE CASCADE);
        CREATE TABLE drafts (id TEXT PRIMARY KEY REFERENCES projects(id), base_version INTEGER NOT NULL, snapshot TEXT NOT NULL);
        CREATE TABLE history (project_id TEXT, kind TEXT, record_id TEXT, PRIMARY KEY(project_id,kind,record_id));
        CREATE TABLE inputs (run_id TEXT, ordinal INTEGER, genome_id TEXT, source_sha TEXT, PRIMARY KEY(run_id,ordinal));
        CREATE INDEX input_version ON inputs(genome_id,source_sha,run_id);
        PRAGMA user_version=1;`);
      db.prepare('INSERT INTO catalog_meta VALUES (?)').run(JSON.stringify(metadata));
      const insert = db.prepare('INSERT INTO projects VALUES (?,1,?)');
      const draft = db.prepare('INSERT INTO drafts VALUES (?,1,?)');
      for (const [id, p] of Object.entries(projects)) {
        if (!id || !p || typeof p !== 'object' || Array.isArray(p)) throw new Error('Invalid project');
        const snapshot = JSON.stringify(p);
        insert.run(id, snapshot);
        if (p.hasUnsavedChanges || !(p.projectFilePath || p.xmlFilePath || p.filePath)) draft.run(id, snapshot);
      }
      for (const id of [...new Set(recentProjects)]
        .filter(id => Object.hasOwn(projects, id))
        .slice(0, 10)
        .reverse()) {
        db.prepare('INSERT INTO recent(id) VALUES (?)').run(id);
      }
      const link = db.prepare('INSERT OR IGNORE INTO history VALUES (?,?,?)');
      for (const session of request.sessions ?? []) {
        for (const ref of session.projects ?? []) link.run(ref.id, 'session', session.id);
      }
      const input = db.prepare('INSERT INTO inputs VALUES (?,?,?,?)');
      for (const run of request.runs ?? []) {
        for (const id of run.projectIds ?? []) link.run(id, 'run', run.runId);
        (run.inputs ?? []).forEach((item, i) =>
          input.run(run.runId, i, item.genomeId ?? null, item.sourceSha256 ?? null)
        );
      }
      return { imported: Object.keys(projects).length };
    }
    case 'touch':
      db.prepare('INSERT OR REPLACE INTO recent(id) VALUES (?)').run(request.id);
      db.exec('DELETE FROM recent WHERE seq NOT IN (SELECT seq FROM recent ORDER BY seq DESC LIMIT 10)');
      return { saved: true };
    case 'save': {
      const { project, expected } = request;
      const snapshot = JSON.stringify(project);
      const result = db
        .prepare('UPDATE projects SET version=version+1,snapshot=? WHERE id=? AND version=?')
        .run(snapshot, project.id, expected);
      if (!result.changes) throw new Error('Project revision conflict');
      if (project.hasUnsavedChanges || !(project.projectFilePath || project.xmlFilePath || project.filePath)) {
        db.prepare('INSERT OR REPLACE INTO drafts VALUES (?,?,?)').run(project.id, expected + 1, snapshot);
      } else db.prepare('DELETE FROM drafts WHERE id=?').run(project.id);
      return { version: expected + 1 };
    }
    case 'history': {
      const linked = db
        .prepare('SELECT kind,record_id FROM history WHERE project_id=? ORDER BY kind,record_id')
        .all(request.id);
      const matching = db
        .prepare(
          `SELECT DISTINCT i.run_id FROM inputs i JOIN history h ON h.kind='run' AND h.record_id=i.run_id
        WHERE h.project_id=? AND i.genome_id=? AND i.source_sha=? ORDER BY i.run_id`
        )
        .all(request.id, request.genomeId, request.sha256);
      return { linked, matching: matching.map(row => row.run_id) };
    }
    case 'export': {
      if (
        db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').get()
      ) {
        throw new Error('Invalid pilot database');
      }
      const projects = Object.fromEntries(
        db
          .prepare('SELECT id,snapshot FROM projects ORDER BY rowid')
          .all()
          .map(row => [row.id, JSON.parse(row.snapshot)])
      );
      const recentProjects = db
        .prepare('SELECT id FROM recent ORDER BY seq DESC')
        .all()
        .map(row => row.id);
      const drafts = db
        .prepare('SELECT id FROM drafts ORDER BY id')
        .all()
        .map(row => row.id);
      return {
        catalog: {
          ...JSON.parse(db.prepare('SELECT snapshot FROM catalog_meta').get().snapshot),
          projects,
          recentProjects,
        },
        drafts,
      };
    }
    default:
      throw new Error('Unsupported project catalog operation');
  }
}

if (!isMainThread && workerData?.request) {
  const { DatabaseSync } = require('node:sqlite');
  const { directory, request } = workerData;
  const db = new DatabaseSync(path.join(directory, 'project-pilot.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (version !== (request.action === 'import' ? 0 : 1)) throw new Error('Unexpected pilot database version');
    const result = execute(db, request);
    db.exec('COMMIT');
    parentPort.postMessage(result);
  } finally {
    // Closing a connection rolls back any uncommitted transaction.
    db.close();
  }
}
module.exports = { runCatalogPilot };

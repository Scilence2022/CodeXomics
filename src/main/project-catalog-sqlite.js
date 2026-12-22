'use strict';

// One worker per transaction. Only the main process resolves the active database directory.
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const path = require('node:path');

async function runCatalogDatabase(directory, request) {
  const fs = require('node:fs/promises');
  const file = path.join(directory, 'workspace.sqlite');
  if (request.action === 'import') {
    try {
      await (await fs.open(file, 'wx', 0o600)).close();
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    const stat = await fs.lstat(file + suffix).catch(error => {
      if (!suffix || error.code !== 'ENOENT') throw error;
    });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('Invalid catalog path');
  }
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

const { randomUUID, createHash } = require('node:crypto');
const SCHEMA_VERSION = 2;
const APPLICATION_ID = 0x4358504d; // CXPM
const digest = project => createHash('sha256').update(JSON.stringify(project)).digest('hex');

function appendRevision(db, id, version, project) {
  if (
    typeof id !== 'string' ||
    !id ||
    !project ||
    typeof project !== 'object' ||
    Array.isArray(project) ||
    (Object.hasOwn(project, 'id') && project.id !== id)
  ) {
    throw new Error('Invalid project identity');
  }
  const hasFiles = Object.hasOwn(project, 'files');
  if (hasFiles && !Array.isArray(project.files)) throw new Error('Invalid project files');
  const draft = project.hasUnsavedChanges || !(project.projectFilePath || project.xmlFilePath || project.filePath);
  // Keep the files key in place. JSON property order participates in legacy draft revisions.
  const body = hasFiles ? { ...project, files: [] } : project;
  db.prepare('INSERT INTO project_revisions VALUES (?,?,?,?,?)').run(
    id,
    version,
    JSON.stringify(body),
    Number(Boolean(draft)),
    digest(project)
  );
  const { projectSummaries } = require('./project-references');
  const [summary] = projectSummaries({ projects: { [id]: project } });
  db.prepare('INSERT OR REPLACE INTO project_summaries VALUES (?,?)').run(id, JSON.stringify(summary ?? null));
  const insert = db.prepare('INSERT INTO project_files VALUES (?,?,?,?)');
  for (const [position, member] of (project.files ?? []).entries()) {
    if (!member || typeof member !== 'object' || Array.isArray(member)) throw new Error('Invalid project member');
    insert.run(id, version, position, JSON.stringify(member));
  }
}

function readRevision(db, id, version) {
  const row = db.prepare('SELECT body,checksum FROM project_revisions WHERE id=? AND version=?').get(id, version);
  if (!row) throw new Error('Missing project revision');
  const project = JSON.parse(row.body);
  if (Object.hasOwn(project, 'files')) {
    project.files = db
      .prepare('SELECT member FROM project_files WHERE id=? AND version=? ORDER BY position')
      .all(id, version)
      .map(item => JSON.parse(item.member));
  }
  if (digest(project) !== row.checksum) throw new Error('Project revision checksum mismatch');
  return project;
}

function token(version) {
  return path.basename(workerData.directory) + ':' + version;
}

function metadata(db) {
  return JSON.parse(db.prepare('SELECT snapshot FROM catalog_meta').get().snapshot);
}

function recentIds(db) {
  return db
    .prepare('SELECT id FROM recent ORDER BY seq DESC')
    .all()
    .map(row => row.id);
}

function commitPatch(db, request) {
  const meta = metadata(db);
  const pending = new Map((meta.pendingManifestSaves || []).map(item => [item.id, item]));
  const updated = new Map();
  const head = db.prepare('SELECT version,removed FROM projects WHERE id=?');
  for (const change of request.confirm ?? request.changes) {
    const { id, expected } = change;
    if (typeof id !== 'string' || !id || updated.has(id)) throw new Error('Invalid project change');
    const current = head.get(id);
    if (
      current?.removed &&
      change.reopen === true &&
      expected === null &&
      change.project?.id === id &&
      !request.pending
    ) {
      const result = execute(db, { action: 'restore', id, expected: current.version });
      const next = execute(db, { action: 'save', project: change.project, expected: result.version });
      updated.set(id, token(next.version));
      continue;
    }
    if (current?.removed || (current ? token(current.version) : null) !== expected) {
      throw new Error('Project changed elsewhere. Reopen it before saving.');
    }
    let project = change.project;
    if (request.confirm) {
      const record = pending.get(id);
      if (!current || !record || record.version !== expected) throw new Error('Project publication conflict');
      project = readRevision(db, id, current.version);
      project.hasUnsavedChanges = false;
      if (record.redirect) {
        project.projectFilePath = project.xmlFilePath = record.target;
        project.xmlFileName = path.basename(record.target);
        if (project.filePath) project.filePath = record.target;
      }
    }
    pending.delete(id);
    if (project === null) {
      if (current) execute(db, { action: 'remove', id, expected: current.version });
      updated.set(id, null);
    } else {
      if (project?.id !== id) throw new Error('Invalid project identity');
      const { version } = execute(db, { action: current ? 'save' : 'create', project, expected: current?.version });
      updated.set(id, token(version));
      if (request.pending?.id === id) pending.set(id, { ...request.pending, version: token(version) });
    }
  }
  if (request.recent?.clear) db.exec('DELETE FROM recent');
  for (const id of request.recent?.touch || []) execute(db, { action: 'touch', id });
  if (updated.size) {
    if (pending.size) meta.pendingManifestSaves = [...pending.values()];
    else delete meta.pendingManifestSaves;
    meta.lastSaved = new Date().toISOString();
    db.prepare('UPDATE catalog_meta SET snapshot=?').run(JSON.stringify(meta));
  }
  return { success: true, error: null, revisions: Object.fromEntries(updated), recentProjects: recentIds(db) };
}

function execute(db, request) {
  switch (request.action) {
    case 'commit':
      return commitPatch(db, request);
    case 'summaries': {
      const projects = db
        .prepare(
          'SELECT summary FROM project_summaries JOIN projects USING(id) WHERE removed=0 ORDER BY projects.rowid'
        )
        .all()
        .map(row => JSON.parse(row.summary))
        .filter(Boolean)
        .sort((a, b) => a.name.localeCompare(b.name));
      return { projects };
    }
    case 'workspace': {
      // Only reconcile kinds whose authoritative archive was readable. Never
      // copy chat messages, report bodies, or filesystem permissions into history.
      db.exec(
        'CREATE TEMP TABLE links(project_id TEXT,kind TEXT,record_id TEXT,PRIMARY KEY(project_id,kind,record_id))'
      );
      const add = db.prepare('INSERT OR IGNORE INTO links VALUES (?,?,?)');
      for (const [kind, refs] of Object.entries(request.links)) {
        if (!['run', 'session'].includes(kind)) throw new Error('Unknown workspace history kind');
        for (const [projectId, recordId] of refs) add.run(projectId, kind, recordId);
        db.prepare(
          'DELETE FROM history WHERE kind=? AND NOT EXISTS (SELECT 1 FROM links l WHERE l.project_id=history.project_id AND l.kind=history.kind AND l.record_id=history.record_id)'
        ).run(kind);
      }
      db.exec('INSERT OR IGNORE INTO history SELECT * FROM links');
      const counts = db
        .prepare('SELECT project_id AS id,kind,count(*) AS total FROM history GROUP BY project_id,kind')
        .all();
      return {
        ...execute(db, { action: 'summaries' }),
        counts: counts.filter(row => Object.hasOwn(request.links, row.kind)),
      };
    }
    case 'project': {
      const row = db.prepare('SELECT version FROM projects WHERE id=? AND removed=0').get(request.id);
      return { project: row ? readRevision(db, request.id, row.version) : null };
    }
    case 'import': {
      const { projects, recentProjects = [], ...metadata } = request.catalog;
      if (!projects || typeof projects !== 'object' || Array.isArray(projects)) {
        throw new Error('Invalid project catalog');
      }
      db.exec(`CREATE TABLE catalog_meta (snapshot TEXT NOT NULL);
        CREATE TABLE projects (id TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL,
          removed INTEGER NOT NULL DEFAULT 0 CHECK(removed IN (0,1)),
          FOREIGN KEY(id,version) REFERENCES project_revisions(id,version) DEFERRABLE INITIALLY DEFERRED);
        CREATE TABLE project_revisions (id TEXT REFERENCES projects(id), version INTEGER, body TEXT NOT NULL,
          draft INTEGER NOT NULL CHECK(draft IN (0,1)), checksum TEXT NOT NULL, PRIMARY KEY(id,version));
        CREATE TABLE project_files (id TEXT, version INTEGER, position INTEGER, member TEXT NOT NULL,
          PRIMARY KEY(id,version,position), FOREIGN KEY(id,version) REFERENCES project_revisions(id,version));
        CREATE VIEW drafts AS SELECT id,version FROM projects JOIN project_revisions USING(id,version) WHERE draft=1 AND removed=0;
        CREATE TABLE project_summaries (id TEXT PRIMARY KEY REFERENCES projects(id), summary TEXT NOT NULL);
        CREATE TABLE recent (seq INTEGER PRIMARY KEY, id TEXT UNIQUE REFERENCES projects(id) ON DELETE CASCADE);
        PRAGMA application_id=${APPLICATION_ID};
        CREATE TABLE history (project_id TEXT, kind TEXT, record_id TEXT, PRIMARY KEY(project_id,kind,record_id));
        CREATE TABLE inputs (run_id TEXT, ordinal INTEGER, genome_id TEXT, source_sha TEXT, PRIMARY KEY(run_id,ordinal));
        CREATE INDEX input_version ON inputs(genome_id,source_sha,run_id);
        PRAGMA user_version=${SCHEMA_VERSION};`);
      db.prepare('INSERT INTO catalog_meta VALUES (?)').run(JSON.stringify(metadata));
      const insert = db.prepare('INSERT INTO projects(id,version) VALUES (?,1)');
      if (!Array.isArray(recentProjects)) throw new Error('Invalid recent project list');
      if (
        metadata.pendingManifestSaves !== undefined &&
        (!Array.isArray(metadata.pendingManifestSaves) || metadata.pendingManifestSaves.length)
      ) {
        throw new Error('Resolve pending project saves before migration');
      }
      for (const [id, project] of Object.entries(projects)) {
        insert.run(id);
        appendRevision(db, id, 1, project);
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
    case 'touch': {
      const result = db
        .prepare('INSERT OR REPLACE INTO recent(id) SELECT id FROM projects WHERE id=? AND removed=0')
        .run(request.id);
      if (!result.changes) throw new Error('Project is no longer registered');
      db.exec('DELETE FROM recent WHERE seq NOT IN (SELECT seq FROM recent ORDER BY seq DESC LIMIT 10)');
      return { saved: true };
    }
    case 'create': {
      const { project } = request;
      const result = db
        .prepare('INSERT INTO projects(id,version) VALUES (?,1) ON CONFLICT(id) DO NOTHING')
        .run(project.id);
      if (!result.changes) throw new Error('Project identity already exists');
      appendRevision(db, project.id, 1, project);
      return { version: 1 };
    }
    case 'remove':
    case 'restore':
    case 'save': {
      const { expected, action } = request;
      const id = action === 'save' ? request.project.id : request.id;
      if (!Number.isSafeInteger(expected) || expected < 1 || !Number.isSafeInteger(expected + 1)) {
        throw new Error('Invalid expected revision');
      }
      // Removal retains the last content revision. Only explicit restore may revive
      // that identity, and it always advances the version to invalidate stale editors.
      if (action === 'remove') {
        const result = db
          .prepare('UPDATE projects SET removed=1 WHERE id=? AND version=? AND removed=0')
          .run(id, expected);
        if (!result.changes) throw new Error('Project revision conflict');
        db.prepare('DELETE FROM recent WHERE id=?').run(id);
        return { version: expected, removed: true };
      }
      const result = db
        .prepare('UPDATE projects SET version=version+1, removed=0 WHERE id=? AND version=? AND removed=?')
        .run(id, expected, Number(action === 'restore'));
      if (!result.changes) throw new Error('Project revision conflict');
      const project = action === 'restore' ? readRevision(db, id, expected) : request.project;
      appendRevision(db, id, expected + 1, project);
      return { version: expected + 1 };
    }
    case 'heads':
      return { projects: db.prepare('SELECT id,version,removed FROM projects ORDER BY rowid').all() };
    case 'revision':
      return { project: readRevision(db, request.id, request.version) };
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
    case 'load':
    case 'export': {
      if (
        request.action === 'export' &&
        (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
          db.prepare('PRAGMA foreign_key_check').get())
      ) {
        throw new Error('Invalid catalog database');
      }
      const heads = db.prepare('SELECT id,version FROM projects WHERE removed=0 ORDER BY rowid').all();
      const projects = Object.fromEntries(heads.map(row => [row.id, readRevision(db, row.id, row.version)]));
      const recentProjects = recentIds(db);
      const meta = metadata(db);
      if (request.action === 'load') {
        return {
          catalog: { ...meta, projects, recentProjects },
          revisions: Object.fromEntries(heads.map(row => [row.id, token(row.version)])),
        };
      }
      if (meta.pendingManifestSaves?.length) throw new Error('Resolve pending project saves before export');
      const drafts = db
        .prepare('SELECT id FROM drafts ORDER BY id')
        .all()
        .map(row => row.id);
      return {
        catalog: {
          ...meta,
          catalogGeneration: randomUUID(),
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

if (!isMainThread && require.main === module && workerData?.request) {
  const { DatabaseSync } = require('node:sqlite');
  const { directory, request } = workerData;
  const file = path.join(directory, 'workspace.sqlite');
  const importing = request.action === 'import';
  const readOnly = ['export', 'history', 'revision', 'heads', 'load', 'project', 'summaries'].includes(request.action);
  const db = new DatabaseSync(file, { readOnly });
  try {
    db.exec('PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON');
    db.exec(readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    const owner = db.prepare('PRAGMA application_id').get().application_id;
    if (
      importing
        ? version || owner || db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()
        : (version !== SCHEMA_VERSION && !(version === 1 && request.action === 'export')) || owner !== APPLICATION_ID
    ) {
      throw new Error('Unexpected catalog database version');
    }
    const result = execute(db, request);
    db.exec('COMMIT');
    parentPort.postMessage(result);
  } finally {
    // Closing a connection rolls back any uncommitted transaction.
    db.close();
  }
}
module.exports = { runCatalogDatabase, SCHEMA_VERSION };

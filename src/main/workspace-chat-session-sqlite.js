'use strict';

// Pooled worker with per-transaction DatabaseSync connections. Only the main
// process resolves the active database directory.
const { isMainThread, parentPort, workerData } = require('node:worker_threads');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { SqliteWorkerClient } = require('./sqlite-worker-pool');

const SCHEMA_VERSION = 1;
const APPLICATION_ID = 0x43584353; // CXCS
const MAX_SESSIONS = 100;
const workerClient = isMainThread ? new SqliteWorkerClient(__filename) : null;

async function runChatSessionDatabase(directory, request) {
  const fs = require('node:fs/promises');
  const file = path.join(directory, 'chat-sessions.sqlite');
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
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('Invalid chat session database path');
  }
  return workerClient.run({ directory, request });
}

function buildFtsQuery(raw) {
  if (typeof raw !== 'string') return '';
  const terms = raw
    .trim()
    .split(/\s+/)
    .map(term => term.replace(/"/g, '').trim())
    .filter(Boolean)
    .slice(0, 12);
  if (!terms.length) return '';
  return terms.map(term => `"${term}"*`).join(' AND ');
}

function sessionSummary(record) {
  return {
    id: record.id,
    revision: record.revision,
    title: record.title,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    projects: Array.isArray(record.projects) ? record.projects : [],
    scope: record.scope || { mode: 'active', windowIds: [], genomeNames: [] },
    messageCount: Array.isArray(record.messages) ? record.messages.length : 0,
    preview:
      (Array.isArray(record.messages) ? record.messages.find(m => m.sender === 'user')?.message : '')?.slice(0, 100) ||
      '',
  };
}

function upsertSession(db, record) {
  db.prepare(
    `INSERT OR REPLACE INTO sessions
      (id, revision, copied_from, checkpoint_id, title, created_at, updated_at, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    record.id,
    record.revision,
    record.copiedFrom ?? null,
    record.checkpointId ?? null,
    record.title,
    record.createdAt,
    record.updatedAt,
    JSON.stringify(record)
  );
  db.prepare('DELETE FROM session_projects WHERE session_id=?').run(record.id);
  const insertProj = db.prepare('INSERT OR REPLACE INTO session_projects VALUES (?,?,?)');
  for (const ref of record.projects || []) {
    if (ref?.id && ref?.name) insertProj.run(record.id, ref.id, ref.name);
  }
  const body = (record.messages || [])
    .map(msg => (typeof msg?.message === 'string' ? msg.message : ''))
    .filter(Boolean)
    .join('\n');
  db.prepare('DELETE FROM session_fts WHERE session_id=?').run(record.id);
  db.prepare('INSERT INTO session_fts(session_id, title, body) VALUES (?,?,?)').run(record.id, record.title, body);
}

function pruneExcessSessions(db) {
  const excess = db
    .prepare('SELECT id FROM sessions ORDER BY updated_at DESC, rowid DESC LIMIT -1 OFFSET ?')
    .all(MAX_SESSIONS);
  if (!excess.length) return;
  const delSession = db.prepare('DELETE FROM sessions WHERE id=?');
  const delFts = db.prepare('DELETE FROM session_fts WHERE session_id=?');
  for (const row of excess) {
    delFts.run(row.id);
    delSession.run(row.id);
  }
}

function execute(db, request) {
  switch (request.action) {
    case 'import': {
      const sessions = Array.isArray(request.sessions) ? request.sessions : null;
      if (!sessions) throw new Error('Invalid chat sessions archive');
      db.exec(`CREATE TABLE sessions (
          id TEXT PRIMARY KEY NOT NULL,
          revision INTEGER NOT NULL,
          copied_from TEXT,
          checkpoint_id TEXT,
          title TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          payload_json TEXT NOT NULL
        );
        CREATE INDEX idx_sessions_updated ON sessions(updated_at DESC);
        CREATE INDEX idx_sessions_copy ON sessions(copied_from, checkpoint_id);
        CREATE TABLE session_projects (
          session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
          project_id TEXT NOT NULL,
          project_name TEXT NOT NULL,
          PRIMARY KEY(session_id, project_id)
        );
        CREATE INDEX idx_session_projects_pid ON session_projects(project_id);
        CREATE VIRTUAL TABLE session_fts USING fts5(session_id UNINDEXED, title, body, tokenize='unicode61');
        PRAGMA application_id=${APPLICATION_ID};
        PRAGMA user_version=${SCHEMA_VERSION};`);
      for (const session of sessions) {
        if (!session || typeof session.id !== 'string' || !session.id) {
          throw new Error('Invalid chat session record');
        }
        upsertSession(db, { ...session, revision: session.revision || 1 });
      }
      pruneExcessSessions(db);
      return { imported: db.prepare('SELECT count(*) AS total FROM sessions').get().total };
    }
    case 'list': {
      const rows = request.projectId
        ? db
            .prepare(
              `SELECT s.payload_json FROM sessions s
               JOIN session_projects sp ON sp.session_id = s.id
               WHERE sp.project_id = ?
               ORDER BY s.updated_at DESC`
            )
            .all(request.projectId)
        : db.prepare('SELECT payload_json FROM sessions ORDER BY updated_at DESC').all();
      return { sessions: rows.map(row => sessionSummary(JSON.parse(row.payload_json))) };
    }
    case 'get': {
      const { sessionId, checkpointId } = request;
      if (!sessionId || typeof sessionId !== 'string') return { session: null };
      if (checkpointId) {
        const copy = db
          .prepare('SELECT payload_json FROM sessions WHERE copied_from=? AND checkpoint_id=? LIMIT 1')
          .get(sessionId, checkpointId);
        if (copy) return { session: JSON.parse(copy.payload_json) };
      }
      const row = db.prepare('SELECT payload_json FROM sessions WHERE id=?').get(sessionId);
      return { session: row ? JSON.parse(row.payload_json) : null };
    }
    case 'save': {
      const { normalizeSummaries } = require('./genome-summaries');
      const {
        normalizeScope,
        normalizeProjects,
        normalizeMessages,
        deriveTitle,
      } = require('./workspace-chat-session-store');
      const input = request.input || {};
      const now = new Date().toISOString();
      const requestedId = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : `ws_chat_${randomUUID()}`;
      const existingRow = db.prepare('SELECT payload_json FROM sessions WHERE id=?').get(requestedId);
      const current = existingRow ? JSON.parse(existingRow.payload_json) : null;
      const conflict = (input.expectedRevision ?? 0) !== (current?.revision ?? 0);
      const existing = conflict ? null : current;
      if (input.preserveExisting === true && !existing && db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count >= MAX_SESSIONS) throw new Error('Chat capacity reached; existing sessions preserved');
      const messages = normalizeMessages(input.messages);
      const copiedFrom = conflict ? requestedId : existing?.copiedFrom;
      const summaries = [...normalizeSummaries(input.summaries ?? existing?.summaries).values()];
      const title = deriveTitle({
        title: input.title || existing?.title || (!messages.length && summaries[0]?.genomeName),
        messages,
      });
      const record = {
        id: conflict ? `ws_chat_${randomUUID()}` : requestedId,
        revision: (existing?.revision || 0) + 1,
        ...(copiedFrom ? { copiedFrom } : {}),
        ...(typeof input.checkpointId === 'string' ? { checkpointId: input.checkpointId } : {}),
        title: conflict ? `Copy of ${title}` : title,
        createdAt: existing?.createdAt || input.createdAt || now,
        updatedAt: now,
        projects: normalizeProjects(input.projects ?? existing?.projects),
        summaries,
        scope: normalizeScope(input.scope || existing?.scope),
        messages,
      };
      upsertSession(db, record);
      pruneExcessSessions(db);
      return { session: record };
    }
    case 'delete': {
      const { sessionId, expectedRevision } = request;
      if (!sessionId || typeof sessionId !== 'string') return { deleted: false };
      const row = db.prepare('SELECT revision FROM sessions WHERE id=?').get(sessionId);
      if (!row) return { deleted: false };
      if (expectedRevision !== undefined && row.revision !== expectedRevision) {
        return { deleted: false, conflict: true };
      }
      db.prepare('DELETE FROM session_fts WHERE session_id=?').run(sessionId);
      db.prepare('DELETE FROM sessions WHERE id=?').run(sessionId);
      return { deleted: true, id: sessionId };
    }
    case 'clear': {
      db.exec('DELETE FROM session_fts; DELETE FROM sessions;');
      return { cleared: true };
    }
    case 'search': {
      const ftsQuery = buildFtsQuery(request.query);
      const limit = Number.isSafeInteger(request.limit) ? Math.min(Math.max(request.limit, 1), 100) : 20;
      if (!ftsQuery) {
        return { results: [] };
      }
      const sql = request.projectId
        ? `SELECT s.payload_json, snippet(session_fts, 2, '[', ']', '...', 18) AS snippet, bm25(session_fts) AS rank
           FROM session_fts
           JOIN sessions s ON s.id = session_fts.session_id
           JOIN session_projects sp ON sp.session_id = s.id
           WHERE session_fts MATCH ? AND sp.project_id = ?
           ORDER BY rank, s.updated_at DESC
           LIMIT ?`
        : `SELECT s.payload_json, snippet(session_fts, 2, '[', ']', '...', 18) AS snippet, bm25(session_fts) AS rank
           FROM session_fts
           JOIN sessions s ON s.id = session_fts.session_id
           WHERE session_fts MATCH ?
           ORDER BY rank, s.updated_at DESC
           LIMIT ?`;
      const rows = request.projectId
        ? db.prepare(sql).all(ftsQuery, request.projectId, limit)
        : db.prepare(sql).all(ftsQuery, limit);
      return {
        results: rows.map(row => ({
          ...sessionSummary(JSON.parse(row.payload_json)),
          snippet: row.snippet || '',
        })),
      };
    }
    case 'export': {
      if (
        db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').get()
      ) {
        throw new Error('Invalid chat session database');
      }
      const rows = db.prepare('SELECT payload_json FROM sessions ORDER BY updated_at DESC').all();
      return { sessions: rows.map(row => JSON.parse(row.payload_json)) };
    }
    case 'health': {
      const integrityCheck = db.prepare('PRAGMA integrity_check').get().integrity_check;
      const foreignKeyViolations = db.prepare('PRAGMA foreign_key_check').all().length;
      return {
        ok: integrityCheck === 'ok' && foreignKeyViolations === 0,
        integrityCheck,
        foreignKeyViolations,
        schemaVersion: db.prepare('PRAGMA user_version').get().user_version,
        pageCount: db.prepare('PRAGMA page_count').get().page_count,
        pageSize: db.prepare('PRAGMA page_size').get().page_size,
        freelistCount: db.prepare('PRAGMA freelist_count').get().freelist_count,
        sessionCount: db.prepare('SELECT count(*) AS total FROM sessions').get().total,
        projectLinkCount: db.prepare('SELECT count(*) AS total FROM session_projects').get().total,
        ftsRowCount: db.prepare('SELECT count(*) AS total FROM session_fts').get().total,
      };
    }
    default:
      throw new Error('Unsupported chat session database operation');
  }
}

function handleWorkerRequest(directory, request) {
  const { DatabaseSync } = require('node:sqlite');
  const file = path.join(directory, 'chat-sessions.sqlite');
  const importing = request.action === 'import';
  const readOnly = ['list', 'get', 'search', 'export', 'health'].includes(request.action);
  const db = new DatabaseSync(file, { readOnly });
  try {
    db.exec('PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON');
    db.exec(readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    const owner = db.prepare('PRAGMA application_id').get().application_id;
    if (
      importing
        ? version || owner || db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()
        : version !== SCHEMA_VERSION || owner !== APPLICATION_ID
    ) {
      throw new Error('Unexpected chat session database version');
    }
    const result = execute(db, request);
    db.exec('COMMIT');
    return result;
  } finally {
    db.close();
  }
}

if (!isMainThread && require.main === module && workerData?.pooled) {
  parentPort.on('message', ({ id, directory, request }) => {
    try {
      const value = handleWorkerRequest(directory, request);
      parentPort.postMessage({ id, value });
    } catch (error) {
      parentPort.postMessage({ id, error: error?.message || String(error) });
    }
  });
}

module.exports = {
  runChatSessionDatabase,
  buildFtsQuery,
  SCHEMA_VERSION,
  closeChatSessionWorker: () => workerClient?.close(),
};

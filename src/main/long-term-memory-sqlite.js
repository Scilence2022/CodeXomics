'use strict';

// Pooled worker with per-transaction DatabaseSync connections for persistent
// AI long-term memory (global user preferences + project-scoped research facts).
const { isMainThread, parentPort, workerData } = require('node:worker_threads');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { SqliteWorkerClient } = require('./sqlite-worker-pool');
const { storageDirectory } = require('./workspace-storage');

const SCHEMA_VERSION = 1;
const APPLICATION_ID = 0x43584c4d; // CXLM
const MAX_MEMORIES_PER_SCOPE = 500;
const VALID_SCOPES = new Set(['global', 'project']);
const VALID_CATEGORIES = new Set(['preference', 'fact', 'workflow', 'decision', 'general']);
const workerClient = isMainThread ? new SqliteWorkerClient(__filename) : null;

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

async function resolveMemoryDbFile(userDataDir, createDir = true) {
  const root = await storageDirectory(userDataDir, createDir);
  return path.join(root, 'long-term-memory.sqlite');
}

async function runLongTermMemoryDatabase(userDataDir, request) {
  const fs = require('node:fs/promises');
  const readOnly = ['list', 'search', 'health'].includes(request.action);
  let root;
  let exists = true;
  try {
    root = await storageDirectory(userDataDir, !readOnly);
  } catch (error) {
    if (readOnly && error.code === 'ENOENT') exists = false;
    else throw error;
  }
  const file = root ? path.join(root, 'long-term-memory.sqlite') : null;
  if (exists) {
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.nlink !== 1) throw new Error('Invalid long-term memory database path');
    } catch (error) {
      if (error.code === 'ENOENT') exists = false;
      else throw error;
    }
  }
  if (!exists && readOnly) {
    if (request.action === 'health') {
      return {
        ok: true,
        initialized: false,
        integrityCheck: 'ok',
        foreignKeyViolations: 0,
        schemaVersion: SCHEMA_VERSION,
        memoryCount: 0,
        globalCount: 0,
        projectCount: 0,
        ftsRowCount: 0,
        diskBytes: 0,
      };
    }
    return { memories: [] };
  }
  if (!exists) {
    try {
      await (await fs.open(file, 'wx', 0o600)).close();
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  const result = await workerClient.run({ file, request });
  if (request.action === 'health') {
    let diskBytes = 0;
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      const stat = await fs.lstat(file + suffix).catch(() => null);
      if (stat?.isFile()) diskBytes += stat.size;
    }
    return { ...result, initialized: true, diskBytes };
  }
  return result;
}

function ensureSchema(db) {
  const version = db.prepare('PRAGMA user_version').get().user_version;
  const owner = db.prepare('PRAGMA application_id').get().application_id;
  if (!version && !owner && !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
    db.exec(`CREATE TABLE memories (
        id TEXT PRIMARY KEY NOT NULL,
        scope TEXT NOT NULL CHECK(scope IN ('global','project')),
        project_id TEXT,
        category TEXT NOT NULL DEFAULT 'general',
        content TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'user',
        importance INTEGER NOT NULL DEFAULT 3 CHECK(importance BETWEEN 1 AND 5),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_accessed_at TEXT
      );
      CREATE INDEX idx_memories_scope_proj ON memories(scope, project_id, importance DESC, updated_at DESC);
      CREATE VIRTUAL TABLE memories_fts USING fts5(memory_id UNINDEXED, category, content, tokenize='unicode61');
      PRAGMA application_id=${APPLICATION_ID};
      PRAGMA user_version=${SCHEMA_VERSION};`);
    return;
  }
  if (version !== SCHEMA_VERSION || owner !== APPLICATION_ID) {
    throw new Error('Unexpected long-term memory database version');
  }
}

function formatRow(row) {
  return {
    id: row.id,
    scope: row.scope,
    projectId: row.project_id || null,
    category: row.category,
    content: row.content,
    source: row.source,
    importance: row.importance,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastAccessedAt: row.last_accessed_at || null,
    ...(row.snippet !== undefined ? { snippet: row.snippet } : {}),
  };
}

function syncFts(db, id, category, content) {
  db.prepare('DELETE FROM memories_fts WHERE memory_id=?').run(id);
  db.prepare('INSERT INTO memories_fts(memory_id, category, content) VALUES (?,?,?)').run(id, category, content);
}

function scopeClause(scopeMode, projectId) {
  if (scopeMode === 'global_only') return { where: "m.scope='global'", params: [] };
  if (scopeMode === 'project_only') {
    if (!projectId) return { where: '1=0', params: [] };
    return { where: "m.scope='project' AND m.project_id=?", params: [projectId] };
  }
  if (projectId) {
    return { where: "(m.scope='global' OR (m.scope='project' AND m.project_id=?))", params: [projectId] };
  }
  return { where: "m.scope='global'", params: [] };
}

function execute(db, request) {
  switch (request.action) {
    case 'add': {
      const scope = VALID_SCOPES.has(request.scope) ? request.scope : 'global';
      const projectId =
        scope === 'project' && typeof request.projectId === 'string' && request.projectId.trim()
          ? request.projectId.trim()
          : null;
      if (scope === 'project' && !projectId) throw new Error('projectId is required for project-scoped memory');
      const content = typeof request.content === 'string' ? request.content.trim().slice(0, 2000) : '';
      if (!content) throw new Error('Memory content cannot be empty');
      const category = VALID_CATEGORIES.has(request.category) ? request.category : 'general';
      const source =
        typeof request.source === 'string' && request.source.trim() ? request.source.trim().slice(0, 64) : 'user';
      const importance = Number.isSafeInteger(request.importance) ? Math.min(Math.max(request.importance, 1), 5) : 3;
      const now = new Date().toISOString();

      // Deduplicate identical memory in the same scope/project.
      const existing = projectId
        ? db
            .prepare('SELECT * FROM memories WHERE scope=? AND project_id=? AND content=?')
            .get(scope, projectId, content)
        : db.prepare('SELECT * FROM memories WHERE scope=? AND project_id IS NULL AND content=?').get(scope, content);
      if (existing) {
        db.prepare('UPDATE memories SET category=?, importance=?, updated_at=? WHERE id=?').run(
          category,
          Math.max(existing.importance, importance),
          now,
          existing.id
        );
        syncFts(db, existing.id, category, content);
        return {
          memory: formatRow(db.prepare('SELECT * FROM memories WHERE id=?').get(existing.id)),
          deduplicated: true,
        };
      }

      const id = `mem_${randomUUID()}`;
      db.prepare(
        `INSERT INTO memories (id, scope, project_id, category, content, source, importance, created_at, updated_at, last_accessed_at)
         VALUES (?,?,?,?,?,?,?,?,?,NULL)`
      ).run(id, scope, projectId, category, content, source, importance, now, now);
      syncFts(db, id, category, content);

      // Enforce per-scope retention bound (evict lowest importance, oldest updated).
      const excess = projectId
        ? db
            .prepare(
              'SELECT id FROM memories WHERE scope=? AND project_id=? ORDER BY importance DESC, updated_at DESC LIMIT -1 OFFSET ?'
            )
            .all(scope, projectId, MAX_MEMORIES_PER_SCOPE)
        : db
            .prepare(
              'SELECT id FROM memories WHERE scope=? AND project_id IS NULL ORDER BY importance DESC, updated_at DESC LIMIT -1 OFFSET ?'
            )
            .all(scope, MAX_MEMORIES_PER_SCOPE);
      for (const row of excess) {
        db.prepare('DELETE FROM memories_fts WHERE memory_id=?').run(row.id);
        db.prepare('DELETE FROM memories WHERE id=?').run(row.id);
      }
      return { memory: formatRow(db.prepare('SELECT * FROM memories WHERE id=?').get(id)), deduplicated: false };
    }
    case 'update': {
      const { id } = request;
      if (typeof id !== 'string' || !id) throw new Error('Invalid memory id');
      const existing = db.prepare('SELECT * FROM memories WHERE id=?').get(id);
      if (!existing) throw new Error('Memory entry not found');
      const content = request.content !== undefined ? String(request.content).trim().slice(0, 2000) : existing.content;
      if (!content) throw new Error('Memory content cannot be empty');
      const category = VALID_CATEGORIES.has(request.category) ? request.category : existing.category;
      const importance = Number.isSafeInteger(request.importance)
        ? Math.min(Math.max(request.importance, 1), 5)
        : existing.importance;
      const now = new Date().toISOString();
      db.prepare('UPDATE memories SET content=?, category=?, importance=?, updated_at=? WHERE id=?').run(
        content,
        category,
        importance,
        now,
        id
      );
      syncFts(db, id, category, content);
      return { memory: formatRow(db.prepare('SELECT * FROM memories WHERE id=?').get(id)) };
    }
    case 'delete': {
      const { id } = request;
      if (typeof id !== 'string' || !id) return { deleted: false };
      db.prepare('DELETE FROM memories_fts WHERE memory_id=?').run(id);
      const result = db.prepare('DELETE FROM memories WHERE id=?').run(id);
      return { deleted: result.changes > 0, id };
    }
    case 'clear': {
      let rows;
      if (request.scope === 'project' && request.projectId) {
        rows = db.prepare("SELECT id FROM memories WHERE scope='project' AND project_id=?").all(request.projectId);
      } else if (request.scope === 'global') {
        rows = db.prepare("SELECT id FROM memories WHERE scope='global'").all();
      } else {
        rows = db.prepare('SELECT id FROM memories').all();
      }
      const delFts = db.prepare('DELETE FROM memories_fts WHERE memory_id=?');
      const delMem = db.prepare('DELETE FROM memories WHERE id=?');
      for (const row of rows) {
        delFts.run(row.id);
        delMem.run(row.id);
      }
      return { cleared: rows.length };
    }
    case 'list': {
      const limit = Number.isSafeInteger(request.limit) ? Math.min(Math.max(request.limit, 1), 200) : 50;
      const conditions = [];
      const params = [];
      if (VALID_SCOPES.has(request.scope)) {
        conditions.push('scope=?');
        params.push(request.scope);
      }
      if (typeof request.projectId === 'string' && request.projectId.trim()) {
        conditions.push('project_id=?');
        params.push(request.projectId.trim());
      }
      if (VALID_CATEGORIES.has(request.category)) {
        conditions.push('category=?');
        params.push(request.category);
      }
      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db
        .prepare(`SELECT * FROM memories ${where} ORDER BY importance DESC, updated_at DESC LIMIT ?`)
        .all(...params, limit);
      return { memories: rows.map(formatRow) };
    }
    case 'search': {
      const limit = Number.isSafeInteger(request.limit) ? Math.min(Math.max(request.limit, 1), 100) : 20;
      const ftsQuery = buildFtsQuery(request.query);
      const { where, params } = scopeClause(request.scopeMode || 'global_and_project', request.projectId || null);
      if (!ftsQuery) {
        const rows = db
          .prepare(`SELECT m.* FROM memories m WHERE ${where} ORDER BY m.importance DESC, m.updated_at DESC LIMIT ?`)
          .all(...params, limit);
        return { memories: rows.map(formatRow) };
      }
      const rows = db
        .prepare(
          `SELECT m.*, snippet(memories_fts, 2, '[', ']', '...', 18) AS snippet, bm25(memories_fts) AS rank
           FROM memories_fts
           JOIN memories m ON m.id = memories_fts.memory_id
           WHERE memories_fts MATCH ? AND ${where}
           ORDER BY rank, m.importance DESC, m.updated_at DESC
           LIMIT ?`
        )
        .all(ftsQuery, ...params, limit);
      return { memories: rows.map(formatRow) };
    }
    case 'recall': {
      const maxItems = Number.isSafeInteger(request.maxItems) ? Math.min(Math.max(request.maxItems, 1), 20) : 8;
      const maxChars = Number.isSafeInteger(request.maxChars) ? Math.min(Math.max(request.maxChars, 200), 4000) : 1500;
      const { where, params } = scopeClause(request.scopeMode || 'global_and_project', request.projectId || null);
      const selected = [];
      const seen = new Set();
      const ftsQuery = buildFtsQuery(request.query);
      if (ftsQuery) {
        const hits = db
          .prepare(
            `SELECT m.* FROM memories_fts
             JOIN memories m ON m.id = memories_fts.memory_id
             WHERE memories_fts MATCH ? AND ${where}
             ORDER BY bm25(memories_fts), m.importance DESC
             LIMIT ?`
          )
          .all(ftsQuery, ...params, maxItems);
        for (const row of hits) {
          seen.add(row.id);
          selected.push(row);
        }
      }
      if (selected.length < maxItems) {
        const top = db
          .prepare(`SELECT m.* FROM memories m WHERE ${where} ORDER BY m.importance DESC, m.updated_at DESC LIMIT ?`)
          .all(...params, maxItems);
        for (const row of top) {
          if (selected.length >= maxItems) break;
          if (!seen.has(row.id)) {
            seen.add(row.id);
            selected.push(row);
          }
        }
      }
      const bounded = [];
      let usedChars = 0;
      const now = new Date().toISOString();
      const touch = db.prepare('UPDATE memories SET last_accessed_at=? WHERE id=?');
      for (const row of selected) {
        const line = `- [${row.scope}/${row.category}] ${row.content}`;
        if (usedChars + line.length + 1 > maxChars && bounded.length > 0) break;
        usedChars += line.length + 1;
        bounded.push(formatRow(row));
        touch.run(now, row.id);
      }
      const promptBlock = bounded.length
        ? `## Persistent Long-Term Memory\n${bounded.map(m => `- [${m.scope}/${m.category}] ${m.content}`).join('\n')}`
        : '';
      return { memories: bounded, promptBlock };
    }
    case 'health': {
      const integrityCheck = db.prepare('PRAGMA integrity_check').get().integrity_check;
      const foreignKeyViolations = db.prepare('PRAGMA foreign_key_check').all().length;
      return {
        ok: integrityCheck === 'ok' && foreignKeyViolations === 0,
        integrityCheck,
        foreignKeyViolations,
        schemaVersion: db.prepare('PRAGMA user_version').get().user_version,
        memoryCount: db.prepare('SELECT count(*) AS total FROM memories').get().total,
        globalCount: db.prepare("SELECT count(*) AS total FROM memories WHERE scope='global'").get().total,
        projectCount: db.prepare("SELECT count(*) AS total FROM memories WHERE scope='project'").get().total,
        ftsRowCount: db.prepare('SELECT count(*) AS total FROM memories_fts').get().total,
      };
    }
    default:
      throw new Error('Unsupported long-term memory operation');
  }
}

function handleWorkerRequest(file, request) {
  const { DatabaseSync } = require('node:sqlite');
  const readOnly = ['list', 'search', 'health'].includes(request.action);
  const db = new DatabaseSync(file, { readOnly });
  try {
    db.exec('PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON');
    db.exec(readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
    if (readOnly) {
      const version = db.prepare('PRAGMA user_version').get().user_version;
      const owner = db.prepare('PRAGMA application_id').get().application_id;
      if (version !== SCHEMA_VERSION || owner !== APPLICATION_ID) {
        throw new Error('Unexpected long-term memory database version');
      }
    } else {
      ensureSchema(db);
    }
    const result = execute(db, request);
    db.exec('COMMIT');
    return result;
  } finally {
    db.close();
  }
}

if (!isMainThread && require.main === module && workerData?.pooled) {
  parentPort.on('message', ({ id, file, request }) => {
    try {
      const value = handleWorkerRequest(file, request);
      parentPort.postMessage({ id, value });
    } catch (error) {
      parentPort.postMessage({ id, error: error?.message || String(error) });
    }
  });
}

module.exports = {
  runLongTermMemoryDatabase,
  resolveMemoryDbFile,
  buildFtsQuery,
  SCHEMA_VERSION,
  closeLongTermMemoryWorker: () => workerClient?.close(),
};

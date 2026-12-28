'use strict';

// Pooled worker with per-transaction DatabaseSync connections for persistent
// AI long-term memory & project-scoped Knowledge Base (Schema v2).
// Zero native addons: uses Electron/Node bundled `node:sqlite` + FTS5.
const { isMainThread, parentPort, workerData } = require('node:worker_threads');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { SqliteWorkerClient } = require('./sqlite-worker-pool');
const { storageDirectory } = require('./workspace-storage');

const SCHEMA_VERSION = 3;
const APPLICATION_ID = 0x43584c4d; // CXLM
const MAX_MEMORIES_PER_SCOPE = 5000;
const MAX_CONTENT_CHARS = 50000;
const MAX_SUMMARY_CHARS = 400;
const MAX_TITLE_CHARS = 240;

const VALID_SCOPES = new Set(['global', 'project']);
const VALID_DOMAINS = new Set(['memory', 'knowledge', 'unclassified']);
const MEMORY_TYPES = new Set(['preference']);
const KNOWLEDGE_TYPES = new Set(['genome_fact', 'gene_note', 'literature', 'webpage', 'protocol', 'finding']);

// Legacy free-form facts and general notes may be either. Never infer from their text.
function inferDomain(category, entryType, provenance = {}) {
  const types = [category, entryType];
  const memory = types.some(type => MEMORY_TYPES.has(type));
  const knowledge = types.some(type => KNOWLEDGE_TYPES.has(type));
  const hasResearchSource =
    ['pdf', 'genome', 'webpage', 'literature', 'citation', 'analysis', 'bookmark'].includes(provenance?.sourceKind) ||
    ['genomeId', 'documentId', 'url', 'canonicalUrl', 'analysisRunId', 'fileSha256', 'locusTag'].some(
      key => typeof provenance?.[key] === 'string' && provenance[key].trim()
    );
  if (memory && (knowledge || hasResearchSource)) return 'unclassified';
  if (memory) return 'memory';
  if (knowledge || hasResearchSource) return 'knowledge';
  return 'unclassified';
}

// Public domain-specific callers specify domain. Unscoped internal reads remain
// available for whole-store backup and project lifecycle operations.
function domainPredicate(domain, alias = 'm') {
  return domain ? `${alias}.domain='${domain}'` : '1=1';
}

function getScopedRow(db, id, domain) {
  return db.prepare(`SELECT m.* FROM memories m WHERE m.id=? AND ${domainPredicate(domain)}`).get(id);
}
const VALID_CATEGORIES = new Set([
  'preference',
  'fact',
  'workflow',
  'decision',
  'general',
  'genome_fact',
  'gene_note',
  'literature',
  'webpage',
  'protocol',
  'finding',
]);
const VALID_ENTRY_TYPES = new Set([
  'preference',
  'fact',
  'workflow',
  'decision',
  'general',
  'genome_fact',
  'gene_note',
  'literature',
  'webpage',
  'protocol',
  'finding',
]);
const VALID_STATUSES = new Set(['verified', 'ai_extracted', 'draft', 'pending_review', 'archived']);
const VALID_INJECTION_POLICIES = new Set(['pinned', 'auto', 'manual']);
const VALID_WRITE_MODES = new Set(['semi_auto', 'strict_preview', 'full_auto']);

const workerClient = isMainThread ? new SqliteWorkerClient(__filename) : null;

function buildFtsQuery(raw, exactShortTerms = false) {
  if (typeof raw !== 'string') return '';
  const terms = raw
    .trim()
    .split(/\s+/)
    .map(term => term.replace(/["'*()[\]{}:^~]/g, '').trim())
    .filter(Boolean)
    .slice(0, 12);
  if (!terms.length) return '';
  return terms.map(term => exactShortTerms && /^[a-z0-9]{1,3}$/i.test(term) ? `"${term}"` : `"${term}"*`).join(' AND ');
}

function safeJsonParse(raw, fallback) {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function normalizeTags(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const tag of raw) {
    const clean = String(tag || '')
      .trim()
      .slice(0, 64);
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
    if (out.length >= 30) break;
  }
  return out;
}

function normalizeProjectIds(projectIds, primaryProjectId, scope) {
  const out = [];
  const seen = new Set();
  const push = id => {
    if (typeof id !== 'string') return;
    const trimmed = id.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  };
  if (scope === 'project') {
    push(primaryProjectId);
  }
  if (Array.isArray(projectIds)) {
    for (const id of projectIds) push(id);
  }
  return out;
}

function normalizeProvenance(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const allowed = [
    'sourceKind',
    'genomeId',
    'genomeName',
    'sourceSha256',
    'chromosome',
    'start',
    'end',
    'geneName',
    'locusTag',
    'url',
    'canonicalUrl',
    'documentId',
    'documentTitle',
    'filePath',
    'fileSha256',
    'pageRange',
    'quote',
    'entityType',
    'entityId',
    'chatSessionId',
    'analysisRunId',
    'artifactId',
    'artifactVersion',
    'projectFileId',
    'dgrTaskId',
    'capturedAt',
    'recoverySourceId',
    'recoveryOriginalInjectionPolicy',
  ];
  const out = {};
  for (const key of allowed) {
    const val = raw[key];
    if (val === undefined || val === null || val === '') continue;
    if (key === 'start' || key === 'end') {
      const n = Number(val);
      if (Number.isFinite(n)) out[key] = Math.trunc(n);
    } else if (key === 'quote') {
      out[key] = String(val).trim().slice(0, 1000);
    } else {
      out[key] = String(val).trim().slice(0, 1024);
    }
  }
  return out;
}

function normalizeEntities(rawEntities, provenance = {}) {
  const map = new Map();
  const add = (type, value) => {
    const t = String(type || '')
      .trim()
      .toLowerCase()
      .slice(0, 40);
    const v = String(value || '')
      .trim()
      .slice(0, 256);
    if (!t || !v) return;
    const norm = v.toLowerCase();
    const key = `${t}:${norm}`;
    if (!map.has(key)) map.set(key, { type: t, value: v, normalized: norm });
  };

  if (Array.isArray(rawEntities)) {
    for (const ent of rawEntities) {
      if (!ent || typeof ent !== 'object') continue;
      add(ent.type || ent.entityType, ent.value || ent.entityValue || ent.id);
    }
  } else if (rawEntities && typeof rawEntities === 'object') {
    for (const [type, val] of Object.entries(rawEntities)) {
      if (Array.isArray(val)) val.forEach(item => add(type, item));
      else add(type, val);
    }
  }

  // Auto-derive entities from structured provenance
  if (provenance.artifactId) add('artifact_id', provenance.artifactId);
  if (provenance.artifactVersion) add('artifact_version', provenance.artifactVersion);
  if (provenance.projectFileId) add('project_file_id', provenance.projectFileId);
  if (provenance.geneName) add('gene', provenance.geneName);
  if (provenance.locusTag) add('locus_tag', provenance.locusTag);
  if (provenance.genomeId) add('genome_id', provenance.genomeId);
  if (provenance.genomeName) add('genome', provenance.genomeName);
  if (provenance.entityType && provenance.entityId) add(provenance.entityType, provenance.entityId);
  if (provenance.canonicalUrl || provenance.url) add('url', provenance.canonicalUrl || provenance.url);
  if (provenance.fileSha256) add('file_sha256', provenance.fileSha256);

  return [...map.values()].slice(0, 60);
}

function deriveSummary(summary, content) {
  const cleanSummary = typeof summary === 'string' ? summary.trim().slice(0, MAX_SUMMARY_CHARS) : '';
  if (cleanSummary) return cleanSummary;
  const text = String(content || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= 240) return text;
  return `${text.slice(0, 237).trimEnd()}...`;
}

function deriveTitle(title, content) {
  const cleanTitle = typeof title === 'string' ? title.trim().slice(0, MAX_TITLE_CHARS) : '';
  if (cleanTitle) return cleanTitle;
  const firstLine = String(content || '')
    .split(/\r?\n/)
    .map(l => l.replace(/^#+\s*/, '').trim())
    .find(Boolean);
  if (!firstLine) return '';
  return firstLine.length <= 80 ? firstLine : `${firstLine.slice(0, 77).trimEnd()}...`;
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = Number(a[i]) || 0;
    const y = Number(b[i]) || 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA <= 0 || normB <= 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function contentDigest(title, summary, content) {
  return createHash('sha256').update(`${title}\n${summary}\n${content}`).digest('hex');
}

async function resolveMemoryDbFile(userDataDir, createDir = true) {
  const root = await storageDirectory(userDataDir, createDir);
  return path.join(root, 'long-term-memory.sqlite');
}

const READ_ONLY_ACTIONS = new Set([
  'list',
  'export_entries',
  'search',
  'health',
  'get',
  'revisions',
  'find_duplicates',
  'project_counts',
  'list_facets',
]);

async function runLongTermMemoryDatabase(userDataDir, request) {
  const fs = require('node:fs/promises');
  if (request.domain !== undefined && !VALID_DOMAINS.has(request.domain)) {
    throw new Error('Invalid memory domain');
  }
  const readOnly = READ_ONLY_ACTIONS.has(request.action);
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
        domainCounts: { memory: 0, knowledge: 0, unclassified: 0 },
        globalCount: 0,
        projectCount: 0,
        pendingReviewCount: 0,
        archivedCount: 0,
        ftsRowCount: 0,
        embeddingCount: 0,
        diskBytes: 0,
      };
    }
    if (request.action === 'get') return { memory: null, memories: [] };
    if (request.action === 'revisions') return { revisions: [] };
    if (request.action === 'find_duplicates') return { groups: [] };
    if (request.action === 'project_counts') return { counts: {} };
    if (request.action === 'list_facets') {
      return { tags: [], entryTypes: {}, statuses: {}, sourceKinds: {}, projectCounts: {} };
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

function createV2AuxTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS memory_project_links (
      memory_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'linked',
      linked_at TEXT NOT NULL,
      PRIMARY KEY(memory_id, project_id),
      FOREIGN KEY(memory_id) REFERENCES memories(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_mem_proj_links_proj ON memory_project_links(project_id, memory_id);

    CREATE TABLE IF NOT EXISTS memory_entities (
      memory_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_value TEXT NOT NULL,
      normalized_value TEXT NOT NULL,
      PRIMARY KEY(memory_id, entity_type, normalized_value),
      FOREIGN KEY(memory_id) REFERENCES memories(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_mem_entities_lookup ON memory_entities(entity_type, normalized_value);

    CREATE TABLE IF NOT EXISTS memory_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      memory_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      entry_type TEXT NOT NULL DEFAULT 'general',
      tags_json TEXT NOT NULL DEFAULT '[]',
      provenance_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'verified',
      change_note TEXT NOT NULL DEFAULT '',
      actor TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL,
      FOREIGN KEY(memory_id) REFERENCES memories(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_mem_revisions_mem ON memory_revisions(memory_id, version DESC);

    CREATE TABLE IF NOT EXISTS memory_embeddings (
      memory_id TEXT PRIMARY KEY NOT NULL,
      model TEXT NOT NULL,
      dims INTEGER NOT NULL,
      vector_json TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(memory_id) REFERENCES memories(id) ON DELETE CASCADE
    );
  `);
}

function ensureSchema(db) {
  let version = db.prepare('PRAGMA user_version').get().user_version;
  const owner = db.prepare('PRAGMA application_id').get().application_id;
  if (!version && !owner && !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
    db.exec(`CREATE TABLE memories (
        id TEXT PRIMARY KEY NOT NULL,
        scope TEXT NOT NULL CHECK(scope IN ('global','project')),
        project_id TEXT,
        category TEXT NOT NULL DEFAULT 'general',
        domain TEXT NOT NULL DEFAULT 'unclassified' CHECK(domain IN ('memory','knowledge','unclassified')),
        content TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'user',
        importance INTEGER NOT NULL DEFAULT 3 CHECK(importance BETWEEN 1 AND 5),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_accessed_at TEXT,
        title TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        entry_type TEXT NOT NULL DEFAULT 'general',
        tags_json TEXT NOT NULL DEFAULT '[]',
        provenance_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'verified',
        injection_policy TEXT NOT NULL DEFAULT 'auto',
        version INTEGER NOT NULL DEFAULT 1,
        pending_update_json TEXT
      );
      CREATE INDEX idx_memories_scope_proj ON memories(scope, project_id, importance DESC, updated_at DESC);
      CREATE INDEX idx_memories_status_type ON memories(status, entry_type, updated_at DESC);
      CREATE INDEX idx_memories_domain_scope ON memories(domain, scope, project_id, status, updated_at DESC);
      CREATE VIRTUAL TABLE memories_fts USING fts5(memory_id UNINDEXED, category, content, tokenize='unicode61');
      PRAGMA application_id=${APPLICATION_ID};
      PRAGMA user_version=${SCHEMA_VERSION};`);
    createV2AuxTables(db);
    return;
  }

  if (owner !== APPLICATION_ID) {
    throw new Error('Unexpected long-term memory database application id');
  }

  if (version === 1) {
    // Lossless in-place upgrade from v1 -> v2
    const existingCols = new Set(
      db
        .prepare('PRAGMA table_info(memories)')
        .all()
        .map(c => c.name)
    );
    const additions = [
      ['title', "TEXT NOT NULL DEFAULT ''"],
      ['summary', "TEXT NOT NULL DEFAULT ''"],
      ['entry_type', "TEXT NOT NULL DEFAULT 'general'"],
      ['tags_json', "TEXT NOT NULL DEFAULT '[]'"],
      ['provenance_json', "TEXT NOT NULL DEFAULT '{}'"],
      ['status', "TEXT NOT NULL DEFAULT 'verified'"],
      ['injection_policy', "TEXT NOT NULL DEFAULT 'auto'"],
      ['version', 'INTEGER NOT NULL DEFAULT 1'],
      ['pending_update_json', 'TEXT'],
    ];
    for (const [col, def] of additions) {
      if (!existingCols.has(col)) {
        db.exec(`ALTER TABLE memories ADD COLUMN ${col} ${def}`);
      }
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_memories_status_type ON memories(status, entry_type, updated_at DESC)');
    createV2AuxTables(db);

    // Backfill v2 metadata for v1 rows
    const rows = db.prepare('SELECT * FROM memories').all();
    const upd = db.prepare('UPDATE memories SET title=?, summary=?, entry_type=?, injection_policy=? WHERE id=?');
    const linkStmt = db.prepare(
      'INSERT OR IGNORE INTO memory_project_links(memory_id, project_id, role, linked_at) VALUES (?,?,?,?)'
    );
    for (const row of rows) {
      const entryType = VALID_ENTRY_TYPES.has(row.category) ? row.category : 'general';
      const title = deriveTitle(row.title, row.content);
      const summary = deriveSummary(row.summary, row.content);
      const policy = row.importance >= 5 ? 'pinned' : 'auto';
      upd.run(title, summary, entryType, policy, row.id);
      if (row.scope === 'project' && row.project_id) {
        linkStmt.run(row.id, row.project_id, 'primary', row.created_at || new Date().toISOString());
      }
    }
    db.exec('PRAGMA user_version=2');
    version = 2;
  }

  if (version === 2) {
    // Transactional migration: retain IDs, contents, all linked metadata,
    // revision, embedding and FTS records without modification.
    db.exec(`ALTER TABLE memories ADD COLUMN domain TEXT NOT NULL DEFAULT 'unclassified'
      CHECK(domain IN ('memory','knowledge','unclassified'));
      CREATE INDEX idx_memories_domain_scope ON memories(domain, scope, project_id, status, updated_at DESC);`);
    const rows = db.prepare('SELECT id, category, entry_type, provenance_json FROM memories').all();
    const update = db.prepare('UPDATE memories SET domain=? WHERE id=?');
    for (const row of rows) {
      update.run(inferDomain(row.category, row.entry_type, safeJsonParse(row.provenance_json, {})), row.id);
    }
    db.exec(`PRAGMA user_version=${SCHEMA_VERSION}`);
    return;
  }

  if (version !== SCHEMA_VERSION) {
    throw new Error('Unexpected long-term memory database version');
  }
}

function hydrateRow(db, row) {
  if (!row) return null;
  const links = db
    .prepare('SELECT project_id, role FROM memory_project_links WHERE memory_id=? ORDER BY role DESC, linked_at ASC')
    .all(row.id);
  const projectIds = links.map(l => l.project_id);
  if (row.project_id && !projectIds.includes(row.project_id)) {
    projectIds.unshift(row.project_id);
  }
  const entities = db
    .prepare('SELECT entity_type AS type, entity_value AS value FROM memory_entities WHERE memory_id=?')
    .all(row.id);
  const tags = safeJsonParse(row.tags_json, []);
  const provenance = safeJsonParse(row.provenance_json, {});
  const pendingUpdate = row.pending_update_json ? safeJsonParse(row.pending_update_json, null) : null;

  return {
    id: row.id,
    scope: row.scope,
    projectId: row.project_id || projectIds[0] || null,
    projectIds,
    category: row.category,
    domain: row.domain,
    entryType: row.entry_type || row.category || 'general',
    title: row.title || '',
    summary: row.summary || '',
    content: row.content,
    tags: Array.isArray(tags) ? tags : [],
    provenance: provenance && typeof provenance === 'object' ? provenance : {},
    entities,
    source: row.source,
    importance: row.importance,
    status: row.status || 'verified',
    injectionPolicy: row.injection_policy || (row.importance >= 5 ? 'pinned' : 'auto'),
    version: row.version || 1,
    pendingUpdate,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastAccessedAt: row.last_accessed_at || null,
    ...(row.snippet !== undefined ? { snippet: row.snippet } : {}),
    ...(row.score !== undefined ? { score: row.score } : {}),
  };
}

function syncFts(db, id, category, { title = '', summary = '', content = '', tags = [], entities = [] } = {}) {
  const parts = [
    title,
    summary && summary !== content ? summary : '',
    content,
    Array.isArray(tags) && tags.length ? tags.join(' ') : '',
    Array.isArray(entities) && entities.length ? entities.map(e => `${e.type}:${e.value} ${e.value}`).join(' ') : '',
  ].filter(Boolean);
  const indexedText = parts.join('\n');
  db.prepare('DELETE FROM memories_fts WHERE memory_id=?').run(id);
  db.prepare('INSERT INTO memories_fts(memory_id, category, content) VALUES (?,?,?)').run(
    id,
    category || 'general',
    indexedText
  );
}

function syncProjectLinks(db, memoryId, projectIds, primaryProjectId, now) {
  db.prepare('DELETE FROM memory_project_links WHERE memory_id=?').run(memoryId);
  const stmt = db.prepare(
    'INSERT OR IGNORE INTO memory_project_links(memory_id, project_id, role, linked_at) VALUES (?,?,?,?)'
  );
  for (const pid of projectIds) {
    stmt.run(memoryId, pid, pid === primaryProjectId ? 'primary' : 'linked', now);
  }
}

function syncEntities(db, memoryId, entities) {
  db.prepare('DELETE FROM memory_entities WHERE memory_id=?').run(memoryId);
  const stmt = db.prepare(
    'INSERT OR IGNORE INTO memory_entities(memory_id, entity_type, entity_value, normalized_value) VALUES (?,?,?,?)'
  );
  for (const ent of entities) {
    stmt.run(memoryId, ent.type, ent.value, ent.normalized);
  }
}

function recordRevision(db, row, changeNote = '', actor = 'user') {
  db.prepare(
    `INSERT INTO memory_revisions
     (memory_id, version, title, summary, content, category, entry_type, tags_json, provenance_json, status, change_note, actor, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    row.id,
    row.version || 1,
    row.title || '',
    row.summary || '',
    row.content,
    row.category || 'general',
    row.entry_type || row.category || 'general',
    row.tags_json || '[]',
    row.provenance_json || '{}',
    row.status || 'verified',
    String(changeNote || '').slice(0, 400),
    String(actor || 'user').slice(0, 32),
    new Date().toISOString()
  );
}

function scopeClause(scopeMode, projectId, includeArchived = false) {
  if (!['all', 'global_only', 'project_only', 'global_and_project'].includes(scopeMode)) {
    throw new Error('Invalid memory scope mode');
  }
  const statusCond = includeArchived ? '1=1' : "m.status != 'archived'";
  if (scopeMode === 'all') {
    return { where: statusCond, params: [] };
  }
  if (scopeMode === 'global_only') {
    return { where: `(${statusCond} AND m.scope='global')`, params: [] };
  }
  if (scopeMode === 'project_only') {
    if (!projectId) return { where: '1=0', params: [] };
    return {
      where: `(${statusCond} AND (m.project_id=? OR EXISTS (SELECT 1 FROM memory_project_links l WHERE l.memory_id=m.id AND l.project_id=?)))`,
      params: [projectId, projectId],
    };
  }
  if (projectId) {
    return {
      where: `(${statusCond} AND (m.scope='global' OR m.project_id=? OR EXISTS (SELECT 1 FROM memory_project_links l WHERE l.memory_id=m.id AND l.project_id=?)))`,
      params: [projectId, projectId],
    };
  }
  return { where: `(${statusCond} AND m.scope='global')`, params: [] };
}

function findMatchingCandidates(db, { scope, projectIds, title, entities, domain }) {
  const candidateIds = new Set();
  // 1. Exact high-value entity matches (doi, pmid, pmc, url, file_sha256, locus_tag)
  const strongTypes = new Set(['doi', 'pmid', 'pmc', 'url', 'file_sha256', 'locus_tag']);
  const entStmt = db.prepare(
    'SELECT DISTINCT memory_id FROM memory_entities WHERE entity_type=? AND normalized_value=?'
  );
  for (const ent of entities) {
    if (!strongTypes.has(ent.type)) continue;
    for (const row of entStmt.all(ent.type, ent.normalized)) {
      candidateIds.add(row.memory_id);
    }
  }

  // 2. Normalized title match in same scope
  const cleanTitle = String(title || '')
    .trim()
    .toLowerCase();
  if (cleanTitle.length >= 4) {
    const rows = db
      .prepare("SELECT id FROM memories WHERE lower(trim(title))=? AND status != 'archived' AND domain=? LIMIT 10")
      .all(cleanTitle, domain);
    for (const r of rows) candidateIds.add(r.id);
  }

  if (!candidateIds.size) return [];

  const results = [];
  for (const cid of candidateIds) {
    const row = db.prepare("SELECT * FROM memories WHERE id=? AND status != 'archived' AND domain=?").get(cid, domain);
    if (!row) continue;
    // Check scope overlap
    if (scope === 'project' && projectIds.length > 0) {
      const links = db
        .prepare('SELECT project_id FROM memory_project_links WHERE memory_id=?')
        .all(cid)
        .map(l => l.project_id);
      const overlaps =
        row.scope === 'global' || projectIds.includes(row.project_id) || links.some(pid => projectIds.includes(pid));
      if (!overlaps) continue;
    }
    results.push(hydrateRow(db, row));
  }
  return results.slice(0, 5);
}

function mergeContent(existingContent, incomingContent, mode) {
  if (mode === 'replace') return incomingContent;
  if (mode === 'append') {
    if (!existingContent) return incomingContent;
    if (existingContent.includes(incomingContent)) return existingContent;
    return `${existingContent.trimEnd()}\n\n---\n\n${incomingContent.trim()}`.slice(0, MAX_CONTENT_CHARS);
  }
  // 'merge': avoid duplicating exact blocks while preserving existing content
  if (!existingContent) return incomingContent;
  if (existingContent.includes(incomingContent)) return existingContent;
  if (incomingContent.includes(existingContent)) return incomingContent;
  return `${existingContent.trimEnd()}\n\n### Update (${new Date().toISOString().slice(0, 10)})\n${incomingContent.trim()}`.slice(
    0,
    MAX_CONTENT_CHARS
  );
}

function execute(db, request) {
  const { domain } = request;
  if (domain !== undefined && !VALID_DOMAINS.has(domain)) throw new Error('Invalid memory domain');
  if (
    domain === 'unclassified' &&
    !READ_ONLY_ACTIONS.has(request.action) &&
    !['classify', 'import_entries', 'recall'].includes(request.action) &&
    !(request.action === 'add' && request.importing === true)
  ) {
    throw new Error('Unclassified records are read-only until classified');
  }
  switch (request.action) {
    case 'add': {
      const scope = VALID_SCOPES.has(request.scope) ? request.scope : 'global';
      const primaryProjectId =
        scope === 'project' && typeof request.projectId === 'string' && request.projectId.trim()
          ? request.projectId.trim()
          : scope === 'project' && Array.isArray(request.projectIds) && request.projectIds[0]
            ? String(request.projectIds[0]).trim()
            : null;
      const projectIds = normalizeProjectIds(request.projectIds, primaryProjectId, scope);
      if (scope === 'project' && !primaryProjectId) {
        throw new Error('projectId is required for project-scoped memory');
      }
      const content = typeof request.content === 'string' ? request.content.trim().slice(0, MAX_CONTENT_CHARS) : '';
      if (!content) throw new Error('Memory content cannot be empty');
      const category = VALID_CATEGORIES.has(request.category) ? request.category : 'general';
      const entryType = VALID_ENTRY_TYPES.has(request.entryType) ? request.entryType : category;
      const title = deriveTitle(request.title, content);
      const summary = deriveSummary(request.summary, content);
      const tags = normalizeTags(request.tags);
      const provenance = normalizeProvenance(request.provenance);
      const writeDomain = domain || inferDomain(category, entryType, provenance);
      const entities = normalizeEntities(request.entities, provenance);
      const source =
        typeof request.source === 'string' && request.source.trim() ? request.source.trim().slice(0, 64) : 'user';
      const importance = Number.isSafeInteger(request.importance) ? Math.min(Math.max(request.importance, 1), 5) : 3;
      const status = VALID_STATUSES.has(request.status)
        ? request.status
        : source === 'assistant'
          ? 'ai_extracted'
          : 'verified';
      const injectionPolicy = VALID_INJECTION_POLICIES.has(request.injectionPolicy)
        ? request.injectionPolicy
        : importance >= 5
          ? 'pinned'
          : 'auto';
      const now = new Date().toISOString();

      // Deduplicate identical memory in the same scope/project.
      const existing = primaryProjectId
        ? db
            .prepare(
              "SELECT * FROM memories WHERE scope=? AND project_id=? AND content=? AND status != 'archived' AND domain=?"
            )
            .get(scope, primaryProjectId, content, writeDomain)
        : db
            .prepare(
              "SELECT * FROM memories WHERE scope=? AND project_id IS NULL AND content=? AND status != 'archived' AND domain=?"
            )
            .get(scope, content, writeDomain);
      if (existing) {
        const mergedTags = normalizeTags([...safeJsonParse(existing.tags_json, []), ...tags]);
        const mergedProv = { ...safeJsonParse(existing.provenance_json, {}), ...provenance };
        const mergedEntities = normalizeEntities(
          [
            ...db
              .prepare('SELECT entity_type AS type, entity_value AS value FROM memory_entities WHERE memory_id=?')
              .all(existing.id),
            ...entities,
          ],
          mergedProv
        );
        const nextImp = Math.max(existing.importance, importance);
        db.prepare(
          'UPDATE memories SET category=?, entry_type=?, title=?, summary=?, tags_json=?, provenance_json=?, importance=?, updated_at=? WHERE id=?'
        ).run(
          category,
          entryType,
          request.title ? title : existing.title || title,
          request.summary ? summary : existing.summary || summary,
          JSON.stringify(mergedTags),
          JSON.stringify(mergedProv),
          nextImp,
          now,
          existing.id
        );
        if (projectIds.length) {
          const existingLinks = db
            .prepare('SELECT project_id FROM memory_project_links WHERE memory_id=?')
            .all(existing.id)
            .map(l => l.project_id);
          syncProjectLinks(
            db,
            existing.id,
            [...new Set([...existingLinks, ...projectIds])],
            existing.project_id || primaryProjectId,
            now
          );
        }
        syncEntities(db, existing.id, mergedEntities);
        syncFts(db, existing.id, category, {
          title: request.title ? title : existing.title || title,
          summary: request.summary ? summary : existing.summary || summary,
          content,
          tags: mergedTags,
          entities: mergedEntities,
        });
        return {
          memory: hydrateRow(db, db.prepare('SELECT * FROM memories WHERE id=?').get(existing.id)),
          deduplicated: true,
        };
      }

      const id = `mem_${randomUUID()}`;
      db.prepare(
        `INSERT INTO memories
         (id, scope, project_id, category, domain, content, source, importance, created_at, updated_at, last_accessed_at,
          title, summary, entry_type, tags_json, provenance_json, status, injection_policy, version, pending_update_json)
         VALUES (?,?,?,?,?,?,?,?,?,?,NULL,?,?,?,?,?,?,?,1,NULL)`
      ).run(
        id,
        scope,
        primaryProjectId,
        category,
        writeDomain,
        content,
        source,
        importance,
        now,
        now,
        title,
        summary,
        entryType,
        JSON.stringify(tags),
        JSON.stringify(provenance),
        status,
        injectionPolicy
      );
      syncProjectLinks(db, id, projectIds, primaryProjectId, now);
      syncEntities(db, id, entities);
      syncFts(db, id, category, { title, summary, content, tags, entities });

      // Never silently evict persisted records. Memory may enforce its own
      // capacity; research material and unclassified legacy entries are exempt.
      if (writeDomain === 'memory' && !request.importing) {
        const count = primaryProjectId
          ? db
              .prepare(
                "SELECT count(*) AS total FROM memories WHERE domain='memory' AND scope=? AND project_id=? AND status != 'archived'"
              )
              .get(scope, primaryProjectId).total
          : db
              .prepare(
                "SELECT count(*) AS total FROM memories WHERE domain='memory' AND scope=? AND project_id IS NULL AND status != 'archived'"
              )
              .get(scope).total;
        if (count > MAX_MEMORIES_PER_SCOPE) {
          throw new Error('Memory capacity reached; review or archive older memories first');
        }
      }
      return { memory: hydrateRow(db, db.prepare('SELECT * FROM memories WHERE id=?').get(id)), deduplicated: false };
    }

    case 'upsert': {
      const writeMode = VALID_WRITE_MODES.has(request.writeMode) ? request.writeMode : 'semi_auto';
      const actor = typeof request.actor === 'string' && request.actor.trim() ? request.actor.trim() : 'assistant';
      const mergeMode = ['merge', 'append', 'replace'].includes(request.mode) ? request.mode : 'merge';
      const now = new Date().toISOString();

      // Update existing entry by ID
      if (typeof request.id === 'string' && request.id.trim()) {
        const existing = getScopedRow(db, request.id.trim(), domain);
        if (!existing) throw new Error(`Knowledge entry '${request.id}' not found`);

        const incomingContent =
          request.content !== undefined ? String(request.content).trim().slice(0, MAX_CONTENT_CHARS) : existing.content;
        if (!incomingContent) throw new Error('Knowledge content cannot be empty');

        const nextContent =
          request.content !== undefined ? mergeContent(existing.content, incomingContent, mergeMode) : existing.content;
        const nextTitle = request.title !== undefined ? deriveTitle(request.title, nextContent) : existing.title;
        const nextSummary =
          request.summary !== undefined ? deriveSummary(request.summary, nextContent) : deriveSummary('', nextContent);
        const nextCategory = VALID_CATEGORIES.has(request.category) ? request.category : existing.category;
        const nextEntryType = VALID_ENTRY_TYPES.has(request.entryType) ? request.entryType : existing.entry_type;
        const existingTags = safeJsonParse(existing.tags_json, []);
        const nextTags =
          request.tags !== undefined
            ? mergeMode === 'replace'
              ? normalizeTags(request.tags)
              : normalizeTags([...existingTags, ...normalizeTags(request.tags)])
            : existingTags;
        const existingProv = safeJsonParse(existing.provenance_json, {});
        const nextProv =
          request.provenance !== undefined
            ? { ...existingProv, ...normalizeProvenance(request.provenance) }
            : existingProv;
        const existingEntities = db
          .prepare('SELECT entity_type AS type, entity_value AS value FROM memory_entities WHERE memory_id=?')
          .all(existing.id);
        const nextEntities =
          request.entities !== undefined || request.provenance !== undefined
            ? normalizeEntities(
                [...existingEntities, ...(Array.isArray(request.entities) ? request.entities : [])],
                nextProv
              )
            : normalizeEntities(existingEntities, nextProv);
        const nextImportance = Number.isSafeInteger(request.importance)
          ? Math.min(Math.max(request.importance, 1), 5)
          : existing.importance;
        const nextPolicy = VALID_INJECTION_POLICIES.has(request.injectionPolicy)
          ? request.injectionPolicy
          : existing.injection_policy;
        const changeNote = String(request.changeNote || '')
          .trim()
          .slice(0, 400);

        // Protect verified entries under semi_auto or ALL entries under strict_preview when actor is assistant
        const requiresConfirmation =
          actor === 'assistant' &&
          !request.confirmed &&
          (writeMode === 'strict_preview' || (writeMode === 'semi_auto' && existing.status === 'verified'));

        if (requiresConfirmation) {
          const proposal = {
            title: nextTitle,
            summary: nextSummary,
            content: nextContent,
            category: nextCategory,
            entryType: nextEntryType,
            tags: nextTags,
            provenance: nextProv,
            entities: nextEntities,
            importance: nextImportance,
            injectionPolicy: nextPolicy,
            changeNote: changeNote || 'Proposed AI update',
            proposedBy: actor,
            proposedAt: now,
          };
          db.prepare('UPDATE memories SET pending_update_json=?, updated_at=? WHERE id=?').run(
            JSON.stringify(proposal),
            now,
            existing.id
          );
          return {
            memory: hydrateRow(db, db.prepare('SELECT * FROM memories WHERE id=?').get(existing.id)),
            action: 'pending_confirmation',
            requiresReview: true,
            message: 'Target entry is protected by current knowledge write policy. Update staged as pending review.',
          };
        }

        // Snapshot previous revision before updating
        recordRevision(db, existing, changeNote || `Updated (${mergeMode})`, actor);

        const nextVersion = (existing.version || 1) + 1;
        const nextStatus = VALID_STATUSES.has(request.status)
          ? request.status
          : actor === 'user'
            ? 'verified'
            : existing.status;

        db.prepare(
          `UPDATE memories
           SET title=?, summary=?, content=?, category=?, entry_type=?, tags_json=?, provenance_json=?,
               importance=?, injection_policy=?, status=?, version=?, pending_update_json=NULL, updated_at=?
           WHERE id=?`
        ).run(
          nextTitle,
          nextSummary,
          nextContent,
          nextCategory,
          nextEntryType,
          JSON.stringify(nextTags),
          JSON.stringify(nextProv),
          nextImportance,
          nextPolicy,
          nextStatus,
          nextVersion,
          now,
          existing.id
        );

        if (Array.isArray(request.projectIds) || request.projectId) {
          const existingLinks = db
            .prepare('SELECT project_id FROM memory_project_links WHERE memory_id=?')
            .all(existing.id)
            .map(l => l.project_id);
          const mergedProjects = normalizeProjectIds(
            mergeMode === 'replace' ? request.projectIds : [...existingLinks, ...(request.projectIds || [])],
            request.projectId || existing.project_id,
            existing.scope
          );
          syncProjectLinks(db, existing.id, mergedProjects, request.projectId || existing.project_id, now);
        }

        syncEntities(db, existing.id, nextEntities);
        syncFts(db, existing.id, nextCategory, {
          title: nextTitle,
          summary: nextSummary,
          content: nextContent,
          tags: nextTags,
          entities: nextEntities,
        });

        return {
          memory: hydrateRow(db, db.prepare('SELECT * FROM memories WHERE id=?').get(existing.id)),
          action: 'updated',
          version: nextVersion,
        };
      }

      // Create path: check duplicate candidates unless forceNew
      const scope = VALID_SCOPES.has(request.scope)
        ? request.scope
        : request.projectId || (Array.isArray(request.projectIds) && request.projectIds.length)
          ? 'project'
          : 'global';
      const primaryProjectId =
        scope === 'project'
          ? (typeof request.projectId === 'string' && request.projectId.trim()) ||
            (Array.isArray(request.projectIds) && String(request.projectIds[0] || '').trim()) ||
            null
          : null;
      const projectIds = normalizeProjectIds(request.projectIds, primaryProjectId, scope);
      const provenance = normalizeProvenance(request.provenance);
      const entities = normalizeEntities(request.entities, provenance);
      const title = deriveTitle(request.title, request.content);
      const category = VALID_CATEGORIES.has(request.category) ? request.category : 'general';
      const entryType = VALID_ENTRY_TYPES.has(request.entryType) ? request.entryType : category;
      const writeDomain = domain || inferDomain(category, entryType, provenance);

      if (!request.forceNew) {
        const candidates = findMatchingCandidates(db, { scope, projectIds, title, entities, domain: writeDomain });
        if (candidates.length > 0 && request.autoMerge !== true) {
          return {
            action: 'duplicate_candidates_found',
            deduplicated: false,
            candidates: candidates.map(c => ({
              id: c.id,
              title: c.title,
              summary: c.summary,
              entryType: c.entryType,
              status: c.status,
              projectIds: c.projectIds,
              updatedAt: c.updatedAt,
            })),
            message:
              'Matching knowledge entries already exist. Call kb_get(id) and kb_upsert(id=..., mode="merge") to update, or retry with forceNew=true.',
          };
        }
        if (candidates.length > 0 && request.autoMerge === true) {
          return execute(db, {
            ...request,
            action: 'upsert',
            domain: writeDomain,
            id: candidates[0].id,
            mode: mergeMode,
          });
        }
      }

      const initialStatus = VALID_STATUSES.has(request.status)
        ? request.status
        : actor === 'assistant'
          ? writeMode === 'strict_preview' && !request.confirmed
            ? 'pending_review'
            : 'ai_extracted'
          : 'verified';

      const added = execute(db, {
        ...request,
        action: 'add',
        domain: writeDomain,
        scope,
        projectId: primaryProjectId,
        projectIds,
        status: initialStatus,
        source: request.source || actor,
      });

      return {
        ...added,
        action:
          initialStatus === 'pending_review' ? 'staged_for_review' : added.deduplicated ? 'deduplicated' : 'created',
        requiresReview: initialStatus === 'pending_review',
      };
    }

    case 'update': {
      const { id } = request;
      if (typeof id !== 'string' || !id) throw new Error('Invalid memory id');
      const existing = getScopedRow(db, id, domain);
      if (!existing) throw new Error('Memory entry not found');
      const content =
        request.content !== undefined ? String(request.content).trim().slice(0, MAX_CONTENT_CHARS) : existing.content;
      if (!content) throw new Error('Memory content cannot be empty');
      const category = VALID_CATEGORIES.has(request.category) ? request.category : existing.category;
      const entryType = VALID_ENTRY_TYPES.has(request.entryType) ? request.entryType : existing.entry_type || category;
      const title =
        request.title !== undefined ? deriveTitle(request.title, content) : existing.title || deriveTitle('', content);
      const summary =
        request.summary !== undefined
          ? deriveSummary(request.summary, content)
          : existing.summary || deriveSummary('', content);
      const tags = request.tags !== undefined ? normalizeTags(request.tags) : safeJsonParse(existing.tags_json, []);
      const provenance =
        request.provenance !== undefined
          ? { ...safeJsonParse(existing.provenance_json, {}), ...normalizeProvenance(request.provenance) }
          : safeJsonParse(existing.provenance_json, {});
      const importance = Number.isSafeInteger(request.importance)
        ? Math.min(Math.max(request.importance, 1), 5)
        : existing.importance;
      const status = VALID_STATUSES.has(request.status) ? request.status : existing.status;
      const injectionPolicy = VALID_INJECTION_POLICIES.has(request.injectionPolicy)
        ? request.injectionPolicy
        : importance >= 5
          ? 'pinned'
          : existing.injection_policy === 'pinned' && importance < 5
            ? 'auto'
            : existing.injection_policy;
      const scope = VALID_SCOPES.has(request.scope) ? request.scope : existing.scope;
      const primaryProjectId =
        scope === 'global'
          ? null
          : request.projectId !== undefined
            ? String(request.projectId || '').trim() || existing.project_id
            : existing.project_id;
      const now = new Date().toISOString();

      recordRevision(db, existing, request.changeNote || 'Manual edit', request.actor || 'user');
      const nextVersion = (existing.version || 1) + 1;

      db.prepare(
        `UPDATE memories
         SET scope=?, project_id=?, content=?, category=?, entry_type=?, title=?, summary=?, tags_json=?,
             provenance_json=?, importance=?, status=?, injection_policy=?, version=?, updated_at=?
         WHERE id=?`
      ).run(
        scope,
        primaryProjectId,
        content,
        category,
        entryType,
        title,
        summary,
        JSON.stringify(tags),
        JSON.stringify(provenance),
        importance,
        status,
        injectionPolicy,
        nextVersion,
        now,
        id
      );

      if (request.projectIds !== undefined || request.scope !== undefined || request.projectId !== undefined) {
        const nextProjectIds = normalizeProjectIds(
          request.projectIds !== undefined ? request.projectIds : primaryProjectId ? [primaryProjectId] : [],
          primaryProjectId,
          scope
        );
        syncProjectLinks(db, id, nextProjectIds, primaryProjectId, now);
      }

      const nextEntities =
        request.entities !== undefined || request.provenance !== undefined
          ? normalizeEntities(request.entities, provenance)
          : db
              .prepare('SELECT entity_type AS type, entity_value AS value FROM memory_entities WHERE memory_id=?')
              .all(id)
              .map(e => ({ ...e, normalized: e.value.toLowerCase() }));
      if (request.entities !== undefined || request.provenance !== undefined) {
        syncEntities(db, id, nextEntities);
      }
      syncFts(db, id, category, { title, summary, content, tags, entities: nextEntities });
      return { memory: hydrateRow(db, db.prepare('SELECT * FROM memories WHERE id=?').get(id)) };
    }

    case 'review': {
      const { id, decision } = request;
      if (typeof id !== 'string' || !id) throw new Error('Invalid memory id');
      const existing = getScopedRow(db, id, domain);
      if (!existing) throw new Error('Memory entry not found');
      const now = new Date().toISOString();
      const pending = existing.pending_update_json ? safeJsonParse(existing.pending_update_json, null) : null;

      if (decision === 'approve') {
        if (pending) {
          recordRevision(db, existing, pending.changeNote || 'Approved AI update', 'user');
          const nextVersion = (existing.version || 1) + 1;
          const tags = normalizeTags(pending.tags || safeJsonParse(existing.tags_json, []));
          const provenance = normalizeProvenance(pending.provenance || safeJsonParse(existing.provenance_json, {}));
          const entities = normalizeEntities(pending.entities, provenance);
          db.prepare(
            `UPDATE memories
             SET title=?, summary=?, content=?, category=?, entry_type=?, tags_json=?, provenance_json=?,
                 importance=?, injection_policy=?, status='verified', version=?, pending_update_json=NULL, updated_at=?
             WHERE id=?`
          ).run(
            pending.title || existing.title,
            pending.summary || existing.summary,
            pending.content || existing.content,
            pending.category || existing.category,
            pending.entryType || existing.entry_type,
            JSON.stringify(tags),
            JSON.stringify(provenance),
            pending.importance ?? existing.importance,
            pending.injectionPolicy || existing.injection_policy,
            nextVersion,
            now,
            id
          );
          syncEntities(db, id, entities);
          syncFts(db, id, pending.category || existing.category, {
            title: pending.title || existing.title,
            summary: pending.summary || existing.summary,
            content: pending.content || existing.content,
            tags,
            entities,
          });
        } else {
          db.prepare("UPDATE memories SET status='verified', updated_at=? WHERE id=?").run(now, id);
        }
        return {
          memory: hydrateRow(db, db.prepare('SELECT * FROM memories WHERE id=?').get(id)),
          decision: 'approved',
        };
      }

      if (decision === 'reject') {
        if (pending) {
          db.prepare('UPDATE memories SET pending_update_json=NULL, updated_at=? WHERE id=?').run(now, id);
          return {
            memory: hydrateRow(db, db.prepare('SELECT * FROM memories WHERE id=?').get(id)),
            decision: 'rejected_update',
          };
        }
        if (existing.status === 'pending_review') {
          db.prepare('DELETE FROM memories_fts WHERE memory_id=?').run(id);
          db.prepare('DELETE FROM memories WHERE id=?').run(id);
          return { deleted: true, id, decision: 'rejected_draft' };
        }
        db.prepare("UPDATE memories SET status='archived', updated_at=? WHERE id=?").run(now, id);
        return {
          memory: hydrateRow(db, db.prepare('SELECT * FROM memories WHERE id=?').get(id)),
          decision: 'archived',
        };
      }

      throw new Error('Review decision must be approve or reject');
    }

    case 'archive': {
      const { id } = request;
      const entry = typeof id === 'string' && id && getScopedRow(db, id, domain);
      if (!entry || (request.expectedUpdatedAt && request.expectedUpdatedAt !== entry.updated_at)) {
        return { archived: false };
      }
      const res = db
        .prepare("UPDATE memories SET status='archived', updated_at=? WHERE id=? AND updated_at=?")
        .run(new Date().toISOString(), id, entry.updated_at);
      return { archived: res.changes > 0, id };
    }

    case 'restore': {
      const { id } = request;
      if (typeof id !== 'string' || !id || !getScopedRow(db, id, domain)) return { restored: false };
      const res = db
        .prepare("UPDATE memories SET status='verified', updated_at=? WHERE id=?")
        .run(new Date().toISOString(), id);
      return { restored: res.changes > 0, id };
    }

    case 'delete': {
      const { id } = request;
      if (typeof id !== 'string' || !id || !getScopedRow(db, id, domain)) return { deleted: false };
      db.prepare('DELETE FROM memories_fts WHERE memory_id=?').run(id);
      const result = db.prepare('DELETE FROM memories WHERE id=?').run(id);
      return { deleted: result.changes > 0, id };
    }

    case 'classify': {
      const { id, targetDomain } = request;
      if (domain !== 'unclassified' || !['memory', 'knowledge'].includes(targetDomain)) {
        throw new Error('An unclassified source and valid target domain are required for classification');
      }
      const existing = getScopedRow(db, id, domain);
      if (!existing) throw new Error('Memory entry not found in source domain');
      db.prepare('UPDATE memories SET domain=? WHERE id=?').run(targetDomain, id);
      return { memory: hydrateRow(db, getScopedRow(db, id, targetDomain)), classified: true };
    }

    case 'import_entries': {
      if (!Array.isArray(request.entries)) throw new Error('Import entries must be an array');
      let imported = 0;
      let deduplicated = 0;
      for (const entry of request.entries) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Invalid import entry');
        const entryDomain = entry.domain ?? domain;
        if (!VALID_DOMAINS.has(entryDomain) || (domain && entryDomain !== domain)) {
          throw new Error('Invalid or mismatched import domain');
        }
        const result = execute(db, { ...entry, action: 'add', domain: entryDomain, importing: true });
        if (result.deduplicated) deduplicated += 1;
        else imported += 1;
      }
      return { imported, deduplicated };
    }

    case 'clear': {
      if (domain === 'unclassified') throw new Error('Classify unclassified entries individually before clearing');
      if (request.scope !== undefined && !VALID_SCOPES.has(request.scope)) throw new Error('Invalid memory scope');
      if (request.projectId && request.scope !== 'project') throw new Error('Project ID requires project scope');
      if (request.scope === 'project' && !(typeof request.projectId === 'string' && request.projectId.trim())) {
        throw new Error('A project ID is required to clear project-scoped records');
      }
      let rows;
      if (request.scope === 'project' && request.projectId) {
        rows = db
          .prepare(
            `SELECT DISTINCT m.id FROM memories m LEFT JOIN memory_project_links l ON l.memory_id=m.id WHERE m.scope='project' AND (m.project_id=? OR l.project_id=?) AND ${domainPredicate(domain)}`
          )
          .all(request.projectId, request.projectId);
      } else if (request.scope === 'global') {
        rows = db.prepare(`SELECT m.id FROM memories m WHERE m.scope='global' AND ${domainPredicate(domain)}`).all();
      } else {
        rows = db.prepare(`SELECT m.id FROM memories m WHERE ${domainPredicate(domain)}`).all();
      }
      const delFts = db.prepare('DELETE FROM memories_fts WHERE memory_id=?');
      const delMem = db.prepare('DELETE FROM memories WHERE id=?');
      for (const row of rows) {
        delFts.run(row.id);
        delMem.run(row.id);
      }
      return { cleared: rows.length };
    }

    case 'get': {
      if (Array.isArray(request.ids)) {
        const cleanIds = request.ids.filter(id => typeof id === 'string' && id.trim()).slice(0, 20);
        const memories = cleanIds
          .map(id => getScopedRow(db, id.trim(), domain))
          .filter(Boolean)
          .map(row => hydrateRow(db, row));
        return { memories, memory: memories[0] || null };
      }
      if (typeof request.id !== 'string' || !request.id.trim()) return { memory: null, memories: [] };
      const row = getScopedRow(db, request.id.trim(), domain);
      const memory = row ? hydrateRow(db, row) : null;
      return { memory, memories: memory ? [memory] : [] };
    }

    case 'revisions': {
      if (typeof request.id !== 'string' || !request.id.trim() || !getScopedRow(db, request.id.trim(), domain)) {
        return { revisions: [] };
      }
      const limit = Number.isSafeInteger(request.limit) ? Math.min(Math.max(request.limit, 1), 100) : 30;
      const rows = db
        .prepare('SELECT * FROM memory_revisions WHERE memory_id=? ORDER BY version DESC, id DESC LIMIT ?')
        .all(request.id.trim(), limit);
      return {
        revisions: rows.map(r => ({
          id: r.id,
          memoryId: r.memory_id,
          version: r.version,
          title: r.title,
          summary: r.summary,
          content: r.content,
          category: r.category,
          entryType: r.entry_type,
          tags: safeJsonParse(r.tags_json, []),
          provenance: safeJsonParse(r.provenance_json, {}),
          status: r.status,
          changeNote: r.change_note,
          actor: r.actor,
          createdAt: r.created_at,
        })),
      };
    }

    case 'rollback': {
      const { id, version } = request;
      if (typeof id !== 'string' || !id || !Number.isSafeInteger(version)) {
        throw new Error('id and integer version are required for rollback');
      }
      const existing = getScopedRow(db, id, domain);
      if (!existing) throw new Error('Memory entry not found');
      const rev = db
        .prepare('SELECT * FROM memory_revisions WHERE memory_id=? AND version=? ORDER BY id DESC LIMIT 1')
        .get(id, version);
      if (!rev) throw new Error(`Revision v${version} not found`);

      recordRevision(db, existing, `Before rollback to v${version}`, 'user');
      const nextVersion = (existing.version || 1) + 1;
      const now = new Date().toISOString();
      const tags = safeJsonParse(rev.tags_json, []);
      const provenance = safeJsonParse(rev.provenance_json, {});
      const entities = normalizeEntities([], provenance);

      db.prepare(
        `UPDATE memories
         SET title=?, summary=?, content=?, category=?, entry_type=?, tags_json=?, provenance_json=?,
             status=?, version=?, pending_update_json=NULL, updated_at=?
         WHERE id=?`
      ).run(
        rev.title,
        rev.summary,
        rev.content,
        rev.category,
        rev.entry_type,
        rev.tags_json,
        rev.provenance_json,
        rev.status,
        nextVersion,
        now,
        id
      );
      syncEntities(db, id, entities);
      syncFts(db, id, rev.category, { title: rev.title, summary: rev.summary, content: rev.content, tags, entities });
      return { memory: hydrateRow(db, db.prepare('SELECT * FROM memories WHERE id=?').get(id)), rolledBackTo: version };
    }

    case 'export_entries':
    case 'list': {
      const exporting = request.action === 'export_entries';
      const includeArchived = request.includeArchived ?? exporting;
      const limit = Number.isSafeInteger(request.limit) ? Math.min(Math.max(request.limit, 1), 500) : 50;
      const offset = Number.isSafeInteger(request.offset) ? Math.max(request.offset, 0) : 0;
      const conditions = [domainPredicate(domain)];
      const params = [];
      if (VALID_SCOPES.has(request.scope)) {
        conditions.push('m.scope=?');
        params.push(request.scope);
      }
      if (request.scopeMode !== undefined) {
        const scoped = scopeClause(request.scopeMode, request.projectId || null, true);
        conditions.push(scoped.where);
        params.push(...scoped.params);
      } else if (typeof request.projectId === 'string' && request.projectId.trim()) {
        const pid = request.projectId.trim();
        conditions.push(
          '(m.project_id=? OR EXISTS (SELECT 1 FROM memory_project_links l WHERE l.memory_id=m.id AND l.project_id=?))'
        );
        params.push(pid, pid);
      }
      if (VALID_CATEGORIES.has(request.category)) {
        conditions.push('m.category=?');
        params.push(request.category);
      }
      if (VALID_ENTRY_TYPES.has(request.entryType)) {
        conditions.push('m.entry_type=?');
        params.push(request.entryType);
      }
      if (VALID_STATUSES.has(request.status)) {
        conditions.push('m.status=?');
        params.push(request.status);
      } else if (!includeArchived) {
        conditions.push("m.status != 'archived'");
      }
      if (request.pendingOnly) {
        conditions.push("(m.pending_update_json IS NOT NULL OR m.status IN ('pending_review', 'ai_extracted'))");
      }
      if (typeof request.tag === 'string' && request.tag.trim()) {
        conditions.push('lower(m.tags_json) LIKE ?');
        params.push(`%"${request.tag.trim().toLowerCase()}"%`);
      }
      if (typeof request.sourceKind === 'string' && request.sourceKind.trim()) {
        conditions.push("COALESCE(json_extract(m.provenance_json, '$.sourceKind'), 'manual')=?");
        params.push(request.sourceKind.trim());
      }
      if (typeof request.entityValue === 'string' && request.entityValue.trim()) {
        const norm = request.entityValue.trim().toLowerCase();
        if (typeof request.entityType === 'string' && request.entityType.trim()) {
          conditions.push(
            'EXISTS (SELECT 1 FROM memory_entities e WHERE e.memory_id=m.id AND e.entity_type=? AND e.normalized_value=?)'
          );
          params.push(request.entityType.trim().toLowerCase(), norm);
        } else {
          conditions.push('EXISTS (SELECT 1 FROM memory_entities e WHERE e.memory_id=m.id AND e.normalized_value=?)');
          params.push(norm);
        }
      }
      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      let orderBy = 'm.importance DESC, m.updated_at DESC';
      if (request.sortBy === 'updated') orderBy = 'm.updated_at DESC';
      else if (request.sortBy === 'accessed') orderBy = 'COALESCE(m.last_accessed_at, m.updated_at) DESC';
      else if (request.sortBy === 'title') orderBy = 'lower(m.title) ASC, m.updated_at DESC';

      // Cleanup previews need links only. Avoid hydrating note contents,
      // embeddings or revisions and keep the same scope and status filters.
      if (!exporting && domain === 'knowledge' && request.artifactLinksOnly) {
        const links = db.prepare(
          `SELECT m.id, json_extract(m.provenance_json, '$.artifactId') AS artifactId,
             json_extract(m.provenance_json, '$.artifactVersion') AS artifactVersion,
             json_extract(m.provenance_json, '$.projectFileId') AS projectFileId,
             json_extract(m.provenance_json, '$.filePath') AS filePath
           FROM memories m ${where}
           AND (artifactId IS NOT NULL OR projectFileId IS NOT NULL OR filePath IS NOT NULL)
           ORDER BY m.id LIMIT ? OFFSET ?`
        ).all(...params, limit, offset);
        return { memories: links.map(({ id, ...provenance }) => ({ id, provenance })) };
      }

      const sql = `SELECT m.* FROM memories m ${where} ORDER BY ${orderBy}, m.id`;
      const rows = exporting
        ? db.prepare(sql).all(...params)
        : db.prepare(`${sql} LIMIT ? OFFSET ?`).all(...params, limit, offset);
      return { memories: rows.map(row => hydrateRow(db, row)) };
    }

    case 'search': {
      const limit = Number.isSafeInteger(request.limit) ? Math.min(Math.max(request.limit, 1), 200) : 20;
      const exactShort = domain === 'knowledge' && request.exactShortTerms === true;
      const ftsQuery = buildFtsQuery(request.query, exactShort);
      const { where, params } = scopeClause(
        request.scopeMode || 'global_and_project',
        request.projectId || null,
        Boolean(request.includeArchived)
      );
      const extraConds = [domainPredicate(domain)];
      const extraParams = [];
      if (VALID_CATEGORIES.has(request.category)) {
        extraConds.push('m.category=?');
        extraParams.push(request.category);
      }
      if (VALID_SCOPES.has(request.scope)) {
        extraConds.push('m.scope=?');
        extraParams.push(request.scope);
      }
      if (VALID_ENTRY_TYPES.has(request.entryType)) {
        extraConds.push('m.entry_type=?');
        extraParams.push(request.entryType);
      }
      if (VALID_STATUSES.has(request.status)) {
        extraConds.push('m.status=?');
        extraParams.push(request.status);
      }
      if (typeof request.tag === 'string' && request.tag.trim()) {
        extraConds.push('lower(m.tags_json) LIKE ?');
        extraParams.push(`%"${request.tag.trim().toLowerCase()}"%`);
      }
      if (request.pendingOnly) {
        extraConds.push("(m.pending_update_json IS NOT NULL OR m.status IN ('pending_review', 'ai_extracted'))");
      }
      if (typeof request.sourceKind === 'string' && request.sourceKind.trim()) {
        extraConds.push("COALESCE(json_extract(m.provenance_json, '$.sourceKind'), 'manual')=?");
        extraParams.push(request.sourceKind.trim());
      }
      let orderBy = 'm.importance DESC, m.updated_at DESC';
      if (request.sortBy === 'updated') orderBy = 'm.updated_at DESC';
      else if (request.sortBy === 'accessed') orderBy = 'COALESCE(m.last_accessed_at, m.updated_at) DESC';
      else if (request.sortBy === 'title') orderBy = 'lower(m.title) ASC, m.updated_at DESC';
      const fullWhere = extraConds.length ? `${where} AND ${extraConds.join(' AND ')}` : where;
      const fullParams = [...params, ...extraParams];

      let rows = [];
      if (!ftsQuery) {
        rows = db
          .prepare(`SELECT m.* FROM memories m WHERE ${fullWhere} ORDER BY ${orderBy} LIMIT ?`)
          .all(...fullParams, limit);
      } else {
        rows = db
          .prepare(
            `SELECT m.*, snippet(memories_fts, 2, '[', ']', '...', 18) AS snippet, bm25(memories_fts) AS rank
             FROM memories_fts
             JOIN memories m ON m.id = memories_fts.memory_id
             WHERE memories_fts MATCH ? AND ${fullWhere}
             ORDER BY ${request.sortBy && request.sortBy !== 'relevance' ? orderBy : `rank, ${orderBy}`}
             LIMIT ?`
          )
          .all(ftsQuery, ...fullParams, limit);

        // CJK / substring fallback when unicode61 FTS5 misses contiguous CJK phrases
        if (rows.length < limit) {
          const rawQ = String(request.query || '').trim();
          const terms = rawQ.split(/\s+/).filter(Boolean).slice(0, 6);
          if (terms.length > 0 && !(exactShort && terms.some(term => /^[a-z0-9]{1,3}$/i.test(term)))) {
            const seen = new Set(rows.map(r => r.id));
            const likeConds = terms.map(
              () => '(instr(lower(m.title), ?) OR instr(lower(m.summary), ?) OR instr(lower(m.content), ?) OR instr(lower(m.tags_json), ?))'
            );
            const likeParams = [];
            for (const t of terms) {
              const pat = t.toLowerCase();
              likeParams.push(pat, pat, pat, pat);
            }
            const fallbackRows = db
              .prepare(
                `SELECT m.* FROM memories m
                 WHERE ${fullWhere} AND (${likeConds.join(' AND ')})
                 ORDER BY ${orderBy}
                 LIMIT ?`
              )
              .all(...fullParams, ...likeParams, limit);
            for (const fr of fallbackRows) {
              if (!seen.has(fr.id) && rows.length < limit) {
                seen.add(fr.id);
                rows.push(fr);
              }
            }
          }
        }
      }

      // Optional hybrid vector boost if queryEmbedding is supplied
      if (Array.isArray(request.queryEmbedding) && request.queryEmbedding.length > 0) {
        const embRows = db
          .prepare(
            `SELECT e.memory_id, e.vector_json FROM memory_embeddings e
          JOIN memories m ON m.id=e.memory_id WHERE ${fullWhere}`
          )
          .all(...fullParams);
        const scoreById = new Map();
        for (const r of rows) scoreById.set(r.id, 0.5 + (r.importance || 3) * 0.05);
        for (const er of embRows) {
          const vec = safeJsonParse(er.vector_json, null);
          const sim = cosineSimilarity(request.queryEmbedding, vec);
          if (sim >= 0.35) {
            scoreById.set(er.memory_id, (scoreById.get(er.memory_id) || 0) + sim);
          }
        }
        const existingIds = new Set(rows.map(r => r.id));
        const rankedIds = [...scoreById.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
        const byId = new Map(rows.map(r => [r.id, r]));
        const merged = [];
        for (const [mid, score] of rankedIds) {
          let row = byId.get(mid);
          if (!row && !existingIds.has(mid)) {
            row = db.prepare(`SELECT m.* FROM memories m WHERE m.id=? AND ${fullWhere}`).get(mid, ...fullParams);
          }
          if (row) merged.push({ ...row, score });
        }
        rows = merged;
      }

      return { memories: rows.map(row => hydrateRow(db, row)) };
    }

    case 'recall': {
      const maxItems = Number.isSafeInteger(request.maxItems) ? Math.min(Math.max(request.maxItems, 1), 25) : 8;
      const maxChars = Number.isSafeInteger(request.maxChars) ? Math.min(Math.max(request.maxChars, 200), 6000) : 1800;
      const { where, params } = scopeClause(
        request.scopeMode || 'global_and_project',
        request.projectId || null,
        false
      );
      if (domain === 'unclassified') return { memories: [], promptBlock: '' };
      const autoWhere = `${where} AND ${domainPredicate(domain)} AND m.domain != 'unclassified' AND m.injection_policy != 'manual' AND m.status != 'pending_review'`;

      const selected = [];
      const seen = new Set();
      const pushRow = row => {
        if (!row || seen.has(row.id) || selected.length >= maxItems) return;
        seen.add(row.id);
        selected.push(row);
      };

      // 1. Pinned entries first (always recalled in scope)
      const pinned = db
        .prepare(
          `SELECT m.* FROM memories m WHERE ${autoWhere} AND m.injection_policy='pinned'
           ORDER BY m.importance DESC, m.updated_at DESC LIMIT ?`
        )
        .all(...params, maxItems);
      for (const row of pinned) pushRow(row);

      // 2. Exact biological/citation entity matches from current active context (gene, locus_tag, doi, pmid, genome_id, url)
      const ctxEntities = Array.isArray(request.contextEntities) ? request.contextEntities : [];
      if (ctxEntities.length > 0 && selected.length < maxItems) {
        const entStmt = db.prepare(
          `SELECT m.* FROM memories m
           JOIN memory_entities e ON e.memory_id = m.id
           WHERE ${autoWhere} AND e.entity_type=? AND e.normalized_value=?
           ORDER BY m.importance DESC, m.updated_at DESC LIMIT ?`
        );
        for (const ent of ctxEntities.slice(0, 12)) {
          if (!ent?.type || !ent?.value) continue;
          const hits = entStmt.all(
            ...params,
            String(ent.type).trim().toLowerCase(),
            String(ent.value).trim().toLowerCase(),
            maxItems
          );
          for (const row of hits) pushRow(row);
        }
      }

      // 3. FTS5 + CJK fallback hits for user query
      const ftsQuery = buildFtsQuery(request.query);
      if (ftsQuery && selected.length < maxItems) {
        const hits = db
          .prepare(
            `SELECT m.* FROM memories_fts
             JOIN memories m ON m.id = memories_fts.memory_id
             WHERE memories_fts MATCH ? AND ${autoWhere}
             ORDER BY bm25(memories_fts), m.importance DESC
             LIMIT ?`
          )
          .all(ftsQuery, ...params, maxItems);
        for (const row of hits) pushRow(row);
      }

      // 4. Optional vector similarity recall if queryEmbedding is provided
      if (Array.isArray(request.queryEmbedding) && request.queryEmbedding.length > 0 && selected.length < maxItems) {
        const embRows = db
          .prepare(
            `SELECT e.memory_id, e.vector_json FROM memory_embeddings e
          JOIN memories m ON m.id=e.memory_id WHERE ${autoWhere}`
          )
          .all(...params);
        const scored = [];
        for (const er of embRows) {
          if (seen.has(er.memory_id)) continue;
          const sim = cosineSimilarity(request.queryEmbedding, safeJsonParse(er.vector_json, null));
          if (sim >= 0.42) scored.push([er.memory_id, sim]);
        }
        scored.sort((a, b) => b[1] - a[1]);
        for (const [mid] of scored.slice(0, maxItems)) {
          const row = db.prepare(`SELECT m.* FROM memories m WHERE m.id=? AND ${autoWhere}`).get(mid, ...params);
          pushRow(row);
        }
      }

      // 5. Fill remaining budget with top-importance recent entries
      if (selected.length < maxItems) {
        const top = db
          .prepare(
            `SELECT m.* FROM memories m WHERE ${autoWhere} ORDER BY m.importance DESC, m.updated_at DESC LIMIT ?`
          )
          .all(...params, maxItems);
        for (const row of top) pushRow(row);
      }

      const bounded = [];
      let usedChars = 0;
      const now = new Date().toISOString();
      const touch = db.prepare('UPDATE memories SET last_accessed_at=? WHERE id=?');
      const lines = [];
      for (const row of selected) {
        const hydrated = hydrateRow(db, row);
        const brief = hydrated.summary || hydrated.content;
        const hasRichTitle = hydrated.title && !brief.startsWith(hydrated.title.slice(0, 24));
        const provTag = hydrated.provenance?.entityId
          ? ` (${hydrated.provenance.entityId})`
          : hydrated.provenance?.geneName
            ? ` (gene:${hydrated.provenance.geneName})`
            : hydrated.provenance?.pageRange
              ? ` (p.${hydrated.provenance.pageRange})`
              : '';
        const text = hasRichTitle ? `${hydrated.title}: ${brief}` : brief;
        const prefix = `- [${hydrated.scope}/${hydrated.entryType}] `;
        const suffix = `${provTag} [id:${hydrated.id}]`;
        let line = prefix + text + suffix;
        if (usedChars + line.length + 1 > maxChars) {
          if (bounded.length > 0) break;
          const remaining = maxChars - prefix.length - suffix.length - 2;
          if (remaining <= 0) continue;
          line = prefix + text.slice(0, remaining) + '…' + suffix;
        }
        usedChars += line.length + 1;
        bounded.push(hydrated);
        lines.push(line);
        touch.run(now, row.id);
      }
      const promptBlock = bounded.length
        ? `## ${domain === 'knowledge' ? 'Knowledge Base' : 'Persistent Long-Term Memory'}\n${lines.join('\n')}`
        : '';
      return { memories: bounded, promptBlock };
    }

    case 'find_duplicates': {
      const groups = [];
      const visitedPairs = new Set();
      // Group by strong entity matches
      const dupEnts = db
        .prepare(
          `SELECT m.domain, e.entity_type, e.normalized_value, count(DISTINCT e.memory_id) AS cnt
           FROM memory_entities e
           JOIN memories m ON m.id = e.memory_id
           WHERE m.status != 'archived' AND ${domainPredicate(domain)} AND e.entity_type IN ('doi','pmid','pmc','url','file_sha256','locus_tag')
           GROUP BY m.domain, e.entity_type, e.normalized_value
           HAVING cnt > 1
           LIMIT 50`
        )
        .all();
      for (const g of dupEnts) {
        const rows = db
          .prepare(
            `SELECT m.* FROM memories m
             JOIN memory_entities e ON e.memory_id = m.id
             WHERE m.status != 'archived' AND e.entity_type=? AND e.normalized_value=? AND m.domain=?
             ORDER BY m.importance DESC, m.updated_at DESC`
          )
          .all(g.entity_type, g.normalized_value, g.domain);
        if (rows.length > 1) {
          const sig = rows
            .map(r => r.id)
            .sort()
            .join(',');
          if (!visitedPairs.has(sig)) {
            visitedPairs.add(sig);
            groups.push({
              reason: `Shared ${g.entity_type}: ${g.normalized_value}`,
              items: rows.map(r => hydrateRow(db, r)),
            });
          }
        }
      }
      // Group by identical normalized title
      const dupTitles = db
        .prepare(
          `SELECT m.domain, lower(trim(title)) AS norm_title, count(*) AS cnt
           FROM memories m
           WHERE m.status != 'archived' AND ${domainPredicate(domain)} AND length(trim(title)) >= 4
           GROUP BY m.domain, lower(trim(title))
           HAVING cnt > 1
           LIMIT 50`
        )
        .all();
      for (const t of dupTitles) {
        const rows = db
          .prepare(
            "SELECT * FROM memories WHERE status != 'archived' AND lower(trim(title))=? AND domain=? ORDER BY updated_at DESC"
          )
          .all(t.norm_title, t.domain);
        if (rows.length > 1) {
          const sig = rows
            .map(r => r.id)
            .sort()
            .join(',');
          if (!visitedPairs.has(sig)) {
            visitedPairs.add(sig);
            groups.push({
              reason: `Same title: "${rows[0].title}"`,
              items: rows.map(r => hydrateRow(db, r)),
            });
          }
        }
      }
      return { groups };
    }

    case 'merge': {
      const { targetId, sourceIds } = request;
      if (typeof targetId !== 'string' || !Array.isArray(sourceIds) || !sourceIds.length) {
        throw new Error('targetId and non-empty sourceIds are required');
      }
      const target = getScopedRow(db, targetId, domain);
      if (!target) throw new Error('Target memory not found');
      const ids = [...new Set(sourceIds.filter(sid => typeof sid === 'string' && sid !== targetId))];
      const sources = ids.map(sid => getScopedRow(db, sid, target.domain));
      if (sources.some(source => !source)) {
        throw new Error('Cannot merge missing records or records in different domains');
      }
      if (!sources.length) return { memory: hydrateRow(db, target), mergedCount: 0 };
      let combined = target.content;
      for (const source of sources) {
        if (!combined.includes(source.content)) {
          combined = combined.trimEnd() + '\n\n---\n\n' + source.content.trim();
          if (combined.length > MAX_CONTENT_CHARS) throw new Error('Merged record exceeds maximum content length');
        }
      }

      recordRevision(db, target, `Merged ${sources.length} duplicate item(s)`, 'user');
      let mergedBody = target.content;
      const mergedTags = [...safeJsonParse(target.tags_json, [])];
      const mergedProv = { ...safeJsonParse(target.provenance_json, {}) };
      const mergedProjects = db
        .prepare('SELECT project_id FROM memory_project_links WHERE memory_id=?')
        .all(targetId)
        .map(l => l.project_id);
      if (target.project_id) mergedProjects.push(target.project_id);
      const mergedEntities = db
        .prepare('SELECT entity_type AS type, entity_value AS value FROM memory_entities WHERE memory_id=?')
        .all(targetId);
      let maxImportance = target.importance;

      for (const src of sources) {
        mergedBody = mergeContent(mergedBody, src.content, 'append');
        mergedTags.push(...safeJsonParse(src.tags_json, []));
        Object.assign(mergedProv, { ...safeJsonParse(src.provenance_json, {}), ...mergedProv });
        maxImportance = Math.max(maxImportance, src.importance || 3);
        const sLinks = db
          .prepare('SELECT project_id FROM memory_project_links WHERE memory_id=?')
          .all(src.id)
          .map(l => l.project_id);
        mergedProjects.push(...sLinks);
        if (src.project_id) mergedProjects.push(src.project_id);
        mergedEntities.push(
          ...db
            .prepare('SELECT entity_type AS type, entity_value AS value FROM memory_entities WHERE memory_id=?')
            .all(src.id)
        );
        db.prepare('DELETE FROM memories_fts WHERE memory_id=?').run(src.id);
        db.prepare('DELETE FROM memories WHERE id=?').run(src.id);
      }

      const normTags = normalizeTags(mergedTags);
      const normEntities = normalizeEntities(mergedEntities, mergedProv);
      const now = new Date().toISOString();
      const nextVersion = (target.version || 1) + 1;
      const nextSummary = deriveSummary(request.summary || target.summary, mergedBody);

      db.prepare(
        `UPDATE memories
         SET content=?, summary=?, tags_json=?, provenance_json=?, importance=?, version=?, updated_at=?
         WHERE id=?`
      ).run(
        mergedBody,
        nextSummary,
        JSON.stringify(normTags),
        JSON.stringify(mergedProv),
        maxImportance,
        nextVersion,
        now,
        targetId
      );
      syncProjectLinks(db, targetId, [...new Set(mergedProjects.filter(Boolean))], target.project_id, now);
      syncEntities(db, targetId, normEntities);
      syncFts(db, targetId, target.category, {
        title: target.title,
        summary: nextSummary,
        content: mergedBody,
        tags: normTags,
        entities: normEntities,
      });

      return {
        memory: hydrateRow(db, db.prepare('SELECT * FROM memories WHERE id=?').get(targetId)),
        mergedCount: sources.length,
      };
    }

    case 'bulk_update': {
      const ids = Array.isArray(request.ids) ? request.ids.filter(id => typeof id === 'string' && id.trim()) : [];
      if (!ids.length) return { updated: 0 };
      const now = new Date().toISOString();
      let updated = 0;

      for (const id of ids.slice(0, 200)) {
        const existing = getScopedRow(db, id, domain);
        if (!existing) {
          if (domain) throw new Error('Bulk update contains a record not found in domain');
          continue;
        }
        if (request.operation === 'delete') {
          db.prepare('DELETE FROM memories_fts WHERE memory_id=?').run(id);
          db.prepare('DELETE FROM memories WHERE id=?').run(id);
          updated += 1;
          continue;
        }
        if (request.operation === 'archive') {
          db.prepare("UPDATE memories SET status='archived', updated_at=? WHERE id=?").run(now, id);
          updated += 1;
          continue;
        }
        if (request.operation === 'verify') {
          db.prepare("UPDATE memories SET status='verified', updated_at=? WHERE id=?").run(now, id);
          updated += 1;
          continue;
        }
        if (request.operation === 'add_tags' && Array.isArray(request.tags)) {
          const nextTags = normalizeTags([...safeJsonParse(existing.tags_json, []), ...request.tags]);
          db.prepare('UPDATE memories SET tags_json=?, updated_at=? WHERE id=?').run(JSON.stringify(nextTags), now, id);
          const ents = db
            .prepare('SELECT entity_type AS type, entity_value AS value FROM memory_entities WHERE memory_id=?')
            .all(id);
          syncFts(db, id, existing.category, {
            title: existing.title,
            summary: existing.summary,
            content: existing.content,
            tags: nextTags,
            entities: ents,
          });
          updated += 1;
          continue;
        }
        if (request.operation === 'link_project' && typeof request.projectId === 'string' && request.projectId.trim()) {
          const pid = request.projectId.trim();
          db.prepare(
            "INSERT OR IGNORE INTO memory_project_links(memory_id, project_id, role, linked_at) VALUES (?,?,'linked',?)"
          ).run(id, pid, now);
          if (request.moveToProject) {
            db.prepare("UPDATE memories SET scope='project', project_id=?, updated_at=? WHERE id=?").run(pid, now, id);
          }
          updated += 1;
          continue;
        }
        if (request.operation === 'set_global') {
          db.prepare("UPDATE memories SET scope='global', project_id=NULL, updated_at=? WHERE id=?").run(now, id);
          db.prepare('DELETE FROM memory_project_links WHERE memory_id=?').run(id);
          updated += 1;
        }
      }
      return { updated };
    }

    case 'unlink_project': {
      const { projectId, strategy = 'convert_global' } = request;
      if (typeof projectId !== 'string' || !projectId.trim()) return { affected: 0 };
      const pid = projectId.trim();
      const now = new Date().toISOString();
      const affectedRows = db
        .prepare(
          `SELECT DISTINCT m.* FROM memories m LEFT JOIN memory_project_links l ON l.memory_id=m.id WHERE (m.project_id=? OR l.project_id=?) AND ${domainPredicate(domain)}`
        )
        .all(pid, pid);

      let affected = 0;
      for (const row of affectedRows) {
        db.prepare('DELETE FROM memory_project_links WHERE memory_id=? AND project_id=?').run(row.id, pid);
        const remaining = db
          .prepare('SELECT project_id FROM memory_project_links WHERE memory_id=? ORDER BY linked_at ASC')
          .all(row.id)
          .map(r => r.project_id);

        if (remaining.length > 0) {
          if (row.project_id === pid) {
            db.prepare('UPDATE memories SET project_id=?, updated_at=? WHERE id=?').run(remaining[0], now, row.id);
          }
          affected += 1;
          continue;
        }

        if (strategy === 'delete') {
          db.prepare('DELETE FROM memories_fts WHERE memory_id=?').run(row.id);
          db.prepare('DELETE FROM memories WHERE id=?').run(row.id);
        } else if (strategy === 'archive') {
          db.prepare(
            "UPDATE memories SET status='archived', project_id=NULL, scope='global', updated_at=? WHERE id=?"
          ).run(now, row.id);
        } else {
          db.prepare("UPDATE memories SET scope='global', project_id=NULL, updated_at=? WHERE id=?").run(now, row.id);
        }
        affected += 1;
      }
      return { affected, strategy };
    }

    case 'project_counts': {
      const rows = db
        .prepare(
          `SELECT project_id, count(DISTINCT memory_id) AS total
           FROM (
             SELECT m.id AS memory_id, m.project_id FROM memories m WHERE m.project_id IS NOT NULL AND m.status != 'archived' AND ${domainPredicate(domain)}
             UNION
             SELECT l.memory_id, l.project_id FROM memory_project_links l
             JOIN memories m ON m.id = l.memory_id WHERE m.status != 'archived' AND ${domainPredicate(domain)}
           )
           GROUP BY project_id`
        )
        .all();
      const counts = {};
      for (const r of rows) counts[r.project_id] = r.total;
      return { counts };
    }

    case 'list_facets': {
      const rows = db
        .prepare(
          `SELECT m.tags_json, m.entry_type, m.status, m.provenance_json FROM memories m WHERE ${domainPredicate(domain)}`
        )
        .all();
      const tagMap = new Map();
      const entryTypes = {};
      const statuses = {};
      const sourceKinds = {};
      for (const r of rows) {
        statuses[r.status] = (statuses[r.status] || 0) + 1;
        if (r.status === 'archived') continue;
        entryTypes[r.entry_type] = (entryTypes[r.entry_type] || 0) + 1;
        const prov = safeJsonParse(r.provenance_json, {});
        const sk = prov?.sourceKind || 'manual';
        sourceKinds[sk] = (sourceKinds[sk] || 0) + 1;
        for (const t of safeJsonParse(r.tags_json, [])) {
          tagMap.set(t, (tagMap.get(t) || 0) + 1);
        }
      }
      const tags = [...tagMap.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 60)
        .map(([tag, count]) => ({ tag, count }));
      const { counts: projectCounts } = execute(db, { action: 'project_counts', domain });
      return { tags, entryTypes, statuses, sourceKinds, projectCounts };
    }

    case 'set_embedding': {
      const { id, model, vector } = request;
      if (typeof id !== 'string' || !id || !Array.isArray(vector) || !vector.length) {
        throw new Error('Valid id and embedding vector are required');
      }
      const row = getScopedRow(db, id, domain);
      if (!row) throw new Error('Memory entry not found');
      const hash = contentDigest(row.title, row.summary, row.content);
      db.prepare(
        `INSERT OR REPLACE INTO memory_embeddings(memory_id, model, dims, vector_json, content_hash, updated_at)
         VALUES (?,?,?,?,?,?)`
      ).run(id, String(model || 'embedding'), vector.length, JSON.stringify(vector), hash, new Date().toISOString());
      return { stored: true, id, dims: vector.length };
    }

    case 'health': {
      const integrityCheck = db.prepare('PRAGMA integrity_check').get().integrity_check;
      const foreignKeyViolations = db.prepare('PRAGMA foreign_key_check').all().length;
      const domainCounts = { memory: 0, knowledge: 0, unclassified: 0 };
      for (const row of db.prepare('SELECT domain, count(*) AS total FROM memories GROUP BY domain').all()) {
        domainCounts[row.domain] = row.total;
      }
      return {
        domainCounts,
        ok: integrityCheck === 'ok' && foreignKeyViolations === 0,
        integrityCheck,
        foreignKeyViolations,
        schemaVersion: db.prepare('PRAGMA user_version').get().user_version,
        memoryCount: db
          .prepare(
            `SELECT count(*) AS total FROM memories m WHERE m.status != 'archived' AND ${domainPredicate(domain)}`
          )
          .get().total,
        globalCount: db
          .prepare(
            `SELECT count(*) AS total FROM memories m WHERE m.scope='global' AND m.status != 'archived' AND ${domainPredicate(domain)}`
          )
          .get().total,
        projectCount: db
          .prepare(
            `SELECT count(*) AS total FROM memories m WHERE m.scope='project' AND m.status != 'archived' AND ${domainPredicate(domain)}`
          )
          .get().total,
        pendingReviewCount: db
          .prepare(
            `SELECT count(*) AS total FROM memories m WHERE (m.pending_update_json IS NOT NULL OR m.status IN ('pending_review','ai_extracted')) AND ${domainPredicate(domain)}`
          )
          .get().total,
        archivedCount: db
          .prepare(`SELECT count(*) AS total FROM memories m WHERE m.status='archived' AND ${domainPredicate(domain)}`)
          .get().total,
        ftsRowCount: db
          .prepare(
            `SELECT count(*) AS total FROM memories_fts f JOIN memories m ON m.id=f.memory_id WHERE ${domainPredicate(domain)}`
          )
          .get().total,
        embeddingCount: db
          .prepare(
            `SELECT count(*) AS total FROM memory_embeddings e JOIN memories m ON m.id=e.memory_id WHERE ${domainPredicate(domain)}`
          )
          .get().total,
      };
    }

    default:
      throw new Error('Unsupported long-term memory operation');
  }
}

function handleWorkerRequest(file, request) {
  const { DatabaseSync } = require('node:sqlite');
  const readOnly = READ_ONLY_ACTIONS.has(request.action);
  let db = new DatabaseSync(file, { readOnly });
  try {
    db.exec('PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    const owner = db.prepare('PRAGMA application_id').get().application_id;
    // If a legacy DB is opened by a read-only call, temporarily reopen read-write to migrate.
    // An empty DB file may also remain after the first transaction was rejected.
    const empty = version === 0 && owner === 0 && !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get();
    if (readOnly && (empty || (owner === APPLICATION_ID && [1, 2].includes(version)))) {
      db.close();
      db = new DatabaseSync(file, { readOnly: false });
      db.exec('PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON');
      db.exec('BEGIN IMMEDIATE');
      ensureSchema(db);
      db.exec('COMMIT');
      db.close();
      db = new DatabaseSync(file, { readOnly: true });
      db.exec('PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON');
    }
    db.exec(readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
    if (readOnly) {
      const curVer = db.prepare('PRAGMA user_version').get().user_version;
      const curOwner = db.prepare('PRAGMA application_id').get().application_id;
      if (curVer !== SCHEMA_VERSION || curOwner !== APPLICATION_ID) {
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
  inferDomain,
  runLongTermMemoryDatabase,
  resolveMemoryDbFile,
  buildFtsQuery,
  cosineSimilarity,
  SCHEMA_VERSION,
  closeLongTermMemoryWorker: () => workerClient?.close(),
};

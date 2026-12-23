'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { backupCatalog } = require('./project-catalog-backup');
const lockfile = require('proper-lockfile');

function revision(project) {
  return project ? createHash('sha256').update(JSON.stringify(project)).digest('hex') : null;
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

async function readJsonCatalog(directory) {
  const data = await readJson(path.join(directory, 'projects.json'), { projects: {} });
  if (!data?.projects || typeof data.projects !== 'object' || Array.isArray(data.projects)) {
    throw new Error('Invalid project catalog');
  }
  // A catalog write folds the recent IDs into the snapshot and rotates its
  // generation. A leftover overlay from before that write is then harmless.
  const overlay = await readJson(path.join(directory, 'recent-projects.json'), null);
  const recent = overlay && overlay.generation === data.catalogGeneration ? overlay.ids : (data.recentProjects ?? []);
  if (!Array.isArray(recent)) throw new Error('Invalid recent project list');
  data.recentProjects = [...new Set(recent)].filter(id => Object.hasOwn(data.projects, id)).slice(0, 10);
  return data;
}

function revisions(projects) {
  return Object.fromEntries(Object.entries(projects).map(([id, project]) => [id, revision(project)]));
}

// A renderer submits only the records it edited. Serialize read/compare/replace
// across app instances, not just the writes issued by one main process.
async function withCatalogLock(directory, operation) {
  const file = path.join(directory, 'projects.json');
  const release = await lockfile.lock(file, {
    realpath: false,
    // A killed writer cannot release the lock. Allow the 10s stale interval
    // to elapse on an immediate restart without stealing a live writer's lock.
    stale: 10000,
    retries: { retries: 120, minTimeout: 25, maxTimeout: 100 },
  });
  try {
    return await operation(file);
  } finally {
    await release();
  }
}

async function storeCatalog(data, file, write) {
  data.catalogGeneration = randomUUID();
  data.lastSaved = new Date().toISOString();
  await write(file, JSON.stringify(data, null, 2));
}

function pendingSaves(data) {
  const records = data.pendingManifestSaves ?? [];
  if (!Array.isArray(records)) throw new Error('Invalid project recovery records');
  return records;
}

function setPending(data, records) {
  if (records.length) data.pendingManifestSaves = records;
  else delete data.pendingManifestSaves;
}

// A crash can leave a durable draft either before or after publishing the
// manifest. Recovery may acknowledge an exact match, never write to the path.
async function recoverJson(data, file, write, readManifest) {
  const pending = pendingSaves(data);
  const remaining = [];
  for (const record of pending) {
    const { id, draftRevision, sha256, bytes } = record;
    const project = Object.hasOwn(data.projects, id) && data.projects[id];
    if (!project?.hasUnsavedChanges || revision(project) !== draftRevision) {
      remaining.push(record);
      continue;
    }
    try {
      const content = await readManifest(project.projectFilePath || project.xmlFilePath, bytes);
      if (content && content.length === bytes && createHash('sha256').update(content).digest('hex') === sha256) {
        project.hasUnsavedChanges = false;
        continue;
      }
    } catch {
      // An offline or unauthorized manifest must leave the draft recoverable.
    }
    remaining.push(record);
  }
  if (remaining.length !== pending.length) {
    setPending(data, remaining);
    await storeCatalog(data, file, write);
  }
  return data;
}

async function patchJson(directory, data, file, patch, write, publish) {
  const { changes, recent } = patch;
  const previous = changes.length && Object.keys(data.projects).length ? JSON.stringify(data) : null;
  const updated = new Map();
  for (const { id, expected, project } of changes) {
    if (typeof id !== 'string' || !id || (project !== null && project?.id !== id)) {
      throw new Error('Invalid project change');
    }
    const current = Object.hasOwn(data.projects, id) ? data.projects[id] : null;
    const next = revision(project);
    const actual = revision(current);
    if (actual !== expected && (patch.manifest || actual !== next)) {
      throw new Error('Project changed elsewhere. Reopen it before saving.');
    }
    if (project === null) delete data.projects[id];
    else {
      Object.defineProperty(data.projects, id, {
        value: project,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    updated.set(id, next);
  }
  let ids = data.recentProjects;
  if (recent?.clear) ids = [];
  for (const id of recent?.touch || []) {
    if (!Object.hasOwn(data.projects, id)) throw new Error('Project is no longer registered');
    ids = [id, ...ids.filter(other => other !== id)];
  }
  data.recentProjects = ids.filter(id => Object.hasOwn(data.projects, id)).slice(0, 10);
  const pending = pendingSaves(data).filter(record => !updated.has(record.id));
  setPending(data, pending);
  if (patch.manifest) {
    const { id, content } = patch.manifest;
    if (changes.length !== 1 || !updated.get(id) || typeof content !== 'string') {
      throw new Error('Invalid project file update');
    }
    const project = data.projects[id];
    const draft = { ...project, hasUnsavedChanges: true };
    const draftRevision = revision(draft);
    data.projects[id] = draft;
    setPending(data, [
      ...pending,
      {
        id,
        draftRevision,
        sha256: createHash('sha256').update(content).digest('hex'),
        bytes: Buffer.byteLength(content),
      },
    ]);
    if (previous) await backupCatalog(directory, previous);
    // Fail closed before touching the external file if the draft cannot be persisted.
    await storeCatalog(data, file, write);
    let published = false;
    try {
      await publish(project.projectFilePath || project.xmlFilePath, content);
      published = true;
      data.projects[id] = project;
      setPending(data, pending);
      await storeCatalog(data, file, write);
    } catch (error) {
      return {
        success: false,
        error: published
          ? 'Project file saved but the catalog update failed: ' + error.message
          : error.message || 'Project file was not saved',
        revisions: { [id]: draftRevision },
        recentProjects: data.recentProjects,
      };
    }
  } else if (changes.length) {
    if (previous) await backupCatalog(directory, previous);
    await storeCatalog(data, file, write);
  } else if (recent) {
    await write(
      path.join(directory, 'recent-projects.json'),
      JSON.stringify({ generation: data.catalogGeneration, ids: data.recentProjects })
    );
  }
  return {
    success: true,
    error: null,
    revisions: Object.fromEntries(updated),
    recentProjects: data.recentProjects,
  };
}

const { isBuiltin } = require('node:module');
const { activeDatabase } = require('./project-storage-route');
const { runCatalogDatabase } = require('./project-catalog-sqlite');
const { applySqlPatch, recoverSql } = require('./project-sql-publication');

async function sumBytes(paths) {
  let total = 0;
  for (const target of paths) {
    try {
      const stat = await fs.lstat(target);
      if (stat.isFile()) total += stat.size;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return total;
}

function sqliteFiles(database) {
  const base = path.join(database, 'workspace.sqlite');
  return ['', '-wal', '-shm', '-journal'].map(suffix => base + suffix);
}

class ProjectRepository {
  constructor(directory) {
    this.directory = directory;
  }

  async read() {
    const database = await activeDatabase(this.directory);
    if (database) return (await runCatalogDatabase(database, { action: 'load' })).catalog;
    return readJsonCatalog(this.directory);
  }

  async load(write, readManifest) {
    return withCatalogLock(this.directory, async file => {
      const database = await activeDatabase(this.directory);
      if (database) return recoverSql(database, readManifest);
      const catalog = await recoverJson(await readJsonCatalog(this.directory), file, write, readManifest);
      return { catalog, revisions: revisions(catalog.projects), backend: 'json' };
    });
  }

  async patch(patch, write, publish) {
    return withCatalogLock(this.directory, async file => {
      const database = await activeDatabase(this.directory);
      if (database) return applySqlPatch(database, patch, publish);
      return patchJson(this.directory, await readJsonCatalog(this.directory), file, patch, write, publish);
    });
  }

  async health() {
    const sqliteAvailable = isBuiltin('node:sqlite');
    let database;
    try {
      database = await activeDatabase(this.directory);
    } catch (error) {
      return { ok: false, backend: 'error', sqliteAvailable, error: error.message };
    }
    if (database) {
      const metrics = await runCatalogDatabase(database, { action: 'health' });
      const diskBytes = await sumBytes(sqliteFiles(database));
      return { backend: 'sqlite', sqliteAvailable, databaseId: path.basename(database), diskBytes, ...metrics };
    }
    const catalog = await readJsonCatalog(this.directory);
    const entries = Object.values(catalog.projects || {});
    const drafts = entries.filter(
      p => p && (p.hasUnsavedChanges || !(p.projectFilePath || p.xmlFilePath || p.filePath))
    ).length;
    const diskBytes = await sumBytes([
      path.join(this.directory, 'projects.json'),
      path.join(this.directory, 'recent-projects.json'),
    ]);
    return {
      ok: true,
      backend: 'json',
      sqliteAvailable,
      diskBytes,
      activeProjects: entries.length,
      removedProjects: 0,
      drafts,
      pendingManifestSaves: (catalog.pendingManifestSaves || []).length,
      revisions: entries.length,
      fileRows: entries.reduce((sum, p) => sum + (Array.isArray(p?.files) ? p.files.length : 0), 0),
    };
  }

  async listRevisions(id, limit = 20) {
    if (typeof id !== 'string' || !id) throw new Error('Invalid project identity');
    const database = await activeDatabase(this.directory);
    if (database) {
      return { backend: 'sqlite', ...(await runCatalogDatabase(database, { action: 'revisions', id, limit })) };
    }
    const catalog = await readJsonCatalog(this.directory);
    const project = catalog.projects?.[id];
    if (!project) {
      return {
        backend: 'json',
        id,
        exists: false,
        removed: false,
        currentVersion: null,
        currentRevision: null,
        revisions: [],
      };
    }
    const rev = revision(project);
    const draft = Boolean(
      project.hasUnsavedChanges || !(project.projectFilePath || project.xmlFilePath || project.filePath)
    );
    return {
      backend: 'json',
      id,
      exists: true,
      removed: false,
      currentVersion: 1,
      currentRevision: rev,
      revisions: [
        {
          version: 1,
          revision: rev,
          isCurrent: true,
          draft,
          name: typeof project.name === 'string' ? project.name : null,
          fileCount: Array.isArray(project.files) ? project.files.length : 0,
          lastModified: project.metadata?.lastModified ?? project.lastModified ?? null,
          checksum: rev,
        },
      ],
    };
  }

  async restoreRevision(id, targetVersion, expected) {
    return withCatalogLock(this.directory, async () => {
      const database = await activeDatabase(this.directory);
      if (!database) throw new Error('Revision history restore requires the SQLite storage backend');
      return runCatalogDatabase(database, { action: 'restoreRevision', id, targetVersion, expected });
    });
  }

  async compact({ keepRevisions = 20, vacuum = false } = {}) {
    return withCatalogLock(this.directory, async () => {
      const database = await activeDatabase(this.directory);
      if (!database) throw new Error('Storage compaction requires the SQLite storage backend');
      const beforeBytes = await sumBytes(sqliteFiles(database));
      const result = await runCatalogDatabase(database, { action: 'compact', keepRevisions, vacuum });
      const afterBytes = await sumBytes(sqliteFiles(database));
      return { backend: 'sqlite', beforeBytes, afterBytes, ...result };
    });
  }
}

// Keep the original entry points for menu and existing integrations.
const readCatalog = directory => new ProjectRepository(directory).read();
const recoverCatalog = async (directory, write, readManifest) =>
  (await new ProjectRepository(directory).load(write, readManifest)).catalog;
const patchCatalog = (directory, ...args) => new ProjectRepository(directory).patch(...args);
module.exports = {
  ProjectRepository,
  readCatalog,
  readJsonCatalog,
  recoverCatalog,
  patchCatalog,
  revisions,
  withCatalogLock,
};

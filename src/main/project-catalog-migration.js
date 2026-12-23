'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { createHash, randomUUID } = require('node:crypto');
const { readJsonCatalog: readCatalog, revisions, withCatalogLock } = require('./project-catalog');
const { runCatalogDatabase, SCHEMA_VERSION } = require('./project-catalog-sqlite');

const options = { flag: 'wx', mode: 0o600 };

async function snapshot(directory) {
  const files = {};
  for (const name of ['projects.json', 'recent-projects.json']) {
    const file = path.join(directory, name);
    try {
      if (!(await fs.lstat(file)).isFile()) throw new Error('Expected a regular catalog file');
      files[name] = await fs.readFile(file);
    } catch (error) {
      if (name !== 'recent-projects.json' || error.code !== 'ENOENT') throw error;
    }
  }
  return files;
}

async function exportCatalog(database, destination) {
  const { catalog, drafts } = await runCatalogDatabase(database, { action: 'export' });
  await fs.mkdir(destination, { mode: 0o700 });
  await fs.writeFile(path.join(destination, 'projects.json'), JSON.stringify(catalog, null, 2), options);
  const reopened = await readCatalog(destination);
  if (!isDeepStrictEqual(catalog, reopened)) throw new Error('Legacy catalog verification failed');
  return { catalog: reopened, drafts };
}

// Work only on an offline copy. A failed rehearsal leaves the evidence in its own
// directory and never publishes a verified report or changes the source.
async function migrateCatalog(source, destination) {
  const files = await snapshot(source);
  await fs.mkdir(destination, { mode: 0o700 });
  const backup = path.join(destination, 'original');
  await fs.mkdir(backup, { mode: 0o700 });
  const hashes = {};
  for (const [name, bytes] of Object.entries(files)) {
    await fs.writeFile(path.join(backup, name), bytes, options);
    hashes[name] = createHash('sha256').update(bytes).digest('hex');
  }
  const original = await readCatalog(backup);
  await runCatalogDatabase(destination, { action: 'import', catalog: original });
  const { catalog, drafts } = await exportCatalog(destination, path.join(destination, 'rollback'));
  if (
    catalog.catalogGeneration === original.catalogGeneration ||
    !isDeepStrictEqual({ ...original, catalogGeneration: catalog.catalogGeneration }, catalog) ||
    !isDeepStrictEqual(revisions(original.projects), revisions(catalog.projects))
  ) {
    throw new Error('Catalog migration round trip failed');
  }
  if (!isDeepStrictEqual(files, await snapshot(source))) throw new Error('Source changed during migration');
  const report = {
    schemaVersion: SCHEMA_VERSION,
    sourceSha256: hashes,
    projects: Object.keys(catalog.projects).length,
    members: Object.values(catalog.projects).reduce((total, p) => total + (p.files?.length ?? 0), 0),
    drafts: drafts.length,
    recent: catalog.recentProjects.length,
  };
  await fs.writeFile(path.join(destination, 'verified.json'), JSON.stringify(report, null, 2), options);
  return report;
}

const { storageDirectory } = require('./workspace-storage');
const { activeDatabase, beginSwitch, finishSwitch, hash } = require('./project-storage-route');

async function switchCatalog(directory, action) {
  return withCatalogLock(directory, async file => {
    if (action === 'resume') return finishSwitch(directory);
    const current = await activeDatabase(directory);
    if (action === 'enable' && !current) {
      // An explicitly enabled fresh profile has no projects.json yet.
      try {
        await fs.writeFile(file, JSON.stringify({ projects: {}, recentProjects: [] }), options);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      const root = await storageDirectory(directory);
      const id = randomUUID();
      const database = path.join(root, id);
      const report = await migrateCatalog(directory, database);
      const pointer = JSON.stringify({ storage: 'CodeXomics SQLite', version: 1, id });
      return beginSwitch(
        directory,
        database,
        action,
        report.sourceSha256['projects.json'],
        pointer,
        report.sourceSha256['recent-projects.json'] ?? null
      );
    }
    if (action === 'disable' && current) {
      const before = hash(await fs.readFile(file));
      const output = path.join(current, 'downgrade-' + randomUUID());
      await exportCatalog(current, output);
      const next = await fs.readFile(path.join(output, 'projects.json'));
      return beginSwitch(directory, current, action, before, next);
    }
    throw new Error('Invalid switch for the current storage backend');
  });
}

async function ensureDefaultSqliteStorage(directory) {
  if (!require('node:module').isBuiltin('node:sqlite')) return { backend: 'json', skipped: true };
  const routeExists = await fs
    .lstat(path.join(directory, 'workspace-storage', 'catalog-route.json'))
    .then(() => true)
    .catch(() => false);
  const jsonExists = await fs
    .lstat(path.join(directory, 'projects.json'))
    .then(() => true)
    .catch(() => false);
  if (routeExists || jsonExists) return { backend: routeExists ? 'sqlite' : 'json', skipped: true };
  return switchCatalog(directory, 'enable');
}

module.exports = { migrateCatalog, exportCatalog, switchCatalog, ensureDefaultSqliteStorage };

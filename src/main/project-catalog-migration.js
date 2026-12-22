'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { createHash } = require('node:crypto');
const { readCatalog, revisions } = require('./project-catalog');
const { runCatalogDatabase } = require('./project-catalog-sqlite');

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
    schemaVersion: 1,
    sourceSha256: hashes,
    projects: Object.keys(catalog.projects).length,
    members: Object.values(catalog.projects).reduce((total, p) => total + (p.files?.length ?? 0), 0),
    drafts: drafts.length,
    recent: catalog.recentProjects.length,
  };
  await fs.writeFile(path.join(destination, 'verified.json'), JSON.stringify(report, null, 2), options);
  return report;
}

module.exports = { migrateCatalog, exportCatalog };

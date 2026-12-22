'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { storageDirectory } = require('./workspace-storage');

const filename = 'projects.previous.json';
const digest = content => createHash('sha256').update(content).digest('hex');

// Called under the catalog lock once per edit, before either draft or manifest publication.
async function backupCatalog(directory, snapshot) {
  const folder = await storageDirectory(directory);
  const temp = path.join(folder, randomUUID() + '.tmp');
  const handle = await fs.open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(`{"version":1,"sha256":"${digest(snapshot)}","catalog":${snapshot}}`);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temp, path.join(folder, filename));
  } catch (error) {
    await fs.unlink(temp).catch(() => {});
    throw error;
  }
}

// Recovery is deliberately offline and never overwrites a live catalog.
async function exportPreviousCatalog(directory, destination) {
  const file = path.join(await storageDirectory(directory, false), filename);
  if (!(await fs.lstat(file)).isFile()) throw new Error('Invalid backup path');
  const { version, sha256, catalog } = JSON.parse(await fs.readFile(file, 'utf8'));
  if (version !== 1 || !catalog?.projects || digest(JSON.stringify(catalog)) !== sha256) {
    throw new Error('Invalid project catalog backup');
  }
  // Obsolete recent-project overlays must not override the recovered list.
  catalog.catalogGeneration = randomUUID();
  await fs.writeFile(destination, JSON.stringify(catalog, null, 2), { flag: 'wx', mode: 0o600 });
}

module.exports = { backupCatalog, exportPreviousCatalog };

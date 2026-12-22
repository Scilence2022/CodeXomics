'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const STORAGE_FOLDER = 'workspace-storage';

async function storageDirectory(directory, create = true) {
  const folder = path.join(directory, STORAGE_FOLDER);
  if (create) await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(folder);
  if (!stat.isDirectory() || (process.platform !== 'win32' && stat.mode & 0o077)) {
    throw new Error('Expected a private workspace storage directory');
  }
  return folder;
}

module.exports = { STORAGE_FOLDER, storageDirectory };

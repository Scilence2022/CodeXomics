'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { STORAGE_FOLDER } = require('./workspace-storage');

// Main-process-owned preferences. Never grant a renderer access to the whole
// selected directory: this preference authorizes only creating a new child.
function validatePrivateFolder(folder) {
  const stat = fs.lstatSync(folder);
  if (!stat.isDirectory() || (process.platform !== 'win32' && stat.mode & 0o077)) {
    throw new Error('Expected a private workspace storage directory');
  }
}

function readProjectDefaults(userData) {
  const file = path.join(userData, STORAGE_FOLDER, 'project-defaults.json');
  try {
    validatePrivateFolder(path.dirname(file));
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 16384) throw new Error('Invalid project preferences file');
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      directory: typeof value.directory === 'string' && path.isAbsolute(value.directory) ? value.directory : null,
      identity: typeof value.identity === 'string' ? value.identity : null,
      importMode: value.importMode === 'reference' ? 'reference' : 'copy',
    };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { directory: null, identity: null, importMode: 'copy' };
  }
}

function writeProjectDefaults(userData, patch) {
  const previous = readProjectDefaults(userData);
  const next = { ...previous, ...patch };
  const folder = path.join(userData, STORAGE_FOLDER);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  validatePrivateFolder(folder);
  const file = path.join(folder, 'project-defaults.json');
  const temporary = path.join(folder, `project-defaults-${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, JSON.stringify(next), { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  return next;
}

function directoryIdentity(directory) {
  const canonical = fs.realpathSync(directory);
  const stat = fs.statSync(canonical, { bigint: true });
  if (!stat.isDirectory()) throw new Error('Select an existing directory');
  return { directory: canonical, identity: `${stat.dev}:${stat.ino}` };
}

function isSelectedProjectDirectory(userData, location) {
  try {
    const selected = readProjectDefaults(userData);
    if (!selected.directory || path.resolve(location) !== selected.directory) return false;
    const current = directoryIdentity(location);
    return current.directory === selected.directory && current.identity === selected.identity;
  } catch {
    return false;
  }
}

module.exports = { readProjectDefaults, writeProjectDefaults, directoryIdentity, isSelectedProjectDirectory };

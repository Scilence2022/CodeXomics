'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { storageDirectory } = require('./workspace-storage');

const APPLICATION_ID = 0x43584f49; // CXOI
// Bump both the file suffix and user_version for incompatible summary or schema changes.
// Older clients can still use their own file. All versions rebuild from the archives.
const VERSION = 1;

function transaction(db, write, operation) {
  db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    const result = operation();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

async function openIndex(directory) {
  const file = path.join(await storageDirectory(directory), 'index-v' + VERSION + '.sqlite');
  try {
    await (await fs.open(file, 'wx', 0o600)).close();
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    const stat = await fs.lstat(file + suffix).catch(error => {
      if (!suffix || error.code !== 'ENOENT') throw error;
    });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('Unsafe workspace index path');
  }
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout=2500; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON');
    transaction(db, true, () => {
      const { application_id: owner } = db.prepare('PRAGMA application_id').get();
      const { user_version: version } = db.prepare('PRAGMA user_version').get();
      if (owner === APPLICATION_ID && version === VERSION) return;
      if (owner || version || db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
        throw new Error('Unrecognized workspace index');
      }
      db.exec(`CREATE TABLE sources (kind TEXT PRIMARY KEY, fingerprint TEXT);
        CREATE TABLE projects (position INTEGER PRIMARY KEY, summary TEXT NOT NULL);
        CREATE TABLE runs (position INTEGER PRIMARY KEY, conversation TEXT, summary TEXT NOT NULL);
        CREATE INDEX by_chat ON runs(conversation, position);
        CREATE TABLE membership (project TEXT, position INTEGER, PRIMARY KEY(project,position));
        PRAGMA application_id=${APPLICATION_ID};
        PRAGMA user_version=${VERSION};`);
    });
    if (db.prepare('PRAGMA quick_check(1)').get().quick_check !== 'ok') throw new Error('Invalid workspace index');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

module.exports = { openIndex, transaction };

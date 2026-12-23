'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { storageDirectory, STORAGE_FOLDER } = require('./workspace-storage');

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const routeFile = directory => path.join(directory, STORAGE_FOLDER, 'catalog-route.json');

async function replaceFile(file, bytes) {
  const temp = path.join(path.dirname(file), randomUUID() + '.tmp');
  const handle = await fs.open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temp, file);
  } catch (error) {
    await fs.unlink(temp).catch(() => {});
    throw error;
  }
}

async function routeState(directory) {
  const file = routeFile(directory);
  let stat;
  try {
    stat = await fs.lstat(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!stat.isFile()) throw new Error('Invalid project storage marker');
  const root = await storageDirectory(directory, false);
  const state = JSON.parse(await fs.readFile(file, 'utf8'));
  if (state?.version !== 1 || !/^[0-9a-f-]{36}$/.test(state.id)) throw new Error('Unknown project storage version');
  const database = path.join(root, state.id);
  if (!(await fs.lstat(database)).isDirectory()) throw new Error('Invalid catalog directory');
  return { state, database };
}

async function verifyOverlay(directory, expected) {
  let actual = null;
  try {
    actual = hash(await fs.readFile(path.join(directory, 'recent-projects.json')));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (actual !== expected) throw new Error('Legacy recent projects changed during SQLite use. Preserve both copies.');
}

async function activeDatabase(directory) {
  const route = await routeState(directory);
  if (!route) return null;
  const { state, database } = route;
  if (state.phase !== 'sqlite') throw new Error('Interrupted catalog switch. Resume it before opening projects.');
  await verifyOverlay(directory, state.overlay);
  const current = await fs.readFile(path.join(directory, 'projects.json'));
  if (hash(current) !== state.after) {
    throw new Error('Legacy project catalog changed while SQLite was active. Preserve both copies.');
  }
  return database;
}

// The private journal blocks normal writes until the public pointer and route
// agree. Resume accepts only the exact old or new bytes, never an unrelated edit.
async function finishSwitch(directory) {
  const route = await routeState(directory);
  if (!route || !['enable', 'disable'].includes(route.state.phase)) throw new Error('No pending catalog switch');
  const { state, database } = route;
  const file = path.join(directory, 'projects.json');
  await verifyOverlay(directory, state.overlay);
  const next = await fs.readFile(path.join(database, state.phase + '.json'));
  if (hash(next) !== state.after) throw new Error('Damaged catalog switch payload');
  const current = hash(await fs.readFile(file));
  if (current === state.before) await replaceFile(file, next);
  else if (current !== state.after) throw new Error('Catalog changed during switch');
  if (state.phase === 'enable') {
    await replaceFile(routeFile(directory), JSON.stringify({ ...state, phase: 'sqlite' }));
  } else await fs.unlink(routeFile(directory));
  return { backend: state.phase === 'enable' ? 'sqlite' : 'json', database };
}

async function beginSwitch(directory, database, phase, before, next, overlay) {
  if (phase === 'disable') {
    const route = await routeState(directory);
    overlay = route.state.overlay;
    if (route.database !== database || route.state.after !== before) {
      throw new Error('Catalog changed during downgrade');
    }
  }
  await verifyOverlay(directory, overlay);
  const state = { version: 1, id: path.basename(database), phase, before, after: hash(next), overlay };
  await replaceFile(path.join(database, phase + '.json'), next);
  await replaceFile(routeFile(directory), JSON.stringify(state));
  return finishSwitch(directory);
}

module.exports = { activeDatabase, beginSwitch, finishSwitch, hash };

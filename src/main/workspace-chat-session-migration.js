'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { isBuiltin } = require('node:module');
const { isDeepStrictEqual } = require('node:util');
const lockfile = require('proper-lockfile');
const { storageDirectory, STORAGE_FOLDER } = require('./workspace-storage');
const { runChatSessionDatabase, SCHEMA_VERSION } = require('./workspace-chat-session-sqlite');

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const routeFile = directory => path.join(directory, STORAGE_FOLDER, 'chat-sessions-route.json');
const archiveFile = directory => path.join(directory, 'workspace-chat-sessions.json');
const exclusiveOptions = { flag: 'wx', mode: 0o600 };

async function replaceFile(file, bytes) {
  const temp = path.join(path.dirname(file), `${randomUUID()}.tmp`);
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

async function withChatArchiveLock(directory, operation) {
  const file = archiveFile(directory);
  await fs.mkdir(directory, { recursive: true });
  try {
    await fs.writeFile(
      file,
      JSON.stringify({ version: 2, updatedAt: new Date().toISOString(), sessions: [] }),
      exclusiveOptions
    );
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const release = await lockfile.lock(file, {
    realpath: false,
    retries: { retries: 15, minTimeout: 20, maxTimeout: 1000 },
  });
  try {
    return await operation(file);
  } finally {
    await release();
  }
}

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

async function readRouteState(directory) {
  const file = routeFile(directory);
  let stat;
  try {
    stat = await fs.lstat(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!stat.isFile()) throw new Error('Invalid chat session storage marker');
  const root = await storageDirectory(directory, false);
  const state = JSON.parse(await fs.readFile(file, 'utf8'));
  if (state?.version !== 1 || !/^[0-9a-f-]{36}$/.test(state.id)) {
    throw new Error('Unknown chat session storage version');
  }
  const database = path.join(root, state.id);
  if (!(await fs.lstat(database)).isDirectory()) throw new Error('Invalid chat session database directory');
  return { state, database };
}

async function activeChatSessionDatabase(directory) {
  const route = await readRouteState(directory);
  if (!route) return null;
  const { state, database } = route;
  if (state.phase !== 'sqlite') {
    throw new Error('Interrupted chat session storage switch. Resume it before accessing sessions.');
  }
  const current = await fs.readFile(archiveFile(directory));
  if (hash(current) !== state.after) {
    throw new Error('Legacy chat sessions archive changed while SQLite was active. Preserve both copies.');
  }
  return database;
}

async function finishChatSwitch(directory) {
  const route = await readRouteState(directory);
  if (!route || !['enable', 'disable'].includes(route.state.phase)) {
    throw new Error('No pending chat session storage switch');
  }
  const { state, database } = route;
  const file = archiveFile(directory);
  const next = await fs.readFile(path.join(database, `${state.phase}.json`));
  if (hash(next) !== state.after) throw new Error('Damaged chat session switch payload');
  const current = hash(await fs.readFile(file));
  if (current === state.before) await replaceFile(file, next);
  else if (current !== state.after) throw new Error('Chat sessions archive changed during switch');
  if (state.phase === 'enable') {
    await replaceFile(routeFile(directory), JSON.stringify({ ...state, phase: 'sqlite' }));
  } else {
    await fs.unlink(routeFile(directory));
  }
  return { backend: state.phase === 'enable' ? 'sqlite' : 'json', database };
}

async function beginChatSwitch(directory, database, phase, before, next) {
  const state = {
    version: 1,
    schemaVersion: SCHEMA_VERSION,
    id: path.basename(database),
    phase,
    before,
    after: hash(next),
  };
  await replaceFile(path.join(database, `${phase}.json`), next);
  await replaceFile(routeFile(directory), JSON.stringify(state));
  return finishChatSwitch(directory);
}

async function readJsonSessions(file) {
  try {
    const raw = await fs.readFile(file, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.sessions)) throw new Error('Invalid session archive');
    return {
      raw,
      sessions: parsed.sessions
        .filter(s => s && typeof s.id === 'string')
        .map(s => ({ ...s, revision: s.revision || 1 })),
    };
  } catch (error) {
    if (error.code === 'ENOENT') {
      const empty = JSON.stringify({ version: 2, updatedAt: new Date().toISOString(), sessions: [] });
      return { raw: empty, sessions: [], missing: true };
    }
    throw error;
  }
}

async function switchChatSessionStorage(directory, action) {
  if (action === 'health') {
    const sqliteAvailable = isBuiltin('node:sqlite');
    let database;
    try {
      database = await activeChatSessionDatabase(directory);
    } catch (error) {
      return { ok: false, backend: 'error', sqliteAvailable, error: error.message };
    }
    if (database) {
      const metrics = await runChatSessionDatabase(database, { action: 'health' });
      const base = path.join(database, 'chat-sessions.sqlite');
      const diskBytes = await sumBytes(['', '-wal', '-shm', '-journal'].map(s => base + s));
      return { backend: 'sqlite', sqliteAvailable, databaseId: path.basename(database), diskBytes, ...metrics };
    }
    const file = archiveFile(directory);
    const { sessions } = await readJsonSessions(file);
    return {
      ok: true,
      backend: 'json',
      sqliteAvailable,
      diskBytes: await sumBytes([file]),
      sessionCount: sessions.length,
    };
  }

  return withChatArchiveLock(directory, async file => {
    if (action === 'resume') return finishChatSwitch(directory);
    const current = await activeChatSessionDatabase(directory);
    if (action === 'enable' && !current) {
      const { sessions } = await readJsonSessions(file);
      const root = await storageDirectory(directory);
      const id = randomUUID();
      const database = path.join(root, id);
      await fs.mkdir(database, { mode: 0o700 });
      const originalDir = path.join(database, 'original');
      await fs.mkdir(originalDir, { mode: 0o700 });
      const sourceBytes = await fs.readFile(file);
      await fs.writeFile(path.join(originalDir, 'workspace-chat-sessions.json'), sourceBytes, exclusiveOptions);

      await runChatSessionDatabase(database, { action: 'import', sessions });
      const exported = await runChatSessionDatabase(database, { action: 'export' });
      const expectedOrder = [...sessions].sort(
        (a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime()
      );
      if (!isDeepStrictEqual(exported.sessions, expectedOrder)) {
        throw new Error('Chat session migration round trip failed');
      }

      const pointer = JSON.stringify({ storage: 'CodeXomics Chat SQLite', version: 1, id });
      const switched = await beginChatSwitch(directory, database, 'enable', hash(sourceBytes), pointer);
      return { ...switched, imported: exported.sessions.length };
    }

    if (action === 'disable' && current) {
      const before = hash(await fs.readFile(file));
      const { sessions } = await runChatSessionDatabase(current, { action: 'export' });
      const snapshot = JSON.stringify({ version: 2, updatedAt: new Date().toISOString(), sessions }, null, 2);
      const backup = path.join(current, `downgrade-${randomUUID()}.json`);
      await fs.writeFile(backup, snapshot, exclusiveOptions);
      const switched = await beginChatSwitch(directory, current, 'disable', before, snapshot);
      return { ...switched, exported: sessions.length };
    }

    throw new Error('Invalid switch for the current chat session storage backend');
  });
}

async function ensureDefaultChatSqliteStorage(directory) {
  if (!isBuiltin('node:sqlite')) return { backend: 'json', skipped: true };
  const routeExists = await fs
    .lstat(routeFile(directory))
    .then(() => true)
    .catch(() => false);
  const jsonExists = await fs
    .lstat(archiveFile(directory))
    .then(() => true)
    .catch(() => false);
  if (routeExists || jsonExists) return { backend: routeExists ? 'sqlite' : 'json', skipped: true };
  return switchChatSessionStorage(directory, 'enable');
}

module.exports = { activeChatSessionDatabase, switchChatSessionStorage, ensureDefaultChatSqliteStorage };

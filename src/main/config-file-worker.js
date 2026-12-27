'use strict';
// Only main-process code supplies these paths. Encryption and credential
// reconciliation stay on the Electron main thread.
const { parentPort } = require('node:worker_threads');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

async function read(file) {
  let raw;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new Error('Invalid configuration JSON');
  }
}

async function write(file, data) {
  const bytes = JSON.stringify(data || {}, null, 2);
  if (Buffer.byteLength(bytes) > 100 * 1024 * 1024) throw new Error('Configuration section exceeds 100 MiB');
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(temp, bytes, { mode: 0o600, flag: 'wx' });
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

parentPort.on('message', async ({ id, action, filePath, data }) => {
  try {
    const value = action === 'write' ? await write(filePath, data) : await read(filePath);
    parentPort.postMessage({ id, value });
  } catch (error) {
    parentPort.postMessage({ id, error: error.message });
  }
});

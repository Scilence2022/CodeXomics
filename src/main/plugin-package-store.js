const fs = require('fs').promises;
const { constants } = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  readPackage,
  digestFiles,
  createPathRegistry,
  RECEIPT_FILE,
  MAX_PACKAGE_BYTES,
  MAX_PACKAGE_FILES,
} = require('./plugin-package-inspector');

const locks = new Set();
const lockKey = target => path.resolve(target).normalize('NFC').toLowerCase();
const isBusy = target => locks.has(lockKey(target));
const isDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
async function statIfExists(filename) {
  try {
    return await fs.lstat(filename);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function readBounded(filename, remaining) {
  const handle = await fs.open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > remaining) throw new Error('Plugin file exceeds inspection limits');
    const data = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
      if (!bytesRead) throw new Error('Plugin file changed during inspection');
      offset += bytesRead;
    }
    if ((await handle.stat()).size !== stat.size) throw new Error('Plugin file changed during inspection');
    return data;
  } finally {
    await handle.close();
  }
}

async function readDirectory(root, { allowReceipt = false } = {}) {
  const stat = await fs.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Invalid plugin directory');
  const files = new Map();
  const register = createPathRegistry(allowReceipt);
  let count = 0;
  let total = 0;
  const visit = async (folder, prefix, depth) => {
    if (depth > 100) throw new Error('Plugin directory exceeds nesting limit');
    const directory = await fs.opendir(folder);
    for await (const entry of directory) {
      if (++count > MAX_PACKAGE_FILES + (allowReceipt ? 1 : 0)) {
        throw new Error('Plugin directory has too many entries');
      }
      const name = prefix + entry.name;
      register(name, entry.isDirectory());
      const filename = path.join(folder, entry.name);
      const info = await fs.lstat(filename);
      if (info.isSymbolicLink()) throw new Error('Plugin directory symlinks are not supported');
      if (info.isDirectory()) await visit(filename, name + '/', depth + 1);
      else if (info.isFile()) {
        const data = await readBounded(filename, MAX_PACKAGE_BYTES - total);
        total += data.length;
        files.set(name, data);
      } else throw new Error('Plugin directory special files are not supported');
    }
  };
  await visit(root, '', 0);
  return files;
}

async function inspectInstalled(installPath, pluginId) {
  const files = await readDirectory(installPath, { allowReceipt: true });
  const raw = files.get(RECEIPT_FILE);
  files.delete(RECEIPT_FILE);
  const manifest = JSON.parse(files.get('plugin.json')?.toString('utf8') || 'null');
  if (!manifest || manifest.id !== pluginId || typeof manifest.version !== 'string' || !manifest.version) {
    throw new Error('Installed package identity mismatch');
  }
  const installedSha256 = digestFiles(manifest, files);
  let packageSha256 = null;
  if (raw) {
    const receipt = JSON.parse(raw.toString('utf8'));
    if (
      receipt.pluginId !== pluginId ||
      receipt.version !== manifest.version ||
      !isDigest(receipt.packageSha256) ||
      installedSha256 !== receipt.installedSha256
    ) {
      throw new Error('Installed plugin package integrity mismatch');
    }
    packageSha256 = receipt.packageSha256;
  }
  return { manifest, files, installedSha256, packageSha256, attested: !!raw, raw };
}

async function writeFiles(directory, files) {
  await fs.mkdir(directory, { recursive: true });
  for (const [name, content] of files) {
    const destination = path.join(directory, name);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, content, { flag: 'wx' });
  }
}

const transactionPath = target => path.join(path.dirname(target), '.package-txn-' + path.basename(target));
async function recoverTransaction(target, pluginId) {
  const txn = transactionPath(target);
  const stat = await statIfExists(txn);
  if (!stat) return;
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe interrupted plugin transaction');
  const previous = path.join(txn, 'previous');
  if (await statIfExists(previous)) {
    await inspectInstalled(previous, pluginId);
    if (await statIfExists(target)) await inspectInstalled(target, pluginId);
    else await fs.rename(previous, target);
  } else if (await statIfExists(target)) {
    await inspectInstalled(target, pluginId);
  }
  // A stage without a prior target was never published. Do not publish on restart.
  await fs.rm(txn, { recursive: true, force: true });
}

const reads = new Map();

async function withTarget(target, pluginId, operation) {
  if (path.basename(target) !== pluginId || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(pluginId)) {
    throw new Error('Plugin package identity mismatch');
  }
  const key = lockKey(target);
  // A window refreshing its snapshot may still be verifying the last publication.
  // Wait for that read only. Concurrent writers still fail closed.
  if (reads.has(target)) await reads.get(target).catch(() => {});
  if (locks.has(key)) throw new Error('Plugin package operation already in progress');
  locks.add(key);
  try {
    await recoverTransaction(target, pluginId);
    return await operation();
  } finally {
    locks.delete(key);
  }
}

async function assertExpectedTarget(target, pluginId, expectedInstalledSha256) {
  if (expectedInstalledSha256 !== undefined && expectedInstalledSha256 !== null && !isDigest(expectedInstalledSha256)) {
    throw new Error('Invalid expected installed package digest');
  }
  const existing = (await statIfExists(target)) ? await inspectInstalled(target, pluginId) : null;
  if (expectedInstalledSha256 !== undefined && (existing?.installedSha256 ?? null) !== expectedInstalledSha256) {
    throw new Error('Installed plugin package changed since inspection');
  }
  return existing;
}

async function replaceDirectory(target, pluginId, files, expected, expectedInstalledSha256) {
  await assertExpectedTarget(target, pluginId, expectedInstalledSha256);
  const txn = transactionPath(target);
  await fs.mkdir(txn);
  const staged = path.join(txn, 'stage');
  const previous = path.join(txn, 'previous');
  const warnings = [];
  let moved = false;
  let published = false;
  try {
    await writeFiles(staged, files);
    const check = await inspectInstalled(staged, pluginId);
    if (check.installedSha256 !== expected) throw new Error('Staged plugin integrity mismatch');
    // Compare again immediately before publication while the operation lock
    // remains held. Local edits outside main are not silently overwritten.
    if (await assertExpectedTarget(target, pluginId, expectedInstalledSha256)) {
      await fs.rename(target, previous);
      moved = true;
    }
    await fs.rename(staged, target);
    published = true;
  } catch (error) {
    if (moved && !published) {
      try {
        await fs.rename(previous, target);
      } catch {
        throw new Error('Plugin transaction interrupted; previous package retained for recovery');
      }
    }
    try {
      await fs.rm(txn, { recursive: true, force: true });
    } catch {
      throw new Error('Plugin transaction failed; staged files retained for recovery');
    }
    throw error;
  }
  try {
    await fs.rm(txn, { recursive: true, force: true });
  } catch {
    warnings.push('Package committed; transaction cleanup pending');
  }
  return warnings;
}

async function installPackage(options) {
  const { files, evidence } = readPackage({ ...options, version: options.manifest?.version });
  if (options.packageSha256 && evidence.sha256 !== options.packageSha256) {
    throw new Error('Plugin package changed after validation');
  }
  const target = options.installPath;
  const pluginId = options.pluginId;
  return withTarget(target, pluginId, async () => {
    await fs.mkdir(path.dirname(target), { recursive: true });
    files.set('plugin.json', Buffer.from(JSON.stringify(evidence.manifest, null, 2)));
    if (evidence.manifest.execution !== 'data' && !files.has('index.js')) {
      files.set('index.js', Buffer.from(`module.exports = ${JSON.stringify(evidence.manifest)};\n`));
    }
    const installedSha256 = digestFiles(evidence.manifest, files);
    files.set(
      RECEIPT_FILE,
      Buffer.from(
        JSON.stringify({
          pluginId,
          version: evidence.manifest.version,
          packageSha256: evidence.sha256,
          installedSha256,
        })
      )
    );
    const warnings = await replaceDirectory(target, pluginId, files, installedSha256, options.expectedInstalledSha256);
    return {
      success: true,
      installPath: target,
      files: [...files.keys()].filter(name => name !== RECEIPT_FILE),
      packageSha256: evidence.sha256,
      installedSha256,
      attested: true,
      warnings,
    };
  });
}

async function loadPackage(target, pluginId) {
  if (path.basename(target) !== pluginId) throw new Error('Plugin package identity mismatch');
  if (reads.has(target)) return reads.get(target);
  const read = withTarget(target, pluginId, async () => {
    const { raw, files, ...receipt } = await inspectInstalled(target, pluginId);
    return {
      success: true,
      ...receipt,
      pluginId,
      installPath: target,
      files: [...files.keys()],
      indexContent: files.get('index.js')?.toString('utf8') ?? null,
    };
  }).finally(() => reads.delete(target));
  reads.set(target, read);
  return read;
}

async function backupPackage(installPath, backupRoot, pluginId, version) {
  return withTarget(installPath, pluginId, async () => {
    const current = await inspectInstalled(installPath, pluginId);
    if (current.manifest.version !== version) throw new Error('Installed package identity mismatch');
    const snapshotId = crypto.randomUUID();
    const destination = path.join(backupRoot, snapshotId);
    await fs.mkdir(backupRoot, { recursive: true });
    const root = await fs.lstat(backupRoot);
    if (!root.isDirectory() || root.isSymbolicLink()) throw new Error('Unsafe plugin rollback directory');
    await fs.mkdir(destination);
    try {
      if (current.raw) current.files.set(RECEIPT_FILE, current.raw);
      await writeFiles(path.join(destination, 'package'), current.files);
      const identity = {
        pluginId,
        version,
        installedSha256: current.installedSha256,
        packageSha256: current.packageSha256,
      };
      const verification = await inspectInstalled(path.join(destination, 'package'), pluginId);
      if (verification.installedSha256 !== identity.installedSha256) {
        throw new Error('Plugin backup integrity mismatch');
      }
      await fs.writeFile(path.join(destination, 'identity.json'), JSON.stringify(identity), { flag: 'wx' });
      return { success: true, snapshotId, ...identity };
    } catch (error) {
      await fs.rm(destination, { recursive: true, force: true });
      throw error;
    }
  });
}

async function restorePackage(installPath, backupRoot, pluginId, snapshotId, expected = {}) {
  if (typeof snapshotId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(snapshotId)) {
    throw new Error('Invalid rollback snapshot');
  }
  return withTarget(installPath, pluginId, async () => {
    const source = path.join(backupRoot, snapshotId);
    for (const folder of [backupRoot, source]) {
      const stat = await fs.lstat(folder);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe plugin rollback directory');
    }
    const identity = JSON.parse((await readBounded(path.join(source, 'identity.json'), 8192)).toString('utf8'));
    if (identity.pluginId !== pluginId) throw new Error('Rollback plugin identity mismatch');
    const restored = await inspectInstalled(path.join(source, 'package'), pluginId);
    if (
      restored.manifest.version !== identity.version ||
      !isDigest(identity.installedSha256) ||
      restored.installedSha256 !== identity.installedSha256 ||
      restored.packageSha256 !== identity.packageSha256
    ) {
      throw new Error(
        'Rollback package integrity mismatch; historical snapshots without digest cannot be restored automatically'
      );
    }
    if (
      (expected.expectedVersion !== undefined && expected.expectedVersion !== restored.manifest.version) ||
      (expected.expectedPackageSha256 !== undefined && expected.expectedPackageSha256 !== restored.packageSha256) ||
      (expected.expectedInstalledSha256 !== undefined && expected.expectedInstalledSha256 !== restored.installedSha256)
    ) {
      throw new Error('Rollback package does not match the expected snapshot identity');
    }
    if (restored.raw) restored.files.set(RECEIPT_FILE, restored.raw);
    const warnings = await replaceDirectory(
      installPath,
      pluginId,
      restored.files,
      restored.installedSha256,
      expected.expectedCurrentInstalledSha256
    );
    return {
      success: true,
      manifest: restored.manifest,
      installedSha256: restored.installedSha256,
      packageSha256: restored.packageSha256,
      attested: restored.attested,
      warnings,
    };
  });
}

async function deletePackage(target, pluginId, expectedInstalledSha256) {
  return withTarget(target, pluginId, async () => {
    if (!(await statIfExists(target))) return { success: true, message: 'Plugin directory already deleted' };
    const current = await inspectInstalled(target, pluginId);
    if (
      expectedInstalledSha256 !== undefined &&
      (!isDigest(expectedInstalledSha256) || current.installedSha256 !== expectedInstalledSha256)
    ) {
      throw new Error('Installed package changed before uninstall');
    }
    // Rename is the uninstall commit. A cleanup failure is not a rollback
    // or a false failure; the removed package stays outside discovery.
    const txn = transactionPath(target);
    await fs.mkdir(txn);
    try {
      await fs.rename(target, path.join(txn, 'deleted'));
    } catch (error) {
      await fs.rm(txn, { recursive: true, force: true });
      throw error;
    }
    const warnings = [];
    try {
      await fs.rm(txn, { recursive: true, force: true });
    } catch {
      warnings.push('Package removed; transaction cleanup pending');
    }
    return { success: true, pluginId, deletedPath: target, warnings };
  });
}
module.exports = {
  installPackage,
  backupPackage,
  restorePackage,
  loadPackage,
  deletePackage,
  readDirectory,
  readBounded,
  recoverTransaction,
  withTarget,
  isBusy,
  RECEIPT_FILE,
};

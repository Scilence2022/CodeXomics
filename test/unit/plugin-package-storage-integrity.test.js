// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const store = require('../../src/main/plugin-package-store');
const { inspectPluginPackage } = require('../../src/main/plugin-package-inspector');
const { registerPluginsIpcHandlers } = require('../../src/main/ipc-plugins');
const AdmZip = require('adm-zip');
let root;
let target;
let handlers;
let dialog;

function pkg(version = '1.0.0', data = { 'data.txt': 'inert example' }) {
  return { pluginId: 'sample', installPath: target, manifest: { id: 'sample', version }, data };
}
function inspected(options) {
  return { ...options, packageSha256: inspectPluginPackage({ ...options, version: options.manifest.version }).sha256 };
}
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-plugin-store-'));
  target = path.join(root, 'plugins', 'sample');
  handlers = {};
  dialog = { showOpenDialog: vi.fn() };
  registerPluginsIpcHandlers({
    ipcMain: { handle: (name, handler) => (handlers[name] = (...args) => handler({}, ...args)) },
    app: { getPath: name => (name === 'userData' ? root : path.join(root, 'temp')) },
    dialog,
    resolvePluginPaths: () => ({
      userPluginsPath: path.dirname(target),
      builtinPluginsPath: path.join(root, 'builtin'),
    }),
    isSubPathSafe: () => false,
  });
});
afterEach(async () => fs.rm(root, { recursive: true, force: true }));

describe('main-owned metadata package storage', () => {
  it('requires exact direct target identity and inspected digest, retains sibling', async () => {
    const options = inspected(pkg());
    expect(await handlers['write-plugin-files'](pkg())).toMatchObject({ success: false });
    const receipt = await handlers['write-plugin-files'](options);
    expect(receipt).toMatchObject({ success: true, packageSha256: options.packageSha256, attested: true });
    expect(receipt.installedSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(await handlers['load-plugin-from-disk'](options)).toMatchObject({
      success: true,
      installedSha256: receipt.installedSha256,
      packageSha256: receipt.packageSha256,
    });
    for (const installPath of [
      path.dirname(target),
      path.join(target, 'nested', 'sample'),
      path.join(root, 'plugins', 'sibling'),
    ]) {
      expect(await handlers['delete-plugin-files']({ pluginId: 'sample', installPath })).toMatchObject({
        success: false,
      });
      expect(await handlers['load-plugin-from-disk']({ pluginId: 'sample', installPath })).toMatchObject({
        success: false,
      });
      expect(await handlers['write-plugin-files']({ ...options, installPath })).toMatchObject({ success: false });
    }
    expect(
      await handlers['delete-plugin-files']({ pluginId: 'Sample', installPath: path.join(root, 'plugins', 'Sample') })
    ).toMatchObject({ success: false });
    expect(await fs.readFile(path.join(target, 'data.txt'), 'utf8')).toBe('inert example');
    expect(await handlers['write-plugin-file'](path.join(target, 'data.txt'), 'changed')).toMatchObject({
      success: false,
    });
    expect(await handlers['delete-plugin-files'](options)).toMatchObject({ success: true });
    await expect(fs.access(target)).rejects.toThrow();
  });

  it('rejects source or installed drift and detects a tampered rollback', async () => {
    const options = inspected(pkg());
    const original = await handlers['write-plugin-files'](options);
    const old = await handlers['backup-plugin-package']({ ...options, version: '1.0.0' });
    expect(old).toMatchObject({ success: true, installedSha256: original.installedSha256 });
    const modified = { ...options, data: { 'data.txt': 'changed before write' } };
    expect(await handlers['write-plugin-files'](modified)).toMatchObject({ success: false });
    await fs.writeFile(path.join(root, 'plugin-rollbacks', old.snapshotId, 'package', 'data.txt'), 'changed backup');
    expect(await handlers['restore-plugin-package']({ ...options, snapshotId: old.snapshotId })).toMatchObject({
      success: false,
    });
    await fs.writeFile(path.join(target, 'data.txt'), 'changed installed');
    expect(await handlers['load-plugin-from-disk'](options)).toMatchObject({ success: false });
    expect(await handlers['backup-plugin-package']({ ...options, version: '1.0.0' })).toMatchObject({ success: false });
    expect(await handlers['delete-plugin-files'](options)).toMatchObject({ success: false });
    expect(await fs.readFile(path.join(target, 'data.txt'), 'utf8')).toBe('changed installed');
  });

  it('recovers a previous package following interrupted rename, never publishes uncommitted stage', async () => {
    const options = inspected(pkg());
    const original = await store.installPackage(options);
    const txn = path.join(path.dirname(target), '.package-txn-sample');
    await fs.mkdir(txn);
    await fs.rename(target, path.join(txn, 'previous'));
    await fs.mkdir(path.join(txn, 'stage'));
    await fs.writeFile(path.join(txn, 'stage', 'data.txt'), 'unfinished');
    const result = await handlers['list-plugins'](path.dirname(target));
    expect(result.plugins.map(plugin => plugin.id)).toEqual(['sample']);
    expect((await store.loadPackage(target, 'sample')).installedSha256).toBe(original.installedSha256);
    await expect(fs.access(txn)).rejects.toThrow();
    await store.deletePackage(target, 'sample');
    await fs.mkdir(path.join(txn, 'stage'), { recursive: true });
    expect(await handlers['load-plugin-from-disk'](options)).toMatchObject({ success: false });
    await expect(fs.access(target)).rejects.toThrow();
  });

  it('preserves legacy metadata without claiming source provenance', async () => {
    await fs.mkdir(target, { recursive: true });
    await fs.writeFile(path.join(target, 'plugin.json'), JSON.stringify(pkg().manifest));
    expect(await store.loadPackage(target, 'sample')).toMatchObject({ attested: false, packageSha256: null });
    const snapshot = await store.backupPackage(target, path.join(root, 'backups'), 'sample', '1.0.0');
    expect(snapshot.installedSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it.each([
    { 'foo//bar': 'a' },
    { 'A/x': 'a', 'a/y': 'b' },
    { foo: 'a', 'foo/bar': 'b' },
    { 'com1.txt': 'a' },
    { '.codexomics-package.json': 'a' },
    { 'a./b': 'a' },
  ])('rejects invalid or colliding names %j', data => {
    expect(() => inspected(pkg('1.0.0', data))).toThrow();
  });

  it('reads a native-selected inert directory without extraction and supports cancellation', async () => {
    const source = path.join(root, 'local');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'plugin.json'), JSON.stringify(pkg().manifest));
    await fs.writeFile(path.join(source, 'data.txt'), 'inert local data');
    dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect(await handlers['read-local-plugin-package']()).toMatchObject({ success: false, canceled: true });
    dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [source] });
    const read = await handlers['read-local-plugin-package']();
    expect(read).toMatchObject({ success: true, manifest: pkg().manifest });
    const result = await handlers['write-plugin-files']({
      pluginId: 'sample',
      installPath: target,
      manifest: read.manifest,
      data: read.data,
      packageSha256: read.evidence.sha256,
    });
    expect(result).toMatchObject({ success: true, packageSha256: read.evidence.sha256 });
    expect(await fs.readFile(path.join(target, 'data.txt'), 'utf8')).toBe('inert local data');
  });

  it('rejects ZIP case collisions and bounds directory entry count', async () => {
    const zip = new AdmZip();
    zip.addFile('plugin.json', Buffer.from(JSON.stringify(pkg().manifest)));
    zip.addFile('A.txt', Buffer.from('one'));
    zip.addFile('a.txt', Buffer.from('two'));
    expect(() => inspected(pkg('1.0.0', zip.toBuffer()))).toThrow('Colliding');
    const source = path.join(root, 'many');
    await fs.mkdir(source);
    for (let i = 0; i < 501; i++) await fs.mkdir(path.join(source, String(i)));
    await expect(store.readDirectory(source)).rejects.toThrow('too many');
  });
});

describe('transaction failure receipts', () => {
  it('reports committed data despite cleanup failure and recovers on next load', async () => {
    const initial = inspected(pkg());
    await handlers['write-plugin-files'](initial);
    const next = inspected(pkg('2.0.0', { 'data.txt': 'next inert version' }));
    const promises = require('fs').promises;
    const originalRm = promises.rm;
    const transaction = path.join(path.dirname(target), '.package-txn-sample');
    const rm = vi.spyOn(promises, 'rm').mockImplementation(async (filename, options) => {
      if (filename === transaction) throw new Error('injected cleanup failure');
      return originalRm(filename, options);
    });
    try {
      const result = await handlers['write-plugin-files'](next);
      expect(result).toMatchObject({
        success: true,
        packageSha256: next.packageSha256,
        warnings: expect.arrayContaining([expect.stringContaining('cleanup')]),
      });
      expect(await fs.readFile(path.join(target, 'data.txt'), 'utf8')).toBe('next inert version');
      expect(await fs.readFile(path.join(transaction, 'previous', 'data.txt'), 'utf8')).toBe('inert example');
    } finally {
      rm.mockRestore();
    }
    expect(await store.loadPackage(target, 'sample')).toMatchObject({ packageSha256: next.packageSha256 });
    await expect(fs.access(transaction)).rejects.toThrow();
  });

  it('retains prior bytes when staged publication rename fails', async () => {
    const initial = inspected(pkg());
    const receipt = await handlers['write-plugin-files'](initial);
    const next = inspected(pkg('2.0.0', { 'data.txt': 'next inert version' }));
    const promises = require('fs').promises;
    const originalRename = promises.rename;
    const rename = vi.spyOn(promises, 'rename').mockImplementation(async (source, destination) => {
      if (source.endsWith(path.join('.package-txn-sample', 'stage'))) throw new Error('injected publish failure');
      return originalRename(source, destination);
    });
    try {
      expect(await handlers['write-plugin-files'](next)).toMatchObject({ success: false });
    } finally {
      rename.mockRestore();
    }
    expect(await store.loadPackage(target, 'sample')).toMatchObject({ installedSha256: receipt.installedSha256 });
    expect(await fs.readFile(path.join(target, 'data.txt'), 'utf8')).toBe('inert example');
  });
});

describe('compare-and-swap package publication', () => {
  it('requires absence or exact current digest before replacing installed bytes', async () => {
    const initial = inspected(pkg());
    const first = await handlers['write-plugin-files']({ ...initial, expectedInstalledSha256: null });
    expect(first.success).toBe(true);
    const next = inspected(pkg('2.0.0', { 'data.txt': 'different inert data' }));
    for (const expectedInstalledSha256 of [null, 'invalid', '0'.repeat(64)]) {
      expect(await handlers['write-plugin-files']({ ...next, expectedInstalledSha256 })).toMatchObject({
        success: false,
      });
      expect((await store.loadPackage(target, 'sample')).installedSha256).toBe(first.installedSha256);
    }
    expect(
      await handlers['write-plugin-files']({
        ...next,
        expectedInstalledSha256: first.installedSha256,
      })
    ).toMatchObject({ success: true });
    expect(
      await handlers['write-plugin-files']({
        ...initial,
        expectedInstalledSha256: first.installedSha256,
      })
    ).toMatchObject({ success: false });
  });

  it('checks snapshot identity and current target before restoring a valid but unexpected package', async () => {
    const initial = inspected(pkg());
    const first = await handlers['write-plugin-files']({ ...initial, expectedInstalledSha256: null });
    const backup = await handlers['backup-plugin-package']({ ...initial, version: '1.0.0' });
    const next = inspected(pkg('2.0.0', { 'data.txt': 'changed inert data' }));
    const second = await handlers['write-plugin-files']({ ...next, expectedInstalledSha256: first.installedSha256 });
    const options = {
      ...next,
      snapshotId: backup.snapshotId,
      expectedVersion: '1.0.0',
      expectedInstalledSha256: first.installedSha256,
      expectedPackageSha256: first.packageSha256,
      expectedCurrentInstalledSha256: second.installedSha256,
    };
    for (const wrong of [
      { expectedVersion: '2.0.0' },
      { expectedInstalledSha256: second.installedSha256 },
      { expectedPackageSha256: second.packageSha256 },
      { expectedCurrentInstalledSha256: first.installedSha256 },
    ]) {
      expect(await handlers['restore-plugin-package']({ ...options, ...wrong })).toMatchObject({ success: false });
      expect((await store.loadPackage(target, 'sample')).installedSha256).toBe(second.installedSha256);
    }
    expect(await handlers['restore-plugin-package'](options)).toMatchObject({
      success: true,
      installedSha256: first.installedSha256,
    });
  });

  it('does not substitute supplied metadata for a missing binary package manifest', () => {
    const zip = new AdmZip();
    zip.addFile('data.txt', Buffer.from('inert'));
    expect(() => inspected(pkg('1.0.0', zip.toBuffer()))).toThrow('package manifest');
  });
});

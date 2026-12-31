// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { registerFilesIpcHandlers } = require('../../src/main/ipc-files');
const { grantReadOnlyFileLoadPath, permissionBroker } = require('../../src/main/security-utils');

const tempDirs = [];

function makeTempDir(prefix = 'cx-overwrite-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function createHarness(rootDir, { isRegistered = true, dialogResponse = 1, fault } = {}) {
  const handlers = new Map();
  const dialog = {
    showMessageBox: vi.fn().mockResolvedValue({ response: dialogResponse }),
  };
  const ipcMain = { handle: (channel, fn) => handlers.set(channel, fn) };
  const app = {
    getPath: name => {
      if (name === 'documents' || name === 'downloads' || name === 'temp') return rootDir;
      if (name === 'userData') return path.join(rootDir, '.userdata');
      return rootDir;
    },
    getAppPath: () => process.cwd(),
  };
  const writeFileAtomically = async (destination, content, _commitNotAfter, { validateTarget } = {}) => {
    if (typeof validateTarget === 'function') validateTarget();
    if (fault === 'backup' && destination.endsWith('.bak')) throw new Error('Backup failed');
    if (typeof content === 'function') {
      const handle = await fs.promises.open(destination, 'w');
      try {
        await content(handle);
      } finally {
        await handle.close();
      }
    } else {
      await fs.promises.writeFile(destination, fault === 'verify' ? 'different' : content, 'utf8');
    }
  };

  registerFilesIpcHandlers({
    ipcMain,
    app,
    BrowserWindow: { fromWebContents: () => null },
    getMainGenomeTarget: () => null,
    dialog,
    sanitizeOpenFileDialogOptions: o => o,
    assertWriteDeadline: () => {},
    withFileWriteLock: async (_dest, fn) => fn(),
    writeFileAtomically,
    FILE_LOAD_TOOLS: new Set(),
    isRegisteredGenomeSender: () => isRegistered,
  });

  return { overwrite: handlers.get('overwrite-genome-file'), dialog };
}

afterEach(() => {
  permissionBroker.clear();
  while (tempDirs.length) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('overwrite-genome-file IPC handler', () => {
  it.each(['backup', 'verify', 'format'])('distinguishes %s failure from a successful overwrite', async fault => {
    const dir = makeTempDir();
    const filePath = path.join(dir, 'sample.fas');
    const original = '>test\nACGT\n';
    fs.writeFileSync(filePath, original);
    const { overwrite } = createHarness(dir, { fault });
    const result = await overwrite(
      {},
      {
        filePath,
        expectedSourceSha256: sha256(original),
        content: fault === 'format' ? 'LOCUS   test' : '>test\nCAT\n',
      }
    );
    expect(result.success).toBe(false);
    if (fault === 'verify') {
      expect(result).toMatchObject({ written: true, errorCode: 'VERIFY_FAILED' });
      expect(fs.readFileSync(filePath + '.bak', 'utf8')).toBe(original);
    } else {
      expect(fs.existsSync(filePath + '.bak')).toBe(false);
      expect(fs.readFileSync(filePath, 'utf8')).toBe(original);
    }
  });

  it('rejects unregistered senders and .gz files', async () => {
    const dir = makeTempDir();
    const target = path.join(dir, 'plasmid.gbk');
    fs.writeFileSync(target, 'ORIGINAL', 'utf8');

    const unauth = createHarness(dir, { isRegistered: false });
    const res1 = await unauth.overwrite({}, { filePath: target, content: 'NEW' });
    expect(res1).toMatchObject({ success: false, errorCode: 'UNAUTHORIZED' });

    const gz = path.join(dir, 'plasmid.gbk.gz');
    fs.writeFileSync(gz, 'GZ', 'utf8');
    const auth = createHarness(dir, { isRegistered: true });
    const res2 = await auth.overwrite({}, { filePath: gz, content: 'NEW' });
    expect(res2).toMatchObject({ success: false, errorCode: 'COMPRESSED_FILE' });
  });

  it('rejects stale expectedSourceSha256 and respects native dialog cancellation', async () => {
    const dir = makeTempDir();
    const target = path.join(dir, 'plasmid.gbk');
    const original = 'LOCUS       P1 4 bp DNA circular\nORIGIN\n        1 acgt\n//\n';
    fs.writeFileSync(target, original, 'utf8');

    const { overwrite, dialog } = createHarness(dir, { dialogResponse: 0 });
    const stale = await overwrite({}, { filePath: target, content: 'NEW', expectedSourceSha256: 'deadbeef' });
    expect(stale).toMatchObject({ success: false, errorCode: 'SOURCE_CHANGED' });
    expect(dialog.showMessageBox).not.toHaveBeenCalled();

    const cancelled = await overwrite({}, { filePath: target, content: 'NEW', expectedSourceSha256: sha256(original) });
    expect(cancelled).toEqual({ success: false, canceled: true });
    expect(dialog.showMessageBox).toHaveBeenCalledOnce();
    expect(fs.readFileSync(target, 'utf8')).toBe(original);
    expect(fs.existsSync(`${target}.bak`)).toBe(false);
  });

  it('writes .bak backup atomically, overwrites target, and returns updated SHA-256 on approval', async () => {
    const dir = makeTempDir();
    const target = path.join(dir, 'plasmid.gbk');
    const original = 'LOCUS       P1 4 bp DNA circular\nORIGIN\n        1 acgt\n//\n';
    const updated = 'LOCUS       P1 6 bp DNA circular\nORIGIN\n        1 acgtgg\n//\n';
    fs.writeFileSync(target, original, 'utf8');

    const { overwrite, dialog } = createHarness(dir, { dialogResponse: 1 });
    const res = await overwrite(
      {},
      {
        filePath: target,
        content: updated,
        expectedSourceSha256: sha256(original),
        summary: 'P1: 1 edit(s), 4 -> 6 bp (+2 bp)',
      }
    );

    expect(dialog.showMessageBox).toHaveBeenCalledOnce();
    expect(res.success).toBe(true);
    expect(res.sourceSha256).toBe(sha256(updated));
    expect(fs.readFileSync(`${target}.bak`, 'utf8')).toBe(original);
    expect(fs.readFileSync(target, 'utf8')).toBe(updated);
  });

  it('rejects files outside default writable roots granted only read-only load access', async () => {
    const writableRoot = makeTempDir('cx-writable-');
    const readOnlyDir = makeTempDir('cx-readonly-');
    const target = path.join(readOnlyDir, 'plasmid.gbk');
    const original = 'LOCUS       P1 4 bp DNA circular\nORIGIN\n        1 acgt\n//\n';
    fs.writeFileSync(target, original, 'utf8');

    grantReadOnlyFileLoadPath(target, { source: 'test-read-only' });

    const { overwrite, dialog } = createHarness(writableRoot, { dialogResponse: 1 });
    const res = await overwrite({}, { filePath: target, content: 'NEW', expectedSourceSha256: sha256(original) });
    expect(res.success).toBe(false);
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
    expect(fs.readFileSync(target, 'utf8')).toBe(original);
    expect(fs.existsSync(`${target}.bak`)).toBe(false);
  });
});

it('protects the original and the previous backup when an untouched GenBank record differs', async () => {
  const dir = makeTempDir();
  const filePath = path.join(dir, 'sample.gbk');
  const source = 'LOCUS       A 1 bp\nORIGIN\n1 a\n//\nLOCUS       B 1 bp\nCOMMENT     keep\nORIGIN\n1 c\n//\n';
  fs.writeFileSync(filePath, source);
  fs.writeFileSync(filePath + '.bak', 'old backup');
  const { overwrite } = createHarness(dir);
  const result = await overwrite(
    {},
    { filePath, expectedSourceSha256: sha256(source), content: source.replace('keep', 'lost'), editedRecords: ['A'] }
  );
  expect(result).toMatchObject({ success: false, errorCode: 'RECORD_MISMATCH' });
  expect(fs.readFileSync(filePath, 'utf8')).toBe(source);
  expect(fs.readFileSync(filePath + '.bak', 'utf8')).toBe('old backup');
});

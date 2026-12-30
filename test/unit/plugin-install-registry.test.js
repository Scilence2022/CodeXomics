import { expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
const require = createRequire(import.meta.url);
const Registry = require('../../src/main/plugin-install-registry');
const Updates = require('../../src/renderer/modules/PluginUpdateManager');

it('serializes writes, retains migrated receipts and rejects stale revisions and failed verifications', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'plugin-registry-'));
  try {
    const verify = vi.fn();
    const registry = new Registry(dir, verify);
    const legacy = { legacy: { id: 'legacy', version: '1.0.0' } };
    await registry.snapshot(legacy);
    const add = id => registry.commit({ id, expected: null, record: { id, installedSha256: id.repeat(64) } });
    await Promise.all([add('a'), add('b')]);
    await expect(add('a')).rejects.toThrow(/changed/);
    const state = await registry.snapshot();
    const change = {
      id: 'a',
      expected: state.records.a.installedSha256,
      expectedPreferences: { pinned: false, presetsDisabled: false },
      record: { ...state.records.a, pinned: true },
    };
    await registry.commit(change);
    await expect(registry.commit(change)).rejects.toThrow(/preferences changed/);
    verify.mockRejectedValueOnce(new Error('verification failed'));
    await expect(add('c')).rejects.toThrow(/verification failed/);
    const reboot = new Registry(dir, verify);
    expect(await reboot.snapshot({})).toEqual({
      revision: 3,
      records: { ...legacy, a: change.record, b: state.records.b },
    });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

it('honors a pinned version before network access or a restore', async () => {
  const record = { pinned: true, verificationStatus: 'verified' };
  const manager = new Updates({ installedPlugins: new Map([['fixture', record]]) });
  await manager.ready;
  expect(await manager.checkPluginUpdate('fixture', record)).toMatchObject({
    hasUpdate: false,
    reason: 'Version pinned',
  });
  await expect(manager.rollbackPlugin('fixture')).rejects.toThrow(/Unpin/);
});

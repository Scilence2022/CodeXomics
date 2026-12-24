import fs from 'node:fs';
import { mkdtemp, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { registerSidecarsIpcHandlers } = require('../../src/main/ipc-sidecars');

describe('legacy companion timestamp binding', () => {
  // Exercise actual IPC load/migration with disposable files. Mock only the
  // companion stat timestamps to represent two filesystem clock edge cases.
  it.each([
    ['same nanosecond, despite different floating-point rounding', 0n, -0.000244140625, true],
    ['one nanosecond older, despite equal floating-point milliseconds', -1n, 0, false],
  ])('%s', async (_label, offsetNs, roundedDifferenceMs, shouldMigrate) => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'cx-sidecar-time-')));
    try {
      const fixture = join(directory, 'fixture.fa');
      const companionDir = join(directory, '.codexomics');
      const companion = join(companionDir, 'fixture.fa.CodeXomics');
      await writeFile(fixture, 'synthetic fixture');
      await mkdir(companionDir);
      const data = { _originalPath: fixture, geneNotes: { fixture: { content: 'notes' } } };
      const legacyText = JSON.stringify(data);
      await writeFile(companion, legacyText);
      const sourceStat = await stat(fixture, { bigint: true });
      const originalLstat = fs.promises.lstat;
      const lstat = vi.spyOn(fs.promises, 'lstat').mockImplementation(async (target, options) => {
        const result = await originalLstat(target, options);
        if (target === companion) {
          result.mtimeNs = sourceStat.ctimeNs + offsetNs;
          if (!options?.bigint) {
            result.mtimeMs = Number(sourceStat.ctimeNs) / 1e6 + roundedDifferenceMs;
          }
        }
        return result;
      });
      try {
        const handlers = new Map();
        registerSidecarsIpcHandlers({
          ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
          app: { getPath: () => directory },
          withFileWriteLock: (_key, callback) => callback(),
          writeFileAtomically: (target, content) => writeFile(target, content),
        });
        const result = await handlers.get('load-sidecar-file')({}, fixture);
        if (shouldMigrate) {
          expect(result).toMatchObject({ success: true, exists: true, data: { geneNotes: data.geneNotes } });
          expect(result.data._sourceGenomeSha256).toBe(result.sourceSha256);
        } else {
          expect(result).toMatchObject({ success: true, exists: false, data: null, legacySkipped: true });
        }
        expect(await readFile(companion, 'utf8')).toBe(legacyText);
      } finally {
        lstat.mockRestore();
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

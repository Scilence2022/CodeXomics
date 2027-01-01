import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { createRequire, isBuiltin } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { ProjectRepository } = require('../../src/main/project-catalog');
const { ensureDefaultSqliteStorage } = require('../../src/main/project-catalog-migration');
const { AnalysisRunStore } = require('../../src/main/analysis-run-store');
const { BackupRecovery } = require('../../src/main/backup-recovery');
const {
  createProjectHandoffBundle,
  importProjectHandoffBundle,
  verifyProjectHandoffBundle,
} = require('../../src/main/project-handoff-bundle');

let root;
let archive;
const source = { id: 'p', name: 'Original', files: [] };
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-transfer-'));
  archive = path.join(root, 'workspace-analysis-runs.json');
  await fs.writeFile(path.join(root, 'projects.json'), JSON.stringify({ projects: { p: source } }));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

describe.each(['json', 'sqlite'])('recovery into %s', backend => {
  for (const context of [false, true]) {
    for (const conflict of [false, true]) {
      it.skipIf((backend === 'sqlite' || context) && !isBuiltin('node:sqlite'))(
        `reopens the copy with context=${context}, concurrent edit=${conflict}`,
        async () => {
          const backups = path.join(root, 'backups');
          await fs.mkdir(backups);
          const service = new BackupRecovery(root);
          await service.selectDirectory(backups);
          await service.configure({ scope: 'all', context, automatic: false, intervalDays: 1, retention: 1 });
          const run = await new AnalysisRunStore({ storageFilePath: archive }).saveRun({ projectIds: ['p'] });
          const backup = await service.run();
          const bytes = await fs.readFile(backup.path);
          const { value } = await service.read(backup.path);
          const target = path.join(root, 'target');
          await fs.mkdir(target);
          if (backend === 'sqlite') await ensureDefaultSqliteStorage(target);
          if (conflict) {
            const patch = ProjectRepository.prototype.patch;
            vi.spyOn(ProjectRepository.prototype, 'patch').mockImplementationOnce(async function (...args) {
              const result = await patch.apply(this, args);
              const { project, id } = args[0].changes[0];
              await patch.call(
                this,
                { changes: [{ id, expected: result.revisions[id], project: { ...project, name: 'Concurrent edit' } }] },
                fs.writeFile,
                fs.writeFile
              );
              return result;
            });
          }
          const restore = new BackupRecovery(target).restore(value);
          if (conflict) await expect(restore).rejects.toThrow(/Incomplete recovery copy.*Project changed elsewhere/);
          else await expect(restore).resolves.toHaveLength(1);
          const { catalog, backend: actual } = await new ProjectRepository(target).load(fs.writeFile, fs.readFile);
          expect(actual).toBe(backend);
          const copies = Object.values(catalog.projects);
          expect(copies).toHaveLength(1);
          expect(copies[0].id).not.toBe('p');
          expect(copies[0].metadata.recoveryStatus).toBe(conflict ? 'incomplete' : 'complete');
          if (conflict) expect(copies[0].name).toBe('Concurrent edit');
          expect(copies[0].metadata.recoveryAnalysisSummaries.map(item => item.runId)).toEqual(
            context ? [run.runId] : []
          );
          expect((await new ProjectRepository(root).read()).projects.p).toEqual(source);
          expect(await fs.readFile(backup.path)).toEqual(bytes);
        }
      );
    }
  }
});

describe('analysis handoff integrity', () => {
  const bundle = (options = {}, file) =>
    createProjectHandoffBundle(root, 'p', file, { includeChats: false, includeMemories: false, ...options });
  it.each(['{', '{}', '{"runs":null}', '{"runs":[{}]}'])(
    'rejects unreadable history %s before replacing a file',
    async invalid => {
      const destination = path.join(root, 'existing.json');
      await fs.writeFile(destination, 'original');
      await fs.writeFile(archive, invalid);
      for (const strictBackup of [false, true]) {
        await expect(bundle({ strictBackup }, destination)).rejects.toThrow(/analysis/i);
        expect(await fs.readFile(destination, 'utf8')).toBe('original');
      }
      await expect(bundle({ includeAnalyses: false })).resolves.toMatchObject({
        payload: { analysisScope: 'excluded' },
      });
    }
  );
  it('requires explicit opt-in to a visibly incomplete handoff, never a backup', async () => {
    const destination = path.join(root, 'handoff.json');
    await fs.writeFile(archive, '{');
    const confirmWithoutAnalyses = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    await expect(bundle({ confirmWithoutAnalyses }, destination)).rejects.toThrow(/analysis/i);
    await expect(fs.stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(bundle({ strictBackup: true, confirmWithoutAnalyses })).rejects.toThrow(/analysis/i);
    expect(confirmWithoutAnalyses).toHaveBeenCalledTimes(1);
    const partial = await bundle({ confirmWithoutAnalyses }, destination);
    expect(partial.manifest).toMatchObject({ analysisCount: 0, analysisScope: 'unreadable' });
    expect(partial.payload.analysisScope).toBe('unreadable');
    await expect(importProjectHandoffBundle(root, partial, { recoveryCopy: true })).rejects.toThrow(/scope/i);
    const imported = await importProjectHandoffBundle(root, destination);
    expect(imported.analysisScope).toBe('unreadable');
    const project = (await new ProjectRepository(root).read()).projects[imported.projectId];
    expect(project.metadata.handoffAnalysis).toEqual({ scope: 'unreadable', bundleCount: 0 });
    partial.manifest.analysisScope = 'empty';
    expect(() => verifyProjectHandoffBundle(partial)).toThrow(/scope/i);
  });
  it('recomputes the immediate source reference and omits older aliases when forwarding', async () => {
    const evidence = require('../../src/shared/report-evidence');
    const record = { id: 'survey', version: 2, sourceReportRef: 'R-' + 'A'.repeat(24) };
    const project = { ...source, experimentRecords: [record] };
    await fs.writeFile(path.join(root, 'projects.json'), JSON.stringify({ projects: { p: project } }));
    const data = await bundle();
    expect(data.payload.project.experimentRecords[0].sourceReportRef).toBeUndefined();
    const { projectId } = await importProjectHandoffBundle(root, data);
    const copy = (await new ProjectRepository(root).read()).projects[projectId];
    expect(copy.experimentRecords[0].sourceReportRef).toBe(await evidence.reference('p', record));
    const forwarded = await createProjectHandoffBundle(root, projectId, null, { includeChats: false, includeMemories: false });
    expect(forwarded.payload.project.experimentRecords[0].sourceReportRef).toBeUndefined();
  });
  it('distinguishes excluded, empty, legacy and bundle-only summaries', async () => {
    for (const includeAnalyses of [false, true]) {
      const data = await bundle({ includeAnalyses });
      expect(verifyProjectHandoffBundle(data)).toBe(true);
      expect((await importProjectHandoffBundle(root, data)).analysisScope).toBe(includeAnalyses ? 'empty' : 'excluded');
    }
    const legacy = await bundle();
    delete legacy.payload.analysisScope;
    delete legacy.manifest.analysisScope;
    legacy.manifest.checksums.payload = createHash('sha256').update(JSON.stringify(legacy.payload)).digest('hex');
    expect((await importProjectHandoffBundle(root, legacy)).analysisScope).toBe('unknown');
    const store = new AnalysisRunStore({ storageFilePath: archive });
    await store.saveRun({ projectIds: ['p'] });
    const data = await bundle();
    expect(await importProjectHandoffBundle(root, data)).toMatchObject({
      analysisScope: 'included',
      analysisSummariesIncluded: 1,
    });
    data.payload.analysisScope = 'excluded';
    expect(() => verifyProjectHandoffBundle(data)).toThrow(/checksum/);
  });
});

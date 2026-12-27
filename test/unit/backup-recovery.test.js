import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire, isBuiltin } from 'node:module';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
const require = createRequire(import.meta.url);
const { BackupRecovery, verifyBackup } = require('../../src/main/backup-recovery');
const { ProjectRepository } = require('../../src/main/project-catalog');
const { AnalysisRunStore } = require('../../src/main/analysis-run-store');
const { runLongTermMemoryDatabase } = require('../../src/main/long-term-memory-sqlite');
const { WorkspaceChatSessionStore } = require('../../src/main/workspace-chat-session-store');
const roots = [];
async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-recovery-'));
  roots.push(root);
  const directory = path.join(root, 'backups');
  await fs.mkdir(directory);
  const available = path.join(root, 'document.txt');
  await fs.writeFile(available, 'not in the backup');
  const project = {
    id: 'p1',
    name: 'Sample',
    projectFilePath: path.join(root, 'original.project'),
    files: [
      { id: 'a', path: available, locationKind: 'external' },
      { id: 'b', path: path.join(root, 'missing.txt') },
    ],
    folders: [{ name: 'Folder', files: [{ id: 'a' }] }],
  };
  await fs.writeFile(
    path.join(root, 'projects.json'),
    JSON.stringify({ projects: { p1: project, p2: { id: 'p2', name: 'Other', files: [] } } })
  );
  let now = Date.now();
  const recovery = new BackupRecovery(root, { clock: () => now });
  const tick = () => {
    now += 86400001;
  };
  await recovery.selectDirectory(directory);
  return { root, directory, recovery, available, tick };
}
afterEach(async () => {
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true });
});
describe('backup and recovery', () => {
  it('supports selected metadata scope and verified independent restore without live source links', async () => {
    const { root, recovery, available } = await fixture();
    await recovery.configure({
      scope: 'project',
      projectId: 'p1',
      context: false,
      automatic: false,
      intervalDays: 1,
      retention: 2,
    });
    const result = await recovery.run();
    const raw = await fs.readFile(result.path, 'utf8');
    expect(raw).not.toContain('not in the backup');
    const { value, preview } = await recovery.read(result.path);
    expect(preview.projects).toMatchObject([
      { projectId: 'p1', referencedFiles: 2, availability: { available: 1, missing: 1, unknown: 0 } },
    ]);
    expect(preview.sourceBytesIncluded).toBe(false);
    expect((await new ProjectRepository(root).read()).projects).toHaveProperty('p1');
    const [restored] = await recovery.restore(value);
    const all = (await new ProjectRepository(root).read()).projects;
    expect(all.p1.files).toHaveLength(2);
    expect(all[restored.projectId].files).toEqual([]);
    expect(all[restored.projectId].folders[0].files).toEqual([]);
    expect(all[restored.projectId].projectFilePath).toBeUndefined();
    expect(all[restored.projectId].metadata.recoveryFileReferences).toHaveLength(2);
    expect(await fs.readFile(available, 'utf8')).toBe('not in the backup');
    value.bundles[0].payload.project.name = 'Tampered';
    expect(() => verifyBackup(value)).toThrow('integrity');
  });

  it.each([1, 10, 100])('preserves UTF-8 metadata across %i projects', async count => {
    const { root, recovery } = await fixture();
    const projects = Object.fromEntries(
      Array.from({ length: count }, (_, i) => [
        'p' + i,
        { id: 'p' + i, name: '项目' + i, files: [], metadata: { label: '测'.repeat(1000 / count) } },
      ])
    );
    await fs.writeFile(path.join(root, 'projects.json'), JSON.stringify({ projects }));
    await recovery.configure({ scope: 'all', context: false, automatic: false, intervalDays: 1, retention: 2 });
    const { preview } = await recovery.read((await recovery.run()).path);
    expect(preview.projects).toHaveLength(count);
    expect(preview.projects[0].name).toBe('项目0');
  });

  it('runs only when opted in and prunes only unmodified owned automatic backups', async () => {
    const { recovery, directory, tick } = await fixture();
    expect(await recovery.run(true)).toBeNull();
    await recovery.configure({ scope: 'all', context: false, automatic: true, intervalDays: 1, retention: 1 });
    const manual = await recovery.run();
    const first = await recovery.run(true);
    expect(first.preview.projects).toHaveLength(2);
    expect(await recovery.run(true)).toBeNull();
    const foreign = path.join(directory, 'codexomics-auto-00000000-0000-0000-0000-000000000000.backup.json');
    await fs.writeFile(foreign, 'foreign');
    tick();
    const second = await recovery.run(true);
    expect(await fs.readdir(directory)).toContain(path.basename(manual.path));
    expect(await fs.readdir(directory)).not.toContain(path.basename(first.path));
    expect(await fs.readFile(foreign, 'utf8')).toBe('foreign');
    await fs.appendFile(second.path, 'modified');
    tick();
    await recovery.run(true);
    expect(await fs.readFile(second.path, 'utf8')).toContain('modified');
  });

  it('catches up a missed scheduled run after restart while preserving opt-out', async () => {
    const { root, recovery } = await fixture();
    await recovery.configure({ scope: 'all', context: false, automatic: true, intervalDays: 1, retention: 2 });
    const first = new BackupRecovery(root, { clock: () => 1000000000 });
    expect(await first.run(true)).not.toBeNull();
    const restart = new BackupRecovery(root, { clock: () => 1000000000 + 86400001 });
    expect(await restart.run(true)).not.toBeNull();
    await restart.configure({ scope: 'all', context: false, automatic: false, intervalDays: 1, retention: 2 });
    expect(await new BackupRecovery(root, { clock: () => 2000000000 }).run(true)).toBeNull();
  });

  it.runIf(isBuiltin('node:sqlite'))(
    'restores scoped context and historical analysis receipts, not runnable source analyses',
    async () => {
      const { root, recovery } = await fixture();
      const sessions = new WorkspaceChatSessionStore({
        storageFilePath: path.join(root, 'workspace-chat-sessions.json'),
      });
      await sessions.saveSession({
        title: 'Example',
        projects: [{ id: 'p1', name: 'Sample' }],
        messages: [{ sender: 'user', message: 'hello' }],
      });
      const runs = new AnalysisRunStore({ storageFilePath: path.join(root, 'workspace-analysis-runs.json') });
      await runs.saveRun({
        projectIds: ['p1'],
        inputs: [{ genomeId: 'fixture', sourceSha256: 'fixture', genomeName: 'Example' }],
      });
      await runLongTermMemoryDatabase(root, {
        action: 'add',
        scope: 'project',
        projectId: 'p1',
        category: 'fact',
        content: 'Example note',
        importance: 5,
      });
      await recovery.configure({
        scope: 'project',
        projectId: 'p1',
        context: true,
        automatic: false,
        intervalDays: 1,
        retention: 2,
      });
      const result = await recovery.run();
      const { value, preview } = await recovery.read(result.path);
      expect(preview.projects[0]).toMatchObject({ chats: 1, memories: 1, analysisSummaries: 1 });
      const [copy] = await recovery.restore(value);
      expect(copy).toMatchObject({ importedChats: 1, importedMemories: 1, analysisSummariesIncluded: 1 });
      const project = (await new ProjectRepository(root).read()).projects[copy.projectId];
      expect(project.metadata.recoveryAnalysisSummaries).toHaveLength(1);
      expect(project.metadata.recoveryStatus).toBe('complete');
      const memories = await runLongTermMemoryDatabase(root, {
        action: 'export_entries',
        scope: 'project',
        projectId: copy.projectId,
      });
      expect(memories.memories[0]).toMatchObject({
        injectionPolicy: 'manual',
        provenance: { recoveryOriginalInjectionPolicy: expect.any(String), recoverySourceId: expect.any(String) },
      });
      expect(await runs.listRuns({ projectId: copy.projectId })).toEqual([]);
      const metadataOnly = structuredClone(value);
      metadataOnly.context = false;
      const { digest: ignoredDigest, ...metadataPayload } = metadataOnly;
      metadataOnly.digest = createHash('sha256').update(JSON.stringify(metadataPayload)).digest('hex');
      await expect(recovery.restore(metadataOnly)).rejects.toThrow('Invalid recovery scope');
      const duplicate = structuredClone(value);
      duplicate.bundles.push(duplicate.bundles[0]);
      const { digest, ...payload } = duplicate;
      duplicate.digest = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      expect(() => verifyBackup(duplicate)).toThrow(/Invalid project bundle/);
    }
  );

  it.runIf(isBuiltin('node:sqlite'))(
    'marks an injected post-registration failure incomplete and preserves originals',
    async () => {
      const { root, recovery } = await fixture();
      const sessions = new WorkspaceChatSessionStore({
        storageFilePath: path.join(root, 'workspace-chat-sessions.json'),
      });
      await sessions.saveSession({
        title: 'Example',
        projects: [{ id: 'p1', name: 'Sample' }],
        messages: [{ sender: 'user', message: 'hello' }],
      });
      await recovery.configure({
        scope: 'project',
        projectId: 'p1',
        context: true,
        automatic: false,
        intervalDays: 1,
        retention: 2,
      });
      const { value } = await recovery.read((await recovery.run()).path);
      const fail = vi
        .spyOn(WorkspaceChatSessionStore.prototype, 'saveSession')
        .mockRejectedValueOnce(new Error('simulated disk write failure'));
      try {
        await expect(recovery.restore(value)).rejects.toMatchObject({
          message: expect.stringMatching(/Incomplete recovery copy.*simulated disk write failure/),
          progress: { completed: [], failed: 'p1', pending: [] },
        });
      } finally {
        fail.mockRestore();
      }
      const projects = (await new ProjectRepository(root).read()).projects;
      const incomplete = Object.values(projects).find(project => project.metadata?.recoveryStatus === 'incomplete');
      expect(incomplete.name).toContain('Recovery incomplete');
      expect(projects.p1.name).toBe('Sample');
      expect(await sessions.listSessions({ projectId: 'p1' })).toHaveLength(1);
    }
  );

  it.runIf(isBuiltin('node:sqlite'))('rejects cross-project linked memories before backup publication', async () => {
    const { root, recovery, directory } = await fixture();
    await runLongTermMemoryDatabase(root, {
      action: 'add',
      scope: 'project',
      projectId: 'p2',
      projectIds: ['p1', 'p2'],
      category: 'fact',
      content: 'Example shared note',
      importance: 3,
    });
    await recovery.configure({
      scope: 'project',
      projectId: 'p1',
      context: true,
      automatic: false,
      intervalDays: 1,
      retention: 2,
    });
    await expect(recovery.run()).rejects.toThrow(/cross-project memory/);
    expect(await fs.readdir(directory)).toEqual([]);
  });

  it('refuses capacity-limited chat copies without evicting existing sessions', async () => {
    const { root } = await fixture();
    const file = path.join(root, 'workspace-chat-sessions.json');
    const rows = Array.from({ length: 100 }, (_, i) => ({
      id: `existing-${i}`,
      title: `Existing ${i}`,
      messages: [],
      projects: [],
    }));
    await fs.writeFile(file, JSON.stringify({ sessions: rows }));
    const store = new WorkspaceChatSessionStore({ storageFilePath: file });
    await expect(store.saveSession({ title: 'Recovered', messages: [], preserveExisting: true })).rejects.toThrow(
      'capacity'
    );
    expect(JSON.parse(await fs.readFile(file, 'utf8')).sessions).toEqual(rows);
  });

  it('fails closed for multi-project conversations in selected context scope', async () => {
    const { root, recovery, directory } = await fixture();
    const sessions = new WorkspaceChatSessionStore({
      storageFilePath: path.join(root, 'workspace-chat-sessions.json'),
    });
    await sessions.saveSession({
      title: 'Cross project',
      projects: [
        { id: 'p1', name: 'Sample' },
        { id: 'p2', name: 'Other' },
      ],
      messages: [{ sender: 'user', message: 'hello' }],
    });
    await recovery.configure({
      scope: 'project',
      projectId: 'p1',
      context: true,
      automatic: false,
      intervalDays: 1,
      retention: 2,
    });
    await expect(recovery.run()).rejects.toThrow(/cross-project/);
    expect(await fs.readdir(directory)).toEqual([]);
  });
});

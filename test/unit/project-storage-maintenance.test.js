import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire, isBuiltin } from 'node:module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const execFile = promisify(execFileCb);
const require = createRequire(import.meta.url);
const { ProjectRepository } = require('../../src/main/project-catalog');
const { switchCatalog } = require('../../src/main/project-catalog-migration');
const { workspaceOverview, projectHistory } = require('../../src/main/workspace-projects');
const { WorkspaceChatSessionStore } = require('../../src/main/workspace-chat-session-store');
const { AnalysisRunStore } = require('../../src/main/analysis-run-store');

describe.runIf(isBuiltin('node:sqlite'))('Project storage health, revision restore, compaction, and provenance', () => {
  let directory;
  let repository;
  let alpha;
  let beta;

  const load = () => repository.load(fs.writeFile, name => fs.readFile(name));
  const patch = (changes, recent = null, manifest = null, publish = fs.writeFile) =>
    repository.patch({ changes, recent, manifest }, fs.writeFile, publish);
  const change = (project, expected) => ({ id: project.id, project, expected });

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-storage-maint-'));
    alpha = {
      id: 'a',
      name: 'Alpha v1',
      projectFilePath: path.join(directory, 'a.GAI'),
      files: [{ id: 'f1', path: 'one.fa' }],
      metadata: { lastModified: '2026-01-01T00:00:00.000Z' },
    };
    beta = {
      id: 'b',
      name: 'Beta v1',
      files: [{ id: 'fb1', path: 'beta.fa' }],
      hasUnsavedChanges: true,
    };
    await fs.writeFile(
      path.join(directory, 'projects.json'),
      JSON.stringify({ projects: { a: alpha, b: beta }, recentProjects: ['a'] })
    );
    repository = new ProjectRepository(directory);
  });

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  it('reports storage health across JSON, SQLite, interrupted switch, and legacy conflict states', async () => {
    const jsonHealth = await repository.health();
    expect(jsonHealth).toMatchObject({
      ok: true,
      backend: 'json',
      sqliteAvailable: true,
      activeProjects: 2,
      removedProjects: 0,
      drafts: 1,
      pendingManifestSaves: 0,
      revisions: 2,
      fileRows: 2,
    });
    expect(jsonHealth.diskBytes).toBeGreaterThan(0);

    await switchCatalog(directory, 'enable');
    const sqliteHealth = await repository.health();
    expect(sqliteHealth).toMatchObject({
      ok: true,
      backend: 'sqlite',
      integrityCheck: 'ok',
      foreignKeyViolations: 0,
      activeProjects: 2,
      removedProjects: 0,
      drafts: 1,
      pendingManifestSaves: 0,
      revisions: 2,
      fileRows: 2,
    });
    expect(sqliteHealth.diskBytes).toBeGreaterThan(0);

    const routeFile = path.join(directory, 'workspace-storage', 'catalog-route.json');
    const savedRoute = await fs.readFile(routeFile, 'utf8');
    await fs.writeFile(routeFile, JSON.stringify({ ...JSON.parse(savedRoute), phase: 'enable' }));
    const interrupted = await repository.health();
    expect(interrupted.ok).toBe(false);
    expect(interrupted.backend).toBe('error');
    expect(interrupted.error).toMatch(/Interrupted/);

    await fs.writeFile(routeFile, savedRoute);
    await fs.writeFile(path.join(directory, 'projects.json'), '{"projects":{}}');
    const conflict = await repository.health();
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toMatch(/Legacy/);
  });

  it('lists revisions and safely restores an earlier revision as an unsaved new head', async () => {
    const jsonList = await repository.listRevisions('a');
    expect(jsonList.backend).toBe('json');
    expect(jsonList.revisions).toHaveLength(1);
    await expect(repository.restoreRevision('a', 1, jsonList.currentRevision)).rejects.toThrow(/SQLite/);

    await switchCatalog(directory, 'enable');
    const { revisions } = await load();
    const v2 = await patch([
      change({ ...alpha, name: 'Alpha v2', files: [...alpha.files, { id: 'f2', path: 'two.fa' }] }, revisions.a),
    ]);
    const v3 = await patch([change({ ...alpha, name: 'Alpha v3', files: [] }, v2.revisions.a)]);

    const listed = await repository.listRevisions('a', 10);
    expect(listed.backend).toBe('sqlite');
    expect(listed.currentVersion).toBe(3);
    expect(listed.revisions.map(r => [r.version, r.name, r.fileCount, r.isCurrent])).toEqual([
      [3, 'Alpha v3', 0, true],
      [2, 'Alpha v2', 2, false],
      [1, 'Alpha v1', 1, false],
    ]);

    await expect(repository.restoreRevision('a', 1, revisions.a)).rejects.toThrow(/changed elsewhere/);

    const restored = await repository.restoreRevision('a', 2, v3.revisions.a);
    expect(restored).toMatchObject({
      success: true,
      id: 'a',
      restoredFromVersion: 2,
      version: 4,
    });
    expect(restored.project.name).toBe('Alpha v2');
    expect(restored.project.files).toHaveLength(2);
    expect(restored.project.hasUnsavedChanges).toBe(true);

    const after = await load();
    expect(after.catalog.projects.a.name).toBe('Alpha v2');
    expect(after.catalog.projects.a.hasUnsavedChanges).toBe(true);
    expect((await repository.listRevisions('a')).revisions).toHaveLength(4);

    // Block restore while a manifest save is pending for this project.
    const failed = await patch(
      [change({ ...after.catalog.projects.a, name: 'Pending' }, after.revisions.a)],
      null,
      { id: 'a', content: 'xml' },
      async () => {
        throw new Error('disk offline');
      }
    );
    expect(failed.success).toBe(false);
    await expect(repository.restoreRevision('a', 1, failed.revisions.a)).rejects.toThrow(/pending/i);
  });

  it('compacts old revisions and file rows while preserving heads, removed projects, and pending saves', async () => {
    await expect(repository.compact()).rejects.toThrow(/SQLite/);

    await switchCatalog(directory, 'enable');
    const { revisions } = await load();
    let revA = revisions.a;
    for (let i = 2; i <= 6; i++) {
      const res = await patch([
        change(
          {
            ...alpha,
            name: `Alpha v${i}`,
            files: Array.from({ length: i }, (_, idx) => ({ id: `f${idx}`, path: `f${idx}.fa` })),
          },
          revA
        ),
      ]);
      revA = res.revisions.a;
    }
    const revB2 = (await patch([change({ ...beta, name: 'Beta v2' }, revisions.b)])).revisions.b;
    const revB3 = (await patch([change({ ...beta, name: 'Beta v3' }, revB2)])).revisions.b;
    await patch([{ id: 'b', project: null, expected: revB3 }]);

    const beforeHealth = await repository.health();
    expect(beforeHealth.revisions).toBe(9); // 6 for a + 3 for b
    expect(beforeHealth.removedProjects).toBe(1);

    const compacted = await repository.compact({ keepRevisions: 2, vacuum: true });
    expect(compacted).toMatchObject({
      backend: 'sqlite',
      keepRevisions: 2,
      prunedRevisions: 5, // 4 old for a + 1 old for b
      remainingRevisions: 4, // 2 for a + 2 for b
      vacuumed: true,
    });
    expect(compacted.prunedFiles).toBe(1 + 2 + 3 + 4 + 1); // a v1..v4 + b v1

    const afterHealth = await repository.health();
    expect(afterHealth.ok).toBe(true);
    expect(afterHealth.revisions).toBe(4);
    expect(afterHealth.foreignKeyViolations).toBe(0);

    const aRevs = await repository.listRevisions('a');
    expect(aRevs.revisions.map(r => r.version)).toEqual([6, 5]);

    // Downgrade still succeeds cleanly after compaction.
    await switchCatalog(directory, 'disable');
    const downgraded = await repository.load(fs.writeFile, name => fs.readFile(name));
    expect(downgraded.backend).toBe('json');
    expect(downgraded.catalog.projects.a.name).toBe('Alpha v6');
    expect(downgraded.catalog.projects.b).toBeUndefined();
  });

  it('syncs analysis input provenance and answers projectHistory in both JSON and SQLite modes', async () => {
    const sessions = new WorkspaceChatSessionStore({ storageFilePath: path.join(directory, 'sessions.json') });
    const runs = new AnalysisRunStore({ storageFilePath: path.join(directory, 'runs.json') });
    const session = await sessions.saveSession({
      messages: [{ sender: 'user', message: 'compare' }],
      projects: [{ id: 'a', name: 'Alpha v1' }],
    });
    const run1 = await runs.saveRun({
      projectIds: ['a', 'b'],
      conversationId: session.id,
      inputs: [{ genomeId: 'g1', sourceSha256: 'sha-v1', genomeName: 'G1' }],
    });
    const run2 = await runs.saveRun({
      projectIds: ['a'],
      inputs: [{ genomeId: 'g1', sourceSha256: 'sha-v2', genomeName: 'G1' }],
    });

    const jsonHist = await projectHistory(directory, 'a', {
      genomeId: 'g1',
      sha256: 'sha-v1',
      sessions: await sessions.listSessions(),
      runStore: runs,
    });
    expect(jsonHist.backend).toBe('json');
    expect(jsonHist.matching).toEqual([run1.runId]);
    expect(jsonHist.linked).toHaveLength(3);

    await switchCatalog(directory, 'enable');
    await workspaceOverview(directory, null, await sessions.listSessions(), runs);
    const sqlHist = await projectHistory(directory, 'a', { genomeId: 'g1', sha256: 'sha-v1' });
    expect(sqlHist.backend).toBe('sqlite');
    expect(sqlHist.matching).toEqual([run1.runId]);
    expect(sqlHist.linked).toHaveLength(3);

    const sqlHistV2 = await projectHistory(directory, 'a', { genomeId: 'g1', sha256: 'sha-v2' });
    expect(sqlHistV2.matching).toEqual([run2.runId]);

    await runs.deleteRun(run1.runId);
    await workspaceOverview(directory, null, await sessions.listSessions(), runs);
    expect((await projectHistory(directory, 'a', { genomeId: 'g1', sha256: 'sha-v1' })).matching).toEqual([]);
    expect((await repository.health()).inputRows).toBe(1);
  });

  it('supports CLI health and compact commands against a temporary userData directory', async () => {
    const cli = require.resolve('../../scripts/migrate-project-catalog.cjs');
    const jsonOut = JSON.parse((await execFile(process.execPath, [cli, 'health', directory])).stdout);
    expect(jsonOut.backend).toBe('json');
    expect(jsonOut.ok).toBe(true);

    await execFile(process.execPath, [cli, 'enable', directory]);
    const { revisions } = await load();
    const r2 = await patch([change({ ...alpha, name: 'CLI v2' }, revisions.a)]);
    await patch([change({ ...alpha, name: 'CLI v3' }, r2.revisions.a)]);

    const compactOut = JSON.parse((await execFile(process.execPath, [cli, 'compact', directory, '1'])).stdout);
    expect(compactOut).toMatchObject({
      backend: 'sqlite',
      keepRevisions: 1,
      prunedRevisions: 2,
      vacuumed: true,
    });

    const sqlHealthOut = JSON.parse((await execFile(process.execPath, [cli, 'health', directory])).stdout);
    expect(sqlHealthOut).toMatchObject({
      backend: 'sqlite',
      ok: true,
      revisions: 2, // 1 for a + 1 for b
    });
  });
});

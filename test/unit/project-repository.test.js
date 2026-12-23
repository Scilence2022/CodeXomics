import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire, isBuiltin } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { ProjectRepository, readCatalog, readJsonCatalog } = require('../../src/main/project-catalog');
const { switchCatalog } = require('../../src/main/project-catalog-migration');
const { runCatalogDatabase } = require('../../src/main/project-catalog-sqlite');
const {
  listWorkspaceProjects,
  getProjectGenomeEntries,
  workspaceOverview,
} = require('../../src/main/workspace-projects');
const { WorkspaceChatSessionStore } = require('../../src/main/workspace-chat-session-store');
const { AnalysisRunStore } = require('../../src/main/analysis-run-store');

describe.runIf(isBuiltin('node:sqlite'))('ProjectRepository backend switching', () => {
  let directory;
  let repository;
  let database;
  let original;
  let file;
  const load = () => repository.load(fs.writeFile, name => fs.readFile(name));
  const patch = (changes, recent = null, manifest = null, publish = fs.writeFile) =>
    repository.patch({ changes, recent, manifest }, fs.writeFile, publish);
  const change = (project, expected) => ({ id: project.id, project, expected });
  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-repository-'));
    file = path.join(directory, 'projects.json');
    original = {
      id: 'a',
      name: 'Alpha',
      dataFolderPath: directory,
      projectFilePath: path.join(directory, 'a.GAI'),
      files: [{ path: 'one.fa' }],
    };
    await fs.writeFile(file, JSON.stringify({ catalogGeneration: 'old', projects: { a: original }, custom: 7 }));
    await fs.writeFile(path.join(directory, 'recent-projects.json'), JSON.stringify({ generation: 'old', ids: ['a'] }));
    repository = new ProjectRepository(directory);
    ({ database } = await switchCatalog(directory, 'enable'));
  });
  afterEach(async () => fs.rm(directory, { recursive: true, force: true }));

  it('routes updates, recent visits, member lookup and downgrade through the same catalog', async () => {
    await expect(readJsonCatalog(directory)).rejects.toThrow(/Invalid project catalog/);
    const { backend, revisions } = await load();
    expect(backend).toBe('sqlite');
    const beta = { id: 'b', name: 'Beta', files: [], hasUnsavedChanges: true };
    const renamed = { ...original, name: 'New' };
    const result = await patch([change(renamed, revisions.a), change(beta, null)], { touch: ['b'] });
    expect(result.recentProjects).toEqual(['b', 'a']);
    await expect(
      patch([change({ ...beta, name: 'lost' }, result.revisions.b), change(original, revisions.a)])
    ).rejects.toThrow(/changed elsewhere/);
    expect((await readCatalog(directory)).projects.b.name).toBe('Beta');
    await patch([], { touch: ['a'] });
    expect((await load()).revisions).toEqual(result.revisions);
    const refs = await listWorkspaceProjects(directory);
    expect(refs.map(p => p.name)).toEqual(['Beta', 'New']);
    expect(JSON.stringify(refs)).not.toContain(directory);
    expect((await getProjectGenomeEntries(directory, 'a')).entries[0].filePath).toBe(path.join(directory, 'one.fa'));
    await switchCatalog(directory, 'disable');
    expect((await load()).backend).toBe('json');
    expect(await readJsonCatalog(directory)).toMatchObject({
      custom: 7,
      projects: { a: renamed, b: beta },
      recentProjects: ['a', 'b'],
    });
    await switchCatalog(directory, 'enable');
    await expect(patch([change(original, result.revisions.a)])).rejects.toThrow(/changed elsewhere/);
  });

  it('recovers a published Save As only after checking exact bytes and the staged version', async () => {
    const { revisions } = await load();
    const target = path.join(directory, 'new.GAI');
    const publish = vi.fn(async () => {
      throw new Error('interrupted');
    });
    const manifest = { id: 'a', content: '文档', destination: target, createOnly: true };
    const result = await patch([change(original, revisions.a)], null, manifest, publish);
    expect(result.success).toBe(false);
    expect(publish).toHaveBeenCalledWith(target, '文档', true);
    await fs.writeFile(target, '其他');
    expect((await load()).catalog.projects.a).toMatchObject({
      hasUnsavedChanges: true,
      projectFilePath: original.projectFilePath,
    });
    await expect(switchCatalog(directory, 'disable')).rejects.toThrow(/pending/);
    await fs.writeFile(target, '文档');
    const denied = await repository.load(fs.writeFile, async () => {
      throw new Error('denied');
    });
    expect(denied.catalog.pendingManifestSaves).toHaveLength(1);
    const recovered = await load();
    expect(recovered.catalog.projects.a).toMatchObject({
      projectFilePath: target,
      xmlFileName: 'new.GAI',
      hasUnsavedChanges: false,
    });
    expect(recovered.catalog.pendingManifestSaves).toBeUndefined();
    await expect(patch([change(original, revisions.a)], null, manifest, publish)).rejects.toThrow(/changed elsewhere/);
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('reconciles current session and run links without carrying archived content into the catalog', async () => {
    const sessions = new WorkspaceChatSessionStore({ storageFilePath: path.join(directory, 'sessions.json') });
    const runs = new AnalysisRunStore({ storageFilePath: path.join(directory, 'runs.json') });
    const session = await sessions.saveSession({
      messages: [{ sender: 'user', message: 'secret' }],
      projects: [{ id: 'a', name: 'Alpha' }],
    });
    const run = await runs.saveRun({ projectIds: ['a', 'removed'], conversationId: session.id });
    const overview = async () => workspaceOverview(directory, null, await sessions.listSessions(), runs);
    const first = await overview();
    expect(first.counts).toContainEqual({ id: 'removed', kind: 'run', total: 1 });
    expect(JSON.stringify(first)).not.toContain('secret');
    const links = async () =>
      (await runCatalogDatabase(database, { action: 'history', id: 'a', genomeId: 'g', sha256: 's' })).linked;
    expect(await links()).toHaveLength(2);
    await sessions.saveSession({
      id: session.id,
      expectedRevision: session.revision,
      messages: session.messages,
      projects: [],
    });
    await overview();
    expect(await links()).toEqual([{ kind: 'run', record_id: run.runId }]);
    await runs.deleteRun(run.runId);
    expect((await overview()).counts).toEqual([]);
    expect(await links()).toEqual([]);
  });

  it('blocks unexpected legacy writes and never silently creates a replacement database', async () => {
    const pointer = await fs.readFile(file);
    await fs.writeFile(file, '{"projects":{}}');
    await expect(patch([], { clear: true })).rejects.toThrow(/Legacy/);
    await expect(switchCatalog(directory, 'disable')).rejects.toThrow(/Legacy/);
    await fs.writeFile(file, pointer);
    const db = path.join(database, 'workspace.sqlite');
    await fs.unlink(db);
    await expect(load()).rejects.toThrow();
    await expect(fs.stat(db)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('resumes an interrupted pointer publication and rejects unrelated changes', async () => {
    const route = path.join(directory, 'workspace-storage', 'catalog-route.json');
    const state = JSON.parse(await fs.readFile(route, 'utf8'));
    await fs.writeFile(route, JSON.stringify({ ...state, phase: 'enable' }));
    await expect(load()).rejects.toThrow(/Interrupted/);
    await fs.writeFile(file, 'unrelated');
    await expect(switchCatalog(directory, 'resume')).rejects.toThrow(/changed/);
    await fs.copyFile(path.join(database, 'original', 'projects.json'), file);
    await switchCatalog(directory, 'resume');
    expect((await load()).backend).toBe('sqlite');
  });
});

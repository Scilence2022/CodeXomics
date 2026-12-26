import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { genomeSourceId } from '../../src/main/genome-source';
import {
  listWorkspaceProjects,
  readRecentProjectIds,
  resolveMostRecentProjectId,
  touchRecentProject,
} from '../../src/main/workspace-projects';
import { WorkspaceChatSessionStore } from '../../src/main/workspace-chat-session-store';

describe('workspace project associations', () => {
  let dir;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cx-projects-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('uses saved project IDs and matches declared sources without opening them or exposing paths', async () => {
    expect(await listWorkspaceProjects(dir)).toEqual([]);
    const project = {
      name: 'Same name',
      dataFolderPath: dir,
      files: [
        { path: 'fixture.fa' },
        { absolutePath: join(dir, 'fixture.fa') },
        { path: '../outside.fa' },
        { path: 'other.txt' },
        { path: 'nested/other.gbk.gz' },
        null,
      ],
    };
    await writeFile(
      join(dir, 'projects.json'),
      JSON.stringify({
        projects: {
          first: project,
          second: { ...project, dataFolderPath: join(dir, 'second'), files: [{ path: 'fixture.fa' }] },
        },
      })
    );
    expect(await listWorkspaceProjects(dir)).toEqual([
      {
        id: 'first',
        name: 'Same name',
        genomeIds: [genomeSourceId(join(dir, 'fixture.fa')), genomeSourceId(join(dir, 'nested/other.gbk.gz'))],
      },
      { id: 'second', name: 'Same name', genomeIds: [genomeSourceId(join(dir, 'second/fixture.fa'))] },
    ]);
  });

  it('keeps only project references across conflict copies and allows unlinking without deleting history', async () => {
    const storageFilePath = join(dir, 'sessions.json');
    const store = new WorkspaceChatSessionStore({ storageFilePath });
    const messages = [{ sender: 'user', message: 'A note' }];
    const ref = { id: 'a', name: 'First' };
    const other = { id: 'b', name: 'Other' };
    const original = await store.saveSession({ messages, projects: [null, ref, { ...ref, absolutePath: dir }, other] });
    expect(original.projects).toEqual([ref, other]);
    const copy = await store.saveSession({ id: original.id, expectedRevision: 0, messages, projects: [other] });
    expect(copy.projects).toEqual([other]);
    const reopened = new WorkspaceChatSessionStore({ storageFilePath });
    const unlinked = await reopened.saveSession({ id: original.id, expectedRevision: 1, messages, projects: [] });
    expect(unlinked.projects).toEqual([]);
    expect(unlinked.messages[0].message).toBe('A note');
    expect((await reopened.getSession(copy.id)).projects).toEqual([other]);
    expect(await readFile(storageFilePath, 'utf8')).not.toContain('absolutePath');
  });

  it('resolves the most recently worked-on project from catalog recency and falls back to recent chat sessions', async () => {
    const projectsData = {
      catalogGeneration: 'gen-1',
      projects: {
        alpha: { id: 'alpha', name: 'Alpha', dataFolderPath: dir, files: [] },
        beta: { id: 'beta', name: 'Beta', dataFolderPath: dir, files: [] },
      },
      recentProjects: ['alpha'],
    };
    await writeFile(join(dir, 'projects.json'), JSON.stringify(projectsData));
    await writeFile(
      join(dir, 'recent-projects.json'),
      JSON.stringify({ generation: 'gen-1', ids: ['deleted', 'beta', 'alpha'] })
    );

    const summaries = await listWorkspaceProjects(dir);
    expect(await readRecentProjectIds(dir)).toEqual(['beta', 'alpha']);
    expect(await resolveMostRecentProjectId(dir, summaries)).toBe('beta');

    // Touching alpha promotes it to the top of recentProjects
    expect(await touchRecentProject(dir, 'alpha')).toBe(true);
    expect(await readRecentProjectIds(dir)).toEqual(['alpha', 'beta']);
    expect(await resolveMostRecentProjectId(dir, summaries)).toBe('alpha');

    // Touching an unregistered project fails gracefully without corrupting recency
    expect(await touchRecentProject(dir, 'nonexistent')).toBe(false);
    expect(await readRecentProjectIds(dir)).toEqual(['alpha', 'beta']);

    // When catalog recency is empty, fall back to the latest Workspace Chat session's linked project
    await writeFile(
      join(dir, 'projects.json'),
      JSON.stringify({ projects: projectsData.projects, recentProjects: [] })
    );
    await rm(join(dir, 'recent-projects.json'), { force: true });
    const store = new WorkspaceChatSessionStore({ storageFilePath: join(dir, 'sessions.json') });
    await store.saveSession({
      messages: [{ sender: 'user', message: 'older' }],
      projects: [{ id: 'alpha', name: 'Alpha' }],
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    await store.saveSession({
      messages: [{ sender: 'user', message: 'newer' }],
      projects: [{ id: 'beta', name: 'Beta' }],
    });

    expect(await resolveMostRecentProjectId(dir, summaries, store)).toBe('beta');

    // When neither recency nor sessions reference a valid project, return null
    const emptyStore = new WorkspaceChatSessionStore({ storageFilePath: join(dir, 'empty-sessions.json') });
    expect(await resolveMostRecentProjectId(dir, summaries, emptyStore)).toBeNull();
  });
});

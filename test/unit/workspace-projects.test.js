import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { genomeSourceId } from '../../src/main/genome-source';
import { listWorkspaceProjects } from '../../src/main/workspace-projects';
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
});

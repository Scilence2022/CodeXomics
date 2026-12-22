import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readCatalog, patchCatalog, revisions } from '../../src/main/project-catalog';
import ProjectUtils from '../../src/renderer/modules/ProjectUtils';
import ProjectXMLHandler from '../../src/renderer/modules/ProjectXMLHandler';

describe('Project catalog operations', () => {
  let dir;
  let file;
  let projects;
  let versions;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-projects-'));
    file = path.join(dir, 'projects.json');
    projects = { a: { id: 'a', name: 'Alpha' }, b: { id: 'b', name: 'Beta' }, c: { id: 'c', name: 'Gamma' } };
    versions = revisions(projects);
    await fs.writeFile(file, JSON.stringify({ projects, recentProjects: ['c', 'a'] }));
  });
  afterEach(async () => fs.rm(dir, { recursive: true, force: true }));

  const change = (id, project) => ({ id, project, expected: versions[id] });
  const save = (changes, recent) => patchCatalog(dir, { changes, recent }, fs.writeFile);

  it('selects without rewriting the catalog, changing another name or restoring removed records', async () => {
    const renamed = { ...projects.a, name: 'Revised' };
    await save([change('a', renamed), change('c', null)]);
    const before = await fs.readFile(file, 'utf8');
    await save([], { touch: ['b'] });
    expect(await fs.readFile(file, 'utf8')).toBe(before);
    expect(await readCatalog(dir)).toMatchObject({ projects: { a: renamed }, recentProjects: ['b', 'a'] });
    await expect(save([], { touch: ['c'] })).rejects.toThrow(/no longer registered/);
    await save([], { clear: true });
    await save([change('b', { ...projects.b, name: 'New' })]);
    expect((await readCatalog(dir)).recentProjects).toEqual([]);
    expect((await readCatalog(dir)).projects.c).toBeUndefined();
  });

  it('merges concurrent changes to different IDs and rejects stale edits before writing the manifest', async () => {
    await Promise.all(['a', 'b'].map(id => save([change(id, { id, name: 'new ' + id })])));
    const publish = vi.fn();
    await expect(
      patchCatalog(
        dir,
        { changes: [change('a', projects.a)], manifest: { id: 'a', content: 'old' } },
        fs.writeFile,
        publish
      )
    ).rejects.toThrow(/changed elsewhere/);
    expect(publish).not.toHaveBeenCalled();
    expect((await readCatalog(dir)).projects).toMatchObject({ a: { name: 'new a' }, b: { name: 'new b' } });
  });

  it('serializes simultaneous visits and retains only the ten most recent IDs', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => 'item' + i);
    await save(
      ids.map(id => ({ id, expected: null, project: { id, name: id } })),
      { touch: ids }
    );
    expect((await readCatalog(dir)).recentProjects).toEqual(ids.slice(-10).reverse());
    await Promise.all(['a', 'b'].map(id => save([], { touch: [id] })));
    expect((await readCatalog(dir)).recentProjects.slice(0, 2).sort()).toEqual(['a', 'b']);
  });

  it('does not replace a malformed catalog', async () => {
    await fs.writeFile(file, 'broken');
    await expect(save([change('a', null)])).rejects.toThrow();
    expect(await fs.readFile(file, 'utf8')).toBe('broken');
  });
});

it('relocates proven internal members across platforms without moving external or ambiguous references', () => {
  const files = [
    { path: 'data/a.fa', absolutePath: 'C:\\before\\data\\a.fa' },
    { path: 'C:\\before\\copy.fa', locationKind: 'internal' },
    { path: 'C:\\before\\link.fa', locationKind: 'external' },
    { path: 'other.fa', absolutePath: '/elsewhere/other.fa' },
    { path: '../outside.fa', absolutePath: 'C:\\before\\..\\outside.fa' },
  ].map((file, i) => ({ ...file, id: String(i), name: 'file' + i }));
  const xml = new ProjectXMLHandler();
  const project = xml.xmlToProject(xml.projectToXML({ id: 'p', name: 'test', files }));
  project.dataFolderPath = '/after';
  ProjectUtils.relocateMembers(project, 'C:\\before');
  expect(project.files).toMatchObject([
    { id: '0', path: 'data/a.fa', absolutePath: '/after/data/a.fa' },
    { id: '1', path: 'copy.fa', absolutePath: '/after/copy.fa' },
    files[2],
    files[3],
    files[4],
  ]);
});

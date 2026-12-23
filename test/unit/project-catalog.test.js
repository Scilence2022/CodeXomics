import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readCatalog, recoverCatalog, patchCatalog, revisions } from '../../src/main/project-catalog';
import { exportPreviousCatalog } from '../../src/main/project-catalog-backup';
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

  it('exports a verified previous snapshot including visits and refuses overwrite or tampering', async () => {
    await save([], { touch: ['b'] });
    const before = await readCatalog(dir);
    await save([change('a', null)]);
    const output = path.join(dir, 'recovered.json');
    await exportPreviousCatalog(dir, output);
    expect(JSON.parse(await fs.readFile(output, 'utf8'))).toMatchObject(before);
    await expect(exportPreviousCatalog(dir, file)).rejects.toMatchObject({ code: 'EEXIST' });
    expect((await readCatalog(dir)).projects.a).toBeUndefined();
    const backup = path.join(dir, 'workspace-storage', 'projects.previous.json');
    const bytes = await fs.readFile(backup, 'utf8');
    await fs.writeFile(backup, bytes.replace('Alpha', 'Omega'));
    await expect(exportPreviousCatalog(dir, output + '.new')).rejects.toThrow('Invalid project catalog backup');
    await expect(fs.stat(output + '.new')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('stops before publication if the storage folder is redirected', async () => {
    const target = path.join(dir, 'other');
    await fs.mkdir(target, { mode: 0o700 });
    await fs.symlink(target, path.join(dir, 'workspace-storage'), 'junction');
    const publish = vi.fn();
    await expect(
      patchCatalog(
        dir,
        {
          changes: [change('a', projects.a)],
          manifest: { id: 'a', content: 'new' },
        },
        fs.writeFile,
        publish
      )
    ).rejects.toThrow(/private workspace/);
    expect(publish).not.toHaveBeenCalled();
    expect(await fs.readdir(target)).toEqual([]);
    expect((await readCatalog(dir)).projects).toEqual(projects);
  });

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

  it('does not publish a manifest without a durable draft', async () => {
    const publish = vi.fn();
    await expect(
      patchCatalog(
        dir,
        { changes: [change('a', projects.a)], manifest: { id: 'a', content: 'edit' } },
        async () => {
          throw new Error('disk full');
        },
        publish
      )
    ).rejects.toThrow('disk full');
    expect(publish).not.toHaveBeenCalled();
    expect((await readCatalog(dir)).projects).toEqual(projects);
  });

  it('recovers only matching published bytes, preserving other edits and offline drafts', async () => {
    const target = path.join(dir, 'Project.GAI');
    const project = { id: 'a', name: 'New', projectFilePath: target, hasUnsavedChanges: false };
    const content = '文档';
    let writes = 0;
    const interrupted = async (...args) => {
      if (++writes === 2) throw new Error('interrupted');
      await fs.writeFile(...args);
    };
    const result = await patchCatalog(
      dir,
      { changes: [change('a', project)], manifest: { id: 'a', content } },
      interrupted,
      fs.writeFile
    );
    expect(result.success).toBe(false);
    const staged = await readCatalog(dir);
    expect(staged.projects.a.hasUnsavedChanges).toBe(true);
    expect(revisions(staged.projects).a).toBe(result.revisions.a);
    await save([change('b', { id: 'b', name: 'Unrelated' })]);
    const offline = await recoverCatalog(dir, fs.writeFile, async () => {
      throw new Error('not authorized');
    });
    expect(offline.projects.a.hasUnsavedChanges).toBe(true);
    const recover = () => recoverCatalog(dir, fs.writeFile, location => fs.readFile(location));
    await fs.writeFile(target, '别的');
    expect((await recover()).projects.a.hasUnsavedChanges).toBe(true);
    expect(await fs.readFile(target, 'utf8')).toBe('别的');
    await fs.writeFile(target, content);
    const restored = await recover();
    expect(restored.projects.a).toEqual(project);
    expect(restored.projects.b.name).toBe('Unrelated');
    expect(restored.pendingManifestSaves).toBeUndefined();
    expect(await recover()).toEqual(restored);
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

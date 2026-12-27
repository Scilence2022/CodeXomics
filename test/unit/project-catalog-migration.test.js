// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire, isBuiltin } from 'node:module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { runCatalogDatabase } = require('../../src/main/project-catalog-sqlite');
const { migrateCatalog, exportCatalog } = require('../../src/main/project-catalog-migration');
const { readCatalog, revisions } = require('../../src/main/project-catalog');

describe.runIf(isBuiltin('node:sqlite'))('offline SQLite catalog migration', () => {
  let source;
  let database;
  let catalog;
  const run = request => runCatalogDatabase(database, request);
  const write = () => fs.writeFile(path.join(source, 'projects.json'), JSON.stringify(catalog, null, 2));
  beforeEach(async () => {
    source = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-offline-'));
    database = path.join(source, 'migration');
    catalog = {
      catalogGeneration: 'g1',
      custom: { preserve: true },
      projects: {
        a: {
          id: 'a',
          files: [{ path: '../external.fa', locationKind: 'reference', extra: 2 }, { path: 'copied.fa' }],
          name: '同名',
          projectFilePath: '/offline/Project.GAI',
        },
        b: { id: 'b', name: '同名', hasUnsavedChanges: true, unknown: [1, 2] },
      },
      recentProjects: ['b'],
    };
    await write();
    await fs.writeFile(path.join(source, 'recent-projects.json'), JSON.stringify({ generation: 'g1', ids: ['a'] }));
  });
  afterEach(async () => fs.rm(source, { recursive: true, force: true }));

  it('copies inputs byte for byte and rotates generations so stale overlays cannot undo SQL visits', async () => {
    const before = await readCatalog(source);
    expect(await migrateCatalog(source, database)).toMatchObject({ projects: 2, members: 2, drafts: 1, recent: 1 });
    for (const name of ['projects.json', 'recent-projects.json']) {
      expect(await fs.readFile(path.join(database, 'original', name))).toEqual(
        await fs.readFile(path.join(source, name))
      );
    }
    const rollback = await readCatalog(path.join(database, 'rollback'));
    expect(rollback.recentProjects).toEqual(['a']);
    expect(revisions(rollback.projects)).toEqual(revisions(before.projects));
    await run({ action: 'touch', id: 'b' });
    const output = path.join(source, 'latest');
    await exportCatalog(database, output);
    await fs.copyFile(path.join(source, 'recent-projects.json'), path.join(output, 'recent-projects.json'));
    expect((await readCatalog(output)).recentProjects).toEqual(['b', 'a']);
    expect(await readCatalog(source)).toEqual(before);
    await expect(migrateCatalog(source, database)).rejects.toMatchObject({ code: 'EEXIST' });
    await expect(exportCatalog(database, source)).rejects.toMatchObject({ code: 'EEXIST' });
  });

  it('commits a complete revision or rolls back the head and all members', async () => {
    await migrateCatalog(source, database);
    const project = { ...catalog.projects.a, hasUnsavedChanges: true, files: [{ path: 'new.fa' }] };
    await expect(
      run({ action: 'save', expected: 1, project: { ...project, files: [...project.files, null] } })
    ).rejects.toThrow(/member/);
    await expect(run({ action: 'revision', id: 'a', version: 2 })).rejects.toThrow(/Missing/);
    expect(await run({ action: 'save', expected: 1, project })).toEqual({ version: 2 });
    await expect(run({ action: 'save', expected: 1, project })).rejects.toThrow(/conflict/);
    expect((await run({ action: 'revision', id: 'a', version: 1 })).project).toEqual(catalog.projects.a);
    const latest = await run({ action: 'export' });
    expect(latest.catalog.projects.a).toEqual(project);
    expect(latest.drafts).toEqual(['a', 'b']);
    expect(latest.catalog.projects.b).toEqual(catalog.projects.b);
  });

  it('keeps removed identities reserved and invalidates stale editors after explicit restoration', async () => {
    await migrateCatalog(source, database);
    const project = { id: 'c', name: 'Draft', files: [{ path: 'original.fa' }] };
    await run({ action: 'create', project });
    await run({ action: 'touch', id: 'c' });
    await run({ action: 'remove', id: 'c', expected: 1 });
    const removed = await run({ action: 'export' });
    expect(removed.catalog.projects.c).toBeUndefined();
    expect(removed.drafts).not.toContain('c');
    expect(removed.catalog.recentProjects).toEqual(['a']);
    expect((await run({ action: 'heads' })).projects).toContainEqual({ id: 'c', version: 1, removed: 1 });
    await expect(run({ action: 'touch', id: 'c' })).rejects.toThrow(/no longer/);
    await expect(run({ action: 'create', project })).rejects.toThrow(/already exists/);
    await expect(run({ action: 'save', project, expected: 1 })).rejects.toThrow(/conflict/);
    expect(await run({ action: 'restore', id: 'c', expected: 1 })).toEqual({ version: 2 });
    await expect(run({ action: 'save', project, expected: 1 })).rejects.toThrow(/conflict/);
    await expect(run({ action: 'remove', id: 'c', expected: 1 })).rejects.toThrow(/conflict/);
    expect((await run({ action: 'export' })).catalog.projects.c).toEqual(project);
  });

  it.each(['pending', 'identity', 'files'])('rejects incompatible %s data without publishing success', async kind => {
    if (kind === 'pending') catalog.pendingManifestSaves = [{ id: 'a' }];
    if (kind === 'identity') catalog.projects.a.id = 'other';
    if (kind === 'files') catalog.projects.b.files = 'bad';
    await write();
    await expect(migrateCatalog(source, database)).rejects.toThrow(/Invalid|pending/);
    await expect(fs.stat(path.join(database, 'verified.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(JSON.parse(await fs.readFile(path.join(source, 'projects.json'), 'utf8'))).toEqual(catalog);
  });

  it('detects damaged member data even when SQLite integrity checks pass', async () => {
    await migrateCatalog(source, database);
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(database, 'workspace.sqlite'));
    try {
      db.exec('DELETE FROM project_files WHERE position=0');
    } finally {
      db.close();
    }
    await expect(run({ action: 'export' })).rejects.toThrow(/checksum/);
  });
});

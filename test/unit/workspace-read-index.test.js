import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire, isBuiltin } from 'node:module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { WorkspaceReadIndex } = require('../../src/main/workspace-read-index');
const { AnalysisRunStore } = require('../../src/main/analysis-run-store');
const { listWorkspaceProjects } = require('../../src/main/workspace-projects');

describe('Workspace read index', () => {
  let directory;
  let index;
  let store;
  let original;
  let storageFilePath;
  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-workspace-index-'));
    storageFilePath = path.join(directory, 'workspace-analysis-runs.json');
    index = new WorkspaceReadIndex(directory);
    store = new AnalysisRunStore({ storageFilePath, readIndex: index });
    original = new AnalysisRunStore({ storageFilePath });
  });
  afterEach(async () => {
    index.close();
    await fs.rm(directory, { recursive: true, force: true });
  });

  it.runIf(isBuiltin('node:sqlite'))(
    'matches filtered archival summaries across replacements, deletion and worker restart',
    async () => {
      expect(await index.query('runs', { limit: 10 })).toEqual([]);
      const run = await original.saveRun({
        projectIds: ['p', 'q'],
        conversationId: 'c',
        genomes: [{ genomeName: 'First' }],
      });
      await original.saveRun({ projectIds: ['p'], conversationId: 'another', genomes: [{ genomeName: 'Second' }] });
      await original.saveRun({ projectIds: ['q'], conversationId: 'c' });
      const filters = [
        {},
        { projectId: 'p' },
        { conversationId: 'c' },
        { projectId: 'p', conversationId: 'c' },
        { limit: 1 },
        { projectId: 'missing' },
      ];
      await Promise.all(
        filters.map(async filter => {
          const expected = await original.listRuns(filter);
          expect(await index.query('runs', { limit: 50, ...filter })).toEqual(expected);
          expect(await store.listRuns(filter)).toEqual(expected);
        })
      );
      await original.deleteRun(run.runId);
      expect(await index.query('runs', { projectId: 'p', conversationId: 'c', limit: 50 })).toEqual([]);
      index.close();
      expect(await index.query('runs', { limit: 50 })).toEqual(await original.listRuns());
      await fs.unlink(storageFilePath);
      expect(await index.query('runs', { limit: 50 })).toEqual([]);
    }
  );

  it.runIf(isBuiltin('node:sqlite'))(
    'updates path-free project references after same-length replacement without caching file access',
    async () => {
      const catalog = path.join(directory, 'projects.json');
      const update = async name => {
        const data = { projects: { p: { name, dataFolderPath: directory, files: [{ path: 'a.fa' }] } } };
        await fs.writeFile(catalog + '.tmp', JSON.stringify(data));
        await fs.rename(catalog + '.tmp', catalog);
      };
      for (const name of ['One', 'Two']) {
        await update(name);
        const result = await index.query('projects');
        expect(result).toEqual(await listWorkspaceProjects(directory));
        expect(result[0].name).toBe(name);
        expect(JSON.stringify(result)).not.toContain(directory);
      }
      await fs.writeFile(catalog, 'invalid');
      await expect(listWorkspaceProjects(directory, index)).rejects.toThrow();
      await update('New');
      expect((await listWorkspaceProjects(directory, index))[0].name).toBe('New');
    }
  );

  it('falls back to the authoritative store if the worker is unavailable and does not hide malformed archives', async () => {
    await original.saveRun({ projectIds: ['p'] });
    index.start = () => {
      throw new Error('unavailable');
    };
    expect(await store.listRuns()).toEqual(await original.listRuns());
    await fs.writeFile(storageFilePath, 'invalid');
    await expect(store.listRuns()).rejects.toThrow();
  });

  it('settles outstanding reads on shutdown', async () => {
    const pending = index.query('projects');
    index.close();
    expect(await pending).toBeNull();
  });
});

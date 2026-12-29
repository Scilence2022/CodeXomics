import { afterEach, expect, it, vi } from 'vitest';
import { createRequire, isBuiltin } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import '../../src/renderer/modules/ProjectManagerWindow';
import ProjectManagerTool from '../../src/renderer/modules/ProjectManagerTool';
import ProjectRegistries from '../../src/renderer/modules/ProjectRegistries';
import ProjectExperiments from '../../src/renderer/modules/ProjectExperiments';
import ProjectXMLHandler from '../../src/renderer/modules/ProjectXMLHandler';

const require = createRequire(import.meta.url);
const { ProjectRepository } = require('../../src/main/project-catalog');
const { switchCatalog } = require('../../src/main/project-catalog-migration');

function fixture() {
  document.body.innerHTML = '<button id="projectExperiments"></button><span id="projectLabRegistriesCount"></span>';
  const project = {
    id: 'a',
    name: 'A',
    samples: [],
    files: [],
    folders: [],
    metadata: {},
    primers: [{ id: 'x' }, { id: 'y' }, { id: 'z' }],
    primerPairs: [
      { id: 'pair', forwardPrimerId: 'y', reversePrimerId: 'x' },
      { id: 'keep', forwardPrimerId: 'y', reversePrimerId: 'z' },
    ],
    constructs: [{ id: 'c', primerIds: ['x', 'y'], primerPairIds: ['pair', 'keep'] }],
    experimentRecords: [
      {
        id: 'r',
        version: 1,
        title: 'First',
        category: 'Record',
        objective: '',
        results: '',
        files: [],
        protocols: [],
        primers: [{ id: 'x', name: 'Historical' }],
      },
    ],
  };
  const manager = { currentProject: project, persistence: {}, persistProjectEdit: vi.fn().mockResolvedValue(true) };
  manager.registries = new ProjectRegistries(manager);
  manager.experiments = new ProjectExperiments(manager);
  const tool = new ProjectManagerTool(manager);
  const call = (action, fields = {}) => tool.execute({ projectId: 'a', action, ...fields });
  return { project, manager, call };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

for (const backend of ['json', 'sqlite']) {
  it.skipIf(backend === 'sqlite' && !isBuiltin('node:sqlite')).each([false, true])(
    'publishes one consistent deletion to ' + backend + ' (manifest=%s)',
    async withManifest => {
      const { project, manager, call } = fixture();
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-delete-'));
      try {
        const xml = new ProjectXMLHandler();
        if (withManifest) project.projectFilePath = path.join(dir, 'Example.prj.GAI');
        await fs.writeFile(
          path.join(dir, 'projects.json'),
          JSON.stringify({ projects: { a: project }, recentProjects: [] })
        );
        if (backend === 'sqlite') await switchCatalog(dir, 'enable');
        const repo = new ProjectRepository(dir);
        const expected = (await repo.load(fs.writeFile, fs.readFile)).revisions.a;
        manager.persistProjectEdit.mockImplementation(async (_, next) => {
          if (manager.persistProjectEdit.mock.calls.length > 1) return false;
          const patch = { changes: [{ id: 'a', project: next, expected }] };
          if (withManifest) patch.manifest = { id: 'a', content: xml.projectToXML(next) };
          return (await repo.patch(patch, fs.writeFile, (file, content) => fs.writeFile(file, content))).success;
        });
        const result = await call('delete_primer', { primerId: 'x' });
        expect(result, result.error).toMatchObject({ success: true });
        expect(manager.persistProjectEdit).toHaveBeenCalledTimes(1);
        const stored = (await new ProjectRepository(dir).read()).projects.a;
        expect(stored.primers.map(p => p.id)).toEqual(['y', 'z']);
        expect(stored.primerPairs.map(p => p.id)).toEqual(['keep']);
        expect(stored.constructs[0]).toMatchObject({ primerIds: ['y'], primerPairIds: ['keep'] });
        expect(stored.experimentRecords[0].primers[0].id).toBe('x');
        if (withManifest) {
          const reopened = xml.xmlToProject(await fs.readFile(project.projectFilePath, 'utf8'));
          for (const key of ['primers', 'primerPairs', 'constructs', 'experimentRecords']) {
            expect(reopened[key]).toEqual(stored[key]);
          }
        }
      } finally {
        await fs.rm(dir, { recursive: true, force: true });
      }
    }
  );
}

it('rolls back every collection on failure and supports retry and direct pair deletion', async () => {
  const { project, manager, call } = fixture();
  const before = JSON.stringify(project);
  manager.persistProjectEdit.mockResolvedValueOnce(false);
  expect((await call('delete_primer', { primerId: 'x' })).success).toBe(false);
  expect(JSON.stringify(project)).toBe(before);
  expect((await call('delete_primer', { primerId: 'x' })).success).toBe(true);
  expect((await call('delete_primer_pair', { primerPairId: 'keep' })).success).toBe(true);
  expect(project.constructs[0].primerPairIds).toEqual([]);
});

it.each([
  ['samples', 'strainId'],
  ['constructs', 'strainId'],
  ['strains', 'parentStrainId'],
])('protects references from %s', async (key, field) => {
  const { project, manager, call } = fixture();
  project.strains = [{ id: 's' }];
  project[key].push({ id: 'dependent', [field]: 's' });
  expect(await call('delete_strain', { strainId: 's' })).toMatchObject({
    success: false,
    error: expect.stringMatching(/referenced/),
  });
  expect(manager.persistProjectEdit).not.toHaveBeenCalled();
  expect(project.strains[0].id).toBe('s');
});

it.each([true, false])('keeps the originating project on a late save (success=%s)', async success => {
  const { manager, call } = fixture();
  manager.persistProjectEdit.mockImplementation(async () => {
    manager.currentProject = { id: 'b', samples: [] };
    return success;
  });
  expect(await call('save_sample', { name: 'S' })).toMatchObject({ success, projectId: 'a', activeProjectId: 'b' });
  expect(document.getElementById('projectLabRegistriesCount').textContent).toBe('');
  expect(manager.currentProject.samples).toEqual([]);
});

it('binds revisions and review to the maximum version without rewriting the original order', async () => {
  const { project, manager, call } = fixture();
  const xml = new ProjectXMLHandler();
  const first = project.experimentRecords[0];
  project.experimentRecords = xml.xmlToProject(
    xml.projectToXML({ ...project, experimentRecords: [{ ...first, version: 3, title: 'Latest' }, first] })
  ).experimentRecords;
  const target = { experimentId: 'r', experimentVersion: 1 };
  expect((await call('list_experiments')).items[0].experimentVersion).toBe(3);
  expect((await call('experiment_history', { experimentId: 'r' })).items.map(r => r.experimentVersion)).toEqual([1, 3]);
  expect((await call('submit_experiment_review', target)).success).toBe(false);
  expect((await call('revise_experiment', { ...target, title: 'Stale' })).success).toBe(false);
  const ui = manager.experiments;
  ui.dialog.showModal = () => {
    ui.dialog.open = true;
  };
  ui.open();
  expect(ui.dialog.textContent).toContain('Latest');
  ui.dialog.open = false;
  manager.persistProjectEdit.mockImplementation(async () => {
    manager.currentProject = { id: 'b' };
    return true;
  });
  expect(await call('revise_experiment', { ...target, experimentVersion: 3, title: 'Next' })).toMatchObject({
    success: true,
    experimentVersion: 4,
    projectId: 'a',
    activeProjectId: 'b',
  });
  expect(project.experimentRecords.map(r => r.version)).toEqual([3, 1, 4]);
});

it('rejects duplicate keys during XML import and before edits to catalog records', async () => {
  const { project, manager, call } = fixture();
  const xml = new ProjectXMLHandler();
  project.experimentRecords.push({ ...project.experimentRecords[0], title: 'Conflicting' });
  const content = xml.projectToXML(project);
  expect(() => xml.xmlToProject(content)).toThrow(/duplicate.*version/i);
  const windowManager = Object.create(window.ProjectManagerWindow.prototype);
  await expect(windowManager.restoreProjectData(project)).rejects.toThrow(/duplicate.*version/i);
  expect(project.id).toBe('a');
  expect((await call('revise_experiment', { experimentId: 'r', experimentVersion: 1, title: 'Changed' })).success).toBe(
    false
  );
  expect(manager.persistProjectEdit).not.toHaveBeenCalled();
});

it('does not open review in another project with the same record ID', async () => {
  const { manager, project, call } = fixture();
  const second = { id: 'b', experimentRecords: [{ ...project.experimentRecords[0] }] };
  const open = vi.spyOn(manager.experiments, 'open');
  manager.persistProjectEdit.mockImplementation(async () => {
    manager.currentProject = second;
    return true;
  });
  expect(await call('submit_experiment_review', { experimentId: 'r', experimentVersion: 1 })).toMatchObject({
    success: true,
    submitted: true,
    projectId: 'a',
    activeProjectId: 'b',
  });
  expect(open).not.toHaveBeenCalled();
  expect(project.experimentRecords[0].submittedAt).toBeTruthy();
  expect(second.experimentRecords[0].submittedAt).toBeUndefined();
});

it('allows deletion when only an archived reference remains', async () => {
  const { project, call } = fixture();
  project.strains = [{ id: 's' }];
  project.experimentRecords[0].strains = [{ id: 's', name: 'Archived' }];
  expect(await call('delete_strain', { strainId: 's' })).toMatchObject({ success: true });
  expect(project.strains).toEqual([]);
  expect(project.experimentRecords[0].strains).toEqual([{ id: 's', name: 'Archived' }]);
});

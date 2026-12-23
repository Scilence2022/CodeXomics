'use strict';

// Isolate two Project Managers and their main-process handlers while sharing a temporary userData.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { runCatalogDatabase } = require('../../src/main/project-catalog-sqlite');
const { JSDOM } = require('jsdom');
const ProjectUtils = require('../../src/renderer/modules/ProjectUtils');
const { listWorkspaceProjects, getProjectGenomeEntries } = require('../../src/main/workspace-projects');

const source = name => fs.readFile(path.join(__dirname, '../../src', name + '.js'), 'utf8');
const noop = () => {};
const quiet = { log: noop, warn: noop, error: console.error };

async function managerFor(directory, dom) {
  const handlers = new Map();
  const main = {
    console: quiet,
    module: { exports: {} },
    require(name) {
      if (name === 'electron') {
        return {
          app: { getPath: () => directory, on: noop },
          ipcMain: { handle: (key, fn) => handlers.set(key, fn), on: noop },
        };
      }
      if (name === './menu-builder' || name === './project-manager-dispatch') return {};
      if (name === './project-catalog') return require('../../src/main/project-catalog');
      if (name === './security-utils') return require('../../src/main/security-utils');
      return require(name);
    },
  };
  vm.runInNewContext(await source('main/project-ipc'), main);
  main.module.exports.registerProjectIpcHandlers({});
  const electronAPI = {};
  for (const key of [
    'scanProjectFolder',
    'loadProjectsData',
    'saveProjectsData',
    'saveProjectFileDirect',
    'loadProjectFile',
    'setActiveProject',
  ]) {
    electronAPI[key] = (...args) => handlers.get(key)({}, ...structuredClone(args));
  }
  electronAPI.patchProjectCatalog = electronAPI.saveProjectsData;
  const renderer = vm.createContext({
    console: quiet,
    window: { electronAPI },
    ProjectUtils,
    document: dom.document,
    DOMParser: dom.DOMParser,
    XMLSerializer: dom.XMLSerializer,
  });
  for (const name of ['ProjectXMLHandler', 'ProjectPersistenceService', 'ProjectManagerWindow']) {
    vm.runInContext(await source('renderer/modules/' + name), renderer);
  }
  const manager = Object.create(renderer.window.ProjectManagerWindow.prototype);
  return Object.assign(manager, {
    xmlHandler: new renderer.window.ProjectXMLHandler(),
    projects: new Map(),
    recentProjects: [],
    selectedFiles: new Set(),
    expandedProjects: new Set(),
    resetProjectSelection: noop,
    renderProjectTree: noop,
    renderProjectContent: noop,
    hideContextMenus: noop,
    updateStatusBar: noop,
    updateSaveButtonState: noop,
    showNotification: noop,
    fileRelationships: new Map(),
    searchIndex: new Map(),
  });
}

async function projectScenario(directory, dom) {
  const first = await managerFor(directory, dom);
  const second = await managerFor(directory, dom);
  const original = path.join(directory, 'original');
  const moved = path.join(directory, 'moved');
  await fs.mkdir(original);
  const projectFilePath = path.join(original, 'Project.GAI');
  const projects = ['a', 'b', 'c'].map(id => ({ id, name: id, files: [], metadata: {} }));
  Object.assign(projects[0], {
    projectFilePath,
    dataFolderPath: original,
    files: [{ id: 'one', name: 'one.fa', path: 'one.fa', absolutePath: path.join(original, 'one.fa') }],
  });
  await fs.writeFile(path.join(original, 'one.fa'), '');
  const catalog = path.join(directory, 'projects.json');
  await fs.writeFile(catalog, JSON.stringify({ projects: Object.fromEntries(projects.map(p => [p.id, p])) }));
  assert(await first.loadProjects());
  assert(await second.loadProjects());
  assert(await first.renameProject('a', 'renamed'));
  first.removeProject(first.projects.get('c'));
  assert(await first.saveProjects());
  const names = async () => (await listWorkspaceProjects(directory)).map(p => p.name).sort();
  const before = await names();
  assert.deepEqual(before, ['b', 'renamed']);
  assert(await second.selectProject('b'));
  const after = await names();
  assert.deepEqual(after, before);
  const onDisk = first.xmlHandler.xmlToProject(await fs.readFile(projectFilePath, 'utf8'));
  assert.equal(onDisk.name, 'renamed');
  await fs.rename(original, moved);
  const reopened = await managerFor(directory, dom);
  assert(await reopened.loadProjects());
  const movedManifest = path.join(moved, 'Project.GAI');
  const { scanned } = await reopened.loadProjectFromFile(movedManifest, { automated: true });
  assert(scanned);
  const { entries } = await getProjectGenomeEntries(directory, 'a');
  const saved = reopened.xmlHandler.xmlToProject(await fs.readFile(movedManifest, 'utf8'));
  assert.equal(saved.files.length, 1);
  assert.deepEqual(
    entries.map(e => e.filePath),
    [path.join(moved, 'one.fa')]
  );
  return {
    beforeSelection: before,
    afterSelection: after,
    savedManifestName: onDisk.name,
    movedFile: path.relative(directory, path.join(moved, 'one.fa')),
    managerLookup: reopened.currentProject.files.map(f => path.relative(directory, reopened.getFileAbsolutePath(f))),
    workspaceLookup: entries.map(entry => path.relative(directory, entry.filePath)),
    savedManifestFileCount: saved.files.length,
  };
}

async function sqlScenario(directory) {
  const call = request => runCatalogDatabase(directory, request);
  const catalog = {
    projects: {
      a: { id: 'a', name: 'Original', projectFilePath: 'Project.GAI', files: [{ id: 'member' }] },
      b: { id: 'b', name: 'Draft', hasUnsavedChanges: true, custom: { preserve: true } },
    },
    recentProjects: ['b', 'a'],
    customVersion: 5,
  };
  await assert.rejects(
    call({ action: 'import', catalog: { projects: { a: catalog.projects.a, b: null } } }),
    /Invalid project/
  );
  await call({
    action: 'import',
    catalog,
    sessions: [{ id: 'chat', projects: [{ id: 'a' }, { id: 'b' }] }],
    runs: [
      {
        runId: 'run',
        projectIds: ['a'],
        inputs: [
          { genomeId: 'g', sourceSha256: 'v1' },
          { genomeId: 'g', sourceSha256: 'v1' },
        ],
      },
    ],
  });
  const restored = await call({ action: 'export' });
  assert.ok(restored.catalog.catalogGeneration);
  assert.deepEqual(restored, {
    catalog: { ...catalog, catalogGeneration: restored.catalog.catalogGeneration },
    drafts: ['b'],
  });
  const matches = await call({ action: 'history', id: 'a', genomeId: 'g', sha256: 'v1' });
  assert.deepEqual(matches.matching, ['run']);
  assert.equal(matches.linked.length, 2);
  assert.deepEqual((await call({ action: 'history', id: 'a', genomeId: 'g', sha256: 'v2' })).matching, []);
  const writes = await Promise.allSettled(
    ['One', 'Two'].map(name => call({ action: 'save', expected: 1, project: { ...catalog.projects.a, name } }))
  );
  assert.equal(writes.filter(r => r.status === 'fulfilled').length, 1);
  assert.match(writes.find(r => r.status === 'rejected').reason.message, /revision conflict/);
  await call({ action: 'touch', id: 'a' });
  const latest = await call({ action: 'export' });
  assert.deepEqual(latest.catalog.recentProjects, ['a', 'b']);
  assert.deepEqual(latest.catalog.projects.b, catalog.projects.b);
  return { drafts: latest.drafts, matchingRuns: matches.matching, conflicts: 1 };
}

async function selectionSizes(directory, dom) {
  const manager = await managerFor(directory, dom);
  const samples = [];
  for (let i = 1; i <= 100; i++) {
    const id = 'p' + i;
    manager.projects.set(id, {
      id,
      name: id,
      metadata: {},
      folders: [],
      files: Array.from({ length: 100 }, (_, n) => ({
        id: 'f' + n,
        name: n + '.fa',
        path: 'data/' + n + '.fa',
        type: 'fasta',
        size: 1024,
        folder: ['data'],
      })),
    });
    if ([1, 10, 100].includes(i)) {
      const file = path.join(directory, 'projects.json');
      await fs.writeFile(file, JSON.stringify({ projects: Object.fromEntries(manager.projects) }, null, 2));
      const before = await fs.readFile(file, 'utf8');
      assert(await manager.loadProjects());
      assert(await manager.selectProject('p1'));
      assert.equal(await fs.readFile(file, 'utf8'), before);
      samples.push({
        projectCount: i,
        recentBytes: (await fs.stat(path.join(directory, 'recent-projects.json'))).size,
      });
    }
  }
  return samples;
}

// Independent processes share the same base versions, as when two windows
// were opened before either change was committed.
async function processScenario(directory) {
  const { readCatalog, revisions } = require('../../src/main/project-catalog');
  const versions = revisions((await readCatalog(directory)).projects);
  const child = `
    const [modulePath,dir,id,name,expected] = process.argv.slice(1);
    const {patchCatalog}=require(modulePath);
    patchCatalog(dir,{changes:[{id,project:{id,name},expected}]},require('node:fs/promises').writeFile)
      .then(()=>console.log('saved'),error=>{
        if(!error.message.includes('changed elsewhere')) throw error;
        console.log('conflict');
      });
  `;
  const save = async (id, name) => {
    const result = await execFile(process.execPath, [
      '-e',
      child,
      require.resolve('../../src/main/project-catalog'),
      directory,
      id,
      name,
      versions[id],
    ]);
    return result.stdout.trim();
  };
  const outcomes = await Promise.all([save('p1', 'First'), save('p1', 'Second'), save('p2', 'Independent')]);
  assert.deepEqual(outcomes.slice(0, 2).sort(), ['conflict', 'saved']);
  assert.equal(outcomes[2], 'saved');
  const { projects } = await readCatalog(directory);
  assert.equal(projects.p2.name, 'Independent');
  assert.equal(projects.p1.name, outcomes[0] === 'saved' ? 'First' : 'Second');
  return outcomes;
}

// Kill just the synthetic child after publishing its manifest. This also
// exercises immediate restart with a stale cross-process catalog lock.
async function crashScenario(directory, dom) {
  const root = path.join(directory, 'recovery');
  await fs.mkdir(root);
  const projectFilePath = path.join(root, 'Project.GAI');
  const original = { id: 'p', name: 'Before', projectFilePath };
  await fs.writeFile(path.join(root, 'projects.json'), JSON.stringify({ projects: { p: original } }));
  const child = `
    const [modulePath,dir] = process.argv.slice(1);
    const {readCatalog,patchCatalog,revisions}=require(modulePath);
    const fs=require('node:fs/promises');
    (async ()=>{
      const {projects}=await readCatalog(dir);
      const change={id:'p',expected:revisions(projects).p,project:{...projects.p,name:'After',hasUnsavedChanges:false}};
      await patchCatalog(dir,{changes:[change],manifest:{id:'p',content:'after'}},fs.writeFile,async (target,text)=>{
        await fs.writeFile(target,text);
        process.kill(process.pid,'SIGKILL');
      });
    })().catch(error=>{console.error(error);process.exitCode=1;});
  `;
  await assert.rejects(
    execFile(process.execPath, ['-e', child, require.resolve('../../src/main/project-catalog'), root])
  );
  const { readCatalog } = require('../../src/main/project-catalog');
  const staged = await readCatalog(root);
  assert.equal(staged.projects.p.hasUnsavedChanges, true);
  assert.equal(await fs.readFile(projectFilePath, 'utf8'), 'after');
  const manager = await managerFor(root, dom);
  assert(await manager.loadProjects());
  const restored = await readCatalog(root);
  assert.equal(restored.pendingManifestSaves, undefined);
  assert.equal(restored.projects.p.name, 'After');
  assert.equal(restored.projects.p.hasUnsavedChanges, false);
  return { recovered: true };
}

// Kill just the synthetic child after publishing its manifest while SQLite is
// active, verify concurrent SQLite saves, restart recovery, and clean downgrade.
async function sqliteSwitchScenario(directory, dom) {
  const { switchCatalog } = require('../../src/main/project-catalog-migration');
  const { ProjectRepository, readCatalog, readJsonCatalog } = require('../../src/main/project-catalog');
  const root = path.join(directory, 'sqlite-live');
  await fs.mkdir(root);
  const originalPath = path.join(root, 'Original.GAI');
  const targetPath = path.join(root, 'SavedAs.GAI');
  await fs.writeFile(
    path.join(root, 'projects.json'),
    JSON.stringify({
      projects: {
        p1: { id: 'p1', name: 'Start', projectFilePath: originalPath },
        p2: { id: 'p2', name: 'Other' },
      },
      recentProjects: ['p1'],
    })
  );
  const enabled = await switchCatalog(root, 'enable');
  assert.equal(enabled.backend, 'sqlite');
  const repo = new ProjectRepository(root);
  const initial = await repo.load(fs.writeFile, name => fs.readFile(name));
  assert.equal(initial.backend, 'sqlite');

  // 1. Concurrent independent processes against the active SQLite backend.
  const raceChild = `
    const [modulePath, dir, id, name, expected] = process.argv.slice(1);
    const { patchCatalog } = require(modulePath);
    patchCatalog(dir, { changes: [{ id, project: { id, name }, expected }] }, require('node:fs/promises').writeFile)
      .then(() => console.log('saved'), error => {
        if (!error.message.includes('changed elsewhere')) throw error;
        console.log('conflict');
      });
  `;
  const save = async (id, name) => {
    const result = await execFile(process.execPath, [
      '-e',
      raceChild,
      require.resolve('../../src/main/project-catalog'),
      root,
      id,
      name,
      initial.revisions[id],
    ]);
    return result.stdout.trim();
  };
  const concurrent = await Promise.all([save('p1', 'First'), save('p1', 'Second'), save('p2', 'Independent')]);
  assert.deepEqual(concurrent.slice(0, 2).sort(), ['conflict', 'saved']);
  assert.equal(concurrent[2], 'saved');

  // 2. Crash immediately after writing the Save As .GAI file, before SQLite confirmation.
  const afterRace = await repo.load(fs.writeFile, name => fs.readFile(name));
  const crashChild = `
    const [modulePath, dir, target, expected] = process.argv.slice(1);
    const { readCatalog, patchCatalog } = require(modulePath);
    const fs = require('node:fs/promises');
    (async () => {
      const { projects } = await readCatalog(dir);
      const change = {
        id: 'p1',
        expected,
        project: { ...projects.p1, name: 'AfterCrash', hasUnsavedChanges: false },
      };
      await patchCatalog(
        dir,
        { changes: [change], manifest: { id: 'p1', content: 'saved-as-xml', destination: target, createOnly: true } },
        fs.writeFile,
        async (dest, text) => {
          await fs.writeFile(dest, text);
          process.kill(process.pid, 'SIGKILL');
        }
      );
    })().catch(error => {
      console.error(error);
      process.exitCode = 1;
    });
  `;
  await assert.rejects(
    execFile(process.execPath, [
      '-e',
      crashChild,
      require.resolve('../../src/main/project-catalog'),
      root,
      targetPath,
      afterRace.revisions.p1,
    ])
  );
  const staged = await readCatalog(root);
  assert.equal(staged.projects.p1.hasUnsavedChanges, true);
  assert.equal(await fs.readFile(targetPath, 'utf8'), 'saved-as-xml');
  await assert.rejects(switchCatalog(root, 'disable'), /pending/);

  // 3. Restart recovery via ProjectManagerWindow and clean downgrade back to JSON.
  const manager = await managerFor(root, dom);
  assert(await manager.loadProjects());
  const recovered = await readCatalog(root);
  assert.equal(recovered.pendingManifestSaves, undefined);
  assert.equal(recovered.projects.p1.name, 'AfterCrash');
  assert.equal(recovered.projects.p1.projectFilePath, targetPath);
  assert.equal(recovered.projects.p1.hasUnsavedChanges, false);
  const downgraded = await switchCatalog(root, 'disable');
  assert.equal(downgraded.backend, 'json');
  const jsonCatalog = await readJsonCatalog(root);
  assert.equal(jsonCatalog.projects.p1.name, 'AfterCrash');
  assert.equal(jsonCatalog.projects.p1.projectFilePath, targetPath);
  assert.equal(jsonCatalog.projects.p2.name, 'Independent');
  return { concurrent, recovered: true, downgraded: true };
}

async function main() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-project-probe-'));
  const { window } = new JSDOM();
  try {
    const current = await projectScenario(directory, window);
    const selection = await selectionSizes(directory, window);
    const independentProcesses = await processScenario(directory);
    console.log(
      JSON.stringify(
        {
          electron: process.versions.electron,
          independentProcesses,
          interruptedSave: await crashScenario(directory, window),
          sqliteLive: await sqliteSwitchScenario(directory, window),
          current,
          sqlExample: await sqlScenario(directory),
          selection,
        },
        null,
        2
      )
    );
  } finally {
    window.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

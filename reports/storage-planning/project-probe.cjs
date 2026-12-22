'use strict';

// Isolate two Project Managers and their main-process handlers while sharing a temporary userData.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');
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
      if (name === 'electron')
        return {
          app: { getPath: () => directory, on: noop },
          ipcMain: { handle: (key, fn) => handlers.set(key, fn), on: noop },
        };
      if (name === './menu-builder' || name === './project-manager-dispatch') return {};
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
  const onDisk = first.xmlHandler.xmlToProject(await fs.readFile(projectFilePath, 'utf8'));
  assert.equal(onDisk.name, 'renamed');
  await fs.rename(original, moved);
  const reopened = await managerFor(directory, dom);
  const movedManifest = path.join(moved, 'Project.GAI');
  const { scanned } = await reopened.loadProjectFromFile(movedManifest, { automated: true });
  assert(scanned);
  const { entries } = await getProjectGenomeEntries(directory, 'a');
  const saved = reopened.xmlHandler.xmlToProject(await fs.readFile(movedManifest, 'utf8'));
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

// A narrow counterexample: separate recent-list changes from version-checked record updates.
function sqlScenario(directory) {
  const file = path.join(directory, 'example.sqlite');
  const one = new DatabaseSync(file);
  const two = new DatabaseSync(file);
  try {
    one.exec(`CREATE TABLE catalog (id TEXT PRIMARY KEY, name TEXT, revision INTEGER, removed INTEGER);
      CREATE TABLE recent (id TEXT PRIMARY KEY, touched INTEGER);
      INSERT INTO catalog VALUES ('a','a',1,0),('b','b',1,0),('c','c',1,0);`);
    const edit = db =>
      db.prepare('UPDATE catalog SET name=?, revision=revision+1 WHERE id=? AND revision=? AND removed=0');
    const stale = two.prepare('SELECT revision FROM catalog WHERE id=?').get('a').revision;
    assert.equal(edit(one).run('renamed', 'a', 1).changes, 1);
    one.exec("UPDATE catalog SET removed=1,revision=revision+1 WHERE id='c' AND revision=1");
    const touch = two.prepare('INSERT OR REPLACE INTO recent SELECT id, 1 FROM catalog WHERE id=? AND removed=0');
    assert.equal(touch.run('b').changes, 1);
    assert.equal(touch.run('c').changes, 0);
    const staleWrites = edit(two).run('a', 'a', stale).changes;
    const names = two
      .prepare('SELECT name FROM catalog WHERE removed=0 ORDER BY name')
      .all()
      .map(p => p.name);
    assert.deepEqual(names, ['b', 'renamed']);
    assert.equal(staleWrites, 0);
    return { afterSelection: names, staleWrites };
  } finally {
    two.close();
    one.close();
  }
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
      assert(await manager.selectProject('p1'));
      const { size } = await fs.stat(path.join(directory, 'projects.json'));
      samples.push({ projectCount: i, catalogBytes: size });
    }
  }
  return samples;
}

async function main() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-project-probe-'));
  const { window } = new JSDOM();
  try {
    const current = await projectScenario(directory, window);
    const selection = await selectionSizes(directory, window);
    console.log(
      JSON.stringify(
        { electron: process.versions.electron, current, sqlExample: sqlScenario(directory), selection },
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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { createRequire, isBuiltin } from 'node:module';
import ProjectUtils from '../../src/renderer/modules/ProjectUtils.js';

const require = createRequire(import.meta.url);
const security = require('../../src/main/security-utils');
const readSource = relativePath => fs.readFileSync(new URL(relativePath, import.meta.url), 'utf8');
const mainSource = readSource('../../src/main/project-ipc.js');
const preloadSource = readSource('../../src/preload.js');
const rendererSource = [
  readSource('../../src/renderer/modules/ProjectPersistenceService.js'),
  readSource('../../src/renderer/modules/ProjectManagerWindow.js'),
].join('\n');

describe('Project Manager file import and persistence', () => {
  let workspace;
  let appPaths;
  let window;
  let manager;
  let indicator;
  let choosePaths;
  let writeFailure;
  let handling;
  let frame;
  let mainSender;
  let directoryWatchers;
  let tabDeps;

  beforeEach(() => {
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'codexomics-project-'));
    appPaths = Object.fromEntries(
      ['documents', 'userData', 'downloads', 'temp'].map(name => {
        const folder = path.join(workspace, name);
        fs.mkdirSync(folder);
        return [name, folder];
      })
    );
    const app = { getPath: name => appPaths[name], on: vi.fn() };
    choosePaths = vi.fn();
    writeFailure = null;
    handling = 'copy';
    const ipcHandlers = new Map();
    const testConsole = { ...console, log: vi.fn(), error: vi.fn() };
    frame = { url: pathToFileURL(path.resolve('src/project-manager.html')).href };
    mainSender = {
      id: 1,
      mainFrame: frame,
      once: vi.fn(),
      send: vi.fn(),
      isDestroyed: vi.fn(() => false),
    };
    directoryWatchers = [];
    class FakeProjectDirectoryWatcher {
      constructor(options) {
        Object.assign(this, options);
        this.stop = vi.fn();
        directoryWatchers.push(this);
      }

      async start() {
        return 'recursive';
      }
    }
    const mainContext = {
      __dirname: path.resolve('src/main'),
      Buffer,
      module: { exports: {} },
      console: testConsole,
      require: name => {
        if (name === 'electron') {
          return {
            app,
            dialog: { showOpenDialog: choosePaths, showSaveDialog: choosePaths },
            ipcMain: { handle: (channel, handler) => ipcHandlers.set(channel, handler), on: vi.fn() },
          };
        }
        if (name === 'fs') {
          return {
            ...fs,
            promises: {
              ...fs.promises,
              rename: async (from, to) => {
                if (to === writeFailure) throw new Error('Synthetic metadata replacement failure');
                await fs.promises.rename(from, to);
              },
            },
          };
        }
        if (name === '../renderer/modules/ProjectUtils') return ProjectUtils;
        if (name === '../shared/project-file-opener') return require('../../src/shared/project-file-opener');
        if (name === './workspace-host-manager') return {};
        if (name === './project-defaults') return require('../../src/main/project-defaults');
        if (name === './project-catalog') return require('../../src/main/project-catalog');
        if (name === './security-utils') return security;
        if (name === './menu-builder') return { updateRecentProjectsMenu: vi.fn() };
        if (name === './project-manager-dispatch') return {};
        if (name === './project-directory-watcher') {
          return { ProjectDirectoryWatcher: FakeProjectDirectoryWatcher };
        }
        return require(name);
      },
    };
    vm.runInNewContext(mainSource, mainContext, { filename: 'project-ipc.js' });
    const registry = new Map();
    const { createGenomeFileTabs } = require('../../src/main/genome-file-tabs');
    tabDeps = {
      openGenomeTab: createGenomeFileTabs(registry).open,
      createMenu: vi.fn(),
      createWindow: vi.fn(() => {
        const tab = {
          windowId: 'tab-1',
          webContents: { isLoading: () => false, send: vi.fn() },
          isDestroyed: () => false,
          focus: vi.fn(),
        };
        registry.set(tab.windowId, { window: tab });
        return tab;
      }),
    };
    mainContext.module.exports.registerProjectIpcHandlers(tabDeps);

    window = {};
    vm.runInNewContext(
      preloadSource,
      {
        console: testConsole,
        process,
        require: () => ({
          contextBridge: { exposeInMainWorld: (key, value) => (window[key] = value) },
          ipcRenderer: {
            invoke: async (channel, ...args) =>
              ipcHandlers.get(channel)({ senderFrame: frame, sender: mainSender }, ...structuredClone(args)),
            on: vi.fn(),
            send: vi.fn(),
          },
        }),
      },
      { filename: 'preload.js' }
    );

    indicator = { setAttribute: vi.fn(), textContent: '' };
    vm.runInNewContext(
      rendererSource,
      {
        window,
        ProjectUtils,
        console: testConsole,
        setTimeout,
        clearTimeout,
        document: {
          getElementById: id => (id === 'saveStateIndicator' ? indicator : null),
          querySelector: () => ({ value: handling }),
          querySelectorAll: () => [],
        },
      },
      { filename: 'ProjectManagerWindow.js' }
    );

    manager = Object.create(window.ProjectManagerWindow.prototype);
    Object.assign(manager, {
      currentPath: [],
      projects: new Map(),
      recentProjects: [],
      showModal: vi.fn(),
      showNotification: vi.fn(),
      renderProjectContent: vi.fn(),
      saveProjectAsXML: vi.fn(),
    });
  });

  afterEach(() => {
    security.permissionBroker.clear();
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  it('shares a pending plasmid tab across both project open commands', async () => {
    const file = path.join(appPaths.documents, 'plasmid.gb');
    fs.writeFileSync(file, '');
    const options = { openPlasmidView: true };
    await expect(window.electronAPI.createNewMainWindow(file, options)).resolves.toMatchObject({ reused: false });
    await expect(window.electronAPI.openFileInMainWindow(file)).resolves.toMatchObject({
      reused: true,
      windowId: 'tab-1',
    });
    expect(tabDeps.createWindow).toHaveBeenCalledOnce();
    const tab = tabDeps.createWindow.mock.results[0].value;
    expect(tab.webContents.send).toHaveBeenCalledExactlyOnceWith('load-file', file, options);
    expect(tab.focus).toHaveBeenCalledTimes(2);
  });

  async function createExternalProject() {
    const parent = path.join(workspace, 'external projects');
    fs.mkdirSync(parent);
    choosePaths.mockResolvedValueOnce({ canceled: false, filePaths: [parent] });
    const selection = await window.electronAPI.selectProjectDirectory();
    expect(selection.success).toBe(true);
    const structure = await window.electronAPI.createNewProjectStructure(selection.filePath, 'Original Name');
    expect(structure.success).toBe(true);
    expect(fs.readdirSync(structure.dataFolderPath).sort()).toEqual(
      ProjectUtils.DEFAULT_PROJECT_FOLDERS.map(folder => folder.path[0]).sort()
    );

    const project = {
      id: 'project-a',
      name: 'Renamed Project',
      location: parent,
      dataFolderPath: structure.dataFolderPath,
      files: [],
    };
    manager.currentProject = project;
    manager.projects.set(project.id, project);
    await manager.notifyProjectChange(project);
    return project;
  }

  function chooseInputFile() {
    const sourcePath = path.join(workspace, 'example.txt');
    fs.writeFileSync(sourcePath, 'example data');
    choosePaths.mockResolvedValueOnce({ canceled: false, filePaths: [sourcePath] });
    return sourcePath;
  }

  it('uses the same physical standard directories through the legacy creation endpoint', async () => {
    const parent = appPaths.documents;
    const result = await window.electronAPI.createProjectDirectory(parent, 'Legacy creation');
    expect(result.success).toBe(true);
    expect(fs.readdirSync(result.projectPath).sort()).toEqual(
      ProjectUtils.DEFAULT_PROJECT_FOLDERS.map(folder => folder.path[0]).sort()
    );
  });

  it('bounds text previews on UTF-8 boundaries and leaves binary data out', async () => {
    const target = path.join(appPaths.documents, 'sample.txt');
    fs.writeFileSync(target, 'x'.repeat(4095) + '文' + 'y'.repeat(30000));
    const preview = await window.electronAPI.previewProjectFile(target);
    expect(preview).toMatchObject({ success: true, text: 'x'.repeat(4095), truncated: true, binary: false });
    for (const content of [Buffer.from([0, 1]), Buffer.from([255])]) {
      fs.writeFileSync(target, content);
      expect(await window.electronAPI.previewProjectFile(target)).toMatchObject({
        success: true,
        binary: true,
        text: undefined,
      });
    }
    fs.writeFileSync(target, '');
    expect(await window.electronAPI.previewProjectFile(target)).toMatchObject({
      success: true,
      text: '',
      truncated: false,
    });
  });

  it('restricts preview to regular files in permitted locations and to the manager frame', async () => {
    const outside = path.join(workspace, 'other.txt');
    fs.writeFileSync(outside, 'outside');
    const preview = window.electronAPI.previewProjectFile;
    expect((await preview(outside)).success).toBe(false);
    expect((await preview(appPaths.documents)).success).toBe(false);
    const inside = path.join(appPaths.documents, 'test.txt');
    fs.writeFileSync(inside, 'inside');
    frame.url = pathToFileURL(path.resolve('src/renderer/index.html')).href;
    expect(await preview(inside)).toMatchObject({
      success: false,
      error: expect.stringContaining('Only Project Manager'),
    });
  });

  it('scans complete paths, skipping metadata and linked directories', async () => {
    const { dataFolderPath: root } = await createExternalProject();
    for (const name of ['Project.GAI', 'legacy.prj.gai', 'sample.fa', 'reads/sample.fa', 'reads/other.fa']) {
      fs.writeFileSync(path.join(root, name), 'data');
    }
    fs.symlinkSync(path.join(root, 'reads'), path.join(root, 'alias'), 'junction');
    const result = await window.electronAPI.scanProjectFolder(
      root,
      ['reads/sample.fa', path.join(root, 'reads/other.fa')],
      []
    );
    expect(result.success).toBe(true);
    expect(result.newFiles.map(file => file.path)).toEqual(['sample.fa']);
    expect(result.scannedFiles.map(file => path.relative(root, file.absolutePath)).sort()).toEqual([
      'reads/other.fa',
      'reads/sample.fa',
      'sample.fa',
    ]);
    expect(
      result.scannedFiles.every(file => Number.isInteger(file.size) && !Number.isNaN(Date.parse(file.modified)))
    ).toBe(true);
    expect(result.newFolders.some(folder => folder.name === 'alias')).toBe(false);
  });

  it('watches only an approved project directory through IPC and releases it on stop', async () => {
    const project = await createExternalProject();
    const started = await window.electronAPI.watchProjectDirectory(project.id, project.dataFolderPath);
    expect(started).toMatchObject({ success: true, active: true, projectId: project.id });
    try {
      expect(directoryWatchers).toHaveLength(1);
      expect(directoryWatchers[0].root).toBe(fs.realpathSync(project.dataFolderPath));
      directoryWatchers[0].onChange();
      expect(mainSender.send).toHaveBeenCalledWith('project-directory-changed', {
        projectId: project.id,
        type: 'changed',
      });
      const outside = path.join(workspace, 'outside');
      fs.mkdirSync(outside);
      expect(await window.electronAPI.watchProjectDirectory(project.id, outside)).toMatchObject({ success: false });
    } finally {
      expect(await window.electronAPI.unwatchProjectDirectory()).toMatchObject({ success: true });
      expect(directoryWatchers[0].stop).toHaveBeenCalledOnce();
    }
  });

  it('publishes only one new project copy for concurrent exclusive writes and rejects unapproved paths', async () => {
    const destination = path.join(appPaths.documents, 'export.json');
    const save = window.electronAPI.saveProjectFileDirect;
    const results = await Promise.all(['first', 'second'].map(content => save(destination, content, true)));
    expect(results.map(result => result.success)).toEqual([true, false]);
    expect(fs.readFileSync(destination, 'utf8')).toBe('first');
    expect(fs.readdirSync(appPaths.documents)).toEqual(['export.json']);
    const outside = path.join(workspace, 'outside.json');
    expect(await save(outside, 'denied', true)).toMatchObject({ success: false });
    expect(fs.existsSync(outside)).toBe(false);
  });

  it('preserves an existing backup if atomic replacement fails', async () => {
    const target = path.join(workspace, 'backup.json');
    fs.writeFileSync(target, 'previous');
    choosePaths.mockResolvedValueOnce({ canceled: false, filePath: target });
    writeFailure = target;
    expect(await window.electronAPI.saveFile('backup.json', 'new')).toMatchObject({ success: false });
    expect(fs.readFileSync(target, 'utf8')).toBe('previous');
    expect(choosePaths.mock.calls[0][1].filters[0].extensions).toEqual(['json']);
  });

  it('copies from Add Files into a nested folder under the active custom project and saves its record', async () => {
    const project = await createExternalProject();
    const sourcePath = chooseInputFile();

    await manager.addFiles(['analysis', 'round 1']);
    expect(manager.showModal).toHaveBeenCalledWith('addFilesModal');
    manager.currentPath = ['reads']; // The staged folder, not current navigation, is the destination.
    await manager.processFilesWithOptions();

    const dest = path.join(project.dataFolderPath, 'analysis', 'round 1', 'example.txt');
    expect(fs.readFileSync(dest, 'utf8')).toBe('example data');
    expect(fs.readFileSync(sourcePath, 'utf8')).toBe('example data');
    expect(fs.readdirSync(appPaths.documents)).toEqual([]);
    const stored = await window.electronAPI.loadProjectsData();
    expect(JSON.parse(stored.data).projects[project.id].files).toMatchObject([
      { path: dest, folder: ['analysis', 'round 1'] },
    ]);
    expect(manager.showNotification).toHaveBeenCalledWith('Added 1 file(s) to project', 'success');
  });

  it('creates project folders through IPC and preserves existing files when an import name collides', async () => {
    const project = await createExternalProject();
    const result = await window.electronAPI.createProjectFolder(project.id, 'results');
    expect(result).toMatchObject({ success: true });
    const sourcePath = chooseInputFile();
    const destination = path.join(project.dataFolderPath, 'results', path.basename(sourcePath));
    fs.writeFileSync(destination, 'previous content');

    await manager.addFiles(['results']);
    await manager.processFilesWithOptions();

    expect(fs.readFileSync(destination, 'utf8')).toBe('previous content');
    expect(project.files).toEqual([]);
    expect(manager.showNotification).toHaveBeenCalledWith(
      expect.stringContaining('Failed to copy 1 file(s)'),
      'warning'
    );
  });

  it('does not grant write access merely because a project is selected', async () => {
    const project = await createExternalProject();
    chooseInputFile();
    const unapproved = path.join(workspace, 'other location');
    fs.mkdirSync(unapproved);
    project.dataFolderPath = unapproved;
    await manager.notifyProjectChange(project);

    await manager.addFiles(['results']);
    await manager.processFilesWithOptions();

    expect(fs.readdirSync(unapproved)).toEqual([]);
    expect(manager.showNotification).toHaveBeenCalledWith(
      expect.stringContaining('Failed to copy 1 file(s)'),
      'warning'
    );
  });

  it('keeps Add Files changes in memory after a failed save, without reporting success, and supports retry', async () => {
    const project = await createExternalProject();
    await manager.saveProjects();
    const savedPath = path.join(appPaths.userData, 'projects.json');
    const before = fs.readFileSync(savedPath, 'utf8');
    writeFailure = savedPath;
    handling = 'reference';
    const sourcePath = chooseInputFile();

    await manager.addFiles();
    await manager.processFilesWithOptions();

    expect(project.files).toMatchObject([{ path: sourcePath }]);
    expect(fs.readFileSync(savedPath, 'utf8')).toBe(before);
    expect(fs.readdirSync(appPaths.userData).sort()).toEqual(['projects.json', 'workspace-storage']);
    const folder = path.join(appPaths.userData, 'workspace-storage');
    expect(fs.readdirSync(folder)).toEqual(['projects.previous.json']);
    expect(JSON.parse(fs.readFileSync(path.join(folder, 'projects.previous.json'), 'utf8')).catalog).toEqual(
      JSON.parse(before)
    );
    expect(indicator.textContent).toBe('● Project changes not saved');
    expect(manager.showNotification).toHaveBeenCalledWith(
      expect.stringContaining('Could not save project changes'),
      'error'
    );
    expect(manager.showNotification).not.toHaveBeenCalledWith(expect.anything(), 'success');

    await manager.manualRefreshProjects();
    expect(project.files).toHaveLength(1);

    writeFailure = null;
    await manager.saveCurrentProject();
    expect(indicator.textContent).toBe('');
    expect(JSON.parse(fs.readFileSync(savedPath, 'utf8')).projects[project.id].files[0].path).toBe(sourcePath);
  });

  it('retains the previous project settings on a failed atomic replacement', async () => {
    expect(await window.electronAPI.saveProjectSettings({ sort: 'name' })).toMatchObject({ success: true });
    writeFailure = path.join(appPaths.userData, 'project-settings.json');
    expect(await window.electronAPI.saveProjectSettings({ sort: 'date' })).toMatchObject({ success: false });
    const settings = await window.electronAPI.loadProjectSettings();
    expect(JSON.parse(settings.data)).toEqual({ sort: 'name' });
    expect(fs.readdirSync(appPaths.userData)).toEqual(['project-settings.json']);
  });

  it('copies tracked internal files once and keeps external links and the original manifest intact', async () => {
    const project = await openFileProject();
    manager.defaultProjectsDir = appPaths.documents;
    const source = path.join(project.dataFolderPath, 'reads', 'a.fa');
    fs.writeFileSync(source, 'original');
    const descriptor = path.join(project.dataFolderPath, 'Project.GAI');
    fs.writeFileSync(descriptor, 'original descriptor');
    project.files = [
      { path: 'reads/a.fa', absolutePath: source },
      { path: source, locationKind: 'internal' },
      { path: '/external/data', locationKind: 'external' },
      { path: 'Project.GAI' },
    ];
    expect(manager.getCurrentFolderFiles()).toHaveLength(3);
    const copy = await manager.duplicateProject(project.id, 'Independent');
    const target = path.join(appPaths.documents, 'Independent', 'reads', 'a.fa');
    expect(copy.files.map(file => manager.getFileAbsolutePath(file, copy))).toEqual([target, target, '/external/data']);
    expect(fs.readFileSync(copy.projectFilePath, 'utf8')).toBe('Independent');
    expect(fs.readFileSync(target, 'utf8')).toBe('original');
    fs.writeFileSync(target, 'changed');
    expect(fs.readFileSync(source, 'utf8')).toBe('original');
    expect(fs.readFileSync(descriptor, 'utf8')).toBe('original descriptor');
    await expect(manager.duplicateProject(project.id, 'Independent')).rejects.toThrow(/already exists/);
    expect(fs.readFileSync(target, 'utf8')).toBe('changed');
    expect(project.files).toHaveLength(4);
  });

  it('repairs a missing descriptor exclusively and syncs subsequent changes', async () => {
    const project = await openFileProject();
    delete project.projectFilePath;
    const destination = path.join(project.dataFolderPath, 'Project.GAI');
    expect(await manager.createMissingManifest()).toBe(true);
    expect(project.projectFilePath).toBe(destination);
    project.name = 'Updated';
    expect(await manager.createMissingManifest()).toBe(false);
    expect(fs.readFileSync(destination, 'utf8')).toBe('Renamed Project');
    expect(await manager.saveProjectAndAutoUpdateFile()).toBe(true);
    expect(fs.readFileSync(destination, 'utf8')).toBe('Updated');
  });

  it('rejects traversal and symlinks before creating a copy', async () => {
    const project = await openFileProject();
    const sourceRoot = project.dataFolderPath;
    fs.symlinkSync(appPaths.documents, path.join(sourceRoot, 'outside'), 'junction');
    fs.writeFileSync(path.join(appPaths.documents, 'file'), 'private');
    for (const member of ['../file', 'outside/file', 'Project.GAI']) {
      const result = await window.electronAPI.createNewProjectStructure(appPaths.documents, 'Copy', 'genomics', {
        sourceRoot, members: [member],
      });
      expect(result.success).toBe(false);
    }
    expect(fs.existsSync(path.join(appPaths.documents, 'Copy'))).toBe(false);
  });

  it('restores repeated backups as separate descriptors without reading or moving source data', async () => {
    const original = await openFileProject();
    original.files.push({ path: 'reads/missing.fa', locationKind: 'internal' });
    manager.defaultProjectsDir = appPaths.documents;
    manager.selectProject = vi.fn();
    const name = original.name + ' (Restored)';
    for (const directory of [name, name + ' (2)']) {
      expect(await manager.restoreProjectData(structuredClone(original))).toBe(true);
      const copy = manager.projects.get(manager.recentProjects[0]);
      expect(copy.projectFilePath).toBe(path.join(appPaths.documents, directory, 'Project.GAI'));
      expect(fs.readFileSync(copy.projectFilePath, 'utf8')).toBe(name);
      expect(copy.files[0]).toMatchObject({
        locationKind: 'external',
        path: path.join(original.dataFolderPath, 'reads/missing.fa'),
      });
    }
  });

  it('gives a catalog-only project its own folder and keeps relative handoff references', async () => {
    const project = await openFileProject();
    manager.defaultProjectsDir = appPaths.documents;
    delete project.dataFolderPath;
    delete project.projectFilePath;
    project.files.push({ path: 'reads/missing.fa', locationKind: 'internal' });
    manager.watchProjectDirectory = vi.fn();
    expect(await manager.createMissingManifest()).toBe(true);
    expect(project.dataFolderPath).toBe(path.join(appPaths.documents, project.name));
    expect(manager.getFileAbsolutePath(project.files[0])).toBe(path.join(project.dataFolderPath, 'reads/missing.fa'));
    expect(fs.readFileSync(project.projectFilePath, 'utf8')).toBe(project.name);
    expect(manager.watchProjectDirectory).toHaveBeenCalledWith(project);
  });

  async function openFileProject() {
    const project = await createExternalProject();
    project.projectFilePath = path.join(appPaths.documents, 'old.GAI');
    project.hasUnsavedChanges = true;
    manager.recentProjects = [project.id];
    manager.xmlHandler = { projectToXML: value => value.name };
    delete manager.saveProjectAsXML;
    return project;
  }

  it.runIf(isBuiltin('node:sqlite'))(
    'coordinates SQLite direct and Save As publication across preload, IPC and reopen',
    async () => {
      const { switchCatalog } = require('../../src/main/project-catalog-migration');
      const project = await openFileProject();
      await manager.saveProjects(project);
      await switchCatalog(appPaths.userData, 'enable');
      manager.currentProject = null;
      manager.projects.clear();
      window.electronAPI.updateRecentProjects = vi.fn();
      window.electronAPI.setActiveProject = vi.fn();
      expect(await manager.loadProjects()).toBe(true);
      const loaded = manager.projects.get(project.id);
      manager.currentProject = loaded;
      expect(manager.persistence.backend).toBe('sqlite');
      expect(await manager.saveProjectAsXML(true)).toBe(project.projectFilePath);
      const destination = path.join(appPaths.documents, 'redirected.GAI');
      loaded.name = 'Published';
      choosePaths.mockResolvedValueOnce({ canceled: false, filePath: destination });
      expect(await manager.saveProjectAsXML(false, true)).toBe(destination);
      expect(fs.readFileSync(destination, 'utf8')).toBe('Published');
      expect(fs.readFileSync(project.projectFilePath, 'utf8')).toBe(project.name);
      const response = await window.electronAPI.loadProjectsData();
      expect(JSON.parse(response.data).projects[project.id]).toMatchObject({
        projectFilePath: destination,
        hasUnsavedChanges: false,
      });
      const existing = path.join(appPaths.documents, 'existing.GAI');
      fs.writeFileSync(existing, 'keep');
      expect(await manager.persistence.saveProjectAsXML(false, false, loaded, existing)).toBeNull();
      expect(fs.readFileSync(existing, 'utf8')).toBe('keep');
      expect(loaded.projectFilePath).toBe(destination);
      expect(await manager.saveProjectAsXML(true)).toBe(destination);
      await switchCatalog(appPaths.userData, 'disable');
      expect(
        JSON.parse(fs.readFileSync(path.join(appPaths.userData, 'projects.json'), 'utf8')).projects[project.id]
          .projectFilePath
      ).toBe(destination);
    }
  );

  it.each(['json', 'genomeproj'])('keeps legacy .%s projects readable after autosave', async extension => {
    const project = await openFileProject();
    project.projectFilePath = path.join(appPaths.documents, 'legacy.' + extension);
    expect(await manager.saveProjectAndAutoUpdateFile()).toBe(true);
    const saved = JSON.parse(fs.readFileSync(project.projectFilePath, 'utf8'));
    expect(saved).toMatchObject({ id: project.id, name: project.name, hasUnsavedChanges: false });
  });

  it('preserves the last good file and reports partial autosave failure until retry', async () => {
    const project = await openFileProject();
    fs.writeFileSync(project.projectFilePath, 'previous');
    writeFailure = project.projectFilePath;
    expect(await manager.saveProjectAndAutoUpdateFile()).toBe(false);
    expect(fs.readFileSync(writeFailure, 'utf8')).toBe('previous');
    expect(fs.readdirSync(appPaths.documents)).toEqual(['old.GAI']);
    expect(project.hasUnsavedChanges).toBe(true);
    expect(manager.showNotification).toHaveBeenCalledWith(expect.stringContaining('Synthetic'), 'error');
    writeFailure = null;
    expect(await manager.saveProjectAndAutoUpdateFile()).toBe(true);
    expect(fs.readFileSync(project.projectFilePath, 'utf8')).toBe(project.name);
    expect(project.hasUnsavedChanges).toBe(false);
  });

  it('saves only the originating project and keeps newer edits dirty', async () => {
    const project = await openFileProject();
    const pending = manager.saveProjectAsXML(true);
    manager.markProjectAsModified();
    const other = { name: 'other', hasUnsavedChanges: true, projectFilePath: 'other.GAI' };
    manager.currentProject = other;
    await pending;
    expect(project.hasUnsavedChanges).toBe(true);
    expect(other).toEqual({ name: 'other', hasUnsavedChanges: true, projectFilePath: 'other.GAI' });
  });

  it('uses the selected Save As path for subsequent saves, recent projects and restart', async () => {
    const project = await openFileProject();
    project.filePath = project.projectFilePath;
    const filePath = path.join(appPaths.documents, 'renamed.GAI');
    window.electronAPI.saveProjectFile = vi.fn(async () => ({ success: true, filePath }));
    window.electronAPI.updateRecentProjects = vi.fn();
    window.electronAPI.setActiveProject = vi.fn();
    await manager.saveProjectAs();
    expect(window.electronAPI.updateRecentProjects).toHaveBeenCalledWith([expect.objectContaining({ filePath })]);
    expect(window.electronAPI.setActiveProject).toHaveBeenCalledWith(
      expect.objectContaining({ projectFilePath: filePath })
    );
    const saved = JSON.parse((await window.electronAPI.loadProjectsData()).data).projects[project.id];
    expect(saved).toMatchObject({
      filePath,
      xmlFilePath: filePath,
      projectFilePath: filePath,
      xmlFileName: 'renamed.GAI',
    });
    await manager.saveProjectAsXML(true);
    expect(fs.readFileSync(filePath, 'utf8')).toBe(project.name);
  });

  it('reports a failed project list after a successful file write and retries cleanly', async () => {
    const project = await openFileProject();
    writeFailure = path.join(appPaths.userData, 'projects.json');
    expect(await manager.saveProjectAndAutoUpdateFile()).toBe(false);
    expect(fs.readFileSync(project.projectFilePath, 'utf8')).toBe(project.name);
    expect(indicator.textContent).toBe('● Project changes not saved');
    expect(manager.showNotification).not.toHaveBeenCalledWith(expect.anything(), 'success');

    writeFailure = null;
    await manager.saveCurrentProject();
    expect(indicator.textContent).toBe('');
    const stored = JSON.parse((await window.electronAPI.loadProjectsData()).data);
    expect(stored.projects[project.id].hasUnsavedChanges).toBe(false);
  });

  it('persists an unsaved draft when an existing manifest write fails and lets the owner retry', async () => {
    const project = await openFileProject();
    await manager.saveProjects(project);
    project.name = 'Preserve this edit';
    writeFailure = project.projectFilePath;
    expect(await manager.saveProjectAndAutoUpdateFile(project)).toBe(false);
    const saved = JSON.parse((await window.electronAPI.loadProjectsData()).data);
    expect(saved.projects[project.id]).toMatchObject({ name: project.name, hasUnsavedChanges: true });
    writeFailure = null;
    expect(await manager.saveProjectAndAutoUpdateFile(project)).toBe(true);
    expect(project.hasUnsavedChanges).toBe(false);
  });

  it('checks the loaded catalog version before another manager can replace a manifest', async () => {
    const project = await openFileProject();
    await manager.saveProjects(project);
    const other = Object.assign(Object.create(window.ProjectManagerWindow.prototype), {
      projects: new Map(),
      recentProjects: [],
      xmlHandler: manager.xmlHandler,
      updateSaveButtonState: vi.fn(),
      showNotification: vi.fn(),
    });
    expect(await other.loadProjects()).toBe(true);
    const stale = other.projects.get(project.id);
    project.name = 'Saved by first manager';
    expect(await manager.saveProjectAndAutoUpdateFile(project)).toBe(true);
    stale.name = 'Old snapshot';
    expect(await other.saveProjectAndAutoUpdateFile(stale)).toBe(false);
    expect(stale.hasUnsavedChanges).toBe(true);
    expect(fs.readFileSync(project.projectFilePath, 'utf8')).toBe(project.name);
    expect(JSON.parse((await window.electronAPI.loadProjectsData()).data).projects[project.id].name).toBe(project.name);
  });

  it('serializes writes to the same destination', async () => {
    const project = await openFileProject();
    await Promise.all(
      ['one', 'two', 'three'].map(value => window.electronAPI.saveProjectFileDirect(project.projectFilePath, value))
    );
    expect(fs.readFileSync(project.projectFilePath, 'utf8')).toBe('three');
  });
});

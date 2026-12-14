import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { loadScript } from '../helpers/load-script';
import ChatManager from '../../src/renderer/modules/ChatManager.js';
import ProjectUtils from '../../src/renderer/modules/ProjectUtils.js';
import '../../src/renderer/modules/ProjectPersistenceService.js';
import '../../src/renderer/modules/ProjectManagerWindow.js';
import '../../src/renderer/modules/ProjectManagerTool.js';

const require = createRequire(import.meta.url);
const ToolsIntegrator = require('../../src/mcp-tools/ToolsIntegrator');
const BuiltIns = require('../../tools_registry/builtin_tools_integration');
const { dispatchProjectTool } = require('../../src/main/project-manager-dispatch');
const { projectTool, validateProjectInput } = require('../../src/shared/project-tool');

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Project Manager tool routing', () => {
  it('discovers project requests and dispatches the canonical tool locally from MCP and CLI', async () => {
    const builtIns = new BuiltIns();
    for (const query of ['列出项目并导入文件', 'Rename the selected project', 'Create a subfolder']) {
      expect(builtIns.analyzeBuiltInToolRelevance(query).map(t => t.name)).toContain('manage_project');
    }
    const { exported: Execution } = loadScript('src/renderer/modules/chat/services/ToolExecutionService.js');
    const manager = Object.create(ChatManager.prototype);
    const execution = new Execution({}, manager);
    const projectManagerAction = vi.fn().mockResolvedValue({ success: true, projectId: 'one' });
    vi.stubGlobal('electronAPI', { projectManagerAction });
    const executeToolOnClient = (name, params) =>
      execution.execute(name, params, { executionContext: { source: 'mcp' } });
    const integrator = new ToolsIntegrator({ mode: 'tools', executeToolOnClient });
    expect(integrator.getToolByName('manage_project').parameters).toEqual(projectTool.parameters);
    const parameters = { action: 'list_projects', limit: 2 };
    expect(await integrator.executeTool('manage_project', parameters, 'client')).toMatchObject({ projectId: 'one' });
    for (const source of ['chatbox', 'cli']) {
      await execution.execute('manage_project', parameters, { executionContext: { source } });
    }
    expect(projectManagerAction).toHaveBeenCalledTimes(3);
    for (const [request] of projectManagerAction.mock.calls) {
      expect(request).toEqual({ action: 'manage_project', parameters });
    }
  });

  it('rejects malformed calls before opening a window', async () => {
    const createProjectManagerWindow = vi.fn();
    for (const input of [
      {},
      { action: 'eval' },
      { action: 'state', limit: 101 },
      { action: 'add_files', filePaths: ['../relative'] },
      { action: 'window', windowAction: 'quit' },
      { action: 'replace_names', fileIds: ['a'], query: 'bad', replacement: 'ok' },
      { action: 'delete_file', confirm: true },
      { action: 'set_view', sidebar: 'false' },
    ]) {
      await expect(dispatchProjectTool({ createProjectManagerWindow }, null, input)).rejects.toThrow();
    }
    await expect(
      dispatchProjectTool({ createProjectManagerWindow }, null, { action: 'state' }, Date.now() - 1)
    ).rejects.toThrow('expired');
    expect(createProjectManagerWindow).not.toHaveBeenCalled();
  });

  function fixture() {
    const contents = Object.assign(new EventEmitter(), {
      isLoading: () => false,
      mainFrame: {},
      ipc: new EventEmitter(),
      send: vi.fn(),
    });
    const win = { webContents: contents, isMinimized: () => false, close: vi.fn(), show: vi.fn(), focus: vi.fn() };
    const answer = (id, result, frame = contents.mainFrame) =>
      contents.ipc.emit('project-manager-tool-result', { sender: contents, senderFrame: frame }, id, result);
    return { contents, win, answer };
  }

  it('matches requests to their originating frame and releases listeners on a reply, reload or timeout', async () => {
    vi.useFakeTimers();
    const { contents, win, answer } = fixture();
    const request = () => dispatchProjectTool({}, win, { action: 'state' });
    const pending = request();
    await Promise.resolve();
    const { requestId } = contents.send.mock.calls[0][1];
    answer('wrong-id', { success: true });
    answer(requestId, { success: true }, {});
    answer(requestId, { success: false, error: 'Read failed' });
    await expect(pending).resolves.toEqual({ success: false, error: 'Read failed' });
    const interrupted = request();
    await Promise.resolve();
    contents.emit('did-start-navigation');
    await expect(interrupted).rejects.toThrow('reloaded');
    const expired = expect(request()).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(30000);
    await expired;
    expect(contents.ipc.listenerCount('project-manager-tool-result')).toBe(0);
    expect(contents.listenerCount('destroyed')).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('protects unsaved work and limits layout and launch to supported commands', async () => {
    const { contents, win, answer } = fixture();
    contents.send.mockImplementation((_, request) => answer(request.requestId, { success: true, unsaved: true }));
    await expect(dispatchProjectTool({}, win, { action: 'window', windowAction: 'close' })).rejects.toThrow(
      'Save pending'
    );
    expect(win.close).not.toHaveBeenCalled();
    const deps = { arrangeWindowsSideBySide: vi.fn(), createGenomicDownloadWindow: vi.fn(() => ({ id: 42 })) };
    await dispatchProjectTool(deps, win, { action: 'window', windowAction: 'show' });
    expect(win.focus).toHaveBeenCalled();
    await dispatchProjectTool(deps, win, { action: 'layout', layout: 'side_by_side' });
    expect(deps.arrangeWindowsSideBySide).toHaveBeenCalled();
    expect(await dispatchProjectTool(deps, win, { action: 'launch', target: 'bulk-manager' })).toMatchObject({
      windowId: 42,
    });
    expect(deps.createGenomicDownloadWindow).toHaveBeenCalledWith('bulk-manager');
  });
});

describe('Project Manager tool actions on the live GUI model', () => {
  let m;
  let tool;
  let api;
  let project;
  const ids = { fileIds: ['a'] };
  const projectId = 'one';
  function call(action, input = {}) {
    const args = { action, ...input };
    validateProjectInput(args);
    return tool.execute(args);
  }
  async function ok(action, input) {
    const result = await call(action, input);
    expect(result.success, action + ' ' + result.error).toBe(true);
    return result;
  }

  beforeEach(() => {
    const page = new DOMParser().parseFromString(fs.readFileSync('src/project-manager.html', 'utf8'), 'text/html');
    page.querySelectorAll('script').forEach(script => script.remove());
    document.body.replaceChildren(...page.body.children);
    vi.stubGlobal('ProjectUtils', ProjectUtils);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    api = {
      saveProjectsData: vi.fn().mockResolvedValue({ success: true }),
      setActiveProject: vi.fn().mockResolvedValue(true),
      saveProjectFileDirect: vi.fn(async filePath => ({ success: true, filePath })),
      deletePhysicalFile: vi.fn().mockResolvedValue({ success: true }),
      loadProjectsData: vi.fn().mockResolvedValue({ success: true }),
      scanProjectFolder: vi.fn().mockResolvedValue({ success: true, newFolders: [], newFiles: [] }),
      checkFilesExist: vi.fn().mockResolvedValue({ success: true, results: { '/one/a.txt': true } }),
      getFileInfo: vi.fn(async filePath => ({ success: true, info: { name: path.basename(filePath), size: 12 } })),
    };
    vi.stubGlobal('electronAPI', api);
    vi.spyOn(window.ProjectManagerWindow.prototype, 'initialize').mockResolvedValue();
    m = new window.ProjectManagerWindow();
    m.xmlHandler = { projectToXML: vi.fn(() => '<project/>') };
    m.showNotification = vi.fn();
    project = ProjectUtils.normalizeProject({
      id: projectId,
      name: 'One',
      dataFolderPath: '/one',
      projectFilePath: '/one/Project.GAI',
      folders: [{ name: 'Work', path: ['work'] }],
      files: [
        { id: 'a', name: 'a.txt', folder: [], path: '/one/a.txt', size: 10 },
        { id: 'b', name: 'b.txt', folder: [], path: '/one/b.txt', size: 20 },
      ],
    });
    m.projects.set(projectId, project);
    m.currentProject = project;
    m.recentProjects = [projectId];
    tool = new window.ProjectManagerTool(m);
  });
  afterEach(() => {
    localStorage.clear();
    document.body.replaceChildren();
    document.body.className = '';
  });

  it('uses the active project, paginates, and keeps navigation and nested tree operations visible', async () => {
    expect(await ok('list_projects')).toMatchObject({ total: 1, projectId });
    expect(await ok('list_recent')).toMatchObject({ items: [{ id: projectId }] });
    expect(await ok('list_files', { limit: 1 })).toMatchObject({ total: 2, nextOffset: 1, items: [{ id: 'a' }] });
    await ok('create_folder', { name: 'Results', folder: 'work' });
    await ok('expand', { folder: 'work' });
    await ok('navigate', { folder: 'work/results' });
    await ok('rename_folder', { folder: 'work', name: 'Data' });
    expect((await ok('state')).folder).toBe('data/results');
    expect((await ok('list_folders')).items).toContainEqual(expect.objectContaining({ path: 'data', expanded: true }));
    await ok('collapse', { folder: 'data' });
    await ok('delete_folder', { folder: 'data', projectId });
    expect(project.folders).toEqual([]);
    expect(m.currentPath).toEqual([]);
    await ok('clear_recent');
    expect(m.recentProjects).toEqual([]);
  });

  it('creates and opens projects, writes exclusive copies and restores a detached record', async () => {
    api.getDocumentsPath = vi.fn().mockResolvedValue('/docs');
    api.createNewProjectStructure = vi
      .fn()
      .mockResolvedValue({ success: true, projectFilePath: '/docs/A/Project.GAI', dataFolderPath: '/docs/A' });
    api.saveProjectToSpecificFile = vi.fn().mockResolvedValue({ success: true });
    const created = await ok('create_project', { name: 'A' });
    expect(created.project.name).toBe('A');
    await ok('rename_project', { name: 'Updated' });
    await ok('save');
    const { duplicate } = await ok('duplicate_project', { name: 'Separate' });
    expect(duplicate.projectFilePath).toBeNull();
    await ok('select_project', { projectId: duplicate.id });
    expect((await call('save')).success).toBe(false);
    await ok('save_as', { filePath: '/docs/another.GAI' });
    expect(api.saveProjectFileDirect).toHaveBeenLastCalledWith('/docs/another.GAI', '<project/>', true);
    await ok('export', { filePath: '/docs/copy.xml' });
    await ok('backup', { filePath: '/docs/backup.json' });
    const [, content, exclusive] = api.saveProjectFileDirect.mock.calls.at(-1);
    expect(exclusive).toBe(true);
    await ok('close_project');
    api.loadProjectFile = vi.fn().mockResolvedValue({ success: true, content });
    await ok('open_project', { filePath: '/docs/backup.json' });
    expect((await ok('properties')).project.name).toBe('Separate');
    const restored = await ok('restore', { filePath: '/docs/backup.json' });
    expect(restored.project.projectFilePath).toBeNull();
    expect(restored.projectId).not.toBe(duplicate.id);
    await ok('archive', { projectId: restored.projectId, filePath: '/docs/archive.json' });
    expect(m.projects.has(restored.projectId)).toBe(false);
    await ok('select_project', { projectId });
    await ok('delete_project', { projectId });
    expect(m.projects.has(projectId)).toBe(false);
  });

  it('reuses copy, cut, search, batch edits, duplicate detection and reference removal', async () => {
    await ok('select_all');
    expect(m.selectedFiles.size).toBe(2);
    await ok('clear_selection');
    await ok('select_files', ids);
    await ok('copy');
    await ok('paste', { folder: 'work' });
    await ok('cut', ids);
    await ok('paste', { folder: 'work' });
    expect(project.files[0].folder).toEqual(['work']);
    await ok('rename_file', { ...ids, name: 'note.txt' });
    await ok('duplicate_file', ids);
    await ok('replace_names', { query: '_copy', replacement: '' });
    expect((await ok('find_duplicates')).total).toBe(1);
    expect((await ok('find_files', { query: 'note' })).total).toBe(2);
    await ok('batch_rename', { pattern: 'log-{n}' });
    await ok('move_files', { folder: '/' });
    expect((await ok('list_files', { folder: '/', query: 'log-' })).total).toBe(2);
    expect((await ok('delete_file', { ...ids, projectId })).deletedFromDisk).toBe(false);
    await ok('remove_files', { fileIds: ['b'], projectId });
    expect(api.deletePhysicalFile).not.toHaveBeenCalled();
    expect(project.files).toHaveLength(2);
  });

  it('imports and checks files and reports partial failures', async () => {
    api.copyFileToProject = vi
      .fn()
      .mockResolvedValueOnce({ success: true, newPath: '/one/c.txt' })
      .mockResolvedValueOnce({ success: false, error: 'Exists' });
    expect(await call('add_files', { filePaths: ['/c.txt', '/d.txt'], handling: 'copy' })).toMatchObject({
      success: false,
      error: 'Exists',
      saved: true,
      added: [expect.any(String)],
    });
    expect((await ok('statistics')).statistics.totalFiles).toBe(3);
    expect((await ok('analyze')).classification.others).toBe(3);
    expect((await ok('validate_files')).missing.total).toBe(2);
    expect((await ok('check_integrity')).checked).toBe(3);
    await ok('refresh');
    await ok('organize_by_type');
    await ok('group_by_date');
    await ok('clean_empty_folders');
    api.checkFilesExist.mockResolvedValue({ success: false, error: 'Check failed' });
    expect(await call('validate_files')).toMatchObject({ success: false, error: 'Check failed' });
  });

  it('applies explicit view preferences idempotently and returns help and drafts without sending', async () => {
    const settings = {
      view: 'details',
      sortBy: 'size',
      details: true,
      statistics: false,
      treeDensity: 'ultra',
      query: 'a',
      header: false,
      sidebarWidth: 260,
      showHiddenFiles: true,
      showFileExtensions: false,
    };
    for (let i = 0; i < 2; i++) expect((await ok('set_view', settings)).settings).toMatchObject(settings);
    expect((await ok('state')).settings).toMatchObject(settings);
    await ok('set_view', { header: true, sidebar: false, treeDensity: 'normal', query: '' });
    expect((await ok('set_view', { simpleMode: true })).settings.sidebar).toBe(true);
    for (const topic of projectTool.parameters.properties.topic.enum) {
      expect((await ok('help', { topic })).text.length).toBeGreaterThan(20);
    }
    for (const action of ['draft_feedback', 'draft_issue']) {
      expect(await ok(action, { description: 'Testing' })).toMatchObject({
        sent: false,
        draft: { body: expect.stringContaining('Testing') },
      });
    }
  });

  it('resolves paths for preview, viewer, folder and confirmed external opens', async () => {
    for (const method of ['openFileInMainWindow', 'openFolderInExplorer', 'openFileInExternalEditor']) {
      api[method] = vi.fn().mockResolvedValue({ success: true });
    }
    vi.spyOn(m, 'createPreviewModal');
    await ok('preview_file', ids);
    expect(m.createPreviewModal).toHaveBeenCalled();
    expect(document.getElementById('filePreviewModal')).toBeTruthy();
    await ok('close_preview');
    expect(document.getElementById('filePreviewModal')).toBeNull();
    await ok('open_file', ids);
    expect(api.openFileInMainWindow).toHaveBeenCalledWith('/one/a.txt');
    await ok('reveal_folder', { folder: 'work' });
    expect(api.openFolderInExplorer).toHaveBeenCalledWith('/one/work');
    window.confirm.mockReturnValueOnce(false);
    expect((await call('open_external', ids)).success).toBe(false);
    expect(api.openFileInExternalEditor).not.toHaveBeenCalled();
    await ok('open_external', ids);
    expect(api.openFileInExternalEditor).toHaveBeenCalledWith('/one/a.txt');
  });

  it('rejects stale targets, cancelled or expired deletes and unsuccessful backups', async () => {
    m.selectedFiles.add('b');
    for (const [action, input] of [
      ['delete_project', {}],
      ['delete_file', { projectId }],
      ['remove_files', { projectId, fileIds: ['a', 'missing'] }],
      ['rename_project', { projectId: 'other', name: 'Lost' }],
      ['move_files', { folder: '../outside', ...ids }],
    ]) {
      expect((await call(action, input)).success).toBe(false);
    }
    expect([...m.selectedFiles]).toEqual(['b']);
    expect(window.confirm).not.toHaveBeenCalled();
    window.confirm.mockReturnValueOnce(false);
    expect((await call('delete_file', { projectId, ...ids })).success).toBe(false);
    expect((await tool.execute({ action: 'delete_file', projectId, ...ids }, Date.now() - 1)).success).toBe(false);
    expect(api.deletePhysicalFile).not.toHaveBeenCalled();
    api.saveProjectFileDirect.mockResolvedValueOnce({ success: false, error: 'Cannot write' });
    expect(await call('archive', { projectId, filePath: '/one/archive.json' })).toMatchObject({
      success: false,
      error: 'Cannot write',
    });
    expect(m.currentProject).toBe(project);
    expect(project.files).toHaveLength(2);
    expect((await ok('delete_file', { projectId, ...ids })).deletedFromDisk).toBe(true);
    expect(api.deletePhysicalFile).toHaveBeenCalledWith('/one/a.txt');
  });

  it('blocks edits while the project list is unreadable and allows recovery through refresh', async () => {
    api.loadProjectsData.mockResolvedValueOnce({ success: false, error: 'Read failed' });
    expect((await call('refresh')).success).toBe(false);
    expect(await call('rename_project', { name: 'Lost' })).toMatchObject({
      success: false,
      error: expect.stringContaining('refresh'),
    });
    expect(project.name).toBe('One');
    expect(api.saveProjectsData).not.toHaveBeenCalled();
    await ok('refresh');
    await ok('rename_project', { name: 'Ready' });
    expect(project.name).toBe('Ready');
  });

  it('does not delete after a confirmation crosses the deadline', async () => {
    vi.useFakeTimers();
    const deadline = Date.now() + 100;
    window.confirm.mockImplementationOnce(() => {
      vi.advanceTimersByTime(200);
      return true;
    });
    const result = await tool.execute({ action: 'delete_file', projectId, ...ids }, deadline);
    expect(result.success).toBe(false);
    expect(api.deletePhysicalFile).not.toHaveBeenCalled();
    expect(project.files).toHaveLength(2);
  });

  it('serializes calls until persistence finishes and surfaces failed writes', async () => {
    let finish;
    api.saveProjectFileDirect.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const write = call('rename_file', { ...ids, name: 'after.txt' });
    const next = call('close_project');
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(m.currentProject).toBe(project);
    finish({ success: false, error: 'Disk full' });
    expect((await write).success).toBe(false);
    expect(project.hasUnsavedChanges).toBe(true);
    expect((await next).success).toBe(true);
    expect((await ok('state')).unsaved).toBe(true);
  });
});

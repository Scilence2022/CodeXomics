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
    for (const query of [
      '列出项目并导入文件',
      'Rename the selected project',
      'Create a subfolder',
      '预览选中的文件',
      'List visible files',
      '查看实验记录',
      'List experiments',
    ]) {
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

  it('limits experiment discovery to metadata and requires an exact target for writes', () => {
    const chat = Object.create(ChatManager.prototype);
    for (const action of ['list_experiments', 'experiment_history', 'list_experiment_protocols']) {
      expect(chat.isReadOnlyToolForInformationalRequest('manage_project', { action })).toBe(true);
    }
    for (const action of ['create_experiment', 'revise_experiment', 'submit_experiment_review', 'export_experiment_report']) {
      expect(chat.isReadOnlyToolForInformationalRequest('manage_project', { action })).toBe(false);
    }
    const input = { action: 'revise_experiment', projectId: 'p', experimentId: 'e', experimentVersion: 1 };
    expect(() => validateProjectInput({ ...input, review: 'Approved' })).toThrow();
    expect(() => validateProjectInput({ ...input, experimentVersion: 0 })).toThrow();
    expect(() => validateProjectInput({ ...input, title: 'x'.repeat(161) })).toThrow();
    expect(() => validateProjectInput({ ...input, protocolIds: ['x', 'x'] })).toThrow();
    expect(() => validateProjectInput({ ...input, action: 'experiment_history', results: 'draft' })).toThrow();
  });

  it('describes every registered action without touching a window and enforces the advertised inputs', async () => {
    const describe = options => dispatchProjectTool({}, null, { action: 'describe_actions', ...options });
    const first = await describe({ limit: 20 });
    const second = await describe({ offset: first.nextOffset, limit: 100 });
    const all = [...first.items, ...second.items];
    expect(all.map(item => item.action)).toEqual(projectTool.parameters.properties.action.enum);
    expect(second.nextOffset).toBeNull();
    for (const { action, required, optional } of all) {
      const input = { action };
      for (const key of required) {
        const { type, enum: values } = projectTool.parameters.properties[key];
        input[key] = values?.[0] ?? (type === 'integer' ? 1 : type === 'array' ? ['a'] : 'a');
      }
      expect(() => validateProjectInput(input)).not.toThrow();
      for (const key of required) {
        const missing = { ...input };
        delete missing[key];
        expect(() => validateProjectInput(missing)).toThrow(key);
      }
      for (const key of optional) expect(projectTool.parameters.properties).toHaveProperty(key);
    }
    const detail = await describe({ operation: 'add_files' });
    expect(detail.items[0]).toMatchObject({
      required: ['filePaths'],
      fields: { handling: { enum: ['reference', 'copy'] } },
    });
    await expect(describe({ operation: 'invalid' })).rejects.toThrow('Unknown');
  });

  it('rejects malformed calls before opening a window', async () => {
    const createProjectManagerWindow = vi.fn();
    for (const input of [
      {},
      { action: 'eval' },
      { action: 'state', limit: 5, scope: 'selected' },
      { action: 'state', sortBy: 'modified' },
      { action: 'list_files', sortDirection: 'newest' },
      { action: 'state', limit: 101 },
      { action: 'add_files', filePaths: ['../relative'] },
      { action: 'window', windowAction: 'quit' },
      { action: 'replace_names', fileIds: ['a'], query: 'bad', replacement: 'ok' },
      { action: 'delete_file', confirm: true, projectId: 'a', fileIds: ['b'] },
      { action: 'delete_file', projectId: 'a' },
      { action: 'delete_project' },
      { action: 'add_files' },
      { action: 'list_files', scope: 'unknown' },
      { action: 'list_files', includeText: true },
      { action: 'set_view', sidebar: 'false' },
    ]) {
      await expect(dispatchProjectTool({ createProjectManagerWindow }, null, input)).rejects.toThrow();
    }
    await expect(
      dispatchProjectTool({ createProjectManagerWindow }, null, { action: 'state' }, Date.now() - 1)
    ).rejects.toThrow('expired');
    expect(createProjectManagerWindow).not.toHaveBeenCalled();
  });

  it('tags empty find_files query validation errors as zero-side-effect and points to list_files', () => {
    let caught;
    try {
      validateProjectInput({ action: 'find_files', query: '' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught.message).toContain('list_files');
    expect(caught.errorCode).toBe('INVALID_PROJECT_INPUT');
    expect(caught.phase).toBe('input_validation');
    expect(caught.sideEffectsOccurred).toBe(false);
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

  it('checks the project guard before opening a native download window', async () => {
    const { contents, win, answer } = fixture();
    const deps = { createGenomicDownloadWindow: vi.fn() };
    contents.send.mockImplementation((_, request) => {
      expect(request.parameters).toEqual({ action: 'state', projectId: 'old' });
      answer(request.requestId, { success: false, error: 'Active project changed' });
    });
    expect(
      await dispatchProjectTool(deps, win, { action: 'launch', target: 'bulk-manager', projectId: 'old' })
    ).toMatchObject({ success: false });
    expect(deps.createGenomicDownloadWindow).not.toHaveBeenCalled();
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
    vi.stubGlobal('NotificationService', { confirmAction: vi.fn().mockResolvedValue(true) });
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

  it('creates and opens projects, writes exclusive copies and restores into an independent directory', async () => {
    api.getDocumentsPath = vi.fn().mockResolvedValue('/docs');
    api.createNewProjectStructure = vi
      .fn()
      .mockImplementation(async (dir, name) => ({ success: true, projectFilePath: `${dir}/${name}/Project.GAI`, dataFolderPath: `${dir}/${name}` }));
    api.saveProjectToSpecificFile = vi.fn().mockResolvedValue({ success: true });
    const created = await ok('create_project', { name: 'A' });
    expect(created.project.name).toBe('A');
    await ok('rename_project', { name: 'Updated' });
    await ok('save');
    const { duplicate } = await ok('duplicate_project', { name: 'Separate' });
    expect(duplicate.projectFilePath).toBe('/docs/Separate/Project.GAI');
    await ok('select_project', { projectId: duplicate.id });
    await ok('save');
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
    expect(restored.project.projectFilePath).toBe('/docs/Separate (Restored)/Project.GAI');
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
    window.NotificationService.confirmAction.mockReturnValueOnce(false);
    expect((await call('open_external', ids)).success).toBe(false);
    expect(api.openFileInExternalEditor).not.toHaveBeenCalled();
    await ok('open_external', ids);
    expect(api.openFileInExternalEditor).toHaveBeenCalledWith('/one/a.txt');
  });

  it('reads visible or selected records independently and can narrow the selection', async () => {
    project.files.push({ id: 'c', name: 'a.txt', folder: ['work'], path: 'work/a.txt' });
    await ok('select_files', { fileIds: ['b', 'c'] });
    await ok('set_view', { query: 'a.txt' });
    expect((await ok('list_files', { scope: 'visible' })).items.map(file => file.id)).toEqual(['a']);
    expect((await ok('list_files', { scope: 'selected' })).items.map(file => file.id)).toEqual(['c', 'b']);
    expect((await ok('find_files', { scope: 'selected', query: 'a' })).total).toBe(1);
    expect([...m.selectedFiles]).toEqual(['c']);
    await ok('find_duplicates');
    expect(m.selectedFiles.size).toBe(0);
  });

  it('keeps preview text local unless explicitly requested and confirmed', async () => {
    const text = '<b>Literal text</b>';
    api.previewProjectFile = vi
      .fn()
      .mockResolvedValue({ success: true, text, size: 5000, binary: false, truncated: true });
    const result = await ok('preview_file', ids);
    expect(result.preview).toEqual({ kind: 'text', size: 5000, truncated: true });
    expect(window.NotificationService.confirmAction).not.toHaveBeenCalled();
    expect(document.querySelector('.preview-content b')).toBeNull();
    expect(document.querySelector('.preview-content pre').textContent).toBe(text);
    expect((await ok('state')).previewFileId).toBe('a');
    window.NotificationService.confirmAction.mockReturnValueOnce(false);
    const declined = await call('preview_file', { ...ids, includeText: true });
    expect(declined).toMatchObject({ success: false, canceled: true });
    expect(JSON.stringify(declined)).not.toContain(text);
    expect((await ok('preview_file', { ...ids, includeText: true })).preview.text).toBe(text);
    await ok('close_preview');
    expect((await ok('state')).previewFileId).toBeNull();
  });

  it('rejects missing or stale previews and opens a file in a new genome tab on request', async () => {
    api.previewProjectFile = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'missing' })
      .mockResolvedValue({ success: true, text: 'stale' });
    expect(await call('preview_file', ids)).toMatchObject({ success: false, error: 'missing' });
    api.createNewMainWindow = vi.fn().mockResolvedValue({ success: true, windowId: 'new' });
    expect(await ok('open_file', { ...ids, newWindow: true })).toMatchObject({ requested: true, windowId: 'new' });
    expect(api.createNewMainWindow).toHaveBeenCalledWith('/one/a.txt');
    const pending = m.previewProjectFile(project.files[0]);
    m.currentProject = null;
    await expect(pending).rejects.toThrow('changed');
    expect(document.getElementById('filePreviewModal')).toBeNull();
  });

  it('reports the failed input paths for a partially saved import and accepts empty text files', async () => {
    api.getFileInfo
      .mockResolvedValueOnce({ success: false, error: 'denied' })
      .mockResolvedValueOnce({ success: true, info: { name: 'empty.txt', size: 0, mtime: '2026-01-01' } });
    const result = await call('add_files', { filePaths: ['/denied', '/empty.txt'] });
    expect(result).toMatchObject({ success: false, saved: true, failures: [{ filePath: '/denied', error: 'denied' }] });
    expect(result.added).toHaveLength(1);
    expect((await ok('check_integrity')).issues.items.join(' ')).not.toContain('empty.txt');
  });

  it('rejects stale targets, cancelled or expired deletes and unsuccessful backups', async () => {
    // Renderer still checks destructive targets if invoked without main-process validation.
    expect((await tool.execute({ action: 'delete_project' })).success).toBe(false);
    expect((await tool.execute({ action: 'delete_file', projectId })).success).toBe(false);
    m.selectedFiles.add('b');
    for (const [action, input] of [
      ['remove_files', { projectId, fileIds: ['a', 'missing'] }],
      ['rename_project', { projectId: 'other', name: 'Lost' }],
      ['move_files', { folder: '../outside', ...ids }],
    ]) {
      expect((await call(action, input)).success).toBe(false);
    }
    expect([...m.selectedFiles]).toEqual(['b']);
    expect(window.NotificationService.confirmAction).not.toHaveBeenCalled();
    window.NotificationService.confirmAction.mockReturnValueOnce(false);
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
    window.NotificationService.confirmAction.mockImplementationOnce(() => {
      vi.advanceTimersByTime(200);
      return true;
    });
    const result = await tool.execute({ action: 'delete_file', projectId, ...ids }, deadline);
    expect(result.success).toBe(false);
    expect(api.deletePhysicalFile).not.toHaveBeenCalled();
    expect(project.files).toHaveLength(2);
  });

  it('returns the originating ID and path when the user switches during a file write', async () => {
    project.files[0].path = 'a.txt';
    api.saveProjectFileDirect.mockImplementationOnce(async filePath => {
      m.currentProject = { id: 'other', dataFolderPath: '/other', files: [] };
      return { success: true, filePath };
    });
    expect(await ok('rename_file', { ...ids, name: 'after.txt' })).toMatchObject({
      projectId: 'one',
      activeProjectId: 'other',
      file: { name: 'after.txt', path: '/one/a.txt', selected: false },
    });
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

  it('supports read-only sortBy and sortDirection on list_files and find_files without mutating UI view state', async () => {
    project.files = [
      { id: 'old', name: 'alpha.md', folder: ['work'], path: '/one/work/alpha.md', size: 100, modified: '2026-01-01T00:00:00.000Z' },
      { id: 'mid', name: 'beta.md', folder: ['work'], path: '/one/work/beta.md', size: 500, modified: '2026-06-01T00:00:00.000Z' },
      { id: 'new', name: 'gamma.md', folder: ['work'], path: '/one/work/gamma.md', size: 200, modified: '2026-12-01T00:00:00.000Z' },
    ];
    m.sortBy = 'name';
    m.sortDirection = 'asc';

    // Default direction for modified and size is desc (newest / largest first)
    const byModified = await ok('list_files', { folder: 'work', sortBy: 'modified' });
    expect(byModified.items.map(f => f.id)).toEqual(['new', 'mid', 'old']);

    const byModifiedAsc = await ok('list_files', { folder: 'work', sortBy: 'modified', sortDirection: 'asc' });
    expect(byModifiedAsc.items.map(f => f.id)).toEqual(['old', 'mid', 'new']);

    const bySize = await ok('list_files', { folder: 'work', sortBy: 'size' });
    expect(bySize.items.map(f => f.id)).toEqual(['mid', 'new', 'old']);

    const foundByModified = await ok('find_files', { folder: 'work', query: '.md', sortBy: 'modified' });
    expect(foundByModified.items.map(f => f.id)).toEqual(['new', 'mid', 'old']);

    // UI sort preferences must remain unchanged after read-only list/find calls
    expect(m.sortBy).toBe('name');
    expect(m.sortDirection).toBe('asc');
    expect((await ok('state')).settings).toMatchObject({ sortBy: 'name', sortDirection: 'asc' });

    // set_view can explicitly persist sortDirection
    expect((await ok('set_view', { sortBy: 'modified', sortDirection: 'desc' })).settings).toMatchObject({
      sortBy: 'modified',
      sortDirection: 'desc',
    });
    expect(m.sortBy).toBe('modified');
    expect(m.sortDirection).toBe('desc');
  });

  it('defaults list_files to 12 items and prioritizes canonical source files over generated versioned artifacts on query', async () => {
    const ProjectArtifacts = require('../../src/shared/project-artifacts');
    vi.stubGlobal('ProjectArtifacts', ProjectArtifacts);
    project.files = [];
    for (let i = 1; i <= 15; i++) {
      const ts = 1798499400000 + i * 1000;
      project.files.push({
        id: `art_${i}`,
        name: `pBR322-lysC_Design_${String(i).padStart(2, '0')}__cxv-${ts}-0128d3e9-cst_run_${i}__.gbk`,
        folder: ['plasmids'],
        path: `/one/plasmids/pBR322-lysC_Design_${String(i).padStart(2, '0')}__cxv-${ts}-0128d3e9-cst_run_${i}__.gbk`,
        size: 11000,
      });
    }
    project.files.push({
      id: 'src_pbr322',
      name: 'PBR322.gb',
      folder: ['plasmids'],
      path: '/one/plasmids/PBR322.gb',
      size: 24603,
    });
    project.files.push({
      id: 'src_ecoli',
      name: 'ECOLI.gbk',
      folder: ['genomes'],
      path: '/one/genomes/ECOLI.gbk',
      size: 25894063,
    });

    // Default page size for list_files is 12 (stays inside 10KB tool feedback budget)
    const defaultPage = await ok('list_files');
    expect(defaultPage.total).toBe(17);
    expect(defaultPage.items).toHaveLength(12);
    expect(defaultPage.nextOffset).toBe(12);

    // Query without explicit sortBy ranks exact source file PBR322.gb #1 ahead of pBR322-* versioned artifacts
    const queryPbr = await ok('list_files', { query: 'pBR322' });
    expect(queryPbr.total).toBe(16);
    expect(queryPbr.items[0].id).toBe('src_pbr322');
    expect(queryPbr.items[0].name).toBe('PBR322.gb');

    // Extension query ".gb" surfaces both canonical source files ahead of generated artifacts
    const queryGb = await ok('list_files', { query: '.gb' });
    expect(queryGb.items.slice(0, 2).map(f => f.id)).toEqual(['src_ecoli', 'src_pbr322']);

    // Explicit limit and sortBy continue to behave deterministically
    const explicit = await ok('list_files', { query: 'pBR322', sortBy: 'name', sortDirection: 'asc', limit: 20 });
    expect(explicit.items).toHaveLength(16);
    expect(explicit.nextOffset).toBeNull();
  });
});

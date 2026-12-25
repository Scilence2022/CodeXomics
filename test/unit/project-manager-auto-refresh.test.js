import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ProjectUtils from '../../src/renderer/modules/ProjectUtils.js';
import '../../src/renderer/modules/ProjectPersistenceService.js';
import '../../src/renderer/modules/ProjectManagerWindow.js';

describe('Project Manager automatic refresh', () => {
  let manager;
  let project;
  let api;
  let listener;
  let unsubscribe;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('ProjectUtils', ProjectUtils);
    unsubscribe = vi.fn();
    api = {
      onProjectDirectoryChanged: vi.fn(callback => {
        listener = callback;
        return unsubscribe;
      }),
      watchProjectDirectory: vi.fn().mockResolvedValue({ success: true, active: true, mode: 'recursive' }),
      unwatchProjectDirectory: vi.fn().mockResolvedValue({ success: true }),
      setActiveProject: vi.fn().mockResolvedValue({ success: true }),
    };
    vi.stubGlobal('electronAPI', api);
    vi.spyOn(window.ProjectManagerWindow.prototype, 'initialize').mockResolvedValue();
    manager = new window.ProjectManagerWindow();
    project = ProjectUtils.normalizeProject({
      id: 'project-a',
      name: 'Alpha',
      dataFolderPath: '/alpha',
      folders: [{ name: 'Data', path: ['data'] }],
      files: [
        {
          id: 'file-a',
          name: 'sample.fa',
          path: 'data/sample.fa',
          absolutePath: '/alpha/data/sample.fa',
          folder: ['data'],
          size: 10,
          modified: '2026-01-01T00:00:00.000Z',
        },
      ],
    });
    manager.currentProject = project;
    manager.projects.set(project.id, project);
    manager.projectWatchProjectId = project.id;
    manager.selectedFiles.add('file-a');
    manager.currentPath = ['data'];
    manager.checkFilesExistence = vi.fn().mockResolvedValue();
    manager.scanAndAddNewFiles = vi.fn().mockResolvedValue(true);
    manager.renderProjectTree = vi.fn();
    manager.renderProjectContent = vi.fn();
    manager.updateStatusBar = vi.fn();
    manager.updateSaveButtonState = vi.fn();
    manager.showNotification = vi.fn();
    manager.saveProjectAndAutoUpdateFile = vi.fn().mockResolvedValue(true);
    manager.initializeProjectDirectoryAutoRefresh();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('coalesces filesystem events, preserves navigation and refreshes again on focus', async () => {
    listener({ projectId: 'other-project', type: 'changed' });
    listener({ projectId: project.id, type: 'changed' });
    listener({ projectId: project.id, type: 'changed' });
    await vi.advanceTimersByTimeAsync(449);
    expect(manager.scanAndAddNewFiles).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(manager.checkFilesExistence).toHaveBeenCalledWith(false, { silent: true });
    expect(manager.scanAndAddNewFiles).toHaveBeenCalledWith({ silent: true });
    expect(manager.scanAndAddNewFiles).toHaveBeenCalledOnce();
    expect(manager.currentPath).toEqual(['data']);
    expect([...manager.selectedFiles]).toEqual(['file-a']);
    expect(manager.renderProjectContent).toHaveBeenCalledOnce();
    expect(manager.showNotification).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(450);
    expect(manager.scanAndAddNewFiles).toHaveBeenCalledTimes(2);
  });

  it('serializes scans and runs one trailing refresh when changes arrive during a scan', async () => {
    let finishFirstScan;
    manager.scanAndAddNewFiles
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            finishFirstScan = resolve;
          })
      )
      .mockResolvedValue(true);

    listener({ projectId: project.id, type: 'changed' });
    await vi.advanceTimersByTimeAsync(450);
    expect(manager.scanAndAddNewFiles).toHaveBeenCalledOnce();

    listener({ projectId: project.id, type: 'changed' });
    await vi.advanceTimersByTimeAsync(450);
    expect(manager.scanAndAddNewFiles).toHaveBeenCalledOnce();
    expect(manager.projectRefreshQueued).toBe(true);

    finishFirstScan(true);
    await vi.advanceTimersByTimeAsync(50);
    expect(manager.scanAndAddNewFiles).toHaveBeenCalledTimes(2);
    expect(manager.projectRefreshQueued).toBe(false);
  });

  it('starts watching when the project is selected and releases the watcher on close', async () => {
    await manager.selectProject(project.id, { saveRecent: false });
    expect(api.setActiveProject).toHaveBeenCalledWith(expect.objectContaining({ id: project.id }));
    expect(api.watchProjectDirectory).toHaveBeenCalledWith(project.id, project.dataFolderPath);

    manager.resetProjectSelection = vi.fn();
    await manager.closeCurrentProject(false);
    expect(api.unwatchProjectDirectory).toHaveBeenCalledOnce();
    expect(api.setActiveProject).toHaveBeenCalledWith(null);
    expect(manager.currentProject).toBeNull();
    expect(manager.projectWatchProjectId).toBeNull();

    listener({ projectId: project.id, type: 'changed' });
    await vi.advanceTimersByTimeAsync(500);
    expect(manager.scanAndAddNewFiles).not.toHaveBeenCalled();
  });

  it('updates existing file metadata while discovering a newly generated plasmid', async () => {
    manager.scanAndAddNewFiles = window.ProjectManagerWindow.prototype.scanAndAddNewFiles;
    const modified = '2026-12-26T00:00:00.000Z';
    api.scanProjectFolder = vi.fn().mockResolvedValue({
      success: true,
      newFiles: [
        {
          name: 'pBR322-lysC.gbk',
          path: 'plasmids/pBR322-lysC.gbk',
          absolutePath: '/alpha/plasmids/pBR322-lysC.gbk',
          folder: ['plasmids'],
          size: 5711,
          modified,
        },
      ],
      newFolders: [],
      scannedFiles: [
        { absolutePath: '/alpha/data/sample.fa', size: 20, modified },
        { absolutePath: '/alpha/plasmids/pBR322-lysC.gbk', size: 5711, modified },
      ],
    });

    expect(await manager.scanAndAddNewFiles({ silent: true })).toBe(true);
    expect(project.files).toHaveLength(2);
    expect(project.files[0]).toMatchObject({ size: 20, modified, fileExists: true });
    expect(project.files[1]).toMatchObject({
      name: 'pBR322-lysC.gbk',
      folder: ['plasmids'],
      metadata: { autoDiscovered: true },
    });
    expect(manager.saveProjectAndAutoUpdateFile).toHaveBeenCalledWith(project);
    expect(manager.showNotification).not.toHaveBeenCalled();
  });
});

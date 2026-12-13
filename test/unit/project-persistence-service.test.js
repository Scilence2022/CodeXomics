import { describe, expect, it, vi } from 'vitest';
import ProjectPersistenceService from '../../src/renderer/modules/ProjectPersistenceService.js';

function projectWindow() {
  return { projects: new Map(), recentProjects: [], updateSaveButtonState: vi.fn(), showNotification: vi.fn() };
}

describe('ProjectPersistenceService', () => {
  it('keeps the latest save result when an earlier request fails late', async () => {
    const manager = projectWindow();
    let resolveFirst;
    const first = new Promise(resolve => {
      resolveFirst = resolve;
    });
    const api = { saveProjectsData: vi.fn().mockReturnValueOnce(first).mockResolvedValue({ success: true }) };
    const service = new ProjectPersistenceService(manager, api);
    const pending = service.saveProjects();
    expect(service.projectListSaveState).toBe('pending');
    expect(await service.saveProjects()).toBe(true);
    resolveFirst({ success: false, error: 'old failure' });
    expect(await pending).toBe(false);
    expect(service.projectListSaveState).toBe('saved');
    expect(manager.showNotification).not.toHaveBeenCalled();
  });

  it('restores a legacy Save As destination and resolves recent projects in stored order', async () => {
    const manager = projectWindow();
    const data = JSON.stringify({
      projects: {
        a: { id: 'a', projectFilePath: 'old.GAI', xmlFilePath: 'new.GAI' },
        b: { id: 'b', filePath: 'b.GAI' },
      },
      recentProjects: ['b', 'missing', 'a'],
    });
    const api = { loadProjectsData: async () => ({ success: true, data }), updateRecentProjects: vi.fn() };
    const service = new ProjectPersistenceService(manager, api);
    expect(await service.loadProjects()).toBe(true);
    expect(manager.projects.get('a').projectFilePath).toBe('new.GAI');
    expect(api.updateRecentProjects).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'b', filePath: 'b.GAI' }),
      expect.objectContaining({ id: 'a', filePath: 'new.GAI' }),
    ]);
  });
});

describe('Project list refresh', () => {
  it('keeps the open object and pending edits attached to the next saved list', async () => {
    const manager = projectWindow();
    manager.currentProject = { id: 'a', name: 'Live' };
    manager.projects.set('a', manager.currentProject);
    manager.projects.set('dirty', { id: 'dirty', hasUnsavedChanges: true });
    const api = {
      loadProjectsData: async () => ({
        success: true,
        data: JSON.stringify({
          projects: { a: { name: 'Old' }, b: { name: 'Other' } },
          recentProjects: ['a', 'a', 'missing', 'b'],
        }),
      }),
      saveProjectsData: vi.fn().mockResolvedValue({ success: true }),
    };
    const service = new ProjectPersistenceService(manager, api);
    expect(await service.loadProjects()).toBe(true);
    manager.currentProject.name = 'Edited';
    await service.saveProjects();
    expect(api.saveProjectsData.mock.calls[0][0]).toMatchObject({
      projects: { a: { name: 'Edited' }, dirty: { hasUnsavedChanges: true }, b: { id: 'b' } },
      recentProjects: ['a', 'b'],
    });
  });

  it('discards a read that started before a new save', async () => {
    const manager = projectWindow();
    let finish;
    const service = new ProjectPersistenceService(manager, {
      loadProjectsData: () =>
        new Promise(resolve => {
          finish = resolve;
        }),
      saveProjectsData: async () => ({ success: true }),
    });
    const read = service.loadProjects();
    manager.projects.set('new', { id: 'new' });
    await service.saveProjects();
    finish({ success: true, data: '{"projects":{}}' });
    expect(await read).toBe(false);
    expect(manager.projects.has('new')).toBe(true);
  });

  it('leaves the previous list intact on malformed records', async () => {
    const manager = projectWindow();
    manager.projects.set('a', { id: 'a' });
    const service = new ProjectPersistenceService(manager, {
      loadProjectsData: async () => ({ success: true, data: '{"projects":{"a":null}}' }),
    });
    expect(await service.loadProjects()).toBe(false);
    expect(manager.projects.get('a').id).toBe('a');
  });
});

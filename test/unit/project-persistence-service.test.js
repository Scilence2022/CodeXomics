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

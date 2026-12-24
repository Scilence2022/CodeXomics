import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

describe('Project Manager persistent record domains', () => {
  it('labels memory and knowledge separately and never displays memory in the knowledge list', async () => {
    const dom = new JSDOM(await fs.readFile(path.resolve(__dirname, '../../src/project-manager.html'), 'utf8'));
    const memory = { id: 'm', category: 'preference', content: 'Use compact summaries' };
    const knowledge = { id: 'k', category: 'literature', title: 'Reference note', content: 'Reviewed source' };
    const api = {
      listLongTermMemories: vi.fn(async options => ({
        success: true,
        memories: options.domain === 'memory' ? [memory] : options.domain === 'knowledge' ? [knowledge] : [],
      })),
      searchLongTermMemories: vi.fn(async options => ({
        success: true,
        memories: options.domain === 'knowledge' ? [knowledge] : [memory],
      })),
      openKnowledgeBaseManager: vi.fn(),
    };
    const ctx = vm.createContext({
      console,
      window: { electronAPI: api },
      document: dom.window.document,
      DOMParser: dom.window.DOMParser,
      XMLSerializer: dom.window.XMLSerializer,
    });
    vm.runInContext(
      await fs.readFile(path.resolve(__dirname, '../../src/renderer/modules/ProjectManagerWindow.js'), 'utf8'),
      ctx
    );
    const manager = Object.create(ctx.window.ProjectManagerWindow.prototype);
    manager.currentProject = { id: 'p1', name: 'One' };
    await manager.renderProjectTimeline('p1');
    const timeline = dom.window.document.getElementById('projectTimelineList').textContent;
    expect(timeline).toContain('[Memory (preference)] Use compact summaries');
    expect(timeline).toContain('[Knowledge (literature)] Reference note');
    await manager.renderProjectKnowledgeList('p1', '');
    const list = dom.window.document.getElementById('projectKnowledgeList');
    expect(list.textContent).toContain('Reference note');
    expect(list.textContent).not.toContain('Use compact summaries');
    await manager.renderProjectKnowledgeList('p1', 'note');
    expect(api.searchLongTermMemories).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: 'knowledge',
        projectId: 'p1',
        scopeMode: 'project_only',
      })
    );
    list.firstElementChild.click();
    expect(api.openKnowledgeBaseManager).toHaveBeenCalledWith({ projectId: 'p1', itemId: 'k' });
    dom.window.close();
  });
});

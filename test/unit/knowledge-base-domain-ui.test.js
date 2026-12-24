import fs from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';

const read = file => fs.readFileSync(path.join(process.cwd(), file), 'utf8');
const knowledge = {
  id: 'knowledge-1',
  domain: 'knowledge',
  title: 'Research note',
  content: 'Source-backed notes',
  summary: 'Source summary',
  scope: 'global',
  entryType: 'finding',
  status: 'verified',
  importance: 3,
  provenance: {},
};
const memory = { ...knowledge, id: 'memory-1', domain: 'memory', title: 'Personal memory' };
const unclassified = { ...knowledge, id: 'legacy-1', domain: 'unclassified', title: 'Legacy item' };
const duplicate = { ...knowledge, id: 'knowledge-2', title: 'Another research note' };

function setup(entries = [knowledge, memory, unclassified]) {
  const parsed = new DOMParser().parseFromString(read('src/knowledge-base.html'), 'text/html');
  document.body.innerHTML = parsed.body.innerHTML;
  const ok = () => vi.fn(async () => ({ success: true }));
  const api = {
    listKnowledgeProjects: vi.fn(async () => ({ success: true, projects: [{ id: 'p1', name: 'Project 1' }] })),
    getLongTermMemoryHealth: vi.fn(async () => ({ success: true, memoryCount: 1 })),
    listMemoryFacets: vi.fn(async () => ({ success: true, projectCounts: {} })),
    listLongTermMemories: vi.fn(async () => ({ success: true, memories: entries })),
    searchLongTermMemories: vi.fn(async () => ({ success: true, memories: entries })),
    listLongTermMemoryRevisions: vi.fn(async () => ({ success: true, revisions: [] })),
    importCitationBookmarksToKnowledge: ok(),
    syncProjectKnowledgeFolder: ok(),
    exportLongTermMemories: ok(),
    importLongTermMemories: ok(),
    addLongTermMemory: vi.fn(async () => ({ success: true, memory: knowledge })),
    updateLongTermMemory: ok(),
    archiveLongTermMemory: ok(),
    restoreLongTermMemory: ok(),
    deleteLongTermMemory: vi.fn(async () => ({ success: true, deleted: true })),
    reviewLongTermMemory: ok(),
    bulkUpdateLongTermMemories: ok(),
    mergeLongTermMemories: ok(),
    findDuplicateMemories: vi.fn(async () => ({
      success: true,
      groups: [{ reason: 'Similar', items: [knowledge, duplicate, memory, unclassified] }],
    })),
  };
  const Manager = runInNewContext(`${read('src/renderer/modules/KnowledgeBaseManager.js')}\nKnowledgeBaseManager`, {
    window: {
      location: { search: '' },
      electronAPI: api,
      innerWidth: 1200,
      addEventListener() {},
      confirm: () => true,
    },
    document,
    Option,
    URLSearchParams,
    navigator,
    setTimeout,
    clearTimeout,
  });
  return { manager: new Manager(), api };
}

const scoped = { domain: 'knowledge' };
const byText = (selector, text) => [...document.querySelectorAll(selector)].find(el => el.textContent.trim() === text);

afterEach(() => {
  document.body.innerHTML = '';
});

describe('Knowledge workbench domain separation', () => {
  it('opens scoped list, counts and facets and does not display memory or unclassified records', async () => {
    const { manager, api } = setup();
    await vi.waitFor(() => expect(manager.entries).toHaveLength(1));
    expect(document.querySelector('#kbListContainer').textContent).toContain(knowledge.title);
    expect(document.querySelector('#kbListContainer').textContent).not.toContain(memory.title);
    expect(document.querySelector('#kbListContainer').textContent).not.toContain(unclassified.title);
    for (const key of [
      'listKnowledgeProjects',
      'getLongTermMemoryHealth',
      'listMemoryFacets',
      'listLongTermMemories',
    ]) {
      expect(api[key]).toHaveBeenCalledWith(expect.objectContaining(scoped));
    }

    manager.selectedBulk.add(memory.id);
    manager.query = 'note';
    manager.view = 'project:p1';
    await manager.refreshEntries();
    expect(api.searchLongTermMemories).toHaveBeenCalledWith(
      expect.objectContaining({ ...scoped, query: 'note', projectId: 'p1', scopeMode: 'project_only' })
    );
    expect(manager.entries.map(entry => entry.id)).toEqual([knowledge.id]);
    expect(manager.selectedBulk.size).toBe(0);

    manager.filterSource = 'manual';
    await manager.refreshEntries();
    expect(api.searchLongTermMemories).toHaveBeenCalledWith(
      expect.objectContaining({ ...scoped, sourceKind: 'manual' })
    );
    expect(manager.entries.map(entry => entry.id)).toEqual([knowledge.id]);
  });

  it('removes stale review actions on verification and other detail views, but reviews pending updates', async () => {
    const extracted = { ...knowledge, status: 'ai_extracted', provenance: { sourceKind: 'chat' } };
    const pending = { ...knowledge, id: 'pending-note', title: 'Pending note', status: 'pending_review' };
    const { manager, api } = setup([extracted, pending]);
    const banner = document.getElementById('kbReviewBanner');
    const expectCleared = () => {
      expect(banner.hidden).toBe(true);
      expect(banner.childElementCount).toBe(0);
      expect(banner.textContent).toBe('');
    };
    await vi.waitFor(() => expect(banner.hidden).toBe(false));
    expect(banner.textContent).toContain('AI Extracted');
    api.reviewLongTermMemory.mockImplementation(async ({ id, decision }) => {
      if (id === extracted.id && decision === 'approve') {
        extracted.status = 'verified';
        extracted.pendingUpdate = null;
      } else if (id === extracted.id && decision === 'reject') {
        extracted.pendingUpdate = null;
      }
      return { success: true };
    });
    byText('#kbReviewBanner button', 'Mark Verified').click();
    await vi.waitFor(expectCleared);
    expect(document.querySelector('#kbDetailBody .kb-meta-strip').textContent).toContain('Verified');
    expect(document.querySelector('#kbDetailBody .kb-provenance-box').textContent).toContain('ChatBox');

    await manager.renderDetail(pending);
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).toContain('Pending Review');
    await manager.renderDetail(extracted);
    expectCleared();

    extracted.pendingUpdate = { changeNote: 'example', summary: 'Proposed note' };
    await manager.renderDetail(extracted);
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).toContain('Proposed note');
    byText('#kbReviewBanner button', 'Reject Update').click();
    await vi.waitFor(expectCleared);
    expect(extracted.status).toBe('verified');
    expect(extracted.content).toBe(knowledge.content);

    await manager.renderDetail(pending);
    manager.renderNewEntryEditor();
    expectCleared();
    await manager.renderDetail(pending);
    manager.renderEmptyDetail();
    expectCleared();
    await manager.renderDetail(pending);
    await manager.showDuplicatesView();
    expectCleared();
  });

  it('scopes export, import, bookmark import, project-folder sync and duplicate merge', async () => {
    const { manager, api } = setup();
    await vi.waitFor(() => expect(manager.entries).toHaveLength(1));
    manager.view = 'project:p1';
    for (const [button, method] of [
      ['kbExportBtn', 'exportLongTermMemories'],
      ['kbImportBtn', 'importLongTermMemories'],
      ['kbImportBookmarksBtn', 'importCitationBookmarksToKnowledge'],
      ['kbSyncFolderBtn', 'syncProjectKnowledgeFolder'],
    ]) {
      document.getElementById(button).click();
      await vi.waitFor(() => expect(api[method]).toHaveBeenCalledWith(expect.objectContaining(scoped)));
    }
    expect(api.exportLongTermMemories).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p1' }));
    expect(api.syncProjectKnowledgeFolder).toHaveBeenCalledWith({ projectId: 'p1', domain: 'knowledge' });

    await manager.showDuplicatesView();
    expect(api.findDuplicateMemories).toHaveBeenCalledWith(scoped);
    expect(document.querySelector('#kbDetailBody').textContent).not.toContain(memory.title);
    expect(document.querySelector('#kbDetailBody').textContent).not.toContain(unclassified.title);
    byText('#kbDetailBody button', 'Merge into Selected Target').click();
    await vi.waitFor(() =>
      expect(api.mergeLongTermMemories).toHaveBeenCalledWith({
        targetId: knowledge.id,
        sourceIds: [duplicate.id],
        domain: 'knowledge',
      })
    );
  });

  it('scopes entry edit, pin, archive, deletion, and bulk actions', async () => {
    const { manager, api } = setup();
    await vi.waitFor(() => expect(manager.entries).toHaveLength(1));
    expect(api.listLongTermMemoryRevisions).toHaveBeenCalledWith(
      expect.objectContaining({ id: knowledge.id, ...scoped })
    );
    byText('#kbDetailActions button', 'Pin').click();
    await vi.waitFor(() =>
      expect(api.updateLongTermMemory).toHaveBeenCalledWith(
        expect.objectContaining({ id: knowledge.id, injectionPolicy: 'pinned', ...scoped })
      )
    );
    await manager.refreshEntries();
    byText('#kbDetailActions button', 'Archive').click();
    await vi.waitFor(() => expect(api.archiveLongTermMemory).toHaveBeenCalledWith({ id: knowledge.id, ...scoped }));
    await manager.refreshEntries();

    document.getElementById('kbBulkSelectAllBtn').click();
    document.querySelector('[data-bulk-op="archive"]').click();
    await vi.waitFor(() =>
      expect(api.bulkUpdateLongTermMemories).toHaveBeenCalledWith({
        ids: [knowledge.id],
        operation: 'archive',
        ...scoped,
      })
    );
    await manager.refreshEntries();

    byText('#kbDetailActions button', 'Delete').click();
    byText('#kbDetailActions button', 'Confirm Delete').click();
    await vi.waitFor(() => expect(api.deleteLongTermMemory).toHaveBeenCalledWith({ id: knowledge.id, ...scoped }));
  });

  it('keeps archive/search scope and reports failed import before allowing retry', async () => {
    const archived = { ...knowledge, id: 'archive-1', status: 'archived', title: 'Archived note' };
    const archivedMemory = { ...memory, status: 'archived' };
    const { manager, api } = setup([knowledge, archived, archivedMemory]);
    await vi.waitFor(() => expect(manager.entries).toHaveLength(1));
    manager.view = 'archived';
    manager.query = 'note';
    manager.sortBy = 'updated';
    await manager.refreshEntries();
    expect(api.searchLongTermMemories).toHaveBeenCalledWith(
      expect.objectContaining({ ...scoped, status: 'archived', includeArchived: true, sortBy: 'updated' })
    );
    expect(manager.entries.map(entry => entry.id)).toEqual([archived.id]);
    byText('#kbDetailActions button', 'Restore').click();
    await vi.waitFor(() => expect(api.restoreLongTermMemory).toHaveBeenCalledWith({ id: archived.id, ...scoped }));

    api.importLongTermMemories
      .mockResolvedValueOnce({ success: false, error: 'This export belongs to Memory' })
      .mockResolvedValueOnce({
        success: true,
        imported: 1,
        deduplicated: 0,
        skippedDomain: 2,
        legacyUnclassified: 1,
      });
    document.getElementById('kbImportBtn').click();
    await vi.waitFor(() => expect(document.getElementById('kbStatusText').textContent).toContain('belongs to Memory'));
    document.getElementById('kbImportBtn').click();
    await vi.waitFor(() =>
      expect(document.getElementById('kbStatusText').textContent).toContain('ambiguous legacy entries require review')
    );
    expect(api.importLongTermMemories).toHaveBeenCalledTimes(2);
    expect(api.importLongTermMemories.mock.calls).toEqual([[scoped], [scoped]]);
  });

  it('reports rejected bulk mutation and duplicate merge without losing current selection', async () => {
    const { manager, api } = setup();
    await vi.waitFor(() => expect(manager.entries).toHaveLength(1));
    api.bulkUpdateLongTermMemories.mockResolvedValueOnce({ success: false, error: 'Wrong domain' });
    document.getElementById('kbBulkSelectAllBtn').click();
    document.querySelector('[data-bulk-op="delete"]').click();
    await vi.waitFor(() => expect(document.getElementById('kbStatusText').textContent).toBe('Wrong domain'));
    expect([...manager.selectedBulk]).toEqual([knowledge.id]);

    api.mergeLongTermMemories.mockResolvedValueOnce({ success: false, error: 'Merge denied' });
    await manager.showDuplicatesView();
    byText('#kbDetailBody button', 'Merge into Selected Target').click();
    await vi.waitFor(() => expect(document.getElementById('kbStatusText').textContent).toBe('Merge denied'));
    expect(manager.detailMode).toBe('duplicates');
  });

  it('always creates a knowledge-domain record from the workbench editor', async () => {
    const { manager, api } = setup();
    await vi.waitFor(() => expect(manager.entries).toHaveLength(1));
    document.getElementById('kbNewEntryBtn').click();
    const form = document.querySelector('#kbDetailBody .kb-form');
    form.querySelector('input').value = 'New note';
    form.querySelector('textarea.kb-mono').value = 'New content';
    byText('#kbDetailBody button', 'Save Entry').click();
    await vi.waitFor(() =>
      expect(api.addLongTermMemory).toHaveBeenCalledWith(expect.objectContaining({ title: 'New note', ...scoped }))
    );
  });
});

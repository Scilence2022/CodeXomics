import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Workspace = require('../../src/renderer/modules/actions/workspace/ActionWorkspace');
const Store = require('../../src/renderer/modules/actions/workspace/ActionProjectStore');

const originalAPI = window.electronAPI;
afterEach(() => {
  window.electronAPI = originalAPI;
  document.body.replaceChildren();
});

function workspace() {
  document.body.innerHTML = '<div class="action-reference-layout"><select class="aw-catalog-project"></select><button class="aw-catalog-link"></button><button class="aw-catalog-clear"></button><small class="aw-catalog-status"></small></div>';
  const value = Object.create(Workspace.prototype);
  Object.assign(value, {
    name: 'Local notebook', revision: 1, catalogProjectId: null, catalogRefresh: 0,
    queue: Promise.resolve(), t: text => text, q: selector => document.querySelector(selector),
    snapshot: vi.fn(async () => ({ id: 'example', notes: new Map([['example', 'Private note']]) })),
    status: vi.fn(), store: { write: vi.fn(async () => 2) },
    topics: [{ id: 'example' }],
  });
  return value;
}

describe('optional notebook catalog metadata', () => {
  it('uses only an explicit existing catalog ID and writes the notebook with its revision', async () => {
    const value = workspace();
    window.electronAPI = {
      listKnowledgeProjects: vi.fn(async () => ({ success: true, projects: [{ id: 'project-a', name: 'Catalog A', genomeIds: ['private-ref'] }] })),
    };
    await value.refreshCatalogAssociation();
    expect(value.store.write).not.toHaveBeenCalled();
    expect(value.q('.aw-catalog-project').value).toBe('');
    await value.setCatalogAssociation('project-a');
    expect(value.store.write).toHaveBeenCalledWith('Local notebook', 1, {
      id: 'example', notes: new Map([['example', 'Private note']]), catalogProjectId: 'project-a',
    });
    expect(value.revision).toBe(2);
    expect(value.catalogProjectId).toBe('project-a');
    expect(value.q('.aw-catalog-status').textContent).toContain('Catalog A');
    expect(JSON.stringify(value.store.write.mock.calls)).not.toContain('private-ref');
  });

  it('retains unavailable links without automatic rebinding and allows a local explicit unlink even offline', async () => {
    const value = workspace();
    value.catalogProjectId = 'removed-project';
    window.electronAPI = { listKnowledgeProjects: vi.fn(async () => ({ success: true, projects: [{ id: 'other', name: 'Other' }] })) };
    await value.refreshCatalogAssociation();
    expect(value.q('.aw-catalog-project').value).toBe('removed-project');
    expect(value.q('.aw-catalog-status').textContent).toContain('unavailable');
    expect(value.store.write).not.toHaveBeenCalled();
    await value.setCatalogAssociation('missing');
    expect(value.catalogProjectId).toBe('removed-project');
    expect(value.store.write).not.toHaveBeenCalled();
    window.electronAPI.listKnowledgeProjects.mockRejectedValue(new Error('offline'));
    await value.refreshCatalogAssociation();
    expect(value.q('.aw-catalog-clear').disabled).toBe(false);
    await value.setCatalogAssociation(null);
    expect(value.catalogProjectId).toBeNull();
    expect(value.store.write).toHaveBeenCalledTimes(1);
  });

  it('keeps original association and revision on a stale or failed write', async () => {
    const value = workspace();
    value.catalogProjectId = 'original';
    value.store.write.mockRejectedValueOnce(new Error('Conflict'));
    window.electronAPI = { listKnowledgeProjects: vi.fn(async () => ({ success: true, projects: [{ id: 'other', name: 'Other' }] })) };
    await value.setCatalogAssociation('other');
    expect(value.catalogProjectId).toBe('original');
    expect(value.revision).toBe(1);
    expect(value.status).toHaveBeenCalledWith('Association not saved. Local notebook unchanged.');
  });

  it('imports portable archives unlinked and rejects corrupt duplicate notes before mutation', () => {
    const value = workspace();
    const archive = { schema: 1, id: 'example', tabs: ['example'], pins: [], versions: [], notes: [['example', 'Text']], files: [], catalogProjectId: 'foreign' };
    expect(value.decode(archive).catalogProjectId).toBeNull();
    expect(() => value.decode({ ...archive, notes: [['example', 'one'], ['example', 'two']] })).toThrow();
    const decoded = value.decode(archive);
    expect(() => value.validateStoredNotebook(decoded)).not.toThrow();
    expect(() => value.validateStoredNotebook({ ...decoded, reports: {} })).toThrow();
    expect(() => value.validateStoredNotebook({ ...decoded, catalogProjectId: './bad\x00id' })).toThrow();
  });

  it('rejects invalid notebook revision/identity without opening IndexedDB', async () => {
    const store = new Store(undefined);
    const spy = vi.spyOn(store, 'transact');
    await expect(store.write('', 0, {})).rejects.toThrow('Invalid notebook');
    await expect(store.write('Notebook', -1, {})).rejects.toThrow('Invalid notebook');
    await expect(store.write('Notebook', Number.MAX_SAFE_INTEGER, {})).rejects.toThrow('Invalid notebook');
    expect(spy).not.toHaveBeenCalled();
  });
});

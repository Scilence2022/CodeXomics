import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Workspace = require('../../src/renderer/modules/actions/workspace/ActionWorkspace');
const Store = require('../../src/renderer/modules/actions/workspace/ActionProjectStore');

const originalAPI = window.electronAPI;
afterEach(() => {
  window.electronAPI = originalAPI;
  document.body.replaceChildren();
  vi.restoreAllMocks();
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

describe('read-only local association index', () => {
  const Index = require('../../src/renderer/modules/actions/workspace/ActionNotebookAssociationIndex');
  it('queries only the exact project key and returns validated opaque revision and availability fields', async () => {
    const a = 'notebook_00000000-0000-0000-0000-000000000001';
    const b = 'notebook_00000000-0000-0000-0000-000000000002';
    const rows = [
      { key: 'private notebook one', value: { id: a, projectId: 'project-a', revision: 3, notes: 'SECRET' } },
      { key: 'private notebook two', value: { id: b, projectId: 'project-a', revision: 4 } },
      { key: 'foreign notebook', value: { id: a, projectId: 'foreign', revision: 11 } },
    ];
    let offset = 0;
    const tx = { objectStore: vi.fn() };
    const request = {};
    const advance = () => queueMicrotask(() => {
      const row = rows[offset++];
      if (!row) {request.result = null; request.onsuccess(); tx.oncomplete(); return;}
      request.result = { primaryKey: row.key, value: row.value, continue: advance };
      request.onsuccess();
    });
    const openCursor = vi.fn(() => {advance(); return request;});
    const metadata = { index: vi.fn(() => ({ openCursor })) };
    const projects = { get: vi.fn(), getKey: vi.fn(key => {
      const check = { result: key === rows[0].key ? key : undefined };
      queueMicrotask(() => check.onsuccess());
      return check;
    }) };
    tx.objectStore.mockImplementation(name => name === 'projects' ? projects : metadata);
    const db = { objectStoreNames: { contains: () => true }, transaction: vi.fn(() => tx), close: vi.fn() };
    const factory = { open: vi.fn(() => {
      const open = { result: db };
      queueMicrotask(() => open.onsuccess());
      return open;
    }) };
    const result = await new Index(factory).readProject('project-a');
    expect(openCursor).toHaveBeenCalledWith('project-a');
    expect(db.transaction).toHaveBeenCalledWith(['associationIndex', 'projects'], 'readonly');
    expect(projects.get).not.toHaveBeenCalled();
    expect(projects.getKey).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ status: 'indexed', entries: [
      { id: a, revision: 3, availability: 'indexed' }, { id: b, revision: 4, availability: 'missing' },
    ], omitted: true });
  });

  it('refuses invalid identity and never upgrades or reads legacy notebook contents', async () => {
    const db = { objectStoreNames: { contains: vi.fn(() => false) }, transaction: vi.fn(), close: vi.fn() };
    const factory = { open: vi.fn(() => {
      const request = { result: db };
      queueMicrotask(() => request.onsuccess());
      return request;
    }) };
    const index = new Index(factory);
    await expect(index.readProject('')).rejects.toThrow('Invalid catalog project');
    expect(factory.open).not.toHaveBeenCalled();
    await expect(index.readProject('project-a')).resolves.toEqual({ status: 'unindexed', entries: [], omitted: false });
    expect(factory.open).toHaveBeenCalledWith('codexomics-actions');
    expect(db.transaction).not.toHaveBeenCalled();
    expect(db.close).toHaveBeenCalledOnce();
  });
});

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire, isBuiltin } from 'node:module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  runLongTermMemoryDatabase,
  resolveMemoryDbFile,
  SCHEMA_VERSION,
} = require('../../src/main/long-term-memory-sqlite');

describe.runIf(isBuiltin('node:sqlite'))('Independent memory and knowledge storage domains', () => {
  let directory;
  const run = request => runLongTermMemoryDatabase(directory, request);
  const add = async (domain, fields) => {
    if (domain === 'unclassified') {
      await run({ action: 'import_entries', domain, entries: [fields] });
      return (await run({ action: 'list', domain })).memories.find(m => m.content === fields.content);
    }
    return (await run({ action: 'add', domain, ...fields })).memory;
  };
  const ids = res => res.memories.map(m => m.id);

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-domain-'));
  });

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  it('isolates same-content deduplication, ID lookups, FTS, vector search, recall, facets and counts', async () => {
    const memory = await add('memory', { category: 'preference', content: 'shared sample content', importance: 5 });
    const knowledge = await add('knowledge', {
      category: 'finding',
      content: 'shared sample content',
      importance: 5,
      scope: 'project',
      projectId: 'p-a',
      provenance: { sourceKind: 'pdf', documentId: 'doc-a' },
      tags: ['knowledge-tag'],
    });
    const other = await add('knowledge', {
      category: 'finding',
      content: 'other sample content',
      scope: 'project',
      projectId: 'p-b',
    });
    const ambiguous = await add('unclassified', {
      category: 'general',
      content: 'shared sample content',
      importance: 5,
    });
    expect(new Set([memory.id, knowledge.id, ambiguous.id]).size).toBe(3);
    const sameMemory = await add('memory', { category: 'preference', content: 'shared sample content' });
    expect(sameMemory.id).toBe(memory.id);
    expect(ids(await run({ action: 'get', domain: 'memory', ids: [knowledge.id, memory.id] }))).toEqual([memory.id]);
    expect(ids(await run({ action: 'list', domain: 'knowledge', scopeMode: 'global_and_project' }))).toEqual([]);
    expect(
      ids(await run({ action: 'list', domain: 'knowledge', scopeMode: 'global_and_project', projectId: 'p-a' }))
    ).toEqual([knowledge.id]);
    expect(
      ids(
        await run({
          action: 'search',
          domain: 'knowledge',
          query: 'sample',
          scopeMode: 'all',
          category: 'finding',
          sourceKind: 'pdf',
        })
      )
    ).toEqual([knowledge.id]);
    expect(
      ids(await run({ action: 'search', domain: 'knowledge', query: 'sample', scopeMode: 'all', sourceKind: 'manual' }))
    ).toEqual([other.id]);
    await run({ action: 'set_embedding', domain: 'memory', id: memory.id, vector: [1, 0] });
    await run({ action: 'set_embedding', domain: 'knowledge', id: knowledge.id, vector: [0.8, 0.2] });
    expect(
      ids(
        await run({
          action: 'search',
          domain: 'knowledge',
          query: 'no-hit',
          scopeMode: 'all',
          queryEmbedding: [1, 0],
          limit: 1,
        })
      )
    ).toEqual([knowledge.id]);
    const recalled = await run({ action: 'recall', domain: 'memory', query: 'sample', projectId: 'p-a' });
    expect(ids(recalled)).toEqual([memory.id]);
    expect(recalled.promptBlock).toContain('Persistent Long-Term Memory');
    const kbRecall = await run({ action: 'recall', domain: 'knowledge', projectId: 'p-a' });
    expect(ids(kbRecall)).toEqual([knowledge.id]);
    expect(kbRecall.promptBlock).toContain('Knowledge Base');
    expect(ids(await run({ action: 'recall', domain: 'unclassified' }))).toEqual([]);
    expect(ids(await run({ action: 'recall' }))).not.toContain(ambiguous.id);
    expect(await run({ action: 'project_counts', domain: 'memory' })).toEqual({ counts: {} });
    expect(await run({ action: 'project_counts', domain: 'knowledge' })).toEqual({ counts: { 'p-a': 1, 'p-b': 1 } });
    expect((await run({ action: 'list_facets', domain: 'memory' })).tags).toEqual([]);
    expect((await run({ action: 'list_facets', domain: 'knowledge' })).tags).toEqual([
      { tag: 'knowledge-tag', count: 1 },
    ]);
    expect(await run({ action: 'health', domain: 'knowledge' })).toMatchObject({
      memoryCount: 2,
      ftsRowCount: 2,
      embeddingCount: 1,
      domainCounts: { memory: 1, knowledge: 2, unclassified: 1 },
    });
  });

  it('guards every cross-domain mutation, rejects bulk/merge atomically, and clears only one domain', async () => {
    const memory = await add('memory', { scope: 'project', projectId: 'p', content: 'private memory' });
    const knowledge = await add('knowledge', { scope: 'project', projectId: 'p', content: 'research document' });
    const unclassified = await add('unclassified', { scope: 'project', projectId: 'p', content: 'legacy record' });
    for (const action of ['update', 'upsert', 'review', 'rollback', 'set_embedding']) {
      await expect(
        run({
          action,
          domain: 'memory',
          id: knowledge.id,
          content: 'changed',
          decision: 'approve',
          version: 1,
          vector: [1],
        })
      ).rejects.toThrow();
    }
    for (const action of ['archive', 'restore', 'delete']) {
      const res = await run({ action, domain: 'memory', id: knowledge.id });
      expect(Object.values(res)).toContain(false);
    }
    expect((await run({ action: 'revisions', domain: 'memory', id: knowledge.id })).revisions).toEqual([]);
    await expect(
      run({ action: 'merge', domain: 'memory', targetId: memory.id, sourceIds: [knowledge.id] })
    ).rejects.toThrow('different domains');
    await expect(run({ action: 'merge', targetId: memory.id, sourceIds: [knowledge.id] })).rejects.toThrow(
      'different domains'
    );
    await expect(
      run({ action: 'bulk_update', domain: 'memory', operation: 'delete', ids: [memory.id, knowledge.id] })
    ).rejects.toThrow();
    expect(ids(await run({ action: 'list', domain: 'memory' }))).toEqual([memory.id]);
    await expect(run({ action: 'clear', domain: 'memory', scope: 'project' })).rejects.toThrow('project ID');
    await expect(run({ action: 'clear', domain: 'memory', projectId: 'p' })).rejects.toThrow(
      'Project ID requires project scope'
    );
    await expect(run({ action: 'clear', domain: 'unclassified' })).rejects.toThrow();
    await expect(run({ action: 'add', domain: 'unclassified', content: 'new unclassified' })).rejects.toThrow();
    await expect(run({ action: 'delete', domain: 'unclassified', id: unclassified.id })).rejects.toThrow();
    await expect(
      run({ action: 'update', domain: 'unclassified', id: unclassified.id, content: 'changed' })
    ).rejects.toThrow();
    await expect(run({ action: 'list', domain: 'bad' })).rejects.toThrow('Invalid memory domain');
    expect(await run({ action: 'clear', domain: 'memory' })).toEqual({ cleared: 1 });
    expect(ids(await run({ action: 'list', domain: 'knowledge' }))).toEqual([knowledge.id]);
    expect(ids(await run({ action: 'list', domain: 'unclassified' }))).toEqual([unclassified.id]);
    expect(await run({ action: 'clear', domain: 'knowledge' })).toEqual({ cleared: 1 });
    expect(ids(await run({ action: 'list', domain: 'unclassified' }))).toEqual([unclassified.id]);
  });

  it('retains all legacy v2 records, dependent metadata and revisions through migration and classification', async () => {
    const memory = await add('memory', { category: 'preference', content: 'user prefers short notes' });
    const knowledge = await add('knowledge', {
      category: 'literature',
      title: 'Sample article',
      content: 'prior revision',
      scope: 'project',
      projectId: 'p1',
      projectIds: ['p1', 'p2'],
      tags: ['sample'],
      provenance: { sourceKind: 'pdf', documentId: 'd1' },
    });
    await run({ action: 'update', domain: 'knowledge', id: knowledge.id, content: 'new revision' });
    await run({ action: 'set_embedding', domain: 'knowledge', id: knowledge.id, vector: [1, 0] });
    await run({ action: 'archive', domain: 'knowledge', id: knowledge.id });
    const legacy = await add('unclassified', {
      category: 'general',
      content: 'possibly a working note',
      scope: 'project',
      projectId: 'p1',
    });
    const file = await resolveMemoryDbFile(directory);
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(file);
    db.exec('DROP INDEX idx_memories_domain_scope; ALTER TABLE memories DROP COLUMN domain; PRAGMA user_version=2');
    const tables = [
      'memories',
      'memory_project_links',
      'memory_entities',
      'memory_revisions',
      'memory_embeddings',
      'memories_fts',
    ];
    const before = Object.fromEntries(tables.map(table => [table, db.prepare('SELECT * FROM ' + table).all()]));
    db.close();

    const migrated = await run({ action: 'export_entries' }); // read-only entry point triggers migration
    expect(migrated.memories).toHaveLength(3);
    expect(migrated.memories.find(m => m.id === memory.id).domain).toBe('memory');
    expect(migrated.memories.find(m => m.id === knowledge.id)).toMatchObject({
      domain: 'knowledge',
      status: 'archived',
      content: 'new revision',
      projectIds: ['p1', 'p2'],
    });
    expect(migrated.memories.find(m => m.id === legacy.id).domain).toBe('unclassified');
    const afterDb = new DatabaseSync(file, { readOnly: true });
    const after = Object.fromEntries(
      tables.map(table => [
        table,
        afterDb
          .prepare('SELECT * FROM ' + table)
          .all()
          .map(row => {
            const { domain, ...original } = row;
            return original;
          }),
      ])
    );
    expect(after).toEqual(before);
    expect(afterDb.prepare('PRAGMA user_version').get().user_version).toBe(SCHEMA_VERSION);
    afterDb.close();
    const classified = await run({
      action: 'classify',
      domain: 'unclassified',
      id: legacy.id,
      targetDomain: 'knowledge',
    });
    expect(classified.memory).toMatchObject({
      id: legacy.id,
      content: legacy.content,
      projectIds: legacy.projectIds,
      domain: 'knowledge',
    });
    expect((await run({ action: 'revisions', domain: 'knowledge', id: knowledge.id })).revisions).toHaveLength(1);
    expect((await run({ action: 'rollback', domain: 'knowledge', id: knowledge.id, version: 1 })).memory.domain).toBe(
      'knowledge'
    );
    expect(await run({ action: 'health' })).toMatchObject({
      ok: true,
      domainCounts: { memory: 1, knowledge: 2, unclassified: 0 },
    });
  });

  it('imports as a transaction and exports all entries in one snapshot without list truncation', async () => {
    await expect(
      run({
        action: 'import_entries',
        domain: 'memory',
        entries: [
          { content: 'should roll back', domain: 'memory' },
          { content: 'wrong domain', domain: 'knowledge' },
        ],
      })
    ).rejects.toThrow('mismatched import domain');
    expect(ids(await run({ action: 'list', domain: 'memory' }))).toEqual([]);
    const entries = Array.from({ length: 501 }, (_, i) => ({ content: 'Knowledge note ' + i, domain: 'knowledge' }));
    expect(await run({ action: 'import_entries', domain: 'knowledge', entries })).toEqual({
      imported: 501,
      deduplicated: 0,
    });
    expect(ids(await run({ action: 'list', domain: 'knowledge', limit: 500 }))).toHaveLength(500);
    expect(ids(await run({ action: 'export_entries', domain: 'knowledge' }))).toHaveLength(501);
    expect(ids(await run({ action: 'export_entries', domain: 'memory' }))).toEqual([]);
  });

  it('partitions duplicate groups and does not auto-merge same-title entries in different domains', async () => {
    const memory = await add('memory', { title: 'Shared title', content: 'personal note' });
    const first = await run({
      action: 'upsert',
      domain: 'knowledge',
      title: 'Shared title',
      content: 'research note',
      actor: 'user',
      autoMerge: true,
    });
    expect(first.action).toBe('created');
    const second = await add('knowledge', { title: 'Shared title', content: 'second research note' });
    const groups = (await run({ action: 'find_duplicates' })).groups;
    expect(groups).toHaveLength(1);
    expect(groups[0].items.map(i => i.id)).toEqual(expect.arrayContaining([first.memory.id, second.id]));
    expect(groups[0].items.map(i => i.id)).not.toContain(memory.id);
    expect((await run({ action: 'find_duplicates', domain: 'memory' })).groups).toEqual([]);
  });
});

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire, isBuiltin } from 'node:module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { runLongTermMemoryDatabase, SCHEMA_VERSION } = require('../../src/main/long-term-memory-sqlite');
const { formatEntryMarkdown, formatEntriesBibtex } = require('../../src/main/knowledge-folder-sync');
const { buildKnowledgeExtractionPromptFromCitation } = require('../../src/main/citation-reader-utils');

describe.runIf(isBuiltin('node:sqlite'))(
  'Knowledge Base v2 (Project-Aware SQLite + FTS5 + Entities + Revisions)',
  () => {
    let directory;

    beforeEach(async () => {
      directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-kbv2-'));
    });

    afterEach(async () => {
      await fs.rm(directory, { recursive: true, force: true });
    });

    it('keeps short keywords exact, indexes project artifacts and refuses stale archive reviews', async () => {
      const run = args => runLongTermMemoryDatabase(directory, { domain: 'knowledge', ...args });
      const { memory } = await run({
        action: 'upsert',
        writeMode: 'full_auto',
        actor: 'user',
        scope: 'project',
        projectId: 'p',
        title: 'Three notes',
        content: 'Release inventory',
        provenance: { artifactId: 'job-4', artifactVersion: 'v1' },
      });
      const scope = { scopeMode: 'project_only', projectId: 'p' };
      expect((await run({ action: 'search', ...scope, query: 'thr', exactShortTerms: true })).memories).toHaveLength(0);
      expect((await run({ action: 'search', ...scope, query: 'three', exactShortTerms: true })).memories).toHaveLength(
        1
      );
      const linked = await run({ action: 'list', ...scope, entityType: 'artifact_id', entityValue: 'job-4' });
      expect(linked.memories[0].provenance.artifactVersion).toBe('v1');
      const links = await run({ action: 'list', ...scope, artifactLinksOnly: true });
      expect(links.memories).toEqual([
        {
          id: memory.id,
          provenance: {
            artifactId: 'job-4',
            artifactVersion: 'v1',
            filePath: null,
            projectFileId: null,
          },
        },
      ]);
      expect((await run({ action: 'list', ...scope, projectId: 'other', artifactLinksOnly: true })).memories).toEqual(
        []
      );
      const archive = { action: 'archive', id: memory.id };
      expect((await run({ ...archive, expectedUpdatedAt: 'stale' })).archived).toBe(false);
      expect((await run({ ...archive, expectedUpdatedAt: memory.updatedAt })).archived).toBe(true);
    });

    it('supports multi-project linking, entity-boosted recall, CJK search, and project unlink strategies', async () => {
      const created = await runLongTermMemoryDatabase(directory, {
        action: 'upsert',
        domain: 'knowledge',
        writeMode: 'full_auto',
        actor: 'user',
        scope: 'project',
        projectId: 'proj-a',
        projectIds: ['proj-a', 'proj-b'],
        entryType: 'literature',
        title: 'rpoS stress regulation in E. coli',
        summary: 'rpoS activates oxidative stress genes (p.4-6).',
        content: 'Detailed findings on rpoS 氧化应激调控通路 from open PDF literature.',
        tags: ['rpoS', 'PDF', 'stress'],
        provenance: {
          sourceKind: 'pdf',
          documentTitle: 'Stress Response 2025.pdf',
          pageRange: '4-6',
          entityType: 'doi',
          entityId: '10.1038/s41586-025-00001-x',
          geneName: 'rpoS',
          locusTag: 'b2741',
        },
        importance: 4,
      });

      expect(created.action).toBe('created');
      expect(created.memory.projectIds).toEqual(['proj-a', 'proj-b']);
      expect(created.memory.entities.some(e => e.type === 'doi' && e.value === '10.1038/s41586-025-00001-x')).toBe(
        true
      );
      expect(created.memory.entities.some(e => e.type === 'gene' && e.value === 'rpoS')).toBe(true);

      // Visible in both proj-a and proj-b
      const counts = await runLongTermMemoryDatabase(directory, { action: 'project_counts', domain: 'knowledge' });
      expect(counts.counts['proj-a']).toBe(1);
      expect(counts.counts['proj-b']).toBe(1);

      // Entity-boosted recall matches by DOI or locus_tag even with unrelated query text
      const recalled = await runLongTermMemoryDatabase(directory, {
        action: 'recall',
        domain: 'knowledge',
        query: 'unrelated query',
        projectId: 'proj-b',
        scopeMode: 'project_only',
        contextEntities: [{ type: 'locus_tag', value: 'b2741' }],
      });
      expect(recalled.memories.map(m => m.id)).toEqual([created.memory.id]);
      expect(recalled.promptBlock).toContain('rpoS stress regulation');
      expect(recalled.promptBlock).toContain(`[id:${created.memory.id}]`);

      // CJK substring fallback search
      const cjkSearch = await runLongTermMemoryDatabase(directory, {
        action: 'search',
        domain: 'knowledge',
        query: '氧化应激',
        projectId: 'proj-a',
        scopeMode: 'project_only',
      });
      expect(cjkSearch.memories.map(m => m.id)).toEqual([created.memory.id]);

      // Unlinking proj-a keeps the entry alive in proj-b
      await runLongTermMemoryDatabase(directory, {
        action: 'unlink_project',
        domain: 'knowledge',
        projectId: 'proj-a',
        strategy: 'convert_global',
      });
      const afterUnlinkA = await runLongTermMemoryDatabase(directory, {
        action: 'get',
        domain: 'knowledge',
        id: created.memory.id,
      });
      expect(afterUnlinkA.memory.projectIds).toEqual(['proj-b']);
      expect(afterUnlinkA.memory.projectId).toBe('proj-b');

      // Unlinking proj-b with convert_global moves it to global scope
      await runLongTermMemoryDatabase(directory, {
        action: 'unlink_project',
        domain: 'knowledge',
        projectId: 'proj-b',
        strategy: 'convert_global',
      });
      const afterUnlinkB = await runLongTermMemoryDatabase(directory, {
        action: 'get',
        domain: 'knowledge',
        id: created.memory.id,
      });
      expect(afterUnlinkB.memory.scope).toBe('global');
      expect(afterUnlinkB.memory.projectId).toBeNull();
    });

    it('enforces write modes (semi_auto, strict_preview, full_auto), duplicate detection, revisions, and rollback', async () => {
      // 1. User creates a verified entry
      const base = await runLongTermMemoryDatabase(directory, {
        action: 'add',
        domain: 'knowledge',
        scope: 'project',
        projectId: 'proj-1',
        entryType: 'gene_note',
        title: 'talB functional annotation',
        summary: 'Transaldolase B in pentose phosphate pathway.',
        content: 'Verified note: talB encodes transaldolase B.',
        provenance: { sourceKind: 'genome', geneName: 'talB', locusTag: 'b0008' },
        source: 'user',
        status: 'verified',
      });

      // 2. Duplicate candidate detection when assistant tries to create another entry for b0008
      const dupCheck = await runLongTermMemoryDatabase(directory, {
        action: 'upsert',
        domain: 'knowledge',
        writeMode: 'semi_auto',
        actor: 'assistant',
        scope: 'project',
        projectId: 'proj-1',
        title: 'talB new paper finding',
        content: 'Additional finding on talB.',
        provenance: { sourceKind: 'pdf', locusTag: 'b0008' },
      });
      expect(dupCheck.action).toBe('duplicate_candidates_found');
      expect(dupCheck.candidates[0].id).toBe(base.memory.id);

      // 3. Under semi_auto, assistant updating a verified entry stages pendingUpdate instead of overwriting
      const staged = await runLongTermMemoryDatabase(directory, {
        action: 'upsert',
        domain: 'knowledge',
        id: base.memory.id,
        mode: 'merge',
        writeMode: 'semi_auto',
        actor: 'assistant',
        content: 'Paper p.5 shows talB is induced by oxidative stress.',
        changeNote: 'Added PDF evidence',
      });
      expect(staged.action).toBe('pending_confirmation');
      expect(staged.requiresReview).toBe(true);
      expect(staged.memory.content).toBe('Verified note: talB encodes transaldolase B.');
      expect(staged.memory.pendingUpdate).toBeTruthy();

      // 4. Approve the staged update -> commits + records revision v1
      const approved = await runLongTermMemoryDatabase(directory, {
        action: 'review',
        domain: 'knowledge',
        id: base.memory.id,
        decision: 'approve',
      });
      expect(approved.decision).toBe('approved');
      expect(approved.memory.version).toBe(2);
      expect(approved.memory.content).toContain('induced by oxidative stress');
      expect(approved.memory.pendingUpdate).toBeNull();

      // 5. Revision history and rollback to v1
      const revs = await runLongTermMemoryDatabase(directory, {
        action: 'revisions',
        domain: 'knowledge',
        id: base.memory.id,
      });
      expect(revs.revisions.length).toBeGreaterThanOrEqual(1);
      expect(revs.revisions[0].version).toBe(1);

      const rolled = await runLongTermMemoryDatabase(directory, {
        action: 'rollback',
        domain: 'knowledge',
        id: base.memory.id,
        version: 1,
      });
      expect(rolled.memory.content).toBe('Verified note: talB encodes transaldolase B.');
      expect(rolled.memory.version).toBe(3);

      // 6. strict_preview stages brand-new AI entries as pending_review
      const strictNew = await runLongTermMemoryDatabase(directory, {
        action: 'upsert',
        domain: 'knowledge',
        writeMode: 'strict_preview',
        actor: 'assistant',
        scope: 'project',
        projectId: 'proj-1',
        title: 'Strict draft note',
        content: 'Pending user review content',
        forceNew: true,
      });
      expect(strictNew.action).toBe('staged_for_review');
      expect(strictNew.memory.status).toBe('pending_review');

      // Rejecting pending_review draft removes it
      const rejected = await runLongTermMemoryDatabase(directory, {
        action: 'review',
        domain: 'knowledge',
        id: strictNew.memory.id,
        decision: 'reject',
      });
      expect(rejected.deleted).toBe(true);
    });

    it('supports hybrid vector embedding ranking, duplicate clustering + merge, and Markdown/BibTeX export', async () => {
      const a = await runLongTermMemoryDatabase(directory, {
        action: 'add',
        domain: 'knowledge',
        scope: 'project',
        projectId: 'proj-vec',
        entryType: 'literature',
        title: 'CRISPR base editing review',
        content: 'Cytosine and adenine base editors in bacteria.',
        provenance: {
          sourceKind: 'pdf',
          entityType: 'doi',
          entityId: '10.1000/dup-doi',
          url: 'https://doi.org/10.1000/dup-doi',
        },
      });
      const b = await runLongTermMemoryDatabase(directory, {
        action: 'add',
        domain: 'knowledge',
        scope: 'project',
        projectId: 'proj-vec',
        entryType: 'literature',
        title: 'CRISPR base editing supplementary notes',
        content: 'Off-target mitigation strategies in E. coli.',
        provenance: { sourceKind: 'pdf', entityType: 'doi', entityId: '10.1000/dup-doi' },
      });

      await runLongTermMemoryDatabase(directory, {
        action: 'set_embedding',
        domain: 'knowledge',
        id: a.memory.id,
        model: 'test-emb',
        vector: [1, 0, 0],
      });
      await runLongTermMemoryDatabase(directory, {
        action: 'set_embedding',
        domain: 'knowledge',
        id: b.memory.id,
        model: 'test-emb',
        vector: [0, 1, 0],
      });

      const vecSearch = await runLongTermMemoryDatabase(directory, {
        action: 'search',
        domain: 'knowledge',
        query: 'nonexistent-keyword-xyz',
        projectId: 'proj-vec',
        scopeMode: 'project_only',
        queryEmbedding: [0.99, 0.05, 0],
      });
      expect(vecSearch.memories[0].id).toBe(a.memory.id);

      const dups = await runLongTermMemoryDatabase(directory, { action: 'find_duplicates', domain: 'knowledge' });
      expect(dups.groups.length).toBe(1);

      const merged = await runLongTermMemoryDatabase(directory, {
        action: 'merge',
        domain: 'knowledge',
        targetId: a.memory.id,
        sourceIds: [b.memory.id],
      });
      expect(merged.mergedCount).toBe(1);
      expect(merged.memory.content).toContain('Off-target mitigation strategies');

      const md = formatEntryMarkdown(merged.memory);
      expect(md).toContain('entryType: literature');
      expect(md).toContain('# CRISPR base editing review');

      const bib = formatEntriesBibtex([merged.memory]);
      expect(bib).toContain('@misc{');
      expect(bib).toContain('doi = {10.1000/dup-doi}');

      const health = await runLongTermMemoryDatabase(directory, { action: 'health' });
      expect(health.schemaVersion).toBe(SCHEMA_VERSION);
      expect(health.embeddingCount).toBe(1);
    });

    it('builds structured knowledge extraction prompts from citation reader context', () => {
      const prompt = buildKnowledgeExtractionPromptFromCitation({
        title: 'Oxidative Stress in E. coli',
        url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/',
        entity: { type: 'pmid', id: '12345678', label: 'PMID:12345678' },
        selectionText: 'rpoS regulates katE expression.',
      });
      expect(prompt).toContain('PMID:12345678');
      expect(prompt).toContain('kb_search');
      expect(prompt).toContain('kb_upsert');
      expect(prompt).toContain('rpoS regulates katE expression.');
    });
  }
);

describe('Knowledge Base Manager Workspace Tab & UI Integration', () => {
  const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');

  it('registers knowledge document tab in workspace-host-manager, workspace-host.html, and window-management', async () => {
    const hostManagerSrc = await fs.readFile(path.join(repoRoot, 'src/main/workspace-host-manager.js'), 'utf8');
    expect(hostManagerSrc).toMatch(/\['project',\s*'circos',\s*'knowledge'(?:,\s*'protocol')?(?:,\s*'skills')?\]/);
    expect(hostManagerSrc).toContain("query: { ...(options?.query || {}), workspaceDocument: '1' }");

    const hostHtml = await fs.readFile(path.join(repoRoot, 'src/renderer/workspace-host.html'), 'utf8');
    expect(hostHtml).toContain("knowledge: 'book-open'");

    const windowMgmtSrc = await fs.readFile(path.join(repoRoot, 'src/main/window-management.js'), 'utf8');
    expect(windowMgmtSrc).toContain("createToolSurface('knowledge'");
    expect(windowMgmtSrc).toContain('getKnowledgeBaseWindow');
    expect(windowMgmtSrc).toContain('createKnowledgeBaseWindow');

    const ipcStorageSrc = await fs.readFile(path.join(repoRoot, 'src/main/ipc-storage-memory.js'), 'utf8');
    expect(ipcStorageSrc).toContain('createKnowledgeBaseWindow');
    expect(ipcStorageSrc).toContain('getAllWebContents');
  });

  it('ships redesigned theme-native knowledge-base.html with ToolTitleBar, popover tools, and detail tabs', async () => {
    const html = await fs.readFile(path.join(repoRoot, 'src/knowledge-base.html'), 'utf8');
    expect(html).toContain('renderer/css/knowledge-base.css');
    expect(html).toContain('renderer/modules/ToolTitleBar.js');
    expect(html).toContain('id="kbSidebarToggleBtn"');
    expect(html).toContain('id="kbToolsPopover"');
    expect(html).toContain('id="kbDetailTabs"');
    expect(html).toContain('id="kbListResizer"');
    expect(html).toContain('id="kbActiveFilters"');
    expect(html).toContain('data-i18n-copy');

    const css = await fs.readFile(path.join(repoRoot, 'src/renderer/css/knowledge-base.css'), 'utf8');
    expect(css).toContain('--primary-color');
    expect(css).toContain('.kb-workspace.sidebar-collapsed');
    expect(css).toContain('@media (max-width: 820px)');
  });
});

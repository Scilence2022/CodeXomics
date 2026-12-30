'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { dialog, BrowserWindow: ElectronBrowserWindow, webContents: ElectronWebContents, shell } = require('electron');
const { switchChatSessionStorage } = require('./workspace-chat-session-migration');
const { runLongTermMemoryDatabase, inferDomain } = require('./long-term-memory-sqlite');
const { syncProjectKnowledgeFolder, formatEntryMarkdown, formatEntriesBibtex } = require('./knowledge-folder-sync');
const { computeEmbedding } = require('./knowledge-embedding');
const { listWorkspaceProjects } = require('./workspace-projects');
const { CitationBookmarkStore, extractCitationEntity } = require('./citation-reader-utils');
const {
  FILE_CAPABILITIES,
  rememberApprovedDialogPaths,
  assertAllowedFileAccess,
  createSecureWebPreferences,
  parseExternalToolURL,
} = require('./security-utils');

let knowledgeManagerWindow = null;

const MEMORY_DOMAINS = new Set(['memory', 'knowledge', 'unclassified']);

function getDomain(options, { fallback = 'memory', write = false } = {}) {
  const domain = options && typeof options === 'object' && Object.hasOwn(options, 'domain') ? options.domain : fallback;
  if (!MEMORY_DOMAINS.has(domain)) throw new Error('Invalid memory/knowledge domain');
  if (write && domain === 'unclassified') throw new Error('Classify the legacy entry before changing it');
  return domain;
}

function getKnowledgeDomain(options) {
  const domain = getDomain(options, { fallback: 'knowledge' });
  if (domain !== 'knowledge') throw new Error('This operation is only available for knowledge entries');
  return domain;
}

function getEntryOptions(options) {
  return typeof options === 'string' ? { id: options } : options || {};
}

const DOMAIN_LABELS = {
  memory: 'Long-Term Memories',
  knowledge: 'Knowledge Base',
  unclassified: 'Unclassified Legacy Entries',
};
const DOMAIN_FILE_NAMES = {
  memory: 'codexomics-long-term-memories',
  knowledge: 'codexomics-knowledge-base',
  unclassified: 'codexomics-unclassified-entries',
};

// Validate the complete file before committing any entries. Previous exports used a
// shared store with no domain tag; infer only known categories, preserving ambiguity.
function prepareDomainImport(parsed, domain) {
  const entries = Array.isArray(parsed) ? parsed : parsed?.memories;
  if (!Array.isArray(entries)) throw new Error('Invalid memory/knowledge export file');
  const version = Array.isArray(parsed) ? undefined : parsed?.version;
  if (version !== undefined && ![1, 2, 3].includes(version)) {
    throw new Error('Unsupported memory/knowledge export version');
  }
  const typed = version === 3;
  if (typed ? parsed.domain !== domain : Object.hasOwn(parsed, 'domain')) {
    throw new Error('This export belongs to a different or invalid memory/knowledge domain');
  }
  const expectedDomains = { memory: 0, knowledge: 0, unclassified: 0 };
  const normalized = [];
  for (const [index, item] of entries.entries()) {
    const invalid = message => new Error(`Invalid entry ${index + 1}: ${message}`);
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      typeof item.content !== 'string' ||
      !item.content.trim() ||
      item.content.length > 50000
    ) {
      throw invalid('content is empty, invalid, or too long');
    }
    if (item.scope !== undefined && !['global', 'project'].includes(item.scope)) throw invalid('scope');
    if (item.projectId !== undefined && item.projectId !== null && typeof item.projectId !== 'string') {
      throw invalid('project ID');
    }
    if (
      item.projectIds !== undefined &&
      (!Array.isArray(item.projectIds) || !item.projectIds.every(id => typeof id === 'string' && id.trim()))
    ) {
      throw invalid('project links');
    }
    if (item.scope === 'project' && !item.projectId?.trim() && !item.projectIds?.length) {
      throw invalid('project ID missing');
    }
    for (const field of ['title', 'summary', 'category', 'entryType', 'source']) {
      if (item[field] !== undefined && typeof item[field] !== 'string') throw invalid(field);
    }
    for (const field of ['tags', 'entities']) {
      if (item[field] !== undefined && !Array.isArray(item[field])) throw invalid(field);
    }
    if (
      item.provenance !== undefined &&
      (!item.provenance || typeof item.provenance !== 'object' || Array.isArray(item.provenance))
    ) {
      throw invalid('provenance');
    }
    if (
      item.status !== undefined &&
      !['verified', 'ai_extracted', 'draft', 'pending_review', 'archived'].includes(item.status)
    ) {
      throw invalid('status');
    }
    if (item.injectionPolicy !== undefined && !['pinned', 'auto', 'manual'].includes(item.injectionPolicy)) {
      throw invalid('injection policy');
    }
    if (
      item.importance !== undefined &&
      (!Number.isSafeInteger(item.importance) || item.importance < 1 || item.importance > 5)
    ) {
      throw invalid('importance');
    }
    if (typed ? item.domain !== domain : Object.hasOwn(item, 'domain')) {
      throw invalid('domain tag does not match the export format/domain');
    }
    const itemDomain = typed ? item.domain : inferDomain(item.category, item.entryType, item.provenance);
    if (!MEMORY_DOMAINS.has(itemDomain)) throw invalid('unknown domain');
    expectedDomains[itemDomain] += 1;
    if (itemDomain !== domain) continue;
    normalized.push({
      domain,
      scope: item.scope || 'global',
      projectId: item.scope === 'project' ? item.projectId || item.projectIds?.[0] || null : null,
      projectIds: item.projectIds,
      category: item.category || 'general',
      entryType: item.entryType || item.category || 'general',
      title: item.title || '',
      summary: item.summary || '',
      content: item.content,
      tags: item.tags || [],
      provenance: item.provenance || {},
      entities: item.entities || [],
      status: item.status || 'verified',
      injectionPolicy: item.injectionPolicy || 'auto',
      source: item.source || 'import',
      importance: item.importance,
    });
  }
  return {
    entries: normalized,
    skippedDomain: entries.length - normalized.length,
    legacyUnclassified: !typed ? expectedDomains.unclassified : 0,
    countsByDomain: expectedDomains,
  };
}

function broadcastKnowledgeChanged(payload = {}) {
  try {
    const sentIds = new Set();
    const allContents = ElectronWebContents?.getAllWebContents?.() || [];
    for (const wc of allContents) {
      if (wc && !wc.isDestroyed?.()) {
        sentIds.add(wc.id);
        wc.send?.('knowledge:changed', payload);
      }
    }
    const wins = ElectronBrowserWindow?.getAllWindows?.() || [];
    for (const win of wins) {
      const wc = win && !win.isDestroyed?.() ? win.webContents : null;
      if (wc && !wc.isDestroyed?.() && !sentIds.has(wc.id)) {
        wc.send?.('knowledge:changed', payload);
      }
    }
  } catch {
    // Non-fatal broadcast
  }
}

function registerStorageMemoryIpcHandlers({ ipcMain, app, BrowserWindow = ElectronBrowserWindow, deps = null }) {
  const userData = () => app.getPath('userData');

  async function maybeSyncProjectFolders(projectIds = [], enabled = false) {
    if (!enabled) return;
    const uniqueIds = [...new Set((projectIds || []).filter(Boolean))];
    for (const projectId of uniqueIds) {
      try {
        const res = await runLongTermMemoryDatabase(userData(), {
          action: 'export_entries',
          domain: 'knowledge',
          projectId,
          includeArchived: false,
        });
        await syncProjectKnowledgeFolder(userData(), projectId, res.memories || []);
      } catch {
        // Folder sync is best-effort
      }
    }
  }

  async function maybeIndexEmbedding(memory, embeddingConfig) {
    if (memory?.domain !== 'knowledge' || !memory?.id || !embeddingConfig?.endpoint || !embeddingConfig?.model) return;
    try {
      const text = [memory.title, memory.summary, memory.content].filter(Boolean).join('\n');
      const vector = await computeEmbedding(text, embeddingConfig);
      if (vector) {
        await runLongTermMemoryDatabase(userData(), {
          action: 'set_embedding',
          domain: 'knowledge',
          id: memory.id,
          model: embeddingConfig.model,
          vector,
        });
      }
    } catch {
      // Best-effort embedding indexing
    }
  }

  function openKnowledgeBaseWindow(options = {}) {
    try {
      const wm = require('./window-management');
      if (typeof wm?.createKnowledgeBaseWindow === 'function') {
        const res = wm.createKnowledgeBaseWindow(options);
        return { success: Boolean(res?.success), reused: Boolean(res?.reused), error: res?.error };
      }
    } catch {
      // Fallback to standalone BrowserWindow in isolated environments
    }
    if (knowledgeManagerWindow && !knowledgeManagerWindow.isDestroyed()) {
      knowledgeManagerWindow.focus();
      if (options?.projectId || options?.itemId || options?.tab) {
        knowledgeManagerWindow.webContents.send('knowledge:focus-filter', options);
      }
      return { success: true, reused: true };
    }
    const win = new BrowserWindow({
      width: 1180,
      height: 760,
      minWidth: 860,
      minHeight: 560,
      webPreferences: createSecureWebPreferences(),
      title: 'Knowledge Base Manager - CodeXomics',
      icon: path.join(__dirname, '..', 'assets', 'icon.png'),
      backgroundColor: '#ffffff',
      resizable: true,
      minimizable: true,
      maximizable: true,
      show: false,
    });
    knowledgeManagerWindow = win;
    const htmlPath = path.join(__dirname, '..', 'knowledge-base.html');
    const query = {};
    if (options?.projectId) query.projectId = String(options.projectId);
    if (options?.itemId) query.itemId = String(options.itemId);
    if (options?.tab) query.tab = String(options.tab);

    win.loadFile(htmlPath, { query }).catch(error => {
      console.error('Failed to load Knowledge Base Manager:', error);
      win.destroy();
    });
    win.once('ready-to-show', () => win.show());
    win.on('closed', () => {
      if (knowledgeManagerWindow === win) knowledgeManagerWindow = null;
    });
    return { success: true, reused: false };
  }

  ipcMain.handle('storage:chat-sessions:health', async () => {
    try {
      const health = await switchChatSessionStorage(userData(), 'health');
      return { success: true, ...health };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('storage:chat-sessions:switch', async (_event, action) => {
    try {
      if (!['enable', 'disable', 'resume'].includes(action)) {
        throw new Error('Unsupported chat session storage action');
      }
      const result = await switchChatSessionStorage(userData(), action);
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:health', async (_event, options = {}) => {
    try {
      const domain = Object.hasOwn(options || {}, 'domain') ? getDomain(options) : undefined;
      const health = await runLongTermMemoryDatabase(userData(), { action: 'health', ...(domain ? { domain } : {}) });
      return { success: true, ...health };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:list', async (_event, options = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'list',
        domain: getDomain(options),
        artifactLinksOnly: options?.artifactLinksOnly === true,
        scope: options?.scope,
        scopeMode: options?.scopeMode,
        projectId: options?.projectId,
        category: options?.category,
        entryType: options?.entryType,
        status: options?.status,
        includeArchived: options?.includeArchived,
        pendingOnly: options?.pendingOnly,
        tag: options?.tag,
        sourceKind: options?.sourceKind,
        entityType: options?.entityType,
        entityValue: options?.entityValue,
        sortBy: options?.sortBy,
        limit: options?.limit,
        offset: options?.offset,
      });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message, memories: [] };
    }
  });

  ipcMain.handle('memory:get', async (_event, options = {}) => {
    try {
      const input = getEntryOptions(options);
      const req = { action: 'get', id: input.id, ids: input.ids, domain: getDomain(input) };
      const result = await runLongTermMemoryDatabase(userData(), req);
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message, memory: null, memories: [] };
    }
  });

  ipcMain.handle('memory:add', async (_event, entry = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'add',
        domain: getDomain(entry, { write: true }),
        scope: entry?.scope,
        projectId: entry?.projectId,
        projectIds: entry?.projectIds,
        category: entry?.category,
        entryType: entry?.entryType,
        title: entry?.title,
        summary: entry?.summary,
        content: entry?.content,
        tags: entry?.tags,
        provenance: entry?.provenance,
        entities: entry?.entities,
        status: entry?.status,
        injectionPolicy: entry?.injectionPolicy,
        source: entry?.source || 'user',
        importance: entry?.importance,
      });
      await maybeIndexEmbedding(result.memory, entry?.embeddingConfig);
      await maybeSyncProjectFolders(
        result.memory?.projectIds,
        result.memory?.domain === 'knowledge' && Boolean(entry?.projectFolderSync)
      );
      broadcastKnowledgeChanged({ action: 'add', id: result.memory?.id, projectIds: result.memory?.projectIds || [] });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:upsert', async (_event, entry = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'upsert',
        domain: getDomain(entry, { write: true }),
        id: entry?.id,
        mode: entry?.mode,
        writeMode: entry?.writeMode,
        actor: entry?.actor,
        confirmed: entry?.confirmed,
        forceNew: entry?.forceNew,
        autoMerge: entry?.autoMerge,
        changeNote: entry?.changeNote,
        scope: entry?.scope,
        projectId: entry?.projectId,
        projectIds: entry?.projectIds,
        category: entry?.category,
        entryType: entry?.entryType,
        title: entry?.title,
        summary: entry?.summary,
        content: entry?.content,
        tags: entry?.tags,
        provenance: entry?.provenance,
        entities: entry?.entities,
        status: entry?.status,
        injectionPolicy: entry?.injectionPolicy,
        source: entry?.source,
        importance: entry?.importance,
      });
      if (result.memory && result.action !== 'duplicate_candidates_found') {
        await maybeIndexEmbedding(result.memory, entry?.embeddingConfig);
        await maybeSyncProjectFolders(
          result.memory.projectIds,
          result.memory.domain === 'knowledge' && Boolean(entry?.projectFolderSync)
        );
        broadcastKnowledgeChanged({
          action: result.action || 'upsert',
          id: result.memory.id,
          projectIds: result.memory.projectIds || [],
        });
      }
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:update', async (_event, entry = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'update',
        domain: getDomain(entry, { write: true }),
        id: entry?.id,
        scope: entry?.scope,
        projectId: entry?.projectId,
        projectIds: entry?.projectIds,
        title: entry?.title,
        summary: entry?.summary,
        content: entry?.content,
        category: entry?.category,
        entryType: entry?.entryType,
        tags: entry?.tags,
        provenance: entry?.provenance,
        entities: entry?.entities,
        status: entry?.status,
        injectionPolicy: entry?.injectionPolicy,
        importance: entry?.importance,
        changeNote: entry?.changeNote,
        actor: entry?.actor,
      });
      await maybeIndexEmbedding(result.memory, entry?.embeddingConfig);
      await maybeSyncProjectFolders(
        result.memory?.projectIds,
        result.memory?.domain === 'knowledge' && Boolean(entry?.projectFolderSync)
      );
      broadcastKnowledgeChanged({ action: 'update', id: entry?.id, projectIds: result.memory?.projectIds || [] });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:review', async (_event, options = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'review',
        domain: getDomain(options, { write: true }),
        id: options?.id,
        decision: options?.decision,
      });
      await maybeSyncProjectFolders(
        result.memory?.projectIds,
        result.memory?.domain === 'knowledge' && Boolean(options?.projectFolderSync)
      );
      broadcastKnowledgeChanged({ action: 'review', id: options?.id });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:archive', async (_event, options) => {
    try {
      const { id } = getEntryOptions(options);
      const domain = getDomain(options, { write: true });
      const result = await runLongTermMemoryDatabase(userData(), { action: 'archive', id, domain, expectedUpdatedAt: options?.expectedUpdatedAt });
      broadcastKnowledgeChanged({ action: 'archive', id });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:restore', async (_event, options) => {
    try {
      const { id } = getEntryOptions(options);
      const domain = getDomain(options, { write: true });
      const result = await runLongTermMemoryDatabase(userData(), { action: 'restore', id, domain });
      broadcastKnowledgeChanged({ action: 'restore', id });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:delete', async (_event, options) => {
    try {
      const { id } = getEntryOptions(options);
      const domain = getDomain(options, { write: true });
      const result = await runLongTermMemoryDatabase(userData(), { action: 'delete', id, domain });
      broadcastKnowledgeChanged({ action: 'delete', id });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:clear', async (_event, options = {}) => {
    try {
      if (options?.scope !== undefined && !['global', 'project'].includes(options.scope)) {
        throw new Error('Invalid clear scope');
      }
      if (options?.scope === 'project' && !options?.projectId?.trim()) throw new Error('Project ID is required');
      if (options?.projectId && options?.scope !== 'project') {
        throw new Error('Specify project scope to clear a project');
      }
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'clear',
        domain: getDomain(options, { write: true }),
        scope: options?.scope,
        projectId: options?.projectId,
      });
      broadcastKnowledgeChanged({ action: 'clear', domain: getDomain(options) });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:classify', async (_event, options = {}) => {
    try {
      if (!['memory', 'knowledge'].includes(options?.targetDomain)) throw new Error('Choose Memory or Knowledge Base');
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'classify',
        domain: 'unclassified',
        targetDomain: options.targetDomain,
        id: options?.id,
      });
      broadcastKnowledgeChanged({ action: 'classify', id: options?.id, domain: options.targetDomain });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:revisions', async (_event, options = {}) => {
    try {
      const id = typeof options === 'string' ? options : options?.id;
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'revisions',
        domain: getDomain(options),
        id,
        limit: options?.limit,
      });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message, revisions: [] };
    }
  });

  ipcMain.handle('memory:rollback', async (_event, options = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'rollback',
        domain: getDomain(options, { write: true }),
        id: options?.id,
        version: options?.version,
      });
      broadcastKnowledgeChanged({ action: 'rollback', id: options?.id });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:find-duplicates', async (_event, options = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'find_duplicates',
        domain: getDomain(options),
      });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message, groups: [] };
    }
  });

  ipcMain.handle('memory:merge', async (_event, options = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'merge',
        domain: getDomain(options, { write: true }),
        targetId: options?.targetId,
        sourceIds: options?.sourceIds,
        summary: options?.summary,
      });
      broadcastKnowledgeChanged({ action: 'merge', id: options?.targetId });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:bulk-update', async (_event, options = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'bulk_update',
        domain: getDomain(options, { write: true }),
        ids: options?.ids,
        operation: options?.operation,
        tags: options?.tags,
        projectId: options?.projectId,
        moveToProject: options?.moveToProject,
      });
      broadcastKnowledgeChanged({ action: 'bulk_update' });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:unlink-project', async (_event, options = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'unlink_project',
        domain: getDomain(options, { write: true }),
        projectId: options?.projectId,
        strategy: options?.strategy,
      });
      broadcastKnowledgeChanged({ action: 'unlink_project', projectId: options?.projectId });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:project-counts', async (_event, options = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'project_counts',
        domain: getDomain(options),
      });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message, counts: {} };
    }
  });

  ipcMain.handle('memory:list-facets', async (_event, options = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), { action: 'list_facets', domain: getDomain(options) });
      return { success: true, ...result };
    } catch (error) {
      return {
        success: false,
        error: error.message,
        tags: [],
        entryTypes: {},
        statuses: {},
        sourceKinds: {},
        projectCounts: {},
      };
    }
  });

  ipcMain.handle('memory:list-projects', async () => {
    try {
      const projects = await listWorkspaceProjects(userData());
      return { success: true, projects };
    } catch (error) {
      return { success: false, error: error.message, projects: [] };
    }
  });

  ipcMain.handle('memory:sync-project-folder', async (_event, options) => {
    try {
      const projectId = typeof options === 'string' ? options : options?.projectId;
      const domain = getKnowledgeDomain(options);
      if (!projectId) throw new Error('projectId is required');
      const res = await runLongTermMemoryDatabase(userData(), {
        action: 'export_entries',
        domain,
        projectId,
        includeArchived: false,
      });
      const synced = await syncProjectKnowledgeFolder(userData(), projectId, res.memories || []);
      return { success: true, ...synced };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:search', async (_event, options = {}) => {
    try {
      const domain = getDomain(options);
      let queryEmbedding = null;
      if (
        domain === 'knowledge' &&
        options?.searchMode === 'hybrid_embedding' &&
        options?.query &&
        options?.embeddingConfig?.endpoint &&
        options?.embeddingConfig?.model
      ) {
        queryEmbedding = await computeEmbedding(options.query, options.embeddingConfig);
      }
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'search',
        domain,
        exactShortTerms: options?.exactShortTerms === true,
        query: options?.query || '',
        projectId: options?.projectId || null,
        scopeMode: options?.scopeMode || 'global_and_project',
        scope: options?.scope,
        category: options?.category,
        sourceKind: options?.sourceKind,
        entryType: options?.entryType,
        status: options?.status,
        tag: options?.tag,
        includeArchived: options?.includeArchived,
        pendingOnly: options?.pendingOnly,
        sortBy: options?.sortBy,
        queryEmbedding,
        limit: options?.limit,
      });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message, memories: [] };
    }
  });

  ipcMain.handle('memory:recall', async (_event, options = {}) => {
    try {
      const domain = getDomain(options);
      if (domain === 'unclassified') throw new Error('Classify legacy entries before using them as AI context');
      let queryEmbedding = null;
      if (
        domain === 'knowledge' &&
        options?.searchMode === 'hybrid_embedding' &&
        options?.query &&
        options?.embeddingConfig?.endpoint &&
        options?.embeddingConfig?.model
      ) {
        queryEmbedding = await computeEmbedding(options.query, options.embeddingConfig);
      }
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'recall',
        domain,
        query: options?.query || '',
        projectId: options?.projectId || null,
        scopeMode: options?.scopeMode || 'global_and_project',
        contextEntities: options?.contextEntities,
        queryEmbedding,
        maxItems: options?.maxItems,
        maxChars: options?.maxChars,
      });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message, memories: [], promptBlock: '' };
    }
  });

  ipcMain.handle('memory:export', async (_event, options = {}) => {
    try {
      const domain = getDomain(options);
      const format = ['markdown', 'bibtex', 'json'].includes(options?.format) ? options.format : 'json';
      if (format === 'bibtex' && domain !== 'knowledge') throw new Error('BibTeX exports require Knowledge Base');
      if (options?.scope !== undefined && !['global', 'project'].includes(options.scope)) {
        throw new Error('Invalid export scope');
      }
      const { memories } = await runLongTermMemoryDatabase(userData(), {
        action: 'export_entries',
        domain,
        projectId: options?.projectId || undefined,
        scope: options?.scope || undefined,
        includeArchived: true,
      });
      const extMap = { json: 'json', markdown: 'md', bibtex: 'bib' };
      const nameMap = { json: 'JSON Files', markdown: 'Markdown Files', bibtex: 'BibTeX Files' };
      const defaultFile = `${DOMAIN_FILE_NAMES[domain]}.${extMap[format]}`;
      const picked = await dialog.showSaveDialog({
        title: `Export ${DOMAIN_LABELS[domain]}`,
        defaultPath: defaultFile,
        filters: [{ name: nameMap[format], extensions: [extMap[format]] }],
      });
      if (picked.canceled || !picked.filePath) return { success: true, canceled: true };
      rememberApprovedDialogPaths(picked, {
        source: 'long-term-memory-export',
        capabilities: [FILE_CAPABILITIES.READ, FILE_CAPABILITIES.WRITE],
        operation: 'memory:export',
      });
      const safePath = assertAllowedFileAccess(app, picked.filePath, {
        operation: `export ${DOMAIN_LABELS[domain]}`,
        resolvePhysical: true,
      });
      let payload;
      if (format === 'markdown') {
        payload = memories.map(formatEntryMarkdown).join('\n\n---\n\n');
      } else if (format === 'bibtex') {
        payload = formatEntriesBibtex(memories);
      } else {
        payload = JSON.stringify({ version: 3, domain, exportedAt: new Date().toISOString(), memories }, null, 2);
      }
      const tmp = `${safePath}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(tmp, payload, 'utf8');
        await fs.rename(tmp, safePath);
      } finally {
        await fs.rm(tmp, { force: true });
      }
      return { success: true, canceled: false, exported: memories.length, format, domain };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:import', async (_event, options = {}) => {
    try {
      // The explicit unclassified import is the one exception to its read-only UI:
      // ambiguous legacy records remain quarantined until the user classifies them.
      const domain = getDomain(options);
      const picked = await dialog.showOpenDialog({
        title: `Import ${DOMAIN_LABELS[domain]}`,
        properties: ['openFile'],
        filters: [{ name: 'JSON Files', extensions: ['json'] }],
      });
      if (picked.canceled || !picked.filePaths?.length) return { success: true, canceled: true };
      rememberApprovedDialogPaths(picked, {
        source: 'long-term-memory-import',
        capabilities: [FILE_CAPABILITIES.READ],
        operation: 'memory:import',
      });
      const safePath = assertAllowedFileAccess(app, picked.filePaths[0], {
        operation: `import ${DOMAIN_LABELS[domain]}`,
        capability: FILE_CAPABILITIES.READ,
        mustExist: true,
        resolvePhysical: true,
      });
      const parsed = JSON.parse(await fs.readFile(safePath, 'utf8'));
      const { entries, ...report } = prepareDomainImport(parsed, domain);
      const result = entries.length
        ? await runLongTermMemoryDatabase(userData(), { action: 'import_entries', domain, entries })
        : { imported: 0, deduplicated: 0 };
      broadcastKnowledgeChanged({ action: 'import', domain, imported: result.imported });
      return { success: true, canceled: false, domain, ...result, ...report };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:import-bookmarks', async (_event, options = {}) => {
    try {
      const domain = getKnowledgeDomain(options);
      const store = new CitationBookmarkStore(userData());
      const items = await store.list();
      let imported = 0;
      let deduplicated = 0;
      for (const item of items) {
        const isProj = typeof item.scope === 'string' && item.scope.startsWith('project:');
        const projectId = isProj ? item.scope.slice('project:'.length) : null;
        const entity = extractCitationEntity(item.url);
        const res = await runLongTermMemoryDatabase(userData(), {
          action: 'add',
          domain,
          scope: isProj && projectId ? 'project' : 'global',
          projectId,
          category: 'fact',
          entryType:
            entity?.type === 'pmid' || entity?.type === 'doi' || entity?.type === 'pmc' ? 'literature' : 'webpage',
          title: item.title || item.label || item.url,
          summary: [item.label, item.title, item.url].filter(Boolean).join(' · '),
          content: `Reference: ${item.title || item.url}\nURL: ${item.url}${entity?.label ? `\nIdentifier: ${entity.label}` : ''}`,
          tags: ['bookmark', ...(entity?.type ? [entity.type] : [])],
          provenance: {
            sourceKind: 'webpage',
            url: item.url,
            canonicalUrl: item.url,
            documentTitle: item.title || '',
            entityType: entity?.type || '',
            entityId: entity?.id || '',
          },
          source: 'bookmark-import',
          importance: 3,
          status: 'verified',
        });
        if (res.deduplicated) deduplicated += 1;
        else imported += 1;
      }
      broadcastKnowledgeChanged({ action: 'import-bookmarks', imported });
      return { success: true, imported, deduplicated, total: items.length };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:open-manager', async (_event, options = {}) => {
    try {
      return openKnowledgeBaseWindow(options);
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:navigate-provenance', async (_event, provenance = {}) => {
    try {
      const prov = provenance && typeof provenance === 'object' ? provenance : {};
      const mainWin = deps?.getCurrentMainWindow?.() || null;

      if (prov.url) {
        const safeUrl = parseExternalToolURL(prov.url);
        if (!safeUrl) return { success: false, error: 'Invalid reference URL' };
        const wm = require('./window-management');
        if (mainWin && !mainWin.isDestroyed() && typeof wm.openCitationReader === 'function') {
          wm.openCitationReader(mainWin, safeUrl, { focus: true });
          return { success: true, navigated: 'citation_reader' };
        }
        await shell.openExternal(safeUrl.href);
        return { success: true, navigated: 'external_browser' };
      }

      if (prov.filePath) {
        const safePath = assertAllowedFileAccess(app, prov.filePath, {
          operation: 'open knowledge provenance file',
          capability: FILE_CAPABILITIES.READ,
          mustExist: true,
        });
        await shell.openPath(safePath);
        return { success: true, navigated: 'local_file' };
      }

      if ((prov.geneName || prov.locusTag || prov.chromosome) && mainWin && !mainWin.isDestroyed()) {
        mainWin.focus?.();
        const query = prov.locusTag || prov.geneName || `${prov.chromosome}:${prov.start || 1}-${prov.end || 1000}`;
        mainWin.webContents?.send?.('citation-search', query);
        return { success: true, navigated: 'genome_view', query };
      }

      return { success: false, error: 'No navigable provenance target found' };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
}

module.exports = { registerStorageMemoryIpcHandlers, prepareDomainImport };

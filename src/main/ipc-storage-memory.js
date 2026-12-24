'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { dialog, BrowserWindow: ElectronBrowserWindow, webContents: ElectronWebContents, shell } = require('electron');
const { switchChatSessionStorage } = require('./workspace-chat-session-migration');
const { runLongTermMemoryDatabase } = require('./long-term-memory-sqlite');
const {
  syncProjectKnowledgeFolder,
  formatEntryMarkdown,
  formatEntriesBibtex,
} = require('./knowledge-folder-sync');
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
          action: 'list',
          projectId,
          limit: 500,
        });
        await syncProjectKnowledgeFolder(userData(), projectId, res.memories || []);
      } catch {
        // Folder sync is best-effort
      }
    }
  }

  async function maybeIndexEmbedding(memory, embeddingConfig) {
    if (!memory?.id || !embeddingConfig?.endpoint || !embeddingConfig?.model) return;
    try {
      const text = [memory.title, memory.summary, memory.content].filter(Boolean).join('\n');
      const vector = await computeEmbedding(text, embeddingConfig);
      if (vector) {
        await runLongTermMemoryDatabase(userData(), {
          action: 'set_embedding',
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

  ipcMain.handle('memory:health', async () => {
    try {
      const health = await runLongTermMemoryDatabase(userData(), { action: 'health' });
      return { success: true, ...health };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:list', async (_event, options = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'list',
        scope: options?.scope,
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
      const req = typeof options === 'string' ? { action: 'get', id: options } : { action: 'get', ...options };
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
      await maybeSyncProjectFolders(result.memory?.projectIds, Boolean(entry?.projectFolderSync));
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
        await maybeSyncProjectFolders(result.memory.projectIds, Boolean(entry?.projectFolderSync));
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
      await maybeSyncProjectFolders(result.memory?.projectIds, Boolean(entry?.projectFolderSync));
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
        id: options?.id,
        decision: options?.decision,
      });
      await maybeSyncProjectFolders(result.memory?.projectIds, Boolean(options?.projectFolderSync));
      broadcastKnowledgeChanged({ action: 'review', id: options?.id });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:archive', async (_event, id) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), { action: 'archive', id });
      broadcastKnowledgeChanged({ action: 'archive', id });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:restore', async (_event, id) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), { action: 'restore', id });
      broadcastKnowledgeChanged({ action: 'restore', id });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:delete', async (_event, id) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), { action: 'delete', id });
      broadcastKnowledgeChanged({ action: 'delete', id });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:clear', async (_event, options = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'clear',
        scope: options?.scope,
        projectId: options?.projectId,
      });
      broadcastKnowledgeChanged({ action: 'clear' });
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
        id: options?.id,
        version: options?.version,
      });
      broadcastKnowledgeChanged({ action: 'rollback', id: options?.id });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:find-duplicates', async () => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), { action: 'find_duplicates' });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message, groups: [] };
    }
  });

  ipcMain.handle('memory:merge', async (_event, options = {}) => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'merge',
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
        projectId: options?.projectId,
        strategy: options?.strategy,
      });
      broadcastKnowledgeChanged({ action: 'unlink_project', projectId: options?.projectId });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:project-counts', async () => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), { action: 'project_counts' });
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message, counts: {} };
    }
  });

  ipcMain.handle('memory:list-facets', async () => {
    try {
      const result = await runLongTermMemoryDatabase(userData(), { action: 'list_facets' });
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

  ipcMain.handle('memory:sync-project-folder', async (_event, projectId) => {
    try {
      if (!projectId) throw new Error('projectId is required');
      const res = await runLongTermMemoryDatabase(userData(), {
        action: 'list',
        projectId,
        limit: 500,
      });
      const synced = await syncProjectKnowledgeFolder(userData(), projectId, res.memories || []);
      return { success: true, ...synced };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:search', async (_event, options = {}) => {
    try {
      let queryEmbedding = null;
      if (
        options?.searchMode === 'hybrid_embedding' &&
        options?.query &&
        options?.embeddingConfig?.endpoint &&
        options?.embeddingConfig?.model
      ) {
        queryEmbedding = await computeEmbedding(options.query, options.embeddingConfig);
      }
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'search',
        query: options?.query || '',
        projectId: options?.projectId || null,
        scopeMode: options?.scopeMode || 'global_and_project',
        entryType: options?.entryType,
        status: options?.status,
        tag: options?.tag,
        includeArchived: options?.includeArchived,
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
      let queryEmbedding = null;
      if (
        options?.searchMode === 'hybrid_embedding' &&
        options?.query &&
        options?.embeddingConfig?.endpoint &&
        options?.embeddingConfig?.model
      ) {
        queryEmbedding = await computeEmbedding(options.query, options.embeddingConfig);
      }
      const result = await runLongTermMemoryDatabase(userData(), {
        action: 'recall',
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
      const format = ['markdown', 'bibtex', 'json'].includes(options?.format) ? options.format : 'json';
      const { memories } = await runLongTermMemoryDatabase(userData(), {
        action: 'list',
        projectId: options?.projectId || undefined,
        scope: options?.scope || undefined,
        limit: 500,
      });
      const extMap = { json: 'json', markdown: 'md', bibtex: 'bib' };
      const nameMap = { json: 'JSON Files', markdown: 'Markdown Files', bibtex: 'BibTeX Files' };
      const defaultFile =
        format === 'markdown'
          ? 'codexomics-knowledge-base.md'
          : format === 'bibtex'
            ? 'codexomics-knowledge-references.bib'
            : 'codexomics-long-term-memories.json';

      const picked = await dialog.showSaveDialog({
        title: 'Export Knowledge Base',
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
        operation: 'export long-term memories',
        resolvePhysical: true,
      });
      let payload;
      if (format === 'markdown') {
        payload = memories.map(formatEntryMarkdown).join('\n\n---\n\n');
      } else if (format === 'bibtex') {
        payload = formatEntriesBibtex(memories);
      } else {
        payload = JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), memories }, null, 2);
      }
      const tmp = `${safePath}.${randomUUID()}.tmp`;
      await fs.writeFile(tmp, payload, 'utf8');
      await fs.rename(tmp, safePath);
      return { success: true, canceled: false, exported: memories.length, format };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:import', async () => {
    try {
      const picked = await dialog.showOpenDialog({
        title: 'Import Knowledge Base / Long-Term Memories',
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
        operation: 'import long-term memories',
        capability: FILE_CAPABILITIES.READ,
        mustExist: true,
        resolvePhysical: true,
      });
      const parsed = JSON.parse(await fs.readFile(safePath, 'utf8'));
      const entries = Array.isArray(parsed?.memories) ? parsed.memories : Array.isArray(parsed) ? parsed : null;
      if (!entries) throw new Error('Invalid memory export file');
      let imported = 0;
      let deduplicated = 0;
      for (const item of entries.slice(0, 1000)) {
        if (!item || typeof item.content !== 'string' || !item.content.trim()) continue;
        const res = await runLongTermMemoryDatabase(userData(), {
          action: 'add',
          scope: item.scope === 'project' && (item.projectId || item.projectIds?.length) ? 'project' : 'global',
          projectId: item.scope === 'project' ? item.projectId || item.projectIds?.[0] || null : null,
          projectIds: Array.isArray(item.projectIds) ? item.projectIds : undefined,
          category: item.category || 'general',
          entryType: item.entryType || item.category || 'general',
          title: item.title || '',
          summary: item.summary || '',
          content: item.content,
          tags: Array.isArray(item.tags) ? item.tags : [],
          provenance: item.provenance && typeof item.provenance === 'object' ? item.provenance : {},
          entities: Array.isArray(item.entities) ? item.entities : [],
          status: item.status || 'verified',
          injectionPolicy: item.injectionPolicy || 'auto',
          source: item.source || 'import',
          importance: item.importance,
        });
        if (res.deduplicated) deduplicated += 1;
        else imported += 1;
      }
      broadcastKnowledgeChanged({ action: 'import', imported });
      return { success: true, canceled: false, imported, deduplicated };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('memory:import-bookmarks', async () => {
    try {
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
          scope: isProj && projectId ? 'project' : 'global',
          projectId,
          category: 'fact',
          entryType: entity?.type === 'pmid' || entity?.type === 'doi' || entity?.type === 'pmc' ? 'literature' : 'webpage',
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

module.exports = { registerStorageMemoryIpcHandlers };

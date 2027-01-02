'use strict';
// @ts-check

const fs = require('node:fs/promises');
const { captureSummary, normalizeSummaries } = require('./genome-summaries');
const { compareGenomes } = require('./comparative-genome-service');
const { WorkspaceReadIndex } = require('./workspace-read-index');
const { AnalysisRunStore, formatRunMarkdown } = require('./analysis-run-store');
const {
  workspaceOverview,
  listWorkspaceProjects,
  resolveMostRecentProjectId,
  touchRecentProject,
  getProjectGenomeEntries,
  getProjectFileEntries,
  getProjectProtocolReferences,
} = require('./workspace-projects');
const GenomeRegistry = require('../shared/genome-registry');
const { isSafeProtocolId } = require('../shared/protocol-schema');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const workspaceHostManager = require('./workspace-host-manager');
const { describeActiveContext, describeDocumentContext, withPinnedMetadata } = require('./workspace-context-identity');
const { isReadOnlyToolCall, isWorkspaceBenchmark, requiresWindowTarget } = require('../shared/tool-side-effects');
const { WorkspaceChatSessionStore } = require('./workspace-chat-session-store');
const {
  FILE_CAPABILITIES,
  rememberApprovedDialogPaths,
  assertAllowedFileAccess,
  isMainFrameAtFile,
  isWindowAtFile,
} = require('./security-utils');
const {
  readWorkspaceDocumentTab,
  getWorkspaceDocumentMetadata,
  INTERNAL_DOCUMENT_ERROR,
  extractDocumentFromBuffer,
  extractDocumentFromFile,
  sliceExtractedDocument,
} = require('./document-reader');

const ALLOWED_SETTINGS_CHANNELS = new Set([
  'chatbox-settings',
  'configure-llms',
  'mcp-settings',
  'multi-agent-settings',
  'general-settings',
  'open-settings',
  'configure-search',
  'configure-external-tools',
]);

const DEFAULT_TOOL_TIMEOUT_MS = 60000;
const MAX_TOOL_TIMEOUT_MS = 10 * 60 * 1000;

function registerWorkspaceChatIpcHandlers({
  ipcMain,
  app,
  dialog = null,
  BrowserWindow,
  windowRegistry,
  toolGateway,
  headlessGenomeService = null,
  getCurrentMainWindow,
  sessionStore = null,
  analysisRunStore = null,
}) {
  const store =
    sessionStore ||
    new WorkspaceChatSessionStore({
      storageFilePath: path.join(app.getPath('userData'), 'workspace-chat-sessions.json'),
    });
  const readIndex = app?.getPath && process.versions.electron ? new WorkspaceReadIndex(app.getPath('userData')) : null;
  if (readIndex) app.once?.('before-quit', () => readIndex.close());
  const runStore =
    analysisRunStore ||
    (app?.getPath
      ? new AnalysisRunStore({
          storageFilePath: path.join(app.getPath('userData'), 'workspace-analysis-runs.json'),
          readIndex,
        })
      : null);

  /** @type {Map<string, AbortController>} */
  const activeToolControllers = new Map();
  const benchmarkDisplays = new WeakMap();
  const pendingProjects = new WeakMap();
  const MAX_CACHED_CHAT_ATTACHMENTS = 20;
  /** @type {WeakMap<object, Map<string, { documentId: string, parsed: any }>>} */
  const chatAttachmentDocuments = new WeakMap();
  /** @type {Map<string, { documentId: string, parsed: any }>} */
  const fallbackAttachmentDocuments = new Map();

  function getAttachmentCacheForSender(sender) {
    if (!sender || typeof sender !== 'object') {
      return fallbackAttachmentDocuments;
    }
    let cache = chatAttachmentDocuments.get(sender);
    if (!cache) {
      cache = new Map();
      chatAttachmentDocuments.set(sender, cache);
      if (typeof sender.once === 'function') {
        sender.once('destroyed', () => {
          cache.clear();
          chatAttachmentDocuments.delete(sender);
        });
      }
    }
    return cache;
  }

  function storeChatAttachmentDocument(sender, parsed) {
    const cache = getAttachmentCacheForSender(sender);
    const documentId = `attachment-${randomUUID().slice(0, 12)}`;
    const entry = { documentId, parsed };
    cache.set(documentId, entry);
    while (cache.size > MAX_CACHED_CHAT_ATTACHMENTS) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
    return entry;
  }

  function getLatestChatAttachment(sender) {
    const cache = getAttachmentCacheForSender(sender);
    let latest = null;
    for (const entry of cache.values()) {
      latest = entry;
    }
    return latest;
  }

  function findChatAttachmentByPath(sender, targetPath) {
    if (!targetPath) return null;
    const normalized = path.resolve(targetPath);
    const cache = getAttachmentCacheForSender(sender);
    let matched = null;
    for (const entry of cache.values()) {
      const candidatePath = entry?.parsed?.filePath;
      if (typeof candidatePath === 'string' && candidatePath && path.resolve(candidatePath) === normalized) {
        matched = entry;
      }
    }
    return matched;
  }

  function resolveWorkspaceForEvent(event, { strict = false } = {}) {
    const sender = event?.sender;
    if (!sender) return null;

    const byChat = workspaceHostManager.getWorkspaceForChatWebContents?.(sender);
    if (byChat) return byChat;

    if (windowRegistry) {
      for (const [windowId, entry] of windowRegistry.entries()) {
        const win = entry?.window || entry;
        if (win && !win.isDestroyed?.() && win.webContents === sender) {
          const byView = workspaceHostManager.getWorkspaceForWindowId?.(windowId);
          if (byView) return byView;
        }
      }
    }

    // A document's actual WebContents identifies its host, independently
    // of the original owner, current focus, title or active genome tab.
    for (const host of workspaceHostManager.workspaces.values()) {
      for (const doc of host.documents?.values() || []) {
        if (!doc.isDestroyed() && doc.webContents === sender) return host;
      }
    }

    const hostWindow = BrowserWindow?.fromWebContents?.(sender);
    if (hostWindow) {
      const byHost = workspaceHostManager.getWorkspaceForHost?.(hostWindow);
      if (byHost && (!strict || hostWindow.webContents === sender)) return byHost;
      if (strict) return null;
      const source = hostWindow.__activeDocument?.source;
      if (source && !source.isDestroyed()) return workspaceHostManager.getWorkspaceForWindowId(source.windowId);
      if (byHost?.viewIds?.length) return byHost;
    }

    if (strict) return null;
    const fallbackWin = typeof getCurrentMainWindow === 'function' ? getCurrentMainWindow() : null;
    if (fallbackWin?.windowId) {
      return workspaceHostManager.getWorkspaceForWindowId?.(fallbackWin.windowId) || null;
    }

    return null;
  }

  async function readDocument(doc, limit) {
    return readWorkspaceDocumentTab(doc, { maxChars: limit });
  }

  function findDocumentByContextId(documentId, workspace, turn) {
    if (turn) {
      // Only the explicitly selected document handles pinned at begin-turn.
      // A new focus, replacement tab or guessed ID cannot widen scope.
      const allowed = turn.documentTargets || new Set();
      let id = documentId || (allowed.size === 1 ? [...allowed][0] : null);
      if (!id && allowed.size > 1 && turn.documentHandles) {
        const readableIds = [...allowed].filter(candidateId => {
          const handle = turn.documentHandles.get(candidateId);
          return handle && !handle.isDestroyed?.() && !getWorkspaceDocumentMetadata(handle).metadataOnly;
        });
        if (readableIds.length === 1) {
          id = readableIds[0];
        }
      }
      if (!id || !allowed.has(id)) return null;
      for (const host of workspaceHostManager.workspaces.values()) {
        for (const doc of host.documents.values()) {
          if (
            !doc.isDestroyed() &&
            doc.contextId === id &&
            (!turn.documentHandles || turn.documentHandles.get(id) === doc)
          ) {
            return doc;
          }
        }
      }
      return null;
    }
    // Outside a model turn, the sender may read only its own workspace.
    if (documentId) {
      return (
        [...(workspace?.documents?.values?.() || [])].find(doc => !doc.isDestroyed() && doc.contextId === documentId) ||
        null
      );
    }
    if (workspace?.activeDocumentId) {
      const activeDoc = workspace.documents?.get?.(workspace.activeDocumentId);
      if (activeDoc && !activeDoc.isDestroyed()) return activeDoc;
    }
    return null;
  }

  ipcMain.handle('parse-chat-attachment', async (event, options = {}) => {
    try {
      const { data, fileName, mimeType, filePath, maxChars } = options || {};
      let buffer = null;
      if (Buffer.isBuffer(data)) {
        buffer = data;
      } else if (data instanceof Uint8Array || ArrayBuffer.isView(data)) {
        buffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
      } else if (data instanceof ArrayBuffer) {
        buffer = Buffer.from(data);
      }
      if (!buffer || buffer.byteLength === 0) {
        return { success: false, error: 'Attachment data is empty or missing.' };
      }

      const safeName = typeof fileName === 'string' && fileName.trim() ? fileName.trim() : '';
      const cleanPath = typeof filePath === 'string' && filePath.trim() ? filePath.trim() : '';
      const parsed = await extractDocumentFromBuffer(buffer, {
        filePath: safeName || cleanPath,
        contentType: typeof mimeType === 'string' ? mimeType : '',
      });
      const enriched = {
        ...parsed,
        title: path.basename(safeName || cleanPath || 'attachment'),
        ...(cleanPath ? { filePath: cleanPath } : {}),
        sizeBytes: buffer.byteLength,
      };
      const entry = storeChatAttachmentDocument(event?.sender, enriched);
      const sliced = sliceExtractedDocument(enriched, {
        maxChars: Number.isFinite(Number(maxChars)) ? Number(maxChars) : 30000,
      });
      return {
        success: true,
        source: 'attachment',
        documentId: entry.documentId,
        ...sliced,
      };
    } catch (error) {
      return { success: false, error: error?.message || String(error) };
    }
  });

  ipcMain.handle('read-document', async (event, options = {}) => {
    try {
      const { documentId, filePath, startPage, endPage, sheet, search, offset, maxChars } = options || {};
      const queryOpts = { startPage, endPage, sheet, search, offset, maxChars };
      const trimmedDocId = typeof documentId === 'string' ? documentId.trim() : '';
      const trimmedFilePath = typeof filePath === 'string' ? filePath.trim() : '';

      if (trimmedDocId) {
        const attachmentCache = getAttachmentCacheForSender(event?.sender);
        const cachedAttachment = attachmentCache.get(trimmedDocId);
        if (cachedAttachment) {
          const sliced = sliceExtractedDocument(cachedAttachment.parsed, queryOpts);
          return {
            success: true,
            source: 'attachment',
            documentId: cachedAttachment.documentId,
            ...sliced,
          };
        }
      }

      const workspace = resolveWorkspaceForEvent(event, { strict: true });
      const turn = turns.get(event?.sender);
      const doc = findDocumentByContextId(trimmedDocId, workspace, turn);
      if (trimmedDocId) {
        if (!doc) {
          return { success: false, error: 'Requested document is unavailable or outside the current workspace scope.' };
        }
        if (getWorkspaceDocumentMetadata(doc).metadataOnly) return { success: false, error: INTERNAL_DOCUMENT_ERROR };
        if (trimmedFilePath) return { success: false, error: 'Specify either a documentId or a filePath, not both.' };
        const snapshot = await readWorkspaceDocumentTab(doc, queryOpts);
        return { success: true, source: 'tab', ...snapshot };
      }

      if (trimmedFilePath) {
        const cachedByPath = findChatAttachmentByPath(event?.sender, trimmedFilePath);
        if (cachedByPath) {
          const sliced = sliceExtractedDocument(cachedByPath.parsed, queryOpts);
          return {
            success: true,
            source: 'attachment',
            documentId: cachedByPath.documentId,
            ...sliced,
          };
        }
        const safePath = assertAllowedFileAccess(app, trimmedFilePath, {
          operation: 'read document',
          mustExist: true,
        });
        const parsed = await extractDocumentFromFile(safePath);
        const sliced = sliceExtractedDocument(parsed, queryOpts);
        return { success: true, source: 'file', ...sliced };
      }

      if (doc) {
        if (getWorkspaceDocumentMetadata(doc).metadataOnly) return { success: false, error: INTERNAL_DOCUMENT_ERROR };
        const snapshot = await readWorkspaceDocumentTab(doc, queryOpts);
        return { success: true, source: 'tab', ...snapshot };
      }
      if (turn?.documentTargets?.size > 1) {
        return { success: false, error: 'Multiple scoped documents are available. Specify a documentId.' };
      }

      if (!trimmedDocId) {
        const latestAttachment = getLatestChatAttachment(event?.sender);
        if (latestAttachment) {
          const sliced = sliceExtractedDocument(latestAttachment.parsed, queryOpts);
          return {
            success: true,
            source: 'attachment',
            documentId: latestAttachment.documentId,
            ...sliced,
          };
        }
      }

      return {
        success: false,
        error: trimmedDocId
          ? `Open document tab '${trimmedDocId}' was not found. Provide an active documentId or a local filePath.`
          : 'No active document tab found and no filePath was provided.',
      };
    } catch (error) {
      return {
        success: false,
        error: error?.message || String(error),
        ...(error?.errorCode === 'UNSUPPORTED_DOCUMENT_FORMAT' && { errorCode: error.errorCode }),
      };
    }
  });

  function cleanAgentTitle(rawTitle) {
    let title = String(rawTitle || '')
      .replace(/^CodeXomics(?:\s+v[\d.]+)?(?:\s+\[win_[^\]]+\])?(?:\s+[-–—|·]\s+)?/i, '')
      .replace(/\s*\[win_[^\]]+\]\s*$/i, '')
      .replace(/(?:^|\s+[-–—|·]\s+)CodeXomics(?:\s+v[\d.]+)?\s*$/i, '')
      .trim();
    if (!title) return 'New Tab';
    if (/^(?:\/|[a-zA-Z]:[\\/]|~\/)/.test(title)) {
      title = path.basename(title.replace(/\\/g, '/'));
    }
    return title.length > 40 ? title.slice(0, 39).trimEnd() + '…' : title;
  }

  function agentName(host) {
    const doc = host.documents?.get?.(host.activeDocumentId);
    const docTitle = doc ? getWorkspaceDocumentMetadata(doc).title : null;
    const activeEntry = host.activeViewId ? windowRegistry?.get?.(host.activeViewId) : null;
    const rawTitle = docTitle || activeEntry?.genomeName || host.window?.getTitle?.() || '';
    const title = cleanAgentTitle(rawTitle);
    const num = host.workspaceId?.split('_')[2] || '';
    return num ? `Agent ${num} · ${title}` : title;
  }

  // Only a live genome renderer can submit an intent to its own workspace.
  // Send a one-use ticket first so expired requests cannot run on a late boot.
  const deliveries = new Map();
  ipcMain.handle('workspace-chat:submit', (event, { kind, text } = {}) => {
    const source = workspaceHostManager.getAllViewHandles().find(handle => handle.webContents === event.sender);
    const host = source && workspaceHostManager.getWorkspaceForWindowId(source.windowId);
    if (!host || !['draft', 'send'].includes(kind) || typeof text !== 'string' ||
        !text.trim() || text.length > (kind === 'draft' ? 8000 : 64000)) {
      return { success: false, error: 'Invalid workspace chat request.' };
    }
    const opened = workspaceHostManager.setWorkspaceChatVisible(host, true, { focus: true });
    if (!opened.success) return opened;
    const recipient = host.chatView.webContents;
    const windowId = source.windowId;
    const loadId = windowRegistry.get(windowId)?.loadId || null;
    const id = randomUUID();
    return new Promise(resolve => {
      const finish = result => {
        clearTimeout(timer);
        deliveries.delete(id);
        recipient.removeListener('destroyed', cancel);
        event.sender.removeListener('destroyed', cancel);
        resolve(result);
      };
      const cancel = () => finish({ success: false, error: 'Chat request expired. Try again.' });
      const timer = setTimeout(cancel, 15000);
      const notify = () => {
        try {
          recipient.send('workspace-chat:delivery', { id, kind, windowId });
        } catch {
          cancel();
        }
      };
      deliveries.set(id, { host, recipient, source, loadId, kind, text, finish, notify });
      recipient.once('destroyed', cancel);
      event.sender.once('destroyed', cancel);
      if (host.agentReady) notify();
    });
  });

  // A PDF belongs to the requesting document. Only its own Workspace AI may
  // claim the ticket, and the original invoke stays pending until it replies.
  const protocolPage = path.join(__dirname, '..', 'protocol-manager.html');
  const chatPage = path.join(__dirname, '..', 'renderer', 'workspace-chat.html');
  const protocolImports = new Map();
  ipcMain.handle('protocol-registry:ai-extract', (event, input) => {
    const doc = workspaceHostManager.getToolDocuments().find(
      item => item.kind === 'protocol' && item.webContents === event.sender
    );
    const host = doc?.workspace;
    if (!host || host.activeDocumentId !== doc.id || !isMainFrameAtFile(event, protocolPage)) {
      return { error: 'Open Protocol Manager in the active workspace to use Workspace AI.' };
    }
    if (typeof input?.text !== 'string' || !input.text.trim() || protocolImports.has(event.sender)) {
      return { error: 'Select a PDF and wait for any active extraction to finish.' };
    }
    const opened = workspaceHostManager.setWorkspaceChatVisible(host, true, { focus: true });
    if (!opened.success) return { error: opened.error };
    const recipient = host.chatView.webContents;
    const id = randomUUID();
    const source = event.sender;
    const current = () => host.documents.get(doc.id) === doc && doc.workspace === host &&
      host.chatView?.webContents === recipient && doc.webContents === source;
    return new Promise(resolve => {
      let claimed = false;
      const finish = result => {
        clearTimeout(timer);
        deliveries.delete(id);
        protocolImports.delete(source);
        for (const contents of [source, recipient]) {
          contents.removeListener('destroyed', cancel);
          contents.removeListener('did-start-loading', cancel);
        }
        resolve(result);
      };
      const cancel = () => {
        finish({ error: 'Workspace AI extraction cancelled or expired.' });
        if (!claimed || recipient.isDestroyed()) return;
        try {
          recipient.send('workspace-chat:protocol-cancel', id);
        } catch {
          // The view can close between the destruction check and delivery.
        }
      };
      let timer = setTimeout(cancel, 15000);
      const notify = () => {
        if (claimed) return;
        try {
          recipient.send('workspace-chat:delivery', { id, kind: 'protocol-import' });
        } catch {
          cancel();
        }
      };
      const accept = error => {
        if (claimed) return null;
        if (error || !current() || host.activeDocumentId !== doc.id) {
          finish({ error: error || 'The source document changed. Try again.' });
          return null;
        }
        claimed = true;
        recipient.once('did-start-loading', cancel);
        clearTimeout(timer);
        timer = setTimeout(cancel, 10 * 60 * 1000);
        return { kind: 'protocol-import', input };
      };
      const reply = result => {
        if (!claimed) return false;
        const valid = current();
        finish(valid ? result : { error: 'The source document changed. Try again.' });
        return valid;
      };
      deliveries.set(id, { recipient, notify, accept, reply });
      protocolImports.set(source, cancel);
      source.once('destroyed', cancel);
      source.once('did-start-loading', cancel);
      recipient.once('destroyed', cancel);
      if (host.agentReady) notify();
    });
  });

  ipcMain.handle('protocol-registry:cancel-ai-extract', event => {
    if (isMainFrameAtFile(event, protocolPage)) protocolImports.get(event.sender)?.();
  });

  ipcMain.handle('workspace-chat:protocol-result', (event, { id, result } = {}) => {
    const pending = deliveries.get(id);
    if (pending?.recipient !== event.sender || !isMainFrameAtFile(event, chatPage)) return false;
    return pending.reply?.(result) ?? false;
  });

  ipcMain.handle('workspace-chat:accept', (event, { id, error } = {}) => {
    const pending = deliveries.get(id);
    if (!pending || pending.recipient !== event.sender) return null;
    if (pending.accept) return isMainFrameAtFile(event, chatPage) ? pending.accept(error) : null;
    const { host, source, loadId, kind, text, finish } = pending;
    const windowId = source.windowId;
    // Drafts only append reviewed text. A send may act on the genome, so
    // reject it if the tab loaded a different record while chat was opening.
    const entry = windowRegistry.get(windowId);
    if (
      error || !entry || workspaceHostManager.getWorkspaceForWindowId(windowId) !== host ||
      (kind === 'send' && (entry.loadId || null) !== loadId)
    ) {
      finish({ success: false, error: error || 'Source tab changed. Try again.' });
      return null;
    }
    finish({ success: true });
    return { kind, text, windowId, loadId };
  });

  // A selection is UI-only. Keep it off the shared window inventory and turn snapshots.
  const protocolSelections = new WeakMap();
  const protocolDrafts = new WeakMap();
  // Only the chat can set its project binding. A protocol tab can read
  // the current result in its own workspace, including when opened later.
  const projectProtocols = new WeakMap();
  ipcMain.handle('workspace-chat:project-protocols', async (event, ids) => {
    const host = workspaceHostManager.getWorkspaceForChatWebContents(event.sender);
    if (!host) {
      const doc = workspaceHostManager
        .getToolDocuments()
        .find(item => item.kind === 'protocol' && item.webContents === event.sender);
      if (!doc || ids !== undefined || !isMainFrameAtFile(event, path.join(__dirname, '..', 'protocol-manager.html'))) {
        return [];
      }
      return projectProtocols.get(doc.workspace.chatView?.webContents) || [];
    }
    if (
      !isMainFrameAtFile(event, path.join(__dirname, '..', 'renderer', 'workspace-chat.html')) ||
      !Array.isArray(ids) ||
      !ids.every(id => typeof id === 'string' && id)
    ) return [];
    const pending = getProjectProtocolReferences(app.getPath('userData'), ids).catch(error => {
      console.warn('[WorkspaceChat] Could not load project protocol references:', error.message);
      return [];
    });
    projectProtocols.set(event.sender, pending);
    const refs = await pending;
    if (projectProtocols.get(event.sender) !== pending || host.chatView?.webContents !== event.sender) return [];
    for (const doc of host.documents.values()) {
      if (doc.kind === 'protocol' && !doc.isDestroyed()) {
        doc.webContents.send('workspace-chat:project-protocols-updated', refs);
      }
    }
    return refs;
  });

  ipcMain.handle('workspace-chat:protocol', (event, { action, protocolId } = {}) => {
    const doc = workspaceHostManager
      .getToolDocuments()
      .find(item => item.kind === 'protocol' && item.webContents === event.sender);
    const host = doc?.workspace;
    if (
      !host ||
      host.documents.get(doc.id) !== doc ||
      !(isSafeProtocolId(protocolId) || (action === 'select' && protocolId === null))
    ) {
      return { success: false, error: 'Invalid workspace protocol reference.' };
    }
    if (action === 'select') {
      protocolSelections.set(doc, protocolId);
      if (host.agentReady && host.activeDocumentId === doc.id) {
        host.chatView.webContents.send('workspace-chat:windows-updated');
      }
      return { success: true };
    }
    if (action !== 'ask' || host.activeDocumentId !== doc.id || protocolSelections.get(doc) !== protocolId) {
      return { success: false, error: 'Select the protocol again before asking AI.' };
    }
    const opened = workspaceHostManager.setWorkspaceChatVisible(host, true, { focus: true });
    if (!opened.success) return opened;
    const chat = host.chatView.webContents;
    if (host.agentReady) chat.send('workspace-chat:protocol-draft', protocolId);
    else {
      if (!protocolDrafts.has(chat)) protocolDrafts.set(chat, new Set());
      protocolDrafts.get(chat).add(protocolId);
    }
    return { success: true };
  });

  ipcMain.handle('workspace-chat:agent-ready', event => {
    const host = workspaceHostManager.getWorkspaceForChatWebContents(event.sender);
    if (!host) return false;
    host.agentReady = true;
    for (const item of deliveries.values()) if (item.recipient === event.sender) item.notify();
    for (const draft of host.pendingCitations || []) event.sender.send('workspace-chat:citation', draft);
    host.pendingCitations = [];
    for (const id of protocolDrafts.get(event.sender) || []) event.sender.send('workspace-chat:protocol-draft', id);
    protocolDrafts.delete(event.sender);
    notifyWindowsUpdated();
    return true;
  });

  const pendingQuestions = new Map();
  const incoming = new Map();
  function cancelDelegations(sender, turnId) {
    for (const pending of pendingQuestions.values()) {
      if (pending.sender === sender && pending.turnId === turnId && turnId) pending.cancel('Delegation cancelled.');
    }
  }
  ipcMain.handle('workspace-chat:cancel-delegations', (event, turnId) => cancelDelegations(event.sender, turnId));
  ipcMain.handle('workspace-chat:ask-agent', (event, { id, question, turnId } = {}) => {
    const from = workspaceHostManager.getWorkspaceForChatWebContents(event.sender);
    const to = workspaceHostManager.workspaces.get(id);
    if (!from || from === to || typeof question !== 'string' || !question.trim() || question.length > 8000) {
      return { error: 'Choose another available agent and enter a question of up to 8000 characters.' };
    }
    const sender = event.sender;
    const delegated = turnId != null;
    if (incoming.has(sender)) return { error: 'A peer request cannot be forwarded.' };
    if (delegated) {
      const turn = turns.get(sender);
      if (!turn || turn.id !== turnId || !turn.peers.has(id)) return { error: 'Invalid delegation target or turn.' };
      if (turn.delegations >= 3) {
        return {
          error: 'Delegation limit reached for this turn.',
          errorCode: 'DELEGATION_LIMIT_REACHED',
          remainingAssignments: 0,
        };
      }
      // A busy or disappeared peer still consumes a lookup from the pinned turn.
      turn.delegations++;
    }
    if (!to?.agentReady || to.chatView.webContents.isDestroyed()) {
      return { error: 'Agent unavailable.', sourceStatus: 'UNAVAILABLE' };
    }
    const recipient = to.chatView.webContents;
    if (incoming.has(recipient) || turns.has(recipient)) return { error: 'Agent is busy.', sourceStatus: 'BUSY' };
    const requestId = randomUUID();
    return new Promise(resolve => {
      const finish = result => {
        clearTimeout(timer);
        pendingQuestions.delete(requestId);
        incoming.delete(recipient);
        recipient.removeListener('destroyed', closed);
        sender.removeListener('destroyed', closed);
        resolve(result);
      };
      /** @param {string} error @param {string} [sourceStatus] */
      const cancel = (error, sourceStatus = undefined) => {
        finish(sourceStatus ? { error, sourceStatus } : { error });
        try {
          if (!recipient.isDestroyed()) recipient.send('workspace-chat:agent-cancel', requestId);
        } catch {
          // The receiving window may already have closed during collection.
        }
      };
      const closed = () => cancel('ChatBox closed during the request.', 'UNAVAILABLE');
      const timer = setTimeout(() => cancel('Agent response timed out.', 'TIMEOUT'), delegated ? 55000 : 180000);
      incoming.set(recipient, requestId);
      pendingQuestions.set(requestId, { sender, recipient, turnId, finish, cancel });
      recipient.once('destroyed', closed);
      event.sender.once('destroyed', closed);
      try {
        recipient.send('workspace-chat:agent-question', {
          requestId,
          delegated,
          from: agentName(from).split(' · ')[0],
          question,
        });
      } catch {
        closed();
      }
    });
  });

  ipcMain.handle('workspace-chat:agent-reply', (event, { requestId, answer, error, sourceStatus } = {}) => {
    const pending = pendingQuestions.get(requestId);
    if (!pending || pending.recipient !== event.sender) return false;
    pending.finish(
      typeof answer === 'string' && answer.trim()
        ? { answer: answer.slice(0, 32000) }
        : {
            error: String(error || 'No agent response.'),
            ...(['BUSY', 'TIMEOUT', 'UNAVAILABLE'].includes(sourceStatus) ? { sourceStatus } : {}),
          }
    );
    return true;
  });

  function listEnrichedWindows(workspace) {
    const workspaceViewSet = new Set(workspace?.viewIds || []);
    const activeContext = activeContextFor(workspace);
    const activeWorkspaceWindowId = activeContext.kind === 'genome' ? activeContext.contextId : null;
    const windows = [];

    for (const [windowId, entry] of windowRegistry.entries()) {
      const win = entry?.window || entry;
      if (!win || typeof win.isDestroyed !== 'function' || win.isDestroyed()) continue;
      const winWorkspace = workspaceHostManager.getWorkspaceForWindowId?.(windowId) || null;
      let title = entry.genomeName || null;
      try {
        if (!title && typeof win.getTitle === 'function') {
          title = win.webContents?.getTitle?.() ?? win.getTitle();
        }
      } catch (_) {}
      windows.push({
        windowId,
        genomeId: entry.genomeId || null,
        sourceSha256: entry.sourceSha256 || null,
        genomeName: entry.genomeName || null,
        title: title || windowId,
        status: entry.status || 'registered',
        isFocused: typeof win.isFocused === 'function' ? win.isFocused() : false,
        isVisible: typeof win.isVisible === 'function' ? win.isVisible() : true,
        isActiveInWorkspace: windowId === activeWorkspaceWindowId,
        inCurrentWorkspace: workspaceViewSet.has(windowId),
        workspaceId: winWorkspace?.workspaceId || null,
        contextKind: 'genome',
        ownerWindowId: windowId,
        ownerStatus: workspaceViewSet.has(windowId) ? 'available' : 'out_of_scope',
        metadataStatus: windowId === activeWorkspaceWindowId ? 'not_queried' : 'out_of_scope',
        loadId: entry.loadId || null,
        fileIdentityStatus:
          entry.genomeId && entry.loadId && /^[a-f0-9]{64}$/i.test(entry.sourceSha256 || '') ? 'bound' : 'unknown',
      });
    }

    for (const host of workspaceHostManager.workspaces.values()) {
      for (const doc of host.documents.values()) {
        if (doc.isDestroyed()) continue;
        const metadata = getWorkspaceDocumentMetadata(doc);
        windows.push({
          windowId: doc.contextId,
          title: metadata.title,
          documentKind: metadata.kind,
          ...(metadata.metadataOnly ? { metadataOnly: true } : {}),
          workspaceId: host.workspaceId,
          inCurrentWorkspace: host === workspace,
          isActiveInWorkspace:
            host === workspace && activeContext.kind === 'document' && activeContext.contextId === doc.contextId,
          ...describeDocumentContext(
            host,
            doc,
            workspaceHostManager.getViewHandle,
            host === workspace && activeContext.contextId === doc.contextId
          ),
        });
      }
    }

    // Order current workspace tabs in tab order first, then other workspaces.
    if (workspace?.viewIds?.length || workspace?.documents?.size) {
      const strip = workspace.stripOrder ? workspaceHostManager.getStripOrder(workspace) : workspace.viewIds;
      const order = new Map(strip.map((id, idx) => [workspace.documents?.get(id)?.contextId || id, idx]));
      windows.sort((a, b) => {
        const aIn = order.has(a.windowId);
        const bIn = order.has(b.windowId);
        if (aIn && bIn) return order.get(a.windowId) - order.get(b.windowId);
        if (aIn) return -1;
        if (bIn) return 1;
        return 0;
      });
    }

    if (headlessGenomeService) {
      for (const ds of headlessGenomeService.list()) {
        windows.push({
          windowId: ds.windowId,
          genomeId: ds.genomeId,
          sourceSha256: ds.sourceSha256,
          genomeName: ds.genomeName,
          title: ds.genomeName,
          status: 'headless',
          isFocused: false,
          isVisible: false,
          isActiveInWorkspace: false,
          inCurrentWorkspace: false,
          workspaceId: null,
          contextKind: 'headless',
          ownerWindowId: null,
          ownerStatus: 'not_applicable',
          metadataStatus: 'out_of_scope',
          headlessGenome: true,
          loadedAt: ds.loadedAt,
          format: ds.format,
          chromosomeCount: ds.chromosomeCount,
          totalLength: ds.totalLength,
          totalFeatures: ds.totalFeatures,
        });
      }
    }

    return windows;
  }

  function activeContextFor(workspace) {
    const context = describeActiveContext(workspace, workspaceHostManager.getViewHandle, id => {
      const entry = windowRegistry?.get(id);
      return entry?.window || entry || null;
    });
    if (context.kind === 'genome' && context.contextId) {
      const entry = windowRegistry.get(context.contextId);
      return {
        ...context,
        loadId: entry?.loadId || null,
        fileIdentityStatus:
          entry?.genomeId && entry?.loadId && /^[a-f0-9]{64}$/i.test(entry.sourceSha256 || '') ? 'bound' : 'unknown',
      };
    }
    return context;
  }

  function buildWorkspaceState(event) {
    const workspace = resolveWorkspaceForEvent(event, { strict: true });
    const activeContext = activeContextFor(workspace);
    const state = workspace ? workspaceHostManager.getWorkspaceChatState(workspace) : null;
    if (!workspace) {
      return {
        success: false,
        error: 'Workspace context is unavailable',
        workspaceId: null,
        activeWindowId: null,
        activeContext,
        agents: [],
        windows: [],
        chatVisible: false,
        chatDetached: false,
        chatWidth: workspaceHostManager.CHAT_DEFAULT_WIDTH,
      };
    }
    return {
      success: true,
      workspaceId: workspace.workspaceId || state?.workspaceId || null,
      activeWindowId: activeContext.contextId,
      activeContext,
      agents: [...workspaceHostManager.workspaces.values()]
        .filter(host => host !== workspace && host.agentReady && !host.chatView.webContents.isDestroyed())
        .map(host => ({ id: host.workspaceId, name: agentName(host) })),
      chatVisible: Boolean(state?.chatVisible),
      chatDetached: Boolean(state?.chatDetached),
      chatWidth: state?.chatWidth || workspaceHostManager.CHAT_DEFAULT_WIDTH,
      windows: listEnrichedWindows(workspace),
    };
  }

  ipcMain.handle('workspace-chat:get-state', async event => {
    const state = buildWorkspaceState(event);
    const host = workspaceHostManager.getWorkspaceForChatWebContents?.(event.sender);
    const doc = host?.documents?.get(host.activeDocumentId);
    if (doc?.kind === 'protocol' && state.activeContext?.contextId === doc.contextId) {
      state.activeProtocolId = protocolSelections.get(doc) || null;
    }
    // Queue drawer requests until a newly created chat has installed its listeners.
    const projectId = pendingProjects.get(event.sender);
    pendingProjects.delete(event.sender);
    return projectId ? { ...state, projectId } : state;
  });

  function notifyWindowsUpdated() {
    for (const chat of workspaceHostManager.getAllChatWebContents?.() || []) {
      if (chat && !chat.isDestroyed?.()) {
        try {
          chat.send('workspace-chat:windows-updated');
        } catch (_) {}
      }
    }
  }

  ipcMain.handle('workspace-chat:list-headless-genomes', () => {
    if (!headlessGenomeService) return { success: true, datasets: [], stats: null };
    return {
      success: true,
      datasets: headlessGenomeService.list(),
      stats: headlessGenomeService.getStats(),
    };
  });

  ipcMain.handle('workspace-chat:load-headless-genomes', async event => {
    if (!headlessGenomeService) {
      return { success: false, error: 'Headless genome service is not available.' };
    }
    if (!dialog?.showOpenDialog) {
      return { success: false, error: 'File dialog is not available.' };
    }
    const workspace = resolveWorkspaceForEvent(event);
    const parentWindow = workspace?.window && !workspace.window.isDestroyed?.() ? workspace.window : null;
    const dialogOptions = {
      title: 'Load Background Genomes (Read-Only)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Genome Files (FASTA / GenBank)',
          extensions: ['fa', 'fasta', 'fas', 'fna', 'gb', 'gbk', 'gbff', 'genbank', 'gz'],
        },
        { name: 'All Files', extensions: ['*'] },
      ],
    };
    const result = parentWindow
      ? await dialog.showOpenDialog(parentWindow, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);
    if (result.canceled || !Array.isArray(result.filePaths) || result.filePaths.length === 0) {
      return { success: true, canceled: true, datasets: [], errors: [] };
    }
    rememberApprovedDialogPaths(result, {
      source: 'workspace-chat-headless-dialog',
      capabilities: [FILE_CAPABILITIES.READ],
      operation: 'workspace-chat:load-headless-genomes',
    });

    const datasets = [];
    const errors = [];
    for (const filePath of result.filePaths) {
      try {
        const safePath = assertAllowedFileAccess(app, filePath, {
          operation: 'read headless genome',
          mustExist: true,
        });
        datasets.push(await headlessGenomeService.loadFromFile(safePath));
      } catch (error) {
        errors.push({ file: path.basename(filePath), error: error.message });
      }
    }
    if (datasets.length > 0) notifyWindowsUpdated();
    return { success: datasets.length > 0 || errors.length === 0, canceled: false, datasets, errors };
  });

  ipcMain.handle('workspace-chat:load-headless-genome-path', async (_event, filePath) => {
    if (!headlessGenomeService) {
      return { success: false, error: 'Headless genome service is not available.' };
    }
    try {
      const safePath = assertAllowedFileAccess(app, filePath, {
        operation: 'read headless genome',
        mustExist: true,
      });
      const dataset = await headlessGenomeService.loadFromFile(safePath);
      notifyWindowsUpdated();
      return { success: true, dataset };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('workspace-chat:unload-headless-genome', async (_event, datasetId) => {
    if (!headlessGenomeService || typeof datasetId !== 'string') {
      return { success: false, unloaded: false };
    }
    const unloaded = await headlessGenomeService.unload(datasetId);
    if (unloaded) notifyWindowsUpdated();
    return { success: true, unloaded };
  });

  ipcMain.handle('workspace-chat:load-project-headless-genomes', async (_event, projectId) => {
    if (!headlessGenomeService) {
      return { success: false, error: 'Headless genome service is not available.' };
    }
    const project = await getProjectGenomeEntries(app.getPath('userData'), projectId);
    if (!project) {
      return { success: false, error: 'Project not found.' };
    }
    const openGenomeIds = new Set();
    for (const entry of windowRegistry.values()) {
      const win = entry?.window || entry;
      if (win && typeof win.isDestroyed === 'function' && !win.isDestroyed() && entry.genomeId) {
        openGenomeIds.add(entry.genomeId);
      }
    }
    for (const ds of headlessGenomeService.list()) {
      if (ds.genomeId) openGenomeIds.add(ds.genomeId);
    }

    const loaded = [];
    let skippedAlreadyOpen = 0;
    let skippedUnauthorized = 0;
    const errors = [];

    for (const { genomeId, filePath } of project.entries) {
      if (openGenomeIds.has(genomeId)) {
        skippedAlreadyOpen += 1;
        continue;
      }
      let safePath;
      try {
        safePath = assertAllowedFileAccess(app, filePath, {
          operation: 'read project headless genome',
          mustExist: true,
        });
      } catch (_) {
        skippedUnauthorized += 1;
        continue;
      }
      try {
        const dataset = await headlessGenomeService.loadFromFile(safePath);
        loaded.push(dataset);
        openGenomeIds.add(dataset.genomeId);
      } catch (error) {
        errors.push({ file: path.basename(filePath), error: error.message });
      }
    }

    if (loaded.length > 0) notifyWindowsUpdated();
    return {
      success: true,
      projectId: project.id,
      projectName: project.name,
      loaded,
      skippedAlreadyOpen,
      skippedUnauthorized,
      errors,
    };
  });

  ipcMain.handle('workspace-chat:capture-summary', async (event, target) => {
    const workspace = workspaceHostManager.getWorkspaceForChatWebContents(event.sender);
    if (
      !workspace ||
      !target?.windowId ||
      workspace.activeDocumentId != null ||
      activeContextFor(workspace).contextId !== target.windowId
    ) {
      return { success: false, error: 'Choose an active genome tab first.' };
    }
    try {
      return { success: true, summary: await captureSummary(toolGateway, windowRegistry, target) };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Pin targets to the sending ChatBox. A focus change or a newly opened tab
  // must not change the meaning of an already submitted question.
  const turns = new WeakMap();
  const captureSearch = require('./workspace-search').registerSearch({
    ipcMain, app, dialog, turns, store, runStore, findDocumentByContextId, hostManager: workspaceHostManager,
  });
  ipcMain.handle('workspace-chat:begin-turn', async (event, scope = {}) => {
    if (!workspaceHostManager.getWorkspaceForChatWebContents(event.sender)) {
      return { success: false, error: 'Workspace ChatBox is unavailable.' };
    }
    const state = buildWorkspaceState(event);
    if (scope.origin) {
      const { windowId, loadId } = scope.origin;
      if (!windowRegistry.has(windowId) || (windowRegistry.get(windowId).loadId || null) !== loadId ||
          workspaceHostManager.getWorkspaceForWindowId(windowId) !== workspaceHostManager.getWorkspaceForChatWebContents(event.sender)) {
        return { success: false, error: 'Source genome changed. Submit the request again.' };
      }
      scope = { mode: 'selected', windowIds: [windowId] };
    }
    const summaries = normalizeSummaries(scope?.mode === 'selected' ? scope.summaries : []);
    for (const { info, ...summary } of summaries.values()) {
      state.windows.push({ ...summary, savedSummary: true });
    }
    const live = new Set(state.windows.map(win => win.windowId));
    let ids;
    if (scope?.mode === 'active') ids = [state.activeWindowId];
    else if (scope?.mode === 'all') ids = [...live];
    else if (scope?.mode === 'selected' && Array.isArray(scope.bindings)) {
      const resolved = new GenomeRegistry(state.windows).resolve(scope.bindings);
      if (!resolved.unresolvedCount) ids = resolved.windowIds;
    } else if (scope?.mode === 'selected' && Array.isArray(scope.windowIds)) ids = scope.windowIds;
    if (!ids?.length || ids.some(id => !live.has(id))) {
      return { success: false, error: 'Genome scope unavailable. Select open genome tabs and try again.' };
    }
    const docs = [...workspaceHostManager.workspaces.values()].flatMap(host =>
      [...host.documents.values()].filter(doc => ids.includes(doc.contextId))
    );
    const genomeIds = ids.filter(id => !state.windows.some(tab => tab.windowId === id && tab.documentKind));
    const loads = new Map(
      ids.map(id => [id, windowRegistry.get(id)?.loadId || headlessGenomeService?.get(id)?.loadId || null])
    );
    const turn = {
      ...captureSearch(event.sender, scope),
      id: randomUUID(),
      scopeMode: scope?.mode || 'active',
      targets: new Set(genomeIds),
      loads,
      pendingLoads: new Set(),
      summaries,
      documentTargets: new Set(docs.map(doc => doc.contextId)),
      documentHandles: new Map(docs.map(doc => [doc.contextId, doc])),
    };
    turn.peers = new Set(state.agents.map(agent => agent.id));
    turn.delegations = 0;
    turn.delegated = Boolean(pendingQuestions.get(incoming.get(event.sender))?.turnId);
    const activeDoc = turn.documentHandles.get(state.activeWindowId);
    if (!turn.delegated && ['svg', 'image'].includes(activeDoc?.kind)) {
      turn.preview = activeDoc;
    }
    if (toolGateway?.reserveWorkspaceTurn?.(event.sender, turn.id, genomeIds) === false) {
      return { success: false, error: 'A CLI operation is changing this genome. Try again when it finishes.' };
    }
    turns.set(event.sender, turn);
    let documentContext;
    try {
      const readableDocCount = Math.max(
        1,
        docs.filter(doc => !getWorkspaceDocumentMetadata(doc).metadataOnly).length
      );
      const perReadableBudget = Math.floor(16000 / readableDocCount);
      documentContext = await Promise.all(docs.map(doc => readDocument(doc, perReadableBudget)));
    } catch (error) {
      releaseTurn(event.sender, turn.id);
      throw error;
    }
    return {
      ...state,
      windows: withPinnedMetadata(state.windows, ids),
      activeContext: {
        ...state.activeContext,
        status:
          state.activeContext.contextId && !ids.includes(state.activeContext.contextId)
            ? 'out_of_scope'
            : state.activeContext.status,
      },
      turnId: turn.id,
      targetIds: ids,
      ...(turn.preview && { previewDocumentId: turn.preview.contextId }),
      documentContext,
    };
  });

  // A preview is separate from read_document. The caller cannot supply a
  // path, script, region or target, even when the turn includes other tabs.
  ipcMain.handle('workspace-chat:observe-preview', async (event, turnId) => {
    const workspace = workspaceHostManager.getWorkspaceForChatWebContents(event.sender);
    const turn = turns.get(event.sender);
    const doc = turn?.preview;
    const stillActive = () =>
      workspace && doc && turn.id === turnId && turns.get(event.sender) === turn &&
      workspace.documents.get(workspace.activeDocumentId) === doc && doc.isVisible() &&
      isWindowAtFile(doc, 'svg-viewer.html');
    const unavailable = { success: false, error: 'Open the image in Preview and ask again while that tab is active.' };
    try {
      if (!stillActive()) return unavailable;
      const image = await doc.webContents.executeJavaScript('window.captureVisibleGraphic()');
      if (!stillActive() || !image?.imageData) return unavailable;
      return { success: true, width: image.width, height: image.height, imageData: image.imageData, mimeType: 'image/jpeg' };
    } catch {
      return unavailable;
    }
  });

  // Adopt a genome tab or readable document tab opened explicitly by this turn
  // (e.g. via manage_project open_file, open_construct_in_tab, export_cloning_protocol,
  // view_markdown_file, or run_experiment_design_workflow) so the turn can
  // immediately operate on the artifacts it just opened while keeping each tab's
  // first loadId and workspace boundary pinned.
  ipcMain.handle('workspace-chat:adopt-turn-target', async (event, { turnId, windowId, documentId } = {}) => {
    const workspace = workspaceHostManager.getWorkspaceForChatWebContents(event.sender);
    if (!workspace) {
      return { success: false, error: 'Workspace ChatBox is unavailable.' };
    }
    const turn = turns.get(event.sender);
    if (!turn || !turnId || turn.id !== turnId) {
      return { success: false, error: 'Workspace Chat turn expired. Submit the request again.' };
    }
    const cleanWindowId = typeof windowId === 'string' && windowId.trim() ? windowId.trim() : null;
    const cleanDocumentId = typeof documentId === 'string' && documentId.trim() ? documentId.trim() : null;
    if (!cleanWindowId && !cleanDocumentId) {
      return { success: false, error: 'Target tab is unavailable.' };
    }

    if (cleanWindowId) {
      if (!windowRegistry.has(cleanWindowId)) {
        return { success: false, error: 'Genome tab is unavailable.' };
      }
      const entry = windowRegistry.get(cleanWindowId);
      const win = entry?.window || entry;
      if (!win || typeof win.isDestroyed !== 'function' || win.isDestroyed()) {
        return { success: false, error: 'Genome tab is no longer open.' };
      }
      const targetWorkspace = workspaceHostManager.getWorkspaceForWindowId?.(cleanWindowId) || null;
      if (turn.scopeMode !== 'all' && targetWorkspace && targetWorkspace !== workspace) {
        return { success: false, error: 'Genome tab belongs to another workspace.' };
      }
      if (!turn.targets.has(cleanWindowId)) {
        if (toolGateway?.addWorkspaceTurnTargets?.(event.sender, turn.id, [cleanWindowId]) === false) {
          return { success: false, error: 'A CLI operation is changing this genome. Try again when it finishes.' };
        }
        turn.targets.add(cleanWindowId);
        const initialLoadId = entry.loadId || null;
        turn.loads.set(cleanWindowId, initialLoadId);
        if (!initialLoadId) {
          turn.pendingLoads.add(cleanWindowId);
        }
      }
    }

    if (cleanDocumentId) {
      const doc = [...(workspace.documents?.values?.() || [])].find(
        candidate => !candidate.isDestroyed?.() && candidate.contextId === cleanDocumentId
      );
      if (!doc) {
        return { success: false, error: 'Document tab is unavailable or belongs to another workspace.' };
      }
      if (getWorkspaceDocumentMetadata(doc).metadataOnly) {
        return { success: false, error: INTERNAL_DOCUMENT_ERROR };
      }
      turn.documentTargets.add(doc.contextId);
      if (turn.documentHandles instanceof Map) {
        turn.documentHandles.set(doc.contextId, doc);
      }
    }

    const state = buildWorkspaceState(event);
    const targetIds = [...new Set([...turn.documentTargets, ...turn.targets])];
    return {
      ...state,
      windows: withPinnedMetadata(state.windows, targetIds),
      activeContext: {
        ...state.activeContext,
        status:
          state.activeContext.contextId && !targetIds.includes(state.activeContext.contextId)
            ? 'out_of_scope'
            : state.activeContext.status,
      },
      turnId: turn.id,
      targetIds,
      adopted: true,
    };
  });

  function releaseTurn(sender, turnId) {
    cancelDelegations(sender, turnId);
    if (turns.get(sender)?.id === turnId) {
      turns.get(sender)?.searchAbort?.abort();
      turns.delete(sender);
    }
    toolGateway?.releaseWorkspaceTurn?.(sender, turnId);
  }
  ipcMain.handle('workspace-chat:end-turn', (event, turnId) => releaseTurn(event.sender, turnId));

  function validateTurn(event, turnId, ids, { allowWorkspaceBenchmark = false } = {}) {
    const turn = turns.get(event.sender);
    // Genome renderers also use the gateway, e.g. to load a newly created tab.
    if (!turn && !turnId) {
      for (const entry of windowRegistry.values()) {
        const win = entry.window || entry;
        if (!win.isDestroyed() && win.webContents === event.sender) return null;
      }
    }
    if (!turn || turn.id !== turnId) return 'Workspace Chat turn expired. Submit the request again.';
    if (allowWorkspaceBenchmark) {
      if (!Array.isArray(ids) || !ids.length || ids.some(id => !id || !windowRegistry.has(id))) {
        return 'No open genome window is available to run benchmark tools.';
      }
      return null;
    }
    if (!Array.isArray(ids) || !ids.length || ids.some(id => !turn.targets.has(id))) {
      return 'Target outside this turn’s genome scope. Change the scope and try again.';
    }
    if (
      ids.some(id => {
        if (turn.summaries.has(id)) return false;
        const headless = headlessGenomeService?.get(id);
        if (headless) return turn.loads.get(id) !== (headless.loadId || null);
        if (!windowRegistry.has(id)) return true;
        const currentLoad = windowRegistry.get(id).loadId || null;
        if (turn.pendingLoads?.has(id)) {
          if (currentLoad) {
            turn.loads.set(id, currentLoad);
            turn.pendingLoads.delete(id);
          }
          return false;
        }
        return turn.loads.get(id) !== currentLoad;
      })
    ) {
      return 'Genome changed during this turn. Check the selection and submit again.';
    }
    return null;
  }

  // Benchmark UI updates only travel from a registered genome view to its own
  // workspace ChatBox. Keep the last frame for a ChatBox that is still loading.
  ipcMain.handle('workspace-chat:benchmark-display', (event, payload = {}) => {
    const sender = event.sender;
    const { phase, html } = payload || {};
    if (!['start', 'update', 'finish'].includes(phase) || typeof html !== 'string' || html.length > 500000) return;

    const origin = workspaceHostManager.getAllViewHandles().find(handle => handle.webContents === sender);
    const workspace = origin && workspaceHostManager.getWorkspaceForWindowId(origin.windowId);
    if (!workspace) return;

    const previous = benchmarkDisplays.get(workspace);
    if (phase !== 'start' && (previous?.sender !== sender || !previous.frame.active)) return;
    const registryEntry = origin.windowId ? windowRegistry?.getWindow?.(origin.windowId) : null;
    const genomeName =
      registryEntry?.genomeName ||
      origin.genomeName ||
      (typeof origin.getTitle === 'function' ? origin.getTitle() : null) ||
      null;
    const frame = {
      run: phase === 'start' ? (previous?.frame.run || 0) + 1 : previous.frame.run,
      active: phase !== 'finish',
      html,
      windowId: origin.windowId || null,
      genomeName,
    };
    if (phase !== 'update' && previous?.onOriginDestroyed) {
      previous.sender.removeListener('destroyed', previous.onOriginDestroyed);
    }
    const display = { sender, frame, onOriginDestroyed: phase === 'update' ? previous.onOriginDestroyed : null };
    benchmarkDisplays.set(workspace, display);

    if (phase === 'start') {
      workspaceHostManager.setWorkspaceChatVisible(workspace, true, { focus: false });
      display.onOriginDestroyed = () => {
        const current = benchmarkDisplays.get(workspace);
        current.frame = { ...current.frame, active: false };
        current.onOriginDestroyed = null;
        sendBenchmarkDisplay(workspace, current.frame);
      };
      sender.once('destroyed', display.onOriginDestroyed);
    }
    sendBenchmarkDisplay(workspace, frame);
  });

  function sendBenchmarkDisplay(workspace, frame) {
    const chatContents = workspace.chatView?.webContents;
    if (chatContents && !chatContents.isDestroyed()) {
      chatContents.send('workspace-chat:benchmark-display', frame);
    }
  }

  ipcMain.handle('workspace-chat:get-benchmark-display', event => {
    const workspace = workspaceHostManager.getWorkspaceForChatWebContents(event.sender);
    return workspace ? benchmarkDisplays.get(workspace)?.frame : undefined;
  });

  ipcMain.handle('workspace-chat:toggle', async (event, options = {}) => {
    const host = BrowserWindow?.fromWebContents?.(event.sender);
    const workspace = workspaceHostManager.getWorkspaceForHost?.(host) || resolveWorkspaceForEvent(event);
    if (!workspace) {
      return { success: false, error: 'Workspace host is not available' };
    }
    return workspaceHostManager.toggleWorkspaceChat(workspace, options || {});
  });

  ipcMain.handle('workspace-devtools:toggle', event => {
    const workspace = resolveWorkspaceForEvent(event);
    if (!workspace) {
      return { success: false, handled: false, error: 'Workspace host is not available' };
    }
    return workspaceHostManager.toggleDevToolsForHost(workspace.window);
  });

  ipcMain.handle('workspace-chat:set-visible', async (event, payload = {}) => {
    const workspace = resolveWorkspaceForEvent(event);
    if (!workspace) {
      return { success: false, error: 'Workspace host is not available' };
    }
    const visible = typeof payload === 'boolean' ? payload : Boolean(payload?.visible);
    const options = typeof payload === 'object' && payload ? payload : {};
    if (visible && options.projectId && workspace.activeDocumentId && workspace.activeViewId) {
      workspaceHostManager.activateGenomeView(workspace.activeViewId);
    }
    const result = workspaceHostManager.setWorkspaceChatVisible(workspace, visible, options);
    if (result.success && visible && typeof options.projectId === 'string' && options.projectId) {
      const chat = workspace.chatView.webContents;
      pendingProjects.set(chat, options.projectId);
      if (!chat.isLoading()) chat.send('workspace-chat:windows-updated');
      if (!workspace.chatDetached) {
        workspace.window.show();
        workspace.window.focus();
      }
    }
    return result;
  });

  ipcMain.handle('workspace-chat:set-side', (event, side, options) => {
    return workspaceHostManager.setWorkspaceChatSide(resolveWorkspaceForEvent(event), side, {
      dock: options?.dock === true,
    });
  });

  ipcMain.handle('workspace-chat:set-detached', (event, payload = {}) => {
    const workspace = resolveWorkspaceForEvent(event);
    if (!workspace) {
      return { success: false, error: 'Workspace host is not available' };
    }
    const detached = typeof payload === 'boolean' ? payload : Boolean(payload?.detached);
    const options = typeof payload === 'object' && payload ? payload : {};
    return workspaceHostManager.setWorkspaceChatDetached(workspace, detached, options);
  });

  ipcMain.handle('workspace-chat:toggle-detached', (event, options = {}) => {
    const workspace = resolveWorkspaceForEvent(event);
    if (!workspace) {
      return { success: false, error: 'Workspace host is not available' };
    }
    return workspaceHostManager.toggleWorkspaceChatDetached(workspace, options || {});
  });

  ipcMain.handle('workspace-chat:set-width', async (event, width) => {
    const workspace = resolveWorkspaceForEvent(event);
    if (!workspace) {
      return { success: false, error: 'Workspace host is not available' };
    }
    return workspaceHostManager.setWorkspaceChatWidth(workspace, Number(width));
  });

  ipcMain.handle('workspace-chat:execute-tool', async (event, request = {}) => {
    if (!toolGateway) {
      return { success: false, error: 'ToolGateway is not available' };
    }

    const {
      toolName,
      parameters = {},
      windowId = null,
      fallbackWindowId = null,
      expectedGenome = null,
      requireExplicitTarget = false,
      timeoutMs = DEFAULT_TOOL_TIMEOUT_MS,
      requestId = `wsc_${Date.now()}_${randomUUID().slice(0, 8)}`,
      executionContext = {},
    } = request || {};

    if (!toolName || typeof toolName !== 'string') {
      return { success: false, error: 'toolName is required' };
    }

    const isBenchmarkTool = isWorkspaceBenchmark(toolName);
    const readOnly = isReadOnlyToolCall(toolName, parameters);
    if (!readOnly && turns.get(event.sender)?.delegated) {
      return { success: false, error: 'Delegated workspace tasks are read-only.' };
    }
    if (
      (requireExplicitTarget || turns.get(event.sender)?.targets.size > 1) &&
      requiresWindowTarget(toolName, parameters) &&
      (typeof windowId !== 'string' || !windowId.trim())
    ) {
      return {
        success: false,
        errorCode: 'WINDOW_TARGET_REQUIRED',
        phase: 'before_dispatch',
        error:
          `Cross-genome safety guard: tool '${toolName}' requires an explicit windowId ` +
          `(and optional expected_genome) when running in multi-genome scope.`,
      };
    }

    const workspace = resolveWorkspaceForEvent(event);
    const activeWindowId = workspace?.activeDocumentId != null ? null : workspace?.activeViewId || null;
    let targetWindowId;
    if (isBenchmarkTool) {
      const isLive = id => Boolean(id && windowRegistry?.has(id));
      if (windowId) {
        targetWindowId = isLive(windowId) ? windowId : null;
      } else {
        const benchmarkFrame = workspace ? benchmarkDisplays.get(workspace)?.frame : null;
        const benchmarkWindowId = isLive(benchmarkFrame?.windowId) ? benchmarkFrame.windowId : null;
        const activeDoc = workspace?.documents?.get?.(workspace.activeDocumentId);
        const docSourceId =
          activeDoc?.source && !activeDoc.source.isDestroyed?.() && isLive(activeDoc.source.windowId)
            ? activeDoc.source.windowId
            : null;
        const firstWorkspaceViewId = (workspace?.viewIds || []).find(isLive) || null;
        const liveActiveViewId = isLive(activeWindowId) ? activeWindowId : null;
        const isLaunchTool = toolName === 'open_benchmark' || toolName === 'start_benchmark';
        const candidates =
          isLaunchTool && !benchmarkFrame?.active
            ? [fallbackWindowId, liveActiveViewId, docSourceId, firstWorkspaceViewId, benchmarkWindowId]
            : [benchmarkWindowId, fallbackWindowId, liveActiveViewId, docSourceId, firstWorkspaceViewId];
        targetWindowId = candidates.find(isLive) || null;
      }
    } else {
      targetWindowId = windowId || fallbackWindowId || (turns.has(event.sender) ? null : activeWindowId);
    }

    const scopeError = validateTurn(event, request.turnId, [targetWindowId], {
      allowWorkspaceBenchmark: isBenchmarkTool,
    });
    if (scopeError) {
      return {
        success: false,
        phase: 'before_dispatch',
        ...(scopeError === 'Target outside this turn’s genome scope. Change the scope and try again.'
          ? { errorCode: 'WINDOW_TARGET_UNAVAILABLE' }
          : {}),
        error: scopeError,
      };
    }

    if (!readOnly && headlessGenomeService?.has(targetWindowId)) {
      return {
        success: false,
        error: `Headless genome datasets are read-only and do not support mutating or navigation tool '${toolName}'. Open the genome file in a tab first.`,
      };
    }

    const activeBenchmark = workspace ? benchmarkDisplays.get(workspace) : null;
    if (
      !readOnly &&
      !isWorkspaceBenchmark(toolName) &&
      activeBenchmark?.frame?.active &&
      activeBenchmark.frame.windowId &&
      targetWindowId === activeBenchmark.frame.windowId
    ) {
      const targetLabel = activeBenchmark.frame.genomeName || targetWindowId;
      return {
        success: false,
        error:
          `Benchmark safety guard: cannot run mutating tool '${toolName}' on '${targetLabel}' ` +
          `while a benchmark is active on that tab. Wait for the benchmark to finish or target another genome tab.`,
      };
    }
    const boundedTimeout = Math.max(
      1000,
      Math.min(MAX_TOOL_TIMEOUT_MS, Number.isFinite(Number(timeoutMs)) ? Number(timeoutMs) : DEFAULT_TOOL_TIMEOUT_MS)
    );

    const forwardedParams = parameters && typeof parameters === 'object' ? { ...parameters } : {};
    delete forwardedParams.windowId;
    if (expectedGenome && !forwardedParams.expected_genome) {
      forwardedParams.expected_genome = expectedGenome;
    }

    const controller = new AbortController();
    activeToolControllers.set(requestId, controller);

    const activeTurn = turns.get(event.sender);
    try {
      const result = await toolGateway.execute({
        summaries: activeTurn?.summaries,
        toolName,
        parameters: forwardedParams,
        windowId: targetWindowId,
        activeWindowId,
        timeoutMs: boundedTimeout,
        signal: controller.signal,
        executionContext: {
          source: 'workspace-chat',
          mutating: !readOnly,
          workspaceId: workspace?.workspaceId || null,
          ...(executionContext && typeof executionContext === 'object' ? executionContext : {}),
          // Only a direct, pinned Workspace Chat request may carry pixels back
          // through the gateway. Never infer this from tool arguments.
          workspaceVision: Boolean(
            activeTurn && !activeTurn.delegated && !executionContext?.unattended &&
            request.requestImage === true && (toolName === 'observe_ui' || toolName === 'interact_ui')
          ),
          expectedGenomeLoadId:
            isBenchmarkTool || activeTurn?.pendingLoads?.has(targetWindowId)
              ? undefined
              : activeTurn?.loads.get(targetWindowId),
        },
      });
      let workspaceState;
      if (activeTurn && targetWindowId && activeTurn.targets.has(targetWindowId)) {
        const unwrapResult = r => (r?.result && typeof r.result === 'object' ? unwrapResult(r.result) : r);
        const innerResult = unwrapResult(result);
        let loadCommitted = false;
        let reportedLoadId = null;

        if (toolName === 'load_genome_file') {
          loadCommitted =
            result?.success !== false &&
            innerResult?.success !== false &&
            innerResult?.action !== 'dialog_opened' &&
            innerResult?.loaded !== false;
          reportedLoadId = innerResult?.genomeLoadId || null;
        } else if (toolName === 'open_construct_in_tab' || toolName === 'run_experiment_design_workflow') {
          const tabResult =
            toolName === 'run_experiment_design_workflow'
              ? innerResult?.deliverables?.constructTab
              : innerResult;
          const activeSourceTab = Array.isArray(tabResult?.openedSourceTabs)
            ? tabResult.openedSourceTabs.find(t => t?.target === 'active_tab')
            : null;
          const openedDirectlyInCurrentTab = Boolean(
            tabResult &&
              tabResult.success !== false &&
              tabResult.constructId &&
              !tabResult.windowId
          );
          if (tabResult && tabResult.success !== false && (activeSourceTab || openedDirectlyInCurrentTab)) {
            loadCommitted = true;
            reportedLoadId =
              tabResult.activeTabLoadId ||
              activeSourceTab?.genomeLoadId ||
              (openedDirectlyInCurrentTab ? tabResult.constructId : null) ||
              null;
          }
        }

        if (loadCommitted) {
          const updatedLoadId = windowRegistry.get(targetWindowId)?.loadId || reportedLoadId || null;
          activeTurn.loads.set(targetWindowId, updatedLoadId);
          if (updatedLoadId) {
            activeTurn.pendingLoads?.delete(targetWindowId);
          }
          const refreshed = buildWorkspaceState(event);
          const targetIds = [...new Set([...activeTurn.documentTargets, ...activeTurn.targets])];
          workspaceState = {
            ...refreshed,
            windows: withPinnedMetadata(refreshed.windows, targetIds),
            activeContext: {
              ...refreshed.activeContext,
              status:
                refreshed.activeContext.contextId && !targetIds.includes(refreshed.activeContext.contextId)
                  ? 'out_of_scope'
                  : refreshed.activeContext.status,
            },
            turnId: activeTurn.id,
            targetIds,
          };
        }
      }
      return { success: true, requestId, result, ...(workspaceState ? { workspaceState } : {}) };
    } catch (error) {
      return {
        success: false,
        requestId,
        error: error?.message || String(error),
        aborted: controller.signal.aborted || error?.name === 'AbortError',
        ...(error?.errorCode ? { errorCode: error.errorCode } : {}),
        ...(error?.phase ? { phase: error.phase } : {}),
        ...(error?.sideEffectsOccurred === false ? { sideEffectsOccurred: false } : {}),
      };
    } finally {
      activeToolControllers.delete(requestId);
    }
  });

  ipcMain.handle('workspace-chat:cancel-tool', async (_event, payload = {}) => {
    const requestId = typeof payload === 'string' ? payload : payload?.requestId;
    if (!requestId) return { success: false, cancelled: false };
    const controller = activeToolControllers.get(requestId);
    if (!controller) return { success: true, cancelled: false };
    controller.abort(new Error('Workspace Chat tool execution cancelled'));
    activeToolControllers.delete(requestId);
    return { success: true, cancelled: true };
  });

  ipcMain.handle('workspace-chat:run-on-windows', async (event, request = {}) => {
    if (!toolGateway) {
      return { success: false, error: 'ToolGateway is not available' };
    }

    const {
      tool,
      toolName,
      parameters = {},
      windowIds = null,
      timeoutMs = DEFAULT_TOOL_TIMEOUT_MS,
      requestId = `wsf_${Date.now()}_${randomUUID().slice(0, 8)}`,
      executionContext = {},
    } = request || {};

    const scopeError = validateTurn(event, request.turnId, windowIds);
    if (scopeError) return { success: false, error: scopeError };
    const resolvedTool = tool || toolName;
    const boundedTimeout = Math.max(
      1000,
      Math.min(MAX_TOOL_TIMEOUT_MS, Number.isFinite(Number(timeoutMs)) ? Number(timeoutMs) : DEFAULT_TOOL_TIMEOUT_MS)
    );
    const workspace = resolveWorkspaceForEvent(event);

    const controller = new AbortController();
    activeToolControllers.set(requestId, controller);

    const activeTurn = turns.get(event.sender);
    const pinnedLoads =
      activeTurn?.loads && activeTurn.pendingLoads?.size
        ? new Map([...activeTurn.loads].filter(([id]) => !activeTurn.pendingLoads.has(id)))
        : activeTurn?.loads;
    try {
      return await toolGateway.executeOnWindows({
        summaries: activeTurn?.summaries,
        expectedLoads: pinnedLoads,
        toolName: resolvedTool,
        parameters,
        windowIds,
        timeoutMs: boundedTimeout,
        signal: controller.signal,
        executionContext: {
          source: 'workspace-chat',
          mutating: false,
          workspaceId: workspace?.workspaceId || null,
          ...(executionContext && typeof executionContext === 'object' ? executionContext : {}),
        },
      });
    } finally {
      activeToolControllers.delete(requestId);
    }
  });

  ipcMain.handle('workspace-chat:compare-genomes', async (event, request = {}) => {
    if (!toolGateway) {
      return { success: false, error: 'ToolGateway is not available' };
    }

    const {
      windowIds = null,
      genes = [],
      motifs = [],
      exactMatch = false,
      conversationId = null,
      projectIds = [],
      timeoutMs = DEFAULT_TOOL_TIMEOUT_MS,
      requestId = `wscmp_${Date.now()}_${randomUUID().slice(0, 8)}`,
      executionContext = {},
    } = request || {};

    const scopeError = validateTurn(event, request.turnId, windowIds);
    if (scopeError) return { success: false, error: scopeError };

    const boundedTimeout = Math.max(
      1000,
      Math.min(MAX_TOOL_TIMEOUT_MS, Number.isFinite(Number(timeoutMs)) ? Number(timeoutMs) : DEFAULT_TOOL_TIMEOUT_MS)
    );
    const workspace = resolveWorkspaceForEvent(event);
    const turn = turns.get(event.sender);
    const targetMetadata = new Map();
    for (const id of windowIds || []) {
      const summary = turn?.summaries?.get(id);
      if (summary) {
        targetMetadata.set(id, { genomeId: summary.genomeId || null, sourceSha256: summary.sourceSha256 || null });
        continue;
      }
      const headless = headlessGenomeService?.get(id);
      if (headless) {
        targetMetadata.set(id, { genomeId: headless.genomeId || null, sourceSha256: headless.sourceSha256 || null });
        continue;
      }
      const regEntry = windowRegistry.get(id);
      if (regEntry) {
        targetMetadata.set(id, { genomeId: regEntry.genomeId || null, sourceSha256: regEntry.sourceSha256 || null });
      }
    }

    const controller = new AbortController();
    activeToolControllers.set(requestId, controller);

    try {
      const report = await compareGenomes({
        toolGateway,
        windowIds,
        genes,
        motifs,
        exactMatch,
        summaries: turn?.summaries,
        expectedLoads: turn?.loads,
        targetMetadata,
        timeoutMs: boundedTimeout,
        signal: controller.signal,
        executionContext: {
          source: 'workspace-chat',
          mutating: false,
          workspaceId: workspace?.workspaceId || null,
          ...(executionContext && typeof executionContext === 'object' ? executionContext : {}),
        },
      });
      if (report?.success && runStore) {
        try {
          const saved = await runStore.saveRun({
            kind: 'compare_genomes',
            createdAt: report.comparedAt,
            conversationId,
            projectIds,
            parameters: { genes, motifs, exactMatch },
            inputs: report.genomes,
            summary: report.summary,
            genomes: report.genomes,
            geneMatrix: report.geneMatrix,
            motifMatrix: report.motifMatrix,
          });
          return { ...report, runId: saved.runId, reportSha256: saved.sha256 };
        } catch (persistError) {
          console.warn('[WorkspaceChat] Could not persist analysis run:', persistError.message);
        }
      }
      return report;
    } catch (error) {
      return {
        success: false,
        requestId,
        error: error?.message || String(error),
        aborted: controller.signal.aborted || error?.name === 'AbortError',
        ...(error?.errorCode ? { errorCode: error.errorCode } : {}),
        ...(error?.phase ? { phase: error.phase } : {}),
        ...(error?.sideEffectsOccurred === false ? { sideEffectsOccurred: false } : {}),
      };
    } finally {
      activeToolControllers.delete(requestId);
    }
  });

  ipcMain.handle('workspace-chat:analysis-runs:list', async (_event, filter = {}) => {
    if (!runStore) return { success: true, runs: [] };
    try {
      const runs = await runStore.listRuns(filter || {});
      return { success: true, runs };
    } catch (error) {
      return { success: false, error: error.message, runs: [] };
    }
  });

  ipcMain.handle('workspace-chat:analysis-runs:get', async (_event, runId) => {
    if (!runStore) return { success: false, error: 'Analysis run store is unavailable.' };
    try {
      const run = await runStore.getRun(runId);
      if (!run) return { success: false, error: `Analysis run '${runId}' not found.` };
      return { success: true, run };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('workspace-chat:analysis-runs:delete', async (_event, runId) => {
    if (!runStore) return { success: false, deleted: false };
    try {
      const result = await runStore.deleteRun(runId);
      return { success: true, ...result };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('workspace-chat:analysis-runs:export', async (event, { runId, format = 'markdown' } = {}) => {
    if (!runStore) return { success: false, error: 'Analysis run store is unavailable.' };
    try {
      const run = await runStore.getRun(runId);
      if (!run) return { success: false, error: `Analysis run '${runId}' not found.` };
      if (!dialog?.showSaveDialog) return { success: false, error: 'Save dialog is not available.' };
      const isJson = String(format).toLowerCase() === 'json';
      const ext = isJson ? 'json' : 'md';
      const workspace = resolveWorkspaceForEvent(event);
      const parentWindow = workspace?.window && !workspace.window.isDestroyed?.() ? workspace.window : null;
      const dialogOptions = {
        title: 'Export Comparative Analysis Report',
        defaultPath: `${run.runId}.${ext}`,
        filters: isJson
          ? [{ name: 'JSON Report', extensions: ['json'] }]
          : [{ name: 'Markdown Report', extensions: ['md'] }],
      };
      const picked = parentWindow
        ? await dialog.showSaveDialog(parentWindow, dialogOptions)
        : await dialog.showSaveDialog(dialogOptions);
      if (picked.canceled || !picked.filePath) {
        return { success: true, canceled: true };
      }
      rememberApprovedDialogPaths(picked, {
        source: 'workspace-chat-analysis-export',
        capabilities: [FILE_CAPABILITIES.READ, FILE_CAPABILITIES.WRITE],
        operation: 'workspace-chat:analysis-runs:export',
      });
      const safePath = assertAllowedFileAccess(app, picked.filePath, {
        operation: 'write analysis report',
        resolvePhysical: true,
      });
      const content = isJson ? JSON.stringify(run, null, 2) : formatRunMarkdown(run);
      const tmpPath = `${safePath}.${randomUUID()}.tmp`;
      await fs.writeFile(tmpPath, content, 'utf8');
      await fs.rename(tmpPath, safePath);
      return { success: true, canceled: false, format: isJson ? 'json' : 'markdown' };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('workspace-chat:open-settings', async (event, payload = {}) => {
    const channel = typeof payload === 'string' ? payload : payload?.channel;
    const pane = typeof payload === 'object' && payload ? payload.pane : null;
    if (!ALLOWED_SETTINGS_CHANNELS.has(channel)) {
      return { success: false, error: `Unsupported settings channel: ${channel}` };
    }
    const workspace = resolveWorkspaceForEvent(event);
    const activeWindowId = workspace?.activeViewId || null;
    const activeHandle = activeWindowId ? workspaceHostManager.getViewHandle(activeWindowId) : null;
    const target = activeHandle && !activeHandle.isDestroyed() ? activeHandle : getCurrentMainWindow?.();
    if (!target || target.isDestroyed?.()) {
      return { success: false, error: 'No active genome window available for settings' };
    }
    target.webContents.send(channel, typeof pane === 'string' ? pane : undefined);
    return { success: true, windowId: target.windowId || activeWindowId || null, channel };
  });

  ipcMain.handle('workspace-chat:broadcast-config-changed', async (event, payload = {}) => {
    const sender = event?.sender;
    const eventType = typeof payload === 'string' ? payload : payload?.type || 'config-changed';
    const message = {
      type: eventType,
      detail: typeof payload === 'object' && payload ? payload.detail || null : null,
      timestamp: Date.now(),
    };

    const targets = new Set();
    for (const chatWc of workspaceHostManager.getAllChatWebContents?.() || []) {
      targets.add(chatWc);
    }
    for (const doc of workspaceHostManager.getToolDocuments?.() || []) {
      if (doc && !doc.isDestroyed?.() && doc.webContents) {
        targets.add(doc.webContents);
      }
    }
    for (const entry of windowRegistry.values()) {
      const win = entry?.window || entry;
      if (win && !win.isDestroyed?.() && win.webContents) {
        targets.add(win.webContents);
      }
    }

    let delivered = 0;
    for (const wc of targets) {
      if (wc === sender || wc.isDestroyed()) continue;
      try {
        wc.send('workspace-chat:config-changed', message);
        delivered += 1;
      } catch (_) {}
    }
    return { success: true, delivered };
  });

  // Resolve the selected catalog entry again on attachment. Listing never grants file access.
  ipcMain.handle('workspace-chat:project-files', async (event, projectId, key, metadataOnly = false) => {
    if (
      !workspaceHostManager.getWorkspaceForChatWebContents(event.sender) ||
      !isMainFrameAtFile(event, path.join(__dirname, '..', 'renderer', 'workspace-chat.html'))
    ) return { success: false };
    try {
      const entries = await getProjectFileEntries(app.getPath('userData'), projectId);
      if (key === undefined) {
        return { success: true, files: Array.from(entries.values(), ({ key, name, folder }) => ({ key, name, folder })) };
      }
      const entry = entries.get(key);
      if (!entry) return { success: false };
      const safePath = assertAllowedFileAccess(app, entry.filePath, {
        operation: 'attach workspace project file',
        resolvePhysical: true,
        mustExist: true,
      });
      const stat = await fs.stat(safePath);
      if (!stat.isFile()) return { success: false };
      if (metadataOnly) return { success: true, size: stat.size };
      if (stat.size > 30 * 1024 * 1024) return { success: false, tooLarge: true };
      const handle = await fs.open(safePath, 'r');
      try {
        const data = Buffer.alloc(stat.size);
        let offset = 0;
        while (offset < data.length) {
          const { bytesRead } = await handle.read(data, offset, data.length - offset);
          if (!bytesRead) return { success: false };
          offset += bytesRead;
        }
        return { success: true, data };
      } finally {
        await handle.close();
      }
    } catch {
      return { success: false };
    }
  });

  ipcMain.handle('workspace-chat:projects:list', async () => {
    try {
      const userData = app.getPath('userData');
      const projects = await listWorkspaceProjects(userData, readIndex);
      const list = Array.isArray(projects) ? projects : [];
      const recentProjectId = await resolveMostRecentProjectId(userData, list, store);
      return { success: true, projects: list, recentProjectId };
    } catch (error) {
      console.warn('[WorkspaceChat] Could not read project list:', error.message);
      return { success: true, projects: [], recentProjectId: null, projectListUnavailable: true };
    }
  });

  ipcMain.handle('workspace-chat:sessions:list', async () => {
    const sessions = await store.listSessions();
    try {
      const { projects, counts } = await workspaceOverview(app.getPath('userData'), readIndex, sessions, runStore);
      return { success: true, sessions, projects, counts };
    } catch (error) {
      console.warn('[WorkspaceChat] Could not read project list:', error.message);
      return { success: true, sessions, projects: [], projectListUnavailable: true };
    }
  });

  ipcMain.handle('workspace-chat:sessions:get', async (_event, sessionId, checkpointId) => {
    const session = await store.getSession(sessionId, checkpointId);
    return { success: Boolean(session), session };
  });

  function notifySessionChange(sender, id) {
    for (const chat of workspaceHostManager.getAllChatWebContents()) {
      if (chat === sender) continue;
      try {
        chat.send('workspace-chat:sessions:changed', id);
      } catch (error) {
        console.warn('[WorkspaceChat] Could not notify session change:', error.message);
      }
    }
  }

  ipcMain.handle('workspace-chat:sessions:save', async (event, session) => {
    const saved = await store.saveSession(session);
    notifySessionChange(event.sender, saved.id);
    const primaryProjectId = Array.isArray(saved?.projects) ? saved.projects[0]?.id : null;
    if (primaryProjectId) {
      touchRecentProject(app.getPath('userData'), primaryProjectId).catch(() => {});
    }
    return { success: true, session: saved };
  });

  ipcMain.handle('workspace-chat:sessions:delete', async (event, sessionId, revision) => {
    const result = await store.deleteSession(sessionId, revision);
    if (result.deleted) notifySessionChange(event.sender, sessionId);
    return { success: true, ...result };
  });

  ipcMain.handle('workspace-chat:sessions:clear', async event => {
    const result = await store.clearSessions();
    notifySessionChange(event.sender, null);
    return { success: true, ...result };
  });

  ipcMain.handle('workspace-chat:sessions:search', async (_event, payload = {}) => {
    try {
      const { backend, results } = await store.searchSessions({
        query: payload?.query || '',
        projectId: payload?.projectId || null,
        limit: payload?.limit,
      });
      return { success: true, backend, results };
    } catch (error) {
      return { success: false, error: error.message, results: [] };
    }
  });

  return { store, runStore, activeToolControllers };
}

module.exports = { registerWorkspaceChatIpcHandlers };

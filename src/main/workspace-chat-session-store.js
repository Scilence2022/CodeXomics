'use strict';
// @ts-check

const { normalizeSummaries } = require('./genome-summaries');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MAX_SESSIONS = 100;
const MAX_MESSAGES_PER_SESSION = 1000;
const VALID_SCOPE_MODES = new Set(['active', 'selected', 'all']);

function normalizeScope(scope) {
  if (!scope || typeof scope !== 'object') {
    return { mode: 'active', windowIds: [], genomeNames: [] };
  }
  const mode = VALID_SCOPE_MODES.has(scope.mode) ? scope.mode : 'active';
  const windowIds = Array.isArray(scope.windowIds)
    ? [...new Set(scope.windowIds.filter(id => typeof id === 'string' && id.trim()))]
    : [];
  const genomeNames = Array.isArray(scope.genomeNames)
    ? scope.genomeNames.filter(name => typeof name === 'string' && name.trim())
    : [];
  const normalized = { mode, windowIds, genomeNames };
  if (Array.isArray(scope.bindings)) {
    // Preserve invalid slots as unavailable so a partial restore cannot narrow the scope.
    normalized.bindings = scope.bindings.map(binding => ({
      windowId: typeof binding?.windowId === 'string' ? binding.windowId : null,
      genomeId: typeof binding?.genomeId === 'string' ? binding.genomeId : null,
      sourceSha256: typeof binding?.sourceSha256 === 'string' ? binding.sourceSha256 : null,
    }));
  }
  return normalized;
}

function normalizeProjects(projects) {
  const refs = new Map();
  for (const project of Array.isArray(projects) ? projects : []) {
    if (typeof project?.id !== 'string' || !project.id.trim()) continue;
    if (typeof project.name !== 'string' || !project.name.trim()) continue;
    refs.set(project.id, { id: project.id, name: project.name.trim() });
  }
  return [...refs.values()];
}

function normalizeMessages(messages) {
  if (!Array.isArray(messages)) return [];
  const bounded = messages.slice(-MAX_MESSAGES_PER_SESSION);
  return bounded
    .filter(msg => msg && typeof msg === 'object')
    .map(msg => ({
      id: typeof msg.id === 'string' && msg.id ? msg.id : randomUUID(),
      ...(msg.sender === 'user' && Array.isArray(msg.toolRounds) ? { toolRounds: msg.toolRounds } : {}),
      ...(msg.sender === 'user' && typeof msg.activityHtml === 'string' ? { activityHtml: msg.activityHtml } : {}),
      ...(msg.scope ? { scope: normalizeScope(msg.scope) } : {}),
      sender: typeof msg.sender === 'string' ? msg.sender : 'assistant',
      message: typeof msg.message === 'string' ? msg.message : String(msg.message ?? ''),
      timestamp: msg.timestamp || new Date().toISOString(),
      ...(msg.type ? { type: String(msg.type) } : {}),
      ...(msg.metadata && typeof msg.metadata === 'object' ? { metadata: msg.metadata } : {}),
    }));
}

function deriveTitle(session) {
  if (typeof session.title === 'string' && session.title.trim()) {
    return session.title.trim().slice(0, 120);
  }
  const firstUser = (session.messages || []).find(m => m.sender === 'user' && m.message?.trim());
  if (firstUser) {
    const clean = firstUser.message.trim().replace(/\s+/g, ' ');
    return clean.length > 72 ? `${clean.slice(0, 72)}...` : clean;
  }
  return 'New Workspace Chat';
}

class WorkspaceChatSessionStore {
  /**
   * @param {{ storageFilePath: string, logger?: { warn?: Function, error?: Function } }} options
   */
  constructor({ storageFilePath, logger = console }) {
    if (!storageFilePath) {
      throw new Error('storageFilePath is required for WorkspaceChatSessionStore');
    }
    this.storageFilePath = storageFilePath;
    this.logger = logger;
    this._cache = null;
    this._writeQueue = Promise.resolve();
  }

  async _ensureLoaded() {
    if (this._cache) return this._cache;
    // Two ChatBoxes can checkpoint concurrently on a cold start. Both must
    // mutate the same list, even when the file does not exist yet.
    this._loading ??= this._readSessions().finally(() => {
      this._loading = null;
    });
    return this._loading;
  }

  async _readSessions() {
    try {
      const raw = await fs.promises.readFile(this.storageFilePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed?.sessions)) throw new Error('Invalid session archive');
      const list = parsed.sessions;
      this._cache = list.filter(s => s && typeof s.id === 'string').map(s => ({ ...s, revision: s.revision || 1 }));
    } catch (error) {
      if (error && error.code !== 'ENOENT') {
        this.logger.warn?.(`[WorkspaceChatSessionStore] Failed to load sessions: ${error.message}`);
        throw error;
      }
      this._cache = [];
    }
    return this._cache;
  }

  // Serialize comparison, mutation and disk commit together. Readers never see
  // an uncommitted revision, even when a write fails or a delete races a save.
  _transact(change) {
    const write = this._writeQueue.then(async () => {
      const sessions = [...(await this._ensureLoaded())];
      const result = change(sessions);
      if (!result) return null;
      const snapshot = JSON.stringify({ version: 2, updatedAt: new Date().toISOString(), sessions });
      const tmpPath = `${this.storageFilePath}.${randomUUID()}.tmp`;
      await fs.promises.mkdir(path.dirname(this.storageFilePath), { recursive: true });
      try {
        await fs.promises.writeFile(tmpPath, snapshot, 'utf8');
        await fs.promises.rename(tmpPath, this.storageFilePath);
      } catch (error) {
        await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
        throw error;
      }
      this._cache = sessions;
      return structuredClone(result);
    });
    this._writeQueue = write.catch(() => {});
    return write;
  }

  async listSessions() {
    const sessions = await this._ensureLoaded();
    return sessions
      .slice()
      .sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime())
      .map(s => ({
        id: s.id,
        revision: s.revision,
        title: s.title,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        projects: normalizeProjects(s.projects),
        scope: normalizeScope(s.scope),
        messageCount: Array.isArray(s.messages) ? s.messages.length : 0,
        preview:
          (Array.isArray(s.messages) ? s.messages.find(m => m.sender === 'user')?.message : '')?.slice(0, 100) || '',
      }));
  }

  async getSession(sessionId, checkpointId) {
    if (!sessionId || typeof sessionId !== 'string') return null;
    const sessions = await this._ensureLoaded();
    // A crash can occur after committing a conflict copy but before the
    // originating window records its new ID.
    const copy = checkpointId && sessions.find(s => s.copiedFrom === sessionId && s.checkpointId === checkpointId);
    const found = copy || sessions.find(s => s.id === sessionId);
    return found ? structuredClone(found) : null;
  }

  async saveSession(input = {}) {
    return this._transact(sessions => {
      const now = new Date().toISOString();
      const requestedId = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : `ws_chat_${randomUUID()}`;
      const index = sessions.findIndex(s => s.id === requestedId);
      const current = sessions[index];
      // An edit from a stale workspace must never overwrite another conversation
      // or resurrect a deleted ID. Keep the entire local transcript as a copy.
      const conflict = (input.expectedRevision ?? 0) !== (current?.revision ?? 0);
      const existing = conflict ? null : current;
      const messages = normalizeMessages(input.messages);
      const copiedFrom = conflict ? requestedId : existing?.copiedFrom;
      const summaries = [...normalizeSummaries(input.summaries ?? existing?.summaries).values()];
      const title = deriveTitle({
        title: input.title || existing?.title || (!messages.length && summaries[0]?.genomeName),
        messages,
      });
      const record = {
        id: conflict ? `ws_chat_${randomUUID()}` : requestedId,
        revision: (existing?.revision || 0) + 1,
        ...(copiedFrom ? { copiedFrom } : {}),
        ...(typeof input.checkpointId === 'string' ? { checkpointId: input.checkpointId } : {}),
        title: conflict ? `Copy of ${title}` : title,
        createdAt: existing?.createdAt || input.createdAt || now,
        updatedAt: now,
        projects: normalizeProjects(input.projects ?? existing?.projects),
        summaries,
        scope: normalizeScope(input.scope || existing?.scope),
        messages,
      };
      if (existing) sessions.splice(index, 1);
      sessions.unshift(record);
      sessions.length = Math.min(sessions.length, MAX_SESSIONS);
      return record;
    });
  }

  async deleteSession(sessionId, expectedRevision) {
    if (!sessionId || typeof sessionId !== 'string') return { deleted: false };
    const result = await this._transact(sessions => {
      const index = sessions.findIndex(s => s.id === sessionId);
      if (index < 0 || (expectedRevision !== undefined && sessions[index].revision !== expectedRevision)) return null;
      sessions.splice(index, 1);
      return { deleted: true, id: sessionId };
    });
    return result || { deleted: false, id: sessionId };
  }

  async clearSessions() {
    return this._transact(sessions => {
      sessions.length = 0;
      return { cleared: true };
    });
  }
}

module.exports = { WorkspaceChatSessionStore, normalizeScope };

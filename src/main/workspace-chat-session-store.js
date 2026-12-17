'use strict';
// @ts-check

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
      const list = Array.isArray(parsed?.sessions) ? parsed.sessions : [];
      this._cache = list.filter(s => s && typeof s.id === 'string');
    } catch (error) {
      if (error && error.code !== 'ENOENT') {
        this.logger.warn?.(`[WorkspaceChatSessionStore] Failed to load sessions: ${error.message}`);
      }
      this._cache = [];
    }
    return this._cache;
  }

  async _persist() {
    const snapshot = JSON.stringify(
      {
        version: 1,
        updatedAt: new Date().toISOString(),
        sessions: this._cache || [],
      },
      null,
      2
    );
    const dir = path.dirname(this.storageFilePath);
    const tmpPath = `${this.storageFilePath}.${process.pid}.${Date.now()}.tmp`;

    const write = this._writeQueue.then(async () => {
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(tmpPath, snapshot, 'utf8');
      await fs.promises.rename(tmpPath, this.storageFilePath);
    });
    // Report a failed write to its caller without poisoning later checkpoints.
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
        title: s.title,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        scope: normalizeScope(s.scope),
        messageCount: Array.isArray(s.messages) ? s.messages.length : 0,
        preview:
          (Array.isArray(s.messages) ? s.messages.find(m => m.sender === 'user')?.message : '')?.slice(0, 100) || '',
      }));
  }

  async getSession(sessionId) {
    if (!sessionId || typeof sessionId !== 'string') return null;
    const sessions = await this._ensureLoaded();
    const found = sessions.find(s => s.id === sessionId);
    return found ? structuredClone(found) : null;
  }

  async saveSession(input = {}) {
    const sessions = await this._ensureLoaded();
    const now = new Date().toISOString();
    const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : `ws_chat_${randomUUID()}`;
    const existingIndex = sessions.findIndex(s => s.id === id);
    const existing = existingIndex >= 0 ? sessions[existingIndex] : null;

    const messages = normalizeMessages(input.messages);
    const scope = normalizeScope(input.scope || existing?.scope);
    const record = {
      id,
      title: deriveTitle({ title: input.title, messages }),
      createdAt: existing?.createdAt || input.createdAt || now,
      updatedAt: now,
      scope,
      messages,
    };

    if (existingIndex >= 0) {
      sessions[existingIndex] = record;
    } else {
      sessions.unshift(record);
    }

    sessions.sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime());
    if (sessions.length > MAX_SESSIONS) {
      sessions.length = MAX_SESSIONS;
    }

    await this._persist();
    return structuredClone(record);
  }

  async deleteSession(sessionId) {
    if (!sessionId || typeof sessionId !== 'string') return { deleted: false };
    const sessions = await this._ensureLoaded();
    const before = sessions.length;
    this._cache = sessions.filter(s => s.id !== sessionId);
    if (this._cache.length !== before) {
      await this._persist();
      return { deleted: true, id: sessionId };
    }
    return { deleted: false, id: sessionId };
  }

  async clearSessions() {
    await this._ensureLoaded();
    this._cache = [];
    await this._persist();
    return { cleared: true };
  }
}

module.exports = { WorkspaceChatSessionStore, normalizeScope };

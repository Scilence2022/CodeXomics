// @ts-check
/**
 * StorageMemorySettingsManager
 *
 * Drives two unified settings sections:
 * 1. General Settings -> Caching tab: Workspace SQLite Storage health & switching
 *    (Project Catalog, Chat Sessions FTS5, Long-Term Memory FTS5).
 * 2. ChatBox Settings -> Memory tab: Persistent Long-Term Memory (SQLite + FTS5)
 *    enable/scope controls, quick add, search, delete, and clear.
 */
class StorageMemorySettingsManager {
  constructor(configManager = null) {
    this.configManager = configManager || (typeof window !== 'undefined' ? window.genomeBrowser?.configManager : null);
    this.bound = false;
    this._searchTimer = null;
    this.initialize();
  }

  formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  }

  initialize() {
    if (typeof document === 'undefined' || this.bound) return;
    this.bound = true;

    const refreshStorageBtn = document.getElementById('refreshWorkspaceStorageBtn');
    refreshStorageBtn?.addEventListener('click', () => this.refreshStorageStatus());

    const enabledCheckbox = document.getElementById('longTermMemoryEnabled');
    const scopeSelect = document.getElementById('longTermMemoryScope');
    const settings = this.configManager?.get?.('chatboxSettings') || {};
    if (enabledCheckbox) {
      enabledCheckbox.checked = settings.longTermMemoryEnabled !== false;
      enabledCheckbox.addEventListener('change', () => {
        this._updateChatboxSetting('longTermMemoryEnabled', enabledCheckbox.checked);
      });
    }
    if (scopeSelect) {
      scopeSelect.value = settings.longTermMemoryScope || 'global_and_project';
      scopeSelect.addEventListener('change', () => {
        this._updateChatboxSetting('longTermMemoryScope', scopeSelect.value);
      });
    }

    const addBtn = document.getElementById('addLongTermMemoryBtn');
    const inputEl = document.getElementById('longTermMemoryInput');
    const categoryEl = document.getElementById('longTermMemoryCategory');
    addBtn?.addEventListener('click', async () => {
      const content = inputEl?.value?.trim() || '';
      if (!content || !window.electronAPI?.addLongTermMemory) return;
      const res = await window.electronAPI.addLongTermMemory({
        scope: 'global',
        category: categoryEl?.value || 'preference',
        content,
        source: 'user',
        importance: 4,
      });
      if (res?.success) {
        if (inputEl) inputEl.value = '';
        await Promise.all([this.refreshMemoryList(), this.refreshStorageStatus()]);
      }
    });

    const searchInput = document.getElementById('longTermMemorySearchInput');
    searchInput?.addEventListener('input', () => {
      clearTimeout(this._searchTimer);
      this._searchTimer = setTimeout(() => {
        this.refreshMemoryList(searchInput.value.trim());
      }, 150);
    });

    const clearBtn = document.getElementById('clearLongTermMemoryBtn');
    clearBtn?.addEventListener('click', async () => {
      if (!window.electronAPI?.clearLongTermMemories) return;
      await window.electronAPI.clearLongTermMemories({});
      await Promise.all([this.refreshMemoryList(), this.refreshStorageStatus()]);
    });

    const exportBtn = document.getElementById('exportLongTermMemoryBtn');
    exportBtn?.addEventListener('click', async () => {
      if (!window.electronAPI?.exportLongTermMemories) return;
      await window.electronAPI.exportLongTermMemories();
    });

    const importBtn = document.getElementById('importLongTermMemoryBtn');
    importBtn?.addEventListener('click', async () => {
      if (!window.electronAPI?.importLongTermMemories) return;
      const res = await window.electronAPI.importLongTermMemories();
      if (res?.success && !res.canceled) {
        await Promise.all([this.refreshMemoryList(), this.refreshStorageStatus()]);
      }
    });

    // Refresh lazily whenever the Caching or Memory tabs are clicked.
    document.addEventListener('click', event => {
      const tabBtn = event.target?.closest?.('[data-tab]');
      const tab = tabBtn?.dataset?.tab;
      if (tab === 'caching') this.refreshStorageStatus();
      if (tab === 'memory') this.refreshMemoryList();
    });
  }

  _updateChatboxSetting(key, value) {
    if (!this.configManager) return;
    const current = this.configManager.get?.('chatboxSettings') || {};
    this.configManager.set?.('chatboxSettings', { ...current, [key]: value });
  }

  async refreshStorageStatus() {
    const container = document.getElementById('workspaceStorageStatusList');
    if (!container) return;
    const api = window.electronAPI;
    if (!api) {
      container.textContent = 'Storage diagnostics are unavailable in this environment.';
      return;
    }
    container.textContent = 'Loading storage status...';

    const [projHealth, chatHealth, memHealth] = await Promise.all([
      api.getProjectStorageHealth
        ? api.getProjectStorageHealth().catch(e => ({ success: false, error: e.message }))
        : null,
      api.getChatSessionStorageHealth
        ? api.getChatSessionStorageHealth().catch(e => ({ success: false, error: e.message }))
        : null,
      api.getLongTermMemoryHealth
        ? api.getLongTermMemoryHealth().catch(e => ({ success: false, error: e.message }))
        : null,
    ]);

    container.textContent = '';
    const cards = [
      {
        title: 'Project Catalog',
        health: projHealth,
        detail: projHealth?.success
          ? `${String(projHealth.backend || 'json').toUpperCase()} · ${projHealth.ok ? 'Healthy' : projHealth.error || 'Error'} · ${this.formatBytes(projHealth.diskBytes)} · ${projHealth.activeProjects ?? 0} projects / ${projHealth.revisions ?? 0} revisions`
          : projHealth?.error || 'Unavailable',
        onSwitch: action => api.switchProjectStorageBackend?.(action),
        onCompact:
          projHealth?.success && projHealth.backend === 'sqlite' && projHealth.ok
            ? () => api.compactProjectStorage?.({ keepRevisions: 20, vacuum: true })
            : null,
      },
      {
        title: 'Chat Sessions (FTS5)',
        health: chatHealth,
        detail: chatHealth?.success
          ? `${String(chatHealth.backend || 'json').toUpperCase()} · ${chatHealth.ok ? 'Healthy' : chatHealth.error || 'Error'} · ${this.formatBytes(chatHealth.diskBytes)} · ${chatHealth.sessionCount ?? 0} sessions`
          : chatHealth?.error || 'Unavailable',
        onSwitch: action => api.switchChatSessionStorage?.(action),
        onCompact: null,
      },
      {
        title: 'Long-Term Memory (SQLite + FTS5)',
        health: memHealth,
        detail: memHealth?.success
          ? `SQLITE · ${memHealth.ok ? 'Healthy' : memHealth.error || 'Error'} · ${this.formatBytes(memHealth.diskBytes)} · ${memHealth.memoryCount ?? 0} memories (${memHealth.globalCount ?? 0} global / ${memHealth.projectCount ?? 0} project)`
          : memHealth?.error || 'Unavailable',
        onSwitch: null,
        onCompact: null,
      },
    ];

    for (const item of cards) {
      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.justifyContent = 'space-between';
      row.style.alignItems = 'center';
      row.style.gap = '10px';
      row.style.padding = '8px 10px';
      row.style.marginBottom = '8px';
      row.style.border = '1px solid var(--border-color, #444)';
      row.style.borderRadius = '6px';

      const info = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = item.title;
      const meta = document.createElement('div');
      meta.style.fontSize = '12px';
      meta.style.opacity = '0.85';
      meta.textContent = item.detail;
      info.appendChild(title);
      info.appendChild(meta);
      row.appendChild(info);

      const actions = document.createElement('div');
      actions.style.display = 'flex';
      actions.style.gap = '6px';

      if (item.onSwitch && item.health?.success) {
        let action = null;
        let label = '';
        if (item.health.backend === 'json' && item.health.sqliteAvailable) {
          action = 'enable';
          label = 'Enable SQLite';
        } else if (
          item.health.backend === 'sqlite' &&
          item.health.ok &&
          (item.health.pendingManifestSaves ?? 0) === 0
        ) {
          action = 'disable';
          label = 'Switch to JSON';
        } else if (item.health.backend === 'error' && /Interrupted/i.test(item.health.error || '')) {
          action = 'resume';
          label = 'Resume Switch';
        }
        if (action) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn btn-secondary';
          btn.textContent = label;
          btn.addEventListener('click', async () => {
            btn.disabled = true;
            await item.onSwitch(action);
            await this.refreshStorageStatus();
          });
          actions.appendChild(btn);
        }
      }

      if (item.onCompact) {
        const compactBtn = document.createElement('button');
        compactBtn.type = 'button';
        compactBtn.className = 'btn btn-secondary';
        compactBtn.textContent = 'Compact';
        compactBtn.addEventListener('click', async () => {
          compactBtn.disabled = true;
          await item.onCompact();
          await this.refreshStorageStatus();
        });
        actions.appendChild(compactBtn);
      }

      if (actions.childNodes.length) row.appendChild(actions);
      container.appendChild(row);
    }
  }

  async refreshMemoryList(query = '') {
    const listEl = document.getElementById('longTermMemoryList');
    if (!listEl) return;
    const api = window.electronAPI;
    if (!api?.listLongTermMemories) {
      listEl.textContent = 'Persistent long-term memory is unavailable in this environment.';
      return;
    }
    const result = query
      ? await api.searchLongTermMemories({ query, scopeMode: 'global_and_project', limit: 50 })
      : await api.listLongTermMemories({ limit: 50 });
    listEl.textContent = '';
    const memories = Array.isArray(result?.memories) ? result.memories : [];
    if (!memories.length) {
      const empty = document.createElement('p');
      empty.className = 'help-text';
      empty.textContent = query ? 'No matching memories found.' : 'No persistent long-term memories stored yet.';
      listEl.appendChild(empty);
      return;
    }
    for (const mem of memories) {
      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.justifyContent = 'space-between';
      row.style.alignItems = 'center';
      row.style.gap = '8px';
      row.style.padding = '6px 8px';
      row.style.marginBottom = '6px';
      row.style.border = '1px solid var(--border-color, #444)';
      row.style.borderRadius = '6px';

      const info = document.createElement('div');
      const badge = document.createElement('strong');
      badge.style.fontSize = '12px';
      badge.textContent = `[${mem.scope}${mem.projectId ? `:${mem.projectId}` : ''} · ${mem.category}] `;
      const text = document.createElement('span');
      text.textContent = mem.content;
      info.appendChild(badge);
      info.appendChild(text);
      row.appendChild(info);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-secondary';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async () => {
        await api.deleteLongTermMemory(mem.id);
        await Promise.all([this.refreshMemoryList(query), this.refreshStorageStatus()]);
      });
      row.appendChild(delBtn);
      listEl.appendChild(row);
    }
  }
}

if (typeof window !== 'undefined') {
  window.StorageMemorySettingsManager = StorageMemorySettingsManager;
}

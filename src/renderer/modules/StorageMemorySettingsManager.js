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
    this.editingMemoryId = null;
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
    const writeModeSelect = document.getElementById('knowledgeWriteMode');
    const searchModeSelect = document.getElementById('knowledgeSearchMode');
    const embeddingGroup = document.getElementById('knowledgeEmbeddingConfigGroup');
    const embEndpointInput = document.getElementById('knowledgeEmbeddingEndpoint');
    const embModelInput = document.getElementById('knowledgeEmbeddingModel');
    const embKeyInput = document.getElementById('knowledgeEmbeddingApiKey');
    const defaultViewSelect = document.getElementById('knowledgeManagerDefaultView');
    const recallBudgetInput = document.getElementById('knowledgeAutoRecallBudget');
    const folderSyncCheckbox = document.getElementById('knowledgeProjectFolderSync');
    const openManagerBtn = document.getElementById('openKnowledgeBaseManagerBtn');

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
    if (writeModeSelect) {
      writeModeSelect.value = settings.knowledgeWriteMode || 'semi_auto';
      writeModeSelect.addEventListener('change', () => {
        this._updateChatboxSetting('knowledgeWriteMode', writeModeSelect.value);
      });
    }
    const syncEmbeddingVis = () => {
      if (embeddingGroup) {
        embeddingGroup.style.display = searchModeSelect?.value === 'hybrid_embedding' ? 'block' : 'none';
      }
    };
    if (searchModeSelect) {
      searchModeSelect.value = settings.knowledgeSearchMode || 'fts_entity';
      syncEmbeddingVis();
      searchModeSelect.addEventListener('change', () => {
        this._updateChatboxSetting('knowledgeSearchMode', searchModeSelect.value);
        syncEmbeddingVis();
      });
    }
    if (embEndpointInput) {
      embEndpointInput.value = settings.knowledgeEmbeddingEndpoint || '';
      embEndpointInput.addEventListener('change', () => {
        this._updateChatboxSetting('knowledgeEmbeddingEndpoint', embEndpointInput.value.trim());
      });
    }
    if (embModelInput) {
      embModelInput.value = settings.knowledgeEmbeddingModel || '';
      embModelInput.addEventListener('change', () => {
        this._updateChatboxSetting('knowledgeEmbeddingModel', embModelInput.value.trim());
      });
    }
    if (embKeyInput) {
      embKeyInput.value = settings.knowledgeEmbeddingApiKey || '';
      embKeyInput.addEventListener('change', () => {
        this._updateChatboxSetting('knowledgeEmbeddingApiKey', embKeyInput.value.trim());
      });
    }
    if (defaultViewSelect) {
      defaultViewSelect.value = settings.knowledgeManagerDefaultView || 'window';
      defaultViewSelect.addEventListener('change', () => {
        this._updateChatboxSetting('knowledgeManagerDefaultView', defaultViewSelect.value);
      });
    }
    if (recallBudgetInput) {
      recallBudgetInput.value = String(settings.knowledgeAutoRecallBudget || 1800);
      recallBudgetInput.addEventListener('change', () => {
        const val = Number(recallBudgetInput.value);
        if (Number.isFinite(val)) {
          this._updateChatboxSetting('knowledgeAutoRecallBudget', Math.min(Math.max(Math.trunc(val), 400), 6000));
        }
      });
    }
    if (folderSyncCheckbox) {
      folderSyncCheckbox.checked = Boolean(settings.knowledgeProjectFolderSync);
      folderSyncCheckbox.addEventListener('change', () => {
        this._updateChatboxSetting('knowledgeProjectFolderSync', folderSyncCheckbox.checked);
      });
    }
    openManagerBtn?.addEventListener('click', () => {
      const activeId = window.chatManager?.getBoundProjectId?.() || window.chatManager?.activeProjectId || null;
      window.electronAPI?.openKnowledgeBaseManager?.(activeId ? { projectId: activeId } : {});
    });

    const addBtn = document.getElementById('addLongTermMemoryBtn');
    const inputEl = document.getElementById('longTermMemoryInput');
    const categoryEl = document.getElementById('longTermMemoryCategory');
    const addScopeEl = document.getElementById('longTermMemoryAddScope');
    const addProjectIdEl = document.getElementById('longTermMemoryAddProjectId');
    const addImportanceEl = document.getElementById('longTermMemoryAddImportance');

    const syncAddScopeVisibility = () => {
      if (!addProjectIdEl) return;
      const isProject = addScopeEl?.value === 'project';
      addProjectIdEl.style.display = isProject ? 'block' : 'none';
      if (isProject && !addProjectIdEl.value.trim()) {
        const activeId = window.chatManager?.activeProjectId || window.chatManager?.currentProjectId || '';
        if (activeId) addProjectIdEl.value = activeId;
      }
    };
    addScopeEl?.addEventListener('change', syncAddScopeVisibility);
    syncAddScopeVisibility();

    const submitAdd = async () => {
      const content = inputEl?.value?.trim() || '';
      if (!content || !window.electronAPI?.addLongTermMemory) return;
      const scope = addScopeEl?.value === 'project' ? 'project' : 'global';
      const projectId = scope === 'project' ? addProjectIdEl?.value?.trim() || null : null;
      if (scope === 'project' && !projectId) {
        addProjectIdEl?.focus();
        return;
      }
      const importance = Number(addImportanceEl?.value) || 4;
      const res = await window.electronAPI.addLongTermMemory({
        scope,
        projectId,
        category: categoryEl?.value || 'preference',
        content,
        source: 'user',
        importance,
      });
      if (res?.success) {
        if (inputEl) inputEl.value = '';
        await Promise.all([this.refreshMemoryList(), this.refreshStorageStatus()]);
      }
    };

    addBtn?.addEventListener('click', submitAdd);
    inputEl?.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submitAdd();
      }
    });

    const searchInput = document.getElementById('longTermMemorySearchInput');
    const filterScopeEl = document.getElementById('longTermMemoryFilterScope');
    const filterProjectEl = document.getElementById('longTermMemoryFilterProject');
    const filterCategoryEl = document.getElementById('longTermMemoryFilterCategory');
    const triggerRefresh = () => {
      this.refreshMemoryList(searchInput?.value?.trim() || '');
    };
    searchInput?.addEventListener('input', () => {
      clearTimeout(this._searchTimer);
      this._searchTimer = setTimeout(triggerRefresh, 150);
    });
    filterScopeEl?.addEventListener('change', triggerRefresh);
    filterProjectEl?.addEventListener('change', triggerRefresh);
    filterCategoryEl?.addEventListener('change', triggerRefresh);

    const exportMdBtn = document.getElementById('exportKnowledgeMarkdownBtn');
    exportMdBtn?.addEventListener('click', async () => {
      if (!window.electronAPI?.exportLongTermMemories) return;
      const pid = filterProjectEl?.value && filterProjectEl.value !== 'all' ? filterProjectEl.value : undefined;
      await window.electronAPI.exportLongTermMemories({ format: 'markdown', projectId: pid });
    });

    this.projectNames = new Map();
    this._refreshProjectSelectors();

    const clearBtn = document.getElementById('clearLongTermMemoryBtn');
    clearBtn?.addEventListener('click', async () => {
      if (!window.electronAPI?.clearLongTermMemories) return;
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        if (!window.confirm('Clear all stored persistent long-term memories? This cannot be undone.')) return;
      }
      this.editingMemoryId = null;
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

  async _refreshProjectSelectors() {
    const api = window.electronAPI;
    if (!api?.listKnowledgeProjects) return;
    try {
      const res = await api.listKnowledgeProjects();
      const projects = Array.isArray(res?.projects) ? res.projects : [];
      this.projectNames = new Map(projects.map(p => [p.id, p.name || p.id]));

      const addProjectEl = document.getElementById('longTermMemoryAddProjectId');
      if (addProjectEl && addProjectEl.tagName === 'SELECT') {
        const prev = addProjectEl.value;
        addProjectEl.textContent = '';
        addProjectEl.appendChild(new Option('Select project...', ''));
        for (const p of projects) {
          addProjectEl.appendChild(new Option(p.name || p.id, p.id));
        }
        const activeId = window.chatManager?.getBoundProjectId?.() || window.chatManager?.activeProjectId || '';
        addProjectEl.value = prev || activeId || '';
      }

      const filterProjectEl = document.getElementById('longTermMemoryFilterProject');
      if (filterProjectEl && filterProjectEl.tagName === 'SELECT') {
        const prev = filterProjectEl.value || 'all';
        filterProjectEl.textContent = '';
        filterProjectEl.appendChild(new Option('All Projects', 'all'));
        for (const p of projects) {
          filterProjectEl.appendChild(new Option(p.name || p.id, p.id));
        }
        filterProjectEl.value = prev;
      }
    } catch {
      // Non-fatal
    }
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

  async refreshMemoryList(query = null) {
    const listEl = document.getElementById('longTermMemoryList');
    const summaryEl = document.getElementById('longTermMemorySummary');
    if (!listEl) return;
    const api = window.electronAPI;
    if (!api?.listLongTermMemories) {
      listEl.textContent = 'Persistent long-term memory is unavailable in this environment.';
      return;
    }
    const effectiveQuery =
      query !== null ? String(query).trim() : document.getElementById('longTermMemorySearchInput')?.value?.trim() || '';
    const filterScope = document.getElementById('longTermMemoryFilterScope')?.value || 'all';
    const filterProject = document.getElementById('longTermMemoryFilterProject')?.value || 'all';
    const filterCategory = document.getElementById('longTermMemoryFilterCategory')?.value || 'all';

    const result = effectiveQuery
      ? await api.searchLongTermMemories({
          query: effectiveQuery,
          projectId: filterProject !== 'all' ? filterProject : null,
          scopeMode: filterProject !== 'all' ? 'project_only' : 'global_and_project',
          limit: 100,
        })
      : await api.listLongTermMemories({
          scope: filterScope === 'all' ? undefined : filterScope,
          projectId: filterProject === 'all' ? undefined : filterProject,
          category: filterCategory === 'all' ? undefined : filterCategory,
          limit: 100,
        });

    let memories = Array.isArray(result?.memories) ? result.memories : [];
    if (effectiveQuery) {
      if (filterScope !== 'all') memories = memories.filter(m => m.scope === filterScope);
      if (filterCategory !== 'all') memories = memories.filter(m => m.category === filterCategory);
    }

    if (summaryEl) {
      const globalCount = memories.filter(m => m.scope === 'global').length;
      const projectCount = memories.filter(m => m.scope === 'project').length;
      summaryEl.textContent = memories.length
        ? `Showing ${memories.length} ${memories.length === 1 ? 'memory' : 'memories'} (${globalCount} global · ${projectCount} project)`
        : '';
    }

    listEl.textContent = '';
    if (!memories.length) {
      const empty = document.createElement('p');
      empty.className = 'help-text';
      empty.textContent =
        effectiveQuery || filterScope !== 'all' || filterCategory !== 'all'
          ? 'No matching memories found.'
          : 'No persistent long-term memories stored yet.';
      listEl.appendChild(empty);
      return;
    }

    const categories = ['preference', 'fact', 'workflow', 'decision', 'general'];
    for (const mem of memories) {
      const card = document.createElement('div');
      card.style.display = 'flex';
      card.style.flexDirection = 'column';
      card.style.gap = '6px';
      card.style.padding = '8px 10px';
      card.style.marginBottom = '8px';
      card.style.border = '1px solid var(--border-color, #444)';
      card.style.borderRadius = '6px';

      const header = document.createElement('div');
      header.style.display = 'flex';
      header.style.justifyContent = 'space-between';
      header.style.alignItems = 'center';
      header.style.gap = '8px';
      header.style.flexWrap = 'wrap';

      const meta = document.createElement('div');
      meta.style.fontSize = '12px';
      meta.style.opacity = '0.85';
      const projectLabel = mem.projectId ? this.projectNames?.get?.(mem.projectId) || mem.projectId : '?';
      const scopeLabel = mem.scope === 'project' ? `Project:${projectLabel}` : 'Global';
      const pinLabel = mem.importance >= 5 ? ' · ★ Pinned' : ` · Priority ${mem.importance ?? 3}`;
      const sourceLabel = mem.source ? ` · ${mem.source}` : '';
      const updatedLabel = mem.updatedAt ? ` · ${String(mem.updatedAt).slice(0, 16).replace('T', ' ')}` : '';
      meta.textContent = `[${scopeLabel} · ${mem.category}]${pinLabel}${sourceLabel}${updatedLabel}`;
      header.appendChild(meta);

      const actions = document.createElement('div');
      actions.style.display = 'flex';
      actions.style.gap = '6px';

      if (this.editingMemoryId === mem.id) {
        card.appendChild(header);

        const editControls = document.createElement('div');
        editControls.style.display = 'flex';
        editControls.style.gap = '6px';

        const catSelect = document.createElement('select');
        catSelect.className = 'input-full';
        catSelect.style.width = '120px';
        for (const cat of categories) {
          const opt = document.createElement('option');
          opt.value = cat;
          opt.textContent = cat.charAt(0).toUpperCase() + cat.slice(1);
          if (cat === mem.category) opt.selected = true;
          catSelect.appendChild(opt);
        }

        const impSelect = document.createElement('select');
        impSelect.className = 'input-full';
        impSelect.style.width = '115px';
        for (const [val, label] of [
          [5, 'Pinned (5)'],
          [4, 'High (4)'],
          [3, 'Normal (3)'],
          [2, 'Low (2)'],
          [1, 'Minimal (1)'],
        ]) {
          const opt = document.createElement('option');
          opt.value = String(val);
          opt.textContent = label;
          if (Number(val) === Number(mem.importance ?? 3)) opt.selected = true;
          impSelect.appendChild(opt);
        }
        editControls.appendChild(catSelect);
        editControls.appendChild(impSelect);
        card.appendChild(editControls);

        const textarea = document.createElement('textarea');
        textarea.className = 'input-full';
        textarea.rows = 3;
        textarea.value = mem.content;
        card.appendChild(textarea);

        const editActions = document.createElement('div');
        editActions.style.display = 'flex';
        editActions.style.gap = '6px';
        editActions.style.justifyContent = 'flex-end';

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'btn btn-primary';
        saveBtn.textContent = 'Save';
        saveBtn.addEventListener('click', async () => {
          const nextContent = textarea.value.trim();
          if (!nextContent || !api.updateLongTermMemory) return;
          const res = await api.updateLongTermMemory({
            id: mem.id,
            content: nextContent,
            category: catSelect.value,
            importance: Number(impSelect.value),
          });
          if (res?.success) {
            this.editingMemoryId = null;
            await this.refreshMemoryList(effectiveQuery);
          }
        });

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn btn-secondary';
        cancelBtn.textContent = 'Cancel';
        cancelBtn.addEventListener('click', () => {
          this.editingMemoryId = null;
          this.refreshMemoryList(effectiveQuery);
        });

        editActions.appendChild(cancelBtn);
        editActions.appendChild(saveBtn);
        card.appendChild(editActions);
      } else {
        if (api.updateLongTermMemory) {
          const pinBtn = document.createElement('button');
          pinBtn.type = 'button';
          pinBtn.className = 'btn btn-secondary';
          pinBtn.textContent = mem.importance >= 5 ? 'Unpin' : 'Pin';
          pinBtn.addEventListener('click', async () => {
            await api.updateLongTermMemory({
              id: mem.id,
              importance: mem.importance >= 5 ? 3 : 5,
            });
            await this.refreshMemoryList(effectiveQuery);
          });
          actions.appendChild(pinBtn);

          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'btn btn-secondary';
          editBtn.textContent = 'Edit';
          editBtn.addEventListener('click', () => {
            this.editingMemoryId = mem.id;
            this.refreshMemoryList(effectiveQuery);
          });
          actions.appendChild(editBtn);
        }

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-secondary';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', async () => {
          await api.deleteLongTermMemory(mem.id);
          await Promise.all([this.refreshMemoryList(effectiveQuery), this.refreshStorageStatus()]);
        });
        actions.appendChild(delBtn);

        header.appendChild(actions);
        card.appendChild(header);

        const body = document.createElement('div');
        body.style.whiteSpace = 'pre-wrap';
        body.style.wordBreak = 'break-word';
        body.textContent = mem.content;
        card.appendChild(body);
      }

      listEl.appendChild(card);
    }
  }
}

if (typeof window !== 'undefined') {
  window.StorageMemorySettingsManager = StorageMemorySettingsManager;
}

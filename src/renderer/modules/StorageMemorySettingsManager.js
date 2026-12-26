// @ts-check
/**
 * StorageMemorySettingsManager
 *
 * Drives two unified settings sections:
 * 1. General Settings -> Caching tab: Workspace SQLite Storage health & switching
 *    (Project Catalog, Chat Sessions FTS5, Long-Term Memory FTS5).
 * 2. Settings -> Memory: Persistent Long-Term Memory (SQLite + FTS5)
 *    enable/scope controls, quick add, search, delete, and clear.
 * 3. Settings -> Knowledge Base: independent access and retrieval policy.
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

    const searchModeSelect = document.getElementById('knowledgeSearchMode');
    const embeddingGroup = document.getElementById('knowledgeEmbeddingConfigGroup');
    const openManagerBtn = document.getElementById('openKnowledgeBaseManagerBtn');
    const syncEmbeddingVis = () => {
      if (embeddingGroup) {
        embeddingGroup.style.display = searchModeSelect?.value === 'hybrid_embedding' ? 'block' : 'none';
      }
    };
    searchModeSelect?.addEventListener('change', syncEmbeddingVis);
    syncEmbeddingVis();

    // Preferences are staged by SettingsCenter and saved by the scoped form.
    // Do not write them immediately on change (which also left stale drafts
    // in ChatBoxSettingsManager and could overwrite settings from other panes).
    for (const [domain, label] of [
      ['memory', 'Memory'],
      ['knowledge', 'Knowledge'],
    ]) {
      document.getElementById(`save${label}SettingsBtn`)?.addEventListener('click', async () => {
        if (await this.saveDomainSettings(domain)) window.settingsCenter?.markHostClean?.(domain);
      });
      document
        .getElementById(`reset${label}SettingsBtn`)
        ?.addEventListener('click', () => this.resetDomainSettings(domain));
    }
    document
      .getElementById('refreshLegacyMemoriesBtn')
      ?.addEventListener('click', () => this.refreshLegacyMemoryReview());
    document.getElementById('importLegacyMemoriesBtn')?.addEventListener('click', async () => {
      const res = await window.electronAPI?.importLongTermMemories?.({ domain: 'unclassified' });
      await this.handleImportResult(res);
    });
    document
      .getElementById('exportLegacyMemoriesBtn')
      ?.addEventListener('click', () => this.exportRecords({ domain: 'unclassified', format: 'json' }));
    window.electronAPI?.onKnowledgeChanged?.(() => {
      if (window.settingsCenter?.isOpen && window.settingsCenter.activePaneId === 'ai.memory') this.refreshMemoryList();
    });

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
        domain: 'memory',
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
      } else if (res?.success === false) this.showMemoryError(res.error || 'Could not add memory.');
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

    const exportMdBtn = document.getElementById('exportMemoryMarkdownBtn');
    exportMdBtn?.addEventListener('click', async () => {
      if (!window.electronAPI?.exportLongTermMemories) return;
      await this.exportRecords({ domain: 'memory', format: 'markdown' });
    });

    this.projectNames = new Map();
    this._refreshProjectSelectors();

    const clearBtn = document.getElementById('clearLongTermMemoryBtn');
    clearBtn?.addEventListener('click', async () => {
      if (!window.electronAPI?.clearLongTermMemories) return;
      if (
        !window.confirm?.(
          'Clear all global and project long-term memories (regardless of filters)? Knowledge Base and unclassified legacy records will be kept. This cannot be undone.'
        )
      ) {
        return;
      }
      this.editingMemoryId = null;
      const result = await window.electronAPI.clearLongTermMemories({ domain: 'memory' });
      if (result?.success === false) this.showMemoryError(result.error || 'Could not clear memories.');
      await Promise.all([this.refreshMemoryList(), this.refreshStorageStatus()]);
    });

    const exportBtn = document.getElementById('exportLongTermMemoryBtn');
    exportBtn?.addEventListener('click', async () => {
      if (!window.electronAPI?.exportLongTermMemories) return;
      await this.exportRecords({ domain: 'memory', format: 'json' });
    });

    const importBtn = document.getElementById('importLongTermMemoryBtn');
    importBtn?.addEventListener('click', async () => {
      if (!window.electronAPI?.importLongTermMemories) return;
      const res = await window.electronAPI.importLongTermMemories({ domain: 'memory' });
      await this.handleImportResult(res);
    });

    // Refresh lazily whenever the Caching tab is clicked.
    document.addEventListener('click', event => {
      const tabBtn = event.target?.closest?.('[data-tab]');
      const tab = tabBtn?.dataset?.tab;
      if (tab === 'caching') this.refreshStorageStatus();
    });
  }

  _settingsManager() {
    return window.chatManager?.chatBoxSettingsManager || window.chatBoxSettingsManager;
  }

  _domainModal(domain) {
    if (domain !== 'memory' && domain !== 'knowledge') return null;
    return document.getElementById(`${domain}SettingsModal`);
  }

  showMemoryError(message) {
    if (window.alert) window.alert(message);
  }

  async exportRecords(options) {
    try {
      const result = await window.electronAPI?.exportLongTermMemories?.(options);
      if (!result?.success && !result?.canceled) this.showMemoryError(result?.error || 'Could not export records.');
    } catch (error) {
      this.showMemoryError(error.message);
    }
  }

  async handleImportResult(result) {
    if (result?.canceled) return;
    if (result?.success) {
      await Promise.all([this.refreshMemoryList(), this.refreshStorageStatus()]);
      if (result.skippedDomain || result.legacyUnclassified) {
        window.alert?.(
          `Some entries belong to a different domain (skipped: ${result.skippedDomain || 0}; unclassified: ${result.legacyUnclassified || 0}). The source file was not changed. Import the corresponding records from Knowledge Base or the legacy review section.`
        );
      }
    } else {
      this.showMemoryError(result?.error || 'Could not import memories.');
    }
  }

  async showDomainSettings(domain) {
    const modal = this._domainModal(domain);
    const manager = this._settingsManager();
    if (!modal || !manager) throw new Error('Settings are not ready');
    await manager._initPromise;
    manager.populateSettingsForm(modal);
    modal.classList.add('show');
    if (domain === 'memory') {
      await this._refreshProjectSelectors();
      await this.refreshMemoryList();
    }
  }

  async saveDomainSettings(domain) {
    try {
      const modal = this._domainModal(domain);
      const manager = this._settingsManager();
      if (!modal || !manager) throw new Error('Settings are not ready');
      return await manager.saveSettingsFromForm(modal);
    } catch (error) {
      this.showMemoryError(error.message || 'Could not save settings.');
      return false;
    }
  }

  async resetDomainSettings(domain) {
    const label = domain === 'memory' ? 'Memory' : 'Knowledge Base';
    if (!window.confirm?.(`Reset ${label} settings to defaults? Other settings and stored records will be kept.`)) {
      return false;
    }
    try {
      const modal = this._domainModal(domain);
      const manager = this._settingsManager();
      if (!modal || !manager) throw new Error('Settings are not ready');
      await manager.resetAgentControls(modal);
      window.settingsCenter?.markHostClean?.(domain);
      return true;
    } catch (error) {
      this.showMemoryError(error.message || 'Could not reset settings.');
      return false;
    }
  }

  async refreshLegacyMemoryReview() {
    const list = document.getElementById('legacyMemoryReviewList');
    const summary = document.getElementById('legacyMemoryReviewSummary');
    if (!list || !summary) return;
    const api = window.electronAPI;
    const refreshToken = (this.legacyRefreshToken || 0) + 1;
    this.legacyRefreshToken = refreshToken;
    const result = await api?.listLongTermMemories?.({ domain: 'unclassified', includeArchived: true, limit: 100 });
    if (this.legacyRefreshToken !== refreshToken) return;
    list.replaceChildren();
    if (!result?.success) {
      summary.textContent = 'Legacy records could not be loaded.';
      return;
    }
    const rows = (result.memories || []).filter(row => row.domain === 'unclassified');
    summary.textContent = rows.length
      ? `Showing ${rows.length} unclassified record(s). Assign a destination to continue reviewing.`
      : 'No unclassified legacy records.';
    for (const row of rows) {
      const card = document.createElement('div');
      card.className = 'legacy-memory-card';
      const title = document.createElement('strong');
      title.textContent = row.title || row.summary || row.category || 'Legacy record';
      const metadata = document.createElement('div');
      metadata.className = 'help-text';
      const project =
        row.scope === 'project' ? this.projectNames?.get(row.projectId) || row.projectId || '?' : 'Global';
      metadata.textContent = [project, row.category, row.source, row.status, row.updatedAt, row.provenance?.sourceKind]
        .filter(Boolean)
        .join(' · ');
      const content = document.createElement('pre');
      content.className = 'legacy-memory-preview';
      content.textContent = row.content || '';
      const actions = document.createElement('div');
      actions.className = 'legacy-memory-actions';
      for (const [targetDomain, label] of [
        ['memory', 'Assign to Memory'],
        ['knowledge', 'Assign to Knowledge Base'],
      ]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-secondary';
        button.textContent = label;
        button.setAttribute('data-i18n-copy', '');
        button.disabled = !api.classifyLongTermMemory;
        button.addEventListener('click', async () => {
          if (!window.confirm?.(`${label}? The original record and metadata will be preserved.`)) return;
          for (const action of actions.querySelectorAll('button')) action.disabled = true;
          try {
            const classified = await api.classifyLongTermMemory({ id: row.id, targetDomain });
            if (!classified?.success) throw new Error(classified?.error || 'Could not classify legacy record.');
            await Promise.all([this.refreshMemoryList(), this.refreshStorageStatus()]);
          } catch (error) {
            this.showMemoryError(error.message);
            for (const action of actions.querySelectorAll('button')) action.disabled = false;
          }
        });
        actions.appendChild(button);
      }
      card.append(title, metadata, content, actions);
      list.appendChild(card);
    }
    window.i18nManager?.updateDOM(list);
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

    const [projHealth, chatHealth, memHealth, cacheHealth] = await Promise.all([
      api.getProjectStorageHealth
        ? api.getProjectStorageHealth().catch(e => ({ success: false, error: e.message }))
        : null,
      api.getChatSessionStorageHealth
        ? api.getChatSessionStorageHealth().catch(e => ({ success: false, error: e.message }))
        : null,
      api.getLongTermMemoryHealth
        ? api.getLongTermMemoryHealth().catch(e => ({ success: false, error: e.message }))
        : null,
      api.getGenomeCacheStatus?.().catch(() => null),
    ]);

    const cacheStatus = document.getElementById('workspaceFileCacheStatus');
    if (cacheStatus) {
      cacheStatus.textContent = cacheHealth
        ? `File cache (current window RAM): ${cacheHealth.enabled ? 'Enabled' : 'Disabled'} · ${this.formatBytes(cacheHealth.bytes)} of ${this.formatBytes(cacheHealth.limit)} · ${cacheHealth.entries} entries`
        : 'File cache usage unavailable';
    }
    container.textContent = '';
    const cards = [
      {
        title: 'Project Catalog',
        health: projHealth,
        detail: projHealth?.success
          ? `${String(projHealth.backend || 'json').toUpperCase()} · ${projHealth.ok ? 'Healthy' : projHealth.error || 'Error'} · ${this.formatBytes(projHealth.diskBytes)} · ${projHealth.activeProjects ?? 0} projects / ${projHealth.revisions ?? 0} revisions`
          : projHealth?.error || 'Unavailable',
        location:
          projHealth?.backend === 'sqlite' && projHealth.databaseId
            ? `Application data / workspace-storage / ${projHealth.databaseId}`
            : projHealth?.backend === 'json'
              ? 'Application data / projects.json and recent-projects.json'
              : 'Location unavailable',
        maintenance: true,
        onSwitch: null,
        onCompact: null,
      },
      {
        title: 'Chat Sessions (FTS5)',
        health: chatHealth,
        detail: chatHealth?.success
          ? `${String(chatHealth.backend || 'json').toUpperCase()} · ${chatHealth.ok ? 'Healthy' : chatHealth.error || 'Error'} · ${this.formatBytes(chatHealth.diskBytes)} · ${chatHealth.sessionCount ?? 0} sessions`
          : chatHealth?.error || 'Unavailable',
        location:
          chatHealth?.backend === 'sqlite' && chatHealth.databaseId
            ? `Application data / workspace-storage / ${chatHealth.databaseId} / chat-sessions.sqlite`
            : chatHealth?.backend === 'json'
              ? 'Application data / workspace-chat-sessions.json'
              : 'Location unavailable',
        onSwitch: action => api.switchChatSessionStorage?.(action),
        onCompact: null,
      },
      {
        title: 'Memory & Knowledge Base (SQLite + FTS5)',
        health: memHealth,
        detail: memHealth?.success
          ? `SQLITE · ${memHealth.ok ? 'Healthy' : memHealth.error || 'Error'} · ${this.formatBytes(memHealth.diskBytes)} · ${
              memHealth.domainCounts
                ? `${memHealth.domainCounts.memory ?? 0} memories / ${memHealth.domainCounts.knowledge ?? 0} knowledge entries / ${memHealth.domainCounts.unclassified ?? 0} unclassified`
                : `${memHealth.memoryCount ?? 0} records`
            }`
          : memHealth?.error || 'Unavailable',
        location: 'Application data / workspace-storage / long-term-memory.sqlite (shared database)',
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
      if (item.location) {
        const location = document.createElement('small');
        location.className = 'help-text';
        location.textContent = item.location;
        info.appendChild(location);
      }
      row.appendChild(info);

      const actions = document.createElement('div');
      actions.style.display = 'flex';
      actions.style.gap = '6px';

      if (item.maintenance && api.openProjectStorageMaintenance) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-secondary';
        button.textContent = 'Project Manager Maintenance…';
        button.addEventListener('click', async () => {
          const result = await api.openProjectStorageMaintenance();
          if (!result?.success) meta.textContent = result?.error || 'Project Manager unavailable';
        });
        actions.appendChild(button);
      }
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
            if (!confirm('Switch chat session storage backend? Existing chat sessions will be retained.')) return;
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

    const refreshToken = (this.memoryRefreshToken || 0) + 1;
    this.memoryRefreshToken = refreshToken;
    const result = effectiveQuery
      ? await api.searchLongTermMemories({
          domain: 'memory',
          query: effectiveQuery,
          projectId: filterProject !== 'all' ? filterProject : null,
          scopeMode: filterProject !== 'all' ? 'project_only' : filterScope === 'global' ? 'global_only' : 'all',
          limit: 100,
        })
      : await api.listLongTermMemories({
          domain: 'memory',
          scope: filterScope === 'all' ? undefined : filterScope,
          projectId: filterProject === 'all' ? undefined : filterProject,
          category: filterCategory === 'all' ? undefined : filterCategory,
          limit: 100,
        });

    await this.refreshLegacyMemoryReview();
    if (this.memoryRefreshToken !== refreshToken) return;
    if (result?.success === false) {
      listEl.textContent = result.error || 'Could not load memories.';
      if (summaryEl) summaryEl.textContent = '';
      return;
    }
    let memories = Array.isArray(result?.memories) ? result.memories.filter(m => m.domain === 'memory') : [];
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
        // Preserve an explicitly classified legacy category if it is not one
        // of the preferred memory categories.
        for (const cat of new Set([...categories, mem.category].filter(Boolean))) {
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
            domain: 'memory',
            id: mem.id,
            content: nextContent,
            category: catSelect.value,
            importance: Number(impSelect.value),
          });
          if (res?.success) {
            this.editingMemoryId = null;
            await this.refreshMemoryList(effectiveQuery);
          } else if (res?.success === false) this.showMemoryError(res.error || 'Could not update memory.');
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
            const res = await api.updateLongTermMemory({
              domain: 'memory',
              id: mem.id,
              importance: mem.importance >= 5 ? 3 : 5,
            });
            if (res?.success === false) this.showMemoryError(res.error || 'Could not pin memory.');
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
          if (!window.confirm?.('Delete this long-term memory? This cannot be undone.')) return;
          const res = await api.deleteLongTermMemory({ id: mem.id, domain: 'memory' });
          if (res?.success === false) this.showMemoryError(res.error || 'Could not delete memory.');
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

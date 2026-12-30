// Project membership organizes chats. For an existing conversation with messages,
// changing project membership never alters its tool scope, even if Project Manager
// switches to another project. For a brand-new empty chat, selecting a project
// initializes both the project link and its genome scope.
class WorkspaceProjectPicker {
  constructor(host) {
    this.host = host;
    this.filter = document.getElementById('workspaceProjectFilter');
    this.link = document.getElementById('workspaceProjectLink');
    this.loadHeadless = document.getElementById('workspaceProjectLoadHeadless');
    this.summary = document.getElementById('workspaceProjectSummary');
    this.activeSelect = document.getElementById('workspaceActiveProjectSelect');
    this.loadProjectGenomesBtn = document.getElementById('workspaceLoadProjectGenomesBtn');
    this.projectHistoryBtn = document.getElementById('workspaceProjectHistoryBtn');
    this.projects = new Map();
    this.projectId = '';
    this.recentProjectId = null;
    this.projectListUnavailable = false;
    this._loadingProjectHeadless = false;
    this._refreshPromise = null;

    window.addEventListener('project-recipient-changed', () => this.renderProjectBar());

    window.addEventListener('app-language-changed', () => {
      if (document.getElementById('workspaceSessionsDrawer')?.classList.contains('open')) {
        host.renderSessionsList().catch(error => host.reportSaveError(error));
      } else {
        host.renderScopeBar();
      }
    });

    this.filter?.addEventListener('change', () => {
      host.noteProjectDrawerSelection?.();
      this.projectId = this.filter.value;
      this.host.renderSessionsList().catch(error => this.host.reportSaveError(error));
    });
    this.link?.addEventListener('click', () => this.toggleLink().catch(error => this.host.reportSaveError(error)));
    this.loadHeadless?.addEventListener('click', () =>
      this.loadProjectGenomesInBackground(this.projectId, {
        selectInScope: false,
      }).catch(error => this.host.showToast(error.message, 'warning'))
    );
    this.activeSelect?.addEventListener('change', () => {
      host.noteProjectDrawerSelection?.();
      const selectedId = this.activeSelect.value;
      this.selectProjectForCurrentChat(selectedId).catch(error => this.host.reportSaveError(error));
    });
    this.loadProjectGenomesBtn?.addEventListener('click', () => {
      const targetId = this.getPrimaryLinkedProjectId();
      if (!targetId) return;
      this.loadProjectGenomesInBackground(targetId, { selectInScope: true }).catch(error =>
        this.host.showToast(error.message, 'warning')
      );
    });
    this.projectHistoryBtn?.addEventListener('click', () => {
      const targetId = this.getPrimaryLinkedProjectId();
      this.host.openSessionsDrawer(targetId).catch(error => this.host.reportSaveError(error));
    });
  }

  copy(text, values = {}) {
    return window.i18nManager?.copy?.(text, values) ?? text.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key]);
  }

  names(refs = []) {
    return refs.map(ref => this.projects.get(ref.id)?.label || ref.name).join(', ');
  }

  getPrimaryLinkedProjectId() {
    return this.host.conversation?.projects?.[0]?.id || '';
  }

  isProjectLinkedToCurrentChat(projectId) {
    if (!projectId) return false;
    return Boolean(this.host.conversation?.projects?.some(ref => ref.id === projectId));
  }

  isConversationEmpty() {
    const host = this.host;
    const messages = host.chatManager?.getTranscriptService?.()?.currentSessionMessages?.() || [];
    const summaries = host.configManager?.config?.chat?.genomeSummaries || [];
    return messages.length === 0 && summaries.length === 0 && !host.conversation?.revision;
  }

  // Match only exact sources, skipping ambiguous duplicate views. The user
  // can select a particular view manually in the scope bar.
  openTabs(project) {
    if (!project || !Array.isArray(project.genomeIds)) return [];
    const windows = this.host.chatManager?.getWorkspaceScope?.()?.windows || [];
    return project.genomeIds.flatMap(id => {
      const matches = windows.filter(tab => !tab.savedSummary && tab.genomeId === id && tab.sourceSha256);
      return matches.length === 1 ? [matches[0].windowId] : [];
    });
  }

  syncProjects(rawProjects = [], sessions = [], counts = []) {
    const refs = this.host.conversation?.projects || [];
    const previousRuns = new Map();
    for (const [id, proj] of this.projects.entries()) {
      if (proj.runCount) previousRuns.set(id, proj.runCount);
    }
    this.projects = new Map((rawProjects || []).map(project => [project.id, { ...project }]));
    // A missing project remains discoverable and can be unlinked.
    for (const ref of [...refs, ...(sessions || []).flatMap(session => session.projects || [])]) {
      if (ref?.id && !this.projects.has(ref.id)) {
        this.projects.set(ref.id, { ...ref, genomeIds: [], missing: true });
      }
    }
    if (Array.isArray(counts) && counts.length > 0) {
      for (const { id, kind, total } of counts) {
        if (kind !== 'run') continue;
        if (!this.projects.has(id)) {
          this.projects.set(id, {
            id,
            name: this.copy('Unknown project') + ' (' + id + ')',
            genomeIds: [],
            missing: true,
          });
        }
        this.projects.get(id).runCount = total;
      }
    } else {
      for (const [id, runCount] of previousRuns.entries()) {
        if (this.projects.has(id)) this.projects.get(id).runCount = runCount;
      }
    }
    if (this.projectId && !this.projects.has(this.projectId)) {
      this.projects.set(this.projectId, {
        id: this.projectId,
        name: this.copy('Unknown project'),
        genomeIds: [],
        missing: true,
      });
    }
    const nameCounts = new Set();
    const duplicates = new Set();
    for (const { name } of this.projects.values()) {
      if (nameCounts.has(name)) duplicates.add(name);
      nameCounts.add(name);
    }
    for (const project of this.projects.values()) {
      const { id, name, missing } = project;
      const label = duplicates.has(name) ? `${name} (${id})` : name;
      project.label = missing ? `${label} · ${this.copy('unavailable')}` : label;
    }
  }

  async refreshProjects({ applyDefaultProject = false } = {}) {
    if (!this.host.ipc?.invoke) return;
    if (this._refreshPromise) {
      await this._refreshPromise;
      if (applyDefaultProject) this.applyDefaultProject();
      return;
    }
    this._refreshPromise = (async () => {
      try {
        const response = await this.host.ipc.invoke('workspace-chat:projects:list');
        this.projectListUnavailable = Boolean(response?.projectListUnavailable);
        if (response && response.success !== false) {
          this.recentProjectId =
            typeof response.recentProjectId === 'string' && response.recentProjectId.trim()
              ? response.recentProjectId.trim()
              : null;
          this.syncProjects(response.projects || []);
          if (applyDefaultProject) {
            this.applyDefaultProject();
          }
          this.renderProjectBar();
        }
      } catch (error) {
        console.warn('[WorkspaceProjectPicker] Could not refresh projects:', error?.message || error);
      } finally {
        this._refreshPromise = null;
      }
    })();
    return this._refreshPromise;
  }

  applyDefaultProject(projectId = this.recentProjectId) {
    if (!projectId || !this.isConversationEmpty() || this.getPrimaryLinkedProjectId()) return false;
    const project = this.projects.get(projectId);
    if (!project || project.missing) return false;
    const ref = { id: project.id, name: project.name };
    if (typeof this.host.bindProjectsToNewConversation === 'function') {
      this.host.bindProjectsToNewConversation([ref], { syncProjectManager: false });
      return true;
    }
    this.host.conversation = new window.WorkspaceConversation(undefined, 0, [ref]);
    if (this.host.configManager?.config?.chat) {
      this.host.configManager.config.chat.workspaceProjects = this.host.conversation.projects;
    }
    this.host.configManager?.saveChatCheckpoint?.();
    this.host.renderScopeBar?.();
    return true;
  }

  renderProjectBar() {
    const host = this.host;
    host.chatManager?.protocolReferences?.syncProjects?.();
    const refs = host.conversation?.projects || [];
    const primaryId = refs[0]?.id || '';
    const primaryProject = primaryId ? this.projects.get(primaryId) : null;

    // Ensure linked projects are represented in the map even before refreshProjects completes.
    for (const ref of refs) {
      if (ref?.id && !this.projects.has(ref.id)) {
        this.projects.set(ref.id, { ...ref, genomeIds: [], label: ref.name, missing: true });
      }
    }

    if (this.activeSelect) {
      const isEmpty = this.isConversationEmpty();
      const noneLabel = isEmpty ? this.copy('No project (General)') : this.copy('No project');
      this.activeSelect.replaceChildren(new Option(noneLabel, ''));
      for (const project of this.projects.values()) {
        if (project.missing && !refs.some(ref => ref.id === project.id)) continue;
        const genomeCount = Array.isArray(project.genomeIds) ? project.genomeIds.length : 0;
        const optionText = !project.missing && genomeCount > 0 ? `${project.label} (${genomeCount})` : project.label;
        this.activeSelect.add(new Option(optionText, project.id));
      }
      this.activeSelect.value = primaryId;
      this.activeSelect.title = primaryProject
        ? this.copy('Chat project') + ': ' + primaryProject.label
        : this.copy('Choose a project for this conversation');
    }

    const badge = document.getElementById('workspaceChatProjects');
    if (badge) {
      badge.hidden = refs.length === 0;
      badge.dataset.projectCount = String(refs.length);
      badge.classList.toggle(
        'has-missing',
        refs.some(ref => Boolean(this.projects.get(ref.id)?.missing))
      );
      badge.replaceChildren();
      if (refs.length > 0) {
        for (const ref of refs) {
          const proj = this.projects.get(ref.id);
          const label = proj?.label || ref.name;
          const chip = document.createElement('span');
          chip.className = `workspace-project-chip${proj?.missing ? ' is-missing' : ''}`;
          chip.dataset.projectId = ref.id;
          chip.title = label;

          const text = document.createElement('span');
          text.className = 'workspace-project-chip-name';
          text.textContent = label;

          const removeBtn = document.createElement('button');
          removeBtn.type = 'button';
          removeBtn.className = 'workspace-project-chip-remove';
          removeBtn.textContent = '×';
          removeBtn.title = this.copy('Unlink current chat') + ' · ' + label;
          removeBtn.setAttribute('aria-label', removeBtn.title);
          removeBtn.addEventListener('click', event => {
            event.stopPropagation();
            this.unlinkProject(ref.id).catch(error => host.reportSaveError(error));
          });

          chip.append(text);
          const manager = host.chatManager?.llmConfigManager;
          const grant = manager?.projectRecipients?.get(ref.id);
          if (grant) {
            const revoke = document.createElement('button');
            revoke.type = 'button';
            revoke.className = 'workspace-project-revoke';
            revoke.textContent = window.i18nManager?.getCurrentLanguage?.()?.startsWith('zh')
              ? '撤销模型授权'
              : 'Revoke model access';
            revoke.title = revoke.textContent + ' · ' + grant.origin;
            revoke.setAttribute('aria-label', revoke.title + ' · ' + label);
            revoke.addEventListener('click', event => {
              event.stopPropagation();
              manager.revokeProjectRecipient(ref.id);
              host.chatManager.abortCurrentConversation?.();
              this.renderProjectBar();
            });
            chip.append(revoke);
          }
          chip.append(removeBtn);
          badge.appendChild(chip);
        }
      }
    }

    if (this.loadProjectGenomesBtn) {
      const openCount = primaryProject && !primaryProject.missing ? this.openTabs(primaryProject).length : 0;
      const totalCount = primaryProject && !primaryProject.missing ? primaryProject.genomeIds?.length || 0 : 0;
      const missingCount = Math.max(0, totalCount - openCount);
      this.loadProjectGenomesBtn.hidden = !primaryProject || primaryProject.missing || missingCount === 0;
      this.loadProjectGenomesBtn.disabled = this._loadingProjectHeadless;
      this.loadProjectGenomesBtn.textContent =
        this.copy('+ Load and include project records') + (missingCount > 0 ? ` (${missingCount})` : '');
      this.loadProjectGenomesBtn.title = this.copy('Load and include project records in scope');
    }
    this.host.updateContextActionsBadge?.();

    if (this.projectHistoryBtn) {
      this.projectHistoryBtn.title = primaryProject
        ? this.copy('View chats in this project') + ' · ' + primaryProject.label
        : this.copy('Workspace Sessions');
      this.projectHistoryBtn.setAttribute('aria-label', this.projectHistoryBtn.title);
    }
  }

  render(response, sessions) {
    const host = this.host;
    const refs = host.conversation?.projects || [];
    this.projectListUnavailable = Boolean(response?.projectListUnavailable);
    this.syncProjects(response?.projects || [], sessions, response?.counts || []);

    if (this.filter) {
      this.filter.replaceChildren(new Option(this.copy('All projects and unlinked chats'), ''));
      for (const project of this.projects.values()) {
        this.filter.add(new Option(project.label, project.id));
      }
      this.filter.value = this.projectId;
    }

    const project = this.projects.get(this.projectId);
    const linked = refs.some(ref => ref.id === this.projectId);
    if (this.link) {
      this.link.hidden = !project || !host.currentSessionId || (project.missing && !linked);
      this.link.textContent = linked ? this.copy('Unlink current chat') : this.copy('Link current chat');
    }
    const openCount = project && !project.missing ? this.openTabs(project).length : 0;
    const totalCount = project && !project.missing ? project.genomeIds?.length || 0 : 0;
    if (this.loadHeadless) {
      this.loadHeadless.hidden = !project || project.missing || totalCount <= openCount;
      this.loadHeadless.disabled = this._loadingProjectHeadless;
      this.loadHeadless.textContent = this.copy('Load project records without changing scope');
    }
    const clearBtn = document.getElementById('clearAllSessionsBtn');
    if (clearBtn) clearBtn.hidden = Boolean(project);
    const create = document.getElementById('newSessionFromDrawerBtn');
    if (create) {
      create.disabled = Boolean(project?.missing);
      const span = create.querySelector('span');
      if (span) span.textContent = project ? this.copy('New project chat') : this.copy('New Chat');
    }
    const filtered = project ? sessions.filter(s => s.projects?.some(ref => ref.id === project.id)) : sessions;
    if (this.summary) {
      this.summary.textContent = response?.projectListUnavailable
        ? this.copy('Project list unavailable. Saved chats are still accessible.')
        : project?.missing
          ? this.copy('Project unavailable. Reopen it in Project Manager to start a project chat.')
          : project
            ? this.copy(
                '{{count}} chats · {{open}} of {{total}} project genomes open. New chats start with Active Tab; use Select to choose tabs.',
                {
                  count: filtered.length,
                  open: openCount,
                  total: totalCount,
                }
              )
            : '';
      if (project?.runCount) {
        this.summary.textContent += ' · ' + this.copy('Saved Comparisons') + ' (' + project.runCount + ')';
      }
    }
    this.renderProjectBar();
    return filtered;
  }

  async selectProjectForCurrentChat(projectId) {
    const host = this.host;
    if (!host.canChangeSession()) {
      this.renderProjectBar();
      return;
    }

    const isEmpty = this.isConversationEmpty();

    if (!projectId) {
      if (isEmpty) {
        if (host.conversation) {
          host.conversation.projects = [];
        }
        delete host.configManager.config.chat.workspaceProjects;
        // Removing a project link is not a request to reset a chosen scope.
        host.configManager.saveChatCheckpoint();
        host.renderScopeBar();
        return;
      }
      if (host.conversation && host.conversation.projects?.length > 0) {
        host.conversation.projects = [];
        host.configManager.config.chat.workspaceProjects = [];
        host.renderScopeBar();
        host.configManager.saveChatCheckpoint();
        await host.flushSessionSave();
        host.showToast(this.copy('Unlinked chat from project.'), 'info');
      }
      return;
    }

    const project = this.projects.get(projectId);
    if (!project || project.missing) {
      this.renderProjectBar();
      return;
    }

    if (isEmpty) {
      host.conversation = new window.WorkspaceConversation(undefined, 0, [{ id: project.id, name: project.name }]);
      host.configManager.config.chat.workspaceProjects = host.conversation.projects;
      // Linking a project is metadata only; keep Active / All Open / Select
      // exactly as the user chose it, including an explicit empty selection.
      host.configManager.saveChatCheckpoint();
      host.renderScopeBar();
      this.syncProjectManagerSelection(project.id);
      return;
    }

    // Active conversation: update project membership without changing tool scope.
    host.conversation ??= new window.WorkspaceConversation();
    if (!host.conversation.projects.some(ref => ref.id === project.id)) {
      host.conversation.projects = [{ id: project.id, name: project.name }];
      host.configManager.config.chat.workspaceProjects = host.conversation.projects;
      host.renderScopeBar();
      host.configManager.saveChatCheckpoint();
      await host.flushSessionSave();
      this.syncProjectManagerSelection(project.id);
      host.showToast(this.copy('Linked chat to project "{{name}}".', { name: project.name }), 'info');
    }
  }

  syncProjectManagerSelection(projectId) {
    if (!projectId || !this.host.ipc?.invoke) return;
    this.host.ipc
      .invoke('project-manager-action', {
        action: 'selectProject',
        projectId,
        openIfClosed: false,
      })
      .catch(() => {});
  }

  async unlinkProject(projectId) {
    const host = this.host;
    if (!projectId || !host.conversation || !host.canChangeSession()) return;
    const nextRefs = (host.conversation.projects || []).filter(ref => ref.id !== projectId);
    const isEmpty = this.isConversationEmpty();
    host.conversation.projects = nextRefs;
    host.configManager.config.chat.workspaceProjects = nextRefs;
    host.renderScopeBar();
    host.configManager.saveChatCheckpoint();
    if (!isEmpty) {
      await host.flushSessionSave();
    }
    if (document.getElementById('workspaceSessionsDrawer')?.classList.contains('open')) {
      await host.renderSessionsList();
    }
  }

  async toggleLink() {
    const host = this.host;
    const project = this.projects.get(this.projectId);
    const conversation = host.conversation;
    if (!project || !conversation || !host.canChangeSession()) return;
    const refs = conversation.projects;
    if (refs.some(ref => ref.id === project.id)) {
      conversation.projects = refs.filter(ref => ref.id !== project.id);
    } else if (!project.missing) {
      conversation.projects = [...refs, { id: project.id, name: project.name }];
    } else return;
    host.configManager.config.chat.workspaceProjects = conversation.projects;
    host.renderScopeBar();
    host.configManager.saveChatCheckpoint();
    await host.flushSessionSave();
    await host.renderSessionsList();
  }

  async loadProjectGenomesInBackground(targetProjectId = this.projectId, { selectInScope = false } = {}) {
    const host = this.host;
    const project = this.projects.get(targetProjectId);
    if (!project || project.missing || this._loadingProjectHeadless || !host.ipc?.invoke) return;
    this._loadingProjectHeadless = true;
    const priorConversation = host.conversation;
    const priorScope = host.chatManager.getWorkspaceScope();
    const scopeKey = scope => JSON.stringify([scope.mode, scope.windowIds || [], scope.activeWindowId || null]);
    const priorScopeKey = scopeKey(priorScope);
    if (this.loadHeadless) this.loadHeadless.disabled = true;
    if (this.loadProjectGenomesBtn) this.loadProjectGenomesBtn.disabled = true;
    try {
      const result = await host.ipc.invoke('workspace-chat:load-project-headless-genomes', project.id);
      if (!result?.success) {
        host.showToast(result?.error || this.copy('Could not load project genomes.'), 'warning');
        return;
      }
      await host.refreshWorkspaceState();
      const scope = host.chatManager.getWorkspaceScope();
      if (
        selectInScope &&
        this.isProjectLinkedToCurrentChat(project.id) &&
        host.conversation === priorConversation &&
        priorScopeKey === scopeKey(scope) &&
        host.canChangeSession()
      ) {
        const projectTabIds = this.openTabs(project);
        const loadedIds = (result.loaded || []).map(ds => ds.windowId).filter(Boolean);
        const merged = [
          ...new Set([...(scope.mode === 'selected' ? scope.windowIds || [] : []), ...projectTabIds, ...loadedIds]),
        ];
        if (merged.length > 0) {
          host.chatManager.setWorkspaceScope({ mode: 'selected', windowIds: merged });
          host.configManager.saveChatCheckpoint();
          host.renderScopeBar();
        }
      } else if (selectInScope && result.loaded?.length) {
        host.showToast(this.copy('Selection changed while loading. Choose records explicitly.'), 'info');
      }
      if (result.loaded?.length) {
        host.showToast(
          this.copy('Loaded {{count}} project genome(s) in background.', { count: result.loaded.length }),
          'info'
        );
      } else if (result.skippedUnauthorized > 0) {
        host.showToast(
          this.copy(
            'Open this project folder in Project Manager or use + Load background genome to grant file access.'
          ),
          'warning'
        );
      }
      if (document.getElementById('workspaceSessionsDrawer')?.classList.contains('open')) {
        await host.renderSessionsList();
      }
    } finally {
      this._loadingProjectHeadless = false;
      if (this.loadHeadless) this.loadHeadless.disabled = false;
      this.renderProjectBar();
    }
  }

  startChatForProject(projectId = '') {
    const host = this.host;
    if (!host.canChangeSession()) return;
    const project = projectId ? this.projects.get(projectId) : null;
    if (projectId && (!project || project.missing)) return;
    host.chatManager.startNewChat({ inheritProject: false });
    if (project) {
      host.conversation = new window.WorkspaceConversation(undefined, 0, [{ id: project.id, name: project.name }]);
      host.configManager.config.chat.workspaceProjects = host.conversation.projects;
      // A genuinely new conversation starts in Active Tab mode; linking
      // a project does not grant or preselect any additional records.
      host.chatManager.setWorkspaceScope({ mode: 'active', windowIds: [] });
      host.configManager.saveChatCheckpoint();
      host.renderScopeBar();
      this.syncProjectManagerSelection(project.id);
    }
    host.closeSessionsDrawer();
    host.closeNewChatProjectMenu?.();
    document.getElementById('chatInput')?.focus();
  }

  startChat() {
    if (this.projectId) {
      this.startChatForProject(this.projectId);
      return;
    }
    const host = this.host;
    if (!host.canChangeSession()) return;
    host.chatManager.startNewChat();
    host.closeSessionsDrawer();
    host.closeNewChatProjectMenu?.();
    document.getElementById('chatInput')?.focus();
  }

  renderNewChatProjectMenu(menuEl) {
    if (!menuEl) return;
    menuEl.replaceChildren();

    const header = document.createElement('div');
    header.className = 'workspace-new-chat-menu-header';
    header.textContent = this.copy('Start New Chat');
    menuEl.appendChild(header);

    const generalBtn = document.createElement('button');
    generalBtn.type = 'button';
    generalBtn.className = 'workspace-new-chat-menu-item';
    generalBtn.dataset.projectId = '';
    generalBtn.innerHTML = `<i class="fas fa-comments" aria-hidden="true"></i><span class="workspace-new-chat-menu-name"></span>`;
    generalBtn.querySelector('.workspace-new-chat-menu-name').textContent = this.copy('General Chat (No Project)');
    generalBtn.addEventListener('click', () => this.startChatForProject(''));
    menuEl.appendChild(generalBtn);

    const available = [...this.projects.values()].filter(project => !project.missing);

    const divider = document.createElement('div');
    divider.className = 'workspace-new-chat-menu-divider';
    menuEl.appendChild(divider);

    const section = document.createElement('div');
    section.className = 'workspace-new-chat-menu-section';
    section.textContent = this.copy('Projects');
    menuEl.appendChild(section);

    if (available.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'workspace-new-chat-menu-empty';
      empty.textContent = this.projectListUnavailable
        ? this.copy('Project list unavailable.')
        : this.copy('No projects yet.');
      menuEl.appendChild(empty);
    } else {
      const list = document.createElement('div');
      list.className = 'workspace-new-chat-menu-list';
      for (const project of available) {
        const openCount = this.openTabs(project).length;
        const totalCount = Array.isArray(project.genomeIds) ? project.genomeIds.length : 0;
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'workspace-new-chat-menu-item';
        item.dataset.projectId = project.id;

        const icon = document.createElement('i');
        icon.className = 'fas fa-folder';
        icon.setAttribute('aria-hidden', 'true');

        const name = document.createElement('span');
        name.className = 'workspace-new-chat-menu-name';
        name.textContent = project.label;

        const meta = document.createElement('span');
        meta.className = 'workspace-new-chat-menu-meta';
        meta.textContent = totalCount > 0 ? `${openCount}/${totalCount}` : '0';
        meta.title = this.copy('{{open}} of {{total}} project genomes open', {
          open: openCount,
          total: totalCount,
        });

        item.append(icon, name, meta);
        item.addEventListener('click', () => this.startChatForProject(project.id));
        list.appendChild(item);
      }
      menuEl.appendChild(list);
    }

    const footerDivider = document.createElement('div');
    footerDivider.className = 'workspace-new-chat-menu-divider';
    menuEl.appendChild(footerDivider);

    const openPmBtn = document.createElement('button');
    openPmBtn.type = 'button';
    openPmBtn.className = 'workspace-new-chat-menu-item workspace-new-chat-menu-footer';
    openPmBtn.innerHTML = `<i class="fas fa-external-link-alt" aria-hidden="true"></i><span class="workspace-new-chat-menu-name"></span>`;
    openPmBtn.querySelector('.workspace-new-chat-menu-name').textContent = this.copy('Open Project Manager…');
    openPmBtn.addEventListener('click', () => {
      this.host.closeNewChatProjectMenu?.();
      this.host.ipc?.invoke?.('project-manager-action', { action: 'open' }).catch(() => {});
    });
    menuEl.appendChild(openPmBtn);
  }
}

window.WorkspaceProjectPicker = WorkspaceProjectPicker;
if (typeof module !== 'undefined' && module.exports) {
  module.exports = WorkspaceProjectPicker;
}

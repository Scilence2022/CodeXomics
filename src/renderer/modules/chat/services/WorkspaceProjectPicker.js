// Project membership organizes chats. It never changes an existing conversation's
// tool scope, even if Project Manager switches to another project.
class WorkspaceProjectPicker {
  constructor(host) {
    this.host = host;
    this.filter = document.getElementById('workspaceProjectFilter');
    this.link = document.getElementById('workspaceProjectLink');
    this.loadHeadless = document.getElementById('workspaceProjectLoadHeadless');
    this.summary = document.getElementById('workspaceProjectSummary');
    this.projects = new Map();
    this.projectId = '';
    this._loadingProjectHeadless = false;
    window.addEventListener('app-language-changed', () => {
      if (document.getElementById('workspaceSessionsDrawer')?.classList.contains('open')) {
        host.renderSessionsList().catch(error => host.reportSaveError(error));
      } else host.renderScopeBar();
    });
    this.filter.addEventListener('change', () => {
      this.projectId = this.filter.value;
      this.host.renderSessionsList().catch(error => this.host.reportSaveError(error));
    });
    this.link.addEventListener('click', () => this.toggleLink().catch(error => this.host.reportSaveError(error)));
    this.loadHeadless?.addEventListener('click', () =>
      this.loadProjectGenomesInBackground().catch(error => this.host.showToast(error.message, 'warning'))
    );
  }

  copy(text, values = {}) {
    return window.i18nManager?.copy?.(text, values) ?? text.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key]);
  }

  names(refs = []) {
    return refs.map(ref => this.projects.get(ref.id)?.label || ref.name).join(', ');
  }

  // Match only exact sources, skipping ambiguous duplicate views. The user
  // can select a particular view manually in the scope bar.
  openTabs(project) {
    const windows = this.host.chatManager.getWorkspaceScope().windows;
    return project.genomeIds.flatMap(id => {
      const matches = windows.filter(tab => !tab.savedSummary && tab.genomeId === id && tab.sourceSha256);
      return matches.length === 1 ? [matches[0].windowId] : [];
    });
  }

  render(response, sessions) {
    const host = this.host;
    const refs = host.conversation?.projects || [];
    this.projects = new Map((response?.projects || []).map(project => [project.id, { ...project }]));
    // A missing project remains discoverable and can be unlinked.
    for (const ref of [...refs, ...sessions.flatMap(session => session.projects || [])]) {
      if (!this.projects.has(ref.id)) this.projects.set(ref.id, { ...ref, missing: true });
    }
    for (const { id, kind, total } of response?.counts || []) {
      if (kind !== 'run') continue;
      if (!this.projects.has(id)) {
        this.projects.set(id, { id, name: this.copy('Unknown project') + ' (' + id + ')', missing: true });
      }
      this.projects.get(id).runCount = total;
    }
    if (this.projectId && !this.projects.has(this.projectId)) {
      this.projects.set(this.projectId, { id: this.projectId, name: this.copy('Unknown project'), missing: true });
    }
    this.filter.replaceChildren(new Option(this.copy('All projects and unlinked chats'), ''));
    const names = new Set();
    const duplicates = new Set();
    for (const { name } of this.projects.values()) {
      if (names.has(name)) duplicates.add(name);
      names.add(name);
    }
    for (const project of this.projects.values()) {
      const { id, name, missing } = project;
      const label = duplicates.has(name) ? `${name} (${id})` : name;
      project.label = missing ? `${label} · ${this.copy('unavailable')}` : label;
      this.filter.add(new Option(project.label, id));
    }
    this.filter.value = this.projectId;
    const project = this.projects.get(this.projectId);
    const linked = refs.some(ref => ref.id === this.projectId);
    this.link.hidden = !project || !host.currentSessionId || (project.missing && !linked);
    this.link.textContent = linked ? this.copy('Unlink current chat') : this.copy('Link current chat');
    const openCount = project && !project.missing ? this.openTabs(project).length : 0;
    const totalCount = project && !project.missing ? project.genomeIds.length : 0;
    if (this.loadHeadless) {
      this.loadHeadless.hidden = !project || project.missing || totalCount <= openCount;
      this.loadHeadless.disabled = this._loadingProjectHeadless;
      this.loadHeadless.textContent = this.copy('Load project genomes in background');
    }
    document.getElementById('clearAllSessionsBtn').hidden = Boolean(project);
    const create = document.getElementById('newSessionFromDrawerBtn');
    create.disabled = Boolean(project?.missing);
    create.querySelector('span').textContent = project ? this.copy('New project chat') : this.copy('New Chat');
    const filtered = project ? sessions.filter(s => s.projects?.some(ref => ref.id === project.id)) : sessions;
    this.summary.textContent = response?.projectListUnavailable
      ? this.copy('Project list unavailable. Saved chats are still accessible.')
      : project?.missing
        ? this.copy('Project unavailable. Reopen it in Project Manager to start a project chat.')
        : project
          ? this.copy(
              '{{count}} chats · New chats select {{open}} of {{total}} project genomes. Only unique open tabs are selected.',
              {
                count: filtered.length,
                open: this.openTabs(project).length,
                total: project.genomeIds.length,
              }
            )
          : '';
    if (project?.runCount) {
      this.summary.textContent += ' · ' + this.copy('Saved Comparisons') + ' (' + project.runCount + ')';
    }
    return filtered;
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
    host.renderScopeBar();
    host.configManager.saveChatCheckpoint();
    await host.flushSessionSave();
    await host.renderSessionsList();
  }

  async loadProjectGenomesInBackground() {
    const host = this.host;
    const project = this.projects.get(this.projectId);
    if (!project || project.missing || this._loadingProjectHeadless || !host.ipc?.invoke) return;
    this._loadingProjectHeadless = true;
    if (this.loadHeadless) this.loadHeadless.disabled = true;
    try {
      const result = await host.ipc.invoke('workspace-chat:load-project-headless-genomes', project.id);
      if (!result?.success) {
        host.showToast(result?.error || this.copy('Could not load project genomes.'), 'warning');
        return;
      }
      await host.refreshWorkspaceState();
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
      await host.renderSessionsList();
    } finally {
      this._loadingProjectHeadless = false;
      if (this.loadHeadless) this.loadHeadless.disabled = false;
    }
  }

  startChat() {
    const host = this.host;
    if (!host.canChangeSession()) return;
    const project = this.projects.get(this.projectId);
    if (this.projectId && (!project || project.missing)) return;
    host.chatManager.startNewChat();
    if (project) {
      host.conversation = new window.WorkspaceConversation(undefined, 0, [{ id: project.id, name: project.name }]);
      host.chatManager.setWorkspaceScope({ mode: 'selected', windowIds: this.openTabs(project) });
      host.renderScopeBar();
    }
    host.closeSessionsDrawer();
  }
}

window.WorkspaceProjectPicker = WorkspaceProjectPicker;

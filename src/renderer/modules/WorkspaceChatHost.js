/* global WorkspaceProjectPicker, WorkspaceConversation, ConfigManager, I18nManager, ChatManager, ChatModelSelector */
/**
 * WorkspaceChatHost - Bootstraps the Workspace-level docked ChatBox sidebar.
 *
 * Runs inside the dedicated Workspace ChatBox WebContentsView (workspace-chat.html),
 * hosting one persistent ChatManager per Workspace while every genome stays
 * isolated in its own WebContentsView. Provides:
 *   - Explicit Genome Scope UI (Active Tab / All Open / Select)
 *   - Main-process persisted Workspace Chat Sessions drawer
 *   - Settings modal forwarding to the active genome window + live config sync
 *   - Theme & i18n synchronization
 */
class WorkspaceChatHost {
  constructor() {
    this.ipc = (typeof window !== 'undefined' && window.ipcRenderer) || window.electronAPI?.ipcRenderer || null;
    this.configManager = null;
    this.chatManager = null;
    this.chatModelSelector = null;
    this.workspaceApp = null;
    this.conversation = null;
    this._sessionRevision = 0;
    this._saveSessionTimer = null;
    this._scopeDrawerExpanded = false;
    this.isDetached = false;
    this._state = {
      workspaceId: null,
      activeWindowId: null,
      windows: [],
    };
  }

  createWorkspaceAppShim() {
    const host = this;
    return {
      __isWorkspaceChat: true,
      windowId: null,
      _cachedGenomeState: null,
      get currentChromosome() {
        return this._cachedGenomeState?.currentChromosome || null;
      },
      get currentPosition() {
        return this._cachedGenomeState?.currentPosition || null;
      },
      get currentSequence() {
        return {};
      },
      get currentAnnotations() {
        return {};
      },
      get loadedFiles() {
        return this._cachedGenomeState?.loadedFiles || [];
      },
      get sequenceLength() {
        return this._cachedGenomeState?.sequenceLength || 0;
      },
      get selectedGene() {
        return this._cachedGenomeState?.selectedGene || null;
      },
      get sequenceSelection() {
        return this._cachedGenomeState?.sequenceSelection || null;
      },
      get currentSequenceSelection() {
        const selection = this._cachedGenomeState?.sequenceSelection;
        return selection?.active ? selection : null;
      },
      get displayMode() {
        return this._cachedGenomeState?.displayMode || null;
      },
      get currentGenomeName() {
        return this._cachedGenomeState?.genomeName || null;
      },
      configManager: null,
      showNotification(message, type = 'info') {
        host.showToast(message, type);
      },
    };
  }

  showToast(message, type = 'info') {
    const container = document.getElementById('workspaceChatToastHost');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `workspace-chat-toast toast-${type}`;
    toast.textContent = String(message || '');
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3500);
  }

  async initialize() {
    if (typeof ConfigManager === 'undefined' || typeof ChatManager === 'undefined') {
      throw new Error('WorkspaceChatHost requires ConfigManager and ChatManager to be loaded.');
    }

    this.configManager = new ConfigManager();
    if (typeof this.configManager.waitForInit === 'function') {
      await this.configManager.waitForInit();
    }

    // Resolve the conversation before ChatManager renders or replays its history.
    await WorkspaceConversation.startFresh(this.configManager, this.ipc).catch(error => this.reportSaveError(error));
    window.configManager = this.configManager;

    if (typeof I18nManager !== 'undefined' && !window.i18nManager) {
      try {
        window.i18nManager = new I18nManager();
        await window.i18nManager.init?.();
      } catch (err) {
        console.warn('[WorkspaceChatHost] I18nManager init warning:', err.message);
      }
    }

    this.workspaceApp = this.createWorkspaceAppShim();
    this.workspaceApp.configManager = this.configManager;
    window.genomeBrowser = this.workspaceApp;

    this.chatManager = new ChatManager(this.workspaceApp, this.configManager);
    this.workspaceApp.chatManager = this.chatManager;
    window.chatManager = this.chatManager;

    if (typeof ChatModelSelector !== 'undefined') {
      try {
        this.chatModelSelector = new ChatModelSelector(this.chatManager, {
          openProviderSettings: () => this.openSettings({ channel: 'open-settings', pane: 'ai.providers' }),
        });
        window.chatModelSelector = this.chatModelSelector;
      } catch (err) {
        console.warn('[WorkspaceChatHost] ChatModelSelector init warning:', err?.message || err);
      }
    }

    this.mountScopeBar();
    this.mountBenchmarkDisplay();
    this.projectPicker = new WorkspaceProjectPicker(this);
    document.getElementById('askWorkspaceAgent').textContent = this.projectPicker.copy('Ask agent');
    this.wireWorkspaceControls();
    this.wireEditCommandScoping();
    this.wireSessionPersistence();
    this.wireIpcListeners();
    await this.refreshWorkspaceState();
    await this.projectPicker.refreshProjects({ applyDefaultProject: true });
    await this.ipc.invoke('workspace-chat:agent-ready');
    if (this.configManager.config.chat.pendingCheckpointId) {
      this.saveCurrentSession().catch(error => this.reportSaveError(error));
    }

    if (this.chatManager.chatSettingsReady) {
      this.chatManager.chatSettingsReady
        .then(() => {
          this._permissionSettingsReady = Boolean(
            this.chatManager.chatBoxSettingsManager &&
            window.chatBoxSettingsManager === this.chatManager.chatBoxSettingsManager
          );
          this.renderScopePermission();
        })
        .catch(err => {
          console.warn('[WorkspaceChatHost] ChatBox settings init warning:', err?.message || err);
        });
    }
  }

  // Frames contain a full sanitized transcript. Keep matching nodes mounted so
  // streaming text doesn't restart animations or discard focus on every update.
  syncBenchmarkContent(output, incoming) {
    const nodes = Array.from(incoming.childNodes);
    for (const [index, next] of nodes.entries()) {
      const current = output.childNodes[index];
      if (!current) {
        output.appendChild(next);
        continue;
      }
      if (current.nodeName !== next.nodeName || current.className !== next.className) {
        current.replaceWith(next);
      } else if (current.nodeType === Node.TEXT_NODE) {
        if (current.data !== next.data) current.data = next.data;
      } else if (current.nodeType === Node.ELEMENT_NODE && !current.isEqualNode(next)) {
        for (const name of current.getAttributeNames()) {
          // Local listener state is absent from sanitized frames.
          if (name !== 'data-activity-toggle-bound' && !next.hasAttribute(name)) current.removeAttribute(name);
        }
        for (const { name, value } of next.attributes) {
          if (current.getAttribute(name) !== value) current.setAttribute(name, value);
        }
        this.syncBenchmarkContent(current, next);
      }
    }
    while (output.childNodes.length > nodes.length) output.lastChild.remove();
  }

  mountBenchmarkDisplay() {
    const chatPanel = document.getElementById('llmChatPanel');
    const messages = document.getElementById('chatMessages');
    if (!chatPanel || !messages || !this.ipc?.on) return;

    const switcher = document.createElement('div');
    switcher.id = 'workspaceViewSwitcher';
    switcher.className = 'workspace-view-switcher';
    switcher.hidden = true;
    switcher.innerHTML = `
      <div class="workspace-view-tabs" role="tablist" aria-label="Workspace AI views">
        <button type="button" class="workspace-view-tab active" data-workspace-view-tab="chat" role="tab" aria-selected="true">
          <i class="fas fa-comments" aria-hidden="true"></i>
          <span>Chat</span>
        </button>
        <button type="button" class="workspace-view-tab" data-workspace-view-tab="benchmark" role="tab" aria-selected="false">
          <i class="fas fa-gauge-high" aria-hidden="true"></i>
          <span>Benchmark</span>
          <span class="workspace-benchmark-tab-indicator" hidden aria-hidden="true"></span>
        </button>
      </div>
      <button type="button" class="workspace-benchmark-dismiss-btn" title="Dismiss benchmark output" aria-label="Dismiss benchmark output" hidden>
        <i class="fas fa-times" aria-hidden="true"></i>
      </button>
    `;

    const notice = document.createElement('div');
    notice.className = 'workspace-benchmark-chat-notice';
    notice.hidden = true;
    notice.innerHTML = `
      <span class="workspace-benchmark-chat-notice-text"></span>
      <button type="button" class="workspace-benchmark-notice-link">View</button>
    `;

    const panel = document.createElement('section');
    panel.className = 'workspace-benchmark-display';
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-label', 'Benchmark output');
    panel.hidden = true;

    const bar = document.createElement('div');
    bar.className = 'workspace-benchmark-bar';
    bar.innerHTML = `
      <div class="workspace-benchmark-meta">
        <i class="fas fa-shield-alt" aria-hidden="true"></i>
        <span class="workspace-benchmark-meta-text">Isolated context</span>
        <span class="workspace-benchmark-state-pill"></span>
      </div>
      <div class="workspace-benchmark-actions">
        <button type="button" class="workspace-benchmark-action-btn" data-action="analyze-in-chat" hidden>
          <i class="fas fa-comment-dots" aria-hidden="true"></i>
          <span>Analyze in Chat</span>
        </button>
      </div>
    `;

    const output = document.createElement('div');
    output.className = 'chat-messages';
    output.setAttribute('data-selectable-text', '');
    panel.append(bar, output);

    const scopeBar = document.getElementById('workspaceScopeBar');
    if (scopeBar) {
      scopeBar.insertAdjacentElement('beforebegin', switcher);
    } else {
      messages.before(switcher);
    }
    messages.before(notice, panel);

    const chatTab = switcher.querySelector('[data-workspace-view-tab="chat"]');
    const benchmarkTab = switcher.querySelector('[data-workspace-view-tab="benchmark"]');
    const tabIndicator = switcher.querySelector('.workspace-benchmark-tab-indicator');
    const dismissBtn = switcher.querySelector('.workspace-benchmark-dismiss-btn');
    const metaText = bar.querySelector('.workspace-benchmark-meta-text');
    const statePill = bar.querySelector('.workspace-benchmark-state-pill');
    const analyzeBtn = bar.querySelector('[data-action="analyze-in-chat"]');
    const noticeText = notice.querySelector('.workspace-benchmark-chat-notice-text');
    const noticeLink = notice.querySelector('.workspace-benchmark-notice-link');

    let currentView = 'chat';
    let benchmarkActive = false;
    let benchmarkTargetLabel = '';

    const updateNoticeVisibility = () => {
      const showNotice = !switcher.hidden && benchmarkActive && currentView === 'chat';
      notice.hidden = !showNotice;
      if (showNotice) {
        const targetSuffix = benchmarkTargetLabel ? ` on ${benchmarkTargetLabel}` : '';
        noticeText.textContent = `Benchmark running in isolated context${targetSuffix} (mutating tools on that tab are paused).`;
      }
    };

    const setActiveView = view => {
      currentView = view === 'benchmark' && !switcher.hidden ? 'benchmark' : 'chat';
      chatPanel.dataset.workspaceView = currentView;
      panel.hidden = currentView !== 'benchmark';
      chatTab.classList.toggle('active', currentView === 'chat');
      chatTab.setAttribute('aria-selected', String(currentView === 'chat'));
      benchmarkTab.classList.toggle('active', currentView === 'benchmark');
      benchmarkTab.setAttribute('aria-selected', String(currentView === 'benchmark'));
      updateNoticeVisibility();
    };

    chatPanel.dataset.workspaceView = 'chat';

    chatTab.addEventListener('click', () => setActiveView('chat'));
    benchmarkTab.addEventListener('click', () => setActiveView('benchmark'));
    noticeLink.addEventListener('click', () => setActiveView('benchmark'));

    dismissBtn.addEventListener('click', () => {
      if (benchmarkActive) return;
      switcher.hidden = true;
      setActiveView('chat');
    });

    analyzeBtn.addEventListener('click', () => {
      setActiveView('chat');
      const input = document.getElementById('chatInput');
      if (input) {
        if (!input.value.trim()) {
          input.value =
            'Please analyze the latest benchmark results and summarize any failures or tool-calling issues.';
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        input.focus();
      }
    });

    const render = frame => {
      if (!frame || typeof frame.html !== 'string') return;
      const newRun = panel.dataset.run !== String(frame.run);
      panel.dataset.run = frame.run;
      benchmarkActive = Boolean(frame.active);
      this._benchmarkRunning = benchmarkActive;
      benchmarkTargetLabel = frame.genomeName || frame.windowId || '';

      switcher.hidden = false;
      dismissBtn.hidden = benchmarkActive;
      analyzeBtn.hidden = benchmarkActive;

      tabIndicator.hidden = false;
      tabIndicator.className = `workspace-benchmark-tab-indicator ${benchmarkActive ? 'is-running' : 'is-complete'}`;
      tabIndicator.innerHTML = benchmarkActive
        ? '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i>'
        : '<i class="fas fa-check-circle" aria-hidden="true"></i>';

      metaText.textContent = benchmarkTargetLabel ? `Isolated context · ${benchmarkTargetLabel}` : 'Isolated context';
      statePill.textContent = benchmarkActive ? 'Running' : 'Completed';
      statePill.className = `workspace-benchmark-state-pill ${benchmarkActive ? 'is-running' : 'is-complete'}`;

      if (newRun && benchmarkActive) {
        setActiveView('benchmark');
      } else {
        updateNoticeVisibility();
      }

      const scrollTop = output.scrollTop;
      const template = document.createElement('template');
      template.innerHTML = window.SanitizeService.sanitizeChatActivity(frame.html);
      // Retain the open state of reasoning and round details while they update.
      const oldDetails = output.querySelectorAll('details');
      template.content.querySelectorAll('details').forEach((details, index) => {
        const previous = oldDetails[index];
        if (!newRun && previous && previous.firstElementChild?.textContent === details.firstElementChild?.textContent) {
          details.open = previous.open;
        }
      });
      if (newRun) output.replaceChildren(template.content);
      else this.syncBenchmarkContent(output, template.content);
      output
        .querySelectorAll('.thinking-process')
        .forEach(activity => this.chatManager.bindActivityHeaderToggle(activity));
      output.scrollTop = this.chatManager.autoScrollToBottom ? output.scrollHeight : scrollTop;
    };

    let receivedLiveFrame = false;
    this.ipc.on('workspace-chat:benchmark-display', (_event, frame) => {
      receivedLiveFrame = true;
      render(frame);
    });
    this.ipc
      .invoke('workspace-chat:get-benchmark-display')
      .then(frame => {
        if (!receivedLiveFrame) render(frame);
      })
      .catch(error => console.warn('[WorkspaceChatHost] Could not load benchmark display:', error.message));
  }

  mountScopeBar() {
    const chatPanel = document.getElementById('llmChatPanel');
    const chatHeader = document.getElementById('chatHeader');
    if (!chatPanel || !chatHeader) return;

    // Add concise Workspace title label in header
    const chatTitle = chatHeader.querySelector('.chat-title');
    if (chatTitle && !chatTitle.querySelector('.workspace-chat-title-badge')) {
      const badge = document.createElement('span');
      badge.className = 'workspace-chat-title-badge';
      badge.textContent = 'Workspace AI';
      chatTitle.insertBefore(badge, chatTitle.children[1] || null);
    }

    if (document.getElementById('workspaceScopeBar')) return;

    const scopeBar = document.createElement('div');
    scopeBar.id = 'workspaceScopeBar';
    scopeBar.className = 'workspace-scope-bar';
    scopeBar.dataset.scopeExpanded = 'false';
    scopeBar.innerHTML = `
      <div class="workspace-project-bar" id="workspaceProjectBar">
        <div class="workspace-project-row">
          <span class="workspace-project-label" title="Project">
            <i class="fas fa-folder-open" aria-hidden="true"></i>
            <span class="sr-only" data-i18n-copy>Project</span>
          </span>
          <select id="workspaceActiveProjectSelect" class="workspace-project-select" aria-label="Chat project"></select>
          <div class="workspace-context-menu-wrap" id="workspaceContextMenuWrap">
            <button
              type="button"
              id="workspaceContextActionsBtn"
              class="workspace-scope-refresh-btn workspace-context-menu-trigger"
              title="Add context"
              aria-label="Add context"
              aria-haspopup="menu"
              aria-expanded="false"
              aria-controls="workspaceContextActionsMenu"
            >
              <i class="fas fa-plus" aria-hidden="true"></i>
              <span class="workspace-context-actions-dot" id="workspaceContextActionsDot" hidden aria-hidden="true"></span>
            </button>
            <div id="workspaceContextActionsMenu" class="workspace-context-actions-menu" role="menu" hidden>
              <button type="button" id="workspaceLoadProjectGenomesBtn" class="workspace-context-menu-item workspace-project-load-btn" role="menuitem" hidden></button>
              <button type="button" id="loadHeadlessGenomeBtn" class="workspace-context-menu-item" role="menuitem"></button>
              <button type="button" id="saveGenomeSummary" class="workspace-context-menu-item" role="menuitem" hidden></button>
            </div>
          </div>
          <button type="button" id="workspaceExtractKnowledgeBtn" class="workspace-scope-refresh-btn" title="Extract current genome/webpage/PDF to Knowledge Base">
            <i class="fas fa-magic" aria-hidden="true"></i>
          </button>
          <button type="button" id="workspaceKnowledgeBtn" class="workspace-scope-refresh-btn" title="Knowledge Base">
            <i class="fas fa-book-open" aria-hidden="true"></i>
          </button>
          <button type="button" id="workspaceProjectHistoryBtn" class="workspace-scope-refresh-btn" title="Workspace Sessions">
            <i class="fas fa-history" aria-hidden="true"></i>
          </button>
        </div>
        <div class="workspace-project-meta-row">
          <div id="workspaceChatProjects" class="workspace-project-chips" hidden></div>
        </div>
      </div>
      <div class="workspace-scope-summary-row" id="workspaceScopeSummaryRow">
        <button
          type="button"
          id="workspaceScopeToggleBtn"
          class="workspace-scope-summary-btn"
          aria-expanded="false"
          aria-controls="workspaceScopeDrawer"
        >
          <span class="workspace-scope-summary-dot" id="workspaceScopeSummaryDot" aria-hidden="true"></span>
          <span class="workspace-scope-summary-mode" id="workspaceScopeSummaryMode"></span>
          <span class="workspace-scope-summary-sep" aria-hidden="true">·</span>
          <span class="workspace-scope-summary-target" id="workspaceScopeSummaryTarget"></span>
          <span class="workspace-scope-summary-count" id="workspaceScopeOverride" hidden></span>
          <span class="workspace-scope-summary-count" id="workspaceScopeSummaryCount" hidden></span>
          <span class="workspace-scope-summary-alert-dot" id="workspaceScopeAlertDot" hidden aria-hidden="true"></span>
          <i class="fas fa-chevron-down workspace-scope-summary-chevron" aria-hidden="true"></i>
        </button>
        <button type="button" id="workspaceScopeRefreshBtn" class="workspace-scope-refresh-btn" title="Refresh open tabs">
          <i class="fas fa-sync-alt" aria-hidden="true"></i>
        </button>
      </div>
      <div class="workspace-permission-alert" id="workspacePermissionAlert" role="status" hidden></div>
      <div class="workspace-scope-drawer" id="workspaceScopeDrawer">
        <div class="workspace-scope-header">
          <span class="workspace-scope-label">
            <i class="fas fa-dna" aria-hidden="true"></i>
            <span id="workspaceScopeLabelText">Scope</span>
            <span class="workspace-scope-help-wrap">
              <button
                type="button"
                class="workspace-scope-help-trigger"
                id="workspaceScopeHelpBtn"
                aria-describedby="workspaceScopeSelectionHelp"
              >
                <i class="fas fa-circle-info" aria-hidden="true"></i>
              </button>
              <span class="workspace-scope-selection-help" id="workspaceScopeSelectionHelp" role="tooltip"></span>
            </span>
          </span>
          <div class="workspace-scope-modes" role="tablist" aria-label="Workspace chat scope">
            <button type="button" class="workspace-scope-mode-btn active" data-scope-mode="active" title="Follow active tab">Active Tab</button>
            <button type="button" class="workspace-scope-mode-btn" data-scope-mode="all" title="Include all open tabs">All Open</button>
            <button type="button" class="workspace-scope-mode-btn" data-scope-mode="selected" title="Choose tabs to include">Select</button>
          </div>
        </div>
        <div class="workspace-scope-pills" id="workspaceScopePills"></div>
        <div class="workspace-context-card" id="workspaceContextCard">
          <div class="workspace-context-row">
            <span class="workspace-context-label" id="workspaceCurrentTabLabel"></span>
            <span class="workspace-context-value" id="workspaceCurrentTab"></span>
          </div>
          <div class="workspace-context-row" id="workspaceAssociatedTabRow" hidden>
            <span class="workspace-context-label" id="workspaceAssociatedTabLabel"></span>
            <span class="workspace-context-value" id="workspaceAssociatedTab"></span>
          </div>
          <div class="workspace-context-row">
            <span class="workspace-context-label" id="workspacePermissionLabel"></span>
            <span class="workspace-context-value" id="workspacePermissionStatus"></span>
          </div>
          <div class="workspace-context-row" id="workspacePermissionObservationRow" hidden>
            <span class="workspace-context-label" id="workspacePermissionObservationLabel"></span>
            <span class="workspace-context-value" id="workspacePermissionObservationStatus" role="status"></span>
          </div>
        </div>
      </div>
      <div id="workspaceAgents" hidden>
        <select id="workspacePeer" aria-label="Workspace agent"></select>
        <button type="button" id="askWorkspaceAgent" title="Send the text in the composer to this agent">Ask agent</button>
      </div>
      <div class="workspace-scope-hint" id="workspaceScopeHint" role="status" aria-live="polite"></div>
    `;

    chatHeader.insertAdjacentElement('afterend', scopeBar);
    this._scopeDrawerExpanded = false;
    document.getElementById('workspaceScopeToggleBtn')?.addEventListener('click', () => {
      this.closeContextActionsMenu();
      this.setScopeDrawerExpanded(!this._scopeDrawerExpanded);
    });
    const contextMenuWrap = document.getElementById('workspaceContextMenuWrap');
    const contextMenuBtn = document.getElementById('workspaceContextActionsBtn');
    contextMenuBtn?.addEventListener('click', event => {
      event.stopPropagation();
      this.toggleContextActionsMenu();
    });
    document.addEventListener('click', event => {
      const menu = document.getElementById('workspaceContextActionsMenu');
      if (!menu || menu.hidden) return;
      if (!contextMenuWrap?.contains(event.target)) this.closeContextActionsMenu();
    });
    document.addEventListener('keydown', event => {
      const menu = document.getElementById('workspaceContextActionsMenu');
      if (event.key === 'Escape' && menu && !menu.hidden) {
        this.closeContextActionsMenu();
        contextMenuBtn?.focus();
      }
    });
    const collapseOnSend = () => {
      this.closeContextActionsMenu();
      if (this._scopeDrawerExpanded) this.setScopeDrawerExpanded(false);
    };
    document.getElementById('sendChatBtn')?.addEventListener('click', collapseOnSend);
    document.getElementById('chatInput')?.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) collapseOnSend();
    });
    document.getElementById('askWorkspaceAgent').addEventListener('click', () => this.askAgent());
    const refreshPermissionDisplay = () => {
      if (scopeBar.isConnected) this.renderScopePermission();
    };
    window.addEventListener('chatbox-settingsChanged', refreshPermissionDisplay);
    window.addEventListener('chatbox-permission-observation-changed', refreshPermissionDisplay);

    scopeBar.querySelectorAll('.workspace-scope-mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.scopeMode;
        const currentScope = this.chatManager.getWorkspaceScope();
        if (mode === currentScope.mode) return;
        // Selecting a mode never picks records on the user's behalf. All Open is
        // explicit; Select starts empty and requires individual choices.
        if (this.chatManager.activeTurnTarget || this.chatManager.conversationState?.isProcessing) {
          this.showToast(this.scopeText('Scope unchanged: a request is in progress.'), 'info');
          return;
        }
        this.chatManager.setWorkspaceScope({ mode, windowIds: [] });
        this.renderScopeBar();
        this.configManager.saveChatCheckpoint();
      });
    });

    document.getElementById('loadHeadlessGenomeBtn')?.addEventListener('click', () => {
      this.closeContextActionsMenu();
      this.loadHeadlessGenomes();
    });
    document.getElementById('saveGenomeSummary').addEventListener('click', () => {
      this.closeContextActionsMenu();
      this.captureGenomeSummary();
    });
    document.getElementById('workspaceLoadProjectGenomesBtn')?.addEventListener('click', () => {
      this.closeContextActionsMenu();
    });
    document.getElementById('workspaceScopeRefreshBtn')?.addEventListener('click', () => {
      this.refreshWorkspaceState();
    });
    if (window.WorkspaceSearch) this.chatManager.workspaceSearch = new window.WorkspaceSearch(this);
    document.getElementById('workspaceKnowledgeBtn')?.addEventListener('click', () => this.openKnowledgeView());
    document
      .getElementById('workspaceExtractKnowledgeBtn')
      ?.addEventListener('click', () => this.triggerExtractContextToKnowledgeBase());
    document.getElementById('closeKnowledgeDrawerBtn')?.addEventListener('click', () => this.closeKnowledgeDrawer());
    document.getElementById('openFullKnowledgeManagerFromDrawerBtn')?.addEventListener('click', () => {
      const pid = this.chatManager?.getBoundProjectId?.() || null;
      window.electronAPI?.openKnowledgeBaseManager?.(pid ? { projectId: pid } : {});
    });
    document.getElementById('extractActiveContextFromDrawerBtn')?.addEventListener('click', () => {
      this.closeKnowledgeDrawer();
      this.triggerExtractContextToKnowledgeBase();
    });
    const kbSearchInput = document.getElementById('workspaceKnowledgeSearchInput');
    if (kbSearchInput) {
      let timer = null;
      kbSearchInput.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => this.renderKnowledgeDrawerList(kbSearchInput.value.trim()), 150);
      });
    }
    window.electronAPI?.onKnowledgeChanged?.(() => {
      if (document.getElementById('workspaceKnowledgeDrawer')?.classList.contains('open')) {
        this.renderKnowledgeDrawerList(document.getElementById('workspaceKnowledgeSearchInput')?.value?.trim() || '');
      }
    });
  }

  openKnowledgeView() {
    const settings = this.configManager?.get?.('chatboxSettings') || {};
    const defaultView = settings.knowledgeManagerDefaultView || 'window';
    const projectId = this.chatManager?.getBoundProjectId?.() || null;
    if (defaultView === 'drawer') {
      this.openKnowledgeDrawer();
    } else {
      window.electronAPI?.openKnowledgeBaseManager?.(projectId ? { projectId } : {});
    }
  }

  async openKnowledgeDrawer() {
    const drawer = document.getElementById('workspaceKnowledgeDrawer');
    if (!drawer) return;
    drawer.classList.add('open');
    await this.renderKnowledgeDrawerList(document.getElementById('workspaceKnowledgeSearchInput')?.value?.trim() || '');
  }

  closeKnowledgeDrawer() {
    document.getElementById('workspaceKnowledgeDrawer')?.classList.remove('open');
  }

  async renderKnowledgeDrawerList(query = '') {
    const listEl = document.getElementById('workspaceKnowledgeList');
    if (!listEl) return;
    const api = window.electronAPI;
    if (!api?.listLongTermMemories) {
      listEl.textContent = 'Knowledge Base is unavailable.';
      return;
    }
    const projectId = this.chatManager?.getBoundProjectId?.() || null;
    const res = query
      ? await api.searchLongTermMemories({
          domain: 'knowledge',
          query,
          projectId,
          scopeMode: projectId ? 'global_and_project' : 'all',
          limit: 40,
        })
      : await api.listLongTermMemories({
          domain: 'knowledge',
          projectId: projectId || undefined,
          limit: 40,
        });
    const items = Array.isArray(res?.memories) ? res.memories.filter(item => item.domain === 'knowledge') : [];
    listEl.textContent = '';
    if (!items.length) {
      const empty = document.createElement('p');
      empty.style.cssText = 'padding:12px;opacity:0.7;font-size:12px;';
      empty.textContent = query ? 'No matching knowledge entries.' : 'No knowledge entries stored yet.';
      listEl.appendChild(empty);
      return;
    }
    for (const item of items) {
      const card = document.createElement('div');
      card.className = 'workspace-session-item';
      card.style.cssText = 'padding:8px 10px;border-bottom:1px solid var(--border-color,#333);cursor:pointer;';
      const title = document.createElement('div');
      title.style.cssText = 'font-weight:600;font-size:12px;margin-bottom:3px;';
      title.textContent = `[${item.entryType || item.category}] ${item.title || item.content.slice(0, 50)}`;
      const summary = document.createElement('div');
      summary.style.cssText = 'font-size:11px;opacity:0.8;';
      summary.textContent = (item.summary || item.content).slice(0, 130);
      card.append(title, summary);
      card.addEventListener('click', () => {
        api.openKnowledgeBaseManager?.({ projectId: item.projectId || projectId || undefined, itemId: item.id });
      });
      listEl.appendChild(card);
    }
  }

  triggerExtractContextToKnowledgeBase() {
    const scope = this.chatManager?.getWorkspaceScope?.() || {};
    const activeId = this.scopeActiveId(scope);
    const activeWin = (scope.windows || []).find(w => w.windowId === activeId) || null;
    if (
      this._inventoryUnavailable ||
      (activeWin && !this.scopeIncludes(scope, activeId)) ||
      (!activeWin && scope.windows?.length)
    ) {
      this.showToast(this.scopeText('Current context is unavailable or outside scope.'), 'warning');
      return;
    }
    const boundProject = this.conversation?.projects?.[0]?.name || '';
    const projectPhrase = boundProject ? `project "${boundProject}"` : 'the active project';
    let prompt;
    if (activeWin?.documentKind) {
      prompt = `Please extract the key biological findings from the currently open document/webpage "${activeWin.title || 'active tab'}" (call read_document if truncated), check existing entries via kb_search, and save or merge them into ${projectPhrase} Knowledge Base using kb_upsert with structured provenance, entities, and page/URL citations.`;
    } else if (activeWin) {
      prompt = `Please inspect the current genome context ("${activeWin.genomeName || activeWin.title}", selected gene/region via get_current_state), check existing entries via kb_search, and extract or update the key genomic findings into ${projectPhrase} Knowledge Base using kb_upsert with structured provenance and entities.`;
    } else {
      prompt = `Please summarize the key findings from our current conversation, check existing entries via kb_search, and save or update them in ${projectPhrase} Knowledge Base using kb_upsert.`;
    }
    const input = document.getElementById('chatInput');
    if (input) {
      input.value = prompt;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    }
  }

  async loadHeadlessGenomes() {
    if (this._loadingHeadless || !this.ipc?.invoke) return;
    this._loadingHeadless = true;
    this.renderScopeBar();
    try {
      const response = await this.ipc.invoke('workspace-chat:load-headless-genomes');
      if (response?.canceled) return;
      if (response?.errors?.length) {
        const msg = response.errors.map(e => `${e.file}: ${e.error}`).join('; ');
        this.showToast(msg, 'warning');
      }
      if (response?.datasets?.length) {
        await this.refreshWorkspaceState();
        // Loading inventory is not a scope change. The user can explicitly
        // choose Select and include the new record if desired.
        this.renderScopeBar();
      } else if (!response?.success && response?.error) {
        this.showToast(response.error, 'warning');
      }
    } catch (error) {
      this.showToast(error.message, 'warning');
    } finally {
      this._loadingHeadless = false;
      this.renderScopeBar();
    }
  }

  async unloadHeadlessGenome(id) {
    if (!this.canChangeSession() || !this.ipc?.invoke) return;
    try {
      const response = await this.ipc.invoke('workspace-chat:unload-headless-genome', id);
      if (!response?.success) return;
      const scope = this.chatManager.getWorkspaceScope();
      if (scope.mode === 'selected' && scope.windowIds?.includes(id)) {
        const remaining = scope.windowIds.filter(wid => wid !== id);
        this.chatManager.setWorkspaceScope({
          mode: 'selected',
          windowIds: remaining,
          bindings: scope.bindings?.filter(b => b.windowId !== id),
        });
        this.configManager.saveChatCheckpoint();
      }
      await this.refreshWorkspaceState();
    } catch (error) {
      this.showToast(error.message, 'warning');
    }
  }

  async captureGenomeSummary() {
    if (this._capturingSummary || !this.canChangeSession()) return;
    const scope = this.chatManager.getWorkspaceScope();
    const active = scope.windows.find(tab => tab.windowId === scope.activeWindowId);
    if (!active?.genomeId || scope.mode !== 'active' || this.configManager.config.chat.genomeSummaries?.length >= 8) {
      return;
    }
    const revision = this._sessionRevision;
    const previousScope = this.chatManager.workspaceScope;
    this._capturingSummary = true;
    this.renderScopeBar();
    try {
      const response = await this.ipc.invoke('workspace-chat:capture-summary', active);
      if (!response?.success) throw new Error(response?.error || 'Could not save genome summary.');
      if (
        this._sessionRevision !== revision ||
        previousScope !== this.chatManager.workspaceScope ||
        active.windowId !== this.chatManager.workspaceActiveWindowId ||
        !this.canChangeSession()
      ) {
        return;
      }
      const chat = this.configManager.config.chat;
      chat.genomeSummaries = [...(chat.genomeSummaries || []), response.summary];
      // The explicit Save and use action selects the new read-only summary only.
      this.chatManager.setWorkspaceScope({ mode: 'selected', windowIds: [response.summary.windowId] });
      this.configManager.saveChatCheckpoint();
      await this.flushSessionSave();
    } catch (error) {
      this.showToast(error.message, 'warning');
    } finally {
      this._capturingSummary = false;
      this.renderScopeBar();
    }
  }

  removeGenomeSummary(id) {
    if (!this.canChangeSession()) return;
    const chat = this.configManager.config.chat;
    chat.genomeSummaries = chat.genomeSummaries.filter(summary => summary.windowId !== id);
    const scope = this.chatManager.getWorkspaceScope();
    if (scope.mode === 'selected') {
      this.chatManager.setWorkspaceScope({
        mode: 'selected',
        windowIds: (scope.windowIds || []).filter(windowId => windowId !== id),
        bindings: (scope.bindings || []).filter(binding => binding.windowId !== id),
      });
    }
    this.configManager.saveChatCheckpoint();
    this.flushSessionSave().catch(error => this.reportSaveError(error));
    this.renderScopeBar();
  }

  scopeText(text, values) {
    return this.projectPicker?.copy?.(text, values) || window.i18nManager?.copy?.(text, values) || text;
  }

  scopeActiveId(scope) {
    const context = scope.activeContext || this._state?.activeContext;
    if (context) return context.kind === 'none' ? null : context.contextId || null;
    // Older snapshots still have an explicit active ID; never infer it from list order.
    return scope.activeWindowId || null;
  }

  scopeIncludes(scope, id) {
    if (!id) return false;
    if (scope.mode === 'all') return true;
    if (scope.mode === 'selected') return (scope.windowIds || []).includes(id);
    return id === this.scopeActiveId(scope);
  }

  scopeContextKind(win) {
    if (win.documentKind || win.contextKind === 'document') return 'document';
    if (win.savedSummary) return 'summary';
    if (win.headlessGenome) return 'background';
    return win.contextKind || 'genome';
  }

  scopeContextStatus(scope, win, state) {
    if (this._inventoryUnavailable) return 'unavailable';
    if (!this.scopeIncludes(scope, win.windowId)) return 'out_of_scope';
    if (scope.unresolvedCount && scope.mode === 'selected') return 'unavailable';
    const activeContext = scope.activeContext || this._state?.activeContext;
    if (
      win.metadataStatus === 'unavailable' ||
      (activeContext?.contextId === win.windowId && activeContext.status === 'unavailable')
    ) {
      return 'unavailable';
    }
    // Inventory metadata never proves that a record's content was queried.
    // A cached context status belongs only to the exact scoped target.
    if (
      this.scopeContextKind(win) !== 'document' &&
      (state?.genomeContextTargetWindowId === win.windowId || state?.windowId === win.windowId) &&
      ['verified', 'verified_empty', 'unavailable', 'not_queried', 'out_of_scope'].includes(state?.genomeContextStatus)
    ) {
      return state.genomeContextStatus;
    }
    return 'not_queried';
  }

  setScopeDrawerExpanded(expanded) {
    this._scopeDrawerExpanded = Boolean(expanded);
    const scopeBar = document.getElementById('workspaceScopeBar');
    if (scopeBar) scopeBar.dataset.scopeExpanded = String(this._scopeDrawerExpanded);
    const toggleBtn = document.getElementById('workspaceScopeToggleBtn');
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(this._scopeDrawerExpanded));
  }

  toggleContextActionsMenu() {
    const menu = document.getElementById('workspaceContextActionsMenu');
    const btn = document.getElementById('workspaceContextActionsBtn');
    if (!menu || !btn) return;
    const willOpen = menu.hidden;
    menu.hidden = !willOpen;
    btn.setAttribute('aria-expanded', String(willOpen));
  }

  closeContextActionsMenu() {
    const menu = document.getElementById('workspaceContextActionsMenu');
    const btn = document.getElementById('workspaceContextActionsBtn');
    if (menu) menu.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  updateContextActionsBadge() {
    const dot = document.getElementById('workspaceContextActionsDot');
    const loadProjectBtn = document.getElementById('workspaceLoadProjectGenomesBtn');
    if (dot) dot.hidden = !loadProjectBtn || loadProjectBtn.hidden;
    const btn = document.getElementById('workspaceContextActionsBtn');
    if (btn) {
      const label = this.scopeText('Add context');
      btn.title = label;
      btn.setAttribute('aria-label', label);
    }
  }

  truncateMiddleLabel(text, maxLength = 34) {
    const str = String(text || '');
    if (str.length <= maxLength) return str;
    const keepStart = Math.ceil((maxLength - 1) * 0.56);
    const keepEnd = Math.max(4, maxLength - 1 - keepStart);
    return `${str.slice(0, keepStart)}…${str.slice(-keepEnd)}`;
  }

  scopeKindIconClass(kind) {
    return (
      {
        document: 'fas fa-file-lines',
        summary: 'fas fa-bookmark',
        background: 'fas fa-database',
        genome: 'fas fa-dna',
      }[kind] || 'fas fa-window-maximize'
    );
  }

  renderScopePermission() {
    const label = document.getElementById('workspacePermissionLabel');
    const value = document.getElementById('workspacePermissionStatus');
    if (!label || !value) return;
    const settings = this.chatManager?.chatBoxSettingsManager;
    const mode = this._permissionSettingsReady ? settings?.getSetting?.('toolPermissionMode', null) : null;
    const permissionLabels = {
      risk: 'Ask by risk',
      design_auto: 'Autonomous Design',
      ask: 'Ask before changes',
      read_only: 'Read only',
      full_access: 'Full Access',
      full: 'No confirmation prompts',
    };
    label.textContent = this.scopeText('Confirmation preference');
    const known = Object.hasOwn(permissionLabels, mode);
    value.textContent = this.scopeText(known ? permissionLabels[mode] : 'Not loaded');
    value.title = this.scopeText(
      mode === 'full_access'
        ? 'Full Access skips ChatBox prompts, intent checks and execution limits across all open tabs. System and service permissions still apply.'
        : mode === 'design_auto'
          ? 'Autonomous Design runs non-destructive experiment design, optimization, simulation, gel, construct tab, and report workflows without confirmation prompts. Destructive edits remain gated.'
          : 'Confirmation preference does not change record scope or tool safeguards.'
    );
    value.dataset.permissionMode = known ? mode : 'unknown';
    const override = document.getElementById('workspaceScopeOverride');
    if (override) {
      override.hidden = mode !== 'full_access';
      override.textContent = this.scopeText('Full Access') + ' · ' + this.scopeText('All Open');
      override.title = value.title;
    }
    const row = document.getElementById('workspacePermissionObservationRow');
    const alertEl = document.getElementById('workspacePermissionAlert');
    const observation = settings?.getPermissionPreferenceObservation?.();
    if (!row) return;
    row.hidden = !this._permissionSettingsReady || !observation;
    if (row.hidden) {
      this._permissionHasAlert = false;
      if (alertEl) {
        alertEl.hidden = true;
        alertEl.textContent = '';
      }
      this.syncScopeAlertDot();
      return;
    }
    document.getElementById('workspacePermissionObservationLabel').textContent =
      this.scopeText('Preference observation');
    const output = document.getElementById('workspacePermissionObservationStatus');
    const labels = {
      loaded: 'Configuration loaded',
      default_displayed: 'Default preference displayed',
      saved: 'Local save confirmed',
      save_failed: 'Save failed; previous preference retained',
    };
    const notificationLabels = {
      pending: 'Notification pending',
      sent_unverified: 'Notification sent; receivers unverified',
      unconfirmed: 'Notification not confirmed',
    };
    const messages = [this.scopeText(Object.hasOwn(labels, observation.state) ? labels[observation.state] : 'Unknown')];
    if (this._permissionReloadUnconfirmed) {
      messages.push(this.scopeText('Configuration reload not confirmed'));
    } else if (Object.hasOwn(notificationLabels, observation.notification)) {
      messages.push(this.scopeText(notificationLabels[observation.notification]));
    }
    const summaryText = messages.join(' · ');
    output.textContent = summaryText;
    const observedDate = new Date(observation.observedAt || NaN);
    output.title = Number.isFinite(observedDate.getTime()) ? observedDate.toLocaleString() : '';

    const isAlert =
      observation.state === 'save_failed' ||
      Boolean(this._permissionReloadUnconfirmed) ||
      observation.notification === 'unconfirmed';
    this._permissionHasAlert = isAlert;
    if (alertEl) {
      alertEl.hidden = !isAlert;
      alertEl.textContent = isAlert ? summaryText : '';
      alertEl.dataset.severity = observation.state === 'save_failed' ? 'error' : 'warning';
    }
    this.syncScopeAlertDot();
  }

  syncScopeAlertDot() {
    const dot = document.getElementById('workspaceScopeAlertDot');
    if (!dot) return;
    dot.hidden = !(this._permissionHasAlert || this._scopeHasAlert);
  }

  renderScopeSummary(scope, windows, scoped, labels, activeWindowId, hintStatus, hint) {
    const toggleBtn = document.getElementById('workspaceScopeToggleBtn');
    const dotEl = document.getElementById('workspaceScopeSummaryDot');
    const modeEl = document.getElementById('workspaceScopeSummaryMode');
    const targetEl = document.getElementById('workspaceScopeSummaryTarget');
    const countEl = document.getElementById('workspaceScopeSummaryCount');
    if (!toggleBtn || !modeEl || !targetEl) return;

    const modeNames = {
      active: this.scopeText('Active Tab'),
      all: this.scopeText('All Open'),
      selected: this.scopeText('Select'),
    };
    modeEl.textContent = modeNames[scope.mode] || modeNames.active;

    let targetFull = '';
    let targetDisplay = '';
    let countText = '';
    let stateKind = 'ready';

    if (this._inventoryUnavailable) {
      stateKind = 'unavailable';
      targetFull = this.scopeText('Context unavailable');
      targetDisplay = targetFull;
    } else if (scope.unresolvedCount && scope.mode === 'selected') {
      stateKind = 'unavailable';
      targetFull = `${this.scopeText('Selection unavailable')} (${scope.unresolvedCount})`;
      targetDisplay = targetFull;
    } else if (scope.mode === 'active') {
      const activeWin = windows.find(win => win.windowId === activeWindowId);
      if (!activeWin) {
        stateKind = 'unavailable';
        targetFull = this.scopeText('No active context');
        targetDisplay = targetFull;
      } else {
        stateKind = 'active';
        targetFull = labels.get(activeWin.windowId) || '';
        targetDisplay = this.truncateMiddleLabel(targetFull, 34);
        if (windows.length > 1) countText = `1/${windows.length}`;
      }
    } else if (scope.mode === 'all') {
      stateKind = scoped.length > 0 ? 'multi' : 'empty';
      targetFull =
        scoped.length === 1
          ? labels.get(scoped[0].win.windowId) || ''
          : `${scoped.length} ${this.scopeText('records in scope')}`;
      targetDisplay = scoped.length === 1 ? this.truncateMiddleLabel(targetFull, 34) : targetFull;
    } else {
      if (scoped.length === 0) {
        stateKind = 'empty';
        targetFull = this.scopeText('No tabs selected');
        targetDisplay = targetFull;
      } else if (scoped.length === 1) {
        stateKind = 'multi';
        targetFull = labels.get(scoped[0].win.windowId) || '';
        targetDisplay = this.truncateMiddleLabel(targetFull, 34);
        if (windows.length > 1) countText = `1/${windows.length}`;
      } else {
        stateKind = 'multi';
        targetFull = `${scoped.length}/${windows.length} ${this.scopeText('records in scope')}`;
        targetDisplay = targetFull;
      }
    }

    targetEl.textContent = targetDisplay;
    if (countEl) {
      countEl.hidden = !countText;
      countEl.textContent = countText;
    }
    if (dotEl) dotEl.dataset.summaryState = stateKind;
    toggleBtn.dataset.summaryState = stateKind;
    const tooltipParts = [modeEl.textContent, targetFull];
    if (hint && hint !== targetFull) tooltipParts.push(hint);
    toggleBtn.title = tooltipParts.filter(Boolean).join(' · ');
    this._scopeHasAlert = hintStatus === 'unavailable' || (scope.mode === 'selected' && scoped.length === 0);
    this.syncScopeAlertDot();
  }

  renderWorkspaceContextCard(scope, windows, labels, current, statusText, kindText) {
    const activeLabel = document.getElementById('workspaceCurrentTabLabel');
    const activeValue = document.getElementById('workspaceCurrentTab');
    const associatedRow = document.getElementById('workspaceAssociatedTabRow');
    const associatedLabel = document.getElementById('workspaceAssociatedTabLabel');
    const associatedValue = document.getElementById('workspaceAssociatedTab');
    if (!activeLabel || !activeValue || !associatedRow || !associatedLabel || !associatedValue) return null;

    activeLabel.textContent = this.scopeText('Visible tab');
    associatedLabel.textContent = this.scopeText('Associated tab');
    associatedValue.textContent = '';
    associatedValue.removeAttribute('title');
    associatedValue.removeAttribute('data-context-status');
    associatedRow.hidden = true;
    this.renderScopePermission();
    const activeId = this.scopeActiveId(scope);
    const active = !this._inventoryUnavailable && windows.find(win => win.windowId === activeId);
    if (!active) {
      activeValue.textContent = this.scopeText('Context unavailable');
      activeValue.dataset.contextStatus = 'unavailable';
      activeValue.removeAttribute('title');
      return null;
    }

    const kind = this.scopeContextKind(active);
    const status = this.scopeContextStatus(scope, active, current);
    activeValue.textContent = `${labels.get(active.windowId)} · ${kindText(kind, active)} · ${statusText(status)}`;
    activeValue.dataset.contextStatus = status;
    activeValue.title = [
      activeValue.textContent,
      this.scopeText('Visible tab and cached context status are not proof of a running request’s data consistency.'),
    ].join(' · ');
    if (kind !== 'document') return null;

    // Association comes only from the verified handle metadata for the visible
    // document. It is not selection, authorization or a new read target.
    const context = scope.activeContext || this._state?.activeContext;
    const ownerId = context?.contextId === active.windowId ? context.ownerWindowId : null;
    const owner =
      context?.ownerStatus === 'available' &&
      windows.find(
        win =>
          win.windowId === ownerId &&
          win.windowId !== active.windowId &&
          this.scopeContextKind(win) === 'genome' &&
          win.inCurrentWorkspace !== false
      );
    // Generic citation documents may have no associated application tab.
    if (!active.metadataOnly && !ownerId) return null;
    associatedRow.hidden = false;
    if (!owner) {
      associatedValue.dataset.contextStatus = context?.ownerStatus === 'out_of_scope' ? 'out_of_scope' : 'unavailable';
      associatedValue.textContent = statusText(associatedValue.dataset.contextStatus);
      return null;
    }
    associatedValue.dataset.contextStatus = this.scopeContextStatus(scope, owner, current);
    associatedValue.textContent = `${labels.get(owner.windowId)} · ${statusText(associatedValue.dataset.contextStatus)}`;
    associatedValue.title = this.scopeText(
      'Association is informational; only the chosen scope determines included records.'
    );
    return owner.windowId;
  }

  renderScopeBar() {
    const scopeBar = document.getElementById('workspaceScopeBar');
    const pillsContainer = document.getElementById('workspaceScopePills');
    const hintEl = document.getElementById('workspaceScopeHint');
    if (!scopeBar || !pillsContainer || !hintEl || !this.chatManager) return;
    this.projectPicker?.renderProjectBar?.();
    const scope = this.chatManager.getWorkspaceScope();
    const windows = Array.isArray(scope.windows) ? scope.windows : [];
    const activeWindowId = this.scopeActiveId(scope);
    const activeProtocol = windows.find(win => win.windowId === activeWindowId && win.documentKind === 'protocol');
    this.chatManager.protocolReferences?.setCurrent(
      activeProtocol && this.scopeContextStatus(scope, activeProtocol, {}) === 'not_queried'
        ? this._state?.activeProtocolId
        : null
    );
    let current = null;
    try {
      // Read metadata-only status from already cached state, without a new query.
      current = this.chatManager.getCurrentState?.({ include_tracks: false, include_data_summary: false });
    } catch (_) {}
    const statusText = status =>
      this.scopeText(
        {
          not_queried: 'Not queried',
          out_of_scope: 'Outside scope',
          unavailable: 'Context unavailable',
          verified_empty: 'Cached context: empty result',
          verified: 'Cached context: verified result',
        }[status] || 'Not queried'
      );
    const kindText = (kind, win) => {
      if (kind === 'document' && win?.metadataOnly) {
        return this.scopeText(
          ['svg', 'image'].includes(win.documentKind)
            ? 'Vision models can inspect the active preview on request'
            : 'Internal workbench (metadata only)'
        );
      }
      return this.scopeText({
        document: 'Read-only document',
        summary: 'Read-only summary',
        background: 'Read-only background',
        genome: 'Genome tab',
      }[kind] || 'Tab');
    };
    const loadHeadless = document.getElementById('loadHeadlessGenomeBtn');
    if (loadHeadless) {
      const count = windows.filter(tab => tab.headlessGenome).length;
      loadHeadless.disabled = Boolean(this._loadingHeadless);
      loadHeadless.textContent = this.scopeText('+ Load background genome') + (count ? ` (${count})` : '');
      loadHeadless.title = this.scopeText(
        'Load a background record into inventory. This does not change the selected scope.'
      );
    }
    const save = document.getElementById('saveGenomeSummary');
    const count = this.configManager.config.chat.genomeSummaries?.length || 0;
    if (save) {
      save.hidden =
        scope.mode !== 'active' ||
        !windows.some(
          tab => tab.windowId === activeWindowId && tab.genomeId && this.scopeContextKind(tab) === 'genome'
        );
      save.disabled = this._capturingSummary || count >= 8 || Boolean(this._inventoryUnavailable);
      save.textContent = this.scopeText('Save and use read-only summary') + ` (${count}/8)`;
      save.title = this.scopeText('Keep statistics and chromosome lengths in this chat after closing the tab.');
    }
    const scopeLabel = document.getElementById('workspaceScopeLabelText');
    if (scopeLabel) scopeLabel.textContent = this.scopeText('Scope');
    const modeLabels = {
      active: ['Active Tab', 'Follow the visible tab only'],
      all: ['All Open', 'Include all open tabs'],
      selected: ['Select', 'Choose individual tabs without changing focus'],
    };
    scopeBar.querySelectorAll('.workspace-scope-mode-btn').forEach(btn => {
      const active = btn.dataset.scopeMode === scope.mode;
      const copy = modeLabels[btn.dataset.scopeMode];
      if (copy) {
        btn.textContent = this.scopeText(copy[0]);
        btn.title = this.scopeText(copy[1]);
      }
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
      btn.disabled = Boolean(this._inventoryUnavailable);
    });
    pillsContainer.replaceChildren();
    hintEl.setAttribute('role', 'status');
    hintEl.setAttribute('aria-live', 'polite');
    const labels = window.workspaceTabLabels(windows);
    const associatedId = this.renderWorkspaceContextCard(scope, windows, labels, current, statusText, kindText);
    const helpText = [
      this.scopeText(
        scope.mode === 'selected'
          ? 'Choose or remove tabs below without changing the visible tab.'
          : 'To choose individual tabs without changing focus, use Select.'
      ),
      this.scopeText('The visible tab and the recorded scope of a running request are separate.'),
    ].join(' ');
    const help = document.getElementById('workspaceScopeSelectionHelp');
    if (help) help.textContent = helpText;
    const helpBtn = document.getElementById('workspaceScopeHelpBtn');
    if (helpBtn) helpBtn.setAttribute('aria-label', helpText);
    const scoped = [];
    for (const win of windows) {
      const isActive = win.windowId === activeWindowId;
      const isInScope = this.scopeIncludes(scope, win.windowId);
      const kind = this.scopeContextKind(win);
      const status = this.scopeContextStatus(scope, win, current);
      if (isInScope) scoped.push({ win, kind, status });
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `workspace-genome-pill${isInScope ? ' in-scope' : ''}${isActive ? ' is-active' : ''}`;
      pill.dataset.windowId = win.windowId;
      pill.dataset.contextKind = kind;
      pill.dataset.contextStatus = status;
      pill.dataset.inScope = String(isInScope);
      pill.disabled = Boolean(this._inventoryUnavailable);
      const displayName = labels.get(win.windowId);
      const canFocusTab = kind === 'genome' || (kind === 'document' && !win.metadataOnly);
      const action =
        scope.mode === 'selected'
          ? this.scopeText(isInScope ? 'Remove from scope' : 'Add to scope')
          : canFocusTab
            ? this.scopeText('Focus tab')
            : this.scopeText('Choose Select to change scope');
      const contextLabel = [kindText(kind, win), statusText(status)];
      if (win.windowId === associatedId) contextLabel.push(this.scopeText('Associated tab'));
      const details = contextLabel.join(' · ');
      pill.title = `${action}: ${displayName} · ${details}`;
      pill.setAttribute('aria-label', pill.title);
      if (scope.mode === 'selected') pill.setAttribute('aria-pressed', String(isInScope));
      const icon = document.createElement(scope.mode === 'selected' ? 'i' : 'span');
      icon.className =
        scope.mode === 'selected' ? (isInScope ? 'fas fa-check-square' : 'far fa-square') : 'workspace-genome-pill-dot';
      icon.setAttribute('aria-hidden', 'true');
      const kindIcon = document.createElement('i');
      kindIcon.className = `workspace-genome-pill-kind-icon ${this.scopeKindIconClass(kind)}`;
      kindIcon.setAttribute('aria-hidden', 'true');
      const nameSpan = document.createElement('span');
      nameSpan.className = 'workspace-genome-pill-name';
      nameSpan.textContent = displayName;
      const badge = document.createElement('span');
      badge.className = 'workspace-context-state';
      badge.textContent = details;
      pill.append(icon, kindIcon, nameSpan, badge);
      if (win.savedSummary) pill.classList.add('saved-summary');
      if (win.headlessGenome) pill.classList.add('headless-genome');
      pill.addEventListener('click', async () => {
        if (
          this._inventoryUnavailable ||
          this.chatManager.activeTurnTarget ||
          this.chatManager.conversationState?.isProcessing
        ) {
          return;
        }
        const latest = this.chatManager.getWorkspaceScope();
        if (!latest.windows?.some(tab => tab.windowId === win.windowId)) return;
        if (latest.mode === 'selected') {
          const live = new Set(latest.windows.map(tab => tab.windowId));
          const next = new Set((latest.windowIds || []).filter(id => live.has(id)));
          if (next.has(win.windowId)) next.delete(win.windowId);
          else next.add(win.windowId);
          this.chatManager.setWorkspaceScope({ mode: 'selected', windowIds: [...next] });
          this.renderScopeBar();
          this.configManager.saveChatCheckpoint();
        } else if (!canFocusTab) {
          // A non-live or metadata-only item is not an implicit scope switch.
          this.showToast(this.scopeText('Choose Select to change scope'), 'info');
        } else if (kind === 'document' && win.windowId === this.scopeActiveId(latest)) {
          // Already the active visible document tab.
          return;
        } else {
          try {
            await this.ipc?.invoke?.('focus-genome-window', win.windowId);
            await this.refreshWorkspaceState();
          } catch (err) {
            this.showToast(this.scopeText('Context unavailable'), 'warning');
          }
        }
      });
      if (win.savedSummary || win.headlessGenome) {
        const group = document.createElement('span');
        group.className = win.savedSummary ? 'workspace-summary-group' : 'workspace-headless-group';
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = '×';
        remove.title =
          this.scopeText(win.savedSummary ? 'Remove saved summary' : 'Unload background genome') + ' · ' + displayName;
        remove.setAttribute('aria-label', remove.title);
        remove.disabled = Boolean(this._inventoryUnavailable);
        remove.addEventListener('click', () =>
          win.savedSummary ? this.removeGenomeSummary(win.windowId) : this.unloadHeadlessGenome(win.windowId)
        );
        group.append(pill, remove);
        pillsContainer.appendChild(group);
      } else pillsContainer.appendChild(pill);
    }
    if (!windows.length) {
      const empty = document.createElement('span');
      empty.className = 'workspace-scope-empty';
      empty.textContent = this.scopeText('No open tabs');
      pillsContainer.appendChild(empty);
    } else {
      const activePill = pillsContainer.querySelector('.workspace-genome-pill.is-active');
      if (activePill && pillsContainer.scrollHeight > pillsContainer.clientHeight) {
        const pillTop = activePill.offsetTop - pillsContainer.offsetTop;
        const pillBottom = pillTop + activePill.offsetHeight;
        if (pillTop < pillsContainer.scrollTop || pillBottom > pillsContainer.scrollTop + pillsContainer.clientHeight) {
          pillsContainer.scrollTop = Math.max(0, pillTop - 4);
        }
      }
    }
    let hintStatus = 'not_queried';
    let hint;
    if (this._inventoryUnavailable) {
      hintStatus = 'unavailable';
      hint = this.scopeText('Workspace inventory unavailable. Refresh to verify context.');
    } else if (scope.unresolvedCount && scope.mode === 'selected') {
      hintStatus = 'unavailable';
      hint = `${this.scopeText('Selection unavailable. Reselect tabs to continue.')} (${scope.unresolvedCount})`;
    } else if (scope.mode === 'active' && !scoped.length) {
      hintStatus = 'unavailable';
      hint = this.scopeText('No active context. Other tabs are outside scope.');
    } else if (scope.mode === 'selected' && !scoped.length) {
      hintStatus = 'out_of_scope';
      hint = this.scopeText('No tabs selected. Choose sources explicitly.');
    } else if (scoped.length === 1) {
      const { win, kind, status } = scoped[0];
      hintStatus = status;
      hint = `${kindText(kind, win)}: ${labels.get(win.windowId)} · ${statusText(status)}`;
    } else {
      const verified = scoped.filter(item => ['verified', 'verified_empty'].includes(item.status)).length;
      hint = `${scoped.length} / ${windows.length} ${this.scopeText('records in scope')} · ${verified} ${this.scopeText('verified')}`;
    }
    // A single active tab already has the same name, kind and status above.
    // Keep the live region available to assistive technology and retain all warnings.
    hintEl.classList.toggle(
      'scope-hint-repeated',
      scope.mode === 'active' &&
        scoped.length === 1 &&
        scoped[0].win.windowId === activeWindowId &&
        hintStatus !== 'unavailable' &&
        hintStatus !== 'out_of_scope'
    );
    hintEl.dataset.contextStatus = hintStatus;
    hintEl.textContent = hint;
    this.renderScopeSummary(scope, windows, scoped, labels, activeWindowId, hintStatus, hint);
    this.updateContextActionsBadge();
  }

  // The chat view never loads renderer-modular.js, so the data-selectable-text
  // scoping that the genome window applies to Copy/Select All must be provided here.
  // Returns true when the command was handled in a scoped way; the main process
  // falls back to the native webContents command otherwise.
  wireEditCommandScoping() {
    window.handleWorkspaceChatEditCommand = command => this.handleEditCommand(command);
    document.addEventListener('keydown', event => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      const key = String(event.key || '').toLowerCase();
      if (key === 'a') {
        if (this.handleSelectAllCommand()) event.preventDefault();
        return;
      }
      if (key !== 'c') return;
      const text = this.getCopyableSelectionText();
      if (!text || !navigator.clipboard?.writeText) return;
      event.preventDefault();
      Promise.resolve(navigator.clipboard.writeText(text))
        .then(() => {
          this.showToast('Text copied to clipboard', 'success');
        })
        .catch(() => {
          try {
            document.execCommand('copy');
          } catch (_) {}
        });
    });
  }

  handleSelectAllCommand() {
    const activeElement = document.activeElement;
    if (
      !activeElement ||
      activeElement.matches('input, textarea, button, select, [role="button"], [role="menuitem"], [role="tab"]')
    ) {
      return false;
    }
    if (activeElement.isContentEditable) {
      document.execCommand('selectAll');
      return true;
    }
    const region = activeElement.closest('[data-selectable-text]');
    if (!region) return false;
    const range = document.createRange();
    range.selectNodeContents(region);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  }

  getCopyableSelectionText() {
    const activeElement = document.activeElement;
    if (activeElement?.matches('input, textarea')) {
      const { selectionStart, selectionEnd, value } = activeElement;
      if (selectionStart !== null && selectionEnd !== null && selectionEnd > selectionStart) {
        return value.slice(selectionStart, selectionEnd);
      }
    }
    const selection = window.getSelection();
    const selected = selection?.toString() || '';
    if (!selected) return '';
    if (activeElement && !activeElement.matches('input, textarea')) {
      const region = activeElement.closest('[data-selectable-text]');
      const scope = activeElement.isContentEditable ? activeElement : region;
      if (scope && (!scope.contains(selection?.anchorNode) || !scope.contains(selection?.focusNode))) {
        return '';
      }
    }
    return selected;
  }

  async handleEditCommand(command) {
    if (command === 'selectAll') {
      return this.handleSelectAllCommand();
    }
    if (command !== 'copy') return false;
    const text = this.getCopyableSelectionText();
    if (!text || !navigator.clipboard?.writeText) return false;
    try {
      await navigator.clipboard.writeText(text);
      this.showToast('Text copied to clipboard', 'success');
      return true;
    } catch (_) {
      return false;
    }
  }

  async setChatSide(side, persist = true) {
    try {
      const result = await this.ipc.invoke('workspace-chat:set-side', side);
      if (!result?.success) throw new Error(result?.error || 'Could not move ChatBox');
      document.body.dataset.side = side;
      window.ChatPanelLayout.updateSideButton(side === 'left');
      if (persist) await this.configManager.set('chat.dockSide', side);
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  }

  updateDetachButton(detached) {
    const isDetached = Boolean(detached);
    this.isDetached = isDetached;
    document.body.dataset.detached = isDetached ? 'true' : 'false';
    const btn = document.getElementById('detachChatWindowBtn');
    if (!btn) return;
    btn.classList.toggle('active', isDetached);
    btn.setAttribute('aria-pressed', String(isDetached));
    btn.title = isDetached ? 'Dock ChatBox back to workspace' : 'Pop out ChatBox to independent window';
    const icon = btn.querySelector('i');
    if (icon) {
      icon.className = isDetached ? 'fas fa-down-left-and-up-right-to-center' : 'fas fa-up-right-from-square';
    }
    window.i18nManager?.updateDOM?.(btn);
  }

  async setChatDetached(detached) {
    try {
      const result = await this.ipc.invoke('workspace-chat:set-detached', { detached: Boolean(detached) });
      if (!result?.success) throw new Error(result?.error || 'Could not toggle ChatBox window');
      this.updateDetachButton(Boolean(result.chatDetached));
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  }

  applyPlatformClass() {
    const runtimePlatform =
      (typeof window.electronAPI?.platform === 'function'
        ? window.electronAPI.platform()
        : window.electronAPI?.platform) ||
      window.nodeAPI?.platform ||
      navigator.platform ||
      '';
    const platformClass =
      runtimePlatform === 'darwin' || /mac/i.test(runtimePlatform)
        ? 'platform-darwin'
        : runtimePlatform === 'win32' || /win/i.test(runtimePlatform)
          ? 'platform-win32'
          : 'platform-other';
    document.body.classList.add(platformClass);
  }

  mountNewChatProjectMenu() {
    const newChatBtn = document.getElementById('newChatBtn');
    if (!newChatBtn || document.getElementById('newChatProjectMenuBtn')) return;

    const split = document.createElement('div');
    split.className = 'workspace-new-chat-split';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.id = 'newChatProjectMenuBtn';
    toggleBtn.className = 'btn btn-sm btn-primary workspace-new-chat-caret';
    toggleBtn.title = this.projectPicker.copy('New chat with project…');
    toggleBtn.setAttribute('aria-label', toggleBtn.title);
    toggleBtn.setAttribute('aria-haspopup', 'menu');
    toggleBtn.setAttribute('aria-expanded', 'false');
    toggleBtn.innerHTML = '<i class="fas fa-chevron-up" aria-hidden="true"></i>';

    const menu = document.createElement('div');
    menu.id = 'newChatProjectMenu';
    menu.className = 'workspace-new-chat-menu';
    menu.setAttribute('role', 'menu');
    menu.hidden = true;

    newChatBtn.parentNode.insertBefore(split, newChatBtn);
    split.append(newChatBtn, toggleBtn, menu);

    toggleBtn.addEventListener('click', event => {
      event.stopPropagation();
      this.toggleNewChatProjectMenu().catch(err =>
        console.warn('[WorkspaceChatHost] Failed to toggle project menu:', err?.message || err)
      );
    });

    document.addEventListener('click', event => {
      if (menu.hidden) return;
      if (!split.contains(event.target)) this.closeNewChatProjectMenu();
    });

    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !menu.hidden) {
        this.closeNewChatProjectMenu();
        toggleBtn.focus();
      }
    });
  }

  async toggleNewChatProjectMenu() {
    const menu = document.getElementById('newChatProjectMenu');
    const toggleBtn = document.getElementById('newChatProjectMenuBtn');
    if (!menu || !toggleBtn) return;
    const willOpen = menu.hidden;
    if (!willOpen) {
      this.closeNewChatProjectMenu();
      return;
    }
    await this.projectPicker?.refreshProjects();
    this.projectPicker?.renderNewChatProjectMenu(menu);
    menu.hidden = false;
    toggleBtn.setAttribute('aria-expanded', 'true');
  }

  closeNewChatProjectMenu() {
    const menu = document.getElementById('newChatProjectMenu');
    const toggleBtn = document.getElementById('newChatProjectMenuBtn');
    if (menu) menu.hidden = true;
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
  }

  async openSettings(payload) {
    try {
      const result = await this.ipc.invoke('workspace-chat:open-settings', payload);
      if (!result?.success) throw new Error(result?.error || 'Settings unavailable');
    } catch (err) {
      this.showToast(`Could not open settings: ${err.message}`, 'error');
    }
  }

  wireWorkspaceControls() {
    this.applyPlatformClass();

    const sideBtn = document.getElementById('switchChatSideBtn');
    sideBtn?.addEventListener('click', () => {
      this.setChatSide(document.body.dataset.side === 'left' ? 'right' : 'left');
    });
    if (this.configManager.get('chat.dockSide') === 'left') this.setChatSide('left', false);

    const detachBtn = document.getElementById('detachChatWindowBtn');
    if (detachBtn) {
      detachBtn.hidden = false;
      detachBtn.addEventListener('click', () => {
        this.setChatDetached(!this.isDetached);
      });
      this.updateDetachButton(this.isDetached);
    }

    // Forward settings modals to the active genome window so Settings Center has full viewport space
    const forwardSettings = (buttonId, payload) => {
      const btn = document.getElementById(buttonId);
      if (!btn) return;
      const cloned = btn.cloneNode(true);
      btn.replaceWith(cloned);
      cloned.addEventListener('click', () => this.openSettings(payload));
    };

    forwardSettings('chatBoxSettingsBtn', 'chatbox-settings');
    forwardSettings('mcpServerMgmtBtn', 'mcp-settings');
    forwardSettings('chatSkillsBtn', { channel: 'open-settings', pane: 'ai.skills' });

    const skillsManagerBtn = document.getElementById('chatSkillsManagerBtn');
    if (skillsManagerBtn) {
      const cloned = skillsManagerBtn.cloneNode(true);
      skillsManagerBtn.replaceWith(cloned);
      cloned.addEventListener('click', async () => {
        try {
          const result = await window.electronAPI?.openSkillsManager?.({});
          if (!result?.success) throw new Error(result?.error || 'Skills Manager unavailable');
        } catch (err) {
          this.showToast(`Could not open Skills Manager: ${err.message}`, 'error');
        }
      });
    }

    // Enhance New Chat button with a split dropdown for autonomous project selection
    this.mountNewChatProjectMenu();

    // Intercept History button to open the Workspace Sessions drawer
    const historyBtn = document.getElementById('chatHistoryBtn');
    if (historyBtn) {
      const cloned = historyBtn.cloneNode(true);
      historyBtn.replaceWith(cloned);
      cloned.addEventListener('click', () => {
        this.openSessionsDrawer().catch(error => this.reportSaveError(error));
      });
    }

    // Drawer controls
    document.getElementById('closeSessionsDrawerBtn')?.addEventListener('click', () => {
      this.closeSessionsDrawer();
    });
    document.getElementById('newSessionFromDrawerBtn')?.addEventListener('click', () => {
      this.projectPicker.startChat();
    });
    document.getElementById('workspaceSessionsSearchInput')?.addEventListener('input', () => {
      clearTimeout(this._sessionSearchTimer);
      this._sessionSearchTimer = setTimeout(() => {
        this.renderSessionsList().catch(error => this.reportSaveError(error));
      }, 150);
    });
    document.getElementById('clearAllSessionsBtn')?.addEventListener('click', async () => {
      if (this.projectPicker.projectId || !this.canChangeSession()) return;
      try {
        await this.flushSessionSave();
        const revision = this._sessionRevision;
        const result = await this.ipc.invoke('workspace-chat:sessions:clear');
        if (result?.cleared && revision === this._sessionRevision) this.resetSession();
        await this.renderSessionsList();
      } catch (error) {
        this.reportSaveError(error);
      }
    });
  }

  get currentSessionId() {
    return this.conversation?.id || null;
  }

  getCurrentProjectRefs() {
    const source =
      Array.isArray(this.conversation?.projects) && this.conversation.projects.length > 0
        ? this.conversation.projects
        : Array.isArray(this.configManager?.config?.chat?.workspaceProjects)
          ? this.configManager.config.chat.workspaceProjects
          : [];
    return source
      .filter(ref => ref && typeof ref.id === 'string' && ref.id)
      .map(ref => ({ id: ref.id, name: ref.name }));
  }

  bindProjectsToNewConversation(projectRefs = [], { syncProjectManager = true } = {}) {
    const refs = projectRefs
      .filter(ref => ref && typeof ref.id === 'string' && ref.id)
      .map(ref => ({ id: ref.id, name: ref.name }));
    if (refs.length === 0) return;

    this.conversation = new WorkspaceConversation(undefined, 0, refs);
    this.configManager.config.chat.workspaceProjects = this.conversation.projects;

    // Project membership and tab scope are independent. The new turn starts
    // in Active Tab mode (set by detachConversation); never collect project
    // tabs or preselect background records merely because a project is linked.
    if (syncProjectManager) {
      const primaryAvailableId = refs.find(ref => {
        const project = this.projectPicker?.projects?.get(ref.id);
        return project && !project.missing;
      })?.id;
      if (primaryAvailableId) this.projectPicker?.syncProjectManagerSelection?.(primaryAvailableId);
    }

    this.configManager.saveChatCheckpoint();
    if (this.chatManager) this.renderScopeBar();
  }

  detachConversation() {
    this.conversation = null;
    WorkspaceConversation.detach(this.configManager.config.chat);
    this.chatManager?.setWorkspaceScope({ mode: 'active', windowIds: [] });
    if (this.chatManager) this.renderScopeBar();
  }

  wireSessionPersistence() {
    const checkpoint = this.configManager.config.chat;
    if (checkpoint.workspaceSessionId) {
      this.conversation = new WorkspaceConversation(
        checkpoint.workspaceSessionId,
        checkpoint.sessionRevision,
        checkpoint.workspaceProjects
      );
    }
    if (checkpoint.workspaceScope) this.chatManager.setWorkspaceScope(checkpoint.workspaceScope);
    // Use the same records that ConversationTranscriptService replays, including
    // tool rounds and activity added after the original user message.
    this.configManager.onChatCheckpoint = () => this.scheduleSessionSave();
    this.workspaceApp.onChatTurnComplete = () => {
      this.renderScopeBar();
      this.flushSessionSave().catch(error => this.reportSaveError(error));
    };
    this.workspaceApp.beforeNewChat = (options = {}) => {
      if (!this.canChangeSession()) return false;
      const inheritedProjects = options?.inheritProject === false ? [] : this.getCurrentProjectRefs();
      this.workspaceApp.onChatTurnComplete();
      this._sessionRevision++;
      this.detachConversation();
      this.closeNewChatProjectMenu();
      if (inheritedProjects.length > 0) {
        this.bindProjectsToNewConversation(inheritedProjects);
      }
      return true;
    };
  }

  canChangeSession() {
    if (!this.chatManager.conversationState.isProcessing && !this.chatManager.activeTurnTarget) return true;
    this.showToast('Finish or cancel the current response before switching chats.', 'warning');
    return false;
  }

  resetSession() {
    this._sessionRevision++;
    clearTimeout(this._saveSessionTimer);
    this._saveSessionTimer = null;
    this.detachConversation();
    this.chatManager.resetChatDisplay();
    this.configManager.clearChatHistory();
    this.configManager.saveChatCheckpoint();
  }

  reportSaveError(error) {
    console.warn('[WorkspaceChatHost] Failed to persist workspace session:', error);
    this.showToast('Could not save this chat session.', 'warning');
  }

  scheduleSessionSave() {
    this._sessionRevision++;
    clearTimeout(this._saveSessionTimer);
    this._saveSessionTimer = null;
    if (
      !this.chatManager.getTranscriptService().currentSessionMessages().length &&
      !this.configManager.config.chat.genomeSummaries?.length &&
      !this.conversation?.revision
    ) {
      return;
    }
    // Allocate before the first IPC call so overlapping saves cannot fork a session.
    this.conversation ??= new WorkspaceConversation();
    this.conversation.markDirty(this.configManager.config.chat, this.chatManager.getWorkspaceScope());
    this._saveSessionTimer = setTimeout(() => {
      this.saveCurrentSession().catch(error => this.reportSaveError(error));
    }, 400);
  }

  async flushSessionSave() {
    if (this._saveSessionTimer) await this.saveCurrentSession();
    else if (this.conversation?.pending) await this.conversation.pending;
    else if (this.configManager.config.chat.pendingCheckpointId) await this.saveCurrentSession();
  }

  async saveCurrentSession() {
    clearTimeout(this._saveSessionTimer);
    this._saveSessionTimer = null;
    if (!this.ipc?.invoke || !this.chatManager) return;
    const messages = this.chatManager.getTranscriptService().currentSessionMessages();
    const summaries = this.configManager.config.chat.genomeSummaries || [];
    if (!messages.length && !summaries.length && !this.conversation?.revision) return;

    const scope = this.chatManager.getWorkspaceScope();
    const scopedIds =
      scope.mode === 'all'
        ? (scope.windows || []).map(w => w.windowId)
        : scope.mode === 'selected'
          ? scope.windowIds
          : [scope.activeWindowId].filter(Boolean);
    const genomeNames = (scope.windows || [])
      .filter(w => scopedIds.includes(w.windowId))
      .map(w => w.genomeName || w.title)
      .filter(Boolean);

    const conversation = this.conversation;
    if (!conversation) return;
    const checkpointId = this.configManager.config.chat.pendingCheckpointId;
    const snapshot = {
      projects: conversation.projects,
      summaries,
      scope: { mode: scope.mode, windowIds: scopedIds, bindings: scope.bindings, genomeNames },
      messages,
      checkpointId,
    };
    const copied = await conversation.save(this.ipc, snapshot);
    if (copied) this.showToast('Chat changed elsewhere. Your changes were saved as a separate copy.', 'warning');
    if (conversation !== this.conversation) return;
    conversation.acknowledge(this.configManager.config.chat, checkpointId);
    this.configManager.saveChatCheckpoint({ restoringSession: true });
  }

  noteProjectDrawerSelection() {
    this._projectDrawerGesture = (this._projectDrawerGesture || 0) + 1;
  }

  async openSessionsDrawer(projectId = '', { fromWorkspaceRequest = false } = {}) {
    if (!fromWorkspaceRequest) this.noteProjectDrawerSelection();
    this.projectPicker.projectId = projectId;
    document.getElementById('clearAllSessionsBtn').hidden = Boolean(projectId);
    const drawer = document.getElementById('workspaceSessionsDrawer');
    if (!drawer) return;
    drawer.classList.add('open');
    await this.flushSessionSave();
    await this.renderSessionsList();
  }

  closeSessionsDrawer() {
    this.noteProjectDrawerSelection();
    document.getElementById('workspaceSessionsDrawer')?.classList.remove('open');
  }

  async renderSessionsList() {
    const listEl = document.getElementById('workspaceSessionsList');
    if (!listEl || !this.ipc?.invoke) return;

    const request = Symbol();
    this._sessionListRequest = request;
    const searchQuery = document.getElementById('workspaceSessionsSearchInput')?.value?.trim() || '';
    const response = await this.ipc.invoke('workspace-chat:sessions:list');
    if (this._sessionListRequest !== request) return;
    let sessions = this.projectPicker.render(response, Array.isArray(response?.sessions) ? response.sessions : []);
    if (searchQuery) {
      const searchResponse = await this.ipc.invoke('workspace-chat:sessions:search', {
        query: searchQuery,
        projectId: this.projectPicker.projectId || null,
        limit: 30,
      });
      if (this._sessionListRequest !== request) return;
      sessions = Array.isArray(searchResponse?.results) ? searchResponse.results : [];
    }
    this.renderScopeBar();

    if (sessions.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'workspace-sessions-empty';
      empty.textContent = this.projectPicker.copy(
        searchQuery
          ? 'No matching chats found.'
          : this.projectPicker.projectId
            ? 'No chats linked to this project yet.'
            : 'No saved workspace sessions yet.'
      );
      listEl.replaceChildren(empty);
      await this.renderAnalysisRunsList();
      return;
    }

    listEl.innerHTML = '';
    for (const session of sessions) {
      const card = document.createElement('div');
      card.className = `workspace-session-card${session.id === this.currentSessionId ? ' current' : ''}`;

      const scope = session.scope || { mode: 'active', genomeNames: [] };
      const scopeBadgeText =
        scope.mode === 'all'
          ? `All (${scope.genomeNames?.length || scope.windowIds?.length || 0})`
          : scope.mode === 'selected'
            ? `Selected (${scope.bindings?.length || scope.genomeNames?.length || scope.windowIds?.length || 0})`
            : scope.genomeNames?.[0] || 'Active Tab';

      const updatedDate = session.updatedAt ? new Date(session.updatedAt).toLocaleString() : '';

      card.innerHTML = `
        <div class="workspace-session-top">
          <span class="workspace-session-title">${this.escapeHtml(session.title || 'Workspace Chat')}</span>
          <button type="button" class="workspace-session-delete" title="Delete session">
            <i class="fas fa-trash" aria-hidden="true"></i>
          </button>
        </div>
        <div class="workspace-session-meta">
          ${session.projects?.length ? `<span class="workspace-project-names">${this.escapeHtml(this.projectPicker.names(session.projects))}</span>` : ''}
          <span class="workspace-session-scope-badge">${this.escapeHtml(scopeBadgeText)}</span>
          <span>${Number(session.messageCount || 0)} msgs</span>
          <span>${this.escapeHtml(updatedDate)}</span>
        </div>
        ${session.snippet ? `<div class="workspace-session-snippet" style="font-size:12px;opacity:0.8;margin-top:4px">${this.escapeHtml(session.snippet)}</div>` : ''}
      `;

      card.querySelector('.workspace-session-delete')?.addEventListener('click', async event => {
        event.stopPropagation();
        if (this.currentSessionId === session.id && !this.canChangeSession()) return;
        try {
          if (this.currentSessionId === session.id) await this.flushSessionSave();
          const revision = this._sessionRevision;
          const result = await this.ipc.invoke('workspace-chat:sessions:delete', session.id, session.revision);
          if (!result?.deleted) this.showToast('Session changed. Review the updated list before deleting.', 'warning');
          else if (this.currentSessionId === session.id && revision === this._sessionRevision) this.resetSession();
          await this.renderSessionsList();
        } catch (error) {
          this.reportSaveError(error);
        }
      });

      card.addEventListener('click', async () => {
        await this.loadSession(session.id).catch(error => this.reportSaveError(error));
      });

      listEl.appendChild(card);
    }
    await this.renderAnalysisRunsList();
  }

  async renderAnalysisRunsList() {
    const section = document.getElementById('workspaceAnalysisRunsSection');
    const listEl = document.getElementById('workspaceAnalysisRunsList');
    const heading = document.getElementById('workspaceAnalysisRunsHeading');
    if (!section || !listEl || !this.ipc?.invoke) return;

    const projectId = this.projectPicker?.projectId || null;
    const request = Symbol();
    this._analysisListRequest = request;
    const response = await this.ipc.invoke('workspace-chat:analysis-runs:list', {
      projectId,
      limit: 15,
    });
    if (this._analysisListRequest !== request || (this.projectPicker?.projectId || null) !== projectId) return;
    const runs = Array.isArray(response?.runs) ? response.runs : [];
    section.hidden = runs.length === 0;
    if (heading) {
      heading.textContent = `${this.projectPicker.copy('Saved Comparisons')} (${runs.length})`;
    }
    if (runs.length === 0) {
      listEl.replaceChildren();
      return;
    }

    listEl.replaceChildren();
    for (const run of runs) {
      const card = document.createElement('div');
      card.className = 'workspace-analysis-run-card';
      card.dataset.runId = run.runId;

      const title = document.createElement('div');
      title.className = 'workspace-analysis-run-title';
      title.textContent = (run.genomeNames || []).join(' vs ') || run.runId;
      title.title = `${run.runId} · SHA-256 ${String(run.sha256 || '').slice(0, 12)}`;

      const meta = document.createElement('div');
      meta.className = 'workspace-analysis-run-meta';
      const parts = [
        `${run.genomeCount} ${this.projectPicker.copy('genomes')}`,
        ...(run.geneCount ? [`${run.geneCount} ${this.projectPicker.copy('genes')}`] : []),
        ...(run.motifCount ? [`${run.motifCount} ${this.projectPicker.copy('motifs')}`] : []),
        run.createdAt ? new Date(run.createdAt).toLocaleString() : '',
      ].filter(Boolean);
      meta.textContent = parts.join(' · ');

      const actions = document.createElement('div');
      actions.className = 'workspace-analysis-run-actions';

      const exportMd = document.createElement('button');
      exportMd.type = 'button';
      exportMd.className = 'workspace-analysis-run-btn';
      exportMd.textContent = 'MD';
      exportMd.title = this.projectPicker.copy('Export Markdown report');
      exportMd.addEventListener('click', () => this.exportAnalysisRun(run.runId, 'markdown'));

      const exportJson = document.createElement('button');
      exportJson.type = 'button';
      exportJson.className = 'workspace-analysis-run-btn';
      exportJson.textContent = 'JSON';
      exportJson.title = this.projectPicker.copy('Export JSON report');
      exportJson.addEventListener('click', () => this.exportAnalysisRun(run.runId, 'json'));

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'workspace-analysis-run-btn workspace-analysis-run-delete';
      del.textContent = '×';
      del.title = this.projectPicker.copy('Delete saved comparison');
      del.setAttribute('aria-label', del.title);
      del.addEventListener('click', async () => {
        await this.ipc.invoke('workspace-chat:analysis-runs:delete', run.runId);
        await this.renderAnalysisRunsList();
      });

      actions.append(exportMd, exportJson, del);
      card.append(title, meta, actions);
      listEl.appendChild(card);
    }
  }

  async exportAnalysisRun(runId, format) {
    if (!this.ipc?.invoke) return;
    const response = await this.ipc.invoke('workspace-chat:analysis-runs:export', { runId, format });
    if (response?.canceled) return;
    if (response?.success) {
      this.showToast(this.projectPicker.copy('Comparative report exported.'), 'info');
    } else {
      this.showToast(response?.error || this.projectPicker.copy('Could not export report.'), 'warning');
    }
  }

  async loadSession(sessionId) {
    if (!this.ipc?.invoke || !this.chatManager || !this.canChangeSession()) return;
    const revision = ++this._sessionRevision;
    await this.flushSessionSave();
    const response = await this.ipc.invoke('workspace-chat:sessions:get', sessionId);
    const session = response?.session;
    if (!session || revision !== this._sessionRevision || !this.canChangeSession()) return;

    // Older sessions stored text only. Give their messages stable IDs on the
    // next checkpoint so a follow-up can attach native tool rounds correctly.
    const messages = (session.messages || []).map(msg => ({ ...msg, id: msg.id || crypto.randomUUID() }));
    this.conversation = new WorkspaceConversation(session.id, session.revision || 1, session.projects);
    this.configManager.config.chat.workspaceProjects = this.conversation.projects;
    this.configManager.config.chat.genomeSummaries = session.summaries || [];
    this.configManager.config.chat.sessionRevision = this.conversation.revision;
    delete this.configManager.config.chat.pendingCheckpointId;
    this.chatManager.setWorkspaceScope(session.scope || { mode: 'active', windowIds: [] });
    this.renderScopeBar();
    this.chatManager.resetChatDisplay();
    this.configManager.setChatHistory(messages);
    // Opening a session should not rewrite its archived scope or update time.
    this.configManager.config.chat.workspaceSessionId = session.id;
    this.configManager.config.chat.workspaceScope = session.scope;
    this.configManager.saveChatCheckpoint({ restoringSession: true });
    this.chatManager.displayChatHistory(messages);
    this.closeSessionsDrawer();
  }

  async handleProtocolImport(id) {
    const chat = this.chatManager;
    const busy = () => chat.conversationState.isProcessing || chat.activeTurnTarget || chat.peerRequest || this._benchmarkRunning;
    const busyError = 'Workspace AI is busy. Try again when the response finishes.';
    if (busy() || this.acceptingPrompt) {
      await this.ipc.invoke('workspace-chat:accept', { id, error: busyError });
      return;
    }
    const respond = result => this.ipc.invoke('workspace-chat:protocol-result', { id, result });
    this.acceptingPrompt = true;
    let item;
    try {
      item = await this.ipc.invoke('workspace-chat:accept', { id });
    } finally {
      this.acceptingPrompt = false;
    }
    if (!item) return;
    if (busy()) return respond({ error: busyError });

    const copy = text => window.i18nManager?.copy?.(text) ?? text;
    document.querySelector('#workspaceViewSwitcher [data-workspace-view-tab="chat"]')?.click();
    this.closeSessionsDrawer();
    this.closeKnowledgeDrawer();
    chat.startConversation('programmatic');
    const { currentRequestId, abortController } = chat.conversationState;
    this.protocolImport = { id, currentRequestId };
    try {
      chat.addMessageToChat(copy('Extract a PDF draft for Protocol Manager.'), 'user');
      chat.showTypingIndicator();
      let result;
      try {
        result = await chat.services.protocol.extractPdfDraft(item.input, abortController.signal);
      } catch (error) {
        const status = Number.isInteger(error.status) ? ` (HTTP ${error.status})` : '';
        let message = copy('Workspace AI extraction failed.') + status;
        if (error.isTimeout) message = 'Workspace AI extraction timed out.';
        if (error.code === 'LLM_RECIPIENT') message = error.message;
        result = { error: message };
      }
      if (abortController.signal.aborted) result = { error: 'Workspace AI extraction cancelled or expired.' };
      const delivered = await respond(result);
      if (chat.conversationState.currentRequestId !== currentRequestId) return;
      const failure = result.error || (!delivered && 'The source document changed. Try again.');
      chat.addMessageToChat(copy(failure || 'Draft sent to Protocol Manager. Review it before saving.'), 'assistant', !!failure);
      chat.observeRuntimeReceipt(currentRequestId, receipt =>
        receipt.finish(failure ? 'failed' : 'completed', failure ? 'request_failed' : 'final_response')
      );
    } finally {
      if (this.protocolImport?.id === id) this.protocolImport = null;
      if (chat.conversationState.currentRequestId === currentRequestId) {
        chat.removeTypingIndicator();
        chat.endConversation(currentRequestId);
      }
    }
  }

  wireIpcListeners() {
    if (!this.ipc?.on) return;

    this.ipc.on('language-changed', async (_event, language) => {
      try {
        await window.i18nManager?.changeLanguage?.(language);
        window.i18nManager?.updateDOM?.(document.body);
      } catch (_) {}
    });

    this.ipc.on('workspace-chat:splitter-active', (_event, active) => {
      document.body.classList.toggle('workspace-splitter-active', active);
    });

    this.ipc.on('workspace-chat:state-updated', (_event, state) => {
      if (state && typeof state.chatDetached === 'boolean') {
        this.updateDetachButton(state.chatDetached);
      }
      if (['left', 'right'].includes(state?.chatSide)) {
        document.body.dataset.side = state.chatSide;
        window.ChatPanelLayout.updateSideButton(state.chatSide === 'left');
      }
    });

    this.ipc.on('workspace-chat:sessions:changed', (_event, id) => {
      if (document.getElementById('workspaceSessionsDrawer')?.classList.contains('open')) {
        this.renderSessionsList().catch(error => this.reportSaveError(error));
      }
      if (this.currentSessionId && (!id || id === this.currentSessionId) && !this.conversation.stale) {
        this.conversation.stale = true;
        this.showToast('Chat changed elsewhere. Reopen it in Sessions or continue in a separate copy.', 'warning');
      }
    });

    this.ipc.on('workspace-chat:agent-cancel', (_event, requestId) => {
      const chat = this.chatManager;
      if (chat.peerRequest?.requestId !== requestId) return;
      chat.peerRequest.cancelled = true;
      if (chat.peerRequest.localId === chat.conversationState.currentRequestId) chat.abortCurrentConversation();
    });

    const appendDraft = draft => {
      document.querySelector('#workspaceViewSwitcher [data-workspace-view-tab="chat"]')?.click();
      const input = document.getElementById('chatInput');
      input.value += (input.value ? '\n\n' : '') + draft;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    };
    this.ipc.on('workspace-chat:citation', (_event, draft) => appendDraft(draft));
    this.ipc.on('workspace-chat:protocol-draft', async (_event, id) => {
      const chat = this.chatManager;
      await chat.services.protocol.ensureSnapshot();
      document.querySelector('#workspaceViewSwitcher [data-workspace-view-tab="chat"]')?.click();
      this.closeSessionsDrawer();
      this.closeKnowledgeDrawer();
      chat.protocolReferences.add(id);
    });
    this.ipc.on('workspace-chat:protocol-cancel', (_event, id) => {
      if (this.protocolImport?.id === id &&
          this.protocolImport.currentRequestId === this.chatManager.conversationState.currentRequestId) {
        this.chatManager.abortCurrentConversation();
      }
    });
    this.ipc.on('workspace-chat:delivery', async (_event, { id, kind, windowId }) => {
      if (kind === 'protocol-import') {
        try {
          await this.handleProtocolImport(id);
        } catch {
          const error = 'Workspace AI extraction failed.';
          this.showToast(error, 'error');
          await this.ipc.invoke('workspace-chat:protocol-result', { id, result: { error } }).catch(() => {});
        }
        return;
      }
      const chat = this.chatManager;
      const sending = kind === 'send';
      const scope = chat.getWorkspaceScope();
      const busy = () => chat.conversationState.isProcessing || chat.peerRequest || this._benchmarkRunning;
      const error =
        sending && (busy() || this.acceptingPrompt)
          ? 'Workspace Chat is busy. Try again when the response finishes.'
          : sending && scope.mode === 'selected' && !scope.windowIds.includes(windowId)
            ? 'Select the source tab in Workspace Chat before sending.'
            : null;
      if (sending && !error) this.acceptingPrompt = true;
      try {
        const item = await this.ipc.invoke('workspace-chat:accept', { id, error });
        if (!item) return;
        if (item.kind === 'draft' || busy()) {
          appendDraft(item.text);
          if (sending) this.showToast('Chat became busy. Review the draft before sending.', 'warning');
          return;
        }
        document.querySelector('#workspaceViewSwitcher [data-workspace-view-tab="chat"]')?.click();
        await chat.sendMessageProgrammatically(item.text, null, { windowId: item.windowId, loadId: item.loadId });
      } catch (failure) {
        this.showToast(failure.message, 'error');
      } finally {
        if (sending && !error) this.acceptingPrompt = false;
      }
    });

    this.ipc.on('workspace-chat:agent-question', async (_event, { requestId, from, question, delegated }) => {
      const chat = this.chatManager;
      if (chat.conversationState.isProcessing || chat.peerRequest || this._benchmarkRunning) {
        await this.ipc.invoke('workspace-chat:agent-reply', {
          requestId,
          error: 'Agent is busy.',
          sourceStatus: 'BUSY',
        });
        return;
      }
      const request = { requestId, delegated };
      chat.peerRequest = request;
      let result;
      try {
        const prefix = delegated ? 'Read-only subtask from ' : 'Question from ';
        const answer = await chat.sendMessageProgrammatically(prefix + from + '\n' + question, request);
        result = { requestId, answer };
      } catch (error) {
        result = { requestId, error: error.message };
        if (error.isTimeout || error.name === 'TimeoutError') result.sourceStatus = 'TIMEOUT';
      } finally {
        chat.peerRequest = null;
      }
      await this.ipc.invoke('workspace-chat:agent-reply', result);
    });

    this.ipc.on('workspace-chat:windows-updated', () => {
      this.refreshWorkspaceState();
    });

    this.ipc.on('workspace-chat:projects-updated', () => {
      this.chatManager?.protocolReferences?.syncProjects?.(true);
      this.projectPicker
        ?.refreshProjects()
        .then(() => {
          if (document.getElementById('workspaceSessionsDrawer')?.classList.contains('open')) {
            return this.renderSessionsList();
          }
        })
        .catch(err => console.warn('[WorkspaceChatHost] Failed to refresh projects:', err?.message || err));
    });

    this._configSyncChain = Promise.resolve();
    this.ipc.on('workspace-chat:config-changed', (_event, payload = {}) => {
      // Both services apply their own preferences without reloading the active chat.
      if (payload.type === 'skills-changed' || payload.type === 'protocols-changed') return;
      this._configSyncChain = this._configSyncChain
        .then(async () => {
          if (typeof this.configManager?.loadConfig === 'function') {
            await this.configManager.loadConfig();
          }
          if (this.chatManager?.llmConfigManager?.loadConfiguration) {
            await this.chatManager.llmConfigManager.loadConfiguration();
          }
          if (this.chatManager?.chatBoxSettingsManager?.loadSettings) {
            await this.chatManager.chatBoxSettingsManager.loadSettings();
            this.chatManager.updateSettingsFromManager?.();
          }
          this._permissionReloadUnconfirmed = false;
          window.dispatchEvent(new CustomEvent('llmConfigurationChanged', { detail: payload.detail || {} }));
          window.dispatchEvent(new CustomEvent('chatbox-settingsChanged', { detail: payload.detail || {} }));
          this.chatModelSelector?.refresh?.();
        })
        .catch(err => {
          this._permissionReloadUnconfirmed = true;
          this.renderScopePermission();
          console.warn('[WorkspaceChatHost] Failed to sync config update:', err.message);
        });
    });
  }

  async askAgent() {
    const peer = document.getElementById('workspacePeer');
    const input = document.getElementById('chatInput');
    const button = document.getElementById('askWorkspaceAgent');
    const question = input.value.trim();
    if (!question || !peer.value) return this.showToast('Type a question in the composer first.', 'warning');
    if (!this.canChangeSession() || button.disabled) return;
    const conversation = this.conversation;
    const name = peer.selectedOptions[0].textContent;
    button.disabled = true;
    button.textContent = this.projectPicker.copy('Waiting…');
    try {
      const result = await this.ipc.invoke('workspace-chat:ask-agent', { id: peer.value, question });
      if (!result.answer) throw new Error(result.error);
      if (conversation !== this.conversation || !this.canChangeSession()) {
        return this.showToast('Reply available in ' + name, 'warning');
      }
      this.chatManager.addMessageToChat('To ' + name + '\n' + question, 'user');
      this.chatManager.addMessageToChat(name + '\n' + result.answer, 'assistant');
      if (input.value.trim() === question) {
        input.value = '';
        input.dispatchEvent(new Event('input'));
      }
    } catch (error) {
      this.showToast(error.message, 'warning');
    } finally {
      button.disabled = false;
      button.textContent = this.projectPicker.copy('Ask agent');
    }
  }

  async deliverWorkspaceProjectDrawerRequest(state, request, drawerGesture) {
    // Main consumes the explicit Project Manager drawer command once. A later
    // inventory poll must not discard that command with its older tab snapshot.
    if (
      state?.success === false ||
      typeof state?.projectId !== 'string' ||
      !state.projectId ||
      request <= (this._lastProjectDrawerRequest || 0) ||
      drawerGesture !== (this._projectDrawerGesture || 0)
    ) {
      return false;
    }
    this._lastProjectDrawerRequest = request;
    await this.openSessionsDrawer(state.projectId, { fromWorkspaceRequest: true });
    return true;
  }

  async refreshWorkspaceState() {
    if (!this.ipc?.invoke || !this.chatManager) return;
    const request = (this._inventoryRequest = (this._inventoryRequest || 0) + 1);
    const drawerGesture = this._projectDrawerGesture || 0;
    let inventoryReceived = false;
    try {
      const state = await this.ipc.invoke('workspace-chat:get-state');
      if (request !== this._inventoryRequest) {
        // Do not apply stale inventory or scope, only the explicit drawer event.
        await this.deliverWorkspaceProjectDrawerRequest(state, request, drawerGesture);
        return;
      }
      if (state && state.success !== false) {
        inventoryReceived = true;
        this._inventoryUnavailable = false;
        this._state = state;
        const peer = document.getElementById('workspacePeer');
        if (peer) {
          const previous = peer.value;
          peer.replaceChildren(...(state.agents || []).map(agent => new Option(agent.name, agent.id)));
          if (state.agents?.some(agent => agent.id === previous)) peer.value = previous;
          document.getElementById('workspaceAgents').hidden = !peer.options.length;
        }
        if (typeof state.chatDetached === 'boolean') {
          this.updateDetachButton(state.chatDetached);
        }
        this.chatManager.updateWorkspaceWindowsSnapshot(state);
        this.renderScopeBar();
        const delivered = await this.deliverWorkspaceProjectDrawerRequest(state, request, drawerGesture);
        if (!delivered && document.getElementById('workspaceSessionsDrawer')?.classList.contains('open')) {
          await this.renderSessionsList();
        }
      } else {
        this._inventoryUnavailable = true;
        this.renderScopeBar();
      }
    } catch (err) {
      if (request === this._inventoryRequest && !inventoryReceived) {
        this._inventoryUnavailable = true;
        this.renderScopeBar();
      }
      console.warn('[WorkspaceChatHost] Failed to refresh workspace state:', err.message);
    }
  }

  escapeHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
}

if (typeof window !== 'undefined') {
  window.WorkspaceChatHost = WorkspaceChatHost;
  document.addEventListener('DOMContentLoaded', () => {
    const host = new WorkspaceChatHost();
    window.workspaceChatHost = host;
    host.initialize().catch(err => {
      console.error('[WorkspaceChatHost] Initialization failed:', err);
    });
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = WorkspaceChatHost;
}

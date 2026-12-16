/* global ConfigManager, I18nManager, ChatManager, ChatModelSelector */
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
    this.currentSessionId = null;
    this.sessionMessages = [];
    this._saveSessionTimer = null;
    this._state = {
      workspaceId: null,
      activeWindowId: null,
      windows: [],
    };
  }

  static STYLE_PRESETS = {
    default: {
      '--primary-color': '#3b82f6',
      '--bg-primary': '#ffffff',
      '--bg-secondary': '#f8fafc',
      '--bg-tertiary': '#f1f5f9',
      '--text-primary': '#1f2937',
      '--text-secondary': '#6b7280',
      '--border-color': '#e5e7eb',
    },
    professional: {
      '--primary-color': '#0d7377',
      '--bg-primary': '#ffffff',
      '--bg-secondary': '#f7f8fa',
      '--bg-tertiary': '#eceef2',
      '--text-primary': '#1a2332',
      '--text-secondary': '#4a5568',
      '--border-color': '#d4d9e0',
    },
    minimal: {
      '--primary-color': '#c87d2f',
      '--bg-primary': '#fafaf9',
      '--bg-secondary': '#f5f4f1',
      '--bg-tertiary': '#eceae5',
      '--text-primary': '#2c2c2c',
      '--text-secondary': '#666666',
      '--border-color': '#e0ddd8',
    },
    elegant: {
      '--primary-color': '#6b6b6b',
      '--bg-primary': '#ffffff',
      '--bg-secondary': '#f7f7f8',
      '--bg-tertiary': '#ededee',
      '--text-primary': '#1a1a1a',
      '--text-secondary': '#555555',
      '--border-color': '#dcdcdc',
    },
    midnight: {
      '--primary-color': '#0891b2',
      '--bg-primary': '#f8fafc',
      '--bg-secondary': '#f1f5f9',
      '--bg-tertiary': '#e2e8f0',
      '--text-primary': '#0f172a',
      '--text-secondary': '#475569',
      '--border-color': '#cbd5e1',
    },
    pastel: {
      '--primary-color': '#b07fb0',
      '--bg-primary': '#faf8fc',
      '--bg-secondary': '#f5f0f8',
      '--bg-tertiary': '#ede6f2',
      '--text-primary': '#3d3245',
      '--text-secondary': '#6b5f75',
      '--border-color': '#e2d9ea',
    },
  };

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
      get currentGenomeName() {
        return this._cachedGenomeState?.genomeName || null;
      },
      configManager: null,
      showNotification(message, type = 'info') {
        host.showToast(message, type);
      },
    };
  }

  applyTheme(themeData = {}) {
    const style = themeData.style || themeData.uiStyle || 'midnight';
    const fallbackVars = WorkspaceChatHost.STYLE_PRESETS[style] || WorkspaceChatHost.STYLE_PRESETS.default;
    const variables = { ...fallbackVars, ...(themeData.variables || {}) };
    const root = document.documentElement;
    root.setAttribute('data-ui-style', style);
    for (const [key, value] of Object.entries(variables)) {
      root.style.setProperty(key, value);
    }
  }

  async initializeTheme() {
    try {
      const stored = localStorage.getItem('_globalThemeData');
      if (stored) {
        this.applyTheme(JSON.parse(stored));
      }
    } catch (_) {}

    try {
      const uiStyle =
        this.configManager?.get('generalSettings.uiStyle') || this.configManager?.get('main.generalSettings.uiStyle');
      if (uiStyle) {
        this.applyTheme({ style: uiStyle });
      }
    } catch (_) {}

    try {
      await this.ipc?.invoke?.('request-current-theme');
    } catch (_) {}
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

    window.configManager = this.configManager;
    await this.initializeTheme();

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
        this.chatModelSelector = new ChatModelSelector(this.chatManager);
        window.chatModelSelector = this.chatModelSelector;
      } catch (err) {
        console.warn('[WorkspaceChatHost] ChatModelSelector init warning:', err?.message || err);
      }
    }

    this.mountScopeBar();
    this.mountBenchmarkDisplay();
    this.wireWorkspaceControls();
    this.wireEditCommandScoping();
    this.wireSessionPersistence();
    this.wireIpcListeners();
    await this.refreshWorkspaceState();

    if (this.chatManager.chatSettingsReady) {
      this.chatManager.chatSettingsReady.catch(err => {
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
          <i class="fas fa-flask" aria-hidden="true"></i>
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
    scopeBar.innerHTML = `
      <div class="workspace-scope-header">
        <span class="workspace-scope-label">
          <i class="fas fa-dna" aria-hidden="true"></i>
          <span>Scope</span>
        </span>
        <div class="workspace-scope-modes" role="tablist" aria-label="Genome chat scope">
          <button type="button" class="workspace-scope-mode-btn active" data-scope-mode="active" title="Follow active genome tab">Active Tab</button>
          <button type="button" class="workspace-scope-mode-btn" data-scope-mode="all" title="Include all open genome windows">All Open</button>
          <button type="button" class="workspace-scope-mode-btn" data-scope-mode="selected" title="Choose specific genomes to include">Select</button>
        </div>
        <button type="button" id="workspaceScopeRefreshBtn" class="workspace-scope-refresh-btn" title="Refresh open genome windows">
          <i class="fas fa-sync-alt" aria-hidden="true"></i>
        </button>
      </div>
      <div class="workspace-scope-pills" id="workspaceScopePills"></div>
      <div class="workspace-scope-hint" id="workspaceScopeHint"></div>
    `;

    chatHeader.insertAdjacentElement('afterend', scopeBar);

    scopeBar.querySelectorAll('.workspace-scope-mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.scopeMode;
        const currentScope = this.chatManager.getWorkspaceScope();
        let nextWindowIds = currentScope.windowIds;
        if (mode === 'selected' && (!nextWindowIds || nextWindowIds.length === 0)) {
          // Pre-select the currently active genome (or all if 2+) for immediate clarity.
          const allIds = (this._state.windows || []).map(w => w.windowId);
          nextWindowIds = allIds.length >= 2 ? allIds.slice(0, 2) : allIds;
        }
        this.chatManager.setWorkspaceScope({ mode, windowIds: nextWindowIds });
        this.renderScopeBar();
        this.scheduleSessionSave();
      });
    });

    document.getElementById('workspaceScopeRefreshBtn')?.addEventListener('click', () => {
      this.refreshWorkspaceState();
    });
  }

  renderScopeBar() {
    const scopeBar = document.getElementById('workspaceScopeBar');
    const pillsContainer = document.getElementById('workspaceScopePills');
    const hintEl = document.getElementById('workspaceScopeHint');
    if (!scopeBar || !pillsContainer || !hintEl || !this.chatManager) return;

    const scope = this.chatManager.getWorkspaceScope();
    const windows = Array.isArray(scope.windows) ? scope.windows : [];
    const activeWindowId = scope.activeWindowId || null;

    scopeBar.querySelectorAll('.workspace-scope-mode-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.scopeMode === scope.mode);
    });

    pillsContainer.innerHTML = '';

    if (windows.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'workspace-scope-empty';
      empty.textContent = 'No open genome tabs';
      pillsContainer.appendChild(empty);
      hintEl.textContent = '';
      return;
    }

    const selectedSet = new Set(scope.windowIds || []);
    let inScopeCount = 0;

    for (const win of windows) {
      const isActive = win.windowId === activeWindowId || Boolean(win.isActiveInWorkspace);
      const isInScope = scope.mode === 'all' || (scope.mode === 'selected' ? selectedSet.has(win.windowId) : isActive);
      if (isInScope) inScopeCount += 1;

      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `workspace-genome-pill${isInScope ? ' in-scope' : ''}${isActive ? ' is-active' : ''}`;
      pill.dataset.windowId = win.windowId;
      const displayName = win.genomeName || win.title || win.windowId;
      pill.title =
        scope.mode === 'selected'
          ? `${isInScope ? 'Remove from' : 'Add to'} chat scope: ${displayName} (${win.windowId})`
          : `Focus genome tab: ${displayName} (${win.windowId})`;

      if (scope.mode === 'selected') {
        const check = document.createElement('i');
        check.className = isInScope ? 'fas fa-check-square' : 'far fa-square';
        check.setAttribute('aria-hidden', 'true');
        pill.appendChild(check);
      } else {
        const dot = document.createElement('span');
        dot.className = 'workspace-genome-pill-dot';
        pill.appendChild(dot);
      }

      const nameSpan = document.createElement('span');
      nameSpan.className = 'workspace-genome-pill-name';
      nameSpan.textContent = displayName;
      pill.appendChild(nameSpan);

      pill.addEventListener('click', async () => {
        if (scope.mode === 'selected') {
          const next = new Set(this.chatManager.getWorkspaceScope().windowIds);
          if (next.has(win.windowId)) {
            if (next.size > 1) next.delete(win.windowId);
          } else {
            next.add(win.windowId);
          }
          this.chatManager.setWorkspaceScope({ mode: 'selected', windowIds: [...next] });
          this.renderScopeBar();
          this.scheduleSessionSave();
        } else {
          try {
            await this.ipc?.invoke?.('focus-genome-window', win.windowId);
            await this.refreshWorkspaceState();
          } catch (err) {
            console.warn('[WorkspaceChatHost] Failed to focus genome tab:', err.message);
          }
        }
      });

      pillsContainer.appendChild(pill);
    }

    if (scope.mode === 'active') {
      const activeWin = windows.find(w => w.windowId === activeWindowId) || windows[0];
      const name = activeWin?.genomeName || activeWin?.title || activeWin?.windowId || 'none';
      hintEl.innerHTML =
        windows.length >= 2
          ? `<span>Targeting active tab: <strong>${this.escapeHtml(name)}</strong></span><span>${windows.length} tabs open</span>`
          : `<span>Targeting: <strong>${this.escapeHtml(name)}</strong></span>`;
    } else if (scope.mode === 'all') {
      hintEl.innerHTML = `<span><strong>${windows.length} genome(s)</strong> in scope · cross-genome fan-out active</span>`;
    } else {
      hintEl.innerHTML = `<span><strong>${inScopeCount} of ${windows.length}</strong> genome(s) selected</span>`;
    }
  }

  // The chat view never loads renderer-modular.js, so the data-selectable-text
  // scoping that the genome window applies to Copy/Select All must be provided here.
  // Returns true when the command was handled in a scoped way; the main process
  // falls back to the native webContents command otherwise.
  wireEditCommandScoping() {
    window.handleWorkspaceChatEditCommand = command => this.handleEditCommand(command);
    document.addEventListener('keydown', event => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = String(event.key || '').toLowerCase();
      if (key !== 'c' && key !== 'a') return;
      if (this.handleEditCommand(key === 'a' ? 'selectAll' : 'copy')) event.preventDefault();
    });
  }

  handleEditCommand(command) {
    const activeElement = document.activeElement;
    if (command === 'selectAll') {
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

    if (command !== 'copy' || !activeElement) return false;
    let text = null;
    if (activeElement.matches('input, textarea')) {
      const { selectionStart, selectionEnd, value } = activeElement;
      if (selectionStart !== null && selectionEnd !== null) text = value.slice(selectionStart, selectionEnd);
    } else {
      const selection = window.getSelection();
      const region = activeElement.closest('[data-selectable-text]');
      const scope = activeElement.isContentEditable ? activeElement : region;
      if (!scope || (scope.contains(selection?.anchorNode) && scope.contains(selection?.focusNode))) {
        text = selection?.toString();
      }
    }
    if (!text) return false;
    Promise.resolve(navigator.clipboard.writeText(text)).catch(() => {});
    this.showToast('Text copied to clipboard', 'success');
    return true;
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

  wireWorkspaceControls() {
    const sideBtn = document.getElementById('switchChatSideBtn');
    sideBtn?.addEventListener('click', () => {
      this.setChatSide(document.body.dataset.side === 'left' ? 'right' : 'left');
    });
    if (this.configManager.get('chat.dockSide') === 'left') this.setChatSide('left', false);

    // Intercept Hide button to close the docked Workspace ChatBox view
    const closeBtn = document.getElementById('closeChatBtn');
    if (closeBtn) {
      const cloned = closeBtn.cloneNode(true);
      closeBtn.replaceWith(cloned);
      cloned.addEventListener('click', () => {
        this.ipc?.invoke?.('workspace-chat:set-visible', { visible: false });
      });
    }

    // Forward settings modals to the active genome window so Settings Center has full viewport space
    const forwardSettings = (buttonId, payload) => {
      const btn = document.getElementById(buttonId);
      if (!btn) return;
      const cloned = btn.cloneNode(true);
      btn.replaceWith(cloned);
      cloned.addEventListener('click', () => {
        this.ipc?.invoke?.('workspace-chat:open-settings', payload).catch(err => {
          this.showToast(`Could not open settings: ${err.message}`, 'error');
        });
      });
    };

    forwardSettings('chatBoxSettingsBtn', 'chatbox-settings');
    forwardSettings('mcpServerMgmtBtn', 'mcp-settings');
    forwardSettings('chatSkillsBtn', { channel: 'open-settings', pane: 'skills' });

    // Intercept History button to open the Workspace Sessions drawer
    const historyBtn = document.getElementById('chatHistoryBtn');
    if (historyBtn) {
      const cloned = historyBtn.cloneNode(true);
      historyBtn.replaceWith(cloned);
      cloned.addEventListener('click', () => {
        this.openSessionsDrawer();
      });
    }

    // Intercept New Chat to start a fresh workspace session
    const newChatBtn = document.getElementById('newChatBtn');
    if (newChatBtn) {
      newChatBtn.addEventListener('click', () => {
        this.currentSessionId = null;
        this.sessionMessages = [];
      });
    }

    // Drawer controls
    document.getElementById('closeSessionsDrawerBtn')?.addEventListener('click', () => {
      this.closeSessionsDrawer();
    });
    document.getElementById('newSessionFromDrawerBtn')?.addEventListener('click', () => {
      this.currentSessionId = null;
      this.sessionMessages = [];
      this.chatManager?.startNewChat?.();
      this.closeSessionsDrawer();
    });
    document.getElementById('clearAllSessionsBtn')?.addEventListener('click', async () => {
      await this.ipc?.invoke?.('workspace-chat:sessions:clear');
      this.currentSessionId = null;
      await this.renderSessionsList();
    });
  }

  wireSessionPersistence() {
    if (!this.chatManager) return;
    if (typeof this.chatManager.addMessageToChat === 'function') {
      const originalAddMessageToChat = this.chatManager.addMessageToChat.bind(this.chatManager);
      this.chatManager.addMessageToChat = (message, sender, isError = false) => {
        const result = originalAddMessageToChat(message, sender, isError);
        if (typeof message === 'string' && message !== '--- CONVERSATION_SEPARATOR ---') {
          this.sessionMessages.push({
            sender: sender || 'assistant',
            message,
            timestamp: new Date().toISOString(),
            ...(isError ? { type: 'error' } : {}),
          });
          this.scheduleSessionSave();
        }
        return result;
      };
    }
    if (typeof this.chatManager.startNewChat === 'function') {
      const originalStartNewChat = this.chatManager.startNewChat.bind(this.chatManager);
      this.chatManager.startNewChat = (...args) => {
        this.currentSessionId = null;
        this.sessionMessages = [];
        return originalStartNewChat(...args);
      };
    }
  }

  scheduleSessionSave() {
    if (this._saveSessionTimer) {
      clearTimeout(this._saveSessionTimer);
    }
    this._saveSessionTimer = setTimeout(() => {
      this._saveSessionTimer = null;
      this.saveCurrentSession().catch(err => {
        console.warn('[WorkspaceChatHost] Failed to persist workspace session:', err.message);
      });
    }, 400);
  }

  async saveCurrentSession() {
    if (!this.ipc?.invoke || !this.chatManager) return;
    const messages = Array.isArray(this.sessionMessages) ? this.sessionMessages : [];
    if (messages.length === 0) return;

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

    const response = await this.ipc.invoke('workspace-chat:sessions:save', {
      id: this.currentSessionId || undefined,
      scope: {
        mode: scope.mode,
        windowIds: scopedIds,
        genomeNames,
      },
      messages,
    });
    if (response?.success && response.session?.id) {
      this.currentSessionId = response.session.id;
    }
  }

  async openSessionsDrawer() {
    const drawer = document.getElementById('workspaceSessionsDrawer');
    if (!drawer) return;
    drawer.classList.add('open');
    await this.renderSessionsList();
  }

  closeSessionsDrawer() {
    document.getElementById('workspaceSessionsDrawer')?.classList.remove('open');
  }

  async renderSessionsList() {
    const listEl = document.getElementById('workspaceSessionsList');
    if (!listEl || !this.ipc?.invoke) return;

    const response = await this.ipc.invoke('workspace-chat:sessions:list');
    const sessions = Array.isArray(response?.sessions) ? response.sessions : [];

    if (sessions.length === 0) {
      listEl.innerHTML = `<div class="workspace-sessions-empty">No saved workspace sessions yet.</div>`;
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
            ? `Selected (${scope.genomeNames?.length || scope.windowIds?.length || 0})`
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
          <span class="workspace-session-scope-badge">${this.escapeHtml(scopeBadgeText)}</span>
          <span>${Number(session.messageCount || 0)} msgs</span>
          <span>${this.escapeHtml(updatedDate)}</span>
        </div>
      `;

      card.querySelector('.workspace-session-delete')?.addEventListener('click', async event => {
        event.stopPropagation();
        await this.ipc.invoke('workspace-chat:sessions:delete', session.id);
        if (this.currentSessionId === session.id) {
          this.currentSessionId = null;
        }
        await this.renderSessionsList();
      });

      card.addEventListener('click', async () => {
        await this.loadSession(session.id);
      });

      listEl.appendChild(card);
    }
  }

  async loadSession(sessionId) {
    if (!this.ipc?.invoke || !this.chatManager) return;
    const response = await this.ipc.invoke('workspace-chat:sessions:get', sessionId);
    const session = response?.session;
    if (!session) return;

    this.currentSessionId = session.id;
    this.sessionMessages = Array.isArray(session.messages) ? session.messages.map(m => ({ ...m })) : [];
    if (session.scope) {
      this.chatManager.setWorkspaceScope(session.scope);
      this.renderScopeBar();
    }

    // Restore messages cleanly into the ChatBox UI
    const messagesEl = document.getElementById('chatMessages');
    if (messagesEl) {
      messagesEl.innerHTML = '';
    }
    for (const msg of this.sessionMessages) {
      if (typeof this.chatManager.displayChatMessage === 'function') {
        this.chatManager.displayChatMessage(msg.message, msg.sender, msg.timestamp);
      }
    }
    this.closeSessionsDrawer();
  }

  wireIpcListeners() {
    if (!this.ipc?.on) return;

    this.ipc.on('sync-theme', (_event, themeData) => {
      this.applyTheme(themeData || {});
    });

    this.ipc.on('language-changed', async (_event, language) => {
      try {
        await window.i18nManager?.changeLanguage?.(language);
        window.i18nManager?.updateDOM?.(document.body);
      } catch (_) {}
    });

    this.ipc.on('workspace-chat:splitter-active', (_event, active) => {
      document.body.classList.toggle('workspace-splitter-active', active);
    });

    this.ipc.on('workspace-chat:windows-updated', () => {
      this.refreshWorkspaceState();
    });

    this.ipc.on('workspace-chat:config-changed', async (_event, payload = {}) => {
      try {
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
        window.dispatchEvent(new CustomEvent('llmConfigurationChanged', { detail: payload.detail || {} }));
        window.dispatchEvent(new CustomEvent('chatbox-settingsChanged', { detail: payload.detail || {} }));
        this.chatModelSelector?.refresh?.();
      } catch (err) {
        console.warn('[WorkspaceChatHost] Failed to sync config update:', err.message);
      }
    });

    this.ipc.on('chatbox-analyze-request', (_event, request) => {
      if (request?.query && this.chatManager?.sendMessageProgrammatically) {
        this.chatManager.sendMessageProgrammatically(request.query);
      }
    });
  }

  async refreshWorkspaceState() {
    if (!this.ipc?.invoke || !this.chatManager) return;
    try {
      const state = await this.ipc.invoke('workspace-chat:get-state');
      if (state && state.success !== false) {
        this._state = state;
        this.chatManager.updateWorkspaceWindowsSnapshot(state);
        this.renderScopeBar();
      }
    } catch (err) {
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

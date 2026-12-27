class ChatPanelLayout {
  static addChatToggleButton(chat) {
    const toolbar = document.querySelector('.toolbar');
    if (toolbar) {
      const chatSection = document.createElement('div');
      chatSection.className = 'toolbar-section chat-toggle-section';
      chatSection.innerHTML = `
                <button id="toggleChatBtn" class="btn btn-sm toggle-btn" data-tooltip="Show or hide ChatBox"
                    aria-label="Toggle ChatBox">
                    <i class="fas fa-robot" aria-hidden="true"></i>
                </button>
            `;

      chatSection.dataset.control = 'chat';
      toolbar.appendChild(chatSection);
      window.generalSettingsManager?.toolbar?.apply();

      const toggleBtn = document.getElementById('toggleChatBtn');
      toggleBtn.addEventListener('click', () => {
        chat.toggleChatVisibility();
      });

      if (chat.isEmbeddedWorkspaceGenomeView?.()) {
        const ipc = (typeof window !== 'undefined' && window.ipcRenderer) || null;
        if (ipc?.on) {
          ipc.on('workspace-chat:state-updated', (_event, state) => {
            if (state && typeof state.chatVisible === 'boolean') {
              toggleBtn.classList.toggle('active', state.chatVisible);
              toggleBtn.setAttribute('aria-pressed', String(state.chatVisible));
            }
          });
        }
        if (ipc?.invoke) {
          // The initial state must reflect persisted preferences, even on a slow profile read.
          Promise.resolve(chat.configManager?.waitForInit?.())
            .then(() => ipc.invoke('workspace-chat:get-state'))
            .then(state => {
              if (!state || state.success === false) return;
              const isOpen = Boolean(state.chatVisible);
              toggleBtn.classList.toggle('active', isOpen);
              toggleBtn.setAttribute('aria-pressed', String(isOpen));
              // On initial workspace startup (single tab, not yet opened), honor saved chat.visible preference.
              const shouldAutoOpen = chat.configManager?.get('chat.visible', true) !== false;
              const isFirstTab =
                Array.isArray(state.windows) && state.windows.filter(w => w.inCurrentWorkspace).length <= 1;
              if (!isOpen && shouldAutoOpen && isFirstTab) {
                const savedDockWidth = Number(chat.configManager?.get('chat.dockWidth', 420)) || 420;
                ipc
                  .invoke('workspace-chat:set-visible', { visible: true, width: savedDockWidth, focus: false })
                  .catch(() => {});
              }
            })
            .catch(() => {});
        }
      }
    }
  }
  static toggleChatVisibility(chat) {
    if (chat.isEmbeddedWorkspaceGenomeView?.()) {
      const ipc = (typeof window !== 'undefined' && window.ipcRenderer) || null;
      if (ipc?.invoke) {
        ipc
          .invoke('workspace-chat:toggle')
          .then(result => {
            if (result?.success) {
              chat.configManager?.set('chat.visible', Boolean(result.chatVisible));
            }
          })
          .catch(error => {
            console.warn('[ChatPanelLayout] Failed to toggle Workspace ChatBox:', error.message);
          });
        return;
      }
    }

    const chatPanel = document.getElementById('llmChatPanel');
    if (chatPanel) {
      const isVisible = chatPanel.style.display !== 'none';
      chat.setChatVisibility(!isVisible);
      console.log('ChatBox visibility toggled:', isVisible ? 'hidden' : 'visible');
    }
  }
  static setChatVisibility(chat, visible) {
    if (chat.isEmbeddedWorkspaceGenomeView?.()) {
      const ipc = (typeof window !== 'undefined' && window.ipcRenderer) || null;
      if (ipc?.invoke) {
        ipc.invoke('workspace-chat:set-visible', { visible: Boolean(visible) }).catch(() => {});
        chat.configManager?.set('chat.visible', Boolean(visible));
        return;
      }
    }

    const chatPanel = document.getElementById('llmChatPanel');
    if (!chatPanel) return;

    chatPanel.style.display = visible ? 'flex' : 'none';

    chat.configManager.set('chat.visible', visible);
  }

  /**
   * Show/hide the Tasks dock from the ChatBox header
   */
  static toggleTasksPanel(chat) {
    const taskService = chat.services?.task;
    if (!taskService || typeof taskService.togglePanelVisibility !== 'function') {
      console.warn('[ChatManager] TaskService unavailable; cannot toggle Tasks panel');
      return;
    }

    const visible = taskService.togglePanelVisibility();
    chat.updateTasksPanelToggleButton(visible);
  }

  /**
   * Reflect Tasks dock visibility on the header toggle button
   * @param {boolean} [visible] - resolved from TaskService when omitted
   */
  static updateTasksPanelToggleButton(chat, visible) {
    const btn = document.getElementById('toggleTasksPanelBtn');
    if (!btn) return;

    const isVisible = typeof visible === 'boolean' ? visible : !!chat.services?.task?.isPanelVisible?.();

    btn.classList.toggle('active', isVisible);
    btn.setAttribute('aria-pressed', String(isVisible));
    btn.title = isVisible ? 'Hide Tasks panel' : 'Show Tasks panel';
    window.i18nManager?.updateDOM(btn);
  }

  static updateSideButton(left) {
    const button = document.getElementById('switchChatSideBtn');
    if (!button) return;
    button.title = left ? 'Dock to right side' : 'Dock to left side';
    button.querySelector('i').className = left ? 'fas fa-arrow-right' : 'fas fa-arrow-left';
    window.i18nManager?.updateDOM(button);
  }

  static showChatBox(chat) {
    return chat.setChatVisibility(true);
  }

  static hideChatBox(chat) {
    return chat.setChatVisibility(false);
  }

  static toggleChatMinimize() {
    const chatPanel = document.getElementById('llmChatPanel');
    const minimizeBtn = document.getElementById('minimizeChatBtn');

    if (chatPanel) {
      const isMinimized = chatPanel.classList.contains('minimized');
      const icon = minimizeBtn ? minimizeBtn.querySelector('i') : null;

      if (!isMinimized) {
        // Minimizing: just add class to shrink height, leave position alone
        chatPanel.classList.add('minimized');

        if (icon) {
          icon.className = 'fas fa-window-maximize';
          minimizeBtn.title = 'Expand window';
          window.i18nManager?.updateDOM(minimizeBtn);
        }
      } else {
        // Expanding: restore original height
        chatPanel.classList.remove('minimized');

        if (icon) {
          icon.className = 'fas fa-minus';
          minimizeBtn.title = 'Minimize window';
          window.i18nManager?.updateDOM(minimizeBtn);
        }
      }
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ChatPanelLayout;
} else {
  window.ChatPanelLayout = ChatPanelLayout;
}

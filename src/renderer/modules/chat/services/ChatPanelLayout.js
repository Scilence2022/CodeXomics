class ChatPanelLayout {
  /**
   * Calculate default right-bottom position
   */
  static getDefaultChatPosition() {
    const defaultSize = { width: 400, height: 600 };

    // Get the actual available viewport dimensions - use document.documentElement for better accuracy
    const viewportWidth = Math.max(document.documentElement.clientWidth || 0, window.innerWidth || 0);
    const viewportHeight = Math.max(document.documentElement.clientHeight || 0, window.innerHeight || 0);

    // Calculate bottom-right position
    const x = Math.max(20, viewportWidth - defaultSize.width - 20);
    const y = Math.max(20, viewportHeight - defaultSize.height - 20);

    console.log('Chat position calculation:', { viewportWidth, viewportHeight, x, y, defaultSize });

    return { x, y };
  }
  static getChatViewport() {
    return {
      width: Math.max(document.documentElement.clientWidth || 0, window.innerWidth || 0),
      height: Math.max(document.documentElement.clientHeight || 0, window.innerHeight || 0),
    };
  }
  static normalizeChatSize(chat, size, fallback = { width: 400, height: 600 }) {
    const viewport = chat.getChatViewport();
    const width = Number(size?.width);
    const height = Number(size?.height);
    const maxWidth = Math.max(320, viewport.width - 20);
    const maxHeight = Math.max(420, viewport.height - 20);

    return {
      width: Math.max(300, Math.min(Number.isFinite(width) ? width : fallback.width, maxWidth)),
      height: Math.max(400, Math.min(Number.isFinite(height) ? height : fallback.height, maxHeight)),
    };
  }
  static normalizeChatPosition(chat, position, size, fallback = chat.getDefaultChatPosition()) {
    const viewport = chat.getChatViewport();
    const rawX = Number(position?.x);
    const rawY = Number(position?.y);
    const x = Number.isFinite(rawX) ? rawX : fallback.x;
    const y = Number.isFinite(rawY) ? rawY : fallback.y;
    const maxLeft = Math.max(10, viewport.width - size.width - 10);
    const maxTop = Math.max(10, viewport.height - size.height - 10);

    return {
      x: Math.max(10, Math.min(x, maxLeft)),
      y: Math.max(10, Math.min(y, maxTop)),
    };
  }
  static ensureChatPanelInViewport(chat, chatPanel) {
    if (!chatPanel || chatPanel.classList.contains('docked')) return;

    const currentSize = {
      width: parseInt(chatPanel.style.width, 10),
      height: parseInt(chatPanel.style.height, 10),
    };
    const size = chat.normalizeChatSize(currentSize);
    const position = chat.normalizeChatPosition(
      {
        x: parseInt(chatPanel.style.left, 10),
        y: parseInt(chatPanel.style.top, 10),
      },
      size
    );

    chatPanel.style.left = position.x + 'px';
    chatPanel.style.top = position.y + 'px';
    chatPanel.style.width = size.width + 'px';
    chatPanel.style.height = size.height + 'px';
  }

  /**
   * Setup window resize handler to keep chat panel in bounds
   */
  static setupWindowResizeHandler(chat) {
    window.addEventListener('resize', () => {
      const chatPanel = document.getElementById('llmChatPanel');
      if (chatPanel) {
        // Use same viewport calculation as getDefaultChatPosition
        const viewportWidth = Math.max(document.documentElement.clientWidth || 0, window.innerWidth || 0);
        const viewportHeight = Math.max(document.documentElement.clientHeight || 0, window.innerHeight || 0);

        // Ensure chat panel stays within viewport bounds
        const currentLeft = parseInt(chatPanel.style.left, 10);
        const currentTop = parseInt(chatPanel.style.top, 10);
        const panelWidth = parseInt(chatPanel.style.width, 10);
        const panelHeight = parseInt(chatPanel.style.height, 10);

        const maxLeft = viewportWidth - panelWidth - 10;
        const maxTop = viewportHeight - panelHeight - 10;

        let needsUpdate = false;
        let newLeft = currentLeft;
        let newTop = currentTop;

        if (currentLeft > maxLeft) {
          newLeft = Math.max(10, maxLeft);
          needsUpdate = true;
        }

        if (currentTop > maxTop) {
          newTop = Math.max(10, maxTop);
          needsUpdate = true;
        }

        if (needsUpdate) {
          chatPanel.style.left = newLeft + 'px';
          chatPanel.style.top = newTop + 'px';
          chat.ensureChatPanelInViewport(chatPanel);
          console.log('Chat position adjusted on resize:', { newLeft, newTop });
        }
      }
    });
  }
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
          ipc
            .invoke('workspace-chat:get-state')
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

    const isDocked = chat.isDocked || chatPanel.classList.contains('docked');
    if (isDocked) {
      const dockContainer = document.getElementById('chatDockContainer');
      const dockSplitter = document.getElementById('chatDockSplitter');
      if (dockContainer) dockContainer.style.display = visible ? 'flex' : 'none';
      if (dockSplitter) dockSplitter.style.display = visible ? 'flex' : 'none';
      chat.notifyDockLayoutChanged('visibility');
    }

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

  /**
   * Toggle between docked and floating ChatBox states
   */
  static toggleDockState(chat) {
    if (chat.isDocked) {
      chat.undockChat();
    } else {
      chat.dockChat();
    }
  }

  static switchDockSide(chat) {
    if (!chat.isDocked) return chat.dockChat('left');

    const container = document.getElementById('chatDockContainer');
    const side = container.dataset.side === 'left' ? 'right' : 'left';
    ChatPanelLayout.applyDockSide(chat, container, side);
    chat.notifyDockLayoutChanged('dock side');
  }

  static applyDockSide(chat, container, side) {
    const left = side === 'left';
    container.dataset.side = left ? 'left' : 'right';
    chat.configManager.set('chat.dockSide', container.dataset.side);
    ChatPanelLayout.updateSideButton(left);
  }

  static updateSideButton(left) {
    const button = document.getElementById('switchChatSideBtn');
    if (!button) return;
    button.title = left ? 'Dock to right side' : 'Dock to left side';
    button.querySelector('i').className = left ? 'fas fa-arrow-right' : 'fas fa-arrow-left';
    window.i18nManager?.updateDOM(button);
  }

  static dockChat(chat, side = 'right') {
    const chatPanel = document.getElementById('llmChatPanel');
    const dockContainer = document.getElementById('chatDockContainer');
    const dockSplitter = document.getElementById('chatDockSplitter');
    const dockBtn = document.getElementById('dockChatBtn');

    if (!chatPanel || !dockContainer || !dockSplitter) return;

    // Save current floating position/size before docking
    chat.configManager.set('chat.floatingPosition', {
      x: parseInt(chatPanel.style.left) || 0,
      y: parseInt(chatPanel.style.top) || 0,
    });
    chat.configManager.set('chat.floatingSize', {
      width: parseInt(chatPanel.style.width) || 400,
      height: parseInt(chatPanel.style.height) || 600,
    });

    // If minimized, un-minimize first
    if (chatPanel.classList.contains('minimized')) {
      chatPanel.classList.remove('minimized');
    }

    // Move chat panel into dock container
    dockContainer.appendChild(chatPanel);
    ChatPanelLayout.applyDockSide(chat, dockContainer, side);

    // Add docked class and show container/splitter
    chatPanel.classList.add('docked');
    dockContainer.style.display = 'flex';
    dockSplitter.style.display = 'flex';

    // Ensure chat panel is visible
    chatPanel.style.display = 'flex';

    // Restore saved dock width
    const savedDockWidth = chat.configManager.get('chat.dockWidth', 400);
    dockContainer.style.width = savedDockWidth + 'px';

    // Update button icon and title
    if (dockBtn) {
      dockBtn.title = 'Undock to floating window';
      window.i18nManager?.updateDOM(dockBtn);
      dockBtn.innerHTML = '<i class="fas fa-window-restore"></i>';
    }

    // Hide the reset position button when docked (not meaningful)
    const resetBtn = document.getElementById('resetChatPositionBtn');
    if (resetBtn) resetBtn.style.display = 'none';

    chat.isDocked = true;
    chat.configManager.set('chat.docked', true);

    // Hide any dock indicator
    chat.hideDockIndicator();

    // Setup dock splitter dragging
    chat.setupDockSplitterDragging();

    chat.notifyDockLayoutChanged('dock');
  }

  /**
   * Undock the ChatBox back to floating mode
   */
  static undockChat(chat) {
    const chatPanel = document.getElementById('llmChatPanel');
    const dockContainer = document.getElementById('chatDockContainer');
    const dockSplitter = document.getElementById('chatDockSplitter');
    const dockBtn = document.getElementById('dockChatBtn');
    const appDiv = document.getElementById('app');

    if (!chatPanel || !dockContainer || !dockSplitter || !appDiv) return;

    // Save dock width for next time
    chat.configManager.set('chat.dockWidth', parseInt(dockContainer.style.width) || 400);

    // Move chat panel back to app root
    appDiv.appendChild(chatPanel);

    // Remove docked class and hide container/splitter
    chatPanel.classList.remove('docked');
    dockContainer.style.display = 'none';
    dockSplitter.style.display = 'none';

    // Restore floating position and size
    const savedPos = chat.configManager.get('chat.floatingPosition', chat.getDefaultChatPosition());
    const savedSize = chat.configManager.get('chat.floatingSize', { width: 400, height: 600 });

    chatPanel.style.left = savedPos.x + 'px';
    chatPanel.style.top = savedPos.y + 'px';
    chatPanel.style.width = savedSize.width + 'px';
    chatPanel.style.height = savedSize.height + 'px';

    // Ensure visibility
    chatPanel.style.display = 'flex';

    // Update button icon and title
    if (dockBtn) {
      dockBtn.title = 'Dock to right side';
      window.i18nManager?.updateDOM(dockBtn);
      dockBtn.innerHTML = '<i class="fas fa-columns"></i>';
    }

    // Show the reset position button again
    const resetBtn = document.getElementById('resetChatPositionBtn');
    if (resetBtn) resetBtn.style.display = '';

    ChatPanelLayout.updateSideButton(false);
    chat.isDocked = false;
    chat.configManager.set('chat.docked', false);

    // Hide any undock indicator
    chat.hideUndockIndicator();

    chat.notifyDockLayoutChanged('undock');
    console.log('ChatBox undocked to floating mode');
  }
  static notifyDockLayoutChanged(reason = 'dock-layout') {
    if (typeof window === 'undefined') return;

    window.setTimeout(() => {
      console.log(`🔄 ChatBox ${reason} changed viewport width; triggering adaptive track resize`);
      window.dispatchEvent(new Event('resize'));
    }, 50);
  }

  /**
   * Setup dock splitter dragging for resizable dock width
   */
  static setupDockSplitterDragging(chat) {
    const splitter = document.getElementById('chatDockSplitter');
    const dockContainer = document.getElementById('chatDockContainer');
    const mainContent = document.querySelector('.main-content');

    if (!splitter || !dockContainer || !mainContent) return;

    // Remove any existing listeners (in case called multiple times)
    const newSplitter = splitter.cloneNode(true);
    splitter.parentNode.replaceChild(newSplitter, splitter);

    let isResizing = false;
    let startX = 0;
    let startWidth = 0;

    const onMouseDown = e => {
      if (e.button !== 0) return;
      isResizing = true;
      startX = e.clientX;
      startWidth = parseInt(dockContainer.style.width) || dockContainer.offsetWidth;

      newSplitter.classList.add('resizing');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      e.preventDefault();
    };

    const onMouseMove = e => {
      if (!isResizing) return;

      const deltaX = dockContainer.dataset.side === 'left' ? e.clientX - startX : startX - e.clientX;
      let newWidth = startWidth + deltaX;

      // Enforce min/max
      const maxWidth = mainContent.offsetWidth * 0.5;
      newWidth = Math.max(280, Math.min(maxWidth, newWidth));

      dockContainer.style.width = newWidth + 'px';
    };

    const onMouseUp = () => {
      if (!isResizing) return;
      isResizing = false;

      newSplitter.classList.remove('resizing');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';

      // Save the new width
      const finalWidth = parseInt(dockContainer.style.width) || 400;
      chat.configManager.set('chat.dockWidth', finalWidth);
      chat.notifyDockLayoutChanged('dock splitter');
    };

    newSplitter.addEventListener('mousedown', onMouseDown);
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }

  /**
   * Force show the ChatBox interface
   */
  static showChatBox(chat) {
    const chatPanel = document.getElementById('llmChatPanel');
    if (chatPanel) {
      chat.setChatVisibility(true);
      chat.ensureChatPanelInViewport(chatPanel);
      console.log('ChatBox forced to visible');
    }
  }

  /**
   * Hide the ChatBox interface
   */
  static hideChatBox(chat) {
    const chatPanel = document.getElementById('llmChatPanel');
    if (chatPanel) {
      chat.setChatVisibility(false);
      console.log('ChatBox hidden');
    }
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

      // When minimizing/expanding, don't save position to avoid conflicts
      // Only save the minimized state preference if needed
    }
  }

  /**
   * Setup chat panel dragging functionality with drag-and-drop docking support
   */
  static setupChatDragging(chat) {
    if (!chat.services || !chat.services.ui) {
      console.error('[ChatManager] ui not initialized');
      return;
    }
    return chat.services.ui.setupChatDragging();
  }

  /**
   * Show visual indicator for docking zone
   */
  static showDockIndicator() {
    let indicator = document.getElementById('chatDockIndicator');
    if (!indicator) {
      indicator = document.createElement('div');
      indicator.id = 'chatDockIndicator';
      indicator.innerHTML = '<i class="fas fa-columns"></i><span>Dock Here</span>';
      document.body.appendChild(indicator);

      // Add styles
      indicator.style.cssText = `
        position: fixed;
        right: 20px;
        top: 50%;
        transform: translateY(-50%);
        background: rgba(13, 110, 253, 0.9);
        color: white;
        padding: 15px 20px;
        border-radius: 8px;
        display: flex;
        align-items: center;
        gap: 10px;
        font-size: 14px;
        font-weight: 500;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
        z-index: 10000;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.2s ease;
      `;
    }
    indicator.style.opacity = '1';
  }

  /**
   * Hide visual indicator for docking zone
   */
  static hideDockIndicator() {
    const indicator = document.getElementById('chatDockIndicator');
    if (indicator) {
      indicator.style.opacity = '0';
    }
  }

  /**
   * Show visual indicator for undocking
   */
  static showUndockIndicator() {
    let indicator = document.getElementById('chatUndockIndicator');
    if (!indicator) {
      indicator = document.createElement('div');
      indicator.id = 'chatUndockIndicator';
      indicator.innerHTML = '<i class="fas fa-window-restore"></i><span>Release to Undock</span>';
      document.body.appendChild(indicator);

      // Add styles
      indicator.style.cssText = `
        position: fixed;
        left: 50%;
        top: 50%;
        transform: translate(-50%, -50%);
        background: rgba(25, 135, 84, 0.9);
        color: white;
        padding: 15px 20px;
        border-radius: 8px;
        display: flex;
        align-items: center;
        gap: 10px;
        font-size: 14px;
        font-weight: 500;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
        z-index: 10000;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.2s ease;
      `;
    }
    indicator.style.opacity = '1';
  }

  /**
   * Hide visual indicator for undocking
   */
  static hideUndockIndicator() {
    const indicator = document.getElementById('chatUndockIndicator');
    if (indicator) {
      indicator.style.opacity = '0';
    }
  }

  /**
   * Setup chat panel resizing functionality
   */
  static setupChatResizing(chat) {
    const chatPanel = document.getElementById('llmChatPanel');
    const resizeHandles = chatPanel.querySelectorAll('.resize-handle');
    let isResizing = false;
    let resizeDirection = '';
    let startX;
    let startY;
    let startWidth;
    let startHeight;
    let startLeft;
    let startTop;

    resizeHandles.forEach(handle => {
      handle.addEventListener('mousedown', e => {
        isResizing = true;
        resizeDirection = handle.dataset.direction;
        startX = e.clientX;
        startY = e.clientY;
        startWidth = parseInt(window.getComputedStyle(chatPanel).width, 10);
        startHeight = parseInt(window.getComputedStyle(chatPanel).height, 10);
        startLeft = parseInt(window.getComputedStyle(chatPanel).left, 10);
        startTop = parseInt(window.getComputedStyle(chatPanel).top, 10);

        chatPanel.classList.add('resizing');
        document.body.style.userSelect = 'none';

        e.preventDefault();
        e.stopPropagation();
      });
    });

    document.addEventListener('mousemove', e => {
      if (!isResizing) return;

      const deltaX = e.clientX - startX;
      const deltaY = e.clientY - startY;

      let newWidth = startWidth;
      let newHeight = startHeight;
      let newLeft = startLeft;
      let newTop = startTop;

      // Apply resize based on direction
      if (resizeDirection.includes('e')) {
        newWidth = Math.max(300, startWidth + deltaX);
      }
      if (resizeDirection.includes('w')) {
        newWidth = Math.max(300, startWidth - deltaX);
        newLeft = startLeft + (startWidth - newWidth);
      }
      if (resizeDirection.includes('s')) {
        newHeight = Math.max(400, startHeight + deltaY);
      }
      if (resizeDirection.includes('n')) {
        newHeight = Math.max(400, startHeight - deltaY);
        newTop = startTop + (startHeight - newHeight);
      }

      // Constrain to viewport
      const maxLeft = window.innerWidth - newWidth;
      const maxTop = window.innerHeight - newHeight;

      newLeft = Math.max(0, Math.min(newLeft, maxLeft));
      newTop = Math.max(0, Math.min(newTop, maxTop));

      chatPanel.style.width = newWidth + 'px';
      chatPanel.style.height = newHeight + 'px';
      chatPanel.style.left = newLeft + 'px';
      chatPanel.style.top = newTop + 'px';
    });

    document.addEventListener('mouseup', () => {
      if (!isResizing) return;

      isResizing = false;
      resizeDirection = '';
      chatPanel.classList.remove('resizing');
      document.body.style.userSelect = '';

      // Save size and position
      chat.saveChatPosition();
      chat.saveChatSize();
    });
  }

  /**
   * Save chat panel position to config
   */
  static async saveChatPosition(chat) {
    try {
      const chatPanel = document.getElementById('llmChatPanel');
      const position = {
        x: parseInt(chatPanel.style.left, 10),
        y: parseInt(chatPanel.style.top, 10),
      };
      await chat.configManager.set('chat.position', position);
      await chat.configManager.saveConfig();
    } catch (error) {
      console.error('Error saving chat position:', error);
    }
  }

  /**
   * Save chat panel size to config
   */
  static async saveChatSize(chat) {
    try {
      const chatPanel = document.getElementById('llmChatPanel');
      const size = {
        width: parseInt(chatPanel.style.width, 10),
        height: parseInt(chatPanel.style.height, 10),
      };
      await chat.configManager.set('chat.size', size);
      await chat.configManager.saveConfig();
    } catch (error) {
      console.error('Error saving chat size:', error);
    }
  }

  /**
   * Reset chat panel to default position and size
   */
  static async resetChatPosition(chat) {
    try {
      const chatPanel = document.getElementById('llmChatPanel');
      const defaultSize = { width: 400, height: 600 };
      const defaultPosition = chat.getDefaultChatPosition();

      chatPanel.style.left = defaultPosition.x + 'px';
      chatPanel.style.top = defaultPosition.y + 'px';
      chatPanel.style.width = defaultSize.width + 'px';
      chatPanel.style.height = defaultSize.height + 'px';

      // Save to config
      await chat.configManager.set('chat.position', defaultPosition);
      await chat.configManager.set('chat.size', defaultSize);
      await chat.configManager.saveConfig();

      // Removed notification message as requested
    } catch (error) {
      console.error('Error resetting chat position:', error);
      // Only show error notifications, not success ones
      chat.showNotification('❌ Failed to reset chat position', 'error');
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ChatPanelLayout;
} else {
  window.ChatPanelLayout = ChatPanelLayout;
}

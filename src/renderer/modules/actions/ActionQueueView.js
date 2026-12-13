class ActionQueueView {
  /**
   * Show action list modal
   */
  static showActionList(manager) {
    // Enable Actions track if not already visible
    if (!manager.genomeBrowser.visibleTracks.has('actions')) {
      console.log('🎯 Enabling Actions track for Action List display');
      manager.genomeBrowser.enableActionsTrack();
    }

    manager.updateActionListUI();
    const modal = document.getElementById('actionListModal');
    if (modal) {
      // Reset drag position so modal re-centers on open
      if (window.modalDragManager) {
        window.modalDragManager.resetPosition('#actionListModal');
      }
      modal.classList.add('show');
    }
  }

  /**
   * Close action list modal
   */
  static closeActionList() {
    const modal = document.getElementById('actionListModal');
    if (modal) {
      modal.classList.remove('show');
    }
  }

  /**
   * Update action list UI with history support
   */
  static updateActionListUI(manager) {
    const content = document.getElementById('actionListContent');

    if (!content) return;

    let html = '';

    // Render active actions
    if (manager.actions.length === 0) {
      html += `
                <div class="empty-actions-message">
                    <i class="fas fa-inbox"></i>
                    <p>No sequence operations queued</p>
                    <small>Use the Sequence Editing menu to queue operations</small>
                </div>
            `;
    } else {
      html += '<div class="action-section">';
      html += '<h4 class="section-title"><i class="fas fa-tasks"></i> Queued Operations</h4>';
      html += manager.actions.map((action, index) => manager.renderActionItem(action, index)).join('');
      html += '</div>';
    }

    // Render history (if enabled)
    if (manager.historyConfig.showHistory && manager.actionHistory.length > 0) {
      html += '<div class="action-section history-section">';
      html += `
                <h4 class="section-title">
                    <i class="fas fa-history"></i>
                    Execution History (${manager.actionHistory.length})
                    <button class="btn btn-sm btn-secondary" onclick="actionManager.clearHistory()" title="Clear History">
                        <i class="fas fa-trash"></i> Clear
                    </button>
                </h4>
            `;
      html += manager.actionHistory.map(entry => manager.renderHistoryEntry(entry)).join('');
      html += '</div>';
    }

    // Add history toggle button
    if (manager.actionHistory.length > 0) {
      const toggleText = manager.historyConfig.showHistory ? 'Hide History' : 'Show History';
      const toggleIcon = manager.historyConfig.showHistory ? 'eye-slash' : 'eye';
      html += `
                <div class="action-controls-footer">
                    <button class="btn btn-secondary" onclick="actionManager.toggleHistoryDisplay()">
                        <i class="fas fa-${toggleIcon}"></i> ${toggleText} (${manager.actionHistory.length})
                    </button>
                </div>
            `;
    }

    content.innerHTML = html;

    // Add event listeners for action controls
    manager.actions.forEach(action => {
      const removeBtn = document.getElementById(`remove-${action.id}`);
      removeBtn?.addEventListener('click', () => manager.removeAction(action.id));
    });

    // Add event listeners for history controls
    manager.actionHistory.forEach(entry => {
      const reopenBtn = document.getElementById(`reopen-${entry.id}`);
      reopenBtn?.addEventListener('click', () => manager.reopenFromHistory(entry.id));
    });
  }

  /**
   * Render history entry
   *
   * @param {Object} entry - History entry
   * @returns {string} HTML string
   * @private
   */
  static renderHistoryEntry(manager, entry) {
    const timestamp = new Date(entry.timestamp).toLocaleString();
    const completedCount = entry.stats.completed;
    const failedCount = entry.stats.failed;
    const totalCount = entry.stats.total;

    return `
            <div class="history-entry" data-history-id="${entry.id}">
                <div class="history-header">
                    <div class="history-timestamp">
                        <i class="fas fa-clock"></i> ${timestamp}
                    </div>
                    <div class="history-stats">
                        <span class="badge badge-success">${completedCount} completed</span>
                        ${failedCount > 0 ? `<span class="badge badge-danger">${failedCount} failed</span>` : ''}
                        <span class="badge badge-secondary">${totalCount} total</span>
                    </div>
                </div>
                <div class="history-actions-preview">
                    ${entry.actions
                      .slice(0, 3)
                      .map(
                        a => `
                        <div class="history-action-item">
                            <span class="action-type-badge">${manager.escapeQueueText(a.type.replace('_', ' '))}</span>
                            <span class="action-target">${manager.escapeQueueText(a.target)}</span>
                        </div>
                    `
                      )
                      .join('')}
                    ${entry.actions.length > 3 ? `<div class="more-actions">... and ${entry.actions.length - 3} more</div>` : ''}
                </div>
                <div class="history-controls">
                    ${
                      entry.canReopen
                        ? `
                        <button id="reopen-${entry.id}" class="btn btn-sm btn-primary" title="Restore original operations to the edit queue">
                            <i class="fas fa-redo"></i> Reopen
                        </button>
                    `
                        : ''
                    }
                    <span class="history-note">
                        <i class="fas fa-info-circle"></i>
                        Restore the operations to the queue to run them again
                    </span>
                </div>
            </div>
        `;
  }
  static escapeQueueText(value) {
    const element = document.createElement('span');
    element.textContent = value;
    return element.innerHTML;
  }

  /**
   * Render single action item
   */
  static renderActionItem(manager, action, index) {
    const statusClass = Object.values(manager.STATUS).includes(action.status) ? action.status : manager.STATUS.PENDING;
    const id = Number(action.id);
    const typeDisplay = manager.escapeQueueText(action.type.replace('_', ' ').replace(/\b\w/g, l => l.toUpperCase()));

    return `
            <div class="action-item ${statusClass}" data-action-id="${id}">
                <div class="action-order">${index + 1}</div>
                <div class="action-type">${typeDisplay}</div>
                <div class="action-target">${manager.escapeQueueText(action.target)}</div>
                <div class="action-details">${manager.escapeQueueText(action.details)}</div>
                <div class="action-status">
                    <span class="status-badge ${statusClass}">${statusClass}</span>
                    ${
                      action.status === manager.STATUS.FAILED && action.failureReason
                        ? `<div class="failure-reason">⚠️ ${manager.escapeQueueText(action.failureReason)}</div>`
                        : ''
                    }
                </div>
                <div class="action-controls">
                    <button id="remove-${id}" class="btn btn-sm btn-warning" title="Remove">
                        <i class="fas fa-trash"></i>
                    </button>
                </div>
            </div>
        `;
  }

  /**
   * Update statistics display
   */
  static updateStats(manager) {
    const actionCountElem = document.getElementById('actionCount');
    const estimatedTimeElem = document.getElementById('estimatedTime');

    if (actionCountElem) {
      const activeCount = manager.actions.length;
      const historyCount = manager.actionHistory.length;
      actionCountElem.textContent = activeCount;

      // Add history count if available
      if (historyCount > 0) {
        actionCountElem.title = `Active: ${activeCount}, History: ${historyCount}`;
      }
    }

    if (estimatedTimeElem) {
      const estimatedTime = manager.actions
        .filter(action => action.status === manager.STATUS.PENDING)
        .reduce((total, action) => total + action.estimatedTime, 0);

      estimatedTimeElem.textContent = `${(estimatedTime / 1000).toFixed(1)}s`;
    }
  }

  /**
   * Estimate action execution time
   */
  static estimateActionTime(manager, type) {
    const estimates = {
      [manager.ACTION_TYPES.COPY_SEQUENCE]: 500,
      [manager.ACTION_TYPES.CUT_SEQUENCE]: 750,
      [manager.ACTION_TYPES.PASTE_SEQUENCE]: 1000,
      [manager.ACTION_TYPES.DELETE_SEQUENCE]: 600,
      [manager.ACTION_TYPES.INSERT_SEQUENCE]: 800,
      [manager.ACTION_TYPES.REPLACE_SEQUENCE]: 900,
      [manager.ACTION_TYPES.SEQUENCE_EDIT]: 1500,
    };

    return estimates[type] || 500;
  }

  /**
   * Remove action from queue
   */
  static removeAction(manager, actionId) {
    manager.actions = manager.actions.filter(action => action.id !== actionId);
    manager.updateActionListUI();
    manager.updateStats();

    // Notify actions track to update
    manager.notifyActionsTrackUpdate();
  }

  /**
   * Clear all actions
   * @param {Object} options - Options for clearing actions
   * @param {boolean} options.forced - Whether to force clear without confirmation
   * @returns {Object} - Result of the operation
   */
  static clearAllActionsUI(manager, options = {}) {
    const { forced = false } = options;

    if (manager.actions.length === 0) {
      manager.genomeBrowser.showNotification('No actions to clear', 'info');
      return { success: true, message: 'No actions to clear' };
    }

    let shouldClear = forced;

    if (!forced) {
      shouldClear = confirm('Are you sure you want to clear the edit queue?');
    }

    if (shouldClear) {
      manager.actions = [];
      manager.updateActionListUI();
      manager.updateStats();

      // Notify actions track to update
      manager.notifyActionsTrackUpdate();

      manager.genomeBrowser.showNotification('Edit queue cleared', 'success');
      return { success: true, message: 'Edit queue cleared' };
    }

    return { success: false, message: 'Action clearing cancelled by user' };
  }

  /**
   * Export actions to file
   */
  static exportActions(manager) {
    if (manager.actions.length === 0) {
      manager.genomeBrowser.showNotification('The edit queue is empty', 'info');
      return;
    }

    const exportData = {
      version: '1.0',
      timestamp: new Date().toISOString(),
      actions: manager.actions,
      clipboard: manager.clipboard,
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `genome-actions-${new Date().getTime()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    manager.genomeBrowser.showNotification('Edit queue exported', 'success');
  }

  /**
   * Import actions from file
   */
  static importActions(manager) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';

    input.onchange = event => {
      const file = event.target.files[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = e => {
        try {
          const importData = JSON.parse(e.target.result);

          if (
            !Array.isArray(importData.actions) ||
            importData.actions.some(
              action =>
                !action ||
                !Object.values(manager.ACTION_TYPES).includes(action.type) ||
                typeof action.target !== 'string' ||
                typeof action.details !== 'string' ||
                !manager.getActionCoordinates(action)
            )
          ) {
            throw new Error('Invalid action file format');
          }

          // Import actions
          importData.actions.forEach(action => {
            action.id = manager.nextActionId++;
            action.status = manager.STATUS.PENDING;
            action.genomeSource ??= manager.getCurrentGenomeSource();
          });

          manager.actions.push(...importData.actions);

          // Import clipboard if available
          if (importData.clipboard) {
            manager.clipboard = importData.clipboard;
          }

          manager.updateActionListUI();
          manager.updateStats();

          // Notify actions track to update
          manager.notifyActionsTrackUpdate();

          manager.genomeBrowser.showNotification(
            `${importData.actions.length} sequence operations imported`,
            'success'
          );
        } catch (error) {
          console.error('Error importing actions:', error);
          manager.genomeBrowser.showNotification('Error importing actions file', 'error');
        }
      };

      reader.readAsText(file);
    };

    input.click();
  }

  /**
   * Execute single action
   */
  /**
   * Execute single action (DEPRECATED - use executeAllActions instead)
   *
   * @deprecated Single action execution bypasses proper data protection
   * @param {number} actionId - Action ID
   */
  static async executeSingleAction(manager, actionId) {
    console.warn('[DEPRECATED] executeSingleAction() is deprecated');
    console.warn('Use executeAllActions() to ensure proper data protection');

    const action = manager.actions.find(a => a.id === actionId);
    if (!action) return;

    if (action.status !== manager.STATUS.PENDING) {
      manager.genomeBrowser.showNotification('Action is not in pending state', 'warning');
      return;
    }

    // Redirect to executeAllActions for proper data protection
    manager.genomeBrowser.showNotification('Use Run Edit Queue to execute queued operations.', 'warning');

    console.log('🚫 [ActionManager] Single action execution blocked - use executeAllActions() instead');
  }

  /**
   * Show execution progress
   */
  static showExecutionProgress(current, total) {
    let progressDiv = document.getElementById('actionProgress');

    if (!progressDiv) {
      progressDiv = document.createElement('div');
      progressDiv.id = 'actionProgress';
      progressDiv.className = 'action-progress';
      document.body.appendChild(progressDiv);
    }

    const percentage = Math.round((current / total) * 100);

    progressDiv.innerHTML = `
            <div class="action-progress-title">
                <i class="fas fa-cogs"></i>
                Executing Actions
            </div>
            <div class="action-progress-details">
                ${current} of ${total} actions completed
            </div>
            <div class="action-progress-bar">
                <div class="action-progress-fill" style="width: ${percentage}%"></div>
            </div>
        `;
  }

  /**
   * Hide execution progress
   */
  static hideExecutionProgress() {
    const progressDiv = document.getElementById('actionProgress');
    if (progressDiv) {
      progressDiv.remove();
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ActionQueueView;
} else {
  window.ActionQueueView = ActionQueueView;
}

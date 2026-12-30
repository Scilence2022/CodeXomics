class ActionHistory {
  /**
   * Move completed/failed actions to history
   *
   * @param {Array<Object>} actionsToArchive - Actions to move to history
   * @returns {number} Number of actions archived
   */
  static archiveActions(manager, actionsToArchive, queuedActions = actionsToArchive) {
    if (!actionsToArchive || actionsToArchive.length === 0) {
      return 0;
    }

    // Create history entry with metadata
    const historyEntry = {
      id: `history_${Date.now()}`,
      timestamp: new Date(),
      executionId: actionsToArchive[0]?.metadata?.executionId || `exec_${Date.now()}`,
      actions: JSON.parse(JSON.stringify(actionsToArchive)),
      queuedActions: JSON.parse(JSON.stringify(queuedActions)),
      stats: {
        total: actionsToArchive.length,
        completed: actionsToArchive.filter(a => a.status === manager.STATUS.COMPLETED).length,
        failed: actionsToArchive.filter(a => a.status === manager.STATUS.FAILED).length,
      },
      canReopen: true,
      canExecute: false, // Restore the operations to the queue to run them again
    };

    // Add to history
    manager.actionHistory.unshift(historyEntry);

    // Enforce max history size
    if (manager.actionHistory.length > manager.historyConfig.maxHistorySize) {
      manager.actionHistory = manager.actionHistory.slice(0, manager.historyConfig.maxHistorySize);
    }

    // Remove from active queue
    const archivedActions = new Set(queuedActions);
    manager.actions = manager.actions.filter(action => !archivedActions.has(action));

    console.log(`📦 [ActionManager] Archived ${actionsToArchive.length} actions to history`);
    console.log(`📊 [ActionManager] History size: ${manager.actionHistory.length} entries`);

    return actionsToArchive.length;
  }

  /**
   * Restore actions from history to active queue
   *
   * @param {string} historyId - History entry ID
   * @returns {boolean} Success status
   */
  static reopenFromHistory(manager, historyId) {
    const historyEntry = manager.actionHistory.find(h => h.id === historyId);

    if (!historyEntry) {
      console.error(`❌ [ActionManager] History entry ${historyId} not found`);
      return false;
    }

    if (!historyEntry.canReopen) {
      console.warn(`⚠️ [ActionManager] History entry ${historyId} cannot be reopened`);
      return false;
    }

    // Restore actions as PENDING (reset status)
    const restoredActions = historyEntry.queuedActions.map(action => ({
      ...JSON.parse(JSON.stringify(action)),
      id: manager.nextActionId++, // New ID
      status: manager.STATUS.PENDING, // Reset to pending
      timestamp: new Date(), // New timestamp
      executionStart: null,
      executionEnd: null,
      actualTime: null,
      result: null,
      error: null,
      metadata: {
        ...action.metadata,
        restoredFrom: historyId,
        originalExecutionId: historyEntry.executionId,
      },
    }));

    // Add to active queue
    if (manager.queueWriteConflict?.() || restoredActions.some(row =>
        row.genomeSource && row.genomeSource !== manager.getCurrentGenomeSource())) {
      manager.genomeBrowser.showNotification('Cannot reopen this plan against the current document.', 'warning');
      return false;
    }
    manager.validateQueueGroups?.([...manager.actions, ...restoredActions]);
    manager.actions.push(...restoredActions);

    console.log(`🔄 [ActionManager] Restored ${restoredActions.length} actions from history ${historyId}`);

    // Update UI
    manager.updateActionListUI();
    manager.updateStats();
    manager.notifyActionsTrackUpdate();

    manager.genomeBrowser.showNotification(`Restored ${restoredActions.length} actions from history`, 'success');

    return true;
  }

  /**
   * Toggle history visibility in UI
   *
   * @param {boolean} [show] - Force show/hide, or toggle if undefined
   */
  static toggleHistoryDisplay(manager, show) {
    if (show === undefined) {
      manager.historyConfig.showHistory = !manager.historyConfig.showHistory;
    } else {
      manager.historyConfig.showHistory = show;
    }

    console.log(`👁️ [ActionManager] History display: ${manager.historyConfig.showHistory ? 'ON' : 'OFF'}`);

    // Update UI
    manager.updateActionListUI();

    return manager.historyConfig.showHistory;
  }

  /**
   * Clear action history
   *
   * @param {boolean} confirm - Skip confirmation if true
   */
  static clearHistory(manager, confirm = false) {
    if (!confirm && !window.confirm('Clear all action history? This cannot be undone.')) {
      return false;
    }

    const count = manager.actionHistory.length;
    manager.actionHistory = [];

    console.log(`🗑️ [ActionManager] Cleared ${count} history entries`);

    manager.updateActionListUI();
    manager.genomeBrowser.showNotification(`Cleared ${count} history entries`, 'success');

    return true;
  }

  /**
   * Get history entry details
   *
   * @param {string} historyId - History entry ID
   * @returns {Object|null} History entry or null
   */
  static getHistoryEntry(manager, historyId) {
    return manager.actionHistory.find(h => h.id === historyId) || null;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ActionHistory;
} else {
  window.ActionHistory = ActionHistory;
}

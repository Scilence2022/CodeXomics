class ActionConflicts {
  /**
   * Check for conflicts between pending actions
   */
  static checkActionConflicts(manager, pendingActions) {
    console.log(`🔍 [ActionManager] Checking for conflicts in ${pendingActions.length} pending actions`);

    const conflicts = [];
    const actionPositions = new Map(); // chromosome -> array of {action, start, end}

    // Parse action positions and group by chromosome
    for (const action of pendingActions) {
      const position = manager.parseActionPosition(action);
      if (!position) continue;

      const { chromosome, start, end } = position;
      if (!actionPositions.has(chromosome)) {
        actionPositions.set(chromosome, []);
      }

      actionPositions.get(chromosome).push({
        action,
        start,
        end,
        type: action.type,
      });
    }

    // Check for overlaps within each chromosome
    for (const [chromosome, actions] of actionPositions) {
      // Sort by start position
      actions.sort((a, b) => a.start - b.start);

      for (let i = 0; i < actions.length; i++) {
        for (let j = i + 1; j < actions.length; j++) {
          const action1 = actions[i];
          const action2 = actions[j];

          // Check if actions overlap
          if (manager.actionsOverlap(action1, action2)) {
            const conflict = {
              type: 'position_overlap',
              chromosome,
              action1: action1.action,
              action2: action2.action,
              overlapStart: Math.max(action1.start, action2.start),
              overlapEnd: Math.min(action1.end, action2.end),
              severity: manager.calculateConflictSeverity(action1, action2),
              description: manager.generateConflictDescription(action1, action2),
            };

            conflicts.push(conflict);
            console.warn(
              `⚠️ [ActionManager] Conflict detected: ${action1.action.type} vs ${action2.action.type} at ${chromosome}:${conflict.overlapStart}-${conflict.overlapEnd}`
            );
          }
        }
      }
    }

    return {
      hasConflicts: conflicts.length > 0,
      conflicts,
      totalActions: pendingActions.length,
      affectedChromosomes: Array.from(actionPositions.keys()),
    };
  }

  /**
   * Parse action position from target string
   */
  static parseActionPosition(manager, action) {
    return manager.getActionCoordinates(action);
  }

  /**
   * Check if two actions overlap in position
   */
  static actionsOverlap(action1, action2) {
    // Genomic coordinates are 1-based and inclusive.
    return action1.start <= action2.end && action2.start <= action1.end;
  }

  /**
   * Calculate conflict severity
   */
  static calculateConflictSeverity(manager, action1, action2) {
    const types = [action1.type, action2.type];

    // High severity: delete vs any other operation
    if (types.includes(manager.ACTION_TYPES.DELETE_SEQUENCE) || types.includes(manager.ACTION_TYPES.CUT_SEQUENCE)) {
      return 'high';
    }

    // Medium severity: replace vs insert/paste
    if (
      types.includes(manager.ACTION_TYPES.REPLACE_SEQUENCE) &&
      (types.includes(manager.ACTION_TYPES.INSERT_SEQUENCE) || types.includes(manager.ACTION_TYPES.PASTE_SEQUENCE))
    ) {
      return 'medium';
    }

    // Low severity: insert/paste operations
    if (types.includes(manager.ACTION_TYPES.INSERT_SEQUENCE) || types.includes(manager.ACTION_TYPES.PASTE_SEQUENCE)) {
      return 'low';
    }

    return 'medium';
  }

  /**
   * Generate human-readable conflict description
   */
  static generateConflictDescription(action1, action2) {
    const type1 = action1.type.replace('_', ' ').toLowerCase();
    const type2 = action2.type.replace('_', ' ').toLowerCase();
    const overlap = Math.min(action1.end, action2.end) - Math.max(action1.start, action2.start) + 1;

    return `${type1} action overlaps with ${type2} action by ${overlap} base pairs`;
  }

  /**
   * Highlight conflicting actions in the UI
   */
  static highlightConflictingActions(conflicts) {
    console.log(`🎨 [ActionManager] Highlighting ${conflicts.length} conflicting actions`);

    // Remove existing conflict highlights
    document.querySelectorAll('.action-item.conflict-highlight').forEach(el => {
      el.classList.remove('conflict-highlight');
    });

    // Highlight conflicting actions
    const conflictingActionIds = new Set();
    conflicts.forEach(conflict => {
      conflictingActionIds.add(conflict.action1.id);
      conflictingActionIds.add(conflict.action2.id);
    });

    conflictingActionIds.forEach(actionId => {
      const actionElement = document.querySelector(`[data-action-id="${actionId}"]`);
      if (actionElement) {
        actionElement.classList.add('conflict-highlight');
      }
    });
  }

  /**
   * Show conflict resolution dialog
   */
  static async showConflictResolutionDialog(manager, conflictAnalysis) {
    return new Promise(resolve => {
      const dialog = document.createElement('div');
      dialog.className = 'modal fade show';
      dialog.style.display = 'block';
      dialog.innerHTML = `
                <div class="modal-dialog modal-lg">
                    <div class="modal-content">
                        <div class="modal-header bg-warning text-dark">
                            <h5 class="modal-title">
                                <i class="fas fa-exclamation-triangle"></i>
                                Action Conflicts Detected
                            </h5>
                            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                        </div>
                        <div class="modal-body">
                            <div class="alert alert-warning">
                                <strong>Warning:</strong> ${conflictAnalysis.conflicts.length} conflicts detected between actions that have overlapping positions.
                            </div>

                            <div class="conflict-list">
                                ${conflictAnalysis.conflicts
                                  .map(
                                    (conflict, index) => `
                                    <div class="conflict-item border rounded p-3 mb-2">
                                        <div class="d-flex justify-content-between align-items-start">
                                            <div>
                                                <h6 class="mb-1">Conflict ${index + 1}</h6>
                                                <p class="mb-1 text-muted">${manager.escapeQueueText(conflict.description)}</p>
                                                <small class="text-muted">
                                                    Chromosome: ${manager.escapeQueueText(conflict.chromosome)} |
                                                    Overlap: ${conflict.overlapStart}-${conflict.overlapEnd} |
                                                    Severity: <span class="badge bg-${conflict.severity === 'high' ? 'danger' : conflict.severity === 'medium' ? 'warning' : 'info'}">${conflict.severity}</span>
                                                </small>
                                            </div>
                                        </div>
                                    </div>
                                `
                                  )
                                  .join('')}
                            </div>

                            <div class="mt-3">
                                <h6>Resolution Options:</h6>
                                <ul>
                                    <li><strong>Proceed anyway:</strong> Execute actions in order, some may fail or produce unexpected results</li>
                                    <li><strong>Cancel:</strong> Stop execution and manually resolve conflicts</li>
                                </ul>
                            </div>
                        </div>
                        <div class="modal-footer">
                            <button type="button" class="btn btn-secondary action-conflict-cancel" data-bs-dismiss="modal">
                                <i class="fas fa-times"></i> Cancel Execution
                            </button>
                            <button type="button" class="btn btn-warning action-conflict-proceed" data-bs-dismiss="modal">
                                <i class="fas fa-play"></i> Proceed Anyway
                            </button>
                        </div>
                    </div>
                </div>
            `;

      document.body.appendChild(dialog);

      let resolved = false;
      const finish = shouldProceed => {
        if (resolved) {
          return;
        }
        resolved = true;
        dialog.remove();
        resolve(shouldProceed);
      };

      dialog.querySelector('.action-conflict-cancel')?.addEventListener('click', () => finish(false));
      dialog.querySelector('.action-conflict-proceed')?.addEventListener('click', () => finish(true));

      // Auto-remove after 30 seconds if no response
      setTimeout(() => {
        finish(false);
      }, 30000);
    });
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ActionConflicts;
} else {
  window.ActionConflicts = ActionConflicts;
}

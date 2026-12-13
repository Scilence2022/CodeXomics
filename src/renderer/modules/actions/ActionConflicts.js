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
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ActionConflicts;
} else {
  window.ActionConflicts = ActionConflicts;
}

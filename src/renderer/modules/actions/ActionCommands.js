class ActionCommands {
  // =================================================================
  // FUNCTION CALL WRAPPERS FOR AI INTEGRATION
  // =================================================================

  /**
   * Get all available action functions for AI integration
   */
  static getAvailableActionFunctions() {
    return {
      // Copy sequence function
      copySequence: {
        name: 'copySequence',
        description: 'Copy a sequence region to clipboard',
        parameters: {
          type: 'object',
          properties: {
            chromosome: { type: 'string', description: 'Chromosome identifier' },
            start: { type: 'number', description: 'Start position (1-based)' },
            end: { type: 'number', description: 'End position (1-based)' },
            strand: { type: 'string', enum: ['+', '-'], description: 'Strand direction', default: '+' },
          },
          required: ['chromosome', 'start', 'end'],
        },
      },

      // Cut sequence function
      cutSequence: {
        name: 'cutSequence',
        description: 'Cut a sequence region and store in clipboard',
        parameters: {
          type: 'object',
          properties: {
            chromosome: { type: 'string', description: 'Chromosome identifier' },
            start: { type: 'number', description: 'Start position (1-based)' },
            end: { type: 'number', description: 'End position (1-based)' },
            strand: { type: 'string', enum: ['+', '-'], description: 'Strand direction', default: '+' },
          },
          required: ['chromosome', 'start', 'end'],
        },
      },

      // Paste sequence function
      pasteSequence: {
        name: 'pasteSequence',
        description:
          'Paste sequence from clipboard at specified position, optionally reverse-complementing the pasted sequence first',
        parameters: {
          type: 'object',
          properties: {
            chromosome: { type: 'string', description: 'Chromosome identifier' },
            position: { type: 'number', description: 'Insert position (1-based)' },
            reverse_complement: {
              type: 'boolean',
              description: 'When true, reverse-complement the clipboard sequence before pasting',
              default: false,
            },
            reverseComplement: {
              type: 'boolean',
              description: 'Alias for reverse_complement',
              default: false,
            },
          },
          required: ['chromosome', 'position'],
        },
      },

      // Delete sequence function
      deleteSequence: {
        name: 'deleteSequence',
        description: 'Delete a sequence region',
        parameters: {
          type: 'object',
          properties: {
            chromosome: { type: 'string', description: 'Chromosome identifier' },
            start: { type: 'number', description: 'Start position (1-based)' },
            end: { type: 'number', description: 'End position (1-based)' },
            strand: { type: 'string', enum: ['+', '-'], description: 'Strand direction', default: '+' },
          },
          required: ['chromosome', 'start', 'end'],
        },
      },

      // Insert sequence function
      insertSequence: {
        name: 'insertSequence',
        description:
          'Insert sequence at specified position, optionally reverse-complementing the provided sequence first',
        parameters: {
          type: 'object',
          properties: {
            chromosome: { type: 'string', description: 'Chromosome identifier' },
            position: { type: 'number', description: 'Insert position (1-based)' },
            sequence: { type: 'string', description: 'Sequence to insert' },
            reverse_complement: {
              type: 'boolean',
              description: 'When true, reverse-complement the provided sequence before inserting',
              default: false,
            },
            reverseComplement: {
              type: 'boolean',
              description: 'Alias for reverse_complement',
              default: false,
            },
          },
          required: ['chromosome', 'position', 'sequence'],
        },
      },

      // Replace sequence function
      replaceSequence: {
        name: 'replaceSequence',
        description: 'Replace sequence in specified region',
        parameters: {
          type: 'object',
          properties: {
            chromosome: { type: 'string', description: 'Chromosome identifier' },
            start: { type: 'number', description: 'Start position (1-based)' },
            end: { type: 'number', description: 'End position (1-based)' },
            sequence: { type: 'string', description: 'Replacement sequence' },
            strand: { type: 'string', enum: ['+', '-'], description: 'Strand direction', default: '+' },
          },
          required: ['chromosome', 'start', 'end', 'sequence'],
        },
      },

      // Get action list function
      getActionList: {
        name: 'getActionList',
        description: 'Get current list of pending and completed actions',
        parameters: {
          type: 'object',
          properties: {
            status: {
              type: 'string',
              enum: ['pending', 'completed', 'failed', 'all'],
              description: 'Filter by status',
              default: 'all',
            },
          },
        },
      },

      // Execute actions function
      executeActions: {
        name: 'executeActions',
        description: 'Request human approval for the entire pending edit queue and export a new GenBank file.',
        parameters: {
          type: 'object',
          properties: {
            auto_save: {
              type: 'boolean',
              description: 'Choose the output destination automatically. Human approval is still required.',
              default: false,
            },
            filename: {
              type: 'string',
              description:
                'Output file path for the generated GenBank file. Supports absolute paths (e.g., "/Users/user/output/modified_genome.gbk") or relative paths (resolved against CWD). Only effective when auto_save is true.',
            },
            confirm: {
              type: 'boolean',
              description: 'Deprecated. Execution always requires interactive human approval, including conflicts.',
              default: false,
            },
          },
        },
      },

      // Clear actions function
      clearActions: {
        name: 'clearActions',
        description: 'Clear all actions from the queue',
        parameters: {
          type: 'object',
          properties: {
            status: {
              type: 'string',
              enum: ['pending', 'completed', 'failed', 'all'],
              description: 'Clear actions by status',
              default: 'all',
            },
            forced: {
              type: 'boolean',
              description: 'Whether to force clear, skip confirmation prompt',
              default: false,
            },
          },
        },
      },

      // Get clipboard content function
      getClipboardContent: {
        name: 'getClipboardContent',
        description: 'Get current clipboard content',
        parameters: {
          type: 'object',
          properties: {},
        },
      },

      // Open new view function - ADDED FOR AI INTEGRATION
      openNewView: {
        name: 'openNewView',
        description: 'Open a new view window for parallel genome analysis',
        parameters: {
          type: 'object',
          properties: {
            chromosome: { type: 'string', description: 'Chromosome name (optional)' },
            start: { type: 'number', description: 'Start position (optional)' },
            end: { type: 'number', description: 'End position (optional)' },
            position: {
              type: 'number',
              description: 'Center position (creates 2000bp range if start/end not provided)',
            },
            geneName: { type: 'string', description: 'Gene name to open view for (searches and focuses on gene)' },
            title: { type: 'string', description: 'Custom title for the new view (optional)' },
          },
        },
      },

      // Switch to view function - ADDED FOR AI INTEGRATION
      switchToView: {
        name: 'switchToView',
        description: 'Switch to a specific view by ID, name, or index',
        parameters: {
          type: 'object',
          properties: {
            view_id: { type: 'string', description: 'Specific view ID to switch to' },
            view_name: { type: 'string', description: 'View name/title to search for and switch to' },
            view_index: { type: 'number', description: 'View index (0-based) to switch to' },
          },
        },
      },
    };
  }

  /**
   * Execute action function by name
   */
  static async executeActionFunction(manager, functionName, parameters = {}) {
    console.log(`🔧 [ActionManager] Executing action function: ${functionName}`, parameters);

    try {
      switch (functionName) {
        case 'copySequence':
        case 'copy_sequence':
          return await manager.functionCopySequence(parameters);

        case 'cutSequence':
        case 'cut_sequence':
          return await manager.functionCutSequence(parameters);

        case 'pasteSequence':
        case 'paste_sequence':
          return await manager.functionPasteSequence(parameters);

        case 'deleteSequence':
        case 'delete_sequence':
          return await manager.functionDeleteSequence(parameters);

        case 'insertSequence':
        case 'insert_sequence':
          return await manager.functionInsertSequence(parameters);

        case 'replaceSequence':
        case 'replace_sequence':
          return await manager.functionReplaceSequence(parameters);

        case 'getActionList':
        case 'get_action_list':
          return manager.functionGetActionList(parameters);

        case 'showActionList':
        case 'show_action_list':
          return manager.functionShowActionList(parameters);

        case 'executeActions':
        case 'execute_actions':
          return await manager.functionExecuteActions(parameters);

        case 'clearActions':
        case 'clear_actions':
          return manager.functionClearActions(parameters);

        case 'getClipboardContent':
        case 'get_clipboard_content':
          return manager.functionGetClipboardContent(parameters);

        case 'openNewView':
        case 'open_new_view':
          return await manager.functionOpenNewView(parameters);

        case 'switchToView':
        case 'switch_to_view':
          return await manager.functionSwitchToView(parameters);

        default:
          throw new Error(`Unknown action function: ${functionName}`);
      }
    } catch (error) {
      console.error(`❌ [ActionManager] Function ${functionName} failed:`, error);
      throw error;
    }
  }

  // =================================================================
  // FUNCTION IMPLEMENTATIONS
  // =================================================================
  static async functionCopySequence(manager, params) {
    const conflict = manager.queueWriteConflict?.();
    if (conflict) return { success: false, error: conflict };
    const { chromosome, start, end, strand = '+' } = params;

    const region = manager.validateRegionParameters(chromosome, start, end, strand);
    const target = `${region.chromosome}:${region.start}-${region.end}(${region.strand})`;
    const sequence = await manager.setClipboardFromRegion(
      'copy',
      region.chromosome,
      region.start,
      region.end,
      region.strand,
      target
    );

    // Create action
    const action = manager.createAction(
      manager.ACTION_TYPES.COPY_SEQUENCE,
      target,
      `Copy sequence from ${region.chromosome}:${region.start}-${region.end} (${region.strand})`
    );

    action.metadata = {
      chromosome: region.chromosome,
      start: region.start,
      end: region.end,
      strand: region.strand,
      source: 'function_call',
    };

    manager.addAction(action);

    return {
      success: true,
      actionId: action.id,
      message: `Sequence copy action created for ${region.chromosome}:${region.start}-${region.end} (${region.strand})`,
      details: {
        chromosome: region.chromosome,
        start: region.start,
        end: region.end,
        strand: region.strand,
        length: sequence.length,
      },
    };
  }
  static async functionCutSequence(manager, params) {
    const conflict = manager.queueWriteConflict?.();
    if (conflict) return { success: false, error: conflict };
    const { chromosome, start, end, strand = '+' } = params;

    const region = manager.validateRegionParameters(chromosome, start, end, strand);
    const target = `${region.chromosome}:${region.start}-${region.end}(${region.strand})`;
    const sequence = await manager.setClipboardFromRegion(
      'cut',
      region.chromosome,
      region.start,
      region.end,
      region.strand,
      target
    );

    // Create action
    const action = manager.createAction(
      manager.ACTION_TYPES.CUT_SEQUENCE,
      target,
      `Cut sequence from ${region.chromosome}:${region.start}-${region.end} (${region.strand})`
    );

    action.metadata = {
      chromosome: region.chromosome,
      start: region.start,
      end: region.end,
      strand: region.strand,
      source: 'function_call',
    };

    manager.addAction(action);

    return {
      success: true,
      actionId: action.id,
      message: `Sequence cut action created for ${region.chromosome}:${region.start}-${region.end} (${region.strand})`,
      details: {
        chromosome: region.chromosome,
        start: region.start,
        end: region.end,
        strand: region.strand,
        length: sequence.length,
      },
    };
  }
  static async functionPasteSequence(manager, params) {
    const conflict = manager.queueWriteConflict?.();
    if (conflict) return { success: false, error: conflict };
    const { chromosome, position, start } = params;

    // AI agents might provide start instead of position
    const actualPosition = position || start;
    const reverseComplement = manager.isReverseComplementRequested(params);

    let insertTarget;
    try {
      insertTarget = manager.validateInsertParameters(chromosome, actualPosition);
    } catch (error) {
      return { success: false, error: error.message };
    }

    // Check if clipboard has content
    if (!manager.clipboard) {
      return { success: false, error: 'Clipboard is empty. Please copy or cut a sequence first.' };
    }

    // Create action
    const action = manager.createAction(
      manager.ACTION_TYPES.PASTE_SEQUENCE,
      `${insertTarget.chromosome}:${insertTarget.position}`,
      `Paste sequence at ${insertTarget.chromosome}:${insertTarget.position}`
    );

    action.metadata = {
      chromosome: insertTarget.chromosome,
      position: insertTarget.position,
      start: insertTarget.position,
      end: insertTarget.position,
      clipboardData: manager.clipboard,
      pasteMode: 'insert',
      reverse_complement: reverseComplement,
      reverseComplement: reverseComplement,
      source: 'function_call',
    };

    manager.addAction(action);

    return {
      success: true,
      actionId: action.id,
      message: `Sequence paste action created for ${insertTarget.chromosome}:${insertTarget.position}`,
      details: {
        chromosome: insertTarget.chromosome,
        position: insertTarget.position,
        clipboardLength: manager.clipboard ? manager.clipboard.sequence.length : 0,
        reverseComplement,
      },
    };
  }
  static async functionDeleteSequence(manager, params) {
    const conflict = manager.queueWriteConflict?.();
    if (conflict) return { success: false, error: conflict };
    const { chromosome, start, end, strand = '+' } = params;

    let region;
    try {
      region = manager.validateRegionParameters(chromosome, start, end, strand);
    } catch (error) {
      return { success: false, error: error.message };
    }

    // Create action
    const action = manager.createAction(
      manager.ACTION_TYPES.DELETE_SEQUENCE,
      `${region.chromosome}:${region.start}-${region.end}(${region.strand})`,
      `Delete sequence from ${region.chromosome}:${region.start}-${region.end} (${region.strand})`
    );

    action.metadata = {
      chromosome: region.chromosome,
      start: region.start,
      end: region.end,
      strand: region.strand,
      source: 'function_call',
    };

    manager.addAction(action);

    return {
      success: true,
      actionId: action.id,
      message: `Sequence delete action created for ${region.chromosome}:${region.start}-${region.end} (${region.strand})`,
      details: {
        chromosome: region.chromosome,
        start: region.start,
        end: region.end,
        strand: region.strand,
        length: region.end - region.start + 1,
      },
    };
  }
  static async functionInsertSequence(manager, params) {
    const conflict = manager.queueWriteConflict?.();
    if (conflict) return { success: false, error: conflict };
    const { chromosome, position, sequence, start } = params;

    const actualPosition = position || start;
    const reverseComplement = manager.isReverseComplementRequested(params);
    let insertTarget;
    let actualSequence;
    try {
      insertTarget = manager.validateInsertParameters(chromosome, actualPosition);
      actualSequence = manager.normalizeDnaSequence(sequence || params.newSequence);
    } catch (error) {
      return { success: false, error: error.message };
    }

    // Create action
    const action = manager.createAction(
      manager.ACTION_TYPES.INSERT_SEQUENCE,
      `${insertTarget.chromosome}:${insertTarget.position}`,
      `Insert ${actualSequence.length}bp sequence at ${insertTarget.chromosome}:${insertTarget.position}`
    );

    action.metadata = {
      chromosome: insertTarget.chromosome,
      position: insertTarget.position,
      start: insertTarget.position,
      end: insertTarget.position,
      sequence: actualSequence,
      length: actualSequence.length,
      inputSequence: reverseComplement ? actualSequence : undefined,
      reverse_complement: reverseComplement,
      reverseComplement: reverseComplement,
      source: 'function_call',
    };

    manager.addAction(action);

    return {
      success: true,
      actionId: action.id,
      message: `Sequence insert action created for ${insertTarget.chromosome}:${insertTarget.position}`,
      details: {
        chromosome: insertTarget.chromosome,
        position: insertTarget.position,
        sequenceLength: actualSequence.length,
        sequence: actualSequence.substring(0, 50) + (actualSequence.length > 50 ? '...' : ''),
        reverseComplement,
      },
    };
  }
  static async functionReplaceSequence(manager, params) {
    const conflict = manager.queueWriteConflict?.();
    if (conflict) return { success: false, error: conflict };
    const { chromosome, start, end, sequence, strand = '+' } = params;

    let region;
    let actualSequence;
    try {
      region = manager.validateRegionParameters(chromosome, start, end, strand);
      actualSequence = manager.normalizeDnaSequence(sequence || params.newSequence);
    } catch (error) {
      return { success: false, error: error.message };
    }

    // Create action
    const action = manager.createAction(
      manager.ACTION_TYPES.REPLACE_SEQUENCE,
      `${region.chromosome}:${region.start}-${region.end}(${region.strand})`,
      `Replace sequence in ${region.chromosome}:${region.start}-${region.end} (${region.strand}) with ${actualSequence.length}bp`
    );

    action.metadata = {
      chromosome: region.chromosome,
      start: region.start,
      end: region.end,
      strand: region.strand,
      sequence: actualSequence,
      newSequence: actualSequence,
      newLength: actualSequence.length,
      source: 'function_call',
    };

    manager.addAction(action);

    return {
      success: true,
      actionId: action.id,
      message: `Sequence replace action created for ${region.chromosome}:${region.start}-${region.end} (${region.strand})`,
      details: {
        chromosome: region.chromosome,
        start: region.start,
        end: region.end,
        strand: region.strand,
        originalLength: region.end - region.start + 1,
        newLength: actualSequence.length,
        sequence: actualSequence.substring(0, 50) + (actualSequence.length > 50 ? '...' : ''),
      },
    };
  }
  static functionGetActionList(manager, params) {
    const { status = 'all' } = params;

    let actions = manager.actions;

    // Filter by status if specified
    if (status !== 'all') {
      actions = actions.filter(action => action.status === status);
    }

    return {
      success: true,
      totalActions: manager.actions.length,
      filteredActions: actions.length,
      revision: window.ActionReview.revision(manager),
      requiresHumanApproval: true,
      actions: actions.map(action => ({
        id: action.id,
        type: action.type,
        target: action.target,
        details: action.details,
        status: action.status,
        origin: window.ActionReview.origin(action),
        requestId: action.requestId,
        created: action.created,
        executionStart: action.executionStart,
        executionEnd: action.executionEnd,
        actualTime: action.actualTime,
        metadata: action.metadata,
      })),
    };
  }
  static functionShowActionList(manager, params = {}) {
    try {
      // Enable Actions track if not already visible
      if (manager.genomeBrowser && !manager.genomeBrowser.visibleTracks.has('actions')) {
        console.log('🎯 [ActionManager] Enabling Actions track for show_action_list');
        manager.genomeBrowser.enableActionsTrack();
      }

      // Update and show the action list modal
      manager.updateActionListUI();
      const modal = document.getElementById('actionListModal');

      if (!modal) {
        throw new Error('Action list modal element not found');
      }

      // Reset drag position so modal re-centers on open
      if (window.modalDragManager) {
        window.modalDragManager.resetPosition('#actionListModal');
      }

      modal.classList.add('show');

      // Calculate statistics
      const stats = {
        total: manager.actions.length,
        pending: manager.actions.filter(a => a.status === manager.STATUS.PENDING).length,
        completed: manager.actions.filter(a => a.status === manager.STATUS.COMPLETED).length,
        failed: manager.actions.filter(a => a.status === manager.STATUS.FAILED).length,
      };

      console.log('✅ [ActionManager] Action list modal displayed', stats);

      return {
        success: true,
        message: 'Action list interface displayed successfully',
        totalActions: stats.total,
        pendingActions: stats.pending,
        completedActions: stats.completed,
        failedActions: stats.failed,
        modalState: 'visible',
      };
    } catch (error) {
      console.error('❌ [ActionManager] Failed to show action list:', error);
      return {
        success: false,
        message: `Failed to display action list: ${error.message}`,
        error: error.message,
      };
    }
  }
  static async functionExecuteActions(manager, params) {
    // Delegate to executeAllActionsInternal with raw params.
    // Path resolution is handled by resolveSaveFilePath() inside executeAllActionsInternal.
    const { auto_save: autoSave = false, filename, saveFile, confirm } = params || {};

    console.log(
      `🔍 [TRACE-EXECUTE_ACTIONS] functionExecuteActions 入口 | auto_save=${autoSave} | filename=${filename} | saveFile=${saveFile} | confirm=${confirm}`
    );

    const options = {};
    if (saveFile) options.saveFile = saveFile;
    if (filename) options.filename = filename;
    if (autoSave) {
      options['auto_save'] = true;
    }

    console.log(`🔍 [TRACE-EXECUTE_ACTIONS] functionExecuteActions 构建options | options=${JSON.stringify(options)}`);

    const result = await manager.executeAllActionsInternal(options);

    if (result.success) {
      return result;
    }

    throw new Error(result.message || 'Failed to execute actions');
  }
  static async functionClearActions(manager, params) {
    if (manager.isExecuting) return { success: false, error: 'Document busy' };
    const { status = 'all', forced = false } = params;

    // If not forced, show confirmation dialog
    if (forced !== true) {
      const revision = window.ActionReview.revision(manager);
      const context = params.__executionContext;
      const signal = context?.signal ?? manager.genomeBrowser.chatManager?.conversationState?.abortController?.signal;
      const shouldClear = await window.NotificationService.confirmAction(
        `Are you sure you want to clear all ${status === 'all' ? '' : status} actions? This action cannot be undone.`,
        { signal, deadline: context?.requestDeadline }
      );
      if (!shouldClear || revision !== window.ActionReview.revision(manager)) {
        return {
          success: false,
          message: 'Operation cancelled',
        };
      }
    }

    let clearedCount = 0;

    if (status === 'all') {
      clearedCount = manager.actions.length;
      manager.actions = [];
    } else {
      const originalLength = manager.actions.length;
      manager.actions = manager.actions.filter(action => action.status !== status);
      clearedCount = originalLength - manager.actions.length;
    }

    manager.updateActionListUI();
    manager.updateStats();
    manager.notifyActionsTrackUpdate();

    return {
      success: true,
      message: `Cleared ${clearedCount} actions`,
      clearedActions: clearedCount,
      remainingActions: manager.actions.length,
    };
  }
  static functionGetClipboardContent(manager, params) {
    if (!manager.clipboard) {
      return {
        success: true,
        hasContent: false,
        message: 'Clipboard is empty',
      };
    }

    return {
      success: true,
      hasContent: true,
      content: {
        sequence: manager.clipboard.sequence,
        length: manager.clipboard.sequence.length,
        chromosome: manager.clipboard.chromosome,
        start: manager.clipboard.start,
        end: manager.clipboard.end,
        strand: manager.clipboard.strand,
        type: manager.clipboard.type,
      },
    };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ActionCommands;
} else {
  window.ActionCommands = ActionCommands;
}

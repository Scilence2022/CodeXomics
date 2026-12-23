class ChatWindowCommands {
  static async closeGenomeTab(chat, { windowId, __executionContext: context } = {}) {
    if (!windowId || chat.benchmarkAutomationActive) {
      return { success: false, error: 'Closing a tab requires a windowId and interactive confirmation.' };
    }
    try {
      if (chat.activeTurnTarget?.targetIds && !chat.activeTurnTarget.targetIds.includes(windowId)) {
        return { success: false, error: 'Cannot close a tab outside this turn’s genome scope.' };
      }
      const state = await chat.listGenomeTabs();
      const tab = state.tabs?.find(item => item.windowId === windowId);
      if (!tab) return { success: false, error: 'Unknown genome tab. Refresh list_genome_tabs.' };
      context?.signal?.throwIfAborted();
      const title = tab.genomeName || tab.title || 'Genome tab';
      const signal = context?.signal ?? chat.conversationState?.abortController?.signal;
      if (
        !(await window.NotificationService.confirmAction(
          `Close ${title} (${windowId})? Unsaved changes will be lost.`,
          { signal, deadline: context?.requestDeadline }
        ))
      ) {
        return { success: false, status: 'cancelled', error: 'Tab closure cancelled.' };
      }
      const current = (await chat.listGenomeTabs()).tabs?.find(item => item.windowId === windowId);
      signal?.throwIfAborted();
      if (
        !current ||
        current.genomeName !== tab.genomeName ||
        current.title !== tab.title ||
        current.genomeLoadId !== tab.genomeLoadId ||
        Date.now() >= context?.requestDeadline
      ) {
        return { success: false, error: 'Tab changed or approval expired. Review the target again.' };
      }
      return await window.ipcRenderer.invoke('window-tabs:close', windowId);
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      return { success: false, error: error.message };
    }
  }

  static detachGenomeTab(chat, parameters) {
    return this.changeTabLayout('detach', parameters);
  }

  static reorderGenomeTabs(chat, parameters) {
    return this.changeTabLayout('reorder', parameters);
  }

  static async changeTabLayout(action, { windowId, position, __executionContext: context } = {}) {
    try {
      const ipc = window.ipcRenderer;
      const state = await ipc.invoke('window-tabs:list');
      // ToolGateway consumes windowId when dispatching to a specific renderer.
      const target = windowId ?? state.windowId;
      if (!target || !state.tabs?.some(tab => tab.windowId === target)) {
        return { success: false, error: 'Genome tab unavailable in this window. Refresh list_genome_tabs.' };
      }
      context?.signal?.throwIfAborted();
      if (action === 'detach') return await ipc.invoke('window-tabs:detach', target);
      if (!Number.isInteger(position) || position < 1 || position > state.tabs.length) {
        return { success: false, error: 'Position must be between 1 and ' + state.tabs.length };
      }
      return await ipc.invoke('window-tabs:reorder', target, position - 1);
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      return { success: false, error: error.message };
    }
  }

  static openPlasmidAnalysis(chat, { panel = 'enzymes' } = {}) {
    if (!['enzymes', 'digest', 'primers'].includes(panel)) {
      return { success: false, error: 'Specify enzymes, digest or primers.' };
    }
    const view = chat.app?.plasmidView;
    if (!view?.available || !view.circular) {
      return { success: false, error: 'Plasmid analysis requires a circular record.' };
    }
    if (!view.showAnalysis(panel)) return this.plasmidOpenError(view);
    return { success: true, panel, message: 'Opened plasmid analysis panel: ' + panel };
  }

  static plasmidOpenError(view) {
    return view.needsLargeRecordApproval
      ? { success: false, code: 'APPROVAL_REQUIRED', error: 'Open the large record manually in Plasmid Map first.' }
      : { success: false, error: 'Display change cancelled or unavailable.' };
  }

  static async exportPlasmidMap(chat, { format, filePath, __executionContext: context } = {}) {
    const view = chat.app?.plasmidView;
    if (!['svg', 'png'].includes(format)) return { success: false, error: 'Specify svg or png.' };
    if (!view?.active || !view.circular) {
      return { success: false, error: 'Open a circular plasmid map with set_display_mode before exporting.' };
    }
    if (filePath !== undefined && (typeof filePath !== 'string' || !filePath.toLowerCase().endsWith('.' + format))) {
      return { success: false, error: 'The output file extension must match the map format.' };
    }
    const result = format === 'svg' ? await view.exportSvg(filePath, context) : await view.exportPng(filePath, context);
    return { ...result, format };
  }

  static setDisplayMode(chat, { mode } = {}) {
    if (!['genome', 'plasmid'].includes(mode)) return { success: false, error: 'Specify plasmid or genome.' };
    const view = chat.app?.plasmidView;
    if (!view) return { success: false, error: 'Plasmid display is unavailable in this window.' };
    const open = mode === 'plasmid';
    if (open && !view.available) {
      return { success: false, error: 'Plasmid display requires a circular GenBank record or a FASTA record.' };
    }
    if (view.setOpen(open, { revealControls: open }) !== open) {
      return this.plasmidOpenError(view);
    }
    return { success: true, mode, message: 'Active display mode: ' + mode };
  }

  static async createGenomeTab(chat, parameters = {}) {
    const { filePath, showFileDialog = false, __executionContext: context } = parameters;
    if (filePath !== undefined && (typeof filePath !== 'string' || !filePath.trim() || showFileDialog)) {
      return { success: false, error: 'Supply a file path or request a file dialog, not both.' };
    }
    let windowId;
    try {
      context?.signal?.throwIfAborted();
      const tab = await window.ipcRenderer.invoke('window-tabs:new-tab', { waitForTools: true });
      windowId = tab?.windowId;
      if (!tab?.success || !windowId) throw new Error(tab?.error || 'Could not identify the new genome tab.');
      context?.signal?.throwIfAborted();
      if (!filePath && !showFileDialog) return { ...tab, message: 'Created a blank genome tab.' };

      // The turn stays pinned to its original genome. Never rely on focus here.
      const response = await chat.executeToolViaWorkspaceGateway(
        'load_genome_file',
        { windowId, ...(filePath ? { filePath } : { showFileDialog: true }) },
        { signal: context?.signal }
      );
      const result = response?.result ?? response;
      if (!result?.success) throw new Error(result?.error || 'Genome loading failed.');
      return {
        ...tab,
        action: result.action || 'loaded',
        filePath: result.filePath,
        genomeName: result.genomeName,
        message: result.message,
      };
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      return { success: false, windowId, error: error.message };
    }
  }

  /**
   * Zoom in the current genome view
   */
  static async zoomIn(chat, parameters = {}) {
    const factor = parameters.factor || 2;
    if (!chat.app.navigationManager) throw new Error('NavigationManager not available');
    const result = chat.app.navigationManager.zoomIn(factor);
    if (result && result.success === false) {
      return { success: false, error: result.error || 'Zoom in failed', factor };
    }
    const state = chat.getCurrentState();
    const appliedFactor = result?.factor || factor;
    return {
      success: true,
      factor: appliedFactor,
      message: `Zoomed in by ${appliedFactor}x`,
      newRange: state.viewingRegion,
    };
  }

  /**
   * Zoom out the current genome view
   */
  static async zoomOut(chat, parameters = {}) {
    const factor = parameters.factor || 2;
    if (!chat.app.navigationManager) throw new Error('NavigationManager not available');
    const result = chat.app.navigationManager.zoomOut(factor);
    // NavigationManager reports "no active chromosome or sequence loaded" as
    // success:false. Reporting that as a success made a no-op zoom look completed,
    // so the model kept re-issuing the call instead of surfacing the failure.
    if (result && result.success === false) {
      return { success: false, error: result.error || 'Zoom out failed', factor };
    }
    const state = chat.getCurrentState();
    const appliedFactor = result?.factor || factor;
    return {
      success: true,
      factor: appliedFactor,
      message: `Zoomed out by ${appliedFactor}x`,
      newRange: state.viewingRegion,
    };
  }

  static panLeft(chat, parameters = {}) {
    return this.pan(chat, parameters, 'left');
  }

  static panRight(chat, parameters = {}) {
    return this.pan(chat, parameters, 'right');
  }

  static async pan(chat, parameters, direction) {
    const manager = chat.app.navigationManager;
    if (!manager) throw new Error('NavigationManager not available');
    const before = chat.app.currentPosition;
    if (!before || (manager.getPagingContext && !manager.getPagingContext())) {
      return { success: false, error: 'No active chromosome or sequence loaded' };
    }
    const { start, end } = before;
    const method = direction === 'left' ? 'navigatePrevious' : 'navigateNext';
    const result = await manager[method](parameters.amount || null);
    if (result?.success === false) return result;
    const after = chat.app.currentPosition;
    if (!after) return { success: false, error: 'View position unavailable after navigation' };
    const moved = after.start !== start || after.end !== end;
    return {
      success: true,
      moved,
      message: moved ? `Panned ${direction}` : `Already at the ${direction} boundary`,
      newRange: chat.getCurrentState().viewingRegion ?? after,
    };
  }

  /**
   * List all open genome tabs via IPC to main process
   * Works without MCP server - directly queries the window registry
   */
  static async listGenomeTabs(chat, parameters = {}) {
    console.log(`[ChatManager] listGenomeTabs called`);
    console.log(`[ChatManager] this.app.windowId: ${chat.app?.windowId}`);
    try {
      const ipc =
        (typeof window !== 'undefined' && window.ipcRenderer) ||
        (typeof ipcRenderer !== 'undefined' ? ipcRenderer : null);
      if (!ipc?.invoke) {
        throw new Error('IPC bridge unavailable');
      }

      if (chat.isWorkspaceChatMode?.()) {
        try {
          const state = await ipc.invoke('workspace-chat:get-state');
          if (state && state.success !== false && Array.isArray(state.windows)) {
            return {
              success: true,
              tabCount: state.windows.length,
              tabs: state.windows,
              activeWindowId: state.activeWindowId || null,
              workspaceId: state.workspaceId || null,
              scope: chat.getWorkspaceScope?.() || null,
            };
          }
        } catch (stateError) {
          console.warn('[ChatManager] workspace-chat:get-state fallback:', stateError.message);
        }
      }

      console.log(`[ChatManager] Calling ipc.invoke('list-genome-windows')`);
      const windows = await ipc.invoke('list-genome-windows');
      console.log(`[ChatManager] IPC returned ${windows.length} windows:`, windows);

      return {
        success: true,
        tabCount: windows.length,
        tabs: windows,
        currentWindowId: chat.app?.windowId || null,
      };
    } catch (error) {
      console.error('[ChatManager] listGenomeTabs error:', error);
      return {
        success: false,
        error: error.message,
        tabCount: 0,
        tabs: [],
      };
    }
  }

  /**
   * Fan out a read-only tool across multiple open genome windows via ToolGateway.
   */
  static async runOnTabs(chat, parameters = {}) {
    const tool = parameters?.tool || parameters?.toolName;
    if (!tool || typeof tool !== 'string') {
      return { success: false, error: 'Parameter "tool" is required (the read-only tool to run in each window).' };
    }

    const ipc =
      (typeof window !== 'undefined' && window.ipcRenderer) ||
      (typeof ipcRenderer !== 'undefined' ? ipcRenderer : null);
    if (!ipc?.invoke) {
      return { success: false, error: 'IPC bridge unavailable for cross-window execution.' };
    }

    const signal = parameters?.__executionContext?.signal || null;
    const scoped = chat.isWorkspaceChatMode?.() || chat.activeTurnTarget;
    const resolvedWindowIds = scoped ? chat.resolveScopedWindowIds(parameters.windowIds) : parameters.windowIds;
    if (scoped && !resolvedWindowIds?.length) {
      return { success: false, error: 'No valid targets in this genome scope. Check the selected tabs.' };
    }

    const requestId = `wsf_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const onAbort = () => {
      ipc.invoke('workspace-chat:cancel-tool', { requestId }).catch(() => {});
    };
    if (signal) {
      if (signal.aborted) {
        throw signal.reason || new DOMException('Aborted', 'AbortError');
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      const innerParameters =
        parameters?.parameters && typeof parameters.parameters === 'object' ? { ...parameters.parameters } : {};
      return await ipc.invoke('workspace-chat:run-on-windows', {
        tool,
        parameters: innerParameters,
        windowIds: resolvedWindowIds,
        turnId: chat.activeTurnTarget?.turnId,
        requestId,
        executionContext: {
          source: chat.isWorkspaceChatMode?.() ? 'workspace-chat' : 'chatbox',
        },
      });
    } catch (error) {
      return { success: false, error: error.message || String(error) };
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /**
   * Run a structured multi-genome comparison (overview metrics, optional gene
   * presence/absence matrix, optional motif counts) via the main-process service.
   */
  static async compareGenomes(chat, parameters = {}) {
    const ipc =
      (typeof window !== 'undefined' && window.ipcRenderer) ||
      (typeof ipcRenderer !== 'undefined' ? ipcRenderer : null);
    if (!ipc?.invoke) {
      return { success: false, error: 'IPC bridge unavailable for comparative genome analysis.' };
    }

    const signal = parameters?.__executionContext?.signal || null;
    const scoped = chat.isWorkspaceChatMode?.() || chat.activeTurnTarget;
    const resolvedWindowIds = scoped ? chat.resolveScopedWindowIds(parameters.windowIds) : parameters.windowIds;
    if (scoped && !resolvedWindowIds?.length) {
      return { success: false, error: 'No valid targets in this genome scope. Check the selected tabs.' };
    }

    const requestId = `wscmp_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const onAbort = () => {
      ipc.invoke('workspace-chat:cancel-tool', { requestId }).catch(() => {});
    };
    if (signal) {
      if (signal.aborted) {
        throw signal.reason || new DOMException('Aborted', 'AbortError');
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      const chatCfg = chat.configManager?.config?.chat;
      const conversationId = chatCfg?.workspaceSessionId || null;
      const projectIds = Array.isArray(chatCfg?.workspaceProjects)
        ? chatCfg.workspaceProjects.map(p => p?.id).filter(Boolean)
        : [];
      return await ipc.invoke('workspace-chat:compare-genomes', {
        windowIds: resolvedWindowIds,
        genes: parameters?.genes || [],
        motifs: parameters?.motifs || [],
        exactMatch: Boolean(parameters?.exact_match ?? parameters?.exactMatch ?? false),
        conversationId,
        projectIds,
        turnId: chat.activeTurnTarget?.turnId,
        requestId,
        executionContext: {
          source: chat.isWorkspaceChatMode?.() ? 'workspace-chat' : 'chatbox',
        },
      });
    } catch (error) {
      return { success: false, error: error.message || String(error) };
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  static async listAnalysisRuns(_chat, parameters = {}) {
    const ipc =
      (typeof window !== 'undefined' && window.ipcRenderer) ||
      (typeof ipcRenderer !== 'undefined' ? ipcRenderer : null);
    if (!ipc?.invoke) {
      return { success: false, error: 'IPC bridge unavailable for analysis runs.', runs: [] };
    }
    try {
      return await ipc.invoke('workspace-chat:analysis-runs:list', {
        conversationId: parameters?.conversationId || null,
        projectId: parameters?.projectId || null,
        limit: parameters?.limit || 20,
      });
    } catch (error) {
      return { success: false, error: error.message || String(error), runs: [] };
    }
  }

  static async getAnalysisRun(_chat, parameters = {}) {
    const runId = parameters?.runId || parameters?.run_id;
    if (!runId || typeof runId !== 'string') {
      return { success: false, error: 'Parameter "runId" is required.' };
    }
    const ipc =
      (typeof window !== 'undefined' && window.ipcRenderer) ||
      (typeof ipcRenderer !== 'undefined' ? ipcRenderer : null);
    if (!ipc?.invoke) {
      return { success: false, error: 'IPC bridge unavailable for analysis runs.' };
    }
    try {
      return await ipc.invoke('workspace-chat:analysis-runs:get', runId);
    } catch (error) {
      return { success: false, error: error.message || String(error) };
    }
  }

  /**
   * Switch focus to a specific genome browser window via IPC
   * Works without MCP server - directly sends focus command to main process
   */
  static async switchGenomeTab(parameters = {}) {
    const { windowId } = parameters;
    if (!windowId) {
      return { success: false, error: 'windowId parameter is required. Use list_genome_tabs to see available IDs.' };
    }

    try {
      const ipc =
        (typeof window !== 'undefined' && window.ipcRenderer) ||
        (typeof ipcRenderer !== 'undefined' ? ipcRenderer : null);
      if (!ipc?.invoke) {
        throw new Error('IPC bridge unavailable');
      }

      const result = await ipc.invoke('focus-genome-window', windowId);
      return result;
    } catch (error) {
      console.error('[ChatManager] switchGenomeTab error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Toggle settings modal open/close state
   * Provides a unified interface for opening, closing, or toggling any settings modal
   */
  static async toggleSettingsModal(parameters = {}) {
    const { modal_name: modalName, action = 'toggle' } = parameters;

    if (!modalName) {
      return {
        success: false,
        error:
          'modal_name parameter is required. Supported: llm_config, chatbox_settings, general_settings, track_settings, mcp_settings, multi_agent_settings, view_settings, search_settings, gene_detail_settings, external_tools, plugin_management, action_list, literature_settings',
      };
    }

    // Map modal names to their DOM IDs, open functions, and close functions
    const modalRegistry = {
      llm_config: {
        id: 'llmConfigModal',
        open: () => {
          if (window.llmConfigManager) {
            window.llmConfigManager.showConfigModal();
          } else {
            const modal = document.getElementById('llmConfigModal');
            if (modal) modal.classList.add('show');
          }
        },
        close: () => {
          if (window.llmConfigManager) {
            window.llmConfigManager.hideConfigModal();
          } else {
            const modal = document.getElementById('llmConfigModal');
            if (modal) modal.classList.remove('show');
          }
        },
      },
      chatbox_settings: {
        id: 'chatboxSettingsModal',
        open: () => {
          if (window.chatBoxSettingsManager) {
            window.chatBoxSettingsManager.showSettingsModal();
          }
        },
        close: () => {
          const modal = document.getElementById('chatboxSettingsModal');
          if (modal) {
            modal.classList.remove('show');
            modal.style.display = 'none';
          }
        },
      },
      general_settings: {
        id: 'generalSettingsModal',
        open: () => {
          if (window.genomeBrowser && window.genomeBrowser.showGeneralSettingsModal) {
            window.genomeBrowser.showGeneralSettingsModal();
          } else {
            const modal = document.getElementById('generalSettingsModal');
            if (modal) modal.classList.add('show');
          }
        },
        close: () => {
          const modal = document.getElementById('generalSettingsModal');
          if (modal) modal.classList.remove('show');
        },
      },
      track_settings: {
        id: 'trackSettingsModal',
        open: () => {
          if (
            window.genomeBrowser &&
            window.genomeBrowser.trackRenderer &&
            window.genomeBrowser.trackRenderer.openTrackSettings
          ) {
            window.genomeBrowser.trackRenderer.openTrackSettings('genes');
          }
        },
        close: () => {
          const modal = document.getElementById('trackSettingsModal');
          if (modal) modal.classList.remove('show');
        },
      },
      mcp_settings: {
        id: 'mcpSettingsModal',
        open: () => {
          if (window.genomeBrowser && window.genomeBrowser.showMCPSettingsModal) {
            window.genomeBrowser.showMCPSettingsModal();
          } else {
            const modal = document.getElementById('mcpSettingsModal');
            if (modal) modal.classList.add('show');
          }
        },
        close: () => {
          const modal = document.getElementById('mcpSettingsModal');
          if (modal) modal.classList.remove('show');
        },
      },
      multi_agent_settings: {
        id: 'multiAgentSettingsModal',
        open: () => {
          if (window.multiAgentSettingsManager) {
            window.multiAgentSettingsManager.showModal();
          } else {
            const modal = document.getElementById('multiAgentSettingsModal');
            if (modal) modal.classList.add('show');
          }
        },
        close: () => {
          if (window.multiAgentSettingsManager) {
            window.multiAgentSettingsManager.hideModal();
          } else {
            const modal = document.getElementById('multiAgentSettingsModal');
            if (modal) modal.classList.remove('show');
          }
        },
      },
      view_settings: {
        id: 'viewSettingsModal',
        open: () => {
          if (
            window.genomeBrowser &&
            window.genomeBrowser.viewManager &&
            window.genomeBrowser.viewManager.openViewSettingsModal
          ) {
            window.genomeBrowser.viewManager.openViewSettingsModal();
          } else {
            const modal = document.getElementById('viewSettingsModal');
            if (modal) modal.style.display = 'flex';
          }
        },
        close: () => {
          if (
            window.genomeBrowser &&
            window.genomeBrowser.viewManager &&
            window.genomeBrowser.viewManager.closeViewSettingsModal
          ) {
            window.genomeBrowser.viewManager.closeViewSettingsModal();
          } else {
            const modal = document.getElementById('viewSettingsModal');
            if (modal) modal.style.display = 'none';
          }
        },
      },
      search_settings: {
        id: 'searchSettingsModal',
        open: () => {
          if (
            window.genomeBrowser &&
            window.genomeBrowser.navigationManager &&
            window.genomeBrowser.navigationManager.showSearchSettingsModal
          ) {
            window.genomeBrowser.navigationManager.showSearchSettingsModal();
          } else {
            const modal = document.getElementById('searchSettingsModal');
            if (modal) modal.classList.add('show');
          }
        },
        close: () => {
          const modal = document.getElementById('searchSettingsModal');
          if (modal) modal.classList.remove('show');
        },
      },
      gene_detail_settings: {
        id: 'geneDetailSettingsModal',
        open: () => {
          if (window.genomeBrowser && window.genomeBrowser.showGeneDetailSettings) {
            window.genomeBrowser.showGeneDetailSettings();
          } else {
            const modal = document.getElementById('geneDetailSettingsModal');
            if (modal) modal.classList.add('show');
          }
        },
        close: () => {
          const modal = document.getElementById('geneDetailSettingsModal');
          if (modal) modal.classList.remove('show');
        },
      },
      external_tools: {
        id: 'externalToolsModal',
        open: () => {
          if (window.genomeBrowser && window.genomeBrowser.showExternalToolsModal) {
            window.genomeBrowser.showExternalToolsModal();
          } else {
            const modal = document.getElementById('externalToolsModal');
            if (modal) modal.classList.add('show');
          }
        },
        close: () => {
          const modal = document.getElementById('externalToolsModal');
          if (modal) modal.classList.remove('show');
        },
      },
      plugin_management: {
        id: 'pluginManagementModal',
        open: () => {
          if (window.pluginManagementUI && window.pluginManagementUI.showPluginModal) {
            window.pluginManagementUI.showPluginModal();
          } else {
            const modal = document.getElementById('pluginManagementModal');
            if (modal) {
              modal.style.display = '';
              if (window.modalDragManager) {
                window.modalDragManager.resetPosition('#pluginManagementModal');
              }
              modal.classList.add('show');
            }
          }
        },
        close: () => {
          if (window.pluginManagementUI && window.pluginManagementUI.hidePluginModal) {
            window.pluginManagementUI.hidePluginModal();
          } else {
            const modal = document.getElementById('pluginManagementModal');
            if (modal) {
              modal.classList.remove('show');
              modal.style.display = '';
            }
          }
        },
      },
      action_list: {
        id: 'actionListModal',
        open: () => {
          if (window.actionManager && window.actionManager.showActionList) {
            window.actionManager.showActionList();
          } else {
            const modal = document.getElementById('actionListModal');
            if (modal) modal.classList.add('show');
          }
        },
        close: () => {
          if (window.actionManager && window.actionManager.closeActionList) {
            window.actionManager.closeActionList();
          } else {
            const modal = document.getElementById('actionListModal');
            if (modal) modal.classList.remove('show');
          }
        },
      },
      literature_settings: {
        id: 'literatureSettingsModal',
        open: () => {
          if (window.literatureSettings && window.literatureSettings.showModal) {
            window.literatureSettings.showModal();
          }
        },
        close: () => {
          if (window.literatureSettings && window.literatureSettings.closeModal) {
            window.literatureSettings.closeModal();
          } else {
            const modal = document.getElementById('literatureSettingsModal');
            if (modal) modal.remove();
          }
        },
      },
    };

    const entry = modalRegistry[modalName];
    if (!entry) {
      return {
        success: false,
        error: `Unknown modal: '${modalName}'. Supported: ${Object.keys(modalRegistry).join(', ')}`,
      };
    }

    // Settings panels live in the Settings window. Opening still goes through the
    // panel's own loader (entry.open), which brings the window up at that panel;
    // closing closes the window, since a panel's own hide no longer removes it.
    const settingsCenter = window.settingsCenter;
    if (settingsCenter?.managesModal?.(entry.id)) {
      entry.close = () => settingsCenter.close();
      if (entry.id === 'literatureSettingsModal') {
        entry.open = () => settingsCenter.open('ai.literature');
      }
    }

    try {
      // Determine current state and action to perform
      const modal = document.getElementById(entry.id);
      const isOpen = settingsCenter?.managesModal?.(entry.id)
        ? settingsCenter.isModalShown(entry.id)
        : modal
          ? modal.classList.contains('show') || modal.style.display === 'flex' || modal.style.display === 'block'
          : false;

      let effectiveAction = action;
      if (action === 'toggle') {
        effectiveAction = isOpen ? 'close' : 'open';
      }

      if (effectiveAction === 'open') {
        entry.open();
        return {
          success: true,
          message: `Opened ${modalName} settings modal`,
          modal_name: modalName,
          new_state: 'open',
        };
      } else if (effectiveAction === 'close') {
        entry.close();
        return {
          success: true,
          message: `Closed ${modalName} settings modal`,
          modal_name: modalName,
          new_state: 'closed',
        };
      } else {
        return {
          success: false,
          error: `Invalid action: '${action}'. Use 'open', 'close', or 'toggle'.`,
        };
      }
    } catch (error) {
      console.error(`[ChatManager] toggleSettingsModal error:`, error);
      return {
        success: false,
        error: error.message,
        modal_name: modalName,
      };
    }
  }

  /**
   * Show, hide, or toggle the ChatBox panel.
   */
  static async toggleChatBox(chat, parameters = {}) {
    const { action = 'toggle' } = parameters;
    if (!['show', 'hide', 'toggle'].includes(action)) {
      return { success: false, error: `Invalid action: '${action}'. Use 'show', 'hide', or 'toggle'.` };
    }

    if (chat.isWorkspaceChatMode?.() || chat.isEmbeddedWorkspaceGenomeView?.()) {
      const ipc = (typeof window !== 'undefined' && window.ipcRenderer) || null;
      if (ipc?.invoke) {
        const result =
          action === 'toggle'
            ? await ipc.invoke('workspace-chat:toggle')
            : await ipc.invoke('workspace-chat:set-visible', { visible: action === 'show' });
        if (result?.success) {
          const shown = Boolean(result.chatVisible);
          return {
            success: true,
            message: `ChatBox ${shown ? 'shown' : 'hidden'}`,
            new_state: shown ? 'shown' : 'hidden',
          };
        }
      }
    }

    const chatPanel = document.getElementById('llmChatPanel');

    if (!chatPanel) {
      return { success: false, error: 'ChatBox panel is not available' };
    }

    const isVisible = chatPanel.style.display !== 'none';
    const shouldShow = action === 'show' || (action === 'toggle' && !isVisible);

    if (shouldShow) {
      chat.showChatBox();
    } else {
      chat.hideChatBox();
    }

    return {
      success: true,
      message: `ChatBox ${shouldShow ? 'shown' : 'hidden'}`,
      new_state: shouldShow ? 'shown' : 'hidden',
    };
  }

  /** Set a specific panel position, rather than toggling an unknown current layout. */
  static async setPanelLayout(chat, { panel, position, __executionContext: context } = {}) {
    if (!['sidebar', 'chatbox', 'sequence_track'].includes(panel)) {
      return { success: false, error: 'Choose sidebar, chatbox, or sequence_track.' };
    }
    const positions = panel === 'sequence_track' ? ['right', 'bottom'] : ['left', 'right'];
    if (!positions.includes(position)) {
      return { success: false, error: `Choose ${positions.join(' or ')} for ${panel}.` };
    }
    try {
      context?.signal?.throwIfAborted();
      let actual;
      const ui = chat.app?.uiManager || window.genomeBrowser?.uiManager;
      if (panel === 'sidebar') {
        actual = ui?.setSidebarSide?.(position);
      } else if (panel === 'sequence_track') {
        actual = await ui?.setSequencePanelDock?.(position);
      } else if (chat.isWorkspaceChatMode?.() || chat.isEmbeddedWorkspaceGenomeView?.()) {
        const result = await window.ipcRenderer.invoke('workspace-chat:set-side', position, { dock: true });
        if (!result?.success) return { success: false, error: result?.error || 'Workspace ChatBox is unavailable.' };
        if (!result.chatDetached) {
          actual = result.chatSide;
          if (actual === position) await chat.configManager?.set('chat.dockSide', position);
        }
      } else {
        const container = document.getElementById('chatDockContainer');
        const panelElement = document.getElementById('llmChatPanel');
        if (container && panelElement && document.getElementById('chatDockSplitter')) {
          if (panelElement.classList.contains('docked')) {
            if (container.dataset.side !== position) {
              window.ChatPanelLayout.applyDockSide(chat, container, position);
              chat.notifyDockLayoutChanged('dock side');
            }
          } else {
            const visible = panelElement.style.display !== 'none';
            chat.dockChat(position);
            if (!visible) chat.setChatVisibility(false);
          }
          if (panelElement.classList.contains('docked')) actual = container.dataset.side;
        }
      }
      if (actual !== position) return { success: false, error: `${panel} did not reach position ${position}.` };
      return { success: true, panel, position: actual, message: `Set ${panel} position to ${actual}.` };
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      return { success: false, error: error.message };
    }
  }

  /** Inspect the active viewer layout preset and preset availability. */
  static getViewerLayout(chat, { __executionContext: context } = {}) {
    context?.signal?.throwIfAborted();
    const ui = chat.app?.uiManager || window.genomeBrowser?.uiManager;
    if (typeof ui?.getViewerLayoutState !== 'function') {
      return { success: false, error: 'Viewer layout controls are unavailable in this window.' };
    }
    const state = ui.getViewerLayoutState();
    return {
      success: true,
      ...state,
      message: state.activePreset
        ? `Active viewer layout preset: ${state.activePreset}.`
        : `Custom viewer layout (view: ${state.view || 'none'}, sequenceDock: ${state.sequenceDock}).`,
    };
  }

  /** Apply one of the 4 viewer layout presets atomically without blocking on confirmation dialogs. */
  static async setViewerLayout(chat, { preset, __executionContext: context } = {}) {
    const presetMap = {
      genes_bottom: { view: 'genes', dock: 'bottom', label: 'Genes track with sequence below' },
      genes_right: { view: 'genes', dock: 'right', label: 'Genes track with sequence on the right' },
      plasmid_bottom: { view: 'plasmid', dock: 'bottom', label: 'Plasmid view with sequence below' },
      plasmid_right: { view: 'plasmid', dock: 'right', label: 'Plasmid view with sequence on the right' },
    };
    const spec = presetMap[preset];
    if (!spec) {
      return {
        success: false,
        error: `Choose one of: ${Object.keys(presetMap).join(', ')}.`,
      };
    }
    try {
      context?.signal?.throwIfAborted();
      const ui = chat.app?.uiManager || window.genomeBrowser?.uiManager;
      if (typeof ui?.applyViewerLayout !== 'function') {
        return { success: false, error: 'Viewer layout controls are unavailable in this window.' };
      }
      const result = await ui.applyViewerLayout(spec.view, spec.dock, { interactive: false });
      if (!result?.success) {
        return {
          success: false,
          ...(result?.code ? { code: result.code } : {}),
          error: result?.error || `Viewer layout did not reach preset ${preset}.`,
        };
      }
      return {
        ...result,
        message: `Applied viewer layout preset: ${preset} (${spec.label}).`,
      };
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      return { success: false, error: error.message };
    }
  }

  /**
   * Dock, float, or toggle the ChatBox layout.
   */
  static async setChatBoxLayout(chat, parameters = {}) {
    const { mode = 'toggle' } = parameters;
    const normalizedMode = String(mode).toLowerCase();
    const modeAliases = {
      dock: 'docked',
      docked: 'docked',
      undock: 'floating',
      undocked: 'floating',
      float: 'floating',
      floating: 'floating',
      toggle: 'toggle',
    };
    const effectiveMode = modeAliases[normalizedMode];

    if (!effectiveMode) {
      return { success: false, error: `Invalid mode: '${mode}'. Use 'docked', 'floating', or 'toggle'.` };
    }

    if (chat.isWorkspaceChatMode?.() || chat.isEmbeddedWorkspaceGenomeView?.()) {
      const ipc = (typeof window !== 'undefined' && window.ipcRenderer) || null;
      if (!ipc?.invoke) {
        return { success: false, error: 'Workspace ChatBox is unavailable.' };
      }
      try {
        const result =
          effectiveMode === 'toggle'
            ? await ipc.invoke('workspace-chat:toggle-detached')
            : await ipc.invoke('workspace-chat:set-detached', { detached: effectiveMode === 'floating' });
        if (!result?.success) {
          return { success: false, error: result?.error || 'Workspace ChatBox is unavailable.' };
        }
        const newState = result.chatDetached ? 'floating' : 'docked';
        return {
          success: true,
          message: `ChatBox layout set to ${newState}`,
          new_state: newState,
          visible: Boolean(result.chatVisible),
        };
      } catch (error) {
        if (error.name === 'AbortError') throw error;
        return { success: false, error: error.message };
      }
    }

    const chatPanel = document.getElementById('llmChatPanel');
    const dockContainer = document.getElementById('chatDockContainer');
    const dockSplitter = document.getElementById('chatDockSplitter');
    const appDiv = document.getElementById('app');

    if (!chatPanel) {
      return { success: false, error: 'ChatBox panel is not available' };
    }

    if (!dockContainer || !dockSplitter || !appDiv) {
      return { success: false, error: 'ChatBox dock layout controls are not available' };
    }

    const wasVisible = chatPanel.style.display !== 'none';
    const isDocked = chat.isDocked || chatPanel.classList.contains('docked');
    const shouldDock = effectiveMode === 'toggle' ? !isDocked : effectiveMode === 'docked';

    if (shouldDock !== isDocked) {
      if (shouldDock) {
        chat.dockChat();
      } else {
        chat.undockChat();
      }

      if (!wasVisible) {
        chat.setChatVisibility(false);
      }
    }

    const newState = shouldDock ? 'docked' : 'floating';
    return {
      success: true,
      message: `ChatBox layout set to ${newState}`,
      new_state: newState,
      minimized: chatPanel.classList.contains('minimized'),
      visible: wasVisible,
    };
  }

  /**
   * Minimize, restore, or toggle the ChatBox compact state.
   */
  static async setChatBoxMinimized(chat, parameters = {}) {
    const { action = 'toggle' } = parameters;
    const normalizedAction = String(action).toLowerCase();
    const actionAliases = {
      minimize: 'minimize',
      minimized: 'minimize',
      restore: 'restore',
      maximize: 'restore',
      expand: 'restore',
      unminimize: 'restore',
      toggle: 'toggle',
    };
    const effectiveAction = actionAliases[normalizedAction];

    if (!effectiveAction) {
      return { success: false, error: `Invalid action: '${action}'. Use 'minimize', 'restore', or 'toggle'.` };
    }

    // The workspace owns a collapsible sidebar. Embedded genome tabs have
    // no local panel, and the workspace hides the floating minimize button.
    if (chat.isEmbeddedWorkspaceGenomeView?.() || chat.isWorkspaceChatMode?.()) {
      const action = { minimize: 'hide', restore: 'show', toggle: 'toggle' }[effectiveAction];
      const result = await this.toggleChatBox(chat, { action });
      if (!result.success) return result;
      const newState = result.new_state === 'hidden' ? 'minimized' : 'restored';
      return { success: true, message: `ChatBox ${newState}`, new_state: newState };
    }

    const chatPanel = document.getElementById('llmChatPanel');
    if (!chatPanel) {
      return { success: false, error: 'ChatBox panel is not available' };
    }

    const isMinimized = chatPanel.classList.contains('minimized');
    const shouldMinimize = effectiveAction === 'toggle' ? !isMinimized : effectiveAction === 'minimize';

    if (shouldMinimize !== isMinimized) {
      chat.toggleChatMinimize();
    }

    const newState = shouldMinimize ? 'minimized' : 'restored';
    return {
      success: true,
      message: `ChatBox ${newState}`,
      new_state: newState,
    };
  }

  /**
   * Expand, collapse, or toggle the genome browser Sidebar.
   */
  static async toggleSidebar(chat, parameters = {}) {
    const { action = 'toggle' } = parameters;
    const normalizedActions = {
      expand: false,
      show: false,
      collapse: true,
      hide: true,
    };

    if (!['expand', 'collapse', 'show', 'hide', 'toggle'].includes(action)) {
      return {
        success: false,
        error: `Invalid action: '${action}'. Use 'expand', 'collapse', or 'toggle'.`,
      };
    }

    const uiManager = chat.app?.uiManager || window.genomeBrowser?.uiManager;
    const sidebar = document.getElementById('sidebar');
    if (!uiManager || typeof uiManager.setSidebarCollapsed !== 'function' || !sidebar) {
      return { success: false, error: 'Sidebar controls are not available' };
    }

    const isCollapsed = sidebar.classList.contains('collapsed') || sidebar.offsetWidth === 0;
    const shouldCollapse = action === 'toggle' ? !isCollapsed : normalizedActions[action];
    if (!uiManager.setSidebarCollapsed(shouldCollapse)) {
      return { success: false, error: 'Sidebar state could not be updated' };
    }

    return {
      success: true,
      message: `Sidebar ${shouldCollapse ? 'collapsed' : 'expanded'}`,
      new_state: shouldCollapse ? 'collapsed' : 'expanded',
    };
  }

  /**
   * Show, hide, or toggle a specific Sidebar panel.
   */
  static async toggleSidebarPanel(chat, parameters = {}) {
    const { panel_name: panelName, action = 'toggle' } = parameters;
    const normalizedAction = String(action).toLowerCase();
    const actionAliases = {
      show: 'show',
      open: 'show',
      hide: 'hide',
      close: 'hide',
      toggle: 'toggle',
    };
    const effectiveAction = actionAliases[normalizedAction];
    const panelKey = String(panelName || '')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    const panelMap = {
      gene_details: { id: 'geneDetailsSection', label: 'gene details' },
      primer_details: { id: 'primerDetailsSection', label: 'primer details' },
      read_details: { id: 'readDetailsSection', label: 'read details' },
      variant_details: { id: 'variantDetailsSection', label: 'variant details' },
      search_results: { id: 'searchResultsSection', label: 'search results' },
      bookmarks: { id: 'bookmarksSection', label: 'bookmarks' },
      bookmark: { id: 'bookmarksSection', label: 'bookmarks', normalized: 'bookmarks' },
      operon: { id: 'operonsSection', label: 'operons', normalized: 'operons' },
      operons: { id: 'operonsSection', label: 'operons' },
      tracks: { id: 'tracksSection', label: 'tracks' },
      track: { id: 'tracksSection', label: 'tracks', normalized: 'tracks' },
      features: { id: 'featuresSection', label: 'features' },
      feature: { id: 'featuresSection', label: 'features', normalized: 'features' },
      file_info: { id: 'fileInfoSection', label: 'file info' },
      statistics: { id: 'statisticsSection', label: 'statistics' },
      stats: { id: 'statisticsSection', label: 'statistics', normalized: 'statistics' },
    };

    if (!panelMap[panelKey]) {
      return {
        success: false,
        error:
          "Invalid panel_name. Use one of: 'gene_details', 'primer_details', 'read_details', 'variant_details', 'search_results', 'bookmarks', 'operons', 'tracks', 'features', 'file_info', 'statistics'.",
      };
    }

    if (!effectiveAction) {
      return { success: false, error: `Invalid action: '${action}'. Use 'show', 'hide', or 'toggle'.` };
    }

    const uiManager = chat.app?.uiManager || window.genomeBrowser?.uiManager;
    if (!uiManager || typeof uiManager.showPanel !== 'function' || typeof uiManager.closePanel !== 'function') {
      return { success: false, error: 'Sidebar panel controls are not available' };
    }

    const entry = panelMap[panelKey];
    const panel = document.getElementById(entry.id);
    if (!panel) {
      return { success: false, error: `Sidebar panel '${entry.label}' is not available` };
    }

    const computedDisplay =
      typeof window !== 'undefined' && window.getComputedStyle
        ? window.getComputedStyle(panel).display
        : panel.style.display;
    const isVisible = !panel.hidden && panel.style.display !== 'none' && computedDisplay !== 'none';
    const shouldShow = effectiveAction === 'toggle' ? !isVisible : effectiveAction === 'show';

    // A displayed section may still be in a collapsed sidebar or inactive view.
    if (shouldShow) {
      if (entry.id === 'bookmarksSection') {
        chat.app?.bookmarkPanelUI?.refresh?.();
      }
      uiManager.showPanel(entry.id);
    } else if (isVisible) {
      uiManager.closePanel(entry.id);
    }

    const canonicalName = entry.normalized || panelKey;
    return {
      success: true,
      message: `Sidebar ${entry.label} panel ${shouldShow ? 'shown' : 'hidden'}`,
      panel_name: canonicalName,
      panel_id: entry.id,
      new_state: shouldShow ? 'shown' : 'hidden',
    };
  }

  /**
   * Expand, collapse, or toggle the top banner.
   */
  static async toggleTopBanner(chat, parameters = {}) {
    const { action = 'toggle' } = parameters;
    const normalizedActions = {
      expand: false,
      show: false,
      collapse: true,
      hide: true,
    };

    if (!['expand', 'collapse', 'show', 'hide', 'toggle'].includes(action)) {
      return {
        success: false,
        error: `Invalid action: '${action}'. Use 'expand', 'collapse', or 'toggle'.`,
      };
    }

    const viewManager = chat.app?.viewManager || window.genomeBrowser?.viewManager;
    if (!viewManager || typeof viewManager.setBannerCollapsed !== 'function') {
      return { success: false, error: 'Top banner controls are not available' };
    }

    const shouldCollapse = action === 'toggle' ? !viewManager.bannerCollapsed : normalizedActions[action];
    if (!viewManager.setBannerCollapsed(shouldCollapse)) {
      return { success: false, error: 'Top banner state could not be updated' };
    }

    return {
      success: true,
      message: `Top banner ${shouldCollapse ? 'collapsed' : 'expanded'}`,
      new_state: shouldCollapse ? 'collapsed' : 'expanded',
    };
  }

  /**
   * List trusted workspace UI actions and their current availability/state.
   */
  static async listUiActions(chat, parameters = {}) {
    const actions =
      chat.app?.workspaceActions ||
      window.genomeBrowser?.workspaceActions ||
      (typeof window !== 'undefined' && window.WorkspaceActions ? new window.WorkspaceActions(chat.app || window.genomeBrowser) : null);
    if (!actions || typeof actions.list !== 'function') {
      return { success: false, error: 'WorkspaceActions is not available in this window.' };
    }
    return actions.list(parameters);
  }

  /**
   * Execute a trusted workspace UI action from the WorkspaceActions catalog.
   */
  static async runUiAction(chat, parameters = {}) {
    const actions =
      chat.app?.workspaceActions ||
      window.genomeBrowser?.workspaceActions ||
      (typeof window !== 'undefined' && window.WorkspaceActions ? new window.WorkspaceActions(chat.app || window.genomeBrowser) : null);
    if (!actions || typeof actions.run !== 'function') {
      return { success: false, error: 'WorkspaceActions is not available in this window.' };
    }
    return await actions.run(parameters);
  }

  /**
   * Switch UI style / theme
   * Changes the application's visual style preset. Color scheme is always light.
   */
  static async switchUiStyle(parameters = {}) {
    const { style_name: styleName, dark_mode: darkMode } = parameters;
    const themeManager = window.themeManager;

    if (!themeManager) {
      return {
        success: false,
        error: 'ThemeManager is not available',
      };
    }

    const availableStyles = themeManager.getAvailableStyles().map(s => s.id);
    const results = [];

    try {
      // Apply style preset if specified
      if (styleName) {
        if (!availableStyles.includes(styleName)) {
          return {
            success: false,
            error: `Unknown style: '${styleName}'`,
            available_styles: availableStyles,
            message: `Available styles: ${availableStyles.join(', ')}`,
          };
        }
        await themeManager.switchStyle(styleName);
        results.push(`Style switched to '${styleName}'`);
      }

      if (darkMode) {
        results.push('Color scheme kept in light mode');
      }

      // If neither specified, just return current state
      if (!styleName && !darkMode) {
        const currentStyle = themeManager.getCurrentStyle();
        return {
          success: true,
          message: `Current UI style: '${currentStyle}' (light mode)`,
          style_name: currentStyle,
          dark_mode: false,
          available_styles: availableStyles,
        };
      }

      return {
        success: true,
        message: results.join('. ') || 'UI style updated',
        style_name: themeManager.getCurrentStyle(),
        dark_mode: false,
      };
    } catch (error) {
      console.error(`[ChatManager] switchUiStyle error:`, error);
      return {
        success: false,
        error: error.message,
      };
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ChatWindowCommands;
} else {
  window.ChatWindowCommands = ChatWindowCommands;
}

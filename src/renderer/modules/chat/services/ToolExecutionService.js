// @ts-check
/**
 * ToolHandlerRegistry - Declarative, introspectable service-handler registry
 * for ToolExecutionService. Replaces ad-hoc per-service dispatch chains with
 * explicit priority-ordered resolvers that can be queried for coverage checks.
 */
class ToolHandlerRegistry {
  constructor() {
    this.resolvers = [];
  }

  /**
   * Register a service resolver evaluated in registration order.
   * @param {string} name - Human-readable service identifier
   * @param {(toolName: string, options: object) => Promise<object|null>|object|null} getService
   * @param {(toolName: string) => string} methodNameFor
   */
  registerService(name, getService, methodNameFor) {
    this.resolvers.push({ name, getService, methodNameFor });
    return this;
  }

  listServices() {
    return this.resolvers.map(entry => entry.name);
  }

  async resolve(toolName, options = {}) {
    for (const entry of this.resolvers) {
      const service = await entry.getService(toolName, options);
      if (!service) continue;
      const methodName = entry.methodNameFor(toolName);
      if (typeof service[methodName] === 'function') {
        return {
          serviceName: entry.name,
          methodName,
          invoke: params => service[methodName](params),
        };
      }
    }
    return null;
  }
}

/**
 * ToolExecutionService - Tool routing logic extracted from ChatManager
 */
class ToolExecutionService {
  static ToolHandlerRegistry = ToolHandlerRegistry;
  static legacyAliases = Object.freeze({
    find_gene: 'find_gene_by_name',
    search_gene_by_name: 'find_gene_by_name',
    load_genome: 'load_genome_file',
    load_fasta: 'load_genome_file',
    load_fasta_file: 'load_genome_file',
    load_genbank: 'load_genome_file',
    load_genbank_file: 'load_genome_file',
    load_gbk: 'load_genome_file',
    load_gbk_file: 'load_genome_file',
    get_circos_settings: 'get_circular_genome_settings',
    set_circos_settings: 'set_circular_genome_settings',
    toggle_circos_genome_plotter: 'toggle_circular_genome_plotter',
    load_annotation: 'load_annotation_file',
    load_bed: 'load_annotation_file',
    load_bed_file: 'load_annotation_file',
    load_gff: 'load_annotation_file',
    load_gff_file: 'load_annotation_file',
    load_gff3: 'load_annotation_file',
    load_gff3_file: 'load_annotation_file',
    load_gtf: 'load_annotation_file',
    load_gtf_file: 'load_annotation_file',
    load_variant: 'load_variant_file',
    load_vcf: 'load_variant_file',
    load_vcf_file: 'load_variant_file',
    load_reads: 'load_reads_file',
    load_bam: 'load_reads_file',
    load_bam_file: 'load_reads_file',
    load_sam: 'load_reads_file',
    load_sam_file: 'load_reads_file',
    load_wig: 'load_wig_tracks',
    load_wig_file: 'load_wig_tracks',
    load_bigwig: 'load_wig_tracks',
    load_bigwig_file: 'load_wig_tracks',
    load_bedgraph: 'load_wig_tracks',
    load_bedgraph_file: 'load_wig_tracks',
    load_track: 'load_wig_tracks',
    load_track_file: 'load_wig_tracks',
    load_tracks: 'load_wig_tracks',
    load_operon: 'load_operon_file',
    load_operons: 'load_operon_file',
    utility_download_internet_file: 'download_internet_file',
    capture_screenshot: 'capture_snapshot',
    // Primer library tools (renamed away from "annotation" framing)
    add_primer_annotation: 'save_primer',
    list_primer_annotations: 'list_primers',
    clear_primer_annotations: 'delete_primers',
  });

  constructor(app, chatManager) {
    this.app = app;
    this.chatManager = chatManager;
    this.activeAgentExecutions = new Map();
    this.handlerRegistry = this._createDefaultHandlerRegistry();
  }

  _createDefaultHandlerRegistry() {
    const registry = new ToolHandlerRegistry();
    const service = (key, className) => {
      const active = this.chatManager.services?.[key];
      if (active || this.app?.toolExecutor === this) return active;
      const Service = typeof window !== 'undefined' && window[className];
      return Service ? new Service(this.app, this.chatManager) : null;
    };
    const toMethod = toolName => this._toCamelCase(toolName);

    registry
      .registerService(
        'file',
        () => service('file', 'FileOperationService'),
        toMethod
      )
      .registerService(
        'annotation',
        (_toolName, options) => {
          // Only the local benchmark turn uses the disposable proposal ledger.
          // Review UI and external callers retain the genome's real service.
          const fixture =
            this.chatManager.benchmarkAutomationActive === true && !options.executionContext
              ? this.chatManager.benchmarkAnnotationService
              : null;
          return fixture || service('annotation', 'AnnotationService');
        },
        toMethod
      )
      .registerService('annotationWorkflow', () => this.chatManager.services?.annotationWorkflow || null, toMethod)
      .registerService(
        'blast',
        () => service('blast', 'BlastService'),
        toMethod
      )
      .registerService(
        'protein',
        () => service('protein', 'ProteinService'),
        toMethod
      )
      .registerService(
        'analysis',
        () => service('analysis', 'GenomeAnalysisService'),
        toMethod
      )
      .registerService(
        'cloning',
        () => {
          if (this.chatManager.services?.cloning) return this.chatManager.services.cloning;
          if (typeof window !== 'undefined' && typeof window.CloningService === 'function') {
            const svc = new window.CloningService(this.app, this.chatManager);
            if (this.chatManager.services) this.chatManager.services.cloning = svc;
            return svc;
          }
          return null;
        },
        toMethod
      )
      .registerService(
        'protocol',
        () => {
          if (this.chatManager.services?.protocol) return this.chatManager.services.protocol;
          if (typeof window !== 'undefined' && typeof window.ProtocolService === 'function') {
            const svc = new window.ProtocolService(this.app, this.chatManager);
            if (this.chatManager.services) this.chatManager.services.protocol = svc;
            return svc;
          }
          return null;
        },
        toMethod
      )
      .registerService(
        'primer',
        async toolName => {
          if (this._isPrimerTool(toolName)) {
            await this._ensurePrimerServiceLoaded();
          }
          if (typeof window.PrimerService !== 'function') return null;
          if (this.chatManager.services && !this.chatManager.services.primer) {
            this.chatManager.services.primer = new window.PrimerService(this.app, this.chatManager);
          }
          return this.chatManager.services?.primer || new window.PrimerService(this.app, this.chatManager);
        },
        toMethod
      );

    return registry;
  }

  async execute(toolName, parameters, options = {}) {
    try {
      // Legacy delegates may return the same invocation without bypassAgent.
      // Scope the guard to that request, never to other calls of the same tool.
      const pending = this.activeAgentExecutions.get(parameters);
      if (pending?.toolName === toolName) return pending.dispatch();
      options.signal?.throwIfAborted();
      parameters = parameters && typeof parameters === 'object' ? { ...parameters } : {};
      // Execution identity is an out-of-band runtime property. Never trust a
      // model/tool argument that attempts to supply the reserved field.
      delete parameters.__executionContext;
      if (options.executionContext && typeof options.executionContext === 'object') {
        const context = { ...options.executionContext };
        if (options.signal) Object.defineProperty(context, 'signal', { value: options.signal });
        if (typeof options.onProgress === 'function') Object.defineProperty(context, 'onProgress', { value: options.onProgress });
        parameters.__executionContext = Object.freeze(context);
      }
      if (
        !parameters.__executionContext &&
        (options.signal || typeof options.onProgress === 'function') &&
        [
          'download_internet_file',
          'utility_download_internet_file',
          'run_experiment_design_workflow',
          'design_and_verify_cloning',
          'optimize_pcr_primers',
          'optimize_diagnostic_digest',
        ].includes(toolName)
      ) {
        const ctxObj = { source: 'chatbox' };
        if (options.signal) ctxObj.signal = options.signal;
        if (typeof options.onProgress === 'function') ctxObj.onProgress = options.onProgress;
        Object.defineProperty(parameters, '__executionContext', { value: Object.freeze(ctxObj) });
      }
      if (toolName === 'kb_archive' && options.reviewedAt && !parameters.__executionContext) {
        Object.defineProperty(parameters, '__executionContext', { value: { reviewedAt: options.reviewedAt } });
      }
      const aliases = ToolExecutionService.legacyAliases;
      if (Object.hasOwn(aliases, toolName)) {
        console.log(`[ToolExecutionService] Legacy alias: '${toolName}' → '${aliases[toolName]}'`);
        toolName = aliases[toolName];
      }

      console.log(`[ToolExecutionService] Executing: ${toolName}`, {
        parameterKeys: Object.keys(parameters).filter(key => !['approvalToken', '__executionContext'].includes(key)),
      });

      // Call-only mode: the caller (a function_call benchmark) is asserting on the
      // tool selection and arguments, not on the side effect. Record the call and
      // return without running it, so an expensive or network-bound tool cannot make
      // a test about model behaviour depend on NCBI latency or a local subprocess.
      // A wrong tool in a call-only case must be scored without dispatching
      // it either. External requests carry their own execution context.
      if (this.isRecordingOnly(toolName, options)) {
        console.log(`[ToolExecutionService] Call-only mode: recording '${toolName}' without executing it`);
        const tracker = this.chatManager.toolExecutionTracker;
        const callOnlyId = tracker?.recordExecutionStart?.(toolName, parameters, { callOnly: true });
        const callOnlyResult = {
          success: true,
          tool: toolName,
          executionStatus: 'success',
          callOnly: true,
          executed: false,
          message:
            `Recorded call to '${toolName}' without executing it (call-only mode). ` +
            'Recording completes this step. Do not retry to obtain an execution result or add optional defaults. ' +
            'Correct missing or wrong arguments if needed. Otherwise submit only remaining steps, or finish by reporting the recording.',
        };
        if (callOnlyId) tracker?.recordExecutionSuccess?.(callOnlyId, callOnlyResult);
        return callOnlyResult;
      }

      // Track the in-flight execution. Without this the tracker only ever learns about
      // finished calls, so anything keyed on a 'running' status (benchmark earlyReturn)
      // can never match. Only record while a session is open — the tracker retains every
      // record it is given, so tracking ordinary chat would grow without bound.
      const tracker = this.chatManager?.toolExecutionTracker?.currentSessionId
        ? this.chatManager.toolExecutionTracker
        : null;
      const executionId = tracker?.recordExecutionStart?.(toolName, parameters);
      const log = this.chatManager?.benchmarkAutomationActive ? null : this.app?.activityLog;
      let result;
      try {
        const raw = await this._dispatch(toolName, parameters, options);
        const protocol =
          (typeof window !== 'undefined' && window.ToolResult) || require('../../../../shared/tool-result');
        result = protocol.normalize(raw);
      } catch (error) {
        const cancelled = error?.name === 'AbortError' || options.signal?.aborted;
        const dialogCancelled = error?.cancelled === true && !cancelled;
        log?.tool(toolName, options.executionContext, cancelled || dialogCancelled ? 'cancelled' : 'failed');
        if (executionId) tracker.recordExecutionFailure?.(executionId, error);
        // Cancelling a file chooser ends this tool, not the conversation.
        if (dialogCancelled) {
          return { success: false, executionStatus: 'cancelled', cancelled: true, error: error.message };
        }
        throw error;
      }
      // Many tools report failure as a result instead of throwing.
      const failed = result.success === false;
      const outcome = result.executionStatus === 'cancelled' ? 'cancelled' : failed ? 'failed' : 'success';
      log?.tool(toolName, options.executionContext, outcome);
      if (executionId) {
        if (failed) {
          tracker.recordExecutionFailure?.(
            executionId,
            new Error(result.error?.message || result.error || `${toolName} reported failure`)
          );
        } else {
          tracker.recordExecutionSuccess?.(executionId, result);
        }
      }
      return result;
    } catch (error) {
      console.error(`[ToolExecutionService] Error executing tool: ${toolName}`, error);
      throw error;
    }
  }

  static chatboxLocalTools = Object.freeze(
    new Set([
      'list_genome_tabs',
      'switch_genome_tab',
      'close_genome_tab',
      'run_on_tabs',
      'compare_genomes',
      'list_analysis_runs',
      'get_analysis_run',
      'manage_project',
      'list_plugins',
      'get_plugin_info',
      'list_skills',
      'get_skill',
      'list_protocols',
      'get_protocol',
      'select_experiment_protocols',
      'calculate_protocol_mix',
      'save_custom_protocol',
      'list_available_tools',
      'download_internet_file',
      'utility_download_internet_file',
      'get_working_directory',
      'set_working_directory',
      'view_markdown_file',
      'write_markdown_file',
      'read_document',
      'remember_memory',
      'forget_memory',
      'recall_memory',
      'search_workspace',
      'kb_search',
      'kb_get',
      'kb_upsert',
      'kb_archive',
      'add_task',
      'update_task',
      'delete_task',
      'list_tasks',
      'clear_tasks',
      'clear_completed_tasks',
      'update_agent_setting',
      'get_agent_settings',
      'toggle_agent_mode',
      'evo2_generate',
      'evo2_get_result',
      'evo2_cancel',
      'toggle_chatbox',
      'set_chatbox_layout',
      'set_chatbox_minimized',
      'utility_toggle_chatbox',
      'utility_set_chatbox_layout',
      'utility_set_chatbox_minimized',
    ])
  );

  static isWindowTool(name, parameters, chat) {
    if (ToolExecutionService.chatboxLocalTools.has(name)) return false;
    // An untargeted observation follows the pinned image preview even when
    // All Open also includes genomes. Explicit genome targets use ToolGateway.
    if (name === 'observe_ui' && parameters?.windowId === undefined && chat?.getWorkspacePreviewId?.()) return false;
    if (name === 'set_panel_layout' && parameters?.panel === 'chatbox') return false;
    if (name === 'assign_task_to_agent' && parameters?.task?.type === 'workspace_question') return false;
    return name !== 'get_agent_status';
  }

  // Inspect only the targets pinned at turn start. Do not select a window,
  // infer one from an earlier result or interpret a document as a genome.
  static workspaceTargetBlocks(chat, calls) {
    const scoped = chat.isWorkspaceChatMode?.() || chat.automation?.kind === 'agent';
    if (!calls.length || !scoped || chat.activeTurnTarget?.collaboration ||
        (chat.benchmarkAutomationActive && chat.benchmarkWorkspace)) return null;
    const targets = new Set(chat.resolveScopedWindowIds());
    const effects = typeof module !== 'undefined' && module.exports
      ? require('../../../../shared/tool-side-effects') : window.ToolSideEffects;
    const blocks = calls.map(call => {
      const { tool_name: name, parameters = {} } = call;
      const tool = Object.hasOwn(this.legacyAliases, name) ? this.legacyAliases[name] : name;
      if (!this.isWindowTool(tool, parameters, chat) || effects.isWorkspaceBenchmark(tool) ||
          chat.services?.execution?.isRecordingOnly?.(tool)) return null;
      const id = parameters?.windowId;
      if (!targets.size) return 'WINDOW_TARGET_UNAVAILABLE';
      const missingOrBlank = id === undefined || id === null || (typeof id === 'string' && !id.trim());
      if (missingOrBlank) {
        // A read of the visible plot must not fall through to the first
        // background genome. An explicit target still uses the usual checks.
        const focus = chat.activeTurnTarget?.workspaceFocus;
        if (focus?.kind === 'circular' && focus.inScope &&
            ['get_circular_genome_settings', 'set_circular_genome_settings', 'toggle_circular_genome_plotter'].includes(tool)) {
          if (!targets.has(focus.ownerWindowId)) return 'WINDOW_TARGET_UNAVAILABLE';
          if (targets.size > 1) return 'WINDOW_TARGET_REQUIRED';
        }
        if (targets.size > 1 && effects.requiresWindowTarget(tool, parameters)) return 'WINDOW_TARGET_REQUIRED';
        return id === undefined ? null : 'WINDOW_TARGET_UNAVAILABLE';
      }
      return typeof id === 'string' && targets.has(id.trim()) ? null : 'WINDOW_TARGET_UNAVAILABLE';
    });
    if (!blocks.some(Boolean)) return null;
    return calls.map((call, index) => ({ call, errorCode: blocks[index] || 'WINDOW_BATCH_WITHHELD' }));
  }

  isRecordingOnly(toolName, options = {}) {
    const tools = this.chatManager?.callOnlyTools;
    return (
      !options.executionContext &&
      Boolean(tools?.has(toolName) || (this.chatManager?.benchmarkAutomationActive === true && tools?.size))
    );
  }

  // The queue reports expected denials without running the executor. Direct
  // callers still hit the same check at dispatch, independent of repeat limits.
  getApprovalBlockReason(toolName, options = {}) {
    if (this.chatManager?.benchmarkAutomationActive !== true || this.isRecordingOnly(toolName, options)) return null;
    if (['request_annotation_approval', 'reject_annotation_changeset'].includes(toolName)) {
      return 'Curator confirmation requires an interactive session. Leave the ChangeSet for human review.';
    }
    if (['execute_actions', 'action_execute_actions'].includes(toolName)) {
      return 'Sequence-edit execution requires interactive approval even with auto_save enabled.';
    }
    return null;
  }

  // Decide before forwarding or agent routing. Only runtime metadata identifies the caller.
  interactionBlock(tool, params, options) {
    const chat = this.chatManager;
    const source = options.executionContext?.source;
    const unattended =
      options.executionContext?.unattended === true ||
      chat.isUnattendedTurn?.() ||
      chat.benchmarkAutomationActive ||
      ((options.externalRequest || options.executionContext) && !['chatbox', 'workspace-chat'].includes(source));
    const input = (field, error) => ({ success: false, code: 'INPUT_REQUIRED', field, error });
    const approval = error => ({ success: false, code: 'APPROVAL_REQUIRED', status: 'awaiting_approval', error });
    if (
      [
        'load_genome_file',
        'load_annotation_file',
        'load_variant_file',
        'load_reads_file',
        'load_wig_tracks',
        'load_operon_file',
      ].includes(tool)
    ) {
      const tracks = tool === 'load_wig_tracks';
      const path = tracks
        ? params.filePaths || params.file_paths || params.filePath || params.file_path
        : params.filePath || params.file_path || params.path;
      const hasPath = Array.isArray(path) ? path.length > 0 : typeof path === 'string' && path.trim();
      if ((!hasPath || params.showFileDialog) && (unattended || params.showFileDialog !== true)) {
        return input(tracks ? 'filePaths' : 'filePath', 'Provide a file path. No file was loaded.');
      }
    }
    if (tool === 'create_genome_tab' && params.showFileDialog && unattended) {
      return input('filePath', 'Provide a file path to load in the new tab.');
    }
    if (
      [
        'export_fasta_sequence',
        'export_genbank_format',
        'export_cds_fasta',
        'export_protein_fasta',
        'export_gff_annotations',
        'export_bed_format',
        'export_current_view_fasta',
        'export_data',
      ].includes(tool)
    ) {
      const inline =
        tool === 'export_data' &&
        String(params.format).toLowerCase() === 'fasta' &&
        params.chromosome &&
        params.start &&
        params.end;
      // The docked ChatBox has no file service. Its target renderer checks the destination.
      if (!inline && chat.services?.file?.shouldAutoSaveExport?.(params) === false) {
        return input('filename', 'Provide an authorized filename or request auto_save. No file was written.');
      }
    }
    if (
      tool === 'capture_snapshot' &&
      (params.auto_save !== undefined || params.autoSave !== undefined) &&
      !params.auto_save &&
      !params.autoSave &&
      !chat.hasScreenshotOutputPath?.(params) &&
      params.save !== false &&
      params.saveFile !== false &&
      !params.copyToClipboard &&
      !params.copy_to_clipboard &&
      !params.returnImageData &&
      !params.return_image_data &&
      !params.includeImageData &&
      !params.include_image_data &&
      !params.embedImage &&
      !params.embed_image
    ) {
      return input('filename', 'Specify a screenshot path, enable auto_save or request image data.');
    }
    if (tool === 'export_plasmid_map' && !params.filePath) {
      return input('filePath', 'Provide an authorized output file for the plasmid map.');
    }
    if (['execute_actions', 'action_execute_actions'].includes(tool)) {
      if (unattended) return approval('Review and execute the queue in the Actions panel.');
      if (!params.auto_save && !params.saveFile) {
        return input('auto_save', 'Set auto_save with an optional filename before requesting queue approval.');
      }
    }
    if (!unattended) return null;
    if (tool === 'close_genome_tab') return approval('Close this tab interactively after reviewing unsaved changes.');
    if (['clear_actions', 'action_clear_actions'].includes(tool) && params.forced !== true) {
      return approval('Review the queue in the Actions panel before clearing it.');
    }
    if (['request_annotation_approval', 'reject_annotation_changeset'].includes(tool) && !options.executionContext) {
      return approval('Leave the ChangeSet for curator review.');
    }
    if (
      tool === 'manage_project' &&
      (['delete_project', 'archive', 'delete_file', 'delete_folder', 'remove_files', 'open_external'].includes(
        params.action
      ) ||
        (params.action === 'preview_file' && params.includeText))
    ) {
      return approval('Review this operation in Project Manager.');
    }
    return null;
  }

  getPluginCatalogDecision(toolName) {
    if (!toolName.includes('.')) return { collision: false, tool: null };
    return this.chatManager.dynamicTools?.getPluginCatalogDecision?.(toolName) ||
      this.chatManager.pluginFunctionCallsIntegrator?.getPluginCatalogDecision?.(toolName) ||
      { collision: false, tool: null };
  }

  pluginCatalogBlock(toolName, options = {}) {
    if (!toolName.includes('.')) return null;
    const decision = this.getPluginCatalogDecision(toolName);
    if (decision.collision) {
      return { success: false, code: 'PLUGIN_TOOL_COLLISION', error: 'Ambiguous tool identity; resolve the catalog collision.' };
    }
    const source = options.executionContext?.source;
    if (decision.tool && (options.externalRequest || options.executionContext) &&
        !['chatbox', 'workspace-chat'].includes(source)) {
      return { success: false, code: 'PLUGIN_TOOL_SURFACE_DENIED', error: 'Plugin functions are available only through ChatBox.' };
    }
    // The original model turn may have advertised a different origin or
    // plugin version. Never redirect that call to another provider.
    const selected = !options.executionContext && this.chatManager.lastSystemPromptMetadata?.selectedTools
      ?.find(tool => tool.name === toolName);
    if (selected && (
      (selected.source === 'plugin' && (!decision.tool ||
        (selected.pluginIdentity && selected.pluginIdentity !== decision.tool.plugin_identity))) ||
      (decision.tool && selected.source && selected.source !== 'plugin')
    )) {
      return { success: false, code: 'PLUGIN_TOOL_STALE', error: 'Advertised tool is no longer the same eligible plugin. Refresh the catalog.' };
    }
    return null;
  }

  async _dispatch(toolName, parameters, options = {}) {
    // Registry surfaces are a discovery restriction, not authorization. Refuse
    // direct non-ChatBox requests as well, before any gateway or agent dispatch.
    if (
      [
        'list_action_topics',
        'list_action_reports',
        'open_action_topic',
        'run_action_safety_test',
        'list_action_test_runs',
      ].includes(toolName)
    ) {
      const source = options.executionContext?.source;
      const local = !options.executionContext && !options.externalRequest;
      const interactive = source === 'chatbox' || source === 'workspace-chat';
      if (!local && !interactive) {
        return {
          success: false,
          code: 'SURFACE_NOT_ALLOWED',
          error: 'Actions workspace tools are only available in ChatBox.',
        };
      }
    }
    const catalogBlock = this.pluginCatalogBlock(toolName, options);
    if (catalogBlock) return catalogBlock;

    const fixture = !options.executionContext && this.chatManager.activeTurnTarget?.collaboration;
    if (fixture && !fixture.allows(toolName, parameters)) {
      return { success: false, error: 'Only workspace questions and agent status are available in this fixture.' };
    }
    const reason = this.getApprovalBlockReason(toolName, options);
    if (reason) throw new Error(reason);
    if (
      this.chatManager?.benchmarkAutomationActive === true &&
      !fixture && this.chatManager.benchmarkWorkspace &&
      !options.executionContext
    ) {
      return this.chatManager.benchmarkWorkspace.execute(toolName, parameters);
    }

    const block = this.interactionBlock(toolName, parameters, options);
    if (block) return block;
    const chat = this.chatManager;
    if (chat.peerRequest?.delegated && !chat.canRunDelegatedTool(toolName, parameters)) {
      return { success: false, error: 'Delegated workspace tasks can only retrieve information.' };
    }
    if (['list_plugins', 'get_plugin_info'].includes(toolName)) {
      if (
        (options.externalRequest || options.executionContext) &&
        !['chatbox', 'workspace-chat'].includes(options.executionContext?.source)
      ) {
        return { success: false, error: 'Plugin queries require ChatBox', code: 'SURFACE_NOT_ALLOWED' };
      }
      await chat.waitForPluginManager?.();
      if (!chat.pluginManager?.queryPlugins) {
        throw Object.assign(new Error('Plugin registry unavailable'), { code: 'TOOL_NOT_FOUND' });
      }
      if (toolName === 'get_plugin_info' && !parameters.pluginId) {
        return { success: false, error: 'pluginId is required' };
      }
      return chat.pluginManager.queryPlugins(
        toolName === 'get_plugin_info' ? { pluginId: parameters.pluginId } : { ...parameters, pluginId: null }
      );
    }
    // Peer routing belongs to this ChatBox's CoordinatorAgent even on document-only hosts.
    const assignment = toolName === 'assign_task_to_agent' && parameters.task?.type === 'workspace_question';
    if (assignment || (toolName === 'get_agent_status' && (fixture || chat.isWorkspaceChatMode?.()))) {
      if (!chat.agentSystemEnabled || !chat.multiAgentSystem || options.executionContext ||
          (assignment && !chat.getDelegationPeers?.().length)) {
        return { success: false, error: 'Workspace coordination is unavailable.' };
      }
      const response = await chat.multiAgentSystem.executeTool(toolName, parameters, {
        signal: options.signal,
        dispatch: local => local(),
      });
      if (fixture && toolName === 'get_agent_status') fixture.recordStatus(response.result || {});
      return response.handled ? response.result : { success: false, error: 'Coordinator agent is disabled.' };
    }

    // Propagate turn-scoped `@` protocol references to cloning & primer design tools
    // (for this turn only, never mutating persisted lab presets) so both local and
    // gateway-routed genome-window executions honor user-referenced protocols automatically.
    const turnProtocolIds = this.chatManager?.activeTurnProtocolReferences;
    if (
      [
        'plan_cloning_strategy',
        'design_and_verify_cloning',
        'run_experiment_design_workflow',
        'export_cloning_protocol',
        'design_primers',
        'optimize_pcr_primers',
        'simulate_cloning',
      ].includes(toolName) &&
      Array.isArray(turnProtocolIds) &&
      turnProtocolIds.length > 0 &&
      !this.chatManager?.isBenchmarkMode?.() &&
      !parameters?.referencedProtocolIds
    ) {
      parameters = { ...parameters, referencedProtocolIds: [...turnProtocolIds] };
    }

    // Workspace Chat Mode & explicit cross-window targeting:
    // Any non-ChatBox-local tool targeting another genome window (or originating
    // from the docked Workspace ChatBox sidebar) executes through ToolGateway on
    // the target genome window's InternalMCPServer so every genome stays isolated.
    if (ToolExecutionService.isWindowTool(toolName, parameters, chat)) {
      const requestedWindowId =
        typeof parameters?.windowId === 'string' && parameters.windowId.trim() ? parameters.windowId.trim() : null;
      // Automation inherits the gateway's receiving tab. Direct dispatch
      // must enforce the same boundary as the model's batch preflight.
      if (chat.automation?.kind === 'agent' && requestedWindowId &&
          !chat.activeTurnTarget?.targetIds?.includes(requestedWindowId)) {
        return { success: false, errorCode: 'WINDOW_TARGET_UNAVAILABLE', error: 'Target outside the receiving tab.' };
      }
      const isWorkspaceChat = Boolean(this.chatManager?.isWorkspaceChatMode?.());
      const isForeignWindow = Boolean(
        requestedWindowId && this.app?.windowId && requestedWindowId !== this.app.windowId
      );
      if (
        (isWorkspaceChat || isForeignWindow) &&
        typeof this.chatManager?.executeToolViaWorkspaceGateway === 'function'
      ) {
        const response = await this.chatManager.executeToolViaWorkspaceGateway(toolName, parameters, options);
        // Unwrap these state receipts so the actual position or new tab ID
        // is exposed at the same path for local and gateway-routed calls.
        let finalResult = response;
        if (
          [
            'create_genome_tab',
            'set_panel_layout',
            'list_action_topics',
            'list_action_reports',
            'open_action_topic',
            'apply_track_preset',
          ].includes(toolName) &&
          response?.executedVia === 'ChatManager' &&
          response.result
        ) {
          finalResult = {
            ...response.result,
            success: response.success !== false && response.result.success === true,
            executedVia: response.executedVia,
            _meta: response._meta,
          };
        }
        if (
          toolName === 'create_genome_tab' &&
          isWorkspaceChat &&
          finalResult?.success === true &&
          finalResult?.windowId &&
          typeof this.chatManager?.adoptOpenedTurnGenomeTab === 'function'
        ) {
          try {
            const scopeUpdate = await this.chatManager.adoptOpenedTurnGenomeTab(finalResult.windowId);
            if (scopeUpdate?.adopted) {
              return {
                ...finalResult,
                scopeUpdated: true,
                activeGenomeWindowIds: scopeUpdate.activeGenomeWindowIds,
                ...(scopeUpdate.newlyAvailableTools.length
                  ? { newlyAvailableTools: scopeUpdate.newlyAvailableTools }
                  : {}),
              };
            }
          } catch (adoptError) {
            console.warn(
              '[ToolExecutionService] Could not adopt newly created genome tab into turn scope:',
              adoptError?.message || adoptError
            );
          }
        }
        if (
          isWorkspaceChat &&
          ['open_construct_in_tab', 'export_cloning_protocol', 'run_experiment_design_workflow'].includes(toolName) &&
          finalResult?.success !== false
        ) {
          const inner =
            finalResult?.result && typeof finalResult.result === 'object' && finalResult.executedVia
              ? finalResult.result
              : finalResult;
          const openedGenomeWindowIds = [];
          const openedDocumentContextIds = [];
          const addWindowId = id => {
            if (typeof id === 'string' && id.trim() && !openedGenomeWindowIds.includes(id.trim())) {
              openedGenomeWindowIds.push(id.trim());
            }
          };
          const addDocId = id => {
            if (typeof id === 'string' && id.trim() && !openedDocumentContextIds.includes(id.trim())) {
              openedDocumentContextIds.push(id.trim());
            }
          };
          if (toolName === 'open_construct_in_tab') {
            addWindowId(inner?.windowId);
            for (const src of inner?.openedSourceTabs || []) addWindowId(src?.windowId);
          } else if (toolName === 'export_cloning_protocol') {
            if (inner?.openedInTab) addDocId(inner?.contextId);
          } else if (toolName === 'run_experiment_design_workflow') {
            const tab = inner?.deliverables?.constructTab;
            addWindowId(tab?.windowId);
            for (const src of tab?.openedSourceTabs || []) addWindowId(src?.windowId);
            const rep = inner?.deliverables?.report;
            if (rep?.openedInTab) addDocId(rep?.contextId);
          }
          if (typeof this.chatManager?.adoptOpenedTurnGenomeTab === 'function') {
            for (const winId of openedGenomeWindowIds) {
              try {
                await this.chatManager.adoptOpenedTurnGenomeTab(winId);
              } catch (adoptError) {
                console.warn(
                  '[ToolExecutionService] Could not adopt newly opened construct/source genome tab into turn scope:',
                  adoptError?.message || adoptError
                );
              }
            }
          }
          if (typeof this.chatManager?.adoptOpenedTurnDocumentTab === 'function') {
            for (const docId of openedDocumentContextIds) {
              try {
                await this.chatManager.adoptOpenedTurnDocumentTab(docId);
              } catch (adoptError) {
                console.warn(
                  '[ToolExecutionService] Could not adopt newly opened report document tab into turn scope:',
                  adoptError?.message || adoptError
                );
              }
            }
          }
        }
        return finalResult;
      }
    }

    {
      if (toolName === 'apply_track_preset') {
        if (
          (options.externalRequest || options.executionContext) &&
          !['chatbox', 'workspace-chat'].includes(options.executionContext?.source)
        ) {
          return { success: false, error: 'Track presets require ChatBox', code: 'SURFACE_NOT_ALLOWED' };
        }
        await chat.waitForPluginManager?.();
        if (!chat.pluginManager?.trackPresets?.applyPreset) {
          return { success: false, error: 'Track preset service unavailable in this window' };
        }
        return chat.pluginManager.trackPresets.applyPreset(parameters || {});
      }

      // --- PRIORITY 1: MULTI-AGENT SETTINGS (if handled exclusively) ---
      if (
        ['update_agent_setting', 'get_agent_settings', 'toggle_agent_mode'].includes(toolName) &&
        this.chatManager.agentSettingsManager
      ) {
        const handlerName = toolName.replace(/([-_][a-z])/gi, $1 => $1.toUpperCase().replace('-', '').replace('_', ''));
        if (typeof this.chatManager.agentSettingsManager[handlerName] === 'function') {
          return await this.chatManager.agentSettingsManager[handlerName](parameters);
        }
      }

      // Evo 2 jobs bypass agent routing and share the GUI's main-process service.
      if (['evo2_generate', 'evo2_get_result', 'evo2_cancel'].includes(toolName)) {
        const service = this.chatManager.services?.evo2;
        if (!service) throw new Error('Evo 2 service is unavailable.');
        return service[this._toCamelCase(toolName)](parameters);
      }

      // The three workspace tools are explicitly routed to the window-local
      // reference service, not the similarly named queued Actions or agents.
      if (['list_action_topics', 'list_action_reports', 'open_action_topic'].includes(toolName)) {
        const { __executionContext, ...input } = parameters;
        if (toolName === 'list_action_topics') return this.chatManager.listActionTopics(input);
        if (toolName === 'list_action_reports') return this.chatManager.listActionReports(input);
        return this.chatManager.openActionTopic(input);
      }

      // Keep synthetic tests and their audit inside this ChatBox window.
      if (['run_action_safety_test', 'list_action_test_runs'].includes(toolName)) {
        const { __executionContext, ...input } = parameters;
        if (__executionContext && __executionContext.source !== 'chatbox') {
          return { success: false, error: 'Actions tests are only available in ChatBox.' };
        }
        return toolName === 'run_action_safety_test'
          ? this.chatManager.runActionSafetyTest(input, options.signal)
          : this.chatManager.listActionTestRuns(input);
      }

      // Task handlers also live in the docked ChatBox, which loads no genome services.
      const taskService = this.chatManager.services?.task;
      if (taskService && typeof taskService[this._toCamelCase(toolName)] === 'function') {
        return await taskService[this._toCamelCase(toolName)](parameters);
      }

      if (toolName === 'get_working_directory' ||
          (ToolExecutionService.chatboxLocalTools.has(toolName) && this.chatManager.isWorkspaceChatMode?.())) {
        return this.chatManager.executeLocalTool(toolName, parameters, { required: true });
      }

      // Window controls always run against this renderer, including calls delegated by MCP.
      if (
        [
          'close_genome_tab',
          'detach_genome_tab',
          'reorder_genome_tabs',
          'open_plasmid_analysis',
          'export_plasmid_map',
          'set_display_mode',
          'create_genome_tab',
          'manage_project',
          'toggle_gel_electrophoresis',
          'toggle_dna_marker_browser',
          'toggle_restriction_enzyme_browser',
          'toggle_circular_genome_plotter',
          'get_circular_genome_settings',
          'set_circular_genome_settings',
          'list_ui_actions',
          'run_ui_action',
          'set_panel_layout',
          'get_viewer_layout',
          'set_viewer_layout',
          'observe_ui',
          'interact_ui',
        ].includes(toolName)
      ) {
        return await this.chatManager.executeLocalTool(toolName, parameters);
      }

      // --- PRIORITY 2: REGISTERED SERVICE HANDLERS ---
      const resolvedHandler = await this.handlerRegistry.resolve(toolName, options);
      if (resolvedHandler) {
        return await resolvedHandler.invoke(parameters);
      }

      // Explicit plugin identities use the same catalog/dispatch guard rather
      // than allowing an agent to infer a handler from dotted syntax.
      if (toolName.includes('.') && this.getPluginCatalogDecision(toolName).tool) {
        return this._dispatchRemaining(toolName, parameters, undefined, options);
      }

      // --- PRIORITY 3: MULTI-AGENT ROUTING (when enabled) ---
      if (this.chatManager.agentSystemEnabled && this.chatManager.multiAgentSystem && !options.bypassAgent) {
        let dispatched;
        const dispatch = local => {
          options.signal?.throwIfAborted();
          dispatched ??= this._dispatchRemaining(toolName, parameters, local, options);
          return dispatched;
        };
        this.activeAgentExecutions.set(parameters, { toolName, dispatch });
        try {
          const response = await this.chatManager.multiAgentSystem.executeTool(toolName, parameters, {
            signal: options.signal,
            executionContext: parameters.__executionContext,
            dispatch,
          });
          // A negative tool result, a thrown error and a void return are all
          // terminal once an agent took ownership of this invocation.
          if (response?.handled) return response.result;
          if (dispatched) return dispatched;
          if (response?.success) return response.result;
        } finally {
          this.activeAgentExecutions.delete(parameters);
        }
      }
      return this._dispatchRemaining(toolName, parameters, undefined, options);
    }
  }

  async _dispatchRemaining(toolName, parameters, local, options = {}) {
    {
      const catalogBlock = this.pluginCatalogBlock(toolName, { executionContext: parameters.__executionContext });
      if (catalogBlock) return catalogBlock;
      const decision = this.getPluginCatalogDecision(toolName);
      // Special handling for known MCP tools that match their server IDs
      const knownMcpToolServerMapping = {
        'deep-gene-research': 'deep-gene-research',
      };

      if (knownMcpToolServerMapping[toolName] && this.chatManager.mcpServerManager) {
        const serverId = knownMcpToolServerMapping[toolName];
        if (
          this.chatManager.mcpServerManager.activeServers &&
          this.chatManager.mcpServerManager.activeServers.has(serverId)
        ) {
          try {
            return await this.chatManager.mcpServerManager.executeToolOnServer(serverId, toolName, parameters);
          } catch (directError) {
            console.warn(`[ToolExecutionService] Direct MCP Routing Failed for ${toolName}:`, directError.message);
          }
        }
      }
      if (this.chatManager.mcpServerManager) {
        const mcpTool = this.chatManager.mcpServerManager.getAllAvailableTools().find(t => t.name === toolName);
        if (mcpTool) {
          return await this.chatManager.mcpServerManager.executeToolOnServer(mcpTool.serverId, toolName, parameters);
        }
      }

      // --- PRIORITY 4: DYNAMIC REGISTRY TOOLS (Plugin Integrator) ---
      if (window.toolsRegistry && window.toolsRegistry[toolName]) {
        console.log(`[ToolExecutionService] Executing dynamic tool: ${toolName}`);

        if (this.app.toolsIntegrator) {
          return await this.app.toolsIntegrator.executeTool(toolName, parameters);
        } else if (typeof window.executeDynamicTool === 'function') {
          return await window.executeDynamicTool(toolName, parameters);
        }
      }

      // A dotted name is syntax, not evidence of an installed, callable
      // plugin. Do not fall back to arbitrary or guessed plugin handlers.
      if (toolName.includes('.')) {
        if (!decision.tool) {
          return { success: false, code: 'PLUGIN_TOOL_UNAVAILABLE', error: 'Plugin tool is not currently registered and eligible.' };
        }
        const integrator = this.chatManager.pluginFunctionCallsIntegrator;
        if (integrator?.isPluginFunction(toolName)) {
          return await integrator.executePluginFunction(toolName, parameters, options.signal);
        }
        // The canonical manager still revalidates eligibility immediately
        // before invocation. A missing integrator does not widen the catalog.
        if (!integrator && typeof this.chatManager.pluginManager?.executeFunctionByName === 'function') {
          return await this.chatManager.pluginManager.executeFunctionByName(toolName, parameters, options.signal);
        }
        return { success: false, code: 'PLUGIN_TOOL_UNAVAILABLE', error: 'Plugin catalog changed before invocation.' };
      }

      // --- PRIORITY 5: ACTION MANAGER TOOLS ---
      const actionManagerTools = {
        copy_sequence: true,
        action_copy_sequence: true,
        cut_sequence: true,
        action_cut_sequence: true,
        paste_sequence: true,
        action_paste_sequence: true,
        delete_sequence: true,
        action_delete_sequence: true,
        insert_sequence: true,
        action_insert_sequence: true,
        replace_sequence: true,
        action_replace_sequence: true,
        execute_actions: true,
        action_execute_actions: true,
        get_action_list: true,
        action_get_action_list: true,
        show_action_list: true,
        action_show_action_list: true,
        clear_actions: true,
        action_clear_actions: true,
        get_clipboard_content: true,
        action_get_clipboard_content: true,
      };

      if (actionManagerTools[toolName]) {
        if (typeof this.chatManager.executeActionTool === 'function') {
          // Strip 'action_' prefix if present to get canonical tool name
          const canonicalName = toolName.startsWith('action_') ? toolName.substring(7) : toolName;
          return await this.chatManager.executeActionTool(canonicalName, parameters);
        }
      }

      // --- PRIORITY 6: MICROBE GENOMICS FUNCTIONS ---
      // Navigation tools are handled by NavigationManager (P7/P8), skip here
      const navigationTools = new Set(['navigate_to_position', 'navigate_to', 'zoom_in', 'zoom_out']);
      if (window.MicrobeGenomicsFunctions && !navigationTools.has(toolName)) {
        const mgfMethodName = this._toCamelCase(toolName);
        if (typeof window.MicrobeGenomicsFunctions[mgfMethodName] === 'function') {
          console.log(`[ToolExecutionService] Routing to MicrobeGenomicsFunctions.${mgfMethodName}`);
          return await window.MicrobeGenomicsFunctions[mgfMethodName](...this._extractMGFArgs(toolName, parameters));
        }
      }

      // --- PRIORITY 7: LOCAL NATIVE FALLBACKS ---
      // We will map any remaining ChatManager functions manually
      const camelCaseMethod = this._toCamelCase(toolName);
      if (typeof this.chatManager[camelCaseMethod] === 'function') {
        return await this.chatManager[camelCaseMethod](parameters);
      }

      // Special cases
      switch (toolName) {
        case 'navigate_to_position':
        case 'navigate_to':
          if (this.app.navigationManager) {
            const r = this.app.navigationManager.navigateToPosition(
              parameters.chromosome,
              parameters.start,
              parameters.end
            );
            return { success: r.success, chromosome: r.chromosome, start: r.start, end: r.end };
          }
          break;
        case 'zoom_in':
          if (this.app.navigationManager) {
            const r = this.app.navigationManager.zoomIn(parameters.factor || 2);
            return { success: r.success, factor: r.factor };
          }
          break;
        case 'zoom_out':
          if (this.app.navigationManager) {
            const r = this.app.navigationManager.zoomOut(parameters.factor || 2);
            return { success: r.success, factor: r.factor };
          }
          break;
      }

      // --- PRIORITY 8: CHATMANAGER LEGACY ROUTING FALLBACK ---
      if (typeof this.chatManager.executeLocalTool === 'function') {
        const localResult = await this.chatManager.executeLocalTool(toolName, parameters);
        if (localResult !== undefined) {
          console.log(`[ToolExecutionService] Resolved '${toolName}' via ChatManager.executeLocalTool fallback`);
          return localResult;
        }
      }

      if (local) return local();
      throw Object.assign(new Error(`Unknown tool: ${toolName}`), { code: 'TOOL_NOT_FOUND' });
    }
  }

  // Utility to convert snake_case (MCP format) to camelCase (JS method format)
  _toCamelCase(str) {
    return str.replace(/([-_][a-z])/gi, $1 => {
      return $1.toUpperCase().replace('-', '').replace('_', '');
    });
  }

  _isPrimerTool(toolName) {
    return [
      'calculate_primer_properties',
      'design_primers',
      'check_primer_dimer',
      'find_primer_binding_sites',
      // Canonical library tool names
      'save_primer',
      'list_primers',
      'delete_primers',
      // Deprecated aliases (still routed for back-compat)
      'add_primer_annotation',
      'list_primer_annotations',
      'clear_primer_annotations',
    ].includes(toolName);
  }

  async _ensurePrimerServiceLoaded() {
    await this._ensureScriptGlobal('PrimerDesigner', 'modules/PrimerDesigner.js');
    await this._ensureScriptGlobal('PrimerService', 'modules/chat/services/PrimerService.js');
  }

  async _ensureScriptGlobal(globalName, scriptPath) {
    if (typeof window[globalName] !== 'undefined') return;

    if (typeof document === 'undefined') {
      if (!this.chatManager || typeof this.chatManager.loadScript !== 'function') {
        throw new Error(`${globalName} is not loaded and no script loader is available.`);
      }
      await this.chatManager.loadScript(scriptPath);
      if (typeof window[globalName] !== 'undefined') return;
      throw new Error(`${globalName} failed to initialize after loading ${scriptPath}.`);
    }

    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = scriptPath;
      script.onload = () => {
        setTimeout(() => {
          if (typeof window[globalName] !== 'undefined') {
            resolve();
          } else {
            reject(new Error(`${globalName} failed to initialize after loading ${scriptPath}.`));
          }
        }, 0);
      };
      script.onerror = () => reject(new Error(`Failed to load ${scriptPath}.`));
      document.head.appendChild(script);
    });
  }

  // Extract positional arguments for MicrobeGenomicsFunctions static methods
  // These methods expect individual args, not a params object
  _extractMGFArgs(toolName, parameters) {
    if (toolName === 'calculate_molecular_weight') {
      const { sequence, dna, dna_sequence, protein, protein_sequence, type } = parameters || {};
      return [sequence || dna || dna_sequence || protein || protein_sequence, type || 'auto'];
    }

    if (toolName === 'translate_dna' && parameters) {
      const seq = parameters.dna || parameters.sequence || parameters.dna_sequence;
      if (typeof seq === 'string') {
        const { frame, options } = window.MicrobeGenomicsFunctions.translationArgsFromParameters(parameters);
        return [seq, frame, options];
      }
    }

    if (toolName === 'find_orfs' && parameters) {
      const seq = parameters.dna || parameters.sequence || parameters.dna_sequence;
      if (typeof seq === 'string') {
        const minLength = Number(parameters.min_length ?? parameters.minLength);
        const geneticCode = parameters.genetic_code ?? parameters.geneticCode ?? parameters.transl_table;
        const alternativeStarts = parameters.alternative_starts ?? parameters.alternativeStarts;
        return [
          seq,
          Number.isFinite(minLength) && minLength > 0 ? minLength : 30,
          {
            ...(geneticCode !== undefined && geneticCode !== null && geneticCode !== '' ? { geneticCode } : {}),
            alternativeStarts: alternativeStarts === true || String(alternativeStarts).toLowerCase() === 'true',
          },
        ];
      }
    }

    if (toolName === 'reverse_complement' && parameters) {
      return [parameters.dna ?? parameters.sequence ?? parameters.dna_sequence, parameters];
    }

    const argMappings = {
      search_sequence_motif: [], // Pass full params object - searchSequenceMotif handles object deconstruction internally
      find_gene: ['name'], // legacy alias
      find_gene_by_name: ['name'],
      search_gene_by_locus_tag: ['locusTag', 'locus_tag', 'identifier'],
      search_by_position: ['chromosome', 'position'],
      search_intergenic_regions: ['chromosome', 'minLength', 'min_length'],
      compute_gc: ['dna', 'sequence', 'dna_sequence'],
      translate_dna: ['dna', 'sequence', 'dna_sequence', 'reading_frame', 'frame'],
      find_orfs: ['dna', 'sequence', 'dna_sequence'],
      calculate_entropy: ['sequence', 'dna', 'dna_sequence'],
      calc_region_gc: ['chromosome', 'start', 'end'],
      calculate_melting_temp: ['dna', 'sequence', 'dna_sequence'],
      analyze_codon_usage: ['dna', 'sequence', 'dna_sequence'],
      predict_promoter: ['seq', 'sequence'],
      predict_rbs: ['seq', 'sequence'],
      predict_terminator: ['seq', 'sequence'],
      get_coding_sequence: ['identifier', 'gene_name', 'geneName'],
      jump_to_gene: ['geneName', 'identifier', 'name'],
      get_upstream_region: ['geneObj', 'length'],
      get_downstream_region: ['geneObj', 'length'],
      zoom_in: ['factor'],
      zoom_out: ['factor'],
      scroll_left: ['bp', 'amount'],
      scroll_right: ['bp', 'amount'],
      get_current_region: [],
    };

    const argNames = argMappings[toolName];
    if (!argNames || !parameters) {
      // Fallback: pass the entire parameters object as-is
      return [parameters];
    }

    // For tools that take a single primary argument, find it from parameters
    const args = [];
    for (const name of argNames) {
      if (parameters[name] !== undefined) {
        args.push(parameters[name]);
      }
    }

    // If we found at least one arg, return them; otherwise pass params object
    return args.length > 0 ? args : [parameters];
  }
}

// Make it available globally if needed by plugin system
if (typeof window !== 'undefined') {
  window.ToolExecutionService = ToolExecutionService;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ToolExecutionService;
}

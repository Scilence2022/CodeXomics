// @ts-check
/**
 * ToolExecutionPolicy applies hardcoded AI tool execution rules.
 */
class ToolExecutionPolicy {
  constructor(options = {}) {
    const CapabilityPolicyClass =
      options.CapabilityPolicyClass ||
      (typeof window !== 'undefined' && window.ToolCapabilityPolicy) ||
      (typeof globalThis !== 'undefined' && globalThis.ToolCapabilityPolicy);

    if (!CapabilityPolicyClass) {
      throw new Error('ToolCapabilityPolicy is required before ToolExecutionPolicy');
    }

    this.chatManager = options.chatManager || null;
    this.normalizeToolParams =
      typeof options.normalizeToolParams === 'function'
        ? options.normalizeToolParams
        : (toolName, parameters = {}) => this.defaultNormalizeToolParams(toolName, parameters);
    this.getDocument =
      typeof options.getDocument === 'function'
        ? options.getDocument
        : () => (typeof document !== 'undefined' ? document : null);
    this.capabilityPolicy = options.capabilityPolicy || new CapabilityPolicyClass();
  }

  defaultNormalizeParams(params) {
    if (!params || typeof params !== 'object') return {};
    if (Array.isArray(params)) {
      return params.map(value => (value && typeof value === 'object' ? this.defaultNormalizeParams(value) : value));
    }
    const sorted = {};
    Object.keys(params)
      .sort()
      .forEach(key => {
        const val = params[key];
        if (val !== undefined) {
          sorted[key] = val && typeof val === 'object' ? this.defaultNormalizeParams(val) : val;
        }
      });

    if (sorted.primerSequence && (!sorted.sequence || sorted.sequence === sorted.primerSequence)) {
      sorted.sequence = sorted.primerSequence;
      delete sorted.primerSequence;
    }

    return sorted;
  }

  defaultNormalizeToolParams(toolName, parameters = {}) {
    const normalized = this.defaultNormalizeParams(parameters);

    if (toolName === 'design_primers') {
      const hasResolvedTarget =
        normalized.geneName ||
        (normalized.chromosome && (normalized.start !== undefined || normalized.end !== undefined));
      if (hasResolvedTarget) {
        delete normalized.targetSequence;
        delete normalized.targetMetadata;
      }
    }

    if (toolName === 'find_primer_binding_sites') {
      const hasTemplateContext = normalized.chromosome || normalized.sequence || normalized.primerSequence;
      if (hasTemplateContext) {
        delete normalized.templateSequence;
      }
    }

    return normalized;
  }

  getToolKey(tool) {
    if (this.chatManager && typeof this.chatManager.getToolExecutionKey === 'function') {
      return this.chatManager.getToolExecutionKey(tool.tool_name, tool.parameters);
    }

    return `${tool.tool_name}:${JSON.stringify(this.normalizeToolParams(tool.tool_name, tool.parameters))}`;
  }

  isExecutionFeedbackMessage(message) {
    return Boolean(
      message?.content &&
      (message.role === 'system' ||
        message.role === 'tool' ||
        (message.role === 'user' && message.__codexomicsToolFeedback === true))
    );
  }

  /**
   * Structured record of what a history message executed, when the loop
   * attached one. Reading this beats grepping the message for
   * "<tool> executed successfully": the phrase can appear inside external tool
   * output, one tool name can be a substring of another, and the native
   * `tool`-role transcript does not contain the phrase at all.
   * @param {object} message
   * @returns {Array<{tool: string, parameters: object, success: boolean}>|null}
   */
  getMessageToolExecutions(message) {
    const executions = message?.__codexomicsToolExecutions;
    return Array.isArray(executions) && executions.length > 0 ? executions : null;
  }

  /** True when this message records a successful execution of `toolName`. */
  messageRecordsSuccessfulExecution(message, toolName) {
    const executions = this.getMessageToolExecutions(message);
    if (executions) {
      return executions.some(execution => execution.success && execution.tool === toolName);
    }
    return Boolean(
      this.isExecutionFeedbackMessage(message) && message.content.includes(`${toolName} executed successfully`)
    );
  }

  hasViewStateChangedSinceLastExecution(toolName, conversationHistory) {
    if (!conversationHistory || !Array.isArray(conversationHistory)) {
      return false;
    }

    let lastExecIdx = -1;
    for (let i = conversationHistory.length - 1; i >= 0; i--) {
      const msg = conversationHistory[i];
      if (this.messageRecordsSuccessfulExecution(msg, toolName)) {
        lastExecIdx = i;
        break;
      }
    }

    if (lastExecIdx === -1) {
      return false;
    }

    const viewChangingTools = [
      'navigate_to_position',
      'jump_to_gene',
      'jump_to_feature',
      'focus_on_gene',
      'scroll_left',
      'scroll_right',
      'pan_left',
      'pan_right',
      'zoom_in',
      'zoom_out',
      'close_view',
      'switch_genome_tab',
      'close_genome_tab',
      'detach_genome_tab',
      'reorder_genome_tabs',
      'open_plasmid_analysis',
      'set_display_mode',
      'set_viewer_layout',
      'create_genome_tab',
      'switch_to_view',
      'open_new_view',
      'restore_view_state',
      'load_genome_file',
      'load_annotation_file',
      'toggle_track',
      'toggle_annotation_track',
      'set_track_settings',
      'set_all_track_settings',
      'highlight_region',
      'remove_highlight',
      'clear_highlights',
      'interact_ui',
    ];

    for (let i = lastExecIdx + 1; i < conversationHistory.length; i++) {
      const msg = conversationHistory[i];
      if (this.isExecutionFeedbackMessage(msg) || this.getMessageToolExecutions(msg)) {
        for (const viewTool of viewChangingTools) {
          if (this.messageRecordsSuccessfulExecution(msg, viewTool)) {
            console.log(
              `[Policy] View state changed since last execution of ${toolName} due to subsequent successful ${viewTool}`
            );
            return true;
          }
        }
      }
    }

    return false;
  }

  shouldAllowToolExecution(tool, conversationHistory = [], currentRound, toolResults = []) {
    const toolKey = this.getToolKey(tool);
    const toolName = tool.tool_name;

    if (this.areAiSecurityRestrictionsDisabled()) {
      console.debug(`[Policy] Skipping repeat limits for ${toolName}`);
      return true;
    }

    const { name: applicablePolicyName, policy: applicablePolicy } = this.capabilityPolicy.getPolicyForTool(toolName);

    if (applicablePolicyName) {
      console.log(`[Policy] Applied ${applicablePolicyName} policy to ${toolName}`);
    }

    if (!this.shouldAllowWithinGlobalLimits(toolName, toolKey, applicablePolicyName, conversationHistory)) {
      return false;
    }

    if (!applicablePolicy) {
      console.log(`[Policy] Unknown tool, applying default once-per-round policy: ${toolName}`);
      const alreadyExecuted = this.chatManager.wasToolExecutedSuccessfully(toolKey, conversationHistory);
      return !alreadyExecuted;
    }

    return this.evaluatePolicyCondition(
      applicablePolicyName,
      applicablePolicy.policy,
      tool,
      toolKey,
      conversationHistory,
      toolResults,
      currentRound
    );
  }

  areAiSecurityRestrictionsDisabled() {
    const configManager = this.chatManager?.configManager;
    if (!configManager || typeof configManager.get !== 'function') {
      return false;
    }

    const directValue = configManager.get('generalSettings.disableAiSecurityRestrictions', undefined);
    if (directValue !== undefined) {
      return directValue === true;
    }

    const generalSettings = configManager.get('generalSettings', {}) || {};
    return generalSettings.disableAiSecurityRestrictions === true;
  }

  shouldAllowWithinGlobalLimits(toolName, toolKey, applicablePolicyName, conversationHistory) {
    const exemptedPolicies = [
      'scroll_operations',
      'zoom_operations',
      'system_utility',
      'repeatable_ui_operations',
      'screenshot_operations',
      'visual_observation',
      'visual_interaction',
      'research_task_polling',
      'evo2_job_control',
    ];
    if (exemptedPolicies.includes(applicablePolicyName)) {
      return true;
    }

    const chatboxSettings = this.chatManager.configManager.get('chatboxSettings') || {};
    const maxSameToolIdenticalParams =
      chatboxSettings.maxSameToolIdenticalParams ||
      this.chatManager.configManager.get('llm.maxSameToolIdenticalParams', 2);

    const identicalExecutionCount = this.chatManager.getToolExecutionCount(toolKey, conversationHistory);
    if (identicalExecutionCount >= maxSameToolIdenticalParams) {
      if (this.hasViewStateChangedSinceLastExecution(toolName, conversationHistory)) {
        console.log(
          `[Policy] View state has changed since last successful run. Bypassing identical execution limit for ${toolName}`
        );
      } else {
        console.log(
          `[Policy] Maximum identical tool execution limit reached (${maxSameToolIdenticalParams}): ${toolName}`
        );
        return false;
      }
    }

    const exemptedFromTotalLimit = [
      'scroll_operations',
      'zoom_operations',
      'search',
      'analysis',
      'state',
      'external_api',
      'primer_design',
      'feature_navigation',
      'position_navigation',
      'track_operations',
      'system_utility',
      'screenshot_operations',
      'research_task_polling',
      'evo2_job_control',
    ];

    if (!exemptedFromTotalLimit.includes(applicablePolicyName)) {
      const maxSameToolDifferentParams =
        chatboxSettings.maxSameToolDifferentParams ||
        this.chatManager.configManager.get('llm.maxSameToolDifferentParams', 3);
      const totalExecutionCount = this.chatManager.getToolExecutionCountByName(toolName, conversationHistory);
      if (totalExecutionCount >= maxSameToolDifferentParams) {
        console.log(`[Policy] Maximum total tool execution limit reached (${maxSameToolDifferentParams}): ${toolName}`);
        return false;
      }
    }

    return true;
  }

  evaluatePolicyCondition(policyName, policyType, tool, toolKey, conversationHistory, toolResults, currentRound) {
    const toolName = tool.tool_name;

    if (policyType === 'always_allowed') {
      return true;
    }

    if (policyType === 'bounded_repeat') {
      const chatboxSettings = this.chatManager.configManager?.get('chatboxSettings', {}) || {};
      if (toolName === 'open_new_view' && chatboxSettings.enableRepeatedOpenNewView === false) {
        const alreadyPlanned = toolResults.some(r => r.tool === toolName);
        return !alreadyPlanned;
      }

      const configuredLimit = Number(chatboxSettings.maxRepeatedOpenNewViewCalls);
      const maxCallsPerRound = Number.isFinite(configuredLimit)
        ? Math.max(1, Math.min(Math.trunc(configuredLimit), 20))
        : 20;
      const plannedCalls = toolResults.filter(r => r.tool === toolName).length;
      if (plannedCalls >= maxCallsPerRound) {
        console.log(`[Policy] Maximum repeatable calls per round reached (${maxCallsPerRound}): ${toolName}`);
        return false;
      }
      return true;
    }

    if (policyType === 'bounded_visual_observation') {
      return this.shouldAllowVisualObservation(tool, toolKey, conversationHistory, toolResults);
    }

    if (policyType === 'bounded_visual_interaction') {
      return this.shouldAllowVisualInteraction(tool, conversationHistory, toolResults);
    }

    if (policyName === 'file_operations') {
      const wasSuccessful = this.chatManager.wasToolExecutedSuccessfully(toolKey, conversationHistory);
      if (wasSuccessful) {
        console.log(`[Policy] File operation already succeeded with same parameters: ${toolName}`);
        return false;
      }
      return true;
    }

    if (policyType === 'once_per_round') {
      const executedInCurrentRound = toolResults.some(r => r.tool === toolName);
      if (executedInCurrentRound) {
        console.log(`[Policy] Operation already executed in current round: ${toolName}`);
        return false;
      }
      return true;
    }

    if (policyName === 'zoom_operations') {
      return this.allowIfNotRecent(toolName, conversationHistory, 5000, 'Zoom operation rate limited');
    }

    if (policyName === 'external_api') {
      return this.shouldAllowExternalApiOperation(toolName, toolKey, conversationHistory);
    }

    if (policyName === 'track_operations') {
      return this.shouldAllowTrackOperation(tool, conversationHistory);
    }

    if (policyName === 'state') {
      return this.shouldAllowStateQuery(toolName, toolKey, conversationHistory);
    }

    if (policyType === 'parameter_based') {
      return this.allowIfNoSuccessfulExistingExecution(toolName, toolKey, conversationHistory);
    }

    return true;
  }

  shouldAllowVisualObservation(tool, toolKey, conversationHistory = [], toolResults = []) {
    const toolName = tool.tool_name;
    const chatboxSettings = this.chatManager?.configManager?.get?.('chatboxSettings', {}) || {};
    const configuredLimit = Number(chatboxSettings.maxVisualObservationsPerTurn);
    const maxPerTurn = Number.isFinite(configuredLimit)
      ? Math.max(1, Math.min(Math.trunc(configuredLimit), 10))
      : 4;

    // Count visual observations only within the active turn so later user turns
    // get a fresh observation budget.
    let turnStart = 0;
    for (let i = conversationHistory.length - 1; i >= 0; i--) {
      if (conversationHistory[i]?.__codexomicsTurnStart === true) {
        turnStart = i;
        break;
      }
    }
    const turnHistory = conversationHistory.slice(turnStart);
    let turnObservations = 0;
    for (const msg of turnHistory) {
      const executions = this.getMessageToolExecutions(msg);
      if (executions) {
        turnObservations += executions.filter(ex => ex.success && ex.tool === toolName).length;
      } else if (this.messageRecordsSuccessfulExecution(msg, toolName)) {
        turnObservations += 1;
      }
    }

    const plannedInRound = toolResults.filter(r => r.tool === toolName).length;
    if (turnObservations + plannedInRound >= maxPerTurn) {
      console.log(`[Policy] Maximum visual observations per turn reached (${maxPerTurn}): ${toolName}`);
      return false;
    }

    // Avoid repeating the exact same observation back-to-back without any
    // intervening UI/view state change.
    const existingExecution = this.chatManager?.findExistingExecution?.(toolKey, turnHistory);
    if (existingExecution && existingExecution.success) {
      if (this.hasViewStateChangedSinceLastExecution(toolName, turnHistory)) {
        console.log(`[Policy] View state changed since last ${toolName}; allowing refreshed observation`);
        return true;
      }
      console.log(`[Policy] Visual observation already succeeded with same parameters and no intervening view change: ${toolName}`);
      return false;
    }

    return true;
  }

  shouldAllowVisualInteraction(tool, conversationHistory = [], toolResults = []) {
    const toolName = tool.tool_name;
    const chatboxSettings = this.chatManager?.configManager?.get?.('chatboxSettings', {}) || {};
    const configuredLimit = Number(chatboxSettings.maxVisualInteractionsPerTurn);
    const maxPerTurn = Number.isFinite(configuredLimit)
      ? Math.max(1, Math.min(Math.trunc(configuredLimit), 20))
      : 8;

    let turnStart = 0;
    for (let i = conversationHistory.length - 1; i >= 0; i--) {
      if (conversationHistory[i]?.__codexomicsTurnStart === true) {
        turnStart = i;
        break;
      }
    }
    const turnHistory = conversationHistory.slice(turnStart);
    let turnInteractions = 0;
    for (const msg of turnHistory) {
      const executions = this.getMessageToolExecutions(msg);
      if (executions) {
        turnInteractions += executions.filter(ex => ex.success && ex.tool === toolName).length;
      } else if (this.messageRecordsSuccessfulExecution(msg, toolName)) {
        turnInteractions += 1;
      }
    }

    const plannedInRound = toolResults.filter(r => r.tool === toolName).length;
    if (turnInteractions + plannedInRound >= maxPerTurn) {
      console.log(`[Policy] Maximum visual interactions per turn reached (${maxPerTurn}): ${toolName}`);
      return false;
    }

    return true;
  }

  shouldAllowStateQuery(toolName, toolKey, conversationHistory) {
    const existingExecution = this.chatManager.findExistingExecution(toolKey, conversationHistory);
    if (!existingExecution || !existingExecution.success) {
      return true;
    }

    if (this.hasViewStateChangedSinceLastExecution(toolName, conversationHistory)) {
      console.log(`[Policy] State changed since last ${toolName}; allowing refreshed state query`);
      return true;
    }

    console.log(
      `[Policy] State query already succeeded with same parameters and no intervening state change: ${toolName}`
    );
    return false;
  }

  allowIfNoSuccessfulExistingExecution(toolName, toolKey, conversationHistory) {
    const existingExecution = this.chatManager.findExistingExecution(toolKey, conversationHistory);
    if (existingExecution && existingExecution.success) {
      console.log(`[Policy] ${toolName} already executed with same parameters`);
      return false;
    }
    return true;
  }

  allowIfNotRecent(toolName, conversationHistory, windowMs, message) {
    const recentExecution = this.chatManager.findRecentExecution(toolName, conversationHistory, windowMs);
    if (recentExecution) {
      console.log(`[Policy] ${message}: ${toolName}`);
      return false;
    }
    return true;
  }

  shouldAllowExternalApiOperation(toolName, toolKey, conversationHistory) {
    const existingExecution = this.chatManager.findExistingExecution(toolKey, conversationHistory);
    if (existingExecution && existingExecution.success) {
      console.log(`[Policy] External API call already succeeded with same parameters: ${toolName}`);
      return false;
    }

    return true;
  }

  normalizeTrackName(trackName) {
    if (!trackName) return '';
    const lower = String(trackName).toLowerCase();
    if (lower === 'action') return 'actions';
    if (lower === 'primer') return 'primers';
    return lower;
  }

  getTrackMapping() {
    return {
      genes: 'trackGenes',
      gc: 'trackGC',
      gc_content: 'trackGC',
      variants: 'trackVariants',
      reads: 'trackReads',
      proteins: 'trackProteins',
      primers: 'trackPrimers',
      primer: 'trackPrimers',
      wigtracks: 'trackWIG',
      wigTracks: 'trackWIG',
      sequence: 'trackSequence',
      actions: 'trackActions',
      action: 'trackActions',
      blast: 'trackBlast',
      blast_results: 'trackBlast',
    };
  }

  getTrackCheckbox(trackName) {
    const doc = this.getDocument();
    if (!doc || typeof doc.getElementById !== 'function' || !trackName) {
      return null;
    }

    const trackMapping = this.getTrackMapping();
    const checkboxId = trackMapping[String(trackName).toLowerCase()] || trackMapping[trackName];
    return checkboxId ? doc.getElementById(checkboxId) : null;
  }

  resolveRequestedVisibleState(trackName, action, visible, fallbackVisible) {
    if (visible !== undefined) {
      return visible;
    }

    if (action === 'show') {
      return true;
    }

    if (action === 'hide') {
      return false;
    }

    if (action === 'toggle') {
      if (fallbackVisible !== undefined) {
        return fallbackVisible;
      }

      const checkbox = this.getTrackCheckbox(trackName);
      return checkbox ? !checkbox.checked : undefined;
    }

    return undefined;
  }

  shouldAllowTrackOperation(tool, conversationHistory) {
    const currentTrack = tool.parameters?.trackName || tool.parameters?.track_name;
    const currentAction = tool.parameters?.action;
    const currentVisible = tool.parameters?.visible;
    const normalizedCurrentTrack = this.normalizeTrackName(currentTrack);
    const currentVisibleState = this.resolveRequestedVisibleState(currentTrack, currentAction, currentVisible);

    const now = Date.now();
    const timeWindowMs = 3000;

    for (let i = conversationHistory.length - 1; i >= 0; i--) {
      const msg = conversationHistory[i];
      if (msg.role !== 'assistant' || (!msg.content && !msg.tool_calls)) {
        continue;
      }

      const matchingTool = this.extractRecentTrackTool(msg.content, msg);
      if (!matchingTool || !matchingTool.parameters) {
        continue;
      }

      const estimatedTimestamp = now - (conversationHistory.length - 1 - i) * 1000;
      if (now - estimatedTimestamp >= timeWindowMs) {
        continue;
      }

      const recentTrack = matchingTool.parameters?.trackName || matchingTool.parameters?.track_name;
      const recentAction = matchingTool.parameters?.action;
      const recentVisible = matchingTool.parameters?.visible;
      const fallbackVisible = this.getToggleResultVisibleState(conversationHistory, i);
      const recentVisibleState = this.resolveRequestedVisibleState(
        recentTrack,
        recentAction,
        recentVisible,
        fallbackVisible
      );

      if (
        normalizedCurrentTrack === this.normalizeTrackName(recentTrack) &&
        tool.parameters?.surface === matchingTool.parameters?.surface &&
        tool.parameters?.windowId === matchingTool.parameters?.windowId &&
        currentVisibleState === recentVisibleState &&
        currentVisibleState !== undefined
      ) {
        console.log(
          `[Policy] Track toggle rate limited for same track with same action: ${currentTrack} (${currentAction || currentVisible})`
        );
        return false;
      }
    }

    return true;
  }

  extractRecentTrackTool(content, message = null) {
    // Native rounds keep the calls in tool_calls and leave content null/prose.
    const trackTools = ['toggle_track', 'toggle_annotation_track'];
    for (const call of message?.tool_calls || []) {
      const name = call?.function?.name;
      if (!trackTools.includes(name)) continue;
      try {
        return { tool_name: name, parameters: JSON.parse(call.function.arguments || '{}') };
      } catch (error) {
        return { tool_name: name, parameters: {} };
      }
    }

    try {
      const parsed = JSON.parse(content);
      if (
        (parsed.tool_name === 'toggle_track' || parsed.tool_name === 'toggle_annotation_track') &&
        parsed.parameters
      ) {
        return parsed;
      }
    } catch (error) {
      try {
        const multipleToolCalls = this.chatManager.parseMultipleToolCalls(content);
        return multipleToolCalls.find(
          tool => tool.tool_name === 'toggle_track' || tool.tool_name === 'toggle_annotation_track'
        );
      } catch (parseError) {
        return null;
      }
    }

    return null;
  }

  getToggleResultVisibleState(conversationHistory, assistantIndex) {
    if (assistantIndex + 1 >= conversationHistory.length || conversationHistory[assistantIndex + 1].role !== 'tool') {
      return undefined;
    }

    try {
      const toolResult = JSON.parse(conversationHistory[assistantIndex + 1].content);
      if (toolResult && toolResult.visible !== undefined) {
        return toolResult.visible;
      }
    } catch (error) {
      return undefined;
    }

    return undefined;
  }
}

if (typeof window !== 'undefined') {
  window.ToolExecutionPolicy = ToolExecutionPolicy;
}

if (typeof globalThis !== 'undefined') {
  globalThis.ToolExecutionPolicy = ToolExecutionPolicy;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ToolExecutionPolicy;
}

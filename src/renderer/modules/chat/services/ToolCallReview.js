const reviewExecutionService = typeof module !== 'undefined' && module.exports
  ? require('./ToolExecutionService') : window.ToolExecutionService;
const reviewToolSideEffects = typeof module !== 'undefined' && module.exports
  ? require('../../../../shared/tool-side-effects') : window.ToolSideEffects;

/**
 * Reason recorded when a model asks for a tool the prompt did not advertise.
 * Produced by analyzeLLMResponse(), consumed by
 * expandAdvertisedToolsForRejectedCalls(); they must not drift apart.
 */
const UNADVERTISED_TOOL_REASON = 'Tool was not advertised for the current request';
/** Bound on how many times one turn may widen its advertised tool set. */
const MAX_TOOL_EXPANSIONS_PER_TURN = 3;
/** Bound on follow-up companion tools appended alongside a mid-turn expansion. */
const MAX_COMPANION_TOOLS_PER_EXPANSION = 8;

// These actions only change the current interface. Absence from the list is
// not a denial: a matching model judgment still needs a human approval.
const REVERSIBLE_UI_TOOLS = new Set([
  'set_panel_layout',
  'set_viewer_layout',
  'toggle_chatbox',
  'set_chatbox_layout',
  'set_chatbox_minimized',
  'toggle_sidebar',
  'toggle_sidebar_panel',
  'toggle_top_banner',
  'toggle_track',
  'set_display_mode',
  'toggle_settings_modal',
  'open_plasmid_analysis',
  'switch_ui_style',
  'switch_to_view',
  'switch_genome_tab',
  'navigate_to_position',
  'jump_to_gene',
  'pan_left',
  'pan_right',
  'zoom_in',
  'zoom_out',
  'zoom_to_gene',
  'highlight_region',
  'select_gene',
  'select_sequence_region',
]);
const PANEL_MISMATCH = 'State-changing tool call does not match the requested panel placement';
const MODEL_MISMATCH = 'Model did not find explicit intent for the proposed change';

class ToolCallReview {
  static isInstructionalRequest(ChatRequestLanguage, message) {
    const text = ChatRequestLanguage.maskQuoted(message).trim();
    return (
      /\b(?:how\s+(?:do|can|should|would)\s+(?:i|we)|how\s+to|show\s+me\s+how|explain\s+how|walk\s+me\s+through|(?:give|show|write|provide|need|want)\s+(?:me\s+|us\s+)?(?:a\s+|an\s+)(?:\w+\s+)?tutorials?|^(?:a\s+)?tutorials?\b(?!\s+(?:videos?|topics?))|tutorials?\s+(?:on|for|about)|examples?\s+(?:of|for)|give\s+me\s+\w*\s*examples?|demonstrate|syntax\s+for|what\s+would[\s\S]{0,80}\bcall\s+look\s+like|what\s+does[\s\S]{0,60}\bdo)\b/i.test(
        text
      ) || ChatRequestLanguage.isInstructional(text)
    );
  }
  static isAppTool(chat, name) {
    // Some shipped client tools (e.g. get_genome_info) have a registry schema
    // but are not listed in the legacy renderer's builtInToolsMap.
    return chat.builtInToolsMap?.has(name) || chat.dynamicTools?.toolsByName?.get(name)?.source === 'app_registry';
  }

  static isAutonomousDesignRouteActive(chat) {
    return Boolean(
      !chat.peerRequest &&
      !chat.isUnattendedTurn?.() &&
      (chat.chatBoxSettingsManager?.getSetting?.('toolPermissionMode', 'risk') ?? 'risk') === 'design_auto'
    );
  }

  static async getModelIntent(chat, language, originalMessage, analyzed, { selection, signal, cache } = {}) {
    if (chat.hasFullChatAccess?.()) return null;
    const mode = chat.chatBoxSettingsManager?.getSetting('toolIntentMode', 'model') ?? 'model';
    if (
      mode === 'keywords' ||
      chat.benchmarkAutomationActive ||
      !selection?.providerKey ||
      !chat.llmConfigManager?.classifyToolIntent ||
      !signal ||
      !cache ||
      chat.isInstructionalRequest(originalMessage) ||
      language.isNegative(originalMessage) ||
      !/[\p{L}\p{N}]/u.test(language.maskQuoted(originalMessage)) ||
      originalMessage.length > 4000
    ) {
      return null;
    }
    if (this.shouldRecoverBeforeToolExecution(analyzed)) return null;

    const autonomousDesign = this.isAutonomousDesignRouteActive(chat);
    const candidates = (analyzed.toolCalls || []).flatMap((call, index) =>
      this.isAppTool(chat, call.tool_name) &&
      !chat.isReadOnlyToolForInformationalRequest(call.tool_name, call.parameters) &&
      !(autonomousDesign && reviewToolSideEffects?.isAutonomousDesignWorkflowCall?.(call.tool_name, call.parameters)) &&
      !chat.services?.execution?.getApprovalBlockReason?.(call.tool_name)
        ? [{ index, tool: call.tool_name, parameters: this.approvalParameters(call.parameters, 700) }]
        : []
    );
    if (!candidates.length || candidates.length > 12) return null;
    const key = JSON.stringify(candidates.map(({ tool, parameters }) => ({ tool, parameters })));
    if (!cache.has(key)) {
      if (cache.size >= 3) return null;
      const check = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
      try {
        const approved = await chat.llmConfigManager.classifyToolIntent(
          selection,
          originalMessage,
          candidates.map(({ tool, parameters }) => ({ tool, parameters })),
          check,
          signal
        );
        check.throwIfAborted();
        cache.set(key, approved);
      } catch (error) {
        signal.throwIfAborted();
        cache.set(key, null);
        console.debug('[ChatBox] Using local intent rules because model intent is unavailable:', error.name);
      }
    }
    const approved = cache.get(key);
    if (!Array.isArray(approved)) return null;
    return new Map(candidates.map(({ index }, offset) => [index, approved.includes(offset)]));
  }

  static approvalParameters(parameters, limit = 1800) {
    return (
      JSON.stringify(parameters ?? {}, (key, value) =>
        /password|secret|token|api[_-]?key|credential|authorization/i.test(key) ? '[redacted]' : value
      ) || '{}'
    )
      .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
      .slice(0, limit);
  }

  static getToolPermission(chat, { tool_name: name, parameters } = {}) {
    if (chat.peerRequest?.delegated && !chat.canRunDelegatedTool(name, parameters)) return 'block';
    if (chat.benchmarkAutomationActive) return 'allow';
    const mode = chat.chatBoxSettingsManager?.getSetting('toolPermissionMode', 'risk') ?? 'risk';
    if (chat.hasFullChatAccess?.()) return 'allow';
    // This only removes the extra ChatBox prompt. The independently evaluated
    // intent, tool execution policies and tool-specific checks still apply.
    if (mode === 'full') return 'allow';
    if (mode !== 'ask' && this.isWorkspaceQuestion(chat, name, parameters)) return 'allow';
    const protocol =
      (typeof window !== 'undefined' && window.ToolSideEffects) ||
      (typeof require === 'function' && require('../../../../shared/tool-side-effects'));
    const known = this.isAppTool(chat, name);
    const readOnly =
      known &&
      chat.isReadOnlyToolForInformationalRequest(name, parameters) &&
      (name === 'manage_project' || protocol?.isReadOnlyToolCall?.(name, parameters));
    if (readOnly) return 'allow';
    if (mode === 'read_only') return 'block';
    if (
      known &&
      this.isAutonomousDesignRouteActive(chat) &&
      protocol?.isAutonomousDesignWorkflowCall?.(name, parameters)
    ) {
      return 'allow';
    }
    const blankTab =
      name === 'create_genome_tab' &&
      Object.entries(parameters || {}).every(([key, value]) => key === 'showFileDialog' && value === false);
    if (known && mode !== 'ask' && (blankTab || REVERSIBLE_UI_TOOLS.has(name))) return 'allow';
    return 'ask';
  }

  static canConfirmWindowTarget(chat, targetBlocks) {
    if (!Array.isArray(targetBlocks) || !targetBlocks.length) return false;
    // Out-of-scope or missing-scope targets must never be redirected by a prompt.
    if (targetBlocks.some(item => item.errorCode === 'WINDOW_TARGET_UNAVAILABLE')) return false;
    if (chat.isUnattendedTurn?.() || chat.peerRequest?.delegated) return false;
    const mode = chat.chatBoxSettingsManager?.getSetting('toolPermissionMode', 'risk') ?? 'risk';
    if (mode === 'read_only') return false;
    return true;
  }

  static reviewApproval(tools, signal, originalMessage = '', options = {}) {
    const requests = tools.filter(tool => tool.requiresIntentApproval);
    if (!requests.length) return Promise.resolve(true);
    if (signal?.aborted) return Promise.resolve(false);
    if (typeof document === 'undefined') return Promise.reject(new Error('No approval UI available'));

    const needsWindowTarget = requests.some(tool => tool.confirmWindowTarget);
    const scopedWindows = Array.isArray(options?.scopedWindows)
      ? options.scopedWindows.filter(win => win && typeof win.windowId === 'string' && win.windowId.trim())
      : [];
    if (needsWindowTarget && !scopedWindows.length) return Promise.reject(new Error('No approval targets'));
    const allowedIds = new Set(scopedWindows.map(win => win.windowId));
    const defaultWindowId =
      typeof options?.activeWindowId === 'string' && allowedIds.has(options.activeWindowId)
        ? options.activeWindowId
        : scopedWindows[0]?.windowId || null;

    const translate = (key, fallback) => window.i18nManager?.t?.(`chat.${key}`, { defaultValue: fallback }) ?? fallback;
    const dialog = document.createElement('dialog');
    dialog.className = 'chat-tool-authorization';
    dialog.setAttribute('aria-label', translate('toolApprovalTitle', 'Approve proposed tool actions?'));
    const title = document.createElement('h2');
    title.textContent = translate('toolApprovalTitle', 'Approve proposed tool actions?');
    const detail = document.createElement('p');
    detail.textContent = translate(
      'toolApprovalDetails',
      'Review these actions. The pending batch will not run unless you approve.'
    );
    const content = document.createElement('div');
    content.className = 'chat-tool-authorization-content';
    content.tabIndex = 0;
    const request = document.createElement('blockquote');
    if (needsWindowTarget) {
      detail.textContent = translate(
        'toolApprovalWindowTarget',
        'Multiple genome tabs are in scope. Confirm the target tab for each action below. Nothing in this batch will run until you approve.'
      );
      if (originalMessage) {
        request.style.whiteSpace = 'pre-wrap';
        request.style.overflowWrap = 'anywhere';
        request.textContent = originalMessage;
      }
    } else if (requests.some(tool => tool.confirmIntent)) {
      detail.textContent = translate(
        'toolApprovalIntent',
        'Check that these actions and their targets match your request. Nothing in this batch will run until you approve.'
      );
      request.style.whiteSpace = 'pre-wrap';
      request.style.overflowWrap = 'anywhere';
      request.textContent = originalMessage;
    }
    const targetSelectors = new Map();
    const list = document.createElement('ul');
    for (const tool of requests) {
      const row = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = tool.tool_name;
      row.append(name);
      if (tool.confirmWindowTarget) {
        const targetGroup = document.createElement('div');
        Object.assign(targetGroup.style, {
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          margin: '0.4rem 0',
        });
        const label = document.createElement('label');
        label.textContent = translate('toolApprovalTargetLabel', 'Target tab') + ':';
        const select = document.createElement('select');
        select.className = 'chat-tool-target-select';
        Object.assign(select.style, {
          flex: '1',
          minWidth: '0',
          padding: '0.25rem 0.45rem',
          borderRadius: '0.35rem',
          border: '1px solid var(--border-color, #d0d5dd)',
          background: 'var(--bg-secondary, #f8fafc)',
          color: 'var(--text-primary, #182230)',
        });
        const activeSuffix = translate('toolApprovalActiveTab', 'Active');
        for (const win of scopedWindows) {
          const option = document.createElement('option');
          option.value = win.windowId;
          const displayName = win.genomeName || win.title || win.windowId;
          const baseLabel = displayName === win.windowId ? win.windowId : `${displayName} (${win.windowId})`;
          option.textContent = win.windowId === defaultWindowId ? `${baseLabel} · ${activeSuffix}` : baseLabel;
          if (win.windowId === defaultWindowId) option.selected = true;
          select.append(option);
        }
        targetSelectors.set(tool, select);
        targetGroup.append(label, select);
        row.append(targetGroup);
      }
      if (tool.cleanupPreview) {
        const preview = document.createElement('pre');
        preview.style.whiteSpace = 'pre-wrap';
        preview.style.overflowWrap = 'anywhere';
        preview.textContent = JSON.stringify(tool.cleanupPreview, null, 2).replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
        row.append(preview);
      }
      const params = document.createElement('pre');
      params.style.whiteSpace = 'pre-wrap';
      params.style.overflowWrap = 'anywhere';
      params.textContent = this.approvalParameters(tool.parameters, Infinity);
      row.append(params);
      list.append(row);
    }
    const actions = document.createElement('div');
    actions.className = 'chat-tool-authorization-actions';
    const cancel = document.createElement('button');
    cancel.className = 'btn btn-secondary';
    cancel.textContent = translate('toolApprovalCancel', 'Cancel');
    cancel.autofocus = true;
    const approve = document.createElement('button');
    approve.className = 'btn btn-primary';
    approve.textContent = translate('toolApprovalAllow', 'Approve once');
    actions.append(cancel, approve);
    content.append(detail);
    if (request.textContent) content.append(request);
    content.append(list);
    dialog.append(title, content, actions);

    return new Promise((resolve, reject) => {
      let settled = false;
      const observer = new MutationObserver(() => {
        if (!dialog.isConnected || !dialog.open) fail();
      });
      const finish = (accepted, error) => {
        if (settled) return;
        settled = true;
        clearTimeout(revealTimer);
        observer.disconnect();
        signal?.removeEventListener('abort', abort);
        dialog.remove();
        if (error) reject(error);
        else resolve(accepted);
      };
      const fail = () => finish(false, new Error('Approval dialog unavailable'));
      // Bound the IPC round trip only. A visible card waits for the user.
      const revealTimer = options.revealWorkspace
        ? setTimeout(() => finish(false, new DOMException('ChatBox reveal timed out', 'TimeoutError')), 10000)
        : null;
      const abort = () => finish(false);
      cancel.addEventListener('click', abort, { once: true });
      approve.addEventListener('click', event => {
        if (!event.isTrusted || settled || signal?.aborted || !dialog.isConnected || !dialog.open) return;
        for (const [tool, select] of targetSelectors.entries()) {
          const selectedWindowId = typeof select.value === 'string' ? select.value.trim() : '';
          if (!allowedIds.has(selectedWindowId)) {
            fail();
            return;
          }
          tool.parameters = { ...(tool.parameters || {}), windowId: selectedWindowId };
        }
        finish(true);
      });
      dialog.addEventListener(
        'cancel',
        event => {
          event.preventDefault();
          abort();
        },
        { once: true }
      );
      signal?.addEventListener('abort', abort, { once: true });
      dialog.addEventListener('close', fail, { once: true });

      const show = () => {
        if (settled) return;
        clearTimeout(revealTimer);
        try {
          document.body.append(dialog);
          dialog.showModal();
          if (!dialog.open || dialog.checkVisibility?.() === false) return fail();
          observer.observe(document.body, { childList: true });
          observer.observe(dialog, { attributes: true, attributeFilter: ['open'] });
          cancel.focus({ preventScroll: true });
        } catch {
          fail();
        }
      };
      if (!options.revealWorkspace) return show();
      Promise.resolve()
        .then(() => !settled && options.revealWorkspace())
        .then(result => (result?.success && result.chatVisible ? show() : fail()))
        .catch(fail);
    });
  }

  static analyzeProviderResponse(chat, response, originalMessage) {
    return (
      chat.services?.intent?.analyzeResponse?.(response, {
        allowTextToolCalls: !chat.isInstructionalRequest(originalMessage),
      }) || null
    );
  }

  static analyzeLLMResponse(chat, ChatRequestLanguage, response, originalMessage = '', options = {}) {
    const analyzed = options.analyzed ?? this.analyzeProviderResponse(chat, response, originalMessage);
    if (analyzed) {
      let toolCalls = Array.isArray(analyzed.toolCalls) ? analyzed.toolCalls : [];
      toolCalls = toolCalls.map(
        ({ requiresIntentApproval: _untrusted, confirmIntent: _ignored, confirmWindowTarget: _ignoredTarget, ...call }) =>
          call.tool_name === 'capture_screenshot' ? { ...call, tool_name: 'capture_snapshot' } : call
      );
      const invalidToolCalls = Array.isArray(analyzed.invalidToolCalls)
        ? analyzed.invalidToolCalls
        : Array.isArray(analyzed.malformedToolCalls)
          ? analyzed.malformedToolCalls
          : [];
      const fullAccess = chat.hasFullChatAccess?.();
      const actionRequested = chat.requestRequiresToolExecutionAnywhere(originalMessage, '');
      const bareCommand = ChatRequestLanguage.bareWorkspaceCommand(originalMessage);
      const placements = actionRequested ? ChatRequestLanguage.panelPlacementRequests(originalMessage) : [];
      const negative = ChatRequestLanguage.isNegative(originalMessage);
      const mixedWithProhibition = actionRequested && negative;
      const permitted = mixedWithProhibition ? chat.getSequentialActionRequirements(originalMessage).requirements : [];
      // The classifier returns the same empty list for uncertainty and rejection.
      // Only a human may resolve that ambiguity, and only inside the requested scope.
      const mode = chat.chatBoxSettingsManager?.getSetting('toolPermissionMode', 'risk') ?? 'risk';
      const source = ChatRequestLanguage.maskQuoted(originalMessage).trim();
      const askBeforeApply =
        /\b(?:ask|confirm)(?:\s+(?:me|with me))?\s+before\s+(?:apply(?:ing)?|making changes|saving|running)\b|(?:应用|执行|保存|修改)前.{0,8}确认|先.{0,6}确认再(?:应用|执行|保存|修改)/i.test(source);
      // Short follow-ups and Chinese imperatives can lack the leading verb
      // required by the automatic execution rules. They only qualify for review.
      const question = /^(?:what|why|when|where|who|how|does|is|should|explain)\b|[?？]$|是什么|什么意思|是否/i.test(source);
      const changeCue =
        /^(?:please\s+)?(?:go ahead|proceed|do it|write it|carry on)\b|^(?:请|帮我|请帮我)?(?:继续|执行|应用|确认修改|按此操作|照做|把.+?(?:改成|移到|保存|删除))/.test(source.toLowerCase());
      const canConfirmIntent =
        (mode === 'risk' || mode === 'design_auto' || mode === 'ask') &&
        !chat.isUnattendedTurn?.() &&
        !chat.peerRequest?.delegated &&
        !chat.isInstructionalRequest(originalMessage) &&
        !negative &&
        (actionRequested || (!question && (askBeforeApply || changeCue)));
      const autonomousDesign = this.isAutonomousDesignRouteActive(chat);
      const suppressedToolCalls = [];
      toolCalls = toolCalls.filter((toolCall, index) => {
        const { tool_name: name, parameters } = toolCall;
        if (fullAccess || chat.isReadOnlyToolForInformationalRequest(name, parameters)) return true;

        const model = options.modelIntent?.get(index);
        const placementMismatch =
          placements.length > 0 &&
          (name !== 'set_panel_layout' ||
            !placements.some(
              ({ panel, position }) => parameters?.panel === panel && parameters?.position === position
            ));
        const withinScope =
          (!bareCommand || name === bareCommand) &&
          !placementMismatch &&
          (!mixedWithProhibition || permitted.some(requirement => requirement.matcher(name, { parameters })));
        const isAutonomousDesignCall =
          autonomousDesign &&
          !negative &&
          !chat.isInstructionalRequest(originalMessage) &&
          !question &&
          this.isAppTool(chat, name) &&
          reviewToolSideEffects?.isAutonomousDesignWorkflowCall?.(name, parameters);
        if (withinScope && isAutonomousDesignCall) {
          if (askBeforeApply) toolCall.confirmIntent = true;
          return true;
        }
        const intentMatches = model ?? actionRequested;
        if (withinScope && canConfirmIntent && (!intentMatches || askBeforeApply) && this.isAppTool(chat, name)) {
          toolCall.confirmIntent = true;
          return true;
        }
        if (withinScope && intentMatches) return true;
        suppressedToolCalls.push({
          ...toolCall,
          reason: placementMismatch
            ? PANEL_MISMATCH
            : model === false
              ? MODEL_MISMATCH
              : 'State-changing tool call suppressed for an informational request',
        });
        return false;
      });
      const selectedToolNames = new Set(
        (chat.lastSystemPromptMetadata?.selectedTools || []).map(tool => tool.name).filter(Boolean)
      );
      if (selectedToolNames.size > 0) {
        const advertisedCalls = [];
        for (const toolCall of toolCalls) {
          if (selectedToolNames.has(toolCall.tool_name)) {
            advertisedCalls.push(toolCall);
          } else {
            invalidToolCalls.push({
              ...toolCall,
              reason: `${UNADVERTISED_TOOL_REASON}: ${toolCall.tool_name}`,
            });
          }
        }
        toolCalls = advertisedCalls;
      }
      // In interactive ChatBox turns, an omitted windowId in multi-genome scope
      // routes to the confirmation dialog so the user can confirm/choose the
      // target tab instead of hitting a dead-end block. Out-of-scope targets,
      // read-only mode, and unattended/delegated runs still stop before dispatch.
      const rawTargetBlocks = reviewExecutionService.workspaceTargetBlocks(chat, toolCalls);
      let targetBlocks = rawTargetBlocks;
      if (this.canConfirmWindowTarget(chat, rawTargetBlocks)) {
        for (const item of rawTargetBlocks) {
          if (item.errorCode === 'WINDOW_TARGET_REQUIRED') {
            item.call.confirmWindowTarget = true;
          }
        }
        targetBlocks = null;
      }
      const requestConsistentCalls = [];
      for (const toolCall of targetBlocks ? [] : toolCalls) {
        const mismatchReason = !fullAccess && chat.getToolCallRequestMismatchReason(toolCall, originalMessage);
        if (mismatchReason) {
          invalidToolCalls.push({ ...toolCall, reason: mismatchReason });
          continue;
        }
        if (chat.dynamicTools && typeof chat.dynamicTools.validateToolCall === 'function') {
          // Execution keys deliberately discard presentation and other fields.
          // Validate and execute the arguments the caller actually supplied.
          // When windowId is deferred to the human target-confirmation dialog,
          // validate all other fields and additionalProperties strictly first.
          const includeWindowRoutingParams = ToolCallReview.isMultiGenomeTurn(chat);
          const paramsToValidate = toolCall.confirmWindowTarget
            ? { ...(toolCall.parameters || {}), windowId: '__pending_user_target__' }
            : toolCall.parameters;
          const validation = chat.dynamicTools.validateToolCall(toolCall.tool_name, paramsToValidate, {
            includeWindowRoutingParams,
          });
          if (!validation.valid) {
            invalidToolCalls.push({
              ...toolCall,
              reason: `Tool arguments failed schema validation: ${validation.errors.join('; ')}`,
            });
            continue;
          }
        }
        requestConsistentCalls.push(toolCall);
      }
      toolCalls = requestConsistentCalls;
      const text = String(analyzed.displayText ?? analyzed.text ?? analyzed.content ?? '');
      return {
        ...analyzed,
        targetBlocks,
        text,
        toolCalls,
        suppressedToolCalls,
        invalidToolCalls,
        stopReason: analyzed.stopReason || analyzed.finishReason || null,
        reasoningText: String(analyzed.reasoningText || ''),
        hasToolCallIntent: Boolean(
          targetBlocks ||
          analyzed.hasToolCallIntent ||
          analyzed.hasToolLikeContent ||
          invalidToolCalls.length > 0 ||
          suppressedToolCalls.length > 0
        ),
        isEmpty:
          text.trim() === '' &&
          !targetBlocks &&
          toolCalls.length === 0 &&
          invalidToolCalls.length === 0 &&
          suppressedToolCalls.length === 0,
      };
    }

    const text =
      typeof response === 'string'
        ? response
        : typeof response?.content === 'string'
          ? response.content
          : response === null || response === undefined
            ? ''
            : JSON.stringify(response);
    const toolCalls = chat.parseMultipleToolCalls(response);
    const rawTargetBlocks = reviewExecutionService.workspaceTargetBlocks(chat, toolCalls);
    let targetBlocks = rawTargetBlocks;
    if (this.canConfirmWindowTarget(chat, rawTargetBlocks)) {
      for (const item of rawTargetBlocks) {
        if (item.errorCode === 'WINDOW_TARGET_REQUIRED') {
          item.call.confirmWindowTarget = true;
        }
      }
      targetBlocks = null;
    }
    return {
      text,
      targetBlocks,
      toolCalls: targetBlocks ? [] : toolCalls,
      invalidToolCalls: [],
      stopReason:
        response?.stopReason || response?.stop_reason || response?.finishReason || response?.finish_reason || null,
      hasToolCallIntent: Boolean(targetBlocks),
      isEmpty: text.trim() === '' && toolCalls.length === 0,
    };
  }

  /**
   * Widen the advertised tool set when the model asked for a real capability
   * the prompt did not offer.
   *
   * Tool selection runs once, before the first round, off keyword matching
   * against the user's opening message. Anything that selection missed stays
   * missing for the rest of the turn: analyzeLLMResponse() rejects the call as
   * unadvertised, and the model spends the repair budget re-issuing a call that
   * can never succeed. A composite request ("find the gene, then BLAST it")
   * fails exactly this way when only the first clause matched.
   *
   * Expansion is on demand rather than every round on purpose: the advertised
   * tool list is part of the request prefix, so growing it invalidates provider
   * prompt caching. Paying that only when a round actually needed a missing
   * tool keeps the common case cheap.
   *
   * @returns {{expanded: boolean, addedTools: string[], unknownTools: string[]}}
   */
  /**
   * Append registered tools to the turn's advertised tool list without
   * reordering or removing existing entries. Preserves multi-genome routing
   * parameters (`windowId`, `expected_genome`) when multiple genomes are in scope.
   *
   * @returns {{expanded: boolean, addedTools: string[], unknownTools: string[]}}
   */
  static isMultiGenomeTurn(chat) {
    if (!chat?.dynamicTools?.isMultiGenomeContext) return false;
    return Boolean(
      chat.dynamicTools.isMultiGenomeContext({
        workspaceWindows: chat.activeTurnTarget?.windows || chat.workspaceWindows || [],
        workspaceScope: chat.activeTurnTarget?.scope || chat.workspaceScope || null,
        activeWindowId: chat.activeTurnTarget?.activeWindowId || chat.workspaceActiveWindowId,
      })
    );
  }

  static appendAdvertisedTools(chat, toolNames = []) {
    const unavailable = { expanded: false, addedTools: [], unknownTools: [] };
    const uniqueNames = [...new Set((toolNames || []).filter(name => typeof name === 'string' && name.trim()))];
    if (uniqueNames.length === 0) return unavailable;

    const advertised = chat.lastSystemPromptMetadata?.selectedTools;
    if (!chat.dynamicTools || !Array.isArray(advertised)) return unavailable;

    const multiGenomeMode = ToolCallReview.isMultiGenomeTurn(chat);

    const advertisedNames = new Set(advertised.map(tool => tool.name).filter(Boolean));
    const addedTools = [];
    const unknownTools = [];
    const addedSelections = [];
    const addedNativeTools = [];

    const availability = chat.getToolAvailabilityContext?.() || { applicationTools: chat.getDocumentScopeTools?.() };
    for (const name of uniqueNames) {
      if (advertisedNames.has(name)) continue;
      const allowed = chat.dynamicTools.isToolAvailable?.(name, availability) ??
        (!availability.applicationTools || availability.applicationTools.includes(name));
      if (!allowed) continue;
      const tool = chat.dynamicTools.getToolDefinition?.(name) || chat.dynamicTools.toolsByName?.get?.(name);
      if (!tool || (tool.category === 'coordination' && !chat.agentSystemEnabled)) {
        // Genuinely not a capability this build has; the existing
        // unavailable-tool handling gives the model a better answer than
        // advertising something that does not exist.
        unknownTools.push(name);
        continue;
      }
      const nativeTool = chat.dynamicTools.toNativeFunctionTool?.(tool, {
        includeWindowRoutingParams: multiGenomeMode,
      });
      if (nativeTool) addedNativeTools.push(nativeTool);
      addedSelections.push({
        name: tool.name,
        category: tool.category || 'uncategorized',
        executionType: tool.execution_type || tool.executionType || tool.type || 'unknown',
        source: tool.source || null,
        ...(tool.source === 'plugin' ? { pluginIdentity: tool.plugin_identity } : {}),
      });
      advertisedNames.add(name);
      addedTools.push(name);
    }

    if (addedTools.length === 0) return { ...unavailable, unknownTools };

    // Append rather than rebuild: the existing entries keep their order so only
    // the tail of the request prefix changes.
    chat.currentNativeTools = [...(chat.currentNativeTools || []), ...addedNativeTools];
    chat.lastSystemPromptMetadata.selectedTools = [...advertised, ...addedSelections];
    if (Number.isFinite(chat.lastSystemPromptMetadata.selectedToolCount)) {
      chat.lastSystemPromptMetadata.selectedToolCount += addedTools.length;
    }

    return { expanded: true, addedTools, unknownTools };
  }

  /**
   * When a turn gains a second genome tab mid-turn (for example after opening
   * project files), refresh already-advertised tool schemas in place so their
   * multi-genome windowId routing parameters match the active turn scope.
   */
  static refreshWindowRoutingSchemas(chat) {
    if (!chat?.dynamicTools?.toNativeFunctionTool || !Array.isArray(chat.currentNativeTools)) return false;
    const includeWindowRoutingParams = ToolCallReview.isMultiGenomeTurn(chat);
    let updated = false;
    chat.currentNativeTools = chat.currentNativeTools.map(entry => {
      const name = entry?.function?.name;
      if (!name) return entry;
      const def = chat.dynamicTools.getToolDefinition?.(name) || chat.dynamicTools.toolsByName?.get?.(name);
      if (!def) return entry;
      const rebuilt = chat.dynamicTools.toNativeFunctionTool(def, { includeWindowRoutingParams });
      if (!rebuilt) return entry;
      updated = true;
      return rebuilt;
    });
    return updated;
  }

  static collectFollowUpCompanionTools(chat, toolNames = []) {
    if (!chat?.dynamicTools || !Array.isArray(toolNames) || toolNames.length === 0) return [];
    const requested = new Set(toolNames);
    const companions = [];
    for (const name of toolNames) {
      const def = chat.dynamicTools.getToolDefinition?.(name) || chat.dynamicTools.toolsByName?.get?.(name);
      const followUps = def?.relationships?.follow_up;
      if (!Array.isArray(followUps)) continue;
      for (const candidate of followUps) {
        if (typeof candidate !== 'string' || !candidate.trim()) continue;
        if (requested.has(candidate) || companions.includes(candidate)) continue;
        companions.push(candidate);
        if (companions.length >= MAX_COMPANION_TOOLS_PER_EXPANSION) return companions;
      }
    }
    return companions;
  }

  static expandAdvertisedToolsForRejectedCalls(chat, responseAnalysis, toolExecutionState = null) {
    const unavailable = { expanded: false, budgetExhausted: false, blockedTools: [], addedTools: [], unknownTools: [] };

    const rejectedNames = [
      ...new Set(
        (responseAnalysis?.invalidToolCalls || [])
          .filter(call => String(call?.reason || '').startsWith(UNADVERTISED_TOOL_REASON))
          .map(call => call?.tool_name)
          .filter(Boolean)
      ),
    ];
    if (rejectedNames.length === 0) return unavailable;

    const state = toolExecutionState || {};
    if ((state.toolExpansionAttempts || 0) >= MAX_TOOL_EXPANSIONS_PER_TURN) {
      console.log('[Tool Expansion] Budget exhausted for this request; leaving the advertised set unchanged.');
      return { ...unavailable, budgetExhausted: true, blockedTools: rejectedNames };
    }

    const result = this.appendAdvertisedTools(chat, rejectedNames);
    if (!result.expanded) return { ...unavailable, ...result };

    // Only pull follow_up workflow companions for rejected tools that were
    // themselves eligible and added; an unavailable tool never triggers expansion.
    const companionNames = this.collectFollowUpCompanionTools(chat, result.addedTools);
    const companionResult = companionNames.length ? this.appendAdvertisedTools(chat, companionNames) : null;
    const addedTools = companionResult?.expanded
      ? [...result.addedTools, ...companionResult.addedTools]
      : result.addedTools;

    state.toolExpansionAttempts = (state.toolExpansionAttempts || 0) + 1;

    console.log(
      `[Tool Expansion] Advertised ${addedTools.length} additional tool(s) mid-request: ${addedTools.join(', ')} ` +
        `(attempt ${state.toolExpansionAttempts}/${MAX_TOOL_EXPANSIONS_PER_TURN})`
    );
    return { ...unavailable, ...result, addedTools };
  }

  /** Protocol message telling the model that a previously missing tool is now callable. */
  static buildToolAvailabilityMessage(chat, addedTools, nativeFunctionCalling = true) {
    const nativeNames = new Set(nativeFunctionCalling ? chat.currentNativeTools.map(tool => tool.function.name) : []);
    const inlineSchemas = addedTools
      .filter(name => !nativeNames.has(name))
      .map(name => {
        const tool = chat.dynamicTools.getToolDefinition(name);
        return `${name} parameters: ${chat.dynamicTools.formatParameterList(tool)}`;
      });
    const multiGenomeTargetTools = this.isMultiGenomeTurn(chat)
      ? addedTools.filter(
          name =>
            !reviewExecutionService.chatboxLocalTools?.has?.(name) &&
            reviewToolSideEffects?.requiresStaticWindowTarget?.(name)
        )
      : [];
    return (
      `[Tool Availability]\n` +
      `${addedTools.join(', ')} ${addedTools.length === 1 ? 'is' : 'are'} now available for this request. ` +
      `No calls from that batch executed. Resubmit the intended calls using the available tools.` +
      (multiGenomeTargetTools.length
        ? `\nMultiple genome tabs are in scope: include an explicit windowId (from Current Context, list_genome_tabs, or a prior tool's _meta.windowId) for: ${multiGenomeTargetTools.join(', ')}.`
        : '') +
      (inlineSchemas.length ? `\nUse JSON tool calls for these schemas:\n${inlineSchemas.join('\n')}` : '')
    );
  }
  static shouldRecoverBeforeToolExecution(responseAnalysis) {
    const stopReason = String(responseAnalysis?.stopReason || '').toLowerCase();
    const refusal =
      responseAnalysis?.refusal ||
      responseAnalysis?.isRefusal ||
      /refusal|safety|content_filter|blocked|prohibited|recitation|blocklist|spii/.test(stopReason);
    const incomplete = /length|max_tokens|max_output_tokens|model_context_window_exceeded|incomplete/.test(stopReason);
    const toolProtocolError = /malformed_function_call|unexpected_tool_call|tool_(?:use_)?error/.test(stopReason);
    return Boolean(
      refusal ||
      incomplete ||
      toolProtocolError ||
      stopReason === 'pause_turn' ||
      (responseAnalysis?.invalidToolCalls || []).length > 0
    );
  }
  static isWorkspaceQuestion(chat, name, parameters) {
    return name === 'assign_task_to_agent' && parameters?.task?.type === 'workspace_question' &&
      chat.getDelegationPeers?.().some(peer => peer.id === parameters.agentName);
  }

  static isReadOnlyToolForInformationalRequest(chat, toolName, parameters) {
    if (this.isWorkspaceQuestion(chat, toolName, parameters)) return true;
    if (
      parameters?.targetViewId !== undefined ||
      (toolName === 'find_gene_by_name' && parameters?.navigate_to_gene === true)
    ) {
      return false;
    }
    const protocol =
      (typeof window !== 'undefined' && window.ToolSideEffects) ||
      (typeof require === 'function' && require('../../../../shared/tool-side-effects'));
    const explicit = protocol?.getExplicitToolEffect?.(toolName);
    if (explicit) return explicit === 'read';
    if (toolName === 'manage_project') {
      return protocol?.isReadOnlyProjectAction?.(parameters) === true;
    }

    const readOnlyPolicyNames = new Set(['search', 'analysis', 'state', 'external_api']);
    const readOnlyTools = new Set([
      'find_gene_by_name',
      'search_features',
      'search_annotations',
      'get_current_state',
      'get_genome_info',
      'get_file_info',
      'get_sequence',
      'get_coding_sequence',
      'design_primers',
      'calculate_primer_properties',
      'find_primer_binding_sites',
      'list_primers',
    ]);
    if (readOnlyTools.has(toolName)) return true;
    if (chat.isRetrievalOnlyToolName(toolName)) return true;
    const policyName = chat.services?.context
      ?.getToolExecutionPolicy?.()
      ?.capabilityPolicy?.getPolicyForTool?.(toolName)?.name;
    return readOnlyPolicyNames.has(policyName);
  }

  // Retrieval-only tools cannot mutate application state, so answering an
  // informational request with one is always safe. Naming is the reliable
  // signal: the capability policy groups tools by feature area rather than by
  // effect, so get_clipboard_content sits under sequence_editing_actions and
  // get_chromosome_list is absent from the table entirely.
  static isRetrievalOnlyToolName(toolName) {
    const name = String(toolName || '');
    const retrievalVerb = /^(?:get|list|search|find|calc|calculate|compute|count|describe|inspect|read|detect)$/;
    const segments = name.split('_');
    // Bare retrieval tools (get_genome_info) and namespaced ones where the
    // provider prefixes the verb (blast_get_installation_status,
    // uniprot_get_protein, blast_list_databases).
    if (retrievalVerb.test(segments[0])) return true;
    if (segments.length > 2 && retrievalVerb.test(segments[1])) return true;
    return /_(?:analysis|status)$/.test(name);
  }
  static getToolCallRequestMismatchReason(chat, toolCall, originalMessage) {
    if (
      ['simulate_gel_electrophoresis', 'toggle_gel_electrophoresis'].includes(toolCall?.tool_name) &&
      chat.getSequentialRequestClauses(originalMessage).length === 1
    ) {
      const operation = chat.getRequestedGelOperation(originalMessage);
      const handle = toolCall.parameters?.gelWindowId;
      if (
        operation?.tool === toolCall.tool_name &&
        toolCall.parameters?.action !== 'list' &&
        ((operation.update && !handle) || (operation.gelWindowId && operation.gelWindowId !== handle))
      ) {
        return 'Pass the gelWindowId of the requested gel window.';
      }
    }
    if (toolCall?.tool_name !== 'select_gene') return null;
    const requestedSelection = chat.getRequestedGeneSelection(originalMessage);
    if (!requestedSelection) {
      return 'select_gene does not match the selection target in the current request';
    }
    if (!requestedSelection.geneName) return null;

    const parameters = toolCall.parameters || {};
    const selectedGene = parameters.geneName || parameters.gene_name || parameters.name;
    if (typeof selectedGene !== 'string' || selectedGene.toLowerCase() !== requestedSelection.geneName.toLowerCase()) {
      return `select_gene target does not match the requested gene ${requestedSelection.geneName}`;
    }
    return null;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ToolCallReview;
} else {
  window.ToolCallReview = ToolCallReview;
}

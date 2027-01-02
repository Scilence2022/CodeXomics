class TurnRecovery {
  static MAX_TOTAL_REPAIRS = 4;

  static hasUnresolvedScopeBlock(chat, toolExecutionState) {
    const records = toolExecutionState?.records;
    if (!Array.isArray(records) || records.length === 0) return false;
    const availability = chat.getToolAvailabilityContext?.();
    const isStillBlocked = name => {
      if (!name) return true;
      if (availability && typeof chat.dynamicTools?.isToolAvailable === 'function') {
        return chat.dynamicTools.isToolAvailable(name, availability) === false;
      }
      return Boolean(availability?.applicationTools && !availability.applicationTools.includes(name));
    };
    return records.some(record => {
      if (record?.tool !== 'list_available_tools' || record.status !== 'success') return false;
      const summary = record.resultSummary;
      if (!summary || (summary.lookup_status !== 'blocked_matches' && !(summary.blocked_match_count > 0))) {
        return false;
      }
      const matches = Array.isArray(summary.blocked_matches) ? summary.blocked_matches : [];
      return matches.length === 0
        ? Boolean(availability?.applicationTools)
        : matches.some(item => isStillBlocked(item?.name));
    });
  }

  static canSummarizeWorkspaceResults(state, failures) {
    const workspace = item => (item.tool || item.tool_name) === 'assign_task_to_agent' &&
      item.parameters?.task?.type === 'workspace_question';
    return failures.length > 0 && failures.every(workspace) &&
      state.records.some(record => workspace(record) && record.status === 'success');
  }

  static canAutomaticallyRetryToolFailures(chat, failedResults = []) {
    const toolSideEffects =
      (typeof window !== 'undefined' && window.ToolSideEffects) ||
      (typeof require === 'function' ? require('../../../../shared/tool-side-effects') : null);
    const safePolicyNames = new Set([
      'feature_navigation',
      'position_navigation',
      'scroll_operations',
      'zoom_operations',
      'search',
      'analysis',
      'state',
      'external_api',
      'screenshot_operations',
      'display_operations',
      'multi_tab_operations',
      'cloning_design',
      'navigation_inventory',
      'plugin_inspection',
      'visual_observation',
    ]);
    const safePrimerTools = new Set([
      'design_primers',
      'optimize_pcr_primers',
      'calculate_primer_properties',
      'check_primer_dimer',
      'find_primer_binding_sites',
      'list_primers',
      'list_primer_annotations',
    ]);
    const safeFallbackTools = new Set([
      'select_gene',
      'select_sequence_region',
      'jump_to_gene',
      'find_gene_by_name',
      'search_features',
      'get_current_state',
      'get_genome_info',
      'get_file_info',
      'get_working_directory',
      'read_document',
      'list_available_tools',
      'list_genome_tabs',
      'list_views',
      'list_analysis_runs',
      'run_on_tabs',
      'compare_genomes',
      'get_benchmark_results',
      'get_benchmark_status',
      'plan_cloning_strategy',
      'design_cloning_primers',
      'design_verification_primers',
      'simulate_cloning',
      'verify_cloning_construct',
      'design_and_verify_cloning',
      'domesticate_sequence',
      'optimize_diagnostic_digest',
      'list_cloning_constructs',
      'get_cloning_construct',
      'list_skills',
      'get_skill',
      'search_workspace',
      'kb_search',
      'kb_get',
      'recall_memory',
      'list_protocols',
      'get_protocol',
      'calculate_protocol_mix',
      'observe_ui',
    ]);
    const nonRetryableReadOnlyTools = new Set(['export_cloning_protocol']);
    const capabilityPolicy = chat.services?.context?.getToolExecutionPolicy?.()?.capabilityPolicy;
    const evidence =
      typeof module !== 'undefined' && module.exports ? require('./DesignTaskEvidence') : window.DesignTaskEvidence;

    return (
      failedResults.length > 0 &&
      failedResults.every(result => {
        const toolName = result.tool || result.tool_name;
        // Retrying cannot install a missing binding. A recorded artifact or
        // known side effect also rules out an automatic replay.
        if (
          result.errorCode === 'LOCAL_HANDLER_UNAVAILABLE' ||
          evidence?.failureCategory(toolName, result) ||
          result.diagnostic?.recoverable === false ||
          result.sideEffectsOccurred === true ||
          result.diagnostic?.sideEffectsOccurred === true ||
          result.diagnostic?.artifactRecorded === true
        ) {
          return false;
        }
        // A workspace question is read-only. Let the lead explain the failure
        // or consult another peer within the existing retry and assignment limits.
        if (toolName === 'assign_task_to_agent' && result.parameters?.task?.type === 'workspace_question') return true;
        if (toolName === 'download_internet_file') {
          return (
            result.errorCode === 'DOWNLOAD_SOURCE_FAILED' ||
            (result.errorCode === 'INVALID_WORKING_DIRECTORY' &&
              (result.sideEffectsOccurred === false || result.diagnostic?.sideEffectsOccurred === false))
          );
        }
        if (result.sideEffectsOccurred === false || result.diagnostic?.sideEffectsOccurred === false) return true;
        if (toolName === 'manage_project') return toolSideEffects?.isReadOnlyProjectAction?.(result.parameters) === true;
        if (safePrimerTools.has(toolName) || safeFallbackTools.has(toolName)) return true;
        if (toolSideEffects?.isReadOnlyToolName?.(toolName) && !nonRetryableReadOnlyTools.has(toolName)) return true;
        const policyName = capabilityPolicy?.getPolicyForTool?.(toolName)?.name;
        return safePolicyNames.has(policyName);
      })
    );
  }

  /**
   * Whether the provider stop reason means the model ended its turn cleanly.
   *
   * A missing stop reason counts as clean: adapters that collapse clean
   * OpenAI-compatible completions into plain strings drop the finish reason
   * before ChatManager sees it, so null must keep the legacy behavior instead
   * of being treated as abnormal. Known abnormal reasons (length, refusal,
   * tool protocol errors, ...) are handled earlier by
   * getModelTurnRecoveryDecision; this helper backs the loop's final guard.
   */
  static isCleanCompletionStop(responseAnalysis) {
    const stopReason = String(responseAnalysis?.stopReason || '')
      .trim()
      .toLowerCase();
    if (!stopReason) return true;
    return new Set([
      'stop',
      'end_turn',
      'end-turn',
      'stop_sequence',
      'stopsequence',
      'eos',
      'complete',
      'completed',
      'done',
      'finish',
      'finished',
    ]).has(stopReason);
  }

  /** Deterministic message for a turn ended by repeated empty model responses. */
  static buildEmptyResponseMessage(currentRound, maxRounds) {
    return (
      `The model returned an empty response for two consecutive rounds ` +
      `(rounds ${Math.max(1, currentRound - 1)}–${currentRound} of ${maxRounds}). No final answer was provided.`
    );
  }

  /**
   * True for the completion notices this app writes when a turn fails or is cut
   * short. They are displayed as assistant bubbles but they are not model
   * speech, and replaying them into a later request as an assistant turn hands
   * the model a transcript in which "it" already announced a failure — which it
   * then tends to imitate. buildConversationHistory() filters on this.
   *
   * The prefixes are pinned by unit tests against the builders that produce
   * them; reword a builder and the matching prefix must move with it.
   */
  static isAppGeneratedNotice(message) {
    const text = String(message || '').trim();
    return (
      (text.startsWith('Task incomplete.\n\n') && text.includes('\n\nMissing evidence for ')) ||
      (text.startsWith('任务未完成。\n\n') && text.includes('\n\n缺少证据的项目包括 ')) ||
      text.startsWith('Project record verification incomplete.') ||
      text.startsWith('项目记录核对未完成。') ||
      text.startsWith('The model response was cut short') ||
      text.startsWith('模型回复被截断') ||
      text.startsWith('I could not complete the requested action because the model repeatedly returned') ||
      text.startsWith('I did not run the tool calls that did not match the requested panel and position.') ||
      text.startsWith('The requested action was not carried out because the request was read as informational') ||
      text.startsWith('The model did not provide a final answer after tool execution.') ||
      text.startsWith('The model returned an empty response for two consecutive rounds') ||
      text.startsWith('Unable to summarize the workspace results.') ||
      text.startsWith('❌ **Tool Execution Failed**') ||
      text.startsWith('⚠️ Processing stopped after the configured limit') ||
      text.startsWith('The requested tool call was blocked by the tool execution policy') ||
      text.startsWith('The model repeated a tool call beyond the request limit') ||
      text.startsWith('The model declined this request before the requested action could be completed') ||
      text.startsWith('A window target was missing or outside the current scope.') ||
      text.startsWith('缺少窗口目标或目标超出当前范围。') ||
      text.startsWith('Sorry, I encountered an error. Please try again.')
    );
  }

  static isRefusal(analysis) {
    return (
      analysis?.refusal ||
      analysis?.isRefusal ||
      /refusal|safety|content_filter|blocked|prohibited|recitation|blocklist|spii/i.test(analysis?.stopReason || '')
    );
  }

  static isTruncated(analysis) {
    return /^(?:length|max_tokens|max_output_tokens|model_context_window_exceeded|incomplete)$/i.test(
      String(analysis?.stopReason || analysis?.finishReason || '').trim()
    );
  }

  static truncationNotice(state, stopReason) {
    const count = state?.records?.filter(record => record.status === 'success').length || 0;
    const context = stopReason === 'model_context_window_exceeded';
    const length = ['length', 'max_tokens', 'max_output_tokens'].includes(stopReason);
    if (/\p{Script=Han}/u.test(state?.originalMessage || '')) {
      return (
        '模型回复被截断，' +
        (context ? '上下文窗口不足。' : length ? '已达到生成长度限制。' : '未能生成完整答复。') +
        (count ? `已有 ${count} 次工具调用报告成功，整体任务是否完成尚未确认。` : '')
      );
    }
    return (
      'The model response was cut short' +
      (context
        ? ' by the context window limit.'
        : length
          ? ' at the generation limit.'
          : ' before a complete answer was available.') +
      (count ? ` Successful tool calls reported: ${count}. Overall completion is unverified.` : '')
    );
  }

  static recoverTruncation(chat, analysis, state, currentRound, maxRounds, requiresToolExecution) {
    const stop = String(analysis.stopReason || analysis.finishReason)
      .trim()
      .toLowerCase();
    const reason = `truncated model response (${stop})`;
    const outstandingSteps = chat.getOutstandingRequestSteps(state);
    // Never treat a clipped call as an answer, or an unrelated successful read
    // as evidence of completion for an unrecognized action.
    const hasCall =
      analysis.toolCalls?.length ||
      analysis.invalidToolCalls?.length ||
      analysis.suppressedToolCalls?.length ||
      analysis.hasToolCallIntent;
    const answerOnly =
      !hasCall &&
      !outstandingSteps.length &&
      (!requiresToolExecution ||
        (chat.getSequentialActionRequirements(state.originalMessage).requirements.length > 0 &&
          chat.hasSuccessfulExecutionForRequest(state))) &&
      !(chat.benchmarkAutomationActive && chat.callOnlyTools?.size);
    // A retry must change the request. Allow one per exchange and retain the
    // turn-wide ceiling even when an intervening tool succeeds.
    if (
      currentRound >= maxRounds ||
      state.truncationRetry ||
      (state.totalProtocolRecoveryAttempts || 0) >= this.MAX_TOTAL_REPAIRS
    ) {
      return { action: 'fail', reason, outstandingSteps, finalResponse: this.truncationNotice(state, stop) };
    }
    state.totalProtocolRecoveryAttempts = (state.totalProtocolRecoveryAttempts || 0) + 1;
    state.truncationRetry = { answerOnly, stop };
    const prompt = answerOnly
      ? 'Answer the original question directly in the user’s language in a few sentences. Use the available evidence. ' +
        'Do not call tools, repeat actions or speculate. State any uncertainty.'
      : 'The previous response was cut short. No call from that response ran. ' +
        'Use the recorded results. Do not repeat completed actions. Return only the next necessary complete call, ' +
        'or a concise final answer if nothing remains.' +
        (outstandingSteps.length
          ? ' Outstanding steps: ' + outstandingSteps.map(step => step.capability).join(', ')
          : '');
    return { action: 'retry', reason, prompt, outstandingSteps };
  }

  static getModelTurnRecoveryDecision(chat, responseAnalysis, toolExecutionState, currentRound, maxRounds) {
    const stopReason = String(responseAnalysis?.stopReason || '').trim().toLowerCase();
    const responseText = String(responseAnalysis?.text || '');
    const invalidToolCalls = responseAnalysis?.invalidToolCalls || [];
    if (this.isRefusal(responseAnalysis)) {
      return {
        action: 'fail',
        reason: 'provider refusal or safety stop',
        finalResponse:
          responseText || 'The model declined this request before the requested action could be completed.',
      };
    }

    let reason = null;
    let missingAnswer = false;
    // A clipped fragment that happens to look like a clarification cannot
    // waive an action in the actual user request.
    const intentText = this.isTruncated(responseAnalysis) ? '' : responseText;
    const requiresToolExecution =
      typeof chat.requestRequiresToolExecutionAnywhere === 'function'
        ? chat.requestRequiresToolExecutionAnywhere(toolExecutionState?.originalMessage, intentText)
        : chat.requestRequiresToolExecution(toolExecutionState?.originalMessage, intentText);
    const hasSuppressedCalls = (responseAnalysis?.suppressedToolCalls || []).length > 0;
    const suppressedPlacementMismatch =
      hasSuppressedCalls &&
      responseAnalysis.suppressedToolCalls.some(
        call => call.reason === 'State-changing tool call does not match the requested panel placement'
      );
    const suppressedByIntentModel = responseAnalysis?.suppressedToolCalls?.some(
      call => call.reason === 'Model did not find explicit intent for the proposed change'
    );
    const safeSuppressedInformationalAnswer =
      hasSuppressedCalls &&
      invalidToolCalls.length === 0 &&
      !requiresToolExecution &&
      this.isCleanCompletionStop(responseAnalysis) &&
      responseText.trim().length > 0 &&
      !chat.isInterimActionResponse(responseText);
    const scopeBlockedExplained =
      this.hasUnresolvedScopeBlock(chat, toolExecutionState) &&
      this.isCleanCompletionStop(responseAnalysis) &&
      responseText.trim().length > 0;
    // A successful operation on a different record may already have side effects.
    // Never issue a repair that could silently repeat it.
    const hasRecordAction = toolExecutionState?.records?.some(
      record =>
        record.status === 'success' &&
        record.tool === 'manage_project' &&
        /^(?:open_experiment|revise_experiment|submit_experiment_review|export_experiment_report|experiment_history)$/.test(
          (record.normalizedParameters || record.parameters)?.action
        )
    );
    if (hasRecordAction) {
      const outstanding = chat.getOutstandingRequestSteps(toolExecutionState);
      const incomplete = outstanding.filter(step => step.experimentTarget);
      if (incomplete.length) {
        const zh = /\p{Script=Han}/u.test(toolExecutionState.originalMessage);
        const label = ({ capability, experimentTarget: target }) =>
          [
            capability,
            target.projectId,
            target.experimentId,
            target.experimentVersion != null ? 'v' + target.experimentVersion : null,
          ]
            .filter(Boolean)
            .join(' / ');
        const pending = new Set(incomplete.map(label));
        const confirmed = chat
          .getSequentialActionRequirements(toolExecutionState.originalMessage, toolExecutionState.projectRefs)
          .requirements.filter(step => step.experimentTarget && !pending.has(label(step)))
          .map(label);
        const notice = [
          zh ? '项目记录核对未完成。' : 'Project record verification incomplete.',
          confirmed.length && (zh ? '已核对 ' : 'Verified ') + confirmed.join(', '),
          (zh ? '待核对 ' : 'Unverified ') + [...pending].join(', '),
          ...incomplete.filter(step => step.projectCandidates).map(step =>
            (zh ? '请指定项目 ID ' : 'Specify a project ID from ') + step.projectCandidates.join(', ')
          ),
          zh ? '请检查项目、记录和版本后再继续。' : 'Check the project, record and version before continuing.',
        ]
          .filter(Boolean)
          .join('\n\n');
        return {
          action: 'fail',
          reason: 'unverified project record target',
          outstandingSteps: outstanding,
          finalResponse: notice,
        };
      }
    }
    if (this.isTruncated(responseAnalysis)) {
      return this.recoverTruncation(chat, responseAnalysis, toolExecutionState, currentRound, maxRounds, requiresToolExecution);
    } else if (stopReason === 'pause_turn') {
      reason = 'provider requested continuation';
    } else if (/malformed_function_call|unexpected_tool_call|tool_(?:use_)?error/.test(stopReason)) {
      reason = `provider rejected the tool protocol (${stopReason})`;
    } else if (
      invalidToolCalls.length > 0 ||
      (responseAnalysis?.hasToolCallIntent && !safeSuppressedInformationalAnswer)
    ) {
      if (suppressedByIntentModel) {
        reason = 'the proposed action did not match a clear request to execute it';
      } else if (suppressedPlacementMismatch) {
        reason = 'a tool call did not match the requested panel and position';
      } else {
        reason = hasSuppressedCalls
          ? 'a state-changing tool call was not authorized for this informational request'
          : 'malformed or unsupported tool call';
      }
    } else if (/^(?:tool_calls?|tool_use|function_call)$/.test(stopReason)) {
      reason = `provider stopped for tool execution (${stopReason}) without returning an executable tool call`;
    } else if (responseAnalysis?.isEmpty) {
      missingAnswer = true;
      reason = 'empty model response';
    } else if (requiresToolExecution && chat.isInterimActionResponse(responseText) && !scopeBlockedExplained) {
      missingAnswer = true;
      reason = 'the response announced an action without issuing a valid tool call';
    } else if (requiresToolExecution && !chat.hasSuccessfulExecutionForRequest(toolExecutionState)) {
      const failedExecutionWasExplained =
        toolExecutionState?.records?.some(record => record.status === 'failed') &&
        /\b(?:could not|unable|failed|not found|unavailable|cannot|can(?:'|’)t)\b/i.test(responseText);
      const readOnlyDocumentOnlyAnswer =
        Array.isArray(chat.activeTurnTarget?.documentContext) &&
        chat.activeTurnTarget.documentContext.length > 0 &&
        typeof chat.resolveScopedWindowIds === 'function' &&
        chat.resolveScopedWindowIds().length === 0 &&
        this.isCleanCompletionStop(responseAnalysis) &&
        responseText.trim().length > 0 &&
        chat.getOutstandingRequestSteps(toolExecutionState).length === 0;
      if (!failedExecutionWasExplained && !readOnlyDocumentOnlyAnswer && !scopeBlockedExplained) {
        reason = 'an actionable request ended without a verified successful tool execution';
      }
    }

    if (!reason) {
      return { action: 'complete', reason: 'final conversational response' };
    }

    const outstandingSteps = chat.getOutstandingRequestSteps(toolExecutionState);
    // A clean stop after the requested effects is a missing answer, not a
    // missing call. Give the model one chance to supply the prose (including
    // requested explanations or a localized reply) without prompting a replay.
    const answerOnly =
      missingAnswer &&
      this.isCleanCompletionStop(responseAnalysis) &&
      !responseAnalysis.toolCalls?.length &&
      !hasSuppressedCalls &&
      outstandingSteps.length === 0 &&
      toolExecutionState?.records?.some(record => record.status === 'success') &&
      chat.getSequentialActionRequirements(toolExecutionState.originalMessage).requirements.length > 0 &&
      !(chat.benchmarkAutomationActive && chat.callOnlyTools?.size);
    const maxRepairRounds = answerOnly ? 1 : 2;
    // A successful tool execution clears the consecutive streak, so a request the
    // model can never satisfy — one whose requirement no available tool matches —
    // used to alternate repair, re-run, repair forever without either budget
    // running out, and the turn only ended when it hit the round cap or the clock.
    // The cumulative count is not cleared, so that alternation terminates.
    const attemptedRepairs = toolExecutionState?.protocolRecoveryAttempts || 0;
    const totalAttemptedRepairs = toolExecutionState?.totalProtocolRecoveryAttempts || 0;
    if (
      currentRound >= maxRounds ||
      attemptedRepairs >= maxRepairRounds ||
      totalAttemptedRepairs >= this.MAX_TOTAL_REPAIRS
    ) {
      if (answerOnly) {
        return { action: 'report', reason: 'missing final answer after tool execution' };
      }
      const unfinished =
        outstandingSteps.length > 0
          ? ` The following requested step(s) were never carried out: ${outstandingSteps
              .map(step => step.capability)
              .join(', ')}.`
          : '';
      const suppressedNames = [
        ...new Set((responseAnalysis?.suppressedToolCalls || []).map(call => call.tool_name).filter(Boolean)),
      ];
      // A suppressed call is a valid call the app withheld, not a model fault.
      // Blaming the model ("repeatedly returned ... instead of a valid tool
      // call") pointed the reader at the wrong component.
      const finalResponse = suppressedByIntentModel
        ? 'The application withheld one or more proposed tool calls. Earlier calls may have run; requested completion is not verified.' +
          (outstandingSteps.length > 0
            ? ` Unverified requested step(s): ${outstandingSteps.map(step => step.capability).join(', ')}.`
            : '')
        : suppressedPlacementMismatch
          ? `I did not run the tool calls that did not match the requested panel and position.${unfinished}`
          : suppressedNames.length > 0 && invalidToolCalls.length === 0
            ? `The requested action was not carried out because the request was read as informational, ` +
              `so the state-changing tool call(s) the model issued were suppressed: ${suppressedNames.join(', ')}. ` +
              `Rephrasing it as a direct command (for example "capture ..." or "export ...") will run it.${unfinished}`
            : `I could not complete the requested action because the model repeatedly returned ${reason} ` +
              `instead of a valid tool call.${unfinished}`;
      return {
        action: 'fail',
        reason,
        outstandingSteps,
        finalResponse,
      };
    }

    if (toolExecutionState) {
      toolExecutionState.protocolRecoveryAttempts = attemptedRepairs + 1;
      toolExecutionState.totalProtocolRecoveryAttempts = totalAttemptedRepairs + 1;
      toolExecutionState.updatedAt = new Date().toISOString();
    }
    if (answerOnly) {
      return {
        action: 'retry',
        reason: 'missing final answer after tool execution',
        maxRepairRounds,
        prompt:
          'Use the recorded tool results to answer the original request directly in the user’s language. ' +
          'Include any requested explanation and distinguish completed actions from pending ones. ' +
          'Do not repeat successful actions or announce future tool calls.',
      };
    }
    return { action: 'retry', reason, outstandingSteps };
  }
  static buildToolProtocolRecoveryMessage(reason, outstandingSteps = [], options = {}) {
    // Naming the step that is still missing is what makes this prompt
    // recoverable. Told only that the request was incomplete, a model that had
    // folded two steps into one call had no way to work out which one to redo,
    // and simply restated that it was finished until the round budget ran out.
    const outstanding = Array.isArray(outstandingSteps) ? outstandingSteps : [];
    const outstandingLine =
      outstanding.length > 0
        ? `These requested steps have not been carried out yet:\n` +
          outstanding
            .map(step => `- ${step.clause || step.capability}${step.remaining > 1 ? ` (x${step.remaining})` : ''}`)
            .join('\n') +
          `\nIssue a tool call for each one, even when an earlier call already set a similar value; ` +
          `every step was requested separately and has to be performed separately.\n`
        : '';
    // When native tool schemas ride on the request, teaching the text-JSON
    // protocol actively fights the channel the model should use: a model that
    // follows the JSON instructions stops emitting the native calls it was
    // making and starts hand-writing JSON it often gets wrong.
    const truncateCleanly = (text, maxLen) => {
      const str = String(text || '');
      if (str.length <= maxLen) return str;
      const slice = str.slice(0, maxLen);
      const cut = Math.max(slice.lastIndexOf(', '), slice.lastIndexOf(' '));
      return `${(cut > Math.floor(maxLen * 0.6) ? slice.slice(0, cut) : slice).replace(/[,\s]+$/, '')}...`;
    };
    const diagnostics = (options.invalidToolCalls || [])
      .slice(0, 3)
      .map(
        call =>
          `- ${String(call.tool_name || 'Tool call').slice(0, 100)}: ${truncateCleanly(call.reason || 'Invalid call', 800)}`
      );
    const correction = diagnostics.length
      ? `This batch did not execute. Correct the rejected calls and resubmit the intended batch:\n${diagnostics.join('\n')}\n`
      : '';
    const protocolLine = options.nativeToolsAvailable
      ? `Invoke attached functions through native function calling: their schemas ` +
        `are attached to the API call. For those functions, never write tool JSON in your reply text.\n` +
        `Use the inline response format for tools described only in the prompt. For dependent steps, return only the next call.\n`
      : `Follow any supplied response schema. Otherwise issue tool calls as canonical JSON in this form:\n` +
        `{"tool_name":"exact_tool_name","parameters":{"exact_parameter_name":"value"}}\n` +
        `For independent calls, use a JSON array. For dependent steps, return only the next call and wait for its result.\n`;
    return (
      `[Tool Protocol Repair]\n` +
      `The previous response did not complete the request: ${reason}.\n` +
      correction +
      outstandingLine +
      protocolLine +
      `Do not announce or describe a tool call without emitting it. If no tool is needed, provide the final answer directly.`
    );
  }
  static appendLastSuccessfulResults(chat, header, lastSuccessfulResults, lastSuccessfulTools) {
    if (!lastSuccessfulResults.length) return header;
    const lastResults = chat.generateCompletionResponseFromToolResults(lastSuccessfulResults, lastSuccessfulTools);
    return `${header}\n\nLast successful tool result:\n${lastResults}`;
  }

  static buildRoundLimitResponse(chat, maxRounds, lastSuccessfulResults = [], lastSuccessfulTools = []) {
    const header =
      `Processing stopped after the configured limit of ${maxRounds} rounds before the model produced a final answer. ` +
      'The request may be incomplete.';
    return this.appendLastSuccessfulResults(chat, `⚠️ ${header}`, lastSuccessfulResults, lastSuccessfulTools);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TurnRecovery;
} else {
  window.TurnRecovery = TurnRecovery;
}

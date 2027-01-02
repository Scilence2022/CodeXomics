const designReceipts = typeof module !== 'undefined' && module.exports ? require('./DesignTaskEvidence') : window.DesignTaskEvidence;

const agentExecutionPolicySettings =
  typeof module !== 'undefined' && module.exports
    ? require('../AgentExecutionSettings')
    : window.AgentExecutionSettings;

class ToolExecutionQueue {
  static createToolExecutionState(originalMessage) {
    return {
      originalMessage,
      records: [],
      lastInjectedRecordCount: 0,
      consecutiveSuppressedRounds: 0,
      consecutiveFailureRounds: 0,
      protocolRecoveryAttempts: 0,
      totalProtocolRecoveryAttempts: 0,
      terminationReason: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }
  static recordToolExecutionState(chat, toolExecutionState, tool, status, details = {}) {
    if (!toolExecutionState || !tool || !tool.tool_name) {
      return null;
    }

    const now = new Date().toISOString();
    const record = {
      id: details.id || `tool_exec_${toolExecutionState.records.length + 1}`,
      tool: tool.tool_name,
      parameters: chat.cloneToolParameters(tool.parameters || {}),
      normalizedParameters: chat.normalizeToolParams(tool.tool_name, tool.parameters || {}),
      status,
      createdAt: now,
      updatedAt: now,
    };

    const optionalFields = [
      'round',
      'queuedRound',
      'completedRound',
      'reason',
      'error',
      'errorCode',
      'phase',
      'resultSummary',
      'requestedLimit',
    ];
    optionalFields.forEach(field => {
      if (details[field] !== undefined) {
        record[field] = details[field];
      }
    });

    toolExecutionState.records.push(record);
    toolExecutionState.updatedAt = now;
    return record;
  }
  static updateToolExecutionStateRecord(toolExecutionState, executionId, updates = {}) {
    if (!toolExecutionState || !executionId) {
      return null;
    }

    const record = toolExecutionState.records.find(item => item.id === executionId);
    if (!record) {
      return null;
    }

    Object.assign(record, updates, { updatedAt: new Date().toISOString() });
    toolExecutionState.updatedAt = record.updatedAt;
    return record;
  }
  static createToolResultSummary(chat, result) {
    if (!result) {
      return null;
    }

    const resultData = Object.prototype.hasOwnProperty.call(result, 'result') ? result.result : result;
    if (resultData === null || resultData === undefined) {
      return resultData;
    }

    if (result.tool === 'get_skill' && typeof resultData === 'object' && !Array.isArray(resultData)) {
      return {
        success: Boolean(resultData.success),
        skill_id: resultData.skill_id,
        name: resultData.name,
        category: resultData.category,
        ...(Array.isArray(resultData.tools_used) ? { tools_used: resultData.tools_used } : {}),
      };
    }

    if (typeof chat.sanitizeResultForLLM === 'function') {
      return chat.sanitizeResultForLLM(resultData, result.tool);
    }

    return resultData;
  }
  static markToolExecutionResults(chat, toolExecutionState, toolsToExecute, toolResults, currentRound) {
    if (!toolExecutionState || !Array.isArray(toolsToExecute) || !Array.isArray(toolResults)) {
      return;
    }

    const unmatchedResultIndices = new Set(toolResults.map((_, index) => index));
    toolsToExecute.forEach((tool, index) => {
      if (!tool.executionId) {
        return;
      }

      const indexedResult = toolResults[index];
      const indexedResultMatches =
        unmatchedResultIndices.has(index) &&
        indexedResult?.tool === tool.tool_name &&
        chat.areToolParametersEqual(tool.tool_name, indexedResult.parameters || {}, tool.parameters || {});
      const resultIndex = indexedResultMatches
        ? index
        : toolResults.findIndex(
            (item, candidateIndex) =>
              unmatchedResultIndices.has(candidateIndex) &&
              item.tool === tool.tool_name &&
              chat.areToolParametersEqual(tool.tool_name, item.parameters || {}, tool.parameters || {})
          );
      const result = resultIndex === -1 ? null : toolResults[resultIndex];

      if (!result) {
        return;
      }
      unmatchedResultIndices.delete(resultIndex);

      const payload = result.result;
      chat.updateToolExecutionStateRecord(toolExecutionState, tool.executionId, {
        status: result.success ? 'success' : 'failed',
        completedRound: currentRound,
        error: result.success ? null : result.error || 'Unknown error',
        resultSummary: result.success ? chat.createToolResultSummary(result) : null,
        artifactReceipt: result.success || result.errorCode === 'DELIVERY_INCOMPLETE'
          ? designReceipts.read(result.tool, payload, result.parameters) : null,
        sourceStatus: payload?.task === 'workspace_question' ? payload.result?.sourceStatus : undefined,
        errorCode: result.errorCode,
        phase: result.phase,
      });
    });
  }
  static buildToolExecutionStateMessage(toolExecutionState, options = {}) {
    if (!toolExecutionState || !Array.isArray(toolExecutionState.records) || toolExecutionState.records.length === 0) {
      return '';
    }

    const includeAllRecords = options.includeAllRecords === true;
    const startIndex = includeAllRecords ? 0 : toolExecutionState.lastInjectedRecordCount || 0;
    const recordsForMessage = toolExecutionState.records.slice(startIndex);
    if (recordsForMessage.length === 0) {
      return '';
    }

    const counts = toolExecutionState.records.reduce((acc, record) => {
      acc[record.status] = (acc[record.status] || 0) + 1;
      return acc;
    }, {});

    const compactRecords = recordsForMessage.map(record => {
      const item = {
        id: record.id,
        tool: record.tool,
        status: record.status,
        parameters: record.normalizedParameters,
      };

      if (record.round !== undefined) item.round = record.round;
      if (record.queuedRound !== undefined) item.queuedRound = record.queuedRound;
      if (record.completedRound !== undefined) item.completedRound = record.completedRound;
      if (record.reason) item.reason = record.reason;
      if (record.error) item.error = record.error;
      if (record.errorCode) item.errorCode = record.errorCode;
      if (record.phase) item.phase = record.phase;
      if (record.sourceStatus) item.sourceStatus = record.sourceStatus;
      if (record.resultSummary !== undefined && record.resultSummary !== null) item.result = record.resultSummary;

      return item;
    });

    return (
      `[Tool Execution State]\n` +
      `This is execution state for the current user request, not a new task.\n` +
      `Original request: ${toolExecutionState.originalMessage}\n` +
      `Status totals: ${JSON.stringify(counts)}\n` +
      `New or updated records:\n${JSON.stringify(compactRecords, null, 2)}\n\n` +
      (toolExecutionState.workspaceSummaryOnly
        ? 'No more tools may run. Summarize existing evidence and limitations in the requested format. ' +
          'A delegation limit is not a new source status. Preserve the prior results.'
        : this.buildNextStepGuidance(recordsForMessage))
    );
  }

  static buildNextStepGuidance(records) {
    return (
      (records.some(record => record.sourceStatus)
        ? 'A sourceStatus completes that lookup. Preserve it alongside the other results. Do not retry unless requested. '
        : '') +
      `Use successful tool results above as context for the next step. ` +
      `Do not call a tool with status "success" again using the same parameters unless the user explicitly requested a repeat. ` +
      `If the original request still has unfinished steps, issue the next tool call(s) using the current response format. ` +
      `If all requested steps are complete, provide the final answer.`
    );
  }
  static appendToolExecutionStateMessage(chat, conversationHistory, toolExecutionState, options = {}) {
    const message = chat.buildToolExecutionStateMessage(toolExecutionState, options);
    if (!message) {
      return false;
    }

    const digest = { role: 'user', content: message };
    Object.defineProperty(digest, '__codexomicsExecutionState', { value: true });
    conversationHistory.push(digest);
    toolExecutionState.lastInjectedRecordCount = toolExecutionState.records.length;
    return true;
  }
  // A file destination is local to the export. Changing the workspace default
  // also affects subsequent requests, even if the export itself fails.
  static hasStandaloneExportDestination(message) {
    const exportPath =
      /(?:\b(?:export|write|save)\b|导出|保存)[^\n]*?(?:[\s"'`“：]|到|至)(?:\/|[a-z]:[\\/]|\\\\)[^\n]+/i;
    const directoryChange =
      /\bset_working_directory\b|(?:^|\s)(?:cd|chdir)\s|\b(?:set|change|switch|make|use)\s+(?:(?:my|the|our|your|new|this|as)\s+)*\b(?:working|default|current)\s+(?:directory|folder)\b|(?:设置|切换|更改|设为).{0,16}(?:工作目录|默认目录)/i;
    const preserveDirectory =
      /\b(?:do not|don't|without|never)\s+(?:set|chang|switch)\w*\s+(?:the\s+)?working directory\b/i;
    return exportPath.test(message) && (preserveDirectory.test(message) || !directoryChange.test(message));
  }

  // Only a standalone queue lookup has this boundary. Compound requests can
  // explicitly ask for other sources, filters or follow-up operations.
  static pendingQueueLookup(message) {
    const text = String(message || '').trim();
    return (
      /^(?:please\s+)?(?:show|inspect|list|check|get|review)\s+(?:(?:me|the|all|my|current)\s+)*?pending\s+sequence[ -](?:edits?|editing actions?|edit operations?)(?:\s+again)?(?:\s+without\s+(?:changing|modifying)\s+(?:them|anything))?[.?!]*$/i.test(text) ||
      /^(?:请)?(?:查看|检查|列出|显示)(?:当前|所有)?待处理的?序列编辑(?:操作|队列)?[。！？]*$/.test(text)
    );
  }

  static createPendingToolExecutionQueue(
    chat,
    detectedTools,
    successfulToolExecutionCounts,
    originalMessage,
    conversationHistory,
    currentRound,
    toolExecutionState = null
  ) {
    const fullAccess = chat.hasFullChatAccess?.();
    const executionFilter = fullAccess ? { executableTools: detectedTools, suppressedTools: [] } : chat.filterExecutableToolInstances(
      detectedTools,
      successfulToolExecutionCounts,
      originalMessage,
      toolExecutionState
    );
    // Full access bypasses approval policy, not a completed delivery.
    const repeats = executionFilter.executableTools.filter(tool => designReceipts.duplicate(tool, toolExecutionState));
    if (repeats.length) {
      executionFilter.executableTools = executionFilter.executableTools.filter(tool => !repeats.includes(tool));
      executionFilter.suppressedTools.push(...repeats);
    }
    const pendingTools = [];
    const policyBlockedTools = [];
    const approvalBlocks = new Set();
    const plannedToolResults = [];
    const budgetBlocks = [];
    const limits = toolExecutionState?.executionSettings || agentExecutionPolicySettings.read(chat.configManager);
    // Reservations are recorded before dispatch, so a batch cannot overshoot a
    // limit while waiting for its asynchronous results. The ledger is turn-local.
    const attempted = toolExecutionState?.records
      ? toolExecutionState.records.map(record => ({
          tool: record.tool,
          key: chat.getToolExecutionKey(record.tool, record.parameters || {}),
          status: record.status,
        }))
      : [...successfulToolExecutionCounts].flatMap(([key, count]) =>
          Array.from({ length: count }, () => ({ tool: key.split(':')[0], key, status: 'success' }))
        );

    for (const tool of executionFilter.suppressedTools) {
      chat.recordToolExecutionState(toolExecutionState, tool, 'suppressed', {
        round: currentRound,
        reason: 'duplicate tool instance in latest response or requested repeat limit reached',
      });
    }

    const pluginOnly = chat.isPluginLookupOnly?.(originalMessage);
    const pendingOnly = ToolExecutionQueue.pendingQueueLookup(originalMessage);
    for (const tool of executionFilter.executableTools) {
      if (pluginOnly && tool.tool_name === 'read_document') {
        policyBlockedTools.push(tool);
        chat.recordToolExecutionState(toolExecutionState, tool, 'blocked', {
          round: currentRound,
          reason: 'A plugin lookup does not authorize reading a document with the same name.',
        });
        continue;
      }
      if (
        pendingOnly &&
        (tool.tool_name === 'read_document' ||
          (tool.tool_name === 'get_action_list' && tool.parameters?.status !== 'pending'))
      ) {
        policyBlockedTools.push(tool);
        chat.recordToolExecutionState(toolExecutionState, tool, 'blocked', {
          round: currentRound,
          reason: 'Pending edits only. Use get_action_list with status pending and do not read documents.',
        });
        continue;
      }
      if (
        !fullAccess && tool.tool_name === 'set_working_directory' &&
        ToolExecutionQueue.hasStandaloneExportDestination(originalMessage)
      ) {
        policyBlockedTools.push(tool);
        chat.recordToolExecutionState(toolExecutionState, tool, 'blocked', {
          round: currentRound,
          reason: 'An absolute export path does not request a working directory change',
        });
        continue;
      }
      const permission = chat.getChatToolPermission?.(tool) || 'allow';
      const approvalReason =
        chat.services?.execution?.getApprovalBlockReason?.(tool.tool_name) ||
        (permission === 'block' ? chat.getReadOnlyToolBlockMessage?.() || 'ChatBox is in Read only mode.' : null);
      const key = chat.getToolExecutionKey(tool.tool_name, tool.parameters || {});
      const budgetReason = !fullAccess && !approvalReason && agentExecutionPolicySettings.budgetReason(limits, attempted, tool.tool_name, key);
      const shouldAllow =
        !approvalReason && !budgetReason && (fullAccess || chat.shouldAllowToolExecution(tool, conversationHistory, currentRound, plannedToolResults));
      if (!shouldAllow) {
        console.log(`🚫 [Policy] Blocking execution of: ${tool.tool_name}`);
        chat.showThinkingProcess &&
          chat.updateThinkingMessage(`🚫 Policy blocked: ${tool.tool_name} ${approvalReason || ''}`.trim());
        if (approvalReason) approvalBlocks.add(approvalReason);
        if (budgetReason) budgetBlocks.push(budgetReason);
        policyBlockedTools.push(tool);
        chat.recordToolExecutionState(toolExecutionState, tool, 'blocked', {
          round: currentRound,
          reason: approvalReason || budgetReason || 'tool execution policy blocked this call',
        });
        continue;
      }

      console.log(`✅ [Policy] Queueing execution of: ${tool.tool_name}`);
      const executionRecord = chat.recordToolExecutionState(toolExecutionState, tool, 'queued', {
        queuedRound: currentRound,
      });
      const queuedTool = {
        tool_name: tool.tool_name,
        parameters: chat.cloneToolParameters(tool.parameters),
        tool_call_id: tool.id ?? tool.tool_call_id ?? tool.call_id ?? null,
      };
      if (executionRecord) {
        queuedTool.executionId = executionRecord.id;
      }
      // Intent review or multi-genome target confirmation can add a prompt even
      // for reversible UI calls or Full Access turns. Neither overrides a
      // permission, policy or budget denial above.
      if (tool.confirmIntent) queuedTool.confirmIntent = true;
      if (tool.confirmWindowTarget) queuedTool.confirmWindowTarget = true;
      if (permission === 'ask' || queuedTool.confirmIntent || queuedTool.confirmWindowTarget) {
        queuedTool.requiresIntentApproval = true;
      }
      pendingTools.push(queuedTool);
      attempted.push({ tool: queuedTool.tool_name, key, status: 'queued' });
      plannedToolResults.push({
        tool: queuedTool.tool_name,
        parameters: queuedTool.parameters,
        success: true,
        pending: true,
      });
    }

    return {
      pendingTools,
      suppressedTools: executionFilter.suppressedTools,
      policyBlockedTools,
      budgetBlocks,
      approvalBlocks: [...approvalBlocks],
    };
  }
  static filterExecutableToolInstances(
    chat,
    toolsToExecute,
    successfulToolExecutionCounts,
    originalMessage,
    toolExecutionState = null
  ) {
    const plannedToolExecutionCounts = new Map();
    const plannedToolNameCounts = new Map();
    const successfulToolNameCounts = new Map();
    const executableTools = [];
    const suppressedTools = [];

    successfulToolExecutionCounts.forEach((count, toolKey) => {
      const separatorIndex = toolKey.indexOf(':');
      const toolName = separatorIndex === -1 ? toolKey : toolKey.substring(0, separatorIndex);
      successfulToolNameCounts.set(toolName, (successfulToolNameCounts.get(toolName) || 0) + count);
    });

    // A catalogue lookup can render the same inventory in two formats.
    // Keep the first call and its native id unless both formats were requested.
    const catalogScopes = new Set();
    const bothFormats = /\bsummary\b/i.test(originalMessage) && /\bdetail(?:ed|s)?\b/i.test(originalMessage);
    // A generic FASTA export to an already written view path would overwrite
    // the requested artifact. Honour an explicit single-write instruction.
    const singleWrite = /\b(?:write|export|save)\b.*?\bonce only\b/i.test(originalMessage);
    const viewFiles = new Set(
      (toolExecutionState?.records || [])
        .filter(record => record.status === 'success' && record.tool === 'export_current_view_fasta')
        .map(record => record.parameters?.filename)
        .filter(Boolean)
    );
    for (const tool of toolsToExecute) {
      if (
        singleWrite &&
        tool.tool_name === 'export_data' &&
        tool.parameters?.format === 'fasta' &&
        viewFiles.has(tool.parameters.filename)
      ) {
        suppressedTools.push(tool);
        continue;
      }
      const toolKey = chat.getToolExecutionKey(tool.tool_name, tool.parameters);
      const policyEntry = chat.services?.context
        ?.getToolExecutionPolicy?.()
        ?.capabilityPolicy?.getPolicyForTool(tool.tool_name);
      const isRequestBoundedRepeat = policyEntry?.policy?.policy === 'bounded_repeat';
      const requestedLimit = chat.getRequestedToolExecutionLimit(originalMessage, tool);
      let scopeKey;
      if (tool.tool_name === 'list_available_tools' && !bothFormats && requestedLimit === 1) {
        const scope = { ...tool.parameters };
        delete scope.format;
        delete scope.include_details;
        scopeKey = chat.getToolExecutionKey(tool.tool_name, scope);
        if (catalogScopes.has(scopeKey)) {
          suppressedTools.push(tool);
          continue;
        }
      }
      const hasExplicitRepeatBudget = requestedLimit > 1;
      const useToolNameBudget = isRequestBoundedRepeat || hasExplicitRepeatBudget;
      const alreadySucceeded = useToolNameBudget
        ? successfulToolNameCounts.get(tool.tool_name) || 0
        : successfulToolExecutionCounts.get(toolKey) || 0;
      const alreadyPlanned = useToolNameBudget
        ? plannedToolNameCounts.get(tool.tool_name) || 0
        : plannedToolExecutionCounts.get(toolKey) || 0;
      // Successes from earlier rounds count against the budget for every tool, not
      // only the ones budgeted by name. They used to be ignored here ("treat a
      // new-round call as fresh"), which left an identical, already-successful call
      // executable once per round for the whole round budget: the loop re-prompted
      // the model with the request still standing, the model re-issued the same
      // call, and each repeat applied the side effect again — "zoom out" zoomed the
      // view out once per round until the rounds ran out. Nothing about that is
      // specific to zoom; it applied to any tool the completion heuristics did not
      // recognize. The escape hatch below keeps deliberate re-reads working.
      const usedRequestBudget = alreadySucceeded + alreadyPlanned;

      if (usedRequestBudget >= requestedLimit) {
        // A repeat can still return something new when the state it observes has
        // moved on, which another tool's success since then is the generic evidence
        // for ("navigate, then read the position again"). Requesting a repeat by
        // name is an explicit count from the user, so it stays capped at that count.
        // Creating another tab never refreshes the previous result, even
        // when a list/status call has succeeded in between.
        const repeatCanObserveNewState =
          tool.tool_name !== 'create_genome_tab' &&
          !useToolNameBudget &&
          alreadySucceeded > 0 &&
          chat.hasProgressSinceLastSuccess(toolExecutionState, toolKey);

        if (!repeatCanObserveNewState) {
          console.log(
            `♻️ [ToolLoop] Suppressing duplicate tool instance: ${tool.tool_name} ` +
              `(request budget ${usedRequestBudget}/${requestedLimit}, previous successes ${alreadySucceeded})`
          );
          suppressedTools.push(tool);
          continue;
        }

        console.log(`🔄 [ToolLoop] Allowing repeat of ${tool.tool_name}: another tool succeeded since its last run`);
      }

      if (useToolNameBudget) {
        plannedToolNameCounts.set(tool.tool_name, alreadyPlanned + 1);
      } else {
        plannedToolExecutionCounts.set(toolKey, alreadyPlanned + 1);
      }
      if (scopeKey) catalogScopes.add(scopeKey);
      executableTools.push(tool);
    }

    return { executableTools, suppressedTools };
  }

  /**
   * Whether any other tool has succeeded since this exact call last succeeded.
   *
   * Re-running a call that already succeeded can only produce something new if the
   * state it observes has changed in the meantime, and another tool's success is
   * the generic evidence for that. Deriving it from the execution record keeps the
   * check free of any per-tool knowledge about which capabilities mutate state —
   * a list like that is what let the repeat go unnoticed in the first place.
   *
   * @param {Object|null} toolExecutionState - execution state for the current request
   * @param {string} toolKey - `getToolExecutionKey` output for the call being judged
   * @returns {boolean}
   */
  static hasProgressSinceLastSuccess(chat, toolExecutionState, toolKey) {
    const records = toolExecutionState?.records;
    if (!Array.isArray(records) || records.length === 0) return false;

    const keyOf = record => chat.getToolExecutionKey(record.tool, record.parameters || {});

    let lastSuccessIndex = -1;
    for (let index = records.length - 1; index >= 0; index--) {
      const record = records[index];
      if (record.status === 'success' && keyOf(record) === toolKey) {
        lastSuccessIndex = index;
        break;
      }
    }
    if (lastSuccessIndex === -1) return false;

    for (let index = lastSuccessIndex + 1; index < records.length; index++) {
      const record = records[index];
      if (record.status === 'success' && keyOf(record) !== toolKey) return true;
    }
    return false;
  }
  // Only group full-text mirrors. Supplementary files can have the same article id.
  static paperDownloadKey(name, parameters) {
    if (name !== 'download_internet_file') return null;
    const { url, destinationPath, destination_path, savePath, save_path } = parameters;
    const match = /^https?:\/\/(?:www\.)?(?:europepmc\.org\/backend\/ptpmcrender\.fcgi\?.*?\baccid=|pmc\.ncbi\.nlm\.nih\.gov\/articles\/)(PMC\d+)(?:\/pdf(?:\/|$)|&|$)/i.exec(url);
    if (!match || (!/\/pdf(?:\/|$)/i.test(url) && !/[?&]blobtype=pdf\b/i.test(url))) return null;
    const destination = destinationPath || destination_path || savePath || save_path || '.';
    return match[1].toUpperCase() + ':' + (destination === './' ? '.' : destination);
  }

  static async executePendingToolExecutionQueue(
    chat,
    pendingToolExecutionQueue,
    referenceToolResults = [],
    options = {}
  ) {
    const toolResults = [];
    const papers = new Map();
    const referenceContext = Array.isArray(referenceToolResults) ? referenceToolResults.slice() : [];

    let cleanupFailed = false;
    while (pendingToolExecutionQueue.length > 0) {
      chat.throwIfConversationAborted(options.abortController || null);

      const tool = pendingToolExecutionQueue.shift();
      const recordedParameters = chat.cloneToolParameters(tool.parameters);
      let executionParameters;

      try {
        if (cleanupFailed && tool.cleanupPreview) {
          throw new Error('Cleanup stopped after a failed or cancelled action. This change was not attempted.');
        }
        executionParameters = chat.resolveToolParameterReferences(recordedParameters, referenceContext);
        const resolvedParameters =
          chat.benchmarkAutomationActive && chat.toolParametersContainReferences(recordedParameters)
            ? chat.cloneToolParameters(executionParameters)
            : null;
        const executionStart = Date.now();
        const key = ToolExecutionQueue.paperDownloadKey(tool.tool_name, executionParameters);
        const prior = key && papers.get(key);
        const onProgress = event => {
          try {
            chat.runtimeReceipt?.workflowProgress?.(event);
          } catch {
            /* progress notifications must never throw */
          }
        };
        const result = prior
          ? { ...prior, reused: true }
          : await chat.executeToolByName(tool.tool_name, executionParameters, {
              signal: options.abortController?.signal,
              onProgress,
              ...(tool.reviewedAt ? { reviewedAt: tool.reviewedAt } : {}),
            });
        if (key && result && result.errorCode !== 'DOWNLOAD_SOURCE_FAILED') papers.set(key, result);
        const explicitFailure = result && typeof result === 'object' && result.success === false;
        if (explicitFailure && tool.cleanupPreview) cleanupFailed = true;
        const executionTime = Date.now() - executionStart;
        const toolResult = {
          tool: tool.tool_name,
          tool_name: tool.tool_name,
          tool_call_id: tool.tool_call_id ?? tool.id ?? null,
          parameters: recordedParameters,
          success: !explicitFailure,
          executionStatus: result?.executionStatus ?? (explicitFailure ? 'failed' : 'success'),
          result: explicitFailure && result.executionStatus !== 'partial' ? null : result,
          error: explicitFailure
            ? result.error?.message || result.error || result.message || 'Tool reported an unsuccessful result'
            : null,
          executionTime,
        };
        if (explicitFailure) {
          const protocol = (typeof window !== 'undefined' && window.ToolResult) || require('../../../../shared/tool-result');
          Object.assign(toolResult, protocol.failureMetadata(result));
        }
        if (resolvedParameters) {
          // Preserve just the effective arguments of reference calls for benchmark scoring.
          // The transcript continues to replay the model's original arguments.
          Object.defineProperty(toolResult, 'resolvedParameters', { value: resolvedParameters });
        }
        toolResults.push(toolResult);
        if (toolResult.success) {
          referenceContext.push(toolResult);
        }
      } catch (error) {
        if (error?.name === 'AbortError' || chat.isAbortError?.(error)) throw error;
        if (tool.cleanupPreview) cleanupFailed = true;
        const failedResult = {
          tool: tool.tool_name,
          tool_name: tool.tool_name,
          tool_call_id: tool.tool_call_id ?? tool.id ?? null,
          parameters: recordedParameters,
          success: false,
          result: null,
          executionStatus: error.name === 'TimeoutError' || error.isTimeout ? 'timeout' : 'failed',
          error: error.message,
          executionTime: 0,
        };
        if (error?.errorCode) failedResult.errorCode = error.errorCode;
        if (error?.phase) failedResult.phase = error.phase;
        if (error?.sideEffectsOccurred === false) failedResult.sideEffectsOccurred = false;
        toolResults.push(failedResult);
      }
    }

    return toolResults;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ToolExecutionQueue;
} else {
  window.ToolExecutionQueue = ToolExecutionQueue;
}

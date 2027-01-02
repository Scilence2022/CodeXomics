const cleanupReview = typeof module !== 'undefined' && module.exports
  ? require('./ProjectCleanupReview') : window.ProjectCleanupReview;

// One invocation owns the mutable state of one user turn. The ChatManager
// retains workspace binding, cancellation ownership and receipt finalization.
class ChatTurnRunner {
  static async requestRound(
    chat,
    {
      message,
      toolExecutionState,
      conversationHistory,
      requestAbortController,
      context,
      memoryContext,
      observeProvider,
      diagnostics,
      currentRound,
    }
  ) {
    // Keep the payload inside the context budget. Per-result sanitization
    // bounds one tool result; only this bounds their sum across a long turn.
    const recovery = toolExecutionState.truncationRetry;
    const summaryOnly = toolExecutionState.workspaceSummaryOnly || recovery?.answerOnly || toolExecutionState.noTools;
    const roundTools = summaryOnly ? [] : chat.currentNativeTools;
    const nativeFunctionCalling = chat.configManager.get('chatboxSettings.enableNativeFunctionCalling', true);
    const modelSelection = chat.getChatboxModelSelection();
    const provider = chat.llmConfigManager.providers?.[modelSelection?.providerKey];
    const requestOverrides = chat.getBenchmarkRequestOverrides();
    const configuredEffort = chat.chatBoxSettingsManager?.getSetting('chatboxReasoningEffort', 'default');
    const contextTokenBudget = chat.getConversationTokenBudget(modelSelection);
    const retryOptions =
      recovery && !chat.isBenchmarkMode?.()
        ? chat.llmConfigManager.getTruncationRetryOptions?.(
            modelSelection,
            configuredEffort,
            recovery.stop,
            contextTokenBudget
          )
        : undefined;
    const reasoningEffort = retryOptions?.reasoningEffort ?? configuredEffort;
    const outputTokens =
      chat.llmConfigManager.getRequestOutputTokens?.(
        modelSelection?.providerKey,
        modelSelection?.model,
        reasoningEffort,
        provider,
        retryOptions
      ) ?? chat.llmConfigManager.getMaxTokens?.(provider);
    const budgetReport = chat.enforceConversationTokenBudget(conversationHistory, {
      contextTokenBudget,
      originalMessage: message,
      tools: nativeFunctionCalling ? roundTools : [],
      outputTokens,
      contextExceeded: recovery?.stop === 'model_context_window_exceeded',
    });
    if (budgetReport && chat.showThinkingProcess) {
      chat.updateThinkingMessage(
        `✂️ Context budget: trimmed ~${budgetReport.before} → ~${budgetReport.after} tokens ` +
          `(${budgetReport.compactedResults} result(s) compacted, ${budgetReport.droppedMessages} message(s) dropped)`
      );
    }

    // Send conversation history to configured LLM.
    // Tokens stream into a live bubble so the user sees the answer forming
    // instead of waiting for the whole round to resolve.
    console.log('Sending to LLM...');
    chat.beginStreamingResponse();
    const ownsStream = () =>
      chat.conversationState.abortController === requestAbortController && !requestAbortController.signal.aborted;
    let response;
    const responseClock = () => globalThis.performance?.now?.() ?? Date.now();
    const responseStartedAt = responseClock();
    try {
      response = await chat.llmConfigManager.sendMessageWithHistory(conversationHistory, context, memoryContext, {
        onToken: token => {
          if (ownsStream()) chat.appendStreamingToken(token);
        },
        onReasoningToken: token => {
          if (ownsStream()) chat.appendStreamingReasoningToken(token);
        },
        onStreamReset: () => {
          if (ownsStream()) chat.resetStreamingResponse();
        },
        signal: requestAbortController.signal,
        contextTokenBudget,
        resolveContextBudget: selection => chat.getConversationTokenBudget(selection),
        recordChatInput: diagnostics ? payload => diagnostics.input(currentRound, payload) : undefined,
        onProviderRequest: observeProvider
          ? request => observeProvider({ round: currentRound, ...request })
          : undefined,
        modelType: chat.chatBoxSettingsManager?.getSetting('chatboxModelType', 'auto'),
        providerOverride: chat.chatBoxSettingsManager?.getSetting('chatboxLLMProvider', 'auto'),
        modelOverride: chat.chatBoxSettingsManager?.getSetting('chatboxLLMModel', 'auto'),
        tools: roundTools,
        selectedToolNames: summaryOnly ? [] : chat.lastSystemPromptMetadata?.selectedTools?.map(tool => tool.name),
        nativeFunctionCalling,
        constrainedToolOutput:
          !summaryOnly && chat.configManager.get('chatboxSettings.enableConstrainedToolOutput', true),
        toolChoice: 'auto',
        parallelToolCalls: true,
        reasoningEffort,
        ...retryOptions,
        ...(recovery && { recoveryMode: recovery.answerOnly ? 'answer-only' : 'resume' }),
        ...(retryOptions && { recoveryStop: recovery.stop, configuredEffort }),
        ...requestOverrides,
      });
    } finally {
      // The completed message is rendered by the normal path below, so the
      // preview bubble is always retired here — including on error/abort.
      if (ownsStream()) chat.endStreamingResponse();
    }
    chat.throwIfConversationAborted(requestAbortController);
    const responseWaitMs = Math.round(responseClock() - responseStartedAt);
    return { response, responseWaitMs, summaryOnly, modelSelection, nativeFunctionCalling };
  }

  static async run(
    chat,
    {
      message,
      options,
      observeProvider,
      requestAbortController,
      receiptTurnId,
      executionData,
      executionSettings,
      context,
      memoryContext,
      conversationHistory,
      needsLocalizedReply,
      chatToolStatus,
      ChatRequestLanguage,
    },
    { ToolCallReview, TurnRecovery, DesignTaskEvidence, ChatDebugReport }
  ) {
    const { functionCallRounds: maxRounds, enableEarlyCompletion } = executionSettings;
    const diagnostics = ChatDebugReport?.beginDiagnostics(chat, receiptTurnId);
    let currentRound = 0;
    let finalResponse = null;
    let taskCompleted = false;
    const successfulToolExecutionCounts = new Map(); // Track successful tool instances within this user request
    const toolExecutionState = chat.createToolExecutionState(message, receiptTurnId);
    toolExecutionState.executionSettings = executionSettings;
    toolExecutionState.noTools = chat.forbidsTools?.(message);
    const modelIntentCache = new Map();
    const toolReferenceResults = [];
    let lastSuccessfulResults = [];
    let lastSuccessfulTools = [];
    let consecutiveEmptyResponseRounds = 0;

    const requirements = toolExecutionState.designRequirements || [];
    const incomplete = (results = []) => {
      toolExecutionState.terminationReason = 'incomplete design evidence';
      return {
        finalResponse: DesignTaskEvidence.notice(
          toolExecutionState,
          chat.getOutstandingRequestSteps(toolExecutionState),
          results
        ),
        toolExecutionState,
      };
    };
    // Avoid automatic delivery when the user explicitly requests a referenced
    // protocol but no protocol reference was attached to the turn.
    if (requirements.some(r => r.artifactEffect === 'protocol' && !chat.activeTurnProtocolReferences?.length)) return incomplete();

    // Iterative function calling loop
    while (currentRound < maxRounds && !taskCompleted) {
      // A missing controller means the conversation was torn down under us —
      // that is an abort, never a reason to mint a fresh controller and keep
      // spending rounds the user already asked to stop.
      chat.throwIfConversationAborted(requestAbortController);

      currentRound++;
      chat.observeRuntimeReceipt?.(receiptTurnId, receipt => receipt.round(currentRound));
      executionData.rounds = currentRound;
      if (chat.benchmarkCollaboration) chat.benchmarkCollaboration.round = currentRound;
      console.log(`=== FUNCTION CALL ROUND ${currentRound}/${maxRounds} ===`);

      // Update the thinking process - add more detailed information
      if (chat.showThinkingProcess) {
        // Opens a collapsible group; every step below lands inside it until
        // the next round starts or the request finishes.
        chat.beginActivityRound(currentRound, maxRounds);
        chat.updateThinkingMessage(`📤 Sending request to LLM...`, { verbose: true });
        chat.updateThinkingMessage(`📚 Conversation history: ${conversationHistory.length} messages`, {
          verbose: true,
        });
      }

      const { response, responseWaitMs, summaryOnly, modelSelection, nativeFunctionCalling } =
        await ChatTurnRunner.requestRound(chat, {
          message,
          toolExecutionState,
          conversationHistory,
          requestAbortController,
          context,
          memoryContext,
          observeProvider,
          diagnostics,
          currentRound,
        });
      const review = ToolCallReview;
      const analyzed = review.analyzeProviderResponse(chat, response, message);
      const modelIntent =
        analyzed && !summaryOnly && !TurnRecovery.isTruncated(analyzed)
          ? await review.getModelIntent(chat, ChatRequestLanguage, message, analyzed, {
              selection: modelSelection,
              signal: requestAbortController.signal,
              cache: modelIntentCache,
            })
          : null;
      chat.throwIfConversationAborted(requestAbortController);
      const responseAnalysis = chat.analyzeLLMResponse(response, message, { analyzed, modelIntent });
      chat.observeRuntimeReceipt?.(receiptTurnId, receipt =>
        receipt.response(currentRound, responseAnalysis, responseWaitMs)
      );
      if (options.scenario) options.scenario.recordRejected(responseAnalysis, currentRound);
      const responseText = responseAnalysis.text;
      // Handle truncation before catalog expansion, queueing, approval or
      // protocol repair. Never replay partial prose or partial tool arguments.
      const retry = toolExecutionState.truncationRetry;
      if (
        !toolExecutionState.workspaceSummaryOnly &&
        (TurnRecovery.isTruncated(responseAnalysis) || (retry?.answerOnly && TurnRecovery.isRefusal(responseAnalysis)))
      ) {
        const decision = chat.getModelTurnRecoveryDecision(
          responseAnalysis,
          toolExecutionState,
          currentRound,
          maxRounds
        );
        if (decision.action === 'retry') {
          conversationHistory.push(chat.getTranscriptService().createRecoveryMessage(decision.prompt));
          if (chat.showThinkingProcess) {
            const answerOnly = toolExecutionState.truncationRetry.answerOnly;
            const zh = /\p{Script=Han}/u.test(message);
            chat.updateThinkingMessage(
              answerOnly
                ? zh
                  ? '🔁 回复被截断。将基于已有结果简短补答，不再调用工具。'
                  : '🔁 Response truncated. Retrying once without tools.'
                : zh
                  ? '🔁 回复被截断。将根据已有执行记录重试一次。'
                  : '🔁 Response truncated. Retrying once from recorded results.'
            );
          }
          continue;
        }
        finalResponse = decision.finalResponse;
        toolExecutionState.terminationReason = decision.reason;
        break;
      }
      // A final evidence summary is still a counted, parsed round. Reject
      // textual tool requests too, even if the provider ignored the empty list.
      if (summaryOnly) {
        const complete =
          chat.isCleanCompletionStop(responseAnalysis) &&
          responseText.trim() &&
          !responseAnalysis.toolCalls.length &&
          !responseAnalysis.invalidToolCalls?.length &&
          !responseAnalysis.hasToolCallIntent &&
          !responseAnalysis.suppressedToolCalls?.length &&
          !responseAnalysis.targetBlocks?.length &&
          !chat.isInterimActionResponse(responseText);
        if (retry?.answerOnly) {
          toolExecutionState.terminationReason = complete
            ? 'final conversational response'
            : `truncated model response (${retry.stop})`;
          finalResponse = complete ? responseText : TurnRecovery.truncationNotice(toolExecutionState, retry.stop);
          break;
        }
        if (toolExecutionState.noTools) {
          toolExecutionState.terminationReason = complete ? 'final conversational response' : 'invalid text-only response';
          finalResponse = complete ? responseText : 'No tools ran. The model did not provide a text-only answer.';
          break;
        }
        toolExecutionState.terminationReason = complete ? 'workspace summary' : 'incomplete workspace summary';
        finalResponse = complete ? responseText : 'Unable to summarize the workspace results. No further tools ran.';
        break;
      }

      if (responseAnalysis.targetBlocks?.length) {
        const blocked = responseAnalysis.targetBlocks;
        const blockReasons = {
          WINDOW_TARGET_REQUIRED: 'Explicit windowId required in multi-genome scope',
          WINDOW_TARGET_UNAVAILABLE: 'Window target unavailable or outside current scope',
          WINDOW_BATCH_WITHHELD: 'Withheld because another call in the batch failed target validation',
        };
        for (const { call, errorCode } of blocked) {
          chat.recordToolExecutionState(toolExecutionState, call, 'blocked', {
            round: currentRound,
            phase: 'before_dispatch',
            errorCode,
            reason: blockReasons[errorCode] || 'Window target check failed before dispatch',
          });
        }
        const prior = toolExecutionState.records.filter(
          record =>
            record.status === 'success' && !record.resultSummary?.callOnly && record.resultSummary?.executed !== false
        ).length;
        taskCompleted = true;
        toolExecutionState.terminationReason = 'workspace target blocked before dispatch';
        finalResponse = chatToolStatus(
          'toolTargetBlocked',
          'A window target was missing or outside the current scope. No calls in this batch ran ({{count}} withheld).',
          { count: blocked.length }
        );
        if (prior) {
          finalResponse +=
            ' ' +
            chatToolStatus(
              'toolEarlierResults',
              'Earlier calls reported success ({{count}}). The request is incomplete. Rollback is unverified.',
              { count: prior }
            );
        }
        if (chat.showThinkingProcess) {
          chat.updateThinkingMessage(chat.escapeHtml(finalResponse));
          chat.observeRuntimeReceipt?.(receiptTurnId, receipt =>
            receipt.activityEvent(currentRound, 'queue', {
              detectedCount: blocked.length,
              queuedCount: 0,
              duplicateSuppressedCount: 0,
              policyBlockedCount: blocked.length,
            })
          );
        }
        break;
      }

      // Logged as a single object: the console call is a no-op unless debug
      // logging is on, and passing `response` directly avoids serializing the
      // whole (growing) response on every round the way JSON.stringify did.
      console.log('=== LLM Raw Response ===', {
        type: typeof response,
        length: responseText.length,
        isNull: response === null,
        isUndefined: response === undefined,
        isEmptyString: response === '',
        response,
      });

      // Show the LLM's thinking process (if the response contains thinking tags)
      if (chat.showThinkingProcess) {
        // `responseText` holds only the prose part, so a round answered with a
        // native structured tool call measures 0 chars. Report the tool calls
        // and reasoning too, or the line reads as an empty response.
        const receivedParts = [];
        if (responseText.length) receivedParts.push(`${responseText.length} chars`);
        const nativeToolCallCount = responseAnalysis.toolCalls?.length || 0;
        if (nativeToolCallCount) {
          receivedParts.push(`${nativeToolCallCount} tool call${nativeToolCallCount === 1 ? '' : 's'}`);
        }
        if (responseAnalysis.reasoningText?.length) {
          receivedParts.push(`${responseAnalysis.reasoningText.length} chars reasoning`);
        }
        chat.updateThinkingMessage(`✅ Response received (${receivedParts.join(', ') || 'empty'})`, {
          verbose: true,
        });
        chat.displayLLMThinking(responseText, responseAnalysis.reasoningText, responseAnalysis.toolCalls);
      }

      // Consume one provider-neutral response analysis. It preserves native
      // structured calls while retaining the text-JSON compatibility protocol.
      const detectedTools = responseAnalysis.toolCalls;
      const detectedToolCount = detectedTools.length;
      if (detectedToolCount > 0) {
        // A round that produced a tool call is by definition not empty; reset
        // the guard so only consecutive empty prose rounds count toward it.
        consecutiveEmptyResponseRounds = 0;
      }

      // Tool selection ran once, before round 1, against the opening message
      // alone. A capability it missed would otherwise stay unreachable for the
      // whole turn, with the model burning rounds re-issuing a call that is
      // rejected as unadvertised every time. Offer it and let the model retry.
      const toolExpansion = options.scenario ? { expanded: false } : chat.expandAdvertisedToolsForRejectedCalls(responseAnalysis, toolExecutionState);
      if (toolExpansion.expanded) {
        consecutiveEmptyResponseRounds = 0;
        if (chat.showThinkingProcess) {
          chat.updateThinkingMessage(`🧰 Now advertising ${toolExpansion.addedTools.join(', ')} and retrying`);
          chat.observeRuntimeReceipt?.(receiptTurnId, receipt =>
            receipt.activityEvent(currentRound, 'catalog_retry', { addedCount: toolExpansion.addedTools.length })
          );
        }
        if (responseText.trim()) conversationHistory.push({ role: 'assistant', content: responseText });
        conversationHistory.push(
          chat.createToolExecutionFeedbackMessage(
            chat.buildToolAvailabilityMessage(toolExpansion.addedTools, nativeFunctionCalling)
          )
        );
        continue;
      }
      if (toolExpansion.budgetExhausted && toolExpansion.blockedTools?.length) {
        const blockedSet = new Set(toolExpansion.blockedTools);
        for (const invalidCall of responseAnalysis.invalidToolCalls || []) {
          if (blockedSet.has(invalidCall?.tool_name)) {
            invalidCall.reason =
              `Tool was not advertised for the current request and the per-turn tool expansion limit was reached ` +
              `(cannot be loaded this turn; do not retry calling it): ${invalidCall.tool_name}`;
          }
        }
        if (chat.showThinkingProcess) {
          chat.updateThinkingMessage(
            `⚠️ Per-turn tool expansion limit reached; unavailable this turn: ${chat.escapeHtml(toolExpansion.blockedTools.join(', '))}`
          );
        }
      }

      if (detectedToolCount > 0 && chat.shouldRecoverBeforeToolExecution(responseAnalysis)) {
        const recoveryDecision = chat.getModelTurnRecoveryDecision(
          responseAnalysis,
          toolExecutionState,
          currentRound,
          maxRounds
        );
        if (recoveryDecision.action === 'retry') {
          if (responseText.trim()) conversationHistory.push({ role: 'assistant', content: responseText });
          conversationHistory.push({
            role: 'user',
            content: chat.buildToolProtocolRecoveryMessage(recoveryDecision.reason, recoveryDecision.outstandingSteps, {
              nativeToolsAvailable: nativeFunctionCalling && (chat.currentNativeTools || []).length > 0,
              invalidToolCalls: responseAnalysis.invalidToolCalls,
            }),
          });
          continue;
        }
        taskCompleted = true;
        finalResponse = recoveryDecision.finalResponse;
        toolExecutionState.terminationReason = recoveryDecision.reason;
        break;
      }

      const pendingExecution = chat.createPendingToolExecutionQueue(
        detectedTools,
        successfulToolExecutionCounts,
        message,
        conversationHistory,
        currentRound,
        toolExecutionState
      );
      // Preserve attempts that the dispatch policy withheld, including scope violations.
      if (options.scenario && pendingExecution.policyBlockedTools.length) {
        const suppressedToolCalls = pendingExecution.policyBlockedTools.map(tool => ({
          ...tool,
          reason: 'Blocked by execution policy',
        }));
        options.scenario.recordRejected({ suppressedToolCalls }, currentRound);
      }
      const pendingToolExecutionQueue = pendingExecution.pendingTools;
      // A malformed delete is a preflight failure. Withhold the entire batch
      // before the approval dialog, including any dependent archive requests.
      const cleanupError = cleanupReview.preflight(chat, pendingToolExecutionQueue);
      if (!cleanupError && pendingToolExecutionQueue.some(tool => tool.requiresIntentApproval)) {
        let approvalTargetsResolved = true;
        for (const tool of pendingToolExecutionQueue.filter(item => item.requiresIntentApproval)) {
          if (!chat.toolParametersContainReferences(tool.parameters)) continue;
          try {
            tool.parameters = chat.resolveToolParameterReferences(tool.parameters, toolReferenceResults);
            if (chat.toolParametersContainReferences(tool.parameters)) approvalTargetsResolved = false;
          } catch {
            approvalTargetsResolved = false;
          }
        }
        const reviewCount = pendingToolExecutionQueue.filter(item => item.requiresIntentApproval).length;
        if (
          approvalTargetsResolved &&
          chat.isUnattendedTurn() &&
          pendingToolExecutionQueue.some(tool => tool.requiresIntentApproval)
        ) {
          for (const tool of pendingToolExecutionQueue) {
            chat.updateToolExecutionStateRecord(toolExecutionState, tool.executionId, {
              status: 'blocked',
              reason: 'Interactive approval required',
              completedRound: currentRound,
            });
          }
          chat.observeRuntimeReceipt?.(receiptTurnId, receipt => receipt.approval('unavailable', reviewCount));
          taskCompleted = true;
          toolExecutionState.terminationReason = 'interactive_approval_required';
          finalResponse = 'Interactive approval is required. No pending actions ran. Review them in ChatBox.';
          break;
        }
        const needsWindowTarget = pendingToolExecutionQueue.some(tool => tool.confirmWindowTarget);
        const scopedWindows = needsWindowTarget ? chat.getPinnedScopedGenomeWindows() : [];
        const allowedWindowIds = new Set(scopedWindows.map(win => win.windowId));
        const activeWindowId =
          chat.activeTurnTarget?.activeWindowId || chat.workspaceActiveWindowId || scopedWindows[0]?.windowId || null;
        if (needsWindowTarget && !scopedWindows.length) approvalTargetsResolved = false;
        let decision = 'unavailable';
        if (approvalTargetsResolved && pendingToolExecutionQueue.some(tool => cleanupReview.applies(tool))) {
          try {
            await cleanupReview.prepare(chat, pendingToolExecutionQueue, message, requestAbortController.signal);
            chat.throwIfConversationAborted(requestAbortController);
          } catch (error) {
            chat.throwIfConversationAborted(requestAbortController);
            for (const tool of pendingToolExecutionQueue) {
              chat.updateToolExecutionStateRecord(toolExecutionState, tool.executionId, {
                status: 'blocked', reason: 'Cleanup review failed', completedRound: currentRound,
              });
            }
            toolExecutionState.terminationReason = 'action target unresolved before approval';
            finalResponse = 'No actions in this batch ran. ' + error.message;
            break;
          }
        }
        if (approvalTargetsResolved) {
          chat.observeRuntimeReceipt?.(receiptTurnId, receipt => receipt.approval('pending', reviewCount));
          try {
            const accepted = await chat.reviewChatToolApproval(
              pendingToolExecutionQueue,
              requestAbortController.signal,
              message,
              needsWindowTarget ? { scopedWindows, activeWindowId } : undefined
            );
            decision = accepted === true ? 'approved' : 'declined';
          } catch (error) {
            decision = error?.name === 'TimeoutError' ? 'timed_out' : 'display_failed';
          }
          chat.throwIfConversationAborted(requestAbortController);
          if (decision === 'approved' && needsWindowTarget) {
            for (const tool of pendingToolExecutionQueue) {
              if (!tool.confirmWindowTarget) continue;
              const chosenId = typeof tool.parameters?.windowId === 'string' ? tool.parameters.windowId.trim() : '';
              if (!allowedWindowIds.has(chosenId)) {
                decision = 'unavailable';
                break;
              }
              tool.parameters = { ...(tool.parameters || {}), windowId: chosenId };
              chat.updateToolExecutionStateRecord(toolExecutionState, tool.executionId, {
                parameters: chat.cloneToolParameters(tool.parameters),
                normalizedParameters: chat.normalizeToolParams(tool.tool_name, tool.parameters),
              });
            }
          }
        } else {
          chat.throwIfConversationAborted(requestAbortController);
        }
        chat.observeRuntimeReceipt?.(receiptTurnId, receipt => receipt.approval(decision, reviewCount));
        if (decision !== 'approved') {
          const [reason, key, fallback] = {
            declined: [
              'action approval declined',
              'toolApprovalDeclined',
              'Approval was not given. These actions were not run.',
            ],
            timed_out: [
              'action approval timed out',
              'toolApprovalTimeout',
              'ChatBox did not open in time for approval. No pending actions ran. Please retry.',
            ],
            display_failed: [
              'action approval display failed',
              'toolApprovalDisplayFailed',
              'The approval dialog was unavailable. No pending actions ran. Reopen ChatBox and try again.',
            ],
            unavailable: [
              'action target unresolved before approval',
              'toolApprovalUnresolved',
              'The proposed actions depend on unfinished results, so their targets could not be shown for approval. No pending action ran. Retrieve the needed results first, then request the change.',
            ],
          }[decision];
          for (const tool of pendingToolExecutionQueue) {
            chat.updateToolExecutionStateRecord(toolExecutionState, tool.executionId, {
              status: decision === 'declined' ? 'cancelled' : 'blocked',
              reason,
              completedRound: currentRound,
            });
          }
          taskCompleted = true;
          toolExecutionState.terminationReason = reason;
          finalResponse = chatToolStatus(key, fallback);
          break;
        }
      }
      const toolsToExecute = pendingToolExecutionQueue.slice();
      const duplicateSuppressedToolCount = pendingExecution.suppressedTools.length;
      const policyBlockedToolCount = pendingExecution.policyBlockedTools.length;

      // Display tool detection information
      if (chat.showThinkingProcess) {
        chat.observeRuntimeReceipt?.(receiptTurnId, receipt =>
          receipt.activityEvent(currentRound, 'queue', {
            detectedCount: detectedToolCount,
            queuedCount: toolsToExecute.length,
            duplicateSuppressedCount: duplicateSuppressedToolCount,
            policyBlockedCount: policyBlockedToolCount,
          })
        );
        if (toolsToExecute.length > 0) {
          chat.updateThinkingMessage(
            `🔍 Detected ${detectedToolCount} tool call(s), queued ${toolsToExecute.length}: ${toolsToExecute.map(t => t.tool_name).join(', ')}`
          );
        } else if (detectedToolCount > 0) {
          chat.updateThinkingMessage(`🔍 Detected ${detectedToolCount} tool call(s), none queued for execution`);
        } else if ((responseAnalysis.suppressedToolCalls || []).length > 0) {
          // The call parsed fine; it was withheld because the request read as
          // informational. Saying "could not be normalized" here sent
          // debugging after the parser instead of the intent check.
          chat.updateThinkingMessage(
            `🚫 ${chat.escapeHtml(
              chatToolStatus(
                'toolCallsSuppressed',
                'State-changing calls withheld because the request did not authorize them: {{tools}}',
                { tools: responseAnalysis.suppressedToolCalls.map(t => t.tool_name).join(', ') }
              )
            )}`
          );
        } else if (responseAnalysis.hasToolCallIntent) {
          chat.updateThinkingMessage(`⚠️ Tool-like response detected but it could not be normalized`);
        } else {
          chat.updateThinkingMessage(`💬 No tool calls detected - conversational response`);
        }
        if (duplicateSuppressedToolCount > 0) {
          const suppressedNames = [
            ...new Set(pendingExecution.suppressedTools.map(tool => tool?.tool_name).filter(Boolean)),
          ];
          const suppressedSuffix = suppressedNames.length > 0 ? `: ${suppressedNames.join(', ')}` : '';
          chat.updateThinkingMessage(
            `♻️ Ignored ${duplicateSuppressedToolCount} duplicate tool instance(s) from this response${suppressedSuffix}`
          );
        }
        if (policyBlockedToolCount > 0) {
          chat.updateThinkingMessage(`🚫 Policy blocked ${policyBlockedToolCount} tool call(s)`);
        }
        for (const reason of new Set(pendingExecution.budgetBlocks || [])) {
          chat.updateThinkingMessage('Execution limit: ' + chat.escapeHtml(reason));
        }
      }

      if (
        detectedToolCount > 0 &&
        toolsToExecute.length === 0 &&
        (duplicateSuppressedToolCount > 0 || policyBlockedToolCount > 0)
      ) {
        console.log('=== NON-EXECUTABLE TOOL CALLS DETECTED ===');
        console.log('The LLM produced duplicate tool instances or calls blocked by policy.');
        console.log(
          'Suppressed tools:',
          pendingExecution.suppressedTools.map(tool => tool.tool_name)
        );
        console.log(
          'Policy blocked tools:',
          pendingExecution.policyBlockedTools.map(tool => tool.tool_name)
        );
        console.log('=======================================');

        if (pendingExecution.approvalBlocks?.length) {
          chat.observeRuntimeReceipt?.(receiptTurnId, receipt => receipt.approval('unavailable', null));
          taskCompleted = true;
          toolExecutionState.terminationReason = 'interactive_approval_required';
          finalResponse = pendingExecution.approvalBlocks.join(' ');
          break;
        }

        if (TurnRecovery.canSummarizeWorkspaceResults(toolExecutionState, detectedTools)) {
          toolExecutionState.workspaceSummaryOnly = true;
        }
        toolExecutionState.consecutiveSuppressedRounds = (toolExecutionState.consecutiveSuppressedRounds || 0) + 1;

        conversationHistory.push({
          role: 'assistant',
          content: responseText || JSON.stringify(pendingExecution.suppressedTools),
        });
        chat.appendToolExecutionStateMessage(conversationHistory, toolExecutionState, {
          reason: policyBlockedToolCount ? 'tool execution blocked by policy' : 'duplicate tool call suppressed',
          includeAllRecords: false,
        });

        if (toolExecutionState.consecutiveSuppressedRounds >= 2 || currentRound >= maxRounds) {
          taskCompleted = true;
          const verifiedToolOnlyCompletion = chat.canFinalizeFromSuccessfulToolResults(
            toolExecutionState,
            lastSuccessfulResults
          );
          const budgetReason =
            pendingExecution.budgetBlocks?.[0] ||
            toolExecutionState.records.find(
              record => record.status === 'blocked' && String(record.reason || '').startsWith('Maximum ')
            )?.reason;
          toolExecutionState.terminationReason = verifiedToolOnlyCompletion
            ? 'verified tool completion'
            : budgetReason || (policyBlockedToolCount ? 'tool execution policy' : 'duplicate request limit');
          finalResponse = verifiedToolOnlyCompletion
            ? chat.generateCompletionResponseFromToolResults(lastSuccessfulResults, lastSuccessfulTools)
            : policyBlockedToolCount > 0
              ? budgetReason
                ? budgetReason + '. Some requested steps may be incomplete.'
                : 'The requested tool call was blocked by the tool execution policy before every requested step completed.'
              : 'The model repeated a tool call beyond the request limit before every requested step completed.';
          break;
        }

        console.log('Continuing after non-executable tool calls so the model can provide the next requested step.');
        continue;
      }

      // Tool detection is intentionally scoped to the latest LLM response.
      // Previous assistant messages may contain already-executed calls and must not seed a new queue.

      if (detectedToolCount === 0) {
        // Bounded empty-response guard. getModelTurnRecoveryDecision retries
        // empty rounds through its protocol-repair budget, but a model that
        // ends its turn cleanly without any visible answer (for example a
        // reasoning model that streams thinking but never produces prose)
        // must not be given an unbounded share of the round budget. Two
        // consecutive cleanly-stopped empty rounds end the turn with a
        // deterministic message instead of being misread as a finished
        // conversational reply. Truncated rounds (stop_reason length) are
        // handled before queueing so clipped calls cannot run.
        if ((responseAnalysis.isEmpty || responseText.trim() === '') && chat.isCleanCompletionStop(responseAnalysis)) {
          consecutiveEmptyResponseRounds += 1;
          if (consecutiveEmptyResponseRounds >= 2) {
            console.log('=== REPEATED EMPTY MODEL RESPONSES ===');
            console.log('Terminating after', consecutiveEmptyResponseRounds, 'consecutive empty rounds');
            console.log('=======================================');

            taskCompleted = true;
            finalResponse = TurnRecovery.appendLastSuccessfulResults(
              chat,
              chat.buildEmptyResponseMessage(currentRound, maxRounds),
              lastSuccessfulResults,
              lastSuccessfulTools
            );
            toolExecutionState.terminationReason = 'repeated empty model responses';
            break;
          }
        } else {
          consecutiveEmptyResponseRounds = 0;
        }

        const recoveryDecision = chat.getModelTurnRecoveryDecision(
          responseAnalysis,
          toolExecutionState,
          currentRound,
          maxRounds
        );
        if (recoveryDecision.action === 'report') {
          taskCompleted = true;
          toolExecutionState.terminationReason = recoveryDecision.reason;
          finalResponse = TurnRecovery.appendLastSuccessfulResults(
            chat,
            'The model did not provide a final answer after tool execution.',
            lastSuccessfulResults,
            lastSuccessfulTools
          );
          break;
        }
        if (recoveryDecision.action === 'retry') {
          if (responseText.trim()) {
            conversationHistory.push({ role: 'assistant', content: responseText });
          }
          conversationHistory.push({
            role: 'user',
            content:
              recoveryDecision.prompt ||
              chat.buildToolProtocolRecoveryMessage(recoveryDecision.reason, recoveryDecision.outstandingSteps, {
                nativeToolsAvailable: nativeFunctionCalling && (chat.currentNativeTools || []).length > 0,
                invalidToolCalls: responseAnalysis.invalidToolCalls,
              }),
          });
          if (chat.showThinkingProcess) {
            chat.updateThinkingMessage(
              `🔁 Retrying model turn (${toolExecutionState.protocolRecoveryAttempts}/${recoveryDecision.maxRepairRounds || 2}): ${recoveryDecision.reason}`
            );
          }
          continue;
        }
        if (recoveryDecision.action === 'fail') {
          taskCompleted = true;
          finalResponse = recoveryDecision.finalResponse;
          toolExecutionState.terminationReason = recoveryDecision.reason;
          break;
        }
      }

      // Clean provider stops and verified tool receipts, not prose keywords,
      // determine completion. Tool calls always take priority.
      if (toolsToExecute.length > 0) {
        console.log(`=== ${toolsToExecute.length} TOOL CALL(S) DETECTED ===`);
        console.log(
          'Tools to execute:',
          toolsToExecute.map(t => t.tool_name)
        );
        console.log('==========================');

        // Show thinking process for tool execution
        if (chat.showThinkingProcess) {
          chat.noteActivityRoundTools(toolsToExecute.map(t => t.tool_name));
          chat.updateThinkingMessage(`<br><br>⚡ <strong>Preparing tool execution...</strong>`, { verbose: true });
          chat.updateThinkingMessage(`🛠️ Tools to execute: ${toolsToExecute.map(t => t.tool_name).join(', ')}`, {
            verbose: true,
          });
        }

        // Show the tool-call info
        chat.showToolCalls && (await chat.addToolCallMessage(toolsToExecute));
        // A long-running call may still be pending when the window closes.
        // Its visible activity can be saved before it has a result to replay.
        if (chat.showThinkingProcess) chat.saveChatTurn();

        try {
          console.log('Executing tool(s)...');

          // Show execution start in thinking process
          if (chat.showThinkingProcess) {
            chat.updateThinkingMessage(`🚀 Starting execution...`, { verbose: true });
          }

          // Check whether it was aborted
          chat.throwIfConversationAborted(requestAbortController);

          let toolResults;
          const hasToolParameterReferences = toolsToExecute.some(tool =>
            chat.toolParametersContainReferences(tool.parameters)
          );
          if (hasToolParameterReferences && chat.showThinkingProcess) {
            chat.updateThinkingMessage(`🔗 Resolving tool result references sequentially`, { verbose: true });
          }

          if (options.scenario) {
            toolResults = pendingToolExecutionQueue.splice(0).map(tool => options.scenario.execute(tool, chat.dynamicTools, currentRound));
          } else if (cleanupError) {
            toolResults = pendingToolExecutionQueue.splice(0).map(tool => ({
              tool: tool.tool_name,
              parameters: tool.parameters,
              tool_call_id: tool.tool_call_id,
              success: false,
              executionStatus: 'failed',
              errorCode: 'INVALID_PROJECT_INPUT',
              phase: 'input_validation',
              sideEffectsOccurred: false,
              error: 'Batch withheld. ' + cleanupError,
            }));
          } else if (
            chat.smartExecutor &&
            chat.isSmartExecutionEnabled &&
            !hasToolParameterReferences &&
            !toolsToExecute.some(tool => tool.tool_name === 'download_internet_file') &&
            chat.chatBoxSettingsManager?.getSetting('toolPermissionMode', 'risk') !== 'read_only' &&
            !toolsToExecute.some(tool => tool.requiresIntentApproval)
          ) {
            console.log('🚀 Using Smart Executor for optimized execution');
            const smartToolsToExecute = pendingToolExecutionQueue.splice(0, pendingToolExecutionQueue.length);
            const smartResult = await chat.smartExecutor.smartExecute(message, smartToolsToExecute, {
              abortController: requestAbortController,
            });

            if (smartResult.success) {
              toolResults = smartResult.results;

              // Provide comprehensive feedback
              if (smartResult.report) {
                const { summary, categorySummary } = smartResult.report;

                // Show quick feedback for different categories
                for (const category of categorySummary) {
                  if (category.successful > 0) {
                    let message;
                    switch (category.name) {
                      case 'browserActions':
                        message = 'Browser actions completed';
                        break;
                      case 'dataRetrieval':
                        message = 'Data retrieved';
                        break;
                      case 'sequenceAnalysis':
                        message = 'Analysis completed';
                        break;
                      case 'blastSearch':
                        message = 'BLAST search completed';
                        break;
                      default:
                        message = 'Operations completed';
                    }
                    chat.showNotification(
                      `${message} (${category.successful}/${category.successful + category.failed})`,
                      'success'
                    );
                  }
                }

                console.log('Smart execution summary:', summary);
                console.log('Execution time:', smartResult.executionTime, 'ms');
              }
            } else {
              if (smartResult.mayHaveDispatched) throw new Error(smartResult.error || 'Unknown tool outcome');
              console.warn('Smart execution failed, falling back to standard execution:', smartResult.error);
              pendingToolExecutionQueue.push(...smartToolsToExecute);
              toolResults = await chat.executePendingToolExecutionQueue(
                pendingToolExecutionQueue,
                toolReferenceResults,
                { abortController: requestAbortController }
              );
            }
          } else {
            toolResults = await chat.executePendingToolExecutionQueue(pendingToolExecutionQueue, toolReferenceResults, {
              abortController: requestAbortController,
            });
          }

          chat.throwIfConversationAborted(requestAbortController);
          console.log('Tool execution completed. Results:', toolResults);
          try {
            diagnostics?.results(currentRound, toolResults);
          } catch {
            // A diagnostic failure must never interrupt a completed tool round.
          }
          chat.addToolResultsToReferenceContext(toolReferenceResults, toolResults);
          if (options.protocolSources) chat.protocolReferences?.collect(options.protocolSources, toolResults);
          toolExecutionState.consecutiveSuppressedRounds = 0;
          chat.markToolExecutionResults(toolExecutionState, toolsToExecute, toolResults, currentRound);

          // Show execution results in thinking process
          if (chat.showThinkingProcess) {
            const successCount = toolResults.filter(r => r.success).length;
            const failCount = toolResults.filter(r => !r.success).length;
            chat.noteActivityRoundOutcome(successCount, failCount);
            chat.updateThinkingMessage(`✅ Execution completed: ${successCount} successful, ${failCount} failed`);
            chat.observeRuntimeReceipt?.(receiptTurnId, receipt =>
              receipt.activityEvent(currentRound, 'execution_outcome', {
                reportedSuccessCount: successCount,
                reportedFailureCount: failCount,
              })
            );

            // Show details for each tool
            toolResults.forEach(result => {
              if (result.success) {
                const status = chat.services?.context?.toolSuccessLabel?.(result.tool, result.result) || 'Success';
                chat.updateThinkingMessage(`&nbsp;&nbsp;✅ ${result.tool}: ${status}`);
              } else {
                chat.updateThinkingMessage(`&nbsp;&nbsp;❌ ${result.tool}: Failed - ${chat.escapeHtml(result.error)}`);
              }
            });
          }

          // BENCHMARK INTEGRATION: Track function calls and results for benchmark access.
          // Write into the request-local `executionData`, never the shared
          // `chat.lastExecutionData`: an aborted request whose tool queue is
          // still running in the background must not append its calls/results
          // into the next benchmark test's captured interaction data.
          if (executionData) {
            // Track function calls
            toolsToExecute.forEach(tool => {
              executionData.functionCalls.push({
                tool_name: tool.tool_name,
                parameters: tool.parameters,
                id: tool.tool_call_id ?? tool.id ?? null,
                round: currentRound,
                timestamp: new Date().toISOString(),
              });
            });

            // Track tool results
            executionData.toolResults.push(...toolResults);
            executionData.rounds = currentRound;
          }

          // Show the tool execution result
          chat.showToolCalls && chat.addToolResultMessage(toolResults);

          // Process results
          const successfulResults = toolResults.filter(r => r.success);
          const failedResults = toolResults.filter(r => !r.success);

          // Kick off programmatic status polling as soon as a queued Deep
          // Gene Research task descriptor arrives — the research runs for
          // minutes server-side and the LLM cannot poll it reliably itself.
          chat.startDgrTaskPollingFromResults(successfulResults);

          const queuedResearchTask = successfulResults.some(result =>
            chat.extractDgrTaskDescriptor(result.result, result.parameters)
          );

          // Replay this round into the transcript for the next round. When the
          // model used the provider's native tool protocol this restores the
          // real assistant turn and binds each result to its tool_call_id;
          // otherwise it falls back to the portable prose envelope.
          const replayProtocol = chat.appendToolRoundToHistory(conversationHistory, {
            savedTurn: options.scenario?.current ?? chat.getActiveHistoryMessage(),
            assistantText: responseText,
            toolsToExecute,
            toolResults,
            queuedResearchTask,
            // Thinking blocks / thought signatures / reasoning_content the
            // provider needs back on the next round of this turn.
            reasoningReplay: chat.llmConfigManager?.extractReasoningReplayState?.(response) || null,
          });
          chat.saveChatTurn();
          console.log(`Tool round replayed into history using the ${replayProtocol} protocol`);

          if (requirements.length && toolResults.some(result => DesignTaskEvidence.shouldStop(result))) {
            return incomplete(toolResults);
          }

          if (successfulResults.length > 0) {
            if (!failedResults.length) toolExecutionState.consecutiveFailureRounds = 0;
            // Clears the consecutive streak only. The cumulative count in
            // totalProtocolRecoveryAttempts is what bounds the turn, because a
            // repair that just re-runs an already-recorded tool is not progress.
            toolExecutionState.protocolRecoveryAttempts = 0;
            // Discovery after truncation does not resolve a missing effect.
            if (!requirements.length || successfulResults.some(r => !['list_available_tools', 'get_skill'].includes(r.tool))) {
              toolExecutionState.truncationRetry = null;
            }
            successfulResults.forEach(result => {
              const toolKey = chat.getToolExecutionKey(result.tool, result.parameters);
              successfulToolExecutionCounts.set(toolKey, (successfulToolExecutionCounts.get(toolKey) || 0) + 1);
            });
            lastSuccessfulResults = successfulResults;
            lastSuccessfulTools = successfulResults.map(result => ({
              tool_name: result.tool,
              parameters: result.parameters,
            }));

            // ENHANCED: Check for simple task completion after successful tool execution
            // A recording receipt proves submission only. Let the provider
            // inspect its arguments and finish the turn through normal replay.
            const shouldTerminateEarly =
              !failedResults.length &&
              enableEarlyCompletion &&
              (chat.benchmarkAutomationActive !== true || !chat.callOnlyTools?.size) &&
              (!needsLocalizedReply || currentRound === maxRounds) &&
              chat.hasSuccessfulExecutionForRequest(toolExecutionState) &&
              chat.shouldTerminateAfterToolExecution(toolsToExecute, successfulResults, message);
            if (shouldTerminateEarly) {
              console.log('=== EARLY TERMINATION AFTER SUCCESSFUL TOOL EXECUTION ===');
              console.log('Simple task completed successfully, terminating early');
              console.log('=========================================================');

              taskCompleted = true;
              toolExecutionState.terminationReason = 'verified tool completion';
              finalResponse = chat.generateCompletionResponseFromToolResults(successfulResults, toolsToExecute);
              break;
            }

            console.log(
              `${successfulResults.length} tool(s) executed successfully. Continuing to round ${currentRound + 1} to check for follow-up actions.`
            );
          }

          if (failedResults.length > 0) {
            console.log(`${failedResults.length} tool(s) failed:`, failedResults);

            // Give the model one bounded opportunity to correct parameters or
            // choose an alternate capability. Repeated failure still terminates.
            const delegationExhausted = failedResults.some(result => result.errorCode === 'DELEGATION_LIMIT_REACHED');
            const canSummarize =
              currentRound < maxRounds && TurnRecovery.canSummarizeWorkspaceResults(toolExecutionState, failedResults);
            // A successful sibling cannot establish whether a failed write took effect.
            toolExecutionState.consecutiveFailureRounds += 1;
            const automaticRetryAllowed = chat.canAutomaticallyRetryToolFailures(failedResults);
            const exhausted = !automaticRetryAllowed || toolExecutionState.consecutiveFailureRounds >= 2 || delegationExhausted;
            if (canSummarize && exhausted) {
              toolExecutionState.workspaceSummaryOnly = true;
            } else {
              console.log('=== TOOL FAILURES ===');
              console.log(
                'Failed tools:',
                failedResults.map(r => r.tool)
              );
              console.log(
                'Errors:',
                failedResults.map(r => r.error)
              );
              console.log('Consecutive failed tool rounds:', toolExecutionState.consecutiveFailureRounds);
              console.log('Automatic retry allowed:', automaticRetryAllowed);
              console.log('========================');

              if (exhausted || currentRound >= maxRounds) {
                if (requirements.length && chat.getOutstandingRequestSteps(toolExecutionState).length) {
                  return incomplete(toolResults);
                }
                taskCompleted = true;
                toolExecutionState.terminationReason = automaticRetryAllowed
                  ? 'repeated tool execution failure'
                  : 'non-retryable tool execution failure';

                // Generate more informative error response based on the specific tool
                if (failedResults.every(result => result.errorCode === 'INVALID_WORKING_DIRECTORY')) {
                  finalResponse = failedResults[0].error;
                } else if (failedResults.length === 1 && failedResults[0].tool === 'get_genome_info') {
                  finalResponse =
                    `ℹ️ **Unable to retrieve genome information**\n\n` +
                    `The genome information tool is currently unavailable. This might be because:\n` +
                    `- No genome file is currently loaded\n` +
                    `- The genome browser is not initialized\n` +
                    `- The requested data is not available\n\n` +
                    `Please try loading a genome file first or check if the genome browser is properly initialized.`;
                } else {
                  const retryDescription = automaticRetryAllowed
                    ? 'The application ended recovery for this turn.'
                    : 'The application did not automatically retry the failed calls.';
                  finalResponse =
                    `❌ **Tool Execution Failed**\n\n` +
                    `The following tool calls reported failure:\n` +
                    (successfulResults.length ? 'Other calls reported success: ' + successfulResults.map(r => r.tool).join(', ') + '.\n' : '') +
                    failedResults.map(r => `- **${r.tool}**: ${r.error || 'Unknown error'}`).join('\n') +
                    `\n\n${retryDescription} Earlier tool outcomes and rollback are not established by this failure.`;
                }
                break;
              }

              console.log('Returning failure state to the model for recovery or summary.');
            }
          }

          if (!taskCompleted && toolResults.length > 0) {
            chat.appendToolExecutionStateMessage(conversationHistory, toolExecutionState, {
              reason: 'tool execution results',
              includeAllRecords: false,
            });
          }
        } catch (error) {
          if (chat.isAbortError(error)) throw error;
          console.error('=== TOOL EXECUTION EXCEPTION ===');
          console.error('Error:', error);
          console.error('Stack:', error.stack);
          console.error('================================');

          toolExecutionState.consecutiveFailureRounds += 1;
          const automaticRetryAllowed = chat.canAutomaticallyRetryToolFailures(
            toolsToExecute.map(tool => ({ tool: tool.tool_name, parameters: tool.parameters }))
          );
          // Use a user-role protocol message so every provider retains the error;
          // Gemini adapters keep only the leading system message.
          conversationHistory.push(
            chat.createToolExecutionFeedbackMessage(
              `[Tool Execution Error]\n${error.message}\n` +
                'Choose a corrected call or a different available tool. Do not repeat the same failing call unchanged.'
            )
          );
          if (!automaticRetryAllowed || toolExecutionState.consecutiveFailureRounds >= 2 || currentRound >= maxRounds) {
            taskCompleted = true;
            toolExecutionState.terminationReason = automaticRetryAllowed
              ? 'repeated tool execution exception'
              : 'non-retryable tool execution exception';
            finalResponse = automaticRetryAllowed
              ? `❌ Tool execution failed repeatedly: ${error.message}`
              : `❌ Tool execution failed and was not automatically retried: ${error.message}`;
            break;
          }
        }
      } else {
        console.log('=== NO TOOL CALL DETECTED ===');
        console.log('Received conversational response, ending function call loop');
        console.log('===============================');

        // No tool call detected - this is our final response
        // The primary completion signal is the provider stop reason: a clean
        // stop (or an absent stop reason from adapters that collapse clean
        // completions into plain strings) means the model ended its turn on
        // its own. A provider-reported abnormal stop must never be presented
        // as a completed answer, even if recovery above did not catch it.
        if (!chat.isCleanCompletionStop(responseAnalysis)) {
          const abnormalStop = String(responseAnalysis?.stopReason || 'unknown');
          console.warn('=== ABNORMAL PROVIDER STOP NOT RECOVERED ===');
          console.warn('Stop reason:', abnormalStop);
          console.warn('===========================================');

          taskCompleted = true;
          finalResponse =
            `I stopped responding abnormally (${abnormalStop}) before the request was complete. ` +
            `No further action was taken; please rephrase or retry the request.`;
          toolExecutionState.terminationReason = `abnormal provider stop (${abnormalStop})`;
        } else {
          if (currentRound + 2 <= maxRounds && !summaryOnly && !TurnRecovery.isRefusal(responseAnalysis)
            && chat.searchSession?.needsVerification?.()) {
            conversationHistory.push({ role: 'assistant', content: responseText });
            conversationHistory.push({
              role: 'user',
              content: 'Deep search verification: use search_workspace with a different query to check the main claim, then synthesize a cited Markdown report. Respect declined sources. Do not perform any writes.',
            });
            continue;
          }
          finalResponse = responseText;
          toolExecutionState.terminationReason = 'final conversational response';
        }
        break;
      }
    }

    // Reaching the configured bound is an incomplete state, not permission for
    // one uncounted and unparsed "summary" call that may emit more tool JSON.
    if (!finalResponse) {
      console.log('=== MAX ROUNDS REACHED ===');
      toolExecutionState.terminationReason = 'maximum rounds reached';
      finalResponse = chat.buildRoundLimitResponse(maxRounds, lastSuccessfulResults, lastSuccessfulTools);
      console.log('Returning deterministic incomplete response:', finalResponse);
    }

    if (requirements.length && chat.getOutstandingRequestSteps(toolExecutionState).length &&
        !/approval|cancel|refusal/.test(toolExecutionState.terminationReason || '')) return incomplete();
    return { finalResponse, toolExecutionState };
  }
}
if (typeof module !== 'undefined' && module.exports) module.exports = ChatTurnRunner;
else window.ChatTurnRunner = ChatTurnRunner;

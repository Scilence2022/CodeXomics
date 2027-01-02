/**
 * Copy Context includes the current ChatBox's expandable activity and workflow.
 * The separate bounded debug report keeps only activity summaries and metadata.
 * Only the explicit context copy adds redacted, in-memory diagnostics from the latest local turn.
 */
class ChatDebugReport {
  static MAX_ENTRIES = 250;
  static MAX_ENTRY_CHARS = 24000;
  // The receipt has independently capped structured arrays, so retain their
  // full bounded metadata rather than discarding late observations under the
  // smaller conversation-bubble limit. The overall clipboard cap still applies.
  static MAX_RECEIPT_CHARS = 150000;
  static MAX_REPORT_CHARS = 240000;
  static boundButtons = new WeakSet();

  // Key by the live receipt object, never its serializable snapshot. A new turn
  // or resetChatDisplay drops access even if an old provider is still unwinding.
  static diagnostics = new WeakMap();
  static MAX_INPUT_CHARS = 1000000;
  static MAX_RESULTS_CHARS = 2000000;

  static diagnosticJSON(value, limit) {
    // Redact each string before JSON quoting, including JSON embedded in tool
    // messages. Stop traversing oversized results rather than freezing the UI.
    let remaining = limit;
    try {
      const json = JSON.stringify(
        value,
        (key, item) => {
          remaining -= key.length + 2;
          if (remaining < 0) throw new RangeError();
          if (key && /(?:\/Users\/|\/home\/|\/private\/var\/|\/tmp\/|[A-Za-z]:\\)/.test(key)) return undefined;
          if (
            ArrayBuffer.isView(item) ||
            /^(?:__.*|.*api[ _-]?key|.*token|.*secret|.*password|authorization|headers|cookies?|credentials?|stack)$/i.test(
              key
            ) ||
            /^(?:attachments?|dataUrl|image_url|imageData|inlineData|fileData|base64|reasoning_content|thoughtSignature)$/i.test(
              key
            )
          ) {
            return '[redacted]';
          }
          if (typeof item !== 'string') return item;
          remaining -= item.length;
          if (remaining < 0) throw new RangeError();
          return ChatDebugReport.redact(
            item
              .replace(/<(?:attached_file|pasted_text)\b[\s\S]*/i, '[attachment omitted]')
              .replace(/data:[^\s,]*;base64,[a-z0-9+/=]+/gi, '[attachment omitted]')
          );
        },
        2
      );
      return json.length <= limit ? json : '[Omitted: diagnostic size limit]';
    } catch (error) {
      return error instanceof RangeError ? '[Omitted: diagnostic size limit]' : '[Omitted: unserializable data]';
    }
  }

  static beginDiagnostics(chat, turnId) {
    const receipt = chat.runtimeReceipt;
    if (!receipt?.live?.(turnId) || receipt.snapshot().source !== 'chatbox' || chat.isBenchmarkMode?.()) return null;
    const data = {
      selection: ChatDebugReport.diagnosticJSON(
        {
          visibleTab: chat.activeTurnTarget?.workspaceFocus,
          targets: chat.activeTurnTarget?.targetIds,
          selectionReasons: chat.lastSystemPromptMetadata?.selectionReasons,
        },
        64000
      ),
      input: '',
      results: [],
      remaining: ChatDebugReport.MAX_RESULTS_CHARS,
    };
    ChatDebugReport.diagnostics.set(receipt, data);
    return {
      input(round, payload) {
        // Project only model-facing text, calls and responses. No transport
        // headers, binary parts, signatures or provider reasoning replay.
        const parts = items =>
          items
            .filter(part => !part.thought)
            .map(part => {
              if (typeof part.text === 'string') return part.text;
              if (part.functionCall) return { functionCall: part.functionCall };
              if (part.functionResponse) return { functionResponse: part.functionResponse };
              return '[attachment omitted]';
            });
        const messages = (payload.messages || payload.contents || []).map(message => ({
          role: message.role,
          content: Array.isArray(message.content)
            ? parts(message.content)
            : message.parts
              ? parts(message.parts)
              : message.content,
          tool_calls: message.tool_calls,
          tool_call_id: message.tool_call_id,
        }));
        data.input = ChatDebugReport.diagnosticJSON(
          {
            round,
            systemInstruction: payload.systemInstruction && parts(payload.systemInstruction.parts),
            messages,
            nativeTools: payload.tools?.flatMap(
              tool => tool.functionDeclarations?.map(fn => fn.name) || [tool.function?.name || tool.name]
            ),
          },
          ChatDebugReport.MAX_INPUT_CHARS
        );
      },
      results(round, results) {
        for (const { tool, tool_call_id, success, result, error, errorCode } of results) {
          if (data.remaining <= 0) break;
          const entry = ChatDebugReport.diagnosticJSON(
            { round, tool, tool_call_id, success, result, error, errorCode },
            data.remaining
          );
          data.results.push(entry);
          data.remaining -= entry.length;
          if (entry.startsWith('[Omitted: diagnostic size')) data.remaining = 0;
        }
      },
    };
  }

  static redact(value) {
    // Best-effort masking of common credentials and local paths in visible
    // conversation text. This cannot detect all confidential research prose.
    return String(value)
      .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?-----END [^-\n]*PRIVATE KEY-----/g, '[redacted private key]')
      .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '[redacted authorization]')
      .replace(
        /(["']?\b(?:api[ _-]?key|access[ _-]?token|refresh[ _-]?token|authorization|password|secret|client[ _-]?secret|token)["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;}]+)/gi,
        '$1[redacted]'
      )
      .replace(
        /\b(?:sk-[A-Za-z0-9_-]{10,}|gh[pousr]_[A-Za-z0-9_]{10,}|github_pat_[A-Za-z0-9_]{10,}|AKIA[A-Z0-9]{16})\b/g,
        '[redacted token]'
      )
      .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted token]')
      .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[redacted]@')
      .replace(/([?&](?:api[_-]?key|token|access_token|key|signature|password|secret|code)=)[^\s&#]+/gi, '$1[redacted]')
      .replace(/"(?:\/Users\/|\/home\/|\/private\/var\/|\/tmp\/|[A-Za-z]:\\)[^"\r\n]*"/g, '"[redacted local path]"')
      // Spaces are valid inside unquoted paths. Mask through the clause boundary
      // so a directory such as "My Projects/private" cannot leak its suffix.
      .replace(
        /(?:\/Users\/|\/home\/|\/private\/var\/|\/tmp\/|[A-Za-z]:\\)[^\r\n"'<>\x60]*?(?=\s+https?:\/\/|[,;.!?](?:\s|$)|[，。；！？\r\n"'<>\x60]|$)/g,
        '[redacted local path]'
      );
  }

  static visibleText(root, { expand = false } = {}) {
    const pieces = [];
    const view = root.ownerDocument.defaultView;
    const excluded =
      '.message-attachments, .message-actions, script, style, template, noscript, button, input, select, textarea, ' +
      '[hidden], [aria-hidden="true"]' +
      (expand
        ? ''
        : ', .reasoning-stream, .reasoning-stream-body, .agent-reasoning, .agent-parameters, .result-content, .thinking-process');
    const blocks = /^(P|DIV|LI|PRE|H[1-6]|BLOCKQUOTE|TR|TABLE|UL|OL|DETAILS|SUMMARY|DL|DD)$/;
    const walk = node => {
      if (node.nodeType === 3) {
        pieces.push(node.textContent);
        return;
      }
      if (node.nodeType !== 1 || node.matches(excluded)) return;
      const style = view?.getComputedStyle?.(node);
      if (style?.visibility === 'hidden') return;
      // The activity chevron hides its body with CSS, independently of the
      // native <details> inside. Read both without toggling the live controls.
      if (style?.display === 'none') {
        const folded =
          node.matches('.thinking-content, .thinking-timestamp') &&
          node.closest('.thinking-process.activity-collapsed');
        if (!expand || !folded) return;
      }
      if (node.tagName === 'BR') {
        pieces.push('\n');
        return;
      }
      if (node.matches('td + td, th + th')) pieces.push('\t');
      if (node.matches('.activity-summary, .workflow-progress-state')) pieces.push(' ');
      if (node.matches('.workflow-progress-count')) pieces.push('\n');
      const block = blocks.test(node.tagName);
      if (block && node.tagName !== 'DD') pieces.push('\n');
      if (node.tagName === 'DT') pieces.push('\n');
      if (node.tagName === 'DD') pieces.push(': ');
      if (!expand && node.tagName === 'DETAILS' && !node.open) {
        const summary = [...node.children].find(child => child.tagName === 'SUMMARY');
        if (summary) walk(summary);
      } else {
        for (const child of node.childNodes) walk(child);
      }
      if (block) pieces.push('\n');
    };
    walk(root);
    return pieces
      .join('')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  static trimEntry(value, limit = ChatDebugReport.MAX_ENTRY_CHARS) {
    const safe = ChatDebugReport.redact(value);
    return safe.length > limit ? safe.slice(0, limit) + '\n[Entry truncated for clipboard size.]' : safe;
  }

  static summarizePanel(panel, registered) {
    const parts = ['Agent Activity (displayed summary; not independent execution evidence)'];
    const summary = panel.querySelector(
      ':scope > .message-content > .message-text > .thinking-header > .activity-summary'
    );
    // Only app-generated summary grammar is accepted, not arbitrary panel
    // contents or serialized HTML from archived activity.
    const summaryText = summary?.textContent.trim() || '';
    const status = summaryText.match(
      /^·\s*(Processing ended|Failed|Blocked|Cancelled|Outcome unverified|Interrupted)(?=\s*·|$)/
    );
    if (status) parts.push(status[1]);
    else if (!panel.classList.contains('thinking-completed')) parts.push('In progress or outcome unverified');
    else parts.push('Outcome unverified');
    for (const entry of summaryText.split('·').slice(2)) {
      const item = entry.trim();
      if (/^(?:\d+ (?:rounds?|tools?|failed)|\d+ms|\d+(?:\.\d+)?s|\d+m \d+s)$/.test(item)) parts.push(item);
    }
    const rounds = panel.querySelectorAll(
      ':scope > .message-content > .message-text > .thinking-content > .activity-round > .activity-round-summary'
    );
    for (const round of Array.from(rounds).slice(-100)) {
      const fields = round.textContent
        .trim()
        .split('·')
        .map(value => value.trim());
      if (!/^Round \d+(?:\/\d+)?$/.test(fields[0])) continue;
      const line = [fields[0]];
      for (const item of fields.slice(1)) {
        if (/^(?:no tools|\d+ failed ❌|✅|\d+ms|\d+(?:\.\d+)?s|\d+m \d+s)$/.test(item)) {
          line.push(item);
        } else {
          // Names are optional and must still be in the existing registry.
          const names = item.replace(/ \+\d+ more$/, '').split(', ');
          if (names.length <= 3 && names.every(name => /^[A-Za-z0-9_.:-]{1,96}$/.test(name) && registered?.has(name))) {
            line.push(names.join(', '));
            if (/ \+\d+ more$/.test(item)) line.push('additional tools not listed');
          }
        }
      }
      parts.push(line.join(' · '));
    }
    if (rounds.length > 100) parts.push('[Earlier round summaries omitted.]');
    return parts.join('\n');
  }

  static receiptText(receipt) {
    if (!receipt || receipt.version !== 1) return '';
    const pick = (value, allowed) => (allowed.includes(value) ? value : 'unknown');
    const count = value => (Number.isSafeInteger(value) && value >= 0 ? String(value) : 'unknown');
    const statuses = [
      'pending',
      'running',
      'awaiting_approval',
      'blocked',
      'completed',
      'failed',
      'cancelled',
      'unknown',
    ];
    const timestamp = value =>
      typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ? value : 'unknown';
    const approvalStatuses = ['not_requested', 'pending', 'approved', 'declined', 'timed_out', 'display_failed', 'unavailable'];
    const stopCodes = [
      'final_response',
      'verified_completion',
      'summary_complete',
      'incomplete_summary',
      'approval_required',
      'approval_declined',
      'approval_timeout',
      'approval_display_failed',
      'approval_target_unresolved',
      'round_limit',
      'empty_response',
      'budget_limit',
      'tool_policy',
      'duplicate_limit',
      'execution_failure',
      'provider_stop',
      'provider_truncated',
      'provider_refusal',
      'provider_protocol',
      'requested_action_unverified',
      'action_announced_without_call',
      'final_answer_missing',
      'provider_continuation_unfinished',
      'action_not_authorized',
      'action_target_mismatch',
      'workspace_target_blocked',
      'termination_unclassified',
      'user_cancelled',
      'no_terminal_evidence',
      'provider_unconfigured',
      'request_failed',
    ];
    const presentation =
      typeof module !== 'undefined' && module.exports
        ? require('../../../../shared/status-presentation')
        : window.StatusPresentation;
    const displayStatus = presentation.turnStatus(receipt.status, receipt.stopCode);
    const suppression = presentation.observedSuppression(receipt.rounds);
    const startedAt = timestamp(receipt.startedAt);
    const updatedAt = timestamp(receipt.updatedAt);
    const endedAt = timestamp(receipt.endedAt);
    const lastTime = endedAt === 'unknown' ? updatedAt : endedAt;
    const elapsed = count(Date.parse(lastTime) - Date.parse(startedAt));
    const lines = [
      'Latest observed runtime receipt (metadata only; not a scientific result)',
      'Status: ' +
        pick(receipt.status, statuses) +
        (displayStatus === 'incomplete'
          ? ' (incomplete; requested action completion not verified)'
          : displayStatus === 'incomplete_response'
            ? ' (incomplete; response completion not verified)'
            : ''),
      'Request outcome: ' +
        presentation.label('requestOutcome', presentation.requestOutcome(receipt.status, receipt.stopCode)),
      'Started: ' + startedAt + '; updated: ' + updatedAt + '; ended: ' + endedAt,
      'Elapsed to ' + (endedAt === 'unknown' ? 'last observation' : 'end') + ': ' + elapsed + ' ms',
      'Round / limit: ' + count(receipt.round) + ' / ' + count(receipt.maxRounds),
      'Configured permission: ' + pick(receipt.permissionMode, ['read_only', 'ask', 'risk', 'design_auto', 'full', 'full_access']),
      'Preference observed at turn start: ' +
        presentation.label('preferenceObservation', receipt.preferenceObservation?.state),
      'Preference observation time: ' + timestamp(receipt.preferenceObservation?.observedAt),
      'Preference notification observation: ' +
        presentation.label('preferenceNotification', receipt.preferenceObservation?.notification),
      'Approval: ' +
        pick(receipt.approval?.status, approvalStatuses) +
        '; count: ' +
        count(receipt.approval?.count),
      'Scope: ' +
        pick(receipt.scope?.mode, ['active', 'all', 'selected', 'local']) +
        '; targets: ' +
        count(receipt.scope?.targetCount),
      'Coordination: ' + pick(receipt.coordination, ['enabled', 'disabled']),
      'Stop code: ' + pick(receipt.stopCode, stopCodes),
      'Tool-reported success is not requested action completion. Termination does not establish rollback.',
      'Configured permission is not an approval receipt.',
      'Suppressed call candidates (retained rounds): ' +
        count(suppression.count) +
        '; observed round counts: ' +
        suppression.observedRounds +
        ' / ' +
        suppression.retainedRounds,
      'Suppressed candidates and blocked execution records are separate observations; counts may differ.',
      ...(receipt.stopCode === 'action_not_authorized' || receipt.stopCode === 'workspace_target_blocked'
        ? [
            'The application reported withholding proposed calls. This does not establish that earlier calls did not run.',
          ]
        : []),
      ...(displayStatus === 'incomplete' ? ['Requested action completion: not verified.'] : []),
      'Observed tools (per-tool outcomes): ' +
        statuses
          .filter(state => state !== 'awaiting_approval')
          .map(
            state => (state === 'completed' ? 'reported tool success' : state) + ': ' + count(receipt.totals?.[state])
          )
          .join('; '),
    ];
    for (const record of Array.isArray(receipt.records) ? receipt.records.slice(-100) : []) {
      const name = /^[A-Za-z0-9_.:-]{1,96}$/.test(record?.name || '') ? record.name : 'Unverified tool';
      lines.push(
        '  ' +
          name +
          ' · ' +
          (record?.status === 'completed' ? 'reported tool success' : pick(record?.status, statuses)) +
          ' · round ' +
          count(record?.round) +
          ' · domain ' +
          pick(record?.domain, ['chatbox', 'skill', 'plugin', 'multi_agent']) +
          ' · updated ' +
          timestamp(record?.updatedAt) +
          (record?.status === 'failed'
            ? ' · error category ' + (presentation.isToolError(record?.errorCategory) ? record.errorCategory : 'unknown')
            : record?.status === 'blocked' && presentation.isToolError(record?.errorCategory)
              ? ' · error category ' + record.errorCategory
              : '') +
          (record?.phase === 'before_dispatch' ? ' · phase before_dispatch' : '')
      );
    }
    if (receipt.omittedCount > 0) lines.push('[Earlier records not retained: ' + count(receipt.omittedCount) + ']');

    const confirmationEntries = Array.isArray(receipt.confirmationObservations)
      ? receipt.confirmationObservations.slice(-24)
      : [];
    lines.push('', 'Confirmation observations (local summaries; not authorization records)');
    if (!confirmationEntries.length) lines.push('No confirmation observations recorded.');
    for (const entry of confirmationEntries) {
      lines.push(
        '  ' +
          pick(entry?.status, approvalStatuses) +
          ' · count ' +
          count(entry?.count) +
          ' · observed ' +
          timestamp(entry?.observedAt)
      );
    }
    const earlierConfirmations = Array.isArray(receipt.confirmationObservations)
      ? receipt.confirmationObservations.length - confirmationEntries.length
      : 0;
    const omittedConfirmations =
      Number.isSafeInteger(receipt.omittedConfirmationObservations) && receipt.omittedConfirmationObservations > 0
        ? receipt.omittedConfirmationObservations
        : 0;
    if (earlierConfirmations || omittedConfirmations) {
      lines.push('[Earlier confirmation observations omitted: ' + (earlierConfirmations + omittedConfirmations) + ']');
    }

    const responseStops = [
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
      'length',
      'max_tokens',
      'max_output_tokens',
      'model_context_window_exceeded',
      'incomplete',
      'pause_turn',
      'malformed_function_call',
      'unexpected_tool_call',
      'tool_error',
      'tool_use_error',
      'tool_calls',
      'tool_call',
      'tool_use',
      'function_call',
      'safety',
      'content_filter',
      'blocked',
      'prohibited',
      'recitation',
      'blocklist',
      'spii',
      'refusal',
    ];
    lines.push('', 'Round response observations (accepted call candidates are parsed, not executed receipts)');
    lines.push(
      'Activity events below are bounded counts from the latest turn’s existing displayed activity. Missing event metadata does not prove an event did not occur.'
    );
    const rounds = Array.isArray(receipt.rounds) ? receipt.rounds.slice(-100) : [];
    if (rounds.length === 0) lines.push('No round metadata observed; response details unknown.');
    for (const round of rounds) {
      if (round?.responseObserved !== true) {
        lines.push('  Round ' + count(round?.round) + ' · response not observed');
        continue;
      }
      lines.push(
        '  Round ' +
          count(round.round) +
          ' · response observed · wait ' +
          count(round.responseWaitMs) +
          ' ms' +
          ' · stop ' +
          pick(round.stopReason, responseStops) +
          ' · accepted candidates ' +
          count(round.acceptedCalls) +
          ', invalid ' +
          count(round.invalidCalls) +
          ', suppressed ' +
          count(round.suppressedCalls)
      );
      if (round.answerChars != null || round.reasoningChars != null) {
        lines.push('    Characters: answer ' + count(round.answerChars) + ', reasoning ' + count(round.reasoningChars));
      }
      const activityEvents = Array.isArray(round.activityEvents) ? round.activityEvents.slice(-3) : [];
      for (const event of activityEvents) {
        switch (event?.kind) {
          case 'catalog_retry':
            lines.push(
              '    Activity: Now advertising ' + count(event.addedCount) + ' tool addition(s); retry event observed.'
            );
            break;
          case 'queue':
            lines.push(
              '    Activity: Detected ' +
                count(event.detectedCount) +
                ' tool call(s), queued ' +
                count(event.queuedCount) +
                '; duplicate suppressed ' +
                count(event.duplicateSuppressedCount) +
                ', policy blocked ' +
                count(event.policyBlockedCount) +
                '.'
            );
            break;
          case 'execution_outcome':
            lines.push(
              '    Activity: Execution completed (reported tool outcomes): ' +
                count(event.reportedSuccessCount) +
                ' successful, ' +
                count(event.reportedFailureCount) +
                ' failed.'
            );
            break;
          default:
            break;
        }
      }
      if (Array.isArray(round.activityEvents) && round.activityEvents.length > activityEvents.length) {
        lines.push(
          '    [Earlier activity events omitted: ' + (round.activityEvents.length - activityEvents.length) + ']'
        );
      }
    }
    const omittedRounds =
      Number.isSafeInteger(receipt.omittedRounds) && receipt.omittedRounds > 0 ? receipt.omittedRounds : 0;
    const extraRounds = (Array.isArray(receipt.rounds) ? receipt.rounds.length : 0) - rounds.length + omittedRounds;
    if (extraRounds > 0) lines.push('[Earlier round observations omitted: ' + extraRounds + ']');

    // Defensive identifier validation, even if a malformed receipt is supplied.
    // The runtime projection contains only actual transport metadata, never
    // configuration values guessed before a request.
    const identifier = value =>
      typeof value === 'string' &&
      value.length <= 96 &&
      /^[A-Za-z0-9][A-Za-z0-9_.:-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.:-]*)?$/.test(value) &&
      !/(?:sk-|gh[pousr]_|github_pat_|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/i.test(value)
        ? value
        : 'unknown';
    lines.push('', 'Provider request observations (transport only; not task completion)');
    const attempts = Array.isArray(receipt.providerAttempts) ? receipt.providerAttempts.slice(-100) : [];
    lines.push(
      'Recorded provider attempts: ' +
        count(receipt.providerAttemptCount) +
        ' observed; ' +
        attempts.length +
        ' retained.'
    );
    if (attempts.length === 0) {
      lines.push('No provider request metadata observed; provider/model and token usage unknown.');
    } else {
      lines.push('Token usage is from provider request metadata; total may be calculated from reported counts.');
    }
    for (const attempt of attempts) {
      if (!attempt || typeof attempt !== 'object') continue;
      const purpose = pick(attempt.purpose, ['round-response', 'tool-retrieval-translation']);
      const transport = pick(attempt.transport, [
        'completed',
        'stream-unavailable',
        'model-unavailable',
        'timeout',
        'cancelled',
        'failed',
      ]);
      const failure = pick(attempt.failureKind, ['network', 'http', 'request', 'timeout', 'cancelled']);
      const status =
        Number.isInteger(attempt.httpStatus) && attempt.httpStatus >= 100 && attempt.httpStatus <= 599
          ? ' HTTP ' + attempt.httpStatus
          : '';
      lines.push(
        '  Attempt ' +
          count(attempt.attempt) +
          ' · round ' +
          count(attempt.round) +
          ' · ' +
          purpose +
          ' · observed provider ' +
          identifier(attempt.provider) +
          ' / model ' +
          identifier(attempt.model) +
          ' · transport ' +
          transport +
          (failure !== 'unknown' ? ' (' + failure + status + ')' : '') +
          ' · ' +
          count(attempt.durationMs) +
          ' ms' +
          ' · streaming ' +
          (typeof attempt.streaming === 'boolean' ? String(attempt.streaming) : 'unknown'),
        '    Provider-reported tokens: prompt ' +
          count(attempt.usage?.promptTokens) +
          ', completion ' +
          count(attempt.usage?.completionTokens) +
          ', total ' +
          count(attempt.usage?.totalTokens) +
          (attempt.usage?.reasoningTokens != null ? ', reasoning ' + count(attempt.usage.reasoningTokens) : '')
      );
      if (attempt.outputTokens != null || attempt.recoveryMode) {
        lines.push(
          '    Request limits: context ' +
            count(attempt.contextTokenBudget) +
            ', output ' +
            count(attempt.outputTokens) +
            ', requested effort ' +
            pick(attempt.reasoningEffort, ['default', 'off', 'low', 'medium', 'high']) +
            (attempt.recoveryMode ? ', recovery ' + pick(attempt.recoveryMode, ['answer-only', 'resume']) : '')
        );
      }
    }
    const omittedAttempts =
      Number.isSafeInteger(receipt.omittedProviderAttempts) && receipt.omittedProviderAttempts > 0
        ? receipt.omittedProviderAttempts
        : 0;
    const extraAttempts =
      (Array.isArray(receipt.providerAttempts) ? receipt.providerAttempts.length : 0) -
      attempts.length +
      omittedAttempts;
    if (extraAttempts > 0) lines.push('[Earlier provider attempts omitted: ' + extraAttempts + ']');
    return lines.join('\n');
  }

  static conversationEntry(node, options) {
    const bubble = node.querySelector(':scope > .message-content > .message-text[data-selectable-text]');
    if (!bubble) return '';
    const value = ChatDebugReport.visibleText(bubble, options);
    if (!value) return '';
    const timeNode = node.querySelector(':scope > .message-time');
    const time = timeNode ? ChatDebugReport.visibleText(timeNode) : '';
    const stamp =
      time && (options?.expand || /^\d{1,2}:\d{2}(?::\d{2})?(?:\s?[AP]M)?$/i.test(time)) ? ' [' + time + ']' : '';
    return (node.matches('.user-message') ? 'User' : 'Assistant') + stamp + ':\n' + value;
  }

  // A single activity panel can exceed the debug report's entire budget.
  // Preserve every displayed turn, including the last error in a long panel.
  static buildContext(chat, container) {
    const entries = [];
    const options = { expand: true };
    for (const node of container.children) {
      if (
        !node.matches('.message, .visualization-message') ||
        node.matches('.typing, .welcome-message, [hidden], [aria-hidden="true"]')
      ) {
        continue;
      }
      const style = node.ownerDocument.defaultView?.getComputedStyle?.(node);
      if (style?.display === 'none' || style?.visibility === 'hidden') continue;
      let entry;
      if (
        node.matches(
          '.thinking-process, .multi-agent-activation, .agent-decision, .agent-result, .tool-message, .visualization-message'
        )
      ) {
        entry = ChatDebugReport.visibleText(node, options);
      } else if (node.matches('.user-message, .assistant-message')) {
        entry = ChatDebugReport.conversationEntry(node, options);
      }
      if (entry) entries.push(entry);
    }
    if (!entries.length) return null;

    // Workflow progress is docked next to the composer, outside #chatMessages.
    const receipt = chat.getRuntimeReceipt?.();
    const workflow =
      container.ownerDocument.defaultView?.WorkflowProgressView?.createCopyPanel?.(receipt) ??
      container.closest('#llmChatPanel')?.querySelector(':scope > #workflowProgressPanel');
    const progress = workflow ? ChatDebugReport.visibleText(workflow, options) : ChatDebugReport.receiptText(receipt);
    if (progress) entries.push(progress);
    const display = ChatDebugReport.redact(entries.join('\n\n'));
    const details = ChatDebugReport.diagnostics.get(chat.runtimeReceipt);
    if (!details) return display;
    const sections = [
      display,
      'Latest ChatBox turn · redacted diagnostics · review private text before sharing',
      'Workspace and tool selection\n' + details.selection,
    ];
    if (details.input) sections.push('Latest model input (text and calls)\n' + details.input);
    if (details.results.length) sections.push('Structured tool results\n' + details.results.join('\n'));
    return sections.join('\n\n');
  }

  static build(chat, container, { contextOnly = false } = {}) {
    if (!container) return null;
    if (contextOnly) return ChatDebugReport.buildContext(chat, container);
    const nodes = [...container.children];
    const header =
      'CodeXomics ChatBox debug report\n' +
      'Current displayed conversation, Agent Activity summaries and observed runtime diagnostics. Common credential and path patterns masked. ' +
      'Raw activity payloads, attachments, hidden reasoning and other sessions are excluded. ' +
      'Review before sharing; conversation prose may still be confidential.\n' +
      'Conversation entries are in displayed order; bubble times are displayed local labels, while only the latest runtime receipt uses UTC timestamps.\n';
    let remaining = ChatDebugReport.MAX_REPORT_CHARS - header.length - 100;
    const included = [];
    let omitted = nodes.length > ChatDebugReport.MAX_ENTRIES;
    let hasEntry = false;
    for (const node of nodes.slice(-ChatDebugReport.MAX_ENTRIES).reverse()) {
      if (!node.matches('.message') || node.hidden || node.getAttribute('aria-hidden') === 'true') continue;
      const style = node.ownerDocument.defaultView?.getComputedStyle?.(node);
      if (style?.display === 'none' || style?.visibility === 'hidden') continue;
      let entry;
      if (node.matches('.thinking-process')) {
        entry = ChatDebugReport.summarizePanel(node, chat.dynamicTools?.toolsByName);
      } else if (node.matches('.multi-agent-activation')) {
        entry = 'Multi-Agent coordination active (displayed status)';
      } else if (
        node.matches('.user-message, .assistant-message') &&
        !node.matches('.agent-decision, .agent-result, .streaming-message, .tool-message, .visualization-message')
      ) {
        entry = ChatDebugReport.conversationEntry(node);
      }
      if (!entry) continue;
      // Allocate the latest receipt only after confirming there's actually
      // current displayed content. Work backwards and stop at the size cap;
      // never process the entire long chat just to discard older messages.
      if (!hasEntry) {
        hasEntry = true;
        const receipt = ChatDebugReport.receiptText(chat.getRuntimeReceipt?.());
        if (receipt) {
          const text = ChatDebugReport.trimEntry(receipt, ChatDebugReport.MAX_RECEIPT_CHARS);
          included.unshift(text);
          remaining -= text.length + 2;
        }
      }
      const text = ChatDebugReport.trimEntry(entry);
      if (text.length + 2 > remaining) {
        omitted = true;
        break;
      }
      included.unshift(text);
      remaining -= text.length + 2;
    }
    if (!hasEntry) return null;
    return header + (omitted ? '\n[Earlier entries omitted for clipboard size.]\n' : '') + '\n' + included.join('\n\n');
  }

  static bind(chat, button) {
    if (!button || ChatDebugReport.boundButtons.has(button)) return;
    ChatDebugReport.boundButtons.add(button);
    button.addEventListener('click', async event => {
      // Only a direct user gesture. No AI tool, background copy or export.
      if (!event.isTrusted) return;
      const notify = (key, fallback, type) =>
        chat.showNotification(
          button.ownerDocument.defaultView?.i18nManager?.t?.('chat.' + key, { defaultValue: fallback }) ?? fallback,
          type
        );
      try {
        const container = button.closest('#llmChatPanel')?.querySelector('#chatMessages');
        const report = ChatDebugReport.build(chat, container, { contextOnly: true });
        if (!report) {
          notify('copyContextEmpty', 'No current conversation to copy.', 'warning');
          return;
        }
        await button.ownerDocument.defaultView.navigator.clipboard.writeText(report);
        notify('copyContextSuccess', 'Context copied. Review before sharing.', 'success');
      } catch {
        notify('copyContextFailed', 'Could not copy the conversation.', 'error');
      }
    });
  }
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ChatDebugReport;
} else {
  window.ChatDebugReport = ChatDebugReport;
}

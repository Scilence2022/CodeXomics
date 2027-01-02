/**
 * Local observation of the existing ChatBox lifecycle and execution ledger.
 * Never an execution authority: these DTOs are not sent to models, tools,
 * providers or persisted history. Only allowlisted metadata is projected.
 */
class RuntimeReceipt {
  static MAX_RECORDS = 100;
  static MAX_ROUNDS = 100;
  static MAX_PROVIDER_ATTEMPTS = 100;
  static MAX_ACTIVITY_EVENTS_PER_ROUND = 3;
  static MAX_CONFIRMATION_OBSERVATIONS = 24;

  static responseStops = [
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

  static stopReason(value) {
    return typeof value === 'string'
      ? RuntimeReceipt.pick(value.toLowerCase().trim(), RuntimeReceipt.responseStops)
      : 'unknown';
  }

  static safeIdentifier(value) {
    if (
      typeof value !== 'string' ||
      value.length > 96 ||
      !/^[A-Za-z0-9][A-Za-z0-9_.:-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.:-]*)?$/.test(value) ||
      /(?:sk-|gh[pousr]_|github_pat_|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/i.test(value)
    ) {
      return null;
    }
    return value;
  }

  static states = ['pending', 'running', 'awaiting_approval', 'blocked', 'completed', 'failed', 'cancelled', 'unknown'];
  static recordStates = {
    queued: 'pending',
    pending: 'pending',
    running: 'running',
    blocked: 'blocked',
    suppressed: 'blocked',
    success: 'completed',
    failed: 'failed',
    cancelled: 'cancelled',
  };

  static pick(value, choices) {
    return choices.includes(value) ? value : 'unknown';
  }

  static count(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }

  static turnOutcome(reason) {
    // This is termination evidence, never a verdict on the scientific result.
    switch (reason) {
      case 'final conversational response':
        return ['completed', 'final_response'];
      case 'verified tool completion':
        return ['completed', 'verified_completion'];
      case 'workspace summary':
        return ['completed', 'summary_complete'];
      case 'incomplete workspace summary':
        return ['unknown', 'incomplete_summary'];
      case 'interactive_approval_required':
        return ['blocked', 'approval_required'];
      case 'action approval timed out':
        return ['blocked', 'approval_timeout'];
      case 'action approval display failed':
        return ['blocked', 'approval_display_failed'];
      case 'action approval declined':
        return ['cancelled', 'approval_declined'];
      case 'action target unresolved before approval':
        return ['blocked', 'approval_target_unresolved'];
      case 'maximum rounds reached':
        return ['blocked', 'round_limit'];
      case 'repeated empty model responses':
      case 'empty model response':
        return ['failed', 'empty_response'];
      // These are fixed existing terminal reasons emitted by TurnRecovery.
      // The receipt classifies the observation only; it does not change the
      // recovery decision or infer the outcome of actions already attempted.
      case 'incomplete design evidence':
      case 'unverified project record target':
      case 'an actionable request ended without a verified successful tool execution':
        return ['unknown', 'requested_action_unverified'];
      case 'the response announced an action without issuing a valid tool call':
        return ['unknown', 'action_announced_without_call'];
      case 'missing final answer after tool execution':
        return ['unknown', 'final_answer_missing'];
      case 'provider requested continuation':
        return ['unknown', 'provider_continuation_unfinished'];
      case 'the proposed action did not match a clear request to execute it':
      case 'a state-changing tool call was not authorized for this informational request':
        return ['blocked', 'action_not_authorized'];
      case 'a tool call did not match the requested panel and position':
        return ['blocked', 'action_target_mismatch'];
      case 'workspace target blocked before dispatch':
        return ['blocked', 'workspace_target_blocked'];
      case 'provider refusal or safety stop':
        return ['blocked', 'provider_refusal'];
      case 'malformed or unsupported tool call':
        return ['failed', 'provider_protocol'];
      case 'tool execution policy':
        return ['blocked', 'tool_policy'];
      case 'duplicate request limit':
        return ['blocked', 'duplicate_limit'];
      case 'repeated tool execution failure':
      case 'non-retryable tool execution failure':
      case 'repeated tool execution exception':
      case 'non-retryable tool execution exception':
        return ['failed', 'execution_failure'];
      default:
        if (
          typeof reason === 'string' &&
          /^truncated model response \((?:length|max_tokens|max_output_tokens|model_context_window_exceeded|incomplete)\)$/.test(
            reason
          )
        ) {
          return ['failed', 'provider_truncated'];
        }
        if (
          typeof reason === 'string' &&
          /^(?:provider rejected the tool protocol \((?:malformed_function_call|unexpected_tool_call|tool_error|tool_use_error)\)|provider stopped for tool execution \((?:tool_call|tool_calls|tool_use|function_call)\) without returning an executable tool call)$/.test(
            reason
          )
        ) {
          return ['failed', 'provider_protocol'];
        }
        if (typeof reason === 'string' && reason.startsWith('Maximum ')) return ['blocked', 'budget_limit'];
        if (typeof reason === 'string' && reason.startsWith('abnormal provider stop (')) {
          return ['failed', 'provider_stop'];
        }
        return ['unknown', 'termination_unclassified'];
    }
  }

  static toolDomain(chat, name, advertised) {
    if (['get_skill', 'list_skills'].includes(name)) return 'skill';
    if (['assign_task_to_agent', 'get_agent_status', 'list_agents'].includes(name)) return 'multi_agent';
    if (
      [
        'apply_track_preset',
        'call_plugin_function',
        'create_plugin',
        'disable_plugin',
        'enable_plugin',
        'execute_plugin',
        'get_plugin_functions',
        'get_plugin_info',
        'install_plugin',
        'list_plugins',
        'search_plugins',
        'uninstall_plugin',
        'validate_plugin',
      ].includes(name)
    ) {
      return 'plugin';
    }
    // Read the exact existing catalog entry; do not resolve aliases, discover
    // unavailable plugins, invoke a tool, or inspect parameters.
    const registered = chat.dynamicTools?.toolsByName?.get(name);
    if (registered?.source === 'plugin' || advertised?.source === 'plugin') return 'plugin';
    return 'chatbox';
  }

  static recordStatus(record) {
    const status = Object.hasOwn(RuntimeReceipt.recordStates, record.status)
      ? RuntimeReceipt.recordStates[record.status]
      : 'unknown';
    // A successful call-only/submission receipt is not executed-operation
    // evidence. Observe only the explicit marker, never include the result.
    if (
      status === 'completed' &&
      (record.resultSummary?.callOnly === true || record.resultSummary?.executed === false)
    ) {
      return 'unknown';
    }
    return status;
  }

  static recordErrorCategory(record, name) {
    if (record.status === 'blocked') {
      if (name === 'Unverified tool') return null;
      if (record.errorCode === 'WINDOW_TARGET_REQUIRED') return 'window_target_required';
      if (record.errorCode === 'WINDOW_TARGET_UNAVAILABLE') return 'window_target_unavailable';
      if (record.errorCode === 'WINDOW_BATCH_WITHHELD') return 'batch_withheld';
      return null;
    }
    if (record.status !== 'failed') return null;
    // Classify only exact, fixed application errors from identified tools.
    // No error payload, scope repair, or execution action is performed here.
    if (name === 'manage_project' && record.errorCode === 'INVALID_PROJECT_INPUT') return 'invalid_project_input';
    if (name !== 'Unverified tool') {
      const evidence =
        typeof module !== 'undefined' && module.exports ? require('./DesignTaskEvidence') : window.DesignTaskEvidence;
      const category = evidence?.failureCategory(name, record);
      if (category) return category;
      if (record.errorCode === 'LOCAL_HANDLER_UNAVAILABLE') return 'local_handler_unavailable';
      if (record.errorCode === 'TOOL_NO_RESULT') return 'tool_no_result';
      if (record.errorCode === 'GENOME_MISMATCH') return 'genome_mismatch';
      if (record.error === `Unsupported file-loading tool: ${name}`) return 'file_load_not_authorized';
      if (
        record.errorCode === 'WINDOW_TARGET_REQUIRED' ||
        record.error === 'Multiple windows are in scope. This call requires an explicit windowId.'
      ) {
        return 'window_target_required';
      }
      if (record.error === 'This scope has no genome target. Select a genome tab to use genome tools.') {
        return 'scope_target_missing';
      }
      if (
        record.errorCode === 'WINDOW_TARGET_UNAVAILABLE' ||
        record.error === 'Target outside this turn’s genome scope. Change the scope and try again.'
      ) {
        return 'window_target_unavailable';
      }
      if (record.error === 'Genome changed during this turn. Check the selection and submit again.') {
        return 'context_consistency_failed';
      }
    }
    if (
      name === 'read_document' &&
      (record.errorCode === 'UNSUPPORTED_DOCUMENT_FORMAT' ||
        // Older records predate structured reader errors.
        record.error ===
          'Unsupported document format. Supported formats: PDF (.pdf), Word (.docx), Excel (.xlsx), PowerPoint (.pptx), Markdown (.md), Text (.txt), CSV/TSV, HTML, XML, JSON, YAML, RTF.')
    ) {
      return 'unsupported_document_format';
    }
    return 'unknown';
  }

  static recordPhase(record) {
    return ['before_dispatch', 'input_validation'].includes(record?.phase) ? 'before_dispatch' : null;
  }

  static emptyTotals() {
    return { pending: 0, running: 0, blocked: 0, completed: 0, failed: 0, cancelled: 0, unknown: 0 };
  }

  static preferenceObservation(value) {
    const observedAt = value?.observedAt;
    return {
      state: RuntimeReceipt.pick(value?.state, ['loaded', 'default_displayed', 'saved', 'save_failed']),
      observedAt:
        typeof observedAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(observedAt)
          ? observedAt
          : null,
      notification: RuntimeReceipt.pick(value?.notification, [
        'not_observed',
        'pending',
        'sent_unverified',
        'unconfirmed',
      ]),
    };
  }

  constructor(turnId, source, permissionMode, preferenceObservation = null) {
    const now = new Date().toISOString();
    this.receipt = {
      version: 1,
      turnId,
      source: RuntimeReceipt.pick(source, ['chatbox', 'programmatic', 'mcp_agent']),
      status: 'pending',
      startedAt: now,
      updatedAt: now,
      endedAt: null,
      round: null,
      maxRounds: null,
      permissionMode: RuntimeReceipt.pick(permissionMode, ['read_only', 'ask', 'risk', 'design_auto', 'full', 'full_access']),
      preferenceObservation: RuntimeReceipt.preferenceObservation(preferenceObservation),
      approval: { status: 'not_requested', count: 0 },
      confirmationObservations: [],
      omittedConfirmationObservations: 0,
      scope: { mode: 'unknown', targetCount: null },
      coordination: 'unknown',
      stopCode: null,
      totals: RuntimeReceipt.emptyTotals(),
      records: [],
      omittedCount: 0,
      rounds: [],
      omittedRounds: 0,
      providerAttempts: [],
      omittedProviderAttempts: 0,
      providerAttemptCount: 0,
    };
  }

  live(turnId) {
    return this.receipt.turnId === turnId && !this.receipt.endedAt;
  }

  snapshot() {
    // Consumers must not mutate the observation, or acquire live references to
    // the execution ledger (which contains parameters and result data).
    return JSON.parse(JSON.stringify(this.receipt));
  }

  begin(scopeMode, targetCount, coordination, maxRounds) {
    this.receipt.status = 'running';
    this.receipt.scope = {
      mode: RuntimeReceipt.pick(scopeMode, ['active', 'all', 'selected', 'local']),
      targetCount: RuntimeReceipt.count(targetCount),
    };
    this.receipt.coordination = RuntimeReceipt.pick(coordination, ['enabled', 'disabled']);
    this.receipt.maxRounds = RuntimeReceipt.count(maxRounds);
    this.touch();
  }

  round(number) {
    this.receipt.round = RuntimeReceipt.count(number);
    if (
      this.receipt.round !== null &&
      this.receipt.round > 0 &&
      !this.receipt.rounds.some(record => record.round === number)
    ) {
      this.receipt.rounds.push({
        round: number,
        responseObserved: false,
        responseWaitMs: null,
        stopReason: 'unknown',
        acceptedCalls: null,
        invalidCalls: null,
        suppressedCalls: null,
      });
      if (this.receipt.rounds.length > RuntimeReceipt.MAX_ROUNDS) {
        this.receipt.rounds.shift();
        this.receipt.omittedRounds++;
      }
    }
    this.touch();
  }

  /**
   * Record allowlisted, bounded live stage/iteration progress from an active
   * experiment design workflow. Never stores raw sequences, arguments, or errors.
   */
  workflowProgress(event) {
    if (!event || typeof event !== 'object') return;
    const allowedStages = [
      'plan',
      'plan_and_protocols',
      'design_and_optimize',
      'diagnostic_digest_optimization',
      'gel_simulation',
      'open_construct_tab',
      'construct_tab',
      'save_primers',
      'export_report',
      'project_record',
      'resume_from_artifact',
      'batch_target',
    ];
    const allowedMethods = [
      'auto',
      'restriction_insertion',
      'golden_gate',
      'nebuilder',
      'gibson',
      'in_fusion',
      'overlap_pcr',
      'gateway_bp',
      'gateway_lr',
      'mutagenesis',
      'oligo_annealing',
      'pcr',
      'diagnostic_digest',
    ];
    const stage = RuntimeReceipt.pick(event.stage, allowedStages);
    if (stage === 'unknown') return;
    const count = RuntimeReceipt.count;
    const rawStatus = event.status || (event.state === 'started' ? 'running' : event.state);
    const status = rawStatus ? RuntimeReceipt.pick(rawStatus, ['running', 'completed', 'skipped', 'failed']) : null;
    this.receipt.workflowProgress = {
      stage,
      ...(event.method && { method: RuntimeReceipt.pick(event.method, allowedMethods) }),
      ...(event.stageIndex != null && { stageIndex: count(event.stageIndex) }),
      ...(event.totalStages != null && { totalStages: count(event.totalStages) }),
      ...(event.iteration != null && { iteration: count(event.iteration) }),
      ...(event.maxIterations != null && { maxIterations: count(event.maxIterations) }),
      ...(event.targetIndex != null && { targetIndex: count(event.targetIndex) }),
      ...(event.totalTargets != null && { totalTargets: count(event.totalTargets) }),
      ...(status && status !== 'unknown' && { status }),
      observedAt: new Date().toISOString(),
    };
    this.touch();
  }

  response(number, analysis, waitMs) {
    const round = this.receipt.rounds.find(item => item.round === number);
    if (!round || round.responseObserved || !analysis || typeof analysis !== 'object') return;
    // Only counts and an allowlisted stop reason; never retain text, intent,
    // reasoning, tool arguments, invalid-call payloads or suppression reasons.
    const countCalls = value => (Array.isArray(value) ? value.length : null);
    round.responseObserved = true;
    round.responseWaitMs = RuntimeReceipt.count(waitMs);
    round.stopReason = RuntimeReceipt.stopReason(analysis.stopReason);
    if (typeof analysis.text === 'string') round.answerChars = analysis.text.length;
    if (typeof analysis.reasoningText === 'string') round.reasoningChars = analysis.reasoningText.length;
    round.acceptedCalls = countCalls(analysis.toolCalls);
    round.invalidCalls = countCalls(analysis.invalidToolCalls);
    round.suppressedCalls = countCalls(analysis.suppressedToolCalls);
    this.touch();
  }

  activityEvent(number, kind, details) {
    const round = this.receipt.rounds.find(item => item.round === number);
    if (!round || !details || typeof details !== 'object') return;
    const count = RuntimeReceipt.count;
    // Exact UI event types, recorded from the existing display call sites.
    // No HTML, message text, tool names, reasons, args or result values.
    let event;
    switch (kind) {
      case 'catalog_retry':
        event = { kind, addedCount: count(details.addedCount) };
        break;
      case 'queue':
        event = {
          kind,
          detectedCount: count(details.detectedCount),
          queuedCount: count(details.queuedCount),
          duplicateSuppressedCount: count(details.duplicateSuppressedCount),
          policyBlockedCount: count(details.policyBlockedCount),
        };
        break;
      case 'execution_outcome':
        event = {
          kind,
          reportedSuccessCount: count(details.reportedSuccessCount),
          reportedFailureCount: count(details.reportedFailureCount),
        };
        break;
      default:
        return;
    }
    round.activityEvents ??= [];
    if (
      round.activityEvents.length >= RuntimeReceipt.MAX_ACTIVITY_EVENTS_PER_ROUND ||
      round.activityEvents.some(item => item.kind === kind)
    ) {
      return;
    }
    round.activityEvents.push(event);
    this.touch();
  }

  providerRequest(number, purpose, request) {
    const round = RuntimeReceipt.count(number);
    if (round === null || !request || typeof request !== 'object') return;
    const usage = request.tokenUsage;
    const count = RuntimeReceipt.count;
    const failureKind = RuntimeReceipt.pick(request.failure?.kind, [
      'network',
      'http',
      'request',
      'timeout',
      'cancelled',
    ]);
    this.receipt.providerAttempts.push({
      attempt: ++this.receipt.providerAttemptCount,
      round,
      purpose: purpose === 'tool-retrieval-translation' ? 'tool-retrieval-translation' : 'round-response',
      provider: RuntimeReceipt.safeIdentifier(request.provider),
      model: RuntimeReceipt.safeIdentifier(request.model),
      transport: RuntimeReceipt.pick(request.outcome, [
        'completed',
        'stream-unavailable',
        'model-unavailable',
        'timeout',
        'cancelled',
        'failed',
      ]),
      durationMs: count(request.durationMs),
      streaming: typeof request.streaming === 'boolean' ? request.streaming : null,
      failureKind,
      httpStatus:
        failureKind === 'http' &&
        Number.isInteger(request.failure?.status) &&
        request.failure.status >= 100 &&
        request.failure.status <= 599
          ? request.failure.status
          : null,
      ...(request.outputTokens != null && { outputTokens: count(request.outputTokens) }),
      ...(request.contextTokenBudget != null && { contextTokenBudget: count(request.contextTokenBudget) }),
      ...(request.reasoningEffort && { reasoningEffort: RuntimeReceipt.pick(request.reasoningEffort, ['default', 'off', 'low', 'medium', 'high']) }),
      ...(request.recoveryMode && { recoveryMode: RuntimeReceipt.pick(request.recoveryMode, ['answer-only', 'resume']) }),
      usage: {
        ...(usage?.reasoningTokens != null && { reasoningTokens: count(usage.reasoningTokens) }),
        promptTokens: count(usage?.promptTokens),
        completionTokens: count(usage?.completionTokens),
        totalTokens: count(usage?.totalTokens),
      },
    });
    if (this.receipt.providerAttempts.length > RuntimeReceipt.MAX_PROVIDER_ATTEMPTS) {
      this.receipt.providerAttempts.shift();
      this.receipt.omittedProviderAttempts++;
    }
    this.touch();
  }

  approval(status, count) {
    const approvedStatus = RuntimeReceipt.pick(status, [
      'not_requested',
      'pending',
      'approved',
      'declined',
      'timed_out',
      'display_failed',
      'unavailable',
    ]);
    this.receipt.approval = { status: approvedStatus, count: RuntimeReceipt.count(count) };
    // Observe the existing confirmation summary updates only. No proposed tool identity,
    // arguments, authorization rules, or confirmation contents belong in this projection.
    const observations = this.receipt.confirmationObservations;
    const last = observations.at(-1);
    if (!last || last.status !== approvedStatus || last.count !== this.receipt.approval.count) {
      observations.push({ ...this.receipt.approval, observedAt: new Date().toISOString() });
      if (observations.length > RuntimeReceipt.MAX_CONFIRMATION_OBSERVATIONS) {
        observations.shift();
        this.receipt.omittedConfirmationObservations++;
      }
    }
    this.receipt.status = approvedStatus === 'pending' ? 'awaiting_approval' : 'running';
    this.touch();
  }

  ledger(records, chat) {
    // Iterate the observed ledger, not the payloads. Counts reflect all known
    // records, including those not retained in the bounded UI projection.
    const totals = RuntimeReceipt.emptyTotals();
    for (const record of records) {
      const status = RuntimeReceipt.recordStatus(record);
      totals[status]++;
    }
    const first = Math.max(0, records.length - RuntimeReceipt.MAX_RECORDS);
    const projected = records.slice(first).map((record, index) => {
      const advertised = chat.lastSystemPromptMetadata?.selectedTools?.find(item => item.name === record.tool);
      const registered = chat.dynamicTools?.toolsByName?.has(record.tool) || Boolean(advertised);
      // Only catalog names may be shown; do not put arbitrary model-proposed
      // identifiers, parameters, errors or result contents into a receipt.
      const name =
        registered && typeof record.tool === 'string' && /^[A-Za-z0-9_.:-]{1,96}$/.test(record.tool)
          ? record.tool
          : 'Unverified tool';
      return {
        id: 'receipt_' + (first + index + 1),
        name,
        domain: RuntimeReceipt.toolDomain(chat, name, advertised),
        status: RuntimeReceipt.recordStatus(record),
        errorCategory: RuntimeReceipt.recordErrorCategory(record, name),
        phase: RuntimeReceipt.recordPhase(record),
        round: RuntimeReceipt.count(record.completedRound ?? record.queuedRound ?? record.round),
        updatedAt:
          typeof record.updatedAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(record.updatedAt)
            ? record.updatedAt
            : null,
        source: 'execution_ledger',
      };
    });
    this.receipt.totals = totals;
    this.receipt.records = projected;
    this.receipt.omittedCount = first;
    this.touch();
  }

  finish(status, stopCode) {
    this.receipt.status = RuntimeReceipt.pick(status, RuntimeReceipt.states);
    this.receipt.stopCode = [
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
      'tool_policy',
      'duplicate_limit',
      'execution_failure',
      'provider_unconfigured',
      'request_failed',
      'user_cancelled',
      'no_terminal_evidence',
    ].includes(stopCode)
      ? stopCode
      : 'termination_unclassified';
    if (this.receipt.approval.status === 'pending') {
      this.receipt.approval.status = 'unknown';
    }
    // A stopped turn is not actively processing queued entries. Their real
    // final outcomes are unobserved: even abort cannot prove no side effects.
    this.receipt.totals.unknown += this.receipt.totals.pending + this.receipt.totals.running;
    this.receipt.totals.pending = 0;
    this.receipt.totals.running = 0;
    this.receipt.records = this.receipt.records.map(record =>
      ['pending', 'running'].includes(record.status) ? { ...record, status: 'unknown' } : record
    );
    this.receipt.endedAt = new Date().toISOString();
    this.touch();
  }

  touch() {
    this.receipt.updatedAt = new Date().toISOString();
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = RuntimeReceipt;
} else if (typeof window !== 'undefined') {
  window.RuntimeReceipt = RuntimeReceipt;
}

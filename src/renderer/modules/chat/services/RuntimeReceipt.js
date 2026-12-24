/**
 * Local observation of the existing ChatBox lifecycle and execution ledger.
 * Never an execution authority: these DTOs are not sent to models, tools,
 * providers or persisted history. Only allowlisted metadata is projected.
 */
class RuntimeReceipt {
  static MAX_RECORDS = 100;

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
      case 'action approval declined':
        return ['cancelled', 'approval_declined'];
      case 'action target unresolved before approval':
        return ['blocked', 'approval_target_unresolved'];
      case 'maximum rounds reached':
        return ['blocked', 'round_limit'];
      case 'repeated empty model responses':
        return ['failed', 'empty_response'];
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
        if (typeof reason === 'string' && reason.startsWith('Maximum ')) return ['blocked', 'budget_limit'];
        if (typeof reason === 'string' && reason.startsWith('abnormal provider stop ('))
          {return ['failed', 'provider_stop'];}
        return ['unknown', 'termination_unclassified'];
    }
  }

  static toolDomain(chat, name, advertised) {
    if (['get_skill', 'list_skills'].includes(name)) return 'skill';
    if (['assign_task_to_agent', 'get_agent_status', 'list_agents'].includes(name)) return 'multi_agent';
    if (
      [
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
    )
      {return 'plugin';}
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
    if (status === 'completed' && (record.resultSummary?.callOnly === true || record.resultSummary?.executed === false))
      {return 'unknown';}
    return status;
  }

  static emptyTotals() {
    return { pending: 0, running: 0, blocked: 0, completed: 0, failed: 0, cancelled: 0, unknown: 0 };
  }

  constructor(turnId, source, permissionMode) {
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
      permissionMode: RuntimeReceipt.pick(permissionMode, ['read_only', 'ask', 'risk', 'full']),
      approval: { status: 'not_requested', count: 0 },
      scope: { mode: 'unknown', targetCount: null },
      coordination: 'unknown',
      stopCode: null,
      totals: RuntimeReceipt.emptyTotals(),
      records: [],
      omittedCount: 0,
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
    this.touch();
  }

  approval(status, count) {
    const approvedStatus = RuntimeReceipt.pick(status, [
      'not_requested',
      'pending',
      'approved',
      'declined',
      'unavailable',
    ]);
    this.receipt.approval = { status: approvedStatus, count: RuntimeReceipt.count(count) };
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
      'approval_target_unresolved',
      'round_limit',
      'empty_response',
      'budget_limit',
      'provider_stop',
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

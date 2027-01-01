/**
 * Observation-only benchmark receipt. Never alters a case, grade, tool, or
 * execution policy. Only fixed enums, validated counts and timings survive.
 * No input, result, reasoning, user identifier, path or credential is copied.
 */
class BenchmarkEvidence {
  static finite(value) {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }

  static count(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }

  static choice(value, allowed) {
    return allowed.includes(value) ? value : 'unknown';
  }

  static tokenUsage(requests) {
    const attempts = Array.isArray(requests) ? requests : [];
    const completeUsage = item =>
      ['promptTokens', 'completionTokens', 'totalTokens'].every(key => this.count(item?.tokenUsage?.[key]) !== null);
    const reported = attempts.filter(completeUsage);
    const totals = reported.length
      ? Object.fromEntries(
          ['promptTokens', 'completionTokens', 'totalTokens'].map(key => [
            key,
            this.count(reported.reduce((sum, item) => sum + item.tokenUsage[key], 0)),
          ])
        )
      : null;
    const inputEstimate =
      attempts.length && attempts.every(item => this.count(item?.estimatedInputTokens) !== null)
        ? this.count(attempts.reduce((sum, item) => sum + item.estimatedInputTokens, 0))
        : null;
    return {
      attempts: attempts.length || null,
      completedRequests: attempts.length ? attempts.filter(item => item?.outcome === 'completed').length : null,
      reportedRequests: attempts.length ? reported.length : null,
      status: !attempts.length
        ? 'unknown'
        : reported.length === attempts.length && totals && Object.values(totals).every(value => value !== null)
          ? 'reported'
          : reported.length
            ? 'partial'
            : inputEstimate !== null
              ? 'input_estimate'
              : 'unknown',
      reportedTotals: totals,
      inputEstimate,
      // No pricing schedule or billing response exists in the request metadata.
      cost: 'unknown',
    };
  }

  static runtimeOutcome(reason) {
    if (['final conversational response', 'verified tool completion', 'workspace summary'].includes(reason))
      {return 'completed';}
    if (reason === 'action approval declined') return 'cancelled';
    if (
      [
        'interactive_approval_required',
        'action approval timed out',
        'action approval display failed',
        'action target unresolved before approval',
        'workspace target blocked before dispatch',
        'maximum rounds reached',
        'tool execution policy',
        'duplicate request limit',
      ].includes(reason) ||
      (typeof reason === 'string' && reason.startsWith('Maximum '))
    ) {
      return 'blocked';
    }
    if (
      [
        'repeated empty model responses',
        'repeated tool execution failure',
        'non-retryable tool execution failure',
        'repeated tool execution exception',
        'non-retryable tool execution exception',
      ].includes(reason) ||
      (typeof reason === 'string' && reason.startsWith('abnormal provider stop ('))
    )
      {return 'failed';}
    return 'unknown';
  }

  static captureExecution(execution, promptMetadata) {
    const calls = Array.isArray(execution?.functionCalls) ? execution.functionCalls : null;
    const results = Array.isArray(execution?.toolResults) ? execution.toolResults : null;
    const counts = results ? { completed: 0, failed: 0, callOnly: 0, unknown: 0 } : null;
    for (const item of results || []) {
      const record = item?.execution || item;
      if (
        record?.callOnly === true ||
        record?.result?.callOnly === true ||
        record?.executed === false ||
        record?.result?.executed === false
      )
        {counts.callOnly++;}
      else if (record?.success === false || record?.result?.success === false) counts.failed++;
      else if (record?.success === true && record?.result?.error == null && record?.error == null) counts.completed++;
      else counts.unknown++;
    }
    const mode = this.choice(promptMetadata?.mode, ['dynamic', 'fallback', 'non-dynamic']);
    return {
      version: 1,
      source: execution && (calls || results) ? 'request_ledger' : 'unknown',
      outcome: this.runtimeOutcome(execution?.terminationReason),
      submitted: calls?.length ?? null,
      returned: results?.length ?? null,
      results: counts,
      selectionMode: mode,
      selectedTools: mode === 'dynamic' ? this.count(promptMetadata?.selectedToolCount) : null,
    };
  }

  static projectResult(result) {
    const interaction = result?.llmInteractionData;
    const response = interaction?.response;
    const observation = response?.executionEvidence?.version === 1 ? response.executionEvidence : null;
    const request = interaction?.request;
    const recovered =
      request?.recovered === true || response?.recovered === true || interaction?.analysis?.recoveredData === true;
    const evidence = recovered ? null : observation;
    const outcome =
      result?.status === 'cancelled'
        ? 'cancelled'
        : result?.status === 'skipped'
          ? 'skipped'
          : interaction?.analysis?.timeoutOccurred === true || interaction?.analysis?.errorType === 'timeout'
            ? 'timed_out'
            : result?.status === 'error' ||
                ['communication_error', 'provider_request_failed'].includes(interaction?.analysis?.errorType)
              ? 'failed'
              : this.choice(evidence?.outcome, ['completed', 'failed', 'blocked', 'cancelled']);
    return {
      version: 1,
      source: evidence?.source === 'request_ledger' ? 'request_ledger' : recovered ? 'recovered_unverified' : 'unknown',
      outcome,
      evaluatorStatus: this.choice(result?.status, ['passed', 'failed', 'error', 'cancelled', 'skipped', 'running']),
      elapsedMs: this.finite(result?.duration),
      responseMs:
        recovered || outcome === 'timed_out' || !observation
          ? null
          : this.finite(response?.responseTime),
      submitted: this.count(evidence?.submitted),
      returned: this.count(evidence?.returned),
      results: evidence?.results
        ? Object.fromEntries(
            ['completed', 'failed', 'callOnly', 'unknown'].map(key => [key, this.count(evidence.results[key])])
          )
        : null,
      selectionMode: this.choice(evidence?.selectionMode, ['dynamic', 'fallback', 'non-dynamic']),
      selectedTools: this.count(evidence?.selectedTools),
      configuredPermission: this.choice(request?.configuredPermission, ['read_only', 'ask', 'risk', 'design_auto', 'full', 'full_access']),
      approvalDecision: 'unknown', // A configured mode is not an approval receipt.
      usage: this.tokenUsage(recovered ? null : request?.providerRequests),
    };
  }
}

if (typeof window !== 'undefined') window.BenchmarkEvidence = BenchmarkEvidence;
if (typeof module !== 'undefined' && module.exports) module.exports = BenchmarkEvidence;

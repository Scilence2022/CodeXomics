/**
 * Fixed, context-specific presentation vocabulary. This module is deliberately
 * not an execution state machine: it does not dispatch, infer evidence,
 * grant permission, validate a result or modify an existing record.
 */
class StatusPresentation {
  static #labels = Object.freeze({
    turn: Object.freeze({
      pending: 'Pending',
      running: 'Running',
      awaiting_approval: 'Awaiting approval',
      blocked: 'Blocked',
      completed: 'Turn ended (reported)',
      failed: 'Failed',
      cancelled: 'Cancelled',
      unknown: 'Unknown',
      incomplete: 'Incomplete (action unverified)',
      incomplete_response: 'Incomplete (response unverified)',
    }),
    tool: Object.freeze({
      pending: 'Pending',
      running: 'Running',
      awaiting_approval: 'Awaiting approval',
      blocked: 'Blocked',
      completed: 'Tool reported success',
      failed: 'Failed',
      cancelled: 'Cancelled',
      unknown: 'Unknown',
    }),
    approval: Object.freeze({
      not_requested: 'Not requested',
      pending: 'Pending',
      approved: 'Approved',
      declined: 'Not approved',
      unavailable: 'Unavailable',
      unknown: 'Unknown',
    }),
    requestOutcome: Object.freeze({
      in_progress: 'In progress',
      awaiting_approval: 'Awaiting approval',
      blocked: 'Blocked',
      failed: 'Failed',
      cancelled: 'Cancelled',
      response_reported: 'Final response reported',
      completion_evidence_reported: 'Completion evidence reported',
      summary_reported: 'Summary reported after execution',
      action_unverified: 'Requested action completion not verified',
      response_incomplete: 'Response incomplete; completion not verified',
      unknown: 'Unknown',
    }),
    source: Object.freeze({
      verified: 'Verified file source',
      unverified: 'Unverified source (preview only)',
      unavailable: 'Context unavailable',
      loading: 'Loading source',
    }),
    evidenceComparison: Object.freeze({
      matches_reference: 'Matches supplied reference',
      differs_from_reference: 'Differs from supplied reference',
      unverified_reference: 'Current source unverified',
    }),
    reportReference: Object.freeze({
      recorded_run_reference: 'Recorded source-run reference (not rechecked)',
      unverified_reference: 'Unverified report reference',
    }),
    conversationReference: Object.freeze({
      linked: 'Linked chat',
      missing_or_outside_project: 'Missing or outside-project chat reference (not resolved).',
      not_recorded: 'No linked chat recorded.',
    }),
  });

  static label(domain, code, translate = value => value) {
    const labels = typeof domain === 'string' && Object.hasOwn(this.#labels, domain) ? this.#labels[domain] : null;
    const label = labels && typeof code === 'string' && Object.hasOwn(labels, code) ? labels[code] : 'Unknown';
    return typeof translate === 'function' ? translate(label) || label : label;
  }

  // Normalize only preexisting display fields; never overwrite receipt state.
  static turnStatus(status, stopCode) {
    if (status === 'unknown') {
      if (['requested_action_unverified', 'action_announced_without_call'].includes(stopCode)) return 'incomplete';
      if (['incomplete_summary', 'final_answer_missing', 'provider_continuation_unfinished'].includes(stopCode)) {
        return 'incomplete_response';
      }
    }
    return ['pending', 'running', 'awaiting_approval', 'blocked', 'completed', 'failed', 'cancelled'].includes(status)
      ? status
      : 'unknown';
  }

  static requestOutcome(status, stopCode) {
    const display = this.turnStatus(status, stopCode);
    switch (display) {
      case 'pending':
      case 'running':
        return 'in_progress';
      case 'awaiting_approval':
      case 'blocked':
      case 'failed':
      case 'cancelled':
        return display;
      case 'incomplete':
        return 'action_unverified';
      case 'incomplete_response':
        return 'response_incomplete';
      case 'completed':
        if (stopCode === 'final_response') return 'response_reported';
        if (stopCode === 'verified_completion') return 'completion_evidence_reported';
        if (stopCode === 'summary_complete') return 'summary_reported';
        return 'unknown';
      default:
        return 'unknown';
    }
  }
}

if (typeof window !== 'undefined') window.StatusPresentation = StatusPresentation;
if (typeof module !== 'undefined' && module.exports) module.exports = StatusPresentation;

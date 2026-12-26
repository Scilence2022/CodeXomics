/**
 * Read-only presentation of the current ChatManager runtime receipt.
 * No queue, execution, permission, transcript, or persistence state is kept here.
 * A completed receipt is execution evidence, not verification of a scientific
 * conclusion or of a model-written plan.
 */
class WorkflowProgressView {
  static statuses() {
    return typeof module !== 'undefined' && module.exports
      ? require('../../../../shared/status-presentation')
      : window.StatusPresentation;
  }

  static text(label) {
    return window.i18nManager?.copy?.(label) || label;
  }

  static choice(keys, key) {
    return this.text(Object.hasOwn(keys, key) ? keys[key] : 'Unknown');
  }

  static number(value) {
    return Number.isSafeInteger(value) && value >= 0 ? String(value) : this.text('Unknown');
  }

  static timestamp(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return this.text('Unknown');
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return this.text('Unknown');
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  static make(tag, className, value) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (value != null) element.textContent = String(value);
    return element;
  }

  static currentChat() {
    return window.chatManager || window.genomeBrowser?.chatManager || null;
  }

  static renderCurrent() {
    const chat = this.currentChat();
    this.render(chat?.getRuntimeReceipt?.());
  }

  static ensurePanel(container) {
    const existing = container.querySelector('#workflowProgressPanel');
    if (existing) return existing;

    const panel = this.make('details', 'workflow-progress-panel');
    panel.id = 'workflowProgressPanel';
    panel.open = true;
    const summary = this.make('summary', 'workflow-progress-summary');
    summary.append(this.make('span', 'workflow-progress-title', this.text('Workflow progress')));
    const state = this.make('span', 'workflow-progress-state');
    state.setAttribute('role', 'status');
    state.setAttribute('aria-live', 'polite');
    summary.append(state);
    panel.append(summary, this.make('div', 'workflow-progress-details'));
    // A dock above the existing composer, separate from transcript scrolling.
    container.insertBefore(panel, container.querySelector('.chat-input-container'));
    return panel;
  }

  static render(receipt) {
    const container = document.getElementById('llmChatPanel');
    if (!container) return;
    const existing = container.querySelector('#workflowProgressPanel');
    // On session reset or unsupported state, show no old receipt.
    if (!receipt || receipt.version !== 1) {
      existing?.remove();
      return;
    }
    this.populatePanel(this.ensurePanel(container), receipt);
  }

  // The dock shows only recent observations. Reuse its labels and allowlists
  // for the clipboard, without changing the live panel or its open state.
  static createCopyPanel(receipt) {
    if (receipt?.version !== 1) return null;
    const panel = this.ensurePanel(document.createElement('div'));
    this.populatePanel(panel, receipt, { includeAll: true });
    return panel;
  }

  static populatePanel(panel, receipt, { includeAll = false } = {}) {
    const statuses = this.statuses();
    const labelFor = (domain, code) => statuses.label(domain, code, label => this.text(label));
    const sourceLabels = {
      chatbox: 'ChatBox',
      programmatic: 'Programmatic request',
      mcp_agent: 'MCP agent',
      unknown: 'Unknown',
    };
    const modeLabels = {
      read_only: 'Read only',
      ask: 'Ask before changes',
      risk: 'Ask by risk',
      full_access: 'Full Access',
      full: 'No confirmation prompts',
      unknown: 'Unknown',
    };
    const scopeLabels = {
      active: 'Active Tab',
      selected: 'Select',
      all: 'All Open',
      local: 'Local context',
      unknown: 'Unknown',
    };
    const coordinationLabels = { enabled: 'Enabled', disabled: 'Disabled', unknown: 'Unknown' };
    const domains = {
      chatbox: 'ChatBox',
      multi_agent: 'Multi-Agent',
      skill: 'Skill',
      plugin: 'Plugin',
    };
    const status = statuses.turnStatus(receipt.status, receipt.stopCode);
    panel.dataset.status = status === 'incomplete' || status === 'incomplete_response' ? 'unknown' : status;
    panel.dataset.displayStatus = status;
    panel.querySelector('.workflow-progress-title').textContent = this.text('Workflow progress');
    const statusEl = panel.querySelector('.workflow-progress-state');
    const statusText = labelFor('turn', status);
    // Avoid repeatedly announcing an unchanged status when only counters move.
    if (statusEl.textContent !== statusText) statusEl.textContent = statusText;
    const body = panel.querySelector('.workflow-progress-details');
    const fragments = [];
    const metadata = this.make('dl', 'workflow-progress-meta');
    const row = (label, value) =>
      metadata.append(this.make('dt', null, this.text(label)), this.make('dd', null, value));

    row('Request outcome', labelFor('requestOutcome', statuses.requestOutcome(receipt.status, receipt.stopCode)));
    row('Request source', this.choice(sourceLabels, receipt.source));
    row('Observed round / limit', `${this.number(receipt.round)} / ${this.number(receipt.maxRounds)}`);
    row('Recorded confirmation preference', this.choice(modeLabels, receipt.permissionMode));
    row('Preference observed at turn start', labelFor('preferenceObservation', receipt.preferenceObservation?.state));
    if (receipt.preferenceObservation?.observedAt) {
      row('Preference observation time', this.timestamp(receipt.preferenceObservation.observedAt));
    }
    row(
      'Preference notification observation',
      labelFor('preferenceNotification', receipt.preferenceObservation?.notification)
    );
    row(
      'Recorded scope / targets',
      `${this.choice(scopeLabels, receipt.scope?.mode)} / ${this.number(receipt.scope?.targetCount)}`
    );
    row('Coordination setting', this.choice(coordinationLabels, receipt.coordination));
    row('Confirmation', `${labelFor('approval', receipt.approval?.status)} · ${this.number(receipt.approval?.count)}`);
    row('Last observed', this.timestamp(receipt.updatedAt));
    const suppression = statuses.observedSuppression(receipt.rounds);
    if (suppression.observedRounds > 0 || receipt.stopCode === 'action_not_authorized') {
      row('Suppressed call candidates (retained rounds)', this.number(suppression.count));
      row('Round counts observed / retained', `${suppression.observedRounds} / ${suppression.retainedRounds}`);
    }
    // Additional outcome diagnostics are fixed labels, never exception strings.
    const reason = this.stopReason(receipt.stopCode);
    if (reason) row('Stop reason', reason);
    fragments.push(metadata);
    const confirmations = Array.isArray(receipt.confirmationObservations)
      ? receipt.confirmationObservations.slice(includeAll ? 0 : -5)
      : [];
    if (confirmations.length) {
      const history = this.make('ul', 'workflow-progress-records');
      history.setAttribute('aria-label', this.text('Recent confirmation observations'));
      for (const entry of confirmations) {
        history.append(
          this.make(
            'li',
            null,
            [labelFor('approval', entry?.status), this.number(entry?.count), this.timestamp(entry?.observedAt)].join(
              ' · '
            )
          )
        );
      }
      fragments.push(history);
      const omitted =
        Number.isSafeInteger(receipt.omittedConfirmationObservations) && receipt.omittedConfirmationObservations > 0
          ? receipt.omittedConfirmationObservations
          : 0;
      const earlier = receipt.confirmationObservations.length - confirmations.length + omitted;
      if (earlier > 0)
        {fragments.push(
          this.make(
            'p',
            'workflow-progress-note',
            `${this.text('Earlier confirmation observations not shown')}: ${earlier}`
          )
        );}
    } else {
      fragments.push(this.make('p', 'workflow-progress-note', this.text('No confirmation observations recorded.')));
    }
    fragments.push(
      this.make(
        'p',
        'workflow-progress-note',
        this.text('Confirmation observations are local summaries, not authorization records.')
      )
    );

    const counters = this.make('div', 'workflow-progress-counts');
    counters.setAttribute('aria-label', this.text('Observed execution records'));
    for (const key of ['pending', 'running', 'blocked', 'completed', 'failed', 'cancelled', 'unknown']) {
      const count = receipt.totals?.[key];
      if (!Number.isSafeInteger(count) || count <= 0) continue;
      counters.append(this.make('span', 'workflow-progress-count', `${labelFor('tool', key)}: ${this.number(count)}`));
    }
    if (counters.childElementCount) fragments.push(counters);
    else fragments.push(this.make('p', 'workflow-progress-note', this.text('No execution records observed yet.')));

    // Only aggregate facts and safe category labels are shown. Runtime
    // receipt producers permit names only from the verified catalog.
    const records = Array.isArray(receipt.records) ? receipt.records.slice(includeAll ? 0 : -8) : [];
    if (records.length) {
      const list = this.make('ul', 'workflow-progress-records');
      list.setAttribute('aria-label', this.text('Latest observed records'));
      for (const record of records) {
        const knownName =
          typeof record?.name === 'string' && /^[a-zA-Z0-9_.:-]{1,96}$/.test(record.name)
            ? record.name
            : this.text('Unverified tool');
        const label = [
          this.choice(domains, record?.domain),
          knownName,
          labelFor('tool', record?.status),
          `${this.text('Round')} ${this.number(record?.round)}`,
          this.timestamp(record?.updatedAt),
        ];
        if (record?.status === 'failed' || (record?.status === 'blocked' && record?.errorCategory)) {
          label.push(this.text('Error category') + ': ' + labelFor('toolError', record?.errorCategory));
        }
        if (record?.phase === 'before_dispatch') {
          label.push(this.text('Execution phase') + ': ' + labelFor('executionPhase', record.phase));
        }
        list.append(this.make('li', null, label.join(' · ')));
      }
      fragments.push(list);
      const omitted = Number.isSafeInteger(receipt.omittedCount) && receipt.omittedCount > 0 ? receipt.omittedCount : 0;
      const earlier = Math.max(0, receipt.records.length - records.length) + omitted;
      if (earlier > 0) {
        fragments.push(
          this.make('p', 'workflow-progress-note', `${this.text('Earlier records not shown')}: ${earlier}`)
        );
      }
    }

    if (receipt.stopCode === 'action_not_authorized' || suppression.count > 0) {
      for (const note of [
        'Configured permission is not an approval receipt.',
        'Suppressed candidates and blocked execution records are separate observations; counts may differ.',
        'The application reported withholding proposed calls. This does not establish that earlier calls did not run.',
      ]) {
        fragments.push(this.make('p', 'workflow-progress-note', this.text(note)));
      }
    } else if (receipt.stopCode === 'workspace_target_blocked') {
      fragments.push(
        this.make(
          'p',
          'workflow-progress-note',
          this.text('The application reported withholding proposed calls. This does not establish that earlier calls did not run.')
        )
      );
    }
    if (status === 'awaiting_approval') {
      fragments.push(
        this.make(
          'p',
          'workflow-progress-note',
          this.text('Review the existing confirmation dialog. This panel cannot approve an action.')
        )
      );
    }
    if (status === 'pending' || status === 'running' || status === 'awaiting_approval') {
      fragments.push(
        this.make(
          'p',
          'workflow-progress-note',
          this.text('Use the existing ChatBox Stop control to cancel. Pause and resume are unavailable.')
        )
      );
    }
    fragments.push(
      this.make(
        'p',
        'workflow-progress-note',
        this.text(
          'Observed runtime metadata only; not a plan or scientific validation. Review results in the conversation.'
        )
      )
    );
    fragments.push(
      this.make(
        'p',
        'workflow-progress-note',
        this.text('Tool-reported success is not requested action completion. Termination does not establish rollback.')
      )
    );
    fragments.push(
      this.make(
        'p',
        'workflow-progress-note',
        this.text('Use the existing Tasks panel to view tasks; no plan is inferred from this receipt.')
      )
    );
    body.replaceChildren(...fragments);
  }

  static stopReason(code) {
    // Runtime receipt producers provide a bounded enum, not free text.
    // Unknown codes never leak raw diagnostic strings.
    if (code == null) return null;
    return this.choice(
      {
        final_response: 'Final response reported',
        verified_completion: 'Completion evidence reported',
        summary_complete: 'Summary reported after execution',
        incomplete_summary: 'Incomplete summary',
        approval_required: 'Approval required',
        approval_declined: 'Approval not granted',
        approval_target_unresolved: 'Approval target unresolved',
        round_limit: 'Round limit reached',
        empty_response: 'Empty provider response',
        budget_limit: 'Execution budget reached',
        provider_stop: 'Provider stopped',
        provider_truncated: 'Provider response incomplete',
        provider_refusal: 'Provider declined or safety stop',
        provider_protocol: 'Provider tool protocol incomplete',
        requested_action_unverified: 'Requested action completion not verified',
        action_announced_without_call: 'Action announced without a valid tool call',
        final_answer_missing: 'Final answer missing after tool execution',
        provider_continuation_unfinished: 'Provider requested continuation; turn ended',
        action_not_authorized: 'Proposed action not authorized',
        action_target_mismatch: 'Proposed action target did not match',
        workspace_target_blocked: 'Window target missing or out of scope',
        termination_unclassified: 'Unclassified termination',
        tool_policy: 'Tool policy stopped execution',
        duplicate_limit: 'Duplicate request limit reached',
        execution_failure: 'Execution failed',
        provider_unconfigured: 'Provider not configured',
        request_failed: 'Request failed',
        user_cancelled: 'Cancelled by user',
        no_terminal_evidence: 'No terminal evidence observed',
      },
      code
    );
  }
}

if (typeof window !== 'undefined') {
  window.WorkflowProgressView = WorkflowProgressView;
  window.addEventListener('codexomics:runtime-receipt', () => WorkflowProgressView.renderCurrent());
  window.addEventListener('app-language-changed', () => WorkflowProgressView.renderCurrent());
}
if (typeof module !== 'undefined' && module.exports) module.exports = WorkflowProgressView;

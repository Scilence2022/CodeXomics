/**
 * Local, user-invoked clipboard report of the current ChatBox.
 * Deliberately reads only rendered conversation bubbles, activity summaries,
 * and the existing metadata-only runtime receipt. Never reads stored prompts,
 * tool arguments/results, hidden reasoning, attachments or other sessions.
 */
class ChatDebugReport {
  static MAX_ENTRIES = 250;
  static MAX_ENTRY_CHARS = 24000;
  static MAX_REPORT_CHARS = 240000;
  static boundButtons = new WeakSet();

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
      .replace(/(?:\/Users\/|\/home\/|\/private\/var\/|\/tmp\/|[A-Za-z]:\\)[^\s"'<>]+/g, '[redacted local path]');
  }

  static visibleText(root) {
    const pieces = [];
    const view = root.ownerDocument.defaultView;
    const excluded =
      '.message-attachments, .reasoning-stream, .reasoning-stream-body, .agent-reasoning, ' +
      '.agent-parameters, .result-content, .thinking-process, script, style, template, noscript, button, [hidden], [aria-hidden="true"]';
    const blocks = /^(P|DIV|LI|PRE|H[1-6]|BLOCKQUOTE|TR|TABLE|UL|OL|BR)$/;
    const walk = node => {
      if (node.nodeType === 3) {
        pieces.push(node.textContent);
        return;
      }
      if (node.nodeType !== 1 || node.matches(excluded)) return;
      const style = view?.getComputedStyle?.(node);
      if (style?.display === 'none' || style?.visibility === 'hidden') return;
      const block = blocks.test(node.tagName);
      if (block) pieces.push('\n');
      if (node.tagName === 'DETAILS' && !node.open) {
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

  static trimEntry(value) {
    const safe = ChatDebugReport.redact(value);
    return safe.length > ChatDebugReport.MAX_ENTRY_CHARS
      ? safe.slice(0, ChatDebugReport.MAX_ENTRY_CHARS) + '\n[Entry truncated for clipboard size.]'
      : safe;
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
    const stopCodes = [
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
      'tool_policy',
      'duplicate_limit',
      'execution_failure',
      'provider_stop',
      'termination_unclassified',
      'user_cancelled',
      'no_terminal_evidence',
      'provider_unconfigured',
      'request_failed',
    ];
    const lines = [
      'Latest observed runtime receipt (metadata only; not a scientific result)',
      'Status: ' + pick(receipt.status, statuses),
      'Started: ' + timestamp(receipt.startedAt) + '; updated: ' + timestamp(receipt.updatedAt),
      'Round / limit: ' + count(receipt.round) + ' / ' + count(receipt.maxRounds),
      'Configured permission: ' + pick(receipt.permissionMode, ['read_only', 'ask', 'risk', 'full']),
      'Approval: ' +
        pick(receipt.approval?.status, ['not_requested', 'pending', 'approved', 'declined', 'unavailable']) +
        '; count: ' +
        count(receipt.approval?.count),
      'Scope: ' +
        pick(receipt.scope?.mode, ['active', 'all', 'selected', 'local']) +
        '; targets: ' +
        count(receipt.scope?.targetCount),
      'Coordination: ' + pick(receipt.coordination, ['enabled', 'disabled']),
      'Stop code: ' + pick(receipt.stopCode, stopCodes),
      'Observed tools: ' +
        statuses
          .filter(state => state !== 'awaiting_approval')
          .map(state => state + ': ' + count(receipt.totals?.[state]))
          .join('; '),
    ];
    for (const record of Array.isArray(receipt.records) ? receipt.records.slice(-100) : []) {
      const name = /^[A-Za-z0-9_.:-]{1,96}$/.test(record?.name || '') ? record.name : 'Unverified tool';
      lines.push('  ' + name + ' · ' + pick(record.status, statuses) + ' · round ' + count(record.round));
    }
    if (receipt.omittedCount > 0) lines.push('[Earlier records not retained: ' + count(receipt.omittedCount) + ']');
    return lines.join('\n');
  }

  static build(chat, container) {
    if (!container) return null;
    const nodes = [...container.children];
    const header =
      'CodeXomics ChatBox debug report\n' +
      'Current displayed conversation and Agent Activity summaries. Common credential and path patterns masked. ' +
      'Raw activity payloads, attachments, hidden reasoning and other sessions are excluded. ' +
      'Review before sharing; conversation prose may still be confidential.\n';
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
        const bubble = node.querySelector(':scope > .message-content > .message-text[data-selectable-text]');
        if (!bubble) continue;
        const value = ChatDebugReport.visibleText(bubble);
        if (!value) continue;
        const time = node.querySelector(':scope > .message-time')?.textContent.trim() || '';
        const stamp = /^\d{1,2}:\d{2}(?::\d{2})?(?:\s?[AP]M)?$/i.test(time) ? ' [' + time + ']' : '';
        entry = (node.matches('.user-message') ? 'User' : 'Assistant') + stamp + ':\n' + value;
      }
      if (!entry) continue;
      // Allocate the latest receipt only after confirming there's actually
      // current displayed content. Work backwards and stop at the size cap;
      // never process the entire long chat just to discard older messages.
      if (!hasEntry) {
        hasEntry = true;
        const receipt = ChatDebugReport.receiptText(chat.getRuntimeReceipt?.());
        if (receipt) {
          const text = ChatDebugReport.trimEntry(receipt);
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
        const report = ChatDebugReport.build(chat, container);
        if (!report) {
          notify('copyDebugEmpty', 'No current conversation to copy.', 'warning');
          return;
        }
        await button.ownerDocument.defaultView.navigator.clipboard.writeText(report);
        notify('copyDebugSuccess', 'Debug report copied. Review before sharing.', 'success');
      } catch {
        notify('copyDebugFailed', 'Could not copy the debug report.', 'error');
      }
    });
  }
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ChatDebugReport;
} else {
  window.ChatDebugReport = ChatDebugReport;
}

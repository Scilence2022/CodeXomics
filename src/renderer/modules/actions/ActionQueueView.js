class ActionQueueView {
  static preview(manager) {
    const t = window.ActionReview.text;
    const dialog = document.createElement('dialog');
    dialog.className = 'edit-queue-preview';
    const add = (tag, text) => {
      const node = document.createElement(tag);
      node.textContent = text;
      dialog.append(node);
      return node;
    };
    const title = add('h3', t('Read-only queue preview'));
    dialog.setAttribute('aria-label', title.textContent);
    const count = manager.actions.filter(a => a.status === manager.STATUS.PENDING).length;
    const step = add('select', '');
    step.setAttribute('aria-label', t('Preview through step'));
    for (let i = 0; i <= count; i++) {
      const opt = document.createElement('option');
      opt.textContent = i ? t('Step') + ' ' + i + ' / ' + count : t('Original');
      opt.value = String(i);
      step.append(opt);
    }
    step.value = String(count);
    const output = add('pre', '');
    output.setAttribute('aria-live', 'polite');
    const records = add('select', '');
    records.setAttribute('aria-label', t('Record'));
    for (const name of Object.keys(manager.genomeBrowser.currentSequence || {})) {
      const opt = document.createElement('option');
      opt.textContent = name;
      records.append(opt);
    }
    if (manager.genomeBrowser.currentChromosome) records.value = manager.genomeBrowser.currentChromosome;
    const sequence = add('pre', '');
    add('button', t('Close')).onclick = () => dialog.close();
    let version = 0;
    let preview;
    // Bound retained record copies to the last two steps, only while the dialog is open.
    const cache = new Map();
    const showSequence = () => {
      if (!preview?.current()) {
        sequence.textContent = '';
        output.textContent = t('Document or plan changed. Refresh the preview.');
        return;
      }
      const name = records.value;
      const value = preview.data.getSequence(name);
      const last = preview.steps.filter(s => s.chromosome === name).at(-1);
      const from = Math.max(0, Math.min(value.length - 600, (last?.start || 1) - 100));
      sequence.textContent = value.length + ' bp · ' + preview.data.getFeatures(name).length + ' ' + t('annotations') +
        (value.length ? ' · ' + (from + 1) + '–' + Math.min(value.length, from + 600) : '') +
        '\n' + value.slice(from, from + 600);
    };
    records.onchange = showSequence;
    const update = async () => {
      const id = ++version;
      sequence.textContent = '';
      output.textContent = t('Processing');
      try {
        const limit = Number(step.value);
        const cached = cache.get(limit);
        const result = cached?.current() ? cached : await manager.previewQueue(limit, () => id !== version);
        if (id !== version || !result) return;
        cache.delete(limit);
        if (cache.size >= 2) cache.delete(cache.keys().next().value);
        cache.set(limit, result);
        preview = result;
        output.textContent = result.steps.map((s, i) =>
          (i + 1) + '. ' + s.type + ' · ' + s.target + ' → ' + s.chromosome + ':' + s.start + '–' + s.end +
          ' · Δ ' + s.delta + ' bp · Δ ' + s.annotationDelta + ' ' + t('annotations')).join('\n');
        if (result.steps.length) records.value = result.steps.at(-1).chromosome;
        showSequence();
      } catch (error) {
        if (id === version) {
          preview = null;
          output.textContent = error.message;
        }
      }
    };
    step.onchange = update;
    dialog.onclose = () => {
      version++;
      cache.clear();
      dialog.remove();
    };
    document.body.append(dialog);
    dialog.showModal();
    void update();
  }

  /**
   * Show action list modal
   */
  static showActionList(manager) {
    // Enable Actions track if not already visible
    if (!manager.genomeBrowser.visibleTracks.has('actions')) {
      console.log('🎯 Enabling Actions track for Action List display');
      manager.genomeBrowser.enableActionsTrack();
    }

    manager.updateActionListUI();
    const modal = document.getElementById('actionListModal');
    if (modal) {
      // Reset drag position so modal re-centers on open
      if (window.modalDragManager) {
        window.modalDragManager.resetPosition('#actionListModal');
      }
      modal.classList.add('show');
    }
  }

  /**
   * Close action list modal
   */
  static closeActionList() {
    const modal = document.getElementById('actionListModal');
    if (modal) {
      modal.classList.remove('show');
    }
  }

  /**
   * Update action list UI with history support
   */
  static updateActionListUI(manager) {
    const store = window.ActionQueueStore;
    store.sync(manager);
    const content = document.getElementById('actionListContent');
    const toolbar = document.getElementById('queueTools');
    if (!content || !toolbar) return;
    const t = window.ActionReview.text;
    const get = id => toolbar.querySelector('#' + id);
    const refresh = () => manager.updateActionListUI();
    const tab = get('queueView');
    const search = get('queueSearch');
    const origin = get('queueOrigin');
    const status = get('queueStatus');
    const rows = manager.actions;
    const button = (parent, label, fn) => {
      const b = document.createElement('button');
      b.className = 'btn btn-secondary btn-sm';
      b.textContent = t(label);
      b.onclick = () => {
        try {
          fn();
        } catch (error) {
          manager.genomeBrowser.showNotification(error.message, 'error');
        }
      };
      parent.append(b);
      return b;
    };
    const line = (label, parent = content) => {
      const p = document.createElement('div');
      p.className = 'queue-line';
      p.textContent = label;
      parent.append(p);
      return p;
    };
    const queue = tab.value === 'queue';
    toolbar.onkeydown = event => {
      if (event.key === 'Escape' && event.target === search && search.value && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        search.value = '';
        refresh();
      }
    };
    for (const c of [search, origin, status, get('queueRemove')]) c.hidden = !queue;
    get('queueSummary').textContent = t('Revision') + ' ' + manager.queueRevision;
    tab.onchange = refresh;
    search.oninput = origin.onchange = status.onchange = refresh;
    const execute = document.getElementById('executeAllActionsBtn');
    const session = manager.genomeBrowser.directEditSession;
    const suspended = session?.editMode || session?.hasAnyUnsavedEdits?.() ||
      rows.some(a => a.genomeSource && a.genomeSource !== manager.getCurrentGenomeSource());
    if (suspended && rows.length) get('queueSummary').textContent += ' · ' + t('Suspended');
    for (const control of [execute, document.getElementById('previewQueueBtn')]) {
      if (control) control.disabled = Boolean(manager.isExecuting || suspended || !rows.length);
    }
    content.replaceChildren();
    if (tab.value === 'plans') {
      if (!store.key(manager)) return line(t('A verified source is required'));
      const tools = line(t('Plans and drafts stay on this device and may contain sensitive data.'));
      const name = document.createElement('input');
      name.placeholder = t('Plan name');
      name.setAttribute('aria-label', name.placeholder);
      name.maxLength = 80;
      tools.append(name);
      button(tools, 'Save plan', () => {
        if (!name.value.trim()) return name.focus();
        store.save(manager, name.value.trim());
        refresh();
      }).disabled = !rows.length;
      button(tools, manager.draftKey ? 'Stop recovery copies' : 'Enable recovery copies', () => {
        if (manager.draftKey) manager.draftKey = null;
        else {
          manager.draftKey = store.key(manager);
          manager.draftName = new Date().toISOString();
          manager.draftRevision = null;
        }
        refresh();
      });
      try {
        for (const plan of store.read(manager)) {
          const item = line(
            [
              plan.draft ? t('Recovery copy') : plan.name,
              new Date(plan.document.timestamp).toLocaleString(),
              plan.document.actions.length,
            ].join(' · ')
          );
          button(item, 'Preview and append', () => store.restore(manager, plan.document));
          button(item, 'Delete', () => {
            if (!window.confirm(t('Delete saved plan?'))) return;
            store.write(
              manager,
              store.read(manager).filter(p => p.name !== plan.name || p.draft !== plan.draft)
            );
            if (plan.draft && manager.draftName === plan.name) manager.draftKey = null;
            refresh();
          });
        }
      } catch (error) {
        line(error.message);
      }
      return;
    }
    if (tab.value === 'history') {
      if (manager.actionHistory.length || manager.queueAudit.length) {
        button(content, 'Clear History', () => {
          if (window.confirm(t('Clear history and audit?'))) {
            manager.queueAudit = [];
            manager.clearHistory(true);
          }
        });
      }
      if (manager.queueAudit.length) {
        button(content, 'Export audit', () =>
          manager.downloadTextFile(JSON.stringify(manager.queueAudit, null, 2), 'queue-audit.json')
        );
      }
      for (const run of manager.queueAudit) {
        const item = line(
          [
            new Date(run.started).toLocaleString(),
            t('Revision') + ' ' + run.revision,
            t(run.outcome),
            t('Processed') + ' ' + run.processed + '/' + run.ids.length,
            ((run.finished - run.started) / 1000).toFixed(1) + ' s',
          ].join(' · ')
        );
        line(run.output || run.message, item);
        if (run.approvedAt) line(t('Approved by user') + ' · ' + new Date(run.approvedAt).toLocaleString(), item);
      }
      for (const entry of manager.actionHistory) {
        const item = line(
          new Date(entry.timestamp).toLocaleString() + ' · ' + entry.stats.total + ' ' + t('Operations')
        );
        for (const a of entry.queuedActions) {
          line([t(window.ActionReview.origin(a)), a.type, a.target].join(' · '), item);
        }
        button(item, 'Reopen', () => manager.reopenFromHistory(entry.id));
      }
      if (!content.children.length) line(t('No runs yet'));
      return;
    }
    const issues = new Map();
    if (status.value === 'conflict') {
      const { conflicts } = manager.checkActionConflicts(rows);
      for (const c of conflicts) {
        for (const a of [c.action1, c.action2]) {
          if (!issues.has(a.id)) issues.set(a.id, new Set());
          issues.get(a.id).add(c.description);
        }
      }
    }
    const selected = new Set();
    const remove = get('queueRemove');
    remove.disabled = true;
    remove.onclick = () => {
      if (manager.isExecuting || !selected.size || !window.confirm(t('Remove selected operations?') + ' ' + selected.size)) return;
      manager.actions = manager.actions.filter(a => !selected.has(a));
      manager.updateStats();
      manager.notifyActionsTrackUpdate();
      refresh();
    };
    const query = search.value.trim().toLowerCase();
    rows.forEach((a, i) => {
      const source = window.ActionReview.origin(a);
      if (origin.value && source !== origin.value) return;
      if (status.value === 'conflict' ? !issues.has(a.id) : status.value && status.value !== a.status) return;
      if (![a.type, a.target, a.details, t(source)].join(' ').toLowerCase().includes(query)) return;
      const row = document.createElement('div');
      row.className = 'queue-row';
      row.dataset.actionId = a.id;
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.setAttribute('aria-label', t('Select operation') + ' ' + (i + 1));
      check.onchange = () => {
        if (check.checked) selected.add(a);
        else selected.delete(a);
        remove.disabled = !selected.size;
      };
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = i + 1 + ' · ' + t(a.type.replaceAll('_', ' ')) + ' · ' + a.target;
      details.append(summary);
      line(a.details, details);
      const move = delta => {
        if (manager.isExecuting || !manager.actions.includes(a)) return;
        const next = i + delta;
        const other = rows[next];
        if (!other || rows !== manager.actions || rows[i] !== a) return;
        // Do not move a clipboard producer across a consumer.
        const types = [a.type, other.type];
        if (types.includes('paste_sequence') && types.some(type => ['copy_sequence', 'cut_sequence'].includes(type))) {
          throw new Error(t('Keep clipboard steps in their original order.'));
        }
        [rows[i], rows[next]] = [other, a];
        manager.notifyActionsTrackUpdate();
        refresh();
      };
      if (!query && !origin.value && !status.value) {
        if (i) button(details, 'Move up', () => move(-1));
        if (i < rows.length - 1) button(details, 'Move down', () => move(1));
      }
      if (a.requestId) line(t('Request') + ' · ' + a.requestId, details);
      if (a.created) line(new Date(a.created).toLocaleString(), details);
      if (a.failureReason) line(a.failureReason, details);
      if (issues.has(a.id)) {
        details.open = true;
        for (const issue of issues.get(a.id)) line(issue, details);
      }
      row.append(check, details);
      line(t(source), row).classList.add('queue-badge');
      line(t(issues.has(a.id) ? 'Conflict' : a.status), row).classList.add('queue-badge');
      button(row, 'Remove', () => manager.removeAction(a.id));
      content.append(row);
    });
    if (!content.children.length) line(t(rows.length ? 'No matching operations' : 'No sequence operations queued'));
    get('queueSummary').textContent += ' · ' + content.querySelectorAll('.queue-row').length + ' / ' + rows.length;
  }

  /**
   * Render history entry
   *
   * @param {Object} entry - History entry
   * @returns {string} HTML string
   * @private
   */
  static renderHistoryEntry(manager, entry) {
    const timestamp = new Date(entry.timestamp).toLocaleString();
    const completedCount = entry.stats.completed;
    const failedCount = entry.stats.failed;
    const totalCount = entry.stats.total;

    return `
            <div class="history-entry" data-history-id="${entry.id}">
                <div class="history-header">
                    <div class="history-timestamp">
                        <i class="fas fa-clock"></i> ${timestamp}
                    </div>
                    <div class="history-stats">
                        <span class="badge badge-success">${completedCount} completed</span>
                        ${failedCount > 0 ? `<span class="badge badge-danger">${failedCount} failed</span>` : ''}
                        <span class="badge badge-secondary">${totalCount} total</span>
                    </div>
                </div>
                <div class="history-actions-preview">
                    ${entry.actions
                      .slice(0, 3)
                      .map(
                        a => `
                        <div class="history-action-item">
                            <span class="action-type-badge">${manager.escapeQueueText(a.type.replace('_', ' '))}</span>
                            <span class="action-target">${manager.escapeQueueText(a.target)}</span>
                        </div>
                    `
                      )
                      .join('')}
                    ${entry.actions.length > 3 ? `<div class="more-actions">... and ${entry.actions.length - 3} more</div>` : ''}
                </div>
                <div class="history-controls">
                    ${
                      entry.canReopen
                        ? `
                        <button id="reopen-${entry.id}" class="btn btn-sm btn-primary" title="Restore original operations to the edit queue">
                            <i class="fas fa-redo"></i> Reopen
                        </button>
                    `
                        : ''
                    }
                    <span class="history-note">
                        <i class="fas fa-info-circle"></i>
                        Restore the operations to the queue to run them again
                    </span>
                </div>
            </div>
        `;
  }
  static escapeQueueText(value) {
    const element = document.createElement('span');
    element.textContent = value;
    return element.innerHTML;
  }

  /**
   * Render single action item
   */
  static renderActionItem(manager, action, index) {
    const statusClass = Object.values(manager.STATUS).includes(action.status) ? action.status : manager.STATUS.PENDING;
    const id = Number(action.id);
    const typeDisplay = manager.escapeQueueText(action.type.replace('_', ' ').replace(/\b\w/g, l => l.toUpperCase()));

    return `
            <div class="action-item ${statusClass}" data-action-id="${id}">
                <div class="action-order">${index + 1}</div>
                <div class="action-type">${typeDisplay}</div>
                <div class="action-target">${manager.escapeQueueText(action.target)}</div>
                <div class="action-details">${manager.escapeQueueText(action.details)}</div>
                <div class="action-status">
                    <span class="status-badge ${statusClass}">${statusClass}</span>
                    ${
                      action.status === manager.STATUS.FAILED && action.failureReason
                        ? `<div class="failure-reason">⚠️ ${manager.escapeQueueText(action.failureReason)}</div>`
                        : ''
                    }
                </div>
                <div class="action-controls">
                    <button id="remove-${id}" class="btn btn-sm btn-warning" title="Remove">
                        <i class="fas fa-trash"></i>
                    </button>
                </div>
            </div>
        `;
  }

  /**
   * Update statistics display
   */
  static updateStats(manager) {
    const actionCountElem = document.getElementById('actionCount');
    const estimatedTimeElem = document.getElementById('estimatedTime');

    if (actionCountElem) {
      const activeCount = manager.actions.length;
      const historyCount = manager.actionHistory.length;
      actionCountElem.textContent = activeCount;

      // Add history count if available
      if (historyCount > 0) {
        actionCountElem.title = `Active: ${activeCount}, History: ${historyCount}`;
      }
    }

    if (estimatedTimeElem) {
      const estimatedTime = manager.actions
        .filter(action => action.status === manager.STATUS.PENDING)
        .reduce((total, action) => total + action.estimatedTime, 0);

      estimatedTimeElem.textContent = `${(estimatedTime / 1000).toFixed(1)}s`;
    }
  }

  /**
   * Estimate action execution time
   */
  static estimateActionTime(manager, type) {
    const estimates = {
      [manager.ACTION_TYPES.COPY_SEQUENCE]: 500,
      [manager.ACTION_TYPES.CUT_SEQUENCE]: 750,
      [manager.ACTION_TYPES.PASTE_SEQUENCE]: 1000,
      [manager.ACTION_TYPES.DELETE_SEQUENCE]: 600,
      [manager.ACTION_TYPES.INSERT_SEQUENCE]: 800,
      [manager.ACTION_TYPES.REPLACE_SEQUENCE]: 900,
      [manager.ACTION_TYPES.SEQUENCE_EDIT]: 1500,
    };

    return estimates[type] || 500;
  }

  /**
   * Remove action from queue
   */
  static removeAction(manager, actionId) {
    if (manager.isExecuting) return;
    manager.actions = manager.actions.filter(action => action.id !== actionId);
    manager.updateActionListUI();
    manager.updateStats();

    // Notify actions track to update
    manager.notifyActionsTrackUpdate();
  }

  /**
   * Clear all actions
   * @param {Object} options - Options for clearing actions
   * @param {boolean} options.forced - Whether to force clear without confirmation
   * @returns {Object} - Result of the operation
   */
  static clearAllActionsUI(manager, options = {}) {
    if (manager.isExecuting) return { success: false, message: 'Document busy' };
    const { forced = false } = options;

    if (manager.actions.length === 0) {
      manager.genomeBrowser.showNotification('No actions to clear', 'info');
      return { success: true, message: 'No actions to clear' };
    }

    let shouldClear = forced;

    if (!forced) {
      shouldClear = confirm('Are you sure you want to clear the edit queue?');
    }

    if (shouldClear) {
      manager.actions = [];
      manager.updateActionListUI();
      manager.updateStats();

      // Notify actions track to update
      manager.notifyActionsTrackUpdate();

      manager.genomeBrowser.showNotification('Edit queue cleared', 'success');
      return { success: true, message: 'Edit queue cleared' };
    }

    return { success: false, message: 'Action clearing cancelled by user' };
  }

  /**
   * Export actions to file
   */
  static exportActions(manager) {
    if (manager.actions.length === 0) {
      manager.genomeBrowser.showNotification('The edit queue is empty', 'info');
      return;
    }

    const exportData = window.ActionQueueStore.document(manager);
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `genome-actions-${new Date().getTime()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    manager.genomeBrowser.showNotification('Edit queue exported', 'success');
  }

  /**
   * Import actions from file
   */
  static importActions(manager) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';

    input.onchange = async event => {
      const file = event.target.files[0];
      if (!file) return;
      try {
        window.ActionQueueStore.restore(manager, JSON.parse(await file.text()));
      } catch (error) {
        manager.genomeBrowser.showNotification(error.message, 'error');
      }
    };

    input.click();
  }

  /**
   * Execute single action
   */
  /**
   * Execute single action (DEPRECATED - use executeAllActions instead)
   *
   * @deprecated Single action execution bypasses proper data protection
   * @param {number} actionId - Action ID
   */
  static async executeSingleAction(manager, actionId) {
    console.warn('[DEPRECATED] executeSingleAction() is deprecated');
    console.warn('Use executeAllActions() to ensure proper data protection');

    const action = manager.actions.find(a => a.id === actionId);
    if (!action) return;

    if (action.status !== manager.STATUS.PENDING) {
      manager.genomeBrowser.showNotification('Action is not in pending state', 'warning');
      return;
    }

    // Redirect to executeAllActions for proper data protection
    manager.genomeBrowser.showNotification('Use Run Edit Queue to execute queued operations.', 'warning');

    console.log('🚫 [ActionManager] Single action execution blocked - use executeAllActions() instead');
  }

  /**
   * Show execution progress
   */
  static showExecutionProgress(manager, current, total) {
    const run = manager.queueRun;
    if (!run) return;
    const t = window.ActionReview.text;
    let panel = document.getElementById('actionProgress');
    if (!panel) {
      panel = document.createElement('section');
      panel.id = 'actionProgress';
      panel.className = 'action-progress';
      panel.innerHTML = '<div role="status"></div><progress></progress><button class="btn btn-secondary"></button>';
      document.body.append(panel);
    }
    panel.firstChild.textContent = [
      t(run.phase),
      current + '/' + total,
      ((Date.now() - run.started) / 1000).toFixed(1) + ' s',
    ].join(' · ');
    const bar = panel.querySelector('progress');
    bar.max = total;
    bar.value = current;
    const cancel = panel.querySelector('button');
    cancel.textContent = t('Cancel');
    cancel.disabled = run.cancelled || run.phase === 'Saving';
    cancel.onclick = () => {
      run.cancelled = true;
      cancel.disabled = true;
    };
  }

  /**
   * Hide execution progress
   */
  static hideExecutionProgress() {
    const progressDiv = document.getElementById('actionProgress');
    if (progressDiv) {
      progressDiv.remove();
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ActionQueueView;
} else {
  window.ActionQueueView = ActionQueueView;
}

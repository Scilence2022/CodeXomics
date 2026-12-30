// Approval belongs to one renderer dialog and one snapshot. No option supplied
// by a tool, imported document or checkpoint can grant approval.
class ActionReview {
  static text(label) {
    return window.i18nManager?.copy?.(label) ?? label;
  }

  static origin(action) {
    if (action.origin === 'imported') return 'Imported';
    const meta = action.metadata || {};
    return [meta.source, meta.selectionSource].includes('function_call') ? 'AI / tool' : 'User';
  }

  static snapshot(browser) {
    const entries = Object.entries(browser.currentSequence || {});
    const version = () => JSON.stringify([browser.genomeLoadId, browser.directEditSession?.revision,
      browser.currentAnnotations, browser.sourceFeatures]);
    const expected = version();
    return () => version() === expected && entries.length === Object.keys(browser.currentSequence || {}).length &&
      entries.every(([key, value]) => browser.currentSequence?.[key] === value);
  }

  static signature(manager) {
    return JSON.stringify([
      manager.getCurrentGenomeSource(),
      manager.genomeBrowser.loadedGenomePath,
      manager.actions,
      manager.clipboard,
    ]);
  }

  static revision(manager) {
    const signature = this.signature(manager);
    if (signature !== manager.queueSignature) {
      manager.queueSignature = signature;
      manager.queueRevision = (manager.queueRevision || 0) + 1;
    }
    return manager.queueRevision;
  }

  static async request(manager, { actions, conflicts, destination, revision }) {
    const t = this.text;
    const dialog = document.createElement('dialog');
    dialog.className = 'queue-review';
    dialog.setAttribute('aria-labelledby', 'queueReviewTitle');
    const add = (tag, text) => {
      const node = document.createElement(tag);
      node.textContent = text;
      dialog.append(node);
      return node;
    };
    add('h3', t('Review entire queue') + ' · ' + t('Revision') + ' ' + revision).id = 'queueReviewTitle';
    add('p', manager.genomeBrowser.loadedGenomePath || manager.getCurrentGenomeSource() || t('Unsaved source'));
    add('p', t('Output') + ' · ' + destination);
    const list = add('ol', '');
    for (const action of actions) {
      const li = document.createElement('li');
      li.textContent = [t(this.origin(action)), action.type, action.target, action.details].join(' · ');
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = t('Operation data');
      const data = document.createElement('pre');
      data.textContent = JSON.stringify(action.metadata, null, 2);
      details.append(summary, data);
      li.append(details);
      list.append(li);
    }
    if (conflicts.length) {
      add('strong', t('Overlapping operations require explicit approval'));
      for (const conflict of conflicts) add('p', conflict.description);
    }
    const expires = add('small', '');
    const cancel = add('button', t('Cancel'));
    cancel.className = 'btn btn-secondary';
    cancel.autofocus = true;
    const approve = add('button', t(conflicts.length ? 'Accept conflicts and run' : 'Approve and run'));
    approve.className = 'btn btn-primary';
    document.body.append(dialog);
    let expiry;
    try {
      return await new Promise(resolve => {
        cancel.onclick = () => dialog.close();
        approve.onclick = () => dialog.close(Date.now() < deadline ? 'approved' : '');
        dialog.onclose = () => resolve(dialog.returnValue === 'approved');
        dialog.showModal();
        const deadline = Date.now() + 30000;
        const tick = () => {
          const remaining = Math.ceil((deadline - Date.now()) / 1000);
          expires.textContent = t('Review expires in') + ' ' + remaining + ' s';
          if (remaining <= 0) dialog.close();
        };
        tick();
        expiry = window.setInterval(tick, 1000);
      });
    } finally {
      window.clearInterval(expiry);
      dialog.remove();
    }
  }

  static async run(manager, pending, options) {
    const run = {
      revision: this.revision(manager),
      started: Date.now(),
      processed: 0,
      phase: 'Review',
      ids: pending.map(a => a.id),
      origins: pending.map(a => this.origin(a)),
      requestIds: [...new Set(pending.map(a => a.requestId).filter(Boolean))],
      source: manager.getCurrentGenomeSource(),
    };
    manager.queueRun = run;
    let result;
    try {
      result = await manager.executePendingActions(pending, { ...options });
    } catch (error) {
      result = { success: false, message: error.message, executedActions: 0 };
      manager.genomeBrowser.showNotification(error.message, 'error');
    } finally {
      manager.queueRun = null;
    }
    const saved = Boolean(run.output);
    const outcome = saved ? 'Saved' : run.cancelled ? 'Cancelled' : 'Failed';
    const record = {
      ...run,
      phase: outcome,
      outcome,
      finished: Date.now(),
      message: result.message,
      executionId: result.executionId,
    };
    manager.queueAudit.unshift(record);
    manager.queueAudit.length = Math.min(100, manager.queueAudit.length);
    return {
      ...result,
      outcome,
      saved,
      processedActions: run.processed,
      savedActions: saved ? run.processed : 0,
      revision: run.revision,
    };
  }
}
window.ActionReview = ActionReview;

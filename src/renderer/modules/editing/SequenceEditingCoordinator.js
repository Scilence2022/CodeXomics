'use strict';

// One coordinator per genome browser. Views never own document or queue state.
class SequenceEditingCoordinator {
  constructor(browser, session, controller) {
    this.browser = browser;
    this.session = session;
    this.controller = controller;
    this.resetHistory();
    this.bar = document.getElementById('sequenceModeBar');
    this.toolbarControls = document.getElementById('sequenceEditToolbarControls');
    const onCommandClick = e => {
      const command = e.target.closest('[data-edit-command]')?.dataset.editCommand;
      if (command) void this.dispatch(command);
    };
    this.bar?.addEventListener('click', onCommandClick);
    this.toolbarControls?.addEventListener('click', onCommandClick);
    session.subscribe(event => {
      if (event.type === 'reset') this.resetHistory();
      this.sync();
    });
    this.sync();
  }

  get mode() {
    return this.session.isEditModeActive() ? 'immediate' : this.session.queueMode ? 'queue' : 'browse';
  }

  queueUnavailable() {
    if (this.browser.actionManager) return null;
    return this.controller._t(this.browser.actionSystemFailed
      ? 'Edit queue unavailable. Reopen the tab to retry.'
      : 'The edit queue is starting. Please wait.');
  }

  resetHistory() {
    this.undo = [];
    this.redo = [];
    this.last = [];
    this.load = this.browser.genomeLoadId;
  }

  queueChanged() {
    const manager = this.browser.actionManager;
    if (!manager) return;
    if (this.load !== this.browser.genomeLoadId || manager.queueRun?.output) this.resetHistory();
    else if (
      !this.restoring &&
      (manager.actions.length !== this.last.length || manager.actions.some((row, i) => row !== this.last[i]))
    ) {
      this.undo.push(this.last);
      if (this.undo.length > 100) this.undo.shift();
      this.redo = [];
    }
    this.last = manager.actions.slice();
    this.sync();
  }

  changeHistory(redo) {
    if (this.mode === 'immediate') return redo ? this.session.redo() : this.session.undo();
    const history = redo ? this.redo : this.undo;
    const manager = this.browser.actionManager;
    if (!history.length || this.load !== this.browser.genomeLoadId || this.mode !== 'queue') return;
    (redo ? this.undo : this.redo).push(this.last);
    manager.actions = history.pop().slice();
    this.restoring = true;
    try {
      manager.updateActionListUI();
      manager.updateStats();
      manager.notifyActionsTrackUpdate();
    } finally {
      this.restoring = false;
    }
  }

  target() {
    const b = this.browser;
    return JSON.stringify([
      b.genomeLoadId,
      b.currentChromosome,
      this.session.revision,
      this.mode,
      b.sequenceUtils?.getCursorPosition?.(),
      b.currentSequenceSelection?.start,
      b.currentSequenceSelection?.end,
    ]);
  }

  commandButtons() {
    const buttons = [];
    if (this.toolbarControls) buttons.push(...this.toolbarControls.querySelectorAll('[data-edit-command]'));
    if (this.bar) buttons.push(...this.bar.querySelectorAll('[data-edit-command]'));
    return buttons;
  }

  sync() {
    if (!this.bar && !this.toolbarControls) return;
    const b = this.browser;
    const status = this.session.getStatusSummary();
    const count = b.actionManager?.actions?.length || 0;
    const t = (key, values) => this.controller._t(key, values);
    const hasSequence = Boolean(b.currentSequence?.[b.currentChromosome] || status.dirty);
    const dirty = this.session.hasAnyUnsavedEdits();
    const shifted = this.session.referenceCoordinatesChanged(b.currentChromosome);
    const viewerSection =
      this.bar?.closest('#genomeViewerSection') || document.getElementById('genomeViewerSection');
    viewerSection?.classList.toggle('sequence-reference-stale', shifted);
    const mismatched = Boolean(
      b.actionManager?.actions?.some(
        a => a.genomeSource && a.genomeSource !== b.actionManager.getCurrentGenomeSource()
      )
    );
    const message = [];
    if (mismatched) message.push(t('Queue belongs to another version'));
    if (b.molecularProductId) {
      message.push(t('Molecular product') + (b.molecularProductId === 'product' ? '' : ' · ' + b.molecularProductId));
    } else if (b.queueResult) message.push(t('Queue result'));
    if (b.molecularProductId && /codexomics_temp_/.test(b.loadedGenomePath || '')) {
      message.push(t('Temporary copy · Save as…'));
    }
    if (dirty) message.push(t('Unsaved changes'));
    else if (this.mode === 'immediate') {
      const typingLabel = status.typingMode === 'overwrite' ? 'OVR' : 'INS';
      message.push(`${t('Immediate editing')} · ${typingLabel}`);
    }
    if (count) {
      message.push(
        t(mismatched || this.session.editMode || dirty ? '{{count}} suspended' : '{{count}} pending', { count })
      );
    }
    if (shifted && status.hasReferenceTracks) message.push(t('Reference tracks hidden · coordinates changed'));
    else if (status.dirty && status.hasReferenceTracks) message.push(t('Tracks use original coordinates'));
    if (this.mode === 'queue' && !dirty && !mismatched) message.push(t('Current sequence unchanged'));

    if (this.toolbarControls) {
      this.toolbarControls.hidden = !hasSequence;
      this.toolbarControls.dataset.mode = this.mode;
    }

    if (this.bar) {
      const hasBarContent =
        this.mode !== 'browse' ||
        dirty ||
        count > 0 ||
        mismatched ||
        Boolean(b.molecularProductId || b.queueResult);
      this.bar.hidden = !hasSequence || !hasBarContent;
      this.bar.dataset.mode = this.mode;
      this.bar.dataset.dirty = String(dirty);
      this.bar.dataset.provenance = b.molecularProductId ? 'product' : b.queueResult ? 'queue-result' : '';
      const output = this.bar.querySelector('output');
      if (output) output.textContent = message.join(' · ');
      const badge = this.bar.querySelector('[data-queue-count]');
      if (badge) {
        badge.hidden = !count;
        badge.textContent = count ? String(count) : '';
      }
    }

    for (const button of this.commandButtons()) {
      const cmd = button.dataset.editCommand;
      if (['immediate', 'browse', 'queue'].includes(cmd)) {
        button.setAttribute('aria-pressed', String(cmd === this.mode));
      }
      if (['queue', 'convert', 'list'].includes(cmd)) {
        const reason = this.queueUnavailable();
        button.disabled = Boolean(reason);
        if (reason) button.title = reason;
        else button.removeAttribute('title');
      }
      if (cmd === 'immediate') {
        button.disabled = !status.available;
        const hint = !status.available
          ? status.unavailableReason === 'exceeds_max_length'
            ? t('Direct editing is available for sequences up to 100,000 bp. Use the Sequence Editing queue.')
            : t('Load a sequence to enable direct editing.')
          : t('Immediate — edit bases directly in the working copy');
        button.dataset.tooltip = hint;
      }
      if (cmd === 'undo' || cmd === 'redo') {
        const steps = this.mode === 'queue' ? this[cmd].length : this.mode === 'immediate' ? status[cmd + 'Count'] : 0;
        button.disabled = !steps;
        const base = cmd === 'undo' ? 'Undo' : 'Redo';
        const label = steps ? t(`${base} ({{count}})`, { count: steps }) : t(base);
        button.dataset.tooltip = label;
        button.setAttribute('aria-label', label);
      }
      if (['convert', 'revert', 'diff'].includes(cmd)) button.hidden = !status.dirty;
      if (cmd === 'diff') button.setAttribute('aria-pressed', String(status.showDiffOverlay));
      if (cmd === 'save') button.hidden = !dirty && !b.molecularProductId;
      if (cmd === 'list') button.hidden = !count && this.mode !== 'queue';
    }
  }

  async dispatch(command, reverse = false, position0 = null) {
    const b = this.browser;
    const manager = b.actionManager;
    const editor = this.controller;
    const session = this.session;
    const warn = message => b.showNotification?.(editor._t(message), 'warning');
    try {
      if (!manager && (this.mode === 'queue' || ['queue', 'queueCopy', 'convert', 'list'].includes(command))) {
        return warn(this.queueUnavailable());
      }
      if (command === 'list') return manager.showActionList();
      if (session.busy()) return warn('Document busy');
      if (command === 'save') return await session.saveCopy();
      if (command === 'convert') return session.convertToActionQueue();
      if (command === 'revert') return session.revertToOriginal();
      if (command === 'diff') return session.setShowDiffOverlay(!session.showDiffOverlay);
      if (command === 'immediate' || command === 'browse') return session.setEditMode(command === 'immediate');
      if (command === 'undo' || command === 'redo') return this.changeHistory(command === 'redo');
      if (command === 'copy') {
        if (!(await editor.handleCopySelection())) return b.sequenceUtils?.copySequence();
        if (this.mode === 'queue' && manager && session.richClipboard) {
          const { sequence, features, region, chromosome } = session.richClipboard;
          manager.clipboard = {
            type: 'copy',
            sequence,
            chromosome,
            source: 'Clipboard',
            genomeSource: manager.getCurrentGenomeSource(),
            comprehensiveData: { features, region },
          };
        }
        return;
      }
      if (command === 'queue' || command === 'queueCopy') {
        if (session.hasAnyUnsavedEdits()) {
          return warn('Save, revert or convert your edits before switching to the queue.');
        }
        session.setEditMode(false);
        session.queueMode = true;
        this.sync();
        if (command === 'queueCopy') return await manager.handleCopySequence();
        return;
      }
      if (this.mode === 'browse') return warn('Choose Immediate or Queue before editing.');
      const selection = editor._getActiveSelectionForEdit();
      const cursor = position0 ?? b.sequenceUtils?.getCursorPosition?.() ?? -1;
      if (this.mode === 'queue') {
        if (command === 'insert' && cursor >= 0) return manager.promptInsertSequence(cursor, reverse);
        if (command === 'paste' && !manager.clipboard) {
          const target = this.target();
          const sequence = manager.normalizeDnaSequence(await editor._readSystemClipboard());
          if (this.target() !== target) return warn('Selection changed. Try again.');
          manager.clipboard = { type: 'copy', sequence, source: 'Clipboard' };
        }
        const method = {
          cut: 'handleCutSequence',
          delete: 'handleDeleteSequence',
          replace: 'handleReplaceSequence',
          paste: 'handlePasteSequence',
          insert: 'handleInsertSequence',
        }[command];
        if (method) return await manager[method](reverse);
        return;
      }
      if (command === 'paste') return await editor.handlePasteFromClipboard({ reverseComplement: reverse });
      if (command === 'insert') {
        if (cursor < 0) return warn('Click a base to place the cursor before typing.');
        return editor.openQuickSequenceDialog({ position0: cursor, reverseComplement: reverse });
      }
      if (!selection) return warn('Select a sequence region first.');
      if (command === 'cut') return await editor.handleCutSelection();
      if (command === 'replace') return editor.openQuickSequenceDialog({ mode: 'replace', selection });
      if (command === 'delete') {
        session.applyOperation(
          { type: 'delete', start: selection.start, end: selection.end, wrapsOrigin: selection.wrapsOrigin },
          { cursorAfter: selection.wrapsOrigin ? 0 : selection.start - 1 }
        );
      }
    } catch (error) {
      warn(error.message);
    }
  }

  key(event) {
    if (event.isComposing || event.altKey || event.target.closest?.('input, textarea, [contenteditable=true]')) return;
    if (!this.browser.actionManager) return this.browser.showNotification?.(this.queueUnavailable(), 'warning');
    const key = event.key.toLowerCase();
    let command;
    if (event.metaKey || event.ctrlKey) {
      command = { c: 'copy', v: 'paste', x: 'cut', z: event.shiftKey ? 'redo' : 'undo', y: 'redo' }[key];
    } else if (key === 'delete' || key === 'backspace') command = 'delete';
    else if (/^[atgcn]$/i.test(key)) {
      const selection = this.controller._getActiveSelectionForEdit();
      const cursor = this.browser.sequenceUtils?.getCursorPosition?.() ?? -1;
      if (!selection && cursor < 0) return;
      event.preventDefault();
      event.stopPropagation();
      this.controller.openQuickSequenceDialog({
        mode: selection ? 'replace' : 'insert',
        position0: cursor,
        selection,
        draft: key.toUpperCase(),
      });
      return;
    }
    if (command) {
      event.preventDefault();
      event.stopPropagation();
      void this.dispatch(command, event.shiftKey);
    }
  }

  context(position0, selection) {
    const t = text => this.controller._t(text);
    const item = (label, command, reverse = false) => ({
      label: t(label),
      action: () => this.dispatch(command, reverse, position0),
    });
    const items = selection ? [item('Copy', 'copy')] : [];
    if (this.mode === 'browse') {
      items.push(item('Enable immediate editing', 'immediate'), item('Enable queue mode', 'queue'));
      items[items.length - 2].disabled = !this.session.canDirectEdit().allowed;
    } else {
      items.push(
        item('Queue insert…', 'insert'),
        item('Queue paste', 'paste'),
        item('Queue reverse complement paste', 'paste', true)
      );
      if (selection) {
        items.push(
          item('Queue copy step', 'queueCopy'),
          item('Queue cut', 'cut'),
          item('Queue replace…', 'replace'),
          item('Queue delete', 'delete')
        );
      }
    }
    return items;
  }
}

window.SequenceEditingCoordinator = SequenceEditingCoordinator;

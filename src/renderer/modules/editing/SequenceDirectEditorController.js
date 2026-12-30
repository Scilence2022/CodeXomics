'use strict';
/* global SequenceEditEngine, PlasmidMapEngine, PlasmidView */

/**
 * UI controller connecting DirectSequenceEditSession to:
 * - #sequenceToolbar direct-edit controls & #genomeDirectEditBanner
 * - #sequenceContent keyboard / clipboard editing (INS / OVR, Undo / Redo)
 * - Context menus on #sequenceContent and #plasmidMap (backbone & enzymes)
 * - Quick Insert/Replace, Mutate Codon / Amino Acid, and Edit Between Restriction Sites dialogs
 */
class SequenceDirectEditorController {
  static getEngine() {
    if (typeof SequenceEditEngine !== 'undefined') return SequenceEditEngine;
    if (typeof window !== 'undefined' && window.SequenceEditEngine) return window.SequenceEditEngine;
    if (typeof require === 'function') return require('./SequenceEditEngine');
    throw new Error('SequenceEditEngine is not loaded');
  }

  static getMapEngine() {
    if (typeof PlasmidMapEngine !== 'undefined') return PlasmidMapEngine;
    if (typeof window !== 'undefined' && window.PlasmidMapEngine) return window.PlasmidMapEngine;
    if (typeof require === 'function') {
      try {
        return require('../PlasmidMapEngine');
      } catch {
        return null;
      }
    }
    return null;
  }

  static getEnzymeDb(browser) {
    if (browser?.plasmidView?.constructor?.getEnzymeDb) {
      return browser.plasmidView.constructor.getEnzymeDb();
    }
    if (typeof PlasmidView !== 'undefined' && typeof PlasmidView.getEnzymeDb === 'function') {
      return PlasmidView.getEnzymeDb();
    }
    if (typeof require === 'function') {
      try {
        const DbClass = require('../chat/services/RestrictionEnzymeDatabase');
        return new DbClass();
      } catch {
        return null;
      }
    }
    return null;
  }

  static AMINO_ACID_LABELS = Object.freeze({
    A: 'Ala',
    R: 'Arg',
    N: 'Asn',
    D: 'Asp',
    C: 'Cys',
    Q: 'Gln',
    E: 'Glu',
    G: 'Gly',
    H: 'His',
    I: 'Ile',
    L: 'Leu',
    K: 'Lys',
    M: 'Met',
    F: 'Phe',
    P: 'Pro',
    S: 'Ser',
    T: 'Thr',
    W: 'Trp',
    Y: 'Tyr',
    V: 'Val',
    '*': 'Stop',
  });

  constructor(genomeBrowser, session, root = document) {
    this.browser = genomeBrowser;
    this.session = session;
    this.root = root;
    this._activeMenu = null;
    this._menuCleanup = null;
    this._selectionAnchor0 = null;
    this._bound = false;
    this._unsubscribe = this.session?.subscribe?.(() => this.syncUI()) || (() => {});
    this.bind();
    this.syncUI();
  }

  _t(text, values) {
    if (typeof window !== 'undefined' && window.i18nManager?.copy) {
      return window.i18nManager.copy(text, values);
    }
    if (!values) return text;
    return text.replace(/\{\{(\w+)\}\}/g, (_, k) => (values[k] !== undefined ? String(values[k]) : ''));
  }

  _el(id) {
    return this.root?.getElementById?.(id) || null;
  }

  bind() {
    if (this._bound || !this.root) return;
    this._bound = true;

    this._el('toggleDirectEditBtn')?.addEventListener('click', () => {
      this.session.setEditMode(!this.session.editMode, { interactive: true });
      this.syncUI();
    });
    this._el('directEditTypingModeBtn')?.addEventListener('click', () => {
      this.session.toggleTypingMode();
      this.syncUI();
    });
    this._el('directEditUndoBtn')?.addEventListener('click', () => {
      this.session.undo();
      this.syncUI();
    });
    this._el('directEditRedoBtn')?.addEventListener('click', () => {
      this.session.redo();
      this.syncUI();
    });
    this._el('directEditDiffToggleBtn')?.addEventListener('click', () => {
      this.session.setShowDiffOverlay(!this.session.showDiffOverlay);
      this.syncUI();
    });
    this._el('directEditSaveCopyBtn')?.addEventListener('click', () => {
      void this.session.saveCopy({ format: 'auto', adoptSavedFile: true });
    });
    this._el('directEditSaveInPlaceBtn')?.addEventListener('click', () => {
      void this.session.saveInPlace();
    });
    this._el('directEditRevertBtn')?.addEventListener('click', () => {
      this.session.revertToOriginal();
      this.syncUI();
    });
    this._el('directEditConvertQueueBtn')?.addEventListener('click', () => {
      this.session.convertToActionQueue();
      this.syncUI();
    });

    const seqContent = this._el('sequenceContent');
    if (seqContent) {
      seqContent.addEventListener('keydown', event => this.handleSequenceKeyDown(event));
      seqContent.addEventListener('contextmenu', event => this.handleSequenceContextMenu(event));
    }

    const plasmidMap = this._el('plasmidMap');
    if (plasmidMap) {
      plasmidMap.addEventListener('contextmenu', event => this.handlePlasmidContextMenu(event));
    }
  }

  destroy() {
    this.closeContextMenu();
    this._unsubscribe?.();
  }

  syncUI() {
    this.browser.sequenceEditing?.sync();
    const status = this.session.getStatusSummary(this.browser?.currentChromosome);
    const editBtn = this._el('toggleDirectEditBtn');
    const group = this._el('directEditControlsGroup');
    const typingBtn = this._el('directEditTypingModeBtn');
    const undoBtn = this._el('directEditUndoBtn');
    const redoBtn = this._el('directEditRedoBtn');
    const diffBtn = this._el('directEditDiffToggleBtn');
    const badge = this._el('directEditDirtyBadge');
    const saveCopyBtn = this._el('directEditSaveCopyBtn');
    const saveInPlaceBtn = this._el('directEditSaveInPlaceBtn');
    const revertBtn = this._el('directEditRevertBtn');
    const convertBtn = this._el('directEditConvertQueueBtn');

    if (editBtn) {
      editBtn.disabled = !status.available;
      editBtn.classList.toggle('active', status.active);
      editBtn.setAttribute('aria-pressed', String(status.active));
      const hint = !status.available
        ? status.unavailableReason === 'exceeds_max_length'
          ? this._t('Direct editing is available for sequences up to 100,000 bp. Use the Sequence Editing queue.')
          : this._t('Load a sequence to enable direct editing.')
        : status.active
          ? this._t('Exit direct sequence editing')
          : this._t('Enable direct sequence editing (INS/OVR, Undo/Redo)');
      editBtn.title = hint;
      editBtn.dataset.tooltip = hint;
      editBtn.setAttribute('aria-label', hint);
    }

    if (group) {
      group.hidden = !(status.active || status.dirty);
    }

    if (typingBtn) {
      const isOvr = status.typingMode === 'overwrite';
      typingBtn.textContent = isOvr ? 'OVR' : 'INS';
      typingBtn.classList.toggle('is-overwrite', isOvr);
      typingBtn.setAttribute('aria-pressed', String(isOvr));
      typingBtn.title = isOvr
        ? this._t('Overwrite mode (replaces base at cursor). Press Insert or click to switch to Insert mode.')
        : this._t('Insert mode (inserts before cursor). Press Insert or click to switch to Overwrite mode.');
    }

    if (undoBtn) {
      undoBtn.disabled = status.undoCount === 0;
      undoBtn.title = this._t('Undo ({{count}})', { count: status.undoCount });
    }
    if (redoBtn) {
      redoBtn.disabled = status.redoCount === 0;
      redoBtn.title = this._t('Redo ({{count}})', { count: status.redoCount });
    }
    if (diffBtn) {
      diffBtn.classList.toggle('active', status.showDiffOverlay);
      diffBtn.setAttribute('aria-pressed', String(status.showDiffOverlay));
      diffBtn.disabled = !status.dirty;
    }

    if (badge) {
      badge.hidden = !status.dirty;
      if (status.dirty) {
        const deltaStr =
          status.lengthDelta === 0
            ? 'Δ0 bp'
            : `${status.lengthDelta > 0 ? '+' : ''}${status.lengthDelta.toLocaleString()} bp`;
        badge.textContent = this._t('● Unsaved · {{edits}} ({{delta}})', {
          edits: status.editCount,
          delta: deltaStr,
        });
      }
    }

    const loadedPath = this.browser?.loadedGenomePath || '';
    const isGz = /\.gz$/i.test(loadedPath);
    if (saveCopyBtn) saveCopyBtn.disabled = !status.dirty;
    if (revertBtn) revertBtn.disabled = !status.dirty;
    if (convertBtn) convertBtn.disabled = !status.dirty || !this.browser.actionManager;
    if (saveInPlaceBtn) {
      const canOverwrite = status.dirty && Boolean(this.browser.loadedGenomeSourceSha256 && loadedPath) && !isGz &&
        !(this.browser.molecularProductId && /codexomics_temp_/.test(loadedPath));
      saveInPlaceBtn.disabled = !canOverwrite;
      saveInPlaceBtn.title = !loadedPath
        ? this._t('No source file path bound — use Save Copy instead.')
        : isGz
          ? this._t('Compressed .gz files cannot be overwritten in place — use Save Copy instead.')
          : this._t('Overwrite original file (creates .bak backup after two-step confirmation)');
    }

    this.updateReferenceTrackBanner(status);
  }

  updateReferenceTrackBanner(status = this.session.getStatusSummary(this.browser?.currentChromosome)) {
    const banner = this._el('genomeDirectEditBanner');
    if (!banner) return;
    const plasmidOpen = Boolean(this.browser?.plasmidView?.active);
    const shouldShow = !plasmidOpen && status.dirty && status.hasReferenceTracks;
    banner.hidden = !shouldShow;
    if (!shouldShow) {
      banner.replaceChildren();
      return;
    }

    const msg = this.root.createElement('span');
    msg.className = 'genome-direct-edit-banner-text';
    const trackNames = status.referenceTrackTypes.join(', ');
    msg.textContent =
      status.lengthDelta !== 0
        ? this._t(
            'Sequence length changed ({{delta}} bp) — reference-aligned tracks ({{tracks}}) reflect the original file.',
            {
              delta: status.lengthDelta > 0 ? `+${status.lengthDelta}` : String(status.lengthDelta),
              tracks: trackNames,
            }
          )
        : this._t(
            'Reference sequence has unsaved substitutions — external tracks ({{tracks}}) reflect the original file.',
            { tracks: trackNames }
          );

    const actions = this.root.createElement('div');
    actions.className = 'genome-direct-edit-banner-actions';
    const saveBtn = this.root.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-sm';
    saveBtn.textContent = this._t('Save Copy…');
    saveBtn.addEventListener('click', () => void this.session.saveCopy({ format: 'auto', adoptSavedFile: true }));

    const revertBtn = this.root.createElement('button');
    revertBtn.type = 'button';
    revertBtn.className = 'btn btn-sm';
    revertBtn.textContent = this._t('Revert');
    revertBtn.addEventListener('click', () => this.session.revertToOriginal());

    actions.append(saveBtn, revertBtn);
    banner.replaceChildren(msg, actions);
  }

  _getActiveSelectionForEdit() {
    const browser = this.browser;
    const chr = browser?.currentChromosome;
    const raw = browser?.currentSequenceSelection;
    const activeGene = browser?.sequenceSelection?.active && browser.sequenceSelection.source === 'gene';
    const sel = raw && raw.active !== false ? raw : activeGene ? browser.actionManager?.getActiveSelection?.() : null;
    if (sel?.hasSelection === false) return null;
    if (!sel || sel.active === false) return null;
    if (sel.chromosome && chr && sel.chromosome !== chr) return null;

    const length = browser?.currentSequence?.[chr]?.length || 0;
    if (!length) return null;

    if (Array.isArray(sel.segments) && sel.segments.length > 1) {
      // Origin-wrapping manual selection from circular plasmid or circular linear track.
      const wraps = sel.segments.some((seg, i) => seg.end === length && sel.segments[(i + 1) % sel.segments.length].start === 1);
      if (wraps) {
        const tail = sel.segments.find(s => s.end === length);
        const head = sel.segments.find(s => s.start === 1);
        if (tail && head) {
          return {
            chromosome: chr,
            start: tail.start,
            end: head.end,
            wrapsOrigin: true,
            length: length - tail.start + 1 + head.end,
          };
        }
      }
    }

    if (sel.segments?.length > 1) return null;
    const offset = sel.coordinateSystem === 'zero-based-inclusive' ? 1 : 0;
    const start = Number(sel.start) + offset;
    const end = Number(sel.end) + offset;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < 1 || start > length || end > length) return null;
    const wrapsOrigin = Boolean(sel.wrapsOrigin || start > end);
    return {
      chromosome: chr,
      start: wrapsOrigin ? start : Math.min(start, end),
      end: wrapsOrigin ? end : Math.max(start, end),
      wrapsOrigin,
      length: wrapsOrigin ? length - start + 1 + end : Math.abs(end - start) + 1,
    };
  }

  _extractSelectedSequence(selection) {
    const seq = this.browser?.currentSequence?.[selection.chromosome] || '';
    if (!seq) return '';
    if (selection.wrapsOrigin) {
      return seq.slice(selection.start - 1) + seq.slice(0, selection.end);
    }
    return seq.slice(selection.start - 1, selection.end);
  }

  captureRichClipboard(selection) {
    if (!selection) return '';
    const Engine = SequenceDirectEditorController.getEngine();
    const seq = this._extractSelectedSequence(selection);
    const features = this.browser?.currentAnnotations?.[selection.chromosome] || [];
    const overlapping = selection.wrapsOrigin
      ? []
      : features.filter(f => {
          const t = String(f?.type || '').toLowerCase();
          if (t === 'source' || Engine.PRIMER_TYPES.has(t)) return false;
          return f.start <= selection.end && f.end >= selection.start;
        });

    this.session.richClipboard = {
      sequence: seq.toUpperCase(),
      chromosome: selection.chromosome,
      region: selection.wrapsOrigin ? null : { start: selection.start, end: selection.end, strand: '+' },
      features: Engine.cloneFeatures(overlapping),
    };
    return seq;
  }

  async _writeSystemClipboard(text) {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Ignore clipboard write errors in restricted test environments.
    }
    return false;
  }

  async _readSystemClipboard() {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      return await navigator.clipboard.readText();
    }
    return this.session.richClipboard?.sequence || '';
  }

  async handleCopySelection() {
    const sel = this._getActiveSelectionForEdit();
    if (!sel) return false;
    const seq = this.captureRichClipboard(sel);
    await this._writeSystemClipboard(seq);
    this.browser?.showNotification?.(this._t('Copied {{count}} bp.', { count: seq.length }), 'success');
    return true;
  }

  async handleCutSelection() {
    const sel = this._getActiveSelectionForEdit();
    if (!sel) return false;
    const seq = this.captureRichClipboard(sel);
    const target = this.browser.sequenceEditing?.target();
    await this._writeSystemClipboard(seq);
    if (target !== this.browser.sequenceEditing?.target()) return false;
    try {
      const nextCursor = sel.wrapsOrigin ? 0 : Math.max(0, sel.start - 1);
      this.session.applyOperation(
        { type: 'delete', start: sel.start, end: sel.end, wrapsOrigin: sel.wrapsOrigin },
        { cursorAfter: nextCursor, selectionAfter: null }
      );
      this._selectionAnchor0 = null;
      return true;
    } catch (error) {
      this.browser?.showNotification?.(error.message, 'error');
      return false;
    }
  }

  async handlePasteFromClipboard({ reverseComplement = false } = {}) {
    const Engine = SequenceDirectEditorController.getEngine();
    const chr = this.browser?.currentChromosome;
    const check = this.session.canDirectEdit(chr);
    if (!check.allowed) {
      this.browser?.showNotification?.(this._t('Direct editing is unavailable for this sequence.'), 'info');
      return false;
    }

    const target = this.browser.sequenceEditing?.target();
    let rawText = '';
    try {
      rawText = await this._readSystemClipboard();
    } catch (error) {
      this.browser?.showNotification?.(error.message || this._t('Unable to read clipboard.'), 'error');
      return false;
    }

    if (target !== this.browser.sequenceEditing?.target()) return false;
    let cleanSeq;
    try {
      cleanSeq = Engine.normalizeSequence(rawText, { allowIupac: this.session.allowIupac, allowEmpty: false });
    } catch (error) {
      this.browser?.showNotification?.(error.message, 'error');
      return false;
    }

    const rich = this.session.richClipboard;
    const useRich = rich && rich.sequence === cleanSeq && Array.isArray(rich.features) && rich.region;
    const clipboardPayload = useRich
      ? { clipboardFeatures: rich.features, clipboardRegion: rich.region }
      : {};

    const sel = this._getActiveSelectionForEdit();
    try {
      if (sel) {
        const nextCursor = sel.wrapsOrigin ? cleanSeq.length : sel.start - 1 + cleanSeq.length;
        this.session.applyOperation(
          {
            type: 'replace',
            start: sel.start,
            end: sel.end,
            sequence: cleanSeq,
            wrapsOrigin: sel.wrapsOrigin,
            reverseComplement,
            ...clipboardPayload,
          },
          { cursorAfter: nextCursor, selectionAfter: null }
        );
        this._selectionAnchor0 = null;
        return true;
      }

      const cursor0 = this.browser?.sequenceUtils?.getCursorPosition?.() ?? -1;
      if (cursor0 < 0) {
        this.browser?.showNotification?.(this._t('Click a base to place the cursor before pasting.'), 'info');
        return false;
      }
      this.session.applyOperation(
        {
          type: 'insert',
          position: cursor0 + 1,
          sequence: cleanSeq,
          reverseComplement,
          ...clipboardPayload,
        },
        { cursorAfter: cursor0 + cleanSeq.length, selectionAfter: null }
      );
      return true;
    } catch (error) {
      this.browser?.showNotification?.(error.message, 'error');
      return false;
    }
  }

  _getBasesPerLine() {
    const view = this.root?.querySelector?.('#sequenceContent .detailed-sequence-view');
    const parsed = Number(view?.dataset?.basesPerLine);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 60;
  }

  _moveCursor(target0, { extendSelection = false } = {}) {
    const browser = this.browser;
    const chr = browser?.currentChromosome;
    const len = browser?.currentSequence?.[chr]?.length || 0;
    if (!len) return;
    const next0 = Math.max(0, Math.min(len, target0));

    if (!extendSelection) {
      this._selectionAnchor0 = null;
      browser.clearSequenceSelection?.();
      browser.sequenceUtils?.setCursorPosition?.(next0);
      browser.sequenceUtils?.renderCursor?.();
      return;
    }

    if (this._selectionAnchor0 === null) {
      const existingCursor = browser.sequenceUtils?.getCursorPosition?.() ?? -1;
      this._selectionAnchor0 = existingCursor >= 0 ? existingCursor : 0;
    }
    const anchor = this._selectionAnchor0;
    const start0 = Math.max(0, Math.min(len - 1, Math.min(anchor, next0)));
    const end0 = Math.max(start0, Math.min(len - 1, Math.max(anchor, next0)));
    const selection = {
      chromosome: chr,
      start: start0 + 1,
      end: end0 + 1,
      active: true,
      coordinateSystem: 'one-based-inclusive',
      source: 'sequence-track',
      length: end0 - start0 + 1,
      wrapsOrigin: false,
      segments: [{ start: start0 + 1, end: end0 + 1 }],
    };
    browser.sequenceUtils?.setCursorPosition?.(next0);
    browser.applyManualSequenceSelection?.(selection);
    browser.sequenceUtils?.restoreSequenceHighlight?.();
  }

  handleSequenceKeyDown(event) {
    if (this.session.queueMode) return this.browser.sequenceEditing?.key(event);
    if (!this.session.isEditModeActive()) return;
    if (event.isComposing) return;
    const target = event.target;
    if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || '')) return;

    const browser = this.browser;
    const chr = browser?.currentChromosome;
    const seq = browser?.currentSequence?.[chr];
    if (typeof seq !== 'string') return;

    const primary = event.metaKey || event.ctrlKey;
    const key = event.key;
    const lowerKey = key.toLowerCase();

    if (primary && !event.altKey) {
      if (lowerKey === 'z') {
        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey) this.session.redo();
        else this.session.undo();
        this.syncUI();
        return;
      }
      if (lowerKey === 'y' && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        this.session.redo();
        this.syncUI();
        return;
      }
      if (lowerKey === 'c' && !event.shiftKey) {
        if (this._getActiveSelectionForEdit()) {
          event.preventDefault();
          event.stopPropagation();
          void this.handleCopySelection();
        }
        return;
      }
      if (lowerKey === 'x' && !event.shiftKey) {
        if (this._getActiveSelectionForEdit()) {
          event.preventDefault();
          event.stopPropagation();
          void this.handleCutSelection();
        }
        return;
      }
      if (lowerKey === 'v') {
        event.preventDefault();
        event.stopPropagation();
        void this.handlePasteFromClipboard({ reverseComplement: Boolean(event.shiftKey) });
        return;
      }
      return;
    }

    if (event.altKey) return;

    if (key === 'Insert') {
      event.preventDefault();
      event.stopPropagation();
      this.session.toggleTypingMode();
      return;
    }

    if (key === 'Escape') {
      this._selectionAnchor0 = null;
      browser.clearSequenceSelection?.();
      browser.sequenceUtils?.renderCursor?.();
      return;
    }

    const cursor0 = browser.sequenceUtils?.getCursorPosition?.() ?? -1;
    const bpl = this._getBasesPerLine();
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) {
      event.preventDefault();
      event.stopPropagation();
      const base = cursor0 >= 0 ? cursor0 : 0;
      if (key === 'ArrowLeft') this._moveCursor(base - 1, { extendSelection: event.shiftKey });
      else if (key === 'ArrowRight') this._moveCursor(base + 1, { extendSelection: event.shiftKey });
      else if (key === 'ArrowUp') this._moveCursor(base - bpl, { extendSelection: event.shiftKey });
      else if (key === 'ArrowDown') this._moveCursor(base + bpl, { extendSelection: event.shiftKey });
      else if (key === 'Home') this._moveCursor(Math.floor(base / bpl) * bpl, { extendSelection: event.shiftKey });
      else if (key === 'End') {
        this._moveCursor(Math.min(seq.length, (Math.floor(base / bpl) + 1) * bpl), { extendSelection: event.shiftKey });
      }
      return;
    }

    const sel = this._getActiveSelectionForEdit();
    if (key === 'Backspace' || key === 'Delete') {
      event.preventDefault();
      event.stopPropagation();
      try {
        if (sel) {
          const nextCursor = sel.wrapsOrigin ? 0 : Math.max(0, sel.start - 1);
          this.session.applyOperation(
            { type: 'delete', start: sel.start, end: sel.end, wrapsOrigin: sel.wrapsOrigin },
            { cursorAfter: nextCursor, selectionAfter: null }
          );
          this._selectionAnchor0 = null;
        } else if (key === 'Backspace' && cursor0 > 0) {
          this.session.applyOperation(
            { type: 'delete', start: cursor0, end: cursor0 },
            { cursorAfter: cursor0 - 1, selectionAfter: null, coalesceKey: 'backspace' }
          );
        } else if (key === 'Delete' && cursor0 >= 0 && cursor0 < seq.length) {
          this.session.applyOperation(
            { type: 'delete', start: cursor0 + 1, end: cursor0 + 1 },
            { cursorAfter: cursor0, selectionAfter: null, coalesceKey: 'delete' }
          );
        }
      } catch (error) {
        browser.showNotification?.(error.message, 'error');
      }
      return;
    }

    if (key.length === 1) {
      const upper = key.toUpperCase();
      const validPattern = this.session.allowIupac ? /^[ATGCNRYSWKMBDHV]$/ : /^[ATGCN]$/;
      if (!validPattern.test(upper)) return;

      event.preventDefault();
      event.stopPropagation();
      try {
        if (sel) {
          const nextCursor = sel.wrapsOrigin ? 1 : sel.start;
          this.session.applyOperation(
            {
              type: 'replace',
              start: sel.start,
              end: sel.end,
              sequence: upper,
              wrapsOrigin: sel.wrapsOrigin,
            },
            { cursorAfter: nextCursor, selectionAfter: null }
          );
          this._selectionAnchor0 = null;
          return;
        }

        if (cursor0 < 0) {
          browser.showNotification?.(this._t('Click a base to place the cursor before typing.'), 'info');
          return;
        }

        if (this.session.typingMode === 'overwrite' && cursor0 < seq.length) {
          this.session.applyOperation(
            { type: 'replace', start: cursor0 + 1, end: cursor0 + 1, sequence: upper },
            { cursorAfter: cursor0 + 1, selectionAfter: null, coalesceKey: 'type-ovr' }
          );
        } else {
          this.session.applyOperation(
            { type: 'insert', position: cursor0 + 1, sequence: upper },
            { cursorAfter: cursor0 + 1, selectionAfter: null, coalesceKey: 'type-ins' }
          );
        }
      } catch (error) {
        browser.showNotification?.(error.message, 'error');
      }
    }
  }

  closeContextMenu() {
    if (this._menuCleanup) {
      this._menuCleanup();
      this._menuCleanup = null;
    }
    this._activeMenu?.remove();
    this._activeMenu = null;
  }

  _showContextMenu(event, items) {
    this.closeContextMenu();
    const target = this.browser.sequenceEditing?.target();
    if (!items.length || !this.root?.body) return;

    const menu = this.root.createElement('div');
    menu.className = 'direct-edit-context-menu';
    menu.setAttribute('role', 'menu');

    for (const item of items) {
      if (item.separator) {
        const sep = this.root.createElement('div');
        sep.className = 'direct-edit-context-menu-separator';
        sep.setAttribute('role', 'separator');
        menu.append(sep);
        continue;
      }
      const btn = this.root.createElement('button');
      btn.type = 'button';
      btn.className = 'direct-edit-context-menu-item';
      btn.setAttribute('role', 'menuitem');
      btn.disabled = Boolean(item.disabled);
      btn.textContent = item.label;
      if (item.title) btn.title = item.title;
      btn.addEventListener('click', () => {
        this.closeContextMenu();
        if (target !== this.browser.sequenceEditing?.target()) {
          this.browser.showNotification?.(this._t('Selection changed. Try again.'), 'warning');
          return;
        }
        try {
          item.action?.();
        } catch (error) {
          this.browser.showNotification?.(error.message, 'error');
        }
      });
      menu.append(btn);
    }

    this.root.body.append(menu);
    const rect = menu.getBoundingClientRect?.() || { width: 220, height: 220 };
    const vw = typeof window !== 'undefined' ? window.innerWidth || 1200 : 1200;
    const vh = typeof window !== 'undefined' ? window.innerHeight || 800 : 800;
    const x = Math.max(6, Math.min(event.clientX || 12, vw - (rect.width || 220) - 8));
    const y = Math.max(6, Math.min(event.clientY || 12, vh - (rect.height || 220) - 8));
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;

    const onMouseDown = e => {
      if (!menu.contains(e.target)) this.closeContextMenu();
    };
    const onKeyDown = e => {
      if (e.key === 'Escape') this.closeContextMenu();
    };
    const onScroll = () => this.closeContextMenu();
    this.root.addEventListener('mousedown', onMouseDown, true);
    this.root.addEventListener('keydown', onKeyDown, true);
    if (typeof window !== 'undefined') window.addEventListener('scroll', onScroll, true);

    this._activeMenu = menu;
    this._menuCleanup = () => {
      this.root.removeEventListener('mousedown', onMouseDown, true);
      this.root.removeEventListener('keydown', onKeyDown, true);
      if (typeof window !== 'undefined') window.removeEventListener('scroll', onScroll, true);
    };
  }

  _buildBaseContextItems({ position0, selection, enzyme = null, cutPos = null }) {
    const browser = this.browser;
    const chr = browser?.currentChromosome;
    const check = this.session.canDirectEdit(chr);
    const Engine = SequenceDirectEditorController.getEngine();
    const seq = chr ? browser?.currentSequence?.[chr] || '' : '';
    const features = chr ? browser?.currentAnnotations?.[chr] || [] : [];
    const items = [];
    if (!this.session.isEditModeActive()) return browser.sequenceEditing?.context(position0, selection) || [];

    if (!check.allowed) {
      items.push({
        label: this._t('Direct editing disabled (> 100,000 bp)'),
        disabled: true,
      });
      return items;
    }

    const insertPos0 = Number.isInteger(position0)
      ? Math.max(0, Math.min(seq.length, position0))
      : (browser?.sequenceUtils?.getCursorPosition?.() ?? 0);

    if (enzyme && Number.isInteger(cutPos)) {
      items.push({
        label: this._t('Insert Sequence at {{enzyme}} ({{pos}} bp)…', {
          enzyme,
          pos: cutPos.toLocaleString(),
        }),
        action: () => this.openQuickSequenceDialog({ mode: 'insert', position0: cutPos - 1 }),
      });
      items.push({
        label: this._t('Edit Between {{enzyme}} and Another Site…', { enzyme }),
        action: () => this.openRestrictionSiteEditDialog({ preselectedEnzyme: enzyme, preselectedCutPos: cutPos }),
      });
      items.push({ separator: true });
    }

    items.push({
      label: this._t('Insert Sequence Here ({{pos}} bp)…', { pos: (insertPos0 + 1).toLocaleString() }),
      action: () => this.openQuickSequenceDialog({ mode: 'insert', position0: insertPos0 }),
    });
    items.push({
      label: this._t('Insert Reverse Complement…'),
      action: () => this.openQuickSequenceDialog({ mode: 'insert', position0: insertPos0, reverseComplement: true }),
    });

    if (selection) {
      items.push({ separator: true });
      items.push({
        label: this._t('Replace Selection ({{len}} bp)…', { len: selection.length.toLocaleString() }),
        action: () => this.openQuickSequenceDialog({ mode: 'replace', selection }),
      });
      items.push({
        label: this._t('Delete Selection ({{len}} bp)', { len: selection.length.toLocaleString() }),
        action: () => {
          const nextCursor = selection.wrapsOrigin ? 0 : Math.max(0, selection.start - 1);
          this.session.applyOperation(
            { type: 'delete', start: selection.start, end: selection.end, wrapsOrigin: selection.wrapsOrigin },
            { cursorAfter: nextCursor, selectionAfter: null }
          );
          this._selectionAnchor0 = null;
        },
      });
      items.push({ label: this._t('Copy'), action: () => void this.handleCopySelection() });
      items.push({ label: this._t('Cut'), action: () => void this.handleCutSelection() });
    }

    items.push({ separator: true });
    items.push({ label: this._t('Paste'), action: () => void this.handlePasteFromClipboard() });
    items.push({
      label: this._t('Paste Reverse Complement'),
      action: () => void this.handlePasteFromClipboard({ reverseComplement: true }),
    });

    const codonContexts =
      Number.isInteger(position0) && position0 >= 0 && position0 < seq.length
        ? Engine.findCodonContexts(seq, features, position0, { circular: check.isCircular })
        : [];
    if (codonContexts.length > 0) {
      const ctx = codonContexts[0];
      const aa3 = SequenceDirectEditorController.AMINO_ACID_LABELS[ctx.currentAminoAcid] || ctx.currentAminoAcid;
      items.push({ separator: true });
      items.push({
        label: this._t('Mutate Codon ({{name}}: {{aa}}{{idx}} {{codon}})…', {
          name: ctx.featureName,
          aa: aa3,
          idx: ctx.codonIndex1,
          codon: ctx.codingCodon,
        }),
        action: () => this.openMutateCodonDialog(position0),
      });
    }

    items.push({
      label: this._t('Delete / Replace Between Restriction Sites…'),
      action: () => this.openRestrictionSiteEditDialog(),
    });

    if (check.isCircular) {
      items.push({ separator: true });
      items.push({
        label: this._t('Set Origin Here ({{pos}} → 1 bp)', { pos: (insertPos0 + 1).toLocaleString() }),
        disabled: insertPos0 === 0,
        action: () => {
          this.session.applyOperation(
            { type: 'set_origin', position: insertPos0 + 1 },
            { cursorAfter: 0, selectionAfter: null, immediateRender: true }
          );
          this.browser?.showNotification?.(this._t('Plasmid origin rotated to position 1.'), 'success');
        },
      });
      items.push({
        label: this._t('Reverse Complement Plasmid'),
        action: () => {
          this.session.applyOperation(
            { type: 'reverse_complement_record' },
            { cursorAfter: 0, selectionAfter: null, immediateRender: true }
          );
          this.browser?.showNotification?.(this._t('Entire plasmid reverse-complemented.'), 'success');
        },
      });
    }

    if (selection && typeof browser?.showAddFeatureModal === 'function') {
      items.push({ separator: true });
      items.push({
        label: this._t('Create Annotation from Selection…'),
        action: () => browser.showAddFeatureModal(),
      });
    }

    return items;
  }

  handleSequenceContextMenu(event) {
    // Preserve existing primer right-click menu untouched.
    if (event.target?.closest?.('.primer-select-target')) return;
    if (!this.session.isEditModeActive() && !event.target?.closest?.('.sequence-bases span[data-position]')) return;

    const baseSpan = event.target?.closest?.('.sequence-bases span[data-position]');
    const pos0 = baseSpan ? Number(baseSpan.dataset.position) : this.browser?.sequenceUtils?.getCursorPosition?.();
    const position0 = Number.isInteger(pos0) && pos0 >= 0 ? pos0 : null;
    const selection = this._getActiveSelectionForEdit();

    const items = this._buildBaseContextItems({ position0, selection });
    if (!items.length) return;
    event.preventDefault();
    event.stopPropagation();
    if (position0 !== null && !selection) {
      this.browser?.sequenceUtils?.setCursorPosition?.(position0);
    }
    this._showContextMenu(event, items);
  }

  handlePlasmidContextMenu(event) {
    const pv = this.browser?.plasmidView;
    if (!pv || !pv.active || !pv.circular) return;

    const enzymeEl = event.target?.closest?.('[data-enzyme]');
    if (enzymeEl) {
      const enzymeName = enzymeEl.dataset.enzyme;
      const siteIdx = Number(enzymeEl.dataset.siteIndex || 0);
      const entry = pv.enzymes?.find(e => e.name === enzymeName);
      const site = entry?.sites?.[siteIdx] || entry?.sites?.[0];
      if (!site) return;
      event.preventDefault();
      event.stopPropagation();
      const items = this._buildBaseContextItems({
        position0: site.topCut0,
        selection: this._getActiveSelectionForEdit(),
        enzyme: enzymeName,
        cutPos: site.cutPos,
      });
      this._showContextMenu(event, items);
      return;
    }

    const onBackbone =
      event.target === pv.elements?.plasmidBackboneHit ||
      Boolean(event.target?.closest?.('#plasmidSelectionArc, #plasmidSelectionHalo'));
    if (!onBackbone) return;

    const offset = pv._pointerBaseOffset?.(event);
    const position0 = offset !== null && Number.isFinite(offset) ? Math.floor(offset) : null;
    event.preventDefault();
    event.stopPropagation();
    if (position0 !== null && !this._getActiveSelectionForEdit()) {
      this.browser?.sequenceUtils?.setCursorPosition?.(position0);
    }
    const items = this._buildBaseContextItems({
      position0,
      selection: this._getActiveSelectionForEdit(),
    });
    this._showContextMenu(event, items);
  }

  _openDialog(dialog) {
    const target = this.browser.sequenceEditing?.target();
    dialog.addEventListener('click', e => {
      if (e.target.closest('.btn-primary') && target !== this.browser.sequenceEditing?.target()) {
        e.stopImmediatePropagation();
        this._closeDialog(dialog);
        this.browser.showNotification?.(this._t('Selection changed. Try again.'), 'warning');
      }
    }, true);
    this.root.body.append(dialog);
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    return dialog;
  }

  _closeDialog(dialog) {
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    else dialog.removeAttribute('open');
    dialog.remove();
  }

  openQuickSequenceDialog({ draft = '', mode = 'insert', position0 = 0, selection = null, reverseComplement = false } = {}) {
    const Engine = SequenceDirectEditorController.getEngine();
    const dialog = this.root.createElement('dialog');
    dialog.className = 'direct-edit-dialog direct-edit-quick-dialog';

    const title = this.root.createElement('h3');
    title.textContent =
      mode === 'replace'
        ? this._t('Replace Selection ({{len}} bp)', { len: selection?.length?.toLocaleString() || 0 })
        : this._t('Insert Sequence at {{pos}} bp', { pos: (position0 + 1).toLocaleString() });

    const label = this.root.createElement('label');
    label.textContent = this._t('DNA or FASTA sequence');
    const textarea = this.root.createElement('textarea');
    textarea.rows = 4;
    textarea.placeholder = 'ATGC...';
    label.append(textarea);

    const rcWrap = this.root.createElement('label');
    rcWrap.className = 'direct-edit-checkbox-row';
    const rcCheck = this.root.createElement('input');
    rcCheck.type = 'checkbox';
    rcCheck.checked = Boolean(reverseComplement);
    rcWrap.append(rcCheck, this.root.createTextNode(this._t('Reverse complement before applying')));

    const status = this.root.createElement('p');
    status.className = 'direct-edit-validation-text';

    const applyBtn = this.root.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'btn btn-primary';
    applyBtn.textContent = this._t(draft ? 'Add to Edit Queue' : 'Apply immediately');
    applyBtn.disabled = true;

    const updateValidation = () => {
      try {
        const cleaned = Engine.normalizeSequence(textarea.value, {
          allowIupac: this.session.allowIupac,
          allowEmpty: false,
        });
        const delta = mode === 'replace' && selection ? cleaned.length - selection.length : cleaned.length;
        status.textContent = `${cleaned.length.toLocaleString()} bp (${delta >= 0 ? '+' : ''}${delta.toLocaleString()} bp)`;
        status.classList.remove('is-error');
        applyBtn.disabled = false;
      } catch (error) {
        status.textContent = textarea.value.trim() ? error.message : '';
        status.classList.add('is-error');
        applyBtn.disabled = true;
      }
    };
    textarea.addEventListener('input', updateValidation);

    const cancelBtn = this.root.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-secondary';
    cancelBtn.textContent = this._t('Cancel');
    cancelBtn.onclick = () => this._closeDialog(dialog);

    applyBtn.onclick = () => {
      try {
        const cleaned = Engine.normalizeSequence(textarea.value, {
          allowIupac: this.session.allowIupac,
          allowEmpty: false,
        });
        if (draft) {
          const manager = this.browser.actionManager;
          if (!manager) throw new Error(this.browser.sequenceEditing.queueUnavailable());
          const chr = this.browser.currentChromosome;
          if (selection) {
            if (!manager.requireLinearSelection(selection, 'Replace')) return;
            manager.addAction(manager.ACTION_TYPES.REPLACE_SEQUENCE, chr + ':' + selection.start + '-' + selection.end,
              'Replace selection', { ...selection, sequence: rcCheck.checked ? Engine.reverseComplement(cleaned) : cleaned });
          } else manager.createInsertAction(chr, position0, cleaned, { reverseComplement: rcCheck.checked });
          this._closeDialog(dialog);
          return;
        }
        if (mode === 'replace' && selection) {
          const nextCursor = selection.wrapsOrigin ? cleaned.length : selection.start - 1 + cleaned.length;
          this.session.applyOperation(
            {
              type: 'replace',
              start: selection.start,
              end: selection.end,
              sequence: cleaned,
              wrapsOrigin: selection.wrapsOrigin,
              reverseComplement: rcCheck.checked,
            },
            { cursorAfter: nextCursor, selectionAfter: null }
          );
          this._selectionAnchor0 = null;
        } else {
          this.session.applyOperation(
            {
              type: 'insert',
              position: position0 + 1,
              sequence: cleaned,
              reverseComplement: rcCheck.checked,
            },
            { cursorAfter: position0 + cleaned.length, selectionAfter: null }
          );
        }
        this._closeDialog(dialog);
      } catch (error) {
        status.textContent = error.message;
        status.classList.add('is-error');
      }
    };

    const actions = this.root.createElement('div');
    actions.className = 'direct-edit-dialog-actions';
    actions.append(cancelBtn, applyBtn);
    dialog.append(title, label, rcWrap, status, actions);
    this._openDialog(dialog);
    textarea.value = draft;
    updateValidation();
    textarea.focus();
    return dialog;
  }

  /**
   * Phase 4: CDS-aware Mutate Codon / Amino Acid modal with live enzyme site delta preview.
   */
  openMutateCodonDialog(position0) {
    const Engine = SequenceDirectEditorController.getEngine();
    const browser = this.browser;
    const chr = browser?.currentChromosome;
    const seq = chr ? browser?.currentSequence?.[chr] || '' : '';
    const features = chr ? browser?.currentAnnotations?.[chr] || [] : [];
    const circular = this.session.isCircular(chr);
    const contexts = Engine.findCodonContexts(seq, features, position0, { circular });
    if (!contexts.length) {
      browser?.showNotification?.(this._t('Selected position is not inside an annotated CDS.'), 'info');
      return null;
    }

    const mapEngine = SequenceDirectEditorController.getMapEngine();
    const enzymeDb = SequenceDirectEditorController.getEnzymeDb(browser);

    const dialog = this.root.createElement('dialog');
    dialog.className = 'direct-edit-dialog direct-edit-codon-dialog';
    dialog.id = 'directEditMutateCodonDialog';

    const title = this.root.createElement('h3');
    title.textContent = this._t('Mutate Codon / Amino Acid');

    const cdsRow = this.root.createElement('div');
    cdsRow.className = 'direct-edit-form-row';
    const cdsSelect = this.root.createElement('select');
    cdsSelect.className = 'direct-edit-select';
    contexts.forEach((ctx, i) => {
      const opt = this.root.createElement('option');
      opt.value = String(i);
      const aa3 = SequenceDirectEditorController.AMINO_ACID_LABELS[ctx.currentAminoAcid] || ctx.currentAminoAcid;
      opt.textContent = `${ctx.featureName} (${ctx.strand}) · ${aa3}${ctx.codonIndex1} (${ctx.codingCodon}) · Table ${ctx.tableId}`;
      cdsSelect.append(opt);
    });
    if (contexts.length > 1) {
      const lbl = this.root.createElement('label');
      lbl.textContent = this._t('Target CDS');
      cdsRow.append(lbl, cdsSelect);
    }

    const summary = this.root.createElement('p');
    summary.className = 'direct-edit-codon-summary';

    const aaSelectRow = this.root.createElement('div');
    aaSelectRow.className = 'direct-edit-form-row';
    const aaLabel = this.root.createElement('label');
    aaLabel.textContent = this._t('Target amino acid');
    const aaSelect = this.root.createElement('select');
    aaSelect.className = 'direct-edit-select';
    aaSelectRow.append(aaLabel, aaSelect);

    const codonList = this.root.createElement('div');
    codonList.className = 'direct-edit-codon-list';

    const cancelBtn = this.root.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-secondary';
    cancelBtn.textContent = this._t('Cancel');
    cancelBtn.onclick = () => this._closeDialog(dialog);

    const applyBtn = this.root.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'btn btn-primary';
    applyBtn.textContent = this._t('Apply Mutation');
    applyBtn.disabled = true;

    let activeCtx = contexts[0];
    let selectedCodon = null;

    const renderCodons = () => {
      const aa = aaSelect.value;
      const codons = activeCtx.synonymousGroups[aa] || [];
      codonList.replaceChildren();
      selectedCodon = null;
      applyBtn.disabled = true;

      for (const codon of codons) {
        const preview = Engine.previewCodonMutation(seq, activeCtx, codon, { circular, mapEngine, enzymeDb });
        const row = this.root.createElement('label');
        row.className = 'direct-edit-codon-row';
        const radio = this.root.createElement('input');
        radio.type = 'radio';
        radio.name = 'directEditTargetCodon';
        radio.value = codon;
        radio.addEventListener('change', () => {
          selectedCodon = { codon, preview };
          applyBtn.disabled = codon === activeCtx.codingCodon;
        });

        const code = this.root.createElement('code');
        code.textContent = codon;

        const clsBadge = this.root.createElement('span');
        clsBadge.className = `direct-edit-badge is-${preview.mutationClass}`;
        clsBadge.textContent =
          preview.mutationClass === 'unchanged'
            ? this._t('Current')
            : preview.mutationClass === 'synonymous'
              ? this._t('Silent')
              : preview.mutationClass === 'nonsense'
                ? this._t('Stop')
                : preview.mutationClass === 'readthrough'
                  ? this._t('Readthrough')
                  : preview.mutationClass === 'start_lost'
                    ? this._t('Start lost')
                    : preview.mutationClass === 'start_changed'
                      ? this._t('New start')
                      : this._t('Missense');

        const enzymeSpan = this.root.createElement('span');
        enzymeSpan.className = 'direct-edit-enzyme-delta';
        const parts = [];
        if (preview.gainedEnzymes.length) parts.push(`+${preview.gainedEnzymes.slice(0, 4).join(', +')}`);
        if (preview.lostEnzymes.length) parts.push(`-${preview.lostEnzymes.slice(0, 4).join(', -')}`);
        enzymeSpan.textContent = parts.length ? parts.join(' · ') : this._t('No site change');

        row.append(radio, code, clsBadge, enzymeSpan);
        codonList.append(row);
      }
    };

    const populateAminoAcids = () => {
      activeCtx = contexts[Number(cdsSelect.value) || 0];
      const curAa3 = SequenceDirectEditorController.AMINO_ACID_LABELS[activeCtx.currentAminoAcid] || activeCtx.currentAminoAcid;
      summary.textContent = this._t(
        '{{name}} ({{strand}}) · Codon #{{idx}}/{{total}} at {{coords}} · {{aa}} ({{codon}}) · {{table}}',
        {
          name: activeCtx.featureName,
          strand: activeCtx.strand,
          idx: activeCtx.codonIndex1,
          total: activeCtx.totalCodons,
          coords: activeCtx.genomicPositions1.join(', '),
          aa: curAa3,
          codon: activeCtx.codingCodon,
          table: activeCtx.tableName,
        }
      );

      aaSelect.replaceChildren();
      const ordered = [
        activeCtx.currentAminoAcid,
        ...Object.keys(activeCtx.synonymousGroups)
          .filter(aa => aa !== activeCtx.currentAminoAcid)
          .sort(),
      ];
      for (const aa of ordered) {
        const opt = this.root.createElement('option');
        opt.value = aa;
        const aa3 = SequenceDirectEditorController.AMINO_ACID_LABELS[aa] || aa;
        opt.textContent =
          aa === activeCtx.currentAminoAcid
            ? `${aa3} (${aa}) — ${this._t('Synonymous / Silent')}`
            : `${aa3} (${aa})`;
        aaSelect.append(opt);
      }
      aaSelect.value = activeCtx.currentAminoAcid;
      renderCodons();
    };

    cdsSelect.addEventListener('change', populateAminoAcids);
    aaSelect.addEventListener('change', renderCodons);

    applyBtn.onclick = () => {
      if (!selectedCodon || selectedCodon.codon === activeCtx.codingCodon) return;
      const { preview } = selectedCodon;
      if (preview.isContiguous) {
        this.session.applyOperation(
          {
            type: 'replace',
            start: preview.genomicStart1,
            end: preview.genomicEnd1,
            sequence: preview.genomicReplacement,
          },
          { cursorAfter: preview.genomicStart1 - 1, selectionAfter: null, immediateRender: true }
        );
      } else {
        // Split / cross-origin codon: apply all 3 single-base edits coalesced into one Undo step.
        const coalesceKey = `codon-${Date.now()}`;
        preview.replacements.forEach((rep, idx) => {
          this.session.applyOperation(
            { type: 'replace', start: rep.position1, end: rep.position1, sequence: rep.base },
            {
              cursorAfter: rep.position1 - 1,
              selectionAfter: null,
              coalesceKey,
              immediateRender: idx === preview.replacements.length - 1,
            }
          );
        });
      }
      browser?.showNotification?.(
        this._t('Mutated {{name}} codon {{idx}}: {{from}} → {{to}}', {
          name: activeCtx.featureName,
          idx: activeCtx.codonIndex1,
          from: activeCtx.codingCodon,
          to: selectedCodon.codon,
        }),
        'success'
      );
      this._closeDialog(dialog);
    };

    const actions = this.root.createElement('div');
    actions.className = 'direct-edit-dialog-actions';
    actions.append(cancelBtn, applyBtn);
    dialog.append(title, ...(contexts.length > 1 ? [cdsRow] : []), summary, aaSelectRow, codonList, actions);
    populateAminoAcids();
    this._openDialog(dialog);
    return dialog;
  }

  /**
   * Phase 4: Delete or replace DNA fragment between two restriction enzyme cut sites.
   */
  openRestrictionSiteEditDialog({ preselectedEnzyme = null, preselectedCutPos = null } = {}) {
    const Engine = SequenceDirectEditorController.getEngine();
    const mapEngine = SequenceDirectEditorController.getMapEngine();
    const browser = this.browser;
    const chr = browser?.currentChromosome;
    const seq = chr ? browser?.currentSequence?.[chr] || '' : '';
    const circular = this.session.isCircular(chr);
    const enzymeDb = SequenceDirectEditorController.getEnzymeDb(browser);

    if (!seq || !mapEngine || !enzymeDb) {
      browser?.showNotification?.(this._t('Restriction enzyme database is unavailable.'), 'error');
      return null;
    }

    const scanned = mapEngine.findCircularRestrictionSites(seq, {
      enzymeDb,
      preset: 'nonredundant-commercial',
      maxCuts: 10,
      minRecognitionLength: 4,
      hideDegenerate: true,
    });

    const siteOptions = [];
    for (const entry of scanned) {
      for (const site of entry.sites) {
        if (!circular && site.wrapsOrigin) continue;
        siteOptions.push({
          key: `${entry.name}@${site.cutPos}`,
          enzyme: entry.name,
          cutPos: site.cutPos,
          topCut0: site.topCut0,
          overhangType: entry.overhangType,
          label: `${entry.name} @ ${site.cutPos.toLocaleString()} bp (${entry.overhangType === 'blunt' ? 'Blunt' : entry.overhangType === "3'_overhang" ? '3′' : '5′'})`,
        });
      }
    }
    siteOptions.sort((a, b) => a.topCut0 - b.topCut0 || a.enzyme.localeCompare(b.enzyme));

    if (siteOptions.length < 2) {
      browser?.showNotification?.(this._t('At least two restriction sites are required for this operation.'), 'info');
      return null;
    }

    const dialog = this.root.createElement('dialog');
    dialog.className = 'direct-edit-dialog direct-edit-site-dialog';
    dialog.id = 'directEditRestrictionDialog';

    const title = this.root.createElement('h3');
    title.textContent = this._t('Delete / Replace Between Restriction Sites');

    const site1Select = this.root.createElement('select');
    site1Select.className = 'direct-edit-select';
    const site2Select = this.root.createElement('select');
    site2Select.className = 'direct-edit-select';

    for (const [idx, optData] of siteOptions.entries()) {
      const o1 = this.root.createElement('option');
      o1.value = String(idx);
      o1.textContent = optData.label;
      site1Select.append(o1);
      site2Select.append(o1.cloneNode(true));
    }

    let initialIdx1 = 0;
    if (preselectedEnzyme && Number.isInteger(preselectedCutPos)) {
      const found = siteOptions.findIndex(s => s.enzyme === preselectedEnzyme && s.cutPos === preselectedCutPos);
      if (found >= 0) initialIdx1 = found;
    }
    site1Select.value = String(initialIdx1);
    const initialCut0 = siteOptions[initialIdx1].topCut0;
    const distinctIdx2 = siteOptions.findIndex((s, i) => i !== initialIdx1 && s.topCut0 !== initialCut0);
    site2Select.value = String(distinctIdx2 >= 0 ? distinctIdx2 : (initialIdx1 + 1) % siteOptions.length);

    const row1 = this.root.createElement('label');
    row1.className = 'direct-edit-form-row';
    row1.append(this.root.createTextNode(this._t('Site 1')), site1Select);

    const row2 = this.root.createElement('label');
    row2.className = 'direct-edit-form-row';
    row2.append(this.root.createTextNode(this._t('Site 2')), site2Select);

    const arcGroup = this.root.createElement('div');
    arcGroup.className = 'direct-edit-arc-toggle';
    const arcForwardLabel = this.root.createElement('label');
    const arcForward = this.root.createElement('input');
    arcForward.type = 'radio';
    arcForward.name = 'directEditArc';
    arcForward.value = 'forward';
    arcForward.checked = true;
    const arcForwardText = this.root.createElement('span');
    arcForwardLabel.append(arcForward, arcForwardText);

    const arcReverseLabel = this.root.createElement('label');
    const arcReverse = this.root.createElement('input');
    arcReverse.type = 'radio';
    arcReverse.name = 'directEditArc';
    arcReverse.value = 'reverse';
    const arcReverseText = this.root.createElement('span');
    arcReverseLabel.append(arcReverse, arcReverseText);
    arcGroup.append(arcForwardLabel);
    if (circular) arcGroup.append(arcReverseLabel);

    const modeSelect = this.root.createElement('select');
    modeSelect.className = 'direct-edit-select';
    const delOpt = this.root.createElement('option');
    delOpt.value = 'delete';
    delOpt.textContent = this._t('Delete Fragment');
    const repOpt = this.root.createElement('option');
    repOpt.value = 'replace';
    repOpt.textContent = this._t('Replace Fragment');
    modeSelect.append(delOpt, repOpt);

    const modeRow = this.root.createElement('label');
    modeRow.className = 'direct-edit-form-row';
    modeRow.append(this.root.createTextNode(this._t('Operation')), modeSelect);

    const insertWrap = this.root.createElement('div');
    insertWrap.hidden = true;
    const insertTextarea = this.root.createElement('textarea');
    insertTextarea.rows = 3;
    insertTextarea.placeholder = 'ATGC...';
    const rcLabel = this.root.createElement('label');
    rcLabel.className = 'direct-edit-checkbox-row';
    const rcCheck = this.root.createElement('input');
    rcCheck.type = 'checkbox';
    rcLabel.append(rcCheck, this.root.createTextNode(this._t('Reverse complement insert')));
    insertWrap.append(insertTextarea, rcLabel);

    const previewText = this.root.createElement('p');
    previewText.className = 'direct-edit-validation-text';

    const cancelBtn = this.root.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-secondary';
    cancelBtn.textContent = this._t('Cancel');
    cancelBtn.onclick = () => this._closeDialog(dialog);

    const applyBtn = this.root.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'btn btn-primary';
    applyBtn.textContent = this._t('Apply Edit');

    let computedRange = null;
    const updatePreview = () => {
      insertWrap.hidden = modeSelect.value !== 'replace';
      const s1 = siteOptions[Number(site1Select.value)];
      const s2 = siteOptions[Number(site2Select.value)];
      if (!s1 || !s2) {
        computedRange = null;
        applyBtn.disabled = true;
        return;
      }
      try {
        const fwd = Engine.computeInterSiteRange(seq.length, s1.topCut0, s2.topCut0, { circular, arc: 'forward' });
        arcForwardText.textContent = `Arc A: ${s1.enzyme} → ${s2.enzyme} (${fwd.start.toLocaleString()}..${fwd.end.toLocaleString()}${fwd.wrapsOrigin ? ' ↻' : ''}, ${fwd.length.toLocaleString()} bp)`;
        let chosen = fwd;
        if (circular) {
          const rev = Engine.computeInterSiteRange(seq.length, s1.topCut0, s2.topCut0, { circular, arc: 'reverse' });
          arcReverseText.textContent = `Arc B: ${s2.enzyme} → ${s1.enzyme} (${rev.start.toLocaleString()}..${rev.end.toLocaleString()}${rev.wrapsOrigin ? ' ↻' : ''}, ${rev.length.toLocaleString()} bp)`;
          if (arcReverse.checked) chosen = rev;
        }
        computedRange = chosen;
        let replacementLen = 0;
        if (modeSelect.value === 'replace') {
          const cleaned = Engine.normalizeSequence(insertTextarea.value, {
            allowIupac: this.session.allowIupac,
            allowEmpty: false,
          });
          replacementLen = cleaned.length;
        }
        const nextLen = seq.length - chosen.length + replacementLen;
        if (circular && nextLen < 1) {
          throw new Error(this._t('Cannot delete the entire circular plasmid.'));
        }
        const delta = nextLen - seq.length;
        previewText.textContent = `${seq.length.toLocaleString()} bp → ${nextLen.toLocaleString()} bp (${delta >= 0 ? '+' : ''}${delta.toLocaleString()} bp)`;
        previewText.classList.remove('is-error');
        applyBtn.disabled = false;
      } catch (error) {
        computedRange = null;
        previewText.textContent = error.message;
        previewText.classList.add('is-error');
        applyBtn.disabled = true;
      }
    };

    for (const control of [site1Select, site2Select, arcForward, arcReverse, modeSelect, insertTextarea]) {
      control.addEventListener('change', updatePreview);
      control.addEventListener('input', updatePreview);
    }

    applyBtn.onclick = () => {
      if (!computedRange) return;
      try {
        if (modeSelect.value === 'replace') {
          const cleaned = Engine.normalizeSequence(insertTextarea.value, {
            allowIupac: this.session.allowIupac,
            allowEmpty: false,
          });
          this.session.applyOperation(
            {
              type: 'replace',
              start: computedRange.start,
              end: computedRange.end,
              sequence: cleaned,
              wrapsOrigin: computedRange.wrapsOrigin,
              reverseComplement: rcCheck.checked,
            },
            { cursorAfter: computedRange.wrapsOrigin ? cleaned.length : computedRange.start - 1 + cleaned.length, selectionAfter: null, immediateRender: true }
          );
        } else {
          this.session.applyOperation(
            {
              type: 'delete',
              start: computedRange.start,
              end: computedRange.end,
              wrapsOrigin: computedRange.wrapsOrigin,
            },
            { cursorAfter: computedRange.wrapsOrigin ? 0 : Math.max(0, computedRange.start - 1), selectionAfter: null, immediateRender: true }
          );
        }
        this._closeDialog(dialog);
      } catch (error) {
        previewText.textContent = error.message;
        previewText.classList.add('is-error');
      }
    };

    const actions = this.root.createElement('div');
    actions.className = 'direct-edit-dialog-actions';
    actions.append(cancelBtn, applyBtn);
    dialog.append(title, row1, row2, arcGroup, modeRow, insertWrap, previewText, actions);
    updatePreview();
    this._openDialog(dialog);
    return dialog;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = SequenceDirectEditorController;
}
if (typeof window !== 'undefined') {
  window.SequenceDirectEditorController = SequenceDirectEditorController;
}

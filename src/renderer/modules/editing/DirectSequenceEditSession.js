'use strict';
/* global SequenceEditEngine */
const editFormats =
  typeof module !== 'undefined' && module.exports
    ? require('../../../shared/genome-file-formats')
    : globalThis.genomeFileFormats;

/**
 * Manages in-memory direct sequence editing sessions across both Plasmid View
 * and Linear Genome View. Keeps source files untouched unless the user explicitly
 * completes the two-step confirmed Save Overwrite flow.
 */
class DirectSequenceEditSession {
  static MAX_DIRECT_EDIT_LENGTH = 100_000;
  static MAX_UNDO_STEPS = 100;
  static COALESCE_WINDOW_MS = 500;
  static RENDER_DEBOUNCE_MS = 140;

  static getEngine() {
    if (typeof SequenceEditEngine !== 'undefined') return SequenceEditEngine;
    if (typeof window !== 'undefined' && window.SequenceEditEngine) return window.SequenceEditEngine;
    if (typeof require === 'function') return require('./SequenceEditEngine');
    throw new Error('SequenceEditEngine is not loaded');
  }

  constructor(genomeBrowser) {
    this.browser = genomeBrowser;
    this.records = new Map();
    this.revision = 0;
    this.shiftedReferences = new Set();
    this.saving = false;
    this.editMode = false;
    this.queueMode = false;
    this.typingMode = 'insert'; // 'insert' | 'overwrite'
    this.showDiffOverlay = true;
    this.allowIupac = false;
    this.richClipboard = null;
    this.listeners = new Set();
    this._renderTimer = null;
    this._pendingRenderChromosome = null;
  }

  _t(text, values) {
    if (typeof window !== 'undefined' && window.i18nManager?.copy) {
      return window.i18nManager.copy(text, values);
    }
    if (!values) return text;
    return text.replace(/\{\{(\w+)\}\}/g, (_, k) => (values[k] !== undefined ? String(values[k]) : ''));
  }

  subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notifyListeners(event = {}) {
    for (const listener of this.listeners) {
      try {
        listener(event, this);
      } catch (error) {
        console.error('DirectSequenceEditSession listener error:', error);
      }
    }
  }

  getRecordKey(chromosome = this.browser?.currentChromosome) {
    const loadId = this.browser?.genomeLoadId || 'session';
    return `${loadId}::${chromosome || ''}`;
  }

  getRecord(chromosome = this.browser?.currentChromosome) {
    if (!chromosome) return null;
    return this.records.get(this.getRecordKey(chromosome)) || null;
  }

  ensureRecord(chromosome = this.browser?.currentChromosome) {
    if (!chromosome) return null;
    const key = this.getRecordKey(chromosome);
    let rec = this.records.get(key);
    if (!rec) {
      const Engine = DirectSequenceEditSession.getEngine();
      const seq = this.browser?.currentSequence?.[chromosome] || '';
      const annotations = this.browser?.currentAnnotations?.[chromosome] || [];
      const sourceFeatures = this.browser?.sourceFeatures?.[chromosome] || {};
      rec = {
        chromosome,
        key,
        baseSequence: seq,
        baseAnnotations: Engine.cloneFeatures(annotations),
        baseSourceFeatures: Engine.cloneSourceFeatures(sourceFeatures),
        baseLength: seq.length,
        baseSha256: this.browser?.loadedGenomeSourceSha256 || null,
        operations: [],
        undoStack: [],
        redoStack: [],
        diffSpans: [],
        editCount: 0,
        lastEditTimestamp: 0,
        lastCoalesceKey: null,
      };
      this.records.set(key, rec);
    }
    return rec;
  }

  isCircular(chromosome = this.browser?.currentChromosome) {
    return Boolean(this.browser?.sourceFeatures?.[chromosome]?.topology === 'circular');
  }

  referenceCoordinatesChanged(chromosome) {
    if (this.shiftedReferences.has(chromosome)) return true;
    const rec = this.getRecord(chromosome);
    return Boolean(
      rec &&
      this.isDirty(chromosome) &&
      rec.operations.some(
        op => op.type !== 'replace' || op.wrapsOrigin || op.end - op.start + 1 !== op.sequence?.length
      )
    );
  }

  getExternalReferenceTracks(chromosome = this.browser?.currentChromosome) {
    const browser = this.browser;
    const types = [];
    if (browser?.currentReads?.[chromosome]?.length > 0 || browser?.readsManager?.bamReader) {
      types.push('Reads');
    }
    if (browser?.currentVariants?.[chromosome]?.length > 0) {
      types.push('Variants');
    }
    if (browser?.currentWIGTracks && Object.keys(browser.currentWIGTracks).length > 0) {
      types.push('WIG');
    }
    if (browser?.blastManager?.results?.length > 0) {
      types.push('BLAST');
    }
    return { hasAny: types.length > 0, types };
  }

  canDirectEdit(chromosome = this.browser?.currentChromosome) {
    const seq = chromosome ? this.browser?.currentSequence?.[chromosome] : null;
    if (typeof seq !== 'string' || seq.length === 0) {
      return {
        allowed: false,
        reason: 'no_sequence',
        length: 0,
        maxLength: DirectSequenceEditSession.MAX_DIRECT_EDIT_LENGTH,
        isCircular: false,
        hasReferenceTracks: false,
      };
    }
    const maxLength = DirectSequenceEditSession.MAX_DIRECT_EDIT_LENGTH;
    const isCircular = this.isCircular(chromosome);
    const refTracks = this.getExternalReferenceTracks(chromosome);
    if (seq.length > maxLength) {
      return {
        allowed: false,
        reason: 'exceeds_max_length',
        length: seq.length,
        maxLength,
        isCircular,
        hasReferenceTracks: refTracks.hasAny,
        referenceTrackTypes: refTracks.types,
      };
    }
    return {
      allowed: true,
      reason: null,
      length: seq.length,
      maxLength,
      isCircular,
      hasReferenceTracks: refTracks.hasAny,
      referenceTrackTypes: refTracks.types,
    };
  }

  isEditModeActive() {
    if (!this.editMode) return false;
    return this.canDirectEdit(this.browser?.currentChromosome).allowed;
  }

  getCursorMode() {
    return this.isEditModeActive() ? this.typingMode : 'insert';
  }

  isDirty(chromosome = this.browser?.currentChromosome) {
    const rec = this.getRecord(chromosome);
    if (!rec) return false;
    const currentSeq = this.browser?.currentSequence?.[chromosome];
    return (
      rec.operations.length > 0 &&
      (currentSeq !== rec.baseSequence ||
        JSON.stringify(this.browser.currentAnnotations?.[chromosome] || []) !== JSON.stringify(rec.baseAnnotations) ||
        JSON.stringify(this.browser.sourceFeatures?.[chromosome] || {}) !== JSON.stringify(rec.baseSourceFeatures))
    );
  }

  hasAnyUnsavedEdits() {
    for (const rec of this.records.values()) {
      if (this.isDirty(rec.chromosome)) return true;
    }
    return false;
  }

  getDiffSpans(chromosome = this.browser?.currentChromosome) {
    if (!this.showDiffOverlay) return [];
    const rec = this.getRecord(chromosome);
    if (!rec || !this.isDirty(chromosome)) return [];
    return rec.diffSpans;
  }

  getDiffRenderKey(chromosome = this.browser?.currentChromosome) {
    if (!this.showDiffOverlay) return '';
    const rec = this.getRecord(chromosome);
    if (!rec || !this.isDirty(chromosome) || !rec.diffSpans.length) return '';
    return rec.diffSpans.map(s => `${s.kind}:${s.start1}-${s.end1}`).join('|');
  }

  getStatusSummary(chromosome = this.browser?.currentChromosome) {
    const eligibility = this.canDirectEdit(chromosome);
    const rec = this.getRecord(chromosome);
    const currentSeq = chromosome ? this.browser?.currentSequence?.[chromosome] || '' : '';
    const dirty = this.isDirty(chromosome);
    const lengthDelta = dirty && rec ? currentSeq.length - rec.baseLength : 0;
    return {
      available: eligibility.allowed,
      unavailableReason: eligibility.reason,
      active: this.editMode && eligibility.allowed,
      dirty,
      editCount: rec?.editCount || 0,
      undoCount: rec?.undoStack.length || 0,
      redoCount: rec?.redoStack.length || 0,
      lengthDelta,
      baseLength: rec?.baseLength ?? currentSeq.length,
      currentLength: currentSeq.length,
      typingMode: this.typingMode,
      showDiffOverlay: this.showDiffOverlay,
      isCircular: eligibility.isCircular,
      hasReferenceTracks: eligibility.hasReferenceTracks,
      referenceTrackTypes: eligibility.referenceTrackTypes || [],
    };
  }

  setEditMode(enabled, { interactive = true } = {}) {
    const browser = this.browser;
    const chromosome = browser?.currentChromosome;
    if (this.busy()) return false;
    if (!enabled) this.queueMode = false;
    if (!enabled) {
      this.editMode = false;
      browser?.sequenceUtils?.renderCursor?.();
      browser?.actionManager?.notifyActionsTrackUpdate?.();
      this.notifyListeners({ type: 'edit-mode', enabled: false });
      return false;
    }

    const check = this.canDirectEdit(chromosome);
    if (!check.allowed) {
      if (interactive) {
        const msg =
          check.reason === 'exceeds_max_length'
            ? this._t(
                'Direct editing is limited to sequences up to {{max}} bp. Use the Sequence Editing queue for large genomes.',
                { max: check.maxLength.toLocaleString() }
              )
            : this._t('Load a sequence before enabling direct editing.');
        browser?.showNotification?.(msg, 'info');
      }
      return false;
    }

    const pending = browser.actionManager?.actions?.filter(a => a.status === 'pending').length || 0;
    if (
      pending &&
      interactive &&
      !confirm(this._t('Suspend the queue and start immediate editing? All steps will be kept.'))
    ) {
      return false;
    }
    this.queueMode = false;
    this.ensureRecord(chromosome);
    this.editMode = true;
    browser?.actionManager?.notifyActionsTrackUpdate?.();

    if (check.hasReferenceTracks && interactive) {
      browser?.showNotification?.(
        this._t(
          'External reference-aligned tracks ({{tracks}}) are loaded. Edits will not modify original track files.',
          { tracks: check.referenceTrackTypes.join(', ') }
        ),
        'info'
      );
    }

    browser?.sequenceUtils?.renderCursor?.();
    this.notifyListeners({ type: 'edit-mode', enabled: true });
    return true;
  }

  setTypingMode(mode) {
    const next = mode === 'overwrite' ? 'overwrite' : 'insert';
    if (this.typingMode === next) return next;
    this.typingMode = next;
    this.browser?.sequenceUtils?.renderCursor?.();
    this.notifyListeners({ type: 'typing-mode', mode: next });
    return next;
  }

  toggleTypingMode() {
    return this.setTypingMode(this.typingMode === 'insert' ? 'overwrite' : 'insert');
  }

  setShowDiffOverlay(show) {
    const next = Boolean(show);
    if (this.showDiffOverlay === next) return next;
    this.showDiffOverlay = next;
    const chr = this.browser?.currentChromosome;
    const seq = chr ? this.browser?.currentSequence?.[chr] : null;
    this.browser?.sequenceUtils?.clearRenderCache?.();
    if (chr && typeof seq === 'string') {
      this._refreshSequencePanelNow(chr, seq);
    }
    this.browser?.plasmidView?.renderUnsavedDiffOverlay?.();
    this.notifyListeners({ type: 'diff-toggle', show: next });
    return next;
  }

  _createExporter() {
    const browser = this.browser;
    const ExporterClass =
      browser?.exportManager?.getGenBankExporter?.() || DirectSequenceEditSession.getEngine().getGenBankExporterClass();
    return ExporterClass ? new ExporterClass(browser) : null;
  }

  _cloneSelection(selection) {
    if (!selection) return null;
    return JSON.parse(JSON.stringify(selection));
  }

  applyOperation(
    operation,
    {
      chromosome = this.browser?.currentChromosome,
      cursorBefore = null,
      selectionBefore = null,
      cursorAfter = null,
      selectionAfter = null,
      coalesceKey = null,
      immediateRender = false,
      allowIupac = this.allowIupac,
    } = {}
  ) {
    if (!this.isEditModeActive() || chromosome !== this.browser.currentChromosome || this.busy()) {
      throw new Error('Immediate editing is inactive or the document is busy.');
    }
    const check = this.canDirectEdit(chromosome);
    if (!check.allowed) {
      throw new Error(
        check.reason === 'exceeds_max_length'
          ? `Sequence exceeds direct editing limit (${check.maxLength.toLocaleString()} bp).`
          : 'No editable sequence loaded.'
      );
    }

    const Engine = DirectSequenceEditSession.getEngine();
    const rec = this.ensureRecord(chromosome);
    const previous = rec.operations.length ? rec.undoStack.at(-1) || rec.historyBoundary : null;
    if (rec.operations.length && !this.historyMatches(previous, 'after', chromosome)) {
      throw new Error('Record changed outside the editor. Save a copy first.');
    }
    const currentSeq = this.browser.currentSequence[chromosome];
    const currentAnnotations = this.browser.currentAnnotations?.[chromosome] || [];
    const currentSourceFeatures = this.browser.sourceFeatures?.[chromosome] || {};
    const circular = this.isCircular(chromosome);
    const exporter = this._createExporter();

    const effectiveCursorBefore =
      cursorBefore !== null ? cursorBefore : (this.browser.sequenceUtils?.getCursorPosition?.() ?? -1);
    const effectiveSelectionBefore =
      selectionBefore !== null
        ? this._cloneSelection(selectionBefore)
        : this._cloneSelection(this.browser.currentSequenceSelection);

    const normalizedOp = {
      ...operation,
      allowIupac: operation.allowIupac !== undefined ? operation.allowIupac : allowIupac,
    };

    if (normalizedOp.clipboardFeatures) {
      normalizedOp.clipboardFeatures = Engine.prepareClipboardFeatures(
        normalizedOp.clipboardFeatures,
        currentAnnotations
      );
    }
    const result = Engine.applyEdit(
      {
        chromosome,
        sequence: currentSeq,
        features: currentAnnotations,
        sourceFeatures: currentSourceFeatures,
        circular,
      },
      normalizedOp,
      { exporter }
    );

    if (!result.sequence.length) throw new Error(this._t('An immediate edit must leave at least one base.'));
    if (result.sequence.length > check.maxLength) throw new Error('Edit exceeds the immediate editing limit.');
    const afterDiffSpans = Engine.transformDiffSpans(rec.diffSpans, result.diffOp, result.sequence.length);
    const now = Date.now();
    const canCoalesce =
      Boolean(coalesceKey) &&
      rec.undoStack.length > 0 &&
      rec.lastCoalesceKey === coalesceKey &&
      now - rec.lastEditTimestamp <= DirectSequenceEditSession.COALESCE_WINDOW_MS;

    const clampedCursorAfter =
      cursorAfter !== null
        ? Math.max(0, Math.min(result.sequence.length, cursorAfter))
        : effectiveCursorBefore >= 0
          ? Math.max(0, Math.min(result.sequence.length, effectiveCursorBefore))
          : -1;

    const logged = JSON.parse(JSON.stringify(normalizedOp));
    rec.operations.push(logged);
    if (canCoalesce) {
      const top = rec.undoStack[rec.undoStack.length - 1];
      top.operations.push(logged);
      top.afterSequence = result.sequence;
      top.afterAnnotations = this.snapshotFeatures(rec, result.features);
      top.afterSourceFeatures = Engine.cloneSourceFeatures(result.sourceFeatures);
      top.afterDiffSpans = afterDiffSpans;
      top.cursorAfter = clampedCursorAfter;
      top.selectionAfter = this._cloneSelection(selectionAfter);
      top.description = result.summary.description;
    } else {
      rec.undoStack.push({
        operations: [logged],
        beforeSequence: currentSeq,
        // Adjacent steps share the verified, private snapshot. Undo and redo clone
        // it before exposing any features to renderers. Coalesced keys need no copy.
        beforeAnnotations: previous?.afterAnnotations ?? Engine.cloneFeatures(currentAnnotations),
        beforeSourceFeatures: previous?.afterSourceFeatures ?? Engine.cloneSourceFeatures(currentSourceFeatures),
        beforeDiffSpans: rec.diffSpans.map(s => ({ ...s })),
        cursorBefore: effectiveCursorBefore,
        selectionBefore: effectiveSelectionBefore,
        afterSequence: result.sequence,
        afterAnnotations: this.snapshotFeatures(rec, result.features),
        afterSourceFeatures: Engine.cloneSourceFeatures(result.sourceFeatures),
        afterDiffSpans,
        cursorAfter: clampedCursorAfter,
        selectionAfter: this._cloneSelection(selectionAfter),
        description: result.summary.description,
      });
      if (rec.undoStack.length > DirectSequenceEditSession.MAX_UNDO_STEPS) {
        rec.historyBoundary = rec.undoStack.shift();
      }
    }

    rec.redoStack = [];
    rec.diffSpans = afterDiffSpans;
    rec.editCount += 1;
    rec.lastEditTimestamp = now;
    rec.lastCoalesceKey = coalesceKey;

    this._commitRecordToBrowser(chromosome, {
      sequence: result.sequence,
      annotations: result.features,
      sourceFeatures: result.sourceFeatures,
      cursor0: clampedCursorAfter,
      selection: selectionAfter,
      immediateRender,
    });

    this.notifyListeners({ type: 'edit-applied', chromosome, summary: result.summary });
    return {
      success: true,
      summary: result.summary,
      sequence: result.sequence,
      length: result.sequence.length,
    };
  }

  // Large coordinate-only edits share private, immutable base metadata. Never retain
  // live renderer objects, and fall back to a full snapshot for any other change.
  snapshotFeatures(rec, features) {
    const Engine = DirectSequenceEditSession.getEngine();
    const base = rec.baseAnnotations;
    if (features.length < 512 || features.length !== base.length) return Engine.cloneFeatures(features);
    const spans = new Int32Array(features.length * 2);
    for (let i = 0; i < features.length; i++) {
      const row = features[i];
      if ((row.start | 0) !== row.start || (row.end | 0) !== row.end) return Engine.cloneFeatures(features);
      spans[i * 2] = row.start;
      spans[i * 2 + 1] = row.end;
      const origin = base[i];
      if (Object.keys(row).join() !== Object.keys(origin).join()) return Engine.cloneFeatures(features);
      for (const key of Object.keys(row)) {
        if (key === 'start' || key === 'end') continue;
        if (
          !Object.hasOwn(origin, key) ||
          (row[key] !== origin[key] && JSON.stringify(row[key]) !== JSON.stringify(origin[key]))
        ) {
          return Engine.cloneFeatures(features);
        }
      }
    }
    return { spans, base };
  }

  expandFeatures(snapshot) {
    if (Array.isArray(snapshot)) return snapshot;
    return snapshot.base.map((row, i) => ({ ...row, start: snapshot.spans[2 * i], end: snapshot.spans[2 * i + 1] }));
  }

  historyMatches(entry, side, chromosome) {
    const browser = this.browser;
    if (
      browser.currentSequence[chromosome] === entry[side + 'Sequence'] &&
      JSON.stringify(browser.currentAnnotations?.[chromosome] || []) ===
        JSON.stringify(this.expandFeatures(entry[side + 'Annotations'])) &&
      JSON.stringify(browser.sourceFeatures?.[chromosome] || {}) === JSON.stringify(entry[side + 'SourceFeatures'])
    ) {
      return true;
    }
    browser.showNotification?.(this._t('Record changed outside the editor. Save a copy first.'), 'warning');
    return false;
  }

  undo(chromosome = this.browser?.currentChromosome) {
    if (this.busy() || this.queueMode) return false;
    const rec = this.getRecord(chromosome);
    if (!rec || !rec.undoStack.length) return false;
    if (!this.historyMatches(rec.undoStack.at(-1), 'after', chromosome)) return false;
    const entry = rec.undoStack.pop();
    rec.redoStack.push(entry);
    rec.diffSpans = entry.beforeDiffSpans.map(s => ({ ...s }));
    rec.lastCoalesceKey = null;
    rec.operations.length -= entry.operations.length;
    rec.editCount = rec.operations.length;

    this._commitRecordToBrowser(chromosome, {
      sequence: entry.beforeSequence,
      annotations: DirectSequenceEditSession.getEngine().cloneFeatures(this.expandFeatures(entry.beforeAnnotations)),
      sourceFeatures: DirectSequenceEditSession.getEngine().cloneSourceFeatures(entry.beforeSourceFeatures),
      cursor0: entry.cursorBefore,
      selection: this._cloneSelection(entry.selectionBefore),
      immediateRender: true,
    });

    this.notifyListeners({ type: 'undo', chromosome, description: entry.description });
    return true;
  }

  redo(chromosome = this.browser?.currentChromosome) {
    if (this.busy() || this.queueMode) return false;
    const rec = this.getRecord(chromosome);
    if (!rec || !rec.redoStack.length) return false;
    if (!this.historyMatches(rec.redoStack.at(-1), 'before', chromosome)) return false;
    const entry = rec.redoStack.pop();
    rec.undoStack.push(entry);
    rec.diffSpans = entry.afterDiffSpans.map(s => ({ ...s }));
    rec.lastCoalesceKey = null;
    for (const op of entry.operations) rec.operations.push(op);
    rec.editCount = rec.operations.length;

    this._commitRecordToBrowser(chromosome, {
      sequence: entry.afterSequence,
      annotations: DirectSequenceEditSession.getEngine().cloneFeatures(this.expandFeatures(entry.afterAnnotations)),
      sourceFeatures: DirectSequenceEditSession.getEngine().cloneSourceFeatures(entry.afterSourceFeatures),
      cursor0: entry.cursorAfter,
      selection: this._cloneSelection(entry.selectionAfter),
      immediateRender: true,
    });

    this.notifyListeners({ type: 'redo', chromosome, description: entry.description });
    return true;
  }

  revertToOriginal(chromosome = this.browser?.currentChromosome, { skipConfirm = false } = {}) {
    if (this.busy()) return false;
    const rec = this.getRecord(chromosome);
    if (!rec || !this.isDirty(chromosome)) return false;
    if (!this.historyMatches(rec.undoStack.at(-1) || rec.historyBoundary, 'after', chromosome)) return false;
    if (!skipConfirm && typeof confirm === 'function') {
      const ok = confirm(
        this._t('Revert all unsaved sequence edits on "{{chr}}" back to the loaded file?', { chr: chromosome })
      );
      if (!ok) return false;
    }
    const Engine = DirectSequenceEditSession.getEngine();
    rec.historyBoundary = null;
    rec.undoStack = [];
    rec.redoStack = [];
    rec.diffSpans = [];
    rec.operations = [];
    rec.editCount = 0;
    rec.lastCoalesceKey = null;

    this._commitRecordToBrowser(chromosome, {
      sequence: rec.baseSequence,
      annotations: Engine.cloneFeatures(rec.baseAnnotations),
      sourceFeatures: Engine.cloneSourceFeatures(rec.baseSourceFeatures),
      cursor0: 0,
      selection: null,
      immediateRender: true,
    });

    this.notifyListeners({ type: 'revert', chromosome });
    return true;
  }

  _clampPositionForLength(pos, newLen) {
    if (!pos) return pos;
    if (newLen <= 0) return { ...pos, start: 0, end: 0 };
    if (pos.end > newLen) {
      const span = Math.max(1, pos.end - pos.start);
      const end = newLen;
      const start = Math.max(0, Math.min(pos.start, end - Math.min(span, end)));
      return { ...pos, start, end };
    }
    return pos;
  }

  _commitRecordToBrowser(
    chromosome,
    { sequence, annotations, sourceFeatures, cursor0 = -1, selection = null, immediateRender = false }
  ) {
    const browser = this.browser;
    if (!browser) return;

    this.revision++;
    // Keep top-level map references intact so GenomeViewManager viewStates stay synchronized.
    browser.currentSequence ||= {};
    browser.currentSequence[chromosome] = sequence;
    browser.currentAnnotations ||= {};
    // Always assign a fresh array reference so PlasmidView detects changes even when length is unchanged.
    browser.currentAnnotations[chromosome] = Array.isArray(annotations) ? [...annotations] : [];
    if (sourceFeatures && browser.sourceFeatures) {
      browser.sourceFeatures[chromosome] = sourceFeatures;
    }

    const newLen = sequence.length;
    if (browser.currentChromosome === chromosome && browser.currentPosition) {
      browser.currentPosition = this._clampPositionForLength(browser.currentPosition, newLen);
    }
    if (browser.viewManager?.viewStates?.values) {
      for (const viewState of browser.viewManager.viewStates.values()) {
        if (viewState?.currentChromosome === chromosome && viewState.currentPosition) {
          // A view restored later must not re-use coordinates from the old content.
          viewState.currentSequenceSelection = null;
          viewState.sequenceSelection = { active: false, start: null, end: null };
          viewState.currentPosition = this._clampPositionForLength(viewState.currentPosition, newLen);
        }
      }
    }
    browser.viewManager?.invalidateSearchResults?.();
    browser.viewManager?.clearAllCache?.();

    // Invalidate derived analysis & render caches.
    browser.primerManager?.invalidateBindingCache?.(null, chromosome);
    browser.sequenceUtils?.clearRenderCache?.();
    browser.plasmidView?.invalidateAnalysisCaches?.();

    // Restore selection or cursor.
    if (selection) {
      browser.sequenceUtils?.clearCursor?.();
      browser.applyManualSequenceSelection?.(selection);
    } else {
      browser.clearSequenceSelection?.();
      if (typeof cursor0 === 'number' && cursor0 >= 0) {
        browser.sequenceUtils?.setCursorPosition?.(Math.min(cursor0, newLen));
      } else {
        browser.sequenceUtils?.clearCursor?.();
      }
    }

    this._refreshSequencePanelNow(chromosome, sequence);
    this._scheduleHeavyRefresh(chromosome, sequence, { immediate: immediateRender });
  }

  _refreshSequencePanelNow(chromosome, sequence) {
    const browser = this.browser;
    if (browser.currentChromosome !== chromosome) return;
    const container = typeof document !== 'undefined' ? document.getElementById('sequenceContent') : null;
    const savedScrollTop = container ? container.scrollTop : 0;

    if (typeof browser.sequenceUtils?.performDetailedSequenceRender === 'function') {
      const range = browser.sequenceUtils.getSequenceViewRange?.(chromosome) ||
        browser.currentPosition || { start: 0, end: sequence.length };
      const isCircularLinear = !browser.plasmidView?.active && Boolean(browser.sequenceUtils.isCircularModeEnabled?.());
      const renderEnd = isCircularLinear ? range.end : Math.min(range.end, sequence.length);
      browser.sequenceUtils.performDetailedSequenceRender(chromosome, sequence, range.start, renderEnd);
    } else {
      browser.sequenceUtils?.displayEnhancedSequence?.(chromosome, sequence);
    }

    if (container && savedScrollTop > 0) {
      container.scrollTop = savedScrollTop;
    }
    browser.sequenceUtils?.renderCursor?.();
    browser.sequenceUtils?.restoreSequenceHighlight?.();
  }

  _scheduleHeavyRefresh(chromosome, sequence, { immediate = false } = {}) {
    if (this._renderTimer) {
      clearTimeout(this._renderTimer);
      this._renderTimer = null;
    }
    const run = () => {
      this._renderTimer = null;
      this._pendingRenderChromosome = null;
      const browser = this.browser;
      if (browser.currentChromosome !== chromosome) return;
      const liveSeq = browser.currentSequence?.[chromosome] ?? sequence;
      browser.updateStatistics?.(chromosome, liveSeq);
      if (browser.plasmidView?.active) {
        browser.plasmidView.refresh(true);
      } else {
        browser.displayGenomeView?.(chromosome, liveSeq);
      }
    };

    if (immediate) {
      run();
    } else {
      this._pendingRenderChromosome = chromosome;
      this._renderTimer = setTimeout(run, DirectSequenceEditSession.RENDER_DEBOUNCE_MS);
    }
  }

  convertToActionQueue(chromosome = this.browser.currentChromosome) {
    const browser = this.browser;
    const manager = browser.actionManager;
    const rec = this.getRecord(chromosome);
    const fail = error => {
      browser.showNotification?.(this._t(error), 'warning');
      return { success: false, error };
    };
    if (!manager || this.busy() || !rec || !this.isDirty(chromosome)) return fail('No convertible edits.');
    if (manager.actions.length || [...this.records.values()].some(r => r !== rec && this.isDirty(r.chromosome))) {
      return fail('Conversion requires an empty queue and one modified record. Your edits have been kept.');
    }
    const operations = rec.operations.slice();
    const base = {
      chromosome,
      sequence: rec.baseSequence,
      features: rec.baseAnnotations,
      sourceFeatures: rec.baseSourceFeatures,
      circular: rec.baseSourceFeatures.topology === 'circular',
    };
    try {
      const replay = DirectSequenceEditSession.getEngine().replay(base, operations, this._createExporter());
      const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
      if (
        replay.sequence !== browser.currentSequence[chromosome] ||
        !equal(replay.features, browser.currentAnnotations[chromosome]) ||
        !equal(replay.sourceFeatures, browser.sourceFeatures?.[chromosome] || {})
      ) {
        return fail('Replay differs from current content. Save a copy instead.');
      }
      const action = manager.createAction(
        manager.ACTION_TYPES.SEQUENCE_EDIT,
        chromosome + ':1-' + base.sequence.length,
        'Immediate edits · ' + operations.length,
        {
          chromosome,
          start: 1,
          end: base.sequence.length,
          originalSequence: base.sequence,
          modifiedSequence: replay.sequence,
          operations,
          source: 'direct_edit_bridge',
          coordinateSpace: 'sequential',
          changeSummary: { totalChanges: operations.length },
        }
      );
      action.genomeSource = manager.getCurrentGenomeSource();
      // Publish only after replay and staging succeed. Leave history intact on failure.
      // Revert replaces the history arrays and record fields. Keep their original
      // references until the browser has accepted the restored working copy.
      const history = { ...rec };
      const sequence = browser.currentSequence[chromosome];
      const annotations = browser.currentAnnotations[chromosome];
      const sourceFeatures = browser.sourceFeatures?.[chromosome];
      manager.actions.push(action);
      try {
        if (!this.revertToOriginal(chromosome, { skipConfirm: true })) throw new Error('Conversion interrupted');
      } catch (error) {
        manager.actions.pop();
        Object.assign(rec, history);
        browser.currentSequence[chromosome] = sequence;
        browser.currentAnnotations[chromosome] = annotations;
        if (browser.sourceFeatures) browser.sourceFeatures[chromosome] = sourceFeatures;
        this.notifyListeners({ type: 'conversion-failed', chromosome });
        throw error;
      }
      this.editMode = false;
      this.queueMode = true;
      this.notifyListeners({ type: 'converted', chromosome });
      try {
        manager.updateActionListUI();
        manager.updateStats();
        manager.notifyActionsTrackUpdate();
        manager.showActionList?.();
      } catch (error) {
        // The group is already committed. A display failure must not invite a retry.
        browser.showNotification?.(error.message, 'warning');
      }
      return { success: true, actionId: action.id };
    } catch (error) {
      return fail(error.message);
    }
  }

  busy() {
    return this.saving || this.browser.actionManager?.isExecuting || this.browser.fileManager?.isLoadingGenome;
  }

  async withSaveLock(save) {
    if (this.busy()) return { success: false, error: 'Document busy' };
    const browser = this.browser;
    const revision = this.revision;
    const id = browser.genomeLoadId;
    const source = browser.currentSequence;
    const values = Object.entries(source || {});
    const version = JSON.stringify([browser.currentAnnotations, browser.sourceFeatures]);
    const check = () => {
      if (
        values.length !== Object.keys(source).length ||
        values.some(([key, value]) => value !== source[key]) ||
        id !== browser.genomeLoadId ||
        source !== browser.currentSequence ||
        revision !== this.revision ||
        version !== JSON.stringify([browser.currentAnnotations, browser.sourceFeatures])
      ) {
        throw new Error('Document changed during save. Check the output before continuing.');
      }
    };
    this.saving = true;
    try {
      return await save(check);
    } catch (error) {
      browser.showNotification?.(error.message, 'error');
      return { success: false, error: error.message };
    } finally {
      this.saving = false;
    }
  }

  _detectDefaultFormat() {
    const browser = this.browser;
    if (Object.values(browser.currentAnnotations || {}).some(features => features?.length)) return 'genbank';
    return browser.loadedGenomeFormat || editFormats.getGenomeFileFormat(browser.loadedGenomePath) || 'genbank';
  }

  _writtenError(filePath, message, backupPath) {
    const error =
      this._t('File written but not adopted. Check {{path}} before retrying.', { path: filePath }) + ' ' + message;
    this.browser.showNotification?.(error, 'error');
    return { success: false, written: true, filePath, backupPath, error };
  }

  _bindSavedFile(oldPath, savedPath, serialized, identity) {
    const browser = this.browser;
    browser.loadedGenomePath = savedPath;
    browser.loadedGenomeFormat = serialized.format;
    browser.fastaRecords = serialized.fastaRecords || null;
    if (serialized.format === 'genbank' && browser.genbankRecords?.sourceText) {
      browser.genbankRecords.sourceText = serialized.content;
    }
    browser.loadedGenomeSourceSha256 = identity.sourceSha256;
    browser.loadedGenomeId = identity.genomeId;
    const file = browser.fileManager?.currentFile;
    if (file && file.path === oldPath) {
      file.path = savedPath;
      file.data = serialized.content;
      file.fastaRecords = browser.fastaRecords;
      file.sourceSha256 = identity.sourceSha256;
      file.genomeId = identity.genomeId;
      if (file.info) {
        file.info.path = savedPath;
        file.info.name = savedPath.replace(/^.*[\\/]/, '');
        if (Number.isFinite(identity.fileSize)) file.info.size = identity.fileSize;
      }
    }
    this._rebaseSavedRecords(identity.sourceSha256);
  }

  buildSerializedContent({ format = 'auto' } = {}) {
    const browser = this.browser;
    const effectiveFormat = format === 'auto' ? this._detectDefaultFormat() : format;
    const chromosomes = Object.keys(browser?.currentSequence || {});
    if (
      this.recordNames &&
      (this.recordNames.length !== chromosomes.length ||
        this.recordNames.some(name => !Object.hasOwn(browser.currentSequence, name)))
    ) {
      throw new Error('Record membership changed. Reload the document before saving.');
    }
    if (!chromosomes.length) throw new Error('No loaded sequence to save.');

    if (effectiveFormat === 'fasta') {
      return editFormats.serializeFasta(browser.currentSequence, browser.fastaRecords);
    }

    if (!browser?.exportManager?.buildGenBankExport) {
      throw new Error('GenBank exporter is unavailable.');
    }
    const source = browser.genbankRecords?.sourceText;
    if (source) {
      const blocks = editFormats.genbankBlocks(source);
      if (blocks.size !== chromosomes.length) throw Error('GenBank record count changed. Keep the original file.');
      const output = [];
      for (const [name, original] of blocks) {
        if (!Object.hasOwn(browser.currentSequence, name)) throw Error('Missing GenBank record ' + name);
        if (!this.isDirty(name)) {
          output.push(original);
          continue;
        }
        const { content: generated } = browser.exportManager.buildGenBankExport({ chromosomes: [name] });
        const rec = this.getRecord(name);
        this.checkFeatureInventory(name, original, rec.baseAnnotations);
        this.checkFeatureInventory(name, generated, browser.currentAnnotations[name], true);
        const header = original.match(/^LOCUS[^\n]*\n([\s\S]*?)^FEATURES\b/m);
        const body = generated.match(/^LOCUS[^\n]*\n[\s\S]*?(^FEATURES\b[\s\S]*)/m);
        if (!header || !body || /^(?:CONTIG|BASE COUNT|WGS|SEGMENT)\b/m.test(original)) {
          throw Error('Unsupported GenBank sections in ' + name + '. Keep the original file.');
        }
        // The edited sequence no longer represents the deposited accession/version.
        const metadata = header[1].replace(/^(?:ACCESSION|VERSION)\b[^\n]*\n(?: {12}[^\n]*\n)*/gm, '');
        output.push(generated.slice(0, generated.indexOf('\n') + 1) + metadata + body[1]);
      }
      return { content: output.join(''), format: 'genbank' };
    }
    const { content } = browser.exportManager.buildGenBankExport({ chromosomes });
    return { content, format: 'genbank' };
  }

  checkFeatureInventory(name, text, features, generated = false) {
    const section = text.match(/^FEATURES\b[^\n]*\n([\s\S]*?)^ORIGIN\b/m);
    const fail = reason => {
      throw Error('Cannot safely save ' + name + ': ' + reason + '. Keep the original file.');
    };
    if (!section) fail('missing feature table');
    const rows = [];
    for (const line of section[1].split(/\r?\n/)) {
      const header = editFormats.featureHeader(line);
      if (header) rows.push({ type: header[1], keys: [] });
      else if (/^ {21}\//.test(line)) {
        const key = /^ {21}\/(\w+)(?:=|$)/.exec(line);
        if (!key || !rows.length) fail('unsupported qualifier');
        rows.at(-1).keys.push(key[1]);
      } else if (line.trim() && !/^ {21}/.test(line)) fail('unsupported feature line');
    }
    if (generated && !features.some(f => f.type === 'source') && rows[0]?.type === 'source') rows.shift();
    if (rows.length !== features.length) fail('feature count changed');
    for (const [i, feature] of features.entries()) {
      const keys = Object.entries(feature.qualifiers || {}).flatMap(([k, v]) =>
        Array.isArray(v) ? v.map(() => k) : [k]
      );
      if (
        rows[i].type !== feature.type ||
        rows[i].keys.sort().join() !== keys.sort().join() ||
        JSON.stringify(feature.qualifiers || {}).includes('[TRUNCATED')
      ) {
        fail('feature or qualifier mismatch at ' + (i + 1));
      }
    }
  }

  _rebaseSavedRecords(newSha256 = null) {
    const Engine = DirectSequenceEditSession.getEngine();
    for (const rec of this.records.values()) {
      const seq = this.browser?.currentSequence?.[rec.chromosome] ?? rec.baseSequence;
      const annotations = this.browser?.currentAnnotations?.[rec.chromosome] || rec.baseAnnotations;
      const sf = this.browser?.sourceFeatures?.[rec.chromosome] || rec.baseSourceFeatures;
      if (this.referenceCoordinatesChanged(rec.chromosome)) this.shiftedReferences.add(rec.chromosome);
      rec.baseSequence = seq;
      rec.baseAnnotations = Engine.cloneFeatures(annotations);
      rec.baseSourceFeatures = Engine.cloneSourceFeatures(sf);
      rec.baseLength = seq.length;
      rec.baseSha256 = newSha256;
      rec.historyBoundary = null;
      rec.undoStack = [];
      rec.redoStack = [];
      rec.diffSpans = [];
      rec.operations = [];
      rec.editCount = 0;
      rec.lastCoalesceKey = null;
    }
  }

  saveCopy(options) {
    return this.withSaveLock(check => this._saveCopy(check, options));
  }

  async _saveCopy(check, { format = 'auto', adoptSavedFile = true } = {}) {
    const browser = this.browser;
    const api = typeof window !== 'undefined' ? window.electronAPI : null;
    if (!api?.showSaveDialog || !api?.writeFile) {
      browser?.showNotification?.(this._t('File save API is unavailable.'), 'error');
      return { success: false, error: 'File save API is unavailable.' };
    }

    let serialized;
    try {
      serialized = this.buildSerializedContent({ format });
    } catch (error) {
      if (
        !browser.genbankRecords?.sourceText ||
        !['auto', 'genbank'].includes(format) ||
        !window.confirm?.(
          error.message +
            '\nExport a potentially incomplete GenBank copy? The original and your unsaved edits will be kept.'
        )
      ) {
        throw error;
      }
      const { content } = browser.exportManager.buildGenBankExport();
      serialized = { content, format: 'genbank' };
      adoptSavedFile = false;
    }
    const { content, format: chosenFormat } = serialized;
    if (
      chosenFormat === 'fasta' &&
      Object.values(browser.currentAnnotations || {}).some(features => features?.length)
    ) {
      // Plain sequence exports cannot confirm that annotations have been saved.
      adoptSavedFile = false;
    }
    const loadedPath = browser?.loadedGenomePath || '';
    const stemSource = browser?.currentChromosome || 'sequence';
    const stem = loadedPath
      ? loadedPath
          .replace(/^.*[\\/]/, '')
          .replace(/\.gz$/i, '')
          .replace(/\.[^.]+$/, '')
      : stemSource.replace(/[^a-z0-9._-]+/gi, '_');
    const ext = chosenFormat === 'fasta' ? 'fasta' : 'gbk';
    const defaultPath = `${stem}_edited.${ext}`;
    const filters =
      chosenFormat === 'fasta'
        ? [{ name: 'FASTA Sequence', extensions: ['fasta', 'fa', 'fas', 'fna'] }]
        : [{ name: 'GenBank', extensions: ['gbk', 'gb', 'gbff', 'genbank'] }];

    const dialogResult = await api.showSaveDialog({ defaultPath, filters });
    if (dialogResult?.error) {
      browser?.showNotification?.(dialogResult.error, 'error');
      return { success: false, error: dialogResult.error };
    }
    if (dialogResult?.canceled || !dialogResult?.filePath) {
      return { success: false, canceled: true };
    }

    check();
    if (
      editFormats.getGenomeFileFormat(dialogResult.filePath) !== chosenFormat ||
      /\.gz$/i.test(dialogResult.filePath)
    ) {
      throw new Error(this._t('Choose an uncompressed filename matching the selected format.'));
    }
    const written = await api.writeFile(dialogResult.filePath, content, undefined, browser?.loadedGenomePath);
    if (!written?.success) {
      browser?.showNotification?.(written?.error || this._t('Failed to save copy.'), 'error');
      return { success: false, error: written?.error || 'Failed to save copy.' };
    }

    const savedPath = written.filePath || dialogResult.filePath;
    let readBack;
    try {
      readBack =
        typeof api.readFile === 'function' ? await api.readFile(savedPath) : await api.invoke?.('read-file', savedPath);
      if (!readBack?.success || readBack.data !== content || !readBack.sourceSha256 || !readBack.genomeId) {
        return this._writtenError(savedPath, readBack?.error || this._t('File verification failed.'));
      }
      check();
    } catch (error) {
      return this._writtenError(savedPath, error.message);
    }
    if (adoptSavedFile) {
      const oldSha = browser.loadedGenomeSourceSha256;
      this._bindSavedFile(loadedPath, savedPath, serialized, { ...readBack, fileSize: written.fileSize });
      browser.currentGenomeName = savedPath.replace(/^.*[\\/]/, '');
      if (loadedPath && oldSha) browser.sidecarManager?.clearCache?.(loadedPath, oldSha);
      window.ipcRenderer?.send?.('update-window-genome-name', {
        genomeName: browser.currentGenomeName,
        genomeId: readBack.genomeId,
        sourceSha256: readBack.sourceSha256,
        loadId: browser.genomeLoadId || null,
      });
      browser.sequenceUtils?.clearRenderCache?.();
      const chr = browser.currentChromosome;
      if (chr && typeof browser.currentSequence?.[chr] === 'string') {
        this._refreshSequencePanelNow(chr, browser.currentSequence[chr]);
      }
      browser.plasmidView?.renderUnsavedDiffOverlay?.();
      browser.updateFileInfo?.();
      this.notifyListeners({ type: 'saved-copy', filePath: savedPath });
    }

    browser?.showNotification?.(
      this._t('Saved edited copy to {{name}}.', {
        name: (written.filePath || dialogResult.filePath).replace(/^.*[\\/]/, ''),
      }),
      'success'
    );
    return { success: true, filePath: savedPath, verified: true, adopted: adoptSavedFile };
  }

  /**
   * Step 1 renderer confirmation dialog for in-place overwrite.
   */
  showOverwriteReviewDialog({ filePath, format, summaryLines, hasExternalTrackWarning }) {
    if (typeof document === 'undefined') return Promise.resolve(false);
    const dialog = document.createElement('dialog');
    dialog.className = 'direct-edit-dialog direct-edit-overwrite-dialog';
    dialog.setAttribute('aria-labelledby', 'directEditOverwriteTitle');

    const title = document.createElement('h3');
    title.id = 'directEditOverwriteTitle';
    title.textContent = this._t('Overwrite Original File (Step 1 of 2)');

    const pathLabel = document.createElement('p');
    pathLabel.className = 'direct-edit-dialog-path';
    pathLabel.textContent = filePath;

    const meta = document.createElement('ul');
    meta.className = 'direct-edit-overwrite-summary';
    for (const line of [`Format: ${format.toUpperCase()}`, ...summaryLines]) {
      const li = document.createElement('li');
      li.textContent = line;
      meta.append(li);
    }

    const note = document.createElement('p');
    note.className = 'direct-edit-overwrite-note';
    note.textContent = this._t(
      'A backup copy (.bak) will be written before atomically replacing the original file. Next, a system confirmation dialog will ask for final approval.'
    );

    dialog.append(title, pathLabel, meta, note);

    if (hasExternalTrackWarning) {
      const warn = document.createElement('p');
      warn.className = 'direct-edit-overwrite-warning';
      warn.textContent = this._t(
        'Warning: Sequence length changed while external reference-aligned tracks are loaded. Existing track files will not be rewritten.'
      );
      dialog.append(warn);
    }

    const actions = document.createElement('div');
    actions.className = 'direct-edit-dialog-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn-secondary';
    cancel.textContent = this._t('Cancel');
    cancel.autofocus = true;

    const proceed = document.createElement('button');
    proceed.type = 'button';
    proceed.className = 'btn btn-danger';
    proceed.textContent = this._t('Continue to Final Confirmation…');

    actions.append(cancel, proceed);
    dialog.append(actions);
    document.body.append(dialog);

    return new Promise(resolve => {
      cancel.onclick = () => {
        if (typeof dialog.close === 'function') dialog.close('cancel');
        else {
          dialog.removeAttribute('open');
          dialog.remove();
          resolve(false);
        }
      };
      proceed.onclick = () => {
        if (typeof dialog.close === 'function') dialog.close('confirm');
        else {
          dialog.removeAttribute('open');
          dialog.remove();
          resolve(true);
        }
      };
      dialog.onclose = () => {
        const confirmed = dialog.returnValue === 'confirm';
        dialog.remove();
        resolve(confirmed);
      };
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    });
  }

  saveInPlace() {
    return this.withSaveLock(check => this._saveInPlace(check));
  }

  async _saveInPlace(check) {
    const browser = this.browser;
    const filePath = browser?.loadedGenomePath;
    if (
      !filePath ||
      !browser.loadedGenomeSourceSha256 ||
      (browser.molecularProductId && /codexomics_temp_/.test(filePath))
    ) {
      browser?.showNotification?.(
        this._t('No source file path is bound to this record. Use Save Copy instead.'),
        'info'
      );
      return { success: false, reason: 'requires_save_copy', error: 'No source file path.' };
    }
    const targetFormat = editFormats.getGenomeFileFormat(filePath);
    if (!targetFormat || (browser.loadedGenomeFormat && browser.loadedGenomeFormat !== targetFormat)) {
      const error = this._t('Source format changed or unknown. Use Save Copy instead.');
      browser.showNotification?.(error, 'warning');
      return { success: false, reason: 'requires_save_copy', error };
    }
    if (targetFormat === 'fasta' && this._detectDefaultFormat() === 'genbank') {
      const error = this._t('Save as GenBank to preserve annotations.');
      browser.showNotification?.(error, 'warning');
      return { success: false, error, reason: 'requires_save_copy' };
    }
    if (/\.gz$/i.test(filePath)) {
      browser?.showNotification?.(
        this._t('Compressed .gz files cannot be overwritten in place. Use Save Copy instead.'),
        'warning'
      );
      return { success: false, reason: 'requires_save_copy', error: 'Compressed .gz file cannot be overwritten.' };
    }

    const api = typeof window !== 'undefined' ? window.electronAPI : null;
    if (typeof api?.overwriteGenomeFile !== 'function') {
      browser?.showNotification?.(this._t('In-place overwrite API is unavailable.'), 'error');
      return { success: false, error: 'In-place overwrite API is unavailable.' };
    }

    const serialized = this.buildSerializedContent({ format: targetFormat });
    const { content, format } = serialized;
    const summaryLines = [];
    let hasLengthDelta = false;
    let hasExternalTracks = false;
    for (const rec of this.records.values()) {
      const liveSeq = browser.currentSequence?.[rec.chromosome] || '';
      if (this.isDirty(rec.chromosome)) {
        const delta = liveSeq.length - rec.baseLength;
        if (delta !== 0) hasLengthDelta = true;
        if (this.getExternalReferenceTracks(rec.chromosome).hasAny) hasExternalTracks = true;
        const sign = delta > 0 ? `+${delta}` : String(delta);
        summaryLines.push(
          `${rec.chromosome}: ${rec.editCount} edit(s), ${rec.baseLength.toLocaleString()} -> ${liveSeq.length.toLocaleString()} bp (${sign} bp)`
        );
      }
    }
    if (!summaryLines.length) {
      return { success: false, error: 'No unsaved changes to save.' };
    }

    // Step 1: Renderer review modal.
    const step1Approved = await this.showOverwriteReviewDialog({
      filePath,
      format,
      summaryLines,
      hasExternalTrackWarning: hasLengthDelta && hasExternalTracks,
    });
    if (!step1Approved) {
      return { success: false, canceled: true };
    }

    // Step 2: Main-process native confirmation dialog + atomic .bak backup + atomic overwrite.
    check();
    const result = await api.overwriteGenomeFile({
      filePath,
      content,
      expectedSourceSha256: browser.loadedGenomeSourceSha256 || null,
      ...(format === 'genbank' && browser.genbankRecords?.sourceText
        ? {
            editedRecords: [...this.records.values()]
              .filter(rec => this.isDirty(rec.chromosome))
              .map(rec => rec.chromosome),
          }
        : {}),
      summary: summaryLines.join('\n'),
    });
    if (result?.canceled) {
      return { success: false, canceled: true };
    }
    if (result?.written && !result.success) return this._writtenError(filePath, result.error, result.backupPath);
    if (!result?.success) {
      browser.showNotification?.(
        result?.error || this._t('Failed to overwrite original file. Use Save Copy instead.'),
        'error'
      );
      return {
        success: false,
        written: false,
        error: result?.error || 'Overwrite failed.',
        errorCode: result?.errorCode,
      };
    }
    try {
      check();
    } catch (error) {
      return this._writtenError(filePath, error.message, result.backupPath);
    }
    const oldSha = browser.loadedGenomeSourceSha256;
    this._bindSavedFile(filePath, filePath, serialized, result);
    browser.sidecarManager?.clearCache?.(filePath, oldSha || null);

    const chr = browser.currentChromosome;
    browser.sequenceUtils?.clearRenderCache?.();
    if (chr && typeof browser.currentSequence?.[chr] === 'string') {
      this._refreshSequencePanelNow(chr, browser.currentSequence[chr]);
    }
    browser.plasmidView?.renderUnsavedDiffOverlay?.();
    browser.updateFileInfo?.();

    const ipc = typeof window !== 'undefined' ? window.ipcRenderer : null;
    ipc?.send?.('update-window-genome-name', {
      genomeName: browser.currentGenomeName || filePath.replace(/^.*[\\/]/, ''),
      genomeId: browser.loadedGenomeId || null,
      sourceSha256: browser.loadedGenomeSourceSha256,
      loadId: browser.genomeLoadId || null,
    });

    const backupName = (result.backupPath || `${filePath}.bak`).replace(/^.*[\\/]/, '');
    browser?.showNotification?.(this._t('Saved in place (backup: {{backup}}).', { backup: backupName }), 'success');
    this.notifyListeners({ type: 'saved-in-place', filePath, backupPath: result.backupPath });
    return result;
  }

  resetAll() {
    this.revision++;
    if (this._renderTimer) {
      clearTimeout(this._renderTimer);
      this._renderTimer = null;
    }
    this.records.clear();
    this.shiftedReferences.clear();
    this.recordNames = Object.keys(this.browser.currentSequence || {});
    this.editMode = false;
    this.queueMode = false;
    this.richClipboard = null;
    this.notifyListeners({ type: 'reset' });
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = DirectSequenceEditSession;
}
if (typeof window !== 'undefined') {
  window.DirectSequenceEditSession = DirectSequenceEditSession;
}

'use strict';

/**
 * Session-only identity for display provenance. Never expose record contents,
 * paths, feature objects, or a writable browser handle in the descriptor.
 * A known file digest is not proof that an unsaved view is persisted.
 */
class ActionSourceContext {
  static #states = new WeakMap();
  static #generation = 0;
  static #session = globalThis.crypto?.randomUUID?.() || String(Date.now()) + '-' + Math.random().toString(36).slice(2);

  static capture(browser) {
    if (!browser || typeof browser !== 'object') {
      return Object.freeze({
        contextId: null,
        recordId: null,
        status: 'unavailable',
        windowId: null,
        viewId: null,
        projectId: null,
        loadId: null,
      });
    }
    const record = browser.currentChromosome || null;
    const records = browser.currentSequence;
    const value = record && records && Object.hasOwn(records, record) ? records[record] : null;
    const hasRecord = typeof value === 'string' && value.length > 0;
    const digest =
      typeof browser.loadedGenomeSourceSha256 === 'string' && /^[a-f0-9]{64}$/i.test(browser.loadedGenomeSourceSha256)
        ? browser.loadedGenomeSourceSha256
        : null;
    const windowId =
      typeof browser.windowId === 'string' || typeof browser.windowId === 'number' ? browser.windowId : null;
    const view = browser.viewManager;
    const viewId =
      typeof view?.activeViewId === 'string' || typeof view?.activeViewId === 'number' ? view.activeViewId : null;
    let projectId = null;
    try {
      const bound = browser.chatManager?.getBoundProjectId?.();
      if (typeof bound === 'string' && bound.length <= 128) projectId = bound;
    } catch {
      /* No trustworthy project binding. */
    }
    const loadId = typeof browser.genomeLoadId === 'string' ? browser.genomeLoadId : null;
    const isLoading = browser.fileManager?.isLoadingGenome === true || browser.fileManager?.isLoadingFile === true;
    const selected = browser.selectedGene?.gene;
    const selection = browser.currentSequenceSelection;
    // Only compare primitive selection metadata and selected object identity;
    // no data is copied or exposed by this observer.
    const selectionKey = JSON.stringify([
      selection?.active ?? null,
      selection?.chromosome ?? null,
      selection?.start ?? null,
      selection?.end ?? null,
      selection?.coordinateSystem ?? null,
      Array.isArray(selection?.segments) ? selection.segments.map(s => [s?.start, s?.end]) : null,
    ]);
    const unsaved = Boolean(browser.directEditSession?.hasAnyUnsavedEdits?.());
    const keys = [
      windowId,
      viewId,
      projectId,
      loadId,
      digest,
      record,
      records,
      value,
      browser.currentAnnotations?.[record],
      selected,
      selectionKey,
      isLoading, unsaved, browser.directEditSession?.revision,
    ];
    let state = this.#states.get(browser);
    if (!state || keys.some((key, index) => !Object.is(key, state.keys[index]))) {
      const contextId = 'source-' + this.#session + '-' + ++this.#generation;
      const sameLoad = state && state.keys[3] === loadId && state.keys[4] === digest;
      const sameRecord = sameLoad && state.keys[5] === record;
      const sameValue = sameRecord && state.keys[6] === records && state.keys[7] === value;
      // If content changes without a committed-load identity change, the
      // previously verified file source no longer proves this display value.
      // Once ambiguous, remain preview-only until the next committed load.
      const knownRecord = browser.directEditSession?.getRecord?.(record);
      const dirty = unsaved || (knownRecord ? knownRecord.baseSequence !== value :
        Boolean(sameLoad && (state.dirty || (sameRecord && !sameValue))));
      const recordId = !hasRecord
        ? null
        : sameValue
          ? state.descriptor.recordId
          : 'record-' + this.#session + '-' + ++this.#generation;
      const status = isLoading
        ? 'loading'
        : !hasRecord
          ? 'unavailable'
          : digest && loadId && !dirty
            ? 'verified'
            : 'unverified';
      state = {
        keys,
        dirty,
        descriptor: Object.freeze({ contextId, recordId, status, windowId, viewId, projectId, loadId }),
      };
      this.#states.set(browser, state);
    }
    return state.descriptor;
  }

  static hasIdentity(source) {
    return (
      ['verified', 'unverified'].includes(source?.status) &&
      typeof source.contextId === 'string' &&
      source.contextId.length > 0 &&
      typeof source.recordId === 'string' &&
      source.recordId.length > 0
    );
  }

  static sameIdentity(snapshot, current) {
    return (
      this.hasIdentity(snapshot) &&
      this.hasIdentity(current) &&
      current.contextId === snapshot.contextId &&
      current.recordId === snapshot.recordId &&
      current.windowId === snapshot.windowId &&
      current.viewId === snapshot.viewId &&
      current.projectId === snapshot.projectId &&
      current.loadId === snapshot.loadId
    );
  }

  /**
   * Compare already recorded display descriptors only. This is not evidence
   * of report origin, scientific validity, file availability, or persistence.
   * Session identities deliberately expire across new/reloaded contexts.
   */
  static referenceStatus(snapshot, current) {
    if (!snapshot) return 'not_recorded';
    if (!this.hasIdentity(snapshot)) return 'unverified_reference';
    if (current?.status === 'loading') return 'source_loading';
    if (!this.hasIdentity(current)) return 'source_unavailable';
    if (!this.sameIdentity(snapshot, current)) return 'expired_reference';
    return snapshot.status === 'verified' && current.status === 'verified'
      ? 'current_reference'
      : 'unverified_reference';
  }

  static matches(snapshot, browser) {
    if (!this.hasIdentity(snapshot)) return false;
    return this.sameIdentity(snapshot, this.capture(browser));
  }
}

if (typeof window !== 'undefined') window.ActionSourceContext = ActionSourceContext;
if (typeof module !== 'undefined') module.exports = ActionSourceContext;

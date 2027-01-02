/**
 * NavigationManager - Handles navigation, search, zoom, and position management
 */
class NavigationManager {
  static KEYBOARD_PAN_STEP_RATIO = 0.1;
  static KEYBOARD_ZOOM_FACTOR = 1.5;

  constructor(genomeBrowser) {
    this.genomeBrowser = genomeBrowser;
    this.searchResults = [];
    this.currentSearchIndex = 0;
    this.searchResultsOriginalPosition = null; // Store original position for restoration

    // Centralized drag state
    this.dragState = {
      isDragging: false,
      hasDragged: false,
      element: null,
      chromosome: null,
      startX: 0,
      startPosition: 0,
      pointerX: 0,
      previewPosition: null,
      // Effective track width (px-per-base reference) captured once at drag
      // start. Reused for every move and for the final commit so the live
      // visual offset and the rendered position share one conversion factor.
      elementWidth: 0,
      dynamicUpdate: false, // Whether tracks re-render live during this drag (per global/per-track setting)
      // Start of the region the on-screen tracks were drawn for. The live
      // preview offsets the DOM by (renderedStart - current start); a live
      // re-render mid-drag moves it forward.
      renderedStart: 0,
      dragId: 0, // Increments per drag so a late live render can tell it is stale
    };

    // Live re-render state for "Live-render new region while dragging". Only one
    // render runs at a time: displayGenomeView aborts the render it supersedes,
    // so starting one per throttle tick would cancel each in-flight render
    // (reads await I/O) and nothing would ever reach the screen mid-drag.
    this.liveDragRender = { inFlight: false, pending: false, timer: null };

    // Restores the drag transforms on the old DOM if the release render never
    // replaced it (render error). Run before the next drag starts.
    this.pendingDragVisualReset = null;

    // Throttle for full/sequence re-renders performed *during* a drag when the
    // real-time update options are enabled (defaults keep these off).
    this.dragRenderThrottle = {
      lastViewRenderTime: 0,
      lastSequenceRenderTime: 0,
      intervalMs: 80, // ~12fps cap for the heavy in-drag re-renders
    };

    this.dragFrameHandle = null;
    this.dragFeedbackTimer = null;

    // The three drag settings (General Settings > Dragging the View) are
    // independent parts of one drag:
    //  - dragUpdateGeneFeatures ("Live-Render New Region While Dragging"):
    //    WHAT is drawn. Re-render every track for the newly exposed region
    //    during the drag (genes, reads, GC, ...) on top of the transform
    //    preview. The setting key predates the wider scope and is kept for
    //    saved configs. Default OFF.
    //  - globalDraggingEnabled ("Move All Tracks Together"): WHAT moves in the
    //    transform-only drag - every track, or only the grabbed one. A live
    //    drag always moves every track, so it has no effect then.
    //  - dragRealtimeSequenceUpdate ("Update Sequence Panel While Dragging"):
    //    redraw the bottom sequence panel during the drag (otherwise once,
    //    when the drag ends). Default OFF; works with either mode.
    this.globalDraggingEnabled = false;

    this.dragUpdateGeneFeatures = false;
    this.dragRealtimeSequenceUpdate = false;

    // Circular browsing mode - when enabled, navigation wraps around sequence boundaries
    this.circularMode = false;

    // Wheel zoom configuration
    this.wheelZoomConfig = {
      enabled: true,
      sensitivity: 0.1, // Zoom factor per wheel step
      minRange: 100, // Minimum range in base pairs
      maxRange: 1000000, // Maximum range in base pairs
      smoothZoom: true, // Enable smooth zooming
      zoomToCursor: true, // DEPRECATED: Zoom towards cursor position (cursor system scheduled for removal)
    };

    // Initialize wheel zoom settings from GeneralSettingsManager
    this.initializeWheelZoomSettings();

    // Initialize aligned reads redraw timeout
    this.alignedReadsRedrawTimeout = null;

    // Wheel-zoom render coalescing: at most one commit per animation frame
    this.wheelZoomFrameHandle = null;
    this.pendingWheelZoom = null;

    // Bind methods and add global listeners once
    this.handleDocumentMouseMove = this.handleDocumentMouseMove.bind(this);
    this.handleDocumentMouseUp = this.handleDocumentMouseUp.bind(this);
    this.handleWheelZoom = this.handleWheelZoom.bind(this);
    this.handleDocumentKeyDown = this.handleDocumentKeyDown.bind(this);
    document.addEventListener('mousemove', this.handleDocumentMouseMove);
    document.addEventListener('mouseup', this.handleDocumentMouseUp);
    document.addEventListener('wheel', this.handleWheelZoom, { passive: false });
    document.addEventListener('keydown', this.handleDocumentKeyDown);
  }

  // Navigation methods

  /**
   * Resolve the chromosome/sequence/window-width the paging buttons operate on.
   * Returns null when no sequence is loaded, so each button becomes a no-op
   * instead of moving currentPosition to somewhere nothing can render.
   */
  getPagingContext() {
    const chromosome = document.getElementById('chromosomeSelect')?.value;
    if (!chromosome || !this.genomeBrowser.currentSequence || !this.genomeBrowser.currentSequence[chromosome]) {
      return null;
    }
    const sequence = this.genomeBrowser.currentSequence[chromosome];
    const { start, end } = this.genomeBrowser.currentPosition;
    return { chromosome, sequence, range: Math.max(1, end - start) };
  }

  /**
   * Commit a position produced by the previous/next/start/end buttons and
   * refresh everything that mirrors it (stats, tracks, nav bar, view title).
   */
  applyPagedPosition(chromosome, sequence, newStart, newEnd) {
    if (newStart === this.genomeBrowser.currentPosition.start && newEnd === this.genomeBrowser.currentPosition.end) {
      return; // Already at that edge - skip a full re-render
    }

    this.genomeBrowser.currentPosition = { start: newStart, end: newEnd };
    this.genomeBrowser.updateStatistics(chromosome, sequence);
    this.genomeBrowser.displayGenomeView(chromosome, sequence);
    // Update navigation bar
    this.genomeBrowser.genomeNavigationBar?.update();

    // Update current view title with new position (from navigation buttons)
    if (this.genomeBrowser.viewManager) {
      this.genomeBrowser.viewManager.updateCurrentViewPosition(chromosome, newStart + 1, newEnd, {
        source: 'navigation',
      });
    }
  }

  /**
   * Pan the current genomic view left or right by a fraction of the visible range.
   */
  panByKeyboard(direction, stepRatio = NavigationManager.KEYBOARD_PAN_STEP_RATIO) {
    const ctx = this.getPagingContext();
    if (!ctx) return false;

    const { chromosome, sequence, range } = ctx;
    const step = Math.max(1, Math.floor(range * stepRatio));
    const currentStart = this.genomeBrowser.currentPosition.start;

    let newStart = currentStart;
    if (direction === 'left') {
      if (this.circularMode) {
        newStart = (((currentStart - step) % sequence.length) + sequence.length) % sequence.length;
      } else {
        newStart = Math.max(0, currentStart - step);
      }
    } else if (direction === 'right') {
      if (this.circularMode) {
        newStart = (currentStart + step) % sequence.length;
      } else {
        const maxStart = Math.max(0, sequence.length - range);
        newStart = Math.min(maxStart, currentStart + step);
      }
    } else {
      return false;
    }

    const newEnd = this.circularMode ? newStart + range : Math.min(sequence.length, newStart + range);
    this.applyPagedPosition(chromosome, sequence, newStart, newEnd);
    return true;
  }

  /**
   * Check whether a blocking modal or native dialog is currently open.
   */
  hasOpenModal() {
    if (document.querySelector('dialog[open]')) return true;
    const modals = document.querySelectorAll('.modal:not(.floating-tool-window)');
    for (const modal of modals) {
      if (modal.classList.contains('show')) return true;
      const inlineDisplay = modal.style?.display;
      if (inlineDisplay && inlineDisplay !== 'none') return true;
    }
    return false;
  }

  /**
   * Determine whether the main genome browser should handle a global arrow key event.
   */
  shouldHandleKeyboardNavigation(e) {
    if (!e || e.defaultPrevented || e.isComposing) return false;
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
    if (this.genomeBrowser?.plasmidView?.active) return false;

    const target =
      typeof Element !== 'undefined' && e.target instanceof Element ? e.target : document.activeElement;
    if (target) {
      if (
        target.isContentEditable ||
        /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || '') ||
        target.closest?.('[contenteditable="true"], [contenteditable=""]')
      ) {
        return false;
      }

      if (
        target.closest?.(
          '[role="slider"], [role="spinbutton"], [role="listbox"], [role="option"], [role="menu"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="tab"], [role="tablist"], [role="tree"], [role="treeitem"], [role="grid"], [role="combobox"], [role="separator"]'
        )
      ) {
        return false;
      }

      if (
        target.closest?.(
          '.chat-panel, .sidebar, .floating-tool-window, #benchmarkInterface, [role="dialog"], dialog'
        )
      ) {
        return false;
      }
    }

    if (this.hasOpenModal()) return false;
    return true;
  }

  /**
   * Handle global arrow-key navigation in the main genome browser:
   * - ArrowLeft / ArrowRight: pan left / right
   * - ArrowUp / ArrowDown: zoom in / out
   */
  handleDocumentKeyDown(e) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') {
      return;
    }

    if (!this.shouldHandleKeyboardNavigation(e)) return;
    if (!this.getPagingContext()) return;

    switch (e.key) {
      case 'ArrowLeft':
        e.preventDefault();
        this.panByKeyboard('left');
        break;
      case 'ArrowRight':
        e.preventDefault();
        this.panByKeyboard('right');
        break;
      case 'ArrowUp':
        e.preventDefault();
        this.zoomIn(NavigationManager.KEYBOARD_ZOOM_FACTOR);
        break;
      case 'ArrowDown':
        e.preventDefault();
        this.zoomOut(NavigationManager.KEYBOARD_ZOOM_FACTOR);
        break;
    }
  }

  navigatePrevious() {
    const ctx = this.getPagingContext();
    if (!ctx) return;

    const newStart = Math.max(0, this.genomeBrowser.currentPosition.start - ctx.range);
    this.applyPagedPosition(
      ctx.chromosome,
      ctx.sequence,
      newStart,
      Math.min(ctx.sequence.length, newStart + ctx.range)
    );
  }

  navigateNext() {
    const ctx = this.getPagingContext();
    if (!ctx) return;

    // Clamp the start, not the end: paging into the tail of the sequence keeps
    // the current window width instead of collapsing the view.
    const lastPageStart = Math.max(0, ctx.sequence.length - ctx.range);
    const newStart = Math.min(lastPageStart, this.genomeBrowser.currentPosition.start + ctx.range);
    this.applyPagedPosition(
      ctx.chromosome,
      ctx.sequence,
      newStart,
      Math.min(ctx.sequence.length, newStart + ctx.range)
    );
  }

  navigateToStart() {
    const ctx = this.getPagingContext();
    if (!ctx) return;

    this.applyPagedPosition(ctx.chromosome, ctx.sequence, 0, Math.min(ctx.sequence.length, ctx.range));
  }

  navigateToEnd() {
    const ctx = this.getPagingContext();
    if (!ctx) return;

    this.applyPagedPosition(
      ctx.chromosome,
      ctx.sequence,
      Math.max(0, ctx.sequence.length - ctx.range),
      ctx.sequence.length
    );
  }

  // Zoom methods
  zoomIn(factor = 2) {
    const safeFactor = this.parseZoomFactor(factor);
    const currentChr = document.getElementById('chromosomeSelect').value;
    if (!currentChr || !this.genomeBrowser.currentSequence || !this.genomeBrowser.currentSequence[currentChr]) {
      return { success: false, error: 'No active chromosome or sequence loaded' };
    }

    const sequence = this.genomeBrowser.currentSequence[currentChr];
    const currentRange = this.genomeBrowser.currentPosition.end - this.genomeBrowser.currentPosition.start;
    const newRange = Math.max(100, Math.floor(currentRange / safeFactor));
    const center = Math.floor((this.genomeBrowser.currentPosition.start + this.genomeBrowser.currentPosition.end) / 2);
    const newStart = Math.max(0, center - Math.floor(newRange / 2));
    const newEnd = Math.min(sequence.length, newStart + newRange);

    this.genomeBrowser.currentPosition = { start: newStart, end: newEnd };
    this.genomeBrowser.updateStatistics(currentChr, sequence);
    this.genomeBrowser.displayGenomeView(currentChr, sequence);
    this.genomeBrowser.genomeNavigationBar.update();

    if (this.genomeBrowser.viewManager) {
      this.genomeBrowser.viewManager.updateCurrentViewPosition(currentChr, newStart + 1, newEnd, { source: 'zoom' });
    }

    return { success: true, factor: safeFactor, newRange, position: { start: newStart, end: newEnd } };
  }

  zoomOut(factor = 2) {
    const safeFactor = this.parseZoomFactor(factor);
    const currentChr = document.getElementById('chromosomeSelect').value;
    if (!currentChr || !this.genomeBrowser.currentSequence || !this.genomeBrowser.currentSequence[currentChr]) {
      return { success: false, error: 'No active chromosome or sequence loaded' };
    }

    const sequence = this.genomeBrowser.currentSequence[currentChr];
    const currentRange = this.genomeBrowser.currentPosition.end - this.genomeBrowser.currentPosition.start;
    const newRange = Math.min(sequence.length, Math.floor(currentRange * safeFactor));
    const center = Math.floor((this.genomeBrowser.currentPosition.start + this.genomeBrowser.currentPosition.end) / 2);
    const newStart = Math.max(0, center - Math.floor(newRange / 2));
    const newEnd = Math.min(sequence.length, newStart + newRange);

    this.genomeBrowser.currentPosition = { start: newStart, end: newEnd };
    this.genomeBrowser.updateStatistics(currentChr, sequence);
    this.genomeBrowser.displayGenomeView(currentChr, sequence);
    this.genomeBrowser.genomeNavigationBar.update();

    if (this.genomeBrowser.viewManager) {
      this.genomeBrowser.viewManager.updateCurrentViewPosition(currentChr, newStart + 1, newEnd, { source: 'zoom' });
    }

    return { success: true, factor: safeFactor, newRange, position: { start: newStart, end: newEnd } };
  }

  parseZoomFactor(value) {
    let factor = 2;
    if (typeof value === 'number' && isFinite(value) && value > 0) {
      factor = value;
    } else if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase().replace(/×/g, 'x');
      const stripped = normalized.endsWith('x') ? normalized.slice(0, -1) : normalized;
      const numeric = parseFloat(stripped);
      if (isFinite(numeric) && numeric > 0) {
        factor = numeric;
      }
    } else if (typeof value === 'object' && value !== null) {
      const extracted = value.factor ?? value.zoomFactor ?? value.zoom;
      if (typeof extracted === 'number' && isFinite(extracted) && extracted > 0) {
        factor = extracted;
      } else if (typeof extracted === 'string') {
        return this.parseZoomFactor(extracted);
      }
    }
    return Math.min(factor, 10);
  }

  getCurrentRegion() {
    const currentChr = document.getElementById('chromosomeSelect').value;
    return {
      chromosome: currentChr || this.genomeBrowser.currentChromosome,
      start: this.genomeBrowser.currentPosition.start,
      end: this.genomeBrowser.currentPosition.end,
      length: this.genomeBrowser.currentPosition.end - this.genomeBrowser.currentPosition.start,
    };
  }

  getAvailableChromosomes() {
    const sequences = this.genomeBrowser.currentSequence;
    return sequences && typeof sequences === 'object' ? Object.keys(sequences) : [];
  }

  /**
   * Resolve a caller-supplied chromosome name against the loaded genome.
   *
   * Agent-driven callers routinely vary the casing or the chr/chromosome prefix
   * of a real accession, and an exact key lookup alone turns those otherwise
   * valid requests into dead ends. Candidates are tried in decreasing order of
   * confidence and an ambiguous match (more than one candidate) is rejected
   * rather than guessed — navigating to the wrong contig is worse than failing.
   *
   * @param {string} chromosome Requested name
   * @returns {{name: string, matchedBy: 'exact'|'case'|'prefix'|'accession'}|null}
   */
  resolveChromosomeName(chromosome) {
    const sequences = this.genomeBrowser.currentSequence;
    const names = this.getAvailableChromosomes();
    if (!sequences || names.length === 0) return null;

    const requested = String(chromosome ?? '').trim();
    if (!requested) return null;
    // hasOwnProperty, not truthiness: "constructor" and friends are truthy on
    // any plain object and would otherwise pass as a real sequence name.
    if (Object.prototype.hasOwnProperty.call(sequences, requested)) return { name: requested, matchedBy: 'exact' };

    const onlyMatch = (predicate, matchedBy) => {
      const matches = names.filter(predicate);
      return matches.length === 1 ? { name: matches[0], matchedBy } : null;
    };
    // "chr1"/"chromosome 1" and "1" address the same sequence in different tools.
    const stripPrefix = value =>
      String(value)
        .trim()
        .toLowerCase()
        .replace(/^(chr|chrom|chromosome)[\s_-]*/, '');
    const stripVersion = value => stripPrefix(value).replace(/\.\d+$/, '');

    return (
      onlyMatch(name => name.toLowerCase() === requested.toLowerCase(), 'case') ||
      onlyMatch(name => stripPrefix(name) === stripPrefix(requested), 'prefix') ||
      // Accessions are commonly cited with or without their version suffix
      // (U00096 vs U00096.3).
      onlyMatch(name => stripVersion(name) === stripVersion(requested), 'accession')
    );
  }

  navigateToPosition(requestedChromosome, start, end) {
    const gb = this.genomeBrowser;
    const available = this.getAvailableChromosomes();
    const resolved = this.resolveChromosomeName(requestedChromosome);

    // Validate before touching the view: an unknown name must not leave the
    // browser half-switched, and the caller needs the real names to retry with.
    if (!resolved) {
      return {
        success: false,
        error: available.length
          ? `Chromosome "${requestedChromosome}" not found in loaded genome data. ` +
            `Available chromosomes: ${available.join(', ')}`
          : `Chromosome "${requestedChromosome}" not found: no genome sequence is loaded`,
        requestedChromosome,
        availableChromosomes: available,
      };
    }

    const chromosome = resolved.name;
    const currentChr = document.getElementById('chromosomeSelect').value;

    if (currentChr !== chromosome) {
      if (typeof gb.selectChromosome === 'function') {
        gb.selectChromosome(chromosome);
      } else {
        const chrSelect = document.getElementById('chromosomeSelect');
        if (chrSelect) chrSelect.value = chromosome;
      }
    }

    const sequence = gb.currentSequence[chromosome];
    if (!sequence) {
      return {
        success: false,
        error: `Chromosome "${chromosome}" has no sequence data loaded`,
        availableChromosomes: available,
      };
    }

    const validatedStart = Math.max(0, start - 1);
    const validatedEnd = Math.min(sequence.length, end);

    if (validatedStart >= validatedEnd) {
      const outOfBounds = start > sequence.length;
      return {
        success: false,
        error: outOfBounds
          ? `Position ${start} is past the end of ${chromosome} (length ${sequence.length} bp)`
          : `Invalid position range: ${start}-${end}`,
        chromosome,
        sequenceLength: sequence.length,
      };
    }

    gb.currentPosition = { start: validatedStart, end: validatedEnd };
    gb.currentChromosome = chromosome;
    gb.updateStatistics(chromosome, sequence);
    gb.displayGenomeView(chromosome, sequence);
    if (gb.plasmidView?.active) gb.plasmidView.scrollToBase(validatedStart + 1);

    if (gb.genomeNavigationBar) gb.genomeNavigationBar.update();
    if (gb.viewManager) {
      gb.viewManager.updateCurrentViewPosition(chromosome, validatedStart + 1, validatedEnd, { source: 'navigation' });
    }

    return {
      success: true,
      chromosome,
      start: validatedStart,
      end: validatedEnd,
      // Surfaced so callers can report that the requested name was interpreted.
      ...(resolved.matchedBy === 'exact' ? {} : { requestedChromosome, chromosomeMatch: resolved.matchedBy }),
    };
  }

  jumpToGene(geneName) {
    const searchFn =
      (window.MicrobeGenomicsFunctions && window.MicrobeGenomicsFunctions.searchGeneByName) ||
      this.genomeBrowser.searchGeneByName;
    if (typeof searchFn !== 'function') {
      return { success: false, error: 'Gene search function not available' };
    }
    const gene = searchFn(geneName);
    if (!gene) {
      return { success: false, error: `Gene "${geneName}" not found`, geneName };
    }
    const navResult = this.navigateToPosition(gene.chromosome, gene.feature.start, gene.feature.end);
    if (!navResult.success) return { ...navResult, gene };
    const viewingRegion = { chromosome: navResult.chromosome, start: navResult.start + 1, end: navResult.end };
    return { ...navResult, gene, viewingRegion };
  }

  scrollLeft(bp = 1000) {
    const region = this.getCurrentRegion();
    const newStart = Math.max(0, region.start - bp);
    const shift = region.start - newStart;
    const newEnd = region.end - shift;
    return this.navigateToPosition(region.chromosome, newStart + 1, newEnd);
  }

  scrollRight(bp = 1000) {
    const region = this.getCurrentRegion();
    const sequence = this.genomeBrowser.currentSequence && this.genomeBrowser.currentSequence[region.chromosome];
    const maxEnd = sequence ? sequence.length : Infinity;
    const newEnd = Math.min(maxEnd, region.end + bp);
    const shift = newEnd - region.end;
    const newStart = region.start + shift;
    return this.navigateToPosition(region.chromosome, newStart + 1, newEnd);
  }

  resetZoom() {
    const currentChr = document.getElementById('chromosomeSelect').value;
    if (!currentChr || !this.genomeBrowser.currentSequence || !this.genomeBrowser.currentSequence[currentChr]) return;

    const sequence = this.genomeBrowser.currentSequence[currentChr];
    this.genomeBrowser.currentPosition = { start: 0, end: Math.min(10000, sequence.length) };
    this.genomeBrowser.updateStatistics(currentChr, sequence);
    this.genomeBrowser.displayGenomeView(currentChr, sequence);
    // Update navigation bar
    this.genomeBrowser.genomeNavigationBar.update();
  }

  /**
   * Handle mouse wheel zoom functionality
   */
  handleWheelZoom(e) {
    // Check if wheel zoom is enabled
    if (!this.wheelZoomConfig.enabled) return;
    if (this.wheelZoomConfig.requireModifier && !e.ctrlKey && !e.metaKey) return;

    // Only handle wheel events on genome browser areas
    const genomeBrowserElement = e.target.closest(
      '.genome-browser, .sequence-track, .sequence-line-track, .gene-track, .gc-track, .reads-track, .tracks-container'
    );
    if (!genomeBrowserElement) return;

    // Check if the event target is within a scrollable reads container
    const scrollableReadsContainer = e.target.closest('.reads-scroll-container');
    if (scrollableReadsContainer) {
      // Let the reads track handle its own scrolling unless modifier keys are pressed
      if (!e.ctrlKey && !e.metaKey) {
        console.log('🔍 [NavigationManager] Event in scrollable reads container, delegating to TrackRenderer');
        return; // Don't handle zoom, let TrackRenderer handle scrolling
      }
      console.log('🔍 [NavigationManager] Modifier key pressed in reads container, handling zoom');
    }

    // Prevent default scrolling behavior
    e.preventDefault();

    const currentChr = document.getElementById('chromosomeSelect').value;
    if (!currentChr || !this.genomeBrowser.currentSequence || !this.genomeBrowser.currentSequence[currentChr]) {
      return;
    }

    const sequence = this.genomeBrowser.currentSequence[currentChr];
    const currentRange = this.genomeBrowser.currentPosition.end - this.genomeBrowser.currentPosition.start;

    // Determine zoom direction and factor
    const zoomDirection = Math.sign(e.deltaY) * (this.wheelZoomConfig.inverted ? -1 : 1); // Positive = zoom out, negative = zoom in

    // Check if cursor is over genes track and if it has custom zoom sensitivity
    let sensitivity = this.wheelZoomConfig.sensitivity;
    const genesTrackElement = e.target.closest('.gene-track');
    if (genesTrackElement && this.genomeBrowser.trackRenderer) {
      const genesSettings = this.genomeBrowser.trackRenderer.getTrackSettings('genes');
      if (genesSettings.overrideGlobalZoom && genesSettings.wheelZoomSensitivity !== undefined) {
        sensitivity = genesSettings.wheelZoomSensitivity;
        console.log('🎯 Using genes track custom zoom sensitivity:', sensitivity);
      }
    }

    const zoomFactor = 1 + sensitivity * Math.abs(e.deltaY / 100);

    let newRange;
    if (zoomDirection > 0) {
      // Zoom out
      newRange = Math.min(this.wheelZoomConfig.maxRange, Math.min(sequence.length, currentRange * zoomFactor));
    } else {
      // Zoom in
      newRange = Math.max(this.wheelZoomConfig.minRange, currentRange / zoomFactor);
    }

    // If range hasn't changed significantly, skip update
    if (Math.abs(newRange - currentRange) < 1) return;

    let newStart;
    let newEnd;

    if (this.wheelZoomConfig.zoomToCursor) {
      // Calculate cursor position within the genome browser
      const browserRect = genomeBrowserElement.getBoundingClientRect();
      const relativeX = e.clientX - browserRect.left;
      const cursorRatio = relativeX / browserRect.width;

      // Calculate focal point in genomic coordinates
      const focalPoint = this.genomeBrowser.currentPosition.start + currentRange * cursorRatio;

      // Calculate new range around focal point
      const beforeFocal = newRange * cursorRatio;
      const afterFocal = newRange - beforeFocal;

      newStart = Math.max(0, Math.round(focalPoint - beforeFocal));
      newEnd = Math.min(sequence.length, Math.round(focalPoint + afterFocal));

      // Adjust if we hit boundaries
      if (newStart === 0) {
        newEnd = Math.min(sequence.length, newRange);
      } else if (newEnd === sequence.length) {
        newStart = Math.max(0, sequence.length - newRange);
      }
    } else {
      // Zoom to center
      const center = Math.floor(
        (this.genomeBrowser.currentPosition.start + this.genomeBrowser.currentPosition.end) / 2
      );
      newStart = Math.max(0, Math.round(center - newRange / 2));
      newEnd = Math.min(sequence.length, newStart + newRange);

      // Adjust if we hit boundaries
      if (newEnd === sequence.length) {
        newStart = Math.max(0, sequence.length - newRange);
      }
    }

    // Update position synchronously so rapid wheel events compound correctly
    // even though the render below is coalesced.
    this.genomeBrowser.currentPosition = { start: Math.round(newStart), end: Math.round(newEnd) };

    // A trackpad emits wheel events far faster than the display refreshes.
    // Committing the render per event stacked several full track rebuilds into
    // a single frame; coalescing collapses them to one commit per frame.
    this.scheduleWheelZoomCommit({ currentChr, sequence, zoomDirection });

    // Guarded explicitly: the four toLocaleString() calls below are *arguments*,
    // so they would still run on every wheel event even when console.log is a
    // no-op. Only build them when verbose logging is actually on.
    if (window.CodeXomicsDebug?.isEnabled?.()) {
      console.log('🔍 [WHEEL-ZOOM]', {
        direction: zoomDirection > 0 ? 'out' : 'in',
        oldRange: currentRange.toLocaleString(),
        newRange: Math.round(newEnd - newStart).toLocaleString(),
        position: `${newStart.toLocaleString()}-${newEnd.toLocaleString()}`,
        zoomToCursor: this.wheelZoomConfig.zoomToCursor,
      });
    }
  }

  /**
   * Coalesce wheel-zoom rendering into a single requestAnimationFrame.
   *
   * Only the latest pending state is kept: intermediate frames within the same
   * tick are superseded, since `currentPosition` has already been advanced by
   * every wheel event that arrived.
   */
  scheduleWheelZoomCommit(pending) {
    this.pendingWheelZoom = pending;
    if (this.wheelZoomFrameHandle !== null && this.wheelZoomFrameHandle !== undefined) return;

    const schedule =
      typeof requestAnimationFrame === 'function' ? requestAnimationFrame : callback => setTimeout(callback, 16);

    this.wheelZoomFrameHandle = schedule(() => {
      this.wheelZoomFrameHandle = null;
      const state = this.pendingWheelZoom;
      this.pendingWheelZoom = null;
      if (state) this.commitWheelZoom(state);
    });
  }

  /** Apply the visible effects of a wheel zoom. Runs at most once per frame. */
  commitWheelZoom({ currentChr, sequence, zoomDirection }) {
    if (
      this.genomeBrowser.currentChromosome !== currentChr ||
      this.genomeBrowser.currentSequence?.[currentChr] !== sequence
    ) {
      return;
    }
    const { start, end } = this.genomeBrowser.currentPosition;

    this.genomeBrowser.updateStatistics(currentChr, sequence);

    // Handle aligned reads track differently - use delayed redraw
    this.handleAlignedReadsZoom(currentChr, sequence);

    // Update navigation bar
    if (this.genomeBrowser.genomeNavigationBar) {
      this.genomeBrowser.genomeNavigationBar.update();
    }

    // Update current view title with new position (from wheel zoom)
    if (this.genomeBrowser.viewManager) {
      this.genomeBrowser.viewManager.updateCurrentViewPosition(currentChr, start + 1, end, { source: 'zoom' });
    }

    if (this.wheelZoomConfig.feedback === false) return;
    this.showWheelZoomFeedback(zoomDirection, Math.round(end - start), {
      chromosome: currentChr,
      start,
      end,
      sequenceLength: sequence.length,
    });
  }

  /**
   * Handle aligned reads track zoom with delayed redraw
   */
  handleAlignedReadsZoom(currentChr, sequence) {
    this.cancelAlignedReadsRedraw();

    // Check if aligned reads track exists and is visible
    const readsTrack = document.querySelector('.reads-track');
    const hasAlignedReads = readsTrack && readsTrack.offsetParent !== null;

    if (hasAlignedReads && !this.genomeBrowser.genomeViewRenderController) {
      // For aligned reads track: update other tracks immediately, but delay reads redraw
      console.log('🔍 [WHEEL-ZOOM] Aligned reads detected - using delayed redraw');

      // Immediately update non-reads tracks (sequence, genes, GC, etc.)
      this.updateNonReadsTracksOnly(currentChr, sequence);

      // Delay aligned reads track redraw until scrolling stops
      this.alignedReadsRedrawTimeout = setTimeout(() => {
        this.alignedReadsRedrawTimeout = null;
        console.log('🔍 [WHEEL-ZOOM] Redrawing aligned reads track after zoom delay');
        this.updateAlignedReadsTrackOnly(currentChr);
      }, 300); // 300ms delay after last wheel event
    } else {
      // Start a full redraw if the visible tracks are being replaced.
      this.genomeBrowser.displayGenomeView(currentChr, sequence);
    }
  }

  cancelAlignedReadsRedraw() {
    clearTimeout(this.alignedReadsRedrawTimeout);
    this.alignedReadsRedrawTimeout = null;
    this.alignedReadsRedraw?.abort();
    this.alignedReadsRedraw = null;
  }

  /**
   * Update only non-reads tracks for immediate zoom response
   */
  updateNonReadsTracksOnly(currentChr, sequence) {
    // Get current viewport
    const viewport = {
      start: this.genomeBrowser.currentPosition.start,
      end: this.genomeBrowser.currentPosition.end,
    };

    try {
      // Update coordinate ruler bar
      const coordinateRulerBar = document.querySelector('.coordinate-ruler-bar');
      if (coordinateRulerBar && typeof this.genomeBrowser.trackRenderer?.createCoordinateRulerBar === 'function') {
        const nextRulerBar = this.genomeBrowser.trackRenderer.createCoordinateRulerBar(currentChr);
        if (nextRulerBar) {
          coordinateRulerBar.replaceWith(nextRulerBar);
        }
      }

      // Update single-line sequence track
      const sequenceTrack = document.querySelector(
        '.sequence-line-track .track-content, .sequence-track .track-content'
      );
      if (sequenceTrack) {
        sequenceTrack.querySelectorAll('[data-track-id]').forEach(el => {
          this.genomeBrowser.trackRenderer?.cleanupCanvasRenderer?.(el.getAttribute('data-track-id'));
        });
        const sequenceElement = this.genomeBrowser.trackRenderer.createSequenceLineTrack(currentChr, sequence);
        if (sequenceElement) {
          // Extract only the track content, not the entire track with header
          const sequenceContent = sequenceElement.querySelector('.track-content');
          if (sequenceContent) {
            sequenceTrack.innerHTML = '';
            // Copy child nodes one by one to avoid spread operator issues
            while (sequenceContent.firstChild) {
              sequenceTrack.appendChild(sequenceContent.firstChild);
            }
          }
        }
      }

      // Update genes track
      const genesTrack = document.querySelector('.gene-track .track-content');
      if (genesTrack) {
        const genesElement = this.genomeBrowser.trackRenderer.createGeneTrack(currentChr);
        if (genesElement) {
          // Extract only the track content, not the entire track with header
          const genesContent = genesElement.querySelector('.track-content');
          if (genesContent) {
            genesTrack.innerHTML = '';
            // Copy child nodes one by one to avoid spread operator issues
            while (genesContent.firstChild) {
              genesTrack.appendChild(genesContent.firstChild);
            }
          }
        }
      }

      // Update primer track
      const primerTrack = document.querySelector('.primer-track .track-content');
      if (primerTrack) {
        const primerElement = this.genomeBrowser.trackRenderer.createPrimerTrack(currentChr);
        if (primerElement) {
          const primerContent = primerElement.querySelector('.track-content');
          if (primerContent) {
            this.genomeBrowser.trackRenderer.adoptPrimerTrackContent(primerTrack, primerContent);
          }
        }
      }

      // Update GC track
      const gcTrack = document.querySelector('.gc-track .track-content');
      if (gcTrack) {
        const gcElement = this.genomeBrowser.trackRenderer.createGCTrack(currentChr, sequence);
        if (gcElement) {
          // Extract only the track content, not the entire track with header
          const gcContent = gcElement.querySelector('.track-content');
          if (gcContent) {
            gcTrack.innerHTML = '';
            // Copy child nodes one by one to avoid spread operator issues
            while (gcContent.firstChild) {
              gcTrack.appendChild(gcContent.firstChild);
            }
          }
        }
      }

      // Update variant tracks
      const variantTracks = document.querySelectorAll('.variant-track');
      variantTracks.forEach((variantTrack, index) => {
        try {
          const trackContent = variantTrack.querySelector('.track-content');
          if (!trackContent) return;

          const fileId = variantTrack.dataset.fileId;
          let newTrackContent;

          if (fileId) {
            // Multi-file mode: find the specific VCF file
            const vcfFiles = this.genomeBrowser.multiFileManager.getVcfFiles();
            const vcfFile = vcfFiles.find(f => f.metadata.id === fileId);

            if (vcfFile) {
              newTrackContent = this.genomeBrowser.trackRenderer.createVariantTrackContent(
                currentChr,
                vcfFile,
                viewport
              );
            }
          }

          if (!newTrackContent) {
            // Legacy mode or fallback
            newTrackContent = this.genomeBrowser.trackRenderer.createLegacyVariantTrackContent(currentChr, viewport);
          }

          if (newTrackContent) {
            trackContent.innerHTML = '';
            while (newTrackContent.firstChild) {
              trackContent.appendChild(newTrackContent.firstChild);
            }
            trackContent.style.height = newTrackContent.style.height || '80px';
          }
        } catch (error) {
          console.error(`🔍 [WHEEL-ZOOM] Error updating variant track ${index + 1}:`, error);
        }
      });

      console.log('🔍 [WHEEL-ZOOM] Updated non-reads tracks immediately');

      this.genomeBrowser.lastRenderedPosition = { start: viewport.start, end: viewport.end };

      // Update the docked sequence panel (bottom/right) for the new zoom
      // viewport. This partial redraw path bypasses displayGenomeView, so
      // without this call the sequence panel would stay at the pre-zoom range.
      this.genomeBrowser.handleBottomSequencePanel?.(currentChr, sequence);

      // Reposition persistent highlights for the new viewport. This partial
      // redraw path (used on wheel/trackpad zoom when a reads track is present)
      // bypasses displayGenomeView, so highlights would otherwise keep stale
      // positions until the next full render.
      this.genomeBrowser.highlightManager?.renderHighlights();
    } catch (error) {
      console.error('🔍 [WHEEL-ZOOM] Error updating non-reads tracks:', error);
      // Fallback to full redraw if partial update fails
      this.genomeBrowser.displayGenomeView(currentChr, sequence);
    }
  }

  /**
   * Update only aligned reads track after zoom delay
   */
  async updateAlignedReadsTrackOnly(currentChr) {
    if (this.genomeBrowser.currentChromosome !== currentChr) return;
    this.cancelAlignedReadsRedraw();
    const controller = new AbortController();
    this.alignedReadsRedraw = controller;
    const { signal } = controller;
    const viewport = {
      start: this.genomeBrowser.currentPosition.start,
      end: this.genomeBrowser.currentPosition.end,
    };
    const isCurrent = track => {
      const { currentChromosome, currentPosition } = this.genomeBrowser;
      return (
        !signal.aborted &&
        track.isConnected &&
        currentChromosome === currentChr &&
        currentPosition?.start === viewport.start &&
        currentPosition.end === viewport.end
      );
    };

    try {
      // Find all reads tracks and update them
      const readsTracks = document.querySelectorAll('.reads-track > .track-content');
      await Promise.all(
        Array.from(readsTracks, async (readsTrackContent, index) => {
          try {
            console.log(`🔍 [WHEEL-ZOOM] Updating reads track ${index + 1}/${readsTracks.length}`);

            // Get the parent reads track to identify which BAM file this belongs to
            const readsTrack = readsTrackContent.closest('.reads-track');
            const fileId = readsTrack?.dataset?.fileId;

            if (fileId) {
              // Find the specific BAM file
              const bamFiles = this.genomeBrowser.multiFileManager.getBamFiles();
              const bamFile = bamFiles.find(f => f.metadata.id === fileId);

              if (bamFile) {
                // Create only the track content (without header)
                const newTrackContent = await this.genomeBrowser.trackRenderer.createSingleReadsTrackContent(
                  currentChr,
                  bamFile,
                  viewport,
                  signal
                );
                if (newTrackContent && isCurrent(readsTrackContent)) {
                  readsTrackContent.innerHTML = '';
                  readsTrackContent.appendChild(newTrackContent);
                }
              }
            } else {
              // Fallback for tracks without fileId (legacy reads tracks)
              console.log(`🔍 [WHEEL-ZOOM] No fileId found, using legacy reads track content method`);
              const newTrackContent = await this.genomeBrowser.trackRenderer.createLegacyReadsTrackContent(
                currentChr,
                viewport,
                signal
              );
              if (newTrackContent && isCurrent(readsTrackContent)) {
                // Copy the inner content from the new track content to the existing track content
                readsTrackContent.innerHTML = '';
                while (newTrackContent.firstChild) {
                  readsTrackContent.appendChild(newTrackContent.firstChild);
                }
                // Copy styles
                readsTrackContent.style.height = newTrackContent.style.height;
              }
            }
          } catch (error) {
            if (!signal.aborted) console.error(`🔍 [WHEEL-ZOOM] Error updating reads track ${index + 1}:`, error);
          }
        })
      );

      console.log('🔍 [WHEEL-ZOOM] Aligned reads track redraw completed');
    } catch (error) {
      console.error('🔍 [WHEEL-ZOOM] Error updating aligned reads track:', error);
    } finally {
      if (this.alignedReadsRedraw === controller) this.alignedReadsRedraw = null;
    }
  }

  /**
   * Configure wheel zoom settings
   */
  configureWheelZoom(config) {
    this.wheelZoomConfig = { ...this.wheelZoomConfig, ...config };
    console.log('🔍 [WHEEL-ZOOM] Configuration updated:', this.wheelZoomConfig);
  }

  /**
   * Enable/disable wheel zoom
   */
  setWheelZoomEnabled(enabled) {
    this.wheelZoomConfig.enabled = enabled;
    console.log(`🔍 [WHEEL-ZOOM] ${enabled ? 'Enabled' : 'Disabled'}`);
  }

  /**
   * Set circular browsing mode
   * When enabled, navigation wraps around from end to start and vice versa
   */
  setCircularMode(enabled) {
    this.circularMode = enabled;
    console.log(`🔄 [CIRCULAR-MODE] ${enabled ? 'Enabled' : 'Disabled'}`);
  }

  /**
   * Initialize wheel zoom settings from GeneralSettingsManager
   */
  initializeWheelZoomSettings() {
    // Wait for GeneralSettingsManager to be available
    setTimeout(() => {
      if (typeof window !== 'undefined' && window.generalSettingsManager && window.generalSettingsManager.settings) {
        const settings = window.generalSettingsManager.settings;
        this.configureWheelZoom({
          enabled: settings.enableWheelZoom,
          inverted: settings.invertWheelZoom,
          requireModifier: settings.wheelZoomModifier,
          feedback: settings.wheelZoomFeedback,
          sensitivity: settings.wheelZoomSensitivity,
          zoomToCursor: settings.wheelZoomToCursor,
          minRange: settings.wheelZoomMinRange,
          maxRange: settings.wheelZoomMaxRange,
        });
        console.log('🔍 [WHEEL-ZOOM] Settings initialized from GeneralSettingsManager');
      }
    }, 100);
  }

  /**
   * Show visual feedback for wheel zoom operations.
   *
   * The HUD is built once and then only its text and meter are updated, so a
   * trackpad gesture that commits every frame does not rebuild DOM each time.
   */
  showWheelZoomFeedback(direction, newRange, context = {}) {
    const indicator = this.getWheelZoomIndicator();
    const parts = this.wheelZoomIndicatorParts;
    const zoomingOut = direction > 0;

    // Log-scale meter between the configured minimum span and the widest span
    // this sequence allows. A view opened wider than the wheel limit (e.g. the
    // whole genome) still reads as full rather than overflowing.
    const minRange = Math.max(1, this.wheelZoomConfig.minRange || 1);
    const configuredMax = context.sequenceLength
      ? Math.min(this.wheelZoomConfig.maxRange, context.sequenceLength)
      : this.wheelZoomConfig.maxRange;
    const maxRange = Math.max(minRange + 1, configuredMax, newRange);
    const fraction = Math.min(1, Math.max(0, Math.log(newRange / minRange) / Math.log(maxRange / minRange)));

    let actionText = zoomingOut ? 'Zoom out' : 'Zoom in';
    if (!zoomingOut && newRange <= minRange) actionText = 'Max zoom';
    if (zoomingOut && newRange >= configuredMax) actionText = 'Widest view';

    indicator.classList.toggle('zoom-out', zoomingOut);
    indicator.classList.toggle('zoom-in', !zoomingOut);
    parts.iconSign.setAttribute('d', zoomingOut ? 'M7.5 10.5h6' : 'M7.5 10.5h6M10.5 7.5v6');
    parts.action.textContent = actionText;
    parts.span.textContent = this.formatRange(newRange);
    parts.meterFill.style.width = `${(fraction * 100).toFixed(1)}%`;
    parts.meterMin.textContent = this.formatRange(minRange);
    parts.meterMax.textContent = this.formatRange(maxRange);

    if (context.chromosome && Number.isFinite(context.start) && Number.isFinite(context.end)) {
      parts.chromosome.textContent = context.chromosome;
      parts.coords.textContent = `${(context.start + 1).toLocaleString()} – ${context.end.toLocaleString()}`;
      parts.location.hidden = false;
    } else {
      parts.location.hidden = true;
    }

    this.positionWheelZoomIndicator(indicator);
    indicator.classList.add('active');

    // Update genome browser cursor
    const genomeBrowser = document.querySelector('.genome-browser');
    if (genomeBrowser) {
      genomeBrowser.classList.add('wheel-zooming');
      genomeBrowser.classList.toggle('zoom-out', zoomingOut);
    }

    // Hide indicator after delay
    clearTimeout(this.zoomFeedbackTimeout);
    this.zoomFeedbackTimeout = setTimeout(() => {
      indicator.classList.remove('active');
      if (genomeBrowser) {
        genomeBrowser.classList.remove('wheel-zooming', 'zoom-out');
      }
    }, 1200);
  }

  /** Create the wheel-zoom HUD once and cache references to its live parts. */
  getWheelZoomIndicator() {
    let indicator = document.getElementById('wheelZoomIndicator');
    if (indicator && this.wheelZoomIndicatorParts) return indicator;

    if (!indicator) {
      indicator = document.createElement('div');
      indicator.id = 'wheelZoomIndicator';
      document.body.appendChild(indicator);
    }
    indicator.className = 'wheel-zoom-indicator';
    indicator.setAttribute('role', 'status');
    indicator.setAttribute('aria-live', 'polite');
    indicator.innerHTML = `
      <div class="wzi-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
             stroke-linecap="round" stroke-linejoin="round">
          <circle cx="10.5" cy="10.5" r="6.5"></circle>
          <path d="M15.5 15.5L20 20"></path>
          <path class="wzi-icon-sign" d="M7.5 10.5h6M10.5 7.5v6"></path>
        </svg>
      </div>
      <div class="wzi-body">
        <div class="wzi-header">
          <span class="wzi-action"></span>
          <span class="wzi-span"></span>
        </div>
        <div class="wzi-meter" aria-hidden="true">
          <div class="wzi-meter-track"><div class="wzi-meter-fill"></div></div>
          <div class="wzi-meter-scale">
            <span class="wzi-meter-min"></span>
            <span class="wzi-meter-max"></span>
          </div>
        </div>
        <div class="wzi-location">
          <span class="wzi-chromosome"></span><span class="wzi-coords"></span>
        </div>
      </div>
    `;

    this.wheelZoomIndicatorParts = {
      iconSign: indicator.querySelector('.wzi-icon-sign'),
      action: indicator.querySelector('.wzi-action'),
      span: indicator.querySelector('.wzi-span'),
      meterFill: indicator.querySelector('.wzi-meter-fill'),
      meterMin: indicator.querySelector('.wzi-meter-min'),
      meterMax: indicator.querySelector('.wzi-meter-max'),
      location: indicator.querySelector('.wzi-location'),
      chromosome: indicator.querySelector('.wzi-chromosome'),
      coords: indicator.querySelector('.wzi-coords'),
    };
    return indicator;
  }

  /** Centre the HUD over the visible part of the genome viewer, not the window. */
  positionWheelZoomIndicator(indicator) {
    const viewer = document.getElementById('genomeViewer');
    const rect = viewer?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) {
      indicator.style.left = '';
      indicator.style.top = '';
      return;
    }
    const top = Math.max(rect.top, 0);
    const bottom = Math.min(rect.bottom, window.innerHeight);
    indicator.style.left = `${Math.round(rect.left + rect.width / 2)}px`;
    indicator.style.top = `${Math.round(top + Math.max(0, bottom - top) / 2)}px`;
  }

  /**
   * Format a span in base pairs with genomic units (bp / kb / Mb) and three
   * significant figures, e.g. 1,212 bp -> "1.21 kb", 754,039 bp -> "754 kb".
   */
  formatRange(range) {
    const value = Math.round(range);
    if (value < 1000) return `${value} bp`;
    const [scaled, unit] = value >= 999500 ? [value / 1000000, 'Mb'] : [value / 1000, 'kb'];
    const digits = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
    return `${scaled.toFixed(digits)} ${unit}`;
  }

  // Position navigation
  goToPosition() {
    const input = document.getElementById('positionInput').value.trim();
    this.parseAndGoToPosition(input);
  }

  performGoto() {
    const input = document.getElementById('modalPositionInput').value.trim();
    this.parseAndGoToPosition(input);
    document.getElementById('gotoModal').classList.remove('show');
  }

  parseAndGoToPosition(input) {
    if (!input) return;

    const currentChr = document.getElementById('chromosomeSelect').value;
    if (!currentChr || !this.genomeBrowser.currentSequence || !this.genomeBrowser.currentSequence[currentChr]) {
      this.genomeBrowser.showNotification?.('Please select a chromosome first', 'warning');
      return;
    }

    const sequence = this.genomeBrowser.currentSequence[currentChr];
    let start;
    let end;

    // Parse different formats: "1000", "1000-2000", "chr1:1000-2000"
    if (input.includes(':')) {
      const [, range] = input.split(':');
      if (range.includes('-')) {
        const [s, e] = range.split('-');
        start = parseInt(s) - 1; // Convert to 0-based
        end = parseInt(e);
      } else {
        start = parseInt(range) - 1;
        end = start + 1000;
      }
    } else if (input.includes('-')) {
      const [s, e] = input.split('-');
      start = parseInt(s) - 1;
      end = parseInt(e);
    } else {
      start = parseInt(input) - 1;
      end = start + 1000;
    }

    // Validate and adjust bounds
    start = Math.max(0, start);
    end = Math.min(sequence.length, end);

    if (start >= end) {
      this.genomeBrowser.showNotification?.('Invalid position range', 'warning');
      return;
    }

    this.genomeBrowser.currentPosition = { start, end };
    this.genomeBrowser.updateStatistics(currentChr, sequence);
    this.genomeBrowser.displayGenomeView(currentChr, sequence);
    // Update navigation bar
    this.genomeBrowser.genomeNavigationBar.update();

    // Update current view title with new position (from position input)
    if (this.genomeBrowser.viewManager) {
      this.genomeBrowser.viewManager.updateCurrentViewPosition(currentChr, start + 1, end, { source: 'navigation' });
    }
  }

  // Search functionality
  showSearchModal() {
    const modal = document.getElementById('searchModal');
    if (modal) {
      modal.classList.add('show');
      document.getElementById('modalSearchInput').focus();
    }
  }

  showGotoModal() {
    const modal = document.getElementById('gotoModal');
    if (modal) {
      modal.classList.add('show');
      document.getElementById('modalPositionInput').focus();
    }
  }

  quickSearch() {
    const query = document.getElementById('searchInput').value.trim();
    if (query) {
      this.performSearch(query);
    }
  }

  performSearch(query = null, options = {}) {
    const failSearch = (code, error) => {
      if (!options.toolSearch) this.genomeBrowser.showNotification?.(error, 'warning');
      if (code === 'INVALID_SEARCH_DATA') this.genomeBrowser.updateStatus?.(error);
      return { success: false, code, error, results: [], count: 0 };
    };
    // An explicit non-string input is invalid, never a reason to use the
    // current UI query. The modal/toolbar still uses its own text when omitted.
    const searchQuery = query ?? (options.toolSearch ? null : document.getElementById('searchInput').value.trim());
    if (searchQuery == null && options.toolSearch) {
      return failSearch('QUERY_REQUIRED', 'Provide a search query.');
    }
    if (typeof searchQuery !== 'string') {
      return failSearch('INVALID_SEARCH_QUERY', 'The search query must be text.');
    }
    if (!searchQuery) return;
    if (options.featureType != null && typeof options.featureType !== 'string') {
      return failSearch('INVALID_FEATURE_TYPE', 'The feature type must be text.');
    }

    const currentChr = document.getElementById('chromosomeSelect').value;
    if (!currentChr || !this.genomeBrowser.currentSequence || !this.genomeBrowser.currentSequence[currentChr]) {
      return failSearch('CHROMOSOME_REQUIRED', 'Please select a chromosome first');
    }

    // Tool queries describe annotation search independently of toolbar preferences.
    const searchSettings = options.toolSearch
      ? {
          ...this.getDefaultSearchSettings(),
          ...options,
          searchSequence: false,
          searchProtein: false,
          saveHistory: false,
          highlightMatches: false,
        }
      : { ...this.getCurrentSearchSettings(), ...options };

    // Clear previous search results before starting new search
    this.clearSearchResults();
    this.clearSearchHighlights();

    const sequence = this.genomeBrowser.currentSequence[currentChr];
    if (typeof sequence !== 'string') {
      return failSearch('INVALID_SEARCH_DATA', 'Search could not complete because the loaded record is not text.');
    }
    const caseSensitive = searchSettings.caseSensitive;
    const includeReverseComplement = searchSettings.reverseComplement;

    // Prepare search query based on case sensitivity
    const searchTerm = caseSensitive ? searchQuery : searchQuery.toUpperCase();

    const results = [];
    const startTime = Date.now();

    // 1. Search for gene names in annotations
    console.log('🔍 Search debug info:');
    console.log('  - searchSettings.searchGeneNames:', searchSettings.searchGeneNames);
    console.log('  - currentAnnotations exists:', !!this.genomeBrowser.currentAnnotations);
    console.log('  - currentChr:', currentChr);
    console.log('  - annotations for currentChr:', !!this.genomeBrowser.currentAnnotations?.[currentChr]);
    console.log('  - searchTerm:', searchTerm);
    console.log('  - caseSensitive:', caseSensitive);

    if (
      (searchSettings.searchGeneNames || searchSettings.searchFeatures || options.featureType || options.exactMatch) &&
      this.genomeBrowser.currentAnnotations &&
      this.genomeBrowser.currentAnnotations[currentChr] != null
    ) {
      const annotations = this.genomeBrowser.currentAnnotations[currentChr];
      const invalidAnnotation = () =>
        failSearch(
          'INVALID_SEARCH_DATA',
          'Search could not complete because an annotation field has an invalid data type. No complete result is available.'
        );
      if (!Array.isArray(annotations)) return invalidAnnotation();
      this.searchAnnotationRefs ??= new WeakMap();
      console.log('  - Total annotations to search:', annotations.length);

      // Parse search terms - support OR operator
      const searchTerms = this.parseSearchQuery(searchTerm);
      console.log('  - Parsed search terms:', searchTerms);

      let checkedCount = 0;
      for (const annotation of annotations) {
        if (!annotation || typeof annotation !== 'object' || Array.isArray(annotation)) return invalidAnnotation();
        // Never stringify structured types: the matching contract here is
        // text only. A type filter or match must not inspect malformed data.
        if (options.featureType && typeof annotation.type !== 'string') return invalidAnnotation();
        if (options.featureType && annotation.type.toLowerCase() !== options.featureType.toLowerCase()) continue;
        if (annotation.qualifiers != null || options.toolSearch) {
          const qualifiers = annotation.qualifiers ?? {};
          if (typeof annotation.type !== 'string' || typeof qualifiers !== 'object' || Array.isArray(qualifiers)) {
            return invalidAnnotation();
          }
          checkedCount++;
          // Keep the existing first-qualifier-value behavior. A non-text
          // effective value is invalid, not an alternate searchable string.
          const qualifierText = key => {
            // The existing helper treats a falsy scalar as missing. Distinguish
            // real absent/empty text from present false/zero numeric values.
            const raw = qualifiers[key];
            const first = Array.isArray(raw) ? raw[0] : raw;
            // FileManager represents a bare GenBank /note as true. It has no text to match.
            if (key === 'note' && first === true) return '';
            if (first != null && typeof first !== 'string') return first;
            return this.genomeBrowser.getQualifierValue(qualifiers, key) ?? '';
          };
          const geneName = qualifierText('gene');
          const locusTag = qualifierText('locus_tag');
          const product = qualifierText('product');
          const note = qualifierText('note');
          const label = options.toolSearch ? qualifierText('label') : '';
          if ([geneName, locusTag, product, note, label].some(value => typeof value !== 'string')) {
            // Discard the whole partial search instead of silently omitting
            // malformed records and representing the remainder as complete.
            return invalidAnnotation();
          }

          if (
            options.exactMatch &&
            ![geneName, locusTag, product, note, label, annotation.type].some(
              value => value && (caseSensitive ? value : value.toUpperCase()) === searchTerm
            )
          ) {
            continue;
          }
          const explicit = options.featureType || options.exactMatch;
          const fields = [];
          if (explicit || searchSettings.searchGeneNames) fields.push(geneName, locusTag);
          if (explicit || searchSettings.searchFeatures) fields.push(product, note);
          if (explicit || options.toolSearch) fields.push(annotation.type);
          if (options.toolSearch) fields.push(label);
          const normalized = fields.map(value => (caseSensitive ? value : value.toUpperCase()));
          const matchedTerms = searchTerms.filter(term =>
            normalized.some(value =>
              !explicit && searchSettings.partialMatches === false ? value === term : value.includes(term)
            )
          );

          if (matchedTerms.length) {
            // CRITICAL FIX: Create streamlined annotation without verbose note field to prevent token overflow
            const streamlinedAnnotation = {
              start: annotation.start,
              end: annotation.end,
              type: annotation.type,
              strand: annotation.strand,
              qualifiers: {
                gene: geneName,
                ...(label && { label }),
                locus_tag: locusTag,
                product: product,
                // NOTE: Intentionally excluding 'note' field to prevent token overflow
                // as note fields can contain thousands of characters and cause LLM token limits
              },
            };

            const result = {
              type: 'gene',
              position: annotation.start,
              end: annotation.end,
              name: geneName || locusTag || label || annotation.type,
              details: `${annotation.type}: ${product || 'No description'}`,
              annotation: streamlinedAnnotation, // Use streamlined version instead of full annotation
              matchedTerms: matchedTerms,
            };
            this.searchAnnotationRefs.set(result, annotation);
            results.push(result);
          }
        }
      }
      console.log('  - Checked annotations:', checkedCount);
      console.log('  - Found results:', results.length);
    } else {
      console.log('  - Gene name search skipped due to settings or missing data');
    }

    // 2. Search for exact sequence matches
    if (!options.featureType && searchSettings.searchSequence && searchTerm.match(/^[ATGCN]+$/i)) {
      const sequenceToSearch = caseSensitive ? sequence : sequence.toUpperCase();
      // Only search if it looks like a DNA sequence
      // Check minimum length requirement
      if (searchTerm.length >= searchSettings.minLength) {
        let index = sequenceToSearch.indexOf(searchTerm);
        while (index !== -1 && results.length < searchSettings.maxResults) {
          results.push({
            type: 'sequence',
            position: index,
            end: index + searchTerm.length,
            name: `Sequence match`,
            details: `Found "${searchQuery}" at position ${index + 1}`,
          });
          index = sequenceToSearch.indexOf(searchTerm, index + 1);
        }

        // 3. Search for reverse complement if requested
        if (includeReverseComplement && searchTerm.match(/^[ATGC]+$/i)) {
          const reverseComplement = this.getReverseComplement(searchTerm);
          const rcToSearch = caseSensitive ? reverseComplement : reverseComplement.toUpperCase();

          let rcIndex = sequenceToSearch.indexOf(rcToSearch);
          while (rcIndex !== -1 && results.length < searchSettings.maxResults) {
            results.push({
              type: 'sequence',
              position: rcIndex,
              end: rcIndex + rcToSearch.length,
              name: `Reverse complement match`,
              details: `Found reverse complement "${reverseComplement}" at position ${rcIndex + 1}`,
            });
            rcIndex = sequenceToSearch.indexOf(rcToSearch, rcIndex + 1);
          }
        }
      }
    }

    if (
      !options.featureType &&
      !options.exactMatch &&
      searchSettings.searchProtein &&
      searchTerm.length >= searchSettings.minLength &&
      /^[A-Z*]+$/i.test(searchTerm)
    ) {
      const proteinHits = this.genomeBrowser.advancedSearchManager?.searchByProtein(searchQuery, {
        caseSensitive,
        scope: 'current',
        maxResults: searchSettings.maxResults,
      });
      if (proteinHits) results.push(...proteinHits);
    }

    // Check for timeout
    const elapsedTime = Date.now() - startTime;
    if (elapsedTime > searchSettings.timeout * 1000) {
      this.genomeBrowser.updateStatus('Search timed out after {{seconds}} seconds', {
        values: { seconds: searchSettings.timeout },
      });
      return;
    }

    // Sort results by position
    results.sort((a, b) => a.position - b.position);

    if (Number.isInteger(searchSettings.maxResults) && searchSettings.maxResults > 0) {
      results.splice(searchSettings.maxResults);
    }

    // Store results for navigation
    this.searchResults = results;
    this.currentSearchIndex = 0;

    // Add to search history if enabled
    if (searchSettings.saveHistory) {
      const configManager = this.genomeBrowser.configManager;
      if (configManager) {
        configManager.addSearchToHistory(searchQuery, searchSettings);
      }
    }

    // Populate search results panel
    this.populateSearchResults(results, searchQuery);
    this.genomeBrowser.activityLog?.record('searchRun', 'success', { action: 'matches', total: results.length });

    if (results.length > 0) {
      // Navigate to first result automatically
      if (!options.toolSearch) this.navigateToSearchResult(0);

      // Highlight all search matches in the current view if enabled
      if (searchSettings.highlightMatches) {
        this.highlightSearchMatches(results);
      }

      // Show brief success message
      const searchTerms = this.parseSearchQuery(searchQuery);
      const termInfo = searchTerms.length > 1 ? ` (${searchTerms.length} terms searched)` : '';
      this.genomeBrowser.updateStatus(
        `Found ${results.length} match${results.length > 1 ? 'es' : ''} for "${searchQuery}"${termInfo}`
      );
    } else {
      const searchTerms = this.parseSearchQuery(searchQuery);
      let searchInfo = `No matches found for "${searchQuery}"`;
      if (searchTerms.length > 1) {
        searchInfo += ` (searched for ${searchTerms.length} terms: ${searchTerms.join(', ')})`;
      }
      if (includeReverseComplement && searchQuery.match(/^[ATGC]+$/i)) {
        const rc = this.getReverseComplement(searchQuery);
        searchInfo += ` (also searched for reverse complement: "${rc}")`;
      }
      this.genomeBrowser.updateStatus(searchInfo);
    }
    return { success: true, results };
  }

  // Populate the search results panel
  populateSearchResults(results, searchQuery) {
    const searchResultsSection = document.getElementById('searchResultsSection');
    const searchResultsList = document.getElementById('searchResultsList');
    const viewManager = this.genomeBrowser.viewManager;
    this.searchResultsChromosome = document.getElementById('chromosomeSelect')?.value;
    this.searchResultsScroll = null;
    this.setSearchResultInspection(null);
    viewManager?.updateCurrentViewSearchResults?.(results, searchQuery);
    viewManager?.updateCurrentViewSidebarPanel('searchResultsSection', results.length > 0, null);

    if (results.length === 0) {
      this.searchResults = [];
      this.currentSearchIndex = 0;
      searchResultsList.innerHTML = '<p class="no-results" data-i18n-copy>No search results</p>';
      window.i18nManager?.updateDOM(searchResultsList);
      searchResultsSection.style.display = 'none';
      // Restore original position when no results
      this.restoreSearchResultsPosition();
      return;
    }

    // Move search results panel to the top
    this.moveSearchResultsToTop();

    // Show the search results panel
    searchResultsSection.style.display = 'block';

    const ui = this.genomeBrowser.uiManager;
    const revealed = ui.revealSidebarPanel?.('searchResultsSection', { automatic: true });
    if (revealed !== false) ui.showSidebarIfHidden();
    this.renderSearchResultsList(results, searchQuery);
    if (revealed !== false) this.restoreSearchResultsScroll();
  }

  renderSearchResultsList(results, searchQuery, selectedIndex = 0) {
    const list = document.getElementById('searchResultsList');
    this.searchResults = results;
    this.resultRevision = this.genomeBrowser.viewManager?.searchRevision?.();
    this.currentSearchIndex =
      Number.isInteger(selectedIndex) && selectedIndex >= 0 && selectedIndex < results.length ? selectedIndex : 0;
    const fragment = document.createDocumentFragment();
    const addElement = (parent, tag, className, value) => {
      const element = document.createElement(tag);
      element.className = className;
      element.textContent = value ?? '';
      parent.appendChild(element);
      return element;
    };
    const queryLabel = searchQuery ? ` for "${searchQuery}"` : '';
    const summary = addElement(
      fragment,
      'div',
      'search-results-header',
      `Found ${results.length} match${results.length > 1 ? 'es' : ''}${queryLabel}`
    );
    const matchLabel = results.length > 1 ? 'matches' : 'match';
    window.i18nManager?.bindMessage(
      summary,
      searchQuery ? `Found {{count}} ${matchLabel} for "{{query}}"` : `Found {{count}} ${matchLabel}`,
      { count: results.length, query: searchQuery }
    );
    const context = this.genomeBrowser.configManager?.getSearchSettings?.();
    results.forEach((result, index) => {
      const item = addElement(fragment, 'button', 'search-result-item');
      item.type = 'button';
      item.dataset.index = String(index);
      if (index === this.currentSearchIndex) {
        item.classList.add('selected');
        item.setAttribute('aria-current', 'true');
      }
      const header = addElement(item, 'span', 'search-result-header');
      addElement(header, 'span', 'search-result-name', result.name);
      const badge = addElement(header, 'span', 'search-result-type', result.type);
      if (typeof result.type === 'string' && /^[a-z]+$/.test(result.type)) badge.classList.add(result.type);
      const start = result.type === 'gene' ? result.position : result.position + 1;
      const end = result.end;
      const position = addElement(item, 'span', 'search-result-position', `Position: ${start}-${end}`);
      window.i18nManager?.bindMessage(position, 'Position: {{start}}-{{end}}', { start, end });
      if (result.chromosome) addElement(item, 'span', 'search-result-position', result.chromosome);
      addElement(item, 'span', 'search-result-details', result.details);
      if (result.type === 'sequence' && context?.showContext && context.contextLength > 0) {
        const sequence = this.genomeBrowser.currentSequence?.[result.chromosome || this.searchResultsChromosome];
        if (sequence) {
          const flank = context.contextLength;
          addElement(
            item,
            'code',
            'search-result-context',
            sequence.slice(Math.max(0, result.position - flank), result.position) +
              '[' +
              sequence.slice(result.position, result.end) +
              ']' +
              sequence.slice(result.end, result.end + flank)
          );
        }
      }
      item.addEventListener('click', () => this.inspectSearchResult(index));
    });
    list.replaceChildren(fragment);
  }

  saveSearchResultsScroll() {
    const list = document.getElementById('searchResultsList');
    const sidebar = document.getElementById('sidebar');
    if (list?.getClientRects().length && !sidebar?.classList.contains('collapsed')) {
      this.searchResultsScroll = { list: list.scrollTop, sidebar: sidebar.scrollTop };
    }
  }

  restoreSearchResultsScroll() {
    const list = document.getElementById('searchResultsList');
    const sidebar = document.getElementById('sidebar');
    if (list && sidebar) {
      list.scrollTop = this.searchResultsScroll?.list ?? 0;
      sidebar.scrollTop = this.searchResultsScroll?.sidebar ?? 0;
    }
  }

  returnToSearchResults() {
    this.genomeBrowser.uiManager.revealSidebarPanel('searchResultsSection');
    const list = document.getElementById('searchResultsList');
    this.restoreSearchResultsScroll();
    const current = list.querySelector('[aria-current="true"]');
    const listRect = list.getBoundingClientRect();
    const itemRect = current?.getBoundingClientRect();
    const focusTarget = itemRect && itemRect.top >= listRect.top && itemRect.bottom <= listRect.bottom ? current : list;
    focusTarget.focus({ preventScroll: true });
  }

  setSearchResultInspection(panelId) {
    this.searchInspectionPanel = panelId;
    const navigation = document.getElementById('searchResultNavigation');
    if (!navigation) return;
    const matchSection = document.getElementById('searchMatchSection');
    navigation.hidden = !panelId;
    matchSection.hidden = panelId !== 'searchMatchSection';
    if (!panelId) return;

    const index = this.currentSearchIndex;
    const count = this.searchResults.length;
    const ordinal = document.getElementById('searchResultOrdinal');
    ordinal.textContent = `Result ${index + 1} of ${count}`;
    window.i18nManager?.bindMessage(ordinal, 'Result {{index}} of {{count}}', { index: index + 1, count });
    document.getElementById('previousSearchResult').disabled = index === 0;
    document.getElementById('nextSearchResult').disabled = index >= count - 1;

    if (!matchSection.hidden) {
      const result = this.searchResults[index];
      document.getElementById('searchMatchName').textContent = result.name;
      document.getElementById('searchMatchDescription').textContent = result.details;
      const position = document.getElementById('searchMatchPosition');
      const chromosome = result.chromosome || this.searchResultsChromosome;
      const start = result.type === 'gene' ? result.position : result.position + 1;
      position.textContent = [chromosome, `${start}–${result.end}`].filter(Boolean).join(': ');
    }
  }

  inspectSearchResult(index, focusButton = document.getElementById('returnToSearchResults')) {
    const hit = this.navigateToSearchResult(index);
    if (!hit) return;
    const { result, chromosome } = hit;
    const genome = this.genomeBrowser;
    const annotations = genome.currentAnnotations?.[chromosome] || [];
    // Quick search stores a compact annotation. Resolve it against the live
    // track so Inspect shows the full, editable feature and its annotations.
    const feature = this.searchAnnotationRefs?.get(result) || result.annotation;
    const qualifier = (annotation, key) => genome.getQualifierValue(annotation.qualifiers || {}, key) || '';
    const annotation =
      feature &&
      (annotations.includes(feature)
        ? feature
        : annotations.find(
            candidate =>
              candidate.start === feature.start &&
              candidate.end === feature.end &&
              candidate.type === feature.type &&
              candidate.strand === feature.strand &&
              qualifier(candidate, 'locus_tag') === qualifier(feature, 'locus_tag') &&
              qualifier(candidate, 'gene') === qualifier(feature, 'gene') &&
              qualifier(candidate, 'product') === qualifier(feature, 'product')
          ));

    let panelId = 'searchMatchSection';
    if (annotation) {
      const operons = genome.detectOperons(annotations, chromosome);
      const operonInfo = genome.getGeneOperonInfo(annotation, operons);
      genome.trackRenderer.showGeneDetails(annotation, operonInfo, { deferDetails: false, exactFeature: true });
      panelId = genome.selectedPrimer ? 'primerDetailsSection' : 'geneDetailsSection';
    } else if (genome.selectedGene) {
      genome.uiManager.closePanel(genome.selectedPrimer ? 'primerDetailsSection' : 'geneDetailsSection');
    }

    this.setSearchResultInspection(panelId);
    if (!genome.uiManager.revealSidebarPanel(panelId, { automatic: true })) return;
    genome.uiManager.showSidebarIfHidden();
    const sidebar = document.getElementById('sidebar');
    if (sidebar) sidebar.scrollTop = 0;
    (focusButton?.disabled ? document.getElementById('returnToSearchResults') : focusButton)?.focus({
      preventScroll: true,
    });
  }

  // Navigate to a specific search result
  navigateToSearchResult(index) {
    if (this.resultRevision !== this.genomeBrowser.viewManager?.searchRevision?.()) return;
    const result = this.searchResults[index];
    if (!result) return;

    const select = document.getElementById('chromosomeSelect');
    const currentChr = result.chromosome || this.searchResultsChromosome || select.value;
    const sequence = this.genomeBrowser.currentSequence?.[currentChr];
    if (!sequence) return;
    select.value = currentChr;
    this.genomeBrowser.currentChromosome = currentChr;

    // Calculate view range with context
    const zeroBasedPosition = result.type === 'gene' ? result.position - 1 : result.position;
    const start = Math.max(0, zeroBasedPosition - 500);
    const end = Math.min(sequence.length, result.end + 500);

    this.genomeBrowser.currentPosition = { start, end };
    this.genomeBrowser.updateStatistics(currentChr, sequence);
    this.genomeBrowser.displayGenomeView(currentChr, sequence);
    // Update navigation bar
    this.genomeBrowser.genomeNavigationBar.update();

    // Highlight search matches in sequence tracks (scrolling will be triggered automatically after highlighting)
    this.highlightSearchMatches([result]);

    // Update current view title with new position (from search)
    if (this.genomeBrowser.viewManager) {
      this.genomeBrowser.viewManager.updateCurrentViewPosition(currentChr, start + 1, end, { source: 'navigation' });
    }

    this.currentSearchIndex = index;
    const list = document.getElementById('searchResultsList');
    const previous = list?.querySelector('[aria-current="true"]');
    previous?.classList.remove('selected');
    previous?.removeAttribute('aria-current');
    const selected = list?.querySelector(`[data-index="${index}"]`);
    selected?.classList.add('selected');
    selected?.setAttribute('aria-current', 'true');

    // Update status
    this.genomeBrowser.updateStatus('Showing result {{index}} of {{count}}: {{name}}', {
      values: { index: index + 1, count: this.searchResults.length, name: result.name },
    });
    return { result, chromosome: currentChr };
  }

  // Highlight search matches in sequence tracks
  highlightSearchMatches(matches) {
    matches = matches.map(match => (match.type === 'gene' ? { ...match, position: match.position - 1 } : match));
    // Highlight in bottom sequence panel (SequenceUtils)
    if (
      this.genomeBrowser.sequenceUtils &&
      typeof this.genomeBrowser.sequenceUtils.highlightSearchMatches === 'function'
    ) {
      this.genomeBrowser.sequenceUtils.highlightSearchMatches(matches);
    }

    // Also highlight in canvas sequence renderers for single-line tracks
    if (this.genomeBrowser.trackRenderer && this.genomeBrowser.trackRenderer.canvasRenderers) {
      this.genomeBrowser.trackRenderer.canvasRenderers.forEach((renderer, trackId) => {
        if (renderer && typeof renderer.highlightSearchMatches === 'function') {
          // Only highlight matches that are within the current viewport
          const currentPos = this.genomeBrowser.currentPosition;
          const viewportMatches = matches.filter(match => {
            return match.position >= currentPos.start && match.position <= currentPos.end;
          });

          if (viewportMatches.length > 0) {
            // Convert absolute positions to relative positions within the current view
            const relativeMatches = viewportMatches.map(match => ({
              ...match,
              position: match.position - currentPos.start,
              end: match.end - currentPos.start,
            }));
            renderer.highlightSearchMatches(relativeMatches);
          }
        }
      });
    }
  }

  // Auto-scroll to match position in sequence tracks
  scrollToMatchPosition(match) {
    this.genomeBrowser.sequenceUtils?.scrollToPosition?.(match.position);

    // Also scroll sequence track containers
    const sequenceTracks = document.querySelectorAll('.sequence-track, .sequence-line-track');

    sequenceTracks.forEach(track => {
      const trackContent = track.querySelector('.track-content');
      if (trackContent) {
        // Calculate the relative position of the match within the current viewport
        const currentPos = this.genomeBrowser.currentPosition;
        const viewportWidth = currentPos.end - currentPos.start;
        const matchRelativePos = (match.position - currentPos.start) / viewportWidth;

        // Scroll to center the match in the viewport
        const trackWidth = trackContent.scrollWidth;
        const scrollPosition = Math.max(0, matchRelativePos * trackWidth - trackContent.clientWidth / 2);

        trackContent.scrollTo({
          left: scrollPosition,
          behavior: 'smooth',
        });
      }
    });
  }

  // Clear search highlights from all sequence tracks
  clearSearchHighlights() {
    // Clear highlights from bottom sequence panel (SequenceUtils)
    if (
      this.genomeBrowser.sequenceUtils &&
      typeof this.genomeBrowser.sequenceUtils.clearSearchHighlights === 'function'
    ) {
      this.genomeBrowser.sequenceUtils.clearSearchHighlights();
    }

    // Clear highlights from canvas sequence renderers
    if (this.genomeBrowser.trackRenderer && this.genomeBrowser.trackRenderer.canvasRenderers) {
      this.genomeBrowser.trackRenderer.canvasRenderers.forEach((renderer, trackId) => {
        if (renderer && typeof renderer.clearHighlights === 'function') {
          renderer.clearHighlights();
        }
      });
    }
  }

  // Helper method to parse search query - supports OR operator
  parseSearchQuery(query) {
    // Check if query contains OR operator (case insensitive)
    if (query.toLowerCase().includes(' or ')) {
      // Split by OR operator and clean up terms
      return query
        .split(/\s+or\s+/i)
        .map(term => term.trim())
        .filter(term => term.length > 0);
    } else {
      // Single search term
      return [query];
    }
  }

  // Helper method to get reverse complement
  getReverseComplement(sequence) {
    const processing =
      typeof module !== 'undefined' && module.exports
        ? require('./UnifiedSequenceProcessing')
        : window.UnifiedSequenceProcessing;
    return processing.reverseComplement(sequence, { caseSensitive: false, validateInput: false }).sequence;
  }

  handleDocumentMouseMove(e) {
    if (!this.dragState.isDragging || document.body.hasAttribute('data-splitter-resizing')) return;

    const { startX, hasDragged } = this.dragState;
    if (!hasDragged && Math.abs(e.clientX - startX) <= 5) return;

    this.dragState.hasDragged = true;
    this.dragState.pointerX = e.clientX;
    if (this.dragFrameHandle !== null) return;

    this.dragFrameHandle = requestAnimationFrame(() => {
      this.dragFrameHandle = null;
      if (this.dragState.isDragging) this.updateDragFrame(this.dragState.pointerX);
    });
  }

  updateDragFrame(clientX, releasing = false) {
    const { element, startX, chromosome, startPosition, elementWidth, dynamicUpdate } = this.dragState;
    const sequence = this.genomeBrowser.currentSequence[chromosome];
    const { start, end } = this.genomeBrowser.currentPosition;
    const range = end - start;
    if (!sequence?.length || range <= 0 || elementWidth <= 0) return;

    const positionChange = ((clientX - startX) * range) / elementWidth;
    const limitStart = value =>
      this.circularMode
        ? ((value % sequence.length) + sequence.length) % sequence.length
        : Math.max(0, Math.min(sequence.length - range, value));

    // Keep the data viewport on whole bases. Use the fractional displacement
    // for painting so a single base can span several pixels without stepping.
    const snappedStart = startPosition - Math.round(positionChange);
    const newStart = limitStart(snappedStart);
    const rawPreviewStart = releasing ? snappedStart : startPosition - positionChange;
    const previewStart = limitStart(rawPreviewStart);
    const positionChanged = newStart !== start;
    const firstFrame = this.dragState.previewPosition === null;
    if (
      !releasing &&
      !this.circularMode &&
      !positionChanged &&
      this.dragState.previewPosition?.start === previewStart
    ) {
      return;
    }

    this.dragState.previewPosition = { start: previewStart, end: previewStart + range };
    if (positionChanged) this.genomeBrowser.currentPosition = { start: newStart, end: newStart + range };

    if (dynamicUpdate) {
      // Live renders replace the tracks mid-drag, so move the new DOM relative
      // to the region it was drawn for.
      this.applyLiveDragShift();
    } else {
      // Percentage shifts use each drawing surface's own width. Use the
      // unwrapped displacement for circular panning in transform-only mode.
      const shiftPercent = ((startPosition - (this.circularMode ? rawPreviewStart : previewStart)) / range) * 100;
      if (this.globalDraggingEnabled) {
        this.performGlobalDragUpdate(shiftPercent);
      } else {
        this.performVisualDragUpdate(shiftPercent, element);
      }
    }

    if (releasing) return;

    if (positionChanged) {
      if (dynamicUpdate) {
        this.requestDragViewRender(chromosome, sequence);
      } else if (this.dragRealtimeSequenceUpdate) {
        this.requestDragSequenceRender(chromosome, sequence);
      }
      this.genomeBrowser.genomeNavigationBar?.update();
    }
    if (positionChanged || firstFrame) {
      this.showDragPositionFeedback(newStart, newStart + range, chromosome);
    }
    this.updateDetailedRulers();
  }

  /**
   * Throttled full genome-view re-render used during a live drag
   * (`dragUpdateGeneFeatures`). At most one render runs; moves that arrive
   * meanwhile coalesce into one follow-up render, and a trailing timer makes
   * sure the last position is drawn. The drag-end handler still performs the
   * final authoritative render.
   */
  requestDragViewRender(chromosome, sequence) {
    const live = this.liveDragRender;
    if (!this.dragState.isDragging) return;

    // One render at a time; remember that the view moved and render again
    // when the current one lands.
    if (live.inFlight) {
      live.pending = true;
      return;
    }

    // Throttle, but never drop the last move: schedule the trailing render.
    const wait = this.dragRenderThrottle.intervalMs - (performance.now() - this.dragRenderThrottle.lastViewRenderTime);
    if (wait > 0) {
      if (!live.timer) {
        live.timer = setTimeout(() => {
          live.timer = null;
          this.requestDragViewRender(chromosome, sequence);
        }, wait);
      }
      return;
    }

    if (this.genomeBrowser.currentPosition.start === this.dragState.renderedStart) return;

    live.inFlight = true;
    live.pending = false;
    this.dragRenderThrottle.lastViewRenderTime = performance.now();
    const dragId = this.dragState.dragId;
    const seqBefore = this.genomeBrowser.genomeViewRenderSeq;

    Promise.resolve()
      .then(() => this.genomeBrowser.displayGenomeView(chromosome, sequence))
      .catch(error => console.warn('⚠️ [DRAG-LIVE] Live render failed:', error))
      .finally(() => {
        live.inFlight = false;
        // The release render supersedes (aborts) any live render still running.
        if (!this.dragState.isDragging || this.dragState.dragId !== dragId) return;

        // Runs in the same task as the DOM swap, before the browser paints, so
        // the new tracks never appear at the wrong offset.
        if (this.genomeBrowser.genomeViewRenderSeq !== seqBefore && this.genomeBrowser.lastRenderedPosition) {
          this.dragState.renderedStart = this.genomeBrowser.lastRenderedPosition.start;
        }
        this.applyLiveDragShift();

        if (live.pending || this.genomeBrowser.currentPosition.start !== this.dragState.renderedStart) {
          live.pending = false;
          this.requestDragViewRender(chromosome, sequence);
        }
      });
  }

  /**
   * Offset every track by the distance between the region it was drawn for
   * (dragState.renderedStart) and the current position. Used by live drags,
   * where a re-render mid-drag resets the reference point.
   */
  applyLiveDragShift() {
    const { start, end } = this.dragState.previewPosition || this.genomeBrowser.currentPosition;
    const range = end - start;
    if (!(range > 0)) return;

    let delta = this.dragState.renderedStart - start;
    if (this.circularMode) {
      const seqLen = this.genomeBrowser.currentSequence?.[this.dragState.chromosome]?.length || 0;
      if (seqLen > 0) {
        // Take the short way around the origin.
        delta = ((((delta + seqLen / 2) % seqLen) + seqLen) % seqLen) - seqLen / 2;
      }
    }
    this.performGlobalDragUpdate((delta / range) * 100);
  }

  cancelLiveDragRender() {
    const live = this.liveDragRender;
    clearTimeout(live.timer);
    live.timer = null;
    live.pending = false;
  }

  /**
   * Throttled bottom-sequence re-render used during a drag when
   * `dragRealtimeSequenceUpdate` is enabled without full track re-rendering.
   */
  requestDragSequenceRender(chromosome, sequence) {
    const now = performance.now();
    if (now - this.dragRenderThrottle.lastSequenceRenderTime < this.dragRenderThrottle.intervalMs) return;
    this.dragRenderThrottle.lastSequenceRenderTime = now;
    if (this.genomeBrowser.sequenceUtils) {
      this.genomeBrowser.sequenceUtils.displayEnhancedSequence(chromosome, sequence);
    }
  }

  handleDocumentMouseUp(e) {
    if (!this.dragState.isDragging) return;

    const { element, hasDragged, chromosome, dynamicUpdate } = this.dragState;
    this.cancelDragFrame();
    this.cancelLiveDragRender();

    // The last move may still be waiting for a frame. Consume the release
    // coordinate and align the preview to the whole-base viewport first.
    if (hasDragged) this.updateDragFrame(e.clientX, true);

    this.dragState.isDragging = false;
    this.dragState.hasDragged = false;
    this.dragState.previewPosition = null;
    element.style.cursor = 'grab';
    element.classList.remove('dragging');
    document.body.style.userSelect = '';

    // Keep the offset until the new DOM replaces the old tracks. Clearing it
    // while the release render awaits I/O would make the viewport jump back.
    const resetVisuals =
      this.globalDraggingEnabled || dynamicUpdate
        ? () => this.resetGlobalVisualDragUpdates()
        : () => this.resetVisualDragUpdates(element);

    document.dispatchEvent(
      new CustomEvent('genomeViewDragEnd', {
        detail: {
          chromosome,
          element,
          hasDragged,
          finalPosition: this.genomeBrowser.currentPosition,
        },
      })
    );

    if (!hasDragged) {
      resetVisuals();
      this.hideDragPositionFeedback();
      return;
    }

    const { start: finalNewStart, end: finalNewEnd } = this.genomeBrowser.currentPosition;
    const sequence = this.genomeBrowser.currentSequence[chromosome];
    // Trigger a full re-render with the definitive new position
    this.genomeBrowser.updateStatistics(chromosome, sequence);
    this.commitDragRender(chromosome, sequence, resetVisuals);
    this.genomeBrowser.genomeNavigationBar.update();

    // Update current view title with new position (from drag)
    if (this.genomeBrowser.viewManager) {
      this.genomeBrowser.viewManager.updateCurrentViewPosition(chromosome, finalNewStart + 1, finalNewEnd, {
        source: 'drag',
      });
    }

    this.updateDetailedRulers();
    this.showDragPositionFeedback(finalNewStart, finalNewEnd, chromosome);
    this.dragFeedbackTimer = setTimeout(() => this.hideDragPositionFeedback(), 1000);
  }

  cancelDragFrame() {
    if (this.dragFrameHandle === null) return;
    cancelAnimationFrame(this.dragFrameHandle);
    this.dragFrameHandle = null;
  }

  /**
   * Final render for a drag, leaving the live drag offset in place until the
   * new DOM replaces the dragged elements. That replacement discards the
   * offset with the old elements, so there is nothing left to reset and the
   * view goes straight from the drag preview to the committed render. If the
   * render never lands (it threw, or a later navigation superseded it and then
   * failed), the offset is undone so the old DOM is not left shifted.
   */
  commitDragRender(chromosome, sequence, resetVisuals) {
    const browser = this.genomeBrowser;
    const seqBefore = browser.genomeViewRenderSeq;
    let settled = false;
    const reset = () => {
      if (settled) return;
      settled = true;
      if (this.pendingDragVisualReset === reset) this.pendingDragVisualReset = null;
      resetVisuals();
    };
    this.pendingDragVisualReset = reset;

    Promise.resolve()
      .then(() => browser.displayGenomeView(chromosome, sequence))
      .catch(error => console.error('❌ [DRAG-END] Render after drag failed:', error))
      .finally(() => {
        if (browser.genomeViewRenderSeq !== seqBefore) {
          // New DOM is up; the offset left with the old elements. The reset
          // only clears leftover bookkeeping on the fresh elements - unless a
          // new drag already moves them.
          if (this.dragState.isDragging) {
            settled = true;
            if (this.pendingDragVisualReset === reset) this.pendingDragVisualReset = null;
          } else {
            reset();
          }
        } else if (!browser.genomeViewRenderController) {
          // Nothing replaced the old DOM and nothing will: undo the offset.
          reset();
        }
        // Otherwise a newer render is in flight and will replace the old DOM;
        // the next drag start flushes this reset if it never does.
      });
  }

  // Show real-time position feedback during drag
  showDragPositionFeedback(start, end, chromosome) {
    // Remove existing feedback tooltip if any
    let tooltip = document.getElementById('drag-position-tooltip');
    if (!tooltip) {
      tooltip = document.createElement('div');
      tooltip.id = 'drag-position-tooltip';
      tooltip.style.cssText = `
                position: fixed;
                top: 10px;
                right: 10px;
                background: rgba(0, 0, 0, 0.8);
                color: white;
                padding: 8px 12px;
                border-radius: 4px;
                font-family: 'Courier New', monospace;
                font-size: 12px;
                z-index: 10000;
                pointer-events: none;
                white-space: nowrap;
            `;
      document.body.appendChild(tooltip);
    }

    // Format position with commas for readability. `start` is a 0-based
    // inclusive index and `end` is 0-based exclusive, so the 1-based inclusive
    // display range is (start + 1)..end - matching the bottom sequence title,
    // the view title and the position input. (end + 1) was off by one base.
    const range = end - start;
    const displayStart = (start + 1).toLocaleString();
    const displayEnd = end.toLocaleString();

    tooltip.innerHTML = `
            <div><strong></strong></div>
            <div>${displayStart} - ${displayEnd}</div>
            <div>Range: ${range.toLocaleString()} bp</div>
        `;
    tooltip.querySelector('strong').textContent = chromosome;
  }

  hideDragPositionFeedback() {
    document.getElementById('drag-position-tooltip')?.remove();
  }

  // Repaint detached overlays in the same frame as the track transforms.
  updateDetailedRulers() {
    for (const ruler of document.querySelectorAll('.detailed-ruler-container')) {
      try {
        ruler._setupCanvas?.();
      } catch (error) {
        console.warn('Failed to update the coordinate ruler:', error);
      }
    }
    this.genomeBrowser.highlightManager?.renderHighlights();
  }

  // Draggable functionality for tracks
  makeDraggable(element, chromosome) {
    element.style.cursor = 'grab';
    element.title = 'Drag left or right to navigate through the genome\nKeyboard: ← → pan, ↑ ↓ zoom, Home, End';

    const handleMouseDown = e => {
      if (e.button !== 0) return;
      if (document.body.hasAttribute('data-splitter-resizing')) return;

      // A previous drag's release render never replaced its DOM: undo its
      // offset before caching this drag's base transforms. While that render
      // is still running it will replace the DOM, so leave the offset alone.
      if (!this.genomeBrowser.genomeViewRenderController) this.pendingDragVisualReset?.();
      this.cancelLiveDragRender();
      this.cancelDragFrame();
      clearTimeout(this.dragFeedbackTimer);

      // Initialize centralized drag state
      Object.assign(this.dragState, {
        isDragging: true,
        hasDragged: false,
        element: element,
        chromosome: chromosome,
        startX: e.clientX,
        startPosition: this.genomeBrowser.currentPosition.start,
        pointerX: e.clientX,
        previewPosition: null,
        renderedStart: this.genomeBrowser.currentPosition.start,
        dragId: this.dragState.dragId + 1,
        // Capture the px-per-base reference once; reused for the whole drag
        elementWidth: this.getEffectiveWidth(element),
        // Decide once whether tracks should re-render live during this drag.
        dynamicUpdate: this.isDynamicDragUpdateEnabled(),
      });

      // Reset in-drag render throttles so the first eligible frame renders
      this.dragRenderThrottle.lastViewRenderTime = -Infinity;
      this.dragRenderThrottle.lastSequenceRenderTime = -Infinity;

      element.style.cursor = 'grabbing';
      element.classList.add('dragging');

      if (this.globalDraggingEnabled || this.dragState.dynamicUpdate) {
        // Cache transforms for all tracks (global dragging, or a live drag,
        // which offsets every track it re-renders)
        this.cacheAllTrackTransforms();
      } else {
        // Only cache the dragged element (default behavior)
        this.cacheOriginalTransforms(element);
      }

      document.body.style.userSelect = 'none';

      // Dispatch custom drag start event for performance optimization
      document.dispatchEvent(
        new CustomEvent('genomeViewDragStart', {
          detail: { chromosome, element },
        })
      );

      e.preventDefault();
    };

    // Cleanup previous listener if any, then add the new one
    if (element._handleDragMouseDown) {
      element.removeEventListener('mousedown', element._handleDragMouseDown);
    }
    element.addEventListener('mousedown', handleMouseDown);
    element._handleDragMouseDown = handleMouseDown;

    // Add keyboard navigation
    element.setAttribute('tabindex', '0');
    const handleKeyDown = e => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) {
        return;
      }

      const sequence = this.genomeBrowser.currentSequence?.[chromosome];
      if (!sequence) return;

      const currentRange = this.genomeBrowser.currentPosition.end - this.genomeBrowser.currentPosition.start;
      const step = Math.max(1, Math.floor(currentRange * NavigationManager.KEYBOARD_PAN_STEP_RATIO));

      let newStart = this.genomeBrowser.currentPosition.start;

      switch (e.key) {
        case 'ArrowLeft':
          if (this.circularMode) {
            newStart = this.genomeBrowser.currentPosition.start - step;
            // Wrap to non-negative using modulo arithmetic
            newStart = ((newStart % sequence.length) + sequence.length) % sequence.length;
          } else {
            newStart = Math.max(0, this.genomeBrowser.currentPosition.start - step);
          }
          break;
        case 'ArrowRight':
          if (this.circularMode) {
            newStart = this.genomeBrowser.currentPosition.start + step;
            // Wrap around using modulo
            newStart = newStart % sequence.length;
          } else {
            newStart = Math.min(Math.max(0, sequence.length - currentRange), this.genomeBrowser.currentPosition.start + step);
          }
          break;
        case 'ArrowUp':
          e.preventDefault();
          this.zoomIn(NavigationManager.KEYBOARD_ZOOM_FACTOR);
          return;
        case 'ArrowDown':
          e.preventDefault();
          this.zoomOut(NavigationManager.KEYBOARD_ZOOM_FACTOR);
          return;
        case 'Home':
          newStart = 0;
          break;
        case 'End':
          newStart = Math.max(0, sequence.length - currentRange);
          break;
        default:
          return;
      }

      e.preventDefault();

      const newEnd = this.circularMode ? newStart + currentRange : Math.min(sequence.length, newStart + currentRange);

      // In circular mode, newEnd can exceed sequence length (wrapping)
      this.genomeBrowser.currentPosition = { start: newStart, end: newEnd };
      this.genomeBrowser.updateStatistics(chromosome, sequence);
      this.genomeBrowser.displayGenomeView(chromosome, sequence);
      this.genomeBrowser.genomeNavigationBar?.update();

      // Update current view title with new position (from circular drag)
      if (this.genomeBrowser.viewManager) {
        this.genomeBrowser.viewManager.updateCurrentViewPosition(chromosome, newStart + 1, newEnd, { source: 'drag' });
      }
    };
    if (element._handleDragKeyDown) {
      element.removeEventListener('keydown', element._handleDragKeyDown);
    }
    element.addEventListener('keydown', handleKeyDown);
    element._handleDragKeyDown = handleKeyDown;
  }

  getEffectiveWidth(element) {
    if (!element) return 800;

    // Resolve the track-content wrapper for this draggable element.
    const trackContent = element.classList?.contains('track-content')
      ? element
      : element.querySelector?.('.track-content') || element;

    // Measure the ACTUAL drawing surface, not the track-content border box.
    // Each track maps the genomic range across the width of an inner surface
    // that is sized to the *content* box (SVG width:100%, fixed-width reads
    // canvas, etc.). The track-content border box additionally includes borders
    // and any inner scrollbar (e.g. the scrollable reads container), so
    // converting the mouse delta with it over-counts the available width. This
    // mainly affects the px->base "feel" now that the visual transform is
    // percentage-based, but keeping it accurate also keeps the committed
    // position matching the mouse 1:1.
    const surfaceSelectors = [
      '.unified-gene-container', // genes & features (SVG/Canvas live inside this)
      '.genes-svg-container',
      '.reads-svg-container',
      '.gc-svg-container',
      '.variant-svg-container',
      '.detailed-ruler-container',
      'canvas',
      'svg',
    ];

    for (const selector of surfaceSelectors) {
      const surface = trackContent.matches?.(selector) ? trackContent : trackContent.querySelector?.(selector);
      if (surface) {
        const surfaceWidth = surface.getBoundingClientRect().width;
        if (surfaceWidth > 1) {
          return surfaceWidth;
        }
      }
    }

    // Fallback: the track-content CONTENT box. clientWidth excludes the border
    // and any vertical scrollbar on the track-content itself, which is closer to
    // the true drawing width than getBoundingClientRect (the border box).
    if (trackContent && trackContent.nodeType === 1) {
      trackContent.style.width = '100%'; // Force layout calculation
      const contentWidth = trackContent.clientWidth || trackContent.getBoundingClientRect().width;
      if (contentWidth > 1) {
        return contentWidth;
      }
    }

    return element.clientWidth || element.offsetWidth || 800;
  }

  /**
   * Resolve the element that carries the live drag transform for ONE track
   * (single-track mode, i.e. global dragging disabled). It must be the dragged
   * track's own content - the same surface performGlobalDragUpdate moves for
   * that track - so the preview matches the release render:
   *  - genes: the `.unified-gene-container` inside that track's content
   *  - every other track: its `.track-content`
   * `element` may be the `.track-content`, the outer track, or something
   * inside the content. A draggable that isn't part of a track (the detailed
   * coordinate ruler) returns null: it is redrawn from currentPosition on each
   * move by updateDetailedRulers(), so it needs no transform.
   */
  getVisualDragTarget(element) {
    if (!element || element.nodeType !== 1) return null;

    const trackContent = element.matches('.track-content')
      ? element
      : element.closest('.track-content') || element.querySelector('.track-content');
    if (!trackContent) return null;

    return trackContent.querySelector('.unified-gene-container') || trackContent;
  }

  /**
   * Perform lightweight visual updates during dragging (single-track mode):
   * shift only the dragged track. The other tracks re-render at drag end.
   */
  performVisualDragUpdate(shiftPercent, element) {
    const target = this.getVisualDragTarget(element);
    if (target) {
      // Percentage transforms keep the preview aligned with the eventual render
      // regardless of the exact track width (see updateDragFrame).
      this.cacheTrackTransform(target);
      const baseTransform = target.dataset.baseTransform || '';
      target.style.transform = baseTransform
        ? `${baseTransform} translateX(${shiftPercent}%)`
        : `translateX(${shiftPercent}%)`;
      target.classList.add('visual-dragging');
    }
  }

  // Perform global drag update - applies visual transforms to all tracks (no redraw during drag)
  performGlobalDragUpdate(shiftPercent) {
    // Apply a width-relative shift to every track. HTML containers use a CSS
    // percentage (resolved against their own width = the render width, so the
    // preview matches the committed view). SVG elements don't honor percentage
    // translations reliably, so they get a pixel value derived from their own
    // measured width - which is equivalent and equally width-independent.
    const pxFor = el => (shiftPercent / 100) * (el.getBoundingClientRect().width || this.dragState.elementWidth || 0);

    // Handle genes & features track specially to match single-track behavior
    const unifiedContainer = document.querySelector('.unified-gene-container');

    if (unifiedContainer) {
      // For genes & features, use the same logic as performVisualDragUpdate
      this.cacheTrackTransform(unifiedContainer);
      const baseTransform = unifiedContainer.dataset.baseTransform || '';
      unifiedContainer.style.transform = baseTransform
        ? `${baseTransform} translateX(${shiftPercent}%)`
        : `translateX(${shiftPercent}%)`;
      unifiedContainer.classList.add('visual-dragging');
    } else {
      // Fallback: handle genes & features elements individually
      const geneElements = document.querySelectorAll('[data-base-transform]');
      geneElements.forEach(el => {
        const baseTransform = el.dataset.baseTransform || '';
        const isHTMLElement = el.classList.contains('gene-element');
        const isSVGElement = el.tagName === 'svg' || el.tagName === 'g' || el.classList.contains('svg-gene-element');

        if (isHTMLElement) {
          el.style.transform = baseTransform
            ? `${baseTransform} translateX(${shiftPercent}%)`
            : `translateX(${shiftPercent}%)`;
          el.classList.add('visual-dragging');
        } else if (isSVGElement) {
          const d = pxFor(el);
          el.setAttribute('transform', baseTransform ? `${baseTransform} translate(${d}, 0)` : `translate(${d}, 0)`);
          el.classList.add('visual-dragging');
        }
      });
    }

    // Handle all other tracks (non-genes) with regular track-content approach
    const allTrackContents = document.querySelectorAll('.track-content');
    allTrackContents.forEach(trackContent => {
      const track = trackContent.closest('[class*="-track"]');
      if (!track) return;

      // Skip genes & features track since we handled it above
      if (
        track.classList.contains('genes-track') ||
        trackContent.querySelector('.unified-gene-container') ||
        trackContent.querySelector('.genes-svg-container')
      ) {
        return;
      }

      // Cache the original transform if not already cached
      this.cacheTrackTransform(trackContent);

      // track-content is an HTML div -> percentage of its own width
      const baseTransform = trackContent.dataset.baseTransform || '';
      trackContent.style.transform = baseTransform
        ? `${baseTransform} translateX(${shiftPercent}%)`
        : `translateX(${shiftPercent}%)`;
      trackContent.classList.add('visual-dragging');
    });

    // Handle other specialized SVG containers (but not genes-svg-container).
    // These are <svg> elements, so use a px value from their own width.
    const otherSvgContainers = document.querySelectorAll('.gc-svg-container, .variant-svg-container');
    otherSvgContainers.forEach(svgContainer => {
      this.cacheTrackTransform(svgContainer);

      const baseTransform = svgContainer.dataset.baseTransform || '';
      const d = pxFor(svgContainer);
      svgContainer.style.transform = baseTransform ? `${baseTransform} translateX(${d}px)` : `translateX(${d}px)`;
      svgContainer.classList.add('visual-dragging');
    });
  }

  // Cache transform for a single track element.
  // Guard on `=== undefined`, NOT truthiness: the base transform is almost
  // always the empty string (freshly-rendered containers have no transform).
  // A `!element.dataset.baseTransform` check treats that cached '' as "not yet
  // cached", so the SECOND drag frame re-caches the FIRST frame's translateX as
  // the base — and every later frame then stacks the live shift on top of it.
  // That compounding made the view overshoot in the drag direction during the
  // drag and snap back on release (drag left -> sits left, then jumps right).
  cacheTrackTransform(element) {
    if (element.dataset.baseTransform === undefined) {
      const originalTransform = element.style.transform || '';
      element.dataset.baseTransform = originalTransform;
      console.log('🔧 [CACHE] Cached transform for element:', element.className, 'Transform:', originalTransform);
    }
  }

  // Reset visual transforms for all tracks (global dragging)
  resetGlobalVisualDragUpdates() {
    console.log('🌍 [GLOBAL-RESET] Resetting visual transforms for all tracks');

    // No Canvas-specific transforms to reset - using unified container approach

    // Reset genes & features track specially to match single-track behavior
    const unifiedContainer = document.querySelector('.unified-gene-container');
    let tracksReset = 0;

    if (unifiedContainer) {
      // For genes & features, use the same reset logic as resetVisualDragUpdates
      const baseTransform = unifiedContainer.dataset.baseTransform || '';
      unifiedContainer.style.transform = baseTransform;
      unifiedContainer.classList.remove('visual-dragging');
      tracksReset++;
      console.log('🌍 [GLOBAL-RESET] Reset unified container transform for genes & features');
    } else {
      // Fallback: reset genes & features elements individually
      const geneElements = document.querySelectorAll('[data-base-transform]');
      geneElements.forEach(el => {
        const baseTransform = el.dataset.baseTransform || '';
        const isHTMLElement = el.classList.contains('gene-element');
        const isSVGElement = el.tagName === 'svg' || el.tagName === 'g' || el.classList.contains('svg-gene-element');

        if (isHTMLElement) {
          // HTML elements: reset style.transform
          el.style.transform = baseTransform;
          el.classList.remove('visual-dragging');
          tracksReset++;
        } else if (isSVGElement) {
          // SVG elements: reset transform attribute
          if (baseTransform) {
            el.setAttribute('transform', baseTransform);
          } else {
            el.removeAttribute('transform');
          }
          el.classList.remove('visual-dragging');
          tracksReset++;
        }
      });
      console.log('🌍 [GLOBAL-RESET] Reset individual transforms for genes & features elements');
    }

    // Reset all other tracks (non-genes) with regular track-content approach
    const allTrackContents = document.querySelectorAll('.track-content');
    allTrackContents.forEach(trackContent => {
      const track = trackContent.closest('[class*="-track"]');
      if (!track) return;

      // Skip genes & features track since we handled it above
      if (
        track.classList.contains('genes-track') ||
        trackContent.querySelector('.unified-gene-container') ||
        trackContent.querySelector('.genes-svg-container')
      ) {
        return;
      }

      const baseTransform = trackContent.dataset.baseTransform || '';
      trackContent.style.transform = baseTransform;
      trackContent.classList.remove('visual-dragging');
      tracksReset++;
    });

    // Reset other specialized SVG containers (but not genes-svg-container)
    const otherSvgContainers = document.querySelectorAll('.gc-svg-container, .variant-svg-container');
    otherSvgContainers.forEach(svgContainer => {
      const baseTransform = svgContainer.dataset.baseTransform || '';
      svgContainer.style.transform = baseTransform;
      svgContainer.classList.remove('visual-dragging');
      tracksReset++;
    });

    console.log('🌍 [GLOBAL-RESET] Reset transforms for', tracksReset, 'track elements');
  }

  // Cache transforms for all tracks (global dragging)
  cacheAllTrackTransforms() {
    console.log('🌍 [GLOBAL-CACHE] Caching transforms for all tracks');

    // Cache genes & features track specially to match single-track behavior
    const unifiedContainer = document.querySelector('.unified-gene-container');

    if (unifiedContainer) {
      // For genes & features, use the same caching logic as cacheOriginalTransforms
      this.cacheTrackTransform(unifiedContainer);
      console.log('🌍 [GLOBAL-CACHE] Cached unified container transform for genes & features');
    } else {
      // Fallback: cache genes & features elements individually
      const geneElements = document.querySelectorAll('[data-base-transform]');
      geneElements.forEach(el => {
        this.cacheTrackTransform(el);
      });
      console.log('🌍 [GLOBAL-CACHE] Cached individual transforms for genes & features elements');
    }

    // Cache all other tracks (non-genes) with regular track-content approach
    const allTrackContents = document.querySelectorAll('.track-content');
    allTrackContents.forEach(trackContent => {
      const track = trackContent.closest('[class*="-track"]');
      if (!track) return;

      // Skip genes & features track since we handled it above
      if (
        track.classList.contains('genes-track') ||
        trackContent.querySelector('.unified-gene-container') ||
        trackContent.querySelector('.genes-svg-container')
      ) {
        return;
      }

      this.cacheTrackTransform(trackContent);
    });

    // Cache other specialized SVG containers (but not genes-svg-container)
    const otherSvgContainers = document.querySelectorAll('.gc-svg-container, .variant-svg-container');
    otherSvgContainers.forEach(svgContainer => {
      this.cacheTrackTransform(svgContainer);
    });

    console.log('🌍 [GLOBAL-CACHE] Cached transforms for all track elements');
  }

  /**
   * Cache original transforms before dragging starts (single-track mode).
   */
  cacheOriginalTransforms(element) {
    const target = this.getVisualDragTarget(element);
    if (!target) return;
    // Drop any base left over from an earlier global-mode drag (that path
    // restores but keeps the cache) so this drag starts from the live value.
    delete target.dataset.baseTransform;
    this.cacheTrackTransform(target);
  }

  /**
   * Reset visual transforms after drag ends (single-track mode).
   */
  resetVisualDragUpdates(element) {
    const target = this.getVisualDragTarget(element);
    if (target) {
      if (target.dataset.baseTransform !== undefined) {
        target.style.transform = target.dataset.baseTransform;
        delete target.dataset.baseTransform;
      }
      target.classList.remove('visual-dragging');
    }

    // Remove visual feedback class
    element.classList.remove('visual-dragging');
  }

  // Method to move Search Results panel to the top
  moveSearchResultsToTop() {
    const searchResultsSection = document.getElementById('searchResultsSection');
    const sidebar = document.getElementById('sidebar');

    if (!searchResultsSection || !sidebar) return;

    // Store the original position if not already stored
    if (!this.searchResultsOriginalPosition) {
      // Find the next sibling to know where to restore it
      this.searchResultsOriginalPosition = {
        nextSibling: searchResultsSection.nextElementSibling,
        parent: searchResultsSection.parentElement,
      };
    }

    // Move to the top of its sidebar view (or of the sidebar when views are absent).
    // The view title stays first.
    const container = searchResultsSection.closest('.sidebar-view') || sidebar;
    const firstSection = container.querySelector(':scope > .sidebar-section');
    container.insertBefore(searchResultsSection, firstSection || container.firstElementChild);
  }

  // Method to restore Search Results panel to its original position
  restoreSearchResultsPosition() {
    const searchResultsSection = document.getElementById('searchResultsSection');

    if (!searchResultsSection || !this.searchResultsOriginalPosition) return;

    const { nextSibling, parent } = this.searchResultsOriginalPosition;

    // Restore to original position
    if (nextSibling && nextSibling.parentElement === parent) {
      parent.insertBefore(searchResultsSection, nextSibling);
    } else {
      // If nextSibling doesn't exist, append to the end
      parent.appendChild(searchResultsSection);
    }
  }

  // Method to clear search results and restore position
  clearSearchResults() {
    const searchResultsSection = document.getElementById('searchResultsSection');
    const searchResultsList = document.getElementById('searchResultsList');

    if (searchResultsSection) {
      searchResultsSection.style.display = 'none';
    }

    // Update view manager about search results panel state change
    if (this.genomeBrowser.viewManager) {
      this.genomeBrowser.viewManager.updateCurrentViewSidebarPanel('searchResultsSection', false, null);
      this.genomeBrowser.viewManager.updateCurrentViewSearchResults?.([], '');
    }

    if (searchResultsList) {
      searchResultsList.innerHTML = '<p class="no-results" data-i18n-copy>No search results</p>';
      window.i18nManager?.updateDOM(searchResultsList);
    }

    // Restore original position
    this.restoreSearchResultsPosition();

    // Clear search results array
    this.searchResults = [];
    this.currentSearchIndex = 0;
    this.searchResultsChromosome = null;
    this.searchResultsScroll = null;
    this.setSearchResultInspection(null);
  }

  // Set global dragging behavior
  setGlobalDragging(enabled) {
    this.globalDraggingEnabled = enabled;
    console.log(`🎯 NavigationManager: Global dragging ${enabled ? 'enabled' : 'disabled'}`);
  }

  // Live-render the newly exposed region (every track) during a drag instead of
  // only applying a CSS transform. Eliminates trailing blank space at the cost
  // of extra rendering and reads I/O. Default OFF.
  setDragUpdateGeneFeatures(enabled) {
    this.dragUpdateGeneFeatures = enabled === true;
    console.log(
      `🧬 NavigationManager: Update gene features during drag ${this.dragUpdateGeneFeatures ? 'enabled' : 'disabled'}`
    );
  }

  // Update the bottom sequence panel live during a drag (real-time) versus only
  // once the drag ends (unified). Default OFF (unified).
  setDragRealtimeSequenceUpdate(enabled) {
    this.dragRealtimeSequenceUpdate = enabled === true;
    console.log(
      `🔤 NavigationManager: Real-time sequence update during drag ${this.dragRealtimeSequenceUpdate ? 'enabled' : 'disabled'}`
    );
  }

  // Whether tracks re-render live during a drag. The one switch is
  // "Live-Render New Region While Dragging"; there is no per-track override.
  isDynamicDragUpdateEnabled() {
    return this.dragUpdateGeneFeatures === true;
  }

  /**
   * Get current search settings
   */
  getCurrentSearchSettings() {
    const configManager = this.genomeBrowser.configManager;
    if (!configManager) {
      console.warn('⚠️ ConfigManager not available, using default search settings');
      return this.getDefaultSearchSettings();
    }

    const settings = configManager.getSearchSettings();
    console.log('🔧 Retrieved search settings:', settings);

    // Ensure all required settings have default values
    const defaultSettings = this.getDefaultSearchSettings();
    const mergedSettings = { ...defaultSettings, ...settings };

    console.log('🔧 Merged search settings:', mergedSettings);
    return mergedSettings;
  }

  /**
   * Get default search settings
   */
  getDefaultSearchSettings() {
    return {
      caseSensitive: false,
      reverseComplement: false,
      enableFuzzySearch: false,
      enableAutoComplete: true,
      partialMatches: true,
      searchGeneNames: true,
      searchSequence: true,
      searchFeatures: true,
      searchProtein: false,
      minLength: 3,
      maxResults: 100,
      timeout: 30,
      highlightMatches: true,
      showContext: true,
      contextLength: 50,
      saveHistory: true,
      historyLimit: 50,
    };
  }

  /**
   * Show search settings modal
   */
  showSearchSettingsModal() {
    const modal = document.getElementById('searchSettingsModal');
    if (modal) {
      this.loadSearchSettings();

      // Reset drag position so modal re-centers on open
      if (window.modalDragManager) {
        window.modalDragManager.resetPosition('#searchSettingsModal');
      }

      modal.classList.add('show');

      // Make modal draggable using ModalDragManager
      if (window.modalDragManager) {
        window.modalDragManager.makeDraggable('#searchSettingsModal');
      }

      // Initialize search settings tabs
      this.initializeSearchSettingsTabs();
    }
  }

  /**
   * Initialize search settings tab functionality
   */
  initializeSearchSettingsTabs() {
    const modal = document.getElementById('searchSettingsModal');
    if (!modal) return;

    const tabButtons = modal.querySelectorAll('.search-settings-tabs .tab-button');
    tabButtons.forEach(button => {
      // Remove existing listeners to prevent duplicates
      button.replaceWith(button.cloneNode(true));
    });

    // Re-select buttons after replacing
    modal.querySelectorAll('.search-settings-tabs .tab-button').forEach(button => {
      button.addEventListener('click', () => {
        this.switchSearchSettingsTab(button.dataset.tab);
      });
    });
  }

  /**
   * Switch to a specific search settings tab
   * @param {string} tabName - The name of the tab to switch to
   */
  switchSearchSettingsTab(tabName) {
    const modal = document.getElementById('searchSettingsModal');
    if (!modal) return;

    // Update tab buttons
    modal.querySelectorAll('.search-settings-tabs .tab-button').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });

    // Update tab content panels
    modal.querySelectorAll('.search-settings-tab-content').forEach(panel => {
      panel.classList.toggle('active', panel.dataset.tab === tabName);
    });
  }

  /**
   * Load search settings from ConfigManager
   */
  loadSearchSettings() {
    const configManager = this.genomeBrowser.configManager;
    if (!configManager) return;

    const searchSettings = configManager.getSearchSettings();

    // Load basic options
    const caseSensitiveEl = document.getElementById('searchCaseSensitive');
    const reverseComplementEl = document.getElementById('searchReverseComplement');
    const partialMatchesEl = document.getElementById('searchPartialMatches');

    if (caseSensitiveEl) caseSensitiveEl.checked = searchSettings.caseSensitive;
    if (reverseComplementEl) reverseComplementEl.checked = searchSettings.reverseComplement;
    if (partialMatchesEl) partialMatchesEl.checked = searchSettings.partialMatches;
    const enableAutoComplete = document.getElementById('enableAutoComplete');
    if (enableAutoComplete) enableAutoComplete.checked = searchSettings.enableAutoComplete ?? true;
    const enableFuzzySearch = document.getElementById('enableFuzzySearch');
    if (enableFuzzySearch) enableFuzzySearch.checked = searchSettings.enableFuzzySearch ?? false;

    // Load search scope
    const geneNamesEl = document.getElementById('searchGeneNames');
    const sequenceEl = document.getElementById('searchSequence');
    const featuresEl = document.getElementById('searchFeatures');
    const proteinEl = document.getElementById('searchProtein');

    if (geneNamesEl) geneNamesEl.checked = searchSettings.searchGeneNames;
    if (sequenceEl) sequenceEl.checked = searchSettings.searchSequence;
    if (featuresEl) featuresEl.checked = searchSettings.searchFeatures;
    if (proteinEl) proteinEl.checked = searchSettings.searchProtein;

    // Load advanced options
    const minLengthEl = document.getElementById('searchMinLength');
    const maxResultsEl = document.getElementById('searchMaxResults');
    const timeoutEl = document.getElementById('searchTimeout');

    if (minLengthEl) minLengthEl.value = searchSettings.minLength;
    if (maxResultsEl) maxResultsEl.value = searchSettings.maxResults;
    if (timeoutEl) timeoutEl.value = searchSettings.timeout;

    // Load display options
    const highlightEl = document.getElementById('searchHighlightMatches');
    const showContextEl = document.getElementById('searchShowContext');
    const contextLengthEl = document.getElementById('searchContextLength');

    if (highlightEl) highlightEl.checked = searchSettings.highlightMatches;
    if (showContextEl) showContextEl.checked = searchSettings.showContext;
    if (contextLengthEl) contextLengthEl.value = searchSettings.contextLength;

    // Load history options
    const saveHistoryEl = document.getElementById('searchSaveHistory');
    const historyLimitEl = document.getElementById('searchHistoryLimit');

    if (saveHistoryEl) saveHistoryEl.checked = searchSettings.saveHistory;
    if (historyLimitEl) historyLimitEl.value = searchSettings.historyLimit;
  }

  /**
   * Save search settings to ConfigManager
   */
  saveSearchSettings() {
    const configManager = this.genomeBrowser.configManager;
    if (!configManager) return false;

    const modal = document.getElementById('searchSettingsModal');
    const invalid = modal?.querySelector('input[type="number"]:invalid');
    if (invalid) {
      const tab = invalid.closest('.search-settings-tab-content');
      if (tab) this.switchSearchSettingsTab(tab.dataset.tab);
      invalid.reportValidity();
      return false;
    }

    const searchSettings = {
      caseSensitive: document.getElementById('searchCaseSensitive')?.checked || false,
      reverseComplement: document.getElementById('searchReverseComplement')?.checked || false,
      enableFuzzySearch: document.getElementById('enableFuzzySearch')?.checked ?? false,
      enableAutoComplete: document.getElementById('enableAutoComplete')?.checked ?? true,
      partialMatches: document.getElementById('searchPartialMatches')?.checked || false,
      searchGeneNames: document.getElementById('searchGeneNames')?.checked || false,
      searchSequence: document.getElementById('searchSequence')?.checked || false,
      searchFeatures: document.getElementById('searchFeatures')?.checked || false,
      searchProtein: document.getElementById('searchProtein')?.checked || false,
      minLength: parseInt(document.getElementById('searchMinLength')?.value) || 3,
      maxResults: parseInt(document.getElementById('searchMaxResults')?.value) || 100,
      timeout: parseInt(document.getElementById('searchTimeout')?.value) || 30,
      highlightMatches: document.getElementById('searchHighlightMatches')?.checked || false,
      showContext: document.getElementById('searchShowContext')?.checked || false,
      contextLength: Number(document.getElementById('searchContextLength')?.value || 50),
      saveHistory: document.getElementById('searchSaveHistory')?.checked || false,
      historyLimit: parseInt(document.getElementById('searchHistoryLimit')?.value) || 50,
    };

    configManager.setSearchSettings(searchSettings);
    window.advancedSearchManager?.updateHistoryDisplay?.();
    console.log('Search settings saved:', searchSettings);
    return true;
  }

  /**
   * Reset search settings to defaults
   */
  resetSearchSettings() {
    const defaultSettings = this.getDefaultSearchSettings();

    // Reset basic options
    const caseSensitiveEl = document.getElementById('searchCaseSensitive');
    const reverseComplementEl = document.getElementById('searchReverseComplement');
    const partialMatchesEl = document.getElementById('searchPartialMatches');

    if (caseSensitiveEl) caseSensitiveEl.checked = defaultSettings.caseSensitive;
    if (reverseComplementEl) reverseComplementEl.checked = defaultSettings.reverseComplement;
    if (partialMatchesEl) partialMatchesEl.checked = defaultSettings.partialMatches;
    const enableAutoComplete = document.getElementById('enableAutoComplete');
    if (enableAutoComplete) enableAutoComplete.checked = defaultSettings.enableAutoComplete ?? true;
    const enableFuzzySearch = document.getElementById('enableFuzzySearch');
    if (enableFuzzySearch) enableFuzzySearch.checked = defaultSettings.enableFuzzySearch ?? false;

    // Reset search scope
    const geneNamesEl = document.getElementById('searchGeneNames');
    const sequenceEl = document.getElementById('searchSequence');
    const featuresEl = document.getElementById('searchFeatures');
    const proteinEl = document.getElementById('searchProtein');

    if (geneNamesEl) geneNamesEl.checked = defaultSettings.searchGeneNames;
    if (sequenceEl) sequenceEl.checked = defaultSettings.searchSequence;
    if (featuresEl) featuresEl.checked = defaultSettings.searchFeatures;
    if (proteinEl) proteinEl.checked = defaultSettings.searchProtein;

    // Reset advanced options
    const minLengthEl = document.getElementById('searchMinLength');
    const maxResultsEl = document.getElementById('searchMaxResults');
    const timeoutEl = document.getElementById('searchTimeout');

    if (minLengthEl) minLengthEl.value = defaultSettings.minLength;
    if (maxResultsEl) maxResultsEl.value = defaultSettings.maxResults;
    if (timeoutEl) timeoutEl.value = defaultSettings.timeout;

    // Reset display options
    const highlightEl = document.getElementById('searchHighlightMatches');
    const showContextEl = document.getElementById('searchShowContext');
    const contextLengthEl = document.getElementById('searchContextLength');

    if (highlightEl) highlightEl.checked = defaultSettings.highlightMatches;
    if (showContextEl) showContextEl.checked = defaultSettings.showContext;
    if (contextLengthEl) contextLengthEl.value = defaultSettings.contextLength;

    // Reset history options
    const saveHistoryEl = document.getElementById('searchSaveHistory');
    const historyLimitEl = document.getElementById('searchHistoryLimit');

    if (saveHistoryEl) saveHistoryEl.checked = defaultSettings.saveHistory;
    if (historyLimitEl) historyLimitEl.value = defaultSettings.historyLimit;
  }

  /**
   * Initialize modal drag and resize functionality
   */
  initializeModalDragResize(modal, modalContent) {
    let isDragging = false;
    let isResizing = false;
    let startX;
    let startY;
    let startWidth;
    let startHeight;

    // Drag functionality
    const header = modalContent.querySelector('.modal-header');
    if (header) {
      header.addEventListener('mousedown', e => {
        if (e.target.classList.contains('modal-close')) return;

        isDragging = true;
        modalContent.classList.add('dragging');

        const rect = modalContent.getBoundingClientRect();
        startX = e.clientX - rect.left;
        startY = e.clientY - rect.top;

        e.preventDefault();
      });
    }

    // Resize functionality - use a more robust approach
    const handleResizeStart = e => {
      console.log('Resize started on element:', e.target);
      console.log('Resize started at position:', { x: e.clientX, y: e.clientY });
      isResizing = true;
      modalContent.classList.add('resizing');

      const rect = modalContent.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startWidth = rect.width;
      startHeight = rect.height;

      console.log('Resize start values:', { startX, startY, startWidth, startHeight });
      console.log('Modal content current styles:', {
        width: modalContent.style.width,
        height: modalContent.style.height,
        position: modalContent.style.position,
      });

      e.preventDefault();
      e.stopPropagation();
    };

    // Add resize handles with proper event listeners
    const resizeHandleRight = modalContent.querySelector('.resize-handle-right');
    const resizeHandleBottom = modalContent.querySelector('.resize-handle-bottom');
    const resizeHandleCorner = modalContent.querySelector('.resize-handle-corner');

    console.log('Resize handles found:', {
      rightHandle: !!resizeHandleRight,
      bottomHandle: !!resizeHandleBottom,
      cornerHandle: !!resizeHandleCorner,
    });

    if (resizeHandleRight) {
      resizeHandleRight.addEventListener('mousedown', handleResizeStart);
      console.log('Right handle event listener added');
    }

    if (resizeHandleBottom) {
      resizeHandleBottom.addEventListener('mousedown', handleResizeStart);
      console.log('Bottom handle event listener added');
    }

    if (resizeHandleCorner) {
      resizeHandleCorner.addEventListener('mousedown', handleResizeStart);
      console.log('Corner handle event listener added');
    }

    // Handle corner resize and edge detection
    modalContent.addEventListener('mousedown', e => {
      const rect = modalContent.getBoundingClientRect();
      const handleSize = 24;
      const edgeSize = 12;

      // Check if mouse is in corner resize area
      const isInCornerArea = e.clientX >= rect.right - handleSize && e.clientY >= rect.bottom - handleSize;

      // Check if mouse is in right edge resize area
      const isInRightEdge =
        e.clientX >= rect.right - edgeSize &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top + edgeSize &&
        e.clientY <= rect.bottom - edgeSize;

      // Check if mouse is in bottom edge resize area
      const isInBottomEdge =
        e.clientY >= rect.bottom - edgeSize &&
        e.clientY <= rect.bottom &&
        e.clientX >= rect.left + edgeSize &&
        e.clientX <= rect.right - edgeSize;

      if (isInCornerArea || isInRightEdge || isInBottomEdge) {
        handleResizeStart(e);
      }
    });

    // Mouse move handler
    const handleMouseMove = e => {
      if (isDragging) {
        const newX = e.clientX - startX;
        const newY = e.clientY - startY;

        // Constrain to viewport
        const maxX = window.innerWidth - modalContent.offsetWidth;
        const maxY = window.innerHeight - modalContent.offsetHeight;

        const constrainedX = Math.max(0, Math.min(newX, maxX));
        const constrainedY = Math.max(0, Math.min(newY, maxY));

        modalContent.style.position = 'fixed';
        modalContent.style.left = constrainedX + 'px';
        modalContent.style.top = constrainedY + 'px';
        modalContent.style.margin = '0';
        modalContent.style.transform = 'none';
      } else if (isResizing) {
        const deltaX = e.clientX - startX;
        const deltaY = e.clientY - startY;

        // Apply constraints
        const minWidth = 800;
        const minHeight = 500;
        const maxWidth = window.innerWidth * 0.95;
        const maxHeight = window.innerHeight * 0.9;

        let newWidth = startWidth + deltaX;
        let newHeight = startHeight + deltaY;

        // Constrain dimensions
        newWidth = Math.max(minWidth, Math.min(newWidth, maxWidth));
        newHeight = Math.max(minHeight, Math.min(newHeight, maxHeight));

        console.log('Resizing modal:', {
          deltaX,
          deltaY,
          startWidth,
          startHeight,
          newWidth,
          newHeight,
          minWidth,
          minHeight,
          maxWidth,
          maxHeight,
        });

        modalContent.style.width = newWidth + 'px';
        modalContent.style.height = newHeight + 'px';

        console.log('Applied styles:', {
          width: modalContent.style.width,
          height: modalContent.style.height,
        });
      }
    };

    // Mouse up handler
    const handleMouseUp = () => {
      if (isDragging || isResizing) {
        isDragging = false;
        isResizing = false;
        modalContent.classList.remove('dragging', 'resizing');

        // Save position and size
        this.saveModalPosition(modalContent);
      }
    };

    // Add event listeners
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);

    // Clean up on modal close
    const cleanup = () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      modal.removeEventListener('click', cleanup);
    };

    modal.addEventListener('click', e => {
      if (e.target.classList.contains('modal-close')) {
        cleanup();
      }
    });
  }

  /**
   * Load modal position and size from ConfigManager
   */
  loadModalPosition(modalContent) {
    const configManager = this.genomeBrowser.configManager;
    if (!configManager) return;

    const modalSettings = configManager.getModalSettings();
    const searchModalSettings = modalSettings.searchSettings || {};

    if (searchModalSettings.position) {
      modalContent.style.position = 'fixed';
      modalContent.style.left = searchModalSettings.position.x + 'px';
      modalContent.style.top = searchModalSettings.position.y + 'px';
      modalContent.style.margin = '0';
      modalContent.style.transform = 'none';
    }

    if (searchModalSettings.size && searchModalSettings.size.width && searchModalSettings.size.height) {
      // Only load saved size if it's valid and within constraints
      const minWidth = 800;
      const minHeight = 500;
      const maxWidth = window.innerWidth * 0.95;
      const maxHeight = window.innerHeight * 0.9;

      const savedWidth = Math.max(minWidth, Math.min(searchModalSettings.size.width, maxWidth));
      const savedHeight = Math.max(minHeight, Math.min(searchModalSettings.size.height, maxHeight));

      modalContent.style.width = savedWidth + 'px';
      modalContent.style.height = savedHeight + 'px';

      console.log('Loaded saved size:', { width: savedWidth, height: savedHeight });
    } else {
      console.log('No valid saved size found, using default');
    }
  }

  /**
   * Save modal position and size to ConfigManager
   */
  saveModalPosition(modalContent) {
    const configManager = this.genomeBrowser.configManager;
    if (!configManager) return;

    const rect = modalContent.getBoundingClientRect();
    const modalSettings = configManager.getModalSettings();

    modalSettings.searchSettings = {
      position: {
        x: rect.left,
        y: rect.top,
      },
      size: {
        width: rect.width,
        height: rect.height,
      },
    };

    configManager.setModalSettings(modalSettings);
  }

  /**
   * Clean up NavigationManager resources
   */
  destroy() {
    this.cancelAlignedReadsRedraw();
    this.cancelDragFrame();
    this.cancelLiveDragRender();
    clearTimeout(this.dragFeedbackTimer);

    // Remove event listeners
    document.removeEventListener('mousemove', this.handleDocumentMouseMove);
    document.removeEventListener('mouseup', this.handleDocumentMouseUp);
    document.removeEventListener('wheel', this.handleWheelZoom);
    document.removeEventListener('keydown', this.handleDocumentKeyDown);

    console.log('🧹 [NavigationManager] Cleaned up resources');
  }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = NavigationManager;
}

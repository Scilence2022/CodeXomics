/**
 * SequenceUtils - Handles sequence processing, display, and biological utilities
 *
 * DEPRECATION NOTICE: View-mode cursor system (styles, status updates, and positioning)
 * is scheduled for removal. Do not introduce new dependencies on cursor behavior.
 * Code paths remain for validation only until final removal.
 */
class SequenceUtils {
  static get geneShapes() {
    return typeof GeneShapeCreators !== 'undefined' ? GeneShapeCreators : require('./tracks/GeneShapeCreators');
  }

  // Match the CSS triangle and the 16px phosphate badge with its 4px connector.
  static primerArrowWidth = 9;
  static primerPhosphateWidth = 20;

  constructor(genomeBrowser) {
    this.genomeBrowser = genomeBrowser;

    // Make this instance globally accessible for click handlers
    window.sequenceUtils = this;
    // VSCode editor and SequenceEditor removed - only using view mode

    // Only using view mode - edit mode functionality removed

    // Sequence line height configuration (in pixels)
    this.lineHeight = 28; // Default increased from 24px to 28px for better readability

    // Sequence line spacing configuration (margin between lines in pixels)
    this.lineSpacing = 8; // Default spacing between sequence lines
    this.minLineSpacing = 12; // Minimum line spacing to maintain readability (configurable in settings)
    this.strandLabelWidth = 20; // Width of the 5'/3' label before sequence bases

    // Performance optimization caches
    this.renderCache = new Map(); // Cache for rendered sequence lines
    this.featureCache = new Map(); // Cache for feature lookups
    this.lineFeatureCache = new Map(); // Cache for per-line feature indexes
    this.proteinTranslationCache = new Map(); // Cache for CDS translations used by aligned protein rows
    this.colorCache = new Map(); // Cache for color calculations
    this.svgCache = new Map(); // Cache for SVG indicators
    this.renderedOperonContexts = new Map(); // Reuse operons already calculated for visible sequence indicators
    this.lastRenderParams = null; // Track last render parameters

    // Search highlighting
    this.searchHighlights = [];
    this.highlightColor = 'rgba(255, 215, 0, 0.7)'; // Gold highlighting
    this.lastHighlightedMatches = [];

    // Performance monitoring
    this.performanceStats = {
      renderTime: 0,
      cacheHits: 0,
      cacheMisses: 0,
      lastRenderStart: 0,
    };

    // Cursor management for sequence editing/insertion
    this.cursor = {
      position: -1, // Absolute genome position where cursor is placed
      lineNumber: -1, // Line number in sequence display
      offset: -1, // Position within the line
      element: null, // DOM element for cursor
      visible: false, // Cursor visibility state
      blinking: true, // Blinking animation state (active by default)
      color: '#007bff', // Cursor color (blue)
    };

    // Drag optimization
    this.dragOptimization = {
      isDragging: false,
      pendingRender: null,
      renderThrottle: 100, // ms
      lastRenderTime: 0,
    };

    // Listen for drag events to optimize rendering
    this.setupDragOptimization();

    // Load minimum line spacing from settings
    this.loadMinLineSpacingFromSettings();

    // Cursor system removed

    // Cursor system removed
  }

  /**
   * Setup drag optimization listeners with enhanced stability
   */
  setupDragOptimization() {
    // Listen for standard drag events
    document.addEventListener('dragstart', () => {
      this.dragOptimization.isDragging = true;
      console.log('🔧 [SequenceUtils] Drag started - enabling render optimization');
    });

    document.addEventListener('dragend', () => {
      this.dragOptimization.isDragging = false;
      console.log('🔧 [SequenceUtils] Drag ended - disabling render optimization');

      // Execute any pending render
      this.executePendingRender('dragend');
    });

    // Listen for custom drag events from NavigationManager (more reliable for genome view dragging)
    document.addEventListener('genomeViewDragStart', () => {
      this.dragOptimization.isDragging = true;
      this.dragOptimization.lastRenderTime = Date.now();
      console.log('🔧 [SequenceUtils] Genome view drag started');
    });

    document.addEventListener('genomeViewDragEnd', () => {
      this.dragOptimization.isDragging = false;
      console.log('🔧 [SequenceUtils] Genome view drag ended');

      // Execute any pending render with retry mechanism
      this.executePendingRender('genomeViewDragEnd');
    });

    // Enhanced safety: Listen for mouse up events to catch missed drag ends
    document.addEventListener('mouseup', () => {
      if (this.dragOptimization.isDragging) {
        console.log('🔧 [SequenceUtils] Force ending drag on mouseup (safety net)');
        this.dragOptimization.isDragging = false;
        this.executePendingRender('mouseup-fallback');
      }
    });

    // Periodic check to recover from a *stuck* drag state (e.g. a mouseup that
    // was never delivered). This must NOT fire during a legitimately long drag,
    // otherwise the bottom sequence would auto-update while the user is still
    // holding the mouse - which is exactly the behavior we want to avoid in the
    // default "unified" mode. So we only recover when the genome view is no
    // longer actively being dragged.
    setInterval(() => {
      if (!this.dragOptimization.isDragging) return;

      // Still actively dragging (mouse held down)? Leave it alone - the view is
      // updated when the drag ends.
      const navDragging = window.genomeBrowser?.navigationManager?.dragState?.isDragging;
      if (navDragging) return;

      const now = Date.now();
      const timeSinceDrag = now - this.dragOptimization.lastRenderTime;

      // No active drag but our flag is still set after a long pause => stuck.
      if (timeSinceDrag > 5000) {
        console.warn('⚠️ [SequenceUtils] Recovering stuck drag-optimization state after 5s with no active drag');
        this.dragOptimization.isDragging = false;
        this.executePendingRender('timeout-reset');

        // Additional fallback if pending render fails
        setTimeout(() => {
          if (!this.dragOptimization.pendingRender) {
            this.forceSequenceRerender();
          }
        }, 100);
      }
    }, 1000);
  }

  /**
   * Execute pending render with enhanced error handling and recovery
   */
  executePendingRender(trigger) {
    if (this.dragOptimization.pendingRender) {
      console.log(`🔧 [SequenceUtils] Executing pending render (triggered by: ${trigger})`);
      try {
        const renderFunction = this.dragOptimization.pendingRender;
        this.dragOptimization.pendingRender = null; // Clear immediately to prevent re-entry

        renderFunction();
        console.log('✅ [SequenceUtils] Pending render executed successfully');
      } catch (error) {
        console.error('❌ [SequenceUtils] Error executing pending render:', error);
        console.error('🔧 [SequenceUtils] Error details:', {
          trigger,
          errorMessage: error.message,
          stack: error.stack,
        });

        // Try to recover by forcing a re-render with delay to avoid infinite loops
        setTimeout(() => {
          this.forceSequenceRerender();
        }, 50);
      }
    } else if (trigger === 'genomeViewDragEnd') {
      // Special case: if drag end but no pending render, ensure we still have content
      console.log('🔧 [SequenceUtils] Drag ended but no pending render - checking for blank content');
      const container = document.getElementById('sequenceContent');
      if (container && container.children.length === 0) {
        console.warn('⚠️ [SequenceUtils] Blank content detected after drag - forcing rerender');
        this.forceSequenceRerender();
      }
    }
  }

  /**
   * Force a sequence re-render as fallback
   */
  forceSequenceRerender() {
    console.log('🔧 [SequenceUtils] Force re-rendering sequence as fallback');
    try {
      const chromosome = this.genomeBrowser.currentChromosome;
      const sequenceData = this.genomeBrowser.currentSequence;
      if (chromosome && sequenceData && sequenceData[chromosome]) {
        const sequence = sequenceData[chromosome];
        // Clear caches to force fresh render
        this.clearRenderCache();
        this.displayEnhancedSequence(chromosome, sequence);
      }
    } catch (error) {
      console.error('❌ [SequenceUtils] Error in force re-render:', error);
    }
  }

  /**
   * Check if rendering should be throttled during drag
   */
  shouldThrottleRender() {
    if (!this.dragOptimization.isDragging) return false;

    const now = Date.now();
    const timeSinceLastRender = now - this.dragOptimization.lastRenderTime;

    return timeSinceLastRender < this.dragOptimization.renderThrottle;
  }

  /**
   * Throttled render wrapper for drag optimization
   */
  throttledRender(renderFunction) {
    if (this.shouldThrottleRender()) {
      console.log('🔧 [SequenceUtils] Render throttled during drag - queuing for later');
      this.dragOptimization.pendingRender = renderFunction;
      return false; // Render was throttled
    }

    this.dragOptimization.lastRenderTime = Date.now();
    renderFunction();
    return true; // Render was executed
  }

  /**
   * Set cursor position at a specific genome location
   * @param {number} position - Absolute genome position (0-based)
   */
  setCursorPosition(position) {
    console.log('📌 [SequenceUtils] Setting cursor at position:', position);

    this.cursor.position = position;
    this.cursor.chromosome = this.genomeBrowser.currentChromosome;
    this.cursor.genome = this.genomeBrowser.currentSequence;
    this.cursor.visible = true;

    // Update cursor visual in the sequence display
    this.renderCursor();
    this.genomeBrowser.plasmidView?.updateSelectionOverlay?.();
  }

  /**
   * Get current cursor position
   * @returns {number} Absolute genome position or -1 if no cursor
   */
  getCursorPosition() {
    const sameGenome = this.cursor.genome === this.genomeBrowser.currentSequence;
    const sameChromosome = this.cursor.chromosome === this.genomeBrowser.currentChromosome;
    return this.cursor.visible && sameGenome && sameChromosome ? this.cursor.position : -1;
  }

  /**
   * Set cursor color
   * @param {string} color - CSS color value (e.g., '#007bff', 'red', 'rgb(0,0,255)')
   */
  setCursorColor(color) {
    console.log('🎨 [SequenceUtils] Setting cursor color:', color);
    this.cursor.color = color;

    // Re-render cursor if visible to apply new color
    if (this.cursor.visible && this.cursor.element) {
      this.renderCursor();
    }
  }

  /**
   * Clear cursor from display
   */
  clearCursor() {
    if (this.cursor.element && this.cursor.element.parentNode) {
      this.cursor.element.parentNode.removeChild(this.cursor.element);
    }
    const sequenceContent = typeof document !== 'undefined' ? document.getElementById('sequenceContent') : null;
    sequenceContent?.querySelectorAll('.sequence-cursor-overwrite').forEach(node => {
      node.classList.remove('sequence-cursor-overwrite');
    });

    this.cursor.position = -1;
    this.cursor.visible = false;
    this.cursor.element = null;
    this.cursor.genome = null;
    this.genomeBrowser.plasmidView?.updateSelectionOverlay?.();

    console.log('📌 [SequenceUtils] Cursor cleared');
  }

  /**
   * Render cursor at current position in sequence display
   */
  renderCursor() {
    const sequenceContent = typeof document !== 'undefined' ? document.getElementById('sequenceContent') : null;
    if (sequenceContent) {
      sequenceContent.querySelectorAll('.sequence-cursor-overwrite').forEach(node => {
        node.classList.remove('sequence-cursor-overwrite');
      });
    }
    if (this.getCursorPosition() < 0) {
      return;
    }

    // Clear existing cursor
    if (this.cursor.element && this.cursor.element.parentNode) {
      this.cursor.element.parentNode.removeChild(this.cursor.element);
      this.cursor.element = null;
    }

    if (!sequenceContent) return;

    const cursorMode = this.genomeBrowser.directEditSession?.getCursorMode?.() || 'insert';
    const targetSpan = sequenceContent.querySelector(`.sequence-bases span[data-position="${this.cursor.position}"]`);
    if (targetSpan && cursorMode === 'overwrite') {
      targetSpan.classList.add('sequence-cursor-overwrite');
      this.cursor.element = null;
      return;
    }

    // Create cursor element
    const cursorElement = document.createElement('span');
    cursorElement.className = 'sequence-cursor';
    cursorElement.style.cssText = `
            display: inline-block;
            width: 2px;
            height: 1.2em;
            background-color: ${this.cursor.color};
            margin: 0 -1px;
            vertical-align: text-bottom;
            animation: cursor-blink 1s step-end infinite;
        `;

    if (targetSpan) {
      const basesDiv = targetSpan.closest('.sequence-bases');
      const targetLine = targetSpan.closest('.sequence-line-group');
      const baseSpans = Array.from(basesDiv.querySelectorAll('span[data-position]'));
      const posInLine = baseSpans.indexOf(targetSpan);
      const sequenceLines = Array.from(sequenceContent.querySelectorAll('.sequence-line-group'));
      const lineIndex = sequenceLines.indexOf(targetLine);

      basesDiv.insertBefore(cursorElement, targetSpan);
      this.cursor.element = cursorElement;
      this.cursor.lineNumber = lineIndex;
      this.cursor.offset = posInLine;

      console.log(`✅ [SequenceUtils] Cursor rendered at line ${lineIndex}, offset ${posInLine}`);
      return;
    }

    // End-of-sequence append cursor (position === sequenceLength).
    const sequenceLength = this.getSequenceLength();
    if (sequenceLength > 0 && this.cursor.position === sequenceLength) {
      const lastBase = sequenceContent.querySelector(`.sequence-bases span[data-position="${sequenceLength - 1}"]`);
      if (lastBase && lastBase.parentElement) {
        lastBase.parentElement.appendChild(cursorElement);
        this.cursor.element = cursorElement;
        return;
      }
    }

    const { start } = this.getSequenceViewRange();
    const relativePos = this.cursor.position - start;

    // Check if cursor is in visible range
    if (relativePos < 0) {
      console.log('📌 [SequenceUtils] Cursor before visible range');
      return;
    }

    // Find the correct line and position within that line
    const sequenceLines = sequenceContent.querySelectorAll('.sequence-line');
    let basesPerLine = 100; // Default

    // Get actual bases per line from first line
    if (sequenceLines.length > 0) {
      const firstBasesDiv = sequenceLines[0].querySelector('.sequence-bases');
      if (firstBasesDiv) {
        const spans = firstBasesDiv.querySelectorAll('span');
        basesPerLine = spans.length;
      }
    }

    const lineIndex = Math.floor(relativePos / basesPerLine);
    const posInLine = relativePos % basesPerLine;

    if (lineIndex >= sequenceLines.length) {
      console.log('📌 [SequenceUtils] Cursor after visible range');
      return;
    }

    const targetLine = sequenceLines[lineIndex];
    const basesDiv = targetLine.querySelector('.sequence-bases');
    if (!basesDiv) return;

    const baseSpans = basesDiv.querySelectorAll('span');

    // Insert cursor before the target base
    if (posInLine < baseSpans.length) {
      basesDiv.insertBefore(cursorElement, baseSpans[posInLine]);
    } else {
      // Cursor at end of line
      basesDiv.appendChild(cursorElement);
    }

    this.cursor.element = cursorElement;
    this.cursor.lineNumber = lineIndex;
    this.cursor.offset = posInLine;

    console.log(`✅ [SequenceUtils] Cursor rendered at line ${lineIndex}, offset ${posInLine}`);
  }

  /**
   * Handle click on sequence base to position cursor
   * This is called on mouseup, after determining it was a click (not drag)
   * @param {MouseEvent} event - Click event
   * @param {HTMLElement} targetSpan - The clicked base span element
   */
  handleSequenceClick(event, targetSpan) {
    // Get the position of the clicked base
    const position = this.getSequencePosition(targetSpan);
    console.log('📌 [SequenceUtils] getSequencePosition returned:', position);

    if (position === null || position === undefined) {
      console.warn('⚠️ [SequenceUtils] Failed to get sequence position from clicked element');
      return;
    }

    // Determine if click is on left or right half of base
    const rect = targetSpan.getBoundingClientRect();
    const clickX = event.clientX - rect.left;
    const baseWidth = rect.width;

    // If clicked on right half, position cursor after the base
    const cursorPosition = clickX > baseWidth / 2 ? position + 1 : position;

    console.log(`🖌️ [SequenceUtils] Placing cursor at position ${cursorPosition}`);

    // Set cursor at this position
    this.setCursorPosition(cursorPosition);
  }

  /**
   * Get absolute genome position from a base span element
   * @param {HTMLElement} baseSpan - The span element containing a base
   * @returns {number|null} Absolute genome position or null if not found
   */
  getSequencePosition(baseSpan) {
    if (!baseSpan) {
      console.warn('⚠️ [SequenceUtils] getSequencePosition called with null/undefined baseSpan');
      return null;
    }

    const positionedSpan =
      baseSpan.dataset?.position !== undefined ? baseSpan : baseSpan.closest?.('span[data-position]');
    if (positionedSpan?.dataset?.position !== undefined) {
      const position = parseInt(positionedSpan.dataset.position, 10);
      return Number.isNaN(position) ? null : position;
    }

    // Find the parent sequence line
    const lineGroup = baseSpan.closest('.sequence-line-group');
    if (!lineGroup) {
      console.warn('⚠️ [SequenceUtils] Could not find .sequence-line-group parent');
      return null;
    }

    const sequenceLine = lineGroup.querySelector('.sequence-line');
    if (!sequenceLine) {
      console.warn('⚠️ [SequenceUtils] Could not find .sequence-line in line group');
      return null;
    }

    // Get the position label to determine line start
    const positionSpan = sequenceLine.querySelector('.sequence-position');
    if (!positionSpan) {
      console.warn('⚠️ [SequenceUtils] Could not find .sequence-position in sequence line');
      return null;
    }

    // Parse the position (it's 1-based, so convert to 0-based)
    const positionText = positionSpan.textContent.replace(/,/g, '');
    const lineStartPos = parseInt(positionText) - 1;

    if (isNaN(lineStartPos)) {
      console.warn('⚠️ [SequenceUtils] Failed to parse position from:', positionSpan.textContent);
      return null;
    }

    // Find the offset within the line
    const basesDiv = sequenceLine.querySelector('.sequence-bases');
    if (!basesDiv) {
      console.warn('⚠️ [SequenceUtils] Could not find .sequence-bases in sequence line');
      return null;
    }

    const baseSpans = Array.from(basesDiv.querySelectorAll('span'));
    const offset = baseSpans.indexOf(baseSpan);

    if (offset === -1) {
      console.warn('⚠️ [SequenceUtils] Base span not found in bases list');
      return null;
    }

    const absolutePosition = lineStartPos + offset;
    console.log(
      `✅ [SequenceUtils] Calculated position: ${absolutePosition} (line start: ${lineStartPos}, offset: ${offset})`
    );

    return absolutePosition;
  }

  /**
   * Attach event handlers to sequence container
   * Note: Cursor placement is now handled by the selection system's mouseup handler
   * to properly distinguish between clicks and drags
   * @param {HTMLElement} container - The sequence content container
   */
  attachSequenceClickHandlers(container) {
    // Only attach mouseleave handler to hide cursor when mouse exits
    const existingLeaveHandler = container._cursorLeaveHandler;
    if (existingLeaveHandler) {
      container.removeEventListener('mouseleave', existingLeaveHandler);
    }

    // Create mouseleave handler - keep event framework but don't clear cursor
    const leaveHandler = () => {
      console.log('🖱️ [SequenceUtils] Mouse left sequence area - cursor persistence maintained');
      // Note: Cursor is NOT cleared on mouseleave to maintain persistence
      // this.clearCursor(); // Commented out to preserve cursor
    };
    container.addEventListener('mouseleave', leaveHandler);

    // Store reference for cleanup
    container._cursorLeaveHandler = leaveHandler;

    const existingIndicatorClickHandler = container._geneIndicatorClickHandler;
    if (existingIndicatorClickHandler) {
      container.removeEventListener('click', existingIndicatorClickHandler);
    }

    const indicatorClickHandler = event => {
      const target = event.target.closest?.('.gene-indicator-click-target');
      if (!target || !container.contains(target)) return;

      event.preventDefault();
      event.stopPropagation();
      this.handleGeneIndicatorClick(target);
    };
    container.addEventListener('click', indicatorClickHandler);
    container._geneIndicatorClickHandler = indicatorClickHandler;

    const existingPrimerClickHandler = container._primerSelectClickHandler;
    if (existingPrimerClickHandler) {
      container.removeEventListener('click', existingPrimerClickHandler);
    }

    const primerClickHandler = event => {
      const target = event.target.closest?.('.primer-select-target');
      if (!target || !container.contains(target)) return;

      event.preventDefault();
      event.stopPropagation();
      this.handlePrimerSelectClick(target);
    };
    container.addEventListener('click', primerClickHandler);
    container._primerSelectClickHandler = primerClickHandler;

    const existingPrimerContextMenuHandler = container._primerContextMenuHandler;
    if (existingPrimerContextMenuHandler) {
      container.removeEventListener('contextmenu', existingPrimerContextMenuHandler);
    }

    const primerContextMenuHandler = event => {
      const target = event.target.closest?.('.primer-select-target');
      if (!target || !container.contains(target)) return;

      event.preventDefault();
      event.stopPropagation();
      this.handlePrimerContextMenu(event, target);
    };
    container.addEventListener('contextmenu', primerContextMenuHandler);
    container._primerContextMenuHandler = primerContextMenuHandler;

    console.log('✅ [SequenceUtils] Cursor mouseleave handler attached (persistence mode)');
  }

  handlePrimerSelectClick(target) {
    const primer = this.findPrimerFromSelectTarget(target);
    if (!primer) {
      console.warn('⚠️ [SequenceUtils] Could not resolve clicked primer:', target?.dataset || {});
      return;
    }
    this.genomeBrowser.selectPrimer?.(primer);
  }

  handlePrimerContextMenu(event, target) {
    const primer = this.findPrimerFromSelectTarget(target);
    if (!primer) {
      console.warn('⚠️ [SequenceUtils] Could not resolve right-clicked primer:', target?.dataset || {});
      return;
    }
    this.showPrimerContextMenu(event, primer);
  }

  resolvePrimerId(primer) {
    if (!primer) return null;
    return primer.primerId || primer.sourcePrimer?.id || primer.id || null;
  }

  getPrimerFullSequence(primer) {
    if (!primer) return '';
    return String(primer.sequence || primer.sourcePrimer?.sequence || this.getPrimerSequence(primer) || '')
      .toUpperCase()
      .replace(/[^ATCGN]/g, '');
  }

  _notifyPrimerAction(message, type = 'info') {
    if (typeof this.genomeBrowser?.showNotification === 'function') {
      this.genomeBrowser.showNotification(message, type);
    } else if (typeof this.genomeBrowser?.uiManager?.updateStatus === 'function') {
      this.genomeBrowser.uiManager.updateStatus(message, {
        highlight: true,
        color: type === 'error' ? '#ef4444' : '#10b981',
        duration: 3500,
      });
    } else if (typeof this.genomeBrowser?.updateStatus === 'function') {
      this.genomeBrowser.updateStatus(message, {
        highlight: true,
        color: type === 'error' ? '#ef4444' : '#10b981',
        duration: 3500,
      });
    }
  }

  async _copyPlainTextToClipboard(text, successMessage) {
    if (!text) return false;
    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === 'function'
      ) {
        await navigator.clipboard.writeText(text);
      } else {
        const textArea = document.createElement('textarea');
        textArea.value = text;
        textArea.style.position = 'fixed';
        textArea.style.left = '-999999px';
        document.body.appendChild(textArea);
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
      }
      if (successMessage) this._notifyPrimerAction(successMessage, 'success');
      return true;
    } catch (error) {
      console.error('❌ [SequenceUtils] Failed to copy primer text:', error);
      this._notifyPrimerAction(`Failed to copy: ${error?.message || error}`, 'error');
      return false;
    }
  }

  closePrimerContextMenu() {
    if (this._primerContextMenuCleanup) {
      this._primerContextMenuCleanup();
      this._primerContextMenuCleanup = null;
    }
    if (typeof document !== 'undefined') {
      document.querySelectorAll('.sequence-primer-context-menu').forEach(el => el.remove());
    }
    this._activePrimerContextMenu = null;
  }

  showPrimerContextMenu(event, primer) {
    if (typeof document === 'undefined' || !primer) return null;

    this.closePrimerContextMenu();
    document.querySelectorAll('.gene-context-menu').forEach(el => el.remove());

    const name = this.getFeatureDisplayName(primer);
    const isReverse = primer.strand === -1 || primer.strand === '-';
    const strandSymbol = isReverse ? '-' : '+';
    const start = Math.min(primer.start, primer.end);
    const end = Math.max(primer.start, primer.end);
    const siteLength = Math.max(1, end - start + 1);
    const chromosome = primer.chromosome || this.genomeBrowser?.currentChromosome || '';
    const oligo = this.getPrimerFullSequence(primer);
    const primerId = this.resolvePrimerId(primer);
    const storedPrimer = primerId ? this.genomeBrowser?.primerManager?.getPrimer?.(primerId) : null;
    const mismatchCount = Array.isArray(primer.mismatches) ? primer.mismatches.length : 0;

    const menu = document.createElement('div');
    menu.className = 'sequence-primer-context-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', `Primer actions for ${name}`);

    // Compact header identifying the right-clicked primer
    const header = document.createElement('div');
    header.className = 'sequence-primer-context-menu-header';

    const titleRow = document.createElement('div');
    titleRow.className = 'sequence-primer-context-menu-title';
    const nameSpan = document.createElement('span');
    nameSpan.className = 'sequence-primer-context-menu-name';
    nameSpan.textContent = name;
    nameSpan.title = name;
    const strandBadge = document.createElement('span');
    strandBadge.className = `sequence-primer-context-menu-strand ${isReverse ? 'reverse' : 'forward'}`;
    strandBadge.textContent = isReverse ? '3′←5′ (-)' : '5′→3′ (+)';
    titleRow.append(nameSpan, strandBadge);

    const metaRow = document.createElement('div');
    metaRow.className = 'sequence-primer-context-menu-meta';
    const metaParts = [
      `${chromosome ? `${chromosome}:` : ''}${start.toLocaleString()}-${end.toLocaleString()}`,
      `${oligo ? oligo.length : siteLength} bp`,
    ];
    if (Number.isFinite(primer.tm)) metaParts.push(`Tm ${primer.tm.toFixed(1)}°C`);
    if (mismatchCount > 0) metaParts.push(`${mismatchCount} mm`);
    metaRow.textContent = metaParts.join(' · ');

    header.append(titleRow, metaRow);
    menu.appendChild(header);

    const canEdit = Boolean(storedPrimer || (primerId && this.genomeBrowser?.primerLibraryUI?.openEdit));
    const canZoom = Boolean(this.genomeBrowser?.navigationManager?.navigateToPosition);
    const canHighlight = typeof this.genomeBrowser?.highlightGeneSequence === 'function';
    const canOpenLibrary = typeof this.genomeBrowser?.primerLibraryUI?.open === 'function';

    const items = [
      {
        id: 'view-details',
        label: 'View Details',
        icon: 'fas fa-info-circle',
        action: () => {
          this.genomeBrowser.selectPrimer?.(primer);
        },
      },
      {
        id: 'edit-primer',
        label: 'Edit Primer',
        icon: 'fas fa-edit',
        disabled: !canEdit,
        action: () => {
          this.genomeBrowser.selectPrimer?.(primer);
          if (typeof this.genomeBrowser?.primerDetailsPanel?.openInlineEditor === 'function' && storedPrimer) {
            this.genomeBrowser.primerDetailsPanel.openInlineEditor();
          } else if (primerId && typeof this.genomeBrowser?.primerLibraryUI?.openEdit === 'function') {
            this.genomeBrowser.primerLibraryUI.openEdit(primerId);
          }
        },
      },
      {
        id: 'zoom-to-primer',
        label: 'Zoom to Primer',
        icon: 'fas fa-search-plus',
        disabled: !canZoom,
        action: () => {
          const padding = Math.max(200, siteLength * 3);
          const zoomStart = Math.max(1, start - padding);
          const zoomEnd = end + padding;
          const result = this.genomeBrowser.navigationManager.navigateToPosition(chromosome, zoomStart, zoomEnd);
          if (result && result.success === false) {
            this._notifyPrimerAction(result.error || 'Could not zoom to primer', 'error');
          } else {
            this.scrollToPosition?.(start - 1, 'center');
          }
        },
      },
      { separator: true },
      {
        id: 'copy-sequence',
        label: "Copy Sequence (5'→3')",
        icon: 'fas fa-copy',
        disabled: !oligo,
        action: () => {
          void this._copyPlainTextToClipboard(oligo, `Copied primer sequence (${oligo.length} bp)`);
        },
      },
      {
        id: 'copy-revcomp',
        label: 'Copy Reverse Complement',
        icon: 'fas fa-exchange-alt',
        disabled: !oligo,
        action: () => {
          const revComp = this.getReverseComplement(oligo);
          void this._copyPlainTextToClipboard(revComp, `Copied reverse complement (${revComp.length} bp)`);
        },
      },
      {
        id: 'copy-info',
        label: 'Copy Binding Info',
        icon: 'fas fa-clipboard-list',
        action: () => {
          const lines = [
            `Primer: ${name}`,
            `Position: ${chromosome ? `${chromosome}:` : ''}${start}-${end} (${strandSymbol})`,
            `Length: ${oligo ? oligo.length : siteLength} bp`,
          ];
          if (oligo) lines.splice(1, 0, `Sequence (5'-3'): ${oligo}`);
          if (Number.isFinite(primer.tm)) lines.push(`Tm: ${primer.tm.toFixed(1)}°C`);
          if (mismatchCount > 0) lines.push(`Mismatches: ${mismatchCount}`);
          void this._copyPlainTextToClipboard(lines.join('\n'), `Copied info for "${name}"`);
        },
      },
      {
        id: 'highlight-binding',
        label: 'Highlight Binding Region',
        icon: 'fas fa-highlighter',
        disabled: !canHighlight,
        action: () => {
          this.genomeBrowser.highlightGeneSequence?.(primer);
        },
      },
    ];

    if (canOpenLibrary) {
      items.push(
        { separator: true },
        {
          id: 'open-library',
          label: 'Open Primer Library',
          icon: 'fas fa-vials',
          action: () => {
            this.genomeBrowser.primerLibraryUI.open();
          },
        }
      );
    }

    items.push(
      { separator: true },
      {
        id: 'delete-primer',
        label: 'Delete Primer',
        icon: 'fas fa-trash-alt',
        danger: true,
        action: () => {
          void this.deletePrimerFromSequenceTrack(primer);
        },
      }
    );

    const buttons = [];
    for (const item of items) {
      if (item.separator) {
        const sep = document.createElement('div');
        sep.className = 'sequence-primer-context-menu-separator';
        sep.setAttribute('role', 'separator');
        menu.appendChild(sep);
        continue;
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `sequence-primer-context-menu-item${item.danger ? ' danger' : ''}`;
      btn.setAttribute('role', 'menuitem');
      btn.dataset.action = item.id;
      if (item.disabled) btn.disabled = true;

      const icon = document.createElement('i');
      icon.className = item.icon;
      icon.setAttribute('aria-hidden', 'true');

      const labelSpan = document.createElement('span');
      labelSpan.textContent = item.label;
      labelSpan.setAttribute('data-i18n-copy', '');

      btn.append(icon, labelSpan);
      btn.addEventListener('click', clickEvent => {
        clickEvent.preventDefault();
        clickEvent.stopPropagation();
        if (btn.disabled) return;
        this.closePrimerContextMenu();
        item.action();
      });

      menu.appendChild(btn);
      if (!item.disabled) buttons.push(btn);
    }

    menu.style.left = `${event.clientX ?? 0}px`;
    menu.style.top = `${event.clientY ?? 0}px`;
    document.body.appendChild(menu);

    if (typeof window !== 'undefined' && window.i18nManager?.updateDOM) {
      window.i18nManager.updateDOM(menu);
    }

    // Clamp menu position inside viewport bounds
    const rect = menu.getBoundingClientRect();
    const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
    const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 0;
    if (viewportWidth > 0 && rect.width > 0) {
      let left = event.clientX ?? 0;
      if (left + rect.width + 8 > viewportWidth) {
        left = Math.max(8, viewportWidth - rect.width - 8);
      }
      menu.style.left = `${Math.max(8, left)}px`;
    }
    if (viewportHeight > 0 && rect.height > 0) {
      let top = event.clientY ?? 0;
      if (top + rect.height + 8 > viewportHeight) {
        top = Math.max(8, viewportHeight - rect.height - 8);
      }
      menu.style.top = `${Math.max(8, top)}px`;
    }

    const onKeyDown = keyEvent => {
      if (keyEvent.key === 'Escape') {
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        this.closePrimerContextMenu();
        return;
      }
      if (!buttons.length) return;
      const activeIdx = buttons.indexOf(document.activeElement);
      if (keyEvent.key === 'ArrowDown') {
        keyEvent.preventDefault();
        buttons[(activeIdx + 1 + buttons.length) % buttons.length]?.focus();
      } else if (keyEvent.key === 'ArrowUp') {
        keyEvent.preventDefault();
        buttons[(activeIdx <= 0 ? buttons.length : activeIdx) - 1]?.focus();
      } else if (keyEvent.key === 'Home') {
        keyEvent.preventDefault();
        buttons[0]?.focus();
      } else if (keyEvent.key === 'End') {
        keyEvent.preventDefault();
        buttons[buttons.length - 1]?.focus();
      }
    };

    const onOutsidePointerDown = pointerEvent => {
      if (!menu.contains(pointerEvent.target)) {
        this.closePrimerContextMenu();
      }
    };

    const onDismissEvent = () => {
      this.closePrimerContextMenu();
    };

    const scrollContainer = this.sequenceLayout?.container || null;
    document.addEventListener('pointerdown', onOutsidePointerDown, true);
    document.addEventListener('mousedown', onOutsidePointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', onDismissEvent);
      window.addEventListener('blur', onDismissEvent);
    }
    if (scrollContainer) {
      scrollContainer.addEventListener('scroll', onDismissEvent, { passive: true });
    }

    this._activePrimerContextMenu = menu;
    this._primerContextMenuCleanup = () => {
      document.removeEventListener('pointerdown', onOutsidePointerDown, true);
      document.removeEventListener('mousedown', onOutsidePointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', onDismissEvent);
        window.removeEventListener('blur', onDismissEvent);
      }
      if (scrollContainer) {
        scrollContainer.removeEventListener('scroll', onDismissEvent);
      }
    };

    return menu;
  }

  async deletePrimerFromSequenceTrack(primer) {
    if (!primer) return false;
    const name = this.getFeatureDisplayName(primer);
    const primerId = this.resolvePrimerId(primer);
    const chromosome = primer.chromosome || this.genomeBrowser?.currentChromosome || '';
    const manager = this.genomeBrowser?.primerManager;
    const hasPair = Boolean(primerId && manager?.getPairForPrimer?.(primerId));

    const confirmMessage = hasPair
      ? `Delete primer "${name}"? This will also remove any primer pair that uses it.`
      : `Delete primer "${name}"?`;
    if (typeof confirm === 'function' && !confirm(confirmMessage)) {
      return false;
    }

    let removed = false;
    try {
      if (manager && primerId && manager.getPrimer?.(primerId)) {
        removed = Boolean(await manager.removePrimer(primerId));
      } else if (typeof this.genomeBrowser?.deletePrimerAnnotations === 'function') {
        const isReverse = primer.strand === -1 || primer.strand === '-';
        const count = await this.genomeBrowser.deletePrimerAnnotations(chromosome, candidate => {
          const candidateId = this.resolvePrimerId(candidate);
          if (primerId && candidateId && String(candidateId) === String(primerId)) return true;
          const candidateReverse = candidate.strand === -1 || candidate.strand === '-';
          return candidate.start === primer.start && candidate.end === primer.end && candidateReverse === isReverse;
        });
        removed = count > 0;
      } else if (chromosome) {
        const isReverse = primer.strand === -1 || primer.strand === '-';
        const removeFrom = collection => {
          if (!Array.isArray(collection?.[chromosome])) return 0;
          const before = collection[chromosome].length;
          collection[chromosome] = collection[chromosome].filter(feature => {
            const type = String(feature?.type || '').toLowerCase();
            if (type !== 'primer' && type !== 'primer_bind') return true;
            if (primerId && feature.id != null && String(feature.id) === String(primerId)) return false;
            const featureReverse = feature.strand === -1 || feature.strand === '-';
            return !(feature.start === primer.start && feature.end === primer.end && featureReverse === isReverse);
          });
          return before - collection[chromosome].length;
        };
        const removedAnnotations = removeFrom(this.genomeBrowser?.currentAnnotations);
        const removedUserFeatures = removeFrom(this.genomeBrowser?.userDefinedFeatures);
        removed = removedAnnotations > 0 || removedUserFeatures > 0;
      }
    } catch (error) {
      console.error('❌ [SequenceUtils] Failed to delete primer:', error);
      this._notifyPrimerAction(`Failed to delete primer "${name}": ${error?.message || error}`, 'error');
      return false;
    }

    if (!removed) {
      this._notifyPrimerAction(`Could not find primer "${name}" to delete`, 'error');
      return false;
    }

    // Clear selection & Primer Details sidebar if the deleted primer was selected
    const selected = this.genomeBrowser?.selectedPrimer;
    const selectedId = this.resolvePrimerId(selected);
    const sameSelected =
      Boolean(selected) &&
      ((primerId && selectedId && String(selectedId) === String(primerId)) ||
        (selected.start === primer.start &&
          selected.end === primer.end &&
          (selected.strand === -1 || selected.strand === '-') === (primer.strand === -1 || primer.strand === '-')));
    if (sameSelected) {
      this.genomeBrowser.clearGeneSelection?.();
    }

    this.clearRenderCache();
    this.genomeBrowser?.primerLibraryUI?.refresh?.();

    const seq = chromosome ? this.genomeBrowser?.currentSequence?.[chromosome] : null;
    // PrimerManager.refreshPrimerViews() only re-renders the sequence track when
    // visibleTracks has 'sequence'; ensure the Sequence Track updates in all layouts.
    if (chromosome && seq && !(manager && this.genomeBrowser?.visibleTracks?.has('sequence'))) {
      this.displayEnhancedSequence(chromosome, seq);
    }
    if (!manager && chromosome && seq && typeof this.genomeBrowser?.displayGenomeView === 'function') {
      this.genomeBrowser.displayGenomeView(chromosome, seq);
    }

    this._notifyPrimerAction(`Deleted primer "${name}"`, 'success');
    return true;
  }

  findPrimerFromSelectTarget(target) {
    const chromosome = target.dataset.chromosome || this.genomeBrowser.currentChromosome;
    const id = target.dataset.primerId || '';
    const start = parseInt(target.dataset.primerStart, 10);
    const end = parseInt(target.dataset.primerEnd, 10);
    const strand = target.dataset.primerStrand === '-' ? -1 : 1;

    const layout = this.sequenceLayout;
    const candidates =
      layout && layout.chromosome === chromosome
        ? layout.primerBindings
        : this.getPrimerBindingFeatures(chromosome, start - 1, end);
    if (id) return candidates.find(candidate => candidate.id != null && String(candidate.id) === id);
    return candidates.find(candidate => {
      const candidateReverse = candidate.strand === -1 || candidate.strand === '-';
      return candidate.start === start && candidate.end === end && candidateReverse === (strand === -1);
    });
  }

  handleGeneIndicatorClick(target) {
    const gene = this.findGeneFromIndicatorTarget(target);
    if (!gene) {
      console.warn('⚠️ [SequenceUtils] Could not resolve clicked gene indicator:', target?.dataset || {});
      return;
    }

    const chromosome = target.dataset.chromosome || this.genomeBrowser.currentChromosome;
    const annotations = this.genomeBrowser.currentAnnotations?.[chromosome] || [];
    const renderedContext = this.renderedOperonContexts.get(chromosome);
    const operons =
      renderedContext?.annotations === annotations && renderedContext.annotationCount === annotations.length
        ? renderedContext.operons
        : this.genomeBrowser.detectOperons
          ? this.genomeBrowser.detectOperons(annotations, chromosome)
          : [];
    const operonInfo = this.genomeBrowser.getGeneOperonInfo(gene, operons);

    if (this.genomeBrowser.trackRenderer?.showGeneDetails) {
      this.genomeBrowser.trackRenderer.showGeneDetails(gene, operonInfo, {
        scrollBottomSequence: false,
      });
      return;
    }

    this.genomeBrowser.selectGene?.(gene, operonInfo);
    this.genomeBrowser.showGeneDetailsPanel?.();
    this.genomeBrowser.populateGeneDetails?.(gene, operonInfo);
    this.genomeBrowser.highlightGeneSequence?.(gene);
  }

  findGeneFromIndicatorTarget(target) {
    const chromosome = target.dataset.chromosome || this.genomeBrowser.currentChromosome;
    const annotations = this.genomeBrowser.currentAnnotations?.[chromosome] || [];
    const sourceStart = parseInt(target.dataset.geneStart, 10);
    const sourceEnd = parseInt(target.dataset.geneEnd, 10);
    const type = (target.dataset.geneType || '').toLowerCase();
    const geneName = target.dataset.geneName || '';
    const locusTag = target.dataset.locusTag || '';

    return annotations.find(annotation => {
      if (!annotation) return false;
      const annotationType = (annotation.type || '').toLowerCase();
      if (type && annotationType !== type) return false;
      if (annotation.start !== sourceStart || annotation.end !== sourceEnd) return false;

      if (!geneName && !locusTag) return true;

      const annotationGeneName = this.genomeBrowser.getQualifierValue?.(annotation.qualifiers, 'gene') || '';
      const annotationLocusTag = this.genomeBrowser.getQualifierValue?.(annotation.qualifiers, 'locus_tag') || '';
      return (!geneName || annotationGeneName === geneName) && (!locusTag || annotationLocusTag === locusTag);
    });
  }

  getGeneIndicatorGeometry(barHeight, settings = {}) {
    const heightCorrection = (settings.heightCorrection || 100) / 100;
    const correctedBarHeight = barHeight * heightCorrection;
    const startMarkerHeightPercent = settings.startMarkerHeight || 200;
    const arrowHeightPercent = settings.arrowHeight || 100;
    const markerHeight =
      settings.showStartMarkers !== false ? (correctedBarHeight * startMarkerHeightPercent) / 100 : 0;
    const arrowHeight = settings.showEndArrows !== false ? (correctedBarHeight * arrowHeightPercent) / 100 : 0;
    const hitHeight = Math.max(correctedBarHeight, markerHeight, arrowHeight);

    return {
      correctedBarHeight,
      markerHeight,
      arrowHeight,
      hitHeight,
      yOffset: (hitHeight - correctedBarHeight) / 2,
    };
  }

  getGeneIndicatorHitHeight(barHeight, settings = {}) {
    return this.getGeneIndicatorGeometry(barHeight, settings).hitHeight;
  }

  escapeHtmlAttribute(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  createGeneIndicatorDataAttributes(gene, extraClass = '') {
    const sourceStart = gene._sourceStart || gene.start;
    const sourceEnd = gene._sourceEnd || gene.end;
    const geneName = this.genomeBrowser.getQualifierValue?.(gene.qualifiers, 'gene') || '';
    const locusTag = this.genomeBrowser.getQualifierValue?.(gene.qualifiers, 'locus_tag') || '';
    const chromosome = this.genomeBrowser.currentChromosome || '';
    const classes = ['gene-indicator-click-target', extraClass].filter(Boolean).join(' ');

    return [
      `class="${this.escapeHtmlAttribute(classes)}"`,
      `data-gene-start="${this.escapeHtmlAttribute(sourceStart)}"`,
      `data-gene-end="${this.escapeHtmlAttribute(sourceEnd)}"`,
      `data-gene-type="${this.escapeHtmlAttribute(gene.type || '')}"`,
      `data-gene-name="${this.escapeHtmlAttribute(geneName)}"`,
      `data-locus-tag="${this.escapeHtmlAttribute(locusTag)}"`,
      `data-chromosome="${this.escapeHtmlAttribute(chromosome)}"`,
      'style="cursor: pointer;"',
    ].join(' ');
  }

  createGeneIndicatorHitTarget(gene, x, width, hitHeight, settings = {}) {
    const tooltip = SequenceUtils.geneShapes.label(gene);
    const title = settings.showTooltips !== false ? `<title>${this.escapeHtmlAttribute(tooltip)}</title>` : '';
    const targetAttrs = this.createGeneIndicatorDataAttributes(gene, 'gene-indicator-hit-area');
    return `<rect x="${x}" y="0" width="${width}" height="${hitHeight}" fill="transparent" pointer-events="all" ${targetAttrs}>${title}</rect>`;
  }

  // Sequence display methods
  displayEnhancedSequence(chromosome, sequence) {
    // During an active genome-view drag in "unified" mode (the default), leave
    // the bottom sequence panel exactly as-is. It is re-rendered once when the
    // drag ends (NavigationManager calls displayGenomeView on mouseup, at which
    // point isDragging is already false). This is what makes the panel update
    // only after release instead of jumping mid-drag. Real-time mode falls
    // through and renders (throttled) on every move.
    const nav = this.genomeBrowser.navigationManager;
    if (nav && nav.dragState && nav.dragState.isDragging && nav.dragRealtimeSequenceUpdate !== true) {
      return;
    }

    const { start, end } = this.getSequenceViewRange(chromosome);

    // Update sequence title
    const sequenceTitle = document.getElementById('sequenceTitle');
    if (sequenceTitle) {
      sequenceTitle.textContent = this.formatSequenceRange(chromosome, start, end);
    }

    if (document.getElementById('sequenceDisplaySection')?.style.display === 'none') return;

    this.syncSequenceHeaderToggleButtons(this.getSequenceTrackSettings());
    if (document.getElementById('sequenceDisplay')?.classList.contains('collapsed')) return;

    // Update CSS variables for line height
    this.updateSequenceLineHeightCSS();

    // Display sequence using traditional detailed sequence display
    this.displayDetailedSequence(chromosome, sequence, start, end);
  }

  getSequenceViewRange(chromosome = this.genomeBrowser.currentChromosome) {
    const browser = this.genomeBrowser;
    return browser.plasmidView?.getSequenceViewRange(chromosome) || browser.currentPosition;
  }

  isCircularModeEnabled() {
    if (this.genomeBrowser.trackRenderer?.isCircularModeEnabled) {
      return this.genomeBrowser.trackRenderer.isCircularModeEnabled();
    }

    const genesSettings = this.genomeBrowser.trackRenderer?.getTrackSettings?.('genes');
    return Boolean(genesSettings?.circularMode || this.genomeBrowser.navigationManager?.circularMode);
  }

  getSequenceLength(chromosome = null) {
    const currentChr = chromosome || this.genomeBrowser.currentChromosome;
    const sequence = this.genomeBrowser.currentSequence;
    const chromosomeSequence = typeof sequence === 'object' && currentChr ? sequence[currentChr] : sequence;
    return typeof chromosomeSequence === 'string' ? chromosomeSequence.length : 0;
  }

  normalizeCircularPosition(position, sequenceLength) {
    if (!sequenceLength || sequenceLength <= 0) return position;
    return ((position % sequenceLength) + sequenceLength) % sequenceLength;
  }

  displayToSourcePosition(displayPosition, chromosome = null) {
    const sequenceLength = this.getSequenceLength(chromosome);
    if (!this.isCircularModeEnabled() || sequenceLength <= 0) {
      return displayPosition;
    }

    return this.normalizeCircularPosition(displayPosition, sequenceLength);
  }

  getViewportSequence(fullSequence, viewStart, viewEnd, chromosome = null) {
    if (this.genomeBrowser.trackRenderer?.getWrappedSequence) {
      return this.genomeBrowser.trackRenderer.getWrappedSequence(fullSequence, viewStart, viewEnd, chromosome);
    }

    if (!this.isCircularModeEnabled() || !fullSequence || viewEnd <= viewStart) {
      return fullSequence.substring(Math.max(0, viewStart), Math.min(fullSequence.length, viewEnd));
    }

    const sequenceLength = fullSequence.length;
    let cursor = viewStart;
    let sequence = '';

    while (cursor < viewEnd) {
      const sourceStart = this.normalizeCircularPosition(cursor, sequenceLength);
      const basesToBoundary = sourceStart === 0 ? sequenceLength : sequenceLength - sourceStart;
      const displayEnd = Math.min(viewEnd, cursor + basesToBoundary);
      sequence += fullSequence.substring(sourceStart, sourceStart + (displayEnd - cursor));
      cursor = displayEnd;
    }

    return sequence;
  }

  formatSequenceRange(chromosome, viewStart, viewEnd) {
    const windowSize = viewEnd - viewStart;
    const sequenceLength = this.getSequenceLength(chromosome);

    // Header shows positional coordinates only — the chromosome/sequence name is
    // intentionally omitted here (it is already shown in the genome navigation bar).
    if (!this.isCircularModeEnabled() || sequenceLength <= 0) {
      return `${viewStart + 1}-${viewEnd} (${windowSize} bp)`;
    }

    const segments = this.genomeBrowser.trackRenderer?.getViewportSegments
      ? this.genomeBrowser.trackRenderer.getViewportSegments({ start: viewStart, end: viewEnd }, chromosome)
      : this.getViewportDisplaySegments(viewStart, viewEnd, sequenceLength);
    const segmentLabels = segments.map(segment => `${segment.sourceStart + 1}-${segment.sourceEnd}`);

    return `${segmentLabels.join(' / ')} (${windowSize} bp)`;
  }

  getLineDisplayLabel(lineStartPos, chromosome = null) {
    const sourcePosition = this.displayToSourcePosition(lineStartPos, chromosome);
    return (sourcePosition + 1).toLocaleString();
  }

  getViewportDisplaySegments(viewStart, viewEnd, sequenceLength) {
    const segments = [];
    let cursor = viewStart;

    while (cursor < viewEnd) {
      const sourceStart = this.normalizeCircularPosition(cursor, sequenceLength);
      const basesToBoundary = sourceStart === 0 ? sequenceLength : sequenceLength - sourceStart;
      const displayEnd = Math.min(viewEnd, cursor + basesToBoundary);
      segments.push({
        sourceStart,
        sourceEnd: sourceStart + (displayEnd - cursor),
        displayStart: cursor,
        displayEnd,
      });
      cursor = displayEnd;
    }

    return segments;
  }

  getAnnotationDisplaySegments(annotation, lineStartAbs, lineEndAbs, chromosome = null) {
    const shapes = SequenceUtils.geneShapes;
    const segments = annotation.genbankLocalSegments?.map(segment => ({
      ...annotation,
      ...segment,
      _genbankSourceFeature: annotation,
      _sourceStart: annotation.start,
      _sourceEnd: annotation.end,
    })) || [annotation];
    const length = this.isCircularModeEnabled() ? this.getSequenceLength(chromosome) : 0;
    return length
      ? segments.flatMap(segment => shapes.project(segment, { start: lineStartAbs, end: lineEndAbs }, length))
      : segments;
  }

  toggleSequenceTrackSetting(settingKey) {
    const trackRenderer = this.genomeBrowser.trackRenderer;
    if (!trackRenderer?.getTrackSettings || !trackRenderer?.saveTrackSettings) return;

    const settings = { ...trackRenderer.getTrackSettings('sequence') };
    settings[settingKey] = !settings[settingKey];
    trackRenderer.saveTrackSettings('sequence', settings);
    this.genomeBrowser.viewManager?.updateCurrentViewTrackState?.();
    if (this.genomeBrowser.viewManager?.cacheSettings?.enabled && this.genomeBrowser.viewManager?.activeViewId) {
      this.genomeBrowser.viewManager.clearViewCache?.(this.genomeBrowser.viewManager.activeViewId);
    }
    this.clearRenderCache();
    this.syncSequenceHeaderToggleButtons(settings);

    const chromosome = this.genomeBrowser.currentChromosome;
    const sequenceData = this.genomeBrowser.currentSequence;
    if (chromosome && sequenceData && sequenceData[chromosome]) {
      this.displayEnhancedSequence(chromosome, sequenceData[chromosome]);
    }
  }

  setSequenceTrackSetting(settingKey, settingValue) {
    const trackRenderer = this.genomeBrowser.trackRenderer;
    if (!trackRenderer?.getTrackSettings || !trackRenderer?.saveTrackSettings) return;

    const settings = { ...trackRenderer.getTrackSettings('sequence') };
    settings[settingKey] = settingValue;
    trackRenderer.saveTrackSettings('sequence', settings);
    this.genomeBrowser.viewManager?.updateCurrentViewTrackState?.();
    if (this.genomeBrowser.viewManager?.cacheSettings?.enabled && this.genomeBrowser.viewManager?.activeViewId) {
      this.genomeBrowser.viewManager.clearViewCache?.(this.genomeBrowser.viewManager.activeViewId);
    }
    this.syncSequenceHeaderToggleButtons(settings);
  }

  toggleSequenceCopyFormat() {
    const settings = this.getSequenceTrackSettings();
    const nextFormat = settings.copyFormat === 'fasta' ? 'clean' : 'fasta';
    this.setSequenceTrackSetting('copyFormat', nextFormat);
  }

  syncSequenceHeaderToggleButtons(settings = this.getSequenceTrackSettings()) {
    const setButtonHint = (button, hint) => {
      if (!button) return;
      const trackRenderer = this.genomeBrowser.trackRenderer;
      if (trackRenderer?.setTrackControlHint) {
        trackRenderer.setTrackControlHint(button, hint);
        return;
      }
      button.title = hint;
      button.dataset.tooltip = hint;
      button.setAttribute('aria-label', hint);
    };

    const toggleButton = (id, isActive, onTitle, offTitle) => {
      const button = document.getElementById(id);
      if (!button) return;
      button.classList.toggle('active', Boolean(isActive));
      button.setAttribute('aria-pressed', Boolean(isActive).toString());
      setButtonHint(button, isActive ? onTitle : offTitle);
    };

    const proteinEnabled = globalThis.generalSettingsManager?.settings?.enableProteinTranslation !== false;
    const proteinButton = document.getElementById('toggleProteinSequenceBtn');
    if (proteinButton) proteinButton.disabled = !proteinEnabled;
    toggleButton(
      'toggleProteinSequenceBtn',
      proteinEnabled && settings.showProteinSequence,
      'Hide the protein translation shown beneath each visible CDS',
      'Show the translated protein sequence aligned beneath each visible CDS'
    );
    toggleButton(
      'togglePrimerSequenceBtn',
      settings.showPrimers,
      settings.primerMismatchStyle || 'stepped',
      'Hide primer binding footprints beneath the sequence',
      'Show primer binding footprints aligned with the DNA sequence'
    );
    toggleButton(
      'toggleRestrictionSequenceBtn',
      settings.showRestrictionSites,
      'Hide restriction enzyme cut sites above the sequence (right-click to choose enzyme set)',
      'Show restriction enzyme cut sites above the DNA sequence (right-click to choose enzyme set)'
    );
    toggleButton(
      'toggleComplementaryStrandBtn',
      settings.showComplementary,
      'Hide the reverse-complement strand',
      'Show the reverse-complement strand below the forward sequence'
    );

    const copyFormatButton = document.getElementById('toggleSequenceCopyFormatBtn');
    if (copyFormatButton) {
      const copyAsFasta = settings.copyFormat === 'fasta';
      copyFormatButton.classList.toggle('active', copyAsFasta);
      copyFormatButton.setAttribute('aria-pressed', copyAsFasta.toString());
      setButtonHint(
        copyFormatButton,
        copyAsFasta
          ? 'Copy format: FASTA (includes a header line). Click to switch to a clean sequence.'
          : 'Copy format: clean sequence (bases only). Click to switch to FASTA.'
      );
      const icon = copyFormatButton.querySelector('i');
      if (icon) icon.className = copyAsFasta ? 'fas fa-file-lines' : 'fas fa-align-left';
      const label = copyFormatButton.querySelector('span');
      if (label) {
        label.textContent = copyAsFasta ? 'FASTA' : 'Clean';
        window.i18nManager?.updateDOM(label);
      }
    }
  }

  updateSequenceLineHeightCSS() {
    this.syncLineMetricsFromSettings();

    const style = document.documentElement.style;
    const lineHeightRatio = Math.max(1.2, this.lineHeight / 16);
    style.setProperty('--sequence-line-height', `${this.lineHeight}px`, 'important');
    style.setProperty('--sequence-line-ratio', String(lineHeightRatio), 'important');
    style.setProperty('--sequence-line-spacing', `${this.lineSpacing}px`, 'important');
    style.setProperty('--min-sequence-line-spacing', `${this.minLineSpacing}px`, 'important');
  }

  /**
   * Pull line height / spacing from the persisted sequence track settings into
   * the live instance fields. These are edited in the Settings panel (Indicators
   * tab); this keeps every render path in sync with the saved values.
   */
  syncLineMetricsFromSettings() {
    const settings = this.getSequenceTrackSettings();
    const lineHeight = Number(settings.lineHeight);
    if (Number.isFinite(lineHeight) && lineHeight > 0) {
      this.lineHeight = lineHeight;
    }
    const lineSpacing = Number(settings.lineSpacing);
    if (Number.isFinite(lineSpacing) && lineSpacing >= 0) {
      this.lineSpacing = lineSpacing;
    }
  }

  toggleSequenceTrackCollapse(forceState) {
    const display = document.getElementById('sequenceDisplay');
    const section = document.getElementById('sequenceDisplaySection');
    const button = document.getElementById('toggleSequenceCollapseBtn');
    if (!display || !section) return;

    const shouldCollapse = typeof forceState === 'boolean' ? forceState : !display.classList.contains('collapsed');
    if (shouldCollapse && this.genomeBrowser.uiManager?.canCollapseSequenceTrack?.() === false) return;
    display.classList.toggle('collapsed', shouldCollapse);
    section.classList.toggle('collapsed', shouldCollapse);
    const activeViewState = this.genomeBrowser.viewManager?.getCurrentViewState?.();
    if (activeViewState) activeViewState.sequenceCollapsed = shouldCollapse;
    this.genomeBrowser.uiManager?.updateSequencePanelLayout();

    if (button) {
      const icon = button.querySelector('i');
      const label = button.querySelector('span');
      if (icon) icon.className = shouldCollapse ? 'fas fa-chevron-up' : 'fas fa-chevron-down';
      if (label) {
        label.textContent = shouldCollapse ? 'Expand' : 'Collapse';
        window.i18nManager?.updateDOM(label);
      }
      button.setAttribute('aria-expanded', (!shouldCollapse).toString());
      const hint = shouldCollapse
        ? 'Expand the sequence track to show the sequence content again'
        : 'Collapse the sequence track (keep only the header visible)';
      const trackRenderer = this.genomeBrowser.trackRenderer;
      if (trackRenderer?.setTrackControlHint) {
        trackRenderer.setTrackControlHint(button, hint);
      } else {
        button.title = hint;
        button.dataset.tooltip = hint;
        button.setAttribute('aria-label', hint);
      }
    }

    // Let dependent layouts (canvas widths, virtual scroll) recompute.
    window.dispatchEvent(new Event('resize'));
  }

  /**
   * Clean up container styles to prevent mode interference
   */
  cleanupContainer() {
    const container = document.getElementById('sequenceContent');
    if (!container) return;

    console.log('🔧 [SequenceUtils] Cleaning up container for view mode');

    // VSCode editor and SequenceEditor removed - only using view mode

    // Clear container content
    container.innerHTML = '';

    // Only using view mode - clean up any remaining edit mode styles
    const editModeStyles = [
      'font-family',
      'font-size',
      'background',
      'color',
      'overflow',
      'position',
      'min-height',
      'height',
    ];

    editModeStyles.forEach(prop => {
      container.style.removeProperty(prop);
    });

    // Reset container class to default sequence content
    container.className = 'sequence-content';

    // Remove VS Code editor specific classes
    container.classList.remove('vscode-sequence-editor');

    // Immediately restore View Mode CSS variables with verification
    this.updateSequenceLineHeightCSS();

    // Force style recalculation and verify
    setTimeout(() => {
      const currentVars = {
        lineHeight: getComputedStyle(document.documentElement).getPropertyValue('--sequence-line-height'),
        lineRatio: getComputedStyle(document.documentElement).getPropertyValue('--sequence-line-ratio'),
        lineSpacing: getComputedStyle(document.documentElement).getPropertyValue('--sequence-line-spacing'),
      };

      console.log('✅ [SequenceUtils] View Mode CSS variables verification:', {
        expected: { lineHeight: this.lineHeight + 'px', lineSpacing: this.lineSpacing + 'px' },
        actual: currentVars,
      });
    }, 10);

    // Clear any problematic inline styles from child elements
    const inlineStyles = container.querySelectorAll('[style]');
    inlineStyles.forEach(element => {
      // Only clear if it's not a sequence-specific style we want to keep
      if (
        !element.classList.contains('sequence-line') &&
        !element.classList.contains('sequence-position') &&
        !element.classList.contains('gene-indicator-line') &&
        !element.classList.contains('sequence-bases')
      ) {
        element.removeAttribute('style');
      }
    });

    // Clear render cache to ensure fresh rendering
    this.clearRenderCache();

    console.log('✅ [SequenceUtils] Container cleanup completed for view mode');
  }

  // VSCode sequence editor method removed - only using view mode

  measureSequenceLayout(view, chromosome, viewStart, settings, renderContext) {
    // Measure an actual sequence row so padding, the scrollbar gutter, and the
    // base pitch all match the space available to the rendered columns.
    const probe = this.renderSequenceLine(
      'A',
      viewStart,
      chromosome,
      [],
      [],
      1,
      settings,
      new Map(),
      { indicators: [], cds: [], primers: [] },
      renderContext
    );
    // Use an empty aligned row with the same children as a real marker row.
    const proteinRow = this.createAlignedSequenceRow({
      className: 'sequence-protein-row',
      label: 'A',
      marks: [],
      charWidth: 1,
      lineLength: 1,
    });
    const primerRow = proteinRow.cloneNode(true);
    primerRow.className = 'sequence-aligned-row sequence-primer-binding-row';
    probe.append(proteinRow, primerRow);
    probe.style.visibility = 'hidden';
    view.appendChild(probe);

    const groupRect = probe.getBoundingClientRect();
    const bases = probe.querySelector('.main-strand-row .sequence-bases');
    const basesRect = bases.getBoundingClientRect();
    const viewRect = view.getBoundingClientRect();
    const paddingRight = parseFloat(getComputedStyle(view).paddingRight) || 0;
    const availableWidth = viewRect.right - paddingRight - basesRect.left;
    const charWidth = bases.firstElementChild.getBoundingClientRect().width || 9.4;
    const indicator = probe.querySelector('.gene-indicator-line');
    const indicatorHeight = indicator ? this.getSequenceRowHeight(indicator) : 0;
    const proteinHeight = this.getSequenceRowHeight(proteinRow);
    const primerHeight = this.getSequenceRowHeight(primerRow);
    const baseHeight = this.getSequenceRowHeight(probe, groupRect.height) - proteinHeight - primerHeight;
    const basesPerLine = Math.max(1, Math.floor(availableWidth / charWidth));
    const wrapInset = Math.max(0, (availableWidth - basesPerLine * charWidth) / 2);
    probe.remove();

    return { charWidth, basesPerLine, wrapInset, baseHeight, proteinHeight, primerHeight, indicatorHeight };
  }

  getSequenceRowHeight(row, height = row.getBoundingClientRect().height) {
    const style = getComputedStyle(row);
    return height + (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
  }

  displayDetailedSequence(chromosome, fullSequence, viewStart, viewEnd) {
    // Use throttled render for drag optimization
    const renderFunction = () => {
      this.performDetailedSequenceRender(chromosome, fullSequence, viewStart, viewEnd);
    };

    // If not throttled, render immediately; otherwise queue for later
    if (!this.throttledRender(renderFunction)) {
      console.log('🔧 [SequenceUtils] Sequence render throttled during drag');
    }
  }

  /**
   * Perform the actual detailed sequence render
   */
  performDetailedSequenceRender(chromosome, fullSequence, viewStart, viewEnd) {
    if (typeof fullSequence !== 'string') {
      const resolved = chromosome && this.genomeBrowser?.currentSequence?.[chromosome];
      if (typeof resolved !== 'string') return;
      fullSequence = resolved;
    }
    if (!Number.isFinite(viewStart) || !Number.isFinite(viewEnd)) {
      const range = this.getSequenceViewRange(chromosome) || {};
      if (!Number.isFinite(viewStart)) viewStart = Number.isFinite(range.start) ? range.start : 0;
      if (!Number.isFinite(viewEnd)) viewEnd = Number.isFinite(range.end) ? range.end : fullSequence.length;
    }

    // Start performance monitoring
    this.performanceStats.lastRenderStart = performance.now();
    this.performanceStats.cacheHits = 0;
    this.performanceStats.cacheMisses = 0;

    const container = document.getElementById('sequenceContent');
    this.hideRestrictionCleavagePreview();
    const previousLayout = this.sequenceLayout;
    let navigation;
    if (
      previousLayout?.sequenceView.parentElement === container &&
      previousLayout.chromosome === chromosome &&
      previousLayout.fullSequence === fullSequence &&
      previousLayout.viewStart === viewStart &&
      previousLayout.viewEnd === viewEnd
    ) {
      navigation = previousLayout.pendingNavigation;
      // A sidebar resize or primer track refresh can rewrap the same region.
      // Keep the visible genomic position when the line offsets change.
      if (!navigation && container.scrollTop > 0) {
        const top = container.scrollTop - this.getSequenceViewContentTop(previousLayout.sequenceView);
        const line = this.findSequenceLineAtOffset(previousLayout.offsets, top);
        navigation = { position: viewStart + line * previousLayout.basesPerLine, mode: 'instant' };
      }
    }

    if (this.sequenceScrollHandler) {
      container.removeEventListener('scroll', this.sequenceScrollHandler);
      this.sequenceScrollHandler = null;
    }
    container.replaceChildren();
    container.className = 'sequence-content';
    container.scrollTop = 0;

    const subsequence = this.getViewportSequence(fullSequence, viewStart, viewEnd, chromosome);
    const annotations = this.genomeBrowser.currentAnnotations[chromosome] || [];
    const operons = this.genomeBrowser.detectOperons ? this.genomeBrowser.detectOperons(annotations, chromosome) : [];
    this.renderedOperonContexts.set(chromosome, {
      annotations,
      annotationCount: annotations.length,
      operons,
    });

    // Get sequence track settings
    const sequenceSettings = this.getSequenceTrackSettings();
    const primerBindings = sequenceSettings.showPrimers
      ? this.getPrimerBindingFeatures(chromosome, viewStart, viewEnd)
      : [];
    const restrictionScan = this.getViewportRestrictionSites(fullSequence, viewStart, viewEnd, sequenceSettings);
    const restrictionSites = restrictionScan && !restrictionScan.skipped ? restrictionScan.sites : [];

    // Check if we should invalidate cache
    if (this.shouldInvalidateCache(chromosome, viewStart, viewEnd, annotations, sequenceSettings)) {
      this.clearRenderCache();
      console.log('🔧 [SequenceUtils] Cache invalidated due to parameter changes');
    }

    if (restrictionScan?.skipped && restrictionScan.reason === 'window-too-large') {
      const guard = this.createSequenceRestrictionGuardBanner(restrictionScan, fullSequence.length, viewStart, viewEnd);
      if (guard) container.appendChild(guard);
    }

    const sequenceView = document.createElement('div');
    sequenceView.className = 'detailed-sequence-view';
    const coordinateChars = Math.min(fullSequence.length, viewEnd).toLocaleString().length;
    // A 10 px Courier New digit occupies 6 px. Share the width across marker and base rows.
    sequenceView.style.setProperty('--sequence-coordinate-width', `${coordinateChars * 6}px`);
    sequenceView.classList.toggle(
      'has-reverse-phosphate',
      primerBindings.some(
        primer => primer.fivePrimePhosphate === true && (primer.strand === '-' || primer.strand === -1)
      )
    );
    container.appendChild(sequenceView);
    this.bindSequenceRestrictionInteractions(sequenceView, fullSequence);

    const renderContext = this.createRenderContext(chromosome);
    const layout = this.measureSequenceLayout(sequenceView, chromosome, viewStart, sequenceSettings, renderContext);
    const { charWidth, basesPerLine } = layout;
    sequenceView.style.setProperty('--sequence-wrap-inset', `${layout.wrapInset}px`);
    const totalLines = Math.ceil(subsequence.length / basesPerLine);
    const featureLookup = this.buildFeatureLookup(annotations, viewStart, viewEnd, chromosome);
    const lineFeatureIndex = this.buildLineFeatureIndex(
      annotations,
      viewStart,
      viewStart + subsequence.length,
      basesPerLine,
      chromosome,
      sequenceSettings,
      primerBindings,
      charWidth,
      restrictionSites
    );
    const offsets = this.getSequenceLineOffsets(lineFeatureIndex, layout);
    sequenceView.dataset.basesPerLine = String(basesPerLine);
    this.sequenceLayout = {
      container,
      sequenceView,
      chromosome,
      fullSequence,
      viewStart,
      viewEnd,
      basesPerLine,
      offsets,
      primerBindings,
    };

    const renderLine = lineIndex => {
      const offset = lineIndex * basesPerLine;
      return this.renderSequenceLine(
        subsequence.slice(offset, offset + basesPerLine),
        viewStart + offset,
        chromosome,
        annotations,
        operons,
        charWidth,
        sequenceSettings,
        featureLookup,
        lineFeatureIndex[lineIndex],
        renderContext
      );
    };

    const enableVirtualScrolling = totalLines > 50;
    if (enableVirtualScrolling) {
      this.renderVirtualizedSequence(offsets, renderLine);
    } else {
      this.renderSequenceLinesBatch(sequenceView, totalLines, renderLine);
    }
    if (navigation) this.scrollToPosition(navigation.position, navigation.mode);

    this.attachSequenceClickHandlers(container);
    if (this.getCursorPosition() >= 0) this.renderCursor();

    // Update render parameters
    this.updateLastRenderParams(chromosome, viewStart, viewEnd, annotations, sequenceSettings);

    // Log performance stats
    this.performanceStats.renderTime = performance.now() - this.performanceStats.lastRenderStart;
    console.log('🔧 [SequenceUtils] Render completed:', {
      renderTime: this.performanceStats.renderTime.toFixed(2) + 'ms',
      cacheHits: this.performanceStats.cacheHits,
      cacheMisses: this.performanceStats.cacheMisses,
      totalLines: totalLines,
      virtualScrolling: enableVirtualScrolling,
    });
  }

  /**
   * Build optimized feature lookup table
   */
  buildFeatureLookup(annotations, viewStart, viewEnd, chromosome = null) {
    const lookupKey = [
      viewStart,
      viewEnd,
      chromosome || '',
      this.isCircularModeEnabled() ? 'circular' : 'linear',
      this.getSequenceLength(chromosome),
      this.getAnnotationHash(annotations),
    ].join(':');

    if (this.featureCache.has(lookupKey)) {
      this.performanceStats.cacheHits++;
      return this.featureCache.get(lookupKey);
    }

    this.performanceStats.cacheMisses++;

    const lookup = new Map();
    const lookupPriorities = new Map();
    const typeOrder = {
      CDS: 1,
      cds: 1,
      protein_coding: 1,
      mRNA: 2,
      tRNA: 2,
      rRNA: 2,
      promoter: 3,
      terminator: 3,
      regulatory: 3,
      gene: 4,
    };
    const relevantAnnotations = annotations.filter(f => this.shouldShowAnnotationType(f));

    relevantAnnotations.forEach(annotation => {
      const priority = typeOrder[annotation.type] || 5;
      const segments = this.getAnnotationDisplaySegments(annotation, viewStart, viewEnd, chromosome);

      segments.forEach(segment => {
        const segmentStart = Math.max(viewStart, segment.start - 1);
        const segmentEnd = Math.min(viewEnd, segment.end);
        if (segmentEnd <= segmentStart) return;

        for (let displayPos = segmentStart; displayPos < segmentEnd; displayPos++) {
          const lookupKeyForPos = displayPos + 1;
          const existingPriority = lookupPriorities.get(lookupKeyForPos);
          if (existingPriority == null || priority < existingPriority) {
            lookup.set(lookupKeyForPos, segment);
            lookupPriorities.set(lookupKeyForPos, priority);
          }
        }
      });
    });

    this.featureCache.set(lookupKey, lookup);
    return lookup;
  }

  createRenderContext(chromosome = null) {
    const sequenceLength = this.getSequenceLength(chromosome);
    return {
      chromosome,
      sequenceLength,
      circularMode: this.isCircularModeEnabled() && sequenceLength > 0,
    };
  }

  displayToSourcePositionFast(displayPosition, context) {
    if (!context?.circularMode) return displayPosition;
    return ((displayPosition % context.sequenceLength) + context.sequenceLength) % context.sequenceLength;
  }

  getViewportRestrictionSites(fullSequence, viewStart, viewEnd, sequenceSettings = {}) {
    if (!sequenceSettings.showRestrictionSites || !fullSequence) return null;
    const Overlay =
      (typeof window !== 'undefined' && window.GeneRestrictionOverlay) ||
      (typeof require === 'function' ? require('./tracks/GeneRestrictionOverlay') : null);
    const engine =
      Overlay?.getEngine?.() ||
      (typeof window !== 'undefined' && window.PlasmidMapEngine) ||
      (typeof require === 'function' ? require('./PlasmidMapEngine') : null);
    if (!engine?.findLinearRestrictionSitesInWindow) return null;
    const db = Overlay?.getEnzymeDb?.() || null;
    const preset = sequenceSettings.restrictionEnzymeSet || 'unique-six-plus';
    const customEnzymes = Array.isArray(sequenceSettings.restrictionCustomEnzymes)
      ? sequenceSettings.restrictionCustomEnzymes
      : [];
    return engine.findLinearRestrictionSitesInWindow(fullSequence, viewStart, viewEnd, {
      enzymeDb: db,
      preset,
      maxWindowBp: Number(sequenceSettings.restrictionMaxWindowBp ?? 50000),
      maxSites: Number(sequenceSettings.restrictionMaxSites ?? 120),
      minRecognitionLength: Number(sequenceSettings.restrictionMinLength ?? 6),
      hideDegenerate: Boolean(sequenceSettings.restrictionHideDegenerate),
      specificEnzymes: preset === 'custom' && customEnzymes.length > 0 ? customEnzymes : null,
    });
  }

  createSequenceRestrictionGuardBanner(scan, seqLen, viewStart, viewEnd) {
    const Overlay =
      (typeof window !== 'undefined' && window.GeneRestrictionOverlay) ||
      (typeof require === 'function' ? require('./tracks/GeneRestrictionOverlay') : null);
    const formatBp = bp => (Overlay?.formatBp ? Overlay.formatBp(bp) : `${bp} bp`);
    const t = (text, vals) => (Overlay?.t ? Overlay.t(text, vals) : text);

    const banner = document.createElement('div');
    banner.className = 'sequence-restriction-guard';
    const text = document.createElement('span');
    text.className = 'genes-restriction-guard-text';
    text.innerHTML = `<i class="fas fa-cut" aria-hidden="true"></i> ${t(
      'Zoom in to ≤ {{max}} to view restriction sites (currently {{current}})',
      { max: formatBp(scan.maxWindowBp), current: formatBp(scan.windowLength) }
    )}`;

    const actions = document.createElement('span');
    actions.className = 'genes-restriction-guard-actions';

    const zoomBtn = document.createElement('button');
    zoomBtn.type = 'button';
    zoomBtn.className = 'genes-restriction-inline-btn';
    zoomBtn.textContent = t('Zoom to {{max}}', { max: formatBp(scan.maxWindowBp) });
    zoomBtn.addEventListener('click', () => {
      const center = Math.floor((viewStart + viewEnd) / 2);
      const half = Math.floor(scan.maxWindowBp / 2);
      const nextStart = Math.max(0, center - half);
      const nextEnd = Math.min(seqLen || viewEnd, nextStart + scan.maxWindowBp);
      if (this.genomeBrowser?.navigationManager?.navigateToRegion) {
        this.genomeBrowser.navigationManager.navigateToRegion(nextStart, nextEnd);
      } else if (this.genomeBrowser) {
        this.genomeBrowser.currentPosition = { start: nextStart, end: nextEnd };
        this.genomeBrowser.refreshCurrentView?.();
      }
    });

    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'genes-restriction-inline-btn';
    settingsBtn.textContent = t('Settings');
    settingsBtn.addEventListener('click', () => {
      this.genomeBrowser?.trackRenderer?.openTrackSettings?.('sequence');
    });

    actions.append(zoomBtn, settingsBtn);
    banner.append(text, actions);
    return banner;
  }

  createSequenceRestrictionRow(sites, lineStartPos, charWidth) {
    const Overlay =
      (typeof window !== 'undefined' && window.GeneRestrictionOverlay) ||
      (typeof require === 'function' ? require('./tracks/GeneRestrictionOverlay') : null);
    const t = (text, vals) => (Overlay?.t ? Overlay.t(text, vals) : text);

    const row = document.createElement('div');
    row.className = 'strand-row restriction-site-row';

    const posSpacer = document.createElement('span');
    posSpacer.className = 'sequence-position sequence-restriction-pos-spacer';
    posSpacer.setAttribute('aria-hidden', 'true');

    const strandSpacer = document.createElement('span');
    strandSpacer.style.cssText = `width: ${this.strandLabelWidth}px; flex-shrink: 0;`;
    strandSpacer.setAttribute('aria-hidden', 'true');

    const track = document.createElement('div');
    track.className = 'sequence-restriction-lane';

    const safeCharWidth = Number(charWidth) > 0 ? Number(charWidth) : 9.4;
    let lastLabelRightPx = -Infinity;

    for (const site of sites) {
      const leftPx = Math.max(0, (site.cutPos0 - lineStartPos) * safeCharWidth);
      const marker = document.createElement('button');
      marker.type = 'button';
      marker.className = `sequence-restriction-site${site.isUniqueInView ? ' is-unique' : ''}${site.nicking ? ' is-nick' : ''}`;
      marker.style.left = `${leftPx.toFixed(1)}px`;
      marker.dataset.enzyme = site.enzyme;
      marker.dataset.start = String(site.start);
      marker.dataset.end = String(site.end);
      marker.dataset.cutPos = String(site.cutPos);
      marker.dataset.topCut0 = site.topCut0 === null || site.topCut0 === undefined ? '' : String(site.topCut0);
      marker.dataset.bottomCut0 =
        site.bottomCut0 === null || site.bottomCut0 === undefined ? '' : String(site.bottomCut0);
      marker.dataset.strand = site.strand || '+';
      marker.dataset.overhangType = site.overhangType || '';
      marker.dataset.overhangLength =
        site.overhangLength === null || site.overhangLength === undefined ? '' : String(site.overhangLength);
      marker.dataset.nicking = site.nicking ? '1' : '0';
      marker.dataset.pattern = site.pattern || '';
      marker.dataset.cutsInView = String(site.cutsInView || 1);
      marker.dataset.isUnique = site.isUniqueInView ? '1' : '0';
      marker.dataset.lineStart = String(lineStartPos);
      marker.dataset.charWidth = String(safeCharWidth);

      const overhangLabel = site.nicking
        ? t('Nick')
        : site.overhangType === 'blunt'
          ? t('Blunt')
          : site.overhangType === "5'_overhang"
            ? '5′ overhang'
            : '3′ overhang';
      const cutCountLabel =
        site.cutsInView === 1 ? t('1 cut in view') : t('{{count}} cuts in view', { count: site.cutsInView });
      const description = `${site.enzyme} · ${site.pattern} · ${site.cutPos.toLocaleString()} bp (${site.strand}) · ${overhangLabel} · ${cutCountLabel}`;
      marker.setAttribute('aria-label', description);

      const estWidthPx = site.enzyme.length * 6.5 + 8;
      if (leftPx >= lastLabelRightPx) {
        const label = document.createElement('span');
        label.className = 'sequence-restriction-label';
        label.textContent = site.enzyme;
        marker.append(label);
        lastLabelRightPx = leftPx + estWidthPx;
      }

      const tick = document.createElement('span');
      tick.className = 'sequence-restriction-tick';
      marker.append(tick);

      track.append(marker);
    }

    row.append(posSpacer, strandSpacer, track);
    return row;
  }

  bindSequenceRestrictionInteractions(sequenceView, fullSequence) {
    if (!sequenceView) return;
    sequenceView.addEventListener('mouseover', event => {
      const marker = event.target?.closest?.('.sequence-restriction-site');
      if (!marker || marker === this._activeCleavageMarker) return;
      this.showRestrictionCleavagePreview(marker, fullSequence);
    });
    sequenceView.addEventListener('mouseout', event => {
      const marker = event.target?.closest?.('.sequence-restriction-site');
      if (!marker) return;
      const related = event.relatedTarget;
      if (related && marker.contains(related)) return;
      this.hideRestrictionCleavagePreview();
    });
    sequenceView.addEventListener('focusin', event => {
      const marker = event.target?.closest?.('.sequence-restriction-site');
      if (!marker) return;
      this.showRestrictionCleavagePreview(marker, fullSequence);
    });
    sequenceView.addEventListener('focusout', event => {
      const marker = event.target?.closest?.('.sequence-restriction-site');
      if (!marker) return;
      this.hideRestrictionCleavagePreview();
    });
    sequenceView.addEventListener('click', event => {
      const marker = event.target?.closest?.('.sequence-restriction-site');
      if (!marker) return;
      event.stopPropagation();
      const start = Number(marker.dataset.start);
      const end = Number(marker.dataset.end);
      if (
        Number.isFinite(start) &&
        Number.isFinite(end) &&
        typeof this.genomeBrowser?.selectSequenceRegion === 'function'
      ) {
        this.genomeBrowser.selectSequenceRegion(start, end, { source: 'sequence-restriction-site' });
      }
    });
  }

  _readRestrictionMarkerData(marker) {
    const ds = marker?.dataset || {};
    const parseNullableNum = val => (val === '' || val === undefined ? null : Number(val));
    return {
      enzyme: ds.enzyme || '',
      start: Number(ds.start) || 1,
      end: Number(ds.end) || 1,
      cutPos: Number(ds.cutPos) || 1,
      topCut0: parseNullableNum(ds.topCut0),
      bottomCut0: parseNullableNum(ds.bottomCut0),
      strand: ds.strand || '+',
      overhangType: ds.overhangType || '',
      overhangLength: parseNullableNum(ds.overhangLength),
      nicking: ds.nicking === '1',
      pattern: ds.pattern || '',
      cutsInView: Number(ds.cutsInView) || 1,
      isUnique: ds.isUnique === '1',
      lineStart: Number(ds.lineStart) || 0,
      charWidth: Number(ds.charWidth) || 9.4,
    };
  }

  hideRestrictionCleavagePreview() {
    if (this._activeCleavageMarker) {
      document.removeEventListener('scroll', this._dismissCleavage, true);
      this._activeCleavageMarker.classList.remove('is-hovered');
      this._activeCleavageMarker = null;
    }
    if (this._activeCleavageOverlay) {
      this._activeCleavageOverlay.remove();
      this._activeCleavageOverlay = null;
    }
    if (this._activeCleavagePopover) {
      this._activeCleavagePopover.remove();
      this._activeCleavagePopover = null;
    }
  }

  showRestrictionCleavagePreview(marker, fullSequence = '') {
    this.hideRestrictionCleavagePreview();
    if (!marker) return;

    const data = this._readRestrictionMarkerData(marker);
    this._activeCleavageMarker = marker;
    marker.classList.add('is-hovered');
    this._dismissCleavage ??= () => this.hideRestrictionCleavagePreview();
    document.addEventListener('scroll', this._dismissCleavage, true);

    this._renderInlineCleavageOverlay(marker, data);
    this._renderFloatingCleavagePopover(marker, data, fullSequence || this.sequenceLayout?.fullSequence || '');
  }

  _renderInlineCleavageOverlay(marker, data) {
    const strandContainer = marker.closest?.('.strand-container');
    const mainRow = strandContainer?.querySelector('.main-strand-row');
    if (!strandContainer || !mainRow) return;

    const compRow = strandContainer.querySelector('.complement-strand-row');
    const basesDiv = mainRow.querySelector('.sequence-bases');
    const basesLeft = basesDiv?.offsetLeft || 0;
    const lineLen = basesDiv?.textContent?.length || this.sequenceLayout?.basesPerLine || 60;
    const cw = data.charWidth;

    // Position labels and baseline alignment can make the row taller than the bases.
    const topY0 = basesDiv?.offsetTop || mainRow.offsetTop || 20;
    const topH = basesDiv?.offsetHeight || mainRow.offsetHeight || 22;
    const topY1 = topY0 + topH;
    const hasComp = Boolean(compRow);
    const compBases = compRow?.querySelector('.sequence-bases');
    const compY0 = hasComp ? compBases?.offsetTop || compRow.offsetTop || topY1 + 8 : topY1;
    const compH = hasComp ? compBases?.offsetHeight || compRow.offsetHeight || 22 : 0;
    const bottomY1 = hasComp ? compY0 + compH : topY1;
    const midY = hasComp ? (topY1 + compY0) / 2 : topY1 - 1;
    const svgHeight = Math.max(bottomY1 + 2, topY1 + 4);
    const svgWidth = Math.max(strandContainer.clientWidth || 0, basesLeft + lineLen * cw + 12);

    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute(
      'class',
      `sequence-cleavage-overlay${data.isUnique ? ' is-unique' : ''}${data.nicking ? ' is-nick' : ''}`
    );
    svg.setAttribute('width', String(svgWidth));
    svg.setAttribute('height', String(svgHeight));
    svg.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
    svg.setAttribute('aria-hidden', 'true');

    // 1. Recognition site highlight box
    const recStartLocal = Math.max(0, data.start - 1 - data.lineStart);
    const recEndLocal = Math.min(lineLen, data.end - data.lineStart);
    if (recEndLocal > recStartLocal) {
      const recRect = document.createElementNS(NS, 'rect');
      recRect.setAttribute('class', 'sequence-cleavage-rec-box');
      recRect.setAttribute('x', (basesLeft + recStartLocal * cw).toFixed(1));
      recRect.setAttribute('y', String(topY0 + 1));
      recRect.setAttribute('width', ((recEndLocal - recStartLocal) * cw).toFixed(1));
      recRect.setAttribute('height', String(Math.max(4, bottomY1 - topY0 - 2)));
      recRect.setAttribute('rx', '3');
      svg.append(recRect);
    }

    const toX = pos0 => basesLeft + (pos0 - data.lineStart) * cw;
    const inLine = pos0 => pos0 !== null && pos0 >= data.lineStart && pos0 <= data.lineStart + lineLen;

    // 2. Overhang tint box (between topCut0 and bottomCut0)
    if (data.topCut0 !== null && data.bottomCut0 !== null && data.topCut0 !== data.bottomCut0) {
      const ovStart = Math.max(data.lineStart, Math.min(data.topCut0, data.bottomCut0));
      const ovEnd = Math.min(data.lineStart + lineLen, Math.max(data.topCut0, data.bottomCut0));
      if (ovEnd > ovStart) {
        const ovRect = document.createElementNS(NS, 'rect');
        ovRect.setAttribute('class', 'sequence-cleavage-overhang-box');
        ovRect.setAttribute('x', toX(ovStart).toFixed(1));
        ovRect.setAttribute('y', String(topY0 + 2));
        ovRect.setAttribute('width', ((ovEnd - ovStart) * cw).toFixed(1));
        ovRect.setAttribute('height', String(Math.max(4, bottomY1 - topY0 - 4)));
        svg.append(ovRect);
      }
    }

    // 3. Actual cleavage path (staircase / blunt / nick)
    const addArrow = (x, y, dir) => {
      const tri = document.createElementNS(NS, 'polygon');
      tri.setAttribute('class', 'sequence-cleavage-arrow');
      const pts =
        dir === 'down'
          ? `${x - 3.5},${y} ${x + 3.5},${y} ${x},${y + 4.5}`
          : `${x - 3.5},${y} ${x + 3.5},${y} ${x},${y - 4.5}`;
      tri.setAttribute('points', pts);
      svg.append(tri);
    };

    const path = document.createElementNS(NS, 'path');
    path.setAttribute('class', 'sequence-cleavage-path');

    if (data.nicking) {
      if (inLine(data.topCut0)) {
        const x = toX(data.topCut0);
        path.setAttribute('d', `M ${x.toFixed(1)} ${topY0 + 1} L ${x.toFixed(1)} ${topY1 - 1}`);
        addArrow(x, topY0, 'down');
      } else if (inLine(data.bottomCut0)) {
        const x = toX(data.bottomCut0);
        const y0 = hasComp ? compY0 + 1 : topY1 - 6;
        const y1 = hasComp ? bottomY1 - 1 : topY1;
        path.setAttribute('d', `M ${x.toFixed(1)} ${y0} L ${x.toFixed(1)} ${y1}`);
        addArrow(x, y1, 'up');
      }
    } else if (inLine(data.topCut0) && inLine(data.bottomCut0)) {
      const xTop = toX(data.topCut0);
      const xBot = toX(data.bottomCut0);
      if (hasComp) {
        path.setAttribute(
          'd',
          `M ${xTop.toFixed(1)} ${topY0 + 1} L ${xTop.toFixed(1)} ${midY.toFixed(1)} L ${xBot.toFixed(1)} ${midY.toFixed(1)} L ${xBot.toFixed(1)} ${bottomY1 - 1}`
        );
        addArrow(xTop, topY0, 'down');
        addArrow(xBot, bottomY1, 'up');
      } else {
        path.setAttribute(
          'd',
          xTop === xBot
            ? `M ${xTop.toFixed(1)} ${topY0 + 1} L ${xTop.toFixed(1)} ${topY1}`
            : `M ${xTop.toFixed(1)} ${topY0 + 1} L ${xTop.toFixed(1)} ${topY1 - 1} L ${xBot.toFixed(1)} ${topY1 - 1}`
        );
        addArrow(xTop, topY0, 'down');
        if (xTop !== xBot) addArrow(xBot, topY1, 'up');
      }
    } else if (inLine(data.topCut0)) {
      const xTop = toX(data.topCut0);
      path.setAttribute('d', `M ${xTop.toFixed(1)} ${topY0 + 1} L ${xTop.toFixed(1)} ${topY1 - 1}`);
      addArrow(xTop, topY0, 'down');
    } else if (inLine(data.bottomCut0)) {
      const xBot = toX(data.bottomCut0);
      const y0 = hasComp ? compY0 + 1 : topY1 - 6;
      path.setAttribute('d', `M ${xBot.toFixed(1)} ${y0} L ${xBot.toFixed(1)} ${bottomY1 - 1}`);
      addArrow(xBot, bottomY1, 'up');
    }

    if (path.getAttribute('d')) {
      svg.append(path);
    }

    strandContainer.appendChild(svg);
    this._activeCleavageOverlay = svg;
  }

  _renderFloatingCleavagePopover(marker, data, fullSequence) {
    if (!fullSequence || typeof document === 'undefined' || !document.body) return;

    const Overlay =
      (typeof window !== 'undefined' && window.GeneRestrictionOverlay) ||
      (typeof require === 'function' ? require('./tracks/GeneRestrictionOverlay') : null);
    const t = (text, vals) => (Overlay?.t ? Overlay.t(text, vals) : text);

    const recStart0 = data.start - 1;
    const recEnd0 = data.end;
    const points = [recStart0, recEnd0];
    if (data.topCut0 !== null) points.push(data.topCut0);
    if (data.bottomCut0 !== null) points.push(data.bottomCut0);
    const minPos0 = Math.min(...points);
    const maxPos0 = Math.max(...points);

    const flank = 2;
    const winStart0 = Math.max(0, minPos0 - flank);
    const winEnd0 = Math.min(fullSequence.length, maxPos0 + flank);
    const topSeq = fullSequence.slice(winStart0, winEnd0).toUpperCase();
    if (!topSeq) return;
    const botSeq = this.getComplement(topSeq);

    const topCutLocal = data.topCut0 === null ? null : data.topCut0 - winStart0;
    const botCutLocal = data.bottomCut0 === null ? null : data.bottomCut0 - winStart0;
    const recLocalStart = recStart0 - winStart0;
    const recLocalEnd = recEnd0 - winStart0;
    const hasOverhang = data.topCut0 !== null && data.bottomCut0 !== null && data.topCut0 !== data.bottomCut0;
    const ovLocalStart = hasOverhang ? Math.min(topCutLocal, botCutLocal) : -1;
    const ovLocalEnd = hasOverhang ? Math.max(topCutLocal, botCutLocal) : -1;
    const overhangSeq = hasOverhang ? topSeq.slice(Math.max(0, ovLocalStart), Math.min(topSeq.length, ovLocalEnd)) : '';

    const popover = document.createElement('div');
    popover.className = `sequence-cleavage-popover${data.isUnique ? ' is-unique' : ''}${data.nicking ? ' is-nick' : ''}`;
    popover.setAttribute('role', 'tooltip');
    popover.dataset.enzyme = data.enzyme;

    // Header
    const header = document.createElement('div');
    header.className = 'sequence-cleavage-popover-header';
    const title = document.createElement('strong');
    title.textContent = data.enzyme;
    const badge = document.createElement('span');
    badge.className = 'sequence-cleavage-popover-badge';
    if (data.nicking) {
      badge.textContent = data.topCut0 !== null ? t('Top-strand nick') : t('Bottom-strand nick');
    } else if (data.overhangType === 'blunt') {
      badge.textContent = t('Blunt');
    } else {
      const dir = data.overhangType === "5'_overhang" ? '5′' : '3′';
      badge.textContent = `${dir} ${t('overhang')} (${data.overhangLength || overhangSeq.length} nt)`;
    }
    header.append(title, badge);
    popover.append(header);

    // Double-stranded cleavage diagram
    const diagram = document.createElement('div');
    diagram.className = 'sequence-cleavage-diagram';
    const cellW = 11;

    const buildStrandRow = (strandSeq, cutLocal, prefixLabel, suffixLabel, isTop) => {
      const row = document.createElement('div');
      row.className = `sequence-cleavage-strand ${isTop ? 'is-top' : 'is-bottom'}`;
      const pre = document.createElement('span');
      pre.className = 'sequence-cleavage-end';
      pre.textContent = prefixLabel;
      const bases = document.createElement('span');
      bases.className = 'sequence-cleavage-bases';
      for (let i = 0; i < strandSeq.length; i++) {
        const ch = document.createElement('span');
        ch.className = 'sequence-cleavage-base';
        if (i >= recLocalStart && i < recLocalEnd) ch.classList.add('is-rec');
        if (hasOverhang && i >= ovLocalStart && i < ovLocalEnd) ch.classList.add('is-overhang');
        ch.textContent = strandSeq[i];
        bases.append(ch);
      }
      if (cutLocal !== null && cutLocal >= 0 && cutLocal <= strandSeq.length) {
        const cutBar = document.createElement('span');
        cutBar.className = `sequence-cleavage-cut-bar ${isTop ? 'is-top' : 'is-bottom'}`;
        cutBar.style.left = `${cutLocal * cellW}px`;
        bases.append(cutBar);
      }
      const suf = document.createElement('span');
      suf.className = 'sequence-cleavage-end';
      suf.textContent = suffixLabel;
      row.append(pre, bases, suf);
      return row;
    };

    const topRowEl = buildStrandRow(topSeq, topCutLocal, "5'", "3'", true);
    const botRowEl = buildStrandRow(botSeq, botCutLocal, "3'", "5'", false);

    // Connector SVG between top and bottom strand showing exact staircase cut
    const NS = 'http://www.w3.org/2000/svg';
    const connWrap = document.createElement('div');
    connWrap.className = 'sequence-cleavage-connector';
    const connSvg = document.createElementNS(NS, 'svg');
    const svgW = Math.max(topSeq.length * cellW, 20);
    connSvg.setAttribute('width', String(svgW));
    connSvg.setAttribute('height', '12');
    connSvg.setAttribute('viewBox', `0 0 ${svgW} 12`);
    const connPath = document.createElementNS(NS, 'path');
    connPath.setAttribute('class', 'sequence-cleavage-connector-path');
    if (!data.nicking && topCutLocal !== null && botCutLocal !== null) {
      const x1 = topCutLocal * cellW;
      const x2 = botCutLocal * cellW;
      connPath.setAttribute('d', `M ${x1} 0 L ${x1} 6 L ${x2} 6 L ${x2} 12`);
      connSvg.append(connPath);
    } else if (data.nicking && topCutLocal !== null) {
      const x1 = topCutLocal * cellW;
      connPath.setAttribute('d', `M ${x1} 0 L ${x1} 5`);
      connSvg.append(connPath);
    } else if (data.nicking && botCutLocal !== null) {
      const x2 = botCutLocal * cellW;
      connPath.setAttribute('d', `M ${x2} 7 L ${x2} 12`);
      connSvg.append(connPath);
    }
    connWrap.append(connSvg);

    diagram.append(topRowEl, connWrap, botRowEl);
    popover.append(diagram);

    // Metadata footer
    const meta = document.createElement('div');
    meta.className = 'sequence-cleavage-popover-meta';
    const parts = [];
    if (data.pattern) parts.push(data.pattern);
    if (overhangSeq) {
      const dir = data.overhangType === "5'_overhang" ? '5′' : '3′';
      parts.push(`${dir}: ${overhangSeq}`);
    }
    if (data.nicking) {
      parts.push(`${t('Cut')}: ${data.cutPos.toLocaleString()} bp`);
    } else if (data.topCut0 !== null && data.bottomCut0 !== null) {
      parts.push(`${(data.topCut0 + 1).toLocaleString()} / ${(data.bottomCut0 + 1).toLocaleString()} bp`);
    }
    parts.push(data.cutsInView === 1 ? t('1 cut in view') : t('{{count}} cuts in view', { count: data.cutsInView }));
    meta.textContent = parts.join(' · ');
    popover.append(meta);

    document.body.append(popover);
    const rect = marker.getBoundingClientRect();
    const popW = Math.max(popover.offsetWidth || 0, 220);
    const popH = Math.max(popover.offsetHeight || 0, 96);
    const left = Math.max(8, Math.min(rect.left - 12, window.innerWidth - popW - 8));
    const rowBottom = marker.closest('.strand-container')?.getBoundingClientRect().bottom || rect.bottom;
    const top = rect.top >= popH + 14 ? rect.top - popH - 6 : Math.min(rowBottom + 6, window.innerHeight - popH - 8);
    popover.style.left = `${left}px`;
    popover.style.top = `${Math.max(8, top)}px`;

    this._activeCleavagePopover = popover;
  }

  getRestrictionRenderKey(sites) {
    return sites
      .map(site =>
        [site.enzyme, site.start, site.end, site.topCut0, site.bottomCut0, site.strand, site.cutsInView].join('/')
      )
      .join(';');
  }

  buildLineFeatureIndex(
    annotations,
    viewStart,
    viewEnd,
    optimalLineLength,
    chromosome = null,
    settings = {},
    primerBindings = [],
    charWidth = 1,
    restrictionSites = []
  ) {
    const cacheKey = [
      'line-index',
      viewStart,
      viewEnd,
      optimalLineLength,
      chromosome || '',
      this.isCircularModeEnabled() ? 'circular' : 'linear',
      this.getSequenceLength(chromosome),
      this.getAnnotationHash(annotations),
      charWidth,
      this.getPrimerRenderKey(primerBindings),
      this.getRestrictionRenderKey(restrictionSites),
      this.getSettingsHash(settings),
    ].join(':');

    if (this.lineFeatureCache.has(cacheKey)) {
      this.performanceStats.cacheHits++;
      return this.lineFeatureCache.get(cacheKey);
    }

    this.performanceStats.cacheMisses++;

    const totalLines = Math.ceil((viewEnd - viewStart) / optimalLineLength);
    const index = Array.from({ length: totalLines }, () => ({
      indicators: [],
      cds: [],
      primers: [],
      restrictionSites: [],
    }));

    annotations.forEach(annotation => {
      if (!this.shouldRenderAnnotationInSequence(annotation, settings)) return;

      const segments = this.getAnnotationDisplaySegments(annotation, viewStart, viewEnd, chromosome);
      segments.forEach(segment => {
        const segmentStart = Math.max(viewStart, segment.start - 1);
        const segmentEnd = Math.min(viewEnd, segment.end);
        if (segmentEnd <= segmentStart) return;

        const firstLine = Math.max(0, Math.floor((segmentStart - viewStart) / optimalLineLength));
        const lastLine = Math.min(
          totalLines - 1,
          Math.floor((Math.max(segmentStart, segmentEnd - 1) - viewStart) / optimalLineLength)
        );

        for (let lineIndex = firstLine; lineIndex <= lastLine; lineIndex++) {
          const lineFeatures = index[lineIndex];
          lineFeatures.indicators.push(segment);

          if (this.isProteinCodingFeature(annotation) && settings.showProteinSequence) {
            if (!lineFeatures.cds.includes(annotation)) {
              lineFeatures.cds.push(annotation);
            }
          }
        }
      });
    });

    if (settings.showPrimers) {
      primerBindings.forEach(primer => {
        const segmentStart = Math.max(viewStart, primer.start - 1);
        const segmentEnd = Math.min(viewEnd, primer.end);
        if (segmentEnd <= segmentStart) return;

        const firstLine = Math.max(0, Math.floor((segmentStart - viewStart) / optimalLineLength));
        const lastLine = Math.min(
          totalLines - 1,
          Math.floor((Math.max(segmentStart, segmentEnd - 1) - viewStart) / optimalLineLength)
        );

        for (let lineIndex = firstLine; lineIndex <= lastLine; lineIndex++) {
          const lineFeatures = index[lineIndex];
          if (!lineFeatures.primers.includes(primer)) {
            lineFeatures.primers.push(primer);
          }
        }
      });
    }

    index.forEach((features, i) => {
      if (!features.primers.length) return;
      const start = viewStart + i * optimalLineLength;
      features.primerLanes = this.layoutPrimerLanes(
        features.primers,
        start,
        Math.min(optimalLineLength, viewEnd - start),
        charWidth,
        optimalLineLength
      );
    });

    if (settings.showRestrictionSites && restrictionSites.length) {
      for (const site of restrictionSites) {
        const lineIndex = Math.floor((site.cutPos0 - viewStart) / optimalLineLength);
        if (lineIndex >= 0 && lineIndex < totalLines) {
          index[lineIndex].restrictionSites.push(site);
        }
      }
    }

    this.lineFeatureCache.set(cacheKey, index);
    return index;
  }

  shouldRenderAnnotationInSequence(annotation, settings = {}) {
    if (!annotation || !this.shouldShowAnnotationType(annotation)) return false;

    const geneType = (annotation.type || '').toLowerCase();
    if (geneType === 'primer' || geneType === 'primer_bind' || geneType === 'primer_binding') return false;
    if (this.isProteinCodingFeature(annotation) && settings.showCDS === false) return false;
    if (['trna', 'rrna', 'mrna'].includes(geneType) && settings.showRNA === false) return false;
    if (geneType === 'promoter' && settings.showPromoter === false) return false;
    if (geneType === 'terminator' && settings.showTerminator === false) return false;
    if (geneType === 'regulatory' && settings.showRegulatory === false) return false;
    if (geneType === 'source' && settings.showSource === false) return false;

    return true;
  }

  shouldShowAnnotationType(annotation) {
    if (!annotation) return false;
    if (this.genomeBrowser.shouldShowGeneType?.(annotation.type)) return true;
    return this.isProteinCodingFeature(annotation) && this.genomeBrowser.shouldShowGeneType?.('CDS') !== false;
  }

  isProteinCodingFeature(feature) {
    const type = String(feature?.type || '').toLowerCase();
    if (type === 'cds' || type === 'protein_coding' || type === 'coding_sequence') return true;
    return Boolean(this.genomeBrowser.getQualifierValue?.(feature?.qualifiers, 'translation'));
  }

  getSequenceLineOffsets(
    lineFeatures,
    { baseHeight, proteinHeight, primerHeight, restrictionHeight = 20, indicatorHeight = 0 }
  ) {
    const offsets = new Float64Array(lineFeatures.length + 1);
    lineFeatures.forEach(({ cds, primerLanes, restrictionSites, indicators = [] }, index) => {
      // The measured base row already includes one indicator strip.
      const strips = indicatorHeight ? SequenceUtils.geneShapes.splitPromoters(indicators) : {};
      const extraStrips = Math.max(0, Object.values(strips).filter(row => row.length).length - 1);
      // A CDS that only touches the edge may have no residue on this line.
      // Reserving one slot per overlapping CDS keeps the other rows clear.
      const primerRows = primerLanes ? primerLanes.forward.length + primerLanes.reverse.length : 0;
      const restrictionRows = restrictionSites?.length ? 1 : 0;
      offsets[index + 1] =
        offsets[index] +
        baseHeight +
        extraStrips * indicatorHeight +
        cds.length * proteinHeight +
        primerRows * primerHeight +
        restrictionRows * restrictionHeight;
    });
    return offsets;
  }

  renderSequenceLinesBatch(view, totalLines, renderLine, batchStart = 0) {
    if (this.dragOptimization.isDragging || !view.isConnected) return;

    const batchEnd = Math.min(batchStart + 10, totalLines);
    for (let lineIndex = batchStart; lineIndex < batchEnd; lineIndex++) {
      view.appendChild(renderLine(lineIndex));
    }

    if (batchEnd < totalLines) {
      requestAnimationFrame(() => this.renderSequenceLinesBatch(view, totalLines, renderLine, batchEnd));
    } else {
      this.restoreSequenceHighlight(view);
      if (this.sequenceLayout?.sequenceView === view && this.sequenceLayout.pendingNavigation) {
        const { position, mode } = this.sequenceLayout.pendingNavigation;
        this.scrollToPosition(position, mode);
      }
    }
  }

  /**
   * Render individual sequence line with caching
   */
  renderSequenceLine(
    lineSubsequence,
    lineStartPos,
    chromosome,
    annotations,
    operons,
    charWidth,
    sequenceSettings,
    featureLookup,
    lineFeatureSet = null,
    renderContext = null
  ) {
    const primers = sequenceSettings.showPrimers
      ? lineFeatureSet?.primers ||
        annotations.filter(feature => ['primer', 'primer_bind'].includes((feature.type || '').toLowerCase()))
      : [];
    const lineRestrictionSites = sequenceSettings.showRestrictionSites ? lineFeatureSet?.restrictionSites || [] : [];
    const cacheKey = [
      this.getSequenceLineCacheKey(lineSubsequence, lineStartPos, chromosome),
      charWidth,
      this.getAnnotationHash(lineFeatureSet?.indicators || annotations),
      this.getAnnotationHash(lineFeatureSet?.cds || []),
      this.getPrimerRenderKey(primers),
      lineFeatureSet?.primerLanes?.width,
      this.getRestrictionRenderKey(lineRestrictionSites),
      this.getSettingsHash(sequenceSettings),
      this.genomeBrowser.directEditSession?.getDiffRenderKey?.(chromosome) || '',
    ].join(':');

    if (this.renderCache.has(cacheKey)) {
      this.performanceStats.cacheHits++;
      return this.renderCache.get(cacheKey).cloneNode(true);
    }

    this.performanceStats.cacheMisses++;

    // Apply position and size corrections from settings
    const horizontalOffset = sequenceSettings.horizontalOffset || 0;
    const verticalOffset = sequenceSettings.verticalOffset || 0;
    // Position indicator directly below the sequence text with minimal gap
    const indicatorMarginBottom = 4; // Small gap before next sequence line
    const correctedMarginBottom = indicatorMarginBottom - verticalOffset;

    const lineGroup = document.createElement('div');
    lineGroup.className = 'sequence-line-group';
    lineGroup.dataset.displayStart = String(lineStartPos);
    const context = renderContext || this.createRenderContext(chromosome);
    lineGroup.dataset.sourceStart = String(this.displayToSourcePositionFast(lineStartPos, context));
    const sequenceLine = document.createElement('div');
    sequenceLine.className = 'sequence-line';

    // Position label
    const positionSpan = document.createElement('span');
    positionSpan.className = 'sequence-position';
    positionSpan.dataset.displayStart = String(lineStartPos);
    positionSpan.dataset.sourceStart = String(this.displayToSourcePositionFast(lineStartPos, context));
    positionSpan.textContent = this.getLineDisplayLabel(lineStartPos, chromosome);

    // Sequence bases
    const basesDiv = document.createElement('div');
    basesDiv.className = 'sequence-bases';
    basesDiv.style.cssText =
      'flex: 1; white-space: nowrap; font-family: "Courier New", monospace; font-size: 14px; line-height: 1.6; letter-spacing: 1px; overflow: hidden;';
    basesDiv.innerHTML = this.colorizeSequenceWithFeaturesOptimized(
      lineSubsequence,
      lineStartPos,
      featureLookup,
      operons,
      chromosome
    );

    // Apply search highlighting if any highlights overlap with this line
    this.applySearchHighlightToLine(basesDiv, lineStartPos, lineSubsequence.length);
    this.applyUnsavedDiffHighlightToLine(basesDiv, lineStartPos, lineSubsequence.length, chromosome);

    // Create a container for both strands so they stack vertically
    const strandContainer = document.createElement('div');
    strandContainer.className = 'strand-container';
    strandContainer.style.cssText =
      'position: relative; flex: 1; display: flex; flex-direction: column; overflow: hidden;';

    // Restriction enzyme cut-site row above the forward strand
    if (lineRestrictionSites.length > 0) {
      const restrictionRow = this.createSequenceRestrictionRow(lineRestrictionSites, lineStartPos, charWidth);
      strandContainer.appendChild(restrictionRow);
    }

    // Main Row
    const mainRow = document.createElement('div');
    mainRow.className = 'strand-row main-strand-row';
    mainRow.style.cssText = 'display: flex; align-items: baseline; width: 100%;';
    const mainLabel = document.createElement('span');
    mainLabel.textContent = "5'";
    mainLabel.style.cssText = `width: ${this.strandLabelWidth}px; color: var(--text-muted, #888); font-size: 10px; font-weight: 600; flex-shrink: 0; user-select: none; font-family: sans-serif;`;
    mainRow.append(positionSpan, mainLabel, basesDiv);
    strandContainer.appendChild(mainRow);

    if (sequenceSettings.showComplementary) {
      const bondRow = document.createElement('div');
      bondRow.className = 'strand-row base-pair-bond-row';
      bondRow.setAttribute('aria-hidden', 'true');
      const bondSpacer = document.createElement('span');
      bondSpacer.className = 'base-pair-bond-spacer';
      bondSpacer.style.cssText = `width: ${this.strandLabelWidth}px; flex-shrink: 0;`;
      const bondTicks = document.createElement('div');
      bondTicks.className = 'base-pair-bonds';
      bondTicks.textContent = this.buildBasePairBondString(lineSubsequence);
      bondRow.append(bondSpacer, bondTicks);
      strandContainer.appendChild(bondRow);

      const compSequence = this.getComplement(lineSubsequence);
      const compBasesDiv = document.createElement('div');
      compBasesDiv.className = 'sequence-bases complement-bases';
      compBasesDiv.style.cssText =
        'flex: 1; white-space: nowrap; font-family: "Courier New", monospace; font-size: 14px; line-height: 1.6; letter-spacing: 1px; overflow: hidden; opacity: 0.75;';
      compBasesDiv.innerHTML = this.colorizeSequenceWithFeaturesOptimized(
        compSequence,
        lineStartPos,
        featureLookup,
        operons,
        chromosome
      );

      // Apply search highlighting if any highlights overlap with this line
      this.applySearchHighlightToLine(compBasesDiv, lineStartPos, compSequence.length);
      this.applyUnsavedDiffHighlightToLine(compBasesDiv, lineStartPos, compSequence.length, chromosome);

      const compRow = document.createElement('div');
      compRow.className = 'strand-row complement-strand-row';
      compRow.style.cssText = 'display: flex; align-items: baseline; width: 100%; box-sizing: border-box;';
      const compLabel = document.createElement('span');
      compLabel.textContent = "3'";
      compLabel.style.cssText = `width: ${this.strandLabelWidth}px; color: var(--text-muted, #888); font-size: 10px; font-weight: 600; flex-shrink: 0; user-select: none; font-family: sans-serif;`;
      compRow.appendChild(compLabel);
      compRow.appendChild(compBasesDiv);
      strandContainer.appendChild(compRow);
    }

    sequenceLine.appendChild(strandContainer);

    const showIndicators = sequenceSettings.showIndicators !== false;
    const indicators = !showIndicators
      ? []
      : lineFeatureSet?.indicators ||
        annotations
          .filter(gene => this.shouldRenderAnnotationInSequence(gene, sequenceSettings))
          .flatMap(gene =>
            this.getAnnotationDisplaySegments(gene, lineStartPos, lineStartPos + lineSubsequence.length, chromosome)
          )
          .filter(gene => gene.start <= lineStartPos + lineSubsequence.length && gene.end > lineStartPos);
    const { forward, reverse, other } = SequenceUtils.geneShapes.splitPromoters(indicators);
    const appendIndicators = (features, className) => {
      const row = document.createElement('div');
      row.className = 'gene-indicator-line ' + className;
      const baseOffset = this.strandLabelWidth + horizontalOffset;
      const height = this.getGeneIndicatorHitHeight(sequenceSettings.indicatorHeight || 8, sequenceSettings);
      const rowMarginBottom =
        className === 'forward-promoters' ? Math.max(0, 2 - verticalOffset) : correctedMarginBottom;
      const rowMarginTop = className === 'reverse-promoters' ? Math.max(0, verticalOffset) : verticalOffset;
      row.style.cssText = `height: ${height}px; margin-inline-start: calc(var(--sequence-coordinate-width) + var(--sequence-coordinate-gap) + ${baseOffset}px); margin-bottom: ${rowMarginBottom}px; margin-top: ${rowMarginTop}px;`;
      row.innerHTML = this.createGeneIndicatorBarOptimized(
        lineSubsequence,
        lineStartPos,
        features,
        operons,
        charWidth,
        false,
        sequenceSettings,
        chromosome,
        true
      );
      lineGroup.appendChild(row);
    };

    const primerLanes = primers.length
      ? lineFeatureSet?.primerLanes || this.layoutPrimerLanes(primers, lineStartPos, lineSubsequence.length, charWidth)
      : null;
    const primerMismatchStyle = sequenceSettings.primerMismatchStyle === 'offset' ? 'offset' : 'stepped';
    for (const lane of primerLanes?.forward || []) {
      lineGroup.appendChild(
        this.createPrimerLaneRow(lane, chromosome, charWidth, lineSubsequence.length, primerMismatchStyle)
      );
    }
    if (forward.length) appendIndicators(forward, 'forward-promoters');
    lineGroup.appendChild(sequenceLine);
    if (reverse.length) appendIndicators(reverse, 'reverse-promoters');
    for (const lane of primerLanes?.reverse || []) {
      lineGroup.appendChild(
        this.createPrimerLaneRow(lane, chromosome, charWidth, lineSubsequence.length, primerMismatchStyle)
      );
    }

    if (sequenceSettings.showProteinSequence) {
      this.createAlignedProteinRows(
        lineSubsequence.length,
        lineStartPos,
        chromosome,
        annotations,
        charWidth,
        lineFeatureSet?.cds || null,
        context
      ).forEach(row => lineGroup.appendChild(row));
    }

    if (showIndicators && (other.length || !indicators.length)) appendIndicators(other, 'gene-indicators');

    // Cache the rendered line
    this.renderCache.set(cacheKey, lineGroup.cloneNode(true));

    return lineGroup;
  }

  createAlignedProteinRows(
    lineLength,
    lineStartAbs,
    chromosome,
    annotations,
    charWidth,
    indexedCdsFeatures = null,
    renderContext = null
  ) {
    const fullSequence = this.genomeBrowser.currentSequence?.[chromosome];
    if (!fullSequence) return [];

    const lineEndAbs = lineStartAbs + lineLength;
    const cdsFeatures =
      indexedCdsFeatures ||
      annotations.filter(feature => {
        if (!this.isProteinCodingFeature(feature)) return false;
        if (!this.shouldShowAnnotationType(feature)) return false;
        return this.featureOverlapsDisplayRange(feature, lineStartAbs, lineEndAbs, chromosome);
      });
    const context = renderContext || this.createRenderContext(chromosome);

    return cdsFeatures
      .map(cds => {
        const proteinSequence = this.getCachedProteinTranslation(cds, fullSequence, chromosome);
        const marks = [];

        for (let i = 0; i < lineLength; i++) {
          const sourcePos1Based = this.displayToSourcePositionFast(lineStartAbs + i, context) + 1;
          if (!this.positionWithinFeature(sourcePos1Based, cds)) continue;

          const aaIndex =
            cds.strand === -1 || cds.strand === '-'
              ? (cds.end - 1 - sourcePos1Based) / 3
              : (sourcePos1Based - (cds.start + 1)) / 3;

          if (!Number.isInteger(aaIndex) || aaIndex < 0 || aaIndex >= proteinSequence.length) continue;
          // The residue is drawn over the middle base of its codon (true for both
          // strands here), so the codon occupies the three contiguous display
          // positions centered on the marker. Record them for hover association.
          const anchorDisplay = lineStartAbs + i;
          marks.push({
            index: i,
            text: proteinSequence[aaIndex],
            title: this.getFeatureDisplayName(cds),
            codonPositions: [anchorDisplay - 1, anchorDisplay, anchorDisplay + 1],
            aa: proteinSequence[aaIndex],
          });
        }

        if (marks.length === 0) return null;
        return this.createAlignedSequenceRow({
          className: 'sequence-protein-row',
          label: this.truncateLabel(this.getFeatureDisplayName(cds), 12),
          marks,
          charWidth,
          lineLength,
          strandLabelWidth: this.strandLabelWidth,
          markerClass: aa => `aa-cat-${this.getAminoAcidCategory(aa)}`,
        });
      })
      .filter(Boolean);
  }

  getCachedProteinTranslation(cds, fullSequence, chromosome) {
    const startIndex = Math.max(0, cds.start - 1);
    const endIndex = Math.min(fullSequence.length, cds.end);
    const dnaSequence = fullSequence.substring(startIndex, endIndex);
    const cacheKey = [
      chromosome || '',
      cds.start,
      cds.end,
      cds.strand || 1,
      dnaSequence.length,
      dnaSequence.substring(0, 12),
      dnaSequence.substring(Math.max(0, dnaSequence.length - 12)),
    ].join(':');

    if (this.proteinTranslationCache.has(cacheKey)) {
      this.performanceStats.cacheHits++;
      return this.proteinTranslationCache.get(cacheKey);
    }

    this.performanceStats.cacheMisses++;
    const proteinSequence = this.translateDNA(dnaSequence, cds.strand, cds);
    this.proteinTranslationCache.set(cacheKey, proteinSequence);
    return proteinSequence;
  }

  getPrimerBindingFeatures(chromosome, viewStart = null, viewEnd = null) {
    const viewport = Number.isFinite(viewStart) && Number.isFinite(viewEnd) ? { start: viewStart, end: viewEnd } : null;

    if (this.genomeBrowser.primerManager) {
      return this.genomeBrowser.primerManager.getRenderableBindingSites(chromosome, viewport);
    }

    const annotations = this.genomeBrowser.currentAnnotations?.[chromosome] || [];
    return annotations
      .filter(feature => {
        const type = (feature.type || '').toLowerCase();
        if (type !== 'primer' && type !== 'primer_bind') return false;
        if (!viewport) return true;
        return this.featureOverlapsDisplayRange(feature, viewport.start, viewport.end, chromosome);
      })
      .map(feature => ({
        ...feature,
        chromosome: feature.chromosome || chromosome,
        primerSequence: this.getPrimerSequence(feature),
        bindingSequence: this.getPrimerSequence(feature),
      }));
  }

  getPrimerRenderKey(primers) {
    if (!primers.length) return '';
    return JSON.stringify(
      primers.map(primer => [
        primer.id,
        primer.chromosome,
        primer.start,
        primer.end,
        primer.strand,
        this.getFeatureDisplayName(primer),
        primer.primerSequence || this.getPrimerSequence(primer),
        primer.color,
        primer.fivePrimePhosphate,
        primer.mismatches?.map(m => m.primerIndex),
        primer.indelCount || 0,
        primer.cigar || '',
      ])
    );
  }

  layoutPrimerLanes(primers, lineStart, lineLength, charWidth, columns = lineLength) {
    const width = columns * charWidth;
    const lanes = { width, forward: [], reverse: [] };
    const segments = [];
    for (const primer of primers) {
      const start = Math.min(primer.start, primer.end);
      const end = Math.max(primer.start, primer.end);
      const visibleStart = Math.max(start, lineStart + 1);
      const visibleEnd = Math.min(end, lineStart + lineLength);
      if (visibleEnd < visibleStart) continue;

      const isReverse = primer.strand === -1 || primer.strand === '-';
      const is3PrimeEnd = isReverse ? visibleStart === start : visibleEnd === end;
      const is5PrimeEnd = isReverse ? visibleEnd === end : visibleStart === start;
      const startIndex = visibleStart - lineStart - 1;
      const visibleLength = visibleEnd - visibleStart + 1;
      const left = startIndex * charWidth;
      const right = (startIndex + visibleLength) * charWidth;
      const arrow = is3PrimeEnd ? SequenceUtils.primerArrowWidth : 0;
      const phosphate = is5PrimeEnd && primer.fivePrimePhosphate === true ? SequenceUtils.primerPhosphateWidth : 0;
      const name = this.getFeatureDisplayName(primer);
      // Size the caption in the 10px monospace font, allowing for wide characters.
      const labelWidth = Math.min(
        width,
        180,
        4 + Array.from(name).reduce((sum, c) => sum + (c.charCodeAt(0) < 128 ? 6.1 : 10), 0)
      );
      const labelLeft = Math.max(0, Math.min(width - labelWidth, (left + right - labelWidth) / 2));
      segments.push({
        primer,
        name,
        start,
        end,
        visibleStart,
        startIndex,
        visibleLength,
        isReverse,
        is3PrimeEnd,
        is5PrimeEnd,
        bodyLeft: left - (isReverse ? arrow : phosphate),
        bodyRight: right + (isReverse ? phosphate : arrow),
        labelLeft,
        labelWidth,
      });
    }

    // Captions and arrows occupy separate bands. Each must clear its own neighbours.
    segments.sort((a, b) => a.bodyLeft - b.bodyLeft);
    for (const segment of segments) {
      const strand = segment.isReverse ? lanes.reverse : lanes.forward;
      const lane = strand.find(items => {
        const last = items[items.length - 1];
        return last.bodyRight + 2 <= segment.bodyLeft && last.labelLeft + last.labelWidth + 2 <= segment.labelLeft;
      });
      if (lane) lane.push(segment);
      else strand.push([segment]);
    }
    return lanes;
  }

  createPrimerLaneRow(lane, chromosome, charWidth, lineLength, mismatchStyle = 'stepped') {
    const resolvedStyle = mismatchStyle === 'offset' ? 'offset' : 'stepped';
    const row = this.createAlignedSequenceRow({
      className: `sequence-primer-binding-row sequence-primer-row ${lane[0].isReverse ? 'reverse' : 'forward'} mismatch-style-${resolvedStyle}`,
      label: '',
      marks: [],
      charWidth,
      lineLength,
      strandLabelWidth: this.strandLabelWidth,
    });
    const bases = row.lastElementChild;
    bases.classList.add('sequence-primer-binding-bases');
    for (const segment of lane) this.appendPrimerBinding(bases, segment, chromosome, charWidth, resolvedStyle);
    return row;
  }

  createSteppedPrimerSvg(mismatchFlags, charWidth, boxWidth, accentColor, { isReverse, is3PrimeEnd }) {
    const barHeight = 18;
    const lift = 6;
    const pad = 0.75;
    const svgHeight = barHeight + lift;
    const visibleLength = mismatchFlags.length;

    const runs = [];
    for (let i = 0; i < visibleLength; i++) {
      const mismatched = Boolean(mismatchFlags[i]);
      const prev = runs[runs.length - 1];
      if (prev && prev.mismatched === mismatched) {
        prev.endCol = i + 1;
      } else {
        runs.push({ startCol: i, endCol: i + 1, mismatched });
      }
    }

    const taper = Math.min(1.5, charWidth * 0.18);
    const segments = runs.map((run, idx) => {
      const x0 = idx === 0 ? (isReverse && is3PrimeEnd ? 0 : pad) : run.startCol * charWidth;
      const x1 =
        idx === runs.length - 1 ? (!isReverse && is3PrimeEnd ? boxWidth : boxWidth - pad) : run.endCol * charWidth;
      // Shift both sides of each matched/mismatched boundary together so step walls stay strictly vertical (90°).
      const outerX0 =
        idx === 0 ? x0 : run.mismatched ? Math.max(pad, x0 - taper) : Math.min(boxWidth - pad, x0 + taper);
      const outerX1 =
        idx === runs.length - 1
          ? x1
          : run.mismatched
            ? Math.min(boxWidth - pad, x1 + taper)
            : Math.max(pad, x1 - taper);
      const innerX0 =
        idx === 0 ? x0 : run.mismatched ? Math.min(boxWidth - pad, x0 + taper) : Math.max(pad, x0 - taper);
      const innerX1 =
        idx === runs.length - 1
          ? x1
          : run.mismatched
            ? Math.max(pad, x1 - taper)
            : Math.min(boxWidth - pad, x1 + taper);
      const shiftedUp = !isReverse && run.mismatched;
      const shiftedDown = isReverse && run.mismatched;
      const topY = shiftedUp ? pad : shiftedDown ? lift + pad : isReverse ? pad : lift + pad;
      const botY = shiftedUp
        ? barHeight - pad
        : shiftedDown
          ? lift + barHeight - pad
          : isReverse
            ? barHeight - pad
            : lift + barHeight - pad;
      return {
        topX0: isReverse ? innerX0 : outerX0,
        topX1: isReverse ? innerX1 : outerX1,
        botX0: isReverse ? outerX0 : innerX0,
        botX1: isReverse ? outerX1 : innerX1,
        topY,
        botY,
      };
    });

    const parts = [`M ${segments[0].topX0} ${segments[0].topY}`];
    for (const seg of segments) {
      parts.push(`L ${seg.topX0} ${seg.topY}`, `L ${seg.topX1} ${seg.topY}`);
    }
    for (let i = segments.length - 1; i >= 0; i--) {
      const seg = segments[i];
      parts.push(`L ${seg.botX1} ${seg.botY}`, `L ${seg.botX0} ${seg.botY}`);
    }
    parts.push('Z');

    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'sequence-primer-stepped-svg');
    svg.setAttribute('width', String(boxWidth));
    svg.setAttribute('height', String(svgHeight));
    svg.setAttribute('viewBox', `0 0 ${boxWidth} ${svgHeight}`);
    svg.setAttribute('aria-hidden', 'true');
    svg.style.left = '0px';
    svg.style.top = `${isReverse ? 0 : -lift}px`;

    const path = document.createElementNS(NS, 'path');
    path.setAttribute('class', 'sequence-primer-stepped-path');
    path.setAttribute('d', parts.join(' '));
    path.setAttribute('fill', `color-mix(in srgb, ${accentColor} 8%, transparent)`);
    path.setAttribute('stroke', accentColor);
    path.setAttribute('stroke-width', '1.5');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    return svg;
  }

  appendPrimerBinding(basesElement, segment, chromosome, charWidth, mismatchStyle = 'stepped') {
    const { primer, name, start, end, visibleStart, startIndex, visibleLength, isReverse, is5PrimeEnd, is3PrimeEnd } =
      segment;
    const accentColor = primer.color || (isReverse ? '#0d9488' : '#7c3aed');
    const accentTextColor = `color-mix(in srgb, ${accentColor} 65%, var(--canvas-text, #0f172a))`;
    const isFivePrimePhosphate = primer.fivePrimePhosphate === true;
    const title = `${name} primer ${primer.start}-${primer.end} (${isReverse ? '-' : '+'})${isFivePrimePhosphate ? " · 5' phosphorylated" : ''}`;
    const selectDataset = {
      primerId: String(primer.id ?? ''),
      primerStart: String(primer.start),
      primerEnd: String(primer.end),
      primerStrand: isReverse ? '-' : '+',
      chromosome: primer.chromosome || chromosome || '',
    };
    const RADIUS = '5px';
    // Flag a node as a click target for the delegated primer-select handler and
    // stamp it with the primer's identity. Using data attributes (resolved at click
    // time) instead of a per-node listener keeps selection working after the
    // renderCache reuses a line via cloneNode, which drops listeners.
    const markSelectable = node => {
      node.classList.add('primer-select-target');
      Object.assign(node.dataset, selectDataset);
    };

    const labelElement = document.createElement('span');
    labelElement.className = 'sequence-primer-label';
    labelElement.textContent = name;
    labelElement.title = title;
    labelElement.style.color = accentTextColor;
    labelElement.style.left = `${segment.labelLeft}px`;
    labelElement.style.width = `${segment.labelWidth}px`;
    markSelectable(labelElement);
    basesElement.appendChild(labelElement);

    const sequence = primer.primerSequence || this.getPrimerSequence(primer);
    const hasGappedAlignment =
      typeof primer.alignedPrimer === 'string' &&
      typeof primer.alignedTemplate === 'string' &&
      primer.alignedPrimer.length === primer.alignedTemplate.length &&
      (primer.alignedPrimer.includes('-') || primer.alignedTemplate.includes('-'));

    // Build per-template-column alignment cells when indels are present so every
    // primer base stays anchored above/below its true aligned genome column.
    let templateColumns = null;
    if (hasGappedAlignment) {
      templateColumns = [];
      let pIdx = 0;
      let pendingIns = '';
      for (let col = 0; col < primer.alignedPrimer.length; col++) {
        const pb = primer.alignedPrimer[col];
        const tb = primer.alignedTemplate[col];
        if (tb === '-') {
          pendingIns += pb;
          pIdx++;
        } else if (pb === '-') {
          templateColumns.push({
            base: '-',
            isMismatch: true,
            isDeletion: true,
            deletedBase: tb,
            primerIndex: pIdx,
            insertedBefore: pendingIns,
          });
          pendingIns = '';
        } else {
          templateColumns.push({
            base: pb,
            isMismatch: pb !== tb,
            isDeletion: false,
            primerIndex: pIdx,
            insertedBefore: pendingIns,
          });
          pendingIns = '';
          pIdx++;
        }
      }
      if (pendingIns && templateColumns.length > 0) {
        templateColumns[templateColumns.length - 1].insertedAfter = pendingIns;
      }
    }

    const mismatchIndexes = new Set((primer.mismatches || []).map(mismatch => mismatch.primerIndex));
    const mismatchFlags = [];
    for (let i = 0; i < visibleLength; i++) {
      const position = visibleStart + i;
      const index = isReverse ? end - position : position - start;
      if (templateColumns) {
        const col = templateColumns[index];
        mismatchFlags.push(Boolean(col && col.isMismatch));
      } else {
        mismatchFlags.push(mismatchIndexes.has(index));
      }
    }
    const useSteppedOutline = mismatchStyle !== 'offset' && mismatchFlags.some(Boolean);
    const boxWidth = Math.max(charWidth, visibleLength * charWidth);

    // The primer body: a filled, bordered bar drawn as a directional shape. When
    // mismatchStyle is 'stepped' (default) and mismatches are present, draw a single
    // continuous stepped SVG outline that bulges away from the DNA across mismatches.
    const box = document.createElement('div');
    box.className = `sequence-primer-binding-box ${isReverse ? 'reverse' : 'forward'}${useSteppedOutline ? ' stepped' : ''}`;
    box.title = title;
    box.style.left = `${startIndex * charWidth}px`;
    box.style.width = `${boxWidth}px`;
    if (useSteppedOutline) {
      box.appendChild(
        this.createSteppedPrimerSvg(mismatchFlags, charWidth, boxWidth, accentColor, { isReverse, is3PrimeEnd })
      );
    } else {
      box.style.borderColor = accentColor;
      box.style.background =
        `linear-gradient(180deg, color-mix(in srgb, ${accentColor} 10%, transparent), ` +
        `color-mix(in srgb, ${accentColor} 4%, transparent))`;
      if (isReverse) {
        // 5' end (rounded cap) is on the right; 3' end (arrowhead) on the left.
        box.style.borderRadius = is5PrimeEnd ? `0 ${RADIUS} ${RADIUS} 0` : '0';
        if (is3PrimeEnd) box.style.borderLeftWidth = '0';
      } else {
        box.style.borderRadius = is5PrimeEnd ? `${RADIUS} 0 0 ${RADIUS}` : '0';
        if (is3PrimeEnd) box.style.borderRightWidth = '0';
      }
    }
    box.setAttribute('role', 'button');
    markSelectable(box);
    basesElement.appendChild(box);

    if (isFivePrimePhosphate && is5PrimeEnd) {
      const fivePrimeLifted = useSteppedOutline && (isReverse ? mismatchFlags[visibleLength - 1] : mismatchFlags[0]);
      const phosphate = document.createElement('span');
      phosphate.className = `primer-phosphate-badge sequence-primer-phosphate${fivePrimeLifted ? ' lifted' : ''}`;
      phosphate.textContent = 'P';
      phosphate.title = "5' phosphorylated";
      const terminus = startIndex + (isReverse ? visibleLength : 0);
      phosphate.style.left = `${terminus * charWidth}px`;
      markSelectable(phosphate);
      basesElement.appendChild(phosphate);
    }

    // One absolutely-positioned cell per base, each exactly charWidth wide and
    // anchored at its genome column so primer letters sit directly above/below the
    // matching genome bases (charWidth === the genome row's monospace pitch).
    for (let i = 0; i < visibleLength; i++) {
      const position = visibleStart + i;
      const index = isReverse ? end - position : position - start;
      const col = templateColumns ? templateColumns[index] : null;
      const base = col ? col.base : sequence[index];
      const mismatch = mismatchFlags[i];
      const isDeletion = Boolean(col && col.isDeletion);
      const cell = document.createElement('span');
      cell.className = `sequence-primer-binding-base${mismatch ? ' mismatch' : ''}${isDeletion ? ' deletion' : ''}`;
      if (isDeletion) {
        cell.title = `${name} · Deletion in primer (genome base ${col.deletedBase} at position ${position})`;
        markSelectable(cell);
      } else if (mismatch) {
        const primerPos = col ? col.primerIndex + 1 : index + 1;
        cell.title = `${name} · Mismatch at primer base ${primerPos} (genome position ${position})`;
        markSelectable(cell);
      }
      cell.textContent = base || (isReverse ? '<' : '>');
      cell.style.left = `${(startIndex + i) * charWidth}px`;
      cell.style.width = `${charWidth}px`;
      cell.style.color = isDeletion ? '#dc2626' : base ? this.getBaseColor(base) : accentTextColor;
      basesElement.appendChild(cell);

      // Render primer insertion marker at the exact boundary between genome columns.
      if (col && col.insertedBefore) {
        const insBadge = document.createElement('span');
        insBadge.className = 'sequence-primer-insertion-badge';
        insBadge.textContent = `+${col.insertedBefore}`;
        insBadge.title = `${name} · Insertion in primer (+${col.insertedBefore}) before genome position ${position}`;
        const boundaryCol = isReverse ? startIndex + i + 1 : startIndex + i;
        insBadge.style.left = `${boundaryCol * charWidth}px`;
        markSelectable(insBadge);
        basesElement.appendChild(insBadge);
      }
    }

    // Solid arrowhead flush with the bar at the 3' terminus, drawn as a CSS
    // triangle so it crisply tracks the bar height and points along the strand.
    if (is3PrimeEnd) {
      const threePrimeLifted = useSteppedOutline && (isReverse ? mismatchFlags[0] : mismatchFlags[visibleLength - 1]);
      const direction = document.createElement('span');
      direction.className = `sequence-primer-direction ${isReverse ? 'reverse' : 'forward'}${threePrimeLifted ? ' lifted' : ''}`;
      if (isReverse) {
        direction.style.left = `${startIndex * charWidth - SequenceUtils.primerArrowWidth}px`;
        direction.style.borderRightColor = accentColor;
      } else {
        direction.style.left = `${(startIndex + visibleLength) * charWidth}px`;
        direction.style.borderLeftColor = accentColor;
      }
      markSelectable(direction);
      basesElement.appendChild(direction);
    }
  }

  createAlignedSequenceRow({
    className,
    label,
    marks,
    charWidth,
    lineLength,
    strandLabelWidth = 20,
    color,
    background,
    borderColor,
    markerClass,
  }) {
    const row = document.createElement('div');
    row.className = `sequence-aligned-row ${className}`;

    const labelElement = document.createElement('span');
    labelElement.className = 'sequence-position sequence-aligned-label';
    labelElement.textContent = label;
    if (label) labelElement.title = label;

    const strandSpacer = document.createElement('span');
    strandSpacer.className = 'sequence-aligned-strand-spacer';
    strandSpacer.style.width = `${strandLabelWidth}px`;
    strandSpacer.style.flex = `0 0 ${strandLabelWidth}px`;

    const basesElement = document.createElement('div');
    basesElement.className = 'sequence-aligned-bases';
    basesElement.style.width = `${Math.max(1, lineLength * charWidth)}px`;

    marks.forEach(mark => {
      const marker = document.createElement('span');
      const extraClass = typeof markerClass === 'function' ? markerClass(mark.text) : markerClass;
      marker.className = extraClass ? `sequence-aligned-marker ${extraClass}` : 'sequence-aligned-marker';
      marker.textContent = mark.text;
      marker.title = mark.title;
      marker.style.left = `${mark.index * charWidth}px`;
      marker.style.width = `${Math.max(1, charWidth)}px`;
      if (color) marker.style.color = color;
      if (background) {
        marker.style.background = typeof background === 'function' ? background(mark.text) : background;
      }
      if (borderColor) marker.style.borderColor = borderColor;
      // Codon <-> residue hover association metadata (used by initializeSequenceSelection)
      if (mark.codonPositions) marker.dataset.codonPositions = mark.codonPositions.join(' ');
      if (mark.aa) marker.dataset.aa = mark.aa;
      basesElement.appendChild(marker);
    });

    row.appendChild(labelElement);
    row.appendChild(strandSpacer);
    row.appendChild(basesElement);
    return row;
  }

  featureOverlapsDisplayRange(feature, lineStartAbs, lineEndAbs, chromosome) {
    for (let displayPos = lineStartAbs; displayPos < lineEndAbs; displayPos++) {
      const sourcePos1Based = this.displayToSourcePosition(displayPos, chromosome) + 1;
      if (this.positionWithinFeature(sourcePos1Based, feature)) return true;
    }
    return false;
  }

  positionWithinFeature(sourcePos1Based, feature) {
    if (!feature) return false;
    if (feature.start <= feature.end) {
      return sourcePos1Based >= feature.start && sourcePos1Based <= feature.end;
    }
    return sourcePos1Based >= feature.start || sourcePos1Based <= feature.end;
  }

  getFeatureDisplayName(feature) {
    return (
      this.genomeBrowser.getQualifierValue?.(feature.qualifiers, 'gene') ||
      this.genomeBrowser.getQualifierValue?.(feature.qualifiers, 'locus_tag') ||
      this.genomeBrowser.getQualifierValue?.(feature.qualifiers, 'label') ||
      feature.name ||
      feature.type ||
      'feature'
    );
  }

  getPrimerSequence(primer) {
    return (
      primer.primerSequence ||
      primer.sequence ||
      this.genomeBrowser.getQualifierValue?.(primer.qualifiers, 'sequence') ||
      this.genomeBrowser.getQualifierValue?.(primer.qualifiers, 'primer_sequence') ||
      this.genomeBrowser.getQualifierValue?.(primer.qualifiers, 'oligo_sequence') ||
      ''
    ).toUpperCase();
  }

  truncateLabel(label, maxLength) {
    const text = String(label || '');
    return text.length > maxLength ? `${text.substring(0, maxLength - 1)}.` : text;
  }

  getAminoAcidCategory(aminoAcid) {
    const categories = {
      A: 'hydrophobic',
      V: 'hydrophobic',
      L: 'hydrophobic',
      I: 'hydrophobic',
      M: 'hydrophobic',
      F: 'hydrophobic',
      W: 'hydrophobic',
      P: 'hydrophobic',
      S: 'polar',
      T: 'polar',
      Y: 'polar',
      N: 'polar',
      Q: 'polar',
      C: 'polar',
      K: 'basic',
      R: 'basic',
      H: 'basic',
      D: 'acidic',
      E: 'acidic',
      G: 'glycine',
      '*': 'stop',
    };
    return categories[aminoAcid] || 'glycine';
  }

  getAminoAcidBackground(aminoAcid) {
    const colors = {
      A: '#fef3c7',
      V: '#fef3c7',
      L: '#fef3c7',
      I: '#fef3c7',
      M: '#fef3c7',
      F: '#fef3c7',
      W: '#fef3c7',
      P: '#fef3c7',
      S: '#dbeafe',
      T: '#dbeafe',
      Y: '#dbeafe',
      N: '#dbeafe',
      Q: '#dbeafe',
      C: '#dbeafe',
      K: '#fee2e2',
      R: '#fee2e2',
      H: '#fee2e2',
      D: '#dcfce7',
      E: '#dcfce7',
      G: '#f3f4f6',
      '*': '#fecaca',
    };
    return colors[aminoAcid] || '#f3f4f6';
  }

  /**
   * Optimized sequence colorization with feature lookup
   */
  colorizeSequenceWithFeaturesOptimized(sequence, lineStartAbs, featureLookup, operons, chromosome = null) {
    const baseFontSize = '14px';
    const fragments = [];
    const annotations = new Map();

    for (let i = 0; i < sequence.length; i++) {
      const base = sequence[i];
      const displayPos = lineStartAbs + i;
      const displayPos1Based = displayPos + 1;
      const sourcePos = this.displayToSourcePosition(displayPos, chromosome);
      const baseTextColor = this.getBaseColor(base);

      const feature = featureLookup.get(displayPos1Based);
      let annotation = annotations.get(feature);
      if (feature && !annotation) {
        const shapes = SequenceUtils.geneShapes;
        const source = shapes.sourceFeature(feature);
        const label = shapes.label(source);
        annotation = {
          color: this.getGeneIndicatorColor(feature, operons),
          title: this.escapeHtmlAttribute(`${label} (${source.start}-${source.end})`),
        };
        annotations.set(feature, annotation);
      }
      const featureHexColor = annotation?.color;

      // Use cached color calculations
      const colorKey = `${base}:${featureHexColor || 'none'}`;
      let style;

      if (this.colorCache.has(colorKey)) {
        style = this.colorCache.get(colorKey);
        // Ensure cursor text is included even for cached styles
        if (!style.includes('cursor: text')) {
          style += ' cursor: text;';
        }
        this.performanceStats.cacheHits++;
      } else {
        style = `color: ${baseTextColor}; font-size: ${baseFontSize}; display: inline-block; padding: 0; margin: 0; vertical-align: top; cursor: text;`;
        if (featureHexColor) {
          const backgroundColorRgba = this.hexToRgba(featureHexColor, 0.1);
          style += ` background-color: ${backgroundColorRgba};`;
        } else {
          style += ` background-color: transparent;`;
        }
        this.colorCache.set(colorKey, style);
        this.performanceStats.cacheMisses++;
      }

      const className = `base-${base.toLowerCase()}`;
      const titleAttr = annotation ? ` title="${annotation.title}"` : '';
      // Removed click handler for cursor positioning
      fragments.push(
        `<span class="${className}" style="${style}" data-position="${sourcePos}" ` +
          `data-display-position="${displayPos}"${titleAttr}>${base}</span>`
      );
    }

    return fragments.join('');
  }

  /**
   * Optimized gene indicator bar creation
   */
  createGeneIndicatorBarOptimized(
    sequence,
    lineStartAbs,
    annotations,
    operons,
    charWidth,
    simplified = false,
    settings = {},
    chromosome = null,
    annotationsAreDisplaySegments = false
  ) {
    // Check if indicators should be shown
    if (settings.showIndicators === false) {
      return '<div style="height: 0px;"></div>';
    }

    // Include settings hash in cache key to ensure cache is invalidated when settings change
    const settingsHash = settings ? this.getSettingsHash(settings) : '';
    const cacheKey = [
      'indicator',
      charWidth,
      lineStartAbs,
      sequence.length,
      chromosome || '',
      this.isCircularModeEnabled() ? 'circular' : 'linear',
      this.getSequenceLength(chromosome),
      this.getAnnotationHash(annotations),
      settingsHash,
    ].join(':');

    if (this.svgCache.has(cacheKey)) {
      this.performanceStats.cacheHits++;
      return this.svgCache.get(cacheKey);
    }

    this.performanceStats.cacheMisses++;

    const barHeight = settings.indicatorHeight || 8;
    const svgHeight = this.getGeneIndicatorHitHeight(barHeight, settings);
    const widthCorrection = (settings.widthCorrection || 100) / 100;
    const lineWidth = sequence.length * charWidth * widthCorrection;
    const lineEndAbs = lineStartAbs + sequence.length;

    const displayGenes = annotationsAreDisplaySegments
      ? annotations
      : annotations.flatMap(gene => this.getAnnotationDisplaySegments(gene, lineStartAbs, lineEndAbs, chromosome));

    // Pre-filter overlapping genes
    const overlappingGenes = displayGenes.filter(
      gene =>
        gene.start <= lineEndAbs && gene.end > lineStartAbs && this.shouldRenderAnnotationInSequence(gene, settings)
    );

    if (overlappingGenes.length === 0) {
      const result =
        `<svg class="gene-indicator-svg" style="width: ${lineWidth}px; ` +
        `height: ${svgHeight}px; margin-left: 0; overflow: visible;" viewBox="0 0 ${lineWidth} ${svgHeight}"></svg>`;
      this.svgCache.set(cacheKey, result);
      return result;
    }

    // Build SVG content
    const svgParts = [
      `<svg class="gene-indicator-svg" style="width: ${lineWidth}px; height: ${svgHeight}px; margin-left: 0; overflow: visible;" viewBox="0 0 ${lineWidth} ${svgHeight}">`,
    ];

    overlappingGenes.forEach(gene => {
      const indicator = this.createGeneIndicator(
        gene,
        lineStartAbs,
        lineEndAbs,
        charWidth,
        barHeight,
        operons,
        settings
      );
      if (indicator) svgParts.push(indicator);
    });

    svgParts.push('</svg>');

    const result = svgParts.join('');
    this.svgCache.set(cacheKey, result);
    return result;
  }

  renderVirtualizedSequence(offsets, renderLine) {
    const { container, sequenceView } = this.sequenceLayout;
    sequenceView.classList.add('virtualized');

    const viewport = document.createElement('div');
    viewport.className = 'virtual-viewport';
    viewport.style.height = `${offsets[offsets.length - 1]}px`;
    sequenceView.appendChild(viewport);

    let scrollFrame = null;
    let renderedStart = -1;
    let renderedEnd = -1;
    const update = () => {
      if (!viewport.isConnected) return;

      const visibleHeight = container.clientHeight;
      const scrollTop = container.scrollTop - this.getSequenceViewContentTop(sequenceView);
      const start = this.findSequenceLineAtOffset(offsets, scrollTop - visibleHeight);
      const end = this.findSequenceLineAtOffset(offsets, scrollTop + visibleHeight * 2) + 1;
      if (start === renderedStart && end === renderedEnd) return;

      const rows = document.createDocumentFragment();
      for (let lineIndex = start; lineIndex < end; lineIndex++) {
        const row = renderLine(lineIndex);
        row.style.top = `${offsets[lineIndex]}px`;
        rows.appendChild(row);
      }
      viewport.replaceChildren(rows);
      renderedStart = start;
      renderedEnd = end;
      this.restoreSequenceHighlight(viewport);
      if (this.getCursorPosition() >= 0) this.renderCursor();
    };

    this.sequenceScrollHandler = () => {
      if (scrollFrame !== null) return;
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = null;
        update();
      });
    };
    this.sequenceLayout.updateVisibleRows = update;
    container.addEventListener('scroll', this.sequenceScrollHandler);
    update();
  }

  findSequenceLineAtOffset(offsets, top) {
    let first = 0;
    let last = offsets.length - 2;
    while (first < last) {
      const middle = Math.floor((first + last + 1) / 2);
      if (offsets[middle] <= top) {
        first = middle;
      } else {
        last = middle - 1;
      }
    }
    return first;
  }

  getSequenceViewContentTop(view) {
    return view.offsetTop + (parseFloat(getComputedStyle(view).paddingTop) || 0);
  }

  scrollToPosition(position, mode = 'smooth') {
    const layout = this.sequenceLayout;
    if (!layout?.sequenceView.isConnected || !layout.container.clientHeight) return;

    // A new click supersedes a request waiting for batched rows to finish.
    layout.pendingNavigation = null;
    const { container, sequenceView, viewStart, basesPerLine, offsets } = layout;
    const lineIndex = Math.floor((position - viewStart) / basesPerLine);
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= offsets.length - 1) return;

    const virtualized = sequenceView.classList.contains('virtualized');
    const row = virtualized ? null : sequenceView.children[lineIndex];
    const top = row
      ? sequenceView.offsetTop + row.offsetTop
      : this.getSequenceViewContentTop(sequenceView) + offsets[lineIndex];
    if (mode === 'smooth') {
      container.scrollTo({ top, behavior: 'smooth' });
      return;
    }

    if (!virtualized && sequenceView.children.length < offsets.length - 1) {
      // Layout and scroll height are final once the last batch is mounted.
      layout.pendingNavigation = { position, mode };
      container.scrollTo({ top: container.scrollTop, behavior: 'instant' });
      return;
    }

    const { clientHeight, scrollHeight, scrollTop } = container;
    const visibleRow =
      row || sequenceView.querySelector(`[data-display-start="${viewStart + lineIndex * basesPerLine}"]`);
    const bases = visibleRow?.querySelector('.sequence-line');
    let basesTop = top;
    let basesBottom = top + offsets[lineIndex + 1] - offsets[lineIndex];
    if (bases) {
      const viewportTop = container.getBoundingClientRect().top + container.clientTop;
      const bounds = bases.getBoundingClientRect();
      basesTop = scrollTop + bounds.top - viewportTop;
      basesBottom = scrollTop + bounds.bottom - viewportTop;
    }
    if (basesTop >= scrollTop && basesBottom <= scrollTop + clientHeight) {
      // Cancel any smooth scroll from the previous click.
      container.scrollTo({ top: scrollTop, behavior: 'instant' });
      return;
    }

    if (
      mode === 'smooth-nearby' &&
      !document.body.classList.contains('no-animations') &&
      !window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    ) {
      const nearestTop = Math.max(basesBottom - clientHeight, Math.min(scrollTop, basesTop));
      const nearbyTop = Math.max(0, Math.min(nearestTop, scrollHeight - clientHeight));
      if (Math.abs(nearbyTop - scrollTop) <= clientHeight) {
        container.scrollTo({ top: nearbyTop, behavior: 'smooth' });
        return;
      }
    }

    container.scrollTo({ top, behavior: 'instant' });
    // Render the destination before the next scroll event or paint.
    layout.updateVisibleRows?.();
  }

  restoreActiveGeneSequenceHighlight(container = document.getElementById('sequenceContent') || document) {
    const geneSelection = this.genomeBrowser?.sequenceSelection;
    if (!geneSelection?.active || geneSelection.source !== 'gene') {
      return 0;
    }

    const selectionStart = parseInt(geneSelection.start, 10);
    const selectionEnd = parseInt(geneSelection.end, 10);
    if (Number.isNaN(selectionStart) || Number.isNaN(selectionEnd)) {
      return 0;
    }

    const selection = { start: selectionStart, end: selectionEnd };
    let highlightedCount = 0;

    if (!container || (geneSelection.chromosome && geneSelection.chromosome !== this.genomeBrowser.currentChromosome)) {
      return 0;
    }

    container.querySelectorAll('.sequence-bases span[data-position]').forEach(baseElement => {
      const sourcePosition = Number(baseElement.dataset.position) + 1;
      const isSelected = this.positionWithinFeature(sourcePosition, selection);
      baseElement.classList.toggle('sequence-selected', isSelected);
      baseElement.classList.toggle('gene-sequence-selected', isSelected);
      if (isSelected) highlightedCount++;
    });

    return highlightedCount;
  }

  // Biological utilities
  translateDNA(dnaSequence, strand = 1, feature = null) {
    // Use unified translation implementation
    if (window.UnifiedDNATranslation) {
      const options =
        typeof this.genomeBrowser?.getTranslationOptions === 'function'
          ? this.genomeBrowser.getTranslationOptions(feature)
          : {};
      const result = window.UnifiedDNATranslation.strandBasedTranslateDNA(dnaSequence, strand, options);
      return result;
    }

    // Fallback to original implementation if unified module not available
    const geneticCode = {
      TTT: 'F',
      TTC: 'F',
      TTA: 'L',
      TTG: 'L',
      TCT: 'S',
      TCC: 'S',
      TCA: 'S',
      TCG: 'S',
      TAT: 'Y',
      TAC: 'Y',
      TAA: '*',
      TAG: '*',
      TGT: 'C',
      TGC: 'C',
      TGA: '*',
      TGG: 'W',
      CTT: 'L',
      CTC: 'L',
      CTA: 'L',
      CTG: 'L',
      CCT: 'P',
      CCC: 'P',
      CCA: 'P',
      CCG: 'P',
      CAT: 'H',
      CAC: 'H',
      CAA: 'Q',
      CAG: 'Q',
      CGT: 'R',
      CGC: 'R',
      CGA: 'R',
      CGG: 'R',
      ATT: 'I',
      ATC: 'I',
      ATA: 'I',
      ATG: 'M',
      ACT: 'T',
      ACC: 'T',
      ACA: 'T',
      ACG: 'T',
      AAT: 'N',
      AAC: 'N',
      AAA: 'K',
      AAG: 'K',
      AGT: 'S',
      AGC: 'S',
      AGA: 'R',
      AGG: 'R',
      GTT: 'V',
      GTC: 'V',
      GTA: 'V',
      GTG: 'V',
      GCT: 'A',
      GCC: 'A',
      GCA: 'A',
      GCG: 'A',
      GAT: 'D',
      GAC: 'D',
      GAA: 'E',
      GAG: 'E',
      GGT: 'G',
      GGC: 'G',
      GGA: 'G',
      GGG: 'G',
    };

    let sequence = dnaSequence.toUpperCase();

    // Reverse complement if on negative strand
    if (strand === -1) {
      sequence = this.getReverseComplement(sequence);
    }

    let protein = '';
    for (let i = 0; i < sequence.length - 2; i += 3) {
      const codon = sequence.substring(i, i + 3);
      protein += geneticCode[codon] || 'X';
    }

    return protein;
  }

  getReverseComplement(sequence) {
    const processing =
      typeof module !== 'undefined' && module.exports
        ? require('./UnifiedSequenceProcessing')
        : window.UnifiedSequenceProcessing;
    return processing.reverseComplement(sequence, { caseSensitive: false, validateInput: false }).sequence;
  }

  buildBasePairBondString(sequence) {
    let out = '';
    for (let i = 0; i < sequence.length; i++) {
      const ch = sequence[i];
      out +=
        ch === 'A' ||
        ch === 'T' ||
        ch === 'G' ||
        ch === 'C' ||
        ch === 'U' ||
        ch === 'a' ||
        ch === 't' ||
        ch === 'g' ||
        ch === 'c' ||
        ch === 'u'
          ? '|'
          : ' ';
    }
    return out;
  }

  getComplement(sequence) {
    const complement = {
      A: 'T',
      T: 'A',
      G: 'C',
      C: 'G',
      a: 't',
      t: 'a',
      g: 'c',
      c: 'g',
      N: 'N',
      n: 'n',
      R: 'Y',
      Y: 'R',
      S: 'S',
      W: 'W',
      K: 'M',
      M: 'K',
      B: 'V',
      D: 'H',
      H: 'D',
      V: 'B',
      r: 'y',
      y: 'r',
      s: 's',
      w: 'w',
      k: 'm',
      m: 'k',
      b: 'v',
      d: 'h',
      h: 'd',
      v: 'b',
    };
    return sequence
      .split('')
      .map(base => complement[base] || base)
      .join('');
  }

  // Sequence operations
  /**
   * Copy sequence to system clipboard with proper error handling and optional FASTA formatting
   * @param {string} sequence - The DNA sequence to copy
   * @param {object} selectionInfo - Information about the selection (chromosome, start, end, name)
   * @param {string} copyMessage - Custom message to display (optional)
   * @returns {Promise<boolean>} - True if copy succeeded, false otherwise
   */
  async copyToSystemClipboard(sequence, selectionInfo, copyMessage = null) {
    try {
      const settings = this.getSequenceTrackSettings();
      const copyFormat = settings.copyFormat || 'clean';
      const clipboardContent =
        copyFormat === 'fasta' && selectionInfo ? `${this.createFastaHeader(selectionInfo)}\n${sequence}` : sequence;

      // Try using navigator.clipboard API
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(clipboardContent);
        console.log('✅ [SequenceUtils] Sequence copied to system clipboard (API)');
      } else {
        // Fallback: Use textarea to copy
        const textArea = document.createElement('textarea');
        textArea.value = clipboardContent;
        textArea.style.position = 'fixed';
        textArea.style.left = '-999999px';
        document.body.appendChild(textArea);
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
        console.log('✅ [SequenceUtils] Sequence copied to system clipboard (fallback)');
      }

      // Show success notification
      const message = copyMessage || `✅ Copied ${sequence.length} bp to clipboard`;
      console.log('🔔 [SequenceUtils] Attempting to show notification:', message);
      console.log('🔔 [SequenceUtils] genomeBrowser available:', !!this.genomeBrowser);
      console.log('🔔 [SequenceUtils] uiManager available:', !!(this.genomeBrowser && this.genomeBrowser.uiManager));

      if (this.genomeBrowser && this.genomeBrowser.uiManager) {
        console.log('📢 [SequenceUtils] Using UIManager.updateStatus');
        this.genomeBrowser.uiManager.updateStatus(message, {
          highlight: true,
          color: '#10b981',
          duration: 4000,
        });
      } else if (this.genomeBrowser && typeof this.genomeBrowser.showNotification === 'function') {
        console.log('📢 [SequenceUtils] Using showNotification');
        this.genomeBrowser.showNotification(message, 'success');
      } else {
        // Fallback to status bar
        console.log('📢 [SequenceUtils] Using fallback status bar');
        const statusElement = document.getElementById('statusText');
        console.log('📢 [SequenceUtils] statusElement found:', !!statusElement);
        if (statusElement) {
          statusElement.textContent = message;
          statusElement.style.color = '#10b981';
          statusElement.style.fontWeight = 'bold';
          statusElement.style.fontSize = '14px';
          setTimeout(() => {
            statusElement.style.color = '';
            statusElement.style.fontWeight = '';
            statusElement.style.fontSize = '';
          }, 4000);
        }
      }

      return true;
    } catch (err) {
      console.error('❌ [SequenceUtils] Failed to copy to system clipboard:', err);

      // Show error notification
      const errorMessage = 'Failed to copy to clipboard';
      if (typeof this.genomeBrowser?.showNotification === 'function') {
        this.genomeBrowser.showNotification(errorMessage, 'error');
      } else if (this.genomeBrowser && this.genomeBrowser.uiManager) {
        this.genomeBrowser.uiManager.updateStatus(errorMessage, {
          highlight: true,
          color: '#ef4444',
          duration: 3000,
        });
      }

      return false;
    }
  }

  createFastaHeader(selectionInfo) {
    const chromosome = selectionInfo.chromosome || this.genomeBrowser.currentChromosome || 'sequence';
    if (selectionInfo.segments?.length > 1) {
      const range = selectionInfo.segments.map(segment => `${segment.start}-${segment.end}`).join('/');
      return `>${selectionInfo.name || `${chromosome}:${range}`}`;
    }

    const startValue = parseInt(selectionInfo.start, 10);
    const endValue = parseInt(selectionInfo.end, 10);
    const isZeroBased = selectionInfo.coordinateSystem === 'zero-based-inclusive';
    const start = Number.isNaN(startValue) ? 1 : startValue + (isZeroBased ? 1 : 0);
    const end = Number.isNaN(endValue) ? start : endValue + (isZeroBased ? 1 : 0);
    const label = selectionInfo.name || `${chromosome}:${start}-${end}`;
    return `>${label}`;
  }

  getManualSelectionSourceRange(selection) {
    const segments = this.getManualSelectionSourceSegments(selection);
    return segments.length === 1 ? segments[0] : null;
  }

  getManualSelectionSourceSegments(selection) {
    if (!selection) return [];

    if (Array.isArray(selection.segments) && selection.segments.length > 0) {
      const offset = selection.coordinateSystem === 'zero-based-inclusive' ? 0 : 1;
      return selection.segments
        .map(segment => {
          const start = parseInt(segment.start, 10);
          const end = parseInt(segment.end, 10);
          if (Number.isNaN(start) || Number.isNaN(end)) return null;
          return {
            start: Math.max(0, Math.min(start, end) - offset),
            end: Math.max(0, Math.max(start, end) - offset),
          };
        })
        .filter(Boolean);
    }

    const rawStart = parseInt(selection.start, 10);
    const rawEnd = parseInt(selection.end, 10);
    if (Number.isNaN(rawStart) || Number.isNaN(rawEnd)) return [];

    const start = Math.min(rawStart, rawEnd);
    const end = Math.max(rawStart, rawEnd);
    if (selection.coordinateSystem === 'zero-based-inclusive') {
      return [{ start, end }];
    }

    return [
      {
        start: Math.max(0, start - 1),
        end: Math.max(0, end - 1),
      },
    ];
  }

  getCopySequenceOptions(eventOrOptions = {}) {
    const shiftKey = Boolean(eventOrOptions?.shiftKey);
    const reverseComplement = Boolean(eventOrOptions?.reverseComplement || shiftKey);
    const copyMode = reverseComplement ? 'reverse-complement' : 'forward';

    return {
      reverseComplement,
      copyMode,
      copyModeLabel: reverseComplement ? 'reverse-complement' : 'forward',
    };
  }

  formatSequenceCopyMessage(sourceLabel, length, unit, copyOptions) {
    return `Copied ${copyOptions.copyModeLabel} ${sourceLabel} (${length} ${unit}) to clipboard`;
  }

  applySequenceCopyMode(sequence, copyOptions) {
    if (!copyOptions.reverseComplement) return sequence;
    return this.getReverseComplement(sequence);
  }

  copySequence(eventOrOptions = {}) {
    const chromosome = document.getElementById('chromosomeSelect')?.value;
    const sequence = this.genomeBrowser.currentSequence?.[chromosome];
    if (!chromosome || !sequence) {
      if (this.genomeBrowser.uiManager) {
        this.genomeBrowser.uiManager.updateStatus('No sequence to copy');
      } else {
        const statusElement = document.getElementById('statusText');
        if (statusElement) statusElement.textContent = 'No sequence to copy';
      }
      return;
    }

    const copyOptions = this.getCopySequenceOptions(eventOrOptions);
    const { sequenceSelection: gene, currentSequenceSelection: manual } = this.genomeBrowser;
    if (gene?.active && gene.source === 'gene' && (!gene.chromosome || gene.chromosome === chromosome)) {
      const selected =
        gene.start > gene.end
          ? sequence.substring(gene.start - 1) + sequence.substring(0, gene.end)
          : sequence.substring(gene.start - 1, gene.end);
      const text = this.applySequenceCopyMode(selected, copyOptions);
      const selectionInfo = {
        chromosome,
        start: gene.start - 1,
        end: gene.end - 1,
        coordinateSystem: 'zero-based-inclusive',
        name: gene.geneName,
      };
      const message = this.formatSequenceCopyMessage(`${gene.geneName} sequence`, text.length, 'bp', copyOptions);
      return this.copyToSystemClipboard(text, selectionInfo, message);
    }

    if (manual && manual.active !== false && (!manual.chromosome || manual.chromosome === chromosome)) {
      const segments = this.getManualSelectionSourceSegments(manual);
      if (!segments.length) return;
      const selected = segments.map(segment => sequence.substring(segment.start, segment.end + 1)).join('');
      const text = this.applySequenceCopyMode(selected, copyOptions);
      const selectionInfo = { ...manual, chromosome, name: null };
      const message = this.formatSequenceCopyMessage('selected sequence', text.length, 'bp', copyOptions);
      return this.copyToSystemClipboard(text, selectionInfo, message);
    }

    const copyModePrompt = copyOptions.reverseComplement
      ? 'Reverse-complement copy mode is active.'
      : 'Forward copy mode is active.';
    if (
      !confirm(
        `No sequence selected. ${copyModePrompt} Click OK to copy the entire visible sequence, or Cancel to select a specific region first.`
      )
    ) {
      const message = 'Click a gene in the Gene Track or drag to select a sequence, then click Copy again.';
      if (this.genomeBrowser.uiManager) {
        this.genomeBrowser.uiManager.updateStatus(message);
      } else {
        const statusElement = document.getElementById('statusText');
        if (statusElement) statusElement.textContent = message;
      }
      return;
    }

    const { start, end } = this.getSequenceViewRange(chromosome);
    const text = this.applySequenceCopyMode(this.getViewportSequence(sequence, start, end, chromosome), copyOptions);
    const message = this.formatSequenceCopyMessage('visible sequence', text.length, 'bases', copyOptions);
    return this.copyToSystemClipboard(text, null, message);
  }

  // Statistics and analysis
  updateStatistics(chromosome, sequence) {
    const length = sequence.length;
    const gcCount = (sequence.match(/[GC]/g) || []).length;
    const gcContent = ((gcCount / length) * 100).toFixed(2);

    const sequenceLength = document.getElementById('sequenceLength');
    const gcContentElement = document.getElementById('gcContent');
    const currentPosition = document.getElementById('currentPosition');

    if (sequenceLength) sequenceLength.textContent = length.toLocaleString();
    if (gcContentElement) gcContentElement.textContent = `${gcContent}%`;
    if (currentPosition) {
      currentPosition.textContent = `${this.genomeBrowser.currentPosition.start + 1}-${this.genomeBrowser.currentPosition.end}`;
    }
  }

  // Chromosome management
  populateChromosomeSelect() {
    const select = document.getElementById('chromosomeSelect');
    select.innerHTML = '<option value="">Select chromosome...</option>';

    if (this.genomeBrowser.currentSequence) {
      Object.keys(this.genomeBrowser.currentSequence).forEach(chr => {
        const option = document.createElement('option');
        option.value = chr;
        option.textContent = chr;
        select.appendChild(option);
      });
    }
  }

  selectChromosome(chromosome) {
    if (!chromosome || !this.genomeBrowser.currentSequence[chromosome]) return;

    const sequence = this.genomeBrowser.currentSequence[chromosome];
    this.genomeBrowser.currentPosition = { start: 0, end: Math.min(10000, sequence.length) };

    // Set the current chromosome property for chat interface
    this.genomeBrowser.currentChromosome = chromosome;

    // Update chromosome select
    document.getElementById('chromosomeSelect').value = chromosome;

    // Update statistics
    this.updateStatistics(chromosome, sequence);

    // Show sequence and annotations
    this.genomeBrowser.displayGenomeView(chromosome, sequence);
    this.genomeBrowser.directEditorController?.syncUI?.();

    // Update current view title with new chromosome and position (from chromosome switch)
    if (this.genomeBrowser.viewManager) {
      this.genomeBrowser.viewManager.updateCurrentViewPosition(
        chromosome,
        this.genomeBrowser.currentPosition.start + 1,
        this.genomeBrowser.currentPosition.end,
        { source: 'navigation' }
      );
    }
  }

  createGeneIndicator(gene, lineStartAbs, lineEndAbs, charWidth, barHeight, operons, settings = {}) {
    const shapes = SequenceUtils.geneShapes;
    const start = Math.max(gene.start - 1, lineStartAbs);
    const end = Math.min(gene.end, lineEndAbs);
    const baseWidth = charWidth * ((settings.widthCorrection || 100) / 100);
    const x = (start - lineStartAbs) * baseWidth;
    const width = (end - start) * baseWidth;
    if (width <= 0) return '';

    const direction = shapes.strand(gene.strand);
    const clipLeft = gene.start - 1 < lineStartAbs;
    const clipRight = gene.end > lineEndAbs;
    const {
      correctedBarHeight: height,
      markerHeight,
      arrowHeight,
      hitHeight,
      yOffset,
    } = this.getGeneIndicatorGeometry(barHeight, settings);
    const isPromoter = shapes.type(gene) === 'promoter';
    const glyphHeight = isPromoter ? hitHeight : height;
    const glyphYOffset = isPromoter ? 0 : yOffset;
    const glyph = shapes.glyph(gene, width, glyphHeight, {
      clipLeft,
      clipRight,
      headCap: arrowHeight > 0,
      headWidth: ((settings.arrowSize || 12) * glyphHeight) / 8,
      headHeight: arrowHeight,
    });
    const paint = this.getGeneIndicatorPaint(gene, operons);
    const parts = shapes.svgPaths(glyph, paint, Math.min(0.8, glyphHeight * 0.09));
    const marker =
      !['promoter', 'repeat_region'].includes(shapes.type(gene)) &&
      markerHeight > 0 &&
      direction &&
      (direction === -1 ? !clipRight : !clipLeft)
        ? `<line x1="${direction === -1 ? width : 0}" x2="${direction === -1 ? width : 0}"
                 y1="${(height - markerHeight) / 2}" y2="${(height + markerHeight) / 2}"
                 stroke="${paint.stroke}" stroke-width="${Number(settings.startMarkerWidth) || 6}" />`
        : '';
    let promoterLabel = '';
    if (isPromoter && width >= 24 && glyphHeight >= 12) {
      const rawLabel = shapes.label(gene);
      if (rawLabel) {
        const fontSize = Math.max(8, Math.min(10, Math.round(glyphHeight * 0.58 * 10) / 10));
        const maxChars = Math.floor((width - 4) / (fontSize * 0.6));
        if (maxChars >= 3) {
          const displayLabel =
            rawLabel.length > maxChars
              ? maxChars > 4
                ? rawLabel.slice(0, maxChars - 1) + '…'
                : rawLabel.slice(0, maxChars)
              : rawLabel;
          const labelX = direction === -1 ? Math.min(width - 2, (width + 3) / 2) : Math.max(2, (width - 3) / 2);
          const labelY = glyphHeight * (direction === -1 ? 0.62 : 0.42);
          promoterLabel = `<text class="gene-indicator-promoter-label" x="${labelX}" y="${labelY}" text-anchor="middle" dominant-baseline="central" font-size="${fontSize}px" font-family="sans-serif" font-weight="600" fill="${paint.fill}" pointer-events="none">${this.escapeHtmlAttribute(displayLabel)}</text>`;
        }
      }
    }
    const hover = settings.showHoverEffects === false ? '' : ' gene-indicator-hover';
    const baseOpacity = Number(settings.indicatorOpacity) || 0.7;
    const opacity = isPromoter ? Math.max(baseOpacity, 0.92) : baseOpacity;
    let hitX = x;
    let hitWidth = width;
    if (isPromoter && arrowHeight > 0 && !(direction === -1 ? clipLeft : clipRight)) {
      const overhang = shapes.promoterArrowLength(glyphHeight);
      if (direction === -1) hitX -= overhang;
      hitWidth += overhang;
    }

    return `<g class="gene-indicator${hover}">
      <g class="${glyph.className}" transform="translate(${x} ${glyphYOffset})" opacity="${opacity}" pointer-events="none">
        ${parts}${marker}${promoterLabel}
      </g>
      ${this.createGeneIndicatorHitTarget(gene, hitX, hitWidth, hitHeight, settings)}
    </g>`;
  }

  /**
   * Get sequence track settings from trackRenderer
   */
  getSequenceTrackSettings() {
    // Try to get settings from trackRenderer if available
    if (this.genomeBrowser.trackRenderer && this.genomeBrowser.trackRenderer.getTrackSettings) {
      const settings = this.genomeBrowser.trackRenderer.getTrackSettings('sequence');
      return globalThis.generalSettingsManager?.settings?.enableProteinTranslation === false
        ? { ...settings, showProteinSequence: false }
        : settings;
    }

    // Return default settings if trackRenderer not available
    return {
      showIndicators: true,
      showProteinSequence: false,
      showPrimers: false,
      primerMismatchStyle: 'stepped',
      showRestrictionSites: false,
      restrictionEnzymeSet: 'unique-six-plus',
      restrictionMaxWindowBp: 50000,
      restrictionMaxSites: 120,
      restrictionMinLength: 6,
      restrictionHideDegenerate: false,
      restrictionCustomEnzymes: [],
      showComplementary: false,
      copyFormat: 'clean',
      indicatorHeight: 8,
      indicatorOpacity: 0.7,
      showStartMarkers: false,
      showEndArrows: true,
      startMarkerWidth: 6,
      startMarkerHeight: 200,
      arrowSize: 12,
      arrowHeight: 100,
      showCDS: true,
      showRNA: true,
      showPromoter: true,
      showTerminator: true,
      showRegulatory: true,
      showSource: false, // Default: don't show source features
      showTooltips: true,
      showHoverEffects: true,
      // Cursor settings
      cursorColor: '#000000',
      // Position & Size Corrections
      horizontalOffset: 0,
      verticalOffset: 0,
      heightCorrection: 100,
      widthCorrection: 100,
    };
  }

  /**
   * Clear all performance caches
   */
  clearRenderCache() {
    this.hideRestrictionCleavagePreview();
    this.renderCache.clear();
    this.featureCache.clear();
    this.lineFeatureCache.clear();
    this.proteinTranslationCache.clear();
    this.colorCache.clear();
    this.svgCache.clear();
    console.log('🔧 [SequenceUtils] Performance caches cleared');
  }

  /**
   * Get cache key for sequence line
   */
  getSequenceLineCacheKey(lineSubsequence, lineStartPos, chromosome) {
    return [
      chromosome,
      lineStartPos,
      lineSubsequence.length,
      this.isCircularModeEnabled() ? 'circular' : 'linear',
      this.getSequenceLength(chromosome),
      lineSubsequence.substring(0, 10),
    ].join(':');
  }

  /**
   * Check if render parameters have changed significantly
   */
  shouldInvalidateCache(chromosome, viewStart, viewEnd, annotations, settings) {
    if (!this.lastRenderParams) return true;

    const params = this.lastRenderParams;

    // Check if settings have changed
    let settingsChanged = false;
    if (settings && params.settingsHash) {
      const currentSettingsHash = this.getSettingsHash(settings);
      settingsChanged = params.settingsHash !== currentSettingsHash;
    } else if (settings || params.settingsHash) {
      // One has settings, the other doesn't
      settingsChanged = true;
    }

    return (
      params.chromosome !== chromosome ||
      params.viewStart !== viewStart ||
      params.viewEnd !== viewEnd ||
      params.loadedOperons !== this.genomeBrowser.loadedOperons ||
      params.circularMode !== this.isCircularModeEnabled() ||
      params.sequenceLength !== this.getSequenceLength(chromosome) ||
      params.annotationCount !== annotations.length ||
      params.annotationHash !== this.getAnnotationHash(annotations) ||
      settingsChanged
    );
  }

  /**
   * Get hash for settings to detect changes
   */
  getSettingsHash(settings) {
    if (!settings) return '';
    // Create a simple hash of key settings that affect rendering
    const keySettings = [
      settings.showIndicators,
      settings.showProteinSequence,
      settings.showPrimers,
      settings.primerMismatchStyle || 'stepped',
      settings.showRestrictionSites,
      settings.restrictionEnzymeSet,
      settings.restrictionMaxWindowBp,
      settings.restrictionMaxSites,
      settings.restrictionMinLength,
      settings.restrictionHideDegenerate,
      Array.isArray(settings.restrictionCustomEnzymes) ? settings.restrictionCustomEnzymes.join(',') : '',
      settings.showComplementary,
      settings.indicatorHeight,
      settings.indicatorOpacity,
      settings.showStartMarkers,
      settings.showEndArrows,
      settings.startMarkerWidth,
      settings.startMarkerHeight,
      settings.arrowSize,
      settings.arrowHeight,
      settings.showCDS,
      settings.showRNA,
      settings.showPromoter,
      settings.showTerminator,
      settings.showRegulatory,
      settings.showSource,
      settings.showTooltips,
      settings.showHoverEffects,
      settings.cursorColor,
      settings.horizontalOffset,
      settings.verticalOffset,
      settings.heightCorrection,
      settings.widthCorrection,
    ];
    return keySettings.join('|');
  }

  /**
   * Get simple hash for annotations to detect changes
   */
  getAnnotationHash(annotations) {
    if (!annotations || annotations.length === 0) return '0';
    return (
      annotations.length +
      ':' +
      annotations
        .slice(0, 3)
        .map(a => `${a.start}-${a.end}-${a.type}-${a.strand}`)
        .join(',')
    );
  }

  /**
   * Update last render parameters
   */
  updateLastRenderParams(chromosome, viewStart, viewEnd, annotations, settings) {
    this.lastRenderParams = {
      chromosome,
      viewStart,
      viewEnd,
      annotationCount: annotations.length,
      annotationHash: this.getAnnotationHash(annotations),
      loadedOperons: this.genomeBrowser.loadedOperons,
      settingsHash: settings ? this.getSettingsHash(settings) : '',
      circularMode: this.isCircularModeEnabled(),
      sequenceLength: this.getSequenceLength(chromosome),
      timestamp: Date.now(),
    };
  }

  // Color and styling utility methods

  getGeneIndicatorPaint(feature, operons) {
    const shapes = SequenceUtils.geneShapes;
    return shapes.paint(feature, shapes.operonInfo(this.genomeBrowser, feature, operons));
  }

  getGeneIndicatorColor(feature, operons) {
    return this.getGeneIndicatorPaint(feature, operons).fill;
  }

  /**
   * Get color for DNA base
   */
  getBaseColor(base) {
    const colors = {
      A: 'var(--canvas-a, #e74c3c)', // Red
      T: 'var(--canvas-t, #3498db)', // Blue
      G: 'var(--canvas-g, #2ecc71)', // Green
      C: 'var(--canvas-c, #f39c12)', // Orange
      N: 'var(--canvas-muted, #95a5a6)', // Gray for unknown
    };
    return colors[base.toUpperCase()] || colors['N'];
  }

  /**
   * Convert hex color to rgba
   */
  hexToRgba(hex, alpha = 1) {
    // Remove # if present
    hex = hex.replace('#', '');

    // Parse hex values
    const r = parseInt(hex.substring(0, 2), 16);
    const g = parseInt(hex.substring(2, 4), 16);
    const b = parseInt(hex.substring(4, 6), 16);

    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  /**
   * Set minimum line spacing value to prevent overly tight spacing
   * @param {number} minSpacing - Minimum spacing in pixels (default: 6)
   */
  setMinimumLineSpacing(minSpacing = 6) {
    const oldMin = this.minLineSpacing;
    this.minLineSpacing = Math.max(2, Math.floor(minSpacing)); // Ensure at least 2px minimum

    console.log(`🔧 [SequenceUtils] Minimum line spacing updated: ${oldMin}px → ${this.minLineSpacing}px`);

    // If current spacing is below new minimum, adjust it
    if (this.lineSpacing < this.minLineSpacing) {
      this.lineSpacing = this.minLineSpacing;
      this.updateSequenceLineHeightCSS();

      // Update the UI selector if it exists
      const spacingSelector = document.getElementById('sequenceLineSpacingSelector');
      if (spacingSelector) {
        spacingSelector.value = this.lineSpacing;
      }

      console.log(`🔧 [SequenceUtils] Line spacing adjusted to meet minimum: ${this.lineSpacing}px`);
    }
  }

  /**
   * Load minimum line spacing from general settings
   */
  loadMinLineSpacingFromSettings() {
    // Try to get settings from GeneralSettingsManager
    if (this.genomeBrowser && this.genomeBrowser.generalSettingsManager) {
      const settingsManager = this.genomeBrowser.generalSettingsManager;
      if (settingsManager.getSetting) {
        const minSpacing = settingsManager.getSetting('minLineSpacing', 12);
        if (minSpacing !== this.minLineSpacing) {
          console.log(`🔧 [SequenceUtils] Loading minimum line spacing from settings: ${minSpacing}px`);
          this.setMinimumLineSpacing(minSpacing);
        }
      }
    } else {
      // Fallback: try to get from localStorage
      try {
        const generalSettings = JSON.parse(localStorage.getItem('generalSettings') || '{}');
        if (generalSettings.minLineSpacing && generalSettings.minLineSpacing !== this.minLineSpacing) {
          console.log(
            `🔧 [SequenceUtils] Loading minimum line spacing from localStorage: ${generalSettings.minLineSpacing}px`
          );
          this.setMinimumLineSpacing(generalSettings.minLineSpacing);
        }
      } catch (error) {
        console.warn('⚠️ [SequenceUtils] Could not load minimum line spacing from localStorage:', error);
      }
    }
  }

  /**
   * Load cursor settings from sequence track settings
   */
  loadCursorSettings() {
    const settings = this.getSequenceTrackSettings();
    if (settings.cursorColor) {
      this.cursor.color = settings.cursorColor;
    }
  }

  restoreSequenceHighlight(container = document.getElementById('sequenceContent')) {
    const manualSelection = this.genomeBrowser.currentSequenceSelection;
    if (manualSelection && manualSelection.active !== false) {
      this.restoreManualSelection(manualSelection, container);
    } else {
      this.restoreActiveGeneSequenceHighlight(container);
    }
  }

  /**
   * Restore visible bases from the saved interval, including when only part
   * of the selection is currently rendered by the virtual scroller.
   */
  restoreManualSelection(selectionInfo, container = document.getElementById('sequenceContent')) {
    if (!container || !selectionInfo || selectionInfo.active === false) return;
    if (selectionInfo.chromosome && selectionInfo.chromosome !== this.genomeBrowser.currentChromosome) return;

    const segments = this.getManualSelectionSourceSegments(selectionInfo);
    container.querySelectorAll('.sequence-bases span[data-position]').forEach(base => {
      const position = Number(base.dataset.position);
      const selected = segments.some(({ start, end }) => position >= start && position <= end);
      base.classList.toggle('sequence-selected', selected);
      base.classList.toggle('gene-sequence-selected', selected);
    });
  }

  /**
   * Add search highlight range
   */
  addSearchHighlight(start, end) {
    this.searchHighlights.push({ start, end });
    this.refreshSequenceDisplay();
  }

  /**
   * Clear all search highlights
   */
  clearSearchHighlights() {
    this.searchHighlights = [];
    this.lastHighlightedMatches = [];
    this.refreshSequenceDisplay();
  }

  /**
   * Highlight search matches in the sequence display
   */
  highlightSearchMatches(matches) {
    this.clearSearchHighlights();
    matches.forEach(match => {
      if (match.type === 'sequence') {
        this.searchHighlights.push({
          start: match.position,
          end: match.end - 1,
        });
      }
    });
    this.refreshSequenceDisplay();

    // Store matches for potential scrolling after render
    this.lastHighlightedMatches = matches;
  }

  /**
   * Apply unsaved direct-edit diff highlights to a sequence line.
   */
  applyUnsavedDiffHighlightToLine(basesDiv, lineStartPos, lineLength, chromosome) {
    const spans = this.genomeBrowser.directEditSession?.getDiffSpans?.(chromosome);
    if (!Array.isArray(spans) || !spans.length || !basesDiv) return;
    const baseNodes = basesDiv.querySelectorAll('span[data-position]');
    if (!baseNodes.length) return;

    for (let i = 0; i < baseNodes.length; i++) {
      const node = baseNodes[i];
      const pos1 = Number(node.dataset.position) + 1;
      if (!Number.isInteger(pos1)) continue;
      for (const diff of spans) {
        if (pos1 >= diff.start1 && pos1 <= diff.end1) {
          if (diff.kind === 'insert') node.classList.add('seq-diff-inserted');
          else if (diff.kind === 'replace') node.classList.add('seq-diff-replaced');
          else if (diff.kind === 'delete_anchor') node.classList.add('seq-diff-deleted-anchor');
          if (diff.label) {
            node.title = node.title ? `${node.title} · Unsaved: ${diff.label}` : `Unsaved: ${diff.label}`;
          }
          break;
        }
      }
    }
  }

  /**
   * Apply search highlighting to a specific sequence line
   */
  applySearchHighlightToLine(basesDiv, lineStartPos, lineLength) {
    if (this.searchHighlights.length === 0) return;

    const overlappingHighlights = [];
    let activeRange = null;

    for (let offset = 0; offset < lineLength; offset++) {
      const sourcePosition = this.displayToSourcePosition(lineStartPos + offset, this.genomeBrowser.currentChromosome);
      const isHighlighted = this.searchHighlights.some(highlight => {
        if (highlight.start <= highlight.end) {
          return sourcePosition >= highlight.start && sourcePosition <= highlight.end;
        }
        return sourcePosition >= highlight.start || sourcePosition <= highlight.end;
      });

      if (isHighlighted && !activeRange) {
        activeRange = { relativeStart: offset, relativeEnd: offset };
      } else if (isHighlighted) {
        activeRange.relativeEnd = offset;
      } else if (activeRange) {
        overlappingHighlights.push(activeRange);
        activeRange = null;
      }
    }

    if (activeRange) {
      overlappingHighlights.push(activeRange);
    }

    if (overlappingHighlights.length === 0) return;

    // Apply highlighting by wrapping the highlighted text in spans
    let innerHTML = basesDiv.innerHTML;

    // Apply highlights in reverse order to maintain character positions
    for (let i = overlappingHighlights.length - 1; i >= 0; i--) {
      const highlight = overlappingHighlights[i];

      // Apply highlighting by adding background style to existing spans
      innerHTML = this.addHighlightToHTML(innerHTML, highlight.relativeStart, highlight.relativeEnd);
    }

    basesDiv.innerHTML = innerHTML;
  }

  /**
   * Add highlighting to HTML content at specified positions
   */
  addHighlightToHTML(html, start, end) {
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = html;

    let charCount = 0;
    const walker = document.createTreeWalker(tempDiv, NodeFilter.SHOW_TEXT, null, false);

    const nodesToHighlight = [];
    let node;

    while ((node = walker.nextNode())) {
      const nodeStart = charCount;
      const nodeEnd = charCount + node.textContent.length - 1;

      if (nodeEnd >= start && nodeStart <= end) {
        // This text node overlaps with the highlight range
        const highlightStartInNode = Math.max(0, start - nodeStart);
        const highlightEndInNode = Math.min(node.textContent.length - 1, end - nodeStart);

        nodesToHighlight.push({
          node: node,
          startOffset: highlightStartInNode,
          endOffset: highlightEndInNode,
        });
      }

      charCount += node.textContent.length;
    }

    // Apply highlighting to identified nodes
    nodesToHighlight.forEach(({ node, startOffset, endOffset }) => {
      const parent = node.parentNode;
      const text = node.textContent;

      // Split the text node into three parts if needed
      const beforeText = text.substring(0, startOffset);
      const highlightText = text.substring(startOffset, endOffset + 1);
      const afterText = text.substring(endOffset + 1);

      // Create new nodes
      const fragment = document.createDocumentFragment();

      if (beforeText) {
        fragment.appendChild(document.createTextNode(beforeText));
      }

      if (highlightText) {
        const highlightSpan = document.createElement('span');
        highlightSpan.style.backgroundColor = this.highlightColor;
        highlightSpan.style.borderRadius = '2px';
        highlightSpan.textContent = highlightText;
        fragment.appendChild(highlightSpan);
      }

      if (afterText) {
        fragment.appendChild(document.createTextNode(afterText));
      }

      // Replace the original text node
      parent.replaceChild(fragment, node);
    });

    return tempDiv.innerHTML;
  }

  /**
   * Calculate molecular weight of DNA, RNA, or Protein sequence
   * @param {string} sequence - Sequence to calculate molecular weight for
   * @param {string} [type='auto'] - Sequence type ('dna', 'protein', or 'auto')
   * @returns {number} Molecular weight in Daltons
   */
  calculateMolecularWeight(sequence, type = 'auto') {
    if (
      window.MicrobeGenomicsFunctions &&
      typeof window.MicrobeGenomicsFunctions.calculateMolecularWeight === 'function'
    ) {
      return window.MicrobeGenomicsFunctions.calculateMolecularWeight(sequence, type);
    }

    // Self-contained fallback
    if (!sequence || typeof sequence !== 'string') return 0;
    const cleanSeq = sequence
      .trim()
      .toUpperCase()
      .replace(/[\s\d-]/g, '');
    if (cleanSeq.length === 0) return 0;

    let detectedType = type;
    if (type === 'auto') {
      if (/^[ATGCNU]+$/.test(cleanSeq)) {
        detectedType = 'dna';
      } else {
        detectedType = 'protein';
      }
    }

    if (detectedType === 'dna' || detectedType === 'rna') {
      const weights = { A: 331.2, T: 322.2, G: 347.2, C: 307.2, U: 308.2, N: 327.0 };
      let weight = 0;
      for (const base of cleanSeq) {
        weight += weights[base] || weights.N;
      }
      return weight - (cleanSeq.length - 1) * 18.01;
    } else {
      const weights = {
        A: 71.08,
        R: 156.19,
        N: 114.1,
        D: 115.09,
        C: 103.14,
        E: 129.12,
        Q: 128.13,
        G: 57.05,
        H: 137.14,
        I: 113.16,
        L: 113.16,
        K: 128.17,
        M: 131.2,
        F: 147.18,
        P: 97.12,
        S: 87.08,
        T: 101.11,
        W: 186.21,
        Y: 163.18,
        V: 99.13,
        U: 150.03,
        O: 237.3,
        '*': 0,
        X: 110.0,
      };
      let weight = 0;
      for (const aa of cleanSeq) {
        weight += weights[aa] || weights.X;
      }
      return weight + 18.02;
    }
  }

  /**
   * Refresh the sequence display to apply highlighting
   */
  refreshSequenceDisplay() {
    // Clear the render cache to force re-rendering with highlights
    this.renderCache.clear();

    // Re-render the current sequence
    const currentChr = document.getElementById('chromosomeSelect')?.value;
    if (currentChr && this.genomeBrowser.currentSequence && this.genomeBrowser.currentSequence[currentChr]) {
      this.displayEnhancedSequence(currentChr, this.genomeBrowser.currentSequence[currentChr]);

      // Trigger scroll after render completes if we have highlighted matches
      if (this.lastHighlightedMatches && this.lastHighlightedMatches.length > 0) {
        setTimeout(() => {
          // Notify NavigationManager to handle scrolling
          if (this.genomeBrowser.navigationManager) {
            this.genomeBrowser.navigationManager.scrollToMatchPosition(this.lastHighlightedMatches[0]);
          }
        }, 100); // Small delay to ensure rendering is complete
      }
    }
  }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = SequenceUtils;
}

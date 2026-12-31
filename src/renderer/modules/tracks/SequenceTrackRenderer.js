class SequenceTrackRenderer {
  static createSequenceLineTrack(trackRenderer, chromosome, sequence) {
    const { track, trackContent } = trackRenderer.createTrackBase('sequenceLine', chromosome);
    const viewport = trackRenderer.getCurrentViewport();

    // Get subsequence for current viewport
    const subsequence = trackRenderer.getWrappedSequence(sequence, viewport.start, viewport.end, chromosome);

    // Get track settings for sequence line track
    const settings = trackRenderer.getTrackSettings('sequenceLine');
    console.log('🔧 [createSequenceLineTrack] Using settings:', settings);

    // Create single-line sequence display with settings
    const seqDisplay = trackRenderer.createSequenceDisplay(subsequence, viewport, settings);
    seqDisplay.addEventListener('contextmenu', event => {
      const browser = trackRenderer.genomeBrowser;
      const editor = browser.directEditorController;
      const bounds = seqDisplay.getBoundingClientRect();
      if (!editor || !bounds.width || browser.currentChromosome !== chromosome || !sequence.length) return;
      event.preventDefault();
      event.stopPropagation();
      const cells = subsequence.length;
      const position =
        (viewport.start +
          Math.max(0, Math.min(cells - 1, Math.floor(((event.clientX - bounds.left) * cells) / bounds.width)))) %
        sequence.length;
      const focus = () => {
        browser.uiManager?.showPanel?.('sequenceDisplaySection');
        browser.sequenceUtils?.setCursorPosition?.(position);
        browser.sequenceUtils?.scrollToPosition?.(position);
        document.getElementById('sequenceContent')?.focus();
      };
      const items = [{ label: editor._t('Open in sequence panel'), action: focus }];
      if (bounds.width >= cells) {
        const selection = editor._getActiveSelectionForEdit();
        if (!selection) browser.sequenceUtils?.setCursorPosition?.(position);
        items.push(...editor._buildBaseContextItems({ position0: position, selection }));
      }
      editor._showContextMenu(event, items);
    });
    trackContent.appendChild(seqDisplay);

    // Restore header state if it was previously hidden
    console.log('🔧 [TrackRenderer] Restoring header state for sequence-line track');
    trackRenderer.restoreHeaderState(track, 'sequence-line');

    return track;
  }

  /**
   * Create high-performance Canvas-based sequence display
   */
  static createSequenceDisplay(trackRenderer, subsequence, viewport, settings = {}) {
    // Create container for Canvas renderer
    const seqDisplay = document.createElement('div');
    seqDisplay.className = 'sequence-single-line sequence-canvas-container';
    seqDisplay.style.cssText = `
            position: relative;
            min-height: 20px;
            height: auto;
            max-height: ${settings.maxHeight || 50}px;
            overflow: hidden;
            width: 100%;
        `;

    // Generate unique ID for this track instance
    const trackId = `sequence-track-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    seqDisplay.setAttribute('data-track-id', trackId);

    console.log('🎨 [TrackRenderer] Creating Canvas-based sequence display:', {
      subsequenceLength: subsequence.length,
      viewport: viewport,
      trackId: trackId,
    });

    // Check if CanvasSequenceRenderer is available
    if (typeof CanvasSequenceRenderer === 'undefined') {
      console.warn('⚠️ [TrackRenderer] CanvasSequenceRenderer not available, falling back to DOM rendering');
      return trackRenderer.createSequenceDisplayFallback(subsequence, viewport);
    }

    // Create Canvas renderer with settings-based options
    const canvasOptions = {
      fontSize: settings.fontSize || 14,
      fontFamily: settings.fontFamily || 'Courier New, monospace',
      fontWeight: 'bold',
      backgroundColor: 'transparent',
      adaptiveHeight: settings.adaptiveHeight !== false,
      minHeight: 20,
      maxHeight: settings.maxHeight || 50,
      padding: 2,
      // Protein translation options
      showProteinTranslation: settings.showProteinTranslation || false,
      proteinTranslationMode: settings.proteinTranslationMode || 'all_frames',
      proteinFramesToShow: settings.proteinFramesToShow || [1, 2, 3],
      proteinFontSize: settings.proteinFontSize || 12,
    };

    try {
      const canvasRenderer = new CanvasSequenceRenderer(
        seqDisplay,
        subsequence,
        viewport,
        canvasOptions,
        trackRenderer.genomeBrowser
      );

      // Store renderer for cleanup and updates
      trackRenderer.canvasRenderers.set(trackId, canvasRenderer);

      // Update parent track content height after renderer is ready
      setTimeout(() => {
        trackRenderer.updateSequenceTrackHeight(seqDisplay, canvasRenderer.canvasHeight);
      }, 100);

      console.log('✅ [TrackRenderer] Canvas sequence renderer created successfully');

      return seqDisplay;
    } catch (error) {
      console.error('❌ [TrackRenderer] Failed to create Canvas renderer:', error);
      // Fall back to DOM rendering if Canvas fails
      return trackRenderer.createSequenceDisplayFallback(subsequence, viewport);
    }
  }

  /**
   * Fallback DOM-based sequence display for compatibility
   */
  static createSequenceDisplayFallback(trackRenderer, subsequence, viewport) {
    console.log('🔄 [TrackRenderer] Using DOM fallback for sequence display');

    const seqDisplay = document.createElement('div');
    seqDisplay.className = 'sequence-single-line sequence-dom-fallback';
    seqDisplay.style.cssText = `
            position: relative;
            min-height: 20px;
            height: auto;
            max-height: 50px;
            overflow: hidden;
            width: 100%;
            white-space: nowrap;
        `;

    // Simplified DOM rendering with basic adaptive sizing

    const adaptiveHeight = Math.max(20, 14 * 1.4);
    seqDisplay.style.height = `${adaptiveHeight}px`;

    // Create sequence bases with basic positioning
    for (let i = 0; i < subsequence.length; i++) {
      const baseElement = trackRenderer.createBaseElement(subsequence[i], i, viewport, 14, 9.5);
      seqDisplay.appendChild(baseElement);
    }

    // Apply basic adaptive sizing
    setTimeout(() => {
      trackRenderer.adjustSequenceDisplay(seqDisplay, subsequence, viewport);
    }, 100);

    return seqDisplay;
  }

  /**
   * Adjust sequence display after DOM is rendered
   */
  static adjustSequenceDisplay(seqDisplay, subsequence, viewport) {
    if (!seqDisplay.parentElement) return;

    // Get actual container width
    const containerWidth = seqDisplay.parentElement.getBoundingClientRect().width || 800;
    const sequenceLength = viewport.end - viewport.start;

    // Measure actual character width for accurate calculation
    const measurements = [];
    const charCounts = [16, 32, 64]; // Use different character counts for validation

    charCounts.forEach(count => {
      const testElement = document.createElement('span');
      testElement.textContent = 'ATCG'.repeat(count / 4);
      testElement.style.cssText = `
                font-family: 'Courier New', monospace;
                font-size: 14px;
                font-weight: 600;
                visibility: hidden;
                position: absolute;
                white-space: nowrap;
                letter-spacing: 1px;
            `;
      document.body.appendChild(testElement);
      const totalWidth = testElement.offsetWidth;
      const charWidth = totalWidth / count;
      document.body.removeChild(testElement);

      if (charWidth > 0) {
        measurements.push(charWidth);
      }
    });

    // Calculate average and use most consistent measurement
    const average = measurements.reduce((a, b) => a + b, 0) / measurements.length;
    const mostConsistent = measurements.reduce((prev, current) =>
      Math.abs(current - average) < Math.abs(prev - average) ? current : prev
    );

    const measuredCharWidth = mostConsistent > 0 ? mostConsistent : 9.5;

    // Use measured width or fallback
    const charWidth = measuredCharWidth > 0 ? measuredCharWidth : 9.5;
    // FIX: Don't add extra spacing - letter-spacing is already included in measurement
    const effectiveCharWidth = charWidth; // Remove +1 extra spacing

    // Recalculate with actual dimensions and measured character width - ADAPTIVE
    const maxFontSize = 20; // Increased max for better visibility
    const minFontSize = 6; // Increased min for readability
    const availableWidth = containerWidth; // FIX: Use 100% of container width
    const maxCharWidth = availableWidth / sequenceLength;

    let fontSize = maxFontSize;
    let estimatedCharWidth = fontSize * 0.6;

    // More sophisticated adaptive sizing with finer control
    while (estimatedCharWidth > maxCharWidth && fontSize > minFontSize) {
      fontSize -= 0.25; // Smaller increments for finer control
      estimatedCharWidth = fontSize * 0.6;
    }

    const finalFontSize = Math.max(minFontSize, Math.min(maxFontSize, fontSize));
    const finalCharWidth = availableWidth / sequenceLength;

    // Update container height based on final font size
    const adaptiveHeight = Math.max(20, finalFontSize * 1.4);
    seqDisplay.style.height = `${adaptiveHeight}px`;

    console.log('🔧 [TrackRenderer] Adjusted sequence display:', {
      containerWidth,
      sequenceLength,
      charWidth,
      effectiveCharWidth,
      finalFontSize,
      finalCharWidth,
      measurements: measurements.map(m => m.toFixed(3)),
      average: average.toFixed(3),
      selectedWidth: measuredCharWidth.toFixed(3),
    });

    // FIX: Update all base elements with percentage-based positioning for exact fit
    const baseElements = seqDisplay.querySelectorAll('.sequence-base-inline');
    const totalSequenceLength = baseElements.length;
    const exactCharWidth = 100 / totalSequenceLength; // Use percentage

    baseElements.forEach((element, index) => {
      const leftPosition = index * exactCharWidth;
      element.style.left = `${leftPosition}%`;
      element.style.width = `${exactCharWidth}%`;
      element.style.fontSize = `${finalFontSize}px`;
      element.style.boxSizing = 'border-box';
    });
  }

  /**
   * Create reference sequence visualization above reads (fixed position like coverage)
   * Using Single-line sequence track renderer for better performance and display quality
   */
  static createReferenceVisualization(trackRenderer, trackContent, viewport, referenceHeight, settings) {
    if (settings.showReference === false) return 0;

    console.log(
      `🔍 [createReferenceVisualization] Creating reference for viewport: ${viewport.start}-${viewport.end}, height: ${referenceHeight}`
    );

    // Get reference sequence from genome browser
    const referenceSequence = trackRenderer.getReferenceSequence(viewport.start, viewport.end);
    console.log(
      `🔍 [createReferenceVisualization] Got reference sequence: ${referenceSequence ? referenceSequence.length + ' bases' : 'null'}`
    );

    // Check if coverage exists to position reference below it
    const coverageElement = trackContent.querySelector('.coverage-visualization');
    const coverageHeight = coverageElement ? parseInt(coverageElement.style.height) || 0 : 0;

    // Create reference container (fixed position like coverage)
    const referenceContainer = document.createElement('div');
    referenceContainer.className = 'reference-sequence-visualization';
    referenceContainer.style.cssText = `
            position: absolute;
            top: ${coverageHeight}px;
            left: 0;
            right: 0;
            height: ${referenceHeight}px;
            background: linear-gradient(to bottom, #f1f3f4 0%, #e8eaed 100%);
            border-bottom: 1px solid #dadce0;
            margin-bottom: 0;
            z-index: 2;
            overflow: hidden;
        `;

    if (!referenceSequence) {
      console.warn(`🔍 [createReferenceVisualization] No reference sequence available, creating placeholder`);

      // Create placeholder text when no reference sequence is available
      // Do not create placeholder text when no reference sequence is available
      // Just return early to collapse the section
      console.warn(`🔍 [createReferenceVisualization] No reference sequence available, skipping (clean view)`);
      return 0; // Return 0 height
    } else {
      // The reference band switches between letters and color blocks using the
      // SAME unified rule as the reads (see shouldShowSequences /
      // CanvasSequenceRenderer.render): letters iff forceSequences OR a base is
      // wide enough, gated by showSequences. Those flags are stable (not
      // zoom-dependent), so we pass them through and let CanvasSequenceRenderer
      // apply the per-base-width test from its own measured width at render
      // time - which keeps it in lockstep with the reads across resizes.
      const referenceDisplay = trackRenderer.createReferenceSequenceDisplay(
        referenceSequence,
        viewport,
        referenceHeight,
        settings
      );
      referenceContainer.appendChild(referenceDisplay);
    }

    trackRenderer.setupReferenceSequenceSelection(referenceContainer, viewport);
    trackContent.appendChild(referenceContainer);

    return referenceHeight;
  }

  /**
   * Allow direct drag selection of a partial sequence in the reads reference band.
   */
  static setupReferenceSequenceSelection(trackRenderer, referenceContainer, viewport) {
    const range = viewport.end - viewport.start;
    if (range <= 0) return;

    referenceContainer.classList.add('reference-sequence-selectable');
    referenceContainer.title = 'Drag to select part of the reference sequence';

    const getPosition = clientX => {
      const rect = referenceContainer.getBoundingClientRect();
      if (rect.width <= 0) return viewport.start;

      const relativeX = Math.min(Math.max(clientX - rect.left, 0), rect.width);
      const offset = Math.min(Math.floor((relativeX / rect.width) * range), range - 1);
      return viewport.start + offset;
    };

    const updateIndicator = (indicator, start, end) => {
      const selectionStart = Math.min(start, end);
      const selectionEnd = Math.max(start, end);
      const left = ((selectionStart - viewport.start) / range) * 100;
      const right = ((selectionEnd - viewport.start + 1) / range) * 100;

      indicator.style.left = `${left}%`;
      indicator.style.width = `${Math.max(0, right - left)}%`;
    };

    referenceContainer.addEventListener('mousedown', e => {
      if (e.button !== 0) return;

      e.preventDefault();
      e.stopPropagation();

      trackRenderer.genomeBrowser.clearSequenceSelection();

      const indicator = document.createElement('div');
      indicator.className = 'reads-reference-selection';
      referenceContainer.appendChild(indicator);

      const selectionStart = getPosition(e.clientX);
      let selectionEnd = selectionStart;
      updateIndicator(indicator, selectionStart, selectionEnd);

      const handleMouseMove = moveEvent => {
        selectionEnd = getPosition(moveEvent.clientX);
        updateIndicator(indicator, selectionStart, selectionEnd);
      };

      const handleMouseUp = upEvent => {
        selectionEnd = getPosition(upEvent.clientX);
        updateIndicator(indicator, selectionStart, selectionEnd);
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
        trackRenderer.applyReferenceSequenceSelection(
          Math.min(selectionStart, selectionEnd),
          Math.max(selectionStart, selectionEnd),
          { clearExisting: false }
        );
      };

      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    });
  }

  /**
   * Publish a reads-reference selection through the shared sequence selection state.
   */
  static applyReferenceSequenceSelection(trackRenderer, start, end, options = {}) {
    if (options.clearExisting !== false) {
      trackRenderer.genomeBrowser.clearSequenceSelection();
    }

    const selection = trackRenderer.createManualSelectionFromDisplayRange(start, end, 'aligned-reads-reference');
    trackRenderer.genomeBrowser.currentSequenceSelection = selection;
    trackRenderer.genomeBrowser.sequenceSelection = { ...selection };

    trackRenderer.highlightSelectedRegion(selection.start, selection.end, selection.segments);
    trackRenderer.genomeBrowser.updateCopyButtonState();

    const rangeLabel = trackRenderer.formatManualSelectionRange(selection);
    const statusMessage = `🔵 Aligned Reads Reference Selection: ${selection.chromosome}:${rangeLabel} (${selection.length.toLocaleString()} bp)`;
    if (trackRenderer.genomeBrowser.uiManager) {
      trackRenderer.genomeBrowser.uiManager.updateStatus(statusMessage, {
        highlight: true,
        color: '#3b82f6',
        duration: 4000,
        restore: true,
      });
    } else {
      const statusElement = document.getElementById('statusText');
      if (statusElement) statusElement.textContent = statusMessage;
    }
  }

  /**
   * Create reference sequence display using the shared CanvasSequenceRenderer.
   *
   * Passes the reads track's own sequence-display flags (showSequences ->
   * lettersAllowed, forceSequences -> forceLetters) plus the unified per-base
   * width threshold, so the reference band flips between letters and color
   * blocks at the exact same zoom as the reads themselves.
   */
  static createReferenceSequenceDisplay(
    trackRenderer,
    letterMinPxPerBp,
    subsequence,
    viewport,
    referenceHeight,
    settings
  ) {
    console.log(
      `🔍 [createReferenceSequenceDisplay] Creating high-quality reference display for ${subsequence.length} bases`
    );

    // Create container for the reference sequence display
    const seqDisplay = document.createElement('div');
    seqDisplay.className = 'reference-sequence-display reference-canvas-container';
    seqDisplay.style.cssText = `
            position: relative;
            width: 100%;
            height: 100%;
            overflow: hidden;
        `;

    // Generate unique ID for this reference display instance
    const displayId = `reference-display-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    seqDisplay.setAttribute('data-display-id', displayId);

    // Check if CanvasSequenceRenderer is available
    if (typeof CanvasSequenceRenderer === 'undefined') {
      console.warn(
        '⚠️ [createReferenceSequenceDisplay] CanvasSequenceRenderer not available, falling back to DOM rendering'
      );
      return trackRenderer.createReferenceSequenceDisplayFallback(subsequence, viewport, referenceHeight);
    }

    // Create Canvas renderer with optimized options for reference display
    const canvasOptions = {
      fontSize: 12, // Slightly smaller for reference
      fontFamily: 'Courier New, monospace',
      fontWeight: 'bold',
      backgroundColor: 'transparent',
      adaptiveHeight: true,
      minHeight: referenceHeight,
      maxHeight: referenceHeight,
      padding: 1, // Minimal padding for reference
      // Unified letters-vs-blocks behavior, mirroring the reads' own toggles so
      // the reference band and the reads switch at the same zoom.
      lettersAllowed: settings.showSequences !== false,
      forceLetters: settings.forceSequences || false,
      letterMinPxPerBase: letterMinPxPerBp,
    };

    try {
      const canvasRenderer = new CanvasSequenceRenderer(seqDisplay, subsequence, viewport, canvasOptions);

      // Store renderer for cleanup and updates (use WeakMap to avoid circular references)
      if (!trackRenderer.referenceCanvasRenderers) {
        trackRenderer.referenceCanvasRenderers = new Map();
      }
      trackRenderer.referenceCanvasRenderers.set(displayId, canvasRenderer);

      console.log('✅ [createReferenceSequenceDisplay] Canvas reference renderer created successfully');

      return seqDisplay;
    } catch (error) {
      console.error('❌ [createReferenceSequenceDisplay] Failed to create Canvas renderer:', error);
      // Fall back to DOM rendering if Canvas fails
      return trackRenderer.createReferenceSequenceDisplayFallback(subsequence, viewport, referenceHeight);
    }
  }

  /**
   * Fallback DOM-based reference sequence display for compatibility
   */
  static createReferenceSequenceDisplayFallback(trackRenderer, subsequence, viewport, referenceHeight) {
    console.log('🔄 [createReferenceSequenceDisplayFallback] Using DOM fallback for reference display');

    const seqDisplay = document.createElement('div');
    seqDisplay.className = 'reference-sequence-display reference-dom-fallback';
    seqDisplay.style.cssText = `
            position: relative;
            width: 100%;
            height: 100%;
            overflow: hidden;
            white-space: nowrap;
            display: flex;
            align-items: center;
        `;

    // Use simplified DOM rendering with adaptive sizing
    const sequenceLength = subsequence.length;

    // Create sequence bases with positioning
    for (let i = 0; i < subsequence.length; i++) {
      const baseElement = trackRenderer.createReferenceBaseElement(
        subsequence[i],
        i,
        viewport,
        sequenceLength,
        referenceHeight
      );
      seqDisplay.appendChild(baseElement);
    }

    // Apply adaptive sizing after DOM is rendered
    setTimeout(() => {
      trackRenderer.adjustReferenceSequenceDisplay(seqDisplay, subsequence, viewport, referenceHeight);
    }, 50);

    return seqDisplay;
  }

  /**
   * Create individual base element for reference sequence
   */
  static createReferenceBaseElement(trackRenderer, base, index, viewport, sequenceLength, height) {
    const baseElement = document.createElement('span');
    baseElement.className = `base-${base.toLowerCase()} reference-base-inline`;
    baseElement.textContent = base;

    // Calculate exact positioning to fill entire container
    const exactCharWidth = 100 / sequenceLength; // Use percentage-based width
    const leftPosition = index * exactCharWidth;

    baseElement.style.cssText = `
            position: absolute;
            left: ${leftPosition}%;
            width: ${exactCharWidth}%;
            height: 100%;
            font-size: 12px;
            font-family: 'Courier New', monospace;
            font-weight: bold;
            color: ${trackRenderer.getBaseColor(base)};
            display: flex;
            align-items: center;
            justify-content: center;
            box-sizing: border-box;
        `;

    // Add tooltip with position info
    // Source positions are 0-based; user-facing coordinates are 1-based.
    const circularSequenceLength = trackRenderer.getSequenceLength();
    const position =
      trackRenderer.isCircularModeEnabled() && circularSequenceLength > 0
        ? trackRenderer.normalizeCircularPosition(viewport.start + index, circularSequenceLength)
        : viewport.start + index;
    baseElement.title = `Position: ${position + 1}, Base: ${base}`;

    return baseElement;
  }

  /**
   * Adjust reference sequence display after DOM is rendered
   */
  static adjustReferenceSequenceDisplay(seqDisplay, subsequence, viewport, height) {
    if (!seqDisplay.parentElement) return;

    // Get actual container width
    const containerWidth = seqDisplay.parentElement.getBoundingClientRect().width || 800;
    const sequenceLength = subsequence.length;

    // Calculate optimal font size for reference display
    const availableWidth = containerWidth;
    const maxCharWidth = availableWidth / sequenceLength;

    // Reference sequence should be slightly smaller than main sequence
    const maxFontSize = Math.min(height * 0.7, 14); // 70% of height, max 14px
    const minFontSize = 6;

    let fontSize = maxFontSize;
    let estimatedCharWidth = fontSize * 0.6;

    // Adjust font size to fit
    while (estimatedCharWidth > maxCharWidth && fontSize > minFontSize) {
      fontSize -= 0.25;
      estimatedCharWidth = fontSize * 0.6;
    }

    const finalFontSize = Math.max(minFontSize, Math.min(maxFontSize, fontSize));

    console.log('🔧 [adjustReferenceSequenceDisplay] Adjusted reference display:', {
      containerWidth,
      sequenceLength,
      finalFontSize,
      maxCharWidth: maxCharWidth.toFixed(2),
    });

    // Update all base elements with new font size
    const baseElements = seqDisplay.querySelectorAll('.reference-base-inline');
    const exactCharWidth = 100 / baseElements.length;

    baseElements.forEach((element, index) => {
      const leftPosition = index * exactCharWidth;
      element.style.left = `${leftPosition}%`;
      element.style.width = `${exactCharWidth}%`;
      element.style.fontSize = `${finalFontSize}px`;
    });
  }

  /**
   * Get base color for reference sequence display
   */

  /**
   * Create sequence visualization for Genes & Features track
   * Positioned between secondary ruler and gene elements
   */
  static createGenesSequenceVisualization(trackRenderer, trackContent, viewport, sequenceHeight, settings) {
    console.log(
      `🧬 [createGenesSequenceVisualization] Creating sequence display for genes track: ${viewport.start}-${viewport.end}, height: ${sequenceHeight}`
    );

    // Get reference sequence from genome browser
    const referenceSequence = trackRenderer.getReferenceSequence(viewport.start, viewport.end);
    console.log(
      `🧬 [createGenesSequenceVisualization] Got reference sequence: ${referenceSequence ? referenceSequence.length + ' bases' : 'null'}`
    );

    // Check if detailed ruler exists to position sequence below it
    const detailedRulerElement = trackContent.querySelector('.detailed-ruler-container');
    let topOffset = 0;
    if (detailedRulerElement) {
      const rulerHeight = parseInt(getComputedStyle(detailedRulerElement).height) || 35;
      topOffset = rulerHeight;
    }

    // Create sequence container
    const sequenceContainer = document.createElement('div');
    sequenceContainer.className = 'genes-sequence-visualization';
    sequenceContainer.style.cssText = `
            position: absolute;
            top: ${topOffset}px;
            left: 0;
            right: 0;
            height: ${sequenceHeight}px;
            background: linear-gradient(to bottom, #f8f9fa 0%, #e9ecef 100%);
            border-bottom: 1px solid #ced4da;
            margin-bottom: 2px;
            z-index: 5;
            overflow: hidden;
        `;

    if (!referenceSequence) {
      console.warn(`🧬 [createGenesSequenceVisualization] No reference sequence available, creating placeholder`);

      // Create placeholder text when no reference sequence is available
      // Do not create placeholder text when no reference sequence is available
      console.warn(`🧬 [createGenesSequenceVisualization] No reference sequence available, skipping (clean view)`);
      return 0; // Return 0 height
    } else {
      // Use the same high-quality renderer as Single-line sequence track
      const sequenceDisplay = trackRenderer.createReferenceSequenceDisplay(
        referenceSequence,
        viewport,
        sequenceHeight,
        settings
      );
      sequenceContainer.appendChild(sequenceDisplay);
    }

    trackContent.appendChild(sequenceContainer);

    console.log(
      `✅ [createGenesSequenceVisualization] Genes sequence visualization created with height: ${sequenceHeight}px`
    );

    return sequenceHeight;
  }

  /**
   * Render reference sequence text in SVG
   */
  static renderReferenceSequenceInSVG(trackRenderer, svg, referenceSequence, viewport, height, settings) {
    console.log(
      `🔍 [renderReferenceSequenceInSVG] Rendering ${referenceSequence.length} bases, viewport: ${viewport.start}-${viewport.end}`
    );

    // Calculate optimal font size based on available space for each base
    const availableWidth = 100; // SVG viewBox width
    const availableHeight = height;

    // Calculate space per base and determine optimal font size
    const spacePerBase = availableWidth / referenceSequence.length;

    // Font size calculation: balance between height constraint and width constraint
    const heightBasedFontSize = availableHeight * 0.6; // 60% of available height
    const widthBasedFontSize = spacePerBase * 0.8; // 80% of available width per base

    // Use the smaller of the two constraints, with reasonable min/max limits
    const optimalFontSize = Math.min(
      heightBasedFontSize,
      widthBasedFontSize,
      14 // max font size
    );
    const fontSize = Math.max(optimalFontSize, 4); // min font size

    // Determine if font is readable (not too small)
    const isReadable = fontSize >= 6;

    console.log(
      `🔍 [renderReferenceSequenceInSVG] spacePerBase: ${spacePerBase.toFixed(2)}, fontSize: ${fontSize.toFixed(1)}, isReadable: ${isReadable}`
    );

    if (isReadable) {
      // Font is readable - show actual sequence bases
      if (spacePerBase >= 8) {
        // Enough space per base - show all bases
        console.log(`🔍 [renderReferenceSequenceInSVG] Showing all ${referenceSequence.length} bases`);
        for (let i = 0; i < referenceSequence.length; i++) {
          const base = referenceSequence[i];
          const x = ((i + 0.5) / referenceSequence.length) * 100; // Center each base
          trackRenderer.createBaseElement(svg, base, x, height / 2, fontSize, settings);
        }
      } else {
        // Limited space - show sampled bases with intelligent spacing
        const minSpacePerBase = 6; // Minimum 6px per base for visibility
        const maxBases = Math.max(1, Math.floor(availableWidth / minSpacePerBase));
        const sampleStep = Math.ceil(referenceSequence.length / maxBases);
        console.log(
          `🔍 [renderReferenceSequenceInSVG] Showing sampled bases: ${maxBases} of ${referenceSequence.length} (step: ${sampleStep})`
        );

        for (let i = 0; i < referenceSequence.length && Math.floor(i / sampleStep) < maxBases; i += sampleStep) {
          const base = referenceSequence[i];
          const sampleIndex = Math.floor(i / sampleStep);
          const x = ((sampleIndex + 0.5) / maxBases) * 100;
          trackRenderer.createBaseElement(svg, base, x, height / 2, fontSize, settings);
        }
      }
    } else {
      // Font too small to be readable - show background pattern only
      console.log(
        `🔍 [renderReferenceSequenceInSVG] Font too small (${fontSize.toFixed(1)}px), showing background pattern`
      );

      // Create subtle background pattern to indicate reference sequence presence
      const backgroundRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      backgroundRect.setAttribute('x', '0');
      backgroundRect.setAttribute('y', '0');
      backgroundRect.setAttribute('width', '100');
      backgroundRect.setAttribute('height', height);
      backgroundRect.setAttribute('fill', 'var(--canvas-surface, #f8f9fa)');
      backgroundRect.setAttribute('stroke', 'var(--canvas-border, #dee2e6)');
      backgroundRect.setAttribute('stroke-width', '0.5');
      svg.appendChild(backgroundRect);

      // Add subtle pattern to indicate this is reference sequence area
      const pattern = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
      const patternDef = document.createElementNS('http://www.w3.org/2000/svg', 'pattern');
      patternDef.setAttribute('id', 'refPattern');
      patternDef.setAttribute('x', '0');
      patternDef.setAttribute('y', '0');
      patternDef.setAttribute('width', '4');
      patternDef.setAttribute('height', '4');
      patternDef.setAttribute('patternUnits', 'userSpaceOnUse');

      const patternRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      patternRect.setAttribute('width', '2');
      patternRect.setAttribute('height', '2');
      patternRect.setAttribute('fill', '#e9ecef');

      patternDef.appendChild(patternRect);
      pattern.appendChild(patternDef);
      svg.appendChild(pattern);

      const patternOverlay = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      patternOverlay.setAttribute('x', '0');
      patternOverlay.setAttribute('y', '0');
      patternOverlay.setAttribute('width', '100');
      patternOverlay.setAttribute('height', height);
      patternOverlay.setAttribute('fill', 'url(#refPattern)');
      svg.appendChild(patternOverlay);
    }
  }

  /**
   * Create a single base element for reference sequence display with optimal positioning
   */
  static createBaseElement(trackRenderer, svg, base, x, y, fontSize, settings) {
    const textElement = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    textElement.setAttribute('x', x);
    textElement.setAttribute('y', y);
    textElement.setAttribute('font-size', `${fontSize}px`);
    textElement.setAttribute('font-family', settings.referenceFontFamily || 'Monaco, "Courier New", monospace');
    textElement.setAttribute('font-weight', '600'); // Slightly bold for better visibility
    textElement.setAttribute('text-anchor', 'middle');
    textElement.setAttribute('dominant-baseline', 'central');
    textElement.setAttribute('fill', trackRenderer.getBaseColor(base));
    textElement.textContent = base.toUpperCase();

    svg.appendChild(textElement);
  }

  /**
   * Get color for DNA base - using standard biochemical color scheme
   */

  /**
   * Create reference sequence visualization between coverage and reads
   */
  static createReferenceSequenceVisualization(
    trackRenderer,
    trackContent,
    chromosome,
    viewport,
    referenceHeight,
    coverageHeight,
    settings
  ) {
    // Get reference sequence for current viewport
    const sequence = trackRenderer.getReferenceSequence(viewport.start, viewport.end, chromosome);
    if (!sequence || sequence.length === 0) {
      console.warn('No reference sequence available for viewport:', viewport);
      return;
    }

    // Calculate how many bases can fit in the current view
    // Use the viewport width calculation that matches the main tracks
    const containerWidth =
      trackRenderer.getCurrentViewport().pixelWidth ||
      trackContent.getBoundingClientRect().width ||
      trackContent.offsetWidth ||
      800;

    // Create reference container
    const referenceContainer = document.createElement('div');
    referenceContainer.className = 'reference-sequence-visualization';
    referenceContainer.style.cssText = `
            position: absolute;
            top: ${coverageHeight}px;
            left: 0;
            width: ${containerWidth}px;
            height: ${referenceHeight}px;
            background: linear-gradient(to bottom, #f0f8ff 0%, #e6f3ff 100%);
            border-bottom: 1px solid #b3d9ff;
            border-top: 1px solid #b3d9ff;
            overflow: hidden;
            z-index: 2;
            font-family: 'Courier New', 'Monaco', 'Consolas', monospace;
        `;
    const viewRange = viewport.end - viewport.start;
    const basesPerPixel = viewRange / containerWidth;

    // Determine display mode based on zoom level
    if (basesPerPixel <= 1) {
      // High zoom - show individual bases
      trackRenderer.renderIndividualBases(referenceContainer, sequence, viewport, referenceHeight, containerWidth);
    } else if (basesPerPixel <= 10) {
      // Medium zoom - show bases with reduced detail
      trackRenderer.renderReducedBases(referenceContainer, sequence, viewport, referenceHeight, containerWidth);
    } else {
      // Low zoom - show summary information
      trackRenderer.renderSequenceSummary(referenceContainer, sequence, viewport, referenceHeight);
    }

    // Add position labels
    trackRenderer.addReferencePositionLabels(referenceContainer, viewport, referenceHeight);

    trackContent.appendChild(referenceContainer);

    console.log(
      `🧬 Reference sequence visualization created: ${sequence.length} bases, zoom level: ${basesPerPixel.toFixed(2)} bp/px`
    );
  }

  /**
   * Render individual bases for high zoom levels
   */
  static renderIndividualBases(trackRenderer, container, sequence, viewport, height, containerWidth) {
    const basesContainer = document.createElement('div');
    basesContainer.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            height: 100%;
            display: flex;
            align-items: center;
            padding: 0 2px;
            box-sizing: border-box;
        `;

    const baseWidth = containerWidth / sequence.length;
    const fontSize = Math.min(12, Math.max(8, baseWidth * 0.8));

    for (let i = 0; i < sequence.length; i++) {
      const base = sequence[i].toUpperCase();
      const baseElement = document.createElement('div');
      baseElement.textContent = base;
      baseElement.style.cssText = `
                width: ${baseWidth}px;
                height: ${height - 4}px;
                display: flex;
                align-items: center;
                justify-content: center;
                font-size: ${fontSize}px;
                font-weight: bold;
                color: ${trackRenderer.getBaseColor(base)};
                background: ${trackRenderer.getBaseBackground(base)};
                border: 1px solid rgba(0,0,0,0.1);
                box-sizing: border-box;
                text-align: center;
                line-height: 1;
                flex-shrink: 0;
            `;
      basesContainer.appendChild(baseElement);
    }

    container.appendChild(basesContainer);
  }

  /**
   * Render bases with reduced detail for medium zoom levels
   */
  static renderReducedBases(trackRenderer, container, sequence, viewport, height, containerWidth) {
    const basesContainer = document.createElement('div');
    basesContainer.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            height: 100%;
            display: flex;
            align-items: center;
            padding: 0 2px;
            box-sizing: border-box;
        `;

    // Group bases into chunks for better visibility
    const chunkSize = Math.max(1, Math.floor(sequence.length / 100));
    const chunks = [];

    for (let i = 0; i < sequence.length; i += chunkSize) {
      const chunk = sequence.substring(i, Math.min(i + chunkSize, sequence.length));
      chunks.push(chunk);
    }

    const chunkWidth = containerWidth / chunks.length;

    chunks.forEach((chunk, index) => {
      const chunkElement = document.createElement('div');
      const dominantBase = trackRenderer.getDominantBase(chunk);
      chunkElement.textContent = dominantBase;
      chunkElement.style.cssText = `
                width: ${chunkWidth}px;
                height: ${height - 4}px;
                display: flex;
                align-items: center;
                justify-content: center;
                font-size: 10px;
                font-weight: bold;
                color: ${trackRenderer.getBaseColor(dominantBase)};
                background: ${trackRenderer.getBaseBackground(dominantBase)};
                border: 1px solid rgba(0,0,0,0.1);
                box-sizing: border-box;
                flex-shrink: 0;
            `;
      basesContainer.appendChild(chunkElement);
    });

    container.appendChild(basesContainer);
  }

  /**
   * Render sequence summary for low zoom levels
   */
  static renderSequenceSummary(trackRenderer, container, sequence, viewport, height) {
    const summaryDiv = document.createElement('div');
    const gcContent = trackRenderer.calculateGCContent(sequence);
    const length = sequence.length;

    summaryDiv.className = 'sequence-summary-badge';
    summaryDiv.style.cssText = `
            position: absolute;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            background: color-mix(in srgb, var(--canvas-surface, #ffffff) 92%, transparent);
            border: 1px solid var(--canvas-border, transparent);
            padding: 2px 8px;
            border-radius: 4px;
            font-size: 10px;
            font-weight: 600;
            color: var(--canvas-text, #495057);
            text-align: center;
            box-shadow: 0 1px 3px rgba(0,0,0,0.12);
        `;
    summaryDiv.textContent = `${length.toLocaleString()} bp | GC: ${gcContent.toFixed(1)}%`;

    container.appendChild(summaryDiv);
  }

  /**
   * Add position labels to reference sequence
   */
  static addReferencePositionLabels(container, viewport, height) {
    const labelsDiv = document.createElement('div');
    labelsDiv.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            height: 10px;
            font-size: 8px;
            color: #6c757d;
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 0 2px;
            pointer-events: none;
        `;

    const startLabel = document.createElement('span');
    startLabel.textContent = viewport.start.toLocaleString();
    const endLabel = document.createElement('span');
    endLabel.textContent = viewport.end.toLocaleString();

    labelsDiv.appendChild(startLabel);
    labelsDiv.appendChild(endLabel);

    container.appendChild(labelsDiv);
  }

  /**
   * Get color for DNA base
   */
  static getBaseColor(base) {
    const colors = {
      A: 'var(--canvas-a, #e74c3c)',
      T: 'var(--canvas-t, #3498db)',
      G: 'var(--canvas-g, #2ecc71)',
      C: 'var(--canvas-c, #f39c12)',
      N: 'var(--canvas-muted, #95a5a6)',
    };
    return colors[base] || 'var(--canvas-muted, #95a5a6)';
  }

  /**
   * Get background color for DNA base
   */
  static getBaseBackground(base) {
    const backgrounds = {
      A: 'rgba(231, 76, 60, 0.1)',
      T: 'rgba(52, 152, 219, 0.1)',
      G: 'rgba(46, 204, 113, 0.1)',
      C: 'rgba(243, 156, 18, 0.1)',
      N: 'rgba(149, 165, 166, 0.1)',
    };
    return backgrounds[base] || 'rgba(149, 165, 166, 0.1)';
  }

  /**
   * Get dominant base in a sequence chunk
   */
  static getDominantBase(sequence) {
    const counts = { A: 0, T: 0, G: 0, C: 0, N: 0 };
    for (const base of sequence.toUpperCase()) {
      if (counts[base] !== undefined) counts[base]++;
    }
    return Object.keys(counts).reduce((a, b) => (counts[a] > counts[b] ? a : b));
  }

  /**
   * Calculate GC content percentage
   */
  static calculateGCContent(sequence) {
    const gc = (sequence.match(/[GC]/gi) || []).length;
    return (gc / sequence.length) * 100;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = SequenceTrackRenderer;
} else {
  window.SequenceTrackRenderer = SequenceTrackRenderer;
}

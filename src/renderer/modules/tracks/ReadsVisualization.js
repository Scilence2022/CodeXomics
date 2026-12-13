class ReadsVisualization {
  /**
   * Create SVG-based reads visualization
   */
  static renderReadsElementsSVG(
    trackRenderer,
    trackContent,
    readRows,
    start,
    end,
    range,
    readHeight,
    rowSpacing,
    topPadding,
    trackHeight,
    settings = {}
  ) {
    console.log('🔧 [DEBUG] [renderReadsElementsSVG] Entry point called');
    console.log('🔧 [DEBUG] [renderReadsElementsSVG] Parameters:', {
      readRowsCount: readRows.length,
      totalReads: readRows.reduce((sum, row) => sum + row.length, 0),
      start,
      end,
      range,
      renderingMode: settings.renderingMode,
    });

    // Force layout calculation to get accurate width
    trackContent.style.width = '100%';
    const containerWidth = trackContent.getBoundingClientRect().width || trackContent.offsetWidth || 800;
    console.log('🔧 [DEBUG] [renderReadsElementsSVG] Container width:', containerWidth);

    // Check if coverage and reference visualizations exist to calculate proper SVG positioning
    const coverageElement = trackContent.querySelector('.coverage-visualization');
    const coverageHeight = coverageElement ? parseInt(coverageElement.style.height) || 0 : 0;

    const referenceElement = trackContent.querySelector('.reference-sequence-visualization');
    const referenceHeight = referenceElement ? parseInt(referenceElement.style.height) || 0 : 0;

    const totalTopHeight = coverageHeight + referenceHeight;

    // Create SVG container that fills width but preserves text aspect ratio
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', trackHeight);
    svg.setAttribute('viewBox', `0 0 ${containerWidth} ${trackHeight}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('class', 'reads-svg-container');
    svg.style.position = 'absolute';
    // Position SVG right after coverage and reference elements with minimal spacing
    svg.style.top = `${totalTopHeight + 2}px`; // Only 2px spacing instead of topPadding
    svg.style.left = '0';
    svg.style.pointerEvents = 'all';

    // Create definitions for gradients and patterns
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    svg.appendChild(defs);

    // Create read gradients with current settings
    trackRenderer.createReadGradients(defs, settings);

    // Check if we should show sequences based on zoom level
    console.log(`🎯 [TrackRenderer] Sequence display check in renderReadsElementsSVG:`, {
      showSequencesSetting: settings.showSequences,
      forceSequencesSetting: settings.forceSequences,
      autoFontSizeSetting: settings.autoFontSize,
      allSettings: settings,
    });

    const showSequences =
      settings.showSequences && trackRenderer.shouldShowSequences(start, end, containerWidth, settings);

    console.log(`🎯 [TrackRenderer] Final sequence display decision: ${showSequences}`);

    // Reference sequence is now handled as fixed element above the SVG area

    // Create read elements as SVG rectangles
    readRows.forEach((rowReads, rowIndex) => {
      rowReads.forEach(read => {
        // Reference is now handled separately, so use original topPadding
        const readGroup = trackRenderer.createSVGReadElement(
          read,
          start,
          end,
          range,
          readHeight,
          rowIndex,
          rowSpacing,
          topPadding,
          containerWidth,
          settings
        );
        if (readGroup) {
          svg.appendChild(readGroup);

          // Add sequence text if zoom level is sufficient
          if (showSequences && read.sequence) {
            console.log(`🧬 [TrackRenderer] Creating sequence for read:`, {
              readId: read.id,
              sequence: read.sequence ? read.sequence.substring(0, 20) + '...' : 'NO_SEQUENCE',
              sequenceLength: read.sequence ? read.sequence.length : 0,
            });
            const sequenceGroup = trackRenderer.createSVGSequenceElement(
              read,
              start,
              end,
              range,
              readHeight,
              rowIndex,
              rowSpacing,
              topPadding,
              containerWidth,
              settings
            );
            if (sequenceGroup) {
              svg.appendChild(sequenceGroup);
              console.log(`✅ [TrackRenderer] Sequence element added for read: ${read.id}`);
            } else {
              console.log(`❌ [TrackRenderer] Sequence rendering failed, creating fallback read shape for: ${read.id}`);
              // Sequence rendering failed, create a fallback read shape
              const fallbackReadGroup = trackRenderer.createSVGReadElement(
                read,
                start,
                end,
                range,
                readHeight,
                rowIndex,
                rowSpacing,
                topPadding,
                containerWidth,
                { ...settings, showSequences: false }
              );
              if (fallbackReadGroup) {
                svg.appendChild(fallbackReadGroup);
              }
            }
          } else if (showSequences && !read.sequence) {
            console.log(`⚠️ [TrackRenderer] Sequence display enabled but read has no sequence:`, {
              readId: read.id,
              hasSequence: !!read.sequence,
              showSequences: showSequences,
            });
          }
        }
      });
    });

    // Note: Drag functionality is handled by the unified makeDraggable system
    // applied to the track-content container in createTrackContent()

    trackContent.appendChild(svg);
    console.log('🔧 [DEBUG] [renderReadsElementsSVG] SVG appended to trackContent');
    console.log('🔧 [DEBUG] [renderReadsElementsSVG] SVG element:', svg);
    console.log('🔧 [DEBUG] [renderReadsElementsSVG] Track content children count:', trackContent.children.length);
  }

  /**
   * Render reads elements using Canvas for high performance
   */
  static renderReadsElementsCanvas(
    trackRenderer,
    trackContent,
    readRows,
    viewport,
    readHeight,
    rowSpacing,
    topPadding,
    trackHeight,
    settings = {},
    referenceSequence = null
  ) {
    console.log('🎨 [TrackRenderer] Rendering reads with Canvas for high performance');

    // Check if CanvasReadsRenderer is available
    if (typeof CanvasReadsRenderer === 'undefined') {
      console.warn('⚠️ [TrackRenderer] CanvasReadsRenderer not available, falling back to SVG rendering');
      return trackRenderer.renderReadsElementsSVG(
        trackContent,
        readRows,
        viewport.start,
        viewport.end,
        viewport.end - viewport.start,
        readHeight,
        rowSpacing,
        topPadding,
        trackHeight,
        settings
      );
    }

    // Generate unique ID for this track instance
    const trackId = `reads-track-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

    // Create Canvas container
    // Check if coverage and reference visualizations exist to calculate proper positioning
    const coverageElement = trackContent.querySelector('.coverage-visualization');
    const coverageHeight = coverageElement ? parseInt(coverageElement.style.height) || 0 : 0;

    const referenceElement = trackContent.querySelector('.reference-sequence-visualization');
    const referenceHeight = referenceElement ? parseInt(referenceElement.style.height) || 0 : 0;

    const totalTopHeight = coverageHeight + referenceHeight;

    const canvasContainer = document.createElement('div');
    canvasContainer.className = 'reads-canvas-container';
    canvasContainer.setAttribute('data-track-id', trackId);
    canvasContainer.style.cssText = `
            position: absolute;
            top: ${totalTopHeight + 2}px;
            left: 0;
            width: 100%;
            height: ${trackHeight - totalTopHeight - 2}px;
            overflow: hidden;
            z-index: 49;
        `;

    // CanvasReadsRenderer takes over its container's style (position: relative,
    // height: auto), which would wipe the absolute offset above and leave the
    // reads under the coverage/reference bands. Give it a separate inner div,
    // as renderVisibleRowsCanvas does for the scrollable view.
    const rendererContainer = document.createElement('div');
    canvasContainer.appendChild(rendererContainer);

    // Prepare Canvas renderer options from settings.
    // Coverage and reference are drawn as fixed DOM bands above this canvas
    // (createCoverageVisualization / createReferenceVisualization), so the
    // canvas itself renders reads only - showCoverage/showReference are forced
    // off to avoid drawing them twice.
    const canvasOptions = {
      readHeight: readHeight,
      rowSpacing: rowSpacing,
      topPadding: 5, // Minimal padding inside canvas - container is already positioned correctly
      bottomPadding: settings.bottomPadding || 10,
      showSequences: settings.showSequences || false,
      forceSequences: settings.forceSequences || false,
      showReference: false,
      autoFontSize: settings.autoFontSize !== false,
      minFontSize: 8,
      maxFontSize: 14,
      // Letter-size cap shared by the reference band and the read sequences so
      // read bases render at the same size as the reference bases.
      referenceFontSize: settings.referenceFontSize || 12,
      sequenceFontSize: settings.sequenceFontSize || 6,
      qualityColoring: settings.showQualityColors || false,
      strandColoring: !settings.showQualityColors, // Use strand coloring when not using quality
      mismatchHighlight: settings.highlightMismatches !== false,
      showMutations: settings.showMutations || false,
      showCoverage: false,
      coverageHeight: settings.coverageHeight || 50,
      coverageColor: settings.coverageColor || '#4a90e2',
      backgroundColor: 'transparent',
      // Color settings from track settings
      forwardColor: settings.forwardColor || '#00b894',
      reverseColor: settings.reverseColor || '#f39c12',
      pairedColor: settings.pairedColor || '#6c5ce7',
      mismatchColor: settings.mismatchColor || '#ff6b6b',
      opacity: settings.opacity || 0.9,
    };

    try {
      // Create Canvas renderer
      const canvasRenderer = new CanvasReadsRenderer(rendererContainer, readRows, viewport, canvasOptions);

      // Store renderer for cleanup and updates (extend the existing canvas renderers)
      if (!trackRenderer.canvasRenderers) {
        trackRenderer.canvasRenderers = new Map();
      }
      trackRenderer.canvasRenderers.set(trackId, canvasRenderer);

      // CRITICAL: Store renderer globally for UIManager to access during splitter resize
      if (typeof window !== 'undefined') {
        if (!window.canvasReadsRenderers) {
          window.canvasReadsRenderers = [];
        }
        // Drop renderers whose track a later render has replaced. Every
        // navigation (and every live-drag frame) builds new ones; without this
        // the list, their reads and their observers grow for the whole session.
        // Renderers from the render in progress are still off-DOM, so only
        // detached ones from an earlier render generation are discarded.
        const renderSeq = trackRenderer.genomeBrowser.genomeViewRenderSeq || 0;
        canvasRenderer._renderSeq = renderSeq;
        window.canvasReadsRenderers = window.canvasReadsRenderers.filter(renderer => {
          if (!renderer || renderer.canvas?.isConnected || !(renderer._renderSeq < renderSeq)) return true;
          renderer.destroy?.();
          return false;
        });
        window.canvasReadsRenderers.push(canvasRenderer);
      }

      // Append canvas container to track content
      trackContent.appendChild(canvasContainer);

      // Now render with proper settings
      console.log('🎨 [TrackRenderer] Rendering Canvas with settings:', canvasOptions);
      canvasRenderer.render();

      console.log('✅ [TrackRenderer] Canvas reads renderer created successfully', {
        trackId: trackId,
        readRows: readRows.length,
        totalReads: readRows.reduce((sum, row) => sum + row.length, 0),
      });
    } catch (error) {
      console.error('❌ [TrackRenderer] Failed to create Canvas reads renderer:', error);
      // Fall back to SVG rendering if Canvas fails
      return trackRenderer.renderReadsElementsSVG(
        trackContent,
        readRows,
        viewport.start,
        viewport.end,
        viewport.end - viewport.start,
        readHeight,
        rowSpacing,
        topPadding,
        trackHeight,
        settings
      );
    }
  }

  /**
   * Create gradients for read visualization
   */
  static createReadGradients(trackRenderer, defs, settings = {}) {
    // Get colors from settings with defaults
    const forwardColor = settings.forwardColor || '#00b894';
    const reverseColor = settings.reverseColor || '#f39c12';
    const pairedColor = settings.pairedColor || '#6c5ce7';

    // Forward strand gradient
    const forwardGradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
    forwardGradient.setAttribute('id', 'read-forward-gradient');
    forwardGradient.setAttribute('x1', '0%');
    forwardGradient.setAttribute('y1', '0%');
    forwardGradient.setAttribute('x2', '100%');
    forwardGradient.setAttribute('y2', '100%');

    const forwardStop1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    forwardStop1.setAttribute('offset', '0%');
    forwardStop1.setAttribute('stop-color', forwardColor);

    const forwardStop2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    forwardStop2.setAttribute('offset', '100%');
    forwardStop2.setAttribute('stop-color', trackRenderer.darkenColor(forwardColor, 10));

    forwardGradient.appendChild(forwardStop1);
    forwardGradient.appendChild(forwardStop2);
    defs.appendChild(forwardGradient);

    // Reverse strand gradient
    const reverseGradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
    reverseGradient.setAttribute('id', 'read-reverse-gradient');
    reverseGradient.setAttribute('x1', '0%');
    reverseGradient.setAttribute('y1', '0%');
    reverseGradient.setAttribute('x2', '100%');
    reverseGradient.setAttribute('y2', '100%');

    const reverseStop1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    reverseStop1.setAttribute('offset', '0%');
    reverseStop1.setAttribute('stop-color', reverseColor);

    const reverseStop2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    reverseStop2.setAttribute('offset', '100%');
    reverseStop2.setAttribute('stop-color', trackRenderer.darkenColor(reverseColor, 10));

    reverseGradient.appendChild(reverseStop1);
    reverseGradient.appendChild(reverseStop2);
    defs.appendChild(reverseGradient);

    // Paired reads gradient
    const pairedGradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
    pairedGradient.setAttribute('id', 'read-paired-gradient');
    pairedGradient.setAttribute('x1', '0%');
    pairedGradient.setAttribute('y1', '0%');
    pairedGradient.setAttribute('x2', '100%');
    pairedGradient.setAttribute('y2', '100%');

    const pairedStop1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    pairedStop1.setAttribute('offset', '0%');
    pairedStop1.setAttribute('stop-color', pairedColor);

    const pairedStop2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    pairedStop2.setAttribute('offset', '100%');
    pairedStop2.setAttribute('stop-color', trackRenderer.darkenColor(pairedColor, 10));

    pairedGradient.appendChild(pairedStop1);
    pairedGradient.appendChild(pairedStop2);
    defs.appendChild(pairedGradient);
  }

  /**
   * Create individual SVG read element
   */
  static createSVGReadElement(
    trackRenderer,
    read,
    start,
    end,
    range,
    readHeight,
    rowIndex,
    rowSpacing,
    topPadding,
    containerWidth,
    settings = {}
  ) {
    // Calculate position and dimensions
    const readStart = Math.max(read.start, start);
    const readEnd = Math.min(read.end, end);
    const left = ((readStart - start) / range) * 100;
    const width = Math.max(((readEnd - readStart) / range) * 100, 0.2);

    if (width <= 0) return null;

    // Calculate pixel positions - use accurate container width
    const x = (left / 100) * containerWidth;
    const minWidth = settings.minWidth || 2;
    const elementWidth = Math.max((width / 100) * containerWidth, minWidth);

    // Calculate Y position - SVG container is already positioned after coverage/reference, so minimal padding
    const y = 5 + rowIndex * (readHeight + rowSpacing); // Just 5px internal padding

    // Check if we should show sequences using unified threshold logic
    const showSequences =
      settings.showSequences && trackRenderer.shouldShowSequences(start, end, containerWidth, settings);

    // Create SVG group for the read
    const readGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    readGroup.setAttribute('class', 'svg-read-element');
    readGroup.setAttribute('transform', `translate(${x}, ${y})`);

    // Apply opacity setting
    const opacity = settings.opacity || 0.9;
    readGroup.setAttribute('opacity', opacity);

    // Always show SOMETHING - either sequences or read shapes, never nothing
    // Only skip read shape if we're supposed to show sequences AND the read has sequence data
    // The actual sequence rendering success/failure will be handled in the main rendering loop
    const shouldShowReadShape = !showSequences || !read.sequence;

    if (shouldShowReadShape) {
      // Create read shape when not showing sequences OR when read lacks sequence data
      const readShape = trackRenderer.createSVGReadShape(read, elementWidth, readHeight, settings);
      readGroup.appendChild(readShape);

      // Add mutation visualization if enabled
      if (settings.showMutations && read.mutations && read.mutations.length > 0) {
        const mutationElements = trackRenderer.createSVGMutations(
          read,
          elementWidth,
          readHeight,
          start,
          end,
          range,
          containerWidth,
          settings
        );
        mutationElements.forEach(mutationElement => {
          readGroup.appendChild(mutationElement);
        });
      }
    }

    // Highlight mismatches with a solid block, matching Canvas's
    // renderMismatches - visible at every zoom level, not just when
    // sequence letters are being drawn.
    if (settings.highlightMismatches !== false && read.mismatches && read.sequence) {
      const mismatchColor = settings.mismatchColor || '#ff6b6b';
      read.mismatches.forEach(mismatch => {
        const mismatchPos = mismatch.pos - read.start;
        if (mismatchPos >= 0 && mismatchPos < read.sequence.length) {
          const mismatchX = (mismatchPos / read.sequence.length) * elementWidth;
          const mismatchWidth = Math.max(2, elementWidth / read.sequence.length);

          const mismatchRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          mismatchRect.setAttribute('class', 'svg-read-mismatch');
          mismatchRect.setAttribute('x', mismatchX);
          mismatchRect.setAttribute('y', -1);
          mismatchRect.setAttribute('width', mismatchWidth);
          mismatchRect.setAttribute('height', readHeight + 2);
          mismatchRect.setAttribute('fill', mismatchColor);
          mismatchRect.setAttribute('pointer-events', 'none');
          readGroup.appendChild(mismatchRect);
        }
      });
    }

    // Add interaction handlers (work for both shapes and sequences)
    trackRenderer.addSVGReadInteraction(readGroup, read, rowIndex);

    return readGroup;
  }

  /**
   * Create SVG sequence text element for read
   */
  static createSVGSequenceElement(
    trackRenderer,
    read,
    start,
    end,
    range,
    readHeight,
    rowIndex,
    rowSpacing,
    topPadding,
    containerWidth,
    settings = {}
  ) {
    // Calculate position and dimensions
    const readStart = Math.max(read.start, start);
    const readEnd = Math.min(read.end, end);
    const left = ((readStart - start) / range) * 100;
    const width = Math.max(((readEnd - readStart) / range) * 100, 0.2);

    if (width <= 0) return null;

    // Calculate pixel positions
    const x = (left / 100) * containerWidth;
    const elementWidth = Math.max((width / 100) * containerWidth, 2);

    // Calculate Y position - SVG container is already positioned after coverage/reference
    const referenceSpacing = settings.showReference !== false ? readHeight + 5 : 0;
    const y = 5 + referenceSpacing + rowIndex * (readHeight + rowSpacing); // Just 5px internal padding

    // Create SVG group for the sequence
    const sequenceGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    sequenceGroup.setAttribute('class', 'svg-sequence-element');
    sequenceGroup.setAttribute('transform', `translate(${x}, ${y})`);

    // Calculate visible sequence portion
    const visibleSequence = trackRenderer.getVisibleSequencePortion(read, readStart, readEnd);

    // Add sequence text based on display mode
    const basesPerPixel = range / containerWidth;
    let shouldRenderText = false;
    const effectiveSettings = { ...settings };

    if (settings.forceSequences) {
      // Force mode - calculate optimal font size if auto sizing is enabled
      shouldRenderText = true;
      if (settings.autoFontSize !== false) {
        const optimalFontSize = trackRenderer.calculateOptimalFontSize(
          visibleSequence.length,
          elementWidth,
          readHeight,
          settings
        );
        effectiveSettings.sequenceFontSize = optimalFontSize;
        console.log(
          `🎯 [TrackRenderer] Auto font size for read: ${optimalFontSize}px (sequence length: ${visibleSequence.length})`
        );
      }
    } else {
      // Standard mode - check pixel threshold
      const minPixelsPerBase = 8;
      shouldRenderText = basesPerPixel * minPixelsPerBase <= 1;
    }

    if (shouldRenderText && visibleSequence && visibleSequence.length > 0) {
      const sequenceText = trackRenderer.createSVGSequenceText(
        visibleSequence,
        elementWidth,
        readHeight,
        effectiveSettings
      );
      if (sequenceText) {
        sequenceGroup.appendChild(sequenceText);

        // Add interaction handlers to sequence elements for click functionality
        trackRenderer.addSVGReadInteraction(sequenceGroup, read, rowIndex);

        return sequenceGroup;
      }
    }

    // If sequence rendering failed or was skipped, return null
    // This signals that a fallback read shape should be used instead
    return null;
  }

  /**
   * Get the visible portion of read sequence for the current viewport
   */
  static getVisibleSequencePortion(read, visibleStart, visibleEnd) {
    if (!read.sequence) return '';

    // CRITICAL FIX: Use sequence length as source of truth (matching Canvas renderer fix)
    // The issue was that genomic coordinates vs sequence length mismatch indicates a fundamental
    // coordinate system inconsistency somewhere in the BAM parsing chain
    const genomicReadLength = read.end - read.start + 1; // Theoretical length based on 1-based inclusive coordinates
    const sequenceLength = read.sequence.length; // Actual sequence length

    // Use sequence length as source of truth for all calculations
    const actualReadLength = sequenceLength;

    // Debug log coordinate mismatches but proceed with sequence-based calculations
    if (genomicReadLength !== sequenceLength) {
      console.log(`🔧 [SVG] Read coordinate/sequence length mismatch - using sequence length as source of truth:`, {
        readId: read.id,
        genomicStart: read.start,
        genomicEnd: read.end,
        theoreticalGenomicLength: genomicReadLength,
        actualSequenceLength: sequenceLength,
        fixApplied: 'using sequenceLength for all calculations',
      });
    }

    // CRITICAL FIX: Calculate offset using actual sequence length (matching Canvas renderer fix)
    // This fixes the coordinate mismatch that was causing the "extra base on the left" issue
    const genomicStart = read.start;
    // Use BAM end coordinate directly (0-based exclusive)

    const startOffset = Math.max(0, visibleStart - genomicStart);
    const endOffset = Math.min(actualReadLength - 1, visibleEnd - genomicStart - 1); // Convert visibleEnd from 0-based exclusive to 0-based inclusive

    // Map to sequence indices using actual sequence length
    let startIndex;
    let endIndex;

    if (actualReadLength <= 1) {
      // Handle single base reads
      startIndex = 0;
      endIndex = actualReadLength - 1;
    } else {
      // Calculate indices for multi-base reads using actual sequence length
      startIndex = Math.max(0, Math.floor((startOffset / (actualReadLength - 1)) * (actualReadLength - 1)));
      endIndex = Math.min(
        actualReadLength - 1,
        Math.ceil((endOffset / (actualReadLength - 1)) * (actualReadLength - 1))
      );
    }

    // CRITICAL FIX: Ensure reads sequence aligns with reference sequence boundaries
    // The key insight is that we should extract sequence that corresponds to the exact
    // visibleStart-visibleEnd coordinate range, not the full read sequence

    // When visibleStart equals read.start, we should start from the beginning of sequence
    // When visibleEnd equals read.end, we should end at the end of sequence
    // But when they don't match, we need precise coordinate mapping

    const shouldExtractFullRead = visibleStart === read.start && visibleEnd === read.end;

    if (shouldExtractFullRead) {
      console.log(`🔧 [SVG] Full read matches viewport bounds exactly:`, {
        readId: read.id,
        readStart: read.start,
        readEnd: read.end,
        visibleStart,
        visibleEnd,
        sequenceLength: read.sequence.length,
      });
      return read.sequence; // Return complete sequence
    }

    // For partial reads, we need to extract the portion that corresponds to visibleStart-visibleEnd
    console.log(`🔧 [SVG] Extracting partial read sequence:`, {
      readId: read.id,
      readStart: read.start,
      readEnd: read.end,
      visibleStart,
      visibleEnd,
      extractingRange: `${visibleStart}-${visibleEnd}`,
    });

    // Ensure we include the end base by using endIndex + 1 for substring
    const result = read.sequence.substring(startIndex, endIndex + 1);

    console.log(`🔧 [SVG] Partial sequence calculation:`, {
      readId: read.id,
      readStart: read.start,
      readEnd: read.end,
      visibleStart,
      visibleEnd,
      startOffset,
      endOffset,
      startIndex,
      endIndex,
      resultLength: result.length,
      originalSequenceLength: read.sequence.length,
      shouldExtractFullRead: shouldExtractFullRead,
    });

    return result;
  }

  /**
   * Create SVG text element for sequence bases.
   *
   * Mismatch highlighting is handled separately by createSVGReadElement's
   * solid mismatch-block (matching Canvas's renderMismatches), so this only
   * ever renders plain per-base-colored letters - it no longer recolors
   * mismatched characters itself.
   */
  static createSVGSequenceText(trackRenderer, sequence, width, height, settings = {}) {
    const fontSize = settings.sequenceFontSize || 10;
    const fontFamily = settings.sequenceFontFamily || 'monospace';
    const baseColors = trackRenderer.getDNABaseColors(settings);

    // Create group for the sequence (no background like reference)
    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    group.setAttribute('class', 'svg-sequence-text');

    const charWidth = width / sequence.length;

    sequence.split('').forEach((char, index) => {
      const charText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      charText.setAttribute('x', index * charWidth + charWidth / 2);
      charText.setAttribute('y', height / 2 + fontSize / 3);
      charText.setAttribute('font-family', fontFamily);
      charText.setAttribute('font-size', fontSize);
      charText.setAttribute('fill', baseColors[char.toUpperCase()] || baseColors.default);
      charText.setAttribute('text-anchor', 'middle');
      charText.setAttribute('dominant-baseline', 'middle');
      charText.textContent = char.toUpperCase();
      group.appendChild(charText);
    });

    return group;
  }

  /**
   * Create SVG reference sequence element
   */
  static createSVGReferenceSequence(
    trackRenderer,
    start,
    end,
    range,
    readHeight,
    topPadding,
    containerWidth,
    settings = {}
  ) {
    console.log(
      `🔍 [createSVGReferenceSequence] Called with start=${start}, end=${end}, containerWidth=${containerWidth}`
    );

    // Get reference sequence from genome browser
    const referenceSequence = trackRenderer.getReferenceSequence(start, end);
    console.log(
      `🔍 [createSVGReferenceSequence] Got reference sequence:`,
      referenceSequence
        ? `length=${referenceSequence.length}, preview="${referenceSequence.substring(0, 20)}..."`
        : 'null/empty'
    );

    if (!referenceSequence) {
      console.warn(`🔍 [createSVGReferenceSequence] No reference sequence available for ${start}-${end}`);
      return null;
    }

    // Create SVG group for the reference sequence
    const referenceGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    referenceGroup.setAttribute('class', 'svg-reference-sequence');

    // Position at the top of the reads area (after coverage, before reads)
    const y = topPadding;
    referenceGroup.setAttribute('transform', `translate(0, ${y})`);

    // Add background for reference sequence
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('x', '0');
    bg.setAttribute('y', '0');
    bg.setAttribute('width', containerWidth);
    bg.setAttribute('height', readHeight);
    bg.setAttribute('fill', '#f8f9fa');
    bg.setAttribute('stroke', '#dee2e6');
    bg.setAttribute('stroke-width', '1');
    referenceGroup.appendChild(bg);

    // Always show reference sequence text when reference is enabled

    const effectiveRefSettings = { ...settings };

    // Calculate optimal font size if auto sizing is enabled
    if (settings.autoFontSize !== false) {
      const optimalFontSize = trackRenderer.calculateOptimalFontSize(range, containerWidth, readHeight, settings);
      effectiveRefSettings.referenceFontSize = Math.min(optimalFontSize, 14);
      console.log(`🎯 [TrackRenderer] Auto font size for reference: ${effectiveRefSettings.referenceFontSize}px`);
    }

    // Always create reference text when reference sequence is available
    const sequenceText = trackRenderer.createSVGReferenceText(
      referenceSequence,
      containerWidth,
      readHeight,
      effectiveRefSettings
    );
    if (sequenceText) {
      referenceGroup.appendChild(sequenceText);
    }

    // Add label
    const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    label.setAttribute('x', '5');
    label.setAttribute('y', readHeight / 2 + 2);
    label.setAttribute('font-family', 'Arial, sans-serif');
    label.setAttribute('font-size', '10');
    label.setAttribute('font-weight', 'bold');
    label.setAttribute('fill', '#6c757d');
    label.setAttribute('dominant-baseline', 'middle');
    // REF label removed as requested
    // referenceGroup.appendChild(label);

    return referenceGroup;
  }

  /**
   * Get reference sequence for the specified region
   */
  static getReferenceSequence(trackRenderer, start, end, chromosome = null) {
    console.log(`🔍 [getReferenceSequence] Called with start=${start}, end=${end}, chromosome=${chromosome}`);

    // Try to get reference sequence from the genome browser
    if (trackRenderer.genomeBrowser && trackRenderer.genomeBrowser.currentSequence) {
      console.log(`🔍 [getReferenceSequence] genomeBrowser.currentSequence available`);

      // Get the current chromosome if not provided
      const currentChr =
        chromosome ||
        document.getElementById('chromosomeSelect')?.value ||
        trackRenderer.genomeBrowser.currentChromosome;
      console.log(`🔍 [getReferenceSequence] Using chromosome: ${currentChr}`);

      // Get sequence for the specific chromosome
      let sequence = trackRenderer.genomeBrowser.currentSequence;
      if (typeof sequence === 'object' && currentChr) {
        sequence = sequence[currentChr];
      }

      // Check if we have a valid string sequence
      if (typeof sequence === 'string' && sequence.length > 0) {
        // The start and end parameters are already 0-based coordinates from viewport
        // No coordinate conversion needed - they can be used directly with substring()
        const startIndex = Math.max(0, start);
        const endIndex = Math.min(sequence.length, end);
        const result = trackRenderer.getWrappedSequence(sequence, start, end, currentChr);

        console.log(`🔍 [getReferenceSequence] Fixed coordinate mapping:`, {
          inputStart: start,
          inputEnd: end,
          startIndex: startIndex,
          endIndex: endIndex,
          resultLength: result.length,
          preview: result.substring(0, 20) + '...',
        });

        return result;
      } else {
        console.log(
          `🔍 [getReferenceSequence] Invalid sequence type or empty: ${typeof sequence}, length: ${sequence?.length}`
        );
      }
    }
    return null;
  }

  /**
   * Get consistent DNA base colors
   */
  static getDNABaseColors(settings = {}) {
    return {
      A: '#FF4136', // Red
      T: '#0074D9', // Blue
      G: '#2ECC40', // Green
      C: '#FF851B', // Orange
      U: '#0074D9', // Blue (same as T)
      N: '#AAAAAA', // Gray
      default: '#495057', // Dark gray
    };
  }

  /**
   * Create SVG text element for reference sequence
   */
  static createSVGReferenceText(trackRenderer, sequence, width, height, settings = {}) {
    const fontSize = settings.referenceFontSize || 12;
    const fontFamily = settings.referenceFontFamily || 'monospace';
    const baseColors = trackRenderer.getDNABaseColors(settings);

    // Create group for reference sequence bases
    const textGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    textGroup.setAttribute('class', 'reference-text-group');

    // Calculate spacing for individual bases to match full width
    const charWidth = width / sequence.length;
    const startX = 0;

    // Create individual text elements for each base with specific colors
    sequence.split('').forEach((base, index) => {
      const charElement = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      charElement.setAttribute('x', startX + index * charWidth);
      charElement.setAttribute('y', height / 2 + fontSize / 3);
      charElement.setAttribute('font-family', fontFamily);
      charElement.setAttribute('font-size', fontSize);
      charElement.setAttribute('fill', baseColors[base.toUpperCase()] || baseColors.default);
      charElement.setAttribute('text-anchor', 'middle');
      charElement.textContent = base.toUpperCase();
      textGroup.appendChild(charElement);
    });

    return textGroup;
  }

  /**
   * Read fill color - mirrors CanvasReadsRenderer.getReadColor exactly,
   * including its readColors table (same SAM-flag bits, same single
   * low-quality threshold, same forward/reverse-paired fallback colors, same
   * precedence order) so Canvas and SVG modes render identical colors for
   * the same read.
   */
  static getReadFillColor(read, settings = {}) {
    const forwardColor = settings.forwardColor || '#00b894';
    const reverseColor = settings.reverseColor || '#f39c12';
    // CanvasReadsRenderer.readColors gives forward-paired/reverse-paired
    // distinct fallback colors, but both are overridden by the same
    // settings.pairedColor when set - matched here exactly.
    const forwardPairedColor = settings.pairedColor || '#34A853';
    const reversePairedColor = settings.pairedColor || '#FBBC05';
    const lowQualityColor = '#F4B400';
    const duplicateColor = '#9C27B0';
    const secondaryColor = '#607D8B';

    const qualityColoring = settings.showQualityColors || false;
    const strandColoring = !qualityColoring;

    if (qualityColoring && read.mapq !== undefined && read.mapq < 20) {
      return lowQualityColor;
    }

    if (read.flag !== undefined) {
      const isReverse = (read.flag & 0x10) !== 0;
      const isPaired = (read.flag & 0x1) !== 0;
      const isDuplicate = (read.flag & 0x400) !== 0;
      const isSecondary = (read.flag & 0x100) !== 0;

      if (isDuplicate) return duplicateColor;
      if (isSecondary) return secondaryColor;

      if (strandColoring) {
        if (isPaired) return isReverse ? reversePairedColor : forwardPairedColor;
        return isReverse ? reverseColor : forwardColor;
      }
    }

    return read.strand === '-' ? reverseColor : forwardColor;
  }
  static createSVGReadShape(trackRenderer, read, width, height, settings = {}) {
    const fillColor = trackRenderer.getReadFillColor(read, settings);
    let strokeColor = settings.borderColor || '#2d3436';
    let borderWidth = settings.borderWidth || 1;
    let fill = fillColor;

    if (read.isMultiMapping) {
      strokeColor = fillColor;
      fill = 'transparent';
      borderWidth = Math.max(1, borderWidth);
    }

    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', '0');
    rect.setAttribute('y', '0');
    rect.setAttribute('width', width);
    rect.setAttribute('height', height);
    rect.setAttribute('fill', fill);
    rect.setAttribute('stroke', strokeColor);
    rect.setAttribute('stroke-width', borderWidth);
    rect.setAttribute('rx', width < 10 ? '1' : '2');
    return rect;
  }

  /**
   * Create SVG elements for mutations on a read
   */
  static createSVGMutations(
    trackRenderer,
    read,
    readWidth,
    readHeight,
    viewStart,
    viewEnd,
    range,
    containerWidth,
    settings
  ) {
    const mutationElements = [];

    if (!read.mutations || read.mutations.length === 0) {
      return mutationElements;
    }

    // Filter mutations that are visible in the current view
    const visibleMutations = read.mutations.filter(mutation => {
      return mutation.position >= viewStart && mutation.position <= viewEnd;
    });

    const readLength = read.sequence ? read.sequence.length : read.end - read.start + 1;
    const minReadWidthForMutationClick = 50;
    const minClickGapPx = 5;
    const readWideEnough = readWidth >= minReadWidthForMutationClick;

    const sortedItems = visibleMutations
      .map(mutation => {
        const offset = mutation.position - read.start;
        return { mutation, relativeX: (offset / readLength) * readWidth };
      })
      .filter(item => {
        const offset = item.mutation.position - read.start;
        return offset >= 0 && offset <= readLength;
      })
      .sort((a, b) => a.relativeX - b.relativeX);

    sortedItems.forEach((item, index) => {
      const prevGap = index > 0 ? item.relativeX - sortedItems[index - 1].relativeX : Infinity;
      const nextGap = index < sortedItems.length - 1 ? sortedItems[index + 1].relativeX - item.relativeX : Infinity;
      item.clickable = readWideEnough && Math.min(prevGap, nextGap) >= minClickGapPx;
    });

    sortedItems.forEach(item => {
      const mutation = item.mutation;

      const mutationLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      mutationLine.setAttribute('class', 'mutation-line');
      mutationLine.setAttribute('x1', item.relativeX);
      mutationLine.setAttribute('y1', 0);
      mutationLine.setAttribute('x2', item.relativeX);
      mutationLine.setAttribute('y2', readHeight);
      mutationLine.setAttribute('stroke', mutation.color);
      mutationLine.setAttribute('stroke-width', trackRenderer.getMutationLineWidth(mutation, settings));
      mutationLine.setAttribute('opacity', settings.mutationOpacity || 0.8);

      switch (mutation.type) {
        case 'insertion':
          mutationLine.setAttribute('stroke-dasharray', '2,1');
          break;
        case 'deletion':
          mutationLine.setAttribute(
            'stroke-width',
            Math.max(2, trackRenderer.getMutationLineWidth(mutation, settings))
          );
          break;
        case 'mismatch':
          mutationLine.setAttribute('stroke-width', 1);
          break;
      }

      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      title.textContent = trackRenderer.formatMutationTooltip(mutation);
      mutationLine.appendChild(title);

      if (item.clickable) {
        mutationLine.style.cursor = 'pointer';
        mutationLine.addEventListener('click', e => {
          e.stopPropagation();
          if (trackRenderer.genomeBrowser && trackRenderer.genomeBrowser.selectMutation) {
            trackRenderer.genomeBrowser.selectMutation(read, mutation);
          }
        });
      } else {
        mutationLine.style.pointerEvents = 'none';
      }

      mutationElements.push(mutationLine);
    });

    return mutationElements;
  }

  /**
   * Get mutation line width based on type and settings
   */
  static getMutationLineWidth(mutation, settings) {
    const baseWidth = settings.mutationLineWidth || 1;

    switch (mutation.type) {
      case 'insertion':
        return baseWidth * 1.5;
      case 'deletion':
        return baseWidth * 2;
      case 'mismatch':
        return baseWidth;
      default:
        return baseWidth;
    }
  }

  /**
   * Format mutation tooltip text
   */
  static formatMutationTooltip(mutation) {
    switch (mutation.type) {
      case 'insertion':
        return `Insertion at ${mutation.position}: +${mutation.sequence} (${mutation.length}bp)`;
      case 'deletion':
        return `Deletion at ${mutation.position}: -${mutation.length}bp`;
      case 'mismatch':
        return `Mismatch at ${mutation.position}: ${mutation.refSequence}→${mutation.sequence}`;
      default:
        return `${mutation.type} at ${mutation.position}`;
    }
  }

  /**
   * Calculate if sequences should be displayed based on zoom level
   */
  static shouldShowSequences(trackRenderer, letterMinPxPerBp, start, end, containerWidth, settings = {}) {
    // SINGLE unified base-letter zoom rule for the reads track: show base
    // letters iff forceSequences OR each base is at least
    // SEQUENCE_LETTER_MIN_PX_PER_BP pixels wide (legible, non-overlapping);
    // below that both the reads and the reference band render solid color
    // blocks. The reference band applies the identical rule via
    // CanvasSequenceRenderer (same threshold / force / allowed flags), so the
    // two switch between letters and blocks at the exact same zoom.
    if (settings.forceSequences) return true;

    const range = end - start;
    if (range <= 0 || !containerWidth) return false;

    const pixelsPerBp = containerWidth / range;
    return pixelsPerBp >= letterMinPxPerBp;
  }

  /**
   * Calculate adaptive threshold based on window size and sequence length
   */
  static calculateAdaptiveSequenceThreshold(trackRenderer, range, containerWidth, settings = {}) {
    // Get general settings for minimum line spacing
    const generalSettings = trackRenderer.genomeBrowser.generalSettingsManager?.getSettings() || {};
    const minLineSpacing = generalSettings.minLineSpacing || 12;
    const sequenceFontSize = settings.sequenceFontSize || 10;

    // Calculate minimum pixels per base needed for readable text
    const minPixelsPerBase = Math.max(8, sequenceFontSize * 0.8);

    // Adjust threshold based on window width (larger windows can show more detail)
    let windowSizeFactor = 1.0;
    if (containerWidth > 1200) {
      windowSizeFactor = 1.5; // Allow more detail on large screens
    } else if (containerWidth < 800) {
      windowSizeFactor = 0.7; // Be more restrictive on small screens
    }

    // Adjust threshold based on sequence range (shorter ranges can show more detail)
    let rangeFactor = 1.0;
    if (range < 100) {
      rangeFactor = 2.0; // Very short ranges - show lots of detail
    } else if (range < 500) {
      rangeFactor = 1.5; // Short ranges - show more detail
    } else if (range > 10000) {
      rangeFactor = 0.5; // Long ranges - be more restrictive
    }

    // Calculate adaptive threshold
    const baseThreshold = containerWidth / (range * minPixelsPerBase);
    const adaptiveThreshold = baseThreshold * windowSizeFactor * rangeFactor;

    // Removed excessive logging - only log in debug mode
    if (window.DEBUG_MODE) {
      console.log(`📊 [TrackRenderer] Adaptive threshold calculation:`, {
        minPixelsPerBase: minPixelsPerBase,
        minLineSpacing: minLineSpacing,
        windowSizeFactor: windowSizeFactor,
        rangeFactor: rangeFactor,
        baseThreshold: baseThreshold.toFixed(3),
        adaptiveThreshold: adaptiveThreshold.toFixed(3),
      });
    }

    return adaptiveThreshold;
  }

  /**
   * Calculate optimal font size for sequence display based on available space
   */
  static calculateOptimalFontSize(range, containerWidth, readHeight, settings = {}) {
    // Calculate available space per base
    const pixelsPerBase = containerWidth / range;

    // Get constraints
    const minFontSize = 4; // Very small minimum for force mode
    const maxFontSize = Math.min(16, Math.max(6, readHeight + 2)); // Allow font to be slightly larger than read height
    // Minimum pixels needed per character
    // Maximum useful pixels per character

    // Calculate font size based on available space
    let optimalFontSize = Math.floor(pixelsPerBase * 0.8); // Leave some padding

    // Apply constraints
    optimalFontSize = Math.max(minFontSize, optimalFontSize);
    optimalFontSize = Math.min(maxFontSize, optimalFontSize);

    // Adjust based on read density (more reads = smaller font)
    const readDensityFactor = Math.min(1.0, 100 / range); // Reduce font size for dense regions
    optimalFontSize = Math.floor(optimalFontSize * (0.7 + readDensityFactor * 0.3));

    // Removed excessive logging - only log in debug mode
    if (window.DEBUG_MODE) {
      console.log(`📏 [TrackRenderer] Font size calculation:`, {
        range: range,
        containerWidth: containerWidth,
        pixelsPerBase: pixelsPerBase.toFixed(2),
        readHeight: readHeight,
        readDensityFactor: readDensityFactor.toFixed(2),
        rawFontSize: Math.floor(pixelsPerBase * 0.8),
        optimalFontSize: optimalFontSize,
        constraints: { minFontSize, maxFontSize },
      });
    }

    return Math.max(minFontSize, optimalFontSize);
  }

  /**
   * Check if sequences should be rendered (even very small) in force mode
   */
  static canRenderSequencesInForceMode(range, containerWidth, readHeight) {
    const pixelsPerBase = containerWidth / range;
    const minViablePixelsPerBase = 0.5; // Minimum space to attempt rendering
    const minReadHeight = 2; // Very lenient minimum height for force mode

    const canRender = pixelsPerBase >= minViablePixelsPerBase && readHeight >= minReadHeight;

    // Removed excessive logging - only log in debug mode
    if (window.DEBUG_MODE) {
      console.log(`🔍 [TrackRenderer] canRenderSequencesInForceMode details:`, {
        range: range,
        containerWidth: containerWidth,
        pixelsPerBase: pixelsPerBase.toFixed(3),
        minViablePixelsPerBase: minViablePixelsPerBase,
        readHeight: readHeight,
        minReadHeight: minReadHeight,
        pixelsPerBaseOK: pixelsPerBase >= minViablePixelsPerBase,
        readHeightOK: readHeight >= minReadHeight,
        canRender: canRender,
      });
    }

    return canRender;
  }

  /**
   * Add interaction handlers to SVG read element
   */
  static addSVGReadInteraction(trackRenderer, readGroup, read, rowIndex) {
    // Create comprehensive tooltip
    const readInfo =
      `Read: ${read.id || 'Unknown'}\n` +
      `Position: ${read.start}-${read.end}\n` +
      `Strand: ${read.strand || 'N/A'}\n` +
      `Mapping Quality: ${read.mappingQuality || 'N/A'}\n` +
      `Row: ${rowIndex + 1}`;

    // Add tooltip using title element
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = readInfo;
    readGroup.appendChild(title);

    // Add hover effects
    readGroup.style.cursor = 'pointer';
    readGroup.addEventListener('mouseenter', () => {
      readGroup.style.opacity = '0.8';
      readGroup.style.filter = 'brightness(1.1)';
    });

    readGroup.addEventListener('mouseleave', () => {
      readGroup.style.opacity = '1';
      readGroup.style.filter = 'none';
    });

    // Add click handler for detailed info
    readGroup.addEventListener('click', () => {
      trackRenderer.showReadDetails(read, readInfo);
    });
  }

  /**
   * Show detailed read information
   */
  static showReadDetails(trackRenderer, read, readInfo) {
    // Use the new read details sidebar functionality
    // Get file info if available
    let fileInfo = null;
    if (trackRenderer.genomeBrowser.multiFileManager && trackRenderer.genomeBrowser.multiFileManager.files) {
      // Try to find the file info for this read
      const files = trackRenderer.genomeBrowser.multiFileManager.files.reads || [];
      if (files.length > 0) {
        // For now, use the first file or try to match by read properties
        fileInfo = files[0];
      }
    }

    // Call the new selectRead method from GenomeBrowser
    trackRenderer.genomeBrowser.selectRead(read, fileInfo);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ReadsVisualization;
} else {
  window.ReadsVisualization = ReadsVisualization;
}

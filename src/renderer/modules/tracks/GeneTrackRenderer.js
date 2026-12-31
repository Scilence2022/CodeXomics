class GeneTrackRenderer {
  // ============================================================================
  // SPECIFIC TRACK IMPLEMENTATIONS
  // ============================================================================
  static createGeneTrack(trackRenderer, chromosome) {
    const { track, trackContent } = trackRenderer.createTrackBase('genes', chromosome);
    const viewport = trackRenderer.getCurrentViewport();

    // Get track settings
    const settings = trackRenderer.getTrackSettings('genes');
    console.log('Retrieved gene track settings:', settings);

    // The detailed (secondary) ruler is now a standalone bar at the top of the
    // track stack — see createCoordinateRulerBar — so it is not embedded here.

    // Add sequence display if enabled
    let topOverlayOffset = 0;
    if (settings.showSequence) {
      const sequenceHeight = settings.sequenceHeight || 25;
      trackRenderer.createGenesSequenceVisualization(trackContent, viewport, sequenceHeight, settings);
      topOverlayOffset += sequenceHeight;
    }

    // Add restriction enzyme sites strip if enabled (large-genome window-guarded)
    const RestrictionOverlay =
      typeof GeneRestrictionOverlay !== 'undefined'
        ? GeneRestrictionOverlay
        : typeof window !== 'undefined' && window.GeneRestrictionOverlay
          ? window.GeneRestrictionOverlay
          : typeof require === 'function'
            ? require('./GeneRestrictionOverlay')
            : null;
    if (settings.showRestrictionSites && RestrictionOverlay) {
      topOverlayOffset += RestrictionOverlay.renderRestrictionStrip(
        trackRenderer,
        trackContent,
        chromosome,
        viewport,
        settings,
        topOverlayOffset
      );
    }

    // Get and validate data
    const annotations = trackRenderer.genomeBrowser.currentAnnotations[chromosome] || [];
    const operons = trackRenderer.genomeBrowser.detectOperons(annotations, chromosome);
    console.log(`Detected ${operons.length} operons in chromosome ${chromosome}`);

    // Filter genes using the new helper method
    const visibleGenes = trackRenderer.filterGeneAnnotations(annotations, viewport);
    console.log(`Displaying ${visibleGenes.length} genes/features in region ${viewport.start}-${viewport.end}`);

    if (visibleGenes.length === 0) {
      const noGenesMsg = trackRenderer.createNoDataMessage(
        'No genes/features in this region or all filtered out',
        'no-genes-message'
      );
      if (topOverlayOffset > 0) noGenesMsg.style.marginTop = `${topOverlayOffset}px`;
      trackContent.appendChild(noGenesMsg);
      trackContent.style.height = `${Math.max(80 + topOverlayOffset, 80)}px`;
      return track;
    }

    // Process and render genes with settings (includes statistics in unified container)
    trackRenderer.renderGeneElements(trackContent, visibleGenes, viewport, operons, settings);

    // Restore header state if it was previously hidden
    trackRenderer.restoreHeaderState(track, 'genes');

    return track;
  }

  /**
   * Create a separate annotation track for a specific annotation set
   */
  static createAnnotationTrack(trackRenderer, chromosome, annotationTrack) {
    const viewport = trackRenderer.getCurrentViewport();

    // Create track base directly (similar to createSingleVariantTrack)
    const track = document.createElement('div');
    track.className = 'gene-track'; // Reuse gene track styling
    track.dataset.trackId = annotationTrack.id;
    track.dataset.trackType = `annotation_${annotationTrack.id}`;

    // Get per-instance settings
    const settings = trackRenderer.getTrackSettings('genes', annotationTrack.id);

    // Create track header
    const trackHeader = trackRenderer.createTrackHeader(
      annotationTrack.name,
      'genes', // Use genes track type for header functionality
      annotationTrack.id
    );
    track.appendChild(trackHeader);

    // Create track content
    const trackContent = trackRenderer.createTrackContent(
      settings.height || trackRenderer.trackConfig.genes?.defaultHeight || 120,
      chromosome
    );
    track.appendChild(trackContent);

    // Detailed (secondary) ruler is now a standalone bar — see createCoordinateRulerBar.

    // Get annotations for this track and chromosome
    const annotations = annotationTrack.annotations[chromosome] || [];

    // Filter annotations using the gene annotation filter (reuse existing logic)
    const visibleAnnotations = trackRenderer.filterGeneAnnotations(annotations, viewport);
    console.log(
      `Displaying ${visibleAnnotations.length} annotations in track ${annotationTrack.name} for region ${viewport.start}-${viewport.end}`
    );

    if (visibleAnnotations.length === 0) {
      const noDataMsg = trackRenderer.createNoDataMessage(
        `No annotations in this region for track ${annotationTrack.name}`,
        'no-annotations-message'
      );
      trackContent.appendChild(noDataMsg);
      trackContent.style.height = '80px';
      return track;
    }

    // Process and render annotations with settings
    // Use instance-specific settings already fetched above, apply custom track color
    const customSettings = {
      ...settings,
      trackColor: annotationTrack.color,
    };

    // Render annotations using existing gene rendering logic
    trackRenderer.renderGeneElements(trackContent, visibleAnnotations, viewport, [], customSettings);

    // Add track-specific styling
    trackContent.style.borderLeft = `4px solid ${annotationTrack.color}`;

    // Restore header state if it was previously hidden
    trackRenderer.restoreHeaderState(track, 'genes'); // Use genes for header state management

    return track;
  }

  // Each chromosome and imported track owns its own array. Arrays can also
  // be edited in place, so verify numeric coordinates before trusting cached
  // block bounds. Merges and undo replace arrays and get a fresh index.
  static linearCandidates(annotations, viewport) {
    if (annotations.length < 1024) return annotations;
    const blocks = (GeneTrackRenderer.intervalBlocks ??= new WeakMap());
    let index = blocks.get(annotations);
    const size = 128;
    if (!index || index.length !== annotations.length) {
      index = { length: annotations.length, spans: new Float64Array(annotations.length * 2), ranges: [] };
      blocks.set(annotations, index);
    }
    const { spans, ranges } = index;
    const candidates = [];
    for (let from = 0; from < annotations.length; from += size) {
      const to = Math.min(from + size, annotations.length);
      let range = ranges[from / size];
      // A block already selected will be checked feature by feature below.
      if (range && (range.left >= viewport.end || range.right <= viewport.start)) {
        for (let i = from; i < to; i++) {
          const feature = annotations[i];
          if (feature.genbankLocalSegments || feature.start !== spans[2 * i] || feature.end !== spans[2 * i + 1]) {
            range = null;
            break;
          }
        }
      }
      if (!range) {
        let left = Infinity;
        let right = -Infinity;
        for (let i = from; i < to; i++) {
          const feature = annotations[i];
          // Compound references need individual projection. Never prune
          // their block using the outer (possibly remote) span.
          if (feature.genbankLocalSegments || !Number.isFinite(feature.start) || !Number.isFinite(feature.end)) {
            left = -Infinity;
            right = Infinity;
            break;
          }
          spans[2 * i] = feature.start;
          spans[2 * i + 1] = feature.end;
          left = Math.min(left, feature.start - 1);
          right = Math.max(right, feature.end);
        }
        range = { left, right };
        ranges[from / size] = range;
      }
      if (range.left >= viewport.end || range.right <= viewport.start) continue;
      // Wide views are cheaper to scan directly than to copy.
      if (candidates.length + to - from > annotations.length / 2) return annotations;
      for (let i = from; i < to; i++) candidates.push(annotations[i]);
    }
    return candidates;
  }

  /**
   * Filter gene annotations with type validation
   * Supports circular mode where viewport can wrap around sequence boundary
   */
  static filterGeneAnnotations(trackRenderer, annotations, viewport) {
    const settings = trackRenderer.getTrackSettings('genes');
    const circleLength = trackRenderer.isCircularModeEnabled(settings) ? trackRenderer.getSequenceLength() : 0;
    const overlaps = span => {
      const start = Number(span.start) - 1;
      const rawEnd = Number(span.end);
      if (!circleLength) return trackRenderer.overlapsLinearViewport(start, rawEnd, viewport, false);
      if (!Number.isFinite(start) || !Number.isFinite(rawEnd)) return false;
      // Same half-open copy bounds as project(), without allocating projected objects just to count them.
      const end = rawEnd < start + 1 ? rawEnd + circleLength : rawEnd;
      return Math.floor((viewport.start - end) / circleLength) + 1 < Math.ceil((viewport.end - start) / circleLength);
    };
    const visibleAnnotations = [];
    const candidates = circleLength ? annotations : GeneTrackRenderer.linearCandidates(annotations, viewport);
    for (const feature of candidates) {
      if (!feature.genbankLocalSegments && !overlaps(feature)) continue;
      const { type } = feature;
      if (!type || ['source', 'primer', 'primer_bind', 'primer_binding'].includes(type.toLowerCase())) continue;
      // Most features have one local span. Skip off-screen records before
      // consulting display settings and avoid two temporary arrays per row.
      if (!feature.genbankLocalSegments) {
        if (trackRenderer.genomeBrowser.shouldShowGeneType(type)) visibleAnnotations.push(feature);
        continue;
      }
      if (!trackRenderer.genomeBrowser.shouldShowGeneType(type)) continue;
      const localFeatures = trackRenderer.projectLocalGenBankFeature(feature).filter(overlaps);
      visibleAnnotations.push(...localFeatures);
    }
    return visibleAnnotations;
  }
  static projectLocalGenBankFeature(feature) {
    if (!feature.genbankLocalSegments) return [feature];
    return feature.genbankLocalSegments.map(segment => ({
      ...feature,
      ...segment,
      _genbankSourceFeature: feature,
    }));
  }

  /**
   * Filter primer annotations for the dedicated primer track.
   */
  static filterPrimerAnnotations(trackRenderer, annotations, viewport, settings = {}) {
    const primerAnnotations = (annotations || []).filter(feature => {
      const featureType = String(feature?.type || '').toLowerCase();
      return featureType === 'primer' || featureType === 'primer_bind';
    });

    const isCircular = trackRenderer.isCircularModeEnabled(settings);
    return primerAnnotations.filter(primer => {
      if (isCircular) {
        return trackRenderer.isFeatureVisibleCircular(primer, viewport);
      }
      return trackRenderer.overlapsLinearViewport(Number(primer.start), Number(primer.end), viewport);
    });
  }

  /**
   * Check if a feature is visible in circular mode
   * Handles wrapped viewport (when viewport.end > sequenceLength)
   */
  static isFeatureVisibleCircular(trackRenderer, gene, viewport) {
    const chromosome = trackRenderer.genomeBrowser.currentChromosome;
    const sequence = trackRenderer.genomeBrowser.currentSequence[chromosome];
    const seqLen = sequence ? sequence.length : 0;

    if (seqLen === 0) {
      return false;
    }

    // Unwrapped (normal) case - viewport doesn't cross origin
    if (viewport.end <= seqLen && viewport.start >= 0) {
      return gene.start < viewport.end && gene.end > viewport.start;
    }

    // Wrapped viewport: viewport spans from start to (end % seqLen) via origin
    // This happens when we've scrolled past the end or before the start
    const wrappedEnd = viewport.end % seqLen;
    const wrappedStart = viewport.start < 0 ? seqLen + viewport.start : viewport.start;

    // Feature visible if it's in the pre-origin region OR post-origin region
    // Pre-origin: gene overlaps with [wrappedStart, seqLen)
    const visibleInPreOrigin = gene.start < seqLen && gene.end >= wrappedStart;
    // Post-origin: gene overlaps with [0, wrappedEnd]
    const visibleInPostOrigin = gene.start < wrappedEnd && gene.end > 0;

    return visibleInPreOrigin || visibleInPostOrigin;
  }

  /**
   * Render gene elements with improved organization and unified dragging
   */
  static renderGeneElements(trackRenderer, trackContent, visibleGenes, viewport, operons, settings) {
    const limit = globalThis.generalSettingsManager?.settings?.maxGenesDisplay;
    trackContent.querySelector('.gene-display-limit')?.remove();
    if (Number.isInteger(limit) && limit >= 100 && visibleGenes.length > limit) {
      const message = document.createElement('span');
      message.className = 'gene-display-limit';
      const values = { count: limit, total: visibleGenes.length };
      message.textContent =
        window.i18nManager?.t('settings:visualization.sampled', values) ||
        `Showing ${limit} of ${visibleGenes.length} features. Zoom in for detail.`;
      trackContent.append(message);
      const all = visibleGenes;
      visibleGenes = Array.from({ length: limit }, (_, i) => all[Math.floor((i * (all.length - 1)) / (limit - 1))]);
    }
    const geneRows = trackRenderer.arrangeGenesInRows(visibleGenes, viewport.start, viewport.end, operons, settings);
    const layout = trackRenderer.calculateGeneTrackLayout(geneRows, settings);

    // Calculate offset for gene elements if sequence and/or restriction strip is shown
    const RestrictionOverlay =
      typeof GeneRestrictionOverlay !== 'undefined'
        ? GeneRestrictionOverlay
        : typeof window !== 'undefined' && window.GeneRestrictionOverlay
          ? window.GeneRestrictionOverlay
          : typeof require === 'function'
            ? require('./GeneRestrictionOverlay')
            : null;
    const sequenceOffset =
      (settings.showSequence ? settings.sequenceHeight || 25 : 0) +
      (RestrictionOverlay ? RestrictionOverlay.getStripHeight(settings) : 0);

    // Set calculated height including sequence space
    trackContent.style.height = `${Math.max(layout.totalHeight + sequenceOffset, 120)}px`;

    // Create unified draggable container for all gene track elements
    const unifiedContainer = document.createElement('div');
    unifiedContainer.className = 'unified-gene-container';
    unifiedContainer.style.cssText = `
            position: relative;
            width: 100%;
            height: 100%;
            top: ${sequenceOffset}px;
            left: 0;
        `;

    const palette = trackRenderer.genomeBrowser?.chatManager?.pluginManager?.trackPresets?.palette();
    if (palette) settings = { ...settings, pluginPalette: palette };
    // Dispatch based on rendering mode
    if (settings.renderingMode === 'canvas') {
      trackRenderer.renderGeneElementsCanvas(unifiedContainer, geneRows, viewport, layout, operons, settings);
    } else {
      // Create SVG-based gene visualization
      trackRenderer.renderGeneElementsSVG(unifiedContainer, geneRows, viewport, operons, layout, settings);
    }

    // Add statistics and update operons panel
    trackRenderer.addGeneTrackStatistics(trackContent, visibleGenes, operons, settings, layout, geneRows);

    // Add the unified container to trackContent
    trackContent.appendChild(unifiedContainer);
  }

  /**
   * Create Canvas-based gene visualization
   */
  static renderGeneElementsCanvas(trackRenderer, container, geneRows, viewport, layout, operons, settings) {
    // Create or update Canvas renderer
    // Note: We use a lightweight wrapper or check if one exists for this container
    // Since the container is recreated on each render, we might need to be careful with resource management

    // Ensure container is empty or properly set up
    container.innerHTML = '';

    // Clean up any previous genes canvas renderer
    trackRenderer.cleanupCanvasRenderer('genes');

    // We can instantiate the CanvasGenesRenderer directly
    // It handles its own canvas creation and lifecycle
    const renderer = new CanvasGenesRenderer(
      container,
      trackRenderer.projectGeneRows(geneRows, viewport, settings),
      viewport,
      layout,
      operons,
      settings,
      trackRenderer.genomeBrowser
    );

    // Store reference for cleanup and updates
    trackRenderer.canvasRenderers.set('genes', renderer);
  }
  static projectGeneRows(trackRenderer, geneRows, viewport, settings) {
    if (!trackRenderer.isCircularModeEnabled(settings)) return geneRows;
    const length = trackRenderer.getSequenceLength(trackRenderer.genomeBrowser.currentChromosome);
    return geneRows.map(row => row.flatMap(gene => GeneShapeCreators.project(gene, viewport, length)));
  }

  /**
   * Create SVG-based gene visualization
   */
  static renderGeneElementsSVG(trackRenderer, trackContent, geneRows, viewport, operons, layout, settings) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'genes-svg-container');
    svg.style.cssText = `
      display: block;
      width: 100%;
      height: ${layout.totalHeight - layout.rulerHeight}px;
      pointer-events: all;
    `;

    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    const gradientPrefix = `gene-track-${++GeneShapeCreators.gradientScope}`;
    const displayRows = trackRenderer.projectGeneRows(geneRows.slice(0, layout.maxRows), viewport, settings);
    const draw = width => {
      defs.replaceChildren();
      svg.replaceChildren(defs);

      displayRows.forEach((rowGenes, rowIndex) => {
        rowGenes.forEach(gene => {
          const group = trackRenderer.createSVGGeneElement(
            gene,
            viewport,
            operons,
            rowIndex,
            layout,
            settings,
            defs,
            width,
            gradientPrefix
          );
          if (group) svg.appendChild(group);
        });
      });
    };

    trackContent.appendChild(svg);
    let drawnWidth = trackContent.getBoundingClientRect().width;
    if (drawnWidth > 0) draw(drawnWidth);

    // Tracks can be built off-DOM while other tracks load. Wait for the
    // actual layout width and redraw in CSS pixels when it changes.
    const observer = new ResizeObserver(([entry]) => {
      if (!trackContent.isConnected) {
        // A detached track may receive a zero-width notification before mount.
        if (drawnWidth > 0) observer.disconnect();
        return;
      }
      const width = entry.contentRect.width;
      if (width > 0 && width !== drawnWidth) {
        drawnWidth = width;
        draw(width);
      }
    });
    observer.observe(trackContent);
  }

  /**
   * Create individual SVG gene element
   */
  static createSVGGeneElement(
    trackRenderer,
    gene,
    viewport,
    operons,
    rowIndex,
    layout,
    settings,
    defs,
    containerWidth,
    gradientPrefix
  ) {
    // Calculate position and dimensions using adjusted coordinates.
    // Gene coordinates are 1-based (GFF/GenBank), while the sequence/base
    // rendering treats viewport positions as 0-based array indices. Subtract 1
    // from the start so the gene's left edge aligns with the left edge of its
    // first base cell. The end needs no adjustment: a 1-based inclusive end maps
    // to the same value as a 0-based exclusive end.
    const geneStart = Math.max(gene.start - 1, viewport.start);
    const geneEnd = Math.min(gene.end, viewport.end);
    if (geneEnd <= geneStart) return null;

    // Get positioning parameters - use accurate container width (no ruler offset in SVG)
    const viewportRange = viewport.end - viewport.start;
    const y = layout.topPadding + rowIndex * (layout.geneHeight + layout.rowSpacing);
    const x = ((geneStart - viewport.start) / viewportRange) * containerWidth;
    const elementWidth = Math.max(
      ((geneEnd - geneStart) / viewportRange) * containerWidth,
      GeneShapeCreators.minWidth(gene)
    );
    const elementHeight = layout.geneHeight;
    const options = { clipLeft: gene.start - 1 < viewport.start, clipRight: gene.end > viewport.end };

    // Create SVG group for the gene
    const geneGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    geneGroup.setAttribute('class', `svg-gene-element ${gene.type.toLowerCase()}`);
    geneGroup.setAttribute('transform', `translate(${x}, ${y})`);

    // Get operon information and color
    const operonInfo = GeneShapeCreators.operonInfo(trackRenderer.genomeBrowser, gene, operons);

    // Calculate zoom-based stroke width (consistent for all elements at same zoom level)
    // Base range for "normal" zoom (e.g., 10,000 bp = strokeWidth 1.5)
    const baseRange = 10000;
    const zoomFactor = baseRange / viewportRange;
    // Cap stroke width at user-defined maximum (default 1)
    const maxStrokeWidth = settings.maxBorderWidth !== undefined ? settings.maxBorderWidth : 1;
    const strokeWidth = Math.min(maxStrokeWidth, Math.max(0.3, Math.min(2, 1.5 * zoomFactor)));

    const geneShape = GeneShapeCreators.createSVGGeneShape(
      gene,
      elementWidth,
      elementHeight,
      operonInfo,
      { ...options, pluginPalette: settings.pluginPalette },
      strokeWidth,
      defs,
      gradientPrefix
    );
    geneGroup.appendChild(geneShape);

    // Add gene text label if there's enough space
    if (elementWidth > 30) {
      const geneText = GeneShapeCreators.createSVGGeneText(gene, elementWidth, elementHeight, settings);
      if (geneText) {
        geneGroup.appendChild(geneText);
      }
    }

    // Add interaction handlers
    GeneShapeCreators.addSVGGeneInteraction(trackRenderer, geneGroup, gene, operons, operonInfo, rowIndex);

    return geneGroup;
  }

  /**
   * Toggle track layout mode (Expanded → Compact → Group by Type → Expanded)
   */
  static toggleTrackLayout(trackRenderer, trackType, buttonElement) {
    if (trackType !== 'genes') return;

    const settings = trackRenderer.getTrackSettings('genes');
    const currentMode = trackRenderer.normalizeLayoutMode(settings.layoutMode);

    // Cycle through modes: packed → singleRow → groupByType → packed
    const newMode = trackRenderer.getLayoutModeInfo(currentMode).next;

    console.log(`Switching ${trackType} layout from ${currentMode} to ${newMode}`);

    // Update settings
    settings.layoutMode = newMode;
    trackRenderer.trackSettings['genes'] = settings; // Ensure it's saved back

    // Update button appearance
    trackRenderer.updateLayoutButtonAppearance(buttonElement, newMode);

    // Report the now-active layout in the status bar below the track
    const newInfo = trackRenderer.getLayoutModeInfo(newMode);
    const statusMessage = `Genes & Features layout: ${newInfo.label}`;
    if (trackRenderer.genomeBrowser.uiManager) {
      trackRenderer.genomeBrowser.uiManager.updateStatus(statusMessage, { highlight: true, restore: true });
    } else if (trackRenderer.genomeBrowser.updateStatus) {
      trackRenderer.genomeBrowser.updateStatus(statusMessage);
    }

    // Refresh the track to apply changes
    trackRenderer.refreshTrack(trackType);
  }

  /**
   * Normalize a layout mode to one of the three supported arrangements.
   * Migrates legacy keys: 'expanded' and 'compact' were both row-packing
   * arrangements that differed only in glyph size, so they collapse to 'packed'.
   */
  static normalizeLayoutMode(mode) {
    if (mode === 'singleRow' || mode === 'packed' || mode === 'groupByType') return mode;
    // Legacy 'expanded'/'compact' (and anything unknown) → packed rows
    return 'packed';
  }

  /**
   * Single source of truth for layout-mode presentation: icon, human label,
   * and the mode reached by cycling. Click order: packed → singleRow → groupByType → packed.
   *   - packed:      first row as much as possible, overflow into more rows on overlap
   *   - singleRow:   all features on one row, overlaps allowed
   *   - groupByType: one row per feature type, overlaps allowed
   */
  static getLayoutModeInfo(trackRenderer, mode) {
    const layoutInfo = {
      packed: { icon: 'fa-bars', label: 'Packed Rows', next: 'singleRow' },
      singleRow: { icon: 'fa-ellipsis-h', label: 'Single Row', next: 'groupByType' },
      groupByType: { icon: 'fa-layer-group', label: 'Group by Type', next: 'packed' },
    };
    return layoutInfo[trackRenderer.normalizeLayoutMode(mode)];
  }

  /**
   * Toggle circular browsing mode for genes track
   * When enabled, navigation wraps around from end to start and vice versa
   */
  static toggleCircularMode(trackRenderer, button) {
    const currentSettings = trackRenderer.getTrackSettings('genes');
    const newCircularMode = !currentSettings.circularMode;

    console.log(`🔄 Toggling circular mode: ${currentSettings.circularMode} → ${newCircularMode}`);

    // Update settings
    trackRenderer.trackSettings = trackRenderer.trackSettings || {};
    trackRenderer.trackSettings.genes = { ...currentSettings, circularMode: newCircularMode };

    // Save to config
    if (trackRenderer.genomeBrowser.configManager) {
      trackRenderer.genomeBrowser.configManager.set('tracks.genes.settings.circularMode', newCircularMode);
    }

    // Update button appearance
    button.innerHTML = newCircularMode
      ? '<i class="fas fa-circle-notch"></i>'
      : '<i class="fas fa-long-arrow-alt-right"></i>';
    trackRenderer.setTrackControlHint(
      button,
      newCircularMode
        ? 'Circular mode is on. Click to disable wraparound navigation.'
        : 'Circular mode is off. Click to enable wraparound navigation.'
    );
    button.classList.toggle('active', newCircularMode);

    // Update navigation manager with circular mode state
    if (trackRenderer.genomeBrowser.navigationManager) {
      trackRenderer.genomeBrowser.navigationManager.setCircularMode(newCircularMode);
    }

    // Refresh the current view to apply changes
    if (trackRenderer.genomeBrowser.refreshCurrentView) {
      trackRenderer.genomeBrowser.refreshCurrentView();
    } else {
      // Fallback: refresh the genes track directly
      trackRenderer.refreshTrack('genes');
    }

    console.log(`🔄 Circular mode ${newCircularMode ? 'enabled' : 'disabled'}`);
  }

  /**
   * Update circular mode button display to match current trackSettings
   * Called when switching tabs to sync button UI with restored settings
   */
  static updateCircularModeButton(trackRenderer) {
    const circularBtn = document.querySelector('.track-circular-btn');
    if (!circularBtn) return;

    const isCircular = trackRenderer.getTrackSettings('genes').circularMode || false;
    circularBtn.innerHTML = isCircular
      ? '<i class="fas fa-circle-notch"></i>'
      : '<i class="fas fa-long-arrow-alt-right"></i>';
    trackRenderer.setTrackControlHint(
      circularBtn,
      isCircular
        ? 'Circular mode is on. Click to disable wraparound navigation.'
        : 'Circular mode is off. Click to enable wraparound navigation.'
    );
    circularBtn.classList.toggle('active', isCircular);
  }

  /**
   * Update the layout toggle button appearance based on mode
   */
  static updateLayoutButtonAppearance(trackRenderer, buttonElement, mode) {
    if (!buttonElement) return;

    const info = trackRenderer.getLayoutModeInfo(mode);
    const nextLabel = trackRenderer.getLayoutModeInfo(info.next).label;

    buttonElement.innerHTML = `<i class="fas ${info.icon}"></i>`;
    // Tooltip states the currently active mode and what a click switches to
    trackRenderer.setTrackControlHint(buttonElement, `Layout: ${info.label}. Click to switch to ${nextLabel}.`);
    // Expose active mode for styling / inspection
    buttonElement.dataset.layoutMode = mode;
  }

  /**
   * Sync the genes layout button with current settings (called after settings modal save)
   */
  static syncGenesLayoutButton(trackRenderer) {
    const layoutBtn = document.querySelector('.gene-track .track-layout-btn');
    if (!layoutBtn) return;

    const settings = trackRenderer.getTrackSettings('genes');
    const currentMode = trackRenderer.normalizeLayoutMode(settings.layoutMode);
    trackRenderer.updateLayoutButtonAppearance(layoutBtn, currentMode);
  }

  /**
   * Calculate layout parameters for gene track
   */
  static calculateGeneTrackLayout(trackRenderer, geneRows, settings) {
    const layoutMode = trackRenderer.normalizeLayoutMode(settings?.layoutMode);

    // Glyph size is fixed (full-size with labels) across all layout modes
    const geneHeight = settings?.geneHeight || 12;
    const rowSpacing = 6;
    const rulerHeight = 35;
    const bottomPadding = 0;

    // Apply maximal rows setting
    // Promoter strips flank the configured gene rows, even in single-row mode.
    const promoterRows = geneRows.filter(
      row => row.length && row[0].type?.toLowerCase() === 'promoter' && GeneShapeCreators.strand(row[0].strand)
    ).length;
    const maxRows = (Number(settings?.maxRows) || 6) + promoterRows;
    const effectiveRows = Math.min(geneRows.length, maxRows);

    const topPadding = 2;

    return {
      geneHeight,
      rowSpacing,
      rulerHeight,
      topPadding,
      bottomPadding,
      maxRows,
      effectiveRows,
      totalHeight: rulerHeight + topPadding + effectiveRows * (geneHeight + rowSpacing) - rowSpacing + bottomPadding,
      layoutMode, // Pass this through for renderer to use
    };
  }

  /**
   * Get current gene track settings for refresh operations
   */
  static getGeneTrackSettings(trackRenderer) {
    // Delegate to the unified getTrackSettings method
    return trackRenderer.getTrackSettings('genes');
  }

  /**
   * Create individual gene element with improved structure
   */
  static createGeneElement(trackRenderer, gene, viewport, operons, rowIndex, layout, settings) {
    const geneElement = document.createElement('div');

    // Configure element class and style
    trackRenderer.configureGeneElementAppearance(geneElement, gene, viewport, operons, settings);

    // Set position
    trackRenderer.setGeneElementPosition(geneElement, gene, viewport, rowIndex, layout, settings);

    // Add interaction handlers
    trackRenderer.addGeneElementHandlers(geneElement, gene, operons);

    return geneElement;
  }

  /**
   * Configure gene element appearance and styling
   */
  static configureGeneElementAppearance(trackRenderer, geneElement, gene, viewport, operons, settings) {
    // Normalize gene type for CSS class
    let geneType = gene.type.toLowerCase();
    if (geneType.includes('rna') && !['mrna', 'trna', 'rrna'].includes(geneType)) {
      geneType = 'misc_feature';
    }

    geneElement.className = `gene-element ${geneType}`;

    // Add data attributes for reliable gene identification
    geneElement.setAttribute('data-gene-start', gene.start);
    geneElement.setAttribute('data-gene-end', gene.end);
    geneElement.setAttribute('data-gene-type', gene.type);
    const geneNameAttr2 = trackRenderer.genomeBrowser.getQualifierValue(gene.qualifiers, 'gene');
    if (geneNameAttr2) {
      geneElement.setAttribute('data-gene-name', geneNameAttr2);
    }
    const locusTagAttr2 = trackRenderer.genomeBrowser.getQualifierValue(gene.qualifiers, 'locus_tag');
    if (locusTagAttr2) {
      geneElement.setAttribute('data-locus-tag', locusTagAttr2);
    }

    // Get operon information and assign color
    const operonInfo = trackRenderer.genomeBrowser.getGeneOperonInfo(gene, operons);

    // Override CSS background with operon-based color, UNLESS it's a primer
    if (geneType !== 'primer') {
      geneElement.style.background = `linear-gradient(135deg, ${operonInfo.color}, ${trackRenderer.lightenColor(operonInfo.color, 20)})`;
      geneElement.style.borderColor = trackRenderer.darkenColor(operonInfo.color, 20);
    }

    // Add operon-specific CSS classes
    if (operonInfo.isInOperon) {
      geneElement.classList.add('in-operon');
    } else {
      geneElement.classList.add('single-gene');
    }

    // Add user-defined feature styling
    if (gene.userDefined) {
      geneElement.classList.add('user-defined-feature');
    }

    if (gene.strand === -1) {
      geneElement.classList.add('reverse-strand');
    }

    // Check if this gene should be selected (maintain selection state)
    if (
      trackRenderer.genomeBrowser.selectedGene &&
      trackRenderer.genomeBrowser.selectedGene.gene &&
      trackRenderer.genomeBrowser.selectedGene.gene.start === gene.start &&
      trackRenderer.genomeBrowser.selectedGene.gene.end === gene.end &&
      trackRenderer.genomeBrowser.selectedGene.gene.type === gene.type
    ) {
      geneElement.classList.add('selected');
    }
  }

  /**
   * Set gene element position and dimensions
   */
  static setGeneElementPosition(trackRenderer, geneElement, gene, viewport, rowIndex, layout, settings) {
    // Gene coordinates are 1-based; viewport/base rendering is 0-based. Subtract
    // 1 from the start so the gene's left edge aligns with its first base cell.
    const geneStart = Math.max(gene.start - 1, viewport.start);
    const geneEnd = Math.min(gene.end, viewport.end);
    const left = ((geneStart - viewport.start) / (viewport.end - viewport.start)) * 100;
    const width = ((geneEnd - geneStart) / (viewport.end - viewport.start)) * 100;

    geneElement.style.left = `${left}%`;
    geneElement.style.width = `${Math.max(width, 0.3)}%`;

    // Ensure minimum visibility
    if (width < 0.5) {
      geneElement.style.minWidth = '8px';
    }

    // Position based on row arrangement - only show if within maxRows
    if (rowIndex < layout.maxRows) {
      geneElement.style.top = `${layout.rulerHeight + layout.topPadding + rowIndex * (layout.geneHeight + layout.rowSpacing)}px`;
      geneElement.style.height = `${layout.geneHeight}px`;
      geneElement.style.display = 'block';
    } else {
      // Hide genes beyond maxRows
      geneElement.style.display = 'none';
      return; // Don't process text content for hidden genes
    }

    // Apply font settings
    const fontSize = settings?.fontSize || 11;
    const fontFamily = settings?.fontFamily || 'Arial, sans-serif';
    geneElement.style.fontSize = `${fontSize}px`;
    geneElement.style.fontFamily = fontFamily;
    geneElement.style.lineHeight = `${layout.geneHeight}px`;

    // Set text content and shape based on available space
    const geneName =
      trackRenderer.genomeBrowser.getQualifierValue(gene.qualifiers, 'gene') ||
      trackRenderer.genomeBrowser.getQualifierValue(gene.qualifiers, 'locus_tag') ||
      trackRenderer.genomeBrowser.getQualifierValue(gene.qualifiers, 'product') ||
      gene.type;

    if (width < 1.0) {
      // Very small genes: use triangle shape with directional indicator
      geneElement.classList.add('gene-triangle-shape');
      geneElement.innerHTML = gene.strand === -1 ? '◀' : '▶';
      geneElement.style.textAlign = 'center';
      geneElement.style.fontSize = '10px';
      geneElement.style.lineHeight = `${layout.geneHeight}px`;
      geneElement.style.fontWeight = 'bold';
    } else if (width < 2.0) {
      // Small genes: use arrow indicator with abbreviated name
      geneElement.classList.add('gene-arrow-shape');
      const arrow = gene.strand === -1 ? '◂' : '▸';
      const shortName = geneName.length > 2 ? geneName.substring(0, 2) : geneName;
      geneElement.innerHTML = `${arrow}${shortName}`;
      geneElement.style.fontSize = '9px';
      geneElement.style.fontWeight = 'bold';
    } else if (width > 2) {
      geneElement.textContent = geneName.length > 12 ? geneName.substring(0, 12) + '...' : geneName;
    } else {
      geneElement.textContent = geneName.substring(0, 3);
    }

    // Create comprehensive tooltip
    trackRenderer.setGeneElementTooltip(geneElement, gene, geneName, rowIndex);
  }

  /**
   * Set comprehensive tooltip for gene element
   */
  static setGeneElementTooltip(trackRenderer, geneElement, gene, geneName, rowIndex) {
    const geneInfo = `${geneName} (${gene.type})`;
    const positionInfo = `${gene.start}-${gene.end} (${gene.strand === -1 ? '-' : '+'} strand)`;
    const operonInfo = trackRenderer.genomeBrowser.getGeneOperonInfo(gene, []);
    const operonInfo_display = operonInfo.isInOperon ? `\nOperon: ${operonInfo.operonName}` : '\nSingle gene';
    const rowInfo = `\nRow: ${rowIndex + 1}`;

    geneElement.title = `${geneInfo}\nPosition: ${positionInfo}${operonInfo_display}${rowInfo}`;
  }

  /**
   * Add interaction handlers to gene element
   */
  static addGeneElementHandlers(trackRenderer, geneElement, gene, operons) {
    geneElement.addEventListener('click', () => {
      const operonInfo = trackRenderer.genomeBrowser.getGeneOperonInfo(gene, operons);
      trackRenderer.showGeneDetails(gene, operonInfo);
    });
  }

  /**
   * Add statistics and update sidebar with improved organization
   */
  static addGeneTrackStatistics(trackRenderer, container, visibleGenes, operons, settings, layout, rowsForRender) {
    const geneRows =
      rowsForRender ||
      trackRenderer.arrangeGenesInRows(
        visibleGenes,
        trackRenderer.getCurrentViewport().start,
        trackRenderer.getCurrentViewport().end,
        operons,
        settings
      );
    if (!layout) layout = trackRenderer.calculateGeneTrackLayout(geneRows, settings);

    // Count visible and hidden genes

    let visibleGenesCount = 0;
    let hiddenGenesCount = 0;

    geneRows.forEach((rowGenes, rowIndex) => {
      if (rowIndex < layout.maxRows) {
        visibleGenesCount += rowGenes.length;
      } else {
        hiddenGenesCount += rowGenes.length;
      }
    });

    // Create statistics text
    const rows = Math.min(geneRows.length, layout.maxRows);
    const statsText = rows === 1 ? '{{features}} features in {{rows}} row' : '{{features}} features in {{rows}} rows';
    const statsElement = trackRenderer.createStatsElement('', 'gene-stats', `top: ${layout.rulerHeight + 5}px;`);
    const stats = document.createElement('span');
    stats.textContent = `${visibleGenesCount} features in ${rows} ${rows === 1 ? 'row' : 'rows'}`;
    window.i18nManager?.bindMessage(stats, statsText, { features: visibleGenesCount, rows });
    statsElement.appendChild(stats);
    if (hiddenGenesCount > 0) {
      const hidden = document.createElement('span');
      hidden.textContent = `(${hiddenGenesCount} hidden)`;
      window.i18nManager?.bindMessage(hidden, '({{count}} hidden)', { count: hiddenGenesCount });
      statsElement.append(' ', hidden);
    }
    container.appendChild(statsElement);

    // Update sidebar operons panel
    const visibleOperons = new Set();
    geneRows.forEach((rowGenes, rowIndex) => {
      if (rowIndex < layout.maxRows) {
        rowGenes.forEach(gene => {
          const operonInfo = trackRenderer.genomeBrowser.getGeneOperonInfo(gene, operons);
          if (operonInfo.isInOperon) {
            visibleOperons.add(operonInfo.operonName);
          }
        });
      }
    });

    trackRenderer.updateOperonsPanel(operons, visibleOperons);
  }

  // New method to dispatch gene arrangement based on layout mode
  static arrangeGenesInRows(trackRenderer, genes, viewStart, viewEnd, operons, settings) {
    const layoutMode = trackRenderer.normalizeLayoutMode(settings?.layoutMode);
    console.log(`Arranging genes with layout mode: ${layoutMode}`);

    const { forward, reverse, other } = GeneShapeCreators.splitPromoters(genes);
    let rows = [];
    if (other.length) {
      if (layoutMode === 'groupByType') rows = trackRenderer.arrangeGenesByType(other, settings);
      else if (layoutMode === 'singleRow') rows = trackRenderer.arrangeGenesSingleRow(other);
      else rows = trackRenderer.arrangeGenesCompactly(other, operons, settings);
    }
    // Apply the gene limit before appending the lower strip so it cannot be clipped.
    rows = rows.slice(0, settings?.maxRows || 6);
    if (forward.length) rows.unshift(forward);
    if (reverse.length) rows.push(reverse);
    return rows;
  }

  // Arranges all genes on a single row, regardless of overlap
  static arrangeGenesSingleRow(genes) {
    if (!genes || genes.length === 0) return [];
    const sortedGenes = [...genes].sort((a, b) => a.start - b.start);
    console.log(`arrangeGenesSingleRow result: ${sortedGenes.length} features on 1 row`);
    return [sortedGenes];
  }

  // New: Arranges genes by feature type - consolidates all same-type elements on a single row
  static arrangeGenesByType(genes, settings) {
    const sortedGenes = [...genes].sort((a, b) => a.start - b.start);
    const typeMap = new Map();

    // Define a canonical order for feature types
    const typeOrder = [
      'CDS',
      'gene',
      'mRNA',
      'promoter',
      'terminator',
      'regulatory',
      'tRNA',
      'rRNA',
      'repeat_region',
      'misc_feature',
    ];

    // Initialize the map to maintain order
    typeOrder.forEach(type => typeMap.set(type, []));

    // Group genes by their type
    sortedGenes.forEach(gene => {
      const type = typeOrder.includes(gene.type) ? gene.type : 'misc_feature';
      if (!typeMap.has(type)) {
        // For types not in our canonical order
        typeMap.set(type, []);
      }
      typeMap.get(type).push(gene);
    });

    const finalRows = [];
    // Iterate over the ordered map to build final rows
    // CHANGE: Consolidate all elements of the same type onto a SINGLE row (allowing overlaps)
    for (const [, genesForType] of typeMap.entries()) {
      if (genesForType.length === 0) continue;

      // All genes of this type go on ONE row (overlaps are allowed)
      finalRows.push(genesForType);
    }

    console.log(`arrangeGenesByType result: created ${finalRows.length} rows (one per type with elements)`);
    return finalRows;
  }

  // New: Arranges genes compactly, forcing into maxRows and allowing overlaps
  static arrangeGenesCompactly(trackRenderer, genes, operons, settings) {
    const maxRows = settings?.maxRows || 6;
    const showOperonsSameRow = settings?.showOperonsSameRow || false;

    const sortedGenes = [...genes].sort((a, b) => a.start - b.start);
    const idealRows = [];

    // First, arrange into ideal non-overlapping rows
    if (showOperonsSameRow && operons && operons.length > 0) {
      // Complex logic to group operons (simplified for brevity, can be enhanced)
      const operonGroups = new Map();
      const singleGenes = [];

      sortedGenes.forEach(gene => {
        const operonInfo = trackRenderer.genomeBrowser.getGeneOperonInfo(gene, operons);
        if (operonInfo.isInOperon) {
          if (!operonGroups.has(operonInfo.operonName)) operonGroups.set(operonInfo.operonName, []);
          operonGroups.get(operonInfo.operonName).push(gene);
        } else {
          singleGenes.push(gene);
        }
      });

      const placeInRows = (geneList, rows) => {
        geneList.forEach(gene => {
          let placed = false;
          for (let i = 0; i < rows.length; i++) {
            if (!rows[i].some(existing => trackRenderer.genesOverlap(gene, existing))) {
              rows[i].push(gene);
              placed = true;
              break;
            }
          }
          if (!placed) rows.push([gene]);
        });
      };

      for (const operonGenes of operonGroups.values()) {
        placeInRows(operonGenes, idealRows); // Simplified handling
      }
      placeInRows(singleGenes, idealRows);
    } else {
      // Original simpler algorithm for non-operon mode or no operons
      sortedGenes.forEach(gene => {
        let placed = false;
        for (const row of idealRows) {
          // Starts are sorted and each row is non-overlapping, so only
          // its last interval can extend into this one.
          if (!trackRenderer.genesOverlap(gene, row[row.length - 1])) {
            row.push(gene);
            placed = true;
            break;
          }
        }
        if (!placed) {
          idealRows.push([gene]);
        }
      });
    }

    // Now, squash rows if they exceed maxRows
    if (idealRows.length > maxRows) {
      const finalRows = idealRows.slice(0, maxRows);
      for (let i = maxRows; i < idealRows.length; i++) {
        for (const gene of idealRows[i]) {
          // Distribute genes from extra rows into the allowed rows
          finalRows[i % maxRows].push(gene);
        }
      }
      console.log(`arrangeGenesCompactly result: squashed ${idealRows.length} rows into ${finalRows.length}`);
      return finalRows;
    } else {
      console.log(`arrangeGenesCompactly result: created ${idealRows.length} rows`);
      return idealRows;
    }
  }

  // Old method, kept for reference. New method dispatches based on layout mode.
  static arrangeGenesInRows_legacy(trackRenderer, genes, viewStart, viewEnd, operons, settings) {
    // Get settings with defaults
    const maxRows = settings?.maxRows || 6;
    const showOperonsSameRow = settings?.showOperonsSameRow || false;

    console.log(
      `arrangeGenesInRows: maxRows=${maxRows}, showOperonsSameRow=${showOperonsSameRow}, totalGenes=${genes.length}`
    );

    // Sort genes by start position
    const sortedGenes = [...genes].sort((a, b) => a.start - b.start);
    const rows = [];

    if (showOperonsSameRow && operons && operons.length > 0) {
      // Group genes by operons first
      const operonGroups = new Map();
      const singleGenes = [];

      sortedGenes.forEach(gene => {
        const operonInfo = trackRenderer.genomeBrowser.getGeneOperonInfo(gene, operons);
        if (operonInfo.isInOperon) {
          if (!operonGroups.has(operonInfo.operonName)) {
            operonGroups.set(operonInfo.operonName, []);
          }
          operonGroups.get(operonInfo.operonName).push(gene);
        } else {
          singleGenes.push(gene);
        }
      });

      // Process operon groups first (try to place all genes of an operon in the same row)
      for (const [, operonGenes] of operonGroups) {
        // Sort operon genes by position
        operonGenes.sort((a, b) => a.start - b.start);

        // Try to find a row that can fit all operon genes
        let placedInExistingRow = false;

        for (let rowIndex = 0; rowIndex < rows.length && rowIndex < maxRows; rowIndex++) {
          const row = rows[rowIndex];
          let canPlaceAll = true;

          // Check if all operon genes can fit in this row
          for (const operonGene of operonGenes) {
            let conflicts = false;
            for (const existingGene of row) {
              if (trackRenderer.genesOverlap(operonGene, existingGene)) {
                conflicts = true;
                break;
              }
            }
            if (conflicts) {
              canPlaceAll = false;
              break;
            }
          }

          if (canPlaceAll) {
            // Add all operon genes to this row
            row.push(...operonGenes);
            placedInExistingRow = true;
            break;
          }
        }

        // If couldn't place in existing row and we haven't reached max rows, create new row
        if (!placedInExistingRow && rows.length < maxRows) {
          rows.push([...operonGenes]);
        } else if (!placedInExistingRow) {
          // If we've reached max rows, place operon genes in available rows with space
          operonGenes.forEach(gene => {
            let placed = false;
            for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
              const row = rows[rowIndex];
              let canPlace = true;

              for (const existingGene of row) {
                if (trackRenderer.genesOverlap(gene, existingGene)) {
                  canPlace = false;
                  break;
                }
              }

              if (canPlace) {
                row.push(gene);
                placed = true;
                break;
              }
            }

            // If still can't place, add to the last row (genes will overlap)
            if (!placed && rows.length > 0) {
              rows[rows.length - 1].push(gene);
            }
          });
        }
      }

      // Process single genes
      singleGenes.forEach(gene => {
        let placed = false;

        // Try to place in existing rows
        for (let rowIndex = 0; rowIndex < rows.length && rowIndex < maxRows; rowIndex++) {
          const row = rows[rowIndex];
          let canPlace = true;

          for (const existingGene of row) {
            if (trackRenderer.genesOverlap(gene, existingGene)) {
              canPlace = false;
              break;
            }
          }

          if (canPlace) {
            row.push(gene);
            placed = true;
            break;
          }
        }

        // If couldn't place in existing row and we haven't reached max rows, create new row
        if (!placed && rows.length < maxRows) {
          rows.push([gene]);
        } else if (!placed && rows.length > 0) {
          // If we've reached max rows, add to the last row (genes will overlap)
          rows[rows.length - 1].push(gene);
        }
      });
    } else {
      // Original algorithm: place genes without operon grouping
      sortedGenes.forEach(gene => {
        let placed = false;

        // Try to place gene in existing rows (up to maxRows)
        for (let rowIndex = 0; rowIndex < rows.length && rowIndex < maxRows; rowIndex++) {
          const row = rows[rowIndex];
          let canPlace = true;

          // Check if gene overlaps with any gene in this row
          for (const existingGene of row) {
            if (trackRenderer.genesOverlap(gene, existingGene)) {
              canPlace = false;
              break;
            }
          }

          if (canPlace) {
            row.push(gene);
            placed = true;
            break;
          }
        }

        // If couldn't place in existing row and we haven't reached max rows, create new row
        if (!placed && rows.length < maxRows) {
          rows.push([gene]);
        } else if (!placed && rows.length > 0) {
          // If we've reached max rows, add to the last row (genes will overlap)
          rows[rows.length - 1].push(gene);
        }
      });
    }

    console.log(`arrangeGenesInRows result: created ${rows.length} rows`);
    return rows;
  }
  static genesOverlap(gene1, gene2) {
    const buffer = 10; // Reduced buffer from 50bp to 10bp for tighter packing
    return gene1.start < gene2.end + buffer && gene1.end + buffer > gene2.start;
  }

  /**
   * Show context menu for gene elements
   */
  static showGeneContextMenu(trackRenderer, event, gene) {
    // Remove any existing context menu
    const existingMenu = document.querySelector('.gene-context-menu');
    if (existingMenu) {
      existingMenu.remove();
    }

    // Create context menu
    const menu = document.createElement('div');
    menu.className = 'gene-context-menu';
    menu.style.cssText = `
            position: fixed;
            left: ${event.clientX}px;
            top: ${event.clientY}px;
            background: var(--macos-surface-elevated, var(--bg-primary, white));
            color: var(--text-primary, #1f2937);
            border: 1px solid var(--border-color, #ccc);
            border-radius: 8px;
            box-shadow: var(--macos-popover-shadow, 0 2px 10px rgba(0,0,0,0.2));
            z-index: 10000;
            min-width: 180px;
            padding: 4px;
            font-size: 13px;
        `;

    // Create menu items
    const menuItems = [
      {
        text: 'View Details',
        icon: 'fas fa-info-circle',
        action: () => trackRenderer.showGeneDetails(gene),
      },
      {
        text: 'Open in New Tab',
        icon: 'fas fa-external-link-alt',
        action: () => {
          if (trackRenderer.genomeBrowser.viewManager) {
            trackRenderer.genomeBrowser.viewManager.createViewForGene(gene);
          }
        },
      },
      {
        text: 'Copy Gene Info',
        icon: 'fas fa-copy',
        action: () => {
          const geneInfo = `Gene: ${gene.name || gene.id || 'Unknown'}\nPosition: ${gene.start}-${gene.end}\nStrand: ${gene.strand}\nType: ${gene.type}`;
          navigator.clipboard.writeText(geneInfo);
        },
      },
    ];

    menuItems.forEach((item, index) => {
      const menuItem = document.createElement('div');
      menuItem.className = 'context-menu-item';
      menuItem.style.cssText = `
                padding: 7px 10px;
                border-radius: 5px;
                cursor: pointer;
                display: flex;
                align-items: center;
                gap: 8px;
                color: var(--text-primary, #1f2937);
                border-bottom: ${index < menuItems.length - 1 ? '1px solid var(--border-subtle, #eee)' : 'none'};
            `;

      menuItem.innerHTML = `
                <i class="${item.icon}" style="color: var(--text-secondary, #666); width: 14px;"></i>
                <span>${item.text}</span>
            `;

      menuItem.addEventListener('mouseenter', () => {
        menuItem.style.backgroundColor = 'var(--macos-hover-tint, var(--bg-tertiary, #f5f5f5))';
      });

      menuItem.addEventListener('mouseleave', () => {
        menuItem.style.backgroundColor = 'transparent';
      });

      menuItem.addEventListener('click', () => {
        item.action();
        menu.remove();
      });

      menu.appendChild(menuItem);
    });

    // Add to document
    document.body.appendChild(menu);

    // Remove menu when clicking elsewhere
    const removeMenu = e => {
      if (!menu.contains(e.target)) {
        menu.remove();
        document.removeEventListener('click', removeMenu);
      }
    };

    setTimeout(() => {
      document.addEventListener('click', removeMenu);
    }, 0);

    // Adjust menu position if it goes off screen
    const rect = menu.getBoundingClientRect();
    if (rect.right > window.innerWidth) {
      menu.style.left = event.clientX - rect.width + 'px';
    }
    if (rect.bottom > window.innerHeight) {
      menu.style.top = event.clientY - rect.height + 'px';
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = GeneTrackRenderer;
} else {
  window.GeneTrackRenderer = GeneTrackRenderer;
}

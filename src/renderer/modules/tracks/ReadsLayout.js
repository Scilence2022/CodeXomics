class ReadsLayout {
  /**
   * Install (once per TrackRenderer instance) a single pair of document-level
   * mousemove/mouseup listeners shared by every reads-track scrollbar-thumb
   * drag, gated by one active-drag slot - mirrors NavigationManager's
   * dragState.isDragging pattern. Without this, re-creating the scrollable
   * track on every pan/zoom used to add a fresh pair of document listeners
   * that were never removed, leaking one pair per render.
   */
  static ensureReadsScrollDragHandlers(trackRenderer) {
    if (trackRenderer._readsScrollDragInit) return;
    trackRenderer._readsScrollDragInit = true;
    trackRenderer._readsScrollDrag = null; // { onMove(clientY), onEnd() } | null

    document.addEventListener('mousemove', e => {
      if (trackRenderer._readsScrollDrag) trackRenderer._readsScrollDrag.onMove(e.clientY);
    });
    document.addEventListener('mouseup', () => {
      if (trackRenderer._readsScrollDrag) {
        const drag = trackRenderer._readsScrollDrag;
        trackRenderer._readsScrollDrag = null;
        drag.onEnd();
      }
    });
  }

  /**
   * Create scrollable reads track with vertical scrolling capability
   */
  static createScrollableReadsTrack(trackRenderer, trackContent, readRows, viewport, layout, settings) {
    const { readHeight, rowSpacing, topPadding, bottomPadding, trackHeight } = layout;
    const rowHeight = readHeight + rowSpacing;

    // The track container is exactly the configured height. Coverage/reference
    // bands are already pinned at the top of trackContent (created by the
    // caller); the reads scroll in the space below them, which stretches to
    // the bottom of the container and therefore adapts to the container's
    // actual height (e.g. after a splitter resize).
    trackContent.style.height = `${trackHeight}px`;
    trackContent.style.position = 'relative';
    trackContent.style.overflow = 'hidden';

    // Keep coverage/reference visible, but skip all read rows when hidden.
    if (!trackRenderer.isReadsComponentVisible(settings, 'showReads', 'readsReads')) {
      return;
    }

    trackRenderer.ensureReadsScrollDragHandlers();

    // Full height of all rows (the scrollable content). Bands are NOT included
    // here - they live outside the scroll viewport.
    const contentHeight = Math.max(0, readRows.length * rowHeight - rowSpacing) + bottomPadding;

    // Scroll viewport: everything below the fixed bands, stretched to the
    // container bottom so it tracks the real container height.
    const scrollContainer = document.createElement('div');
    scrollContainer.className = 'reads-scroll-container';
    scrollContainer.style.cssText = `
            position: absolute;
            top: ${topPadding}px;
            left: 0;
            right: 0;
            bottom: 0;
            overflow: hidden;
            cursor: grab;
        `;

    const contentViewport = document.createElement('div');
    contentViewport.className = 'reads-content-viewport';
    contentViewport.style.cssText = `
            position: relative;
            width: 100%;
            height: ${contentHeight}px;
            transform: translateY(0px);
            will-change: transform;
        `;

    // Render ALL rows once at y=0; scrolling is a cheap transform, not a
    // per-scroll re-render. Bands are outside this viewport, so no top offset.
    trackRenderer.renderVisibleRows(
      contentViewport,
      readRows,
      viewport,
      readHeight,
      rowSpacing,
      0,
      0,
      readRows.length,
      settings,
      layout.containerWidth
    );

    scrollContainer.appendChild(contentViewport);

    // The scrollbar owns the scroll state and measures the live viewport
    // height, so scrolling stays correct across container/splitter resizes.
    const scrollbar = trackRenderer.createVerticalScrollbar({
      scrollContainer,
      contentViewport,
      contentHeight,
      initialViewportHeight: Math.max(0, trackHeight - topPadding),
      top: topPadding,
      trackContent,
    });

    trackContent.appendChild(scrollContainer);
    trackContent.appendChild(scrollbar);
  }

  /**
   * Create an overlay vertical scrollbar for the reads track.
   *
   * It floats over the right edge and reserves NO horizontal space: the
   * container is transparent to pointer events (only the thumb is
   * interactive) so the reads content spans the full track width exactly
   * like every other track - this is what fixes the "scrollbar takes up
   * space / right edge misaligns" problem. The thumb is thin and translucent
   * and auto-hides when the track is not hovered or recently scrolled.
   */
  static createVerticalScrollbar(
    trackRenderer,
    { scrollContainer, contentViewport, contentHeight, initialViewportHeight, top, trackContent }
  ) {
    const scrollbarWidth = 10;

    // Transparent, non-space-reserving overlay aligned with the reads area
    // (below the fixed bands). pointer-events:none so it never occludes reads;
    // only the thumb re-enables pointers.
    const scrollbar = document.createElement('div');
    scrollbar.className = 'reads-vertical-scrollbar';
    scrollbar.style.cssText = `
            position: absolute;
            top: ${top}px;
            right: 0;
            bottom: 0;
            width: ${scrollbarWidth}px;
            background: transparent;
            pointer-events: none;
            opacity: 0;
            transition: opacity 0.15s ease-out;
            z-index: 100;
        `;

    // Slim translucent thumb
    const thumb = document.createElement('div');
    thumb.className = 'scrollbar-thumb';
    thumb.style.cssText = `
            position: absolute;
            top: 0;
            right: 1px;
            width: ${scrollbarWidth - 3}px;
            background-color: rgba(100, 100, 100, 0.55);
            border-radius: 4px;
            cursor: pointer;
            pointer-events: auto;
            transition: background-color 0.2s;
        `;
    thumb.addEventListener('mouseenter', () => {
      thumb.style.backgroundColor = 'rgba(80, 80, 80, 0.85)';
    });
    thumb.addEventListener('mouseleave', () => {
      thumb.style.backgroundColor = 'rgba(100, 100, 100, 0.55)';
    });

    // Scroll + geometry state. viewportHeight is tracked live (ResizeObserver)
    // so splitter/preserved-height changes keep the scroll math correct.
    let viewportHeight = Math.max(0, initialViewportHeight);
    let scrollTop = 0;
    const maxScroll = () => Math.max(0, contentHeight - viewportHeight);
    const thumbHeightPx = () => Math.max(20, (viewportHeight / Math.max(1, contentHeight)) * viewportHeight);

    const applyThumb = () => {
      const max = maxScroll();
      if (max <= 0) {
        thumb.style.display = 'none';
        return;
      }
      thumb.style.display = 'block';
      const thumbHeight = thumbHeightPx();
      const thumbTravel = viewportHeight - thumbHeight;
      thumb.style.height = `${thumbHeight}px`;
      thumb.style.top = `${(scrollTop / max) * thumbTravel}px`;
    };

    const scrollTo = value => {
      scrollTop = Math.max(0, Math.min(maxScroll(), value));
      contentViewport.style.transform = `translateY(${-scrollTop}px)`;
      applyThumb();
    };

    // Auto-hide reveal
    let hideTimer = null;
    let hovered = false;
    const show = () => {
      if (maxScroll() > 0) scrollbar.style.opacity = '1';
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
    };
    const scheduleHide = () => {
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        if (!hovered && !trackRenderer._readsScrollDrag) scrollbar.style.opacity = '0';
      }, 700);
    };
    if (trackContent) {
      trackContent.addEventListener('mouseenter', () => {
        hovered = true;
        show();
      });
      trackContent.addEventListener('mouseleave', () => {
        hovered = false;
        scheduleHide();
      });
    }

    // Thumb drag - shares the single document-level drag slot installed by
    // ensureReadsScrollDragHandlers (no per-render listeners).
    thumb.addEventListener('mousedown', e => {
      e.preventDefault();
      e.stopPropagation();
      const dragStartY = e.clientY;
      const startScrollTop = scrollTop;
      document.body.style.userSelect = 'none';
      show();

      trackRenderer._readsScrollDrag = {
        onMove: clientY => {
          const deltaY = clientY - dragStartY;
          const thumbTravel = viewportHeight - thumbHeightPx();
          const scrollDelta = thumbTravel > 0 ? (deltaY / thumbTravel) * maxScroll() : 0;
          scrollTo(startScrollTop + scrollDelta);
        },
        onEnd: () => {
          document.body.style.userSelect = '';
          scheduleHide();
        },
      };
    });

    // Mouse wheel: plain wheel scrolls the rows when there's overflow,
    // Ctrl/Cmd+wheel always delegates to zoom.
    scrollContainer.addEventListener('wheel', e => {
      if (e.ctrlKey || e.metaKey) return;
      if (maxScroll() <= 0) return;
      e.preventDefault();
      scrollTo(scrollTop + e.deltaY * 2);
      show();
      scheduleHide();
    });

    // Keep geometry correct when the container (and thus the viewport) is
    // resized - e.g. via the track splitter, or the preserved-height restore
    // that runs after this element is built.
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        const h = scrollContainer.clientHeight;
        if (h > 0 && Math.abs(h - viewportHeight) >= 1) {
          viewportHeight = h;
          scrollTo(scrollTop); // reclamp + reposition thumb for the new height
        }
      });
      ro.observe(scrollContainer);
    }

    // API for the content-drag handler and external callers
    scrollbar._scrollTo = scrollTo;
    scrollbar._getScrollTop = () => scrollTop;
    scrollbar._show = show;
    scrollbar._scheduleHide = scheduleHide;

    applyThumb();
    scrollbar.appendChild(thumb);
    return scrollbar;
  }

  /**
   * Render only visible rows for performance
   */
  static renderVisibleRows(
    trackRenderer,
    container,
    readRows,
    viewport,
    readHeight,
    rowSpacing,
    topPadding,
    startRow,
    endRow,
    settings,
    layoutWidth = 0
  ) {
    // The content viewport is not attached yet on the initial render, so use
    // the width captured during layout before falling back to DOM measurement.
    const containerWidth = layoutWidth || container.parentElement?.getBoundingClientRect().width || 800;

    // Check rendering mode - support Canvas in scrollable reads
    const renderingMode = settings.renderingMode || 'canvas';
    console.log(`🔧 [DEBUG] [renderVisibleRows] Using rendering mode: ${renderingMode}`);

    if (renderingMode === 'canvas') {
      // Use Canvas rendering for scrollable reads
      trackRenderer.renderVisibleRowsCanvas(
        container,
        readRows,
        viewport,
        readHeight,
        rowSpacing,
        topPadding,
        startRow,
        endRow,
        settings,
        containerWidth
      );
      return;
    }

    // Create SVG for visible rows (default behavior)
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const visibleRowCount = endRow - startRow;
    const svgHeight = visibleRowCount * (readHeight + rowSpacing);

    svg.setAttribute('width', '100%');
    svg.setAttribute('height', svgHeight);
    svg.setAttribute('viewBox', `0 0 ${containerWidth} ${svgHeight}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('class', 'reads-svg-container scrollable');
    svg.style.position = 'absolute';
    svg.style.top = `${topPadding + startRow * (readHeight + rowSpacing)}px`;
    svg.style.left = '0';
    svg.style.pointerEvents = 'all';

    // Create definitions for gradients
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    trackRenderer.createReadGradients(defs, settings);
    svg.appendChild(defs);

    // Check if we should show sequences based on zoom level
    console.log(`🎯 [ScrollableReads] Sequence display check in renderVisibleRows:`, {
      showSequencesSetting: settings.showSequences,
      forceSequencesSetting: settings.forceSequences,
      autoFontSizeSetting: settings.autoFontSize,
      allSettings: settings,
    });

    const showSequences =
      settings.showSequences &&
      trackRenderer.shouldShowSequences(viewport.start, viewport.end, containerWidth, settings);

    console.log(`🎯 [ScrollableReads] Final sequence display decision: ${showSequences}`);

    // Reference sequence is now handled as fixed element above the scrollable area

    // Render visible rows
    for (let rowIndex = startRow; rowIndex < endRow && rowIndex < readRows.length; rowIndex++) {
      const rowReads = readRows[rowIndex];
      const relativeRowIndex = rowIndex - startRow;

      rowReads.forEach(read => {
        // In scrollable mode, calculate reference spacing separately
        const referenceSpacing = settings.showReference !== false ? readHeight + 5 : 0;
        const readGroup = trackRenderer.createSVGReadElement(
          read,
          viewport.start,
          viewport.end,
          viewport.end - viewport.start,
          readHeight,
          relativeRowIndex,
          rowSpacing,
          referenceSpacing, // Pass reference spacing as topPadding in scrollable mode
          containerWidth,
          settings
        );
        if (readGroup) {
          svg.appendChild(readGroup);

          // Add sequence text if zoom level is sufficient
          if (showSequences && read.sequence) {
            console.log(`🧬 [ScrollableReads] Creating sequence for read:`, {
              readId: read.id,
              sequence: read.sequence ? read.sequence.substring(0, 20) + '...' : 'NO_SEQUENCE',
              sequenceLength: read.sequence ? read.sequence.length : 0,
            });
            const sequenceGroup = trackRenderer.createSVGSequenceElement(
              read,
              viewport.start,
              viewport.end,
              viewport.end - viewport.start,
              readHeight,
              relativeRowIndex,
              rowSpacing,
              0,
              containerWidth,
              settings
            ); // Use 0 padding in scrollable mode
            if (sequenceGroup) {
              svg.appendChild(sequenceGroup);
              console.log(`✅ [ScrollableReads] Sequence element added for read: ${read.id}`);
            } else {
              console.log(`❌ [ScrollableReads] No sequence element created for read: ${read.id}`);
            }
          } else if (showSequences && !read.sequence) {
            console.log(`⚠️ [ScrollableReads] Sequence display enabled but read has no sequence:`, {
              readId: read.id,
              hasSequence: !!read.sequence,
              showSequences: showSequences,
            });
          }
        }
      });
    }

    container.appendChild(svg);

    console.log(`📜 [ScrollableReads] Rendered rows ${startRow}-${endRow - 1} (${visibleRowCount} rows) in SVG`);
  }

  /**
   * Render visible rows using Canvas for high performance.
   *
   * Delegates to the same full-featured CanvasReadsRenderer engine (and the
   * same option shape) as renderReadsElementsCanvas, instead of the old
   * simplified draw-a-rect-per-read duplicate - so scrollable Canvas mode
   * renders identically (colors, mismatch highlighting, sequence letters) to
   * non-scrollable Canvas mode.
   */
  static renderVisibleRowsCanvas(
    container,
    readRows,
    viewport,
    readHeight,
    rowSpacing,
    topPadding,
    startRow,
    endRow,
    settings,
    containerWidth
  ) {
    const visibleRows = readRows.slice(startRow, endRow);
    const canvasHeight = visibleRows.length * (readHeight + rowSpacing);

    // Outer wrapper controls absolute positioning within the scroll viewport;
    // CanvasReadsRenderer takes full ownership of its own container's style
    // (position: relative/height: auto), so it gets a separate inner div
    // rather than this positioned wrapper.
    const wrapper = document.createElement('div');
    wrapper.className = 'reads-canvas-container scrollable';
    wrapper.style.cssText = `
            position: absolute;
            top: ${topPadding + startRow * (readHeight + rowSpacing)}px;
            left: 0;
            width: 100%;
            height: ${canvasHeight}px;
            overflow: hidden;
        `;

    const innerContainer = document.createElement('div');
    wrapper.appendChild(innerContainer);

    const canvasOptions = {
      readHeight,
      rowSpacing,
      topPadding: 0,
      bottomPadding: 0,
      showSequences: settings.showSequences || false,
      forceSequences: settings.forceSequences || false,
      showReference: false, // Reference is a fixed element above the scroll viewport
      showCoverage: false, // Coverage is a fixed element above the scroll viewport
      autoFontSize: settings.autoFontSize !== false,
      minFontSize: 8,
      maxFontSize: 14,
      referenceFontSize: settings.referenceFontSize || 12,
      sequenceFontSize: settings.sequenceFontSize || 6,
      qualityColoring: settings.showQualityColors || false,
      strandColoring: !settings.showQualityColors,
      mismatchHighlight: settings.highlightMismatches !== false,
      showMutations: settings.showMutations || false,
      backgroundColor: 'transparent',
      forwardColor: settings.forwardColor || '#00b894',
      reverseColor: settings.reverseColor || '#f39c12',
      pairedColor: settings.pairedColor || '#6c5ce7',
      mismatchColor: settings.mismatchColor || '#ff6b6b',
      opacity: settings.opacity || 0.9,
      minWidth: settings.minWidth || 2,
    };

    if (typeof CanvasReadsRenderer === 'undefined') {
      console.warn('⚠️ [ScrollableReads] CanvasReadsRenderer not available, skipping Canvas row render');
      return;
    }

    const canvasRenderer = new CanvasReadsRenderer(innerContainer, visibleRows, viewport, canvasOptions);
    container.appendChild(wrapper);
    canvasRenderer.render();
  }

  // New method to arrange reads into non-overlapping rows
  static arrangeReadsInRows(trackRenderer, reads) {
    const sortedReads = [...reads].sort((a, b) => a.start - b.start);
    const rows = [];

    // The tail of a row determines whether a later, well-formed interval fits.
    // Keep the pairwise overlap check for records with irregular coordinates.
    if (
      !sortedReads.every(read => Number.isFinite(read.start) && Number.isFinite(read.end) && read.start <= read.end)
    ) {
      for (const read of sortedReads) {
        const row = rows.find(candidate => candidate.every(existing => !trackRenderer.readsOverlap(read, existing)));
        if (row) row.push(read);
        else rows.push([read]);
      }
      return rows;
    }

    // Each leaf stores a row's last end coordinate. Internal nodes store the
    // minimum below them, so a left-first descent finds the first available row.
    let leafStart = 1;
    while (leafStart < sortedReads.length) leafStart *= 2;
    const minEnds = new Float64Array(2 * leafStart).fill(Infinity);

    for (const read of sortedReads) {
      let rowIndex = rows.length;
      if (minEnds[1] < read.start) {
        let node = 1;
        while (node < leafStart) {
          const left = node * 2;
          node = minEnds[left] < read.start ? left : left + 1;
        }
        rowIndex = node - leafStart;
        rows[rowIndex].push(read);
      } else {
        rows.push([read]);
      }

      let node = leafStart + rowIndex;
      minEnds[node] = read.end;
      while (node > 1) {
        node = Math.floor(node / 2);
        const nextEnd = Math.min(minEnds[node * 2], minEnds[node * 2 + 1]);
        if (minEnds[node] === nextEnd) break;
        minEnds[node] = nextEnd;
      }
    }

    return rows;
  }

  // Helper method to check if two reads overlap
  static readsOverlap(read1, read2) {
    return !(read1.end < read2.start || read2.end < read1.start);
  }

  /**
   * Resolve the width used by both reads layout and sequence rendering. Full
   * track rebuilds calculate layout before the new track is attached, so the
   * window/sidebar fallback mirrors CanvasReadsRenderer's deferred setup.
   */
  static getReadsTrackRenderableWidth(trackContent) {
    const widthCandidates = [
      trackContent?.getBoundingClientRect?.().width,
      trackContent?.offsetWidth,
      trackContent?.parentElement?.getBoundingClientRect?.().width,
    ];
    const measuredWidth = widthCandidates.find(width => Number.isFinite(width) && width > 100);
    if (measuredWidth) return measuredWidth;

    if (typeof window !== 'undefined') {
      const sidebar =
        typeof document !== 'undefined' ? document.querySelector('.sidebar, #sidebar, .side-panel') : null;
      const sidebarWidth = sidebar?.offsetWidth || 300;
      const availableWidth = window.innerWidth - sidebarWidth - 40;
      if (availableWidth > 100) return availableWidth;
    }

    return 800;
  }

  /**
   * Match CanvasReadsRenderer's effective row height when sequence letters are
   * visible. The configured readHeight describes zoomed-out rectangles, while
   * sequence rows grow to fit the rendered font.
   */
  static getEffectiveReadsRowHeight(trackRenderer, settings, viewport, containerWidth, isCanvasMode) {
    const readHeight = parseInt(settings.readHeight) || 4;
    if (!isCanvasMode || !settings.showSequences || !viewport) return readHeight;
    if (!trackRenderer.shouldShowSequences(viewport.start, viewport.end, containerWidth, settings)) return readHeight;

    const range = viewport.end - viewport.start;
    const pixelsPerBp = range > 0 ? containerWidth / range : 0;
    const sequenceFontSize =
      settings.autoFontSize === false
        ? parseFloat(settings.sequenceFontSize) || 6
        : Math.max(8, Math.min(parseFloat(settings.referenceFontSize) || 12, Math.floor(pixelsPerBp * 0.8)));

    return Math.max(readHeight, sequenceFontSize + 4);
  }

  /**
   * Shared reads-track row/height layout math, used by every reads-track
   * creation path (legacy, single-file, content-only re-render) so they
   * can't independently diverge on read height, row spacing, or the
   * scroll-trigger rule the way they used to.
   *
   * `defaultTopPadding`/`defaultBottomPadding` let each call site keep its
   * own fallback for the "no coverage/reference above" case, since the
   * content-only re-render path is nested inside an already-padded wrapper
   * while the full track-creation paths are not.
   *
   * The configured track height (`settings.height`) is authoritative: the
   * track is exactly that tall and the number of read rows shown is derived
   * from it, so the rendered content always fills - and scrolls within - the
   * height the user configured. Vertical scrolling is automatic: whenever
   * more rows exist than fit in that height, the scrollable/virtualized view
   * is used.
   */
  static computeReadsTrackLayout(trackRenderer, readRows, settings, opts) {
    const {
      showCoverage,
      coverageHeight,
      referenceHeight,
      isCanvasMode = false,
      viewport = null,
      containerWidth = 800,
      defaultTopPadding = 10,
      defaultBottomPadding = 10,
    } = opts;

    const readHeight = trackRenderer.getEffectiveReadsRowHeight(settings, viewport, containerWidth, isCanvasMode);
    const rowSpacing = parseInt(settings.readSpacing) || 2;
    const rowHeight = readHeight + rowSpacing;

    // Coverage + reference are fixed DOM bands at the top in both modes, so the
    // space above the rows is the same regardless of renderingMode.
    const totalTopHeight = coverageHeight + referenceHeight;
    const topPadding = showCoverage || referenceHeight > 0 ? totalTopHeight + 2 : defaultTopPadding;
    const bottomPadding = defaultBottomPadding;

    // The track is exactly the configured height (clamped to a usable floor).
    const trackHeight = Math.max(60, parseInt(settings.height) || 150);

    // How many whole read rows fit in the reads area (the configured height
    // minus the fixed bands) - this is what makes the visualized content adapt
    // to the track's actual height, and decides when scrolling is needed.
    const availableForRows = trackHeight - topPadding - bottomPadding;
    const visibleRows = Math.max(1, Math.floor((availableForRows + rowSpacing) / rowHeight));
    const useScroll = readRows.length > visibleRows;

    return { readHeight, rowSpacing, topPadding, bottomPadding, trackHeight, visibleRows, useScroll, containerWidth };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ReadsLayout;
} else {
  window.ReadsLayout = ReadsLayout;
}

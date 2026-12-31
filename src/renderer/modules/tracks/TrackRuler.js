class TrackRuler {
  /**
   * Create the standalone coordinate ruler bar (the "secondary ruler").
   *
   * Historically the detailed ruler lived INSIDE the Genes & Features track, so
   * it disappeared whenever that track was absent — e.g. a FASTA file with no
   * annotations, or a view showing only reads/variants. This bar renders the
   * same detailed ruler at the top of the track stack, independent of any data
   * track, so the viewport coordinate axis is always available and stays aligned
   * with the tracks below it.
   *
   * NOTE: the class intentionally avoids the "-track" suffix and we do NOT set
   * dataset.trackType, so this row is skipped by the track-order / height
   * preservation / reorder logic that queries [class*="-track"].
   */
  static createCoordinateRulerBar(trackRenderer, chromosome) {
    const bar = document.createElement('div');
    bar.className = 'coordinate-ruler-bar';

    const visible =
      !trackRenderer.elementVisibilityStates || trackRenderer.elementVisibilityStates.genesRuler !== false;
    bar.style.cssText = `
            position: relative;
            width: 100%;
            display: ${visible ? 'block' : 'none'};
        `;

    // Reuse the existing detailed-ruler factory for the canvas + ticks.
    const detailedRuler = trackRenderer.createDetailedRuler(chromosome);
    // The bar now owns visibility, so the inner container is always shown.
    detailedRuler.style.display = 'block';
    bar.appendChild(detailedRuler);

    // Drag the ruler to pan the genome (parity with the old in-track ruler,
    // whose parent track-content was draggable).
    trackRenderer.genomeBrowser.makeDraggable(detailedRuler, chromosome);

    // Selection-mode toggle: precise bp selection on the viewport ruler.
    const selectionBtn = document.createElement('button');
    selectionBtn.className = 'track-btn coordinate-ruler-selection-btn';
    selectionBtn.innerHTML = '<i class="fas fa-mouse-pointer"></i>';
    trackRenderer.setTrackControlHint(selectionBtn, 'Enable sequence selection on the coordinate ruler');
    selectionBtn.style.cssText = `
            position: absolute;
            top: 4px;
            right: 6px;
            width: 22px;
            height: 22px;
            border: 1px solid #cbd5e1;
            border-radius: 4px;
            background: rgba(255, 255, 255, 0.8);
            color: #6c757d;
            cursor: pointer;
            z-index: 25;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 10px;
        `;
    // Stop mousedown from starting a pan-drag when interacting with the button.
    selectionBtn.addEventListener('mousedown', e => e.stopPropagation());
    selectionBtn.addEventListener('click', e => {
      e.stopPropagation();
      trackRenderer.toggleSecondaryRulerSelection();
    });
    bar.appendChild(selectionBtn);

    // Bind selection handlers once. They no-op unless the ruler is in selecting
    // mode (guarded inside handleSecondaryRulerMouseDown).
    trackRenderer.setupSecondaryRulerSelection(detailedRuler);

    return bar;
  }
  static createDetailedRuler(trackRenderer, chromosome) {
    const rulerContainer = document.createElement('div');
    rulerContainer.className = 'detailed-ruler-container';

    // Apply persistent visibility state
    const displayStyle =
      trackRenderer.elementVisibilityStates && !trackRenderer.elementVisibilityStates.genesRuler ? 'none' : 'block';

    rulerContainer.style.cssText = `
            position: relative;
            height: 35px;
            background: linear-gradient(to bottom, #f8f9fa, #e9ecef);
            border-bottom: 1px solid #dee2e6;
            margin-bottom: 0px;
            z-index: 10;
            overflow: visible;
            display: ${displayStyle};
        `;

    const canvas = document.createElement('canvas');
    canvas.className = 'detailed-ruler-canvas';
    canvas.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            z-index: 11;
        `;

    rulerContainer.appendChild(canvas);

    // Store the initial position for this ruler instance
    rulerContainer._chromosome = chromosome;
    rulerContainer._position = {
      start: trackRenderer.genomeBrowser.currentPosition.start,
      end: trackRenderer.genomeBrowser.currentPosition.end,
    };

    let width;
    const resizeCanvas = () => {
      width = rulerContainer.getBoundingClientRect().width;
      setupCanvas();
    };

    // Keep the existing backing buffer during panning. Only resize it when
    // the ruler's geometry or the display pixel ratio changes.
    const setupCanvas = () => {
      width ??= rulerContainer.getBoundingClientRect().width;
      if (width <= 0) return;

      const dpr = window.devicePixelRatio || 1;
      const pixelWidth = Math.round(width * dpr);
      const pixelHeight = Math.round(35 * dpr);

      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;

      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const position =
        trackRenderer.genomeBrowser.navigationManager?.dragState?.previewPosition ||
        trackRenderer.genomeBrowser.currentPosition;
      rulerContainer._position = position;
      trackRenderer.drawDetailedRulerWithPosition(ctx, width, chromosome, position);
    };

    // The first observation draws the ruler once it has been laid out.
    const resizeObserver = new ResizeObserver(resizeCanvas);
    resizeObserver.observe(rulerContainer);

    // Store reference for updates
    rulerContainer._setupCanvas = setupCanvas;

    return rulerContainer;
  }

  // Draw the detailed ruler
  static drawDetailedRuler(trackRenderer, ctx, width, chromosome) {
    const start = trackRenderer.genomeBrowser.currentPosition.start;
    const end = trackRenderer.genomeBrowser.currentPosition.end;
    const position = { start, end };
    trackRenderer.drawDetailedRulerWithPosition(ctx, width, chromosome, position);
  }

  // Draw the detailed ruler with specific position
  static drawDetailedRulerWithPosition(trackRenderer, ctx, width, chromosome, position) {
    const start = position.start;
    const end = position.end;
    const range = end - start;

    if (range <= 0 || width <= 0) return;

    // Get circular mode state
    const settings = trackRenderer.getTrackSettings('genes');
    const isCircular = trackRenderer.isCircularModeEnabled(settings);
    const sequence = trackRenderer.genomeBrowser.currentSequence[chromosome];
    const seqLen = sequence ? sequence.length : 0;

    // Clear canvas
    ctx.clearRect(0, 0, width, 35);

    // Read the inline theme palette without forcing style resolution during a pan.
    const root = document.documentElement;
    const dark = root.dataset.theme === 'dark' ? root.style : null;
    const gradient = ctx.createLinearGradient(0, 0, 0, 35);
    gradient.addColorStop(0, dark?.getPropertyValue('--bg-tertiary') || '#f8f9fa');
    gradient.addColorStop(1, dark?.getPropertyValue('--bg-secondary') || '#e9ecef');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, 35);

    // Calculate intelligent tick spacing
    const { majorInterval, minorInterval } = trackRenderer.calculateDetailedTickSpacing(range, width);

    // Draw ticks and labels with reduced internal height
    ctx.strokeStyle = dark?.getPropertyValue('--text-muted') || '#6c757d';
    ctx.fillStyle = dark?.getPropertyValue('--text-primary') || '#495057';
    ctx.font = '10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Ruler ticks point at the CENTRE of each base cell (not its left edge) so
    // they line up with the base letters drawn by the sequence and reads tracks,
    // which centre each base at (index + 0.5) * pixelsPerBase. This offset is half
    // a base wide in pixels: sub-pixel and invisible when zoomed out, and a clean
    // half-base nudge to the right once individual bases are visible.
    const halfBase = width / range / 2;
    const firstVisibleBase = isCircular ? start - 0.5 : Math.max(0, start - 0.5);

    // Major ticks. All tick marks go into one path and are stroked once; labels
    // are spaced by drawn X position (not sequence position) so circular mode,
    // where positions wrap at the origin, still spaces them correctly.
    const firstMajorTick = Math.ceil(firstVisibleBase / majorInterval) * majorInterval;
    let lastLabelX = -Infinity; // ticks run left to right, so only the last label can collide

    ctx.beginPath();
    for (let pos = firstMajorTick; pos <= end; pos += majorInterval) {
      const x = ((pos - start) / range) * width + halfBase;

      if (x >= 0 && x <= width) {
        ctx.moveTo(x, 3);
        ctx.lineTo(x, 19);

        // In circular mode, normalize the position for display
        let displayPos = pos;
        if (isCircular && seqLen > 0) {
          displayPos = ((pos % seqLen) + seqLen) % seqLen;
        }

        const label = trackRenderer.formatDetailedPosition(displayPos, majorInterval);
        const labelWidth = ctx.measureText(label).width;

        // 10px minimum gap between neighbouring labels
        if (x - lastLabelX >= labelWidth + 10) {
          ctx.fillText(label, x, 28);
          lastLabelX = x;
        }
      }
    }
    ctx.stroke();

    // Minor ticks (if there's enough space) - reduced height from 10 to 7
    if (width / (range / minorInterval) > 8) {
      // Only show if ticks are spaced enough
      ctx.strokeStyle = dark?.getPropertyValue('--border-hover') || '#adb5bd';
      ctx.beginPath();
      const firstMinorTick = Math.ceil(firstVisibleBase / minorInterval) * minorInterval;
      for (let pos = firstMinorTick; pos <= end; pos += minorInterval) {
        // Normalize position for major interval check in circular mode
        let checkPos = pos;
        if (isCircular && seqLen > 0) {
          checkPos = ((pos % seqLen) + seqLen) % seqLen;
        }

        // Skip positions that have major ticks (using normalized position)
        if (checkPos % majorInterval !== 0) {
          const x = ((pos - start) / range) * width + halfBase;

          if (x >= 0 && x <= width) {
            ctx.moveTo(x, 3);
            ctx.lineTo(x, 10);
          }
        }
      }
      ctx.stroke();
    }

    // In circular mode, draw origin marker LAST (after all ticks for higher z-order)
    if (isCircular && seqLen > 0) {
      // Check if origin (position 0/seqLen) is in view
      let originInView = false;
      let originX = -1;

      if (start < 0) {
        // Viewport wraps left - origin is at position 0 in the adjusted space
        originX = ((0 - start) / range) * width + halfBase;
        originInView = originX >= 0 && originX <= width;
      } else if (end > seqLen) {
        // Viewport wraps right - origin is at seqLen position
        originX = ((seqLen - start) / range) * width + halfBase;
        originInView = originX >= 0 && originX <= width;
      }

      if (originInView && originX >= 0) {
        // Draw origin indicator (vertical line with label)
        ctx.save();
        ctx.strokeStyle = '#10b981'; // Green for origin
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(originX, 0);
        ctx.lineTo(originX, 35);
        ctx.stroke();

        // Draw origin label
        ctx.fillStyle = '#10b981';
        ctx.font = 'bold 9px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        ctx.fillText('Origin', originX, 10);
        ctx.restore();
      }
    }

    // Draw border
    ctx.strokeStyle = dark?.getPropertyValue('--border-color') || '#dee2e6';
    ctx.beginPath();
    ctx.moveTo(0, 34.5);
    ctx.lineTo(width, 34.5);
    ctx.stroke();
  }

  // Calculate intelligent tick spacing for detailed view
  static calculateDetailedTickSpacing(range, width) {
    const targetMajorTicks = Math.max(3, Math.min(8, width / 100));

    // Smallest "nice" interval (1, 2, 2.5, 5 x 10^k; whole bp only) that keeps
    // the tick count at or under the target. The ladder is open-ended on
    // purpose: a fixed list used to stop at 100 kb, so any view wider than
    // ~800 kb found no fit and fell back to a 1 bp interval — one tick, label
    // and measureText per base, which froze the UI for seconds on every redraw.
    let majorInterval = 1;
    if (range > targetMajorTicks) {
      const mantissas = [1, 2, 2.5, 5];
      let found = false;
      for (let magnitude = 1; !found && magnitude <= 1e15; magnitude *= 10) {
        for (const m of mantissas) {
          const interval = m * magnitude;
          if (!Number.isInteger(interval)) continue;
          if (range / interval <= targetMajorTicks) {
            majorInterval = interval;
            found = true;
            break;
          }
        }
      }
    }

    // Minor interval is typically 1/5 or 1/10 of major
    let minorInterval = majorInterval / 5;
    if (majorInterval % 10 === 0) {
      minorInterval = majorInterval / 10;
    } else if (majorInterval % 4 === 0) {
      minorInterval = majorInterval / 4;
    }

    return { majorInterval, minorInterval };
  }

  // Format a position label for the detailed ruler.
  //
  // `majorInterval` is the bp spacing between adjacent labels. It determines how
  // much precision the label needs: when zoomed in so that ticks are < 1 kb
  // apart, rounding to whole "K" collapses neighbouring ticks (e.g. 4800, 5000
  // and 5200 all became "5K"). In that case we show the exact coordinate, and
  // otherwise keep just enough decimals to render each tick value exactly.
  static formatDetailedPosition(position, majorInterval = 1000) {
    if (position === 0) return '0';

    // Sub-kilobase spacing: show the exact coordinate with thousands separators
    // so adjacent ticks never collapse to the same rounded label.
    if (majorInterval < 1000) {
      return position.toLocaleString();
    }

    // Number of decimals needed to represent the tick step exactly in `unit`.
    const decimalsForUnit = unit => {
      let step = majorInterval / unit;
      let decimals = 0;
      while (Math.abs(step - Math.round(step)) > 1e-9 && decimals < 3) {
        step *= 10;
        decimals++;
      }
      return decimals;
    };

    const formatUnit = (value, unit, suffix) => {
      let text = value.toFixed(decimalsForUnit(unit));
      if (text.includes('.')) {
        text = text.replace(/0+$/, '').replace(/\.$/, '');
      }
      return text + suffix;
    };

    if (position >= 1000000) {
      return formatUnit(position / 1000000, 1000000, 'M');
    }
    return formatUnit(position / 1000, 1000, 'K');
  }

  /**
   * Toggle secondary ruler selection mode for Genes & Features track
   */
  static toggleSecondaryRulerSelection(trackRenderer) {
    // The ruler is now a standalone bar shared by all tracks (works for FASTA).
    const rulerBar = document.querySelector('.coordinate-ruler-bar');
    if (!rulerBar) {
      console.warn('Coordinate ruler bar not found');
      return;
    }

    const detailedRuler = rulerBar.querySelector('.detailed-ruler-container');
    if (!detailedRuler) {
      console.warn('Detailed ruler not found');
      return;
    }

    const selectionBtn = rulerBar.querySelector('.coordinate-ruler-selection-btn');
    const isSelecting = detailedRuler.classList.contains('selecting');

    if (isSelecting) {
      // Exit selection mode -> restore drag-to-pan on the ruler.
      detailedRuler.classList.remove('selecting');
      trackRenderer.genomeBrowser.makeDraggable(detailedRuler, trackRenderer.genomeBrowser.currentChromosome);
      trackRenderer.clearSecondaryRulerSelection();

      if (selectionBtn) {
        selectionBtn.style.background = 'rgba(255, 255, 255, 0.8)';
        selectionBtn.style.color = '#6c757d';
        selectionBtn.setAttribute('aria-pressed', 'false');
        trackRenderer.setTrackControlHint(selectionBtn, 'Enable sequence selection on the coordinate ruler');
      }

      console.log('Secondary ruler selection mode disabled - dragging re-enabled');
    } else {
      // Enter selection mode -> disable drag-to-pan so the drag selects instead.
      detailedRuler.classList.add('selecting');
      detailedRuler.style.cursor = 'crosshair';
      if (detailedRuler._handleDragMouseDown) {
        detailedRuler.removeEventListener('mousedown', detailedRuler._handleDragMouseDown);
        detailedRuler._handleDragMouseDown = null;
      }

      if (selectionBtn) {
        selectionBtn.style.background = '#ef4444';
        selectionBtn.style.color = '#ffffff';
        selectionBtn.setAttribute('aria-pressed', 'true');
        trackRenderer.setTrackControlHint(selectionBtn, 'Disable sequence selection on the coordinate ruler');
      }

      console.log('Secondary ruler selection mode enabled - dragging disabled');
    }
  }

  /**
   * Apply the genesRuler visibility state to the standalone ruler bar. The
   * state is set by GenomeNavigationBar from the persisted ruler display mode.
   */
  static applyCoordinateRulerVisibility(trackRenderer) {
    const visible =
      !trackRenderer.elementVisibilityStates || trackRenderer.elementVisibilityStates.genesRuler !== false;
    document.querySelectorAll('.coordinate-ruler-bar').forEach(bar => {
      bar.style.display = visible ? 'block' : 'none';
    });
  }

  /**
   * Disable track dragging functionality
   */
  static disableTrackDragging(trackContent) {
    if (!trackContent) return;

    // Store original cursor and title
    trackContent.dataset.originalCursor = trackContent.style.cursor;
    trackContent.dataset.originalTitle = trackContent.title;

    // Disable dragging
    trackContent.style.cursor = 'default';
    trackContent.title = 'Sequence selection mode active - dragging disabled';
    trackContent.style.pointerEvents = 'none';

    // Remove drag event listeners
    if (trackContent._handleDragMouseDown) {
      trackContent.removeEventListener('mousedown', trackContent._handleDragMouseDown);
      trackContent._handleDragMouseDown = null;
    }

    console.log('Track dragging disabled for sequence selection mode');
  }

  /**
   * Enable track dragging functionality
   */
  static enableTrackDragging(trackRenderer, trackContent) {
    if (!trackContent) return;

    // Restore original cursor and title
    if (trackContent.dataset.originalCursor) {
      trackContent.style.cursor = trackContent.dataset.originalCursor;
      delete trackContent.dataset.originalCursor;
    } else {
      trackContent.style.cursor = 'grab';
    }

    if (trackContent.dataset.originalTitle) {
      trackContent.title = trackContent.dataset.originalTitle;
      delete trackContent.dataset.originalTitle;
    } else {
      trackContent.title = 'Drag left or right to navigate through the genome\nKeyboard: ← → pan, ↑ ↓ zoom, Home, End';
    }

    // Re-enable pointer events
    trackContent.style.pointerEvents = 'auto';

    // Re-add drag functionality through NavigationManager
    if (trackRenderer.genomeBrowser && trackRenderer.genomeBrowser.navigationManager) {
      trackRenderer.genomeBrowser.navigationManager.makeDraggable(
        trackContent,
        trackRenderer.genomeBrowser.currentChromosome
      );
    }

    console.log('Track dragging re-enabled');
  }

  /**
   * Setup secondary ruler selection functionality
   */
  static setupSecondaryRulerSelection(trackRenderer, detailedRuler) {
    // Remove existing listeners to avoid duplicates
    detailedRuler.removeEventListener('mousedown', trackRenderer.handleSecondaryRulerMouseDown);
    detailedRuler.removeEventListener('mousemove', trackRenderer.handleSecondaryRulerMouseMove);
    detailedRuler.removeEventListener('mouseup', trackRenderer.handleSecondaryRulerMouseUp);

    // Add new listeners
    detailedRuler.addEventListener('mousedown', trackRenderer.handleSecondaryRulerMouseDown.bind(trackRenderer));
    detailedRuler.addEventListener('mousemove', trackRenderer.handleSecondaryRulerMouseMove.bind(trackRenderer));
    detailedRuler.addEventListener('mouseup', trackRenderer.handleSecondaryRulerMouseUp.bind(trackRenderer));
  }

  /**
   * Handle mouse down on secondary ruler
   */
  static handleSecondaryRulerMouseDown(trackRenderer, e) {
    if (!e.target.classList.contains('detailed-ruler-canvas')) return;
    // Only act when the ruler is in selection mode; otherwise let drag-to-pan run.
    const container = e.target.closest('.detailed-ruler-container');
    if (!container || !container.classList.contains('selecting')) return;

    const rect = e.target.getBoundingClientRect();
    const viewport = trackRenderer.getCurrentViewport();
    const range = viewport.end - viewport.start;
    const x = Math.min(Math.max(e.clientX - rect.left, 0), rect.width);
    const startPos = viewport.start + Math.min(Math.floor((x / rect.width) * range), range - 1);

    trackRenderer.secondaryRulerSelection = {
      start: startPos,
      end: startPos,
      isSelecting: true,
    };

    // Create selection indicator
    trackRenderer.createSecondaryRulerSelectionIndicator(e.target);
  }

  /**
   * Handle mouse move on secondary ruler
   */
  static handleSecondaryRulerMouseMove(trackRenderer, e) {
    if (!trackRenderer.secondaryRulerSelection || !trackRenderer.secondaryRulerSelection.isSelecting) return;

    const rect = e.target.getBoundingClientRect();
    const viewport = trackRenderer.getCurrentViewport();
    const range = viewport.end - viewport.start;
    const x = Math.min(Math.max(e.clientX - rect.left, 0), rect.width);
    const currentPos = viewport.start + Math.min(Math.floor((x / rect.width) * range), range - 1);

    trackRenderer.secondaryRulerSelection.end = currentPos;
    trackRenderer.updateSecondaryRulerSelectionIndicator();
  }

  /**
   * Handle mouse up on secondary ruler
   */
  static handleSecondaryRulerMouseUp(trackRenderer, e) {
    if (!trackRenderer.secondaryRulerSelection) return;

    trackRenderer.secondaryRulerSelection.isSelecting = false;

    // Apply the selection
    const start = Math.min(trackRenderer.secondaryRulerSelection.start, trackRenderer.secondaryRulerSelection.end);
    const end = Math.max(trackRenderer.secondaryRulerSelection.start, trackRenderer.secondaryRulerSelection.end);

    trackRenderer.applySecondaryRulerSelection(start, end);
  }

  /**
   * Create selection indicator for secondary ruler
   */
  static createSecondaryRulerSelectionIndicator(canvas) {
    // Remove existing indicator
    const existingIndicator = canvas.parentElement.querySelector('.secondary-ruler-selection');
    if (existingIndicator) {
      existingIndicator.remove();
    }

    // Create new indicator
    const indicator = document.createElement('div');
    indicator.className = 'secondary-ruler-selection';
    indicator.style.cssText = `
            position: absolute;
            top: 0;
            height: 100%;
            background: rgba(239, 68, 68, 0.3);
            border: 2px solid #ef4444;
            pointer-events: none;
            z-index: 20;
        `;

    canvas.parentElement.appendChild(indicator);
  }

  /**
   * Update secondary ruler selection indicator
   */
  static updateSecondaryRulerSelectionIndicator(trackRenderer) {
    if (!trackRenderer.secondaryRulerSelection) return;

    const indicator = document.querySelector('.secondary-ruler-selection');
    if (!indicator) return;

    const viewport = trackRenderer.getCurrentViewport();
    const canvas = document.querySelector('.detailed-ruler-canvas');
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const start = Math.min(trackRenderer.secondaryRulerSelection.start, trackRenderer.secondaryRulerSelection.end);
    const end = Math.max(trackRenderer.secondaryRulerSelection.start, trackRenderer.secondaryRulerSelection.end);

    const startX = ((start - viewport.start) / (viewport.end - viewport.start)) * rect.width;
    const endX = ((end - viewport.start + 1) / (viewport.end - viewport.start)) * rect.width;

    indicator.style.left = `${startX}px`;
    indicator.style.width = `${endX - startX}px`;
  }

  /**
   * Apply secondary ruler selection
   */
  static applySecondaryRulerSelection(trackRenderer, start, end) {
    // Clear any existing selection
    trackRenderer.genomeBrowser.clearSequenceSelection();

    const selection = trackRenderer.createManualSelectionFromDisplayRange(start, end, 'secondary-ruler');
    trackRenderer.genomeBrowser.currentSequenceSelection = selection;
    trackRenderer.genomeBrowser.sequenceSelection = { ...selection };

    // Highlight the selected region in Genes & Features track
    trackRenderer.highlightSelectedRegion(selection.start, selection.end, selection.segments);

    // Update copy button state
    trackRenderer.genomeBrowser.updateCopyButtonState();

    const rangeLabel = trackRenderer.formatManualSelectionRange(selection);

    // Update status bar with selection information
    const statusMessage = `🔴 Secondary Ruler Selection: ${selection.chromosome}:${rangeLabel} (${selection.length.toLocaleString()} bp)`;

    if (trackRenderer.genomeBrowser.uiManager) {
      trackRenderer.genomeBrowser.uiManager.updateStatus(statusMessage, {
        highlight: true,
        color: '#ef4444',
        duration: 4000,
        restore: true,
      });
    } else {
      const statusElement = document.getElementById('statusText');
      if (statusElement) {
        statusElement.textContent = statusMessage;
        statusElement.style.color = '#ef4444';
        statusElement.style.fontWeight = 'bold';

        // Reset to normal after 5 seconds
        setTimeout(() => {
          statusElement.style.color = '';
          statusElement.style.fontWeight = '';
          statusElement.textContent = 'Ready';
        }, 5000);
      }
    }

    console.log(`Secondary ruler selection applied: ${rangeLabel}`);
  }

  /**
   * Clear secondary ruler selection
   */
  static clearSecondaryRulerSelection(trackRenderer) {
    // Remove selection indicator
    const indicator = document.querySelector('.secondary-ruler-selection');
    if (indicator) {
      indicator.remove();
    }

    // Clear selection state
    trackRenderer.secondaryRulerSelection = null;

    // Clear feature highlights
    document.querySelectorAll('.feature-highlighted').forEach(el => {
      el.classList.remove('feature-highlighted');
    });
  }

  /**
   * Highlight selected region in Genes & Features track
   */
  static highlightSelectedRegion(trackRenderer, start, end, segments = null) {
    // Find features that overlap with the selection
    const chromosome = trackRenderer.genomeBrowser.currentChromosome;
    if (trackRenderer.genomeBrowser.currentAnnotations && trackRenderer.genomeBrowser.currentAnnotations[chromosome]) {
      const annotations = trackRenderer.genomeBrowser.currentAnnotations[chromosome];
      const selectionSegments = segments?.length ? segments : [{ start, end }];
      const overlappingFeatures = annotations.filter(feature =>
        selectionSegments.some(segment => feature.start <= segment.end && feature.end >= segment.start)
      );

      // Clear previous highlights
      document.querySelectorAll('.feature-highlighted').forEach(el => {
        el.classList.remove('feature-highlighted');
      });

      // Highlight overlapping features
      overlappingFeatures.forEach(feature => {
        const featureElements = document.querySelectorAll(`[data-feature-id="${feature.id}"]`);
        featureElements.forEach(el => {
          el.classList.add('feature-highlighted');
        });
      });

      console.log(`TrackRenderer: Highlighted ${overlappingFeatures.length} features in selected region`);
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TrackRuler;
} else {
  window.TrackRuler = TrackRuler;
}

class SelectionControls {
  static initializeSequenceSelection(browser) {
    // Add selection capability to sequence content in bottom panel
    const sequenceContent = document.getElementById('sequenceContent');
    if (!sequenceContent) return;

    // Remove any existing listeners to prevent duplicates
    if (browser._sequenceSelectionListeners) {
      sequenceContent.removeEventListener('mousedown', browser._sequenceSelectionListeners.mousedown);
      sequenceContent.removeEventListener('mousemove', browser._sequenceSelectionListeners.mousemove);
      document.removeEventListener('mouseup', browser._sequenceSelectionListeners.mouseup);
      sequenceContent.removeEventListener('mouseover', browser._sequenceSelectionListeners.mouseover);
      sequenceContent.removeEventListener('mouseleave', browser._sequenceSelectionListeners.mouseleave);
    }

    let isSelecting = false;
    let selectionStart = null;
    let selectionEnd = null;
    const baseSelector = '.sequence-bases span[data-position]';

    const mousedownHandler = e => {
      const base = e.target.closest(baseSelector);
      if (e.button !== 0 || !base) return;

      selectionStart = browser.getSequencePosition(base);
      if (!selectionStart) return;

      selectionEnd = null;
      isSelecting = true;
      browser.clearSequenceSelection();
      window.getSelection()?.removeAllRanges();
      sequenceContent.focus({ preventScroll: true });
      e.preventDefault();
    };

    const mousemoveHandler = e => {
      if (!isSelecting) return;
      const base = e.target.closest(baseSelector);
      const currentPosition = base && browser.getSequencePosition(base);
      if (!currentPosition || currentPosition.displayPosition === (selectionEnd || selectionStart).displayPosition) {
        return;
      }

      selectionEnd = currentPosition;
      browser.updateSequenceSelection(selectionStart, selectionEnd);
    };

    const mouseupHandler = e => {
      if (!isSelecting || e.button !== 0) return;

      if (selectionEnd) {
        browser.finalizeSequenceSelection(selectionStart, selectionEnd);
      } else {
        const base = e.target.closest(baseSelector);
        if (base && sequenceContent.contains(base)) browser.sequenceUtils?.handleSequenceClick(e, base);
      }

      isSelecting = false;
      selectionStart = null;
      selectionEnd = null;
    };

    // Codon <-> residue hover association: hovering a base highlights the residue
    // it codes for (and the whole codon); hovering a residue highlights its codon.
    browser.ensureCodonHoverStyles();
    const mouseoverHandler = e => {
      if (isSelecting) return; // Don't distract during a drag-selection

      const marker = e.target.closest('.sequence-protein-row .sequence-aligned-marker[data-codon-positions]');
      if (marker) {
        browser.applyCodonHover(sequenceContent, [marker.dataset.codonPositions.split(' ')], [marker]);
        return;
      }

      const base = e.target.closest('.sequence-bases span[data-display-position]');
      if (base) {
        const displayPos = base.dataset.displayPosition;
        // Find every residue whose codon includes this base (may span reading frames / overlapping CDS)
        const markers = sequenceContent.querySelectorAll(
          `.sequence-aligned-marker[data-codon-positions~="${displayPos}"]`
        );
        if (markers.length) {
          // One group per residue so each codon can be drawn as a single box
          const codons = Array.from(markers, m => m.dataset.codonPositions.split(' '));
          browser.applyCodonHover(sequenceContent, codons, markers);
        } else {
          browser.clearCodonHover(sequenceContent);
        }
        return;
      }

      browser.clearCodonHover(sequenceContent);
    };

    const mouseleaveHandler = () => browser.clearCodonHover(sequenceContent);

    // Store listeners for cleanup
    browser._sequenceSelectionListeners = {
      mousedown: mousedownHandler,
      mousemove: mousemoveHandler,
      mouseup: mouseupHandler,
      mouseover: mouseoverHandler,
      mouseleave: mouseleaveHandler,
    };

    // Add event listeners
    sequenceContent.addEventListener('mousedown', mousedownHandler);
    sequenceContent.addEventListener('mousemove', mousemoveHandler);
    document.addEventListener('mouseup', mouseupHandler);
    sequenceContent.addEventListener('mouseover', mouseoverHandler);
    sequenceContent.addEventListener('mouseleave', mouseleaveHandler);
  }

  /**
   * Inject (or refresh) the codon/residue hover-highlight styles.
   *
   * The codon is drawn as a single overlay <div> sized to span its three base
   * cells — rather than styling each cell — because sequence-tracks.css gives
   * every base cell (.base-a/.base-t/...) its own padding, background and
   * border-radius, which would otherwise fragment the highlight into three
   * boxes. The style is refreshed (not skipped) so a stale element can't persist.
   */
  static ensureCodonHoverStyles() {
    let style = document.getElementById('codon-hover-styles');
    if (!style) {
      style = document.createElement('style');
      style.id = 'codon-hover-styles';
      document.head.appendChild(style);
    }
    style.textContent = `
      .codon-hover-overlay {
        position: absolute;
        pointer-events: none;
        z-index: 3;
        box-sizing: border-box;
        border: 1.5px solid rgba(41, 128, 185, 0.95);
        border-radius: 4px;
        background: rgba(41, 128, 185, 0.18);
      }
      .sequence-aligned-marker.codon-hover-residue {
        outline: 2px solid rgba(41, 128, 185, 0.95);
        outline-offset: -1px;
        box-shadow: 0 0 0 2px rgba(41, 128, 185, 0.35);
        border-radius: 4px;
        font-weight: 700;
      }
    `;
  }

  /**
   * Highlight one or more codons and their residue markers. `codons` is an array
   * of groups, each a list of base display-positions. For every group we draw one
   * overlay box per strand row that holds those bases — so the main and
   * complementary strands each get a single box, and a codon split across a line
   * wrap gets one box per line.
   */
  static applyCodonHover(browser, container, codons, markers) {
    browser.clearCodonHover(container);
    const overlays = [];

    codons.forEach(codon => {
      // Group the codon's base cells by the strand row (.sequence-bases) they live in
      const spansByRow = new Map();
      codon.forEach(displayPos => {
        container.querySelectorAll(`.sequence-bases span[data-display-position="${displayPos}"]`).forEach(span => {
          const row = span.parentElement;
          if (!row) return;
          if (!spansByRow.has(row)) spansByRow.set(row, []);
          spansByRow.get(row).push(span);
        });
      });

      spansByRow.forEach((spans, row) => {
        let left = Infinity;
        let right = -Infinity;
        let top = Infinity;
        let bottom = -Infinity;
        spans.forEach(span => {
          left = Math.min(left, span.offsetLeft);
          right = Math.max(right, span.offsetLeft + span.offsetWidth);
          top = Math.min(top, span.offsetTop);
          bottom = Math.max(bottom, span.offsetTop + span.offsetHeight);
        });
        if (!Number.isFinite(left)) return;

        // The overlay is absolutely positioned within the row, so the row needs
        // to be a positioning context.
        if (window.getComputedStyle(row).position === 'static') {
          row.style.position = 'relative';
        }

        const overlay = document.createElement('div');
        overlay.className = 'codon-hover-overlay';
        overlay.style.left = `${left}px`;
        overlay.style.top = `${top - 1}px`;
        overlay.style.width = `${right - left}px`;
        overlay.style.height = `${bottom - top + 2}px`;
        row.appendChild(overlay);
        overlays.push(overlay);
      });
    });

    markers.forEach(marker => marker.classList.add('codon-hover-residue'));
    browser._codonHoverOverlays = overlays;
    browser._codonHoverActive = true;
  }

  /**
   * Remove any active codon/residue hover highlight.
   */
  static clearCodonHover(browser, container) {
    const root = container || document.getElementById('sequenceContent');
    if (browser._codonHoverOverlays) {
      browser._codonHoverOverlays.forEach(overlay => overlay.remove());
    }
    browser._codonHoverOverlays = [];
    if (root) {
      // Defensive: drop any overlays/marks left behind by an earlier render
      root.querySelectorAll('.codon-hover-overlay').forEach(overlay => overlay.remove());
      root.querySelectorAll('.codon-hover-residue').forEach(el => el.classList.remove('codon-hover-residue'));
    }
    browser._codonHoverActive = false;
  }
  static getSequencePosition(baseElement) {
    const datasetPosition = baseElement?.dataset?.position;
    if (datasetPosition !== undefined) {
      const sourcePosition = parseInt(datasetPosition, 10);
      if (!Number.isNaN(sourcePosition)) {
        const displayPosition = parseInt(baseElement.dataset.displayPosition, 10);
        return {
          chromosome: document.getElementById('chromosomeSelect')?.value,
          position: sourcePosition + 1,
          displayPosition: Number.isNaN(displayPosition) ? sourcePosition : displayPosition,
          element: baseElement,
        };
      }
    }

    const parentLine = baseElement.closest('.sequence-line');
    if (!parentLine) return null;

    const positionElement = parentLine.querySelector('.sequence-position');
    if (!positionElement) return null;

    const lineStartPos = parseInt(positionElement.textContent.replace(/,/g, ''));
    const basesDiv = baseElement.closest('.sequence-bases');
    if (!basesDiv) return null;
    const baseIndex = Array.from(basesDiv.querySelectorAll('span')).indexOf(baseElement);

    return {
      chromosome: document.getElementById('chromosomeSelect')?.value,
      position: lineStartPos + baseIndex,
      displayPosition: lineStartPos + baseIndex - 1,
      element: baseElement,
    };
  }
  static updateSequenceSelection(browser, start, end) {
    if (!start || !end) return;

    browser.clearSequenceSelection();

    const displayStart = Math.min(start.displayPosition, end.displayPosition);
    const displayEnd = Math.max(start.displayPosition, end.displayPosition);

    // Use the same styling as gene selection for consistency
    const sequenceBases = document.querySelectorAll('#sequenceContent .sequence-bases span[data-position]');
    sequenceBases.forEach(baseElement => {
      const pos = browser.getSequencePosition(baseElement);
      if (pos && pos.displayPosition >= displayStart && pos.displayPosition <= displayEnd) {
        baseElement.classList.add('sequence-selected');
        baseElement.classList.add('gene-sequence-selected'); // Use same styling as gene selection
      }
    });

    if (browser.plasmidView?.active && browser.plasmidView.sequenceLength > 0) {
      const length = browser.plasmidView.sequenceLength;
      const start0 = ((displayStart % length) + length) % length;
      const span = Math.min(length, displayEnd - displayStart + 1);
      browser.plasmidView.updateSelectionOverlay({ start0, span });
    }

    // Update copy button state during selection
    browser.updateCopyButtonState();
  }
  static finalizeSequenceSelection(browser, start, end) {
    if (!start || !end) return;

    const selection =
      browser.trackRenderer?.createManualSelectionFromDisplayRange &&
      Number.isFinite(start.displayPosition) &&
      Number.isFinite(end.displayPosition)
        ? browser.trackRenderer.createManualSelectionFromDisplayRange(
            start.displayPosition,
            end.displayPosition,
            'sequence-track',
            start.chromosome
          )
        : {
            chromosome: start.chromosome,
            start: Math.min(start.position, end.position),
            end: Math.max(start.position, end.position),
            active: true,
            coordinateSystem: 'one-based-inclusive',
            source: 'sequence-track',
            length: Math.abs(end.position - start.position) + 1,
            wrapsOrigin: false,
            segments: [
              {
                start: Math.min(start.position, end.position),
                end: Math.max(start.position, end.position),
              },
            ],
          };

    browser.applyManualSequenceSelection(selection);
  }
  static applyManualSequenceSelection(browser, selection) {
    if (!selection) {
      browser.clearSequenceSelection?.();
      return;
    }
    const normalizedSelection = {
      ...selection,
      active: selection.active !== false,
    };
    browser.currentSequenceSelection = normalizedSelection;
    browser.sequenceSelection = { ...normalizedSelection };
    browser.plasmidView?.updateSelectionOverlay();

    // Update copy button state when manual selection is made
    browser.updateCopyButtonState();

    // Update status bar with selection information
    const segments =
      Array.isArray(normalizedSelection.segments) && normalizedSelection.segments.length > 0
        ? normalizedSelection.segments
        : [{ start: normalizedSelection.start, end: normalizedSelection.end }];
    const rangeLabel = segments
      .map(segment => `${segment.start.toLocaleString()}-${segment.end.toLocaleString()}`)
      .join(' / ');
    const length = Number.isFinite(normalizedSelection.length)
      ? normalizedSelection.length
      : segments.reduce((sum, segment) => sum + Math.abs(segment.end - segment.start) + 1, 0);
    const statusMessage = `🔵 Sequence Track Selection: ${normalizedSelection.chromosome}:${rangeLabel} (${length.toLocaleString()} bp)`;

    if (browser.uiManager) {
      browser.uiManager.updateStatus(statusMessage);
    } else {
      const statusElement = document.getElementById('statusText');
      if (statusElement) {
        statusElement.textContent = statusMessage;
        statusElement.style.color = '#3b82f6';
        statusElement.style.fontWeight = 'bold';

        // Reset to normal after 5 seconds
        setTimeout(() => {
          statusElement.style.color = '';
          statusElement.style.fontWeight = '';
          statusElement.textContent = 'Ready';
        }, 5000);
      }
    }

    console.log(`Selected sequence: ${selection.chromosome}:${rangeLabel} (${selection.length} bp)`);
  }
  static clearSequenceSelection(browser) {
    browser.currentSequenceSelection = null;
    browser.sequenceSelection = { start: null, end: null, active: false };
    browser.plasmidView?.updateSelectionOverlay();

    // Remove visual selection (using consistent classes)
    const selectedElements = document.querySelectorAll('.sequence-selected, .gene-sequence-selected');
    selectedElements.forEach(element => {
      element.classList.remove('sequence-selected');
      element.classList.remove('gene-sequence-selected');
    });
    document.querySelectorAll('.reads-reference-selection').forEach(element => element.remove());

    // Hide selection info in modal
    const selectionInfo = document.getElementById('sequenceSelectionInfo');
    if (selectionInfo) {
      selectionInfo.style.display = 'none';
    }

    // Update copy button state
    browser.updateCopyButtonState();
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = SelectionControls;
} else {
  window.SelectionControls = SelectionControls;
}

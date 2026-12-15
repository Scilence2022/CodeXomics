class GeneSelection {
  // Gene Selection Methods
  static selectGene(browser, gene, operonInfo = null) {
    const type = (gene.type || '').toLowerCase();
    if (type === 'primer' || type === 'primer_bind') {
      browser.selectPrimer(gene);
      return;
    }

    const genesSettings = browser.trackRenderer?.getTrackSettings('genes') || {};

    // Transition directly between selections. A full clear used to redraw the
    // genes canvas, scan the sequence DOM, and update sidebar state before the
    // new selection repeated the same work. Suppress those redundant steps;
    // highlightSelectedGene() performs the single required redraw/highlight.
    browser.clearGeneSelection({
      renderCanvas: false,
      // When automatic sequence highlighting is disabled there is no incoming
      // range to replace the old one, so clear it here exactly once.
      clearSequence: genesSettings.autoHighlightSequence === false,
      updateSidebar: false,
    });

    // Set new selected gene
    browser.selectedGene = { gene, operonInfo };
    browser.plasmidView?.showLinearFeature(gene);

    // Add selection styling to gene elements using multiple identification methods
    browser.highlightSelectedGene(gene, genesSettings);

    console.log('Selected gene:', gene.qualifiers?.gene || gene.qualifiers?.locus_tag || gene.type);

    // Show visual feedback that a gene was selected
    browser.showGeneSelectionFeedback(gene);
  }

  /**
   * Show visual feedback when a gene is selected
   */
  static showGeneSelectionFeedback(browser, gene) {
    const geneName = gene.qualifiers?.gene || gene.qualifiers?.locus_tag || gene.type;
    const message = `Selected gene: ${geneName}`;

    // Show notification if available
    if (typeof browser.showNotification === 'function') {
      browser.showNotification(message, 'info');
    }

    // Update status bar using unified updateStatus method
    browser.updateStatus(message, {
      highlight: true,
      color: '#3b82f6',
      duration: 3000,
      restore: true,
    });
  }

  /**
   * Highlight the selected gene in the track
   * Uses multiple methods to identify and highlight the correct gene element
   */
  static highlightSelectedGene(browser, gene, resolvedGenesSettings = null) {
    // Get highlight effect setting from genes track settings
    const genesSettings = resolvedGenesSettings || browser.trackRenderer?.getTrackSettings('genes') || {};
    if (browser.plasmidView?.active) {
      if (genesSettings.autoHighlightSequence !== false) browser.highlightGeneSequence(gene);
      return;
    }
    const highlightEffect = genesSettings.highlightEffect || 'pulse';

    // Canvas mode: trigger Canvas renderer re-render for selection highlight
    // Canvas renderers draw selection state (shadow/glow) directly via their render() method,
    // so we don't need to search for DOM elements — just tell the renderer to redraw.
    const renderingMode = genesSettings.renderingMode || 'svg';
    if (renderingMode === 'canvas') {
      const canvasRenderer = browser.trackRenderer?.canvasRenderers?.get('genes');
      if (canvasRenderer && typeof canvasRenderer.render === 'function') {
        canvasRenderer.render();
        console.log(
          'Highlighted gene via Canvas renderer for:',
          gene.qualifiers?.gene || gene.qualifiers?.locus_tag || gene.type
        );

        // Auto-highlight sequence region if enabled
        if (genesSettings.autoHighlightSequence !== false) {
          browser.highlightGeneSequence(gene);
        }
        return; // Canvas mode handled — skip SVG/DOM logic below
      }
      // Canvas renderer not available yet (shouldn't happen), fall through to SVG logic
    }

    // SVG/HTML mode: data attributes are present on both renderer variants, so
    // one targeted lookup replaces several document-wide scans of the same
    // elements. Keep the title fallback for legacy/custom elements.
    let matchingElements = Array.from(
      document.querySelectorAll(
        `.gene-element[data-gene-start="${gene.start}"][data-gene-end="${gene.end}"], ` +
          `.svg-gene-element[data-gene-start="${gene.start}"][data-gene-end="${gene.end}"]`
      )
    );
    if (matchingElements.length === 0) {
      const genePosition = `${gene.start}-${gene.end}`;
      matchingElements = Array.from(document.querySelectorAll('.gene-element, .svg-gene-element')).filter(el =>
        (el.title || '').includes(genePosition)
      );
    }
    matchingElements.forEach(el => {
      el.classList.add('selected');
      browser.applyHighlightEffect(el, highlightEffect);
    });

    if (matchingElements.length === 0) {
      // In Canvas mode, it's expected that no SVG/DOM elements exist — don't trigger a full refresh.
      // Only refresh in SVG mode where missing elements indicate a rendering issue.
      if (renderingMode !== 'canvas') {
        console.warn('No gene elements found to highlight for gene:', gene);
        // Force refresh of the gene track to ensure elements are present
        browser.refreshGeneTrackIfNeeded();
      }
    } else {
      console.log(
        `Highlighted ${matchingElements.length} gene element(s) for gene:`,
        gene.qualifiers?.gene || gene.qualifiers?.locus_tag || gene.type
      );
    }

    // Auto-highlight sequence region if enabled
    if (genesSettings.autoHighlightSequence !== false) {
      browser.highlightGeneSequence(gene);
    }
  }
  static scrollBottomSequenceToGene(browser, gene, mode = 'instant') {
    if (!gene || !browser.sequenceUtils || !browser.currentPosition) return;

    const start = Number(gene._sourceStart ?? gene.start) - 1;
    const end = Number(gene._sourceEnd ?? gene.end);
    const range = browser.sequenceUtils.getSequenceViewRange();
    const [segment] = browser.trackRenderer.getFeatureRangeDisplaySegments(start, end, range, {
      includeZeroLength: false,
      chromosome: browser.currentChromosome,
    });
    if (segment) browser.sequenceUtils.scrollToPosition(Math.max(segment.start, range.start), mode);
  }

  /**
   * Apply the appropriate highlight effect to a gene element
   * @param {HTMLElement} element - The gene element to apply effect to
   * @param {string} effect - The highlight effect ('pulse', 'border', 'both')
   */
  static applyHighlightEffect(element, effect) {
    // Remove existing highlight effect classes
    element.classList.remove('border-highlight');

    // Apply the selected effect
    switch (effect) {
      case 'border':
        element.classList.add('border-highlight');
        break;
      case 'both':
        element.classList.add('border-highlight');
        // Keep the default pulse animation (already applied by .selected class)
        break;
      case 'pulse':
      default:
        // Default pulse effect is already applied by .selected class
        break;
    }
  }

  /**
   * Refresh gene track if no elements were found for highlighting
   */
  static refreshGeneTrackIfNeeded(browser) {
    const currentChr = document.getElementById('chromosomeSelect')?.value;
    if (currentChr && browser.currentSequence && browser.currentSequence[currentChr]) {
      console.log('Refreshing gene track to ensure elements are present...');
      // Small delay to ensure the refresh happens after current execution
      setTimeout(() => {
        browser.displayGenomeView(currentChr, browser.currentSequence[currentChr]);
      }, 100);
    }
  }
  static showGeneDetailsPanel(browser, options = {}) {
    const { syncViewState = true } = options;
    const geneDetailsSection = document.getElementById('geneDetailsSection');
    if (geneDetailsSection) {
      geneDetailsSection.style.display = 'block';

      // Update view manager about sidebar panel state change
      if (syncViewState && browser.viewManager) {
        browser.viewManager.updateCurrentViewSidebarPanel('geneDetailsSection', true, null);
      }

      // Scroll sidebar to bring gene details section into view
      browser.scrollSidebarToSection(geneDetailsSection, { automatic: true });
    }
  }

  /**
   * Coalesce rapid gene clicks and render the expensive details panel after the
   * browser has painted the track selection. This keeps hit feedback immediate
   * and prevents superseded clicks from building sidebar HTML unnecessarily.
   */
  static scheduleGeneDetailsPanelUpdate(browser, gene, operonInfo = null) {
    browser._pendingGeneDetailsPanelUpdate = { gene, operonInfo, selection: browser.selectedGene };

    if (browser._geneDetailsPanelFrame !== undefined && browser._geneDetailsPanelFrame !== null) {
      cancelAnimationFrame(browser._geneDetailsPanelFrame);
    }
    if (browser._geneDetailsPanelTimer !== undefined && browser._geneDetailsPanelTimer !== null) {
      clearTimeout(browser._geneDetailsPanelTimer);
      browser._geneDetailsPanelTimer = null;
    }

    browser._geneDetailsPanelFrame = requestAnimationFrame(() => {
      browser._geneDetailsPanelFrame = null;
      browser._geneDetailsPanelTimer = setTimeout(() => {
        browser._geneDetailsPanelTimer = null;
        const pending = browser._pendingGeneDetailsPanelUpdate;
        browser._pendingGeneDetailsPanelUpdate = null;
        if (!pending || browser.selectedGene !== pending.selection) return;

        const panelWasVisible = document.getElementById('geneDetailsSection')?.style.display !== 'none';
        browser.populateGeneDetails(pending.gene, pending.operonInfo);
        // populateGeneDetails already synchronized content when the panel was
        // visible; a hidden panel needs one synchronization when it is shown.
        browser.showGeneDetailsPanel({ syncViewState: !panelWasVisible });
      }, 0);
    });
  }
  static highlightGeneSequence(browser, gene) {
    const currentChr = document.getElementById('chromosomeSelect').value;
    const start = Number(gene._sourceStart ?? gene.start);
    const end = Number(gene._sourceEnd ?? gene.end);
    const range = browser.sequenceUtils.getSequenceViewRange(currentChr);
    const visibleSegments = browser.trackRenderer.getFeatureRangeDisplaySegments(start - 1, end, range, {
      includeZeroLength: false,
      chromosome: currentChr,
    });
    if (!visibleSegments.length) {
      browser.clearSequenceSelection();
      console.log('Gene is outside current view, skipping sequence highlight');
      return;
    }

    // Set the sequence selection to the gene region
    const sequenceLength = browser.currentSequence?.[currentChr]?.length || 0;
    const geneSegments = gene.genbankLocalSegments || gene.segments;
    const wrapsOrigin = Boolean(
      gene.wrapsOrigin ||
        start > end ||
        (sequenceLength > 0 &&
          Array.isArray(geneSegments) &&
          geneSegments.length > 1 &&
          geneSegments.some((seg, i) => seg.end === sequenceLength && geneSegments[(i + 1) % geneSegments.length].start === 1))
    );
    browser.sequenceSelection = {
      start,
      end,
      active: true,
      chromosome: currentChr,
      strand: gene.strand,
      wrapsOrigin,
      source: 'gene', // Mark that this selection came from a gene click
      geneName: gene.qualifiers?.gene || gene.qualifiers?.locus_tag || gene.type,
    };
    browser.currentSequenceSelection = null;
    browser.plasmidView?.updateSelectionOverlay();
    document.querySelectorAll('.reads-reference-selection').forEach(element => element.remove());
    const selectionInfo = document.getElementById('sequenceSelectionInfo');
    if (selectionInfo) selectionInfo.style.display = 'none';

    // Find sequence bases within the gene range and mark them as selected
    if (browser.sequenceUtils && typeof browser.sequenceUtils.restoreActiveGeneSequenceHighlight === 'function') {
      browser.sequenceUtils.restoreActiveGeneSequenceHighlight();
    } else {
      const sequenceBases = document.querySelectorAll('.sequence-bases span');
      sequenceBases.forEach(baseElement => {
        const datasetPosition = baseElement.dataset?.position;
        let absolutePos = null;

        if (datasetPosition !== undefined) {
          const sourcePosition = parseInt(datasetPosition, 10);
          absolutePos = Number.isNaN(sourcePosition) ? null : sourcePosition + 1;
        } else {
          const parentLine = baseElement.closest('.sequence-line');
          if (!parentLine) return;

          const positionElement = parentLine.querySelector('.sequence-position');
          if (!positionElement) return;

          const lineStartPos = parseInt(positionElement.textContent.replace(/,/g, ''), 10) - 1;
          const basesDiv = baseElement.closest('.sequence-bases');
          if (!basesDiv) return;

          const baseIndex = Array.from(basesDiv.querySelectorAll('span')).indexOf(baseElement);
          absolutePos = lineStartPos + baseIndex + 1;
        }

        // Update the old and new visual ranges in the same pass.
        const isSelected =
          absolutePos !== null &&
          (start <= end ? absolutePos >= start && absolutePos <= end : absolutePos >= start || absolutePos <= end);
        baseElement.classList.toggle('sequence-selected', isSelected);
        baseElement.classList.toggle('gene-sequence-selected', isSelected);
      });
    }

    // Update copy button text to indicate gene sequence is selected
    browser.updateCopyButtonState();

    // Update status bar with gene selection information
    const selectionLength =
      start <= end ? end - start + 1 : browser.currentSequence[currentChr].length - start + end + 1;
    const geneName = browser.sequenceSelection.geneName;
    const statusMessage = `🔵 Gene Selection: ${geneName} (${start.toLocaleString()}-${end.toLocaleString()}, ${selectionLength.toLocaleString()} bp)`;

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

    console.log(`Selected gene sequence for ${geneName} (${start}-${end})`);
  }
  static updateCopyButtonState(browser) {
    const copyBtn = document.getElementById('copySequenceBtn');
    if (!copyBtn) return;

    // Check if there's any active selection (gene or manual)
    const hasGeneSelection =
      browser.sequenceSelection && browser.sequenceSelection.active && browser.sequenceSelection.source === 'gene';
    const hasManualSelection = browser.currentSequenceSelection && browser.currentSequenceSelection.active !== false;
    const hasVisualSelection =
      !hasGeneSelection &&
      !hasManualSelection &&
      document.querySelector('#sequenceContent .gene-sequence-selected') !== null;

    if (hasGeneSelection) {
      copyBtn.innerHTML = '<i class="fas fa-copy"></i> Copy';
      copyBtn.title = `Copy ${browser.sequenceSelection.geneName} sequence`;
      copyBtn.classList.add('gene-copy-active');
    } else if (hasManualSelection || hasVisualSelection) {
      copyBtn.innerHTML = '<i class="fas fa-copy"></i> Copy';
      copyBtn.title = 'Copy selected sequence';
      copyBtn.classList.add('gene-copy-active');
    } else {
      copyBtn.innerHTML = '<i class="fas fa-copy"></i> Copy';
      copyBtn.title = 'Copy sequence';
      copyBtn.classList.remove('gene-copy-active');
    }
  }
  static showSelectionFeedback(browser) {
    if (browser.sequenceSelection && browser.sequenceSelection.active && browser.sequenceSelection.source === 'gene') {
      // Show a brief tooltip or notification
      const message = `${browser.sequenceSelection.geneName} sequence is selected. Click "Copy" button to copy.`;
      browser.showNotification(message, 'info');
    }
  }
  static clearSequenceHighlights() {
    const highlightedBases = document.querySelectorAll('.sequence-selected, .gene-sequence-selected');
    highlightedBases.forEach(el => {
      el.classList.remove('sequence-selected');
      el.classList.remove('gene-sequence-selected');
    });
  }

  // Action methods for gene details buttons
  static zoomToGene(browser) {
    if (!browser.selectedGene) return;

    const gene = browser.selectedGene.gene;
    const geneLength = gene.end - gene.start;
    const padding = Math.max(500, Math.floor(geneLength * 0.2)); // 20% padding or 500bp minimum

    const newStart = Math.max(0, gene.start - padding);
    const newEnd = gene.end + padding;

    browser.currentPosition = { start: newStart, end: newEnd };

    const currentChr = document.getElementById('chromosomeSelect').value;
    if (currentChr && browser.currentSequence && browser.currentSequence[currentChr]) {
      browser.updateStatistics(currentChr, browser.currentSequence[currentChr]);
      browser.displayGenomeView(currentChr, browser.currentSequence[currentChr]);

      // Update current view title with new position (from gene navigation)
      if (browser.viewManager) {
        browser.viewManager.updateCurrentViewPosition(currentChr, newStart + 1, newEnd, { source: 'navigation' });
      }
    }
  }
  static clearGeneSelection(browser, options = {}) {
    const { renderCanvas = true, clearSequence = true, updateSidebar = true } = options;
    browser.navigationManager?.setSearchResultInspection?.(null);
    // Clear selected gene
    browser.selectedGene = null;
    browser.selectedPrimer = null;

    // Remove selection styling from all gene elements (both regular and SVG)
    const selectedElements = document.querySelectorAll(
      '.gene-element.selected, .svg-gene-element.selected, .primer-binding-element.selected'
    );
    selectedElements.forEach(el => {
      el.classList.remove('selected', 'border-highlight');
    });

    // Canvas mode: re-render Canvas genes renderer to clear selection visual
    const canvasRenderer = browser.trackRenderer?.canvasRenderers?.get('genes');
    if (renderCanvas && canvasRenderer && typeof canvasRenderer.render === 'function') {
      canvasRenderer.render();
    }

    // Clear sequence highlights and selection
    if (clearSequence) {
      browser.clearSequenceSelection();
    }

    // Update view manager about gene selection clear
    if (updateSidebar && browser.viewManager) {
      browser.viewManager.updateCurrentViewSidebarPanel('geneDetailsSection', false, null);
      browser.viewManager.updateCurrentViewSidebarPanel('primerDetailsSection', false, null);
    }

    // Hide primer details panel if it was open
    const primerPanel = document.getElementById('primerDetailsSection');
    if (primerPanel) primerPanel.style.display = 'none';

    console.log('Cleared gene selection');
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = GeneSelection;
} else {
  window.GeneSelection = GeneSelection;
}

/**
 * CanvasSequenceRenderer - High-performance Canvas-based sequence track renderer
 * Replaces DOM-based rendering for 90%+ performance improvement in drag operations
 */
class CanvasSequenceRenderer {
  constructor(container, sequence, viewport, options = {}, genomeBrowser = null) {
    this.container = container;
    this.sequence = sequence;
    this.viewport = viewport;
    this.genomeBrowser = genomeBrowser;
    this.options = {
      fontSize: 14,
      fontFamily: 'Courier New, monospace',
      fontWeight: 'bold',
      backgroundColor: 'transparent',
      adaptiveHeight: true,
      minHeight: 20,
      maxHeight: 50,
      padding: 2,
      // Base-letter vs color-block display (see render()):
      // - lettersAllowed: master toggle (mirrors the reads' showSequences)
      // - forceLetters: always draw letters regardless of zoom
      // - letterMinPxPerBase: unified zoom threshold shared with the reads track
      lettersAllowed: true,
      forceLetters: false,
      letterMinPxPerBase: 8,
      // Protein translation options
      showProteinTranslation: false,
      proteinTranslationMode: 'all_frames', // 'all_frames', 'cds_only'
      proteinFramesToShow: [1, 2, 3], // Which reading frames to display
      proteinFontSize: 12,
      ...options,
    };

    // Base color scheme for nucleotides
    this.baseColors = {
      A: '#e74c3c',
      T: '#3498db',
      G: '#2ecc71',
      C: '#f39c12',
      N: '#95a5a6',
      a: '#e74c3c',
      t: '#3498db',
      g: '#2ecc71',
      c: '#f39c12',
      n: '#95a5a6',
    };

    // Highlighting configuration
    this.highlightedRanges = [];
    this.highlightColor = 'rgba(255, 255, 0, 0.6)'; // Yellow highlight background

    // Amino acid color scheme for protein translations - more opaque and clear
    this.aminoAcidColors = {
      // Nonpolar (hydrophobic) - darker green tones
      A: '#4CAF50',
      V: '#66BB6A',
      I: '#388E3C',
      L: '#4CAF50',
      M: '#2E7D32',
      F: '#558B2F',
      Y: '#689F38',
      W: '#33691E',
      P: '#7CB342',
      // Polar (hydrophilic) - darker blue tones
      S: '#2196F3',
      T: '#1976D2',
      C: '#1565C0',
      N: '#0D47A1',
      Q: '#42A5F5',
      // Basic (positively charged) - darker red tones
      K: '#F44336',
      R: '#D32F2F',
      H: '#C62828',
      // Acidic (negatively charged) - darker orange tones
      D: '#FF9800',
      E: '#F57C00',
      // Special
      G: '#9E9E9E', // Glycine - neutral gray
      '*': '#E91E63', // Stop codon - magenta for visibility
    };

    // Canvas and rendering context
    this.canvas = null;
    this.ctx = null;
    this.devicePixelRatio = window.devicePixelRatio || 1;

    // Rendering metrics
    this.charWidth = 0;
    this.charHeight = 0;
    this.actualFontSize = 0;
    this.canvasWidth = 0;
    this.canvasHeight = 0;

    // Performance tracking
    this.renderCount = 0;
    this.lastRenderTime = 0;

    this.initialize();
  }

  /**
   * Translate DNA sequence to protein in all three reading frames
   */
  /**
   * The genetic code of the displayed chromosome: the one its CDS features
   * are annotated with (/transl_table), else the standard code.
   */
  getGeneticCode() {
    const chromosome = this.viewport?.chromosome;
    const annotations = this.genomeBrowser?.currentAnnotations?.[chromosome];
    if (this._geneticCodeSource !== annotations || !this._geneticCode) {
      this._geneticCodeSource = annotations;
      this._geneticCode = window.GeneticCodes.forAnnotations(annotations) || window.GeneticCodes.resolve(1);
    }
    return this._geneticCode;
  }

  translateDNAToProtein(sequence, frame = 0) {
    if (!sequence || sequence.length < 3) return '';

    const geneticCode = this.getGeneticCode();

    // Adjust for frame offset
    const startIndex = frame;
    let protein = '';

    // Translate codon by codon
    for (let i = startIndex; i < sequence.length - 2; i += 3) {
      const codon = sequence.substring(i, i + 3).toUpperCase();
      if (codon.length === 3) {
        protein += window.GeneticCodes.translateCodon(codon, geneticCode);
      }
    }

    return protein;
  }

  /**
   * Get CDS regions from annotations for the current viewport
   */
  getCDSRegions() {
    if (!this.viewport || !this.genomeBrowser?.currentAnnotations) return [];

    const chromosome = this.viewport.chromosome || 'chromosome1';
    const annotations = this.genomeBrowser.currentAnnotations[chromosome] || [];

    return annotations.filter(
      annotation =>
        annotation.type === 'CDS' && annotation.start < this.viewport.end && annotation.end > this.viewport.start
    );
  }

  /**
   * Check if a position is within any CDS region
   */
  isPositionInCDS(position) {
    const cdsRegions = this.getCDSRegions();
    return cdsRegions.some(cds => position >= cds.start && position <= cds.end);
  }

  initialize() {
    console.log('🎨 [CanvasSequenceRenderer] Initializing Canvas renderer');

    // Create canvas element
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'sequence-canvas';
    this.canvas.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            display: block;
            image-rendering: crisp-edges;
            image-rendering: pixelated;
            opacity: 0;
            transition: opacity 0.1s ease-out;
        `;

    // Get 2D context with alpha for transparency
    this.ctx = this.canvas.getContext('2d', { alpha: true });

    // Setup canvas container
    this.setupContainer();

    // Calculate optimal sizing
    this.calculateMetrics();

    // Defer setupCanvas + render to next frame so the container has time
    // to be inserted into the DOM, giving getBoundingClientRect() accurate dimensions.
    this.setupResizeObserver();

    // Use requestAnimationFrame to defer initial render until the container
    // is in the DOM and has proper layout dimensions
    this._pendingInitialRender = requestAnimationFrame(() => {
      this._pendingInitialRender = null;
      this.setupCanvas();
      this.render();
      // Fade in the canvas now that it has correct dimensions
      this.canvas.style.opacity = '1';
    });

    console.log('✅ [CanvasSequenceRenderer] Canvas renderer initialized successfully (deferred render)');
  }

  setupContainer() {
    // Clear existing content
    this.container.innerHTML = '';

    // Apply container styles for Canvas rendering
    this.container.style.cssText = `
            position: relative;
            width: 100%;
            height: ${this.options.adaptiveHeight ? 'auto' : this.options.maxHeight + 'px'};
            min-height: ${this.options.minHeight}px;
            max-height: ${this.options.maxHeight}px;
            overflow: hidden;
            background: ${this.options.backgroundColor};
            border: none;
            border-radius: 0;
            padding: ${this.options.padding}px 0;
            box-sizing: border-box;
        `;

    // Append canvas to container
    this.container.appendChild(this.canvas);
  }

  calculateMetrics() {
    // Create temporary canvas for accurate text measurements
    const tempCanvas = document.createElement('canvas');
    const tempCtx = tempCanvas.getContext('2d');

    // Set font for measurement
    tempCtx.font = `${this.options.fontWeight} ${this.options.fontSize}px ${this.options.fontFamily}`;

    // Measure character dimensions using different test strings
    const testStrings = ['ATCG', 'AAAAA', 'MMMMM', 'iiiii'];
    const measurements = [];

    testStrings.forEach(str => {
      const metrics = tempCtx.measureText(str);
      const charWidth = metrics.width / str.length;
      if (charWidth > 0) {
        measurements.push(charWidth);
      }
    });

    // Use average measurement for consistency
    this.charWidth = measurements.reduce((a, b) => a + b, 0) / measurements.length;

    // Calculate character height based on font metrics
    const sampleMetrics = tempCtx.measureText('Mg'); // Characters with ascenders and descenders
    this.charHeight =
      Math.abs(sampleMetrics.actualBoundingBoxAscent) + Math.abs(sampleMetrics.actualBoundingBoxDescent);

    // Fallback if measurement fails
    if (this.charWidth <= 0) this.charWidth = this.options.fontSize * 0.6;
    if (this.charHeight <= 0) this.charHeight = this.options.fontSize * 1.2;

    console.log('📏 [CanvasSequenceRenderer] Calculated metrics:', {
      charWidth: this.charWidth.toFixed(2),
      charHeight: this.charHeight.toFixed(2),
      fontSize: this.options.fontSize,
      measurements: measurements.map(m => m.toFixed(2)),
    });
  }

  setupCanvas() {
    // Get container dimensions — try multiple strategies to get accurate width
    const containerRect = this.container.getBoundingClientRect();
    let width = containerRect.width;

    // If container not in DOM yet (width = 0), try parent chain
    if (!width || width <= 0) {
      let parent = this.container.parentElement;
      while (parent) {
        const parentRect = parent.getBoundingClientRect();
        if (parentRect.width > 0) {
          width = parentRect.width;
          break;
        }
        parent = parent.parentElement;
      }
    }

    // Final fallback: estimate from window width minus typical sidebar/padding
    if (!width || width <= 0) {
      const sidebarEl = document.querySelector('.sidebar, #sidebar, .side-panel');
      const sidebarWidth = sidebarEl ? sidebarEl.offsetWidth : 300;
      width = window.innerWidth - sidebarWidth - 40;
    }

    this.canvasWidth = Math.max(width, 200);

    // Calculate adaptive height
    if (this.options.adaptiveHeight) {
      let baseHeight = this.charHeight + this.options.padding * 2;

      // Add space for protein translations if enabled
      if (this.options.showProteinTranslation) {
        const framesToShow = this.options.proteinFramesToShow.length;
        const proteinLineHeight = this.options.proteinFontSize * 1.2; // Reduced from 1.4 to 1.2 for tighter spacing
        // Add extra padding at bottom to prevent clipping of the last frame
        baseHeight += framesToShow * proteinLineHeight + this.options.padding * 3;
      }

      this.canvasHeight = Math.max(
        this.options.minHeight,
        Math.min(this.options.maxHeight * 2, baseHeight) // Allow double max height for protein display
      );
    } else {
      this.canvasHeight = this.options.maxHeight;
    }

    // Set canvas size accounting for device pixel ratio
    this.canvas.width = this.canvasWidth * this.devicePixelRatio;
    this.canvas.height = this.canvasHeight * this.devicePixelRatio;

    // Scale CSS size back to logical pixels
    this.canvas.style.width = this.canvasWidth + 'px';
    this.canvas.style.height = this.canvasHeight + 'px';

    // Reset transform before applying DPR scale to prevent accumulation
    this.ctx.setTransform(this.devicePixelRatio, 0, 0, this.devicePixelRatio, 0, 0);

    // Update container height to match canvas
    this.container.style.height = this.canvasHeight + 'px';

    console.log('🖼️ [CanvasSequenceRenderer] Canvas setup:', {
      canvasWidth: this.canvasWidth,
      canvasHeight: this.canvasHeight,
      devicePixelRatio: this.devicePixelRatio,
      logicalSize: `${this.canvasWidth}x${this.canvasHeight}`,
      physicalSize: `${this.canvas.width}x${this.canvas.height}`,
    });
  }

  render() {
    const startTime = performance.now();
    this.renderCount++;

    // CRITICAL FIX: Always reset drag transform when rendering to prevent resize glitches
    this.resetDragTransform();

    // Clear canvas
    this.ctx.clearRect(0, 0, this.canvasWidth, this.canvasHeight);

    // Calculate adaptive font size based on available space
    const availableWidth = this.canvasWidth - this.options.padding * 2;
    const maxCharWidth = availableWidth / this.sequence.length;

    // Calculate optimal font size
    let adaptiveFontSize = this.options.fontSize;
    if (maxCharWidth < this.charWidth) {
      adaptiveFontSize = Math.max(8, (maxCharWidth / this.charWidth) * this.options.fontSize);
    }

    // Update rendering metrics if font size changed
    if (Math.abs(adaptiveFontSize - this.actualFontSize) > 0.5) {
      this.actualFontSize = adaptiveFontSize;
      this.updateFontMetrics();
    }

    // Set font properties
    this.ctx.font = `${this.options.fontWeight} ${this.actualFontSize}px ${this.options.fontFamily}`;
    this.ctx.textAlign = 'center';
    this.ctx.textBaseline = 'middle';

    // Calculate positioning with intelligent stretching for short sequences
    let effectiveCharWidth;
    let startX;

    if (this.sequence.length * this.charWidth < availableWidth) {
      // Short sequence: stretch to fill available width
      effectiveCharWidth = availableWidth / this.sequence.length;
      startX = this.options.padding;
      console.log(
        `🔍 [CanvasSequenceRenderer] Short sequence detected, stretching: ${effectiveCharWidth.toFixed(2)}px per char`
      );
    } else {
      // Long sequence: use normal spacing with possible compression
      effectiveCharWidth = Math.min(this.charWidth, maxCharWidth);
      startX = this.options.padding;
    }

    // Calculate layout positions
    let dnaY;
    let proteinStartY;
    if (this.options.showProteinTranslation) {
      // DNA sequence at top, proteins below
      dnaY = this.options.padding + this.charHeight / 2;
      proteinStartY = dnaY + this.charHeight + this.options.padding;
    } else {
      // DNA sequence centered
      dnaY = this.canvasHeight / 2;
    }

    // Render highlighted backgrounds first
    this.renderHighlights(startX, effectiveCharWidth, dnaY, this.charHeight);

    // Render DNA sequence as letters, or as solid per-base color blocks once
    // zoomed out far enough that a letter is no longer legible.
    //
    // This is the SINGLE unified base-letter rule, shared with the aligned
    // reads track: letters iff `forceLetters || pixelsPerBase >= threshold`,
    // gated by `lettersAllowed` (the reads track's showSequences toggle). It's
    // computed here from THIS canvas's own measured width at render time, and
    // the reads track applies the identical rule to its own canvas
    // (TrackRenderer.shouldShowSequences, same threshold), so the reference
    // band and the reads flip between letters and blocks at the exact same
    // zoom - and stay in sync across resizes, since both recompute on render.
    const pixelsPerBase = this.sequence.length > 0 ? availableWidth / this.sequence.length : 0;
    const letterMinPxPerBase = this.options.letterMinPxPerBase || 8;
    const lettersAllowed = this.options.lettersAllowed !== false; // default: allowed
    const showLetters = lettersAllowed && (this.options.forceLetters || pixelsPerBase >= letterMinPxPerBase);

    const resolveBaseColor = base => {
      const upper = base ? base.toUpperCase() : 'N';
      const property =
        upper === 'A' || upper === 'T' || upper === 'G' || upper === 'C'
          ? `--canvas-${upper.toLowerCase()}`
          : '--canvas-muted';
      const themed =
        typeof document !== 'undefined' ? document.documentElement?.style?.getPropertyValue(property)?.trim() : '';
      return themed || this.baseColors[base] || this.baseColors['N'];
    };

    if (showLetters) {
      for (let i = 0; i < this.sequence.length; i++) {
        const base = this.sequence[i];
        const x = startX + i * effectiveCharWidth + effectiveCharWidth / 2;

        // Skip if outside visible area (basic culling)
        if (x > this.canvasWidth + 10) break;
        if (x < -10) continue;

        // Set color for base
        this.ctx.fillStyle = resolveBaseColor(base);

        // Render character
        this.ctx.fillText(base, x, dnaY);
      }
    } else {
      const blockTop = dnaY - this.charHeight / 2;
      const blockWidth = Math.max(effectiveCharWidth, 0.5);

      for (let i = 0; i < this.sequence.length; i++) {
        const base = this.sequence[i];
        const x = startX + i * effectiveCharWidth;

        // Skip if outside visible area (basic culling)
        if (x > this.canvasWidth + 10) break;
        if (x + blockWidth < -10) continue;

        this.ctx.fillStyle = resolveBaseColor(base);
        this.ctx.fillRect(x, blockTop, blockWidth, this.charHeight);
      }
    }

    // Render protein translations if enabled
    if (this.options.showProteinTranslation) {
      this.renderProteinTranslations(startX, effectiveCharWidth, proteinStartY);
    }

    // Performance tracking
    this.lastRenderTime = performance.now() - startTime;

    if (this.renderCount % 100 === 0) {
      console.log('⚡ [CanvasSequenceRenderer] Performance stats:', {
        renderCount: this.renderCount,
        lastRenderTime: this.lastRenderTime.toFixed(2) + 'ms',
        sequenceLength: this.sequence.length,
        avgRenderTime: ((this.lastRenderTime / this.sequence.length) * 1000).toFixed(3) + 'μs per base',
      });
    }
  }

  /**
   * Render protein translations for the specified reading frames
   */
  renderProteinTranslations(startX, effectiveCharWidth, startY) {
    const proteinLineHeight = this.options.proteinFontSize * 1.2; // Reduced from 1.4 to 1.2 for tighter spacing

    // Set font for protein rendering
    this.ctx.font = `${this.options.fontWeight} ${this.options.proteinFontSize}px ${this.options.fontFamily}`;
    this.ctx.textAlign = 'center';
    this.ctx.textBaseline = 'middle';

    // Render each requested reading frame
    this.options.proteinFramesToShow.forEach((frame, index) => {
      const frameIndex = frame - 1; // Convert to 0-based index
      const yPosition = startY + index * proteinLineHeight;

      // Translate sequence for this frame
      const proteinSequence = this.translateDNAToProtein(this.sequence, frameIndex);

      // Render each amino acid
      for (let i = 0; i < proteinSequence.length; i++) {
        const aminoAcid = proteinSequence[i];

        // Calculate position - each amino acid represents 3 DNA bases
        const dnaBaseIndex = frameIndex + i * 3;
        const x = startX + dnaBaseIndex * effectiveCharWidth + effectiveCharWidth * 1.5; // Center over the 3 bases

        // Skip if outside visible area
        if (x > this.canvasWidth + 10) break;
        if (x < -10) continue;

        // Apply filtering based on translation mode
        if (this.options.proteinTranslationMode === 'cds_only') {
          // Only show if this position is within a CDS region
          const genomicPosition = this.viewport ? this.viewport.start + dnaBaseIndex : dnaBaseIndex;
          if (!this.isPositionInCDS(genomicPosition)) {
            continue; // Skip this amino acid
          }
        }

        // Set color for amino acid
        this.ctx.fillStyle = this.aminoAcidColors[aminoAcid] || this.aminoAcidColors['G'];

        // Add subtle canvas-matching outline for better contrast
        const haloColor =
          typeof document !== 'undefined'
            ? document.documentElement?.style?.getPropertyValue('--canvas-surface')?.trim()
            : '';
        this.ctx.strokeStyle = haloColor || 'rgba(255, 255, 255, 0.8)';
        this.ctx.lineWidth = 0.5;
        this.ctx.strokeText(aminoAcid, x, yPosition);

        // Render amino acid character
        this.ctx.fillText(aminoAcid, x, yPosition);
      }
    });
  }

  updateFontMetrics() {
    // Recalculate character dimensions for new font size
    this.ctx.font = `${this.options.fontWeight} ${this.actualFontSize}px ${this.options.fontFamily}`;
    const metrics = this.ctx.measureText('M');
    this.charWidth = metrics.width;
    this.charHeight = Math.abs(metrics.actualBoundingBoxAscent) + Math.abs(metrics.actualBoundingBoxDescent);

    // Fallback calculations
    if (this.charWidth <= 0) this.charWidth = this.actualFontSize * 0.6;
    if (this.charHeight <= 0) this.charHeight = this.actualFontSize * 1.2;
  }

  /**
   * Render highlight backgrounds for specified ranges
   */
  renderHighlights(startX, effectiveCharWidth, dnaY, charHeight) {
    if (this.highlightedRanges.length === 0) return;

    this.ctx.save();
    this.ctx.fillStyle = this.highlightColor;

    this.highlightedRanges.forEach(range => {
      const startPos = Math.max(0, range.start);
      const endPos = Math.min(this.sequence.length - 1, range.end);

      if (startPos <= endPos) {
        const x = startX + startPos * effectiveCharWidth;
        const width = (endPos - startPos + 1) * effectiveCharWidth;
        const y = dnaY - charHeight / 2;

        this.ctx.fillRect(x, y, width, charHeight);
      }
    });

    this.ctx.restore();
  }

  /**
   * Add a highlight range to the sequence
   */
  addHighlight(start, end, color = null) {
    const highlightColor = color || this.highlightColor;
    this.highlightedRanges.push({ start, end, color: highlightColor });
    this.render(); // Re-render to show highlight
  }

  /**
   * Clear all highlights
   */
  clearHighlights() {
    this.highlightedRanges = [];
    this.render(); // Re-render to remove highlights
  }

  /**
   * Highlight search matches in the sequence
   */
  highlightSearchMatches(matches) {
    this.clearHighlights();
    matches.forEach(match => {
      if (match.type === 'sequence') {
        this.addHighlight(match.position, match.end - 1, 'rgba(255, 215, 0, 0.7)'); // Gold for sequence matches
      }
    });
  }

  setupResizeObserver() {
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(entries => {
        for (const entry of entries) {
          if (entry.target === this.container) {
            this.handleResize();
          }
        }
      });

      this.resizeObserver.observe(this.container);
    } else {
      // Fallback to window resize
      this.resizeHandler = () => this.handleResize();
      window.addEventListener('resize', this.resizeHandler);
    }
  }

  handleResize() {
    // Debounce resize operations
    if (this.resizeTimeout) {
      clearTimeout(this.resizeTimeout);
    }

    this.resizeTimeout = setTimeout(() => {
      console.log('🔄 [CanvasSequenceRenderer] Handling resize');
      this.setupCanvas();
      this.render();
    }, 100);
  }

  // High-performance drag transform - only requires canvas style update
  applyDragTransform(deltaX, deltaY = 0) {
    // Use CSS transform for hardware acceleration - no re-rendering needed
    this.canvas.style.transform = `translate(${deltaX}px, ${deltaY}px)`;
  }

  resetDragTransform() {
    this.canvas.style.transform = '';
  }

  // Update sequence data without full re-initialization
  updateSequence(newSequence, newViewport = null) {
    console.log('🔄 [CanvasSequenceRenderer] Updating sequence data');

    this.sequence = newSequence;
    if (newViewport) {
      this.viewport = newViewport;
    }

    // Check if canvas needs resizing
    if (this.options.adaptiveHeight) {
      this.setupCanvas();
    }

    // Re-render with new data
    this.render();
  }

  // Update color scheme
  updateColors(newColors) {
    this.baseColors = { ...this.baseColors, ...newColors };
    this.render();
  }

  // Update font settings
  updateFont(fontSize, fontFamily, fontWeight) {
    if (fontSize) this.options.fontSize = fontSize;
    if (fontFamily) this.options.fontFamily = fontFamily;
    if (fontWeight) this.options.fontWeight = fontWeight;

    this.calculateMetrics();
    this.setupCanvas();
    this.render();
  }

  // Get performance statistics
  getPerformanceStats() {
    return {
      renderCount: this.renderCount,
      lastRenderTime: this.lastRenderTime,
      avgTimePerBase: this.lastRenderTime / this.sequence.length,
      canvasSize: `${this.canvas.width}x${this.canvas.height}`,
      sequenceLength: this.sequence.length,
    };
  }

  // Clean up resources
  destroy() {
    console.log('🧹 [CanvasSequenceRenderer] Cleaning up Canvas renderer');

    // Cancel pending initial render if any
    if (this._pendingInitialRender) {
      cancelAnimationFrame(this._pendingInitialRender);
      this._pendingInitialRender = null;
    }

    // Remove resize observer/handler
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
    } else if (this.resizeHandler) {
      window.removeEventListener('resize', this.resizeHandler);
    }

    // Clear timeouts
    if (this.resizeTimeout) {
      clearTimeout(this.resizeTimeout);
    }

    // Clear canvas
    if (this.ctx) {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }

    // Remove canvas from DOM
    if (this.canvas && this.canvas.parentNode) {
      this.canvas.parentNode.removeChild(this.canvas);
    }

    // Reset references
    this.canvas = null;
    this.ctx = null;
    this.container = null;
  }
}

// Export for module usage
if (typeof module !== 'undefined' && module.exports) {
  module.exports = CanvasSequenceRenderer;
} else if (typeof window !== 'undefined') {
  window.CanvasSequenceRenderer = CanvasSequenceRenderer;
}

/**
 * CanvasGenesRenderer - High-performance Canvas-based gene track renderer
 * Replaces SVG-based rendering for significant performance improvements
 * while maintaining visual parity.
 */
class CanvasGenesRenderer {
  static get geneShapes() {
    return typeof GeneShapeCreators !== 'undefined' ? GeneShapeCreators : require('./tracks/GeneShapeCreators');
  }

  constructor(container, geneRows, viewport, layout, operons, settings = {}, genomeBrowser = null) {
    this.container = container;
    this.geneRows = geneRows;
    this.viewport = viewport;
    this.layout = layout;
    this.operons = operons;
    this.genomeBrowser = genomeBrowser;

    // Settings with defaults matching SVG renderer
    this.settings = {
      fontSize: 11,
      fontFamily: 'Arial, sans-serif',
      maxBorderWidth: 1,
      backgroundColor: 'transparent',
      highlightEffect: 'pulse',
      maxRows: 6,
      geneHeight: 12,
      ...settings,
    };

    // Cache for gene gradients to avoid recreating them constantly
    this.gradientCache = new Map();

    // Track gene positions for interaction
    this.geneHitRegions = [];
    this.hoveredGene = null;

    // Canvas and context
    this.canvas = null;
    this.ctx = null;
    this.devicePixelRatio = window.devicePixelRatio || 1;

    // Rendering metrics
    this.canvasWidth = 0;
    this.canvasHeight = 0;

    // Performance tracking
    this.renderCount = 0;
    this.lastRenderTime = 0;

    this.initialize();
  }

  initialize() {
    console.log('🎨 [CanvasGenesRenderer] Initializing Canvas genes renderer');

    // Create canvas element
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'genes-canvas';
    this.canvas.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            display: block;
            image-rendering: crisp-edges;
            z-index: 10;
            pointer-events: auto;
            opacity: 0;
        `;

    // Get 2D context
    this.ctx = this.canvas.getContext('2d', { alpha: true });

    // Setup canvas container
    this.setupContainer();

    // Defer setupCanvas + render to next frame so the container has time
    // to be inserted into the DOM, giving getBoundingClientRect() accurate dimensions.
    // Without this, the container is not yet in the DOM during constructor,
    // so getBoundingClientRect() returns 0 and we fall back to 800px,
    // causing a visible "shrink then expand" flash on navigation.
    this.setupInteractionHandlers();
    this.setupResizeObserver();

    // Use requestAnimationFrame to defer initial render until the container
    // is in the DOM and has proper layout dimensions
    this._pendingInitialRender = requestAnimationFrame(() => {
      this._pendingInitialRender = null;
      this.setupCanvas();
      this.render();
      // Show the canvas now that it has correct dimensions. No fade: a live
      // drag rebuilds the track several times a second.
      this.canvas.style.opacity = '1';
    });

    console.log('✅ [CanvasGenesRenderer] Initialized successfully (deferred render)');
  }

  setupContainer() {
    // Clear SVG or other content if any, but preserve ruler if it exists as a separate sibling
    // In the unified container model, this container is dedicated to genes content
    this.container.innerHTML = '';
    this.container.appendChild(this.canvas);
  }

  setupCanvas() {
    // Measure container — try multiple strategies to get an accurate width
    // 1. Direct container rect (works when container is in DOM)
    const rect = this.container.getBoundingClientRect();
    let width = rect.width;

    // 2. If container not in DOM yet (width = 0), try parent chain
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

    // 3. Final fallback: estimate from window width minus typical sidebar/padding
    if (!width || width <= 0) {
      const sidebarEl = document.querySelector('.sidebar, #sidebar, .side-panel');
      const sidebarWidth = sidebarEl ? sidebarEl.offsetWidth : 300;
      width = window.innerWidth - sidebarWidth - 40;
    }

    this.canvasWidth = width > 0 ? width : 800;

    // Height provided by layout
    const contentHeight = this.layout.totalHeight - this.layout.rulerHeight;
    this.canvasHeight = contentHeight;

    // Set canvas dimensions with DPR scaling
    this.canvas.width = this.canvasWidth * this.devicePixelRatio;
    this.canvas.height = this.canvasHeight * this.devicePixelRatio;

    // Set logical CSS dimensions
    this.canvas.style.width = `${this.canvasWidth}px`;
    this.canvas.style.height = `${this.canvasHeight}px`;

    // Reset transform before applying DPR scale to prevent accumulation
    this.ctx.setTransform(this.devicePixelRatio, 0, 0, this.devicePixelRatio, 0, 0);
  }

  setupInteractionHandlers() {
    // Click handler
    this.canvas.addEventListener('click', e => this.handleCanvasClick(e));

    // Hover/Cursor handler
    this.canvas.addEventListener('mousemove', e => this.handleMouseMove(e));

    // Right-click context menu
    this.canvas.addEventListener('contextmenu', e => this.handleCanvasContextMenu(e));

    // Mouse leave
    this.canvas.addEventListener('mouseleave', () => {
      this.canvas.style.cursor = 'default';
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
      // Fallback
      this.resizeHandler = () => this.handleResize();
      window.addEventListener('resize', this.resizeHandler);
    }
  }

  handleResize() {
    if (this.resizeTimeout) clearTimeout(this.resizeTimeout);
    this.resizeTimeout = setTimeout(() => {
      console.log('🔄 [CanvasGenesRenderer] Handling resize');
      this.setupCanvas();
      this.render();
    }, 100);
  }

  /**
   * Main render method
   */
  render() {
    const startTime = performance.now();
    this.renderCount++;

    // Clear canvas
    this.ctx.clearRect(0, 0, this.canvasWidth, this.canvasHeight);

    // Clear hit regions
    this.geneHitRegions = [];

    // Calculate common rendering parameters

    const viewportRange = this.viewport.end - this.viewport.start;
    const baseRange = 10000;
    const zoomFactor = baseRange / viewportRange;
    const maxStrokeWidth = this.settings.maxBorderWidth !== undefined ? this.settings.maxBorderWidth : 1;
    const strokeWidth = Math.min(maxStrokeWidth, Math.max(0.3, Math.min(2, 1.5 * zoomFactor)));

    // Render each row
    this.geneRows.forEach((rowGenes, rowIndex) => {
      if (rowIndex >= this.layout.maxRows) return;

      rowGenes.forEach(gene => {
        this.renderGene(gene, rowIndex, strokeWidth);
      });
    });

    this.lastRenderTime = performance.now() - startTime;

    if (window.DEBUG_MODE && this.renderCount % 50 === 0) {
      console.log(`⚡ [CanvasGenesRenderer] Render time: ${this.lastRenderTime.toFixed(2)}ms`);
    }
  }

  /**
   * Render a single gene element
   */
  renderGene(gene, rowIndex, strokeWidth) {
    // Calculate dimensions and position.
    // Gene coordinates are 1-based (GFF/GenBank), while the viewport and the
    // base/sequence/ruler rendering treat positions as 0-based array indices.
    // Subtract 1 from the start so the gene's left edge aligns with the left
    // edge of its first base cell — matching the SVG renderer
    // (createSVGGeneElement), the HTML positioner (setGeneElementPosition) and
    // the secondary coordinate ruler. Without this, canvas-rendered genes sit
    // one base to the right of (and one base narrower than) the secondary scale
    // and the sequence track. The end needs no adjustment: a 1-based inclusive
    // end maps to the same value as a 0-based exclusive end.
    const geneStart = Math.max(gene.start - 1, this.viewport.start);
    const geneEnd = Math.min(gene.end, this.viewport.end);

    const leftPercent = (geneStart - this.viewport.start) / (this.viewport.end - this.viewport.start);
    const widthPercent = (geneEnd - geneStart) / (this.viewport.end - this.viewport.start);

    // Don't render invisible items
    if (widthPercent <= 0) return;

    // Calculate pixel coordinates
    const x = leftPercent * this.canvasWidth;
    const width = widthPercent * this.canvasWidth;
    const y = this.layout.topPadding + rowIndex * (this.layout.geneHeight + this.layout.rowSpacing);
    const height = this.layout.geneHeight;

    const elementWidth = Math.max(width, CanvasGenesRenderer.geneShapes.minWidth(gene));

    // Truncation flags
    const isLeftTruncated = gene.start - 1 < this.viewport.start;
    const isRightTruncated = gene.end > this.viewport.end;

    // Get operon info for color
    const operonInfo = CanvasGenesRenderer.geneShapes.operonInfo(this.genomeBrowser, gene, this.operons);

    // Store hit region for interactivity (include fixed-size promoter arrow overhang)
    let hitX = x;
    let hitWidth = elementWidth;
    if (CanvasGenesRenderer.geneShapes.type(gene) === 'promoter') {
      const reverse = CanvasGenesRenderer.geneShapes.strand(gene.strand) === -1;
      const endVisible = !(reverse ? isLeftTruncated : isRightTruncated);
      if (endVisible) {
        const overhang = CanvasGenesRenderer.geneShapes.promoterArrowLength(height);
        if (reverse) hitX -= overhang;
        hitWidth += overhang;
      }
    }
    this.geneHitRegions.push({
      gene,
      operonInfo,
      x: hitX,
      y,
      width: hitWidth,
      height,
      rowIndex,
    });

    // Save context for this gene
    this.ctx.save();
    this.ctx.translate(x, y);

    // Check for selection state (matching SVG logic)
    const sourceGene = gene._genbankSourceFeature || gene;
    const isSelected =
      this.genomeBrowser &&
      this.genomeBrowser.selectedGene &&
      this.genomeBrowser.selectedGene.gene &&
      this.genomeBrowser.selectedGene.gene.start === sourceGene.start &&
      this.genomeBrowser.selectedGene.gene.end === sourceGene.end &&
      this.genomeBrowser.selectedGene.gene.type === sourceGene.type;

    if (isSelected) {
      this.ctx.shadowBlur = 10;
      this.ctx.shadowColor = 'rgba(0, 100, 200, 0.8)';
      // Also subtly scale selected gene if desired, but shadow is the main SVG effect
    }

    // Apply hover effects (consistent with SVG)
    const isHovered =
      this.hoveredGene &&
      this.hoveredGene.start === gene.start &&
      this.hoveredGene.end === gene.end &&
      this.hoveredGene.type === gene.type;

    if (isHovered) {
      this.ctx.globalAlpha = 0.8;
      this.ctx.scale(1.02, 1.02); // subtle scale (SVG is 1.05, but canvas scaling might clipping edges if not careful)
      // Center scaling by adjusting translation
      const scaleOffsetW = (elementWidth * 0.02) / 2;
      const scaleOffsetH = (height * 0.02) / 2;
      this.ctx.translate(-scaleOffsetW, -scaleOffsetH);
    }

    // Draw the shape
    this.drawGeneShape(gene, elementWidth, height, operonInfo, isLeftTruncated, isRightTruncated, strokeWidth);

    // Reset global alpha and shadow for text and other elements
    this.ctx.globalAlpha = 1.0;
    this.ctx.shadowBlur = 0;
    this.ctx.shadowColor = 'transparent';

    // Draw label if space permits (matching SVG behavior which ignores compact mode if safe)
    if (elementWidth > 30) {
      this.drawGeneLabel(gene, elementWidth, height);
    }

    this.ctx.restore();
  }

  /**
   * Draw the gene shape with gradients and borders
   */
  drawGeneShape(gene, width, height, operonInfo, isLeftTruncated, isRightTruncated, strokeWidth) {
    const glyph = CanvasGenesRenderer.geneShapes.glyph(gene, width, height, {
      clipLeft: isLeftTruncated,
      clipRight: isRightTruncated,
    });
    const paint = CanvasGenesRenderer.geneShapes.trackPaint(gene, operonInfo, this.settings.pluginPalette);
    CanvasGenesRenderer.geneShapes.drawCanvas(this.ctx, glyph, paint, strokeWidth, height);
  }

  /**
   * Draw label text for the gene
   */
  drawGeneLabel(gene, width, height) {
    const geneName = CanvasGenesRenderer.geneShapes.label(gene);

    // Font sizing logic matching SVG
    const baseFontSize = this.settings.fontSize || 11;
    const maxFontSize = Math.min(baseFontSize, height * 0.7);
    const minFontSize = 8;
    const fontSize = Math.max(minFontSize, Math.min(maxFontSize, baseFontSize));

    // Approximate character width
    const estimatedCharWidth = fontSize * 0.6;
    const maxChars = Math.floor(width / estimatedCharWidth);

    let displayText = geneName;
    if (geneName.length > maxChars && maxChars > 3) {
      displayText = geneName.substring(0, maxChars - 3) + '...';
    } else if (maxChars <= 3) {
      displayText = '...';
    }

    const isPromoter = CanvasGenesRenderer.geneShapes.type(gene) === 'promoter';
    const isReverse = CanvasGenesRenderer.geneShapes.strand(gene.strand) === -1;
    const textY = isPromoter ? height * (isReverse ? 0.62 : 0.38) : height / 2;
    const isDarkCanvas = typeof document !== 'undefined' && document.documentElement?.dataset?.dataCanvas === 'dark';

    this.ctx.font = `500 ${fontSize}px ${this.settings.fontFamily || 'Arial, sans-serif'}`;
    this.ctx.fillStyle =
      isPromoter && isDarkCanvas
        ? document.documentElement?.style?.getPropertyValue('--canvas-text')?.trim() || '#f2f3f5'
        : this.settings.geneNameColor || '#333333';
    this.ctx.textAlign = 'center';
    this.ctx.textBaseline = 'middle';

    // Save state to prevent stretching/scaling effects on text if we were using transforms
    // But here we are drawing effectively 1:1 pixel mapping, so standard text drawing is fine
    this.ctx.fillText(displayText, width / 2, textY);
  }

  // Interaction handlers
  handleCanvasClick(event) {
    const rect = this.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    // Find clicked gene (reverse order to hit top-most if overlap)
    for (let i = this.geneHitRegions.length - 1; i >= 0; i--) {
      const region = this.geneHitRegions[i];
      if (x >= region.x && x <= region.x + region.width && y >= region.y && y <= region.y + region.height) {
        console.log('Canvas gene clicked:', region.gene);

        // Trigger selection in TrackRenderer (consistent with SVG)
        if (this.genomeBrowser && this.genomeBrowser.trackRenderer) {
          this.genomeBrowser.trackRenderer.showGeneDetails(region.gene, region.operonInfo);
        }
        return;
      }
    }
  }

  handleCanvasContextMenu(event) {
    const rect = this.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    // Find clicked gene
    for (let i = this.geneHitRegions.length - 1; i >= 0; i--) {
      const region = this.geneHitRegions[i];
      if (x >= region.x && x <= region.x + region.width && y >= region.y && y <= region.y + region.height) {
        event.preventDefault();
        console.log('Canvas gene context menu:', region.gene);

        if (this.genomeBrowser && this.genomeBrowser.trackRenderer) {
          this.genomeBrowser.trackRenderer.showGeneContextMenu(event, region.gene);
        }
        return;
      }
    }
  }

  handleMouseMove(event) {
    const rect = this.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    let newHoveredGene = null;
    for (let i = this.geneHitRegions.length - 1; i >= 0; i--) {
      const region = this.geneHitRegions[i];
      if (x >= region.x && x <= region.x + region.width && y >= region.y && y <= region.y + region.height) {
        newHoveredGene = region.gene;
        break;
      }
    }

    // Only re-render if hover state changed
    const isSameGene = (a, b) => {
      if (!a || !b) return a === b;
      return a.start === b.start && a.end === b.end && a.type === b.type;
    };

    if (!isSameGene(this.hoveredGene, newHoveredGene)) {
      this.hoveredGene = newHoveredGene;
      this.canvas.style.cursor = this.hoveredGene ? 'pointer' : 'default';

      // Update tooltip (title attribute)
      if (this.hoveredGene) {
        const region = this.geneHitRegions.find(r => r.gene === this.hoveredGene);
        this.canvas.title = this.formatTooltip(this.hoveredGene, region ? region.rowIndex : 0);
      } else {
        this.canvas.title = '';
      }

      this.render(); // Re-render for hover effect
    }
  }

  formatTooltip(gene, rowIndex) {
    const geneName = CanvasGenesRenderer.geneShapes.label(gene);
    const geneInfo = `${geneName} (${gene.type})`;
    const source = CanvasGenesRenderer.geneShapes.sourceFeature(gene);
    const strand = CanvasGenesRenderer.geneShapes.strand(gene.strand);
    const positionInfo = `${source.start}-${source.end} (${strand === -1 ? '−' : strand === 1 ? '+' : '·'} strand)`;

    // Get operon info
    const operonInfo = this.genomeBrowser
      ? CanvasGenesRenderer.geneShapes.operonInfo(this.genomeBrowser, gene, this.operons)
      : { isInOperon: false };
    const operonDisplay = operonInfo?.isInOperon ? `\nOperon: ${operonInfo.operonName}` : '\nSingle gene';
    const rowInfo = `\nRow: ${rowIndex + 1}`;

    // Add truncation info if needed
    let truncationInfo = '';
    if (gene.start - 1 < this.viewport.start && gene.end > this.viewport.end) {
      truncationInfo = '\n⚠️ Gene extends beyond both edges';
    } else if (gene.start - 1 < this.viewport.start) {
      truncationInfo = '\n⚠️ Gene extends beyond left edge';
    } else if (gene.end > this.viewport.end) {
      truncationInfo = '\n⚠️ Gene extends beyond right edge';
    }

    return `${geneInfo}\nPosition: ${positionInfo}${operonDisplay}${rowInfo}${truncationInfo}`;
  }

  // Utility for dragging
  applyDragTransform(deltaX, deltaY = 0) {
    this.canvas.style.transform = `translate(${deltaX}px, ${deltaY}px)`;
  }

  resetDragTransform() {
    this.canvas.style.transform = '';
  }

  updateData(geneRows, viewport, layout, operons) {
    this.geneRows = geneRows;
    this.viewport = viewport;
    this.layout = layout;
    this.operons = operons;

    // If layout changed sizing, need to resize canvas
    const contentHeight = this.layout.totalHeight - this.layout.rulerHeight;
    if (Math.abs(contentHeight - this.canvasHeight) > 1) {
      this.setupCanvas();
    }

    this.render();
  }

  destroy() {
    if (this._pendingInitialRender) {
      cancelAnimationFrame(this._pendingInitialRender);
      this._pendingInitialRender = null;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
    }
    if (this.resizeHandler) {
      window.removeEventListener('resize', this.resizeHandler);
    }
    if (this.resizeTimeout) {
      clearTimeout(this.resizeTimeout);
    }

    this.canvas.remove();
    this.canvas = null;
    this.ctx = null;
  }
}

// Export
if (typeof module !== 'undefined' && module.exports) {
  module.exports = CanvasGenesRenderer;
} else if (typeof window !== 'undefined') {
  window.CanvasGenesRenderer = CanvasGenesRenderer;
}

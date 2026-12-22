'use strict';

/**
 * @module FeatureGlyphLegend
 * @description Feature Glyph Legend modal for the Genes & Features track.
 *
 *              The legend is a reference guide for the track, so it must show
 *              what the track actually draws. Every preview is therefore
 *              produced by the track's own renderer — GeneShapeCreators in SVG
 *              mode, CanvasGenesRenderer in Canvas mode — using the live track
 *              settings (rendering mode, glyph height, border width, label
 *              font). Nothing here reimplements a glyph; when the track's
 *              rendering changes, the legend follows automatically.
 *
 *              Methods take the TrackRenderer instance as `self`, matching the
 *              convention used by GeneShapeCreators.
 */

// Prefixed to avoid colliding with the global SVG_NS declared by
// GeneShapeCreators.js — both are loaded as classic scripts, which share one
// global lexical scope, and a duplicate top-level const kills the second script.
const GLYPH_LEGEND_SVG_NS = 'http://www.w3.org/2000/svg';

// Previews map 1 bp to 1 px inside a box this wide
const GLYPH_LEGEND_PREVIEW_WIDTH = 200;

class FeatureGlyphLegend {
  // ---------------------------------------------------------------------------
  // Modal lifecycle
  // ---------------------------------------------------------------------------

  /**
   * Open the legend, building it from the current track settings.
   * @param {Object} self - TrackRenderer instance
   */
  static open(self) {
    let modal = document.getElementById('featureGlyphLegendModal');
    if (!modal) {
      modal = FeatureGlyphLegend.createModal(self);
      document.body.appendChild(modal);

      // Initialize draggable and resizable after modal is in the DOM
      if (window.modalDragManager) {
        window.modalDragManager.makeDraggable('#featureGlyphLegendModal');
      }
      if (window.resizableModalManager) {
        window.resizableModalManager.makeResizable('#featureGlyphLegendModal');
      }
    }

    // Show before drawing: Canvas previews size themselves from their container,
    // and a hidden container measures zero.
    modal.classList.add('show');

    // Rebuild on every open so the legend always reflects the current
    // Genes & Features settings (rendering mode, glyph height, border width,
    // label font/colour).
    requestAnimationFrame(() => FeatureGlyphLegend.renderContent(self, modal));
  }

  /**
   * Close the legend and release its preview renderers.
   * @param {Object} self  - TrackRenderer instance
   * @param {HTMLElement} modal
   */
  static close(self, modal) {
    FeatureGlyphLegend.destroyPreviews(self);
    modal.classList.remove('show');
  }

  /**
   * Create the modal shell. The body is (re)built by renderContent().
   * @param {Object} self - TrackRenderer instance
   * @returns {HTMLElement}
   */
  static createModal(self) {
    const modal = document.createElement('div');
    modal.id = 'featureGlyphLegendModal';
    modal.className = 'modal';

    modal.innerHTML = `
      <div class="modal-content resizable" style="max-width: 1900px; width: 95vw; max-height: 85vh;">
        <div class="modal-header">
          <h3 id="featureGlyphLegendTitle">
            <i class="fas fa-shapes"></i> Feature Glyph Legend
          </h3>
          <div class="modal-controls">
            <button class="modal-close" id="closeFeatureGlyphLegendModal">&times;</button>
          </div>
        </div>
        <div class="modal-body" id="featureGlyphLegendBody" style="max-height: calc(85vh - 140px); overflow-y: auto;">
          <div id="glyphLegendIntro" style="margin-bottom: 20px; color: var(--text-secondary); font-size: 14px;"></div>
          <div id="glyphLegendGrid" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 16px;">
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary modal-close">Close</button>
        </div>
        <!-- Resize handles -->
        <div class="resize-handle resize-handle-n"></div>
        <div class="resize-handle resize-handle-s"></div>
        <div class="resize-handle resize-handle-e"></div>
        <div class="resize-handle resize-handle-w"></div>
        <div class="resize-handle resize-handle-ne"></div>
        <div class="resize-handle resize-handle-nw"></div>
        <div class="resize-handle resize-handle-se"></div>
        <div class="resize-handle resize-handle-sw"></div>
      </div>
    `;

    modal.addEventListener('click', e => {
      if (e.target.classList.contains('modal-close')) {
        FeatureGlyphLegend.close(self, modal);
      }
    });

    // Hover effects
    modal.addEventListener('mouseover', e => {
      const item = e.target.closest('.glyph-legend-item');
      if (item) {
        item.style.transform = 'translateY(-2px)';
        item.style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)';
      }
    });
    modal.addEventListener('mouseout', e => {
      const item = e.target.closest('.glyph-legend-item');
      if (item) {
        item.style.transform = '';
        item.style.boxShadow = '';
      }
    });

    return modal;
  }

  /**
   * Build the legend cards and previews from the live track settings.
   * @param {Object} self  - TrackRenderer instance
   * @param {HTMLElement} modal
   */
  static renderContent(self, modal) {
    const grid = modal.querySelector('#glyphLegendGrid');
    const intro = modal.querySelector('#glyphLegendIntro');
    if (!grid) return;

    // Release the previous generation of Canvas previews before rebuilding
    FeatureGlyphLegend.destroyPreviews(self);

    const context = FeatureGlyphLegend.getContext(self);
    const entries = FeatureGlyphLegend.getEntries();

    if (intro) {
      intro.innerHTML = FeatureGlyphLegend.buildIntroHTML(context);
    }

    grid.innerHTML = entries.map(entry => FeatureGlyphLegend.buildCardHTML(entry)).join('');

    // Draw the previews through the real rendering pipeline
    grid.querySelectorAll('.glyph-legend-item').forEach((card, index) => {
      const container = card.querySelector('.glyph-preview-container');
      const entry = entries[index];
      if (!container || !entry) return;

      const preview =
        context.renderingMode === 'canvas'
          ? FeatureGlyphLegend.createCanvasPreview(self, entry, context)
          : FeatureGlyphLegend.createSVGPreview(self, entry, context);
      if (preview) {
        container.appendChild(preview);
      }
    });
  }

  /**
   * Destroy the Canvas renderers backing the previews.
   * @param {Object} self - TrackRenderer instance
   */
  static destroyPreviews(self) {
    if (!Array.isArray(self.glyphLegendRenderers)) {
      self.glyphLegendRenderers = [];
      return;
    }

    self.glyphLegendRenderers.forEach(renderer => {
      try {
        renderer.destroy();
      } catch (error) {
        console.warn('Failed to destroy glyph legend preview renderer:', error);
      }
    });
    self.glyphLegendRenderers = [];
  }

  // ---------------------------------------------------------------------------
  // Drawing parameters
  // ---------------------------------------------------------------------------

  /**
   * Shared drawing parameters for the previews. These mirror how
   * calculateGeneTrackLayout() and createSVGGeneElement() derive the values the
   * real track draws with, so previews and track stay in lockstep.
   * @param {Object} self - TrackRenderer instance
   * @returns {Object}
   */
  static getContext(self) {
    const settings = self.getTrackSettings('genes');

    // Same fallback as calculateGeneTrackLayout()
    const geneHeight = settings?.geneHeight || 12;

    // Same zoom-based formula as createSVGGeneElement()/CanvasGenesRenderer.render().
    // A preview maps 1 bp to 1 px, so its effective viewport range is the preview
    // width — using that here keeps the SVG and Canvas previews identical.
    const zoomFactor = 10000 / GLYPH_LEGEND_PREVIEW_WIDTH;
    const maxStrokeWidth = settings?.maxBorderWidth !== undefined ? settings.maxBorderWidth : 1;
    const strokeWidth = Math.min(maxStrokeWidth, Math.max(0.3, Math.min(2, 1.5 * zoomFactor)));

    const topPadding = 4;

    return {
      settings,
      renderingMode: settings?.renderingMode === 'canvas' ? 'canvas' : 'svg',
      geneHeight,
      strokeWidth,
      previewWidth: GLYPH_LEGEND_PREVIEW_WIDTH,
      topPadding,
      previewHeight: topPadding + geneHeight + 6,
    };
  }

  /**
   * The palette the track assigns gene/operon colours from.
   * @param {Object} self - TrackRenderer instance
   * @returns {string[]}
   */
  static getPalette(self) {
    const palette = self.genomeBrowser?.operonColors;
    return Array.isArray(palette) && palette.length > 0 ? palette : ['#e74c3c', '#3498db', '#2ecc71'];
  }

  // ---------------------------------------------------------------------------
  // Catalogue
  // ---------------------------------------------------------------------------

  static getEntries() {
    return [
      {
        key: 'cds-forward',
        name: 'CDS (Forward)',
        type: 'CDS',
        strand: 1,
        width: 120,
        description: 'Arrow pointing toward the 3′ end of a forward-strand coding sequence.',
      },
      {
        key: 'cds-reverse',
        name: 'CDS (Reverse)',
        type: 'CDS',
        strand: -1,
        width: 120,
        description: 'Mirrored arrow pointing toward the 3′ end of a reverse-strand coding sequence.',
      },
      {
        key: 'gene',
        name: 'Gene',
        type: 'gene',
        strand: 1,
        width: 120,
        description: 'Directional arrow for a gene annotation.',
      },
      {
        key: 'mrna',
        name: 'mRNA',
        type: 'mRNA',
        strand: 1,
        width: 120,
        description: 'Green wave spanning the transcript.',
      },
      {
        key: 'trna',
        name: 'tRNA',
        type: 'tRNA',
        strand: 1,
        width: 120,
        description: 'Green hexagon with a dot toward the 3′ end when space permits.',
      },
      {
        key: 'rrna',
        name: 'rRNA',
        type: 'rRNA',
        strand: 1,
        width: 120,
        description: 'Rounded green capsule with two internal stripes when space permits.',
      },
      {
        key: 'promoter',
        name: 'Promoter',
        type: 'promoter',
        strand: 1,
        width: 60,
        description: 'Blue baseline spanning the promoter with a fixed-size bent arrow pointing along the strand.',
      },
      {
        key: 'terminator',
        name: 'Terminator',
        type: 'terminator',
        strand: 1,
        width: 60,
        description: 'Red stem with a round cap at the center of the annotation.',
      },
      {
        key: 'regulatory',
        name: 'Regulatory',
        type: 'regulatory',
        strand: 1,
        width: 60,
        description: 'Orange diamond spanning the annotated region.',
      },
      {
        key: 'repeat-region',
        name: 'Repeat Region',
        type: 'repeat_region',
        strand: 1,
        width: 120,
        description: 'Longer regions show more red rounded rectangles. Jagged edges indicate continuation.',
      },
      {
        key: 'comment',
        name: 'Comment / Note',
        type: 'comment',
        strand: 1,
        width: 120,
        description: 'Purple speech bubble marking an annotation.',
      },
      {
        key: 'misc-feature',
        name: 'Misc Feature',
        type: 'misc_feature',
        strand: 1,
        width: 120,
        description: 'Purple speech bubble for miscellaneous features.',
      },
      {
        key: 'other',
        name: 'Other Feature Types',
        type: 'exon',
        strand: 1,
        width: 120,
        description: 'Feature types without a dedicated symbol use the standard arrow.',
      },
      {
        key: 'operon',
        name: 'Operon',
        type: 'CDS',
        layout: 'operon',
        colorRole: 'operon',
        widths: [46, 54, 42],
        strands: [1, 1, -1],
        description:
          'Members share a color. Enable “Show operons on same row” to group them in the Genes & Features track.',
      },
      {
        key: 'user-defined',
        name: 'User-Defined Feature',
        type: 'CDS',
        strand: 1,
        width: 120,
        colorRole: 'userDefined',
        description: 'User-defined annotations use green and retain the shape of their feature type.',
      },
      {
        key: 'small-feature',
        name: 'Small Feature',
        type: 'CDS',
        strand: 1,
        width: 6,
        description: 'At widths below 8 px, the standard directional arrow becomes a triangle.',
      },
      {
        key: 'truncated',
        name: 'Truncated Feature',
        type: 'CDS',
        strand: 1,
        width: 150,
        truncate: 'right',
        description: 'A jagged edge marks where the annotation continues beyond the viewport or sequence line.',
      },
    ];
  }

  // ---------------------------------------------------------------------------
  // Card markup
  // ---------------------------------------------------------------------------

  /**
   * Intro paragraph naming the settings the previews were drawn with.
   * @param {Object} context - from getContext()
   * @returns {string} HTML
   */
  static buildIntroHTML(context) {
    const modeLabel = context.renderingMode === 'canvas' ? 'Canvas' : 'SVG';
    return `
      <p style="margin: 0 0 8px 0;">
        Genes &amp; Features, Plasmid View and Sequence Track share the same symbols.
        These previews use your Genes &amp; Features settings
        (<strong>${modeLabel}</strong>, ${context.geneHeight} px glyph height,
        ${context.strokeWidth} px border).
      </p>
      <p style="margin: 0;">
        Specialized symbols have default colors. Standard arrows use the gene or operon palette.
        Imported annotation colors and user-defined green take precedence. Plasmid View can also color features by strand.
      </p>
    `;
  }

  static buildCardHTML(entry) {
    return `
      <div class="glyph-legend-item" data-glyph-key="${entry.key}" style="
        background: var(--bg-secondary);
        border: 1px solid var(--border-color);
        border-radius: var(--radius-md);
        padding: 14px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        transition: transform 0.2s ease, box-shadow 0.2s ease;
      ">
        <div class="glyph-preview-container" style="
          background: var(--bg-primary);
          border: 1px solid var(--border-color);
          border-radius: 4px;
          padding: 10px;
          display: flex;
          align-items: center;
          justify-content: center;
          min-height: 70px;
          overflow: hidden;
        ">
        </div>
        <div>
          <h4 style="margin: 0 0 4px 0; font-size: 14px; font-weight: 600; color: var(--text-primary);">${entry.name}</h4>
          <p style="margin: 0; font-size: 12px; color: var(--text-secondary); line-height: 1.5;">${entry.description}</p>
        </div>
      </div>
    `;
  }

  // ---------------------------------------------------------------------------
  // Preview geometry and rendering
  // ---------------------------------------------------------------------------

  /**
   * Turn a catalogue entry into the mock genes plus geometry the renderers need.
   * Coordinates map 1 bp to 1 px inside the preview box.
   * @param {Object} self
   * @param {Object} entry
   * @param {Object} context
   * @returns {Object[]} parts: { gene, x, width, isLeftTruncated, isRightTruncated, operonInfo }
   */
  static getParts(self, entry, context) {
    const { previewWidth } = context;
    const palette = FeatureGlyphLegend.getPalette(self);
    const isOperon = entry.colorRole === 'operon';
    const isUserDefined = entry.colorRole === 'userDefined';

    const operonInfo = {
      color: isUserDefined ? GeneShapeCreators.userColor : palette[isOperon ? 1 % palette.length : 0],
      operonName: isOperon ? 'sample operon' : null,
      isInOperon: isOperon,
    };

    const makeGene = strand => ({
      type: entry.type,
      strand,
      qualifiers: {},
      userDefined: isUserDefined,
    });

    if (entry.layout === 'operon') {
      const gap = 6;
      const total = entry.widths.reduce((sum, width) => sum + width, 0) + gap * (entry.widths.length - 1);
      let x = Math.max(0, Math.round((previewWidth - total) / 2));

      return entry.widths.map((width, index) => {
        const part = {
          gene: makeGene(entry.strands[index]),
          x,
          width,
          isLeftTruncated: false,
          isRightTruncated: false,
          operonInfo,
        };
        x += width + gap;
        return part;
      });
    }

    if (entry.truncate === 'right') {
      const x = Math.max(0, previewWidth - entry.width);
      return [
        {
          gene: makeGene(entry.strand),
          x,
          width: previewWidth - x,
          isLeftTruncated: false,
          isRightTruncated: true,
          operonInfo,
        },
      ];
    }

    const width = Math.min(entry.width, previewWidth);
    return [
      {
        gene: makeGene(entry.strand),
        x: Math.round((previewWidth - width) / 2),
        width,
        isLeftTruncated: false,
        isRightTruncated: false,
        operonInfo,
      },
    ];
  }

  /**
   * SVG preview — the same calls, in the same order, as createSVGGeneElement().
   * @param {Object} self
   * @param {Object} entry
   * @param {Object} context
   * @returns {SVGSVGElement}
   */
  static createSVGPreview(self, entry, context) {
    const { settings, geneHeight, strokeWidth, previewWidth, previewHeight, topPadding } = context;

    const svg = document.createElementNS(GLYPH_LEGEND_SVG_NS, 'svg');
    svg.setAttribute('width', previewWidth);
    svg.setAttribute('height', previewHeight);
    svg.setAttribute('viewBox', `0 0 ${previewWidth} ${previewHeight}`);
    svg.setAttribute('class', 'genes-svg-container glyph-legend-preview');
    svg.style.display = 'block';
    svg.style.flex = '0 0 auto';

    const defs = document.createElementNS(GLYPH_LEGEND_SVG_NS, 'defs');
    svg.appendChild(defs);
    const gradientPrefix = `gene-legend-${++GeneShapeCreators.gradientScope}`;

    FeatureGlyphLegend.getParts(self, entry, context).forEach(part => {
      const group = document.createElementNS(GLYPH_LEGEND_SVG_NS, 'g');
      group.setAttribute('class', `svg-gene-element ${part.gene.type.toLowerCase()}`);
      group.setAttribute('transform', `translate(${part.x}, ${topPadding})`);

      const shape = GeneShapeCreators.createSVGGeneShape(
        part.gene,
        part.width,
        geneHeight,
        part.operonInfo,
        { clipLeft: part.isLeftTruncated, clipRight: part.isRightTruncated },
        strokeWidth,
        defs,
        gradientPrefix
      );
      group.appendChild(shape);

      // The track labels a feature once it is wider than 30 px
      if (part.width > 30) {
        const geneText = GeneShapeCreators.createSVGGeneText(part.gene, part.width, geneHeight, settings);
        if (geneText) {
          group.appendChild(geneText);
        }
      }

      svg.appendChild(group);
    });

    return svg;
  }

  /**
   * Canvas preview — drawn by CanvasGenesRenderer, the renderer the track uses
   * in Canvas mode, on a one-row viewport where 1 bp equals 1 px.
   * @param {Object} self
   * @param {Object} entry
   * @param {Object} context
   * @returns {HTMLElement}
   */
  static createCanvasPreview(self, entry, context) {
    if (typeof CanvasGenesRenderer === 'undefined') {
      // Fall back to SVG rather than showing an empty card
      return FeatureGlyphLegend.createSVGPreview(self, entry, context);
    }

    const { settings, geneHeight, previewWidth, previewHeight, topPadding } = context;

    const holder = document.createElement('div');
    holder.className = 'glyph-legend-preview';
    holder.style.cssText = `position: relative; flex: 0 0 auto; width: ${previewWidth}px; height: ${previewHeight}px;`;

    const genes = FeatureGlyphLegend.getParts(self, entry, context).map(part => ({
      ...part.gene,
      // 1-based inclusive coordinates, so start - 1 lands on the intended pixel
      start: part.x + 1,
      // Overshoot the viewport so the renderer flags the feature as truncated
      end: part.isRightTruncated ? previewWidth + 40 : part.x + part.width,
      __legendColor: part.operonInfo.color,
      __legendOperonName: part.operonInfo.operonName,
    }));

    const layout = {
      geneHeight,
      rowSpacing: 6,
      rulerHeight: 0,
      topPadding,
      bottomPadding: 0,
      maxRows: 1,
      effectiveRows: 1,
      totalHeight: previewHeight,
      layoutMode: 'packed',
    };

    const renderer = new CanvasGenesRenderer(
      holder,
      [genes],
      { start: 0, end: previewWidth },
      layout,
      [],
      settings,
      FeatureGlyphLegend.createBrowserProxy(self)
    );

    // Previews are illustrations, not clickable features
    if (renderer.canvas) {
      renderer.canvas.style.pointerEvents = 'none';
    }

    if (!Array.isArray(self.glyphLegendRenderers)) {
      self.glyphLegendRenderers = [];
    }
    self.glyphLegendRenderers.push(renderer);

    return holder;
  }

  /**
   * Genome browser stand-in for previews. Everything falls through to the real
   * instance except colour lookup: calling the real getGeneOperonInfo() would
   * register the mock genes in the operon colour map and shift the colours
   * assigned to real genes.
   * @param {Object} self
   * @returns {Object}
   */
  static createBrowserProxy(self) {
    const proxy = Object.create(self.genomeBrowser || {});
    proxy.getGeneOperonInfo = gene => ({
      color: gene?.__legendColor || FeatureGlyphLegend.getPalette(self)[0],
      operonName: gene?.__legendOperonName || null,
      isInOperon: Boolean(gene?.__legendOperonName),
    });
    // Never let a real selection add a highlight to a preview glyph
    proxy.selectedGene = null;
    return proxy;
  }
}

if (typeof window !== 'undefined') {
  window.FeatureGlyphLegend = FeatureGlyphLegend;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = FeatureGlyphLegend;
}

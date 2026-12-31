/**
 * Reuse composition counts for complete blocks across overlapping windows and
 * nearby viewports. Partial blocks are read directly to keep window edges exact.
 * Only the most recently plotted chromosome sequence is retained by TrackRenderer.
 */
class GCCompositionCache {
  static BLOCK_SIZE = 1024;
  // Five base counts, one slot for other ASCII characters, and a scan status.
  // Status is 0 before scanning, 1 for ASCII, and 2 for non-ASCII.
  static BLOCK_STRIDE = 7;

  static BASE_INDEX = (() => {
    const index = new Uint8Array(128).fill(5);
    for (const [position, base] of [...'GCATN'].entries()) {
      index[base.charCodeAt(0)] = position;
      index[base.toLowerCase().charCodeAt(0)] = position;
    }
    return index;
  })();

  constructor(sequence) {
    this.sequence = sequence;
    const blockCount = Math.floor(sequence.length / GCCompositionCache.BLOCK_SIZE);
    this.blocks = new Uint16Array(blockCount * GCCompositionCache.BLOCK_STRIDE);
  }

  addCounts(start, end, counts) {
    const { BLOCK_SIZE: blockSize, BLOCK_STRIDE: stride } = GCCompositionCache;
    const blocks = this.blocks;
    const firstBlock = Math.ceil(start / blockSize);
    const lastBlock = Math.floor(end / blockSize);
    if (firstBlock >= lastBlock) return this.scan(start, end, counts);

    if (!this.scan(start, firstBlock * blockSize, counts)) return false;
    for (let block = firstBlock; block < lastBlock; block++) {
      const offset = block * stride;
      const status = offset + stride - 1;
      if (blocks[status] === 0) {
        const blockStart = block * blockSize;
        blocks[status] = this.scan(blockStart, blockStart + blockSize, blocks, offset) ? 1 : 2;
      }
      if (blocks[status] === 2) return false;
      for (let base = 0; base < 5; base++) counts[base] += blocks[offset + base];
    }
    return this.scan(lastBlock * blockSize, end, counts);
  }

  scan(start, end, counts, offset = 0) {
    const index = GCCompositionCache.BASE_INDEX;
    for (let position = start; position < end; position++) {
      const code = this.sequence.charCodeAt(position);
      // Unicode case conversion can expand a character to multiple letters.
      // Let the existing per-window calculation handle that case.
      if (code > 127) return false;
      counts[offset + index[code]]++;
    }
    return true;
  }
}

class GCTrackRenderer {
  /**
   * Create individual base element
   */
  static createGCTrack(trackRenderer, chromosome, sequence) {
    const { track, trackContent } = trackRenderer.createTrackBase('gc', chromosome);
    const viewport = trackRenderer.getCurrentViewport();

    // The plot fills the track content, so the height setting sizes the track.
    // A height restored from a resize-handle drag still overrides it afterwards.
    const settingsHeight = parseInt(trackRenderer.getTrackSettings('gc').height);
    if (settingsHeight > 0) {
      trackContent.style.height = `${settingsHeight}px`;
    }

    trackContent.appendChild(trackRenderer.createGCVisualizationForViewport(chromosome, sequence, viewport));

    // Restore header state if it was previously hidden
    trackRenderer.restoreHeaderState(track, 'gc');

    return track;
  }
  static createGCVisualizationForViewport(trackRenderer, chromosome, sequence, viewport) {
    const { start, end } = viewport;
    const subsequence = trackRenderer.getWrappedSequence(sequence, start, end, chromosome);
    if (trackRenderer.gcCompositionCache && trackRenderer.gcCompositionCache.sequence !== sequence) {
      trackRenderer.gcCompositionCache = null;
    }

    // For short views, scanning the visible bases is already cheap.
    let countWindow;
    if (subsequence.length >= 256 * 1024 && Number.isSafeInteger(start) && Number.isSafeInteger(end)) {
      const segments = trackRenderer.isCircularModeEnabled()
        ? trackRenderer.getViewportSegments(viewport, chromosome)
        : [{ sourceStart: Math.max(0, start), sourceEnd: Math.min(sequence.length, end) }];

      // The cache uses chromosome coordinates, while GC windows use offsets
      // into the displayed sequence. A window can span multiple source segments.
      let offset = 0;
      const ranges = segments.map(({ sourceStart, sourceEnd }) => {
        const range = { sourceStart, start: offset, end: offset + sourceEnd - sourceStart };
        offset = range.end;
        return range;
      });
      if (offset === subsequence.length) {
        const cache = (trackRenderer.gcCompositionCache ??= new GCCompositionCache(sequence));
        const counts = new Uint32Array(6);
        countWindow = (start, end) => {
          counts.fill(0);
          for (const range of ranges) {
            const from = Math.max(start, range.start);
            const to = Math.min(end, range.end);
            if (from >= to) continue;
            const sourceOffset = range.sourceStart - range.start;
            if (!cache.addCounts(from + sourceOffset, to + sourceOffset, counts)) return null;
          }
          return trackRenderer.summarizeGCWindow(counts[0], counts[1], counts[2], counts[3], counts[4]);
        };
      }
    }
    return trackRenderer.createEnhancedGCVisualization(subsequence, start, end, countWindow);
  }
  static createEnhancedGCVisualization(trackRenderer, sequence, viewStart, viewEnd, countWindow) {
    const container = document.createElement('div');
    container.className = 'gc-content-skew-display';

    // Get GC track settings
    const settings = trackRenderer.getTrackSettings('gc');

    // Fill the track content, so a resize-handle drag (or any restored track
    // height) resizes the plot instead of clipping a fixed-height one.
    container.style.cssText = `
            position: relative;
            height: 100%;
            min-height: 40px;
            box-sizing: border-box;
            background: linear-gradient(to bottom, #f8f9fa 0%, #e9ecef 50%, #f8f9fa 100%);
            border: 1px solid #dee2e6;
            border-radius: 6px;
            overflow: hidden;
        `;

    // Estimate the drawing size from the track being replaced. The new plot is
    // not in the DOM yet; observeGCVisualizationSize() redraws at the real size.
    const { width: containerWidth, height: trackHeight } = trackRenderer.estimateGCDrawingSize(settings);

    // Create SVG for crisp, scalable visualization
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.setAttribute('viewBox', `0 0 ${containerWidth} ${trackHeight}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            cursor: crosshair;
        `;

    // Calculate dynamic window size based on sequence length and current zoom level
    const currentRange = viewEnd - viewStart;
    const basePairsPerPixel = currentRange / containerWidth; // Use actual container width

    // Adaptive window size: smaller for zoomed-in views, larger for zoomed-out views
    let windowSize;
    if (basePairsPerPixel <= 1) {
      // Very zoomed in - use small windows for high resolution
      windowSize = Math.max(10, Math.floor(currentRange / 200));
    } else if (basePairsPerPixel <= 10) {
      // Moderately zoomed in
      windowSize = Math.max(50, Math.floor(currentRange / 100));
    } else {
      // Zoomed out - use larger windows
      windowSize = Math.max(100, Math.floor(currentRange / 50));
    }

    // Ensure window size doesn't exceed sequence length
    windowSize = Math.min(windowSize, sequence.length);

    // Calculate step size for smooth visualization
    const stepSize = Math.max(1, Math.floor(windowSize / 4));

    console.log(
      `Dynamic GC analysis: containerWidth=${containerWidth}px, range=${currentRange}, bpPerPixel=${basePairsPerPixel.toFixed(2)}, windowSize=${windowSize}, stepSize=${stepSize}`
    );

    // Calculate GC content and skew data with dynamic parameters
    const analysisData = trackRenderer.calculateDynamicGCData(
      sequence,
      windowSize,
      stepSize,
      currentRange,
      countWindow
    );

    if (!analysisData || analysisData.positions.length === 0) {
      // No data to display
      const noDataMsg = document.createElement('div');
      noDataMsg.textContent = 'Sequence too short for GC analysis';
      noDataMsg.style.cssText = `
                position: absolute;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                color: #6c757d;
                font-size: 12px;
                font-style: italic;
            `;
      container.appendChild(noDataMsg);
      return container;
    }

    // Create SVG visualization with settings
    trackRenderer.renderSVGGCVisualization(svg, analysisData, containerWidth, settings, trackHeight);

    // Add interactive tooltip
    trackRenderer.addSVGGCTooltip(container, svg, analysisData, viewStart, windowSize);

    // Add legend
    const legend = trackRenderer.createGCLegend(settings);
    container.appendChild(legend);

    container.appendChild(svg);
    container.appendChild(trackRenderer.createGCAxisLabels(analysisData));

    trackRenderer.observeGCVisualizationSize(container, svg, analysisData, containerWidth, trackHeight, settings);

    return container;
  }

  /**
   * Best guess at the plot's pixel size before it is in the DOM: the content
   * box of the GC track being replaced, less the plot's own 1px border.
   */
  static estimateGCDrawingSize(settings = {}) {
    const fallback = { width: 800, height: settings.height || 140 };
    const trackContent = document.querySelector('.gc-track .track-content');
    if (!trackContent) return fallback;

    const style = getComputedStyle(trackContent);
    const verticalPadding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    const width = trackContent.clientWidth - 2;
    const height = trackContent.clientHeight - verticalPadding - 2;
    return {
      width: width > 0 ? width : fallback.width,
      height: height > 0 ? height : fallback.height,
    };
  }

  /**
   * The SVG is stretched with preserveAspectRatio="none", so it has to be drawn
   * at its real pixel size or the plot distorts. Redraw once the track is laid
   * out (the first render only had an estimate) and whenever it is resized -
   * in width (window, side panels) or height (the track's resize handle).
   */
  static observeGCVisualizationSize(trackRenderer, container, svg, data, initialWidth, initialHeight, settings) {
    if (typeof ResizeObserver !== 'function') return;

    let drawnWidth = Math.round(initialWidth);
    let drawnHeight = Math.round(initialHeight);
    const observer = new ResizeObserver(entries => {
      if (!container.isConnected) {
        observer.disconnect();
        return;
      }
      const width = Math.round(entries[0].contentRect.width);
      const height = Math.round(entries[0].contentRect.height);
      if (width <= 0 || height <= 0) return;
      if (width === drawnWidth && height === drawnHeight) return;
      drawnWidth = width;
      drawnHeight = height;
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
      trackRenderer.renderSVGGCVisualization(svg, data, width, settings, height);
    });
    observer.observe(container);
  }

  /**
   * Slide a window along the viewport sequence and measure GC% and GC skew.
   *
   * `domainLength` is the viewport span in bp. Positions are plotted against it
   * rather than against the sequence length, so a view that runs past the end of
   * a linear sequence keeps its data where the other tracks put it.
   */
  static calculateDynamicGCData(trackRenderer, sequence, windowSize, stepSize, domainLength = 0, countWindow) {
    const gcData = [];
    const skewData = [];
    const positions = [];
    const detailedData = []; // Store detailed composition data
    const segmentStarts = []; // Indices where a run of plottable windows begins

    const windowStarts = [];
    for (let i = 0; i <= sequence.length - windowSize; i += stepSize) {
      windowStarts.push(i);
    }
    // The stepped loop can stop up to a step short of the end; add a window
    // flush with the end so the plot reaches the right edge of the view.
    const lastStart = sequence.length - windowSize;
    if (windowStarts.length > 0 && windowStarts[windowStarts.length - 1] < lastStart) {
      windowStarts.push(lastStart);
    }

    // The plotted windows overlap heavily. For ASCII sequence, update the
    // composition using only the bases that enter or leave each window.
    const bases =
      !countWindow && Number.isInteger(windowSize) && Number.isInteger(stepSize) && !/[^\p{ASCII}]/u.test(sequence)
        ? sequence.toUpperCase()
        : null;
    const counts = new Uint32Array(128);
    let windowStart = 0;
    let windowEnd = 0;
    let gcMin = Infinity;
    let gcMax = -Infinity;
    let maxAbsSkew = 0;
    let previousSkipped = true;
    for (const i of windowStarts) {
      let analysis;
      if (countWindow) {
        analysis =
          countWindow(i, i + windowSize) ?? trackRenderer.analyzeGCWindow(sequence.substring(i, i + windowSize));
      } else if (bases !== null) {
        if (i >= windowEnd) {
          counts.fill(0);
          windowEnd = i;
        } else {
          for (let j = windowStart; j < i; j++) counts[bases.charCodeAt(j)]--;
        }
        for (let j = windowEnd; j < i + windowSize; j++) counts[bases.charCodeAt(j)]++;
        windowStart = i;
        windowEnd = i + windowSize;
        analysis = trackRenderer.summarizeGCWindow(
          counts['G'.charCodeAt(0)],
          counts['C'.charCodeAt(0)],
          counts['A'.charCodeAt(0)],
          counts['T'.charCodeAt(0)],
          counts['N'.charCodeAt(0)]
        );
      } else {
        analysis = trackRenderer.analyzeGCWindow(sequence.substring(i, i + windowSize));
      }

      // Windows with no A/C/G/T (e.g. runs of N) break the line instead of
      // being bridged by a straight segment.
      if (analysis.totalValidBases === 0) {
        previousSkipped = true;
        continue;
      }
      if (previousSkipped) segmentStarts.push(gcData.length);
      previousSkipped = false;

      gcMin = Math.min(gcMin, analysis.gcPercent);
      gcMax = Math.max(gcMax, analysis.gcPercent);
      maxAbsSkew = Math.max(maxAbsSkew, Math.abs(analysis.gcSkew));
      gcData.push(analysis.gcPercent);
      skewData.push(analysis.gcSkew);
      positions.push(i + windowSize / 2); // Center position of window
      detailedData.push({
        position: i + windowSize / 2,
        windowStart: i,
        windowEnd: i + windowSize,
        ...analysis,
      });
    }

    if (gcData.length === 0) {
      return null;
    }

    // GC% is scaled to the view's own range (labelled on the plot) with padding.
    const gcRange = gcMax - gcMin;
    const gcPadding = Math.max(1, gcRange * 0.1);

    // Skew is scaled symmetrically about zero, so the zero line sits mid-panel
    // and the sign of every window reads directly off the plot.
    const skewLimit = Math.max(0.01, maxAbsSkew * 1.1);

    return {
      gcData,
      skewData,
      positions,
      detailedData,
      segmentStarts,
      gcMin: Math.max(0, gcMin - gcPadding),
      gcMax: Math.min(100, gcMax + gcPadding),
      skewMin: -skewLimit,
      skewMax: skewLimit,
      sequenceLength: sequence.length,
      domainLength: Math.max(sequence.length, domainLength || 0),
      windowSize,
      stepSize,
    };
  }
  static analyzeGCWindow(trackRenderer, window) {
    const bases = window.toUpperCase();
    const gCount = (bases.match(/G/g) || []).length;
    const cCount = (bases.match(/C/g) || []).length;
    const aCount = (bases.match(/A/g) || []).length;
    const tCount = (bases.match(/T/g) || []).length;
    const nCount = (bases.match(/N/g) || []).length;
    return trackRenderer.summarizeGCWindow(gCount, cCount, aCount, tCount, nCount);
  }
  static summarizeGCWindow(gCount, cCount, aCount, tCount, nCount) {
    const gcCount = gCount + cCount;
    const atCount = aCount + tCount;
    const totalValidBases = gcCount + atCount;
    const totalBases = totalValidBases + nCount;
    return {
      gcPercent: totalValidBases > 0 ? (gcCount / totalValidBases) * 100 : 0,
      gcSkew: gcCount > 0 ? (gCount - cCount) / gcCount : 0,
      atSkew: atCount > 0 ? (aCount - tCount) / atCount : 0,
      gCount,
      cCount,
      aCount,
      tCount,
      nCount,
      totalValidBases,
      totalBases,
    };
  }

  /**
   * Map GC analysis data to SVG coordinates. GC% fills the upper panel; skew
   * fills the lower panel around a zero line at its vertical centre. Returns one
   * point list per contiguous run of windows (see `segmentStarts`); the first and
   * last lists are extended flat to their window boundaries so the plot reaches
   * both edges of the view.
   */
  static computeGCSkewLayout(data, viewWidth, viewHeight) {
    const padding = 2;
    const centerY = viewHeight / 2;
    const geometry = {
      viewWidth,
      viewHeight,
      padding,
      plotLeft: padding,
      plotRight: viewWidth - padding,
      centerY,
      gcTop: padding,
      gcBottom: centerY - padding,
      skewTop: centerY + padding,
      skewBottom: viewHeight - padding,
    };
    geometry.zeroY = (geometry.skewTop + geometry.skewBottom) / 2;

    const plotWidth = geometry.plotRight - geometry.plotLeft;
    const domain = data.domainLength || data.sequenceLength || 1;
    const gcSpan = data.gcMax - data.gcMin;
    const skewHalfHeight = (geometry.skewBottom - geometry.skewTop) / 2;

    const xAt = position => geometry.plotLeft + (position / domain) * plotWidth;
    const gcYAt = value => {
      const normalized = gcSpan > 0 ? (value - data.gcMin) / gcSpan : 0.5;
      return geometry.gcBottom - normalized * (geometry.gcBottom - geometry.gcTop);
    };
    const skewYAt = value => geometry.zeroY - (data.skewMax > 0 ? value / data.skewMax : 0) * skewHalfHeight;

    const starts = data.segmentStarts?.length ? data.segmentStarts : [0];
    const windowSize = data.windowSize || 0;
    const gcSegments = [];
    const skewSegments = [];
    starts.forEach((start, index) => {
      const end = index + 1 < starts.length ? starts[index + 1] : data.positions.length;
      const gcPoints = [];
      const skewPoints = [];
      for (let i = start; i < end; i++) {
        const x = xAt(data.positions[i]);
        gcPoints.push([x, gcYAt(data.gcData[i])]);
        skewPoints.push([x, skewYAt(data.skewData[i])]);
      }
      if (gcPoints.length > 0) {
        // Window values are plotted at the window centre, which leaves the plot
        // floating half a window short of each edge. A window's value holds
        // across its whole span, so extend the first and last segments flat to
        // their window boundaries: the first window starts at bp 0 and the last
        // ends at the sequence end (clamped to the domain when the view runs
        // past it, matching where the other tracks stop).
        if (index === 0 && windowSize > 0) {
          const leftX = xAt(Math.max(0, data.positions[start] - windowSize / 2));
          gcPoints.unshift([leftX, gcPoints[0][1]]);
          skewPoints.unshift([leftX, skewPoints[0][1]]);
        }
        if (end === data.positions.length && windowSize > 0) {
          const rightX = xAt(Math.min(domain, data.positions[end - 1] + windowSize / 2));
          gcPoints.push([rightX, gcPoints[gcPoints.length - 1][1]]);
          skewPoints.push([rightX, skewPoints[skewPoints.length - 1][1]]);
        }
        gcSegments.push(gcPoints);
        skewSegments.push(skewPoints);
      }
    });

    return { geometry, gcSegments, skewSegments };
  }
  static createGCSVGElement(tag, attributes = {}) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
    return element;
  }
  static renderSVGGCVisualization(
    trackRenderer,
    svg,
    data,
    containerWidth = 800,
    settings = {},
    trackHeight = settings.height || 140
  ) {
    // Get settings with defaults
    const colors = {
      content: settings.contentColor || '#3b82f6',
      skewPositive: settings.skewPositiveColor || '#10b981',
      skewNegative: settings.skewNegativeColor || '#ef4444',
    };
    const lineWidth = settings.lineWidth || 2;

    // Clear any existing content
    svg.innerHTML = '';

    const layout = trackRenderer.computeGCSkewLayout(data, containerWidth, trackHeight);
    const { geometry } = layout;

    // Gradient and clip ids must be unique per document: url(#id) resolves to
    // the first match, so a second GC plot would otherwise borrow these.
    trackRenderer.constructor.gcSvgSequence = (trackRenderer.constructor.gcSvgSequence || 0) + 1;
    const uid = `gc-skew-${trackRenderer.constructor.gcSvgSequence}`;
    const ids = {
      gcGradient: `${uid}-gc`,
      skewPosGradient: `${uid}-pos`,
      skewNegGradient: `${uid}-neg`,
      aboveZero: `${uid}-above`,
      belowZero: `${uid}-below`,
    };

    const defs = trackRenderer.createGCSVGElement('defs');
    const addGradient = (id, color, y1, y2, opacity1, opacity2) => {
      const gradient = trackRenderer.createGCSVGElement('linearGradient', {
        id,
        gradientUnits: 'userSpaceOnUse',
        x1: 0,
        y1,
        x2: 0,
        y2,
      });
      gradient.appendChild(
        trackRenderer.createGCSVGElement('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': opacity1 })
      );
      gradient.appendChild(
        trackRenderer.createGCSVGElement('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': opacity2 })
      );
      defs.appendChild(gradient);
    };
    addGradient(ids.gcGradient, colors.content, geometry.gcTop, geometry.gcBottom, 0.8, 0.2);
    addGradient(ids.skewPosGradient, colors.skewPositive, geometry.skewTop, geometry.zeroY, 0.8, 0.15);
    addGradient(ids.skewNegGradient, colors.skewNegative, geometry.zeroY, geometry.skewBottom, 0.15, 0.8);

    // Split skew fills and strokes at the zero line, so every crossing is
    // coloured correctly without computing intersection points.
    const addClip = (id, y, height) => {
      const clip = trackRenderer.createGCSVGElement('clipPath', { id });
      clip.appendChild(trackRenderer.createGCSVGElement('rect', { x: 0, y, width: geometry.viewWidth, height }));
      defs.appendChild(clip);
    };
    addClip(ids.aboveZero, 0, geometry.zeroY);
    addClip(ids.belowZero, geometry.zeroY, geometry.viewHeight - geometry.zeroY);
    svg.appendChild(defs);

    trackRenderer.drawSVGGrid(svg, geometry);
    trackRenderer.drawSVGGCContent(svg, layout, ids, colors, lineWidth);
    trackRenderer.drawSVGGCSkew(svg, layout, ids, colors, lineWidth);
  }
  static drawSVGGrid(trackRenderer, svg, geometry) {
    const gridGroup = trackRenderer.createGCSVGElement('g', { class: 'grid-lines' });
    const { plotLeft, plotRight } = geometry;
    const horizontalLine = (y, style) =>
      gridGroup.appendChild(
        trackRenderer.createGCSVGElement('line', { x1: plotLeft, y1: y, x2: plotRight, y2: y, style })
      );

    // Quarter lines in each panel; the skew panel's middle one is the zero line.
    const gridStyle = 'stroke: var(--canvas-border, #ced4da); stroke-width: 0.5; stroke-dasharray: 2,2; opacity: 0.7;';
    [
      [geometry.gcTop, geometry.gcBottom],
      [geometry.skewTop, geometry.skewBottom],
    ].forEach(([top, bottom], panel) => {
      for (let i = 1; i <= 3; i++) {
        if (panel === 1 && i === 2) continue;
        horizontalLine(top + (i * (bottom - top)) / 4, gridStyle);
      }
    });

    // Divider between the GC% and skew panels
    horizontalLine(geometry.centerY, 'stroke: var(--canvas-border, #adb5bd); stroke-width: 1; opacity: 0.75;');

    // GC skew zero line
    horizontalLine(geometry.zeroY, 'stroke: var(--canvas-muted, #6c757d); stroke-width: 1; opacity: 0.8;');

    svg.appendChild(gridGroup);
  }
  static drawSVGGCContent(trackRenderer, svg, layout, ids, colors, lineWidth = 2) {
    const { geometry, gcSegments } = layout;
    const plotted = gcSegments.filter(points => points.length >= 2);
    if (plotted.length === 0) return;

    const toLine = points => points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ');
    const baseline = geometry.gcBottom;
    const areaData = plotted
      .map(
        points =>
          `M ${points[0][0]} ${baseline} ${toLine(points).replace(/^M/, 'L')} L ${points.at(-1)[0]} ${baseline} Z`
      )
      .join(' ');

    svg.appendChild(
      trackRenderer.createGCSVGElement('path', { d: areaData, fill: `url(#${ids.gcGradient})`, stroke: 'none' })
    );
    svg.appendChild(
      trackRenderer.createGCSVGElement('path', {
        d: plotted.map(toLine).join(' '),
        fill: 'none',
        stroke: colors.content,
        'stroke-width': lineWidth,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'vector-effect': 'non-scaling-stroke',
      })
    );
  }
  static drawSVGGCSkew(trackRenderer, svg, layout, ids, colors, lineWidth = 2) {
    const { geometry, skewSegments } = layout;
    const plotted = skewSegments.filter(points => points.length >= 2);
    if (plotted.length === 0) return;

    const toLine = points => points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ');
    const zeroY = geometry.zeroY;
    const areaData = plotted
      .map(points => `M ${points[0][0]} ${zeroY} ${toLine(points).replace(/^M/, 'L')} L ${points.at(-1)[0]} ${zeroY} Z`)
      .join(' ');
    const lineData = plotted.map(toLine).join(' ');

    // One area and one line, each drawn twice: clipped above zero in the
    // positive colour and below zero in the negative colour.
    [
      [ids.aboveZero, ids.skewPosGradient, colors.skewPositive],
      [ids.belowZero, ids.skewNegGradient, colors.skewNegative],
    ].forEach(([clipId, gradientId, color]) => {
      const group = trackRenderer.createGCSVGElement('g', { 'clip-path': `url(#${clipId})` });
      group.appendChild(
        trackRenderer.createGCSVGElement('path', { d: areaData, fill: `url(#${gradientId})`, stroke: 'none' })
      );
      group.appendChild(
        trackRenderer.createGCSVGElement('path', {
          d: lineData,
          fill: 'none',
          stroke: color,
          'stroke-width': lineWidth,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          'vector-effect': 'non-scaling-stroke',
        })
      );
      svg.appendChild(group);
    });
  }

  /**
   * Label each panel with the scale it was drawn at; both panels auto-scale per
   * view. The labels are HTML laid over the plot, not SVG text: the plot SVG is
   * stretched with preserveAspectRatio="none", which would stretch text with it
   * whenever its drawn size and its on-screen size disagree. Positions mirror
   * computeGCSkewLayout() (2px padding, panels split at 50%, zero line at 75%).
   */
  static createGCAxisLabels(data) {
    const layer = document.createElement('div');
    layer.className = 'gc-axis-labels';
    layer.style.cssText = 'position: absolute; inset: 0; pointer-events: none; z-index: 1;';

    const maxSkew = data.skewMax.toFixed(data.skewMax >= 0.1 ? 2 : 3);
    const label = (text, position, source, values) => {
      const element = document.createElement('span');
      element.textContent = text;
      if (source) window.i18nManager?.bindMessage(element, source, values);
      element.style.cssText =
        'position: absolute; left: 6px; font-family: Inter, sans-serif; font-size: 10px; line-height: 1;' +
        ' color: #495057; font-variant-numeric: tabular-nums; white-space: nowrap;' +
        ' text-shadow: 0 0 2px #f8f9fa, 0 0 2px #f8f9fa, 0 0 3px #f8f9fa;' +
        position;
      layer.appendChild(element);
    };

    label(`GC ${data.gcMax.toFixed(1)}%`, 'top: 3px;');
    label(`${data.gcMin.toFixed(1)}%`, 'bottom: calc(50% + 3px);');
    label(`Skew +${maxSkew}`, 'top: calc(50% + 3px);', 'Skew +{{value}}', { value: maxSkew });
    label('0', 'top: 75%; transform: translateY(-50%);');
    label(`−${maxSkew}`, 'bottom: 3px;');

    return layer;
  }
  static addSVGGCTooltip(trackRenderer, container, svg, data, viewStart, windowSize) {
    const tooltip = document.createElement('div');
    tooltip.className = 'gc-tooltip track-data-tooltip';
    container.appendChild(tooltip);

    svg.addEventListener('mousemove', e => {
      const rect = svg.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;

      // Find closest data point
      const sequencePos = x * (data.domainLength || data.sequenceLength);
      let closestIndex = 0;
      let minDistance = Math.abs(data.positions[0] - sequencePos);

      for (let i = 1; i < data.positions.length; i++) {
        const distance = Math.abs(data.positions[i] - sequencePos);
        if (distance < minDistance) {
          minDistance = distance;
          closestIndex = i;
        }
      }

      if (closestIndex < data.detailedData.length) {
        const detail = data.detailedData[closestIndex];
        const sequenceLength = trackRenderer.getSequenceLength();
        const normalizePosition = position =>
          trackRenderer.isCircularModeEnabled() && sequenceLength > 0
            ? trackRenderer.normalizeCircularPosition(position, sequenceLength)
            : position;
        const absolutePos = normalizePosition(viewStart + detail.position) + 1;
        const windowStart = normalizePosition(viewStart + detail.windowStart) + 1;
        const windowEnd = normalizePosition(viewStart + detail.windowEnd - 1) + 1;

        tooltip.innerHTML = `
                    <div class="track-data-tooltip__title"><span data-i18n-copy>Position:</span> ${Math.round(absolutePos).toLocaleString()}</div>
                    <div><span class="track-data-tooltip__label" data-i18n-copy>GC Content:</span> ${detail.gcPercent.toFixed(2)}%</div>
                    <div><span class="track-data-tooltip__label" data-i18n-copy>GC Skew:</span> ${detail.gcSkew.toFixed(4)}</div>
                    <div><span class="track-data-tooltip__label" data-i18n-copy>AT Skew:</span> ${detail.atSkew.toFixed(4)}</div>
                    <div class="track-data-tooltip__meta">
                        <span data-i18n-copy>Window:</span> ${windowStart.toLocaleString()}-${windowEnd.toLocaleString()}<br>
                        G:${detail.gCount} C:${detail.cCount} A:${detail.aCount} T:${detail.tCount}
                    </div>
                `;
        window.i18nManager?.updateDOM(tooltip);

        tooltip.style.display = 'block';

        // Position tooltip near cursor but keep it within container bounds
        const containerRect = container.getBoundingClientRect();
        const tooltipX = Math.min(e.clientX - containerRect.left + 10, containerRect.width - 220);
        const tooltipY = Math.max(e.clientY - containerRect.top - 60, 10);

        tooltip.style.left = `${tooltipX}px`;
        tooltip.style.top = `${tooltipY}px`;
      }
    });

    svg.addEventListener('mouseleave', () => {
      tooltip.style.display = 'none';
    });
  }
  static createGCLegend(settings = {}) {
    const contentColor = settings.contentColor || '#3b82f6';
    const skewPositiveColor = settings.skewPositiveColor || '#10b981';
    const skewNegativeColor = settings.skewNegativeColor || '#ef4444';
    const legend = document.createElement('div');
    legend.className = 'gc-legend';
    legend.style.cssText = `
            position: absolute;
            top: 5px;
            right: 5px;
            background: rgba(255, 255, 255, 0.95);
            border: 1px solid #dee2e6;
            border-radius: 4px;
            padding: 6px 8px;
            font-size: 10px;
            line-height: 1.2;
            color: #495057;
            pointer-events: none;
            box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
        `;

    // Swatches use the same (user-configurable) colours the plot is drawn in.
    const addRow = (label, swatchBackground, marginBottom) => {
      const row = document.createElement('div');
      row.style.cssText = `display: flex; align-items: center; margin-bottom: ${marginBottom};`;
      const swatch = document.createElement('div');
      swatch.style.cssText = 'width: 12px; height: 3px; margin-right: 4px; border-radius: 1px;';
      swatch.style.background = swatchBackground;
      const text = document.createElement('span');
      text.textContent = label;
      window.i18nManager?.bindMessage(text, label);
      row.append(swatch, text);
      legend.appendChild(row);
    };
    addRow('GC Content', contentColor, '2px');
    addRow('GC Skew (+ / −)', `linear-gradient(to right, ${skewPositiveColor} 50%, ${skewNegativeColor} 50%)`, '0');

    return legend;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = GCTrackRenderer;
} else {
  window.GCTrackRenderer = GCTrackRenderer;
}

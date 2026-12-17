class PrimerTrackRenderer {
  /**
   * Create a dedicated primer visualization track.
   * Primer annotations are stored with normal annotations but rendered separately
   * so they do not crowd the primary Genes & Features track.
   */
  static createPrimerTrack(trackRenderer, primerStyle, chromosome) {
    const { track, trackContent } = trackRenderer.createTrackBase('primers', chromosome);
    const viewport = trackRenderer.getCurrentViewport();
    const settings = trackRenderer.getTrackSettings('primers');

    // Detailed (secondary) ruler is now a standalone bar — see createCoordinateRulerBar.

    const visiblePrimers = trackRenderer.getVisiblePrimerBindings(chromosome, viewport, settings);

    if (visiblePrimers.length === 0) {
      const noPrimersMsg = trackRenderer.createNoDataMessage('No primers in this region', 'no-primers-message');
      trackContent.appendChild(noPrimersMsg);
      trackRenderer.setPrimerTrackHeight(trackContent, primerStyle.emptyTrackHeight);
      return track;
    }

    trackRenderer.renderPrimerElements(trackContent, visiblePrimers, viewport, settings);
    trackRenderer.restoreHeaderState(track, 'primers');

    return track;
  }
  static getVisiblePrimerBindings(trackRenderer, chromosome, viewport, settings = {}) {
    const sites = trackRenderer.genomeBrowser.primerManager
      ? trackRenderer.genomeBrowser.primerManager.getRenderableBindingSites(chromosome, viewport)
      : trackRenderer.filterPrimerAnnotations(
          trackRenderer.genomeBrowser.currentAnnotations?.[chromosome] || [],
          viewport,
          settings
        );

    // Real-time off-target predictions can outnumber the pinned sites by a lot,
    // so they can be turned off from the track settings.
    if (settings.showPredicted === false) {
      return sites.filter(site => site.origin !== 'predicted');
    }
    return sites;
  }

  /**
   * Render primers as oriented half-arrows sitting on a genome baseline.
   *
   * A primer is a ~20 bp oligo, so at anything but base-level zoom its true
   * footprint is a fraction of a pixel. The glyph therefore has a floor size in
   * screen space and grows with the viewport only once the real footprint gets
   * bigger. Rows are packed by rendered pixel extent (arrow plus its label)
   * rather than by genomic overlap, which is what keeps labels from colliding
   * when several sites sit within a few hundred bases of each other.
   */
  static renderPrimerElements(trackRenderer, trackContent, visiblePrimers, viewport, settings = {}) {
    const containerWidth = trackRenderer.getPrimerTrackRenderableWidth(trackContent);
    const placements = visiblePrimers
      .map(primer => trackRenderer.computePrimerPlacement(primer, viewport, containerWidth, settings))
      .filter(Boolean);

    const packing = trackRenderer.arrangePrimersInRows(placements, settings);
    const amplicons = trackRenderer.collectPrimerAmplicons(placements, settings);
    const layout = trackRenderer.calculatePrimerTrackLayout(packing.rows, settings, {
      ampliconCount: amplicons.length,
    });

    trackRenderer.setPrimerTrackHeight(trackContent, layout.totalHeight);

    const svg = trackRenderer.createPrimerSVGNode('svg', {
      class: 'primer-binding-svg',
      width: '100%',
      height: layout.totalHeight,
      viewBox: `0 0 ${containerWidth} ${layout.totalHeight}`,
      preserveAspectRatio: 'none',
    });

    const defs = trackRenderer.createPrimerSVGNode('defs');
    svg.appendChild(defs);

    // Baselines first: a sub-pixel primer reads as a position on the genome
    // instead of a mark floating in an empty box.
    packing.rows.forEach((_, rowIndex) => {
      const centerY = trackRenderer.getPrimerRowCenterY(rowIndex, layout);
      svg.appendChild(
        trackRenderer.createPrimerSVGNode('line', {
          class: 'primer-row-baseline',
          x1: 0,
          x2: containerWidth,
          y1: centerY,
          y2: centerY,
        })
      );
    });

    amplicons.forEach(amplicon => {
      const element = trackRenderer.createPrimerAmpliconElement(amplicon, layout, settings);
      if (element) svg.appendChild(element);
    });

    packing.rows.forEach((row, rowIndex) => {
      row.forEach(placement => {
        const element = trackRenderer.createSVGPrimerElement(placement, rowIndex, layout, settings, defs);
        if (element) svg.appendChild(element);
      });
    });

    const selected = svg.querySelector('.primer-binding-element.selected');
    if (selected) svg.appendChild(selected);
    trackContent.appendChild(svg);
    trackRenderer.addPrimerTrackLegend(trackContent, placements, layout, { amplicons, packing });
  }

  /**
   * The primer track sizes itself to the rows it just packed, which changes as
   * you pan. Mark the height as derived so the full redraw does not carry the
   * previous view's height over (see displayGenomeView) — a manual drag on the
   * resize handle clears the flag and takes over.
   */
  static setPrimerTrackHeight(trackContent, height) {
    trackContent.style.height = `${height}px`;
    trackContent.dataset.autoHeight = 'true';
  }

  /**
   * Swap freshly rendered primer content into the mounted track. The derived
   * height travels with the content — it is recomputed for every view, so the
   * mounted track would otherwise keep the previous one.
   */
  static adoptPrimerTrackContent(mountedContent, freshContent) {
    mountedContent.innerHTML = '';
    mountedContent.style.height = freshContent.style.height;
    if (freshContent.dataset.autoHeight) {
      mountedContent.dataset.autoHeight = freshContent.dataset.autoHeight;
    } else {
      delete mountedContent.dataset.autoHeight;
    }
    while (freshContent.firstChild) {
      mountedContent.appendChild(freshContent.firstChild);
    }
  }

  /** Create an SVG node and set its attributes in one call. */
  static createPrimerSVGNode(tag, attributes = {}) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attributes).forEach(([name, value]) => {
      if (value !== undefined && value !== null && value !== '') node.setAttribute(name, String(value));
    });
    return node;
  }
  static getPrimerTrackRenderableWidth(trackContent) {
    // A freshly built track is not in the document yet, so it measures 0. The
    // mounted track it is about to replace carries the width it will inherit.
    const mounted = typeof document !== 'undefined' ? document.querySelector?.('.primer-track .track-content') : null;
    const widthCandidates = [
      trackContent?.getBoundingClientRect?.().width,
      trackContent?.offsetWidth,
      trackContent?.parentElement?.getBoundingClientRect?.().width,
      mounted?.getBoundingClientRect?.().width,
      typeof window !== 'undefined' ? window.innerWidth - 300 : 0,
    ];
    return widthCandidates.find(width => Number.isFinite(width) && width > 100) || 800;
  }

  /**
   * Resolve everything about a binding site that does not depend on which row it
   * lands on: pixel geometry, label text and side, color and mismatches. Row
   * packing and glyph drawing both read this, so they cannot disagree about how
   * much space a site occupies.
   */
  static computePrimerPlacement(trackRenderer, primerStyle, primer, viewport, containerWidth, settings = {}) {
    const style = primerStyle;
    const range = viewport?.end - viewport?.start;
    if (!primer || !Number.isFinite(range) || range <= 0) return null;

    const siteStart = Math.min(primer.start, primer.end);
    const siteEnd = Math.max(primer.start, primer.end);
    if (!Number.isFinite(siteStart) || !Number.isFinite(siteEnd)) return null;

    // Binding sites are 1-based inclusive while the viewport indexes bases from
    // zero like the sequence track, so the left edge is start-1. This is the
    // same convention the gene track uses, which keeps a primer aligned with the
    // feature it was designed against.
    const visibleStart = Math.max(siteStart - 1, viewport.start);
    const visibleEnd = Math.min(siteEnd, viewport.end);
    if (visibleEnd <= visibleStart) return null;

    const scale = containerWidth / range;
    const footprintX = (visibleStart - viewport.start) * scale;
    const footprintWidth = (visibleEnd - visibleStart) * scale;
    // Below this width the glyph stops being to scale. Lower it to keep more
    // zoom levels proportional, raise it to keep tiny sites easier to hit.
    const minGlyphWidth = Math.max(2, Math.min(40, Number(settings.minGlyphWidth) || style.minGlyphWidth));
    const glyphWidth = Math.max(footprintWidth, minGlyphWidth);
    // When the footprint is inflated to the legible minimum, keep the glyph
    // centred on the site so it still points at the right base.
    const centered = footprintX + footprintWidth / 2 - glyphWidth / 2;
    const glyphLeft = Math.max(
      0,
      Math.min(footprintWidth >= minGlyphWidth ? footprintX : centered, Math.max(0, containerWidth - glyphWidth))
    );
    const glyphRight = glyphLeft + glyphWidth;

    const isReverse = primer.strand === -1 || primer.strand === '-';
    const oligoSequence = trackRenderer.getPrimerOligoSequence(primer);
    // Qualifier values are not always strings (GenBank parsing can yield arrays).
    const name = String(
      primer.name ||
        trackRenderer.getPrimerQualifier(primer, 'label') ||
        trackRenderer.getPrimerQualifier(primer, 'gene') ||
        'Primer'
    );

    const fontSize = Math.max(9, Math.min(14, Number(settings.fontSize) || style.fontSize));
    const labelText = name.length > style.maxLabelChars ? `${name.substring(0, style.maxLabelChars - 1)}…` : name;
    // Cheap advance-width estimate; SVG text cannot be measured before layout.
    const labelWidth = labelText.length * fontSize * 0.56;
    const headLength = Math.max(style.minHeadLength, Math.min(style.maxHeadLength, glyphWidth * style.headFraction));

    // The 5'-phosphate bead hangs off the oligo's tail, so it is only drawn when
    // that terminus is actually in view; its room is reserved so the label and
    // the neighbouring site do not run into it.
    const clippedLeft = siteStart - 1 < viewport.start;
    const clippedRight = siteEnd > viewport.end;
    const showPhosphate = primer.fivePrimePhosphate === true && !(isReverse ? clippedRight : clippedLeft);
    const phosphateExtent = style.phosphateRadius + 1;
    const phosphateX = showPhosphate
      ? Math.max(
          phosphateExtent,
          Math.min(
            isReverse ? glyphRight + style.phosphateOffset : glyphLeft - style.phosphateOffset,
            containerWidth - phosphateExtent
          )
        )
      : null;
    const tailLeft = phosphateX === null ? glyphLeft : Math.min(glyphLeft, phosphateX - phosphateExtent);
    const tailRight = phosphateX === null ? glyphRight : Math.max(glyphRight, phosphateX + phosphateExtent);

    let labelSide = glyphWidth - headLength - style.labelInsetPadding * 2 >= labelWidth ? 'inside' : null;
    if (!labelSide) {
      const roomRight = tailRight + style.labelGap + labelWidth <= containerWidth;
      const roomLeft = tailLeft - style.labelGap - labelWidth >= 0;
      const preferred = isReverse ? 'left' : 'right';
      const fallback = isReverse ? 'right' : 'left';
      const preferredFits = preferred === 'right' ? roomRight : roomLeft;
      const fallbackFits = fallback === 'right' ? roomRight : roomLeft;
      labelSide = preferredFits || !fallbackFits ? preferred : fallback;
    }

    const labelX =
      labelSide === 'right'
        ? tailRight + style.labelGap
        : labelSide === 'left'
          ? tailLeft - style.labelGap
          : glyphLeft + (isReverse ? headLength : 0) + (glyphWidth - headLength) / 2;
    const labelLeft = labelSide === 'left' ? Math.max(0, labelX - labelWidth) : tailLeft;
    const labelRight = labelSide === 'right' ? Math.min(containerWidth, labelX + labelWidth) : tailRight;

    return {
      primer,
      name,
      labelText,
      labelSide,
      labelWidth,
      labelX,
      fontSize,
      showLabel: true,
      isReverse,
      isPredicted: primer.origin === 'predicted',
      isPhosphorylated: primer.fivePrimePhosphate === true,
      phosphateX,
      oligoSequence,
      mismatches: trackRenderer.getPrimerSiteMismatches(primer, oligoSequence),
      color: trackRenderer.resolvePrimerColor(primer),
      start: siteStart,
      end: siteEnd,
      lengthBp: siteEnd - siteStart + 1,
      clippedLeft,
      clippedRight,
      glyphLeft,
      glyphRight,
      glyphWidth,
      headLength,
      leftPx: Math.min(glyphLeft, labelLeft),
      rightPx: Math.max(glyphRight, labelRight),
    };
  }

  /** A primer's own color when the library defines one, else the track accent. */
  static resolvePrimerColor(trackRenderer, primerStyle, primer) {
    const raw = String(primer?.color || trackRenderer.getPrimerQualifier(primer, 'color') || '').trim();
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(raw);
    if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
    return /^#[0-9a-f]{6}$/i.test(raw) ? raw : primerStyle.defaultColor;
  }

  /**
   * Mismatch positions for a binding site, indexed in the primer's own 5'->3'
   * frame. Predicted sites arrive with the comparison already done by the
   * binding service; pinned sites fall back to comparing oligo against genome.
   */
  static getPrimerSiteMismatches(trackRenderer, primer, oligoSequence) {
    if (!Array.isArray(primer?.mismatches)) {
      return trackRenderer.getPrimerMismatchSummary(
        oligoSequence,
        trackRenderer.getPrimerGenomeBindingSequence(primer)
      );
    }

    const mismatchPositions = primer.mismatches
      .map(mismatch => (Number.isFinite(mismatch?.primerIndex) ? mismatch.primerIndex : mismatch?.index))
      .filter(index => Number.isFinite(index));
    const indels = Array.isArray(primer?.indels) ? primer.indels : [];
    const indelPositions = indels
      .map(ind => (Number.isFinite(ind?.primerIndex) ? ind.primerIndex : null))
      .filter(index => Number.isFinite(index));
    const indelCount = Number.isFinite(primer?.indelCount)
      ? primer.indelCount
      : indels.reduce((sum, ind) => sum + (ind.length || 0), 0);
    const positions = Array.from(new Set([...mismatchPositions, ...indelPositions])).sort((a, b) => a - b);
    return {
      count: primer.mismatches.length + indelCount,
      mismatchCount: primer.mismatches.length,
      indelCount,
      indels,
      positions,
      comparable: true,
    };
  }

  /**
   * Pack sites into rows by their rendered pixel extent. Labels are the first
   * thing sacrificed when the view gets crowded, and rows past the limit are
   * folded back onto the last row rather than dropped — a hidden binding site
   * is worse than a busy one.
   */
  static arrangePrimersInRows(trackRenderer, primerStyle, placements, settings = {}) {
    const style = primerStyle;
    const maxRows =
      trackRenderer.normalizeLayoutMode(settings.layoutMode) === 'singleRow'
        ? 1
        : Math.max(1, Number(settings.maxRows) || style.maxRows);
    const ordered = [...placements].sort((a, b) => a.leftPx - b.leftPx || a.rightPx - b.rightPx);

    const pack = withLabels => {
      const rows = [];
      const rowEnds = [];
      ordered.forEach(placement => {
        const left = withLabels ? placement.leftPx : placement.glyphLeft;
        const right = withLabels ? placement.rightPx : placement.glyphRight;
        const rowIndex = rowEnds.findIndex(end => end + style.rowGutter <= left);
        if (rowIndex === -1) {
          rows.push([placement]);
          rowEnds.push(right);
        } else {
          rows[rowIndex].push(placement);
          rowEnds[rowIndex] = Math.max(rowEnds[rowIndex], right);
        }
      });
      return rows;
    };

    let labelsVisible = settings.showLabels !== false;
    let labelsAutoHidden = false;
    let rows = pack(labelsVisible);
    if (labelsVisible && rows.length > maxRows) {
      labelsVisible = false;
      labelsAutoHidden = true;
      rows = pack(false);
    }

    let overlapping = 0;
    if (rows.length > maxRows) {
      const overflow = rows.slice(maxRows).flat();
      overlapping = overflow.length;
      rows = rows.slice(0, maxRows);
      rows[maxRows - 1] = rows[maxRows - 1].concat(overflow).sort((a, b) => a.glyphLeft - b.glyphLeft);
    }

    ordered.forEach(placement => {
      placement.showLabel = labelsVisible;
    });

    return { rows, labelsVisible, labelsAutoHidden, overlapping };
  }

  /**
   * Join the forward and reverse sites of a primer pair into the product they
   * would amplify, so the track shows the amplicon rather than two unrelated
   * arrows. Only pairs whose sites are both in view and point at each other
   * produce one.
   */
  static collectPrimerAmplicons(trackRenderer, primerStyle, placements, settings = {}) {
    const style = primerStyle;
    if (settings.showAmplicons === false) return [];

    const byPair = new Map();
    placements.forEach(placement => {
      const pairId = placement.primer?.pairId;
      if (!pairId) return;
      if (!byPair.has(pairId)) byPair.set(pairId, []);
      byPair.get(pairId).push(placement);
    });

    const amplicons = [];
    byPair.forEach((sites, pairId) => {
      const forwards = sites.filter(site => !site.isReverse).sort((a, b) => a.start - b.start);
      const reverses = sites.filter(site => site.isReverse).sort((a, b) => a.start - b.start);
      const paired = new Set();

      forwards.forEach(forward => {
        const reverse = reverses.find(
          candidate =>
            !paired.has(candidate) &&
            candidate.end > forward.start &&
            candidate.end - forward.start + 1 <= style.ampliconMaxBp
        );
        if (!reverse) return;
        paired.add(reverse);
        amplicons.push({
          pairId,
          name: trackRenderer.getPrimerPairName(pairId),
          productBp: reverse.end - forward.start + 1,
          left: Math.min(forward.glyphLeft, reverse.glyphLeft),
          right: Math.max(forward.glyphRight, reverse.glyphRight),
        });
      });
    });

    return amplicons;
  }
  static getPrimerPairName(trackRenderer, pairId) {
    const pair = trackRenderer.genomeBrowser?.primerManager?.getPair?.(pairId);
    return pair?.name || '';
  }
  static calculatePrimerTrackLayout(trackRenderer, primerStyle, primerRows, settings = {}, options = {}) {
    const style = primerStyle;
    const requestedHeight = Number(settings.primerHeight) || Number(settings.geneHeight) || style.glyphHeight;
    const primerHeight = Math.max(6, Math.min(28, requestedHeight));
    const rowSpacing = style.rowSpacing;
    const topPadding = style.topPadding;
    const bottomPadding = style.bottomPadding;
    const maxRows =
      trackRenderer.normalizeLayoutMode(settings.layoutMode) === 'singleRow'
        ? 1
        : Math.max(1, Number(settings.maxRows) || style.maxRows);
    const effectiveRows = Math.max(1, Math.min(primerRows.length, maxRows));
    const rowsHeight = effectiveRows * primerHeight + (effectiveRows - 1) * rowSpacing;
    const ampliconLane = options.ampliconCount > 0 ? style.ampliconLaneHeight : 0;
    // A reverse barb overhangs the last row downward; keep it off the legend.
    const legendY = topPadding + rowsHeight + ampliconLane + Math.max(4, style.barbFlare + 2);

    return {
      primerHeight,
      rowSpacing,
      topPadding,
      bottomPadding,
      maxRows,
      effectiveRows,
      rowsHeight,
      ampliconLane,
      ampliconY: topPadding + rowsHeight + ampliconLane / 2 + Math.max(4, style.barbFlare + 2),
      legendY,
      totalHeight: Math.max(style.minTrackHeight, legendY + style.legendLaneHeight + bottomPadding),
    };
  }
  static getPrimerRowCenterY(rowIndex, layout) {
    return layout.topPadding + rowIndex * (layout.primerHeight + layout.rowSpacing) + layout.primerHeight / 2;
  }
  static getPrimerShaftHeight(trackRenderer, primerStyle, width, height) {
    const style = primerStyle;
    const narrowWidth = Math.max(style.minGlyphWidth, height);
    const thinning = Math.max(0, Math.min(1, width / narrowWidth - 1));
    return height * (1 - thinning * style.shaftHeightReduction);
  }

  /**
   * Outline of one binding site, drawn as a half-arrow (the SnapGene / Benchling
   * primer convention). The edge facing the template strand stays flat all the
   * way to the 3' tip, which is the annealed face that polymerase extends from.
   * A single barb points away from the DNA: upward for a forward primer (which
   * anneals to the bottom strand) and downward for a reverse primer (which
   * anneals to the top strand). The barb doubles as the strand cue, so a
   * forward and a reverse site stay distinguishable even when the glyph is
   * inflated to its minimum width.
   *
   * The head length is capped in pixels so a sub-pixel primer cannot degenerate
   * into a giant triangle.
   */
  static buildPrimerArrowPath(
    trackRenderer,
    primerStyle,
    x,
    y,
    width,
    height,
    headLength,
    isReverse,
    shaftHeight = trackRenderer.getPrimerShaftHeight(width, height)
  ) {
    const round = value => Math.round(value * 100) / 100;
    const head = Math.min(headLength, width);
    // Tie the barb's overhang to the width as well as the height, so a glyph at
    // the minimum width does not end up taller than it is wide. The row spacing
    // and the gap above the legend are sized from barbFlare, so a reverse barb
    // on one row and a forward barb on the row below it never touch.
    const flare = Math.min(primerStyle.barbFlare, height * 0.5, width * 0.3);
    const top = round(y);
    const bottom = round(y + height);
    const left = round(x);
    const right = round(x + width);

    if (isReverse) {
      // Points left; flat top edge runs into the tip, barb hangs below.
      const neck = round(x + head);
      const shaftBottom = round(y + shaftHeight);
      return [
        `M ${left} ${top}`,
        `L ${right} ${top}`,
        `L ${right} ${shaftBottom}`,
        `L ${neck} ${shaftBottom}`,
        `L ${neck} ${round(y + height + flare)}`,
        'Z',
      ].join(' ');
    }

    // Points right; flat bottom edge runs into the tip, barb rises above.
    const neck = round(x + width - head);
    const shaftTop = round(y + height - shaftHeight);
    return [
      `M ${left} ${shaftTop}`,
      `L ${neck} ${shaftTop}`,
      `L ${neck} ${round(y - flare)}`,
      `L ${right} ${bottom}`,
      `L ${left} ${bottom}`,
      'Z',
    ].join(' ');
  }

  /**
   * One gradient per color/origin combination, shared by every site using it.
   * Pinned sites are solid; predicted ones are washed out to near-hollow, so an
   * asserted placement and a real-time guess never look alike.
   */
  static ensurePrimerGradient(trackRenderer, defs, color, isPredicted) {
    const id = `primerFill-${color.replace('#', '')}-${isPredicted ? 'predicted' : 'pinned'}`;
    if (defs.querySelector(`#${id}`)) return id;

    const gradient = trackRenderer.createPrimerSVGNode('linearGradient', { id, x1: '0', y1: '0', x2: '0', y2: '1' });
    gradient.appendChild(
      trackRenderer.createPrimerSVGNode('stop', {
        offset: '0%',
        'stop-color': trackRenderer.lightenColor(color, isPredicted ? 48 : 14),
      })
    );
    gradient.appendChild(
      trackRenderer.createPrimerSVGNode('stop', {
        offset: '100%',
        'stop-color': isPredicted ? trackRenderer.lightenColor(color, 32) : trackRenderer.darkenColor(color, 8),
      })
    );
    defs.appendChild(gradient);
    return id;
  }
  static createSVGPrimerElement(trackRenderer, primerStyle, placement, rowIndex, layout, settings = {}, defs = null) {
    if (!placement) return null;

    const style = primerStyle;
    const { primer, glyphLeft, glyphRight, glyphWidth, headLength, isReverse, isPredicted } = placement;
    const height = layout.primerHeight;
    const y = layout.topPadding + rowIndex * (height + layout.rowSpacing);
    const centerY = y + height / 2;
    const shaftHeight = trackRenderer.getPrimerShaftHeight(glyphWidth, height);
    const shaftY = isReverse ? y : y + height - shaftHeight;
    const shaftCenterY = shaftY + shaftHeight / 2;
    const hasMismatch = placement.mismatches.count > 0;
    const strokeWidth = hasMismatch ? 1.1 : 1;

    const group = trackRenderer.createPrimerSVGNode('g', {
      class: [
        'primer-binding-element',
        isReverse ? 'reverse' : 'forward',
        isPredicted ? 'predicted' : 'pinned',
        hasMismatch ? 'mismatched' : '',
        placement.isPhosphorylated ? 'phosphorylated' : '',
        // Selection survives the re-render that navigation triggers.
        trackRenderer.isSelectedPrimerSite(placement) ? 'selected' : '',
      ]
        .filter(Boolean)
        .join(' '),
      'data-primer-id': primer.primerId || primer.id || '',
      'data-primer-site-key': trackRenderer.getPrimerSiteSelectionKey(primer),
      'data-site-start': placement.start,
      'data-site-end': placement.end,
    });

    if (shaftHeight < height) {
      group.appendChild(
        trackRenderer.createPrimerSVGNode('path', {
          class: 'primer-arrow-hit-area',
          d: trackRenderer.buildPrimerArrowPath(glyphLeft, y, glyphWidth, height, headLength, isReverse, height),
          fill: 'transparent',
          stroke: 'transparent',
          'stroke-width': strokeWidth,
          'stroke-linejoin': 'round',
        })
      );
    }

    const arrow = trackRenderer.createPrimerSVGNode('path', {
      class: 'primer-arrow',
      d: trackRenderer.buildPrimerArrowPath(glyphLeft, y, glyphWidth, height, headLength, isReverse, shaftHeight),
      fill: defs ? `url(#${trackRenderer.ensurePrimerGradient(defs, placement.color, isPredicted)})` : placement.color,
      stroke: hasMismatch
        ? style.mismatchColor
        : isPredicted
          ? placement.color
          : trackRenderer.darkenColor(placement.color, 18),
      'stroke-width': strokeWidth,
      'stroke-linejoin': 'round',
    });
    group.appendChild(arrow);

    // Mismatched bases, marked in place along the oligo when there is room for
    // them; below that width the red outline is the whole signal.
    if (hasMismatch && glyphWidth >= style.mismatchTickMinWidth && placement.oligoSequence.length > 1) {
      const bodyLeft = isReverse ? glyphLeft + headLength : glyphLeft;
      const bodyRight = isReverse ? glyphRight : glyphRight - headLength;
      placement.mismatches.positions.slice(0, 40).forEach(position => {
        const fraction = (position + 0.5) / placement.oligoSequence.length;
        // Index 0 is the 5' end, which is the tail of the arrow.
        const tickX = isReverse ? glyphRight - fraction * glyphWidth : glyphLeft + fraction * glyphWidth;
        group.appendChild(
          trackRenderer.createPrimerSVGNode('rect', {
            class: 'primer-mismatch-tick',
            x: Math.max(bodyLeft, Math.min(tickX, bodyRight - 1.6)),
            y: shaftY + 1,
            width: 1.6,
            height: Math.max(2, shaftHeight - 2),
          })
        );
      });
    }

    // A 5'-phosphate is a property of the oligo's tail, so it hangs off the tail
    // of the arrow rather than sitting on top of the body.
    if (placement.phosphateX != null) {
      group.appendChild(
        trackRenderer.createPrimerSVGNode('circle', {
          class: 'primer-phosphate-dot',
          cx: placement.phosphateX,
          cy: shaftCenterY,
          r: style.phosphateRadius,
        })
      );
      const letter = trackRenderer.createPrimerSVGNode('text', {
        class: 'primer-phosphate-letter',
        x: placement.phosphateX,
        y: shaftCenterY,
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
        'aria-hidden': 'true',
      });
      letter.textContent = 'P';
      group.appendChild(letter);
    }

    if (placement.showLabel) {
      const inside = placement.labelSide === 'inside';
      const fontSize = inside ? Math.min(placement.fontSize, Math.max(9, shaftHeight + 1)) : placement.fontSize;
      const label = trackRenderer.createPrimerSVGNode('text', {
        class: `primer-label${inside ? ' inside' : ''}`,
        x: placement.labelX,
        y: (inside ? shaftCenterY : centerY) + fontSize * 0.34,
        'text-anchor': inside ? 'middle' : placement.labelSide === 'right' ? 'start' : 'end',
        'font-size': fontSize,
        'font-family': settings.fontFamily || 'Arial, sans-serif',
        fill: inside ? '#ffffff' : settings.geneNameColor || style.labelColor,
      });
      label.textContent = placement.labelText;
      group.appendChild(label);
    }

    group.appendChild(trackRenderer.createPrimerTooltip(placement));
    group.addEventListener('click', () => {
      trackRenderer.genomeBrowser.selectPrimer(primer);
      trackRenderer.scrollBottomSequenceForSelection(primer);
    });

    return group;
  }
  static getPrimerSiteSelectionKey(primer) {
    const { chromosome, id, start, end, strand, name } = primer;
    if (id != null && id !== '') return JSON.stringify([chromosome || '', String(id)]);
    const reverse = strand === '-' || strand === -1;
    return JSON.stringify([chromosome || '', Math.min(start, end), Math.max(start, end), reverse, name || '']);
  }
  static isSelectedPrimerSite(trackRenderer, placement) {
    const selected = trackRenderer.genomeBrowser?.selectedPrimer;
    return Boolean(
      selected &&
      placement &&
      trackRenderer.getPrimerSiteSelectionKey(selected) === trackRenderer.getPrimerSiteSelectionKey(placement.primer)
    );
  }
  static highlightSelectedPrimerElement(trackRenderer, primer) {
    if (typeof document === 'undefined') return;
    const key = primer ? trackRenderer.getPrimerSiteSelectionKey(primer) : null;
    document.querySelectorAll('.primer-binding-element').forEach(element => {
      const matches = element.dataset.primerSiteKey === key;
      element.classList.toggle('selected', matches);
      if (matches) element.parentNode.appendChild(element);
    });
  }
  static createPrimerTooltip(trackRenderer, placement) {
    const { primer } = placement;
    const genomeSequence = trackRenderer.getPrimerGenomeBindingSequence(primer);
    const mmCount = Number.isFinite(placement.mismatches.mismatchCount)
      ? placement.mismatches.mismatchCount
      : placement.mismatches.count;
    const indelCount = placement.mismatches.indelCount || 0;
    const mismatchPositions = placement.mismatches.positions.map(position => position + 1).join(', ');
    const indelSummary =
      indelCount > 0 && Array.isArray(placement.mismatches.indels)
        ? placement.mismatches.indels
            .map(ind => `${ind.type === 'insertion' ? '+' : '-'}${ind.bases || ind.length}`)
            .join(', ')
        : '';

    const title = trackRenderer.createPrimerSVGNode('title');
    title.textContent = [
      placement.name,
      `${placement.start.toLocaleString()}–${placement.end.toLocaleString()} (${placement.isReverse ? '−' : '+'}) · ${placement.lengthBp} nt`,
      placement.isPredicted ? 'Source: predicted' : 'Source: pinned (manual)',
      placement.clippedLeft || placement.clippedRight ? 'Extends beyond the current view' : '',
      placement.oligoSequence ? `Oligo 5'→3': ${placement.oligoSequence}` : "Oligo 5'→3': not stored",
      genomeSequence ? `Genome window: ${genomeSequence}` : 'Genome window: unavailable',
      placement.isPhosphorylated ? "5' modification: phosphorylated" : '',
      mmCount > 0 || indelCount > 0
        ? [
            mmCount > 0 ? `Mismatches vs genome: ${mmCount}${!indelCount && mismatchPositions ? ` at ${mismatchPositions}` : ''}` : '',
            indelCount > 0 ? `Indels vs genome: ${indelCount}${indelSummary ? ` (${indelSummary})` : ''}` : '',
          ]
            .filter(Boolean)
            .join(' · ')
        : 'Mismatches vs genome: none detected',
      Number.isFinite(primer.tm) ? `Tm ${primer.tm}°C` : '',
      Number.isFinite(primer.bindingScore) ? `Binding score ${primer.bindingScore}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    return title;
  }
  static createPrimerAmpliconElement(trackRenderer, primerStyle, amplicon, layout, settings = {}) {
    const style = primerStyle;
    const span = amplicon.right - amplicon.left;
    if (span < style.ampliconMinSpan) return null;

    const y = layout.ampliconY;
    const group = trackRenderer.createPrimerSVGNode('g', { class: 'primer-amplicon' });
    group.appendChild(
      trackRenderer.createPrimerSVGNode('line', {
        class: 'primer-amplicon-span',
        x1: amplicon.left,
        x2: amplicon.right,
        y1: y,
        y2: y,
      })
    );
    [amplicon.left, amplicon.right].forEach(x => {
      group.appendChild(
        trackRenderer.createPrimerSVGNode('line', { class: 'primer-amplicon-cap', x1: x, x2: x, y1: y - 4, y2: y + 4 })
      );
    });

    const caption = `${amplicon.name ? `${amplicon.name} · ` : ''}${amplicon.productBp.toLocaleString()} bp`;
    if (span >= caption.length * 6 + 16) {
      const label = trackRenderer.createPrimerSVGNode('text', {
        class: 'primer-amplicon-label',
        x: (amplicon.left + amplicon.right) / 2,
        y: y + 3.5,
        'text-anchor': 'middle',
        'font-family': settings.fontFamily || 'Arial, sans-serif',
      });
      label.textContent = caption;
      group.appendChild(label);
    }

    const title = trackRenderer.createPrimerSVGNode('title');
    title.textContent = `Amplicon${amplicon.name ? ` ${amplicon.name}` : ''}: ${amplicon.productBp.toLocaleString()} bp`;
    group.appendChild(title);

    return group;
  }
  static addPrimerTrackLegend(trackRenderer, primerStyle, trackContent, placements, layout, context = {}) {
    const legend = document.createElement('div');
    legend.className = 'primer-track-legend';
    legend.style.top = `${layout.legendY}px`;

    const predicted = placements.filter(placement => placement.isPredicted).length;
    const pinned = placements.length - predicted;
    const mismatched = placements.filter(placement => placement.mismatches.count > 0).length;
    const phosphorylated = placements.filter(placement => placement.isPhosphorylated).length;
    const amplicons = context.amplicons?.length || 0;

    const chips = [{ text: `${placements.length} site${placements.length === 1 ? '' : 's'}`, strong: true }];
    if (pinned > 0 && predicted > 0) chips.push({ text: `${pinned} pinned · ${predicted} predicted` });
    else if (predicted > 0) chips.push({ text: 'predicted' });
    else chips.push({ text: 'pinned' });
    if (amplicons > 0) chips.push({ text: `${amplicons} amplicon${amplicons === 1 ? '' : 's'}`, swatch: '#64748b' });
    if (mismatched > 0) {
      chips.push({
        text: `${mismatched} mismatched`,
        swatch: primerStyle.mismatchColor,
      });
    }
    if (phosphorylated > 0) chips.push({ text: `${phosphorylated} × 5′-phosphate`, phosphorylated: true });
    if (context.packing?.overlapping > 0) chips.push({ text: `${context.packing.overlapping} stacked` });
    if (context.packing?.labelsAutoHidden && placements.length > 0) {
      chips.push({ text: 'names hidden — zoom in' });
    }

    chips.forEach(chip => {
      const item = document.createElement('span');
      item.className = `primer-legend-chip${chip.strong ? ' strong' : ''}`;
      if (chip.swatch) {
        const dot = document.createElement('span');
        dot.className = 'primer-legend-dot';
        dot.style.background = chip.swatch;
        item.appendChild(dot);
      }
      if (chip.phosphorylated) {
        const badge = document.createElement('span');
        badge.className = 'primer-phosphate-badge';
        badge.setAttribute('aria-hidden', 'true');
        badge.textContent = 'P';
        item.appendChild(badge);
      }
      item.appendChild(document.createTextNode(chip.text));
      legend.appendChild(item);
    });

    trackContent.appendChild(legend);
  }
  static getPrimerQualifier(trackRenderer, primer, key) {
    if (!primer?.qualifiers) return undefined;
    if (trackRenderer.genomeBrowser?.getQualifierValue) {
      return trackRenderer.genomeBrowser.getQualifierValue(primer.qualifiers, key);
    }
    return primer.qualifiers[key];
  }
  static getPrimerOligoSequence(trackRenderer, primer) {
    const storedSequence =
      primer.sequence ||
      trackRenderer.getPrimerQualifier(primer, 'sequence') ||
      trackRenderer.getPrimerQualifier(primer, 'primer_sequence') ||
      trackRenderer.getPrimerQualifier(primer, 'oligo_sequence');

    if (storedSequence) {
      return String(storedSequence)
        .toUpperCase()
        .replace(/[^ATCGN]/g, '');
    }

    return trackRenderer.getPrimerGenomeBindingSequence(primer);
  }
  static getPrimerGenomeBindingSequence(trackRenderer, primer) {
    if (primer.bindingSequence) {
      return String(primer.bindingSequence)
        .toUpperCase()
        .replace(/[^ATCGN]/g, '');
    }

    const chromosome =
      primer.chromosome ||
      trackRenderer.genomeBrowser.currentChromosome ||
      document.getElementById('chromosomeSelect')?.value;
    const sequence = trackRenderer.genomeBrowser.currentSequence?.[chromosome];
    if (!sequence || primer.start == null || primer.end == null) return '';

    const start = Math.max(0, Math.min(primer.start, primer.end) - 1);
    const end = Math.min(sequence.length, Math.max(primer.start, primer.end));
    let genomeSequence = sequence.substring(start, end).toUpperCase();
    if (primer.strand === -1 || primer.strand === '-') {
      genomeSequence = trackRenderer.reverseComplementSequence(genomeSequence);
    }
    return genomeSequence.replace(/[^ATCGN]/g, '');
  }
  static getPrimerMismatchSummary(oligoSequence, genomeSequence) {
    if (!oligoSequence || !genomeSequence || oligoSequence.length !== genomeSequence.length) {
      return { count: 0, positions: [], comparable: false };
    }

    const positions = [];
    for (let i = 0; i < oligoSequence.length; i++) {
      if (oligoSequence[i] !== genomeSequence[i]) {
        positions.push(i);
      }
    }

    return {
      count: positions.length,
      positions,
      comparable: true,
    };
  }
  static reverseComplementSequence(sequence) {
    const complement = { A: 'T', T: 'A', G: 'C', C: 'G', N: 'N' };
    return String(sequence)
      .split('')
      .reverse()
      .map(base => complement[base] || base)
      .join('');
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PrimerTrackRenderer;
} else {
  window.PrimerTrackRenderer = PrimerTrackRenderer;
}

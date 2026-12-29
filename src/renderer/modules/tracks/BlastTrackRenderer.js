/**
 * BlastTrackRenderer
 *
 * Renders BLAST alignment hits as an interactive, bioinformatics-grade genome track:
 * - Multi-HSP support with intron-like connector lines between HSP blocks of a hit
 * - Greedy interval-packing lane layout (no overlapping arrows or labels)
 * - Configurable color schemes (NCBI bit score, % identity, E-value, strand)
 * - Mismatch and gap tick markers aligned to genomic coordinates
 * - Rich floating hover tooltip & click-to-inspect details dialog
 * - Collapsible out-of-view hit drawer with Prev/Next hit navigation
 * - Responsive SVG width measurement & adaptive auto-height
 */
class BlastTrackRenderer {
  static SVG_NS = 'http://www.w3.org/2000/svg';

  static DEFAULT_STYLE = {
    height: 120,
    minHeight: 72,
    emptyHeight: 54,
    resultHeight: 14,
    resultSpacing: 8,
    topPadding: 8,
    bottomPadding: 8,
    rowGutter: 10,
    minGlyphWidth: 6,
    maxArrowHead: 10,
    minArrowHead: 4,
    labelGap: 6,
    labelInsetMinWidth: 72,
    mismatchMinWidth: 24,
    maxLabelChars: 28,
    maxRows: 8,
    toolbarHeight: 28,
  };

  static SCORE_PALETTE = [
    { min: 200, fill: '#dc2626', stroke: '#991b1b', label: '≥200', textColor: '#ffffff' },
    { min: 80, fill: '#9333ea', stroke: '#6b21a8', label: '80–200', textColor: '#ffffff' },
    { min: 50, fill: '#16a34a', stroke: '#166534', label: '50–80', textColor: '#ffffff' },
    { min: 40, fill: '#2563eb', stroke: '#1e40af', label: '40–50', textColor: '#ffffff' },
    { min: -Infinity, fill: '#64748b', stroke: '#334155', label: '<40', textColor: '#ffffff' },
  ];

  static IDENTITY_PALETTE = [
    { min: 98, fill: '#059669', stroke: '#065f46', label: '≥98%', textColor: '#ffffff' },
    { min: 90, fill: '#0284c7', stroke: '#075985', label: '90–98%', textColor: '#ffffff' },
    { min: 80, fill: '#d97706', stroke: '#92400e', label: '80–90%', textColor: '#ffffff' },
    { min: -Infinity, fill: '#dc2626', stroke: '#991b1b', label: '<80%', textColor: '#ffffff' },
  ];

  static EVALUE_PALETTE = [
    { max: 1e-50, fill: '#dc2626', stroke: '#991b1b', label: '≤1e-50', textColor: '#ffffff' },
    { max: 1e-20, fill: '#9333ea', stroke: '#6b21a8', label: '≤1e-20', textColor: '#ffffff' },
    { max: 1e-5, fill: '#16a34a', stroke: '#166534', label: '≤1e-5', textColor: '#ffffff' },
    { max: 1e-2, fill: '#2563eb', stroke: '#1e40af', label: '≤1e-2', textColor: '#ffffff' },
    { max: Infinity, fill: '#64748b', stroke: '#334155', label: '>1e-2', textColor: '#ffffff' },
  ];

  static STRAND_PALETTE = {
    forward: { fill: '#2563eb', stroke: '#1e3a8a', label: 'Forward (+)', textColor: '#ffffff' },
    reverse: { fill: '#ea580c', stroke: '#9a3412', label: 'Reverse (−)', textColor: '#ffffff' },
  };

  // ============================================================================
  // DATA NORMALIZATION, FILTERING & SORTING
  // ============================================================================

  /**
   * Parse a percentage value that may be a number (98.5) or string ("98.5%").
   */
  static parsePercent(value, fallback = 0) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
      const cleaned = value.replace(/%/g, '').trim();
      const parsed = parseFloat(cleaned);
      if (Number.isFinite(parsed)) return parsed;
    }
    return fallback;
  }

  /**
   * Parse bit score from numeric bitScore or formatted score string ("245.3 bits").
   */
  static parseBitScore(result) {
    if (typeof result?.bitScore === 'number' && Number.isFinite(result.bitScore)) {
      return result.bitScore;
    }
    if (typeof result?.score === 'number' && Number.isFinite(result.score)) {
      return result.score;
    }
    if (typeof result?.score === 'string') {
      const match = result.score.match(/[-+]?\d*\.?\d+/);
      if (match) {
        const parsed = parseFloat(match[0]);
        if (Number.isFinite(parsed)) return parsed;
      }
    }
    return 0;
  }

  /**
   * Parse E-value from number or scientific notation string ("1.2e-45", "0.0").
   */
  static parseEvalue(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
      const parsed = Number(value.trim());
      if (Number.isFinite(parsed)) return parsed;
    }
    return Infinity;
  }

  /**
   * Format a percentage cleanly without ever producing "98.5%%".
   */
  static formatPercent(value) {
    const num = BlastTrackRenderer.parsePercent(value, NaN);
    if (!Number.isFinite(num)) return 'N/A';
    return `${num.toFixed(1)}%`;
  }

  /**
   * Format E-value compactly for labels and tooltips.
   */
  static formatEvalue(value) {
    const num = BlastTrackRenderer.parseEvalue(value);
    if (!Number.isFinite(num)) return String(value || 'N/A');
    if (num === 0) return '0.0';
    if (num < 0.001) return num.toExponential(1);
    return num.toPrecision(2);
  }

  /**
   * Normalize a raw BLAST hit (local or NCBI) into a uniform descriptor with
   * clean numeric metrics and normalized HSP blocks.
   */
  static normalizeHit(result, index = 0) {
    if (!result || !result.hitRange) return null;

    const rawFrom = Number(result.hitRange.from);
    const rawTo = Number(result.hitRange.to);
    if (!Number.isFinite(rawFrom) || !Number.isFinite(rawTo)) return null;

    const identityPercent = BlastTrackRenderer.parsePercent(
      result.identityPercent !== undefined ? result.identityPercent : result.identity,
      0
    );
    const coveragePercent = BlastTrackRenderer.parsePercent(result.coverage, 0);
    const bitScore = BlastTrackRenderer.parseBitScore(result);
    const evalueNum = BlastTrackRenderer.parseEvalue(result.evalue);

    // Normalize HSPs (preserve multi-HSP structure when present)
    let hsps = [];
    if (Array.isArray(result.hsps) && result.hsps.length > 0) {
      hsps = result.hsps
        .map(hsp => {
          const hitFrom = Number(hsp.hitFrom ?? hsp.hitRange?.from ?? rawFrom);
          const hitTo = Number(hsp.hitTo ?? hsp.hitRange?.to ?? rawTo);
          if (!Number.isFinite(hitFrom) || !Number.isFinite(hitTo)) return null;
          const alignLen = Number(hsp.alignLen || result.alignmentLength || Math.abs(hitTo - hitFrom) + 1);
          const hspIdentityPct =
            hsp.identityPercent !== undefined
              ? BlastTrackRenderer.parsePercent(hsp.identityPercent, identityPercent)
              : typeof hsp.identity === 'number' && alignLen > 0
                ? (hsp.identity / alignLen) * 100
                : identityPercent;
          return {
            hitFrom,
            hitTo,
            start: Math.min(hitFrom, hitTo),
            end: Math.max(hitFrom, hitTo),
            isForward: hitFrom <= hitTo,
            queryFrom: Number(hsp.queryFrom ?? result.queryRange?.from ?? 0),
            queryTo: Number(hsp.queryTo ?? result.queryRange?.to ?? 0),
            bitScore: Number(hsp.bitScore ?? hsp.score ?? bitScore),
            evalue: hsp.evalue ?? result.evalue,
            identityPercent: hspIdentityPct,
            alignLen,
            querySeq: hsp.querySeq || result.alignment?.query || '',
            hitSeq: hsp.hitSeq || result.alignment?.subject || '',
            midline: hsp.midline || result.alignment?.match || '',
          };
        })
        .filter(Boolean);
    }

    if (hsps.length === 0) {
      hsps = [
        {
          hitFrom: rawFrom,
          hitTo: rawTo,
          start: Math.min(rawFrom, rawTo),
          end: Math.max(rawFrom, rawTo),
          isForward: rawFrom <= rawTo,
          queryFrom: Number(result.queryRange?.from ?? 0),
          queryTo: Number(result.queryRange?.to ?? 0),
          bitScore,
          evalue: result.evalue,
          identityPercent,
          alignLen: Number(result.alignmentLength || result.length || Math.abs(rawTo - rawFrom) + 1),
          querySeq: result.alignment?.query || '',
          hitSeq: result.alignment?.subject || '',
          midline: result.alignment?.match || '',
        },
      ];
    }

    // Sort HSPs by genomic start for clean connector rendering
    hsps.sort((a, b) => a.start - b.start);

    const spanStart = Math.min(...hsps.map(h => h.start));
    const spanEnd = Math.max(...hsps.map(h => h.end));
    const isForward = rawFrom <= rawTo;

    return {
      raw: result,
      index,
      id: result.id || result.accession || `hit_${index + 1}`,
      accession: result.accession || result.id || `Hit ${index + 1}`,
      description: result.description || 'No description available',
      hitRange: { from: rawFrom, to: rawTo },
      queryRange: result.queryRange || { from: hsps[0].queryFrom, to: hsps[0].queryTo },
      spanStart,
      spanEnd,
      isForward,
      bitScore,
      evalueNum,
      evalueFormatted: BlastTrackRenderer.formatEvalue(result.evalue),
      identityPercent,
      identityFormatted: BlastTrackRenderer.formatPercent(identityPercent),
      coveragePercent,
      coverageFormatted: BlastTrackRenderer.formatPercent(coveragePercent),
      alignmentLength: Number(result.alignmentLength || result.length || Math.abs(rawTo - rawFrom) + 1),
      mismatches: Number.isFinite(Number(result.mismatches)) ? Number(result.mismatches) : null,
      gaps: Number.isFinite(Number(result.gaps)) ? Number(result.gaps) : null,
      hsps,
    };
  }

  /**
   * Filter and sort normalized hits according to track settings.
   */
  static filterAndSortHits(normalizedHits, settings = {}) {
    const minIdentity = Number(settings.minIdentity) || 0;
    const maxEvalue = Number(settings.maxEvalue) || 0;
    const sortBy = settings.sortBy || 'score';

    const filtered = normalizedHits.filter(hit => {
      if (minIdentity > 0 && hit.identityPercent < minIdentity) return false;
      if (maxEvalue > 0 && hit.evalueNum > maxEvalue) return false;
      return true;
    });

    filtered.sort((a, b) => {
      switch (sortBy) {
        case 'evalue':
          if (a.evalueNum !== b.evalueNum) return a.evalueNum - b.evalueNum;
          return b.bitScore - a.bitScore;
        case 'identity':
          if (a.identityPercent !== b.identityPercent) return b.identityPercent - a.identityPercent;
          return b.bitScore - a.bitScore;
        case 'position':
          if (a.spanStart !== b.spanStart) return a.spanStart - b.spanStart;
          return b.bitScore - a.bitScore;
        case 'score':
        default:
          if (a.bitScore !== b.bitScore) return b.bitScore - a.bitScore;
          return a.evalueNum - b.evalueNum;
      }
    });

    return filtered;
  }

  /**
   * Determine fill/stroke/text color for a hit based on the active color scheme.
   */
  static getHitColor(normalizedHit, settings = {}) {
    const scheme = settings.colorScheme || 'score';

    if (scheme === 'identity') {
      const pct = normalizedHit.identityPercent;
      for (const band of BlastTrackRenderer.IDENTITY_PALETTE) {
        if (pct >= band.min) return band;
      }
      return BlastTrackRenderer.IDENTITY_PALETTE[BlastTrackRenderer.IDENTITY_PALETTE.length - 1];
    }

    if (scheme === 'evalue') {
      const ev = normalizedHit.evalueNum;
      for (const band of BlastTrackRenderer.EVALUE_PALETTE) {
        if (ev <= band.max) return band;
      }
      return BlastTrackRenderer.EVALUE_PALETTE[BlastTrackRenderer.EVALUE_PALETTE.length - 1];
    }

    if (scheme === 'strand') {
      return normalizedHit.isForward
        ? BlastTrackRenderer.STRAND_PALETTE.forward
        : BlastTrackRenderer.STRAND_PALETTE.reverse;
    }

    // Default: NCBI BLAST bit-score palette
    const score = normalizedHit.bitScore;
    for (const band of BlastTrackRenderer.SCORE_PALETTE) {
      if (score >= band.min) return band;
    }
    return BlastTrackRenderer.SCORE_PALETTE[BlastTrackRenderer.SCORE_PALETTE.length - 1];
  }

  /**
   * Return legend items for the active color scheme.
   */
  static getColorLegendItems(colorScheme = 'score') {
    if (colorScheme === 'identity') {
      return { title: 'Identity', items: BlastTrackRenderer.IDENTITY_PALETTE };
    }
    if (colorScheme === 'evalue') {
      return { title: 'E-value', items: BlastTrackRenderer.EVALUE_PALETTE };
    }
    if (colorScheme === 'strand') {
      return {
        title: 'Strand',
        items: [BlastTrackRenderer.STRAND_PALETTE.forward, BlastTrackRenderer.STRAND_PALETTE.reverse],
      };
    }
    return { title: 'Bit Score', items: BlastTrackRenderer.SCORE_PALETTE };
  }

  /**
   * Extract genomic positions of mismatches and gaps from an HSP alignment.
   * Properly accounts for forward (hitFrom <= hitTo) and reverse (hitFrom > hitTo) strands.
   */
  static extractAlignmentVariations(hsp) {
    const mismatches = [];
    const gaps = [];
    const qSeq = hsp?.querySeq || '';
    const hSeq = hsp?.hitSeq || '';
    if (!qSeq || !hSeq) return { mismatches, gaps };

    const len = Math.min(qSeq.length, hSeq.length);
    const step = hsp.isForward ? 1 : -1;
    let subjectPos = hsp.hitFrom;

    for (let i = 0; i < len; i++) {
      const qChar = qSeq[i];
      const hChar = hSeq[i];

      if (hChar === '-') {
        // Insertion in query relative to subject (gap in subject)
        gaps.push({ pos: subjectPos, type: 'insertion', queryBase: qChar });
        continue;
      }

      if (qChar === '-') {
        // Deletion in query relative to subject
        gaps.push({ pos: subjectPos, type: 'deletion', subjectBase: hChar });
      } else if (qChar.toUpperCase() !== hChar.toUpperCase()) {
        mismatches.push({ pos: subjectPos, queryBase: qChar, subjectBase: hChar });
      }

      subjectPos += step;
    }

    return { mismatches, gaps };
  }

  // ============================================================================
  // TRACK CREATION & ORCHESTRATION
  // ============================================================================

  /**
   * Create BLAST Results track with SVG rendering, legend/toolbar, and collapsible out-of-view drawer.
   */
  static createBlastTrack(trackRenderer, chromosome) {
    const { track, trackContent } = trackRenderer.createTrackBase('blast', chromosome);
    const viewport = trackRenderer.getCurrentViewport();
    const settings = trackRenderer.getTrackSettings('blast') || {};

    const blastManager = trackRenderer.genomeBrowser?.blastManager;
    const rawResults = blastManager?.getAllBlastResults ? blastManager.getAllBlastResults(chromosome) : [];

    if (!rawResults || rawResults.length === 0) {
      const emptyEl = BlastTrackRenderer.createEmptyState(
        trackRenderer,
        'No BLAST results yet. Run a BLAST search to visualize alignments here.',
        true
      );
      trackContent.appendChild(emptyEl);
      BlastTrackRenderer.setBlastTrackHeight(trackContent, BlastTrackRenderer.DEFAULT_STYLE.emptyHeight);
      trackRenderer.restoreHeaderState(track, 'blast');
      return track;
    }

    const normalizedAll = rawResults
      .map((hit, idx) => BlastTrackRenderer.normalizeHit(hit, idx))
      .filter(Boolean);

    const filteredHits = BlastTrackRenderer.filterAndSortHits(normalizedAll, settings);
    const filteredOutCount = normalizedAll.length - filteredHits.length;

    // Split into in-view and out-of-view hits
    const visibleResults = [];
    const outOfViewResults = [];
    for (const hit of filteredHits) {
      const inView = hit.hsps.some(
        hsp => trackRenderer.getFeatureRangeDisplaySegments(hsp.start, hsp.end, viewport).length > 0
      );
      if (inView) {
        visibleResults.push(hit);
      } else {
        outOfViewResults.push(hit);
      }
    }

    const mainContainer = document.createElement('div');
    mainContainer.className = 'blast-results-container';

    // Top summary & legend toolbar
    const toolbar = BlastTrackRenderer.createSummaryToolbar(
      trackRenderer,
      {
        total: normalizedAll.length,
        filtered: filteredHits.length,
        filteredOut: filteredOutCount,
        visible: visibleResults.length,
        outOfView: outOfViewResults.length,
      },
      filteredHits,
      viewport,
      chromosome,
      settings
    );
    mainContainer.appendChild(toolbar);

    // SVG Canvas area for visible hits
    const visibleContainer = document.createElement('div');
    visibleContainer.className = 'visible-blast-results';

    let svgHeight = BlastTrackRenderer.DEFAULT_STYLE.emptyHeight;
    if (filteredHits.length === 0) {
      const filteredMsg = BlastTrackRenderer.createEmptyState(
        trackRenderer,
        `All ${normalizedAll.length} BLAST hit(s) hidden by active track filters.`,
        false
      );
      visibleContainer.appendChild(filteredMsg);
      visibleContainer.style.height = `${svgHeight}px`;
    } else if (visibleResults.length === 0) {
      const noInViewMsg = BlastTrackRenderer.createEmptyState(
        trackRenderer,
        `No BLAST hits in ${chromosome}:${Math.round(viewport.start).toLocaleString()}–${Math.round(viewport.end).toLocaleString()} (${outOfViewResults.length} outside view).`,
        false
      );
      visibleContainer.appendChild(noInViewMsg);
      visibleContainer.style.height = `${svgHeight}px`;
    } else {
      const renderMeta = trackRenderer.renderBlastElements(visibleContainer, visibleResults, viewport, settings);
      svgHeight = renderMeta?.height || settings.height || BlastTrackRenderer.DEFAULT_STYLE.height;
      visibleContainer.style.height = `${svgHeight}px`;
    }

    mainContainer.appendChild(visibleContainer);

    // Collapsible out-of-view drawer
    let drawerHeight = 0;
    if (outOfViewResults.length > 0) {
      const outOfViewSection = trackRenderer.createOutOfViewBlastSection(
        outOfViewResults,
        viewport,
        chromosome,
        settings
      );
      mainContainer.appendChild(outOfViewSection);
      drawerHeight = 30;
    }

    trackContent.appendChild(mainContainer);

    const toolbarHeight = BlastTrackRenderer.DEFAULT_STYLE.toolbarHeight;
    const minHeight = Math.max(BlastTrackRenderer.DEFAULT_STYLE.minHeight, toolbarHeight + svgHeight + drawerHeight + 6);
    BlastTrackRenderer.setBlastTrackHeight(trackContent, minHeight);

    trackRenderer.restoreHeaderState(track, 'blast');
    return track;
  }

  /**
   * Create empty-state message with optional "Run BLAST" action.
   */
  static createEmptyState(trackRenderer, message, showRunButton = false) {
    const wrapper = document.createElement('div');
    wrapper.className = 'blast-empty-state no-blast-results-message';

    const text = document.createElement('span');
    text.textContent = message;
    wrapper.appendChild(text);

    if (showRunButton && trackRenderer.genomeBrowser?.blastManager?.showBlastModal) {
      const runBtn = document.createElement('button');
      runBtn.type = 'button';
      runBtn.className = 'blast-track-action-btn';
      runBtn.innerHTML = '<i class="fas fa-bolt" aria-hidden="true"></i> Run BLAST';
      runBtn.addEventListener('click', e => {
        e.stopPropagation();
        trackRenderer.genomeBrowser.blastManager.showBlastModal();
      });
      wrapper.appendChild(runBtn);
    }

    return wrapper;
  }

  /**
   * Create compact toolbar with color legend, hit counts, prev/next hit navigation, and results modal shortcut.
   */
  static createSummaryToolbar(trackRenderer, counts, allHits, viewport, chromosome, settings) {
    const bar = document.createElement('div');
    bar.className = 'blast-track-toolbar';

    // Left: Color legend (optional)
    const leftGroup = document.createElement('div');
    leftGroup.className = 'blast-toolbar-left';

    if (settings.showLegend !== false) {
      const legend = BlastTrackRenderer.getColorLegendItems(settings.colorScheme || 'score');
      const legendEl = document.createElement('div');
      legendEl.className = 'blast-track-legend';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'blast-legend-title';
      titleSpan.textContent = `${legend.title}:`;
      legendEl.appendChild(titleSpan);

      legend.items.forEach(band => {
        const chip = document.createElement('span');
        chip.className = 'blast-legend-chip';
        const dot = document.createElement('span');
        dot.className = 'blast-legend-dot';
        dot.style.backgroundColor = band.fill;
        chip.appendChild(dot);
        chip.appendChild(document.createTextNode(band.label));
        legendEl.appendChild(chip);
      });

      leftGroup.appendChild(legendEl);
    }

    bar.appendChild(leftGroup);

    // Right: stats + Prev/Next hit navigation + Open Results button
    const rightGroup = document.createElement('div');
    rightGroup.className = 'blast-toolbar-right';

    const statsBadge = document.createElement('span');
    statsBadge.className = 'blast-track-stats-badge';
    let statsText = `${counts.visible} in view`;
    if (counts.outOfView > 0) statsText += ` · ${counts.outOfView} outside`;
    if (counts.filteredOut > 0) statsText += ` · ${counts.filteredOut} filtered`;
    statsBadge.textContent = statsText;
    rightGroup.appendChild(statsBadge);

    if (allHits.length > 0) {
      const sortedByPos = [...allHits].sort((a, b) => a.spanStart - b.spanStart);
      const viewCenter = (viewport.start + viewport.end) / 2;

      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'blast-track-icon-btn';
      prevBtn.title = 'Jump to previous BLAST hit';
      prevBtn.setAttribute('aria-label', 'Jump to previous BLAST hit');
      prevBtn.innerHTML = '<i class="fas fa-chevron-left"></i>';
      prevBtn.addEventListener('click', e => {
        e.stopPropagation();
        const prevHit =
          [...sortedByPos].reverse().find(h => (h.spanStart + h.spanEnd) / 2 < viewCenter - 1) ||
          sortedByPos[sortedByPos.length - 1];
        if (prevHit) BlastTrackRenderer.navigateToBlastHit(trackRenderer, prevHit, chromosome, viewport);
      });

      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'blast-track-icon-btn';
      nextBtn.title = 'Jump to next BLAST hit';
      nextBtn.setAttribute('aria-label', 'Jump to next BLAST hit');
      nextBtn.innerHTML = '<i class="fas fa-chevron-right"></i>';
      nextBtn.addEventListener('click', e => {
        e.stopPropagation();
        const nextHit =
          sortedByPos.find(h => (h.spanStart + h.spanEnd) / 2 > viewCenter + 1) || sortedByPos[0];
        if (nextHit) BlastTrackRenderer.navigateToBlastHit(trackRenderer, nextHit, chromosome, viewport);
      });

      rightGroup.appendChild(prevBtn);
      rightGroup.appendChild(nextBtn);
    }

    if (trackRenderer.genomeBrowser?.blastManager?.showResultsModal) {
      const resultsBtn = document.createElement('button');
      resultsBtn.type = 'button';
      resultsBtn.className = 'blast-track-action-btn';
      resultsBtn.title = 'Open full BLAST Results window';
      resultsBtn.innerHTML = '<i class="fas fa-table"></i> Results';
      resultsBtn.addEventListener('click', e => {
        e.stopPropagation();
        trackRenderer.genomeBrowser.blastManager.showResultsModal();
      });
      rightGroup.appendChild(resultsBtn);
    }

    bar.appendChild(rightGroup);
    return bar;
  }

  // ============================================================================
  // OUT-OF-VIEW COLLAPSIBLE DRAWER & SAFE NAVIGATION
  // ============================================================================

  /**
   * Create collapsible drawer for out-of-view BLAST results with quick jump controls.
   */
  static createOutOfViewBlastSection(trackRenderer, outOfViewResults, viewport, chromosome, settings = {}) {
    const details = document.createElement('details');
    details.className = 'out-of-view-blast-section';

    const summary = document.createElement('summary');
    summary.className = 'out-of-view-blast-summary';

    const labelSpan = document.createElement('span');
    labelSpan.className = 'out-of-view-blast-label';
    labelSpan.textContent = `${outOfViewResults.length} BLAST hit(s) outside current view`;
    summary.appendChild(labelSpan);

    // Quick "Jump to top hit" button directly in the collapsed bar
    const topHit = outOfViewResults[0];
    if (topHit) {
      const jumpTopBtn = document.createElement('button');
      jumpTopBtn.type = 'button';
      jumpTopBtn.className = 'blast-nav-btn blast-nav-btn-subtle';
      jumpTopBtn.textContent = `Jump to ${topHit.accession || 'top hit'}`;
      jumpTopBtn.title = `Jump to ${chromosome}:${topHit.hitRange?.from ?? ''}-${topHit.hitRange?.to ?? ''}`;
      jumpTopBtn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        BlastTrackRenderer.navigateToBlastHit(trackRenderer, topHit, chromosome, viewport);
      });
      summary.appendChild(jumpTopBtn);
    }

    details.appendChild(summary);

    const list = document.createElement('div');
    list.className = 'out-of-view-blast-list';

    outOfViewResults.forEach(result => {
      const item = trackRenderer.createOutOfViewBlastItem(result, viewport, chromosome, settings);
      list.appendChild(item);
    });

    details.appendChild(list);

    // Adjust track auto-height when user opens/closes the drawer
    details.addEventListener('toggle', () => {
      const trackContent = details.closest('.track-content');
      if (!trackContent || trackContent.dataset.autoHeight !== 'true') return;
      const container = trackContent.querySelector('.blast-results-container');
      if (container) {
        trackContent.style.height = `${Math.max(BlastTrackRenderer.DEFAULT_STYLE.minHeight, container.scrollHeight + 8)}px`;
      }
    });

    return details;
  }

  /**
   * Create individual compact row for an out-of-view BLAST hit.
   */
  static createOutOfViewBlastItem(trackRenderer, result, viewport, chromosome, settings = {}) {
    const normalized = result?.raw ? result : BlastTrackRenderer.normalizeHit(result) || result;
    const rawResult = normalized.raw || result;
    const resultStart = normalized.hitRange?.from ?? 0;
    const resultEnd = normalized.hitRange?.to ?? 0;
    const resultLength = Math.abs(resultEnd - resultStart) + 1;
    const colorInfo = BlastTrackRenderer.getHitColor(normalized, settings);

    const item = document.createElement('div');
    item.className = 'out-of-view-blast-item';
    item.style.borderLeftColor = colorInfo.fill;

    const info = document.createElement('div');
    info.className = 'out-of-view-blast-info';

    const titleRow = document.createElement('div');
    titleRow.className = 'out-of-view-blast-title';

    const accSpan = document.createElement('span');
    accSpan.className = 'out-of-view-blast-accession';
    accSpan.textContent = normalized.accession || 'Unknown accession';

    const strandSpan = document.createElement('span');
    strandSpan.className = 'out-of-view-blast-strand';
    strandSpan.textContent = normalized.isForward ? '+' : '−';
    strandSpan.title = normalized.isForward ? 'Forward strand' : 'Reverse strand';

    const metricsSpan = document.createElement('span');
    metricsSpan.className = 'out-of-view-blast-metrics';
    metricsSpan.textContent = `${normalized.identityFormatted} · E=${normalized.evalueFormatted} · ${normalized.bitScore.toFixed(0)} bits`;

    titleRow.appendChild(accSpan);
    titleRow.appendChild(strandSpan);
    titleRow.appendChild(metricsSpan);

    const metaRow = document.createElement('div');
    metaRow.className = 'out-of-view-blast-meta';
    metaRow.textContent = `${chromosome}:${Math.min(resultStart, resultEnd).toLocaleString()}–${Math.max(resultStart, resultEnd).toLocaleString()} (${resultLength.toLocaleString()} bp) · ${normalized.description}`;

    info.appendChild(titleRow);
    info.appendChild(metaRow);

    const navButton = document.createElement('button');
    navButton.type = 'button';
    navButton.className = 'blast-nav-btn';
    navButton.innerHTML = '<i class="fas fa-crosshairs"></i> Jump';
    navButton.title = `Jump to ${chromosome}:${resultStart}-${resultEnd}`;

    navButton.addEventListener('click', e => {
      e.stopPropagation();
      BlastTrackRenderer.navigateToBlastHit(trackRenderer, normalized, chromosome, viewport);
    });

    item.addEventListener('click', e => {
      if (e.target !== navButton && !navButton.contains(e.target)) {
        trackRenderer.genomeBrowser?.blastManager?.showResultDetails?.(rawResult);
      }
    });

    item.appendChild(info);
    item.appendChild(navButton);
    return item;
  }

  /**
   * Compute a centered, bounds-clamped viewport for jumping to a BLAST hit.
   */
  static computeNavigationRange(hit, viewport, sequenceLength = null) {
    const from = Number(hit?.hitRange?.from ?? hit?.spanStart ?? 0);
    const to = Number(hit?.hitRange?.to ?? hit?.spanEnd ?? from);
    const actualStart = Math.min(from, to);
    const actualEnd = Math.max(from, to);
    const hitSpan = Math.max(1, actualEnd - actualStart);
    const currentSpan = Math.max(100, (viewport?.end ?? 1000) - (viewport?.start ?? 0));

    // Keep current zoom if hit fits comfortably; otherwise expand to show full hit + 30% padding
    const targetSpan = hitSpan > currentSpan * 0.85 ? Math.ceil(hitSpan * 1.4) : currentSpan;
    const hitCenter = (actualStart + actualEnd) / 2;

    let newStart = Math.floor(hitCenter - targetSpan / 2);
    let newEnd = newStart + targetSpan;

    if (newStart < 0) {
      newStart = 0;
      newEnd = targetSpan;
    }
    if (Number.isFinite(sequenceLength) && sequenceLength > 0 && newEnd > sequenceLength) {
      newEnd = sequenceLength;
      newStart = Math.max(0, sequenceLength - targetSpan);
    }

    return { start: newStart, end: newEnd };
  }

  /**
   * Navigate the genome browser smoothly to a BLAST hit.
   */
  static navigateToBlastHit(trackRenderer, hit, chromosome, viewport) {
    const browser = trackRenderer.genomeBrowser;
    if (!browser) return;

    const seq = browser.currentSequence?.[chromosome];
    const seqLen = typeof seq === 'string' ? seq.length : null;
    const { start: newStart, end: newEnd } = BlastTrackRenderer.computeNavigationRange(hit, viewport, seqLen);

    browser.currentPosition = { start: newStart, end: newEnd };
    if (seq) {
      browser.displayGenomeView(chromosome, seq);
      browser.genomeNavigationBar?.update?.();
      browser.viewManager?.updateCurrentViewPosition?.(chromosome, newStart + 1, newEnd, {
        source: 'navigation',
      });
    }
  }

  // ============================================================================
  // VIEWPORT FILTERING, PLACEMENT & INTERVAL PACKING
  // ============================================================================

  /**
   * Filter raw or normalized BLAST results by viewport (supports circular wrapping).
   */
  static filterBlastResultsByViewport(trackRenderer, results, viewport) {
    return (results || []).flatMap(result => {
      if (!result?.hitRange) return [];
      const resultStart = Number(result.hitRange.from);
      const resultEnd = Number(result.hitRange.to);
      if (!Number.isFinite(resultStart) || !Number.isFinite(resultEnd)) return [];

      const actualStart = Math.min(resultStart, resultEnd);
      const actualEnd = Math.max(resultStart, resultEnd);

      return trackRenderer.getFeatureRangeDisplaySegments(actualStart, actualEnd, viewport).map(segment => ({
        ...result,
        _displayStart: segment.start,
        _displayEnd: segment.end,
        _sourceHitRange: { ...result.hitRange },
      }));
    });
  }

  /**
   * Compute screen-space placement for a normalized hit and its visible HSPs.
   */
  static computeHitPlacement(trackRenderer, normalizedHit, viewport, containerWidth, settings = {}) {
    const style = BlastTrackRenderer.DEFAULT_STYLE;
    const viewportWidth = Math.max(1, viewport.end - viewport.start);
    const scaleFactor = containerWidth / viewportWidth;

    const hspBoxes = [];
    for (const hsp of normalizedHit.hsps) {
      const segments = trackRenderer.getFeatureRangeDisplaySegments(hsp.start, hsp.end, viewport);
      for (const seg of segments) {
        const clippedLeft = seg.start < viewport.start;
        const clippedRight = seg.end > viewport.end;
        const visStart = Math.max(seg.start, viewport.start);
        const visEnd = Math.min(seg.end, viewport.end);
        const x = Math.max(0, (visStart - viewport.start) * scaleFactor);
        const rawWidth = Math.max(0, (visEnd - visStart) * scaleFactor);
        const width = Math.max(style.minGlyphWidth, rawWidth);
        hspBoxes.push({
          hsp,
          x,
          width,
          right: Math.min(containerWidth, x + width),
          clippedLeft,
          clippedRight,
          isForward: hsp.isForward,
          visStart,
          visEnd,
        });
      }
    }

    if (hspBoxes.length === 0) return null;

    hspBoxes.sort((a, b) => a.x - b.x);
    const glyphStart = hspBoxes[0].x;
    const glyphEnd = Math.max(...hspBoxes.map(b => b.x + b.width));
    const glyphWidth = glyphEnd - glyphStart;

    // Build concise label
    const showLabels = settings.showLabels !== false;
    const shortAcc =
      normalizedHit.accession.length > style.maxLabelChars
        ? `${normalizedHit.accession.slice(0, style.maxLabelChars - 1)}…`
        : normalizedHit.accession;
    const labelText = `${shortAcc} (${normalizedHit.identityFormatted})`;
    const estLabelWidth = showLabels ? labelText.length * 6.2 + 8 : 0;

    // Decide whether label fits inside the widest HSP or sits beside the hit
    let labelPlacement = 'none';
    let labelX = glyphStart;
    let boxStart = glyphStart;
    let boxEnd = glyphEnd;

    if (showLabels) {
      const widestHsp = hspBoxes.reduce((best, b) => (b.width > best.width ? b : best), hspBoxes[0]);
      if (widestHsp.width >= Math.max(style.labelInsetMinWidth, estLabelWidth + 14)) {
        labelPlacement = 'inside';
        labelX = widestHsp.x + widestHsp.width / 2;
      } else if (glyphEnd + style.labelGap + estLabelWidth <= containerWidth - 4) {
        labelPlacement = 'right';
        labelX = glyphEnd + style.labelGap;
        boxEnd = labelX + estLabelWidth;
      } else if (glyphStart - style.labelGap - estLabelWidth >= 4) {
        labelPlacement = 'left';
        labelX = glyphStart - style.labelGap;
        boxStart = labelX - estLabelWidth;
      } else {
        labelPlacement = 'right';
        labelX = Math.min(containerWidth - estLabelWidth - 4, glyphEnd + style.labelGap);
        boxEnd = Math.max(glyphEnd, labelX + estLabelWidth);
      }
    }

    return {
      hit: normalizedHit,
      hspBoxes,
      glyphStart,
      glyphEnd,
      glyphWidth,
      boxStart,
      boxEnd,
      labelText,
      labelPlacement,
      labelX,
      colorInfo: BlastTrackRenderer.getHitColor(normalizedHit, settings),
    };
  }

  /**
   * Greedy interval-packing algorithm to assign hits to non-overlapping rows.
   */
  static packPlacementsIntoRows(placements, settings = {}) {
    const gutter = BlastTrackRenderer.DEFAULT_STYLE.rowGutter;
    const maxRows = Math.max(1, Number(settings.maxRows) || BlastTrackRenderer.DEFAULT_STYLE.maxRows);
    const rows = [];
    const rowEnds = [];
    let overflowCount = 0;

    for (const placement of placements) {
      let placed = false;
      for (let r = 0; r < rows.length; r++) {
        if (placement.boxStart >= rowEnds[r] + gutter) {
          rows[r].push(placement);
          rowEnds[r] = Math.max(rowEnds[r], placement.boxEnd);
          placed = true;
          break;
        }
      }

      if (!placed) {
        if (rows.length < maxRows) {
          rows.push([placement]);
          rowEnds.push(placement.boxEnd);
        } else {
          overflowCount++;
        }
      }
    }

    return { rows, overflowCount };
  }

  // ============================================================================
  // SVG RENDERING
  // ============================================================================

  /**
   * Render BLAST hit placements into an interactive SVG layer.
   */
  static renderBlastElements(trackRenderer, trackContent, visibleResults, viewport, settings = {}) {
    const style = BlastTrackRenderer.DEFAULT_STYLE;
    const containerWidth = BlastTrackRenderer.getBlastTrackRenderableWidth(trackContent);
    const resultHeight = Math.max(8, Math.min(30, Number(settings.resultHeight) || style.resultHeight));
    const rowGap = Math.max(4, Math.min(30, Number(settings.resultSpacing) || style.resultSpacing));
    const rowPitch = resultHeight + rowGap;

    // Normalize if callers passed raw hit objects directly
    const normalizedHits = visibleResults
      .map((item, idx) => (item?.raw && item?.hsps ? item : BlastTrackRenderer.normalizeHit(item, idx)))
      .filter(Boolean);

    const placements = normalizedHits
      .map(hit => BlastTrackRenderer.computeHitPlacement(trackRenderer, hit, viewport, containerWidth, settings))
      .filter(Boolean);

    const { rows, overflowCount } = BlastTrackRenderer.packPlacementsIntoRows(placements, settings);

    const overflowHeight = overflowCount > 0 ? 18 : 0;
    const contentHeight = style.topPadding + Math.max(1, rows.length) * rowPitch - rowGap + style.bottomPadding + overflowHeight;
    const svgHeight = Math.max(style.minHeight - style.toolbarHeight, contentHeight);

    const svg = BlastTrackRenderer.createSVGNode('svg', {
      class: 'blast-results-svg',
      width: '100%',
      height: svgHeight,
      viewBox: `0 0 ${containerWidth} ${svgHeight}`,
      preserveAspectRatio: 'xMinYMin meet',
    });

    const viewportWidth = Math.max(1, viewport.end - viewport.start);
    const scaleFactor = containerWidth / viewportWidth;
    const showMismatches = settings.showMismatches !== false;

    // Subtle row baselines for visual alignment
    rows.forEach((_, rowIndex) => {
      const centerY = style.topPadding + rowIndex * rowPitch + resultHeight / 2;
      svg.appendChild(
        BlastTrackRenderer.createSVGNode('line', {
          class: 'blast-row-baseline',
          x1: 0,
          x2: containerWidth,
          y1: centerY,
          y2: centerY,
        })
      );
    });

    // Render each row of packed hits
    rows.forEach((row, rowIndex) => {
      const y = style.topPadding + rowIndex * rowPitch;

      row.forEach(placement => {
        const { hit, hspBoxes, colorInfo } = placement;
        const group = BlastTrackRenderer.createSVGNode('g', {
          class: 'blast-hit-element',
          'data-accession': hit.accession,
        });

        // Draw intron-like connector lines between multiple HSPs of the same hit
        if (hspBoxes.length > 1) {
          const midY = y + resultHeight / 2;
          for (let i = 0; i < hspBoxes.length - 1; i++) {
            const prevRight = hspBoxes[i].x + hspBoxes[i].width;
            const nextLeft = hspBoxes[i + 1].x;
            if (nextLeft > prevRight + 1) {
              group.appendChild(
                BlastTrackRenderer.createSVGNode('line', {
                  class: 'blast-hsp-connector',
                  x1: prevRight,
                  x2: nextLeft,
                  y1: midY,
                  y2: midY,
                  stroke: colorInfo.stroke,
                })
              );
            }
          }
        }

        // Draw each HSP block as a crisp directional arrow
        hspBoxes.forEach(box => {
          const pathData = BlastTrackRenderer.buildArrowPath(
            box.x,
            y,
            box.width,
            resultHeight,
            box.isForward,
            box.clippedLeft,
            box.clippedRight
          );

          const path = BlastTrackRenderer.createSVGNode('path', {
            class: 'blast-hit-arrow',
            d: pathData,
            fill: colorInfo.fill,
            stroke: colorInfo.stroke,
            'stroke-width': 1,
          });
          group.appendChild(path);

          // Render mismatch & gap ticks when zoomed in enough
          if (showMismatches && box.width >= style.mismatchMinWidth && box.hsp.querySeq && box.hsp.hitSeq) {
            const { mismatches, gaps } = BlastTrackRenderer.extractAlignmentVariations(box.hsp);
            const tickWidth = Math.max(1.2, Math.min(3, scaleFactor * 0.85));

            mismatches.forEach(mm => {
              if (mm.pos < viewport.start || mm.pos > viewport.end) return;
              const mx = (mm.pos - viewport.start) * scaleFactor;
              if (mx < box.x || mx > box.x + box.width) return;
              const clampedX = Math.max(box.x + 0.5, Math.min(box.x + box.width - tickWidth - 0.5, mx));
              group.appendChild(
                BlastTrackRenderer.createSVGNode('rect', {
                  class: 'blast-mismatch-tick',
                  x: clampedX,
                  y: y + 1,
                  width: tickWidth,
                  height: Math.max(2, resultHeight - 2),
                })
              );
            });

            gaps.forEach(gap => {
              if (gap.pos < viewport.start || gap.pos > viewport.end) return;
              const gx = (gap.pos - viewport.start) * scaleFactor;
              if (gx < box.x || gx > box.x + box.width) return;
              const gapW = Math.max(1.2, tickWidth * 0.9);
              const clampedX = Math.max(box.x + 0.5, Math.min(box.x + box.width - gapW - 0.5, gx));
              group.appendChild(
                BlastTrackRenderer.createSVGNode('rect', {
                  class: 'blast-gap-tick',
                  x: clampedX,
                  y: y + 2,
                  width: gapW,
                  height: Math.max(2, resultHeight - 4),
                })
              );
            });
          }
        });

        // Label (inside or beside)
        if (placement.labelPlacement !== 'none') {
          const isInside = placement.labelPlacement === 'inside';
          const textAnchor = isInside
            ? 'middle'
            : placement.labelPlacement === 'left'
              ? 'end'
              : 'start';
          const fontSize = Math.max(9, Math.min(11, resultHeight - 2));
          const labelNode = BlastTrackRenderer.createSVGNode('text', {
            class: isInside ? 'blast-hit-label inside' : 'blast-hit-label outside',
            x: placement.labelX,
            y: y + resultHeight / 2 + fontSize * 0.34,
            'text-anchor': textAnchor,
            'font-size': fontSize,
            fill: isInside ? colorInfo.textColor : '',
          });
          labelNode.textContent = placement.labelText;
          group.appendChild(labelNode);
        }

        // Interactive hover tooltip & click-to-inspect
        group.addEventListener('mouseenter', e => {
          BlastTrackRenderer.showHoverTooltip(e, hit, colorInfo);
        });
        group.addEventListener('mousemove', e => {
          BlastTrackRenderer.positionHoverTooltip(e);
        });
        group.addEventListener('mouseleave', () => {
          BlastTrackRenderer.hideHoverTooltip();
        });
        group.addEventListener('click', e => {
          e.stopPropagation();
          BlastTrackRenderer.hideHoverTooltip();
          trackRenderer.genomeBrowser?.blastManager?.showResultDetails?.(hit.raw);
        });

        svg.appendChild(group);
      });
    });

    // Overflow notice if hits exceeded maxRows
    if (overflowCount > 0) {
      const overflowText = BlastTrackRenderer.createSVGNode('text', {
        class: 'blast-overflow-label',
        x: 10,
        y: svgHeight - 4,
        'font-size': 10,
      });
      overflowText.textContent = `+${overflowCount} more BLAST hit(s) in this region (increase Max Rows in track settings to view all)`;
      svg.appendChild(overflowText);
    }

    trackContent.appendChild(svg);
    return { height: svgHeight, rowCount: rows.length, overflowCount };
  }

  /**
   * Build an SVG path for a directional BLAST HSP arrow with capped head size
   * and clean flat edges when clipped by viewport boundaries.
   */
  static buildArrowPath(x, y, width, height, isForward, clippedLeft = false, clippedRight = false) {
    const style = BlastTrackRenderer.DEFAULT_STYLE;
    const midY = y + height / 2;

    if (width <= style.minGlyphWidth + 2) {
      if (isForward) {
        return `M ${x} ${y} L ${x + width} ${midY} L ${x} ${y + height} Z`;
      }
      return `M ${x + width} ${y} L ${x} ${midY} L ${x + width} ${y + height} Z`;
    }

    const head = Math.max(style.minArrowHead, Math.min(style.maxArrowHead, height * 0.65, width * 0.35));

    if (isForward) {
      if (clippedRight) {
        return `M ${x} ${y} L ${x + width} ${y} L ${x + width} ${y + height} L ${x} ${y + height} Z`;
      }
      return `M ${x} ${y} L ${x + width - head} ${y} L ${x + width} ${midY} L ${x + width - head} ${y + height} L ${x} ${y + height} Z`;
    }

    if (clippedLeft) {
      return `M ${x} ${y} L ${x + width} ${y} L ${x + width} ${y + height} L ${x} ${y + height} Z`;
    }
    return `M ${x + head} ${y} L ${x + width} ${y} L ${x + width} ${y + height} L ${x + head} ${y + height} L ${x} ${midY} Z`;
  }

  // ============================================================================
  // FLOATING HOVER TOOLTIP
  // ============================================================================

  static getOrCreateTooltip() {
    if (typeof document === 'undefined' || !document.body) return null;
    let tip = document.getElementById('blast-track-hover-tooltip');
    if (!tip) {
      tip = document.createElement('div');
      tip.id = 'blast-track-hover-tooltip';
      tip.className = 'blast-track-tooltip';
      tip.setAttribute('role', 'tooltip');
      tip.hidden = true;
      document.body.appendChild(tip);
    }
    return tip;
  }

  static showHoverTooltip(event, hit, colorInfo) {
    const tip = BlastTrackRenderer.getOrCreateTooltip();
    if (!tip) return;

    const escape = str =>
      String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const hspNote = hit.hsps.length > 1 ? ` · ${hit.hsps.length} HSPs` : '';
    const mmNote =
      hit.mismatches !== null || hit.gaps !== null
        ? `<div class="blast-tip-row"><span>Mismatches / Gaps</span><strong>${hit.mismatches ?? '—'} / ${hit.gaps ?? '—'}</strong></div>`
        : '';

    tip.innerHTML = `
      <div class="blast-tip-header">
        <span class="blast-tip-swatch" style="background:${colorInfo.fill}"></span>
        <strong class="blast-tip-acc">${escape(hit.accession)}</strong>
        <span class="blast-tip-strand">${hit.isForward ? '+ strand' : '− strand'}${hspNote}</span>
      </div>
      <div class="blast-tip-desc">${escape(hit.description)}</div>
      <div class="blast-tip-grid">
        <div class="blast-tip-row"><span>Bit Score</span><strong>${hit.bitScore.toFixed(1)}</strong></div>
        <div class="blast-tip-row"><span>E-value</span><strong>${escape(hit.evalueFormatted)}</strong></div>
        <div class="blast-tip-row"><span>Identity</span><strong>${escape(hit.identityFormatted)}</strong></div>
        <div class="blast-tip-row"><span>Coverage</span><strong>${escape(hit.coverageFormatted)}</strong></div>
        <div class="blast-tip-row"><span>Subject</span><strong>${hit.hitRange.from.toLocaleString()}–${hit.hitRange.to.toLocaleString()}</strong></div>
        <div class="blast-tip-row"><span>Query</span><strong>${hit.queryRange.from.toLocaleString()}–${hit.queryRange.to.toLocaleString()}</strong></div>
        ${mmNote}
      </div>
      <div class="blast-tip-hint">Click to inspect full alignment</div>
    `;

    tip.hidden = false;
    BlastTrackRenderer.positionHoverTooltip(event);
  }

  static positionHoverTooltip(event) {
    const tip = typeof document !== 'undefined' ? document.getElementById('blast-track-hover-tooltip') : null;
    if (!tip || tip.hidden || !event) return;

    const pad = 12;
    const vw = window.innerWidth || 1200;
    const vh = window.innerHeight || 800;
    const rect = tip.getBoundingClientRect();

    let left = event.clientX + pad;
    let top = event.clientY + pad;

    if (left + rect.width > vw - pad) {
      left = Math.max(pad, event.clientX - rect.width - pad);
    }
    if (top + rect.height > vh - pad) {
      top = Math.max(pad, event.clientY - rect.height - pad);
    }

    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }

  static hideHoverTooltip() {
    const tip = typeof document !== 'undefined' ? document.getElementById('blast-track-hover-tooltip') : null;
    if (tip) tip.hidden = true;
  }

  // ============================================================================
  // SIZING, RESIZE & VISIBILITY HELPERS
  // ============================================================================

  static createSVGNode(tag, attributes = {}) {
    const node = document.createElementNS(BlastTrackRenderer.SVG_NS, tag);
    Object.entries(attributes).forEach(([name, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        node.setAttribute(name, String(value));
      }
    });
    return node;
  }

  static getBlastTrackRenderableWidth(trackContent) {
    const mounted =
      typeof document !== 'undefined' ? document.querySelector?.('.blast-track .track-content') : null;
    const candidates = [
      trackContent?.getBoundingClientRect?.().width,
      trackContent?.offsetWidth,
      trackContent?.parentElement?.getBoundingClientRect?.().width,
      mounted?.getBoundingClientRect?.().width,
      typeof window !== 'undefined' ? window.innerWidth - 300 : 0,
    ];
    for (const width of candidates) {
      if (Number.isFinite(width) && width > 120) {
        return Math.floor(width);
      }
    }
    return 800;
  }

  static setBlastTrackHeight(trackContent, height) {
    trackContent.style.height = `${height}px`;
    trackContent.dataset.autoHeight = 'true';
  }

  static adoptBlastTrackContent(mountedContent, freshContent) {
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

  /**
   * Toggle the visibility of the BLAST Results track
   * @param {boolean} visible - Whether to show or hide the track
   */
  static toggleBlastTrack(trackRenderer, visible) {
    if (!trackRenderer.genomeBrowser.blastManager || !trackRenderer.genomeBrowser.blastManager.searchResults) {
      if (typeof trackRenderer.genomeBrowser.showNotification === 'function') {
        trackRenderer.genomeBrowser.showNotification('No BLAST results to display', 'warning');
      } else {
        trackRenderer.genomeBrowser.updateStatus('No BLAST results to display', 'warning');
      }
      return;
    }

    const blastTrack = document.querySelector('.blast-track');

    if (visible) {
      if (blastTrack) {
        blastTrack.style.display = 'block';
      }
      trackRenderer.genomeBrowser.updateStatus('Showing BLAST Results track');
      if (trackRenderer.genomeBrowser.visibleTracks && !trackRenderer.genomeBrowser.visibleTracks.has('blast')) {
        trackRenderer.genomeBrowser.visibleTracks.add('blast');
      }
    } else {
      if (blastTrack) {
        blastTrack.style.display = 'none';
      }
      trackRenderer.genomeBrowser.updateStatus('Hiding BLAST Results track');
      if (trackRenderer.genomeBrowser.visibleTracks && trackRenderer.genomeBrowser.visibleTracks.has('blast')) {
        trackRenderer.genomeBrowser.visibleTracks.delete('blast');
      }
    }

    trackRenderer.refreshCurrentView();
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = BlastTrackRenderer;
} else {
  window.BlastTrackRenderer = BlastTrackRenderer;
}

/**
 * TrackRenderer - Handles all track creation and visualization
 * Optimized with improved function calling structure and workflow
 */
class TrackRenderer {
  constructor(genomeBrowser) {
    this.genomeBrowser = genomeBrowser;

    // Canvas renderers for high-performance tracks
    this.canvasRenderers = new Map();

    // Canvas renderers backing the Feature Glyph Legend previews (destroyed
    // when the legend closes or is rebuilt)
    this.glyphLegendRenderers = [];

    // Track configuration for consistent styling and behavior
    this.trackConfig = {
      genes: {
        defaultHeight: '120px',
        header: 'Genes & Features',
        className: 'gene-track',
        requiresData: true,
        dataSource: 'currentAnnotations',
      },
      sequence: {
        defaultHeight: '30px',
        header: 'Bottom Sequence Panel',
        className: 'sequence-track',
        requiresData: true,
        dataSource: 'currentSequence',
      },
      sequenceLine: {
        defaultHeight: '30px',
        header: 'Single-line Sequence',
        className: 'sequence-line-track',
        requiresData: true,
        dataSource: 'currentSequence',
      },
      gc: {
        defaultHeight: '140px',
        header: 'GC Content & Skew',
        className: 'gc-track',
        requiresData: true,
        dataSource: 'currentSequence',
      },
      variants: {
        defaultHeight: '60px',
        header: 'VCF Variants',
        className: 'variant-track',
        requiresData: false,
        dataSource: 'currentVariants',
      },
      reads: {
        defaultHeight: '80px',
        header: 'Aligned Reads',
        className: 'reads-track',
        requiresData: false,
        dataSource: 'readsManager',
      },
      proteins: {
        defaultHeight: '80px',
        header: 'Proteins',
        className: 'protein-track',
        requiresData: true,
        dataSource: 'currentAnnotations',
      },
      primers: {
        defaultHeight: '80px',
        header: 'Primers',
        className: 'primer-track',
        requiresData: false,
        dataSource: 'currentAnnotations',
      },
      wigTracks: {
        defaultHeight: '120px',
        header: 'WIG Tracks',
        className: 'wig-track',
        requiresData: false,
        dataSource: 'currentWIGTracks',
      },
      actions: {
        defaultHeight: '120px',
        header: 'Sequence Edits',
        className: 'actions-track',
        requiresData: false,
        dataSource: 'actionManager',
        actionHeight: 10, // Default action element height in pixels
      },
      blast: {
        defaultHeight: '100px',
        header: 'BLAST Results',
        className: 'blast-track',
        requiresData: false,
        dataSource: 'blastResults',
      },
    };

    // Track header visibility state - survives track recreation
    this.headerStates = new Map();

    // UI Element visibility states - persists across navigation
    this.elementVisibilityStates = {
      genesRuler: true,
      wigManagement: true,
      readsCoverage: true,
      readsReference: true,
      readsReads: true,
    };

    // Track settings storage
    this.trackSettings = {};

    // Common styles for reuse
    this.commonStyles = {
      noDataMessage: `
                position: absolute;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                color: #666;
                font-style: italic;
                font-size: 12px;
            `,
      statsElement: `
                position: absolute;
                top: 5px;
                right: 10px;
                background: rgba(255,255,255,0.9);
                padding: 2px 6px;
                border-radius: 3px;
                font-size: 10px;
                color: #666;
                border: 1px solid #ddd;
            `,
    };
  }

  // ============================================================================
  // CORE TRACK CREATION METHODS
  // ============================================================================

  /**
   * Generic track factory method - reduces code duplication
   */
  createTrackBase(trackType, chromosome) {
    const config = this.trackConfig[trackType];
    if (!config) {
      throw new Error(`Unknown track type: ${trackType}`);
    }

    const track = document.createElement('div');
    track.className = config.className;
    track.dataset.trackType = trackType;

    const trackHeader = this.createTrackHeader(config.header, trackType);
    track.appendChild(trackHeader);

    const trackContent = this.createTrackContent(config.defaultHeight, chromosome);
    track.appendChild(trackContent);

    return { track, trackContent, config };
  }

  /**
   * Create standardized track header
   */
  createTrackHeader(title, trackType, fileId = null, isRenameable = false) {
    const trackHeader = document.createElement('div');
    trackHeader.className = 'track-header';

    // Store fileId for later reference
    if (fileId) {
      trackHeader.dataset.fileId = fileId;
    }

    const titleElement = document.createElement('span');
    titleElement.className = 'track-title';
    titleElement.textContent = title;

    if (isRenameable && fileId) {
      // Create editable title for file-specific tracks
      titleElement.style.cursor = 'pointer';
      titleElement.title = 'Click to rename';
      titleElement.setAttribute('data-i18n-copy-attrs', 'title');

      titleElement.addEventListener('click', e => {
        e.stopPropagation();
        this.makeTrackTitleEditable(titleElement, fileId);
      });
    } else if (!fileId) {
      window.i18nManager?.bindMessage(titleElement, title);
    }

    trackHeader.appendChild(titleElement);

    // Add sampling percentage control for reads track
    if (trackType === 'reads') {
      const samplingContainer = document.createElement('div');
      samplingContainer.className = 'track-sampling-control';
      samplingContainer.style.cssText = `
                display: inline-flex;
                align-items: center;
                margin-left: 15px;
                gap: 5px;
                font-size: 12px;
                color: #666;
            `;

      const samplingLabel = document.createElement('span');
      samplingLabel.textContent = 'Sample:';
      samplingLabel.style.cssText = 'font-size: 11px; color: #888;';

      const samplingInput = document.createElement('select');
      samplingInput.className = 'track-sampling-input';
      samplingInput.title = 'Choose the percentage of aligned reads to display';
      samplingInput.setAttribute('aria-label', 'Aligned reads sampling percentage');
      samplingLabel.setAttribute('data-i18n-copy', '');
      samplingInput.setAttribute('data-i18n-copy-attrs', 'title aria-label');
      samplingInput.style.cssText = `
                width: 60px;
                height: 20px;
                padding: 1px 2px;
                border: 1px solid #ddd;
                border-radius: 3px;
                font-size: 11px;
                background: white;
                cursor: pointer;
            `;

      // Get current sampling percentage from settings (instance-specific if fileId exists)
      const currentSettings = this.getTrackSettings('reads', fileId);
      const currentPct = currentSettings.samplingPercentage || 20;

      const presets = [1, 2, 5, 10, 20, 30, 50, 75, 100];
      presets.forEach(preset => {
        const option = document.createElement('option');
        option.value = preset;
        option.textContent = preset + '%';
        if (preset === currentPct) {
          option.selected = true;
        }
        samplingInput.appendChild(option);
      });

      // If current percentage is not in preset list, add it as a custom option
      if (!presets.includes(currentPct)) {
        const customOption = document.createElement('option');
        customOption.value = currentPct;
        customOption.textContent = currentPct + '%';
        customOption.selected = true;
        samplingInput.insertBefore(customOption, samplingInput.firstChild);
      }

      // Handle selection change
      samplingInput.addEventListener('change', e => {
        const percentage = parseInt(e.target.value);
        if (!isNaN(percentage)) {
          this.updateSamplingPercentage(percentage, fileId);
        }
      });

      samplingContainer.appendChild(samplingLabel);
      samplingContainer.appendChild(samplingInput);
      trackHeader.appendChild(samplingContainer);

      // --- Add toggle buttons for Reads track components ---
      const readsTogglesContainer = document.createElement('div');
      readsTogglesContainer.className = 'track-reads-toggles';
      readsTogglesContainer.style.cssText = `display: inline-flex; align-items: center; margin-left: 15px; gap: 4px;`;

      const coverageBtn = this.createReadsToggleButton('chart-area', 'Coverage', 'readsCoverage', fileId);
      readsTogglesContainer.appendChild(coverageBtn);

      const referenceBtn = this.createReadsToggleButton('dna', 'Reference', 'readsReference', fileId);
      readsTogglesContainer.appendChild(referenceBtn);

      const readsBtn = this.createReadsToggleButton('align-left', 'Reads', 'readsReads', fileId);
      readsTogglesContainer.appendChild(readsBtn);

      trackHeader.appendChild(readsTogglesContainer);
    }

    // Create buttons container
    const buttonsContainer = document.createElement('div');
    buttonsContainer.className = 'track-buttons';

    // ============================================================
    // BUTTON ORDER (optimized for usability):
    // 1. View/Info buttons (gallery, layout, ruler) - leftmost
    // 2. Action buttons (selection, settings)
    // 3. Control buttons (lock, hide header)
    // 4. Close/Hide button - rightmost (standard UI pattern)
    // ============================================================

    // === GROUP 1: View/Info buttons (track-specific, leftmost) ===

    // Add gallery button for Genes & Features track
    if (trackType === 'genes') {
      const galleryBtn = document.createElement('button');
      galleryBtn.className = 'track-btn track-gallery-btn';
      galleryBtn.innerHTML = '<i class="fas fa-images"></i>';
      this.setTrackControlHint(galleryBtn, 'Open the feature glyph legend');
      galleryBtn.addEventListener('click', e => {
        e.stopPropagation();
        this.openFeatureGlyphLegend();
      });
      buttonsContainer.appendChild(galleryBtn);

      // Add layout mode toggle button
      const layoutBtn = document.createElement('button');
      layoutBtn.className = 'track-btn track-layout-btn';
      // Set initial icon/tooltip based on current settings (handles all three modes)
      const currentLayout = this.normalizeLayoutMode(this.getTrackSettings('genes').layoutMode);
      this.updateLayoutButtonAppearance(layoutBtn, currentLayout);

      layoutBtn.addEventListener('click', e => {
        e.stopPropagation();
        this.toggleTrackLayout(trackType, layoutBtn);
      });
      buttonsContainer.appendChild(layoutBtn);

      // The detailed (secondary) ruler is now a standalone bar shared by all
      // tracks. Its visibility follows the ruler display mode on the genome
      // navigation bar — see GenomeNavigationBar.setRulerDisplayMode.

      // Add circular mode toggle button
      const circularBtn = document.createElement('button');
      circularBtn.className = 'track-btn track-circular-btn';
      const isCircular = this.getTrackSettings('genes').circularMode || false;
      circularBtn.innerHTML = isCircular
        ? '<i class="fas fa-circle-notch"></i>'
        : '<i class="fas fa-long-arrow-alt-right"></i>';
      this.setTrackControlHint(
        circularBtn,
        isCircular
          ? 'Circular mode is on. Click to disable wraparound navigation.'
          : 'Circular mode is off. Click to enable wraparound navigation.'
      );
      if (isCircular) {
        circularBtn.classList.add('active');
      }

      circularBtn.addEventListener('click', e => {
        e.stopPropagation();
        this.toggleCircularMode(circularBtn);
      });
      buttonsContainer.appendChild(circularBtn);
    }

    // Add WIG Track Management toggle button
    if (trackType === 'wigTracks') {
      const wiggleBtn = document.createElement('button');
      wiggleBtn.className = 'track-btn track-wiggle-btn';
      wiggleBtn.innerHTML = '<i class="fas fa-sliders-h"></i>';
      this.setTrackControlHint(wiggleBtn, 'Hide WIG track management controls');

      // Set initial state based on persistent storage
      if (!this.elementVisibilityStates.wigManagement) {
        wiggleBtn.classList.add('active');
        wiggleBtn.style.color = '#ccc';
        this.setTrackControlHint(wiggleBtn, 'Show WIG track management controls');
      }

      wiggleBtn.addEventListener('click', e => {
        e.stopPropagation();

        // Find the management header
        const trackElement = trackHeader.parentElement;
        const managementHeader = trackElement.querySelector('.wig-management-header');

        // Toggle state
        this.elementVisibilityStates.wigManagement = !this.elementVisibilityStates.wigManagement;

        if (managementHeader) {
          if (this.elementVisibilityStates.wigManagement) {
            managementHeader.style.display = 'block';
            wiggleBtn.classList.remove('active');
            wiggleBtn.style.color = '';
          } else {
            managementHeader.style.display = 'none';
            wiggleBtn.classList.add('active');
            wiggleBtn.style.color = '#ccc';
          }

          this.setTrackControlHint(
            wiggleBtn,
            this.elementVisibilityStates.wigManagement
              ? 'Hide WIG track management controls'
              : 'Show WIG track management controls'
          );
        }
      });
      buttonsContainer.appendChild(wiggleBtn);
    }

    // === GROUP 2: Action buttons ===

    // The ruler selection-mode toggle now lives on the standalone coordinate
    // ruler bar itself — see createCoordinateRulerBar.

    // Base composition button — reads tracks only (single, multi-BAM, legacy).
    if (trackType === 'reads') {
      const baseCompBtn = document.createElement('button');
      baseCompBtn.className = 'track-btn track-base-composition-btn';
      baseCompBtn.innerHTML = '<i class="fas fa-chart-column"></i>';
      this.setTrackControlHint(baseCompBtn, 'Analyze base composition at a selected position');
      baseCompBtn.addEventListener('click', e => {
        e.stopPropagation();
        this.genomeBrowser.baseCompositionAnalyzer?.open({ fileId, chromosome: this.genomeBrowser.currentChromosome });
      });
      buttonsContainer.appendChild(baseCompBtn);
    }

    // Settings button
    const settingsBtn = document.createElement('button');
    settingsBtn.className = 'track-btn track-settings-btn';
    settingsBtn.innerHTML = '<i class="fas fa-cog"></i>';
    this.setTrackControlHint(settingsBtn, 'Open track settings');
    settingsBtn.addEventListener('click', e => {
      e.stopPropagation();
      this.openTrackSettings(trackType, fileId);
    });
    buttonsContainer.appendChild(settingsBtn);

    // === GROUP 3: Control buttons ===

    // Toggle controls button
    const toggleBtn = document.createElement('button');
    toggleBtn.className = 'track-btn track-toggle-btn';
    toggleBtn.innerHTML = '<i class="fas fa-lock-open"></i>';
    this.setTrackControlHint(toggleBtn, 'Lock track controls');
    toggleBtn.dataset.locked = 'false';
    toggleBtn.addEventListener('click', e => {
      e.stopPropagation();
      console.log('Toggle button clicked for track:', trackType);
      try {
        this.toggleTrackControls(trackType, toggleBtn);
      } catch (error) {
        console.error('Error in toggleTrackControls:', error);
      }
    });
    buttonsContainer.appendChild(toggleBtn);

    // Hide header button
    const hideHeaderBtn = document.createElement('button');
    hideHeaderBtn.className = 'track-btn track-hide-header-btn';
    hideHeaderBtn.innerHTML = '<i class="fas fa-minus"></i>';
    this.setTrackControlHint(hideHeaderBtn, 'Minimize the track header');
    hideHeaderBtn.addEventListener('click', e => {
      e.stopPropagation();
      this.toggleTrackHeader(trackType, hideHeaderBtn);
    });
    buttonsContainer.appendChild(hideHeaderBtn);

    // === GROUP 4: Close/Hide button (rightmost - standard UI pattern) ===

    const closeBtn = document.createElement('button');
    closeBtn.className = 'track-btn track-close-btn';

    if (fileId) {
      // File-specific track - show remove icon and update functionality
      closeBtn.innerHTML = '<i class="fas fa-times"></i>';
      this.setTrackControlHint(closeBtn, 'Remove track: {{name}}', { name: title });
      closeBtn.addEventListener('click', e => {
        e.stopPropagation();
        this.removeFileTrack(fileId, trackType);
      });
    } else {
      // Regular track - show hide icon
      closeBtn.innerHTML = '<i class="fas fa-eye-slash"></i>';
      this.setTrackControlHint(closeBtn, 'Hide this track');
      closeBtn.addEventListener('click', e => {
        e.stopPropagation();
        this.closeTrack(trackType);
      });
    }
    buttonsContainer.appendChild(closeBtn);

    trackHeader.appendChild(buttonsContainer);
    window.i18nManager?.updateDOM(trackHeader);
    return trackHeader;
  }

  setTrackControlHint(control, hint, values = {}) {
    if (!control || !hint) return;
    const i18n = window.i18nManager;
    const fallback = i18n ? '' : hint.replace('{{name}}', () => values.name ?? '{{name}}');
    for (const attribute of ['title', 'data-tooltip', 'aria-label']) {
      if (i18n) i18n.bindMessage(control, hint, values, attribute);
      else control.setAttribute(attribute, fallback);
    }
  }

  /**
   * Create standardized track content container
   */
  createTrackContent(height, chromosome) {
    const trackContent = document.createElement('div');
    trackContent.className = 'track-content';
    trackContent.style.height = height;

    // Add draggable functionality
    this.genomeBrowser.makeDraggable(trackContent, chromosome);

    return trackContent;
  }

  /**
   * Create standardized no-data message
   */
  createNoDataMessage(message, className = 'no-data-message') {
    const noDataMsg = document.createElement('div');
    noDataMsg.className = className;
    noDataMsg.textContent = message;
    window.i18nManager?.bindMessage(noDataMsg, message);
    noDataMsg.style.cssText = this.commonStyles.noDataMessage;
    return noDataMsg;
  }

  /**
   * Create standardized statistics element
   */
  createStatsElement(text, className = 'track-stats', additionalStyles = '') {
    const statsElement = document.createElement('div');
    statsElement.className = className;
    statsElement.style.cssText = this.commonStyles.statsElement + additionalStyles;
    statsElement.textContent = text;
    return statsElement;
  }

  /**
   * Get current viewport data for consistent access
   */
  getCurrentViewport() {
    if (this.genomeBrowser && this.genomeBrowser.currentPosition) {
      const start = this.genomeBrowser.currentPosition.start || 0;
      const end = this.genomeBrowser.currentPosition.end || 1000;

      // Ensure start and end are valid numbers
      const validStart = typeof start === 'number' && !isNaN(start) ? start : 0;
      const validEnd = typeof end === 'number' && !isNaN(end) ? end : 1000;

      // Ensure end is greater than start
      const finalEnd = validEnd > validStart ? validEnd : validStart + 1000;

      return {
        start: validStart,
        end: finalEnd,
        range: finalEnd - validStart,
      };
    }
    // Fallback if genome browser is not available
    return { start: 0, end: 1000, range: 1000 };
  }

  /**
   * Circular browsing is configured from the Genes & Features track, but the
   * viewport is shared by every track. Treat it as a global coordinate mode.
   */
  isCircularModeEnabled(settings = null) {
    const genesSettings = this.getTrackSettings('genes');

    return Boolean(
      settings?.circularMode || genesSettings?.circularMode || this.genomeBrowser?.navigationManager?.circularMode
    );
  }

  getSequenceLength(chromosome = null) {
    const currentChr =
      chromosome || document.getElementById('chromosomeSelect')?.value || this.genomeBrowser?.currentChromosome;
    const sequence = this.genomeBrowser?.currentSequence;
    const chromosomeSequence = typeof sequence === 'object' && currentChr ? sequence[currentChr] : sequence;
    return typeof chromosomeSequence === 'string' ? chromosomeSequence.length : 0;
  }

  normalizeCircularPosition(position, sequenceLength) {
    if (!sequenceLength || sequenceLength <= 0) return position;
    return ((position % sequenceLength) + sequenceLength) % sequenceLength;
  }

  /**
   * Convert a selected display-space interval into the public 1-based,
   * inclusive selection model used by features, actions, and UI forms.
   */
  createManualSelectionFromDisplayRange(start, end, source, chromosome = null) {
    const selectedChromosome = chromosome || this.genomeBrowser.currentChromosome;
    const displayStart = Math.min(start, end);
    const displayEnd = Math.max(start, end);
    const sequenceLength = this.getSequenceLength(selectedChromosome);
    const circular = this.isCircularModeEnabled() && sequenceLength > 0;

    const sourceSegments = circular
      ? this.getViewportSegments({ start: displayStart, end: displayEnd + 1 }, selectedChromosome)
      : [{ sourceStart: displayStart, sourceEnd: displayEnd + 1 }];
    const segments = sourceSegments.map(segment => ({
      start: segment.sourceStart + 1,
      end: segment.sourceEnd,
    }));
    const selectionLength = segments.reduce((sum, segment) => sum + segment.end - segment.start + 1, 0);

    return {
      chromosome: selectedChromosome,
      start: segments[0].start,
      end: segments[segments.length - 1].end,
      active: true,
      coordinateSystem: 'one-based-inclusive',
      source,
      length: selectionLength,
      wrapsOrigin: segments.length > 1,
      segments,
    };
  }

  formatManualSelectionRange(selection) {
    const segments = selection.segments?.length ? selection.segments : [{ start: selection.start, end: selection.end }];
    return segments.map(segment => `${segment.start.toLocaleString()}-${segment.end.toLocaleString()}`).join(' / ');
  }

  /**
   * Split a display viewport into source-coordinate intervals. For a circular
   * viewport such as 950-1050 on a 1000 bp sequence, this returns
   * 950-1000 and 0-50 while preserving their display-space offsets.
   */
  getViewportSegments(viewport, chromosome = null) {
    const sequenceLength = this.getSequenceLength(chromosome);
    const range = viewport.end - viewport.start;

    if (!this.isCircularModeEnabled() || sequenceLength <= 0 || range <= 0) {
      return [
        {
          sourceStart: viewport.start,
          sourceEnd: viewport.end,
          displayStart: viewport.start,
          displayEnd: viewport.end,
        },
      ];
    }

    const segments = [];
    let cursor = viewport.start;
    const maxSegments = Math.min(Math.ceil(range / sequenceLength) + 2, 20);

    while (cursor < viewport.end && segments.length < maxSegments) {
      const sourceStart = this.normalizeCircularPosition(cursor, sequenceLength);
      const basesToBoundary = sourceStart === 0 ? sequenceLength : sequenceLength - sourceStart;
      const displayEnd = Math.min(viewport.end, cursor + basesToBoundary);
      const sourceEnd = sourceStart + (displayEnd - cursor);

      segments.push({
        sourceStart,
        sourceEnd,
        displayStart: cursor,
        displayEnd,
      });

      cursor = displayEnd;
    }

    return segments;
  }

  getWrappedSequence(sequence, start, end, chromosome = null) {
    if (typeof sequence !== 'string' || sequence.length === 0 || end <= start) return '';

    if (!this.isCircularModeEnabled() || sequence.length === 0) {
      const startIndex = Math.max(0, start);
      const endIndex = Math.min(sequence.length, end);
      return sequence.substring(startIndex, endIndex);
    }

    const segments = this.getViewportSegments({ start, end }, chromosome);
    return segments
      .map(segment => sequence.substring(segment.sourceStart, Math.min(segment.sourceEnd, sequence.length)))
      .join('');
  }

  getCircularFeatureViewport(viewport, chromosome = null) {
    if (!this.isCircularModeEnabled()) return null;
    const sequenceLength = this.getSequenceLength(chromosome);
    if (sequenceLength <= 0) return null;
    return { sequenceLength, segments: this.getViewportSegments(viewport, chromosome) };
  }

  overlapsLinearViewport(start, end, viewport, includeZeroLength = true) {
    if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
    return includeZeroLength
      ? start <= viewport.end && end >= viewport.start
      : start < viewport.end && end > viewport.start;
  }

  getFeatureDisplaySegments(feature, viewport, options = {}, circularViewport = undefined) {
    const startKey = options.startKey || 'start';
    const endKey = options.endKey || 'end';
    const includeZeroLength = options.includeZeroLength !== false;

    const rawStart = Number(feature?.[startKey]);
    const rawEnd = Number(feature?.[endKey]);
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) return [];

    if (circularViewport === undefined) {
      circularViewport = this.getCircularFeatureViewport(viewport, options.chromosome);
    }
    if (!circularViewport) {
      return this.overlapsLinearViewport(rawStart, rawEnd, viewport, includeZeroLength) ? [feature] : [];
    }

    const { sequenceLength, segments: viewportSegments } = circularViewport;
    const sourceIntervals =
      rawStart <= rawEnd
        ? [{ start: rawStart, end: rawEnd }]
        : [
            { start: rawStart, end: sequenceLength },
            { start: 0, end: rawEnd },
          ];

    const displaySegments = [];
    viewportSegments.forEach(viewportSegment => {
      sourceIntervals.forEach(sourceInterval => {
        const overlapStart = Math.max(sourceInterval.start, viewportSegment.sourceStart);
        const overlapEnd = Math.min(sourceInterval.end, viewportSegment.sourceEnd);
        const overlaps = includeZeroLength ? overlapStart <= overlapEnd : overlapStart < overlapEnd;

        if (!overlaps) return;

        const displayStart = viewportSegment.displayStart + (overlapStart - viewportSegment.sourceStart);
        let displayEnd = viewportSegment.displayStart + (overlapEnd - viewportSegment.sourceStart);

        if (includeZeroLength && displayEnd === displayStart) {
          displayEnd = displayStart + 1;
        }

        displaySegments.push({
          ...feature,
          [startKey]: displayStart,
          [endKey]: displayEnd,
          _sourceStart: rawStart,
          _sourceEnd: rawEnd,
          _circularDisplaySegment: true,
        });
      });
    });

    return displaySegments;
  }

  getFeatureRangeDisplaySegments(start, end, viewport, options = {}) {
    return this.getFeatureDisplaySegments({ start, end }, viewport, options);
  }

  adjustReadForViewportSegment(read, viewportSegment) {
    if (!read) return null;

    const readStart0Based = Number(read.start) - 1;
    const readEnd0Based = Number(read.end);
    if (!Number.isFinite(readStart0Based) || !Number.isFinite(readEnd0Based)) return null;

    const overlapStart = Math.max(readStart0Based, viewportSegment.sourceStart);
    const overlapEnd = Math.min(readEnd0Based, viewportSegment.sourceEnd);
    if (overlapEnd <= overlapStart) return null;

    const displayOffset = viewportSegment.displayStart - viewportSegment.sourceStart;
    const adjustedRead = {
      ...read,
      start: read.start + displayOffset,
      end: read.end + displayOffset,
      _sourceStart: read.start,
      _sourceEnd: read.end,
      _circularDisplaySegment: displayOffset !== 0,
    };

    if (Array.isArray(read.mutations)) {
      adjustedRead.mutations = read.mutations.map(mutation => ({
        ...mutation,
        position: typeof mutation.position === 'number' ? mutation.position + displayOffset : mutation.position,
      }));
    }

    return adjustedRead;
  }

  async getReadsForViewport(chromosome, viewport, settings = {}, bamFile = null, signal) {
    viewport = { ...viewport, start: Math.floor(viewport.start), end: Math.ceil(viewport.end) };
    const sequenceLength = this.getSequenceLength(chromosome);

    const samSettings = (offset = 0) => ({
      ...settings,
      viewportCoordinates: true,
      depthViewport: settings.depthRequested ? { start: viewport.start, end: viewport.end, offset } : undefined,
    });

    if (!this.isCircularModeEnabled() || sequenceLength <= 0) {
      if (bamFile?.reader) {
        const bamStart = Math.max(0, viewport.start);
        const bamEnd = Math.max(bamStart + 1, viewport.end);
        return await bamFile.reader.getRecordsForRange(chromosome, bamStart, bamEnd, settings, signal);
      }

      return await this.genomeBrowser.readsManager.getReadsForRegion(
        chromosome,
        viewport.start,
        viewport.end,
        samSettings(),
        signal
      );
    }

    const reads = [];
    let samTotalRecords = 0;
    let samRetainedRecords = 0;
    let samTruncated = false;
    const segments = this.getViewportSegments(viewport, chromosome);

    for (const segment of segments) {
      const sourceStart = Math.max(0, Math.floor(segment.sourceStart));
      const sourceEnd = Math.min(sequenceLength, Math.ceil(segment.sourceEnd));
      if (sourceEnd <= sourceStart) continue;

      let segmentReads;
      if (bamFile?.reader) {
        segmentReads = await bamFile.reader.getRecordsForRange(chromosome, sourceStart, sourceEnd, settings, signal);
      } else {
        segmentReads = await this.genomeBrowser.readsManager.getReadsForRegion(
          chromosome,
          sourceStart,
          sourceEnd,
          samSettings(segment.displayStart - segment.sourceStart),
          signal
        );
      }

      const sourceInfo = segmentReads._sourceSamplingInfo;
      if (bamFile?.reader) {
        if (sourceInfo) reads._sourceSamplingInfo = sourceInfo;
      } else {
        samTotalRecords += sourceInfo?.totalRecords ?? segmentReads.length;
        samRetainedRecords += sourceInfo?.sampledRecords ?? segmentReads.length;
        samTruncated ||= sourceInfo?.truncated === true;
      }
      if (segmentReads._alignmentDepth) {
        if (!reads._alignmentDepth) {
          reads._alignmentDepth = {
            binSize: segmentReads._alignmentDepth.binSize,
            alignedBases: segmentReads._alignmentDepth.alignedBases.slice(),
          };
        } else {
          segmentReads._alignmentDepth.alignedBases.forEach((count, index) => {
            reads._alignmentDepth.alignedBases[index] += count;
          });
        }
      }
      segmentReads.forEach(read => {
        const adjustedRead = this.adjustReadForViewportSegment(read, segment);
        if (adjustedRead) reads.push(adjustedRead);
      });
    }

    if (samTruncated) {
      reads._sourceSamplingInfo = {
        totalRecords: samTotalRecords,
        sampledRecords: samRetainedRecords,
        truncated: true,
      };
    }
    return reads;
  }

  getAlignmentCoverageRenderer() {
    if (!this.alignmentCoverageRenderer) {
      const CoverageRenderer =
        typeof module !== 'undefined' && module.exports
          ? require('./AlignmentCoverageRenderer')
          : window.AlignmentCoverageRenderer;
      this.alignmentCoverageRenderer = new CoverageRenderer(this);
    }
    return this.alignmentCoverageRenderer;
  }

  getBamDepthForViewport(...args) {
    return this.getAlignmentCoverageRenderer().getBamDepthForViewport(...args);
  }

  createCoverageVisualization(...args) {
    return this.getAlignmentCoverageRenderer().createCoverageVisualization(...args);
  }

  calculateCoverage(...args) {
    return this.getAlignmentCoverageRenderer().calculateCoverage(...args);
  }

  /**
   * Save header visibility state before track recreation
   */
  saveHeaderStates() {
    const container = document.getElementById('genomeViewer');
    if (!container) return;

    const existingTracks = container.querySelectorAll('[class*="-track"]');
    existingTracks.forEach(track => {
      const trackHeader = track.querySelector('.track-header');
      if (trackHeader) {
        // Determine track type from class name
        let trackType = null;
        for (const className of track.classList) {
          if (className.endsWith('-track')) {
            trackType = className.replace('-track', '');

            // Map specific track class names to track types
            const typeMapping = {
              gene: 'genes',
              variant: 'variants',
              wig: 'wigTracks',
              'sequence-line': 'sequence-line', // Ensure consistency for sequence-line track
            };
            trackType = typeMapping[trackType] || trackType;
            break;
          }
        }

        if (trackType) {
          const isHidden = trackHeader.style.display === 'none';
          this.headerStates.set(trackType, isHidden);
          console.log(`Saved header state for ${trackType}: ${isHidden ? 'hidden' : 'visible'}`);
        }
      }
    });
  }

  /**
   * Restore header visibility state after track recreation
   */
  restoreHeaderState(trackElement, trackType) {
    // Update sampling input value for reads track
    if (trackType === 'reads') {
      this.updateSamplingInputValue(trackElement);
    }

    if (!this.headerStates.has(trackType)) {
      console.log(`🔧 [TrackRenderer] No saved header state found for track type: ${trackType}`);
      return;
    }

    const shouldBeHidden = this.headerStates.get(trackType);
    console.log(`🔧 [TrackRenderer] Restoring header state for ${trackType}: ${shouldBeHidden ? 'hidden' : 'visible'}`);
    if (!shouldBeHidden) return; // If not hidden, no need to restore

    const trackHeader = trackElement.querySelector('.track-header');
    const hideHeaderBtn = trackHeader?.querySelector('.track-hide-header-btn');

    if (trackHeader && hideHeaderBtn) {
      // Hide the header
      trackHeader.style.display = 'none';
      hideHeaderBtn.innerHTML = '<i class="fas fa-plus"></i>';
      this.setTrackControlHint(hideHeaderBtn, 'Show the track header');

      // Add floating button
      this.createFloatingHeaderButton(trackElement, trackType);

      // Adjust track content
      const trackContent = trackElement.querySelector('.track-content');
      if (trackContent) {
        trackContent.style.marginTop = '5px';
      }

      console.log(`Restored hidden header state for ${trackType}`);
    }
  }

  /**
   * Update sampling input value to match current settings
   */
  updateSamplingInputValue(trackElement) {
    const samplingInput = trackElement.querySelector('.track-sampling-input');
    if (samplingInput) {
      // When the input is disabled, the reads count is below the sampling threshold and
      // updateSamplingDisplayBasedOnReadsCount() has locked the display to 100%. Do not
      // override that with the stored percentage, otherwise the dropdown would show e.g.
      // 20% while greyed out. restoreHeaderState() runs after the threshold check during a
      // full track rebuild, so this guard keeps the 100% display authoritative.
      if (samplingInput.disabled) return;

      const currentSettings = this.getTrackSettings('reads');
      const currentPercentage = currentSettings.samplingPercentage || 20;
      if (parseInt(samplingInput.value) !== currentPercentage) {
        if (samplingInput.tagName === 'SELECT') {
          this.syncSamplingHeaderUI(currentPercentage, trackElement);
        } else {
          samplingInput.value = currentPercentage;
        }
        console.log(`🎲 Updated sampling input value to ${currentPercentage}%`);
      }
    }
  }

  /**
   * Update sampling display based on whether sampling was applied
   * When sampling is not applied (reads below threshold), show 100%
   * @param {number} readsCount - The number of reads displayed
   * @param {boolean} isSampled - Whether sampling was applied (has _samplingInfo)
   * @param {HTMLElement} [trackElement=null] - The reads track being built. During a full
   *   track rebuild (zoom buttons / ruler navigation) the new track is not yet attached to
   *   the DOM, so callers must pass it explicitly. When omitted (in-place content updates
   *   such as mouse-wheel zoom), the already-mounted track is located via the DOM.
   */
  updateSamplingDisplayBasedOnReadsCount(readsCount, isSampled, trackElement = null) {
    const currentSettings = this.getTrackSettings('reads');

    // Get the sampling control elements
    const readsTrack = trackElement || document.querySelector('.reads-track');
    if (!readsTrack) return;

    const trackHeader = readsTrack.querySelector('.track-header');
    if (!trackHeader) return;

    const samplingLabel = trackHeader.querySelector('.track-sampling-control span:first-child');
    const samplingInput = trackHeader.querySelector('.track-sampling-input');

    if (!isSampled) {
      // Sampling was NOT applied (reads count <= threshold) - show 100% and disable controls
      console.log(`🎲 [TrackRenderer] Reads count (${readsCount}) is below threshold, showing 100%`);
      if (samplingLabel) {
        samplingLabel.textContent = 'Sample:';
        samplingLabel.style.color = '#888';
      }
      if (samplingInput) {
        samplingInput.value = 100;
        samplingInput.disabled = true;
        samplingInput.style.background = '#f0f0f0';
        samplingInput.style.cursor = 'not-allowed';
      }

      // Update select to show 100% as active
      this.syncSamplingHeaderUI(100, readsTrack);
    } else {
      // Sampling WAS applied (reads count > threshold) - enable controls and show actual percentage
      console.log(`🎲 [TrackRenderer] Sampling applied, showing ${currentSettings.samplingPercentage || 20}%`);
      if (samplingLabel) {
        samplingLabel.textContent = 'Sample:';
        samplingLabel.style.color = '#888';
      }
      if (samplingInput) {
        // Set value via syncSamplingHeaderUI to handle custom values
        this.syncSamplingHeaderUI(currentSettings.samplingPercentage || 20, readsTrack);
        samplingInput.disabled = false;
        samplingInput.style.background = 'white';
        samplingInput.style.cursor = 'pointer';
      }
    }
  }

  /**
   * Filter features by current viewport with validation
   */
  filterFeaturesByViewport(features, viewport) {
    if (!Array.isArray(features)) return [];

    const circularViewport = this.getCircularFeatureViewport(viewport);
    if (!circularViewport) {
      return features.filter(
        feature => feature && this.overlapsLinearViewport(Number(feature.start), Number(feature.end), viewport)
      );
    }

    const options = {};
    return features.flatMap(feature =>
      feature ? this.getFeatureDisplaySegments(feature, viewport, options, circularViewport) : []
    );
  }

  // ============================================================================
  // SPECIFIC TRACK IMPLEMENTATIONS
  // ============================================================================

  createGeneTrack(chromosome) {
    const { track, trackContent } = this.createTrackBase('genes', chromosome);
    const viewport = this.getCurrentViewport();

    // Get track settings
    const settings = this.getTrackSettings('genes');
    console.log('Retrieved gene track settings:', settings);

    // The detailed (secondary) ruler is now a standalone bar at the top of the
    // track stack — see createCoordinateRulerBar — so it is not embedded here.

    // Add sequence display if enabled
    if (settings.showSequence) {
      const sequenceHeight = settings.sequenceHeight || 25;
      this.createGenesSequenceVisualization(trackContent, viewport, sequenceHeight, settings);
    }

    // Get and validate data
    const annotations = this.genomeBrowser.currentAnnotations[chromosome] || [];
    const operons = this.genomeBrowser.detectOperons(annotations, chromosome);
    console.log(`Detected ${operons.length} operons in chromosome ${chromosome}`);

    // Filter genes using the new helper method
    const visibleGenes = this.filterGeneAnnotations(annotations, viewport);
    console.log(`Displaying ${visibleGenes.length} genes/features in region ${viewport.start}-${viewport.end}`);

    if (visibleGenes.length === 0) {
      const noGenesMsg = this.createNoDataMessage(
        'No genes/features in this region or all filtered out',
        'no-genes-message'
      );
      trackContent.appendChild(noGenesMsg);
      trackContent.style.height = '80px';
      return track;
    }

    // Process and render genes with settings (includes statistics in unified container)
    this.renderGeneElements(trackContent, visibleGenes, viewport, operons, settings);

    // Restore header state if it was previously hidden
    this.restoreHeaderState(track, 'genes');

    return track;
  }

  /**
   * Create a separate annotation track for a specific annotation set
   */
  createAnnotationTrack(chromosome, annotationTrack) {
    const viewport = this.getCurrentViewport();

    // Create track base directly (similar to createSingleVariantTrack)
    const track = document.createElement('div');
    track.className = 'gene-track'; // Reuse gene track styling
    track.dataset.trackId = annotationTrack.id;
    track.dataset.trackType = `annotation_${annotationTrack.id}`;

    // Get per-instance settings
    const settings = this.getTrackSettings('genes', annotationTrack.id);

    // Create track header
    const trackHeader = this.createTrackHeader(
      annotationTrack.name,
      'genes', // Use genes track type for header functionality
      annotationTrack.id
    );
    track.appendChild(trackHeader);

    // Create track content
    const trackContent = this.createTrackContent(
      settings.height || this.trackConfig.genes?.defaultHeight || 120,
      chromosome
    );
    track.appendChild(trackContent);

    // Detailed (secondary) ruler is now a standalone bar — see createCoordinateRulerBar.

    // Get annotations for this track and chromosome
    const annotations = annotationTrack.annotations[chromosome] || [];

    // Filter annotations using the gene annotation filter (reuse existing logic)
    const visibleAnnotations = this.filterGeneAnnotations(annotations, viewport);
    console.log(
      `Displaying ${visibleAnnotations.length} annotations in track ${annotationTrack.name} for region ${viewport.start}-${viewport.end}`
    );

    if (visibleAnnotations.length === 0) {
      const noDataMsg = this.createNoDataMessage(
        `No annotations in this region for track ${annotationTrack.name}`,
        'no-annotations-message'
      );
      trackContent.appendChild(noDataMsg);
      trackContent.style.height = '80px';
      return track;
    }

    // Process and render annotations with settings
    // Use instance-specific settings already fetched above, apply custom track color
    const customSettings = {
      ...settings,
      trackColor: annotationTrack.color,
    };

    // Render annotations using existing gene rendering logic
    this.renderGeneElements(trackContent, visibleAnnotations, viewport, [], customSettings);

    // Add track-specific styling
    trackContent.style.borderLeft = `4px solid ${annotationTrack.color}`;

    // Restore header state if it was previously hidden
    this.restoreHeaderState(track, 'genes'); // Use genes for header state management

    return track;
  }

  /**
   * Create a dedicated primer visualization track.
   * Primer annotations are stored with normal annotations but rendered separately
   * so they do not crowd the primary Genes & Features track.
   */
  createPrimerTrack(chromosome) {
    const { track, trackContent } = this.createTrackBase('primers', chromosome);
    const viewport = this.getCurrentViewport();
    const settings = this.getTrackSettings('primers');

    // Detailed (secondary) ruler is now a standalone bar — see createCoordinateRulerBar.

    const visiblePrimers = this.getVisiblePrimerBindings(chromosome, viewport, settings);

    if (visiblePrimers.length === 0) {
      const noPrimersMsg = this.createNoDataMessage('No primers in this region', 'no-primers-message');
      trackContent.appendChild(noPrimersMsg);
      this.setPrimerTrackHeight(trackContent, TrackRenderer.PRIMER_TRACK_STYLE.emptyTrackHeight);
      return track;
    }

    this.renderPrimerElements(trackContent, visiblePrimers, viewport, settings);
    this.restoreHeaderState(track, 'primers');

    return track;
  }

  getVisiblePrimerBindings(chromosome, viewport, settings = {}) {
    const sites = this.genomeBrowser.primerManager
      ? this.genomeBrowser.primerManager.getRenderableBindingSites(chromosome, viewport)
      : this.filterPrimerAnnotations(this.genomeBrowser.currentAnnotations?.[chromosome] || [], viewport, settings);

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
  renderPrimerElements(trackContent, visiblePrimers, viewport, settings = {}) {
    const containerWidth = this.getPrimerTrackRenderableWidth(trackContent);
    const placements = visiblePrimers
      .map(primer => this.computePrimerPlacement(primer, viewport, containerWidth, settings))
      .filter(Boolean);

    const packing = this.arrangePrimersInRows(placements, settings);
    const amplicons = this.collectPrimerAmplicons(placements, settings);
    const layout = this.calculatePrimerTrackLayout(packing.rows, settings, { ampliconCount: amplicons.length });

    this.setPrimerTrackHeight(trackContent, layout.totalHeight);

    const svg = this.createPrimerSVGNode('svg', {
      class: 'primer-binding-svg',
      width: '100%',
      height: layout.totalHeight,
      viewBox: `0 0 ${containerWidth} ${layout.totalHeight}`,
      preserveAspectRatio: 'none',
    });

    const defs = this.createPrimerSVGNode('defs');
    svg.appendChild(defs);

    // Baselines first: a sub-pixel primer reads as a position on the genome
    // instead of a mark floating in an empty box.
    packing.rows.forEach((_, rowIndex) => {
      const centerY = this.getPrimerRowCenterY(rowIndex, layout);
      svg.appendChild(
        this.createPrimerSVGNode('line', {
          class: 'primer-row-baseline',
          x1: 0,
          x2: containerWidth,
          y1: centerY,
          y2: centerY,
        })
      );
    });

    amplicons.forEach(amplicon => {
      const element = this.createPrimerAmpliconElement(amplicon, layout, settings);
      if (element) svg.appendChild(element);
    });

    packing.rows.forEach((row, rowIndex) => {
      row.forEach(placement => {
        const element = this.createSVGPrimerElement(placement, rowIndex, layout, settings, defs);
        if (element) svg.appendChild(element);
      });
    });

    const selected = svg.querySelector('.primer-binding-element.selected');
    if (selected) svg.appendChild(selected);
    trackContent.appendChild(svg);
    this.addPrimerTrackLegend(trackContent, placements, layout, { amplicons, packing });
  }

  /**
   * The primer track sizes itself to the rows it just packed, which changes as
   * you pan. Mark the height as derived so the full redraw does not carry the
   * previous view's height over (see displayGenomeView) — a manual drag on the
   * resize handle clears the flag and takes over.
   */
  setPrimerTrackHeight(trackContent, height) {
    trackContent.style.height = `${height}px`;
    trackContent.dataset.autoHeight = 'true';
  }

  /**
   * Swap freshly rendered primer content into the mounted track. The derived
   * height travels with the content — it is recomputed for every view, so the
   * mounted track would otherwise keep the previous one.
   */
  adoptPrimerTrackContent(mountedContent, freshContent) {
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
  createPrimerSVGNode(tag, attributes = {}) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attributes).forEach(([name, value]) => {
      if (value !== undefined && value !== null && value !== '') node.setAttribute(name, String(value));
    });
    return node;
  }

  getPrimerTrackRenderableWidth(trackContent) {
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
  computePrimerPlacement(primer, viewport, containerWidth, settings = {}) {
    const style = TrackRenderer.PRIMER_TRACK_STYLE;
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
    const oligoSequence = this.getPrimerOligoSequence(primer);
    // Qualifier values are not always strings (GenBank parsing can yield arrays).
    const name = String(
      primer.name || this.getPrimerQualifier(primer, 'label') || this.getPrimerQualifier(primer, 'gene') || 'Primer'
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
      mismatches: this.getPrimerSiteMismatches(primer, oligoSequence),
      color: this.resolvePrimerColor(primer),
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
  resolvePrimerColor(primer) {
    const raw = String(primer?.color || this.getPrimerQualifier(primer, 'color') || '').trim();
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(raw);
    if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
    return /^#[0-9a-f]{6}$/i.test(raw) ? raw : TrackRenderer.PRIMER_TRACK_STYLE.defaultColor;
  }

  /**
   * Mismatch positions for a binding site, indexed in the primer's own 5'->3'
   * frame. Predicted sites arrive with the comparison already done by the
   * binding service; pinned sites fall back to comparing oligo against genome.
   */
  getPrimerSiteMismatches(primer, oligoSequence) {
    if (!Array.isArray(primer?.mismatches)) {
      return this.getPrimerMismatchSummary(oligoSequence, this.getPrimerGenomeBindingSequence(primer));
    }

    const positions = primer.mismatches
      .map(mismatch => (Number.isFinite(mismatch?.primerIndex) ? mismatch.primerIndex : mismatch?.index))
      .filter(index => Number.isFinite(index));
    return { count: primer.mismatches.length, positions, comparable: true };
  }

  /**
   * Pack sites into rows by their rendered pixel extent. Labels are the first
   * thing sacrificed when the view gets crowded, and rows past the limit are
   * folded back onto the last row rather than dropped — a hidden binding site
   * is worse than a busy one.
   */
  arrangePrimersInRows(placements, settings = {}) {
    const style = TrackRenderer.PRIMER_TRACK_STYLE;
    const maxRows =
      this.normalizeLayoutMode(settings.layoutMode) === 'singleRow'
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
  collectPrimerAmplicons(placements, settings = {}) {
    const style = TrackRenderer.PRIMER_TRACK_STYLE;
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
          name: this.getPrimerPairName(pairId),
          productBp: reverse.end - forward.start + 1,
          left: Math.min(forward.glyphLeft, reverse.glyphLeft),
          right: Math.max(forward.glyphRight, reverse.glyphRight),
        });
      });
    });

    return amplicons;
  }

  getPrimerPairName(pairId) {
    const pair = this.genomeBrowser?.primerManager?.getPair?.(pairId);
    return pair?.name || '';
  }

  calculatePrimerTrackLayout(primerRows, settings = {}, options = {}) {
    const style = TrackRenderer.PRIMER_TRACK_STYLE;
    const requestedHeight = Number(settings.primerHeight) || Number(settings.geneHeight) || style.glyphHeight;
    const primerHeight = Math.max(6, Math.min(28, requestedHeight));
    const rowSpacing = style.rowSpacing;
    const topPadding = style.topPadding;
    const bottomPadding = style.bottomPadding;
    const maxRows =
      this.normalizeLayoutMode(settings.layoutMode) === 'singleRow'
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

  getPrimerRowCenterY(rowIndex, layout) {
    return layout.topPadding + rowIndex * (layout.primerHeight + layout.rowSpacing) + layout.primerHeight / 2;
  }

  getPrimerShaftHeight(width, height) {
    const style = TrackRenderer.PRIMER_TRACK_STYLE;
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
  buildPrimerArrowPath(
    x,
    y,
    width,
    height,
    headLength,
    isReverse,
    shaftHeight = this.getPrimerShaftHeight(width, height)
  ) {
    const round = value => Math.round(value * 100) / 100;
    const head = Math.min(headLength, width);
    // Tie the barb's overhang to the width as well as the height, so a glyph at
    // the minimum width does not end up taller than it is wide. The row spacing
    // and the gap above the legend are sized from barbFlare, so a reverse barb
    // on one row and a forward barb on the row below it never touch.
    const flare = Math.min(TrackRenderer.PRIMER_TRACK_STYLE.barbFlare, height * 0.5, width * 0.3);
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
  ensurePrimerGradient(defs, color, isPredicted) {
    const id = `primerFill-${color.replace('#', '')}-${isPredicted ? 'predicted' : 'pinned'}`;
    if (defs.querySelector(`#${id}`)) return id;

    const gradient = this.createPrimerSVGNode('linearGradient', { id, x1: '0', y1: '0', x2: '0', y2: '1' });
    gradient.appendChild(
      this.createPrimerSVGNode('stop', {
        offset: '0%',
        'stop-color': this.lightenColor(color, isPredicted ? 48 : 14),
      })
    );
    gradient.appendChild(
      this.createPrimerSVGNode('stop', {
        offset: '100%',
        'stop-color': isPredicted ? this.lightenColor(color, 32) : this.darkenColor(color, 8),
      })
    );
    defs.appendChild(gradient);
    return id;
  }

  createSVGPrimerElement(placement, rowIndex, layout, settings = {}, defs = null) {
    if (!placement) return null;

    const style = TrackRenderer.PRIMER_TRACK_STYLE;
    const { primer, glyphLeft, glyphRight, glyphWidth, headLength, isReverse, isPredicted } = placement;
    const height = layout.primerHeight;
    const y = layout.topPadding + rowIndex * (height + layout.rowSpacing);
    const centerY = y + height / 2;
    const shaftHeight = this.getPrimerShaftHeight(glyphWidth, height);
    const shaftY = isReverse ? y : y + height - shaftHeight;
    const shaftCenterY = shaftY + shaftHeight / 2;
    const hasMismatch = placement.mismatches.count > 0;
    const strokeWidth = hasMismatch ? 1.1 : 1;

    const group = this.createPrimerSVGNode('g', {
      class: [
        'primer-binding-element',
        isReverse ? 'reverse' : 'forward',
        isPredicted ? 'predicted' : 'pinned',
        hasMismatch ? 'mismatched' : '',
        placement.isPhosphorylated ? 'phosphorylated' : '',
        // Selection survives the re-render that navigation triggers.
        this.isSelectedPrimerSite(placement) ? 'selected' : '',
      ]
        .filter(Boolean)
        .join(' '),
      'data-primer-id': primer.primerId || primer.id || '',
      'data-primer-site-key': this.getPrimerSiteSelectionKey(primer),
      'data-site-start': placement.start,
      'data-site-end': placement.end,
    });

    if (shaftHeight < height) {
      group.appendChild(
        this.createPrimerSVGNode('path', {
          class: 'primer-arrow-hit-area',
          d: this.buildPrimerArrowPath(glyphLeft, y, glyphWidth, height, headLength, isReverse, height),
          fill: 'transparent',
          stroke: 'transparent',
          'stroke-width': strokeWidth,
          'stroke-linejoin': 'round',
        })
      );
    }

    const arrow = this.createPrimerSVGNode('path', {
      class: 'primer-arrow',
      d: this.buildPrimerArrowPath(glyphLeft, y, glyphWidth, height, headLength, isReverse, shaftHeight),
      fill: defs ? `url(#${this.ensurePrimerGradient(defs, placement.color, isPredicted)})` : placement.color,
      stroke: hasMismatch ? style.mismatchColor : isPredicted ? placement.color : this.darkenColor(placement.color, 18),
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
          this.createPrimerSVGNode('rect', {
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
        this.createPrimerSVGNode('circle', {
          class: 'primer-phosphate-dot',
          cx: placement.phosphateX,
          cy: shaftCenterY,
          r: style.phosphateRadius,
        })
      );
      const letter = this.createPrimerSVGNode('text', {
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
      const label = this.createPrimerSVGNode('text', {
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

    group.appendChild(this.createPrimerTooltip(placement));
    group.addEventListener('click', () => {
      this.genomeBrowser.selectPrimer(primer);
      this.scrollBottomSequenceForSelection(primer);
    });

    return group;
  }

  getPrimerSiteSelectionKey(primer) {
    const { chromosome, id, start, end, strand, name } = primer;
    if (id != null && id !== '') return JSON.stringify([chromosome || '', String(id)]);
    const reverse = strand === '-' || strand === -1;
    return JSON.stringify([chromosome || '', Math.min(start, end), Math.max(start, end), reverse, name || '']);
  }

  isSelectedPrimerSite(placement) {
    const selected = this.genomeBrowser?.selectedPrimer;
    return Boolean(
      selected &&
      placement &&
      this.getPrimerSiteSelectionKey(selected) === this.getPrimerSiteSelectionKey(placement.primer)
    );
  }

  highlightSelectedPrimerElement(primer) {
    if (typeof document === 'undefined') return;
    const key = primer ? this.getPrimerSiteSelectionKey(primer) : null;
    document.querySelectorAll('.primer-binding-element').forEach(element => {
      const matches = element.dataset.primerSiteKey === key;
      element.classList.toggle('selected', matches);
      if (matches) element.parentNode.appendChild(element);
    });
  }

  createPrimerTooltip(placement) {
    const { primer } = placement;
    const genomeSequence = this.getPrimerGenomeBindingSequence(primer);
    const mismatchPositions = placement.mismatches.positions.map(position => position + 1).join(', ');

    const title = this.createPrimerSVGNode('title');
    title.textContent = [
      placement.name,
      `${placement.start.toLocaleString()}–${placement.end.toLocaleString()} (${placement.isReverse ? '−' : '+'}) · ${placement.lengthBp} nt`,
      placement.isPredicted ? 'Source: predicted' : 'Source: pinned (manual)',
      placement.clippedLeft || placement.clippedRight ? 'Extends beyond the current view' : '',
      placement.oligoSequence ? `Oligo 5'→3': ${placement.oligoSequence}` : "Oligo 5'→3': not stored",
      genomeSequence ? `Genome window: ${genomeSequence}` : 'Genome window: unavailable',
      placement.isPhosphorylated ? "5' modification: phosphorylated" : '',
      placement.mismatches.count > 0
        ? `Mismatches vs genome: ${placement.mismatches.count}${mismatchPositions ? ` at ${mismatchPositions}` : ''}`
        : 'Mismatches vs genome: none detected',
      Number.isFinite(primer.tm) ? `Tm ${primer.tm}°C` : '',
      Number.isFinite(primer.bindingScore) ? `Binding score ${primer.bindingScore}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    return title;
  }

  createPrimerAmpliconElement(amplicon, layout, settings = {}) {
    const style = TrackRenderer.PRIMER_TRACK_STYLE;
    const span = amplicon.right - amplicon.left;
    if (span < style.ampliconMinSpan) return null;

    const y = layout.ampliconY;
    const group = this.createPrimerSVGNode('g', { class: 'primer-amplicon' });
    group.appendChild(
      this.createPrimerSVGNode('line', {
        class: 'primer-amplicon-span',
        x1: amplicon.left,
        x2: amplicon.right,
        y1: y,
        y2: y,
      })
    );
    [amplicon.left, amplicon.right].forEach(x => {
      group.appendChild(
        this.createPrimerSVGNode('line', { class: 'primer-amplicon-cap', x1: x, x2: x, y1: y - 4, y2: y + 4 })
      );
    });

    const caption = `${amplicon.name ? `${amplicon.name} · ` : ''}${amplicon.productBp.toLocaleString()} bp`;
    if (span >= caption.length * 6 + 16) {
      const label = this.createPrimerSVGNode('text', {
        class: 'primer-amplicon-label',
        x: (amplicon.left + amplicon.right) / 2,
        y: y + 3.5,
        'text-anchor': 'middle',
        'font-family': settings.fontFamily || 'Arial, sans-serif',
      });
      label.textContent = caption;
      group.appendChild(label);
    }

    const title = this.createPrimerSVGNode('title');
    title.textContent = `Amplicon${amplicon.name ? ` ${amplicon.name}` : ''}: ${amplicon.productBp.toLocaleString()} bp`;
    group.appendChild(title);

    return group;
  }

  addPrimerTrackLegend(trackContent, placements, layout, context = {}) {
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
        swatch: TrackRenderer.PRIMER_TRACK_STYLE.mismatchColor,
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

  getPrimerQualifier(primer, key) {
    if (!primer?.qualifiers) return undefined;
    if (this.genomeBrowser?.getQualifierValue) {
      return this.genomeBrowser.getQualifierValue(primer.qualifiers, key);
    }
    return primer.qualifiers[key];
  }

  getPrimerOligoSequence(primer) {
    const storedSequence =
      primer.sequence ||
      this.getPrimerQualifier(primer, 'sequence') ||
      this.getPrimerQualifier(primer, 'primer_sequence') ||
      this.getPrimerQualifier(primer, 'oligo_sequence');

    if (storedSequence) {
      return String(storedSequence)
        .toUpperCase()
        .replace(/[^ATCGN]/g, '');
    }

    return this.getPrimerGenomeBindingSequence(primer);
  }

  getPrimerGenomeBindingSequence(primer) {
    if (primer.bindingSequence) {
      return String(primer.bindingSequence)
        .toUpperCase()
        .replace(/[^ATCGN]/g, '');
    }

    const chromosome =
      primer.chromosome || this.genomeBrowser.currentChromosome || document.getElementById('chromosomeSelect')?.value;
    const sequence = this.genomeBrowser.currentSequence?.[chromosome];
    if (!sequence || primer.start == null || primer.end == null) return '';

    const start = Math.max(0, Math.min(primer.start, primer.end) - 1);
    const end = Math.min(sequence.length, Math.max(primer.start, primer.end));
    let genomeSequence = sequence.substring(start, end).toUpperCase();
    if (primer.strand === -1 || primer.strand === '-') {
      genomeSequence = this.reverseComplementSequence(genomeSequence);
    }
    return genomeSequence.replace(/[^ATCGN]/g, '');
  }

  getPrimerMismatchSummary(oligoSequence, genomeSequence) {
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

  reverseComplementSequence(sequence) {
    const complement = { A: 'T', T: 'A', G: 'C', C: 'G', N: 'N' };
    return String(sequence)
      .split('')
      .reverse()
      .map(base => complement[base] || base)
      .join('');
  }

  /**
   * Create BLAST Results track with SVG rendering
   */
  createBlastTrack(chromosome) {
    const { track, trackContent } = this.createTrackBase('blast', chromosome);
    const viewport = this.getCurrentViewport();

    // Get track settings
    const settings = this.getTrackSettings('blast');

    // Detailed (secondary) ruler is now a standalone bar — see createCoordinateRulerBar.

    // Get all BLAST results for the chromosome, not just in the current range
    const allBlastResults = this.genomeBrowser.blastManager.getAllBlastResults(chromosome);

    if (!allBlastResults || allBlastResults.length === 0) {
      const noResultsMsg = this.createNoDataMessage(
        'No BLAST results available for this chromosome',
        'no-blast-results-message'
      );
      trackContent.appendChild(noResultsMsg);
      trackContent.style.height = `${settings.height}px`;
      return track;
    }

    // Filter results by viewport
    const visibleResults = this.filterBlastResultsByViewport(allBlastResults, viewport);
    const outOfViewResults = allBlastResults.filter(
      result => this.filterBlastResultsByViewport([result], viewport).length === 0
    );

    console.log(
      `Displaying ${visibleResults.length} BLAST results in region ${viewport.start}-${viewport.end}, ${outOfViewResults.length} results outside view`
    );

    // Create main container for all blast results content
    const mainContainer = document.createElement('div');
    mainContainer.className = 'blast-results-container';
    mainContainer.style.cssText = `
            position: relative;
            width: 100%;
            display: flex;
            flex-direction: column;
            gap: 8px;
        `;

    // Create container for visible blast results
    const visibleContainer = document.createElement('div');
    visibleContainer.className = 'visible-blast-results';
    visibleContainer.style.position = 'relative';

    // Display out-of-view results information if there are any
    if (outOfViewResults.length > 0) {
      const outOfViewInfo = document.createElement('div');
      outOfViewInfo.className = 'blast-out-of-view-info';
      outOfViewInfo.style.cssText = `
                position: absolute;
                top: 2px;
                left: 10px;
                background: rgba(255, 255, 255, 0.9);
                padding: 2px 8px;
                border-radius: 10px;
                font-size: 10px;
                color: #666;
                border: 1px solid #ddd;
                z-index: 15;
            `;
      outOfViewInfo.textContent = `${outOfViewResults.length} result(s) outside current view`;
      visibleContainer.appendChild(outOfViewInfo);
    }

    if (visibleResults.length === 0) {
      const noResultsMsg = this.createNoDataMessage('No BLAST results in this region', 'no-blast-results-message');
      visibleContainer.appendChild(noResultsMsg);
    } else {
      // Process and render blast results with settings
      this.renderBlastElements(visibleContainer, visibleResults, viewport, settings);
    }

    mainContainer.appendChild(visibleContainer);

    // Handle out-of-view results section
    if (outOfViewResults.length > 0) {
      const outOfViewSection = this.createOutOfViewBlastSection(outOfViewResults, viewport, chromosome);
      mainContainer.appendChild(outOfViewSection);
    }

    trackContent.appendChild(mainContainer);

    // Set track height based on content
    const totalHeight = Math.max(mainContainer.scrollHeight, settings.height);
    trackContent.style.height = `${totalHeight}px`;

    // Add statistics
    let statsText;
    if (outOfViewResults.length > 0) {
      statsText = `${visibleResults.length} in view, ${outOfViewResults.length} out of view`;
    } else {
      statsText = `${visibleResults.length} BLAST results visible`;
    }
    const statsElement = this.createStatsElement(statsText, 'blast-track-stats');
    trackContent.appendChild(statsElement);

    // Restore header state if it was previously hidden
    this.restoreHeaderState(track, 'blast');

    return track;
  }

  /**
   * Create section for out-of-view BLAST results with navigation options
   */
  createOutOfViewBlastSection(outOfViewResults, viewport, chromosome) {
    const container = document.createElement('div');
    container.className = 'out-of-view-blast-section';
    container.style.cssText = `
            background: #f8f9fa;
            border: 1px solid #dee2e6;
            border-radius: 4px;
            padding: 8px 12px;
            margin-top: 4px;
        `;

    // Header
    const header = document.createElement('div');
    header.style.cssText = `
            font-weight: 600;
            font-size: 12px;
            color: #495057;
            margin-bottom: 6px;
        `;
    header.textContent = `${outOfViewResults.length} BLAST result(s) outside current view:`;
    container.appendChild(header);

    // Results list
    outOfViewResults.forEach((result, index) => {
      const resultElement = this.createOutOfViewBlastItem(result, viewport, chromosome);
      container.appendChild(resultElement);
    });

    return container;
  }

  /**
   * Create individual BLAST result item for out-of-view results
   */
  createOutOfViewBlastItem(result, viewport, chromosome) {
    const resultStart = result.hitRange.from;
    const resultEnd = result.hitRange.to;
    const resultLength = Math.abs(resultEnd - resultStart) + 1;

    const item = document.createElement('div');
    item.className = 'out-of-view-blast-item';
    item.style.cssText = `
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 4px 8px;
            margin-bottom: 2px;
            background: white;
            border-radius: 3px;
            font-size: 11px;
            border-left: 3px solid #3b82f6;
        `;

    // Result info
    const info = document.createElement('div');
    info.style.cssText = `
            flex: 1;
            display: flex;
            flex-direction: column;
            gap: 2px;
        `;

    const resultName = document.createElement('div');
    resultName.style.cssText = `
            font-weight: 500;
            color: #2d3748;
        `;
    resultName.textContent = result.accession || 'Unknown accession';

    const resultDetails = document.createElement('div');
    resultDetails.style.cssText = `
            font-size: 10px;
            color: #6b7280;
        `;
    resultDetails.textContent = `${result.description || 'No description'}`;

    const resultPosition = document.createElement('div');
    resultPosition.style.cssText = `
            font-size: 10px;
            color: #6b7280;
        `;
    resultPosition.textContent = `${chromosome}:${resultStart}-${resultEnd} (${resultLength} bp)`;

    info.appendChild(resultName);
    info.appendChild(resultDetails);
    info.appendChild(resultPosition);

    // Navigation button
    const navButton = document.createElement('button');
    navButton.className = 'blast-nav-btn';
    navButton.innerHTML = '<i class="fas fa-eye"></i> View';
    navButton.style.cssText = `
            background: #3b82f6;
            color: white;
            border: none;
            border-radius: 3px;
            padding: 4px 8px;
            font-size: 10px;
            cursor: pointer;
            transition: background-color 0.2s;
        `;
    navButton.title = `Jump to ${chromosome}:${resultStart}-${resultEnd}`;

    // Add click event to jump to this result
    navButton.addEventListener('click', e => {
      e.stopPropagation();
      // Calculate appropriate viewport to show the result
      const viewportSize = viewport.end - viewport.start;
      const newStart = Math.max(0, Math.min(resultStart - viewportSize / 3, resultEnd - viewportSize));
      const newEnd = newStart + viewportSize;

      // Navigate to the new position
      this.genomeBrowser.currentPosition = { start: newStart, end: newEnd };
      if (this.genomeBrowser.currentSequence && this.genomeBrowser.currentSequence[chromosome]) {
        this.genomeBrowser.displayGenomeView(chromosome, this.genomeBrowser.currentSequence[chromosome]);
        if (this.genomeBrowser.genomeNavigationBar) {
          this.genomeBrowser.genomeNavigationBar.update();
        }
        if (this.genomeBrowser.tabManager) {
          this.genomeBrowser.tabManager.updateCurrentTabPosition(chromosome, newStart + 1, newEnd, {
            source: 'navigation',
          });
        }
      }
    });

    // Add click event to show result details
    item.addEventListener('click', e => {
      if (e.target !== navButton && !navButton.contains(e.target)) {
        this.genomeBrowser.blastManager.showResultDetails(result);
      }
    });

    item.appendChild(info);
    item.appendChild(navButton);

    return item;
  }

  /**
   * Filter BLAST results by viewport
   */
  filterBlastResultsByViewport(results, viewport) {
    return results.flatMap(result => {
      const resultStart = result.hitRange.from;
      const resultEnd = result.hitRange.to;
      const actualStart = Math.min(resultStart, resultEnd);
      const actualEnd = Math.max(resultStart, resultEnd);

      return this.getFeatureRangeDisplaySegments(actualStart, actualEnd, viewport).map(segment => ({
        ...result,
        _displayStart: segment.start,
        _displayEnd: segment.end,
        _sourceHitRange: { ...result.hitRange },
      }));
    });
  }

  /**
   * Render BLAST elements with improved organization
   */
  renderBlastElements(trackContent, visibleResults, viewport, settings) {
    console.log(`🔍 [BLAST Render] Rendering ${visibleResults.length} BLAST results`);
    console.log(
      `🔍 [BLAST Render] Viewport: ${viewport.start}-${viewport.end} (range: ${viewport.end - viewport.start})`
    );

    // Create SVG container
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    // Ensure SVG takes full width of track content, with proper positioning
    // Calculate SVG width properly - ensure it's always positive
    const containerWidth = trackContent.offsetWidth || 800; // Fallback to 800px if offsetWidth is 0
    const svgWidth = Math.max(0, containerWidth - 10); // Ensure positive width
    const svgHeight = settings.height || 120; // Use track height from settings

    console.log(`🔍 [BLAST Render] SVG dimensions: ${svgWidth}x${svgHeight}`);

    // Set SVG attributes - only set viewBox if width is positive
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', svgHeight);
    if (svgWidth > 0) {
      svg.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
    }
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('class', 'blast-results-svg');

    // Position SVG correctly based on ruler visibility
    const svgTop = settings.showRuler ? '35px' : '0px';

    svg.style.cssText = `
            position: absolute;
            top: ${svgTop};
            left: 0;
            width: 100%;
            height: ${svgHeight}px;
        `;

    // Create defs for gradients and filters
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    svg.appendChild(defs);

    // Create blast gradient
    const blastGradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
    blastGradient.setAttribute('id', 'blast-gradient');
    blastGradient.setAttribute('x1', '0%');
    blastGradient.setAttribute('y1', '0%');
    blastGradient.setAttribute('x2', '100%');
    blastGradient.setAttribute('y2', '100%');

    const stop1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    stop1.setAttribute('offset', '0%');
    stop1.setAttribute('stop-color', '#3b82f6');

    const stop2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    stop2.setAttribute('offset', '100%');
    stop2.setAttribute('stop-color', '#1e40af');

    blastGradient.appendChild(stop1);
    blastGradient.appendChild(stop2);
    defs.appendChild(blastGradient);

    // Calculate scale factor and position
    const viewportWidth = viewport.end - viewport.start;
    // Ensure scale factor is always positive and reasonable
    const scaleFactor = viewportWidth > 0 ? svgWidth / viewportWidth : 0.08; // Default to 0.08 if viewportWidth is 0

    // Determine if we're zoomed in enough to show detailed alignment
    const isZoomedIn = viewportWidth < 500; // Show detailed info when viewport is less than 500 bp

    console.log(
      `🔍 [BLAST Render] Scale factor: ${scaleFactor}, Zoom level: ${viewportWidth} bp, Show detailed alignment: ${isZoomedIn}`
    );

    // Render each blast result
    visibleResults.forEach((result, index) => {
      // Get raw start and end positions
      const sourceHitRange = result._sourceHitRange || result.hitRange;
      const resultStart = sourceHitRange.from;
      const resultEnd = sourceHitRange.to;

      // Determine hit direction for BLAST results
      // For reverse alignments (start > end), arrow should point left
      // For BLAST results, we rely solely on hitRange comparison since strand property is not available
      const isForward = resultStart < resultEnd;

      // For reverse alignments, we need to swap start and end for proper width calculation
      // while maintaining the direction indicator
      let actualStart = result._displayStart ?? resultStart;
      let actualEnd = result._displayEnd ?? resultEnd;
      if (resultStart > resultEnd) {
        // Reverse alignment - swap start and end for position calculation
        actualStart = result._displayStart ?? resultEnd;
        actualEnd = result._displayEnd ?? resultStart;
      }

      const resultWidth = actualEnd - actualStart;

      console.log(
        `🔍 [BLAST Render] Result ${index}: ${resultStart}-${resultEnd} (actual: ${actualStart}-${actualEnd}, width: ${resultWidth}, direction: ${isForward ? 'Forward' : 'Reverse'})`
      );

      // Calculate x position and width
      // Ensure result is within viewport bounds
      const visibleStart = Math.max(actualStart, viewport.start);
      const visibleEnd = Math.min(actualEnd, viewport.end);
      const visibleWidth = visibleEnd - visibleStart;

      // Calculate x position and width - ensure they are positive
      const x = Math.max(0, (visibleStart - viewport.start) * scaleFactor);
      const width = Math.max(5, visibleWidth * scaleFactor); // Minimum width of 5px

      console.log(`🔍 [BLAST Render] Result ${index} rendered as: x=${x}, width=${width}`);

      // Use a different row for each result to avoid overlapping
      // Adjust Y position based on ruler visibility
      const y = (index % 5) * settings.resultSpacing;
      // Increase result height for better visibility
      const height = Math.max(settings.resultHeight || 12, 15);

      // Create blast result with direction indicator
      const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');

      if (width > 10) {
        // For longer hits, create an arrow shape
        const arrowSize = Math.min(height * 0.8, 15);

        // Create arrow path
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        let pathData;

        if (isForward) {
          // Forward arrow (pointing right)
          pathData = `M ${x} ${y}
                               L ${x + width - arrowSize} ${y}
                               L ${x + width} ${y + height / 2}
                               L ${x + width - arrowSize} ${y + height}
                               L ${x} ${y + height}
                               Z`;
        } else {
          // Reverse arrow (pointing left)
          pathData = `M ${x + arrowSize} ${y}
                               L ${x + width} ${y}
                               L ${x + width} ${y + height}
                               L ${x + arrowSize} ${y + height}
                               L ${x} ${y + height / 2}
                               Z`;
        }

        path.setAttribute('d', pathData);
        path.setAttribute('fill', 'url(#blast-gradient)');
        path.setAttribute('stroke', '#1e3a8a');
        path.setAttribute('stroke-width', '1');
        group.appendChild(path);
      } else {
        // For very short hits, use a triangle
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        let pathData;

        if (isForward) {
          // Forward triangle (pointing right)
          pathData = `M ${x} ${y}
                               L ${x + width} ${y + height / 2}
                               L ${x} ${y + height}
                               Z`;
        } else {
          // Reverse triangle (pointing left)
          pathData = `M ${x + width} ${y}
                               L ${x} ${y + height / 2}
                               L ${x + width} ${y + height}
                               Z`;
        }

        path.setAttribute('d', pathData);
        path.setAttribute('fill', 'url(#blast-gradient)');
        path.setAttribute('stroke', '#1e3a8a');
        path.setAttribute('stroke-width', '1');
        group.appendChild(path);
      }

      // Add tooltip with result information
      const tooltip = `${result.accession} - ${result.description}\nScore: ${result.score}, E-value: ${result.evalue}\nIdentity: ${result.identity}%, Coverage: ${result.coverage}%\nDirection: ${isForward ? 'Forward' : 'Reverse'}`;

      // Add title element for tooltip
      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      title.textContent = tooltip;
      group.appendChild(title);

      // Add click event to show detailed information
      group.addEventListener('click', () => {
        this.genomeBrowser.blastManager.showResultDetails(result);
      });

      // Add detailed alignment information if zoomed in enough
      if (isZoomedIn && width > 20) {
        // Create text element for alignment information
        const alignmentText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        // Use smaller font for alignment info
        const fontSize = Math.max(8, Math.min(width / 10, 12));

        // Calculate position below the blast result
        const textX = x + 5;
        const textY = y + height + fontSize + 5;

        // Use identity as alignment detail for now - can be extended to show actual alignment
        const alignmentDetail = result.identity ? `${result.identity}% identity` : 'Alignment';

        alignmentText.setAttribute('x', textX);
        alignmentText.setAttribute('y', textY);
        alignmentText.setAttribute('fill', '#374151');
        alignmentText.setAttribute('font-size', fontSize);
        alignmentText.setAttribute('font-family', 'Arial, sans-serif');
        alignmentText.setAttribute('font-weight', 'bold');
        alignmentText.textContent = alignmentDetail;

        // Add title for more detailed info
        const alignmentTooltip = `${result.accession}\n${result.description}\nScore: ${result.score}\nE-value: ${result.evalue}\nIdentity: ${result.identity}%\nCoverage: ${result.coverage}%\n${result.alignments?.[0]?.alignment || 'Detailed alignment available'}`;

        const alignmentTitle = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        alignmentTitle.textContent = alignmentTooltip;
        alignmentText.appendChild(alignmentTitle);

        group.appendChild(alignmentText);
      }

      svg.appendChild(group);
    });

    // Add SVG to track content
    trackContent.appendChild(svg);
  }

  /**
   * Filter gene annotations with type validation
   * Supports circular mode where viewport can wrap around sequence boundary
   */
  filterGeneAnnotations(annotations, viewport) {
    const validTypes = [
      'gene',
      'CDS',
      'mRNA',
      'tRNA',
      'rRNA',
      'misc_feature',
      'regulatory',
      'promoter',
      'terminator',
      'repeat_region',
      'comment',
      'note',
      'BED_feature',
    ];

    const settings = this.getTrackSettings('genes');
    const isCircular = this.isCircularModeEnabled(settings);

    const overlaps = span =>
      isCircular
        ? this.isFeatureVisibleCircular(span, viewport)
        : this.overlapsLinearViewport(Number(span.start), Number(span.end), viewport);
    const visibleAnnotations = [];
    for (const feature of annotations) {
      const { type } = feature;
      if (!validTypes.includes(type) && !type.includes('RNA')) continue;

      if (feature.genbankLocalSegments) {
        const localFeatures = this.projectLocalGenBankFeature(feature).filter(overlaps);
        if (localFeatures.length && this.genomeBrowser.shouldShowGeneType(type)) {
          visibleAnnotations.push(...localFeatures);
        }
      } else if (overlaps(feature) && this.genomeBrowser.shouldShowGeneType(type)) {
        visibleAnnotations.push(feature);
      }
    }
    return visibleAnnotations;
  }

  projectLocalGenBankFeature(feature) {
    if (!feature.genbankLocalSegments) return [feature];
    return feature.genbankLocalSegments.map(segment => ({
      ...feature,
      ...segment,
      _genbankSourceFeature: feature,
    }));
  }

  /**
   * Filter primer annotations for the dedicated primer track.
   */
  filterPrimerAnnotations(annotations, viewport, settings = {}) {
    const primerAnnotations = (annotations || []).filter(feature => {
      const featureType = String(feature?.type || '').toLowerCase();
      return featureType === 'primer' || featureType === 'primer_bind';
    });

    const isCircular = this.isCircularModeEnabled(settings);
    return primerAnnotations.filter(primer => {
      if (isCircular) {
        return this.isFeatureVisibleCircular(primer, viewport);
      }
      return this.overlapsLinearViewport(Number(primer.start), Number(primer.end), viewport);
    });
  }

  /**
   * Check if a feature is visible in circular mode
   * Handles wrapped viewport (when viewport.end > sequenceLength)
   */
  isFeatureVisibleCircular(gene, viewport) {
    const chromosome = this.genomeBrowser.currentChromosome;
    const sequence = this.genomeBrowser.currentSequence[chromosome];
    const seqLen = sequence ? sequence.length : 0;

    if (seqLen === 0) {
      return false;
    }

    // Unwrapped (normal) case - viewport doesn't cross origin
    if (viewport.end <= seqLen && viewport.start >= 0) {
      return gene.start < viewport.end && gene.end > viewport.start;
    }

    // Wrapped viewport: viewport spans from start to (end % seqLen) via origin
    // This happens when we've scrolled past the end or before the start
    const wrappedEnd = viewport.end % seqLen;
    const wrappedStart = viewport.start < 0 ? seqLen + viewport.start : viewport.start;

    // Feature visible if it's in the pre-origin region OR post-origin region
    // Pre-origin: gene overlaps with [wrappedStart, seqLen)
    const visibleInPreOrigin = gene.start < seqLen && gene.end >= wrappedStart;
    // Post-origin: gene overlaps with [0, wrappedEnd]
    const visibleInPostOrigin = gene.start < wrappedEnd && gene.end > 0;

    return visibleInPreOrigin || visibleInPostOrigin;
  }

  /**
   * Render gene elements with improved organization and unified dragging
   */
  renderGeneElements(trackContent, visibleGenes, viewport, operons, settings) {
    const geneRows = this.arrangeGenesInRows(visibleGenes, viewport.start, viewport.end, operons, settings);
    const layout = this.calculateGeneTrackLayout(geneRows, settings);

    // Calculate offset for gene elements if sequence is shown
    const sequenceOffset = settings.showSequence ? settings.sequenceHeight || 25 : 0;

    // Set calculated height including sequence space
    trackContent.style.height = `${Math.max(layout.totalHeight + sequenceOffset, 120)}px`;

    // Create unified draggable container for all gene track elements
    const unifiedContainer = document.createElement('div');
    unifiedContainer.className = 'unified-gene-container';
    unifiedContainer.style.cssText = `
            position: relative;
            width: 100%;
            height: 100%;
            top: ${sequenceOffset}px;
            left: 0;
        `;

    // Dispatch based on rendering mode
    if (settings.renderingMode === 'canvas') {
      this.renderGeneElementsCanvas(unifiedContainer, geneRows, viewport, layout, operons, settings);
    } else {
      // Create SVG-based gene visualization
      this.renderGeneElementsSVG(unifiedContainer, geneRows, viewport, operons, layout, settings);
    }

    // Add statistics and update operons panel
    this.addGeneTrackStatistics(trackContent, visibleGenes, operons, settings, layout);

    // Add the unified container to trackContent
    trackContent.appendChild(unifiedContainer);
  }

  /**
   * Create Canvas-based gene visualization
   */
  renderGeneElementsCanvas(container, geneRows, viewport, layout, operons, settings) {
    // Create or update Canvas renderer
    // Note: We use a lightweight wrapper or check if one exists for this container
    // Since the container is recreated on each render, we might need to be careful with resource management

    // Ensure container is empty or properly set up
    container.innerHTML = '';

    // Clean up any previous genes canvas renderer
    this.cleanupCanvasRenderer('genes');

    // We can instantiate the CanvasGenesRenderer directly
    // It handles its own canvas creation and lifecycle
    let rendererGeneRows = geneRows;
    if (this.isCircularModeEnabled(settings)) {
      const circularViewport = this.getCircularFeatureViewport(viewport);
      const options = { includeZeroLength: false };
      rendererGeneRows = geneRows.map(rowGenes =>
        rowGenes.flatMap(gene => this.getFeatureDisplaySegments(gene, viewport, options, circularViewport))
      );
    }

    const renderer = new CanvasGenesRenderer(
      container,
      rendererGeneRows,
      viewport,
      layout,
      operons,
      settings,
      this.genomeBrowser
    );

    // Store reference for cleanup and updates
    this.canvasRenderers.set('genes', renderer);
  }

  /**
   * Create SVG-based gene visualization
   */
  renderGeneElementsSVG(trackContent, geneRows, viewport, operons, layout, settings) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'genes-svg-container');
    svg.style.cssText = `
      display: block;
      width: 100%;
      height: ${layout.totalHeight - layout.rulerHeight}px;
      pointer-events: all;
    `;

    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    const draw = width => {
      defs.replaceChildren();
      GeneShapeCreators.createSpecializedGradients(defs);
      svg.replaceChildren(defs);

      geneRows.slice(0, layout.maxRows).forEach((rowGenes, rowIndex) => {
        rowGenes.forEach(gene => {
          const group = this.createSVGGeneElement(gene, viewport, operons, rowIndex, layout, settings, defs, width);
          if (group) svg.appendChild(group);
        });
      });
    };

    trackContent.appendChild(svg);
    let drawnWidth = trackContent.getBoundingClientRect().width;
    if (drawnWidth > 0) draw(drawnWidth);

    // Tracks can be built off-DOM while other tracks load. Wait for the
    // actual layout width and redraw in CSS pixels when it changes.
    const observer = new ResizeObserver(([entry]) => {
      if (!trackContent.isConnected) {
        // A detached track may receive a zero-width notification before mount.
        if (drawnWidth > 0) observer.disconnect();
        return;
      }
      const width = entry.contentRect.width;
      if (width > 0 && width !== drawnWidth) {
        drawnWidth = width;
        draw(width);
      }
    });
    observer.observe(trackContent);
  }

  /**
   * Create individual SVG gene element
   */
  createSVGGeneElement(gene, viewport, operons, rowIndex, layout, settings, defs, containerWidth) {
    // Handle circular mode positioning
    const isCircular = this.isCircularModeEnabled(settings);
    const chromosome = this.genomeBrowser.currentChromosome;
    const sequence = this.genomeBrowser.currentSequence[chromosome];
    const seqLen = sequence ? sequence.length : 0;

    let adjustedGeneStart = gene.start;
    let adjustedGeneEnd = gene.end;

    // In circular mode, adjust gene positions for viewport that wraps around
    if (isCircular && seqLen > 0) {
      // Check if viewport wraps around (end > seqLen or start < 0)
      if (viewport.end > seqLen) {
        // Viewport wraps from end to start
        const wrappedEnd = viewport.end % seqLen;

        // Case 1: Gene entirely in post-origin region [0, wrappedEnd]
        if (gene.start < wrappedEnd && gene.end <= wrappedEnd) {
          adjustedGeneStart = gene.start + seqLen;
          adjustedGeneEnd = gene.end + seqLen;
        }
        // Case 2: Gene spans origin (start > wrappedEnd, end <= wrappedEnd)
        // This means gene.start is near seqLen and gene.end is near 0
        else if (gene.start > wrappedEnd && gene.end <= wrappedEnd) {
          // Gene spans origin - shift the end portion to come after start
          adjustedGeneStart = gene.start;
          adjustedGeneEnd = gene.end + seqLen;
        }
        // Otherwise: Gene is entirely in pre-origin region, no adjustment needed
      } else if (viewport.start < 0) {
        // Viewport wraps from start to end (scrolling left past origin)
        const wrappedStart = seqLen + viewport.start; // Convert negative to positive position

        // Case 1: Gene entirely in pre-origin region [wrappedStart, seqLen)
        if (gene.start >= wrappedStart && gene.end > wrappedStart) {
          adjustedGeneStart = gene.start - seqLen;
          adjustedGeneEnd = gene.end - seqLen;
        }
        // Case 2: Gene spans origin (start >= wrappedStart, end < wrappedStart)
        else if (gene.start >= wrappedStart && gene.end < wrappedStart) {
          // Gene spans origin - shift the start portion to come before end
          adjustedGeneStart = gene.start - seqLen;
          adjustedGeneEnd = gene.end;
        }
        // Otherwise: Gene is entirely in post-origin region, no adjustment needed
      }
    }

    // Calculate position and dimensions using adjusted coordinates.
    // Gene coordinates are 1-based (GFF/GenBank), while the sequence/base
    // rendering treats viewport positions as 0-based array indices. Subtract 1
    // from the start so the gene's left edge aligns with the left edge of its
    // first base cell. The end needs no adjustment: a 1-based inclusive end maps
    // to the same value as a 0-based exclusive end.
    const geneStart = Math.max(adjustedGeneStart - 1, viewport.start);
    const geneEnd = Math.min(adjustedGeneEnd, viewport.end);
    if (geneEnd <= geneStart) return null;

    // Get positioning parameters - use accurate container width (no ruler offset in SVG)
    const viewportRange = viewport.end - viewport.start;
    const y = layout.topPadding + rowIndex * (layout.geneHeight + layout.rowSpacing);
    const x = ((geneStart - viewport.start) / viewportRange) * containerWidth;
    // Determine minimum width based on gene type
    // Specialized shapes (promoters, etc.) behave like icons and need a larger minimum width
    // Regular genes should be allowed to shrink to trigger the simplified triangular mode
    // tRNA and rRNA should scale proportionally, so use smaller minimum width for them
    const geneType = gene.type ? gene.type.toLowerCase() : 'gene';
    const isSpecialized = GeneShapeCreators.shouldUseSpecializedShape(geneType);
    // RNA types and repeat regions should scale proportionally down to 1px
    const isSmallMinWidthType = ['trna', 'rrna', 'mrna', 'repeat_region'].includes(geneType);
    // Use 1px min for these types to allow proper scaling when zoomed out
    const minWidth = isSpecialized ? (isSmallMinWidthType ? 1 : 8) : 1;

    const elementWidth = Math.max(((geneEnd - geneStart) / viewportRange) * containerWidth, minWidth);
    const elementHeight = layout.geneHeight;

    // Check if gene is partially visible (truncated at left or right edges)
    // Use adjusted coordinates to properly handle circular mode wrapping
    const isLeftTruncated = adjustedGeneStart - 1 < viewport.start;
    const isRightTruncated = adjustedGeneEnd > viewport.end;

    // Create SVG group for the gene
    const geneGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    geneGroup.setAttribute('class', `svg-gene-element ${gene.type.toLowerCase()}`);
    geneGroup.setAttribute('transform', `translate(${x}, ${y})`);

    // Get operon information and color
    const operonInfo = this.genomeBrowser.getGeneOperonInfo(gene, operons);

    // Calculate zoom-based stroke width (consistent for all elements at same zoom level)
    // Base range for "normal" zoom (e.g., 10,000 bp = strokeWidth 1.5)
    const baseRange = 10000;
    const zoomFactor = baseRange / viewportRange;
    // Cap stroke width at user-defined maximum (default 1)
    const maxStrokeWidth = settings.maxBorderWidth !== undefined ? settings.maxBorderWidth : 1;
    const strokeWidth = Math.min(maxStrokeWidth, Math.max(0.3, Math.min(2, 1.5 * zoomFactor)));

    // Create gradient for gene background
    const gradientId = `gene-gradient-${gene.start}-${gene.end}-${rowIndex}`;
    GeneShapeCreators.createSVGGeneGradient(this, defs, gradientId, operonInfo.color);

    // Create gene shape based on strand direction and truncation state
    const geneShape = GeneShapeCreators.createSVGGeneShape(
      this,
      gene,
      elementWidth,
      elementHeight,
      gradientId,
      operonInfo,
      isLeftTruncated,
      isRightTruncated,
      strokeWidth
    );
    geneGroup.appendChild(geneShape);

    // Add gene text label if there's enough space
    if (elementWidth > 30) {
      const geneText = GeneShapeCreators.createSVGGeneText(this, gene, elementWidth, elementHeight, settings);
      if (geneText) {
        geneGroup.appendChild(geneText);
      }
    }

    // Add interaction handlers
    GeneShapeCreators.addSVGGeneInteraction(this, geneGroup, gene, operons, operonInfo, rowIndex);

    return geneGroup;
  }

  /**
   * Toggle track layout mode (Expanded → Compact → Group by Type → Expanded)
   */
  toggleTrackLayout(trackType, buttonElement) {
    if (trackType !== 'genes') return;

    const settings = this.getTrackSettings('genes');
    const currentMode = this.normalizeLayoutMode(settings.layoutMode);

    // Cycle through modes: packed → singleRow → groupByType → packed
    const newMode = this.getLayoutModeInfo(currentMode).next;

    console.log(`Switching ${trackType} layout from ${currentMode} to ${newMode}`);

    // Update settings
    settings.layoutMode = newMode;
    this.trackSettings['genes'] = settings; // Ensure it's saved back

    // Update button appearance
    this.updateLayoutButtonAppearance(buttonElement, newMode);

    // Report the now-active layout in the status bar below the track
    const newInfo = this.getLayoutModeInfo(newMode);
    const statusMessage = `Genes & Features layout: ${newInfo.label}`;
    if (this.genomeBrowser.uiManager) {
      this.genomeBrowser.uiManager.updateStatus(statusMessage, { highlight: true, restore: true });
    } else if (this.genomeBrowser.updateStatus) {
      this.genomeBrowser.updateStatus(statusMessage);
    }

    // Refresh the track to apply changes
    this.refreshTrack(trackType);
  }

  /**
   * Normalize a layout mode to one of the three supported arrangements.
   * Migrates legacy keys: 'expanded' and 'compact' were both row-packing
   * arrangements that differed only in glyph size, so they collapse to 'packed'.
   */
  normalizeLayoutMode(mode) {
    if (mode === 'singleRow' || mode === 'packed' || mode === 'groupByType') return mode;
    // Legacy 'expanded'/'compact' (and anything unknown) → packed rows
    return 'packed';
  }

  /**
   * Single source of truth for layout-mode presentation: icon, human label,
   * and the mode reached by cycling. Click order: packed → singleRow → groupByType → packed.
   *   - packed:      first row as much as possible, overflow into more rows on overlap
   *   - singleRow:   all features on one row, overlaps allowed
   *   - groupByType: one row per feature type, overlaps allowed
   */
  getLayoutModeInfo(mode) {
    const layoutInfo = {
      packed: { icon: 'fa-bars', label: 'Packed Rows', next: 'singleRow' },
      singleRow: { icon: 'fa-ellipsis-h', label: 'Single Row', next: 'groupByType' },
      groupByType: { icon: 'fa-layer-group', label: 'Group by Type', next: 'packed' },
    };
    return layoutInfo[this.normalizeLayoutMode(mode)];
  }

  /**
   * Toggle circular browsing mode for genes track
   * When enabled, navigation wraps around from end to start and vice versa
   */
  toggleCircularMode(button) {
    const currentSettings = this.getTrackSettings('genes');
    const newCircularMode = !currentSettings.circularMode;

    console.log(`🔄 Toggling circular mode: ${currentSettings.circularMode} → ${newCircularMode}`);

    // Update settings
    this.trackSettings = this.trackSettings || {};
    this.trackSettings.genes = { ...currentSettings, circularMode: newCircularMode };

    // Save to config
    if (this.genomeBrowser.configManager) {
      this.genomeBrowser.configManager.set('tracks.genes.settings.circularMode', newCircularMode);
    }

    // Update button appearance
    button.innerHTML = newCircularMode
      ? '<i class="fas fa-circle-notch"></i>'
      : '<i class="fas fa-long-arrow-alt-right"></i>';
    this.setTrackControlHint(
      button,
      newCircularMode
        ? 'Circular mode is on. Click to disable wraparound navigation.'
        : 'Circular mode is off. Click to enable wraparound navigation.'
    );
    button.classList.toggle('active', newCircularMode);

    // Update navigation manager with circular mode state
    if (this.genomeBrowser.navigationManager) {
      this.genomeBrowser.navigationManager.setCircularMode(newCircularMode);
    }

    // Refresh the current view to apply changes
    if (this.genomeBrowser.refreshCurrentView) {
      this.genomeBrowser.refreshCurrentView();
    } else {
      // Fallback: refresh the genes track directly
      this.refreshTrack('genes');
    }

    console.log(`🔄 Circular mode ${newCircularMode ? 'enabled' : 'disabled'}`);
  }

  /**
   * Update circular mode button display to match current trackSettings
   * Called when switching tabs to sync button UI with restored settings
   */
  updateCircularModeButton() {
    const circularBtn = document.querySelector('.track-circular-btn');
    if (!circularBtn) return;

    const isCircular = this.getTrackSettings('genes').circularMode || false;
    circularBtn.innerHTML = isCircular
      ? '<i class="fas fa-circle-notch"></i>'
      : '<i class="fas fa-long-arrow-alt-right"></i>';
    this.setTrackControlHint(
      circularBtn,
      isCircular
        ? 'Circular mode is on. Click to disable wraparound navigation.'
        : 'Circular mode is off. Click to enable wraparound navigation.'
    );
    circularBtn.classList.toggle('active', isCircular);
  }

  /**
   * Update the layout toggle button appearance based on mode
   */
  updateLayoutButtonAppearance(buttonElement, mode) {
    if (!buttonElement) return;

    const info = this.getLayoutModeInfo(mode);
    const nextLabel = this.getLayoutModeInfo(info.next).label;

    buttonElement.innerHTML = `<i class="fas ${info.icon}"></i>`;
    // Tooltip states the currently active mode and what a click switches to
    this.setTrackControlHint(buttonElement, `Layout: ${info.label}. Click to switch to ${nextLabel}.`);
    // Expose active mode for styling / inspection
    buttonElement.dataset.layoutMode = mode;
  }

  /**
   * Sync the genes layout button with current settings (called after settings modal save)
   */
  syncGenesLayoutButton() {
    const layoutBtn = document.querySelector('.gene-track .track-layout-btn');
    if (!layoutBtn) return;

    const settings = this.getTrackSettings('genes');
    const currentMode = this.normalizeLayoutMode(settings.layoutMode);
    this.updateLayoutButtonAppearance(layoutBtn, currentMode);
  }

  /**
   * Calculate layout parameters for gene track
   */
  calculateGeneTrackLayout(geneRows, settings) {
    const layoutMode = this.normalizeLayoutMode(settings?.layoutMode);

    // Glyph size is fixed (full-size with labels) across all layout modes
    const geneHeight = settings?.geneHeight || 12;
    const rowSpacing = 6;
    const rulerHeight = 35;
    const bottomPadding = 0;

    // Apply maximal rows setting
    const maxRows = settings?.maxRows || 6;
    const effectiveRows = Math.min(geneRows.length, maxRows);

    // Check if first row contains upward-extending elements (promoters/terminators)
    // These elements extend above their bounding box and need extra top padding
    let topPadding = 2;
    if (geneRows.length > 0 && geneRows[0] && geneRows[0].length > 0) {
      const hasUpwardElements = geneRows[0].some(gene => {
        const geneType = (gene.type || '').toLowerCase();
        return geneType === 'promoter' || geneType === 'terminator';
      });
      if (hasUpwardElements) {
        // Add extra padding for upward-extending elements (approximately geneHeight * 0.8)
        topPadding = Math.max(2, Math.round(geneHeight * 0.8));
      }
    }

    return {
      geneHeight,
      rowSpacing,
      rulerHeight,
      topPadding,
      bottomPadding,
      maxRows,
      effectiveRows,
      totalHeight: rulerHeight + topPadding + effectiveRows * (geneHeight + rowSpacing) - rowSpacing + bottomPadding,
      layoutMode, // Pass this through for renderer to use
    };
  }

  /**
   * Get current gene track settings for refresh operations
   */
  getGeneTrackSettings() {
    // Delegate to the unified getTrackSettings method
    return this.getTrackSettings('genes');
  }

  /**
   * Create individual gene element with improved structure
   */
  createGeneElement(gene, viewport, operons, rowIndex, layout, settings) {
    const geneElement = document.createElement('div');

    // Configure element class and style
    this.configureGeneElementAppearance(geneElement, gene, viewport, operons, settings);

    // Set position
    this.setGeneElementPosition(geneElement, gene, viewport, rowIndex, layout, settings);

    // Add interaction handlers
    this.addGeneElementHandlers(geneElement, gene, operons);

    return geneElement;
  }

  /**
   * Configure gene element appearance and styling
   */
  configureGeneElementAppearance(geneElement, gene, viewport, operons, settings) {
    // Normalize gene type for CSS class
    let geneType = gene.type.toLowerCase();
    if (geneType.includes('rna') && !['mrna', 'trna', 'rrna'].includes(geneType)) {
      geneType = 'misc_feature';
    }

    geneElement.className = `gene-element ${geneType}`;

    // Add data attributes for reliable gene identification
    geneElement.setAttribute('data-gene-start', gene.start);
    geneElement.setAttribute('data-gene-end', gene.end);
    geneElement.setAttribute('data-gene-type', gene.type);
    const geneNameAttr2 = this.genomeBrowser.getQualifierValue(gene.qualifiers, 'gene');
    if (geneNameAttr2) {
      geneElement.setAttribute('data-gene-name', geneNameAttr2);
    }
    const locusTagAttr2 = this.genomeBrowser.getQualifierValue(gene.qualifiers, 'locus_tag');
    if (locusTagAttr2) {
      geneElement.setAttribute('data-locus-tag', locusTagAttr2);
    }

    // Get operon information and assign color
    const operonInfo = this.genomeBrowser.getGeneOperonInfo(gene, operons);

    // Override CSS background with operon-based color, UNLESS it's a primer
    if (geneType !== 'primer') {
      geneElement.style.background = `linear-gradient(135deg, ${operonInfo.color}, ${this.lightenColor(operonInfo.color, 20)})`;
      geneElement.style.borderColor = this.darkenColor(operonInfo.color, 20);
    }

    // Add operon-specific CSS classes
    if (operonInfo.isInOperon) {
      geneElement.classList.add('in-operon');
    } else {
      geneElement.classList.add('single-gene');
    }

    // Add user-defined feature styling
    if (gene.userDefined) {
      geneElement.classList.add('user-defined-feature');
    }

    if (gene.strand === -1) {
      geneElement.classList.add('reverse-strand');
    }

    // Check if this gene should be selected (maintain selection state)
    if (
      this.genomeBrowser.selectedGene &&
      this.genomeBrowser.selectedGene.gene &&
      this.genomeBrowser.selectedGene.gene.start === gene.start &&
      this.genomeBrowser.selectedGene.gene.end === gene.end &&
      this.genomeBrowser.selectedGene.gene.type === gene.type
    ) {
      geneElement.classList.add('selected');
    }
  }

  /**
   * Set gene element position and dimensions
   */
  setGeneElementPosition(geneElement, gene, viewport, rowIndex, layout, settings) {
    // Gene coordinates are 1-based; viewport/base rendering is 0-based. Subtract
    // 1 from the start so the gene's left edge aligns with its first base cell.
    const geneStart = Math.max(gene.start - 1, viewport.start);
    const geneEnd = Math.min(gene.end, viewport.end);
    const left = ((geneStart - viewport.start) / (viewport.end - viewport.start)) * 100;
    const width = ((geneEnd - geneStart) / (viewport.end - viewport.start)) * 100;

    geneElement.style.left = `${left}%`;
    geneElement.style.width = `${Math.max(width, 0.3)}%`;

    // Ensure minimum visibility
    if (width < 0.5) {
      geneElement.style.minWidth = '8px';
    }

    // Position based on row arrangement - only show if within maxRows
    if (rowIndex < layout.maxRows) {
      geneElement.style.top = `${layout.rulerHeight + layout.topPadding + rowIndex * (layout.geneHeight + layout.rowSpacing)}px`;
      geneElement.style.height = `${layout.geneHeight}px`;
      geneElement.style.display = 'block';
    } else {
      // Hide genes beyond maxRows
      geneElement.style.display = 'none';
      return; // Don't process text content for hidden genes
    }

    // Apply font settings
    const fontSize = settings?.fontSize || 11;
    const fontFamily = settings?.fontFamily || 'Arial, sans-serif';
    geneElement.style.fontSize = `${fontSize}px`;
    geneElement.style.fontFamily = fontFamily;
    geneElement.style.lineHeight = `${layout.geneHeight}px`;

    // Set text content and shape based on available space
    const geneName =
      this.genomeBrowser.getQualifierValue(gene.qualifiers, 'gene') ||
      this.genomeBrowser.getQualifierValue(gene.qualifiers, 'locus_tag') ||
      this.genomeBrowser.getQualifierValue(gene.qualifiers, 'product') ||
      gene.type;

    if (width < 1.0) {
      // Very small genes: use triangle shape with directional indicator
      geneElement.classList.add('gene-triangle-shape');
      geneElement.innerHTML = gene.strand === -1 ? '◀' : '▶';
      geneElement.style.textAlign = 'center';
      geneElement.style.fontSize = '10px';
      geneElement.style.lineHeight = `${layout.geneHeight}px`;
      geneElement.style.fontWeight = 'bold';
    } else if (width < 2.0) {
      // Small genes: use arrow indicator with abbreviated name
      geneElement.classList.add('gene-arrow-shape');
      const arrow = gene.strand === -1 ? '◂' : '▸';
      const shortName = geneName.length > 2 ? geneName.substring(0, 2) : geneName;
      geneElement.innerHTML = `${arrow}${shortName}`;
      geneElement.style.fontSize = '9px';
      geneElement.style.fontWeight = 'bold';
    } else if (width > 2) {
      geneElement.textContent = geneName.length > 12 ? geneName.substring(0, 12) + '...' : geneName;
    } else {
      geneElement.textContent = geneName.substring(0, 3);
    }

    // Create comprehensive tooltip
    this.setGeneElementTooltip(geneElement, gene, geneName, rowIndex);
  }

  /**
   * Set comprehensive tooltip for gene element
   */
  setGeneElementTooltip(geneElement, gene, geneName, rowIndex) {
    const geneInfo = `${geneName} (${gene.type})`;
    const positionInfo = `${gene.start}-${gene.end} (${gene.strand === -1 ? '-' : '+'} strand)`;
    const operonInfo = this.genomeBrowser.getGeneOperonInfo(gene, []);
    const operonInfo_display = operonInfo.isInOperon ? `\nOperon: ${operonInfo.operonName}` : '\nSingle gene';
    const rowInfo = `\nRow: ${rowIndex + 1}`;

    geneElement.title = `${geneInfo}\nPosition: ${positionInfo}${operonInfo_display}${rowInfo}`;
  }

  /**
   * Add interaction handlers to gene element
   */
  addGeneElementHandlers(geneElement, gene, operons) {
    geneElement.addEventListener('click', () => {
      const operonInfo = this.genomeBrowser.getGeneOperonInfo(gene, operons);
      this.showGeneDetails(gene, operonInfo);
    });
  }

  /**
   * Add statistics and update sidebar with improved organization
   */
  addGeneTrackStatistics(container, visibleGenes, operons, settings, layout) {
    // If layout not provided, calculate it (for backward compatibility)
    if (!layout) {
      const geneRows = this.arrangeGenesInRows(
        visibleGenes,
        this.getCurrentViewport().start,
        this.getCurrentViewport().end,
        operons,
        settings
      );
      layout = this.calculateGeneTrackLayout(geneRows, settings);
    }

    const geneRows = this.arrangeGenesInRows(
      visibleGenes,
      this.getCurrentViewport().start,
      this.getCurrentViewport().end,
      operons,
      settings
    );

    // Count visible and hidden genes

    let visibleGenesCount = 0;
    let hiddenGenesCount = 0;

    geneRows.forEach((rowGenes, rowIndex) => {
      if (rowIndex < layout.maxRows) {
        visibleGenesCount += rowGenes.length;
      } else {
        hiddenGenesCount += rowGenes.length;
      }
    });

    // Create statistics text
    const rows = Math.min(geneRows.length, layout.maxRows);
    const statsText = rows === 1 ? '{{features}} features in {{rows}} row' : '{{features}} features in {{rows}} rows';
    const statsElement = this.createStatsElement('', 'gene-stats', `top: ${layout.rulerHeight + 5}px;`);
    const stats = document.createElement('span');
    stats.textContent = `${visibleGenesCount} features in ${rows} ${rows === 1 ? 'row' : 'rows'}`;
    window.i18nManager?.bindMessage(stats, statsText, { features: visibleGenesCount, rows });
    statsElement.appendChild(stats);
    if (hiddenGenesCount > 0) {
      const hidden = document.createElement('span');
      hidden.textContent = `(${hiddenGenesCount} hidden)`;
      window.i18nManager?.bindMessage(hidden, '({{count}} hidden)', { count: hiddenGenesCount });
      statsElement.append(' ', hidden);
    }
    container.appendChild(statsElement);

    // Update sidebar operons panel
    const visibleOperons = new Set();
    geneRows.forEach((rowGenes, rowIndex) => {
      if (rowIndex < layout.maxRows) {
        rowGenes.forEach(gene => {
          const operonInfo = this.genomeBrowser.getGeneOperonInfo(gene, operons);
          if (operonInfo.isInOperon) {
            visibleOperons.add(operonInfo.operonName);
          }
        });
      }
    });

    this.updateOperonsPanel(operons, visibleOperons);
  }

  createSequenceLineTrack(chromosome, sequence) {
    const { track, trackContent } = this.createTrackBase('sequenceLine', chromosome);
    const viewport = this.getCurrentViewport();

    // Get subsequence for current viewport
    const subsequence = this.getWrappedSequence(sequence, viewport.start, viewport.end, chromosome);

    // Get track settings for sequence line track
    const settings = this.getTrackSettings('sequenceLine');
    console.log('🔧 [createSequenceLineTrack] Using settings:', settings);

    // Create single-line sequence display with settings
    const seqDisplay = this.createSequenceDisplay(subsequence, viewport, settings);
    trackContent.appendChild(seqDisplay);

    // Restore header state if it was previously hidden
    console.log('🔧 [TrackRenderer] Restoring header state for sequence-line track');
    this.restoreHeaderState(track, 'sequence-line');

    return track;
  }

  /**
   * Create high-performance Canvas-based sequence display
   */
  createSequenceDisplay(subsequence, viewport, settings = {}) {
    // Create container for Canvas renderer
    const seqDisplay = document.createElement('div');
    seqDisplay.className = 'sequence-single-line sequence-canvas-container';
    seqDisplay.style.cssText = `
            position: relative;
            min-height: 20px;
            height: auto;
            max-height: ${settings.maxHeight || 50}px;
            overflow: hidden;
            width: 100%;
        `;

    // Generate unique ID for this track instance
    const trackId = `sequence-track-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    seqDisplay.setAttribute('data-track-id', trackId);

    console.log('🎨 [TrackRenderer] Creating Canvas-based sequence display:', {
      subsequenceLength: subsequence.length,
      viewport: viewport,
      trackId: trackId,
    });

    // Check if CanvasSequenceRenderer is available
    if (typeof CanvasSequenceRenderer === 'undefined') {
      console.warn('⚠️ [TrackRenderer] CanvasSequenceRenderer not available, falling back to DOM rendering');
      return this.createSequenceDisplayFallback(subsequence, viewport);
    }

    // Create Canvas renderer with settings-based options
    const canvasOptions = {
      fontSize: settings.fontSize || 14,
      fontFamily: settings.fontFamily || 'Courier New, monospace',
      fontWeight: 'bold',
      backgroundColor: 'transparent',
      adaptiveHeight: settings.adaptiveHeight !== false,
      minHeight: 20,
      maxHeight: settings.maxHeight || 50,
      padding: 2,
      // Protein translation options
      showProteinTranslation: settings.showProteinTranslation || false,
      proteinTranslationMode: settings.proteinTranslationMode || 'all_frames',
      proteinFramesToShow: settings.proteinFramesToShow || [1, 2, 3],
      proteinFontSize: settings.proteinFontSize || 12,
    };

    try {
      const canvasRenderer = new CanvasSequenceRenderer(
        seqDisplay,
        subsequence,
        viewport,
        canvasOptions,
        this.genomeBrowser
      );

      // Store renderer for cleanup and updates
      this.canvasRenderers.set(trackId, canvasRenderer);

      // Update parent track content height after renderer is ready
      setTimeout(() => {
        this.updateSequenceTrackHeight(seqDisplay, canvasRenderer.canvasHeight);
      }, 100);

      console.log('✅ [TrackRenderer] Canvas sequence renderer created successfully');

      return seqDisplay;
    } catch (error) {
      console.error('❌ [TrackRenderer] Failed to create Canvas renderer:', error);
      // Fall back to DOM rendering if Canvas fails
      return this.createSequenceDisplayFallback(subsequence, viewport);
    }
  }

  /**
   * Fallback DOM-based sequence display for compatibility
   */
  createSequenceDisplayFallback(subsequence, viewport) {
    console.log('🔄 [TrackRenderer] Using DOM fallback for sequence display');

    const seqDisplay = document.createElement('div');
    seqDisplay.className = 'sequence-single-line sequence-dom-fallback';
    seqDisplay.style.cssText = `
            position: relative;
            min-height: 20px;
            height: auto;
            max-height: 50px;
            overflow: hidden;
            width: 100%;
            white-space: nowrap;
        `;

    // Simplified DOM rendering with basic adaptive sizing

    const adaptiveHeight = Math.max(20, 14 * 1.4);
    seqDisplay.style.height = `${adaptiveHeight}px`;

    // Create sequence bases with basic positioning
    for (let i = 0; i < subsequence.length; i++) {
      const baseElement = this.createBaseElement(subsequence[i], i, viewport, 14, 9.5);
      seqDisplay.appendChild(baseElement);
    }

    // Apply basic adaptive sizing
    setTimeout(() => {
      this.adjustSequenceDisplay(seqDisplay, subsequence, viewport);
    }, 100);

    return seqDisplay;
  }

  /**
   * Adjust sequence display after DOM is rendered
   */
  adjustSequenceDisplay(seqDisplay, subsequence, viewport) {
    if (!seqDisplay.parentElement) return;

    // Get actual container width
    const containerWidth = seqDisplay.parentElement.getBoundingClientRect().width || 800;
    const sequenceLength = viewport.end - viewport.start;

    // Measure actual character width for accurate calculation
    const measurements = [];
    const charCounts = [16, 32, 64]; // Use different character counts for validation

    charCounts.forEach(count => {
      const testElement = document.createElement('span');
      testElement.textContent = 'ATCG'.repeat(count / 4);
      testElement.style.cssText = `
                font-family: 'Courier New', monospace;
                font-size: 14px;
                font-weight: 600;
                visibility: hidden;
                position: absolute;
                white-space: nowrap;
                letter-spacing: 1px;
            `;
      document.body.appendChild(testElement);
      const totalWidth = testElement.offsetWidth;
      const charWidth = totalWidth / count;
      document.body.removeChild(testElement);

      if (charWidth > 0) {
        measurements.push(charWidth);
      }
    });

    // Calculate average and use most consistent measurement
    const average = measurements.reduce((a, b) => a + b, 0) / measurements.length;
    const mostConsistent = measurements.reduce((prev, current) =>
      Math.abs(current - average) < Math.abs(prev - average) ? current : prev
    );

    const measuredCharWidth = mostConsistent > 0 ? mostConsistent : 9.5;

    // Use measured width or fallback
    const charWidth = measuredCharWidth > 0 ? measuredCharWidth : 9.5;
    // FIX: Don't add extra spacing - letter-spacing is already included in measurement
    const effectiveCharWidth = charWidth; // Remove +1 extra spacing

    // Recalculate with actual dimensions and measured character width - ADAPTIVE
    const maxFontSize = 20; // Increased max for better visibility
    const minFontSize = 6; // Increased min for readability
    const availableWidth = containerWidth; // FIX: Use 100% of container width
    const maxCharWidth = availableWidth / sequenceLength;

    let fontSize = maxFontSize;
    let estimatedCharWidth = fontSize * 0.6;

    // More sophisticated adaptive sizing with finer control
    while (estimatedCharWidth > maxCharWidth && fontSize > minFontSize) {
      fontSize -= 0.25; // Smaller increments for finer control
      estimatedCharWidth = fontSize * 0.6;
    }

    const finalFontSize = Math.max(minFontSize, Math.min(maxFontSize, fontSize));
    const finalCharWidth = availableWidth / sequenceLength;

    // Update container height based on final font size
    const adaptiveHeight = Math.max(20, finalFontSize * 1.4);
    seqDisplay.style.height = `${adaptiveHeight}px`;

    console.log('🔧 [TrackRenderer] Adjusted sequence display:', {
      containerWidth,
      sequenceLength,
      charWidth,
      effectiveCharWidth,
      finalFontSize,
      finalCharWidth,
      measurements: measurements.map(m => m.toFixed(3)),
      average: average.toFixed(3),
      selectedWidth: measuredCharWidth.toFixed(3),
    });

    // FIX: Update all base elements with percentage-based positioning for exact fit
    const baseElements = seqDisplay.querySelectorAll('.sequence-base-inline');
    const totalSequenceLength = baseElements.length;
    const exactCharWidth = 100 / totalSequenceLength; // Use percentage

    baseElements.forEach((element, index) => {
      const leftPosition = index * exactCharWidth;
      element.style.left = `${leftPosition}%`;
      element.style.width = `${exactCharWidth}%`;
      element.style.fontSize = `${finalFontSize}px`;
      element.style.boxSizing = 'border-box';
    });
  }

  /**
   * Create individual base element
   */

  createGCTrack(chromosome, sequence) {
    const { track, trackContent } = this.createTrackBase('gc', chromosome);
    const viewport = this.getCurrentViewport();

    // The plot fills the track content, so the height setting sizes the track.
    // A height restored from a resize-handle drag still overrides it afterwards.
    const settingsHeight = parseInt(this.getTrackSettings('gc').height);
    if (settingsHeight > 0) {
      trackContent.style.height = `${settingsHeight}px`;
    }

    trackContent.appendChild(this.createGCVisualizationForViewport(chromosome, sequence, viewport));

    // Restore header state if it was previously hidden
    this.restoreHeaderState(track, 'gc');

    return track;
  }

  createVariantTrack(chromosome) {
    // Check if we have multiple VCF files
    const vcfFiles = this.genomeBrowser.multiFileManager.getVcfFiles();

    if (vcfFiles.length > 1) {
      // Create multiple variant tracks
      return this.createMultipleVariantTracks(chromosome, vcfFiles);
    } else if (vcfFiles.length === 1) {
      // Create single variant track with file-specific header
      return this.createSingleVariantTrack(chromosome, vcfFiles[0]);
    } else {
      // Fallback to legacy mode
      return this.createLegacyVariantTrack(chromosome);
    }
  }

  createLegacyVariantTrack(chromosome) {
    const { track, trackContent } = this.createTrackBase('variants', chromosome);
    const viewport = this.getCurrentViewport();

    // Get variant track settings
    const settings = this.getTrackSettings('variants');

    // Check if we have any variant data at all
    if (!this.genomeBrowser.currentVariants || Object.keys(this.genomeBrowser.currentVariants).length === 0) {
      const noDataMsg = this.createNoDataMessage(
        'No VCF file loaded. Load a VCF file to see variants.',
        'no-variants-message'
      );
      trackContent.appendChild(noDataMsg);
      return track;
    }

    // Get and filter variants
    const variants = this.genomeBrowser.currentVariants[chromosome] || [];
    const visibleVariants = this.filterFeaturesByViewport(variants, viewport);

    console.log(`Displaying ${visibleVariants.length} variants in region ${viewport.start}-${viewport.end}`);

    if (visibleVariants.length === 0) {
      const noVariantsMsg = this.createNoDataMessage('No variants in this region', 'no-variants-message');
      trackContent.appendChild(noVariantsMsg);
    } else {
      this.renderVariantElements(trackContent, visibleVariants, viewport, settings);
    }

    // Restore header state if it was previously hidden
    this.restoreHeaderState(track, 'variants');

    return track;
  }

  /**
   * Render variant elements
   */
  renderVariantElements(trackContent, visibleVariants, viewport, settings = {}) {
    // Apply quality filter if set
    let filteredVariants = visibleVariants;
    if (settings.minQuality > 0) {
      filteredVariants = visibleVariants.filter(v => (v.quality || 0) >= settings.minQuality);
    }

    // Apply max display count limit
    const maxDisplayCount = settings.maxDisplayCount || 200;
    if (filteredVariants.length > maxDisplayCount) {
      filteredVariants = filteredVariants.slice(0, maxDisplayCount);
    }

    // Assign row indices for vertical stacking if needed
    filteredVariants = this.assignVariantRowIndices(filteredVariants, viewport);

    filteredVariants.forEach((variant, index) => {
      const variantElement = this.createVariantElement(variant, viewport, settings);
      trackContent.appendChild(variantElement);
    });
  }

  /**
   * Assign row indices to variants for vertical stacking
   */
  assignVariantRowIndices(variants, viewport) {
    // Simple row assignment - variants that overlap get different rows
    const rows = [];

    variants.forEach(variant => {
      let assignedRow = 0;

      // Find a row where this variant doesn't overlap with existing variants
      for (let i = 0; i < rows.length; i++) {
        const canFit = !rows[i].some(existingVariant => {
          return !(variant.end < existingVariant.start || variant.start > existingVariant.end);
        });

        if (canFit) {
          assignedRow = i;
          break;
        }

        // If can't fit in this row, try next row
        assignedRow = i + 1;
      }

      // Initialize row if needed
      if (!rows[assignedRow]) {
        rows[assignedRow] = [];
      }

      rows[assignedRow].push(variant);
      variant.rowIndex = assignedRow;
    });

    return variants;
  }

  /**
   * Create individual variant element
   */
  createVariantElement(variant, viewport, settings = {}) {
    const variantElement = document.createElement('div');
    variantElement.className = 'variant-element';

    // Calculate position and dimensions
    const variantStart = Math.max(variant.start, viewport.start);
    const variantEnd = Math.min(variant.end, viewport.end);
    const left = ((variantStart - viewport.start) / (viewport.end - viewport.start)) * 100;
    const width = Math.max(((variantEnd - variantStart) / (viewport.end - viewport.start)) * 100, 0.2);

    // Get variant color based on settings
    const variantColor = this.getVariantColor(variant, settings);

    // Get dimensions from settings
    const elementHeight = settings.elementHeight || 12;
    const rowSpacing = settings.rowSpacing || 8;

    variantElement.style.cssText = `
            left: ${left}%;
            width: ${width}%;
            height: ${elementHeight}px;
            top: ${20 + (variant.rowIndex || 0) * (elementHeight + rowSpacing)}px;
            position: absolute;
            background: ${variantColor};
            border-radius: 2px;
            cursor: pointer;
        `;

    // Create variant tooltip and click handler
    this.addVariantInteraction(variantElement, variant);

    return variantElement;
  }

  /**
   * Get variant color based on settings
   */
  getVariantColor(variant, settings = {}) {
    const colorMode = settings.colorMode || 'type';

    switch (colorMode) {
      case 'type':
        return this.getVariantColorByType(variant, settings);
      case 'impact':
        return this.getVariantColorByImpact(variant, settings);
      case 'quality':
        return this.getVariantColorByQuality(variant, settings);
      case 'custom':
        return settings.customColor || '#e74c3c';
      default:
        return '#e74c3c';
    }
  }

  /**
   * Get variant color by type (SNP/INDEL/SV)
   */
  getVariantColorByType(variant, settings = {}) {
    const type = this.classifyVariantType(variant);

    switch (type) {
      case 'SNP':
        return settings.snpColor || '#e74c3c';
      case 'INDEL':
        return settings.indelColor || '#3498db';
      case 'SV':
        return settings.svColor || '#9b59b6';
      default:
        return '#e74c3c';
    }
  }

  /**
   * Get variant color by impact severity
   */
  getVariantColorByImpact(variant, settings = {}) {
    // Try to get impact from variant info or analysis
    const impact = variant.impact || variant.severity || 'MODIFIER';

    switch (impact.toUpperCase()) {
      case 'HIGH':
        return settings.highImpactColor || '#e74c3c';
      case 'MODERATE':
        return settings.moderateImpactColor || '#f39c12';
      case 'LOW':
        return settings.lowImpactColor || '#2ecc71';
      case 'MODIFIER':
      default:
        return settings.modifierImpactColor || '#95a5a6';
    }
  }

  /**
   * Get variant color by quality score
   */
  getVariantColorByQuality(variant, settings = {}) {
    const quality = parseFloat(variant.quality) || 0;
    const minQuality = settings.minQuality || 0;
    const maxQuality = 100; // Assume max quality is 100

    if (quality < minQuality) {
      return '#cccccc'; // Gray for low quality
    }

    // Gradient from red (low) to green (high)
    const ratio = Math.min(quality / maxQuality, 1);
    const r = Math.floor(255 * (1 - ratio));
    const g = Math.floor(255 * ratio);
    const b = 0;

    return `rgb(${r}, ${g}, ${b})`;
  }

  /**
   * Classify variant type based on ref and alt alleles
   */
  classifyVariantType(variant) {
    const ref = (variant.ref || '').toUpperCase();
    const alt = (variant.alt || '').toUpperCase();
    if (alt.startsWith('<') || alt.includes('[') || alt.includes(']')) return 'SV';

    // Check for structural variants
    if (variant.type) {
      const type = variant.type.toUpperCase();
      if (
        type.includes('SV') ||
        type.includes('DEL') ||
        type.includes('DUP') ||
        type.includes('INV') ||
        type.includes('BND') ||
        type.includes('CNV')
      ) {
        return 'SV';
      }
      if (type.includes('SNP') || type.includes('SNV')) {
        return 'SNP';
      }
      if (type.includes('INDEL') || type.includes('INS') || type.includes('DEL')) {
        return 'INDEL';
      }
    }

    // Classify based on allele lengths
    const refLen = ref.length;
    const altLen = alt.length;

    // SNP: single nucleotide substitution
    if (refLen === 1 && altLen === 1 && ref !== alt) {
      return 'SNP';
    }

    // INDEL: insertion or deletion
    if (refLen !== altLen) {
      return 'INDEL';
    }

    // Multi-nucleotide substitution (MNP)
    if (refLen > 1 && refLen === altLen) {
      return 'SNP'; // Treat as SNP for coloring purposes
    }

    // Structural variant: large changes
    if (Math.abs(refLen - altLen) > 50 || refLen > 50 || altLen > 50) {
      return 'SV';
    }

    // Default to SNP
    return 'SNP';
  }

  /**
   * Add interaction handlers to variant element
   */
  addVariantInteraction(variantElement, variant) {
    // Basic tooltip for quick info
    const variantInfo =
      `Variant: ${variant.id || 'Unknown'}\n` +
      `Position: ${(variant._sourceStart ?? variant.start) + 1}\n` + // Convert to 1-based
      `Ref: ${variant.ref || 'N/A'}\n` +
      `Alt: ${variant.alt || 'N/A'}\n` +
      `Quality: ${variant.quality || 'N/A'}`;

    variantElement.title = variantInfo;

    // Enhanced click handler with detailed analysis
    variantElement.addEventListener('click', async event => {
      event.stopPropagation();

      try {
        // Show loading state
        this.showVariantAnalysisLoading();

        // Initialize variant analyzer if not already done
        if (!this.variantAnalyzer) {
          this.variantAnalyzer = new VariantAnalyzer(this.genomeBrowser);
        }

        // Perform comprehensive analysis
        const analysis = await this.variantAnalyzer.analyzeVariant(variant);

        // Display results in sidebar
        this.displayVariantAnalysis(analysis);
      } catch (error) {
        console.error('Error analyzing variant:', error);
        this.showVariantAnalysisError(error.message);
      }
    });

    // Add hover effects
    variantElement.addEventListener('mouseenter', () => {
      variantElement.style.transform = 'scaleY(1.2)';
      variantElement.style.zIndex = '10';
    });

    variantElement.addEventListener('mouseleave', () => {
      variantElement.style.transform = 'scaleY(1)';
      variantElement.style.zIndex = '1';
    });
  }

  /**
   * Show loading state for variant analysis
   */
  showVariantAnalysisLoading() {
    const variantSection = document.getElementById('variantDetailsSection');
    const variantContent = document.getElementById('variantDetailsContent');

    if (!variantSection || !variantContent) {
      console.error('Variant details section not found in sidebar');
      return;
    }

    const header = variantSection.querySelector('h3');
    if (header) {
      header.textContent = 'Variant Details';
      header.classList.remove('read-mutation-title');
    }

    // Show loading content
    variantContent.innerHTML = `
            <div class="variant-loading">
                <div class="loading-spinner">
                    <i class="fas fa-spinner fa-spin"></i>
                </div>
                <p data-i18n-copy>Analyzing variant impact...</p>
                <div class="loading-steps">
                    <div class="step active" data-i18n-copy>📍 Identifying genomic location</div>
                    <div class="step" data-i18n-copy>🧬 Finding affected genes</div>
                    <div class="step" data-i18n-copy>⚡ Predicting functional impact</div>
                    <div class="step" data-i18n-copy>🔬 Analyzing amino acid changes</div>
                </div>
            </div>
        `;

    // Show variant details panel and scroll sidebar to it
    this.genomeBrowser.showVariantDetailsPanel();
  }

  /**
   * Display comprehensive variant analysis results
   */
  displayVariantAnalysis(analysis) {
    const variantContent = document.getElementById('variantDetailsContent');

    if (!variantContent) {
      console.error('Variant details content area not found');
      return;
    }

    // Generate detailed HTML report
    const reportHTML = this.variantAnalyzer.generateVariantReport(analysis);

    // Reset section header if it was changed by read mutation selection
    const variantDetailsSection = document.getElementById('variantDetailsSection');
    if (variantDetailsSection) {
      const header = variantDetailsSection.querySelector('h3');
      if (header) {
        header.textContent = 'Variant Details';
        header.classList.remove('read-mutation-title');
      }
    }

    // Add analysis timestamp and summary stats
    const summaryHTML = `
            <div class="analysis-summary">
                <div class="analysis-timestamp">
                    <i class="fas fa-clock"></i>
                    Analysis completed: ${new Date().toLocaleTimeString()}
                </div>
                <div class="analysis-stats">
                    <span class="stat-item">
                        <i class="fas fa-dna"></i>
                        ${analysis.affectedGenes.length} features affected
                    </span>
                    <span class="stat-item">
                        <i class="fas fa-exclamation-triangle"></i>
                        ${this.genomeBrowser.escapeHtml(String(analysis.impact.severity))} impact
                    </span>
                </div>
            </div>
        `;

    variantContent.innerHTML = summaryHTML + reportHTML;

    // Scroll to top of analysis
    variantContent.scrollTop = 0;

    // Show variant details panel and scroll sidebar to it
    this.genomeBrowser.showVariantDetailsPanel();

    console.log('Variant analysis displayed:', analysis);
  }

  /**
   * Show error message for variant analysis
   */
  showVariantAnalysisError(errorMessage) {
    const variantContent = document.getElementById('variantDetailsContent');

    if (!variantContent) {
      return;
    }

    variantContent.innerHTML = `
            <div class="variant-analysis-error">
                <div class="error-icon">
                    <i class="fas fa-exclamation-triangle"></i>
                </div>
                <h4 data-i18n-copy>Analysis Failed</h4>
                <p data-i18n-copy>Unable to complete variant analysis:</p>
                <div class="error-details"></div>
                <button class="btn btn-sm retry-analysis" data-i18n-copy>
                    <i class="fas fa-redo"></i> Retry
                </button>
            </div>
        `;
    variantContent.querySelector('.error-details').textContent = errorMessage;
    variantContent.querySelector('.retry-analysis').addEventListener('click', () => location.reload());
  }

  /**
   * Create multiple variant tracks for multiple VCF files
   */
  createMultipleVariantTracks(chromosome, vcfFiles) {
    const tracksContainer = document.createElement('div');
    tracksContainer.className = 'multi-variant-tracks-container';

    for (let i = 0; i < vcfFiles.length; i++) {
      const vcfFile = vcfFiles[i];

      if (this.genomeBrowser.multiFileManager.getTrackVisibility(vcfFile.trackId)) {
        const track = this.createSingleVariantTrack(chromosome, vcfFile);
        if (track) {
          tracksContainer.appendChild(track);

          // Add splitter between variant tracks (except after the last one)
          if (i < vcfFiles.length - 1) {
            const nextVcfFile = vcfFiles[i + 1];
            if (this.genomeBrowser.multiFileManager.getTrackVisibility(nextVcfFile.trackId)) {
              const splitter = this.genomeBrowser.createTrackSplitter(
                `variant-${vcfFile.metadata.id}`,
                `variant-${nextVcfFile.metadata.id}`
              );
              splitter.classList.add('multi-file-splitter');
              splitter.setAttribute('data-file-type', 'variant');
              tracksContainer.appendChild(splitter);
            }
          }
        }
      }
    }

    return tracksContainer;
  }

  /**
   * Create single variant track with file-specific header
   */
  createSingleVariantTrack(chromosome, vcfFile) {
    const viewport = this.getCurrentViewport();

    // Get instance-specific variant track settings
    const settings = this.getTrackSettings('variants', vcfFile.metadata.id);

    // Create track base
    const track = document.createElement('div');
    track.className = 'variant-track';
    track.dataset.fileId = vcfFile.metadata.id;

    // Create file-specific header with rename capability
    const trackHeader = this.createTrackHeader(
      vcfFile.metadata.name,
      'variants',
      vcfFile.metadata.id,
      true // isRenameable
    );
    track.appendChild(trackHeader);

    // Create track content
    const trackContent = this.createTrackContent(settings.height || 80, chromosome);
    track.appendChild(trackContent);

    try {
      // Get variants for this specific file
      const variants = vcfFile.data[chromosome] || [];
      const visibleVariants = this.filterFeaturesByViewport(variants, viewport);

      console.log(
        `Displaying ${visibleVariants.length} variants from ${vcfFile.metadata.name} in region ${viewport.start}-${viewport.end}`
      );

      if (visibleVariants.length === 0) {
        const noVariantsMsg = this.createNoDataMessage(
          `No variants found in this region for ${vcfFile.metadata.name}`,
          'no-variants-message'
        );
        trackContent.appendChild(noVariantsMsg);
      } else {
        this.renderVariantElements(trackContent, visibleVariants, viewport, settings);

        // Add file-specific statistics
        const statsText = `${vcfFile.metadata.name}: ${visibleVariants.length} variants`;
        const statsElement = this.createStatsElement(statsText, 'variant-track-stats');
        trackContent.appendChild(statsElement);
      }
    } catch (error) {
      console.error(`Error loading variants for ${vcfFile.metadata.name}:`, error);
      const errorMsg = this.createNoDataMessage(`Error loading variants: ${error.message}`, 'variant-error-message');
      trackContent.appendChild(errorMsg);
    }

    // Restore header state if it was previously hidden
    this.restoreHeaderState(track, 'variants');

    return track;
  }

  /**
   * Create variant track content without header (for zoom updates)
   */
  createVariantTrackContent(chromosome, vcfFile, viewport = null) {
    viewport = viewport || this.getCurrentViewport();

    // Get instance-specific variant track settings
    const settings = this.getTrackSettings('variants', vcfFile.metadata.id);

    const trackContent = this.createTrackContent(settings.height || 80, chromosome);

    try {
      // Get variants for this specific file
      const variants = vcfFile.data[chromosome] || [];
      const visibleVariants = this.filterFeaturesByViewport(variants, viewport);

      console.log(
        `[createVariantTrackContent] Displaying ${visibleVariants.length} variants from ${vcfFile.metadata.name} in region ${viewport.start}-${viewport.end}`
      );

      if (visibleVariants.length === 0) {
        const noVariantsMsg = this.createNoDataMessage(
          `No variants found in this region for ${vcfFile.metadata.name}`,
          'no-variants-message'
        );
        trackContent.appendChild(noVariantsMsg);
      } else {
        this.renderVariantElements(trackContent, visibleVariants, viewport, settings);

        // Add file-specific statistics
        const statsText = `${vcfFile.metadata.name}: ${visibleVariants.length} variants`;
        const statsElement = this.createStatsElement(statsText, 'variant-track-stats');
        trackContent.appendChild(statsElement);
      }
    } catch (error) {
      console.error(`Error loading variants for ${vcfFile.metadata.name}:`, error);
      const errorMsg = this.createNoDataMessage(`Error loading variants: ${error.message}`, 'variant-error-message');
      trackContent.appendChild(errorMsg);
    }

    return trackContent;
  }

  /**
   * Create legacy variant track content without header (for zoom updates)
   */
  createLegacyVariantTrackContent(chromosome, viewport = null) {
    viewport = viewport || this.getCurrentViewport();

    // Get variant track settings
    const settings = this.getTrackSettings('variants');

    const trackContent = this.createTrackContent(settings.height || 80, chromosome);

    // Check if we have any variant data at all
    if (!this.genomeBrowser.currentVariants || Object.keys(this.genomeBrowser.currentVariants).length === 0) {
      const noDataMsg = this.createNoDataMessage(
        'No VCF file loaded. Load a VCF file to see variants.',
        'no-variants-message'
      );
      trackContent.appendChild(noDataMsg);
      return trackContent;
    }

    // Get and filter variants
    const variants = this.genomeBrowser.currentVariants[chromosome] || [];
    const visibleVariants = this.filterFeaturesByViewport(variants, viewport);

    console.log(
      `[createLegacyVariantTrackContent] Displaying ${visibleVariants.length} variants in region ${viewport.start}-${viewport.end}`
    );

    if (visibleVariants.length === 0) {
      const noVariantsMsg = this.createNoDataMessage('No variants in this region', 'no-variants-message');
      trackContent.appendChild(noVariantsMsg);
    } else {
      this.renderVariantElements(trackContent, visibleVariants, viewport, settings);

      // Add statistics
      const statsText = `${visibleVariants.length} variants`;
      const statsElement = this.createStatsElement(statsText, 'variant-track-stats');
      trackContent.appendChild(statsElement);
    }

    return trackContent;
  }

  async createReadsTrack(chromosome, signal) {
    console.log('🔧 [DEBUG] [createReadsTrack] Entry point called for chromosome:', chromosome);
    // Check if we have multiple BAM files
    const bamFiles = this.genomeBrowser.multiFileManager.getBamFiles();
    console.log('🔧 [DEBUG] [createReadsTrack] Found BAM files:', bamFiles.length);

    if (bamFiles.length > 1) {
      // Create multiple reads tracks
      return this.createMultipleReadsTracks(chromosome, bamFiles, signal);
    } else if (bamFiles.length === 1) {
      // Create single reads track with file-specific header
      return this.createSingleReadsTrack(chromosome, bamFiles[0], signal);
    } else {
      // Fallback to legacy mode
      return this.createLegacyReadsTrack(chromosome, signal);
    }
  }

  /**
   * Create legacy reads track content without header (for zoom updates)
   */
  async createLegacyReadsTrackContent(chromosome, viewport = null, signal) {
    viewport = viewport || this.getCurrentViewport();
    const trackContent = this.createTrackContent(this.trackConfig.reads.defaultHeight, chromosome);

    // CRITICAL FIX: Get and apply track settings for reads track content updates during zoom
    const rawSettings = this.getTrackSettings('reads');
    const settings = JSON.parse(JSON.stringify(rawSettings));

    // BUGFIX: Ensure critical display settings are properly initialized
    settings.opacity = settings.opacity ?? 0.9;
    settings.readHeight = settings.readHeight ?? 4;
    settings.readSpacing = settings.readSpacing ?? 2;
    settings.minWidth = settings.minWidth ?? 2;
    settings.forwardColor = settings.forwardColor ?? '#00b894';
    settings.reverseColor = settings.reverseColor ?? '#f39c12';
    settings.borderColor = settings.borderColor ?? '#ffffff';
    settings.borderWidth = settings.borderWidth ?? 0;
    settings.showCoverage = settings.showCoverage ?? true;
    // CRITICAL FIX: Force showReference to true if undefined/null to prevent reads not showing
    settings.showReference = settings.showReference !== false ? true : false;

    console.log(`🔍 [createLegacyReadsTrackContent] Applied settings during zoom:`, settings);

    // Check if ReadsManager has data loaded (either in-memory, streaming, or BAM mode)
    const hasReadsData =
      this.genomeBrowser.readsManager.rawReadsData ||
      this.genomeBrowser.readsManager.isStreaming ||
      this.genomeBrowser.readsManager.isBamMode ||
      this.genomeBrowser.readsManager.currentFile;

    if (!hasReadsData) {
      const noDataMsg = document.createElement('div');
      noDataMsg.className = 'no-reads-message';
      noDataMsg.textContent = 'No SAM/BAM file loaded. Load a SAM/BAM file to see aligned reads.';
      noDataMsg.style.cssText = `
                position: absolute;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                color: #666;
                font-style: italic;
                font-size: 14px;
                text-align: center;
            `;
      trackContent.appendChild(noDataMsg);
      trackContent.style.height = '100px'; // Default height for empty track
    } else {
      // Get reads for current region using ReadsManager with settings
      const visibleReads = await this.getReadsForViewport(chromosome, viewport, settings, null, signal);
      signal?.throwIfAborted();

      // Update sampling display based on whether sampling was applied
      const isSampled = visibleReads._samplingInfo !== undefined;
      this.updateSamplingDisplayBasedOnReadsCount(visibleReads.length, isSampled);

      if (visibleReads.length === 0) {
        const noReadsMsg = this.createNoDataMessage('No reads in this region or all filtered out', 'no-reads-message');
        trackContent.appendChild(noReadsMsg);
      } else {
        // Render the reads using the same logic as the main track
        const readsContainer = this.createReadsVisualization(visibleReads, viewport.start, viewport.end, settings);
        trackContent.appendChild(readsContainer);

        // Update track height based on reads content
        if (readsContainer.style.height) {
          trackContent.style.height = readsContainer.style.height;
        }
      }
      trackContent.style.height = '100px';
    }

    return trackContent;
  }

  async createLegacyReadsTrack(chromosome, signal) {
    const { track, trackContent } = this.createTrackBase('reads', chromosome);
    const viewport = this.getCurrentViewport();

    // Check if ReadsManager has data loaded (either in-memory, streaming, or BAM mode)
    const hasReadsData =
      this.genomeBrowser.readsManager.rawReadsData ||
      this.genomeBrowser.readsManager.isStreaming ||
      this.genomeBrowser.readsManager.isBamMode ||
      this.genomeBrowser.readsManager.currentFile;

    if (!hasReadsData) {
      const noDataMsg = document.createElement('div');
      noDataMsg.className = 'no-reads-message';
      noDataMsg.textContent = 'No SAM/BAM file loaded. Load a SAM/BAM file to see aligned reads.';
      noDataMsg.style.cssText = `
                position: absolute;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                color: #666;
                font-style: italic;
                font-size: 12px;
            `;
      trackContent.appendChild(noDataMsg);
      trackContent.style.height = '80px'; // Default height for empty track

      // Restore header state if it was previously hidden
      this.restoreHeaderState(track, 'reads');
      return track;
    }

    // Show loading indicator while fetching reads
    const loadingMsg = document.createElement('div');
    loadingMsg.className = 'reads-loading';
    loadingMsg.textContent = 'Loading reads...';
    loadingMsg.style.cssText = `
            position: absolute;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            color: #666;
            font-style: italic;
            font-size: 12px;
        `;
    trackContent.appendChild(loadingMsg);

    try {
      // Get track settings first and create a deep copy to avoid modifying defaults
      const rawSettings = this.getTrackSettings('reads');
      const settings = JSON.parse(JSON.stringify(rawSettings));

      // BUGFIX: Ensure critical display settings are properly initialized
      // The issue was that reads weren't showing initially due to incomplete settings
      settings.opacity = settings.opacity ?? 0.9;
      settings.readHeight = settings.readHeight ?? 4;
      settings.readSpacing = settings.readSpacing ?? 2;
      settings.minWidth = settings.minWidth ?? 2;
      settings.forwardColor = settings.forwardColor ?? '#00b894';
      settings.reverseColor = settings.reverseColor ?? '#f39c12';
      settings.borderColor = settings.borderColor ?? '#ffffff';
      settings.borderWidth = settings.borderWidth ?? 0;
      settings.showCoverage = settings.showCoverage ?? true;
      // CRITICAL FIX: Force showReference to true if undefined/null to prevent reads not showing
      settings.showReference = settings.showReference !== false ? true : false;

      // Apply the corrected settings immediately to ensure proper rendering
      this.trackSettings = this.trackSettings || {};
      this.trackSettings['reads'] = settings;

      console.log(`🎯 [TrackRenderer] === READS TRACK CREATION DEBUG START ===`);
      console.log(`🎯 [TrackRenderer] Creating reads track for region ${chromosome}:${viewport.start}-${viewport.end}`);
      console.log(`🎯 [TrackRenderer] Track settings (with defaults):`, settings);
      console.log(`🔍 [DEBUG] showReference setting: ${settings.showReference}`);

      // Get reads for current region using ReadsManager with settings
      const readsForCoverage = await this.getReadsForViewport(
        chromosome,
        viewport,
        {
          ...settings,
          enableSampling: false,
          depthRequested: this.isReadsComponentVisible(settings, 'showCoverage', 'readsCoverage'),
        },
        null,
        signal
      );
      signal?.throwIfAborted();
      const visibleReads = this.genomeBrowser.readsManager.applySampling(readsForCoverage, settings);

      console.log(`🎯 [TrackRenderer] Retrieved reads for sequence display check:`, {
        readsCount: visibleReads.length,
        hasSequenceData: visibleReads.length > 0 && visibleReads.some(read => read.sequence),
        sampleReads: visibleReads.slice(0, 3).map(read => ({
          id: read.id,
          hasSequence: !!read.sequence,
          sequenceLength: read.sequence ? read.sequence.length : 0,
          sequencePreview: read.sequence ? read.sequence.substring(0, 10) + '...' : 'NO_SEQUENCE',
        })),
      });

      // Remove loading message
      trackContent.removeChild(loadingMsg);

      console.log(
        `🎯 [TrackRenderer] Retrieved ${visibleReads.length} reads for display in region ${viewport.start}-${viewport.end}`
      );

      // Update sampling display based on whether sampling was applied
      // Check _samplingInfo to determine if sampling was applied
      // Pass the freshly-built track: during a full rebuild (zoom buttons / ruler
      // navigation) it is not yet attached to the DOM.
      const isSampled = visibleReads._samplingInfo !== undefined;
      this.updateSamplingDisplayBasedOnReadsCount(visibleReads.length, isSampled, track);

      // Check if we have any potential filtering issues
      if (visibleReads.length === 0) {
        console.warn(`⚠️ [TrackRenderer] NO READS TO DISPLAY! Debugging info:`);
        console.warn(`   - Chromosome: ${chromosome}`);
        console.warn(`   - Region: ${viewport.start}-${viewport.end}`);
        console.warn(`   - Settings:`, settings);
        console.warn(`   - ReadsManager mode: ${this.genomeBrowser.readsManager.isBamMode ? 'BAM' : 'SAM'}`);
        console.warn(`   - Current file: ${this.genomeBrowser.readsManager.currentFile}`);
      } else {
        // Log sample reads and their properties
        console.log(
          `🎯 [TrackRenderer] Sample reads (first 3):`,
          visibleReads.slice(0, 3).map(read => ({
            id: read.id,
            chromosome: read.chromosome,
            position: `${read.start}-${read.end}`,
            strand: read.strand,
            mappingQuality: read.mappingQuality,
            flags: read.flags,
          }))
        );

        // Check mapping quality distribution
        let minMQ = Infinity;
        let maxMQ = -Infinity;
        let totalMQ = 0;
        for (const read of visibleReads) {
          const quality = read.mappingQuality || 0;
          minMQ = Math.min(minMQ, quality);
          maxMQ = Math.max(maxMQ, quality);
          totalMQ += quality;
        }
        const avgMQ = totalMQ / visibleReads.length;

        console.log(`🎯 [TrackRenderer] Mapping quality stats:`, {
          min: minMQ,
          max: maxMQ,
          average: avgMQ.toFixed(1),
          count: visibleReads.length,
        });
      }

      const depth = readsForCoverage._alignmentDepth;
      if (visibleReads.length === 0 && !depth?.alignedBases.some(count => count > 0)) {
        const noReadsMsg = document.createElement('div');
        noReadsMsg.className = 'no-reads-message';
        noReadsMsg.textContent = 'No reads in this region';
        noReadsMsg.style.cssText = `
                    position: absolute;
                    top: 50%;
                    left: 50%;
                    transform: translate(-50%, -50%);
                    color: #666;
                    font-style: italic;
                    font-size: 12px;
                `;
        trackContent.appendChild(noReadsMsg);
        trackContent.style.height = '80px'; // Default height for empty track
      } else {
        // Coverage and reference are rendered as fixed DOM bands at the top of
        // the track for BOTH canvas and SVG modes, so they render identically
        // and stay pinned above the (scrollable) reads. The canvas reads
        // renderer draws only reads - it no longer draws these internally.
        const showCoverage = this.isReadsComponentVisible(settings, 'showCoverage', 'readsCoverage');
        let coverageHeight = 0;
        const isCanvasMode = (settings.renderingMode || 'canvas') === 'canvas';

        if (showCoverage) {
          coverageHeight = parseInt(settings.coverageHeight) || 50;
          this.createCoverageVisualization(trackContent, readsForCoverage, viewport, coverageHeight, settings, depth);
        }

        let referenceHeight = 0;
        const showReference = this.isReadsComponentVisible(settings, 'showReference', 'readsReference');
        if (showReference) {
          referenceHeight = parseInt(settings.referenceHeight) || 25;
          this.createReferenceVisualization(trackContent, viewport, referenceHeight, settings);
        }

        // Arrange reads into non-overlapping rows
        const readRows = this.arrangeReadsInRows(visibleReads);

        const layout = this.computeReadsTrackLayout(readRows, settings, {
          showCoverage,
          coverageHeight,
          showReference,
          referenceHeight,
          isCanvasMode,
          viewport,
          containerWidth: this.getReadsTrackRenderableWidth(trackContent),
        });

        if (layout.useScroll) {
          // More rows than fit the configured height - use the scrollable
          // /virtualized view automatically.
          this.createScrollableReadsTrack(trackContent, readRows, viewport, layout, settings);
        } else {
          trackContent.style.height = `${layout.trackHeight}px`;

          const renderingMode = settings.renderingMode || 'canvas';

          if (this.isReadsComponentVisible(settings, 'showReads', 'readsReads')) {
            if (renderingMode === 'canvas') {
              // Fetch reference sequence if needed for Canvas rendering
              const referenceSequence =
                settings.showReference !== false
                  ? this.getReferenceSequence(viewport.start, viewport.end, chromosome)
                  : null;

              // Use Canvas rendering for high performance
              this.renderReadsElementsCanvas(
                trackContent,
                readRows,
                viewport,
                layout.readHeight,
                layout.rowSpacing,
                layout.topPadding,
                layout.trackHeight,
                settings,
                referenceSequence
              );
            } else {
              // Create SVG-based read visualization
              // Pass just topPadding - reads SVG will be positioned after coverage automatically
              this.renderReadsElementsSVG(
                trackContent,
                readRows,
                viewport.start,
                viewport.end,
                viewport.end - viewport.start,
                layout.readHeight,
                layout.rowSpacing,
                layout.topPadding,
                layout.trackHeight,
                settings
              );
            }
          }
        }

        // Add reads statistics with cache info and sampling info
        const stats = this.genomeBrowser.readsManager.getCacheStats();
        const totalReadsCount = readRows.reduce((sum, row) => sum + row.length, 0);
        let statsText = layout.useScroll
          ? `${totalReadsCount} reads in ${readRows.length} rows (${Math.min(layout.visibleRows, readRows.length)} visible, scrollable)`
          : `${totalReadsCount} reads in ${readRows.length} rows`;

        // Add sampling information if available and enabled
        if (settings.showSamplingInfo !== false) {
          const sourceLimit = visibleReads._sourceSamplingInfo;
          if (sourceLimit?.truncated) {
            statsText += ` · Display limited to ${sourceLimit.sampledRecords.toLocaleString()} of ${sourceLimit.totalRecords.toLocaleString()} alignments`;
          }
          if (visibleReads._samplingInfo) {
            // Sampling was applied
            const samplingInfo = visibleReads._samplingInfo;
            const samplingPercent = Math.round((samplingInfo.sampledCount / samplingInfo.originalCount) * 100);
            statsText += ` | Sampled: ${samplingInfo.sampledCount}/${samplingInfo.originalCount} (${samplingPercent}%)`;

            if (samplingInfo.mode === 'percentage') {
              statsText += ` [${samplingInfo.percentage}% mode]`;
            } else {
              statsText += ` [max ${samplingInfo.fixedCount} mode]`;
            }
          } else if (!sourceLimit?.truncated) {
            statsText += ` | All reads shown (100%)`;
          }
        }

        statsText += ` | Cache: ${stats.cacheSize}/${stats.maxCacheSize} (${Math.round(stats.hitRate * 100)}% hit rate)`;

        const statsElement = this.createStatsElement(statsText, 'reads-stats');
        trackContent.appendChild(statsElement);
      }
    } catch (error) {
      signal?.throwIfAborted();
      // Remove loading message
      if (trackContent.contains(loadingMsg)) {
        trackContent.removeChild(loadingMsg);
      }

      // Show error message
      const errorMsg = document.createElement('div');
      errorMsg.className = 'reads-error';
      errorMsg.textContent = `Error loading reads: ${error.message}`;
      errorMsg.style.cssText = `
                position: absolute;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                color: #d32f2f;
                font-style: italic;
                font-size: 12px;
            `;
      trackContent.appendChild(errorMsg);
      trackContent.style.height = '80px'; // Default height for error track
    }

    // Restore header state if it was previously hidden
    this.restoreHeaderState(track, 'reads');

    return track;
  }

  /**
   * Create multiple reads tracks for multiple BAM files
   */
  async createMultipleReadsTracks(chromosome, bamFiles, signal) {
    const tracksContainer = document.createElement('div');
    tracksContainer.className = 'multi-reads-tracks-container';
    // Every file's track must show the same region. Later files are built after
    // awaiting earlier ones, and a live drag can move the view in between.
    const viewport = this.getCurrentViewport();

    for (let i = 0; i < bamFiles.length; i++) {
      const bamFile = bamFiles[i];

      if (this.genomeBrowser.multiFileManager.getTrackVisibility(bamFile.trackId)) {
        const track = await this.createSingleReadsTrack(chromosome, bamFile, signal, viewport);
        signal?.throwIfAborted();
        if (track) {
          tracksContainer.appendChild(track);

          // Add splitter between reads tracks (except after the last one)
          if (i < bamFiles.length - 1) {
            const nextBamFile = bamFiles[i + 1];
            if (this.genomeBrowser.multiFileManager.getTrackVisibility(nextBamFile.trackId)) {
              const splitter = this.genomeBrowser.createTrackSplitter(
                `reads-${bamFile.metadata.id}`,
                `reads-${nextBamFile.metadata.id}`
              );
              splitter.classList.add('multi-file-splitter');
              splitter.setAttribute('data-file-type', 'reads');
              tracksContainer.appendChild(splitter);
            }
          }
        }
      }
    }

    return tracksContainer;
  }

  describeEmptyBamViewport(chromosome, viewport, references = []) {
    const message = `No reads found in region ${chromosome}:${viewport.start}-${viewport.end}`;
    if (!references.length) {
      return message + '\n⚠️ BAM file has no reference sequences - file may be corrupted';
    }
    const preview = references.slice(0, 10).map(ref => ref.name);
    const summary = `${message}\n💡 Available references: ${preview.join(', ')}`;
    if (references.some(ref => ref.name === chromosome)) return summary;
    return `${summary}\n❓ Current chromosome "${chromosome}" not found in BAM references`;
  }

  /**
   * Create single reads track content without header (for zoom updates)
   */
  async createSingleReadsTrackContent(chromosome, bamFile, viewport = null, signal) {
    viewport = viewport || this.getCurrentViewport();

    // Create track content
    const trackContent = this.createTrackContent(this.trackConfig.reads.defaultHeight, chromosome);

    // CRITICAL FIX: Get and apply instance-specific track settings for reads track content updates during zoom
    const rawSettings = this.getTrackSettings('reads', bamFile.metadata.id);
    const settings = JSON.parse(JSON.stringify(rawSettings));

    // BUGFIX: Ensure critical display settings are properly initialized
    settings.opacity = settings.opacity ?? 0.9;
    settings.readHeight = settings.readHeight ?? 4;
    settings.readSpacing = settings.readSpacing ?? 2;
    settings.minWidth = settings.minWidth ?? 2;
    settings.forwardColor = settings.forwardColor ?? '#00b894';
    settings.reverseColor = settings.reverseColor ?? '#f39c12';
    settings.borderColor = settings.borderColor ?? '#ffffff';
    settings.borderWidth = settings.borderWidth ?? 0;
    settings.showCoverage = settings.showCoverage ?? true;
    // CRITICAL FIX: Force showReference to true if undefined/null to prevent reads not showing
    settings.showReference = settings.showReference !== false ? true : false;

    console.log(
      `🔍 [createSingleReadsTrackContent] Applied settings during zoom for ${bamFile.metadata.filename}:`,
      settings
    );

    try {
      console.log(`🔍 [TrackRenderer] Querying BAM for reads (content only):`, {
        chromosome,
        viewport,
        fileName: bamFile.metadata.name,
        hasReferences: bamFile.reader.references?.length || 0,
        availableReferences: bamFile.reader.references?.slice(0, 5).map(ref => ref.name) || [],
      });

      const reads = await this.getReadsForViewport(chromosome, viewport, settings, bamFile, signal);
      signal?.throwIfAborted();
      const depth = await this.getBamDepthForViewport(chromosome, viewport, settings, bamFile, signal);
      signal?.throwIfAborted();

      console.log(`📊 [TrackRenderer] BAM query result (content only):`, {
        readsFound: reads.length,
        region: `${chromosome}:${viewport.start}-${viewport.end}`,
        fileName: bamFile.metadata.name,
      });

      // Apply sampling via ReadsManager (consistent with SAM path)
      const sampledReads = this.genomeBrowser.readsManager.applySampling(reads, settings);
      const isSampled = sampledReads._samplingInfo !== undefined;
      this.updateSamplingDisplayBasedOnReadsCount(sampledReads.length, isSampled);

      if (sampledReads.length === 0 && !depth?.alignedBases.some(count => count > 0)) {
        const diagnosticMessage = this.describeEmptyBamViewport(chromosome, viewport, bamFile.reader.references);
        const noReadsMsg = this.createNoDataMessage(diagnosticMessage, 'no-reads-message');
        trackContent.appendChild(noReadsMsg);
      } else {
        // Use the settings already configured at the method start

        // Apply the corrected settings immediately
        this.trackSettings = this.trackSettings || {};
        this.trackSettings['reads'] = settings;

        // Coverage and reference are fixed DOM bands at the top for both modes
        // (the canvas reads renderer draws only reads).
        const showCoverage = this.isReadsComponentVisible(settings, 'showCoverage', 'readsCoverage');
        let coverageHeight = 0;
        const isCanvasMode = (settings.renderingMode || 'canvas') === 'canvas';

        if (showCoverage) {
          coverageHeight = parseInt(settings.coverageHeight) || 50;
          this.createCoverageVisualization(trackContent, reads, viewport, coverageHeight, settings, depth);
        }

        let referenceHeight = 0;
        const showReference = this.isReadsComponentVisible(settings, 'showReference', 'readsReference');
        if (showReference) {
          referenceHeight = parseInt(settings.referenceHeight) || 25;
          this.createReferenceVisualization(trackContent, viewport, referenceHeight, settings);
        }

        // Arrange sampled reads into rows (use sampledReads for display, reads for coverage above)
        const readRows = this.arrangeReadsInRows(sampledReads);

        const layout = this.computeReadsTrackLayout(readRows, settings, {
          showCoverage,
          coverageHeight,
          showReference,
          referenceHeight,
          isCanvasMode,
          viewport,
          containerWidth: this.getReadsTrackRenderableWidth(trackContent),
          defaultTopPadding: 0,
          defaultBottomPadding: 0,
        });

        if (layout.useScroll) {
          // More rows than fit the configured height - use the scrollable
          // /virtualized view automatically.
          this.createScrollableReadsTrack(trackContent, readRows, viewport, layout, settings);
        } else {
          trackContent.style.height = `${layout.trackHeight}px`;

          const renderingMode = settings.renderingMode || 'canvas';

          if (this.isReadsComponentVisible(settings, 'showReads', 'readsReads')) {
            if (renderingMode === 'canvas') {
              // Fetch reference sequence if needed for Canvas rendering
              const referenceSequence =
                settings.showReference !== false
                  ? this.getReferenceSequence(viewport.start, viewport.end, chromosome)
                  : null;

              // Use Canvas rendering for high performance
              this.renderReadsElementsCanvas(
                trackContent,
                readRows,
                viewport,
                layout.readHeight,
                layout.rowSpacing,
                layout.topPadding,
                layout.trackHeight,
                settings,
                referenceSequence
              );
            } else {
              // Create SVG-based read visualization
              this.renderReadsElementsSVG(
                trackContent,
                readRows,
                viewport.start,
                viewport.end,
                viewport.end - viewport.start,
                layout.readHeight,
                layout.rowSpacing,
                layout.topPadding,
                layout.trackHeight,
                settings
              );
            }
          }
        }
        // Add file-specific statistics
        const statsText = `${bamFile.metadata.name}: ${reads.length} reads, ${readRows.length} rows`;
        console.log(`📊 [TrackRenderer] ${statsText}`);
        const statsElement = this.createStatsElement(statsText, 'reads-track-stats');
        trackContent.appendChild(statsElement);
      }
    } catch (error) {
      if (signal?.aborted) return null;
      console.error('🔍 [TrackRenderer] Error creating reads track content:', error);

      // Show error message
      const errorMsg = document.createElement('div');
      errorMsg.className = 'reads-error';
      errorMsg.textContent = `Error loading reads: ${error.message}`;
      errorMsg.style.cssText = `
                position: absolute;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                color: #d32f2f;
                font-style: italic;
                font-size: 12px;
            `;
      trackContent.appendChild(errorMsg);
      trackContent.style.height = '80px'; // Default height for error track
    }

    return trackContent;
  }

  /**
   * Create single reads track with file-specific header
   */
  async createSingleReadsTrack(chromosome, bamFile, signal, viewport = this.getCurrentViewport()) {
    // CRITICAL FIX: Get and apply track settings for single reads track (instance-specific)
    const rawSettings = this.getTrackSettings('reads', bamFile.metadata.id);
    const settings = JSON.parse(JSON.stringify(rawSettings));

    // BUGFIX: Ensure critical display settings are properly initialized
    settings.opacity = settings.opacity ?? 0.9;
    settings.readHeight = settings.readHeight ?? 4;
    settings.readSpacing = settings.readSpacing ?? 2;
    settings.minWidth = settings.minWidth ?? 2;
    settings.forwardColor = settings.forwardColor ?? '#00b894';
    settings.reverseColor = settings.reverseColor ?? '#f39c12';
    settings.borderColor = settings.borderColor ?? '#ffffff';
    settings.borderWidth = settings.borderWidth ?? 0;
    settings.showCoverage = settings.showCoverage ?? true;
    // CRITICAL FIX: Force showReference to true if undefined/null to prevent reads not showing
    settings.showReference = settings.showReference !== false ? true : false;

    console.log(`🔍 [createSingleReadsTrack] Applied settings for ${bamFile.metadata.filename}:`, settings);

    // Create track base
    const track = document.createElement('div');
    track.className = 'reads-track';
    track.dataset.fileId = bamFile.metadata.id;

    // Create file-specific header with rename capability
    const trackHeader = this.createTrackHeader(
      bamFile.metadata.name,
      'reads',
      bamFile.metadata.id,
      true // isRenameable
    );
    track.appendChild(trackHeader);

    // Create track content
    const trackContent = this.createTrackContent(this.trackConfig.reads.defaultHeight, chromosome);
    track.appendChild(trackContent);

    try {
      console.log(`🔍 [TrackRenderer] Querying BAM for reads:`, {
        chromosome,
        viewport,
        fileName: bamFile.metadata.name,
        hasReferences: bamFile.reader.references?.length || 0,
        availableReferences: bamFile.reader.references?.slice(0, 5).map(ref => ref.name) || [],
        isInitialized: bamFile.reader.isInitialized,
        readerType: bamFile.reader.constructor.name,
      });

      // Check if reader is properly initialized
      if (!bamFile.reader.isInitialized) {
        throw new Error('BAM reader is not properly initialized');
      }

      // Check if we have references for this chromosome
      const hasReferences = bamFile.reader.references && bamFile.reader.references.length > 0;
      if (!hasReferences) {
        console.warn(`⚠️ [TrackRenderer] No references found in BAM file - attempting query anyway`);
      }

      console.log('🔧 [DEBUG] [createSingleReadsTrack] About to call BAM getRecordsForRange...');
      const reads = await this.getReadsForViewport(chromosome, viewport, settings, bamFile, signal);
      signal?.throwIfAborted();
      const depth = await this.getBamDepthForViewport(chromosome, viewport, settings, bamFile, signal);
      signal?.throwIfAborted();
      console.log('🔧 [DEBUG] [createSingleReadsTrack] BAM getRecordsForRange completed, reads count:', reads.length);

      // Check the path we'll take based on reads count
      if (reads.length === 0) {
        console.log('🔧 [DEBUG] [createSingleReadsTrack] No reads found - will show no data message');
      } else {
        console.log('🔧 [DEBUG] [createSingleReadsTrack] Reads found - will proceed to rendering logic');
      }

      console.log(`📊 [TrackRenderer] BAM query result:`, {
        readsFound: reads.length,
        region: `${chromosome}:${viewport.start}-${viewport.end}`,
        fileName: bamFile.metadata.name,
      });

      // Apply sampling via ReadsManager (consistent with SAM path)
      // Pass the freshly-built track: during a full rebuild (zoom buttons / ruler
      // navigation) it is not yet attached to the DOM.
      const sampledReads = this.genomeBrowser.readsManager.applySampling(reads, settings);
      const isSampled = sampledReads._samplingInfo !== undefined;
      this.updateSamplingDisplayBasedOnReadsCount(sampledReads.length, isSampled, track);

      if (sampledReads.length === 0 && !depth?.alignedBases.some(count => count > 0)) {
        const diagnosticMessage = this.describeEmptyBamViewport(chromosome, viewport, bamFile.reader.references);
        const noReadsMsg = this.createNoDataMessage(diagnosticMessage, 'no-reads-message');
        trackContent.appendChild(noReadsMsg);
        trackContent.style.height = '80px'; // Default height for empty track
      } else {
        // Use the settings already configured at the method start

        // Apply the corrected settings immediately
        this.trackSettings = this.trackSettings || {};
        this.trackSettings['reads'] = settings;

        // Coverage and reference are fixed DOM bands at the top for both modes
        // (the canvas reads renderer draws only reads).
        const showCoverage = this.isReadsComponentVisible(settings, 'showCoverage', 'readsCoverage');
        const isCanvasMode = (settings.renderingMode || 'canvas') === 'canvas';
        let coverageHeight = 0;

        if (showCoverage) {
          coverageHeight = parseInt(settings.coverageHeight) || 50;
          this.createCoverageVisualization(trackContent, reads, viewport, coverageHeight, settings, depth);
        }

        const showReference = this.isReadsComponentVisible(settings, 'showReference', 'readsReference');
        let referenceHeight = 0;
        if (showReference) {
          referenceHeight = parseInt(settings.referenceHeight) || 25;
          this.createReferenceVisualization(trackContent, viewport, referenceHeight, settings);
        }

        // Arrange sampled reads in rows (use sampledReads for display, reads for coverage above)
        const readRows = this.arrangeReadsInRows(sampledReads);

        const layout = this.computeReadsTrackLayout(readRows, settings, {
          showCoverage,
          coverageHeight,
          showReference,
          referenceHeight,
          isCanvasMode,
          viewport,
          containerWidth: this.getReadsTrackRenderableWidth(trackContent),
        });

        if (layout.useScroll) {
          // More rows than fit the configured height - use the scrollable
          // /virtualized view automatically.
          this.createScrollableReadsTrack(trackContent, readRows, viewport, layout, settings);
        } else {
          trackContent.style.height = `${layout.trackHeight}px`;

          const renderingMode = settings.renderingMode || 'canvas';

          // Only render reads if toggle is on
          if (this.isReadsComponentVisible(settings, 'showReads', 'readsReads')) {
            if (renderingMode === 'canvas') {
              // Fetch reference sequence if needed for Canvas rendering
              const referenceSequence =
                settings.showReference !== false
                  ? this.getReferenceSequence(viewport.start, viewport.end, chromosome)
                  : null;

              this.renderReadsElementsCanvas(
                trackContent,
                readRows,
                viewport,
                layout.readHeight,
                layout.rowSpacing,
                layout.topPadding,
                layout.trackHeight,
                settings,
                referenceSequence
              );
            } else {
              this.renderReadsElementsSVG(
                trackContent,
                readRows,
                viewport.start,
                viewport.end,
                viewport.end - viewport.start,
                layout.readHeight,
                layout.rowSpacing,
                layout.topPadding,
                layout.trackHeight,
                settings
              );
            }
          }
        }

        // Add file-specific statistics
        const statsText = `${bamFile.metadata.name}: ${reads.length} reads, ${readRows.length} rows`;
        const statsElement = this.createStatsElement(statsText, 'reads-track-stats');
        trackContent.appendChild(statsElement);
      }
    } catch (error) {
      signal?.throwIfAborted();
      console.error(`❌ Error loading reads for ${bamFile.metadata.name}:`, error);
      console.error(`   Region: ${chromosome}:${viewport.start}-${viewport.end}`);
      console.error(`   BAM file has ${bamFile.reader.references?.length || 0} references`);

      let errorMessage = `Error loading reads: ${error.message}`;

      // Add helpful context based on error type
      if (error.message.includes('not found') || error.message.includes('chromosome')) {
        errorMessage += `\n💡 This might be a chromosome naming issue (e.g., "chr1" vs "1")`;
      } else if (error.message.includes('index') || error.message.includes('bai')) {
        errorMessage += `\n💡 BAM index file (.bai) might be missing or corrupted`;
      } else if (bamFile.reader.references?.length === 0) {
        errorMessage += `\n⚠️ BAM file appears to have no reference sequences`;
      }

      const errorMsg = this.createNoDataMessage(errorMessage, 'reads-error-message');
      trackContent.appendChild(errorMsg);
    }

    // Restore header state if it was previously hidden
    this.restoreHeaderState(track, 'reads');

    return track;
  }

  /**
   * Install (once per TrackRenderer instance) a single pair of document-level
   * mousemove/mouseup listeners shared by every reads-track scrollbar-thumb
   * drag, gated by one active-drag slot - mirrors NavigationManager's
   * dragState.isDragging pattern. Without this, re-creating the scrollable
   * track on every pan/zoom used to add a fresh pair of document listeners
   * that were never removed, leaking one pair per render.
   */
  ensureReadsScrollDragHandlers() {
    if (this._readsScrollDragInit) return;
    this._readsScrollDragInit = true;
    this._readsScrollDrag = null; // { onMove(clientY), onEnd() } | null

    document.addEventListener('mousemove', e => {
      if (this._readsScrollDrag) this._readsScrollDrag.onMove(e.clientY);
    });
    document.addEventListener('mouseup', () => {
      if (this._readsScrollDrag) {
        const drag = this._readsScrollDrag;
        this._readsScrollDrag = null;
        drag.onEnd();
      }
    });
  }

  /**
   * Create scrollable reads track with vertical scrolling capability
   */
  createScrollableReadsTrack(trackContent, readRows, viewport, layout, settings) {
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
    if (!this.isReadsComponentVisible(settings, 'showReads', 'readsReads')) {
      return;
    }

    this.ensureReadsScrollDragHandlers();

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
    this.renderVisibleRows(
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
    const scrollbar = this.createVerticalScrollbar({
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
  createVerticalScrollbar({
    scrollContainer,
    contentViewport,
    contentHeight,
    initialViewportHeight,
    top,
    trackContent,
  }) {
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
        if (!hovered && !this._readsScrollDrag) scrollbar.style.opacity = '0';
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

      this._readsScrollDrag = {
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
  renderVisibleRows(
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
      this.renderVisibleRowsCanvas(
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
    this.createReadGradients(defs, settings);
    svg.appendChild(defs);

    // Check if we should show sequences based on zoom level
    console.log(`🎯 [ScrollableReads] Sequence display check in renderVisibleRows:`, {
      showSequencesSetting: settings.showSequences,
      forceSequencesSetting: settings.forceSequences,
      autoFontSizeSetting: settings.autoFontSize,
      allSettings: settings,
    });

    const showSequences =
      settings.showSequences && this.shouldShowSequences(viewport.start, viewport.end, containerWidth, settings);

    console.log(`🎯 [ScrollableReads] Final sequence display decision: ${showSequences}`);

    // Reference sequence is now handled as fixed element above the scrollable area

    // Render visible rows
    for (let rowIndex = startRow; rowIndex < endRow && rowIndex < readRows.length; rowIndex++) {
      const rowReads = readRows[rowIndex];
      const relativeRowIndex = rowIndex - startRow;

      rowReads.forEach(read => {
        // In scrollable mode, calculate reference spacing separately
        const referenceSpacing = settings.showReference !== false ? readHeight + 5 : 0;
        const readGroup = this.createSVGReadElement(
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
            const sequenceGroup = this.createSVGSequenceElement(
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
  renderVisibleRowsCanvas(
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
  arrangeReadsInRows(reads) {
    const sortedReads = [...reads].sort((a, b) => a.start - b.start);
    const rows = [];

    // The tail of a row determines whether a later, well-formed interval fits.
    // Keep the pairwise overlap check for records with irregular coordinates.
    if (
      !sortedReads.every(read => Number.isFinite(read.start) && Number.isFinite(read.end) && read.start <= read.end)
    ) {
      for (const read of sortedReads) {
        const row = rows.find(candidate => candidate.every(existing => !this.readsOverlap(read, existing)));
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
  readsOverlap(read1, read2) {
    return !(read1.end < read2.start || read2.end < read1.start);
  }

  /**
   * Resolve the width used by both reads layout and sequence rendering. Full
   * track rebuilds calculate layout before the new track is attached, so the
   * window/sidebar fallback mirrors CanvasReadsRenderer's deferred setup.
   */
  getReadsTrackRenderableWidth(trackContent) {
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
  getEffectiveReadsRowHeight(settings, viewport, containerWidth, isCanvasMode) {
    const readHeight = parseInt(settings.readHeight) || 4;
    if (!isCanvasMode || !settings.showSequences || !viewport) return readHeight;
    if (!this.shouldShowSequences(viewport.start, viewport.end, containerWidth, settings)) return readHeight;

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
  computeReadsTrackLayout(readRows, settings, opts) {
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

    const readHeight = this.getEffectiveReadsRowHeight(settings, viewport, containerWidth, isCanvasMode);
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

  /**
   * Create SVG-based reads visualization
   */
  renderReadsElementsSVG(
    trackContent,
    readRows,
    start,
    end,
    range,
    readHeight,
    rowSpacing,
    topPadding,
    trackHeight,
    settings = {}
  ) {
    console.log('🔧 [DEBUG] [renderReadsElementsSVG] Entry point called');
    console.log('🔧 [DEBUG] [renderReadsElementsSVG] Parameters:', {
      readRowsCount: readRows.length,
      totalReads: readRows.reduce((sum, row) => sum + row.length, 0),
      start,
      end,
      range,
      renderingMode: settings.renderingMode,
    });

    // Force layout calculation to get accurate width
    trackContent.style.width = '100%';
    const containerWidth = trackContent.getBoundingClientRect().width || trackContent.offsetWidth || 800;
    console.log('🔧 [DEBUG] [renderReadsElementsSVG] Container width:', containerWidth);

    // Check if coverage and reference visualizations exist to calculate proper SVG positioning
    const coverageElement = trackContent.querySelector('.coverage-visualization');
    const coverageHeight = coverageElement ? parseInt(coverageElement.style.height) || 0 : 0;

    const referenceElement = trackContent.querySelector('.reference-sequence-visualization');
    const referenceHeight = referenceElement ? parseInt(referenceElement.style.height) || 0 : 0;

    const totalTopHeight = coverageHeight + referenceHeight;

    // Create SVG container that fills width but preserves text aspect ratio
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', trackHeight);
    svg.setAttribute('viewBox', `0 0 ${containerWidth} ${trackHeight}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('class', 'reads-svg-container');
    svg.style.position = 'absolute';
    // Position SVG right after coverage and reference elements with minimal spacing
    svg.style.top = `${totalTopHeight + 2}px`; // Only 2px spacing instead of topPadding
    svg.style.left = '0';
    svg.style.pointerEvents = 'all';

    // Create definitions for gradients and patterns
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    svg.appendChild(defs);

    // Create read gradients with current settings
    this.createReadGradients(defs, settings);

    // Check if we should show sequences based on zoom level
    console.log(`🎯 [TrackRenderer] Sequence display check in renderReadsElementsSVG:`, {
      showSequencesSetting: settings.showSequences,
      forceSequencesSetting: settings.forceSequences,
      autoFontSizeSetting: settings.autoFontSize,
      allSettings: settings,
    });

    const showSequences = settings.showSequences && this.shouldShowSequences(start, end, containerWidth, settings);

    console.log(`🎯 [TrackRenderer] Final sequence display decision: ${showSequences}`);

    // Reference sequence is now handled as fixed element above the SVG area

    // Create read elements as SVG rectangles
    readRows.forEach((rowReads, rowIndex) => {
      rowReads.forEach(read => {
        // Reference is now handled separately, so use original topPadding
        const readGroup = this.createSVGReadElement(
          read,
          start,
          end,
          range,
          readHeight,
          rowIndex,
          rowSpacing,
          topPadding,
          containerWidth,
          settings
        );
        if (readGroup) {
          svg.appendChild(readGroup);

          // Add sequence text if zoom level is sufficient
          if (showSequences && read.sequence) {
            console.log(`🧬 [TrackRenderer] Creating sequence for read:`, {
              readId: read.id,
              sequence: read.sequence ? read.sequence.substring(0, 20) + '...' : 'NO_SEQUENCE',
              sequenceLength: read.sequence ? read.sequence.length : 0,
            });
            const sequenceGroup = this.createSVGSequenceElement(
              read,
              start,
              end,
              range,
              readHeight,
              rowIndex,
              rowSpacing,
              topPadding,
              containerWidth,
              settings
            );
            if (sequenceGroup) {
              svg.appendChild(sequenceGroup);
              console.log(`✅ [TrackRenderer] Sequence element added for read: ${read.id}`);
            } else {
              console.log(`❌ [TrackRenderer] Sequence rendering failed, creating fallback read shape for: ${read.id}`);
              // Sequence rendering failed, create a fallback read shape
              const fallbackReadGroup = this.createSVGReadElement(
                read,
                start,
                end,
                range,
                readHeight,
                rowIndex,
                rowSpacing,
                topPadding,
                containerWidth,
                { ...settings, showSequences: false }
              );
              if (fallbackReadGroup) {
                svg.appendChild(fallbackReadGroup);
              }
            }
          } else if (showSequences && !read.sequence) {
            console.log(`⚠️ [TrackRenderer] Sequence display enabled but read has no sequence:`, {
              readId: read.id,
              hasSequence: !!read.sequence,
              showSequences: showSequences,
            });
          }
        }
      });
    });

    // Note: Drag functionality is handled by the unified makeDraggable system
    // applied to the track-content container in createTrackContent()

    trackContent.appendChild(svg);
    console.log('🔧 [DEBUG] [renderReadsElementsSVG] SVG appended to trackContent');
    console.log('🔧 [DEBUG] [renderReadsElementsSVG] SVG element:', svg);
    console.log('🔧 [DEBUG] [renderReadsElementsSVG] Track content children count:', trackContent.children.length);
  }

  /**
   * Render reads elements using Canvas for high performance
   */
  renderReadsElementsCanvas(
    trackContent,
    readRows,
    viewport,
    readHeight,
    rowSpacing,
    topPadding,
    trackHeight,
    settings = {},
    referenceSequence = null
  ) {
    console.log('🎨 [TrackRenderer] Rendering reads with Canvas for high performance');

    // Check if CanvasReadsRenderer is available
    if (typeof CanvasReadsRenderer === 'undefined') {
      console.warn('⚠️ [TrackRenderer] CanvasReadsRenderer not available, falling back to SVG rendering');
      return this.renderReadsElementsSVG(
        trackContent,
        readRows,
        viewport.start,
        viewport.end,
        viewport.end - viewport.start,
        readHeight,
        rowSpacing,
        topPadding,
        trackHeight,
        settings
      );
    }

    // Generate unique ID for this track instance
    const trackId = `reads-track-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

    // Create Canvas container
    // Check if coverage and reference visualizations exist to calculate proper positioning
    const coverageElement = trackContent.querySelector('.coverage-visualization');
    const coverageHeight = coverageElement ? parseInt(coverageElement.style.height) || 0 : 0;

    const referenceElement = trackContent.querySelector('.reference-sequence-visualization');
    const referenceHeight = referenceElement ? parseInt(referenceElement.style.height) || 0 : 0;

    const totalTopHeight = coverageHeight + referenceHeight;

    const canvasContainer = document.createElement('div');
    canvasContainer.className = 'reads-canvas-container';
    canvasContainer.setAttribute('data-track-id', trackId);
    canvasContainer.style.cssText = `
            position: absolute;
            top: ${totalTopHeight + 2}px;
            left: 0;
            width: 100%;
            height: ${trackHeight - totalTopHeight - 2}px;
            overflow: hidden;
            z-index: 49;
        `;

    // CanvasReadsRenderer takes over its container's style (position: relative,
    // height: auto), which would wipe the absolute offset above and leave the
    // reads under the coverage/reference bands. Give it a separate inner div,
    // as renderVisibleRowsCanvas does for the scrollable view.
    const rendererContainer = document.createElement('div');
    canvasContainer.appendChild(rendererContainer);

    // Prepare Canvas renderer options from settings.
    // Coverage and reference are drawn as fixed DOM bands above this canvas
    // (createCoverageVisualization / createReferenceVisualization), so the
    // canvas itself renders reads only - showCoverage/showReference are forced
    // off to avoid drawing them twice.
    const canvasOptions = {
      readHeight: readHeight,
      rowSpacing: rowSpacing,
      topPadding: 5, // Minimal padding inside canvas - container is already positioned correctly
      bottomPadding: settings.bottomPadding || 10,
      showSequences: settings.showSequences || false,
      forceSequences: settings.forceSequences || false,
      showReference: false,
      autoFontSize: settings.autoFontSize !== false,
      minFontSize: 8,
      maxFontSize: 14,
      // Letter-size cap shared by the reference band and the read sequences so
      // read bases render at the same size as the reference bases.
      referenceFontSize: settings.referenceFontSize || 12,
      sequenceFontSize: settings.sequenceFontSize || 6,
      qualityColoring: settings.showQualityColors || false,
      strandColoring: !settings.showQualityColors, // Use strand coloring when not using quality
      mismatchHighlight: settings.highlightMismatches !== false,
      showMutations: settings.showMutations || false,
      showCoverage: false,
      coverageHeight: settings.coverageHeight || 50,
      coverageColor: settings.coverageColor || '#4a90e2',
      backgroundColor: 'transparent',
      // Color settings from track settings
      forwardColor: settings.forwardColor || '#00b894',
      reverseColor: settings.reverseColor || '#f39c12',
      pairedColor: settings.pairedColor || '#6c5ce7',
      mismatchColor: settings.mismatchColor || '#ff6b6b',
      opacity: settings.opacity || 0.9,
    };

    try {
      // Create Canvas renderer
      const canvasRenderer = new CanvasReadsRenderer(rendererContainer, readRows, viewport, canvasOptions);

      // Store renderer for cleanup and updates (extend the existing canvas renderers)
      if (!this.canvasRenderers) {
        this.canvasRenderers = new Map();
      }
      this.canvasRenderers.set(trackId, canvasRenderer);

      // CRITICAL: Store renderer globally for UIManager to access during splitter resize
      if (typeof window !== 'undefined') {
        if (!window.canvasReadsRenderers) {
          window.canvasReadsRenderers = [];
        }
        // Drop renderers whose track a later render has replaced. Every
        // navigation (and every live-drag frame) builds new ones; without this
        // the list, their reads and their observers grow for the whole session.
        // Renderers from the render in progress are still off-DOM, so only
        // detached ones from an earlier render generation are discarded.
        const renderSeq = this.genomeBrowser.genomeViewRenderSeq || 0;
        canvasRenderer._renderSeq = renderSeq;
        window.canvasReadsRenderers = window.canvasReadsRenderers.filter(renderer => {
          if (!renderer || renderer.canvas?.isConnected || !(renderer._renderSeq < renderSeq)) return true;
          renderer.destroy?.();
          return false;
        });
        window.canvasReadsRenderers.push(canvasRenderer);
      }

      // Append canvas container to track content
      trackContent.appendChild(canvasContainer);

      // Now render with proper settings
      console.log('🎨 [TrackRenderer] Rendering Canvas with settings:', canvasOptions);
      canvasRenderer.render();

      console.log('✅ [TrackRenderer] Canvas reads renderer created successfully', {
        trackId: trackId,
        readRows: readRows.length,
        totalReads: readRows.reduce((sum, row) => sum + row.length, 0),
      });
    } catch (error) {
      console.error('❌ [TrackRenderer] Failed to create Canvas reads renderer:', error);
      // Fall back to SVG rendering if Canvas fails
      return this.renderReadsElementsSVG(
        trackContent,
        readRows,
        viewport.start,
        viewport.end,
        viewport.end - viewport.start,
        readHeight,
        rowSpacing,
        topPadding,
        trackHeight,
        settings
      );
    }
  }

  /**
   * Create gradients for read visualization
   */
  createReadGradients(defs, settings = {}) {
    // Get colors from settings with defaults
    const forwardColor = settings.forwardColor || '#00b894';
    const reverseColor = settings.reverseColor || '#f39c12';
    const pairedColor = settings.pairedColor || '#6c5ce7';

    // Forward strand gradient
    const forwardGradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
    forwardGradient.setAttribute('id', 'read-forward-gradient');
    forwardGradient.setAttribute('x1', '0%');
    forwardGradient.setAttribute('y1', '0%');
    forwardGradient.setAttribute('x2', '100%');
    forwardGradient.setAttribute('y2', '100%');

    const forwardStop1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    forwardStop1.setAttribute('offset', '0%');
    forwardStop1.setAttribute('stop-color', forwardColor);

    const forwardStop2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    forwardStop2.setAttribute('offset', '100%');
    forwardStop2.setAttribute('stop-color', this.darkenColor(forwardColor, 10));

    forwardGradient.appendChild(forwardStop1);
    forwardGradient.appendChild(forwardStop2);
    defs.appendChild(forwardGradient);

    // Reverse strand gradient
    const reverseGradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
    reverseGradient.setAttribute('id', 'read-reverse-gradient');
    reverseGradient.setAttribute('x1', '0%');
    reverseGradient.setAttribute('y1', '0%');
    reverseGradient.setAttribute('x2', '100%');
    reverseGradient.setAttribute('y2', '100%');

    const reverseStop1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    reverseStop1.setAttribute('offset', '0%');
    reverseStop1.setAttribute('stop-color', reverseColor);

    const reverseStop2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    reverseStop2.setAttribute('offset', '100%');
    reverseStop2.setAttribute('stop-color', this.darkenColor(reverseColor, 10));

    reverseGradient.appendChild(reverseStop1);
    reverseGradient.appendChild(reverseStop2);
    defs.appendChild(reverseGradient);

    // Paired reads gradient
    const pairedGradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
    pairedGradient.setAttribute('id', 'read-paired-gradient');
    pairedGradient.setAttribute('x1', '0%');
    pairedGradient.setAttribute('y1', '0%');
    pairedGradient.setAttribute('x2', '100%');
    pairedGradient.setAttribute('y2', '100%');

    const pairedStop1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    pairedStop1.setAttribute('offset', '0%');
    pairedStop1.setAttribute('stop-color', pairedColor);

    const pairedStop2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    pairedStop2.setAttribute('offset', '100%');
    pairedStop2.setAttribute('stop-color', this.darkenColor(pairedColor, 10));

    pairedGradient.appendChild(pairedStop1);
    pairedGradient.appendChild(pairedStop2);
    defs.appendChild(pairedGradient);
  }

  /**
   * Create individual SVG read element
   */
  createSVGReadElement(
    read,
    start,
    end,
    range,
    readHeight,
    rowIndex,
    rowSpacing,
    topPadding,
    containerWidth,
    settings = {}
  ) {
    // Calculate position and dimensions
    const readStart = Math.max(read.start, start);
    const readEnd = Math.min(read.end, end);
    const left = ((readStart - start) / range) * 100;
    const width = Math.max(((readEnd - readStart) / range) * 100, 0.2);

    if (width <= 0) return null;

    // Calculate pixel positions - use accurate container width
    const x = (left / 100) * containerWidth;
    const minWidth = settings.minWidth || 2;
    const elementWidth = Math.max((width / 100) * containerWidth, minWidth);

    // Calculate Y position - SVG container is already positioned after coverage/reference, so minimal padding
    const y = 5 + rowIndex * (readHeight + rowSpacing); // Just 5px internal padding

    // Check if we should show sequences using unified threshold logic
    const showSequences = settings.showSequences && this.shouldShowSequences(start, end, containerWidth, settings);

    // Create SVG group for the read
    const readGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    readGroup.setAttribute('class', 'svg-read-element');
    readGroup.setAttribute('transform', `translate(${x}, ${y})`);

    // Apply opacity setting
    const opacity = settings.opacity || 0.9;
    readGroup.setAttribute('opacity', opacity);

    // Always show SOMETHING - either sequences or read shapes, never nothing
    // Only skip read shape if we're supposed to show sequences AND the read has sequence data
    // The actual sequence rendering success/failure will be handled in the main rendering loop
    const shouldShowReadShape = !showSequences || !read.sequence;

    if (shouldShowReadShape) {
      // Create read shape when not showing sequences OR when read lacks sequence data
      const readShape = this.createSVGReadShape(read, elementWidth, readHeight, settings);
      readGroup.appendChild(readShape);

      // Add mutation visualization if enabled
      if (settings.showMutations && read.mutations && read.mutations.length > 0) {
        const mutationElements = this.createSVGMutations(
          read,
          elementWidth,
          readHeight,
          start,
          end,
          range,
          containerWidth,
          settings
        );
        mutationElements.forEach(mutationElement => {
          readGroup.appendChild(mutationElement);
        });
      }
    }

    // Highlight mismatches with a solid block, matching Canvas's
    // renderMismatches - visible at every zoom level, not just when
    // sequence letters are being drawn.
    if (settings.highlightMismatches !== false && read.mismatches && read.sequence) {
      const mismatchColor = settings.mismatchColor || '#ff6b6b';
      read.mismatches.forEach(mismatch => {
        const mismatchPos = mismatch.pos - read.start;
        if (mismatchPos >= 0 && mismatchPos < read.sequence.length) {
          const mismatchX = (mismatchPos / read.sequence.length) * elementWidth;
          const mismatchWidth = Math.max(2, elementWidth / read.sequence.length);

          const mismatchRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          mismatchRect.setAttribute('class', 'svg-read-mismatch');
          mismatchRect.setAttribute('x', mismatchX);
          mismatchRect.setAttribute('y', -1);
          mismatchRect.setAttribute('width', mismatchWidth);
          mismatchRect.setAttribute('height', readHeight + 2);
          mismatchRect.setAttribute('fill', mismatchColor);
          mismatchRect.setAttribute('pointer-events', 'none');
          readGroup.appendChild(mismatchRect);
        }
      });
    }

    // Add interaction handlers (work for both shapes and sequences)
    this.addSVGReadInteraction(readGroup, read, rowIndex);

    return readGroup;
  }

  /**
   * Create SVG sequence text element for read
   */
  createSVGSequenceElement(
    read,
    start,
    end,
    range,
    readHeight,
    rowIndex,
    rowSpacing,
    topPadding,
    containerWidth,
    settings = {}
  ) {
    // Calculate position and dimensions
    const readStart = Math.max(read.start, start);
    const readEnd = Math.min(read.end, end);
    const left = ((readStart - start) / range) * 100;
    const width = Math.max(((readEnd - readStart) / range) * 100, 0.2);

    if (width <= 0) return null;

    // Calculate pixel positions
    const x = (left / 100) * containerWidth;
    const elementWidth = Math.max((width / 100) * containerWidth, 2);

    // Calculate Y position - SVG container is already positioned after coverage/reference
    const referenceSpacing = settings.showReference !== false ? readHeight + 5 : 0;
    const y = 5 + referenceSpacing + rowIndex * (readHeight + rowSpacing); // Just 5px internal padding

    // Create SVG group for the sequence
    const sequenceGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    sequenceGroup.setAttribute('class', 'svg-sequence-element');
    sequenceGroup.setAttribute('transform', `translate(${x}, ${y})`);

    // Calculate visible sequence portion
    const visibleSequence = this.getVisibleSequencePortion(read, readStart, readEnd);

    // Add sequence text based on display mode
    const basesPerPixel = range / containerWidth;
    let shouldRenderText = false;
    const effectiveSettings = { ...settings };

    if (settings.forceSequences) {
      // Force mode - calculate optimal font size if auto sizing is enabled
      shouldRenderText = true;
      if (settings.autoFontSize !== false) {
        const optimalFontSize = this.calculateOptimalFontSize(
          visibleSequence.length,
          elementWidth,
          readHeight,
          settings
        );
        effectiveSettings.sequenceFontSize = optimalFontSize;
        console.log(
          `🎯 [TrackRenderer] Auto font size for read: ${optimalFontSize}px (sequence length: ${visibleSequence.length})`
        );
      }
    } else {
      // Standard mode - check pixel threshold
      const minPixelsPerBase = 8;
      shouldRenderText = basesPerPixel * minPixelsPerBase <= 1;
    }

    if (shouldRenderText && visibleSequence && visibleSequence.length > 0) {
      const sequenceText = this.createSVGSequenceText(visibleSequence, elementWidth, readHeight, effectiveSettings);
      if (sequenceText) {
        sequenceGroup.appendChild(sequenceText);

        // Add interaction handlers to sequence elements for click functionality
        this.addSVGReadInteraction(sequenceGroup, read, rowIndex);

        return sequenceGroup;
      }
    }

    // If sequence rendering failed or was skipped, return null
    // This signals that a fallback read shape should be used instead
    return null;
  }

  /**
   * Get the visible portion of read sequence for the current viewport
   */
  getVisibleSequencePortion(read, visibleStart, visibleEnd) {
    if (!read.sequence) return '';

    // CRITICAL FIX: Use sequence length as source of truth (matching Canvas renderer fix)
    // The issue was that genomic coordinates vs sequence length mismatch indicates a fundamental
    // coordinate system inconsistency somewhere in the BAM parsing chain
    const genomicReadLength = read.end - read.start + 1; // Theoretical length based on 1-based inclusive coordinates
    const sequenceLength = read.sequence.length; // Actual sequence length

    // Use sequence length as source of truth for all calculations
    const actualReadLength = sequenceLength;

    // Debug log coordinate mismatches but proceed with sequence-based calculations
    if (genomicReadLength !== sequenceLength) {
      console.log(`🔧 [SVG] Read coordinate/sequence length mismatch - using sequence length as source of truth:`, {
        readId: read.id,
        genomicStart: read.start,
        genomicEnd: read.end,
        theoreticalGenomicLength: genomicReadLength,
        actualSequenceLength: sequenceLength,
        fixApplied: 'using sequenceLength for all calculations',
      });
    }

    // CRITICAL FIX: Calculate offset using actual sequence length (matching Canvas renderer fix)
    // This fixes the coordinate mismatch that was causing the "extra base on the left" issue
    const genomicStart = read.start;
    // Use BAM end coordinate directly (0-based exclusive)

    const startOffset = Math.max(0, visibleStart - genomicStart);
    const endOffset = Math.min(actualReadLength - 1, visibleEnd - genomicStart - 1); // Convert visibleEnd from 0-based exclusive to 0-based inclusive

    // Map to sequence indices using actual sequence length
    let startIndex;
    let endIndex;

    if (actualReadLength <= 1) {
      // Handle single base reads
      startIndex = 0;
      endIndex = actualReadLength - 1;
    } else {
      // Calculate indices for multi-base reads using actual sequence length
      startIndex = Math.max(0, Math.floor((startOffset / (actualReadLength - 1)) * (actualReadLength - 1)));
      endIndex = Math.min(
        actualReadLength - 1,
        Math.ceil((endOffset / (actualReadLength - 1)) * (actualReadLength - 1))
      );
    }

    // CRITICAL FIX: Ensure reads sequence aligns with reference sequence boundaries
    // The key insight is that we should extract sequence that corresponds to the exact
    // visibleStart-visibleEnd coordinate range, not the full read sequence

    // When visibleStart equals read.start, we should start from the beginning of sequence
    // When visibleEnd equals read.end, we should end at the end of sequence
    // But when they don't match, we need precise coordinate mapping

    const shouldExtractFullRead = visibleStart === read.start && visibleEnd === read.end;

    if (shouldExtractFullRead) {
      console.log(`🔧 [SVG] Full read matches viewport bounds exactly:`, {
        readId: read.id,
        readStart: read.start,
        readEnd: read.end,
        visibleStart,
        visibleEnd,
        sequenceLength: read.sequence.length,
      });
      return read.sequence; // Return complete sequence
    }

    // For partial reads, we need to extract the portion that corresponds to visibleStart-visibleEnd
    console.log(`🔧 [SVG] Extracting partial read sequence:`, {
      readId: read.id,
      readStart: read.start,
      readEnd: read.end,
      visibleStart,
      visibleEnd,
      extractingRange: `${visibleStart}-${visibleEnd}`,
    });

    // Ensure we include the end base by using endIndex + 1 for substring
    const result = read.sequence.substring(startIndex, endIndex + 1);

    console.log(`🔧 [SVG] Partial sequence calculation:`, {
      readId: read.id,
      readStart: read.start,
      readEnd: read.end,
      visibleStart,
      visibleEnd,
      startOffset,
      endOffset,
      startIndex,
      endIndex,
      resultLength: result.length,
      originalSequenceLength: read.sequence.length,
      shouldExtractFullRead: shouldExtractFullRead,
    });

    return result;
  }

  /**
   * Create SVG text element for sequence bases.
   *
   * Mismatch highlighting is handled separately by createSVGReadElement's
   * solid mismatch-block (matching Canvas's renderMismatches), so this only
   * ever renders plain per-base-colored letters - it no longer recolors
   * mismatched characters itself.
   */
  createSVGSequenceText(sequence, width, height, settings = {}) {
    const fontSize = settings.sequenceFontSize || 10;
    const fontFamily = settings.sequenceFontFamily || 'monospace';
    const baseColors = this.getDNABaseColors(settings);

    // Create group for the sequence (no background like reference)
    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    group.setAttribute('class', 'svg-sequence-text');

    const charWidth = width / sequence.length;

    sequence.split('').forEach((char, index) => {
      const charText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      charText.setAttribute('x', index * charWidth + charWidth / 2);
      charText.setAttribute('y', height / 2 + fontSize / 3);
      charText.setAttribute('font-family', fontFamily);
      charText.setAttribute('font-size', fontSize);
      charText.setAttribute('fill', baseColors[char.toUpperCase()] || baseColors.default);
      charText.setAttribute('text-anchor', 'middle');
      charText.setAttribute('dominant-baseline', 'middle');
      charText.textContent = char.toUpperCase();
      group.appendChild(charText);
    });

    return group;
  }

  /**
   * Create SVG reference sequence element
   */
  createSVGReferenceSequence(start, end, range, readHeight, topPadding, containerWidth, settings = {}) {
    console.log(
      `🔍 [createSVGReferenceSequence] Called with start=${start}, end=${end}, containerWidth=${containerWidth}`
    );

    // Get reference sequence from genome browser
    const referenceSequence = this.getReferenceSequence(start, end);
    console.log(
      `🔍 [createSVGReferenceSequence] Got reference sequence:`,
      referenceSequence
        ? `length=${referenceSequence.length}, preview="${referenceSequence.substring(0, 20)}..."`
        : 'null/empty'
    );

    if (!referenceSequence) {
      console.warn(`🔍 [createSVGReferenceSequence] No reference sequence available for ${start}-${end}`);
      return null;
    }

    // Create SVG group for the reference sequence
    const referenceGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    referenceGroup.setAttribute('class', 'svg-reference-sequence');

    // Position at the top of the reads area (after coverage, before reads)
    const y = topPadding;
    referenceGroup.setAttribute('transform', `translate(0, ${y})`);

    // Add background for reference sequence
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('x', '0');
    bg.setAttribute('y', '0');
    bg.setAttribute('width', containerWidth);
    bg.setAttribute('height', readHeight);
    bg.setAttribute('fill', '#f8f9fa');
    bg.setAttribute('stroke', '#dee2e6');
    bg.setAttribute('stroke-width', '1');
    referenceGroup.appendChild(bg);

    // Always show reference sequence text when reference is enabled

    const effectiveRefSettings = { ...settings };

    // Calculate optimal font size if auto sizing is enabled
    if (settings.autoFontSize !== false) {
      const optimalFontSize = this.calculateOptimalFontSize(range, containerWidth, readHeight, settings);
      effectiveRefSettings.referenceFontSize = Math.min(optimalFontSize, 14);
      console.log(`🎯 [TrackRenderer] Auto font size for reference: ${effectiveRefSettings.referenceFontSize}px`);
    }

    // Always create reference text when reference sequence is available
    const sequenceText = this.createSVGReferenceText(
      referenceSequence,
      containerWidth,
      readHeight,
      effectiveRefSettings
    );
    if (sequenceText) {
      referenceGroup.appendChild(sequenceText);
    }

    // Add label
    const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    label.setAttribute('x', '5');
    label.setAttribute('y', readHeight / 2 + 2);
    label.setAttribute('font-family', 'Arial, sans-serif');
    label.setAttribute('font-size', '10');
    label.setAttribute('font-weight', 'bold');
    label.setAttribute('fill', '#6c757d');
    label.setAttribute('dominant-baseline', 'middle');
    // REF label removed as requested
    // referenceGroup.appendChild(label);

    return referenceGroup;
  }

  /**
   * Get reference sequence for the specified region
   */
  getReferenceSequence(start, end, chromosome = null) {
    console.log(`🔍 [getReferenceSequence] Called with start=${start}, end=${end}, chromosome=${chromosome}`);

    // Try to get reference sequence from the genome browser
    if (this.genomeBrowser && this.genomeBrowser.currentSequence) {
      console.log(`🔍 [getReferenceSequence] genomeBrowser.currentSequence available`);

      // Get the current chromosome if not provided
      const currentChr =
        chromosome || document.getElementById('chromosomeSelect')?.value || this.genomeBrowser.currentChromosome;
      console.log(`🔍 [getReferenceSequence] Using chromosome: ${currentChr}`);

      // Get sequence for the specific chromosome
      let sequence = this.genomeBrowser.currentSequence;
      if (typeof sequence === 'object' && currentChr) {
        sequence = sequence[currentChr];
      }

      // Check if we have a valid string sequence
      if (typeof sequence === 'string' && sequence.length > 0) {
        // The start and end parameters are already 0-based coordinates from viewport
        // No coordinate conversion needed - they can be used directly with substring()
        const startIndex = Math.max(0, start);
        const endIndex = Math.min(sequence.length, end);
        const result = this.getWrappedSequence(sequence, start, end, currentChr);

        console.log(`🔍 [getReferenceSequence] Fixed coordinate mapping:`, {
          inputStart: start,
          inputEnd: end,
          startIndex: startIndex,
          endIndex: endIndex,
          resultLength: result.length,
          preview: result.substring(0, 20) + '...',
        });

        return result;
      } else {
        console.log(
          `🔍 [getReferenceSequence] Invalid sequence type or empty: ${typeof sequence}, length: ${sequence?.length}`
        );
      }
    }
    return null;
  }

  /**
   * Get consistent DNA base colors
   */
  getDNABaseColors(settings = {}) {
    return {
      A: '#FF4136', // Red
      T: '#0074D9', // Blue
      G: '#2ECC40', // Green
      C: '#FF851B', // Orange
      U: '#0074D9', // Blue (same as T)
      N: '#AAAAAA', // Gray
      default: '#495057', // Dark gray
    };
  }

  /**
   * Create SVG text element for reference sequence
   */
  createSVGReferenceText(sequence, width, height, settings = {}) {
    const fontSize = settings.referenceFontSize || 12;
    const fontFamily = settings.referenceFontFamily || 'monospace';
    const baseColors = this.getDNABaseColors(settings);

    // Create group for reference sequence bases
    const textGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    textGroup.setAttribute('class', 'reference-text-group');

    // Calculate spacing for individual bases to match full width
    const charWidth = width / sequence.length;
    const startX = 0;

    // Create individual text elements for each base with specific colors
    sequence.split('').forEach((base, index) => {
      const charElement = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      charElement.setAttribute('x', startX + index * charWidth);
      charElement.setAttribute('y', height / 2 + fontSize / 3);
      charElement.setAttribute('font-family', fontFamily);
      charElement.setAttribute('font-size', fontSize);
      charElement.setAttribute('fill', baseColors[base.toUpperCase()] || baseColors.default);
      charElement.setAttribute('text-anchor', 'middle');
      charElement.textContent = base.toUpperCase();
      textGroup.appendChild(charElement);
    });

    return textGroup;
  }

  /**
   * Read fill color - mirrors CanvasReadsRenderer.getReadColor exactly,
   * including its readColors table (same SAM-flag bits, same single
   * low-quality threshold, same forward/reverse-paired fallback colors, same
   * precedence order) so Canvas and SVG modes render identical colors for
   * the same read.
   */
  getReadFillColor(read, settings = {}) {
    const forwardColor = settings.forwardColor || '#00b894';
    const reverseColor = settings.reverseColor || '#f39c12';
    // CanvasReadsRenderer.readColors gives forward-paired/reverse-paired
    // distinct fallback colors, but both are overridden by the same
    // settings.pairedColor when set - matched here exactly.
    const forwardPairedColor = settings.pairedColor || '#34A853';
    const reversePairedColor = settings.pairedColor || '#FBBC05';
    const lowQualityColor = '#F4B400';
    const duplicateColor = '#9C27B0';
    const secondaryColor = '#607D8B';

    const qualityColoring = settings.showQualityColors || false;
    const strandColoring = !qualityColoring;

    if (qualityColoring && read.mapq !== undefined && read.mapq < 20) {
      return lowQualityColor;
    }

    if (read.flag !== undefined) {
      const isReverse = (read.flag & 0x10) !== 0;
      const isPaired = (read.flag & 0x1) !== 0;
      const isDuplicate = (read.flag & 0x400) !== 0;
      const isSecondary = (read.flag & 0x100) !== 0;

      if (isDuplicate) return duplicateColor;
      if (isSecondary) return secondaryColor;

      if (strandColoring) {
        if (isPaired) return isReverse ? reversePairedColor : forwardPairedColor;
        return isReverse ? reverseColor : forwardColor;
      }
    }

    return read.strand === '-' ? reverseColor : forwardColor;
  }

  createSVGReadShape(read, width, height, settings = {}) {
    const fillColor = this.getReadFillColor(read, settings);
    let strokeColor = settings.borderColor || '#2d3436';
    let borderWidth = settings.borderWidth || 1;
    let fill = fillColor;

    if (read.isMultiMapping) {
      strokeColor = fillColor;
      fill = 'transparent';
      borderWidth = Math.max(1, borderWidth);
    }

    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', '0');
    rect.setAttribute('y', '0');
    rect.setAttribute('width', width);
    rect.setAttribute('height', height);
    rect.setAttribute('fill', fill);
    rect.setAttribute('stroke', strokeColor);
    rect.setAttribute('stroke-width', borderWidth);
    rect.setAttribute('rx', width < 10 ? '1' : '2');
    return rect;
  }

  /**
   * Create SVG elements for mutations on a read
   */
  createSVGMutations(read, readWidth, readHeight, viewStart, viewEnd, range, containerWidth, settings) {
    const mutationElements = [];

    if (!read.mutations || read.mutations.length === 0) {
      return mutationElements;
    }

    // Filter mutations that are visible in the current view
    const visibleMutations = read.mutations.filter(mutation => {
      return mutation.position >= viewStart && mutation.position <= viewEnd;
    });

    const readLength = read.sequence ? read.sequence.length : read.end - read.start + 1;
    const minReadWidthForMutationClick = 50;
    const minClickGapPx = 5;
    const readWideEnough = readWidth >= minReadWidthForMutationClick;

    const sortedItems = visibleMutations
      .map(mutation => {
        const offset = mutation.position - read.start;
        return { mutation, relativeX: (offset / readLength) * readWidth };
      })
      .filter(item => {
        const offset = item.mutation.position - read.start;
        return offset >= 0 && offset <= readLength;
      })
      .sort((a, b) => a.relativeX - b.relativeX);

    sortedItems.forEach((item, index) => {
      const prevGap = index > 0 ? item.relativeX - sortedItems[index - 1].relativeX : Infinity;
      const nextGap = index < sortedItems.length - 1 ? sortedItems[index + 1].relativeX - item.relativeX : Infinity;
      item.clickable = readWideEnough && Math.min(prevGap, nextGap) >= minClickGapPx;
    });

    sortedItems.forEach(item => {
      const mutation = item.mutation;

      const mutationLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      mutationLine.setAttribute('class', 'mutation-line');
      mutationLine.setAttribute('x1', item.relativeX);
      mutationLine.setAttribute('y1', 0);
      mutationLine.setAttribute('x2', item.relativeX);
      mutationLine.setAttribute('y2', readHeight);
      mutationLine.setAttribute('stroke', mutation.color);
      mutationLine.setAttribute('stroke-width', this.getMutationLineWidth(mutation, settings));
      mutationLine.setAttribute('opacity', settings.mutationOpacity || 0.8);

      switch (mutation.type) {
        case 'insertion':
          mutationLine.setAttribute('stroke-dasharray', '2,1');
          break;
        case 'deletion':
          mutationLine.setAttribute('stroke-width', Math.max(2, this.getMutationLineWidth(mutation, settings)));
          break;
        case 'mismatch':
          mutationLine.setAttribute('stroke-width', 1);
          break;
      }

      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      title.textContent = this.formatMutationTooltip(mutation);
      mutationLine.appendChild(title);

      if (item.clickable) {
        mutationLine.style.cursor = 'pointer';
        mutationLine.addEventListener('click', e => {
          e.stopPropagation();
          if (this.genomeBrowser && this.genomeBrowser.selectMutation) {
            this.genomeBrowser.selectMutation(read, mutation);
          }
        });
      } else {
        mutationLine.style.pointerEvents = 'none';
      }

      mutationElements.push(mutationLine);
    });

    return mutationElements;
  }

  /**
   * Get mutation line width based on type and settings
   */
  getMutationLineWidth(mutation, settings) {
    const baseWidth = settings.mutationLineWidth || 1;

    switch (mutation.type) {
      case 'insertion':
        return baseWidth * 1.5;
      case 'deletion':
        return baseWidth * 2;
      case 'mismatch':
        return baseWidth;
      default:
        return baseWidth;
    }
  }

  /**
   * Format mutation tooltip text
   */
  formatMutationTooltip(mutation) {
    switch (mutation.type) {
      case 'insertion':
        return `Insertion at ${mutation.position}: +${mutation.sequence} (${mutation.length}bp)`;
      case 'deletion':
        return `Deletion at ${mutation.position}: -${mutation.length}bp`;
      case 'mismatch':
        return `Mismatch at ${mutation.position}: ${mutation.refSequence}→${mutation.sequence}`;
      default:
        return `${mutation.type} at ${mutation.position}`;
    }
  }

  /**
   * Calculate if sequences should be displayed based on zoom level
   */
  shouldShowSequences(start, end, containerWidth, settings = {}) {
    // SINGLE unified base-letter zoom rule for the reads track: show base
    // letters iff forceSequences OR each base is at least
    // SEQUENCE_LETTER_MIN_PX_PER_BP pixels wide (legible, non-overlapping);
    // below that both the reads and the reference band render solid color
    // blocks. The reference band applies the identical rule via
    // CanvasSequenceRenderer (same threshold / force / allowed flags), so the
    // two switch between letters and blocks at the exact same zoom.
    if (settings.forceSequences) return true;

    const range = end - start;
    if (range <= 0 || !containerWidth) return false;

    const pixelsPerBp = containerWidth / range;
    return pixelsPerBp >= TrackRenderer.SEQUENCE_LETTER_MIN_PX_PER_BP;
  }

  /**
   * Calculate adaptive threshold based on window size and sequence length
   */
  calculateAdaptiveSequenceThreshold(range, containerWidth, settings = {}) {
    // Get general settings for minimum line spacing
    const generalSettings = this.genomeBrowser.generalSettingsManager?.getSettings() || {};
    const minLineSpacing = generalSettings.minLineSpacing || 12;
    const sequenceFontSize = settings.sequenceFontSize || 10;

    // Calculate minimum pixels per base needed for readable text
    const minPixelsPerBase = Math.max(8, sequenceFontSize * 0.8);

    // Adjust threshold based on window width (larger windows can show more detail)
    let windowSizeFactor = 1.0;
    if (containerWidth > 1200) {
      windowSizeFactor = 1.5; // Allow more detail on large screens
    } else if (containerWidth < 800) {
      windowSizeFactor = 0.7; // Be more restrictive on small screens
    }

    // Adjust threshold based on sequence range (shorter ranges can show more detail)
    let rangeFactor = 1.0;
    if (range < 100) {
      rangeFactor = 2.0; // Very short ranges - show lots of detail
    } else if (range < 500) {
      rangeFactor = 1.5; // Short ranges - show more detail
    } else if (range > 10000) {
      rangeFactor = 0.5; // Long ranges - be more restrictive
    }

    // Calculate adaptive threshold
    const baseThreshold = containerWidth / (range * minPixelsPerBase);
    const adaptiveThreshold = baseThreshold * windowSizeFactor * rangeFactor;

    // Removed excessive logging - only log in debug mode
    if (window.DEBUG_MODE) {
      console.log(`📊 [TrackRenderer] Adaptive threshold calculation:`, {
        minPixelsPerBase: minPixelsPerBase,
        minLineSpacing: minLineSpacing,
        windowSizeFactor: windowSizeFactor,
        rangeFactor: rangeFactor,
        baseThreshold: baseThreshold.toFixed(3),
        adaptiveThreshold: adaptiveThreshold.toFixed(3),
      });
    }

    return adaptiveThreshold;
  }

  /**
   * Calculate optimal font size for sequence display based on available space
   */
  calculateOptimalFontSize(range, containerWidth, readHeight, settings = {}) {
    // Calculate available space per base
    const pixelsPerBase = containerWidth / range;

    // Get constraints
    const minFontSize = 4; // Very small minimum for force mode
    const maxFontSize = Math.min(16, Math.max(6, readHeight + 2)); // Allow font to be slightly larger than read height
    // Minimum pixels needed per character
    // Maximum useful pixels per character

    // Calculate font size based on available space
    let optimalFontSize = Math.floor(pixelsPerBase * 0.8); // Leave some padding

    // Apply constraints
    optimalFontSize = Math.max(minFontSize, optimalFontSize);
    optimalFontSize = Math.min(maxFontSize, optimalFontSize);

    // Adjust based on read density (more reads = smaller font)
    const readDensityFactor = Math.min(1.0, 100 / range); // Reduce font size for dense regions
    optimalFontSize = Math.floor(optimalFontSize * (0.7 + readDensityFactor * 0.3));

    // Removed excessive logging - only log in debug mode
    if (window.DEBUG_MODE) {
      console.log(`📏 [TrackRenderer] Font size calculation:`, {
        range: range,
        containerWidth: containerWidth,
        pixelsPerBase: pixelsPerBase.toFixed(2),
        readHeight: readHeight,
        readDensityFactor: readDensityFactor.toFixed(2),
        rawFontSize: Math.floor(pixelsPerBase * 0.8),
        optimalFontSize: optimalFontSize,
        constraints: { minFontSize, maxFontSize },
      });
    }

    return Math.max(minFontSize, optimalFontSize);
  }

  /**
   * Check if sequences should be rendered (even very small) in force mode
   */
  canRenderSequencesInForceMode(range, containerWidth, readHeight) {
    const pixelsPerBase = containerWidth / range;
    const minViablePixelsPerBase = 0.5; // Minimum space to attempt rendering
    const minReadHeight = 2; // Very lenient minimum height for force mode

    const canRender = pixelsPerBase >= minViablePixelsPerBase && readHeight >= minReadHeight;

    // Removed excessive logging - only log in debug mode
    if (window.DEBUG_MODE) {
      console.log(`🔍 [TrackRenderer] canRenderSequencesInForceMode details:`, {
        range: range,
        containerWidth: containerWidth,
        pixelsPerBase: pixelsPerBase.toFixed(3),
        minViablePixelsPerBase: minViablePixelsPerBase,
        readHeight: readHeight,
        minReadHeight: minReadHeight,
        pixelsPerBaseOK: pixelsPerBase >= minViablePixelsPerBase,
        readHeightOK: readHeight >= minReadHeight,
        canRender: canRender,
      });
    }

    return canRender;
  }

  /**
   * Add interaction handlers to SVG read element
   */
  addSVGReadInteraction(readGroup, read, rowIndex) {
    // Create comprehensive tooltip
    const readInfo =
      `Read: ${read.id || 'Unknown'}\n` +
      `Position: ${read.start}-${read.end}\n` +
      `Strand: ${read.strand || 'N/A'}\n` +
      `Mapping Quality: ${read.mappingQuality || 'N/A'}\n` +
      `Row: ${rowIndex + 1}`;

    // Add tooltip using title element
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = readInfo;
    readGroup.appendChild(title);

    // Add hover effects
    readGroup.style.cursor = 'pointer';
    readGroup.addEventListener('mouseenter', () => {
      readGroup.style.opacity = '0.8';
      readGroup.style.filter = 'brightness(1.1)';
    });

    readGroup.addEventListener('mouseleave', () => {
      readGroup.style.opacity = '1';
      readGroup.style.filter = 'none';
    });

    // Add click handler for detailed info
    readGroup.addEventListener('click', () => {
      this.showReadDetails(read, readInfo);
    });
  }

  /**
   * Show detailed read information
   */
  showReadDetails(read, readInfo) {
    // Use the new read details sidebar functionality
    // Get file info if available
    let fileInfo = null;
    if (this.genomeBrowser.multiFileManager && this.genomeBrowser.multiFileManager.files) {
      // Try to find the file info for this read
      const files = this.genomeBrowser.multiFileManager.files.reads || [];
      if (files.length > 0) {
        // For now, use the first file or try to match by read properties
        fileInfo = files[0];
      }
    }

    // Call the new selectRead method from GenomeBrowser
    this.genomeBrowser.selectRead(read, fileInfo);
  }

  createProteinTrack(chromosome) {
    const { track, trackContent } = this.createTrackBase('proteins', chromosome);
    const viewport = this.getCurrentViewport();

    // Get and filter proteins
    const annotations = this.genomeBrowser.currentAnnotations[chromosome] || [];
    const proteins = this.filterProteinAnnotations(annotations, viewport);

    console.log(`Displaying ${proteins.length} proteins in region ${viewport.start}-${viewport.end}`);

    if (proteins.length === 0) {
      const noProteinsMsg = this.createNoDataMessage(
        'No proteins in this region or CDS filtered out',
        'no-proteins-message'
      );
      trackContent.appendChild(noProteinsMsg);
    } else {
      this.renderProteinElements(trackContent, proteins, viewport);
    }

    // Restore header state if it was previously hidden
    this.restoreHeaderState(track, 'proteins');

    return track;
  }

  /**
   * Filter protein annotations (CDS features)
   */
  filterProteinAnnotations(annotations, viewport) {
    if (!this.genomeBrowser.shouldShowGeneType('CDS')) return [];
    return this.filterFeaturesByViewport(
      annotations
        .filter(feature => feature.type === 'CDS')
        .flatMap(feature => this.projectLocalGenBankFeature(feature)),
      viewport
    );
  }

  /**
   * Render protein elements
   */
  renderProteinElements(trackContent, proteins, viewport) {
    proteins.forEach((protein, index) => {
      const proteinElement = this.createProteinElement(protein, viewport);
      trackContent.appendChild(proteinElement);
    });
  }

  /**
   * Create individual protein element
   */
  createProteinElement(protein, viewport) {
    const proteinElement = document.createElement('div');
    proteinElement.className = 'protein-element';

    // Calculate position and dimensions
    const proteinStart = Math.max(protein.start, viewport.start);
    const proteinEnd = Math.min(protein.end, viewport.end);
    const left = ((proteinStart - viewport.start) / (viewport.end - viewport.start)) * 100;
    const width = Math.max(((proteinEnd - proteinStart) / (viewport.end - viewport.start)) * 100, 0.3);

    proteinElement.style.left = `${left}%`;
    proteinElement.style.width = `${Math.max(width, 0.3)}%`;

    if (protein.strand === -1) {
      proteinElement.classList.add('reverse-strand');
    }

    // Set protein label and tooltip
    this.setProteinElementContent(proteinElement, protein, width);

    // Add interaction handlers
    this.addProteinElementHandlers(proteinElement, protein);

    return proteinElement;
  }

  /**
   * Set protein element content and tooltip
   */
  setProteinElementContent(proteinElement, protein, width) {
    const proteinName =
      this.genomeBrowser.getQualifierValue(protein.qualifiers, 'product') ||
      this.genomeBrowser.getQualifierValue(protein.qualifiers, 'gene') ||
      this.genomeBrowser.getQualifierValue(protein.qualifiers, 'locus_tag') ||
      'Protein';
    const proteinInfo = `${proteinName} (CDS)`;
    const positionInfo = `${protein.start}-${protein.end} (${protein.strand === -1 ? '-' : '+'} strand)`;

    proteinElement.title = `${proteinInfo}\nPosition: ${positionInfo}`;

    // Set text content based on available space
    if (width > 2) {
      proteinElement.textContent = proteinName.length > 10 ? proteinName.substring(0, 10) + '...' : proteinName;
    } else if (width > 0.8) {
      proteinElement.textContent = proteinName.substring(0, 3);
    } else {
      proteinElement.textContent = '';
    }
  }

  /**
   * Add interaction handlers to protein element
   */
  addProteinElementHandlers(proteinElement, protein) {
    proteinElement.addEventListener('click', () => {
      this.showProteinDetails(protein, this.genomeBrowser.currentChromosome);
    });
  }

  createGCVisualizationForViewport(chromosome, sequence, viewport) {
    const { start, end } = viewport;
    const subsequence = this.getWrappedSequence(sequence, start, end, chromosome);
    if (this.gcCompositionCache && this.gcCompositionCache.sequence !== sequence) {
      this.gcCompositionCache = null;
    }

    // For short views, scanning the visible bases is already cheap.
    let countWindow;
    if (subsequence.length >= 256 * 1024 && Number.isSafeInteger(start) && Number.isSafeInteger(end)) {
      const segments = this.isCircularModeEnabled()
        ? this.getViewportSegments(viewport, chromosome)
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
        const cache = (this.gcCompositionCache ??= new GCCompositionCache(sequence));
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
          return this.summarizeGCWindow(counts[0], counts[1], counts[2], counts[3], counts[4]);
        };
      }
    }
    return this.createEnhancedGCVisualization(subsequence, start, end, countWindow);
  }

  createEnhancedGCVisualization(sequence, viewStart, viewEnd, countWindow) {
    const container = document.createElement('div');
    container.className = 'gc-content-skew-display';

    // Get GC track settings
    const settings = this.getTrackSettings('gc');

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
    const { width: containerWidth, height: trackHeight } = this.estimateGCDrawingSize(settings);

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
    const analysisData = this.calculateDynamicGCData(sequence, windowSize, stepSize, currentRange, countWindow);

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
    this.renderSVGGCVisualization(svg, analysisData, containerWidth, settings, trackHeight);

    // Add interactive tooltip
    this.addSVGGCTooltip(container, svg, analysisData, viewStart, windowSize);

    // Add legend
    const legend = this.createGCLegend(settings);
    container.appendChild(legend);

    container.appendChild(svg);
    container.appendChild(this.createGCAxisLabels(analysisData));

    this.observeGCVisualizationSize(container, svg, analysisData, containerWidth, trackHeight, settings);

    return container;
  }

  /**
   * Best guess at the plot's pixel size before it is in the DOM: the content
   * box of the GC track being replaced, less the plot's own 1px border.
   */
  estimateGCDrawingSize(settings = {}) {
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
  observeGCVisualizationSize(container, svg, data, initialWidth, initialHeight, settings) {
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
      this.renderSVGGCVisualization(svg, data, width, settings, height);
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
  calculateDynamicGCData(sequence, windowSize, stepSize, domainLength = 0, countWindow) {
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
        analysis = countWindow(i, i + windowSize) ?? this.analyzeGCWindow(sequence.substring(i, i + windowSize));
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
        analysis = this.summarizeGCWindow(
          counts['G'.charCodeAt(0)],
          counts['C'.charCodeAt(0)],
          counts['A'.charCodeAt(0)],
          counts['T'.charCodeAt(0)],
          counts['N'.charCodeAt(0)]
        );
      } else {
        analysis = this.analyzeGCWindow(sequence.substring(i, i + windowSize));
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

  analyzeGCWindow(window) {
    const bases = window.toUpperCase();
    const gCount = (bases.match(/G/g) || []).length;
    const cCount = (bases.match(/C/g) || []).length;
    const aCount = (bases.match(/A/g) || []).length;
    const tCount = (bases.match(/T/g) || []).length;
    const nCount = (bases.match(/N/g) || []).length;
    return this.summarizeGCWindow(gCount, cCount, aCount, tCount, nCount);
  }

  summarizeGCWindow(gCount, cCount, aCount, tCount, nCount) {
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
  computeGCSkewLayout(data, viewWidth, viewHeight) {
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

  createGCSVGElement(tag, attributes = {}) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
    return element;
  }

  renderSVGGCVisualization(svg, data, containerWidth = 800, settings = {}, trackHeight = settings.height || 140) {
    // Get settings with defaults
    const colors = {
      content: settings.contentColor || '#3b82f6',
      skewPositive: settings.skewPositiveColor || '#10b981',
      skewNegative: settings.skewNegativeColor || '#ef4444',
    };
    const lineWidth = settings.lineWidth || 2;

    // Clear any existing content
    svg.innerHTML = '';

    const layout = this.computeGCSkewLayout(data, containerWidth, trackHeight);
    const { geometry } = layout;

    // Gradient and clip ids must be unique per document: url(#id) resolves to
    // the first match, so a second GC plot would otherwise borrow these.
    this.constructor.gcSvgSequence = (this.constructor.gcSvgSequence || 0) + 1;
    const uid = `gc-skew-${this.constructor.gcSvgSequence}`;
    const ids = {
      gcGradient: `${uid}-gc`,
      skewPosGradient: `${uid}-pos`,
      skewNegGradient: `${uid}-neg`,
      aboveZero: `${uid}-above`,
      belowZero: `${uid}-below`,
    };

    const defs = this.createGCSVGElement('defs');
    const addGradient = (id, color, y1, y2, opacity1, opacity2) => {
      const gradient = this.createGCSVGElement('linearGradient', {
        id,
        gradientUnits: 'userSpaceOnUse',
        x1: 0,
        y1,
        x2: 0,
        y2,
      });
      gradient.appendChild(
        this.createGCSVGElement('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': opacity1 })
      );
      gradient.appendChild(
        this.createGCSVGElement('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': opacity2 })
      );
      defs.appendChild(gradient);
    };
    addGradient(ids.gcGradient, colors.content, geometry.gcTop, geometry.gcBottom, 0.8, 0.2);
    addGradient(ids.skewPosGradient, colors.skewPositive, geometry.skewTop, geometry.zeroY, 0.8, 0.15);
    addGradient(ids.skewNegGradient, colors.skewNegative, geometry.zeroY, geometry.skewBottom, 0.15, 0.8);

    // Split skew fills and strokes at the zero line, so every crossing is
    // coloured correctly without computing intersection points.
    const addClip = (id, y, height) => {
      const clip = this.createGCSVGElement('clipPath', { id });
      clip.appendChild(this.createGCSVGElement('rect', { x: 0, y, width: geometry.viewWidth, height }));
      defs.appendChild(clip);
    };
    addClip(ids.aboveZero, 0, geometry.zeroY);
    addClip(ids.belowZero, geometry.zeroY, geometry.viewHeight - geometry.zeroY);
    svg.appendChild(defs);

    this.drawSVGGrid(svg, geometry);
    this.drawSVGGCContent(svg, layout, ids, colors, lineWidth);
    this.drawSVGGCSkew(svg, layout, ids, colors, lineWidth);
  }

  drawSVGGrid(svg, geometry) {
    const gridGroup = this.createGCSVGElement('g', { class: 'grid-lines' });
    const { plotLeft, plotRight } = geometry;
    const horizontalLine = (y, style) =>
      gridGroup.appendChild(this.createGCSVGElement('line', { x1: plotLeft, y1: y, x2: plotRight, y2: y, style }));

    // Quarter lines in each panel; the skew panel's middle one is the zero line.
    const gridStyle = 'stroke: #ced4da; stroke-width: 0.5; stroke-dasharray: 2,2; opacity: 0.8;';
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
    horizontalLine(geometry.centerY, 'stroke: #adb5bd; stroke-width: 1; opacity: 0.6;');

    // GC skew zero line
    horizontalLine(geometry.zeroY, 'stroke: #6c757d; stroke-width: 1; opacity: 0.8;');

    svg.appendChild(gridGroup);
  }

  drawSVGGCContent(svg, layout, ids, colors, lineWidth = 2) {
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

    svg.appendChild(this.createGCSVGElement('path', { d: areaData, fill: `url(#${ids.gcGradient})`, stroke: 'none' }));
    svg.appendChild(
      this.createGCSVGElement('path', {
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

  drawSVGGCSkew(svg, layout, ids, colors, lineWidth = 2) {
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
      const group = this.createGCSVGElement('g', { 'clip-path': `url(#${clipId})` });
      group.appendChild(this.createGCSVGElement('path', { d: areaData, fill: `url(#${gradientId})`, stroke: 'none' }));
      group.appendChild(
        this.createGCSVGElement('path', {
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
  createGCAxisLabels(data) {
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

  addSVGGCTooltip(container, svg, data, viewStart, windowSize) {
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
        const sequenceLength = this.getSequenceLength();
        const normalizePosition = position =>
          this.isCircularModeEnabled() && sequenceLength > 0
            ? this.normalizeCircularPosition(position, sequenceLength)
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

  _canonicalGeneDetailsFeature(feature) {
    if (!feature || String(feature.type || '').toUpperCase() !== 'GENE') return feature;
    const scalar = value => (Array.isArray(value) ? value[0] : value) || null;
    const qualifiers = feature.qualifiers || {};
    const identities = [scalar(qualifiers.locus_tag), scalar(qualifiers.protein_id), scalar(qualifiers.gene)].filter(
      Boolean
    );
    if (identities.length === 0) return feature;
    const chromosome = this.genomeBrowser.currentChromosome || document.getElementById('chromosomeSelect')?.value;
    const annotations = this.genomeBrowser.currentAnnotations?.[chromosome] || [];
    const priorities = Object.fromEntries([
      ['CDS', 100],
      ...'TRNA RRNA NCRNA TMRNA MISC_RNA PRECURSOR_RNA MIRNA SNRNA SNORNA'.split(' ').map(type => [type, 90]),
      ['MRNA', 80],
      ['PSEUDOGENE', 70],
    ]);
    const candidates = annotations.filter(annotation => {
      if (!priorities[String(annotation?.type || '').toUpperCase()]) return false;
      const candidateQualifiers = annotation.qualifiers || {};
      const candidateIdentities = [
        scalar(candidateQualifiers.locus_tag),
        scalar(candidateQualifiers.protein_id),
        scalar(candidateQualifiers.gene),
      ].filter(Boolean);
      return identities.some(identity => candidateIdentities.includes(identity));
    });
    if (candidates.length === 0) return feature;
    const exact = candidates.filter(
      annotation =>
        Number(annotation.start) === Number(feature.start) &&
        Number(annotation.end) === Number(feature.end) &&
        Number(annotation.strand) === Number(feature.strand)
    );
    const ranked = (exact.length > 0 ? exact : candidates).sort(
      (left, right) =>
        priorities[String(right.type || '').toUpperCase()] - priorities[String(left.type || '').toUpperCase()]
    );
    return ranked[0];
  }

  showGeneDetails(gene, operonInfo, options = {}) {
    const localDisplay = gene._genbankSourceFeature
      ? { ...gene, start: gene._sourceStart ?? gene.start, end: gene._sourceEnd ?? gene.end }
      : null;
    gene = gene._genbankSourceFeature || gene;
    const featureType = (gene.type || '').toLowerCase();
    if (featureType === 'primer' || featureType === 'primer_bind') {
      // Route primers to dedicated Primer Details sidebar
      this.genomeBrowser.selectPrimer(gene);
      this.scrollBottomSequenceForSelection(localDisplay || gene, options);
      return;
    }

    // GenBank commonly provides a generic gene record plus a more specific
    // CDS or RNA record. Prefer the specific co-located feature, with CDS
    // taking precedence when it exists.
    gene = this._canonicalGeneDetailsFeature(gene);

    // Update the lightweight selection visuals immediately. Building the Gene
    // Details sidebar is substantially more expensive, so the real app queues
    // that work until after the selection has had a chance to paint. Test and
    // embedding callers without the scheduler retain the synchronous fallback.
    this.genomeBrowser.selectGene(gene, operonInfo);

    if (typeof this.genomeBrowser.scheduleGeneDetailsPanelUpdate === 'function') {
      this.genomeBrowser.scheduleGeneDetailsPanelUpdate(gene, operonInfo);
    } else {
      this.genomeBrowser.populateGeneDetails(gene, operonInfo);
      this.genomeBrowser.showGeneDetailsPanel();
    }

    this.scrollBottomSequenceForSelection(localDisplay || gene, options);
  }

  scrollBottomSequenceForSelection(feature, { scrollBottomSequence = true } = {}) {
    if (scrollBottomSequence === false) return;

    const settings = this.getTrackSettings('genes');
    if (settings.autoScrollBottomSequenceOnGeneSelect === false) return;

    const mode = settings.bottomSequenceScrollMode === 'smooth-nearby' ? 'smooth-nearby' : 'instant';
    this.genomeBrowser.scrollBottomSequenceToGene?.(feature, mode);
  }

  showProteinDetails(protein, chromosome) {
    protein = protein._genbankSourceFeature || protein;
    const sequence = this.genomeBrowser.currentSequence[chromosome];
    let dnaSequence;
    let proteinSequence;
    let position = `${protein.start}-${protein.end}`;
    if (protein.genbankLocationBounds) {
      try {
        const manager = this.genomeBrowser.exportManager;
        dnaSequence = manager.extractFeatureSequence(sequence, protein);
        proteinSequence = manager.extractFeatureProtein(sequence, protein);
        position = protein.genbankLocation || protein.location;
      } catch (error) {
        alert(`Protein sequence unavailable: ${error.message}`);
        return;
      }
    } else {
      dnaSequence = sequence.substring(protein.start, protein.end);
      proteinSequence = this.genomeBrowser.translateDNA(dnaSequence, protein.strand, protein);
    }

    const details = [];
    details.push(`Type: Protein (CDS)`);
    details.push(`Position: ${position}`);
    details.push(`Strand: ${protein.strand === -1 ? 'Reverse (-)' : 'Forward (+)'}`);
    details.push(`Length: ${dnaSequence.length} bp (${proteinSequence.length} aa)`);
    details.push(`DNA Sequence: ${dnaSequence.substring(0, 60)}${dnaSequence.length > 60 ? '...' : ''}`);
    details.push(`Protein Sequence: ${proteinSequence.substring(0, 20)}${proteinSequence.length > 20 ? '...' : ''}`);

    if (protein.qualifiers) {
      Object.entries(protein.qualifiers).forEach(([key, value]) => {
        // Convert value to string and check if it's meaningful
        const stringValue = value != null ? String(value) : '';
        if (stringValue && stringValue !== 'Unknown') {
          details.push(`${key}: ${stringValue}`);
        }
      });
    }

    alert(details.join('\n'));
  }

  lightenColor(color, percent) {
    const num = parseInt(color.slice(1), 16);
    const amt = Math.round(2.55 * percent);
    const R = (num >> 16) + amt;
    const G = ((num >> 8) & 0x00ff) + amt;
    const B = (num & 0x0000ff) + amt;
    return (
      '#' +
      (0x1000000 + (R < 255 ? R : 255) * 0x10000 + (G < 255 ? G : 255) * 0x100 + (B < 255 ? B : 255))
        .toString(16)
        .slice(1)
    );
  }

  darkenColor(color, percent) {
    const num = parseInt(color.slice(1), 16);
    const amt = Math.round(2.55 * percent);
    const R = (num >> 16) - amt;
    const G = ((num >> 8) & 0x00ff) - amt;
    const B = (num & 0x0000ff) - amt;
    return (
      '#' + (0x1000000 + (R < 0 ? 0 : R) * 0x10000 + (G < 0 ? 0 : G) * 0x100 + (B < 0 ? 0 : B)).toString(16).slice(1)
    );
  }

  /**
   * Refresh the "Operons in View" sidebar panel for the active tab.
   *
   * The panel lives in the shared sidebar, so the entries are also stored on
   * the active tab's state; TabManager repaints them on every tab switch
   * (including cached restores, which never re-render the gene track).
   */
  updateOperonsPanel(operons, visibleOperons) {
    const entries = this.buildOperonPanelEntries(operons, visibleOperons);
    this.genomeBrowser.tabManager?.setCurrentTabOperonsInView?.(entries);
    this.renderOperonsPanel(entries);
  }

  /**
   * Reduce the visible operons to the plain, serialisable fields the panel
   * shows, so each tab can keep (and persist) its own snapshot cheaply.
   */
  buildOperonPanelEntries(operons, visibleOperons) {
    const operonList = Array.isArray(operons) ? operons : [];
    const entries = [];
    Array.from(visibleOperons || []).forEach(operonName => {
      const operonData = operonList.find(op => op.name === operonName);
      if (!operonData) return;
      entries.push({
        name: operonName,
        start: operonData.start,
        end: operonData.end,
        strand: operonData.strand,
        geneCount: Array.isArray(operonData.genes) ? operonData.genes.length : Number(operonData.geneCount) || 0,
      });
    });
    return entries;
  }

  renderOperonsPanel(entries) {
    const operonsList = document.getElementById('operonsList');

    if (!operonsList) return;

    // Clear existing content
    operonsList.innerHTML = '';

    if (!Array.isArray(entries) || entries.length === 0) {
      const noOperons = document.createElement('p');
      noOperons.className = 'no-operons';
      noOperons.textContent = 'No operons detected in current view';
      operonsList.appendChild(noOperons);
      return;
    }

    entries.forEach(entry => {
      const operonName = entry.name;
      const color = this.genomeBrowser.assignOperonColor(operonName);

      const operonItem = document.createElement('div');
      operonItem.className = 'operon-item';

      // Color indicator
      const colorIndicator = document.createElement('div');
      colorIndicator.className = 'operon-color-indicator';
      colorIndicator.style.background = `linear-gradient(135deg, ${color}, ${this.lightenColor(color, 20)})`;
      colorIndicator.style.borderColor = this.darkenColor(color, 20);

      // Operon info
      const operonInfo = document.createElement('div');
      operonInfo.className = 'operon-info';

      const operonNameEl = document.createElement('div');
      operonNameEl.className = 'operon-name';
      operonNameEl.textContent = String(operonName).replace('_operon', '');

      const operonDetails = document.createElement('div');
      operonDetails.className = 'operon-details';
      operonDetails.textContent = `${Number(entry.start).toLocaleString()}-${Number(entry.end).toLocaleString()} (${entry.strand === -1 ? '-' : '+'})`;

      operonInfo.appendChild(operonNameEl);
      operonInfo.appendChild(operonDetails);

      // Gene count badge
      const geneCount = document.createElement('div');
      geneCount.className = 'operon-gene-count';
      geneCount.textContent = String(entry.geneCount);
      geneCount.title = `${entry.geneCount} genes in this operon`;

      // Add click handler to navigate to operon
      operonItem.addEventListener('click', () => {
        this.navigateToOperon(entry);
      });

      operonItem.appendChild(colorIndicator);
      operonItem.appendChild(operonInfo);
      operonItem.appendChild(geneCount);

      operonsList.appendChild(operonItem);
    });
  }

  navigateToOperon(operonData) {
    // Navigate to the operon location
    const padding = Math.max(1000, (operonData.end - operonData.start) * 0.2);
    const newStart = Math.max(0, operonData.start - padding);
    const newEnd = operonData.end + padding;

    this.genomeBrowser.currentPosition = { start: newStart, end: newEnd };

    // Refresh the view
    const currentChr = document.getElementById('chromosomeSelect').value;
    if (currentChr && this.genomeBrowser.currentSequence && this.genomeBrowser.currentSequence[currentChr]) {
      this.genomeBrowser.displayGenomeView(currentChr, this.genomeBrowser.currentSequence[currentChr]);
    }

    // Update statistics
    this.genomeBrowser.updateStatistics(currentChr, this.genomeBrowser.currentSequence[currentChr]);

    // Record the jump on the active tab only, so other tabs keep their own position
    if (currentChr) {
      this.genomeBrowser.genomeNavigationBar?.update?.();
      this.genomeBrowser.tabManager?.updateCurrentTabPosition?.(currentChr, newStart + 1, newEnd, {
        source: 'navigation',
      });
    }
  }

  // New method to dispatch gene arrangement based on layout mode
  arrangeGenesInRows(genes, viewStart, viewEnd, operons, settings) {
    const layoutMode = this.normalizeLayoutMode(settings?.layoutMode);
    console.log(`Arranging genes with layout mode: ${layoutMode}`);

    if (layoutMode === 'groupByType') {
      return this.arrangeGenesByType(genes, settings);
    }
    if (layoutMode === 'singleRow') {
      return this.arrangeGenesSingleRow(genes);
    }
    // Default: packed rows (first row as much as possible, overflow on overlap)
    return this.arrangeGenesCompactly(genes, operons, settings);
  }

  // Arranges all genes on a single row, regardless of overlap
  arrangeGenesSingleRow(genes) {
    if (!genes || genes.length === 0) return [];
    const sortedGenes = [...genes].sort((a, b) => a.start - b.start);
    console.log(`arrangeGenesSingleRow result: ${sortedGenes.length} features on 1 row`);
    return [sortedGenes];
  }

  // New: Arranges genes by feature type - consolidates all same-type elements on a single row
  arrangeGenesByType(genes, settings) {
    const sortedGenes = [...genes].sort((a, b) => a.start - b.start);
    const typeMap = new Map();

    // Define a canonical order for feature types
    const typeOrder = [
      'CDS',
      'gene',
      'mRNA',
      'promoter',
      'terminator',
      'regulatory',
      'tRNA',
      'rRNA',
      'repeat_region',
      'misc_feature',
    ];

    // Initialize the map to maintain order
    typeOrder.forEach(type => typeMap.set(type, []));

    // Group genes by their type
    sortedGenes.forEach(gene => {
      const type = typeOrder.includes(gene.type) ? gene.type : 'misc_feature';
      if (!typeMap.has(type)) {
        // For types not in our canonical order
        typeMap.set(type, []);
      }
      typeMap.get(type).push(gene);
    });

    const finalRows = [];
    // Iterate over the ordered map to build final rows
    // CHANGE: Consolidate all elements of the same type onto a SINGLE row (allowing overlaps)
    for (const [, genesForType] of typeMap.entries()) {
      if (genesForType.length === 0) continue;

      // All genes of this type go on ONE row (overlaps are allowed)
      finalRows.push(genesForType);
    }

    console.log(`arrangeGenesByType result: created ${finalRows.length} rows (one per type with elements)`);
    return finalRows;
  }

  // New: Arranges genes compactly, forcing into maxRows and allowing overlaps
  arrangeGenesCompactly(genes, operons, settings) {
    const maxRows = settings?.maxRows || 6;
    const showOperonsSameRow = settings?.showOperonsSameRow || false;

    const sortedGenes = [...genes].sort((a, b) => a.start - b.start);
    const idealRows = [];

    // First, arrange into ideal non-overlapping rows
    if (showOperonsSameRow && operons && operons.length > 0) {
      // Complex logic to group operons (simplified for brevity, can be enhanced)
      const operonGroups = new Map();
      const singleGenes = [];

      sortedGenes.forEach(gene => {
        const operonInfo = this.genomeBrowser.getGeneOperonInfo(gene, operons);
        if (operonInfo.isInOperon) {
          if (!operonGroups.has(operonInfo.operonName)) operonGroups.set(operonInfo.operonName, []);
          operonGroups.get(operonInfo.operonName).push(gene);
        } else {
          singleGenes.push(gene);
        }
      });

      const placeInRows = (geneList, rows) => {
        geneList.forEach(gene => {
          let placed = false;
          for (let i = 0; i < rows.length; i++) {
            if (!rows[i].some(existing => this.genesOverlap(gene, existing))) {
              rows[i].push(gene);
              placed = true;
              break;
            }
          }
          if (!placed) rows.push([gene]);
        });
      };

      for (const operonGenes of operonGroups.values()) {
        placeInRows(operonGenes, idealRows); // Simplified handling
      }
      placeInRows(singleGenes, idealRows);
    } else {
      // Original simpler algorithm for non-operon mode or no operons
      sortedGenes.forEach(gene => {
        let placed = false;
        for (const row of idealRows) {
          if (!row.some(existingGene => this.genesOverlap(gene, existingGene))) {
            row.push(gene);
            placed = true;
            break;
          }
        }
        if (!placed) {
          idealRows.push([gene]);
        }
      });
    }

    // Now, squash rows if they exceed maxRows
    if (idealRows.length > maxRows) {
      const finalRows = idealRows.slice(0, maxRows);
      for (let i = maxRows; i < idealRows.length; i++) {
        for (const gene of idealRows[i]) {
          // Distribute genes from extra rows into the allowed rows
          finalRows[i % maxRows].push(gene);
        }
      }
      console.log(`arrangeGenesCompactly result: squashed ${idealRows.length} rows into ${finalRows.length}`);
      return finalRows;
    } else {
      console.log(`arrangeGenesCompactly result: created ${idealRows.length} rows`);
      return idealRows;
    }
  }

  // Old method, kept for reference. New method dispatches based on layout mode.
  arrangeGenesInRows_legacy(genes, viewStart, viewEnd, operons, settings) {
    // Get settings with defaults
    const maxRows = settings?.maxRows || 6;
    const showOperonsSameRow = settings?.showOperonsSameRow || false;

    console.log(
      `arrangeGenesInRows: maxRows=${maxRows}, showOperonsSameRow=${showOperonsSameRow}, totalGenes=${genes.length}`
    );

    // Sort genes by start position
    const sortedGenes = [...genes].sort((a, b) => a.start - b.start);
    const rows = [];

    if (showOperonsSameRow && operons && operons.length > 0) {
      // Group genes by operons first
      const operonGroups = new Map();
      const singleGenes = [];

      sortedGenes.forEach(gene => {
        const operonInfo = this.genomeBrowser.getGeneOperonInfo(gene, operons);
        if (operonInfo.isInOperon) {
          if (!operonGroups.has(operonInfo.operonName)) {
            operonGroups.set(operonInfo.operonName, []);
          }
          operonGroups.get(operonInfo.operonName).push(gene);
        } else {
          singleGenes.push(gene);
        }
      });

      // Process operon groups first (try to place all genes of an operon in the same row)
      for (const [, operonGenes] of operonGroups) {
        // Sort operon genes by position
        operonGenes.sort((a, b) => a.start - b.start);

        // Try to find a row that can fit all operon genes
        let placedInExistingRow = false;

        for (let rowIndex = 0; rowIndex < rows.length && rowIndex < maxRows; rowIndex++) {
          const row = rows[rowIndex];
          let canPlaceAll = true;

          // Check if all operon genes can fit in this row
          for (const operonGene of operonGenes) {
            let conflicts = false;
            for (const existingGene of row) {
              if (this.genesOverlap(operonGene, existingGene)) {
                conflicts = true;
                break;
              }
            }
            if (conflicts) {
              canPlaceAll = false;
              break;
            }
          }

          if (canPlaceAll) {
            // Add all operon genes to this row
            row.push(...operonGenes);
            placedInExistingRow = true;
            break;
          }
        }

        // If couldn't place in existing row and we haven't reached max rows, create new row
        if (!placedInExistingRow && rows.length < maxRows) {
          rows.push([...operonGenes]);
        } else if (!placedInExistingRow) {
          // If we've reached max rows, place operon genes in available rows with space
          operonGenes.forEach(gene => {
            let placed = false;
            for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
              const row = rows[rowIndex];
              let canPlace = true;

              for (const existingGene of row) {
                if (this.genesOverlap(gene, existingGene)) {
                  canPlace = false;
                  break;
                }
              }

              if (canPlace) {
                row.push(gene);
                placed = true;
                break;
              }
            }

            // If still can't place, add to the last row (genes will overlap)
            if (!placed && rows.length > 0) {
              rows[rows.length - 1].push(gene);
            }
          });
        }
      }

      // Process single genes
      singleGenes.forEach(gene => {
        let placed = false;

        // Try to place in existing rows
        for (let rowIndex = 0; rowIndex < rows.length && rowIndex < maxRows; rowIndex++) {
          const row = rows[rowIndex];
          let canPlace = true;

          for (const existingGene of row) {
            if (this.genesOverlap(gene, existingGene)) {
              canPlace = false;
              break;
            }
          }

          if (canPlace) {
            row.push(gene);
            placed = true;
            break;
          }
        }

        // If couldn't place in existing row and we haven't reached max rows, create new row
        if (!placed && rows.length < maxRows) {
          rows.push([gene]);
        } else if (!placed && rows.length > 0) {
          // If we've reached max rows, add to the last row (genes will overlap)
          rows[rows.length - 1].push(gene);
        }
      });
    } else {
      // Original algorithm: place genes without operon grouping
      sortedGenes.forEach(gene => {
        let placed = false;

        // Try to place gene in existing rows (up to maxRows)
        for (let rowIndex = 0; rowIndex < rows.length && rowIndex < maxRows; rowIndex++) {
          const row = rows[rowIndex];
          let canPlace = true;

          // Check if gene overlaps with any gene in this row
          for (const existingGene of row) {
            if (this.genesOverlap(gene, existingGene)) {
              canPlace = false;
              break;
            }
          }

          if (canPlace) {
            row.push(gene);
            placed = true;
            break;
          }
        }

        // If couldn't place in existing row and we haven't reached max rows, create new row
        if (!placed && rows.length < maxRows) {
          rows.push([gene]);
        } else if (!placed && rows.length > 0) {
          // If we've reached max rows, add to the last row (genes will overlap)
          rows[rows.length - 1].push(gene);
        }
      });
    }

    console.log(`arrangeGenesInRows result: created ${rows.length} rows`);
    return rows;
  }

  // Helper to check if two genes overlap with a buffer
  /**
   * Create a toggle button for Reads track components (Coverage, Reference, Reads)
   */
  createReadsToggleButton(iconName, labelText, stateKey, fileId = null) {
    const btn = document.createElement('button');
    btn.className = 'track-btn track-reads-toggle-btn';
    btn.innerHTML = `<i class="fas fa-${iconName}"></i>`;
    btn.style.cssText = `padding: 2px 5px; font-size: 11px; border: 1px solid #ccc; border-radius: 3px; background: white; cursor: pointer; transition: background 0.2s, color 0.2s;`;

    // Map state keys to renderer options for lookup
    const optionMap = {
      readsCoverage: 'showCoverage',
      readsReference: 'showReference',
      readsReads: 'showReads',
    };
    const optionKey = optionMap[stateKey];
    const currentSettings = this.getTrackSettings('reads', fileId);
    const isVisible = this.isReadsComponentVisible(currentSettings, optionKey, stateKey);
    this.updateReadsToggleButtonAppearance(btn, labelText, stateKey, isVisible);

    // Mark button for easy finding later
    btn.dataset.toggleType = stateKey;

    btn.addEventListener('click', e => {
      e.stopPropagation();

      const newValue = !btn.classList.contains('active');
      this.updateReadsToggleButtonAppearance(btn, labelText, stateKey, newValue);

      // Update settings if mapped
      if (optionKey) {
        const trackElement = btn.closest('.reads-track');
        const resolvedFileId = fileId || trackElement?.dataset?.fileId || null;
        const settings = { ...this.getTrackSettings('reads', resolvedFileId) };
        settings[optionKey] = newValue;
        settings[stateKey] = newValue;

        if (!resolvedFileId) {
          this.elementVisibilityStates[stateKey] = newValue;
        }

        // Persist settings
        if (typeof this.saveTrackSettings === 'function') {
          this.saveTrackSettings('reads', settings, resolvedFileId);
        }

        trackElement?.querySelectorAll('.reads-canvas-container[data-track-id]').forEach(container => {
          const renderer = this.canvasRenderers?.get(container.dataset.trackId);
          if (renderer && typeof renderer.updateOptions === 'function') {
            renderer.updateOptions({
              [optionKey]: newValue,
            });
          }
        });
      }

      // Re-render reads track(s) so coverage/reference bands reflect the toggle (old genomeBrowser.updateCurrentView() never existed → silent no-op).
      const gb = this.genomeBrowser;
      if (gb && gb.navigationManager?.updateAlignedReadsTrackOnly) {
        const chr = gb.currentChromosome;
        requestAnimationFrame(() => gb.navigationManager.updateAlignedReadsTrackOnly(chr, gb.currentSequence?.[chr]));
      }
    });

    return btn;
  }

  isReadsComponentVisible(settings, optionKey, legacyStateKey = null) {
    if (settings && optionKey && settings[optionKey] !== undefined) {
      return settings[optionKey] !== false;
    }

    if (legacyStateKey && this.elementVisibilityStates?.[legacyStateKey] !== undefined) {
      return this.elementVisibilityStates[legacyStateKey] !== false;
    }

    return true;
  }

  updateReadsToggleButtonAppearance(button, labelText, stateKey, isVisible) {
    button.style.background = isVisible ? 'white' : '#eee';
    button.style.color = isVisible ? '#333' : '#aaa';
    button.classList.toggle('active', isVisible);
    button.setAttribute('aria-pressed', isVisible.toString());

    const hints = {
      readsCoverage: isVisible ? 'Hide the coverage graph' : 'Show the coverage graph',
      readsReference: isVisible ? 'Hide the reference sequence' : 'Show the reference sequence',
      readsReads: isVisible ? 'Hide aligned reads (coverage and reference remain visible)' : 'Show aligned reads',
    };
    this.setTrackControlHint(button, hints[stateKey] || `${isVisible ? 'Hide' : 'Show'} ${labelText}`);
  }

  genesOverlap(gene1, gene2) {
    const buffer = 10; // Reduced buffer from 50bp to 10bp for tighter packing
    return gene1.start < gene2.end + buffer && gene1.end + buffer > gene2.start;
  }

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
  createCoordinateRulerBar(chromosome) {
    const bar = document.createElement('div');
    bar.className = 'coordinate-ruler-bar';

    const visible = !this.elementVisibilityStates || this.elementVisibilityStates.genesRuler !== false;
    bar.style.cssText = `
            position: relative;
            width: 100%;
            display: ${visible ? 'block' : 'none'};
        `;

    // Reuse the existing detailed-ruler factory for the canvas + ticks.
    const detailedRuler = this.createDetailedRuler(chromosome);
    // The bar now owns visibility, so the inner container is always shown.
    detailedRuler.style.display = 'block';
    bar.appendChild(detailedRuler);

    // Drag the ruler to pan the genome (parity with the old in-track ruler,
    // whose parent track-content was draggable).
    this.genomeBrowser.makeDraggable(detailedRuler, chromosome);

    // Selection-mode toggle: precise bp selection on the viewport ruler.
    const selectionBtn = document.createElement('button');
    selectionBtn.className = 'track-btn coordinate-ruler-selection-btn';
    selectionBtn.innerHTML = '<i class="fas fa-mouse-pointer"></i>';
    this.setTrackControlHint(selectionBtn, 'Enable sequence selection on the coordinate ruler');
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
      this.toggleSecondaryRulerSelection();
    });
    bar.appendChild(selectionBtn);

    // Bind selection handlers once. They no-op unless the ruler is in selecting
    // mode (guarded inside handleSecondaryRulerMouseDown).
    this.setupSecondaryRulerSelection(detailedRuler);

    return bar;
  }

  createDetailedRuler(chromosome) {
    const rulerContainer = document.createElement('div');
    rulerContainer.className = 'detailed-ruler-container';

    // Apply persistent visibility state
    const displayStyle = this.elementVisibilityStates && !this.elementVisibilityStates.genesRuler ? 'none' : 'block';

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
      start: this.genomeBrowser.currentPosition.start,
      end: this.genomeBrowser.currentPosition.end,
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
        this.genomeBrowser.navigationManager?.dragState?.previewPosition || this.genomeBrowser.currentPosition;
      rulerContainer._position = position;
      this.drawDetailedRulerWithPosition(ctx, width, chromosome, position);
    };

    // The first observation draws the ruler once it has been laid out.
    const resizeObserver = new ResizeObserver(resizeCanvas);
    resizeObserver.observe(rulerContainer);

    // Store reference for updates
    rulerContainer._setupCanvas = setupCanvas;

    return rulerContainer;
  }

  // Draw the detailed ruler
  drawDetailedRuler(ctx, width, chromosome) {
    const start = this.genomeBrowser.currentPosition.start;
    const end = this.genomeBrowser.currentPosition.end;
    const position = { start, end };
    this.drawDetailedRulerWithPosition(ctx, width, chromosome, position);
  }

  // Draw the detailed ruler with specific position
  drawDetailedRulerWithPosition(ctx, width, chromosome, position) {
    const start = position.start;
    const end = position.end;
    const range = end - start;

    if (range <= 0 || width <= 0) return;

    // Get circular mode state
    const settings = this.getTrackSettings('genes');
    const isCircular = this.isCircularModeEnabled(settings);
    const sequence = this.genomeBrowser.currentSequence[chromosome];
    const seqLen = sequence ? sequence.length : 0;

    // Clear canvas
    ctx.clearRect(0, 0, width, 35);

    // Fill background
    const gradient = ctx.createLinearGradient(0, 0, 0, 35);
    gradient.addColorStop(0, '#f8f9fa');
    gradient.addColorStop(1, '#e9ecef');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, 35);

    // Calculate intelligent tick spacing
    const { majorInterval, minorInterval } = this.calculateDetailedTickSpacing(range, width);

    // Draw ticks and labels with reduced internal height
    ctx.strokeStyle = '#6c757d';
    ctx.fillStyle = '#495057';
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

        const label = this.formatDetailedPosition(displayPos, majorInterval);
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
      ctx.strokeStyle = '#adb5bd';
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
    ctx.strokeStyle = '#dee2e6';
    ctx.beginPath();
    ctx.moveTo(0, 34.5);
    ctx.lineTo(width, 34.5);
    ctx.stroke();
  }

  // Calculate intelligent tick spacing for detailed view
  calculateDetailedTickSpacing(range, width) {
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
  formatDetailedPosition(position, majorInterval = 1000) {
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

  createGCLegend(settings = {}) {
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

  createWIGTrack(chromosome) {
    const { track, trackContent } = this.createTrackBase('wigTracks', chromosome);
    const viewport = this.getCurrentViewport();

    // Get WIG tracks data
    const wigTracks = this.genomeBrowser.currentWIGTracks || {};

    // Check if we have any WIG data at all
    if (!wigTracks || Object.keys(wigTracks).length === 0) {
      const noDataMsg = this.createNoDataMessage(
        'No WIG file loaded. Load a WIG file to see track data.',
        'no-wig-message'
      );
      trackContent.appendChild(noDataMsg);
      return track;
    }

    // Create WIG track management header
    const managementHeader = this.createWIGManagementHeader(wigTracks);
    trackContent.appendChild(managementHeader);

    // Create container for all WIG tracks
    const wigContainer = document.createElement('div');
    wigContainer.className = 'wig-tracks-container';
    wigContainer.style.cssText = `
            position: relative;
            width: 100%;
            height: 100%;
        `;

    let trackOffset = 0;
    // Get track settings
    const settings = this.getTrackSettings('wigTracks');
    // Use track spacing from settings or default
    const trackSpacing = settings.trackSpacing || 5;

    // Ensure stable track order exists
    if (!this.genomeBrowser.wigTrackOrder) {
      this.genomeBrowser.wigTrackOrder = Object.keys(wigTracks);
    }

    // Pre-calculate track offsets for all visible tracks to avoid race conditions in async rendering
    const visibleTrackNames = this.genomeBrowser.wigTrackOrder.filter(name => {
      const track = wigTracks[name];
      return track && !track.hidden;
    });

    const trackOffsets = {};
    let currentOffset = 0;
    visibleTrackNames.forEach(name => {
      trackOffsets[name] = currentOffset;
      const trackHeight = settings.trackHeights?.[name] || 30;
      currentOffset += trackHeight + trackSpacing;
    });

    // Render each visible WIG track using the stable pre-calculated offsets
    visibleTrackNames.forEach(async (trackName, index) => {
      const wigTrack = wigTracks[trackName];
      const trackHeight = settings.trackHeights?.[trackName] || 30;
      const trackTop = trackOffsets[trackName];

      const trackData = wigTrack.data[chromosome] || [];
      let visibleData = [];

      // Check if this is a BigWig track
      if (wigTrack.bigWigFile) {
        try {
          // Load BigWig data for the current viewport
          const { BigWig } = require('@gmod/bbi');
          const { LocalFile } = require('generic-filehandle2');

          // Initialize the BigWig file
          const file = new BigWig({
            filehandle: new LocalFile(wigTrack.bigWigFile),
          });

          // Get features for the current viewport
          visibleData = await file.getFeatures(chromosome, viewport.start, viewport.end, {
            scale: 1, // Optional: zoom level (1 = unzoomed)
          });

          // Convert BigWig features to our internal format
          visibleData = visibleData.map(feature => ({
            start: feature.start,
            end: feature.end,
            value: feature.score,
          }));
        } catch (error) {
          console.error('Error loading BigWig data:', error);
          // Create error track placeholder
          const errorTrack = document.createElement('div');
          errorTrack.className = 'wig-track-error';
          errorTrack.style.cssText = `
                        position: absolute;
                        top: ${trackTop}px;
                        left: 0;
                        right: 0;
                        height: ${trackHeight}px;
                        border: 1px solid #e0e0e0;
                        border-radius: 3px;
                        background: #fff5f5;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        font-size: 11px;
                        color: #dc3545;
                    `;
          errorTrack.textContent = `${trackName}: Error loading data`;
          wigContainer.appendChild(errorTrack);
          return;
        }
      } else {
        // Regular WIG track - use pre-loaded data
        // Filter data points in current viewport
        visibleData = this.filterFeaturesByViewport(trackData, viewport);
      }

      if (visibleData.length === 0) {
        // Create empty track placeholder
        const emptyTrack = document.createElement('div');
        emptyTrack.className = 'wig-track-empty';
        emptyTrack.style.cssText = `
                    position: absolute;
                    top: ${trackTop}px;
                    left: 0;
                    right: 0;
                    height: ${trackHeight}px;
                    border: 1px solid #e0e0e0;
                    border-radius: 3px;
                    background: #f9f9f9;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    font-size: 11px;
                    color: #999;
                `;
        emptyTrack.textContent = `${trackName}: No data in this region`;
        wigContainer.appendChild(emptyTrack);
        return;
      }

      // Calculate value range for scaling
      let minValue = Infinity;
      let maxValue = -Infinity;
      for (const { value } of visibleData) {
        minValue = Math.min(minValue, value);
        maxValue = Math.max(maxValue, value);
      }

      // Create track element
      const trackElement = document.createElement('div');
      trackElement.className = 'wig-track-data';
      trackElement.setAttribute('data-track-name', trackName);
      trackElement.style.cssText = `
                position: absolute;
                top: ${trackTop}px;
                left: 0;
                right: 0;
                height: ${trackHeight}px;
                border: 1px solid #ccc;
                border-radius: 3px;
                background: white;
                overflow: hidden;
            `;

      // Create SVG for data visualization
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.style.cssText = `
                width: 100%;
                height: 100%;
                display: block;
            `;

      // Parse track color
      const trackColor = this.parseWIGColor(wigTrack.color);

      // Create data visualization
      if (visibleData.length > 0) {
        // Create area chart or bar chart based on data density
        const dataPointsPerPixel = visibleData.length / (trackElement.offsetWidth || 800);

        if (dataPointsPerPixel > 2) {
          // High density - use area chart
          this.createWIGAreaChart(svg, visibleData, viewport, minValue, maxValue, trackColor);
        } else {
          // Low density - use bar chart
          this.createWIGBarChart(svg, visibleData, viewport, minValue, maxValue, trackColor);
        }
      }

      // Add track label
      const label = document.createElement('div');
      label.className = 'wig-track-label';
      label.style.cssText = `
                position: absolute;
                top: 1px;
                left: 3px;
                font-size: 10px;
                font-weight: bold;
                color: #333;
                background: rgba(255,255,255,0.8);
                padding: 1px 3px;
                border-radius: 2px;
                pointer-events: none;
                z-index: 10;
            `;
      label.textContent = trackName;

      // Add value range indicator
      const rangeIndicator = document.createElement('div');
      rangeIndicator.className = 'wig-value-range';
      rangeIndicator.style.cssText = `
                position: absolute;
                top: 1px;
                right: 3px;
                font-size: 9px;
                color: #666;
                background: rgba(255,255,255,0.8);
                padding: 1px 3px;
                border-radius: 2px;
                pointer-events: none;
                z-index: 10;
            `;
      rangeIndicator.textContent = `${minValue.toFixed(2)} - ${maxValue.toFixed(2)}`;

      trackElement.appendChild(svg);
      trackElement.appendChild(label);
      trackElement.appendChild(rangeIndicator);

      // Add interaction
      this.addWIGTrackInteraction(trackElement, wigTrack, visibleData, trackName);

      wigContainer.appendChild(trackElement);
      trackOffset += trackHeight + trackSpacing;
    });

    // Update track content height based on number of visible tracks
    const visibleTracks = Object.values(wigTracks).filter(track => !track.hidden);
    const totalHeight = Math.max(100, trackOffset);
    trackContent.style.height = `${totalHeight + 40}px`; // Add space for management header

    trackContent.appendChild(wigContainer);

    // Add summary statistics
    const totalTracks = Object.keys(wigTracks).length;
    const visibleTracksCount = visibleTracks.length;
    const tracksWithData = visibleTracks.filter(
      track => track.data[chromosome] && track.data[chromosome].length > 0
    ).length;

    const statsText = `${tracksWithData}/${visibleTracksCount} visible tracks with data (${totalTracks} total)`;
    const statsElement = this.createStatsElement(statsText, 'wig-track-stats');
    trackContent.appendChild(statsElement);

    // Restore header state if it was previously hidden
    this.restoreHeaderState(track, 'wigTracks');

    return track;
  }

  /**
   * Create Actions track with SVG rendering similar to genes
   */
  createActionsTrack(chromosome) {
    const { track, trackContent } = this.createTrackBase('actions', chromosome);
    const viewport = this.getCurrentViewport();

    // Get actions from ActionManager
    const actionManager = this.genomeBrowser.actionManager;
    if (!actionManager || !actionManager.actions || actionManager.actions.length === 0) {
      const noDataMsg = this.createNoDataMessage(
        'Use the Sequence Editing menu to queue operations.',
        'no-actions-message'
      );
      trackContent.appendChild(noDataMsg);
      return track;
    }

    const chromosomeActions = [];
    let actionsWithPosition = 0;
    const genomeSource = actionManager.getCurrentGenomeSource();
    actionManager.actions.forEach((action, globalIndex) => {
      if (action.genomeSource && action.genomeSource !== genomeSource) return;
      const position = actionManager.getActionCoordinates(action);
      if (!position) return;
      actionsWithPosition++;
      if (position.chromosome === chromosome) {
        chromosomeActions.push({
          ...action,
          _actionOrder: globalIndex + 1,
          _sourceStart: position.start,
          _sourceEnd: position.end,
          _insertionPoint: actionManager.isInsertionPointAction(action),
        });
      }
    });

    const visibleActions = chromosomeActions.flatMap(action => {
      const start = action._sourceStart - 1;
      const end = action._insertionPoint ? start : action._sourceEnd;
      return this.getFeatureRangeDisplaySegments(start, end, viewport, {
        chromosome,
        includeZeroLength: action._insertionPoint,
      }).map(segment => ({
        ...action,
        _displayStart: Math.max(viewport.start, segment.start),
        _displayEnd: Math.min(viewport.end, segment.end),
      }));
    });

    const visibleActionIds = new Set(visibleActions.map(action => action.id || action.target));

    const outOfViewActions = chromosomeActions.filter(action => {
      return !visibleActionIds.has(action.id || action.target);
    });

    if (chromosomeActions.length === 0) {
      // No actions for this chromosome at all
      const totalActions = actionManager.actions.length;
      let message;
      if (totalActions === 0) {
        message = 'Use the Sequence Editing menu to queue operations.';
      } else if (actionsWithPosition === 0) {
        message = `${totalActions} action(s) in queue. Open the Edit Queue to review operations.`;
      } else {
        message = `No actions for chromosome ${chromosome}. ${actionsWithPosition} positioned action(s) on other chromosomes.`;
      }

      const noDataMsg = this.createNoDataMessage(message, 'no-actions-message');
      trackContent.appendChild(noDataMsg);
      return track;
    }

    // Get track settings
    const settings = this.getActionTrackSettings();

    // Create main container for all action elements
    const mainContainer = document.createElement('div');
    mainContainer.className = 'actions-track-container';
    mainContainer.style.cssText = `
            position: relative;
            width: 100%;
            display: flex;
            flex-direction: column;
            gap: 8px;
        `;

    // Handle in-view actions
    if (visibleActions.length > 0) {
      // Arrange visible actions in rows to prevent overlap
      const actionRows = this.arrangeActionsInRows(visibleActions);

      // Calculate layout
      const layout = this.calculateActionTrackLayout(actionRows, settings);

      // Create container for visible actions
      const visibleContainer = document.createElement('div');
      visibleContainer.className = 'visible-actions-container';
      visibleContainer.style.cssText = `
                position: relative;
                width: 100%;
                height: ${Math.max(layout.totalHeight, 60)}px;
            `;

      // Create SVG-based action visualization for visible actions
      this.renderActionElementsSVG(visibleContainer, actionRows, viewport, layout, settings);

      mainContainer.appendChild(visibleContainer);
    }

    // Handle out-of-view actions
    if (outOfViewActions.length > 0) {
      const outOfViewContainer = this.createOutOfViewActionsSection(outOfViewActions, viewport, chromosome);
      mainContainer.appendChild(outOfViewContainer);
    }

    // Set container height and add to track
    const totalHeight = Math.max(mainContainer.scrollHeight, 80);
    trackContent.style.height = `${totalHeight}px`;
    trackContent.appendChild(mainContainer);

    // Add statistics
    let statsText;
    if (outOfViewActions.length > 0) {
      statsText = `${visibleActions.length} in view, ${outOfViewActions.length} out of view`;
    } else {
      statsText = `${visibleActions.length} actions visible`;
    }
    const statsElement = this.createStatsElement(statsText, 'actions-track-stats');
    trackContent.appendChild(statsElement);

    // Restore header state if it was previously hidden
    this.restoreHeaderState(track, 'actions');

    return track;
  }

  /**
   * Create section for out-of-view actions with navigation options
   */
  createOutOfViewActionsSection(outOfViewActions, viewport, chromosome) {
    const container = document.createElement('div');
    container.className = 'out-of-view-actions-section';
    container.style.cssText = `
            background: #f8f9fa;
            border: 1px solid #dee2e6;
            border-radius: 4px;
            padding: 8px 12px;
            margin-top: 4px;
        `;

    // Header
    const header = document.createElement('div');
    header.style.cssText = `
            font-weight: 600;
            font-size: 12px;
            color: #495057;
            margin-bottom: 6px;
        `;
    header.textContent = `${outOfViewActions.length} action(s) outside current view:`;
    container.appendChild(header);

    // Actions list
    outOfViewActions.forEach((action, index) => {
      const actionElement = this.createOutOfViewActionItem(action, viewport, chromosome);
      container.appendChild(actionElement);
    });

    return container;
  }

  /**
   * Create individual action item for out-of-view actions
   */
  createOutOfViewActionItem(action, viewport, chromosome) {
    const { _sourceStart: actionStart, _sourceEnd: actionEnd } = action;
    const actionLength = actionEnd - actionStart + 1;

    const item = document.createElement('div');
    item.className = 'out-of-view-action-item';
    item.style.cssText = `
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 4px 8px;
            margin-bottom: 2px;
            background: white;
            border-radius: 3px;
            font-size: 11px;
            border-left: 3px solid ${this.getActionTypeColor(action.type)};
        `;

    // Action info
    const info = document.createElement('div');
    info.style.cssText = `
            flex: 1;
            display: flex;
            flex-direction: column;
            gap: 2px;
        `;

    const actionName = document.createElement('div');
    actionName.style.cssText = `
            font-weight: 600;
            color: #212529;
        `;
    const orderPrefix = action._actionOrder ? `${action._actionOrder}. ` : '';
    actionName.textContent = `${orderPrefix}${action.type.replace('_', ' ').toUpperCase()}`;

    const position = document.createElement('div');
    position.style.cssText = `
            color: #6c757d;
            font-size: 10px;
        `;
    position.textContent = action._insertionPoint
      ? `Before base ${actionStart.toLocaleString()}`
      : `${actionStart.toLocaleString()}-${actionEnd.toLocaleString()} (${actionLength.toLocaleString()} bp)`;

    info.appendChild(actionName);
    info.appendChild(position);

    // Navigation button
    const navButton = document.createElement('button');
    navButton.className = 'btn btn-sm';
    navButton.style.cssText = `
            padding: 2px 6px;
            font-size: 10px;
            background: #007bff;
            color: white;
            border: none;
            border-radius: 3px;
            cursor: pointer;
            margin-left: 8px;
        `;
    navButton.textContent = 'Go to';
    navButton.title = `Navigate to ${action.target}`;

    // Add click handler for navigation
    navButton.addEventListener('click', () => {
      this.navigateToAction(action, chromosome);
    });

    item.appendChild(info);
    item.appendChild(navButton);

    return item;
  }

  /**
   * Navigate to an action's position
   */
  navigateToAction(action, chromosome) {
    const { _sourceStart: actionStart, _sourceEnd: actionEnd } = action;
    const center = Math.floor((actionStart + actionEnd) / 2);

    // Calculate a reasonable view range around the action
    const actionLength = actionEnd - actionStart + 1;
    const viewRange = Math.max(actionLength * 5, 10000); // Show at least 10kb or 5x action length
    const newStart = Math.max(1, center - Math.floor(viewRange / 2));
    const newEnd = center + Math.floor(viewRange / 2);

    console.log(`🎯 Navigating to action at ${action.target}`);

    // Use genome browser's navigation functionality
    if (this.genomeBrowser && this.genomeBrowser.navigationManager) {
      this.genomeBrowser.navigationManager.navigateToPosition(chromosome, newStart, newEnd);
    } else if (this.genomeBrowser) {
      // Fallback: update position and refresh view
      this.genomeBrowser.currentPosition = { start: newStart, end: newEnd };
      const sequence = this.genomeBrowser.currentSequence[chromosome];
      if (sequence) {
        this.genomeBrowser.displayGenomeView(chromosome, sequence);
      }
    }
  }

  /**
   * Get color for action type
   */
  getActionTypeColor(actionType) {
    const colors = {
      copy_sequence: '#28a745',
      cut_sequence: '#dc3545',
      paste_sequence: '#17a2b8',
      delete_sequence: '#fd7e14',
      insert_sequence: '#6f42c1',
      replace_sequence: '#20c997',
      sequence_edit: '#6c757d',
    };
    return colors[actionType] || '#6c757d';
  }

  /**
   * Create SVG-based action visualization similar to genes
   */
  renderActionElementsSVG(trackContent, actionRows, viewport, layout, settings) {
    const containerWidth = trackContent.getBoundingClientRect().width || trackContent.offsetWidth || 800;

    // Create SVG container
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const svgContentHeight = layout.totalHeight - layout.rulerHeight;

    svg.setAttribute('width', '100%');
    svg.setAttribute('height', svgContentHeight);
    svg.setAttribute('viewBox', `0 0 ${containerWidth} ${svgContentHeight}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('class', 'actions-svg-container');
    svg.style.position = 'relative';
    svg.style.top = '0';
    svg.style.left = '0';
    svg.style.pointerEvents = 'all';

    // Create definitions for gradients
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    this.createActionGradients(defs);
    svg.appendChild(defs);

    // Create action elements as SVG shapes
    actionRows.forEach((rowActions, rowIndex) => {
      if (rowIndex >= layout.maxRows) return;

      rowActions.forEach(action => {
        const actionGroup = this.createSVGActionElement(
          action,
          viewport,
          rowIndex,
          layout,
          settings,
          defs,
          containerWidth
        );
        if (actionGroup) {
          svg.appendChild(actionGroup);
        }
      });
    });

    trackContent.appendChild(svg);
  }

  /**
   * Create individual SVG action element
   */
  createSVGActionElement(action, viewport, rowIndex, layout, settings, defs, containerWidth) {
    const span = viewport.end - viewport.start;
    const pixelsPerBase = containerWidth / span;
    const y = layout.topPadding + rowIndex * (layout.actionHeight + layout.rowSpacing);
    const elementWidth = Math.min(
      containerWidth,
      Math.max((action._displayEnd - action._displayStart) * pixelsPerBase, 8)
    );
    const x = Math.min((action._displayStart - viewport.start) * pixelsPerBase, containerWidth - elementWidth);
    const elementHeight = layout.actionHeight;

    // Create SVG group for the action
    const actionGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    actionGroup.setAttribute('class', `svg-action-element ${action.type.toLowerCase().replace('_', '-')}`);
    actionGroup.setAttribute('transform', `translate(${x}, ${y})`);

    // Get action color based on type and status
    const actionColor = this.getActionColor(action);

    // Create gradient for action background
    const gradientId = `action-gradient-${action.id}`;
    this.createSVGActionGradient(defs, gradientId, actionColor);

    // Create action layout with separate symbol and text areas
    if (elementWidth > 30) {
      // Calculate layout dimensions
      const symbolWidth = Math.min(elementHeight, 20); // Square symbol area
      const textWidth = elementWidth - symbolWidth - 2; // Remaining space for text with 2px gap

      // Create background rectangle
      const backgroundRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      backgroundRect.setAttribute('x', '0');
      backgroundRect.setAttribute('y', '0');
      backgroundRect.setAttribute('width', elementWidth);
      backgroundRect.setAttribute('height', elementHeight);
      backgroundRect.setAttribute('rx', '3');
      backgroundRect.setAttribute('ry', '3');
      backgroundRect.setAttribute('fill', `url(#${gradientId})`);
      backgroundRect.setAttribute('stroke', this.getActionColor(action));
      backgroundRect.setAttribute('stroke-width', '1');
      backgroundRect.setAttribute('class', `action-${action.type.toLowerCase().replace('_', '-')}`);

      // Add status-based styling to background
      if (action.status === 'executing') {
        backgroundRect.setAttribute('stroke-width', '2');
        backgroundRect.setAttribute('stroke-dasharray', '3,3');
      } else if (action.status === 'completed') {
        backgroundRect.setAttribute('opacity', '0.7');
      } else if (action.status === 'failed') {
        backgroundRect.setAttribute('stroke', '#ef4444');
        backgroundRect.setAttribute('stroke-width', '2');
      }

      actionGroup.appendChild(backgroundRect);

      // Create symbol in left area
      if (symbolWidth >= 12) {
        const symbolGroup = this.createActionSymbol(action.type, symbolWidth, elementHeight);
        if (symbolGroup) {
          actionGroup.appendChild(symbolGroup);
        }
      }

      // Create text in right area
      if (textWidth > 20) {
        const actionText = this.createSVGActionText(action, textWidth, elementHeight, settings, symbolWidth + 2);
        if (actionText) {
          actionGroup.appendChild(actionText);
        }
      }
    } else {
      // For narrow elements, use the original single shape approach
      const actionShape = this.createSVGActionShape(action, elementWidth, elementHeight, gradientId);
      actionGroup.appendChild(actionShape);
    }

    // Add interaction handlers
    this.addSVGActionInteraction(actionGroup, action, rowIndex);

    return actionGroup;
  }

  /**
   * Create action gradients for different action types
   */
  createActionGradients(defs) {
    const gradients = [
      { id: 'copy-gradient', color: '#3b82f6' },
      { id: 'cut-gradient', color: '#ef4444' },
      { id: 'paste-gradient', color: '#10b981' },
      { id: 'delete-gradient', color: '#f59e0b' },
      { id: 'insert-gradient', color: '#8b5cf6' },
      { id: 'replace-gradient', color: '#06b6d4' },
      { id: 'default-gradient', color: '#6b7280' },
    ];

    gradients.forEach(({ id, color }) => {
      const gradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
      gradient.setAttribute('id', id);
      gradient.setAttribute('x1', '0%');
      gradient.setAttribute('y1', '0%');
      gradient.setAttribute('x2', '0%');
      gradient.setAttribute('y2', '100%');

      const stop1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
      stop1.setAttribute('offset', '0%');
      stop1.setAttribute('stop-color', this.lightenColor(color, 20));

      const stop2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
      stop2.setAttribute('offset', '100%');
      stop2.setAttribute('stop-color', color);

      gradient.appendChild(stop1);
      gradient.appendChild(stop2);
      defs.appendChild(gradient);
    });
  }

  /**
   * Create gradient for specific action
   */
  createSVGActionGradient(defs, gradientId, baseColor) {
    const gradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
    gradient.setAttribute('id', gradientId);
    gradient.setAttribute('x1', '0%');
    gradient.setAttribute('y1', '0%');
    gradient.setAttribute('x2', '0%');
    gradient.setAttribute('y2', '100%');

    const stop1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    stop1.setAttribute('offset', '0%');
    stop1.setAttribute('stop-color', this.lightenColor(baseColor, 20));

    const stop2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    stop2.setAttribute('offset', '100%');
    stop2.setAttribute('stop-color', baseColor);

    gradient.appendChild(stop1);
    gradient.appendChild(stop2);
    defs.appendChild(gradient);

    return gradient;
  }

  /**
   * Create action shape based on action type - now uses rectangles for all with symbols
   */
  createSVGActionShape(action, width, height, gradientId) {
    // Create container group for rectangle and symbol
    const shapeGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    shapeGroup.setAttribute('class', `action-shape-${action.type.toLowerCase().replace('_', '-')}`);

    // Create rectangle base for all action types
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', '0');
    rect.setAttribute('y', '0');
    rect.setAttribute('width', width);
    rect.setAttribute('height', height);
    rect.setAttribute('rx', '3'); // Rounded corners
    rect.setAttribute('ry', '3');
    rect.setAttribute('fill', `url(#${gradientId})`);
    rect.setAttribute('stroke', this.getActionColor(action));
    rect.setAttribute('stroke-width', '1');
    rect.setAttribute('class', `action-${action.type.toLowerCase().replace('_', '-')}`);

    // Add status-based styling
    if (action.status === 'executing') {
      rect.setAttribute('stroke-width', '2');
      rect.setAttribute('stroke-dasharray', '3,3');
    } else if (action.status === 'completed') {
      rect.setAttribute('opacity', '0.7');
    } else if (action.status === 'failed') {
      rect.setAttribute('stroke', '#ef4444');
      rect.setAttribute('stroke-width', '2');
    }

    shapeGroup.appendChild(rect);

    // Add action type symbol if there's enough space
    if (width >= 16 && height >= 12) {
      const symbol = this.createActionSymbol(action.type, width, height);
      if (symbol) {
        shapeGroup.appendChild(symbol);
      }
    }

    return shapeGroup;
  }

  /**
   * Create symbol for specific action type
   */
  createActionSymbol(actionType, containerWidth, containerHeight) {
    const symbolGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    symbolGroup.setAttribute('class', 'action-symbol');

    // Calculate symbol size and position
    const symbolSize = Math.min(containerWidth * 0.6, containerHeight * 0.6, 12);
    const centerX = containerWidth / 2;
    const centerY = containerHeight / 2;

    let symbolPath;

    switch (actionType) {
      case 'copy_sequence': {
        // Duplicate/copy symbol - two overlapping rectangles
        const rect1 = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect1.setAttribute('x', centerX - symbolSize / 2 + 1);
        rect1.setAttribute('y', centerY - symbolSize / 2 + 1);
        rect1.setAttribute('width', symbolSize * 0.7);
        rect1.setAttribute('height', symbolSize * 0.7);
        rect1.setAttribute('fill', 'none');
        rect1.setAttribute('stroke', '#ffffff');
        rect1.setAttribute('stroke-width', '1.5');
        rect1.setAttribute('rx', '1');

        const rect2 = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect2.setAttribute('x', centerX - symbolSize / 2 - 1);
        rect2.setAttribute('y', centerY - symbolSize / 2 - 1);
        rect2.setAttribute('width', symbolSize * 0.7);
        rect2.setAttribute('height', symbolSize * 0.7);
        rect2.setAttribute('fill', 'none');
        rect2.setAttribute('stroke', '#ffffff');
        rect2.setAttribute('stroke-width', '1.5');
        rect2.setAttribute('rx', '1');

        symbolGroup.appendChild(rect2);
        symbolGroup.appendChild(rect1);
        break;
      }

      case 'cut_sequence': {
        // Vertical scissors symbol with heads pointing up
        const leftBlade = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const leftBladePath = `
                    M ${centerX - symbolSize / 6} ${centerY - symbolSize / 3}
                    L ${centerX - symbolSize / 12} ${centerY - symbolSize / 6}
                    L ${centerX - symbolSize / 4} ${centerY - symbolSize / 4}
                `;
        leftBlade.setAttribute('d', leftBladePath);
        leftBlade.setAttribute('stroke', '#ffffff');
        leftBlade.setAttribute('stroke-width', '1.5');
        leftBlade.setAttribute('fill', 'none');
        leftBlade.setAttribute('stroke-linecap', 'round');
        leftBlade.setAttribute('stroke-linejoin', 'round');

        const rightBlade = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const rightBladePath = `
                    M ${centerX + symbolSize / 6} ${centerY - symbolSize / 3}
                    L ${centerX + symbolSize / 12} ${centerY - symbolSize / 6}
                    L ${centerX + symbolSize / 4} ${centerY - symbolSize / 4}
                `;
        rightBlade.setAttribute('d', rightBladePath);
        rightBlade.setAttribute('stroke', '#ffffff');
        rightBlade.setAttribute('stroke-width', '1.5');
        rightBlade.setAttribute('fill', 'none');
        rightBlade.setAttribute('stroke-linecap', 'round');
        rightBlade.setAttribute('stroke-linejoin', 'round');

        // Vertical handles (finger grips)
        const leftHandle = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
        leftHandle.setAttribute('cx', centerX - symbolSize / 6);
        leftHandle.setAttribute('cy', centerY + symbolSize / 4);
        leftHandle.setAttribute('rx', '1.5');
        leftHandle.setAttribute('ry', '2.5');
        leftHandle.setAttribute('fill', 'none');
        leftHandle.setAttribute('stroke', '#ffffff');
        leftHandle.setAttribute('stroke-width', '1');

        const rightHandle = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
        rightHandle.setAttribute('cx', centerX + symbolSize / 6);
        rightHandle.setAttribute('cy', centerY + symbolSize / 4);
        rightHandle.setAttribute('rx', '1.5');
        rightHandle.setAttribute('ry', '2.5');
        rightHandle.setAttribute('fill', 'none');
        rightHandle.setAttribute('stroke', '#ffffff');
        rightHandle.setAttribute('stroke-width', '1');

        // Connecting arms from blades to handles
        const leftArm = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        leftArm.setAttribute('x1', centerX - symbolSize / 12);
        leftArm.setAttribute('y1', centerY - symbolSize / 6);
        leftArm.setAttribute('x2', centerX - symbolSize / 6);
        leftArm.setAttribute('y2', centerY + symbolSize / 6);
        leftArm.setAttribute('stroke', '#ffffff');
        leftArm.setAttribute('stroke-width', '1.5');
        leftArm.setAttribute('stroke-linecap', 'round');

        const rightArm = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        rightArm.setAttribute('x1', centerX + symbolSize / 12);
        rightArm.setAttribute('y1', centerY - symbolSize / 6);
        rightArm.setAttribute('x2', centerX + symbolSize / 6);
        rightArm.setAttribute('y2', centerY + symbolSize / 6);
        rightArm.setAttribute('stroke', '#ffffff');
        rightArm.setAttribute('stroke-width', '1.5');
        rightArm.setAttribute('stroke-linecap', 'round');

        // Central pivot point
        const pivot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        pivot.setAttribute('cx', centerX);
        pivot.setAttribute('cy', centerY);
        pivot.setAttribute('r', '1');
        pivot.setAttribute('fill', '#ffffff');

        symbolGroup.appendChild(leftBlade);
        symbolGroup.appendChild(rightBlade);
        symbolGroup.appendChild(leftArm);
        symbolGroup.appendChild(rightArm);
        symbolGroup.appendChild(leftHandle);
        symbolGroup.appendChild(rightHandle);
        symbolGroup.appendChild(pivot);
        break;
      }

      case 'paste_sequence': {
        // Clipboard symbol
        const clipboardBase = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        clipboardBase.setAttribute('x', centerX - symbolSize / 3);
        clipboardBase.setAttribute('y', centerY - symbolSize / 2);
        clipboardBase.setAttribute('width', symbolSize * 0.6);
        clipboardBase.setAttribute('height', symbolSize * 0.8);
        clipboardBase.setAttribute('fill', 'none');
        clipboardBase.setAttribute('stroke', '#ffffff');
        clipboardBase.setAttribute('stroke-width', '1.5');
        clipboardBase.setAttribute('rx', '1');

        const clipboardTop = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        clipboardTop.setAttribute('x', centerX - symbolSize / 6);
        clipboardTop.setAttribute('y', centerY - symbolSize / 2 - 1);
        clipboardTop.setAttribute('width', symbolSize * 0.3);
        clipboardTop.setAttribute('height', '3');
        clipboardTop.setAttribute('fill', '#ffffff');
        clipboardTop.setAttribute('rx', '1');

        symbolGroup.appendChild(clipboardBase);
        symbolGroup.appendChild(clipboardTop);
        break;
      }

      case 'delete_sequence': {
        // Enhanced trash/delete symbol with better proportions
        const trashBase = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        trashBase.setAttribute('x', centerX - symbolSize / 3);
        trashBase.setAttribute('y', centerY - symbolSize / 6);
        trashBase.setAttribute('width', symbolSize * 0.65);
        trashBase.setAttribute('height', symbolSize * 0.5);
        trashBase.setAttribute('fill', 'none');
        trashBase.setAttribute('stroke', '#ffffff');
        trashBase.setAttribute('stroke-width', '1.5');
        trashBase.setAttribute('rx', '1');

        // Lid of trash can
        const trashLid = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        trashLid.setAttribute('x1', centerX - symbolSize / 2.5);
        trashLid.setAttribute('y1', centerY - symbolSize / 6);
        trashLid.setAttribute('x2', centerX + symbolSize / 2.5);
        trashLid.setAttribute('y2', centerY - symbolSize / 6);
        trashLid.setAttribute('stroke', '#ffffff');
        trashLid.setAttribute('stroke-width', '2');
        trashLid.setAttribute('stroke-linecap', 'round');

        // Handle of trash can
        const trashHandle = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        trashHandle.setAttribute('x', centerX - symbolSize / 8);
        trashHandle.setAttribute('y', centerY - symbolSize / 3);
        trashHandle.setAttribute('width', symbolSize / 4);
        trashHandle.setAttribute('height', '2');
        trashHandle.setAttribute('fill', 'none');
        trashHandle.setAttribute('stroke', '#ffffff');
        trashHandle.setAttribute('stroke-width', '1.5');
        trashHandle.setAttribute('rx', '1');

        // Vertical lines inside trash can
        const line1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line1.setAttribute('x1', centerX - symbolSize / 6);
        line1.setAttribute('y1', centerY - symbolSize / 12);
        line1.setAttribute('x2', centerX - symbolSize / 6);
        line1.setAttribute('y2', centerY + symbolSize / 6);
        line1.setAttribute('stroke', '#ffffff');
        line1.setAttribute('stroke-width', '1');
        line1.setAttribute('stroke-linecap', 'round');

        const line2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line2.setAttribute('x1', centerX);
        line2.setAttribute('y1', centerY - symbolSize / 12);
        line2.setAttribute('x2', centerX);
        line2.setAttribute('y2', centerY + symbolSize / 6);
        line2.setAttribute('stroke', '#ffffff');
        line2.setAttribute('stroke-width', '1');
        line2.setAttribute('stroke-linecap', 'round');

        const line3 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line3.setAttribute('x1', centerX + symbolSize / 6);
        line3.setAttribute('y1', centerY - symbolSize / 12);
        line3.setAttribute('x2', centerX + symbolSize / 6);
        line3.setAttribute('y2', centerY + symbolSize / 6);
        line3.setAttribute('stroke', '#ffffff');
        line3.setAttribute('stroke-width', '1');
        line3.setAttribute('stroke-linecap', 'round');

        symbolGroup.appendChild(trashBase);
        symbolGroup.appendChild(trashLid);
        symbolGroup.appendChild(trashHandle);
        symbolGroup.appendChild(line1);
        symbolGroup.appendChild(line2);
        symbolGroup.appendChild(line3);
        break;
      }

      case 'insert_sequence': {
        // Plus/insert symbol
        const plusH = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        plusH.setAttribute('x1', centerX - symbolSize / 3);
        plusH.setAttribute('y1', centerY);
        plusH.setAttribute('x2', centerX + symbolSize / 3);
        plusH.setAttribute('y2', centerY);
        plusH.setAttribute('stroke', '#ffffff');
        plusH.setAttribute('stroke-width', '2');
        plusH.setAttribute('stroke-linecap', 'round');

        const plusV = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        plusV.setAttribute('x1', centerX);
        plusV.setAttribute('y1', centerY - symbolSize / 3);
        plusV.setAttribute('x2', centerX);
        plusV.setAttribute('y2', centerY + symbolSize / 3);
        plusV.setAttribute('stroke', '#ffffff');
        plusV.setAttribute('stroke-width', '2');
        plusV.setAttribute('stroke-linecap', 'round');

        symbolGroup.appendChild(plusH);
        symbolGroup.appendChild(plusV);
        break;
      }

      case 'replace_sequence': {
        // Refresh/replace symbol
        symbolPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const replacePath = `
                    M ${centerX - symbolSize / 3} ${centerY}
                    A ${symbolSize / 3} ${symbolSize / 3} 0 1 1 ${centerX + symbolSize / 3} ${centerY}
                    M ${centerX + symbolSize / 4} ${centerY - symbolSize / 6}
                    L ${centerX + symbolSize / 3} ${centerY}
                    L ${centerX + symbolSize / 4} ${centerY + symbolSize / 6}
                `;
        symbolPath.setAttribute('d', replacePath);
        symbolPath.setAttribute('stroke', '#ffffff');
        symbolPath.setAttribute('stroke-width', '1.5');
        symbolPath.setAttribute('fill', 'none');
        symbolPath.setAttribute('stroke-linecap', 'round');
        symbolGroup.appendChild(symbolPath);
        break;
      }

      default: {
        // Default: simple dot
        const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        circle.setAttribute('cx', centerX);
        circle.setAttribute('cy', centerY);
        circle.setAttribute('r', symbolSize / 4);
        circle.setAttribute('fill', '#ffffff');
        symbolGroup.appendChild(circle);
        break;
      }
    }

    return symbolGroup;
  }

  /**
   * Create action text label
   */
  createSVGActionText(action, width, height, settings, xOffset = 0) {
    const actionName = this.getActionDisplayName(action);
    const baseFontSize = settings?.fontSize || 10;
    const fontSize = Math.max(8, Math.min(baseFontSize, height * 0.6));

    // Smart text truncation
    let displayText = actionName;
    const estimatedCharWidth = fontSize * 0.6;
    const maxChars = Math.floor(width / estimatedCharWidth);

    if (actionName.length > maxChars && maxChars > 3) {
      displayText = actionName.substring(0, maxChars - 3) + '...';
    }

    const textGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    textGroup.setAttribute('class', 'svg-action-text-protected');

    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');

    // Position text based on whether there's an offset (separate symbol area)
    if (xOffset > 0) {
      // Text area starts at xOffset, use left alignment with some padding
      text.setAttribute('x', xOffset + 4);
      text.setAttribute('text-anchor', 'start');
    } else {
      // Center text in the full width
      text.setAttribute('x', width / 2);
      text.setAttribute('text-anchor', 'middle');
    }

    text.setAttribute('y', height / 2);
    text.setAttribute('dominant-baseline', 'central');
    text.setAttribute('font-size', `${fontSize}px`);
    text.setAttribute('font-family', 'Arial, sans-serif');
    text.setAttribute('font-weight', '500');
    text.setAttribute('fill', '#ffffff');
    text.setAttribute('pointer-events', 'none');
    text.style.vectorEffect = 'non-scaling-stroke';
    text.textContent = displayText;

    textGroup.appendChild(text);
    return textGroup;
  }

  /**
   * Add interaction handlers to action elements
   */
  addSVGActionInteraction(actionGroup, action, rowIndex) {
    // Add data attributes for easier access
    actionGroup.setAttribute('data-action-id', action.id);
    actionGroup.setAttribute('data-action-type', action.type);
    actionGroup.setAttribute('data-action-status', action.status);

    // Create tooltip
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = this.getActionTooltip(action);
    actionGroup.appendChild(title);

    // Add hover effects
    actionGroup.style.cursor = 'pointer';
    actionGroup.addEventListener('mouseenter', () => {
      actionGroup.style.opacity = '0.8';
    });
    actionGroup.addEventListener('mouseleave', () => {
      actionGroup.style.opacity = '1';
    });

    // Add click handler
    actionGroup.addEventListener('click', e => {
      e.stopPropagation();
      this.showActionDetails(action);
    });
  }

  /**
   * Get action color based on type and status
   */
  getActionColor(action) {
    const statusColors = {
      pending: '#6b7280',
      executing: '#3b82f6',
      completed: '#10b981',
      failed: '#ef4444',
    };

    const typeColors = {
      copy_sequence: '#3b82f6',
      cut_sequence: '#ef4444',
      paste_sequence: '#10b981',
      delete_sequence: '#f59e0b',
      insert_sequence: '#8b5cf6',
      replace_sequence: '#06b6d4',
    };

    // Use status color if status is not pending, otherwise use type color
    if (action.status !== 'pending') {
      return statusColors[action.status] || statusColors['pending'];
    }

    return typeColors[action.type] || typeColors['copy_sequence'];
  }

  /**
   * Get display name for action
   */
  getActionDisplayName(action) {
    const typeNames = {
      copy_sequence: 'Copy',
      cut_sequence: 'Cut',
      paste_sequence: 'Paste',
      delete_sequence: 'Delete',
      insert_sequence: 'Insert',
      replace_sequence: 'Replace',
    };

    const baseName = typeNames[action.type] || action.type;
    // Prefix with execution order number if available
    if (action._actionOrder) {
      return `${action._actionOrder}. ${baseName}`;
    }
    return baseName;
  }

  /**
   * Get tooltip text for action
   */
  getActionTooltip(action) {
    const typeName = this.getActionDisplayName(action);
    const statusText = action.status.charAt(0).toUpperCase() + action.status.slice(1);
    const orderText = action._actionOrder ? `Execution Order: #${action._actionOrder}\n` : '';

    return `${typeName} Action (${statusText})
${orderText}Target: ${action.target}
Details: ${action.details}
Created: ${new Date(action.timestamp).toLocaleString()}`;
  }

  /**
   * Show action details in modal
   */
  showActionDetails(action) {
    // Use existing action list modal or create a simple alert
    if (this.genomeBrowser.actionManager && this.genomeBrowser.actionManager.showActionList) {
      this.genomeBrowser.actionManager.showActionList();
    } else {
      alert(this.getActionTooltip(action));
    }
  }

  /**
   * Arrange actions in rows to prevent overlap
   */
  arrangeActionsInRows(actions) {
    const rows = [];

    const sortedActions = [...actions].sort((a, b) => a._displayStart - b._displayStart);
    sortedActions.forEach(action => {
      let placed = false;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const canPlace = row.every(
          existingAction =>
            action._displayEnd < existingAction._displayStart || action._displayStart > existingAction._displayEnd
        );

        if (canPlace) {
          row.push(action);
          placed = true;
          break;
        }
      }

      // If not placed, create new row
      if (!placed) {
        rows.push([action]);
      }
    });

    return rows;
  }

  /**
   * Calculate action track layout
   */
  calculateActionTrackLayout(actionRows, settings) {
    const actionHeight = settings?.actionHeight || 10;
    const rowSpacing = settings?.rowSpacing || 2;
    const topPadding = settings?.topPadding || 5;
    const bottomPadding = settings?.bottomPadding || 5;
    const rulerHeight = settings?.rulerHeight || 20;
    const maxRows = settings?.maxRows || 10;

    const visibleRows = Math.min(actionRows.length, maxRows);
    const contentHeight = visibleRows * actionHeight + (visibleRows - 1) * rowSpacing;
    const totalHeight = topPadding + contentHeight + bottomPadding + rulerHeight;

    return {
      actionHeight,
      rowSpacing,
      topPadding,
      bottomPadding,
      rulerHeight,
      maxRows,
      visibleRows,
      contentHeight,
      totalHeight,
    };
  }

  /**
   * Update actions track in real-time when actions change
   */
  updateActionsTrack() {
    const currentChromosome = this.genomeBrowser.currentChromosome;
    if (!currentChromosome) {
      console.warn('No current chromosome, cannot update actions track');
      return;
    }

    // Find the existing actions track
    const existingActionsTrack = document.querySelector('.actions-track');
    if (!existingActionsTrack) {
      // Actions track not yet created - this is normal during initial load
      console.log('[TrackRenderer] Actions track not yet in DOM, will be created on next render');
      return;
    }

    // Create new actions track
    const newActionsTrack = this.createActionsTrack(currentChromosome);

    // Replace the existing track with the new one
    existingActionsTrack.parentNode.replaceChild(newActionsTrack, existingActionsTrack);

    // Make the new track draggable and resizable
    this.genomeBrowser.makeTrackDraggable(newActionsTrack, 'actions');
    this.genomeBrowser.addTrackResizeHandle(newActionsTrack, 'actions');

    console.log('✅ Actions track updated successfully');
  }

  /**
   * Get action track settings
   */
  getActionTrackSettings() {
    return this.getTrackSettings('actions');
  }

  createWIGAreaChart(svg, data, viewport, minValue, maxValue, color) {
    // Get the actual height from the SVG's parent element or use default
    const parentHeight = svg.parentElement ? svg.parentElement.clientHeight : 30;
    const svgWidth = 800; // Default width, will be scaled by CSS
    const svgHeight = parentHeight;
    const padding = 2;

    svg.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
    svg.setAttribute('preserveAspectRatio', 'none');

    // Create area path
    let pathData = `M 0,${svgHeight - padding}`;

    data.forEach((point, index) => {
      const x = ((point.start - viewport.start) / (viewport.end - viewport.start)) * svgWidth;
      const normalizedValue = (point.value - minValue) / (maxValue - minValue);
      const y = svgHeight - padding - normalizedValue * (svgHeight - 2 * padding);

      if (index === 0) {
        pathData += ` L ${x},${y}`;
      } else {
        pathData += ` L ${x},${y}`;
      }
    });

    pathData += ` L ${svgWidth},${svgHeight - padding} Z`;

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', pathData);
    path.setAttribute('fill', color);
    path.setAttribute('fill-opacity', '0.6');
    path.setAttribute('stroke', color);
    path.setAttribute('stroke-width', '0.5');

    svg.appendChild(path);
  }

  createWIGBarChart(svg, data, viewport, minValue, maxValue, color) {
    // Get the actual height from the SVG's parent element or use default
    const parentHeight = svg.parentElement ? svg.parentElement.clientHeight : 30;
    const svgWidth = 800;
    const svgHeight = parentHeight;
    const padding = 2;

    svg.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
    svg.setAttribute('preserveAspectRatio', 'none');

    data.forEach(point => {
      const x = ((point.start - viewport.start) / (viewport.end - viewport.start)) * svgWidth;
      const width = Math.max(1, ((point.end - point.start) / (viewport.end - viewport.start)) * svgWidth);
      const normalizedValue = (point.value - minValue) / (maxValue - minValue);
      const height = normalizedValue * (svgHeight - 2 * padding);
      const y = svgHeight - padding - height;

      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', x);
      rect.setAttribute('y', y);
      rect.setAttribute('width', width);
      rect.setAttribute('height', height);
      rect.setAttribute('fill', color);
      rect.setAttribute('stroke', 'none');

      svg.appendChild(rect);
    });
  }

  parseWIGColor(colorString) {
    // Parse WIG color format (R,G,B) to CSS color
    if (!colorString || colorString === '0,0,0') {
      return '#2196F3'; // Default blue
    }

    const parts = colorString.split(',');
    if (parts.length === 3) {
      const r = parseInt(parts[0]) || 0;
      const g = parseInt(parts[1]) || 0;
      const b = parseInt(parts[2]) || 0;
      return `rgb(${r},${g},${b})`;
    }

    return '#2196F3'; // Fallback to blue
  }

  addWIGTrackInteraction(trackElement, wigTrack, visibleData, trackName) {
    // Add tooltip on hover
    trackElement.addEventListener('mouseover', e => {
      const rect = trackElement.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const relativeX = x / rect.width;

      const viewport = this.getCurrentViewport();
      const genomicPosition = viewport.start + relativeX * (viewport.end - viewport.start);

      // Find closest data point
      const closestPoint = visibleData.reduce((closest, point) => {
        const pointCenter = (point.start + point.end) / 2;
        const currentDistance = Math.abs(genomicPosition - pointCenter);
        const closestDistance = Math.abs(genomicPosition - (closest.start + closest.end) / 2);
        return currentDistance < closestDistance ? point : closest;
      });

      if (closestPoint) {
        const tooltip = document.createElement('div');
        tooltip.className = 'wig-tooltip';
        tooltip.style.cssText = `
                    position: fixed;
                    background: rgba(0,0,0,0.8);
                    color: white;
                    padding: 5px 8px;
                    border-radius: 4px;
                    font-size: 11px;
                    pointer-events: none;
                    z-index: 1000;
                    white-space: nowrap;
                `;
        tooltip.innerHTML = `
                    <div><strong>${trackName}</strong></div>
                    <div>Position: ${closestPoint.start.toLocaleString()}-${closestPoint.end.toLocaleString()}</div>
                    <div>Value: ${closestPoint.value.toFixed(3)}</div>
                `;
        tooltip.style.left = `${e.clientX + 10}px`;
        tooltip.style.top = `${e.clientY - 10}px`;

        document.body.appendChild(tooltip);

        trackElement._tooltip = tooltip;
      }
    });

    trackElement.addEventListener('mousemove', e => {
      if (trackElement._tooltip) {
        trackElement._tooltip.style.left = `${e.clientX + 10}px`;
        trackElement._tooltip.style.top = `${e.clientY - 10}px`;
      }
    });

    trackElement.addEventListener('mouseleave', () => {
      if (trackElement._tooltip) {
        document.body.removeChild(trackElement._tooltip);
        trackElement._tooltip = null;
      }
    });
  }

  createWIGManagementHeader(wigTracks) {
    const header = document.createElement('div');
    header.className = 'wig-management-header';

    // Apply persistent visibility state
    const displayStyle = this.elementVisibilityStates && !this.elementVisibilityStates.wigManagement ? 'none' : 'block';

    header.style.cssText = `
            background: #f8f9fa;
            border: 1px solid #dee2e6;
            border-radius: 4px;
            padding: 8px;
            margin-bottom: 10px;
            font-size: 12px;
            display: ${displayStyle};
        `;

    const title = document.createElement('div');
    title.style.cssText = `
            font-weight: bold;
            margin-bottom: 8px;
            color: #495057;
            display: flex;
            justify-content: space-between;
            align-items: center;
        `;
    title.innerHTML = `
            <span data-i18n-copy><i class="fas fa-chart-line"></i> WIG Track Management</span>
            <button class="clear-all-wig-btn" style="
                background: #dc3545;
                color: white;
                border: none;
                padding: 2px 6px;
                border-radius: 3px;
                font-size: 10px;
                cursor: pointer;
            " title="Remove all WIG tracks" data-i18n-copy data-i18n-copy-attrs="title">
                <i class="fas fa-trash"></i> Clear All
            </button>
        `;

    const tracksList = document.createElement('div');
    tracksList.className = 'wig-tracks-list';
    tracksList.style.cssText = `
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
        `;

    // Ensure stable track order exists
    if (!this.genomeBrowser.wigTrackOrder) {
      this.genomeBrowser.wigTrackOrder = Object.keys(wigTracks);
    }

    this.genomeBrowser.wigTrackOrder.forEach(trackName => {
      const wigTrack = wigTracks[trackName];
      if (!wigTrack) return;

      const trackItem = document.createElement('div');
      trackItem.className = 'wig-track-item';
      trackItem.setAttribute('draggable', 'true');
      trackItem.setAttribute('data-track-name', trackName);
      trackItem.style.cssText = `
                display: flex;
                align-items: center;
                background: white;
                border: 1px solid #ced4da;
                border-radius: 3px;
                padding: 3px 6px;
                font-size: 11px;
                cursor: grab;
                user-select: none;
                z-index: 100;
                ${wigTrack.hidden ? 'opacity: 0.5;' : ''}
            `;

      // Prevent mousedown from bubbling to genome browser zoom/pan
      trackItem.addEventListener('mousedown', e => {
        e.stopPropagation();
      });

      // Add a drag handle icon
      const dragHandle = document.createElement('span');
      dragHandle.className = 'drag-handle';
      dragHandle.innerHTML = '<i class="fas fa-grip-vertical"></i>';
      dragHandle.style.cssText = `
                margin-right: 6px;
                color: #adb5bd;
                cursor: grab;
                flex-shrink: 0;
            `;
      trackItem.appendChild(dragHandle);

      const colorDot = document.createElement('div');
      colorDot.style.cssText = `
                width: 8px;
                height: 8px;
                border-radius: 50%;
                background: ${this.parseWIGColor(wigTrack.color)};
                margin-right: 4px;
                flex-shrink: 0;
            `;

      const trackNameSpan = document.createElement('span');
      trackNameSpan.textContent = trackName;
      trackNameSpan.style.cssText = `
                margin-right: 6px;
                max-width: 120px;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            `;
      trackNameSpan.title = trackName; // Full name on hover

      const toggleBtn = document.createElement('button');
      toggleBtn.innerHTML = wigTrack.hidden ? '<i class="fas fa-eye-slash"></i>' : '<i class="fas fa-eye"></i>';
      toggleBtn.style.cssText = `
                background: none;
                border: none;
                color: #6c757d;
                cursor: pointer;
                padding: 1px 3px;
                margin-right: 3px;
                font-size: 10px;
            `;
      toggleBtn.title = wigTrack.hidden ? 'Show track' : 'Hide track';
      toggleBtn.addEventListener('click', () => this.toggleWIGTrack(trackName));

      const removeBtn = document.createElement('button');
      removeBtn.innerHTML = '<i class="fas fa-times"></i>';
      removeBtn.style.cssText = `
                background: none;
                border: none;
                color: #dc3545;
                cursor: pointer;
                padding: 1px 3px;
                font-size: 10px;
            `;
      removeBtn.title = 'Remove track';
      removeBtn.addEventListener('click', () => this.removeWIGTrack(trackName));

      trackItem.appendChild(colorDot);
      trackItem.appendChild(trackNameSpan);
      trackItem.appendChild(toggleBtn);
      trackItem.appendChild(removeBtn);

      // Add drag and drop events
      trackItem.addEventListener('dragstart', e => this.handleWIGTrackDragStart(e));
      trackItem.addEventListener('dragenter', e => this.handleWIGTrackDragEnter(e));
      trackItem.addEventListener('dragover', e => this.handleWIGTrackDragOver(e));
      trackItem.addEventListener('dragleave', e => this.handleWIGTrackDragLeave(e));
      trackItem.addEventListener('drop', e => this.handleWIGTrackDrop(e));
      trackItem.addEventListener('dragend', e => this.handleWIGTrackDragEnd(e));

      tracksList.appendChild(trackItem);
    });

    // Add clear all functionality
    const clearAllBtn = title.querySelector('.clear-all-wig-btn');
    clearAllBtn.addEventListener('click', () => this.clearAllWIGTracks());

    header.appendChild(title);
    header.appendChild(tracksList);

    return header;
  }

  toggleWIGTrack(trackName) {
    const wigTracks = this.genomeBrowser.currentWIGTracks;
    if (wigTracks && wigTracks[trackName]) {
      wigTracks[trackName].hidden = !wigTracks[trackName].hidden;
      this.genomeBrowser.updateStatus(`${wigTracks[trackName].hidden ? 'Hidden' : 'Shown'} WIG track: ${trackName}`);
      this.refreshCurrentView();
    }
  }

  /**
   * Toggle the visibility of the BLAST Results track
   * @param {boolean} visible - Whether to show or hide the track
   */
  toggleBlastTrack(visible) {
    // Check if blast results exist
    if (!this.genomeBrowser.blastManager || !this.genomeBrowser.blastManager.searchResults) {
      this.genomeBrowser.updateStatus('No BLAST results to display', 'warning');
      return;
    }

    // Find the blast track element
    const blastTrack = document.querySelector('.blast-track');

    if (visible) {
      if (!blastTrack) {
        // If track doesn't exist, it will be created during the view refresh
        this.genomeBrowser.updateStatus('Showing BLAST Results track');
      } else {
        // If track exists but is hidden, show it
        blastTrack.style.display = 'block';
        this.genomeBrowser.updateStatus('Showing BLAST Results track');
      }

      // Add blast to visible tracks if not already present
      if (this.genomeBrowser.visibleTracks && !this.genomeBrowser.visibleTracks.has('blast')) {
        this.genomeBrowser.visibleTracks.add('blast');
      }
    } else {
      if (blastTrack) {
        // If track exists, hide it
        blastTrack.style.display = 'none';
        this.genomeBrowser.updateStatus('Hiding BLAST Results track');
      }

      // Remove blast from visible tracks
      if (this.genomeBrowser.visibleTracks && this.genomeBrowser.visibleTracks.has('blast')) {
        this.genomeBrowser.visibleTracks.delete('blast');
      }
    }

    // Refresh the current view to reflect changes
    this.refreshCurrentView();
  }

  removeWIGTrack(trackName) {
    const wigTracks = this.genomeBrowser.currentWIGTracks;
    if (wigTracks && wigTracks[trackName]) {
      // Confirm removal
      if (confirm(`Remove WIG track "${trackName}"? This action cannot be undone.`)) {
        delete wigTracks[trackName];

        // Remove from stable order
        if (this.genomeBrowser.wigTrackOrder) {
          const index = this.genomeBrowser.wigTrackOrder.indexOf(trackName);
          if (index > -1) {
            this.genomeBrowser.wigTrackOrder.splice(index, 1);
          }
        }

        this.genomeBrowser.updateStatus(`Removed WIG track: ${trackName}`);
        this.refreshCurrentView();
      }
    }
  }

  // ============================================================================
  // WIG TRACK DRAG AND DROP METHODS
  // ============================================================================

  handleWIGTrackDragStart(e) {
    const trackName = e.currentTarget.getAttribute('data-track-name');
    this._draggedWIGTrackName = trackName; // Internal tracking for reliability
    e.dataTransfer.setData('text/plain', trackName);
    e.currentTarget.classList.add('wig-track-dragging');
    e.dataTransfer.effectAllowed = 'move';

    // Stop propagation to prevent genome browser from seeing this as a selection drag
    e.stopPropagation();

    // Create a ghost image or just styling
    setTimeout(() => {
      e.currentTarget.style.opacity = '0.4';
    }, 0);
  }

  handleWIGTrackDragOver(e) {
    if (e.preventDefault) {
      e.preventDefault();
    }
    e.dataTransfer.dropEffect = 'move';
    return false;
  }

  handleWIGTrackDragEnter(e) {
    e.preventDefault();

    const draggedName = this._draggedWIGTrackName || e.dataTransfer.getData('text/plain');
    const targetItem = e.currentTarget.closest('.wig-track-item');
    if (targetItem && targetItem.getAttribute('data-track-name') !== draggedName) {
      targetItem.style.borderLeft = '2px solid #007bff';
      targetItem.style.paddingLeft = '4px';
    }
  }

  handleWIGTrackDragLeave(e) {
    const targetItem = e.currentTarget.closest('.wig-track-item');
    if (targetItem) {
      targetItem.style.borderLeft = '';
      targetItem.style.paddingLeft = '';
    }
  }

  handleWIGTrackDrop(e) {
    if (e.stopPropagation) {
      e.stopPropagation();
    }
    e.preventDefault();

    const draggedName = this._draggedWIGTrackName || e.dataTransfer.getData('text/plain');
    const targetItem = e.currentTarget.closest('.wig-track-item');
    if (!targetItem) return;

    const targetName = targetItem.getAttribute('data-track-name');

    if (draggedName && targetName && draggedName !== targetName) {
      console.log(`[WIG Drag] Dropping ${draggedName} onto ${targetName}`);
      this.reorderWIGTracks(draggedName, targetName);
    }

    // Explicitly cleanup after drop
    targetItem.style.borderLeft = '';
    targetItem.style.paddingLeft = '';

    return false;
  }

  handleWIGTrackDragEnd(e) {
    e.currentTarget.style.opacity = '1';
    e.currentTarget.classList.remove('wig-track-dragging');
    this._draggedWIGTrackName = null; // Clear internal tracking

    // Remove indicators from all items
    const items = document.querySelectorAll('.wig-track-item');
    items.forEach(item => {
      item.style.borderTop = '';
    });
  }

  reorderWIGTracks(draggedName, targetName) {
    const order = this.genomeBrowser.wigTrackOrder;
    if (!order) return;

    const draggedIndex = order.indexOf(draggedName);
    const targetIndex = order.indexOf(targetName);

    if (draggedIndex > -1 && targetIndex > -1) {
      // Remove from old position
      order.splice(draggedIndex, 1);
      // Insert at new position
      order.splice(targetIndex, 0, draggedName);

      this.genomeBrowser.updateStatus(`Reordered WIG tracks: ${draggedName} moved to position ${targetIndex + 1}`);

      // Sync with TabManager if active
      if (this.genomeBrowser.tabManager && this.genomeBrowser.tabManager.onWIGTrackOrderChanged) {
        this.genomeBrowser.tabManager.onWIGTrackOrderChanged(order);
      }

      this.refreshCurrentView();
    }
  }

  clearAllWIGTracks() {
    const wigTracks = this.genomeBrowser.currentWIGTracks;
    if (wigTracks && Object.keys(wigTracks).length > 0) {
      const count = Object.keys(wigTracks).length;
      if (confirm(`Remove all ${count} WIG tracks? This action cannot be undone.`)) {
        this.genomeBrowser.currentWIGTracks = {};
        this.genomeBrowser.updateStatus(`Removed all ${count} WIG tracks`);
        this.refreshCurrentView();
      }
    }
  }

  refreshCurrentView() {
    // Refresh the current genome view to reflect changes (use full redraw for consistency with drag-end)
    console.log('refreshCurrentView called - using full redraw like drag-end');
    const currentChr = document.getElementById('chromosomeSelect')?.value;
    console.log('Current chromosome:', currentChr);

    if (currentChr && this.genomeBrowser.currentSequence && this.genomeBrowser.currentSequence[currentChr]) {
      console.log('Calling displayGenomeView to refresh tracks...');
      this.genomeBrowser.displayGenomeView(currentChr, this.genomeBrowser.currentSequence[currentChr]);
    } else {
      console.warn('Cannot refresh view - missing chromosome or sequence data');
      // Don't show error to user if no genome is loaded yet
      if (!this.genomeBrowser.currentSequence) {
        console.log('No genome data loaded yet, skipping refresh');
        return;
      }
    }
  }

  // ============================================================================
  // TRACK BUTTON FUNCTIONALITY METHODS
  // ============================================================================

  /**
   * Open track-specific settings modal
   */
  openTrackSettings(trackType, fileId = null) {
    console.log(`Opening settings for track: ${trackType}${fileId ? ` (file: ${fileId})` : ''}`);

    // Create modal if it doesn't exist
    let modal = document.getElementById('trackSettingsModal');
    const isNewModal = !modal;
    if (isNewModal) {
      modal = this.createTrackSettingsModal();
      document.body.appendChild(modal);

      if (window.modalDragManager) {
        window.modalDragManager.makeDraggable('#trackSettingsModal');
      }
    }

    // Load track-specific settings
    this.loadTrackSpecificSettings(trackType, modal, fileId);

    // Reset drag position so modal re-centers on open, matching other settings modals
    if (window.modalDragManager) {
      window.modalDragManager.resetPosition('#trackSettingsModal');
    }

    // Show modal
    modal.classList.add('show');
  }

  /**
   * Toggle track controls (resize, reorder, close)
   */
  toggleTrackControls(trackType, button) {
    console.log('toggleTrackControls called with:', trackType, button);

    const isLocked = button.dataset.locked === 'true';
    const newLocked = !isLocked;

    console.log('Current lock state:', isLocked, 'New lock state:', newLocked);

    button.dataset.locked = newLocked.toString();
    button.innerHTML = newLocked ? '<i class="fas fa-lock"></i>' : '<i class="fas fa-lock-open"></i>';
    this.setTrackControlHint(button, newLocked ? 'Unlock track controls' : 'Lock track controls');

    // Find the track element using multiple strategies
    let trackElement = button.closest('[class*="-track"]');

    // Fallback: try to find by specific track class names
    if (!trackElement) {
      const trackClasses = [
        'gene-track',
        'gc-track',
        'variant-track',
        'reads-track',
        'protein-track',
        'wig-track',
        'sequence-track',
      ];
      for (const trackClass of trackClasses) {
        trackElement = button.closest(`.${trackClass}`);
        if (trackElement) break;
      }
    }

    // Final fallback: traverse up to find any element with a track-related class
    if (!trackElement) {
      let element = button.parentElement;
      while (element && element !== document.body) {
        for (const className of element.classList) {
          if (className.endsWith('-track')) {
            trackElement = element;
            break;
          }
        }
        if (trackElement) break;
        element = element.parentElement;
      }
    }

    console.log('Found track element:', trackElement);
    console.log('Track element classes:', trackElement ? Array.from(trackElement.classList) : 'none');

    if (trackElement) {
      if (newLocked) {
        trackElement.classList.add('controls-locked');
        // Disable dragging and resizing
        trackElement.draggable = false;

        // Additional visual feedback
        trackElement.style.boxShadow = '0 0 0 2px #f59e0b';
        trackElement.title = 'Track controls are locked';

        console.log('Added controls-locked class and disabled dragging');
      } else {
        trackElement.classList.remove('controls-locked');
        // Enable dragging and resizing
        trackElement.draggable = true;

        // Remove visual feedback
        trackElement.style.boxShadow = '';
        trackElement.title = '';

        console.log('Removed controls-locked class and enabled dragging');
      }

      // Add a brief animation to show the state change
      trackElement.style.transition = 'box-shadow 0.3s ease, opacity 0.3s ease';
    } else {
      console.warn('Could not find track element for button:', button);
      console.warn('Button parent hierarchy:', button.parentElement, button.parentElement?.parentElement);
    }

    console.log(`Track ${trackType} controls ${newLocked ? 'locked' : 'unlocked'}`);

    // Create a temporary notification to show the action worked
    this.showLockNotification(trackType, newLocked);
  }

  /**
   * Show a temporary notification for lock state changes
   */
  showLockNotification(trackType, isLocked) {
    const notification = document.createElement('div');
    notification.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background: ${isLocked ? '#f59e0b' : '#10b981'};
            color: white;
            padding: 12px 20px;
            border-radius: 6px;
            z-index: 10000;
            font-size: 14px;
            font-weight: 500;
            box-shadow: 0 4px 12px rgba(0,0,0,0.15);
            animation: slideInRight 0.3s ease;
        `;

    notification.innerHTML = `
            <i class="fas fa-${isLocked ? 'lock' : 'lock-open'}"></i>
            ${trackType.charAt(0).toUpperCase() + trackType.slice(1)} track ${isLocked ? 'locked' : 'unlocked'}
        `;

    document.body.appendChild(notification);

    // Auto-remove after 2 seconds
    setTimeout(() => {
      notification.style.animation = 'slideOutRight 0.3s ease';
      setTimeout(() => {
        if (notification.parentNode) {
          notification.parentNode.removeChild(notification);
        }
      }, 300);
    }, 2000);
  }

  /**
   * Toggle track header visibility
   */
  toggleTrackHeader(trackType, button) {
    console.log(`Toggling header for track: ${trackType}`);

    // Find the track element
    const trackElement = button.closest('[class*="-track"]');
    if (!trackElement) return;

    const trackHeader = trackElement.querySelector('.track-header');
    if (!trackHeader) return;

    const isHidden = trackHeader.style.display === 'none';

    if (isHidden) {
      // Show header
      trackHeader.style.display = '';
      button.innerHTML = '<i class="fas fa-minus"></i>';
      this.setTrackControlHint(button, 'Minimize the track header');

      // Update state
      this.headerStates.set(trackType, false);

      // Adjust track content top position
      const trackContent = trackElement.querySelector('.track-content');
      if (trackContent) {
        trackContent.style.marginTop = '';
      }
    } else {
      // Hide header
      trackHeader.style.display = 'none';
      button.innerHTML = '<i class="fas fa-plus"></i>';
      this.setTrackControlHint(button, 'Show the track header');

      // Update state
      this.headerStates.set(trackType, true);

      // Add a small floating button to show header again
      this.createFloatingHeaderButton(trackElement, trackType);

      // Adjust track content to fill the space
      const trackContent = trackElement.querySelector('.track-content');
      if (trackContent) {
        trackContent.style.marginTop = '5px';
      }
    }
  }

  /**
   * Toggle secondary ruler selection mode for Genes & Features track
   */
  toggleSecondaryRulerSelection() {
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
      this.genomeBrowser.makeDraggable(detailedRuler, this.genomeBrowser.currentChromosome);
      this.clearSecondaryRulerSelection();

      if (selectionBtn) {
        selectionBtn.style.background = 'rgba(255, 255, 255, 0.8)';
        selectionBtn.style.color = '#6c757d';
        selectionBtn.setAttribute('aria-pressed', 'false');
        this.setTrackControlHint(selectionBtn, 'Enable sequence selection on the coordinate ruler');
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
        this.setTrackControlHint(selectionBtn, 'Disable sequence selection on the coordinate ruler');
      }

      console.log('Secondary ruler selection mode enabled - dragging disabled');
    }
  }

  /**
   * Apply the genesRuler visibility state to the standalone ruler bar. The
   * state is set by GenomeNavigationBar from the persisted ruler display mode.
   */
  applyCoordinateRulerVisibility() {
    const visible = !this.elementVisibilityStates || this.elementVisibilityStates.genesRuler !== false;
    document.querySelectorAll('.coordinate-ruler-bar').forEach(bar => {
      bar.style.display = visible ? 'block' : 'none';
    });
  }

  /**
   * Disable track dragging functionality
   */
  disableTrackDragging(trackContent) {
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
  enableTrackDragging(trackContent) {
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
      trackContent.title = 'Drag left or right to navigate through the genome\nKeyboard: ← → arrows, Home, End';
    }

    // Re-enable pointer events
    trackContent.style.pointerEvents = 'auto';

    // Re-add drag functionality through NavigationManager
    if (this.genomeBrowser && this.genomeBrowser.navigationManager) {
      this.genomeBrowser.navigationManager.makeDraggable(trackContent, this.genomeBrowser.currentChromosome);
    }

    console.log('Track dragging re-enabled');
  }

  /**
   * Setup secondary ruler selection functionality
   */
  setupSecondaryRulerSelection(detailedRuler) {
    // Remove existing listeners to avoid duplicates
    detailedRuler.removeEventListener('mousedown', this.handleSecondaryRulerMouseDown);
    detailedRuler.removeEventListener('mousemove', this.handleSecondaryRulerMouseMove);
    detailedRuler.removeEventListener('mouseup', this.handleSecondaryRulerMouseUp);

    // Add new listeners
    detailedRuler.addEventListener('mousedown', this.handleSecondaryRulerMouseDown.bind(this));
    detailedRuler.addEventListener('mousemove', this.handleSecondaryRulerMouseMove.bind(this));
    detailedRuler.addEventListener('mouseup', this.handleSecondaryRulerMouseUp.bind(this));
  }

  /**
   * Handle mouse down on secondary ruler
   */
  handleSecondaryRulerMouseDown(e) {
    if (!e.target.classList.contains('detailed-ruler-canvas')) return;
    // Only act when the ruler is in selection mode; otherwise let drag-to-pan run.
    const container = e.target.closest('.detailed-ruler-container');
    if (!container || !container.classList.contains('selecting')) return;

    const rect = e.target.getBoundingClientRect();
    const viewport = this.getCurrentViewport();
    const range = viewport.end - viewport.start;
    const x = Math.min(Math.max(e.clientX - rect.left, 0), rect.width);
    const startPos = viewport.start + Math.min(Math.floor((x / rect.width) * range), range - 1);

    this.secondaryRulerSelection = {
      start: startPos,
      end: startPos,
      isSelecting: true,
    };

    // Create selection indicator
    this.createSecondaryRulerSelectionIndicator(e.target);
  }

  /**
   * Handle mouse move on secondary ruler
   */
  handleSecondaryRulerMouseMove(e) {
    if (!this.secondaryRulerSelection || !this.secondaryRulerSelection.isSelecting) return;

    const rect = e.target.getBoundingClientRect();
    const viewport = this.getCurrentViewport();
    const range = viewport.end - viewport.start;
    const x = Math.min(Math.max(e.clientX - rect.left, 0), rect.width);
    const currentPos = viewport.start + Math.min(Math.floor((x / rect.width) * range), range - 1);

    this.secondaryRulerSelection.end = currentPos;
    this.updateSecondaryRulerSelectionIndicator();
  }

  /**
   * Handle mouse up on secondary ruler
   */
  handleSecondaryRulerMouseUp(e) {
    if (!this.secondaryRulerSelection) return;

    this.secondaryRulerSelection.isSelecting = false;

    // Apply the selection
    const start = Math.min(this.secondaryRulerSelection.start, this.secondaryRulerSelection.end);
    const end = Math.max(this.secondaryRulerSelection.start, this.secondaryRulerSelection.end);

    this.applySecondaryRulerSelection(start, end);
  }

  /**
   * Create selection indicator for secondary ruler
   */
  createSecondaryRulerSelectionIndicator(canvas) {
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
  updateSecondaryRulerSelectionIndicator() {
    if (!this.secondaryRulerSelection) return;

    const indicator = document.querySelector('.secondary-ruler-selection');
    if (!indicator) return;

    const viewport = this.getCurrentViewport();
    const canvas = document.querySelector('.detailed-ruler-canvas');
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const start = Math.min(this.secondaryRulerSelection.start, this.secondaryRulerSelection.end);
    const end = Math.max(this.secondaryRulerSelection.start, this.secondaryRulerSelection.end);

    const startX = ((start - viewport.start) / (viewport.end - viewport.start)) * rect.width;
    const endX = ((end - viewport.start + 1) / (viewport.end - viewport.start)) * rect.width;

    indicator.style.left = `${startX}px`;
    indicator.style.width = `${endX - startX}px`;
  }

  /**
   * Apply secondary ruler selection
   */
  applySecondaryRulerSelection(start, end) {
    // Clear any existing selection
    this.genomeBrowser.clearSequenceSelection();

    const selection = this.createManualSelectionFromDisplayRange(start, end, 'secondary-ruler');
    this.genomeBrowser.currentSequenceSelection = selection;
    this.genomeBrowser.sequenceSelection = { ...selection };

    // Highlight the selected region in Genes & Features track
    this.highlightSelectedRegion(selection.start, selection.end, selection.segments);

    // Update copy button state
    this.genomeBrowser.updateCopyButtonState();

    const rangeLabel = this.formatManualSelectionRange(selection);

    // Show notification
    this.genomeBrowser.showNotification(
      `Sequence selected: ${selection.chromosome}:${rangeLabel} (${selection.length} bp)`,
      'success'
    );

    // Update status bar with selection information
    const statusMessage = `🔴 Secondary Ruler Selection: ${selection.chromosome}:${rangeLabel} (${selection.length.toLocaleString()} bp)`;

    if (this.genomeBrowser.uiManager) {
      this.genomeBrowser.uiManager.updateStatus(statusMessage);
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
  clearSecondaryRulerSelection() {
    // Remove selection indicator
    const indicator = document.querySelector('.secondary-ruler-selection');
    if (indicator) {
      indicator.remove();
    }

    // Clear selection state
    this.secondaryRulerSelection = null;

    // Clear feature highlights
    document.querySelectorAll('.feature-highlighted').forEach(el => {
      el.classList.remove('feature-highlighted');
    });
  }

  /**
   * Highlight selected region in Genes & Features track
   */
  highlightSelectedRegion(start, end, segments = null) {
    // Find features that overlap with the selection
    const chromosome = this.genomeBrowser.currentChromosome;
    if (this.genomeBrowser.currentAnnotations && this.genomeBrowser.currentAnnotations[chromosome]) {
      const annotations = this.genomeBrowser.currentAnnotations[chromosome];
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

  /**
   * Create floating button to restore hidden header
   */
  createFloatingHeaderButton(trackElement, trackType) {
    // Remove existing floating button if any
    const existingBtn = trackElement.querySelector('.floating-header-btn');
    if (existingBtn) {
      existingBtn.remove();
    }

    const floatingBtn = document.createElement('button');
    floatingBtn.className = 'track-btn floating-header-btn';
    floatingBtn.innerHTML = '<i class="fas fa-plus"></i>';
    this.setTrackControlHint(floatingBtn, 'Show the track header');
    floatingBtn.style.cssText = `
            position: absolute;
            top: 5px;
            right: 5px;
            z-index: 100;
            background: rgba(0, 0, 0, 0.7);
            color: white;
            border: none;
            border-radius: 3px;
            width: 20px;
            height: 20px;
            font-size: 10px;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            opacity: 0.6;
            transition: opacity 0.2s;
        `;

    floatingBtn.addEventListener('click', e => {
      e.stopPropagation();
      const trackHeader = trackElement.querySelector('.track-header');
      if (trackHeader) {
        trackHeader.style.display = '';

        // Update state
        this.headerStates.set(trackType, false);

        // Update the hide header button
        const hideHeaderBtn = trackHeader.querySelector('.track-hide-header-btn');
        if (hideHeaderBtn) {
          hideHeaderBtn.innerHTML = '<i class="fas fa-minus"></i>';
          this.setTrackControlHint(hideHeaderBtn, 'Minimize the track header');
        }

        // Adjust track content
        const trackContent = trackElement.querySelector('.track-content');
        if (trackContent) {
          trackContent.style.marginTop = '';
        }
      }
      floatingBtn.remove();
    });

    floatingBtn.addEventListener('mouseenter', () => {
      floatingBtn.style.opacity = '1';
    });

    floatingBtn.addEventListener('mouseleave', () => {
      floatingBtn.style.opacity = '0.6';
    });

    trackElement.appendChild(floatingBtn);
  }

  /**
   * Close/hide track
   */
  /**
   * Close/hide track (instance-aware)
   */
  closeTrack(trackType) {
    console.log(`Closing track: ${trackType}`);

    // If it's a base track, it's in visibleTracks
    if (this.genomeBrowser.visibleTracks.has(trackType)) {
      this.genomeBrowser.visibleTracks.delete(trackType);
    } else {
      // Check if it's an instance ID (e.g., annotation_1)
      this.genomeBrowser.visibleTracks.delete(trackType);
    }

    // Use the unified synchronization and refresh logic
    this.genomeBrowser.updateTrackVisibilityUI();

    // Trigger view refresh
    const currentChr = document.getElementById('chromosomeSelect').value;
    if (currentChr && this.genomeBrowser.currentSequence && this.genomeBrowser.currentSequence[currentChr]) {
      this.genomeBrowser.displayGenomeView(currentChr, this.genomeBrowser.currentSequence[currentChr]);
    }

    // Notify TabManager
    if (this.genomeBrowser.tabManager) {
      this.genomeBrowser.tabManager.onTrackVisibilityChanged();
    }
  }

  /**
   * Make track title editable for renaming
   */
  makeTrackTitleEditable(titleElement, fileId) {
    const currentName = titleElement.textContent;

    // Create input element
    const input = document.createElement('input');
    input.type = 'text';
    input.value = currentName;
    input.className = 'track-title-input';
    input.style.cssText = `
            background: white;
            border: 1px solid #007bff;
            border-radius: 3px;
            padding: 2px 6px;
            font-size: 14px;
            font-weight: 600;
            width: 200px;
            color: #495057;
        `;

    // Replace title with input
    titleElement.parentNode.replaceChild(input, titleElement);
    input.focus();
    input.select();

    const finishEdit = (save = true) => {
      const newName = input.value.trim();

      if (save && newName && newName !== currentName) {
        try {
          // Update file name in multi-file manager
          this.genomeBrowser.multiFileManager.renameFile(fileId, newName);
          titleElement.textContent = newName;
          console.log(`File renamed: ${currentName} -> ${newName}`);
        } catch (error) {
          console.error('Error renaming file:', error);
          alert(`Failed to rename file: ${error.message}`);
          titleElement.textContent = currentName;
        }
      } else {
        titleElement.textContent = currentName;
      }

      // Replace input with title
      input.parentNode.replaceChild(titleElement, input);
    };

    // Handle events
    input.addEventListener('blur', () => finishEdit(true));
    input.addEventListener('keypress', e => {
      if (e.key === 'Enter') {
        finishEdit(true);
      } else if (e.key === 'Escape') {
        finishEdit(false);
      }
    });
  }

  /**
   * Remove file-specific track and cleanup
   */
  async removeFileTrack(fileId, trackType) {
    let metadata = this.genomeBrowser.multiFileManager.getFileMetadata(fileId);
    let isAnnotationTrack = false;

    if (!metadata) {
      // Check if it's an annotation track (GFF/BED)
      const annotationTrack = this.genomeBrowser.annotationTracks?.find(t => t.id === fileId);
      if (annotationTrack) {
        metadata = {
          id: fileId,
          name: annotationTrack.name,
          type: annotationTrack.fileType,
          isAnnotation: true,
        };
        isAnnotationTrack = true;
      }
    }

    if (!metadata) {
      console.error(`File not found: ${fileId}`);
      return;
    }

    const confirmMessage = `Remove "${metadata.name}" and its track?

This will:
- Remove the file from memory
- Close the associated track
- Clear all related data

This action cannot be undone.`;

    if (!confirm(confirmMessage)) {
      return;
    }

    try {
      console.log(`Removing file track: ${fileId} (${metadata.name})`);

      if (isAnnotationTrack) {
        // Remove from annotationTracks list
        this.genomeBrowser.annotationTracks = this.genomeBrowser.annotationTracks.filter(t => t.id !== fileId);

        // Remove from global visibility set
        this.genomeBrowser.visibleTracks.delete(`annotation_${fileId}`);

        // Update sidebar if it's open
        if (this.genomeBrowser.populateSidebarTracks) {
          this.genomeBrowser.populateSidebarTracks();
        }

        // Notify TabManager to synchronize state
        if (this.genomeBrowser.tabManager) {
          this.genomeBrowser.tabManager.onTrackVisibilityChanged();
        }
      } else {
        // Remove file from multi-file manager
        await this.genomeBrowser.multiFileManager.removeFile(fileId);
      }

      // Find and remove the track element
      const trackElement = document.querySelector(`[data-file-id="${fileId}"]`)?.closest('[class*="-track"]');
      if (trackElement) {
        trackElement.remove();
      }

      // Update status
      this.genomeBrowser.updateStatus(`Removed file: ${metadata.name}`);

      // Refresh view if needed
      const currentChr = document.getElementById('chromosomeSelect').value;
      if (currentChr && this.genomeBrowser.currentSequence && this.genomeBrowser.currentSequence[currentChr]) {
        this.genomeBrowser.displayGenomeView(currentChr, this.genomeBrowser.currentSequence[currentChr]);
      }
    } catch (error) {
      console.error('Error removing file track:', error);
      alert(`Failed to remove file: ${error.message}`);
    }
  }

  /**
   * Create track settings modal
   */
  createTrackSettingsModal() {
    const modal = document.createElement('div');
    modal.id = 'trackSettingsModal';
    modal.className = 'modal';
    modal.innerHTML = `
            <div class="modal-content" style="max-width: 700px;">
                <div class="modal-header">
                    <h3 id="trackSettingsTitle" data-i18n-copy><i class="fas fa-cog"></i> Track Settings</h3>
                    <div class="modal-controls">
                        <button class="modal-close" id="closeTrackSettingsModal">&times;</button>
                    </div>
                </div>
                <div class="modal-body" id="trackSettingsBody">
                    <!-- Settings will be loaded here -->
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-secondary reset-defaults-btn settings-center-actions-end" data-i18n-copy>
                        <i class="fas fa-undo"></i> Reset to Defaults
                    </button>
                    <button class="btn btn-secondary modal-close" data-i18n-copy>Cancel</button>
                    <button class="btn btn-primary" id="applyTrackSettings" data-i18n-copy>Apply</button>
                </div>
            </div>
        `;

    // Add event listeners
    modal.addEventListener('click', e => {
      // Only close when clicking the close button, not the background
      if (e.target.classList.contains('modal-close')) {
        modal.classList.remove('show');
      }
    });

    const applyButton = modal.querySelector('#applyTrackSettings');
    if (applyButton) {
      applyButton.addEventListener('click', e => {
        console.log('🔧 [DEBUG] Apply button clicked!');
        console.log('🔧 [DEBUG] Event target:', e.target);
        console.log('🔧 [DEBUG] Modal dataset:', modal.dataset);
        e.preventDefault();
        e.stopPropagation();
        this.applyTrackSettings();
      });
      console.log('🔧 [DEBUG] Apply button event listener attached');
    } else {
      console.error('🔧 [DEBUG] Apply button not found in modal!');
    }

    // Add reset to defaults button handler
    const resetDefaultsBtn = modal.querySelector('.reset-defaults-btn');
    if (resetDefaultsBtn) {
      resetDefaultsBtn.addEventListener('click', () => {
        this.resetTrackSettingsToDefaults();
      });
    }

    return modal;
  }

  /**
   * Load track-specific settings content
   */
  loadTrackSpecificSettings(trackType, modal, fileId = null) {
    console.log('⚙️ loadTrackSpecificSettings called with trackType:', trackType, 'fileId:', fileId);

    const titleElement = modal.querySelector('#trackSettingsTitle');
    const bodyElement = modal.querySelector('#trackSettingsBody');
    console.log('⚙️ Modal elements found - title:', !!titleElement, 'body:', !!bodyElement);

    // Toggle llm-config-modal class on the modal content wrapper for styling consistency
    const modalContent = modal.querySelector('.modal-content');
    if (modalContent) {
      modalContent.classList.add('llm-config-modal');
    }

    // Get current settings for this track (instance-specific if fileId provided)
    const currentSettings = this.getTrackSettings(trackType, fileId);
    console.log('⚙️ Current settings for', trackType, ':', currentSettings);

    switch (trackType) {
      case 'genes':
        titleElement.textContent = 'Genes & Features Track Settings';
        bodyElement.innerHTML = this.createGenesSettingsContent(currentSettings);

        // Add event listeners for genes settings
        setTimeout(() => {
          this.setupGenesSettingsEventListeners(bodyElement);
        }, 100);
        break;

      case 'gc':
        titleElement.textContent = 'GC Content & Skew Track Settings';
        bodyElement.innerHTML = this.createGCSettingsContent(currentSettings);
        setTimeout(() => {
          this.setupGCSettingsEventListeners(bodyElement);
        }, 100);
        break;

      case 'reads':
        titleElement.textContent = 'Aligned Reads Track Settings';
        bodyElement.innerHTML = this.createReadsSettingsContent(currentSettings);

        // Add event listeners for reads settings
        setTimeout(() => {
          this.setupReadsSettingsEventListeners(bodyElement);
        }, 100);
        break;

      case 'sequence':
        console.log('⚙️ Loading sequence track settings...');
        titleElement.textContent = 'Sequence Track Settings';
        bodyElement.innerHTML = this.createSequenceSettingsContent(currentSettings);
        console.log('⚙️ Sequence settings loaded into modal body');

        setTimeout(() => {
          this.setupSequenceSettingsEventListeners(bodyElement);
        }, 100);
        break;

      case 'sequenceLine':
        console.log('⚙️ Loading sequence line track settings...');
        titleElement.textContent = 'Single-line Sequence Track Settings';
        bodyElement.innerHTML = this.createSequenceLineSettingsContent(currentSettings);

        // Setup event listeners for sequence line settings
        setTimeout(() => {
          this.setupSequenceLineSettingsEventListeners(bodyElement);
        }, 100);
        break;

      case 'wigTracks':
        titleElement.textContent = 'WIG Tracks Settings';
        bodyElement.innerHTML = this.createWIGTracksSettingsContent(currentSettings);
        setTimeout(() => {
          this.setupWIGTracksSettingsEventListeners(bodyElement);
        }, 100);
        break;

      case 'variants':
        titleElement.textContent = 'Variants Track Settings';
        bodyElement.innerHTML = this.createVariantsSettingsContent(currentSettings);

        // Add event listeners for variants settings
        setTimeout(() => {
          this.setupVariantsSettingsEventListeners(bodyElement);
        }, 100);
        break;

      case 'actions':
        titleElement.textContent = 'Sequence Edits Track Settings';
        bodyElement.innerHTML = this.createActionsSettingsContent(currentSettings);
        setTimeout(() => {
          this.setupActionsSettingsEventListeners(bodyElement);
        }, 100);
        break;

      case 'primers':
        titleElement.textContent = 'Primers Track Settings';
        bodyElement.innerHTML = this.createPrimersSettingsContent(currentSettings);
        setTimeout(() => {
          this.setupPrimersSettingsEventListeners(bodyElement);
        }, 100);
        break;

      default:
        titleElement.textContent = `${trackType} Track Settings`;
        bodyElement.innerHTML = this.createDefaultSettingsContent(trackType, currentSettings);
        setTimeout(() => {
          this.setupDefaultSettingsEventListeners(bodyElement);
        }, 100);
        break;
    }

    // Store current track type and file ID for applying settings
    modal.dataset.trackType = trackType;
    modal.dataset.fileId = fileId || '';
  }

  /**
   * Create genes track settings content
   */
  createGenesSettingsContent(settings) {
    const autoNavigate = settings.autoScrollBottomSequenceOnGeneSelect !== false;
    const smoothNearby = settings.bottomSequenceScrollMode === 'smooth-nearby';
    return `
            <div class="genes-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="genes-display" data-i18n-copy>
                        <i class="fas fa-desktop"></i> Display
                    </button>
                    <button class="tab-button" data-tab="genes-highlight" data-i18n-copy>
                        <i class="fas fa-highlighter"></i> Highlight
                    </button>
                    <button class="tab-button" data-tab="genes-interaction" data-i18n-copy>
                        <i class="fas fa-hand-pointer"></i> Interaction
                    </button>
                    <button class="tab-button" data-tab="genes-visuals" data-i18n-copy>
                        <i class="fas fa-palette"></i> Visuals
                    </button>
                </div>
                
                <div class="llm-provider-config">
                    <!-- DISPLAY TAB -->
                    <div class="tab-content active" id="genes-display-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Display Options</h4>
                            <div class="form-group">
                                <label for="genesRenderingMode" data-i18n-copy>Rendering Mode:</label>
                                <select id="genesRenderingMode" class="form-select">
                                    <option value="svg" ${settings.renderingMode === 'svg' ? 'selected' : ''} data-i18n-copy>SVG (Default)</option>
                                    <option value="canvas" ${settings.renderingMode === 'canvas' ? 'selected' : ''} data-i18n-copy>Canvas (Better Performance)</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Canvas mode offers improved performance for large datasets.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesLayoutMode" data-i18n-copy>Layout Mode:</label>
                                <select id="genesLayoutMode" class="form-select">
                                    <option value="packed" ${this.normalizeLayoutMode(settings.layoutMode) === 'packed' ? 'selected' : ''} data-i18n-copy>Packed Rows</option>
                                    <option value="singleRow" ${this.normalizeLayoutMode(settings.layoutMode) === 'singleRow' ? 'selected' : ''} data-i18n-copy>Single Row</option>
                                    <option value="groupByType" ${this.normalizeLayoutMode(settings.layoutMode) === 'groupByType' ? 'selected' : ''} data-i18n-copy>Group by Type</option>
                                </select>
                                <div class="help-text" data-i18n-copy>"Packed Rows": Features fill the first row, overflowing to additional rows only where they overlap. "Single Row": All features on one row, overlaps allowed. "Group by Type": One row per feature type, overlaps allowed.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesMaxRows" data-i18n-copy>Maximal rows for displaying features:</label>
                                <input type="number" id="genesMaxRows" class="form-input" min="1" max="20" value="${settings.maxRows || 6}">
                                <div class="help-text" data-i18n-copy>Limits the number of rows shown. Features beyond this limit will be hidden or merged depending on the layout mode.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="genesShowOperonsSameRow" ${settings.showOperonsSameRow ? 'checked' : ''}>
                                    Group genes in the same operon
                                </label>
                                <div class="help-text" data-i18n-copy>When enabled, genes belonging to the same operon will be grouped together in the same row when possible (in Compact mode).</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="genesShowSequence" ${settings.showSequence ? 'checked' : ''}>
                                    Show reference sequence
                                </label>
                                <div class="help-text" data-i18n-copy>When enabled, displays the reference sequence between the secondary ruler and gene elements for better context.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesSequenceHeight" data-i18n-copy>Reference Sequence Height (px):</label>
                                <input type="number" id="genesSequenceHeight" class="form-input" min="15" max="50" value="${settings.sequenceHeight || 25}" ${settings.showSequence ? '' : 'disabled'}>
                                <div class="help-text" data-i18n-copy>Height of the reference sequence display area.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="genesCircularMode" ${settings.circularMode ? 'checked' : ''}>
                                    Enable circular browsing mode
                                </label>
                                <div class="help-text" data-i18n-copy>When enabled, enables wraparound navigation for circular genomes (e.g., plasmids, bacterial chromosomes).</div>
                            </div>
                        </div>
                    </div>
                    
                    <!-- HIGHLIGHT TAB -->
                    <div class="tab-content" id="genes-highlight-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Gene Selection Highlight</h4>
                            <div class="form-group">
                                <label for="genesHighlightEffect" data-i18n-copy>Highlight Effect:</label>
                                <select id="genesHighlightEffect" class="form-select">
                                    <option value="pulse" ${settings.highlightEffect === 'pulse' ? 'selected' : ''} data-i18n-copy>Breathing Pulse (Default)</option>
                                    <option value="border" ${settings.highlightEffect === 'border' ? 'selected' : ''} data-i18n-copy>Border Thickening</option>
                                    <option value="both" ${settings.highlightEffect === 'both' ? 'selected' : ''} data-i18n-copy>Both Effects</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Choose the visual effect when a gene is selected. "Breathing Pulse" creates a pulsing glow effect, "Border Thickening" creates a thick animated border, and "Both" combines both effects.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="genesAutoHighlightSequence" ${settings.autoHighlightSequence !== false ? 'checked' : ''}>
                                    Auto-highlight sequence region when gene is selected
                                </label>
                                <div class="help-text" data-i18n-copy>When enabled, automatically highlights the corresponding sequence region in the reference sequence when a gene is selected.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesBottomSequenceNavigation" data-i18n-copy>Bottom Sequence Track navigation</label>
                                <select id="genesBottomSequenceNavigation" class="form-select">
                                    <option value="instant" ${autoNavigate && !smoothNearby ? 'selected' : ''} data-i18n-copy>Jump directly (Default)</option>
                                    <option value="smooth-nearby" ${autoNavigate && smoothNearby ? 'selected' : ''} data-i18n-copy>Smooth scroll for nearby selections</option>
                                    <option value="off" ${!autoNavigate ? 'selected' : ''} data-i18n-copy>Off</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Applies when you click a gene or primer in its track. Smooth scrolling covers up to one screen of travel. Farther targets jump directly.</div>
                            </div>
                        </div>
                    </div>
                    
                    <!-- INTERACTION TAB -->
                    <div class="tab-content" id="genes-interaction-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Interactive Features</h4>
                            <div class="form-group">
                                <label for="genesWheelZoomSensitivity" data-i18n-copy>Wheel Zoom Sensitivity:</label>
                                <input type="range" id="genesWheelZoomSensitivity" class="form-range" min="0.01" max="0.5" step="0.01" value="${settings.wheelZoomSensitivity || 0.1}">
                                <div class="range-display" data-i18n-copy>Current: <span id="genesWheelZoomSensitivityValue">${settings.wheelZoomSensitivity || 0.1}</span></div>
                                <div class="help-text" data-i18n-copy>Adjust mouse wheel zoom sensitivity when cursor is over the Genes track. Lower values = slower zoom, higher values = faster zoom. (0.01 = very slow, 0.5 = very fast)</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="genesOverrideGlobalZoom" ${settings.overrideGlobalZoom ? 'checked' : ''}>
                                    Override Global Zoom Settings
                                </label>
                                <div class="help-text" data-i18n-copy>When enabled, the Genes track will use its own zoom sensitivity instead of the global wheel zoom settings when the cursor is over this track.</div>
                            </div>
                        </div>
                    </div>
                    
                    <!-- VISUALS TAB -->
                    <div class="tab-content" id="genes-visuals-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Visual Settings</h4>
                            <div class="form-group">
                                <label for="genesTrackHeight" data-i18n-copy>Track Height (px):</label>
                                <input type="number" id="genesTrackHeight" class="form-input" min="60" max="400" value="${settings.height || 120}">
                            </div>
                            <div class="form-group">
                                <label for="genesGeneHeight" data-i18n-copy>Gene Element Height (px):</label>
                                <input type="number" id="genesGeneHeight" class="form-input" min="12" max="60" value="${settings.geneHeight || 24}">
                                <div class="help-text" data-i18n-copy>Height of individual gene elements. Affects spacing between gene rows.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesFontSize" data-i18n-copy>Gene Name Font Size (px):</label>
                                <input type="number" id="genesFontSize" class="form-input" min="8" max="48" value="${settings.fontSize || 24}">
                                <div class="help-text" data-i18n-copy>Font size for gene names and labels.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesGeneNameColor" data-i18n-copy>Gene Name Color:</label>
                                <input type="color" id="genesGeneNameColor" value="${settings.geneNameColor || '#333333'}">
                                <div class="help-text" data-i18n-copy>Color of the gene name text labels.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesMaxBorderWidth" data-i18n-copy>Maximum Border Width (px):</label>
                                <input type="number" id="genesMaxBorderWidth" class="form-input" min="0.5" max="5" step="0.1" value="${settings.maxBorderWidth !== undefined ? settings.maxBorderWidth : 1}">
                                <div class="help-text" data-i18n-copy>Maximum thickness of gene borders when zoomed in.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesFontFamily" data-i18n-copy>Gene Name Font Family:</label>
                                <select id="genesFontFamily" class="form-select">
                                    <option value="Arial, sans-serif" ${(settings.fontFamily || 'Arial, sans-serif') === 'Arial, sans-serif' ? 'selected' : ''}>Arial</option>
                                    <option value="Inter, sans-serif" ${(settings.fontFamily || 'Arial, sans-serif') === 'Inter, sans-serif' ? 'selected' : ''}>Inter</option>
                                    <option value="Helvetica, sans-serif" ${(settings.fontFamily || 'Arial, sans-serif') === 'Helvetica, sans-serif' ? 'selected' : ''}>Helvetica</option>
                                    <option value="monospace" ${(settings.fontFamily || 'Arial, sans-serif') === 'monospace' ? 'selected' : ''} data-i18n-copy>Monospace</option>
                                    <option value="Georgia, serif" ${(settings.fontFamily || 'Arial, sans-serif') === 'Georgia, serif' ? 'selected' : ''}>Georgia</option>
                                </select>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
  }

  /**
   * Create GC track settings content
   */
  createGCSettingsContent(settings) {
    return `
            <div class="gc-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="gc-colors" data-i18n-copy>
                        <i class="fas fa-palette"></i> Colors
                    </button>
                    <button class="tab-button" data-tab="gc-display" data-i18n-copy>
                        <i class="fas fa-desktop"></i> Display
                    </button>
                </div>
                
                <div class="llm-provider-config">
                    <!-- COLORS TAB -->
                    <div class="tab-content active" id="gc-colors-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Colors & Styles</h4>
                            <div class="form-group">
                                <label for="gcContentColor" data-i18n-copy>GC Content Color:</label>
                                <input type="color" id="gcContentColor" value="${settings.contentColor || '#3b82f6'}">
                            </div>
                            <div class="form-group">
                                <label for="gcSkewPositiveColor" data-i18n-copy>GC Skew Positive Color:</label>
                                <input type="color" id="gcSkewPositiveColor" value="${settings.skewPositiveColor || '#10b981'}">
                            </div>
                            <div class="form-group">
                                <label for="gcSkewNegativeColor" data-i18n-copy>GC Skew Negative Color:</label>
                                <input type="color" id="gcSkewNegativeColor" value="${settings.skewNegativeColor || '#ef4444'}">
                            </div>
                        </div>
                    </div>
                    
                    <!-- DISPLAY TAB -->
                    <div class="tab-content" id="gc-display-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Display Settings</h4>
                            <div class="form-group">
                                <label for="gcLineWidth" data-i18n-copy>Line Width:</label>
                                <input type="number" id="gcLineWidth" class="form-input" min="1" max="5" step="0.5" value="${settings.lineWidth || 2}">
                            </div>
                            <div class="form-group">
                                <label for="gcTrackHeight" data-i18n-copy>Track Height (px):</label>
                                <input type="number" id="gcTrackHeight" class="form-input" min="80" max="300" value="${settings.height || 140}">
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
  }

  /**
   * Create actions track settings content
   */
  createActionsSettingsContent(settings) {
    return `
            <div class="actions-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="actions-layout" data-i18n-copy>
                        <i class="fas fa-desktop"></i> Layout
                    </button>
                    <button class="tab-button" data-tab="actions-padding" data-i18n-copy>
                        <i class="fas fa-border-style"></i> Padding
                    </button>
                    <button class="tab-button" data-tab="actions-typography" data-i18n-copy>
                        <i class="fas fa-font"></i> Typography
                    </button>
                </div>
                
                <div class="llm-provider-config">
                    <!-- LAYOUT TAB -->
                    <div class="tab-content active" id="actions-layout-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Display Options</h4>
                            <div class="form-group">
                                <label for="actionsTrackHeight" data-i18n-copy>Track Height (px):</label>
                                <input type="number" id="actionsTrackHeight" class="form-input" min="60" max="300" value="${settings.height || 120}">
                                <div class="help-text" data-i18n-copy>Total height of the actions track container.</div>
                            </div>
                            <div class="form-group">
                                <label for="actionsActionHeight" data-i18n-copy>Action Element Height (px):</label>
                                <input type="number" id="actionsActionHeight" class="form-input" min="5" max="30" value="${settings.actionHeight || 10}">
                                <div class="help-text" data-i18n-copy>Height of each individual action element (marker/arrow).</div>
                            </div>
                            <div class="form-group">
                                <label for="actionsRowSpacing" data-i18n-copy>Row Spacing (px):</label>
                                <input type="number" id="actionsRowSpacing" class="form-input" min="0" max="10" value="${settings.rowSpacing || 2}">
                                <div class="help-text" data-i18n-copy>Vertical spacing between action rows.</div>
                            </div>
                        </div>
                    </div>
                    
                    <!-- PADDING TAB -->
                    <div class="tab-content" id="actions-padding-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Padding & Layout</h4>
                            <div class="form-group">
                                <label for="actionsTopPadding" data-i18n-copy>Top Padding (px):</label>
                                <input type="number" id="actionsTopPadding" class="form-input" min="0" max="20" value="${settings.topPadding || 5}">
                                <div class="help-text" data-i18n-copy>Padding at the top of the track.</div>
                            </div>
                            <div class="form-group">
                                <label for="actionsBottomPadding" data-i18n-copy>Bottom Padding (px):</label>
                                <input type="number" id="actionsBottomPadding" class="form-input" min="0" max="20" value="${settings.bottomPadding || 5}">
                                <div class="help-text" data-i18n-copy>Padding at the bottom of the track.</div>
                            </div>
                        </div>
                    </div>
                    
                    <!-- TYPOGRAPHY TAB -->
                    <div class="tab-content" id="actions-typography-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Text Settings</h4>
                            <div class="form-group">
                                <label for="actionsFontSize" data-i18n-copy>Font Size (px):</label>
                                <input type="number" id="actionsFontSize" class="form-input" min="8" max="16" value="${settings.fontSize || 10}">
                                <div class="help-text" data-i18n-copy>Font size for action labels and text.</div>
                            </div>
                            <div class="form-group">
                                <label for="actionsFontFamily" data-i18n-copy>Font Family:</label>
                                <select id="actionsFontFamily" class="form-select">
                                    <option value="Arial, sans-serif" ${(settings.fontFamily || 'Arial, sans-serif') === 'Arial, sans-serif' ? 'selected' : ''}>Arial</option>
                                    <option value="Helvetica, sans-serif" ${settings.fontFamily === 'Helvetica, sans-serif' ? 'selected' : ''}>Helvetica</option>
                                    <option value="monospace" ${settings.fontFamily === 'monospace' ? 'selected' : ''} data-i18n-copy>Monospace</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Font family for action text display.</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
  }

  /**
   * Create primers track settings content. The panel itself lives in
   * tracks/PrimerTrackSettingsPanel.js.
   */
  createPrimersSettingsContent(settings) {
    return PrimerTrackSettingsPanel.content(this, settings);
  }

  /**
   * Create WIG tracks settings content
   */
  createWIGTracksSettingsContent(settings) {
    // Get current WIG tracks data
    const wigTracks = this.genomeBrowser.currentWIGTracks || {};
    const trackCount = Object.keys(wigTracks).length;

    // Start building the settings HTML with tabs
    let html = `
            <div class="wig-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="wig-heights" data-i18n-copy>
                        <i class="fas fa-arrows-alt-v"></i> Heights
                    </button>
                    <button class="tab-button" data-tab="wig-layout" data-i18n-copy>
                        <i class="fas fa-columns"></i> Layout
                    </button>
                </div>
                
                <div class="llm-provider-config">
                    <!-- HEIGHTS TAB -->
                    <div class="tab-content active" id="wig-heights-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Track Heights</h4>
                            <p data-i18n-copy>Set individual heights for each WIG track. Changes will be applied immediately.</p>
                            <div class="wig-track-heights-container">
        `;

    // Add height controls for each WIG track
    Object.entries(wigTracks).forEach(([trackName, wigTrack], index) => {
      const currentHeight = settings.trackHeights?.[trackName] || 30;
      html += `
                                <div class="form-group">
                                    <label for="wigTrackHeight-${index}">${trackName} Height (px):</label>
                                    <input type="number" 
                                           id="wigTrackHeight-${index}" 
                                           class="form-input wig-track-height-input"
                                           data-track-name="${trackName}"
                                           min="15" 
                                           max="100" 
                                           value="${currentHeight}">
                                    <div class="help-text">Height of the "${trackName}" track visualization.</div>
                                </div>
                            `;
    });

    if (trackCount === 0) {
      html += `
                                <div class="form-group">
                                    <label for="wigDefaultTrackHeight" data-i18n-copy>Default Track Height (px):</label>
                                    <input type="number" 
                                           id="wigDefaultTrackHeight" 
                                           class="form-input"
                                           min="15" 
                                           max="100" 
                                           value="${settings.defaultTrackHeight || 30}">
                                    <div class="help-text" data-i18n-copy>Default height for new WIG tracks.</div>
                                </div>
                            `;
    }

    html += `
                            </div>
                        </div>
                    </div>
                    
                    <!-- LAYOUT TAB -->
                    <div class="tab-content" id="wig-layout-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>General Settings</h4>
                            <div class="form-group">
                                <label for="wigTrackSpacing" data-i18n-copy>Track Spacing (px):</label>
                                <input type="number" 
                                       id="wigTrackSpacing" 
                                       class="form-input"
                                       min="0" 
                                       max="20" 
                                       value="${settings.trackSpacing || 5}">
                                <div class="help-text" data-i18n-copy>Space between WIG tracks.</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;

    return html;
  }

  /**
   * Create variants track settings content
   */
  createVariantsSettingsContent(settings) {
    return `
            <div class="variants-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="variants-display" data-i18n-copy>
                        <i class="fas fa-desktop"></i> Display & Filter
                    </button>
                    <button class="tab-button" data-tab="variants-colors" data-i18n-copy>
                        <i class="fas fa-palette"></i> Colors
                    </button>
                    <button class="tab-button" data-tab="variants-multivcf" data-i18n-copy>
                        <i class="fas fa-layer-group"></i> Multi-VCF
                    </button>
                </div>
                <div class="llm-provider-config">
                    <!-- DISPLAY & FILTER TAB -->
                    <div class="tab-content active" id="variants-display-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Display Options</h4>
                            <div class="form-group">
                                <label for="variantsHeight" data-i18n-copy>Track Height (px):</label>
                                <input type="number" id="variantsHeight" class="form-input" min="50" max="300" value="${settings.height || 80}">
                                <div class="help-text" data-i18n-copy>Total height of the variants track container.</div>
                            </div>
                            <div class="form-group">
                                <label for="variantsElementHeight" data-i18n-copy>Variant Element Height (px):</label>
                                <input type="number" id="variantsElementHeight" class="form-input" min="8" max="30" value="${settings.elementHeight || 12}">
                                <div class="help-text" data-i18n-copy>Height of individual variant bars.</div>
                            </div>
                            <div class="form-group">
                                <label for="variantsRowSpacing" data-i18n-copy>Row Spacing (px):</label>
                                <input type="number" id="variantsRowSpacing" class="form-input" min="2" max="20" value="${settings.rowSpacing || 8}">
                                <div class="help-text" data-i18n-copy>Vertical spacing between variant rows.</div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Filtering Options</h4>
                            <div class="form-group">
                                <label for="variantsMinQuality" data-i18n-copy>Minimum Quality Score:</label>
                                <input type="number" id="variantsMinQuality" class="form-input" min="0" max="1000" value="${settings.minQuality || 0}">
                                <div class="help-text" data-i18n-copy>Filter out variants with quality score below this value. Set to 0 to show all variants.</div>
                            </div>
                            <div class="form-group">
                                <label for="variantsMaxDisplayCount" data-i18n-copy>Maximum Display Count:</label>
                                <input type="number" id="variantsMaxDisplayCount" class="form-input" min="10" max="1000" value="${settings.maxDisplayCount || 200}">
                                <div class="help-text" data-i18n-copy>Maximum number of variants to display. Higher values may impact performance.</div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Label Options</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="variantsShowLabels" ${settings.showLabels !== false ? 'checked' : ''}>
                                    Show Variant Labels
                                </label>
                                <div class="help-text" data-i18n-copy>Display variant IDs or gene names above variants when space permits.</div>
                            </div>
                            <div class="form-group">
                                <label for="variantsLabelFontSize" data-i18n-copy>Label Font Size (px):</label>
                                <input type="number" id="variantsLabelFontSize" class="form-input" min="8" max="16" value="${settings.labelFontSize || 10}">
                            </div>
                        </div>
                    </div>

                    <!-- COLORS TAB -->
                    <div class="tab-content" id="variants-colors-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Color Scheme</h4>
                            <div class="form-group">
                                <label for="variantsColorMode" data-i18n-copy>Color by:</label>
                                <select id="variantsColorMode" class="form-select">
                                    <option value="type" ${settings.colorMode === 'type' || !settings.colorMode ? 'selected' : ''} data-i18n-copy>Variant Type</option>
                                    <option value="impact" ${settings.colorMode === 'impact' ? 'selected' : ''} data-i18n-copy>Impact Severity</option>
                                    <option value="quality" ${settings.colorMode === 'quality' ? 'selected' : ''} data-i18n-copy>Quality Score</option>
                                    <option value="custom" ${settings.colorMode === 'custom' ? 'selected' : ''} data-i18n-copy>Custom Color</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Choose how variants are colored. Type: SNP/INDEL/SV. Impact: HIGH/MODERATE/LOW. Quality: Based on VCF quality score.</div>
                            </div>
                            <div id="customColorGroup" style="display: ${settings.colorMode === 'custom' ? 'block' : 'none'};">
                                <div class="form-group">
                                    <label for="variantsCustomColor" data-i18n-copy>Custom Variant Color:</label>
                                    <input type="color" id="variantsCustomColor" value="${settings.customColor || '#e74c3c'}">
                                    <div class="help-text" data-i18n-copy>Custom color for all variants when 'Custom Color' mode is selected.</div>
                                </div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Type Colors (when Color by Type)</h4>
                            <div class="form-group">
                                <label for="variantsSNPColor" data-i18n-copy>SNP Color:</label>
                                <input type="color" id="variantsSNPColor" value="${settings.snpColor || '#e74c3c'}">
                            </div>
                            <div class="form-group">
                                <label for="variantsINDELColor" data-i18n-copy>INDEL Color:</label>
                                <input type="color" id="variantsINDELColor" value="${settings.indelColor || '#3498db'}">
                            </div>
                            <div class="form-group">
                                <label for="variantsSVColor" data-i18n-copy>Structural Variant Color:</label>
                                <input type="color" id="variantsSVColor" value="${settings.svColor || '#9b59b6'}">
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Impact Colors (when Color by Impact)</h4>
                            <div class="form-group">
                                <label for="variantsHighImpactColor" data-i18n-copy>HIGH Impact:</label>
                                <input type="color" id="variantsHighImpactColor" value="${settings.highImpactColor || '#e74c3c'}">
                            </div>
                            <div class="form-group">
                                <label for="variantsModerateImpactColor" data-i18n-copy>MODERATE Impact:</label>
                                <input type="color" id="variantsModerateImpactColor" value="${settings.moderateImpactColor || '#f39c12'}">
                            </div>
                            <div class="form-group">
                                <label for="variantsLowImpactColor" data-i18n-copy>LOW Impact:</label>
                                <input type="color" id="variantsLowImpactColor" value="${settings.lowImpactColor || '#2ecc71'}">
                            </div>
                            <div class="form-group">
                                <label for="variantsModifierImpactColor" data-i18n-copy>MODIFIER Impact:</label>
                                <input type="color" id="variantsModifierImpactColor" value="${settings.modifierImpactColor || '#95a5a6'}">
                            </div>
                        </div>
                    </div>

                    <!-- MULTI-VCF TAB -->
                    <div class="tab-content" id="variants-multivcf-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Multi-VCF Options</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="variantsGroupByFile" ${settings.groupByFile ? 'checked' : ''}>
                                    Group Variants by VCF File
                                </label>
                                <div class="help-text" data-i18n-copy>When multiple VCF files are loaded, group variants by source file.</div>
                            </div>
                            <div class="form-group">
                                <label for="variantsFileSpacing" data-i18n-copy>Spacing Between Files (px):</label>
                                <input type="number" id="variantsFileSpacing" class="form-input" min="0" max="30" value="${settings.fileSpacing || 10}">
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
  }

  /**
   * Create reads track settings content
   */
  createReadsSettingsContent(settings) {
    return `
            <div class="reads-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="reads-general" data-i18n-copy>
                        <i class="fas fa-desktop"></i> Display
                    </button>
                    <button class="tab-button" data-tab="reads-coverage" data-i18n-copy>
                        <i class="fas fa-chart-area"></i> Coverage
                    </button>
                    <button class="tab-button" data-tab="reads-sequence" data-i18n-copy>
                        <i class="fas fa-dna"></i> Sequence
                    </button>
                    <button class="tab-button" data-tab="reads-advanced" data-i18n-copy>
                        <i class="fas fa-cogs"></i> Performance & Adv.
                    </button>
                </div>
                <div class="llm-provider-config">
                    <!-- DISPLAY TAB -->
                    <div class="tab-content active" id="reads-general-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Rendering Method</h4>
                            <div class="form-group">
                                <label for="readsRenderingMode" data-i18n-copy>Rendering method:</label>
                                <select id="readsRenderingMode" class="form-select">
                                    <option value="canvas" ${settings.renderingMode === 'canvas' ? 'selected' : ''} data-i18n-copy>Canvas (High Performance)</option>
                                    <option value="svg" ${settings.renderingMode === 'svg' ? 'selected' : ''} data-i18n-copy>SVG (Legacy)</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Choose rendering method. Canvas provides better performance for large datasets, while SVG maintains DOM interaction capabilities. <strong data-i18n-copy>Click Apply to apply changes.</strong></div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Read Display</h4>
                            <div class="form-group">
                                <label for="readsHeight" data-i18n-copy>Height of each read (px):</label>
                                <input type="number" id="readsHeight" class="form-input" min="2" max="30" value="${settings.readHeight || 4}">
                                <div class="help-text" data-i18n-copy>Height of individual read elements in pixels.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsSpacing" data-i18n-copy>Spacing between reads (px):</label>
                                <input type="number" id="readsSpacing" class="form-input" min="1" max="10" value="${settings.readSpacing || 2}">
                                <div class="help-text" data-i18n-copy>Vertical spacing between read rows.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsTrackHeight" data-i18n-copy>Track Height (px):</label>
                                <input type="number" id="readsTrackHeight" class="form-input" min="100" max="500" value="${settings.height || 150}">
                                <div class="help-text" data-i18n-copy>Total height of the reads track. Reads fill this height; when a region has more rows than fit, use the mouse wheel or scrollbar to scroll vertically.</div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Reference Sequence</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowReference" ${settings.showReference !== false ? 'checked' : ''}>
                                    Show reference sequence
                                </label>
                                <div class="help-text" data-i18n-copy>Display reference genome sequence between coverage and reads for comparison.</div>
                            </div>
                            <div class="form-group" id="referenceHeightGroup" style="display: ${settings.showReference !== false ? 'block' : 'none'}">
                                <label for="referenceHeight" data-i18n-copy>Reference sequence height (px):</label>
                                <input type="number" id="referenceHeight" class="form-input" min="15" max="50" value="${settings.referenceHeight || 25}">
                                <div class="help-text" data-i18n-copy>Height of the reference sequence visualization.</div>
                            </div>
                            <div class="form-group" id="referenceFontSizeGroup" style="display: ${settings.showReference !== false ? 'block' : 'none'}">
                                <label for="referenceFontSize" data-i18n-copy>Reference font size (px):</label>
                                <input type="number" id="referenceFontSize" class="form-input" min="8" max="20" value="${settings.referenceFontSize || 12}">
                                <div class="help-text" data-i18n-copy>Font size for reference sequence text.</div>
                            </div>
                            <div class="form-group" id="referenceFontFamilyGroup" style="display: ${settings.showReference !== false ? 'block' : 'none'}">
                                <label for="referenceFontFamily" data-i18n-copy>Reference font family:</label>
                                <select id="referenceFontFamily" class="form-select">
                                    <option value="monospace" ${(settings.referenceFontFamily || 'monospace') === 'monospace' ? 'selected' : ''} data-i18n-copy>Monospace</option>
                                    <option value="Courier New, monospace" ${settings.referenceFontFamily === 'Courier New, monospace' ? 'selected' : ''}>Courier New</option>
                                    <option value="Consolas, monospace" ${settings.referenceFontFamily === 'Consolas, monospace' ? 'selected' : ''}>Consolas</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Font family for reference sequence display.</div>
                            </div>
                        </div>
                    </div>

                    <!-- COVERAGE TAB -->
                    <div class="tab-content" id="reads-coverage-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Coverage Visualization</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowCoverage" ${settings.showCoverage !== false ? 'checked' : ''}>
                                    Show coverage visualization
                                </label>
                                <div class="help-text" data-i18n-copy>Display read coverage track above the reads for better depth visualization.</div>
                            </div>
                            <div class="form-group" id="coverageHeightGroup" style="display: ${settings.showCoverage !== false ? 'block' : 'none'}">
                                <label for="coverageHeight" data-i18n-copy>Coverage track height (px):</label>
                                <input type="number" id="coverageHeight" class="form-input" min="30" max="100" value="${settings.coverageHeight || 50}">
                                <div class="help-text" data-i18n-copy>Height of the coverage visualization track.</div>
                            </div>
                            <div class="form-group" id="coverageColorGroup" style="display: ${settings.showCoverage !== false ? 'block' : 'none'}">
                                <label for="coverageColor" data-i18n-copy>Coverage color:</label>
                                <input type="color" id="coverageColor" value="${settings.coverageColor || '#4a90e2'}">
                                <div class="help-text" data-i18n-copy>Color for the coverage visualization area.</div>
                            </div>
                            <div class="form-group" id="coverageStrokeColorGroup" style="display: ${settings.showCoverage !== false ? 'block' : 'none'}">
                                <label for="coverageStrokeColor" data-i18n-copy>Coverage stroke color:</label>
                                <input type="color" id="coverageStrokeColor" value="${settings.coverageStrokeColor || '#2c5aa0'}">
                                <div class="help-text" data-i18n-copy>Stroke/border color for the coverage area outline.</div>
                            </div>
                        </div>
                    </div>

                    <!-- SEQUENCE TAB -->
                    <div class="tab-content" id="reads-sequence-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Read Sequence Display</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowSequences" ${settings.showSequences !== false ? 'checked' : ''}>
                                    Show read sequences when zoomed in
                                </label>
                                <div class="help-text" data-i18n-copy>Display individual read sequences and reference sequence when the zoom level is sufficient.</div>
                            </div>
                            <div class="form-group" id="readsForceSequencesGroup" style="display: ${settings.showSequences ? 'block' : 'none'}">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsForceSequences" ${settings.forceSequences ? 'checked' : ''}>
                                    Force show sequences (ignore zoom threshold)
                                </label>
                                <div class="help-text" data-i18n-copy>Always show sequences regardless of zoom level, with automatic font sizing for optimal readability.</div>
                            </div>
                            <div class="form-group" id="readsAutoFontSizeGroup" style="display: ${settings.showSequences && settings.forceSequences ? 'block' : 'none'}">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsAutoFontSize" ${settings.autoFontSize !== false ? 'checked' : ''}>
                                    Auto-calculate font size
                                </label>
                                <div class="help-text" data-i18n-copy>Automatically calculate optimal font size based on available space and sequence density.</div>
                            </div>
                            <div class="form-group" id="readsSequenceThresholdGroup" style="display: ${settings.showSequences && !settings.forceSequences ? 'block' : 'none'}">
                                <label for="readsSequenceThreshold" data-i18n-copy>Sequence display threshold (bp/px):</label>
                                <input type="number" id="readsSequenceThreshold" class="form-input" min="0.1" max="10" step="0.1" value="${settings.sequenceThreshold || 1.0}">
                                <div class="help-text" data-i18n-copy>Maximum bases per pixel to trigger sequence display. Lower values require more zoom. Default: 1.0 bp/px.</div>
                            </div>
                            <div class="form-group" id="readsSequenceFontSizeGroup" style="display: ${settings.showSequences ? 'block' : 'none'}">
                                <label for="readsSequenceFontSize" data-i18n-copy>Sequence font size (px):</label>
                                <input type="number" id="readsSequenceFontSize" class="form-input" min="8" max="16" value="${settings.sequenceFontSize || 10}">
                                <div class="help-text" data-i18n-copy>Font size for sequence text. Smaller fonts allow more sequences to fit.</div>
                            </div>
                            <div class="form-group" id="readsSequenceHeightGroup" style="display: ${settings.showSequences ? 'block' : 'none'}">
                                <label for="readsSequenceHeight" data-i18n-copy>Sequence text height (px):</label>
                                <input type="number" id="readsSequenceHeight" class="form-input" min="10" max="30" value="${settings.sequenceHeight || 14}">
                                <div class="help-text" data-i18n-copy>Height of each sequence text line. Should be slightly larger than font size.</div>
                            </div>
                            <div class="form-group" id="readsHighlightMismatchesGroup">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsHighlightMismatches" ${settings.highlightMismatches !== false ? 'checked' : ''}>
                                    Highlight mismatches
                                </label>
                                <div class="help-text" data-i18n-copy>Highlight bases that differ from the reference sequence, at every zoom level.</div>
                            </div>
                            <div class="form-group" id="readsMismatchColorGroup" style="display: ${settings.highlightMismatches !== false ? 'block' : 'none'}">
                                <label for="readsMismatchColor" data-i18n-copy>Mismatch highlight color:</label>
                                <input type="color" id="readsMismatchColor" value="${settings.mismatchColor || '#ff6b6b'}">
                                <div class="help-text" data-i18n-copy>Color used to highlight mismatched bases.</div>
                            </div>
                        </div>
                    </div>

                    <!-- PERFORMANCE & ADVANCED TAB -->
                    <div class="tab-content" id="reads-advanced-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Read Sampling (Performance)</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsEnableSampling" ${settings.enableSampling !== false ? 'checked' : ''}>
                                    Enable read sampling for large datasets
                                </label>
                                <div class="help-text" data-i18n-copy>Automatically sample reads when the number exceeds the threshold to improve performance.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsSamplingThreshold" data-i18n-copy>Sampling threshold:</label>
                                <input type="number" id="readsSamplingThreshold" class="form-input" min="1000" max="100000" step="1000" value="${settings.samplingThreshold || 10000}">
                                <div class="help-text" data-i18n-copy>Number of reads above which sampling will be applied. Default: 10,000 reads.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsSamplingMode" data-i18n-copy>Sampling mode:</label>
                                <select id="readsSamplingMode" class="form-select">
                                    <option value="percentage" ${(settings.samplingMode || 'percentage') === 'percentage' ? 'selected' : ''} data-i18n-copy>Percentage-based</option>
                                    <option value="fixed" ${settings.samplingMode === 'fixed' ? 'selected' : ''} data-i18n-copy>Fixed count</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Choose whether to sample by percentage or fixed number of reads.</div>
                            </div>
                            <div class="form-group" id="readsSamplingPercentageGroup" style="display: ${(settings.samplingMode || 'percentage') === 'percentage' ? 'block' : 'none'}">
                                <label for="readsSamplingPercentage" data-i18n-copy>Sampling percentage (%):</label>
                                <input type="number" id="readsSamplingPercentage" class="form-input" min="1" max="100" value="${settings.samplingPercentage || 20}">
                                <div class="help-text" data-i18n-copy>Percentage of reads to randomly sample when threshold is exceeded. Default: 20%.</div>
                            </div>
                            <div class="form-group" id="readsSamplingCountGroup" style="display: ${settings.samplingMode === 'fixed' ? 'block' : 'none'}">
                                <label for="readsSamplingCount" data-i18n-copy>Maximum reads to display:</label>
                                <input type="number" id="readsSamplingCount" class="form-input" min="1000" max="50000" step="1000" value="${settings.samplingCount || 5000}">
                                <div class="help-text" data-i18n-copy>Maximum number of reads to display when sampling is active. Default: 5,000 reads.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowSamplingInfo" ${settings.showSamplingInfo !== false ? 'checked' : ''}>
                                    Show sampling information in track statistics
                                </label>
                                <div class="help-text" data-i18n-copy>Display information about sampling in the track statistics panel.</div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Colors & Styles</h4>
                            <div class="form-group">
                                <label for="readsForwardColor" data-i18n-copy>Forward reads fill color:</label>
                                <input type="color" id="readsForwardColor" value="${settings.forwardColor || '#00b894'}">
                                <div class="help-text" data-i18n-copy>Fill color for reads on the forward strand.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsReverseColor" data-i18n-copy>Reverse reads fill color:</label>
                                <input type="color" id="readsReverseColor" value="${settings.reverseColor || '#f39c12'}">
                                <div class="help-text" data-i18n-copy>Fill color for reads on the reverse strand.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsPairedColor" data-i18n-copy>Paired reads fill color:</label>
                                <input type="color" id="readsPairedColor" value="${settings.pairedColor || '#6c5ce7'}">
                                <div class="help-text" data-i18n-copy>Fill color for properly paired reads.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsBorderColor" data-i18n-copy>Border color:</label>
                                <input type="color" id="readsBorderColor" value="${settings.borderColor || '#ffffff'}">
                                <div class="help-text" data-i18n-copy>Border color for all read elements.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsBorderWidth" data-i18n-copy>Border width (px):</label>
                                <input type="number" id="readsBorderWidth" class="form-input" min="0" max="3" step="0.5" value="${settings.borderWidth || 0}">
                                <div class="help-text" data-i18n-copy>Width of the border around read elements. Set to 0 for no border.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsOpacity" data-i18n-copy>Read opacity (0-1):</label>
                                <input type="number" id="readsOpacity" class="form-input" min="0.1" max="1" step="0.1" value="${settings.opacity || 0.9}">
                                <div class="help-text" data-i18n-copy>Transparency level of read elements. 1.0 = fully opaque, 0.1 = very transparent.</div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Advanced Options</h4>

                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowQualityColors" ${settings.showQualityColors ? 'checked' : ''}>
                                    Color by mapping quality
                                </label>
                                <div class="help-text" data-i18n-copy>Color reads based on their mapping quality scores instead of strand direction.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowMutations" ${settings.showMutations ? 'checked' : ''}>
                                    Show mutations
                                </label>
                                <div class="help-text" data-i18n-copy>Display mutations as colored vertical lines on reads. Shows insertions (red), deletions (cyan), and mismatches (yellow).</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsIgnoreChromosome" ${settings.ignoreChromosome ? 'checked' : ''}>
                                    Ignore chromosome information
                                </label>
                                <div class="help-text" data-i18n-copy>Force display reads based on position only, ignoring chromosome mismatch. Useful for reads with missing or incorrect chromosome information.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsMinWidth" data-i18n-copy>Minimum read width (px):</label>
                                <input type="number" id="readsMinWidth" class="form-input" min="1" max="10" value="${settings.minWidth || 2}">
                                <div class="help-text" data-i18n-copy>Minimum width for very short reads to ensure they remain visible.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsStreamingThreshold" data-i18n-copy>Streaming threshold (MB):</label>
                                <input type="number" id="readsStreamingThreshold" class="form-input" min="10" max="1000" value="${settings.streamingThreshold || 50}">
                                <div class="help-text" data-i18n-copy>File size threshold in MB above which SAM files will be loaded using streaming mode for better memory management.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsMinMappingQuality" data-i18n-copy>Minimum mapping quality:</label>
                                <input type="number" id="readsMinMappingQuality" class="form-input" min="0" max="60" value="${settings.minMappingQuality || 0}">
                                <div class="help-text" data-i18n-copy>Minimum mapping quality (MAPQ) required for reads to be displayed. Set to 0 to show all reads regardless of quality.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowUnmapped" ${settings.showUnmapped ? 'checked' : ''}>
                                    Show unmapped reads
                                </label>
                                <div class="help-text" data-i18n-copy>Include unmapped reads in the display (reads with mapping quality 0 and unmapped flag).</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowSecondary" ${settings.showSecondary !== false ? 'checked' : ''}>
                                    Show secondary alignments
                                </label>
                                <div class="help-text" data-i18n-copy>Include secondary alignments (reads with flag 256).</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowSupplementary" ${settings.showSupplementary !== false ? 'checked' : ''}>
                                    Show supplementary alignments
                                </label>
                                <div class="help-text" data-i18n-copy>Include supplementary alignments (reads with flag 2048).</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
  }

  /**
   * Create default settings content for other tracks
   */
  createDefaultSettingsContent(trackType, settings) {
    let basicContent = '';
    let advancedContent = '';

    if (trackType === 'blast') {
      basicContent = `
                <div class="settings-section">
                    <h4 data-i18n-copy>BLAST Track Settings</h4>
                    <div class="form-group">
                        <label for="blastTrackHeight" data-i18n-copy>Track Height (px):</label>
                        <input type="number" id="blastTrackHeight" class="form-input" min="50" max="300" value="${settings.height || 120}">
                    </div>
                    <div class="form-group">
                        <label for="blastShowRuler" data-i18n-copy>
                            <input type="checkbox" id="blastShowRuler" ${settings.showRuler ? 'checked' : ''}>
                            Show Track Ruler
                        </label>
                    </div>
                </div>
            `;
      advancedContent = `
                <div class="settings-section">
                    <h4 data-i18n-copy>BLAST Result Configuration</h4>
                    <div class="form-group">
                        <label for="blastResultHeight" data-i18n-copy>Result Height (px):</label>
                        <input type="number" id="blastResultHeight" class="form-input" min="8" max="30" value="${settings.resultHeight || 12}">
                    </div>
                    <div class="form-group">
                        <label for="blastResultSpacing" data-i18n-copy>Result Spacing (px):</label>
                        <input type="number" id="blastResultSpacing" class="form-input" min="5" max="30" value="${settings.resultSpacing || 14}">
                    </div>
                </div>
            `;
    } else {
      basicContent = `
                <div class="settings-section">
                    <h4 data-i18n-copy>Basic Settings</h4>
                    <div class="form-group">
                        <label for="defaultTrackHeight" data-i18n-copy>Track Height (px):</label>
                        <input type="number" id="defaultTrackHeight" class="form-input" min="50" max="300" value="${settings.height || 80}">
                    </div>
                </div>
            `;
      advancedContent = `
                <div class="settings-section">
                    <h4 data-i18n-copy>Advanced Options</h4>
                    <p>More settings for ${trackType} track can be added here.</p>
                </div>
            `;
    }

    return `
            <div class="default-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="default-basic" data-i18n-copy>
                        <i class="fas fa-cog"></i> Basic
                    </button>
                    <button class="tab-button" data-tab="default-advanced" data-i18n-copy>
                        <i class="fas fa-sliders-h"></i> Advanced
                    </button>
                </div>
                
                <div class="llm-provider-config">
                    <!-- BASIC TAB -->
                    <div class="tab-content active" id="default-basic-tab">
                        ${basicContent}
                    </div>
                    
                    <!-- ADVANCED TAB -->
                    <div class="tab-content" id="default-advanced-tab">
                        ${advancedContent}
                    </div>
                </div>
            </div>
        `;
  }

  /**
   * Get current settings for a track
   */
  /**
   * Build the instance-level settings key.
   * Format: 'trackType' (no fileId) or 'trackType::fileId' (with fileId).
   */
  _instanceSettingsKey(trackType, fileId = null) {
    return fileId ? `${trackType}::${fileId}` : trackType;
  }

  getTrackSettings(trackType, fileId = null) {
    const instanceKey = this._instanceSettingsKey(trackType, fileId);

    if (!this.trackSettings) {
      this.trackSettings = {};
    }

    // First check if we have instance-level saved settings
    if (fileId && this.trackSettings[instanceKey]) {
      // Merge type-level defaults with instance overrides
      const typeDefaults = this.trackSettings[trackType] || this._getCachedDefaultTrackSettingsWithFallback(trackType);
      return { ...typeDefaults, ...this.trackSettings[instanceKey] };
    }

    // Then check if we have type-level saved settings from applySettingsToTrack
    if (this.trackSettings[trackType]) {
      return this.trackSettings[trackType];
    }

    // Get settings from ConfigManager or default values
    return this._getCachedDefaultTrackSettingsWithFallback(trackType);
  }

  _getCachedDefaultTrackSettingsWithFallback(trackType) {
    const settings = this._getDefaultTrackSettingsWithFallback(trackType);
    this.trackSettings[trackType] = settings;
    return settings;
  }

  clearTrackSettingsCache(trackType = null, fileId = null) {
    if (!this.trackSettings) {
      return;
    }

    if (!trackType) {
      this.trackSettings = {};
      return;
    }

    const instanceKey = this._instanceSettingsKey(trackType, fileId);
    delete this.trackSettings[instanceKey];

    if (!fileId) {
      Object.keys(this.trackSettings)
        .filter(key => key.startsWith(`${trackType}::`))
        .forEach(key => delete this.trackSettings[key]);
    }
  }

  /**
   * Get default track settings (inline definition)
   */
  _getDefaultTrackSettings(trackType) {
    const defaultSettings = {
      genes: {
        maxRows: 6,
        showOperonsSameRow: false,
        height: 120, // Default track height
        geneHeight: 24, // Updated default to 24px as requested
        displayType: 'standard',
        fontSize: 24, // Updated default to 24px as requested
        geneNameColor: '#333333', // Default gene name color
        fontFamily: 'Arial, sans-serif',
        layoutMode: 'packed', // 'packed' | 'singleRow' | 'groupByType'
        highlightEffect: 'pulse', // 'pulse', 'border', 'both'
        autoHighlightSequence: true, // Auto-highlight sequence region when gene is selected
        autoScrollBottomSequenceOnGeneSelect: true,
        bottomSequenceScrollMode: 'instant',
        showSequence: false, // Show reference sequence
        sequenceHeight: 25, // Height of reference sequence display
        renderingMode: 'svg', // 'svg' or 'canvas'
        circularMode: false, // Circular browsing mode for wraparound navigation
        wheelZoomSensitivity: 0.1, // Mouse wheel zoom sensitivity
        overrideGlobalZoom: false, // Override global zoom settings
        maxBorderWidth: 1, // Maximum border width for gene elements
      },

      sequence: {
        visible: true,
        height: 60,
        panelHeight: 250,
        displayMode: 'letters',
        showCoordinates: true,
        fontSize: 12,
        renderingMode: 'canvas', // Default rendering mode for sequence track
        showProteinSequence: false,
        showPrimers: false,
        showComplementary: false,
        copyFormat: 'clean',
        lineHeight: 28, // Vertical height of each sequence line (px)
        lineSpacing: 8, // Vertical gap between sequence lines (px)
        showStartMarkers: false,
        arrowSize: 12,
      },
      sequenceLine: {
        fontSize: 14,
        fontFamily: 'Courier New, monospace',
        maxHeight: 50,
        adaptiveHeight: true,
        showProteinTranslation: false,
        proteinTranslationMode: 'all_frames',
        proteinFramesToShow: [1, 2, 3],
        proteinFontSize: 12,
      },
      gc: {
        contentColor: '#3b82f6',
        skewPositiveColor: '#10b981',
        skewNegativeColor: '#ef4444',
        lineWidth: 2,
        height: 140,
      },
      variants: {
        height: 80,
        elementHeight: 12,
        rowSpacing: 8,
        colorMode: 'type', // 'type', 'impact', 'quality', 'custom'
        customColor: '#e74c3c',
        // Type colors
        snpColor: '#e74c3c',
        indelColor: '#3498db',
        svColor: '#9b59b6',
        // Impact colors
        highImpactColor: '#e74c3c',
        moderateImpactColor: '#f39c12',
        lowImpactColor: '#2ecc71',
        modifierImpactColor: '#95a5a6',
        // Filtering
        minQuality: 0,
        maxDisplayCount: 200,
        // Labels
        showLabels: true,
        labelFontSize: 10,
        // Multi-VCF
        groupByFile: false,
        fileSpacing: 10,
      },
      primers: {
        maxRows: 3,
        showOperonsSameRow: false,
        height: 80,
        geneHeight: 10,
        // Width in px below which an oligo arrow stops being drawn to scale.
        // See TrackRenderer.PRIMER_TRACK_STYLE for the rest of the geometry.
        minGlyphWidth: 8,
        showLabels: true,
        showPredicted: true,
        showAmplicons: true,
        displayType: 'standard',
        fontSize: 11,
        geneNameColor: '#4a044e',
        fontFamily: 'Arial, sans-serif',
        layoutMode: 'packed',
        highlightEffect: 'border',
        autoHighlightSequence: false,
        showSequence: false,
        sequenceHeight: 20,
        renderingMode: 'svg',
        circularMode: false,
        wheelZoomSensitivity: 0.1,
        overrideGlobalZoom: false,
        maxBorderWidth: 1,
      },
      reads: {
        readHeight: 4,
        readSpacing: 2,
        forwardColor: '#00b894',
        reverseColor: '#f39c12',
        pairedColor: '#6c5ce7',
        borderColor: '#ffffff',
        borderWidth: 0,
        opacity: 0.9,
        showQualityColors: false,
        ignoreChromosome: false,
        minWidth: 2,
        height: 150,
        streamingThreshold: 50,
        minMappingQuality: 0,
        showUnmapped: false,
        showSecondary: true,
        showSupplementary: true,
        // Sampling settings
        enableSampling: true,
        samplingThreshold: 10000,
        samplingMode: 'percentage',
        samplingPercentage: 20,
        samplingCount: 5000,
        showSamplingInfo: true,
        // Rendering method (use Canvas by default for better performance)
        renderingMode: 'canvas',
        // Coverage visualization settings
        showCoverage: true,
        coverageHeight: 50,
        coverageColor: '#4a90e2',
        coverageStrokeColor: '#2c5aa0',
        // Main aligned-read rectangles (independent of coverage/reference)
        showReads: true,
        // Reference sequence settings
        showReference: true,
        referenceHeight: 25,
        referenceFontSize: 12,
        referenceFontFamily: 'monospace',
        // Sequence display settings
        showSequences: true,
        forceSequences: false,
        autoFontSize: true,
        sequenceThreshold: 1.0,
        sequenceFontSize: 6,
        sequenceHeight: 6,
        highlightMismatches: true,
        mismatchColor: '#ff6b6b',
        sequenceFontFamily: 'monospace',
      },
      blast: {
        // Rendering method
        renderingMode: 'svg',
        // Track settings
        height: 120,
        // Ruler settings - default to false to hide ruler
        showRuler: false,
        // Blast result settings
        resultHeight: 12,
        resultSpacing: 14,
        startYPosition: 40, // Start rendering results below the 35px ruler
      },
      actions: {
        actionHeight: 10, // Height of each action element in pixels
        rowSpacing: 2, // Spacing between action rows
        topPadding: 5, // Top padding for action track
        bottomPadding: 5, // Bottom padding for action track
        height: 120, // Total track height
        fontSize: 10, // Font size for action text
        fontFamily: 'Arial, sans-serif',
      },
    };

    return defaultSettings[trackType] || {};
  }

  /**
   * Get default track settings with ConfigManager/localStorage fallback.
   * This is the full resolution chain: defaults → persisted → merged.
   * Used by getTrackSettings when no in-memory settings exist.
   */
  _getDefaultTrackSettingsWithFallback(trackType) {
    const defaultSettings = this._getDefaultTrackSettings(trackType);

    // Try to get saved settings from ConfigManager or localStorage
    let savedSettings = {};
    if (this.genomeBrowser.configManager) {
      savedSettings = this.genomeBrowser.configManager.get(`tracks.${trackType}.settings`) || {};
    } else {
      const stored = localStorage.getItem(`trackSettings_${trackType}`);
      if (stored) {
        try {
          savedSettings = JSON.parse(stored);
        } catch (e) {
          console.warn('Failed to parse saved track settings:', e);
        }
      }
    }

    return { ...defaultSettings, ...savedSettings };
  }

  /**
   * Apply track settings
   */
  applyTrackSettings() {
    console.log('🔧 [DEBUG] applyTrackSettings called');
    const modal = document.getElementById('trackSettingsModal');
    const trackType = modal.dataset.trackType;

    console.log('🔧 [DEBUG] Track type:', trackType);
    if (!trackType) {
      console.error('🔧 [DEBUG] No track type found!');
      return;
    }

    const fileId = modal.dataset.fileId || null;
    console.log('🔧 [DEBUG] File ID:', fileId);

    const settings = this.collectSettingsFromModal(trackType, modal);
    console.log('🔧 [DEBUG] Collected settings:', settings);
    console.log('🔧 [DEBUG] renderingMode in settings:', settings.renderingMode);

    if (trackType === 'genes' && this.genomeBrowser.navigationManager) {
      this.genomeBrowser.navigationManager.setCircularMode(Boolean(settings.circularMode));
    }

    this.saveTrackSettings(trackType, settings, fileId);

    // Apply settings immediately
    this.applySettingsToTrack(trackType, settings, fileId);

    // Close modal
    modal.classList.remove('show');
  }

  /**
   * Open the Feature Glyph Legend modal.
   * The legend itself lives in tracks/FeatureGlyphLegend.js so it can draw its
   * previews with the same renderers and settings this track uses.
   */
  openFeatureGlyphLegend() {
    FeatureGlyphLegend.open(this);
  }

  /**
   * Collect settings from modal inputs
   */
  collectSettingsFromModal(trackType, modal) {
    const settings = {};

    switch (trackType) {
      case 'genes': {
        const renderingModeElement = modal.querySelector('#genesRenderingMode');
        const maxRowsElement = modal.querySelector('#genesMaxRows');
        const showOperonsElement = modal.querySelector('#genesShowOperonsSameRow');
        const heightElement = modal.querySelector('#genesTrackHeight');
        const geneHeightElement = modal.querySelector('#genesGeneHeight');
        const fontSizeElement = modal.querySelector('#genesFontSize');
        const geneNameColorElement = modal.querySelector('#genesGeneNameColor');
        const fontFamilyElement = modal.querySelector('#genesFontFamily');
        const layoutModeElement = modal.querySelector('#genesLayoutMode');
        const wheelZoomSensitivityElement = modal.querySelector('#genesWheelZoomSensitivity');
        const overrideGlobalZoomElement = modal.querySelector('#genesOverrideGlobalZoom');
        const showSequenceElement = modal.querySelector('#genesShowSequence');
        const sequenceHeightElement = modal.querySelector('#genesSequenceHeight');
        const highlightEffectElement = modal.querySelector('#genesHighlightEffect');
        const autoHighlightSequenceElement = modal.querySelector('#genesAutoHighlightSequence');
        const sequenceNavigationElement = modal.querySelector('#genesBottomSequenceNavigation');

        console.log('Form elements found:', {
          renderingModeElement: !!renderingModeElement,
          maxRowsElement: !!maxRowsElement,
          showOperonsElement: !!showOperonsElement,
          heightElement: !!heightElement,
          geneHeightElement: !!geneHeightElement,
          fontSizeElement: !!fontSizeElement,
          fontFamilyElement: !!fontFamilyElement,
          layoutModeElement: !!layoutModeElement,
          wheelZoomSensitivityElement: !!wheelZoomSensitivityElement,
          overrideGlobalZoomElement: !!overrideGlobalZoomElement,
        });

        settings.renderingMode = renderingModeElement?.value || 'svg';
        settings.maxRows = parseInt(maxRowsElement?.value) || 6;
        settings.showOperonsSameRow = showOperonsElement?.checked || false;
        settings.height = parseInt(heightElement?.value) || 120;
        settings.geneHeight = parseInt(geneHeightElement?.value) || 12;
        settings.geneHeight = parseInt(geneHeightElement?.value) || 12;
        settings.fontSize = parseInt(fontSizeElement?.value) || 11;
        settings.geneNameColor = geneNameColorElement?.value || '#333333';
        settings.fontFamily = fontFamilyElement?.value || 'Arial, sans-serif';
        settings.layoutMode = this.normalizeLayoutMode(layoutModeElement?.value);
        settings.wheelZoomSensitivity = parseFloat(wheelZoomSensitivityElement?.value) || 0.1;
        settings.overrideGlobalZoom = overrideGlobalZoomElement?.checked || false;
        settings.showSequence = showSequenceElement?.checked || false; // Default to false (hidden)
        settings.sequenceHeight = parseInt(sequenceHeightElement?.value) || 25;
        settings.highlightEffect = highlightEffectElement?.value || 'pulse';
        settings.autoHighlightSequence = autoHighlightSequenceElement?.checked !== false;
        settings.autoScrollBottomSequenceOnGeneSelect = sequenceNavigationElement?.value !== 'off';
        settings.bottomSequenceScrollMode =
          sequenceNavigationElement?.value === 'smooth-nearby' ? 'smooth-nearby' : 'instant';

        const maxBorderWidthElement = modal.querySelector('#genesMaxBorderWidth');
        settings.maxBorderWidth = parseFloat(maxBorderWidthElement?.value) || 1;

        const circularModeElement = modal.querySelector('#genesCircularMode');
        settings.circularMode = circularModeElement?.checked || false;

        console.log('Collected gene settings from form:', settings);
        break;
      }

      case 'gc':
        settings.contentColor = modal.querySelector('#gcContentColor').value;
        settings.skewPositiveColor = modal.querySelector('#gcSkewPositiveColor').value;
        settings.skewNegativeColor = modal.querySelector('#gcSkewNegativeColor').value;
        settings.lineWidth = parseFloat(modal.querySelector('#gcLineWidth').value) || 2;
        settings.height = parseInt(modal.querySelector('#gcTrackHeight').value) || 140;
        break;

      case 'reads': {
        // Rendering method settings
        const renderingModeSelect = modal.querySelector('#readsRenderingMode');
        settings.renderingMode = renderingModeSelect ? renderingModeSelect.value : 'canvas';

        // Coverage settings
        settings.showCoverage = modal.querySelector('#readsShowCoverage').checked;
        settings.coverageHeight = parseInt(modal.querySelector('#coverageHeight').value) || 50;
        settings.coverageColor = modal.querySelector('#coverageColor').value || '#4a90e2';
        settings.coverageStrokeColor = modal.querySelector('#coverageStrokeColor')?.value || '#2c5aa0';

        // Reference sequence settings
        settings.showReference = modal.querySelector('#readsShowReference').checked;
        settings.referenceFontSize = parseInt(modal.querySelector('#referenceFontSize')?.value) || 12;
        settings.referenceFontFamily = modal.querySelector('#referenceFontFamily')?.value || 'monospace';
        console.log(
          `🔍 [collectSettingsFromModal] Collected showReference: ${settings.showReference} from checkbox checked: ${modal.querySelector('#readsShowReference').checked}`
        );
        settings.referenceHeight = parseInt(modal.querySelector('#referenceHeight').value) || 25;

        settings.readHeight = parseInt(modal.querySelector('#readsHeight').value) || 4;
        settings.readSpacing = parseInt(modal.querySelector('#readsSpacing').value) || 2;
        settings.forwardColor = modal.querySelector('#readsForwardColor').value;
        settings.reverseColor = modal.querySelector('#readsReverseColor').value;
        settings.pairedColor = modal.querySelector('#readsPairedColor').value;
        settings.borderColor = modal.querySelector('#readsBorderColor').value;
        settings.borderWidth = parseFloat(modal.querySelector('#readsBorderWidth').value) || 0;
        settings.opacity = parseFloat(modal.querySelector('#readsOpacity').value) || 0.9;
        settings.showQualityColors = modal.querySelector('#readsShowQualityColors').checked;
        settings.showMutations = modal.querySelector('#readsShowMutations').checked;
        settings.ignoreChromosome = modal.querySelector('#readsIgnoreChromosome').checked;
        settings.minWidth = parseInt(modal.querySelector('#readsMinWidth').value) || 2;
        settings.streamingThreshold = parseInt(modal.querySelector('#readsStreamingThreshold').value) || 50;
        settings.minMappingQuality = parseInt(modal.querySelector('#readsMinMappingQuality').value) || 0;
        settings.showUnmapped = modal.querySelector('#readsShowUnmapped').checked;
        settings.showSecondary = modal.querySelector('#readsShowSecondary').checked;
        settings.showSupplementary = modal.querySelector('#readsShowSupplementary').checked;
        settings.height = parseInt(modal.querySelector('#readsTrackHeight').value) || 150;
        // Sampling settings (with validation/clamping)
        settings.enableSampling = modal.querySelector('#readsEnableSampling').checked;
        settings.samplingThreshold = Math.min(
          100000,
          Math.max(1000, parseInt(modal.querySelector('#readsSamplingThreshold').value) || 10000)
        );
        settings.samplingMode = modal.querySelector('#readsSamplingMode').value || 'percentage';
        settings.samplingPercentage = Math.min(
          100,
          Math.max(1, parseInt(modal.querySelector('#readsSamplingPercentage').value) || 20)
        );
        settings.samplingCount = Math.min(
          50000,
          Math.max(1000, parseInt(modal.querySelector('#readsSamplingCount').value) || 5000)
        );
        settings.showSamplingInfo = modal.querySelector('#readsShowSamplingInfo').checked;

        // Sequence display settings
        settings.showSequences = modal.querySelector('#readsShowSequences').checked;
        settings.forceSequences = modal.querySelector('#readsForceSequences').checked;
        settings.autoFontSize = modal.querySelector('#readsAutoFontSize').checked;
        settings.sequenceThreshold = parseFloat(modal.querySelector('#readsSequenceThreshold').value) || 1.0;
        settings.sequenceFontSize = parseInt(modal.querySelector('#readsSequenceFontSize').value) || 10;
        settings.sequenceHeight = parseInt(modal.querySelector('#readsSequenceHeight').value) || 14;
        settings.highlightMismatches = modal.querySelector('#readsHighlightMismatches').checked;
        settings.mismatchColor = modal.querySelector('#readsMismatchColor').value;
        break;
      }

      case 'sequence': {
        // View Mode settings (traditional sequence view)
        {
          const currentSequenceSettings = this.getTrackSettings('sequence') || {};
          if (Number.isFinite(Number(currentSequenceSettings.panelHeight))) {
            settings.panelHeight = Number(currentSequenceSettings.panelHeight);
          }
        }

        const showIndicatorsEl = modal.querySelector('#sequenceShowIndicators');
        if (showIndicatorsEl) settings.showIndicators = showIndicatorsEl.checked;

        const showProteinSequenceEl = modal.querySelector('#sequenceShowProteinSequence');
        if (showProteinSequenceEl) settings.showProteinSequence = showProteinSequenceEl.checked;

        const showPrimersEl = modal.querySelector('#sequenceShowPrimers');
        if (showPrimersEl) settings.showPrimers = showPrimersEl.checked;

        const copyFormatEl = modal.querySelector('#sequenceCopyFormat');
        if (copyFormatEl) settings.copyFormat = copyFormatEl.value === 'fasta' ? 'fasta' : 'clean';

        const lineHeightEl = modal.querySelector('#sequenceLineHeight');
        if (lineHeightEl) settings.lineHeight = parseInt(lineHeightEl.value) || 28;

        const lineSpacingEl = modal.querySelector('#sequenceLineSpacing');
        if (lineSpacingEl) {
          const parsedSpacing = parseInt(lineSpacingEl.value);
          settings.lineSpacing = Number.isFinite(parsedSpacing) ? parsedSpacing : 8;
        }

        const indicatorHeightEl = modal.querySelector('#sequenceIndicatorHeight');
        if (indicatorHeightEl) settings.indicatorHeight = parseInt(indicatorHeightEl.value) || 8;

        const indicatorOpacityEl = modal.querySelector('#sequenceIndicatorOpacity');
        if (indicatorOpacityEl) settings.indicatorOpacity = parseFloat(indicatorOpacityEl.value) || 0.7;

        const showStartMarkersEl = modal.querySelector('#sequenceShowStartMarkers');
        if (showStartMarkersEl) settings.showStartMarkers = showStartMarkersEl.checked;

        const showEndArrowsEl = modal.querySelector('#sequenceShowEndArrows');
        if (showEndArrowsEl) settings.showEndArrows = showEndArrowsEl.checked;

        const startMarkerWidthEl = modal.querySelector('#sequenceStartMarkerWidth');
        if (startMarkerWidthEl) settings.startMarkerWidth = parseFloat(startMarkerWidthEl.value) || 3;

        const startMarkerHeightEl = modal.querySelector('#sequenceStartMarkerHeight');
        if (startMarkerHeightEl) settings.startMarkerHeight = parseInt(startMarkerHeightEl.value) || 85;

        const arrowSizeEl = modal.querySelector('#sequenceArrowSize');
        if (arrowSizeEl) settings.arrowSize = parseInt(arrowSizeEl.value) || 12;

        const arrowHeightEl = modal.querySelector('#sequenceArrowHeight');
        if (arrowHeightEl) settings.arrowHeight = parseInt(arrowHeightEl.value) || 85;

        const showCDSEl = modal.querySelector('#sequenceShowCDS');
        if (showCDSEl) settings.showCDS = showCDSEl.checked;

        const showRNAEl = modal.querySelector('#sequenceShowRNA');
        if (showRNAEl) settings.showRNA = showRNAEl.checked;

        const showPromoterEl = modal.querySelector('#sequenceShowPromoter');
        if (showPromoterEl) settings.showPromoter = showPromoterEl.checked;

        const showTerminatorEl = modal.querySelector('#sequenceShowTerminator');
        if (showTerminatorEl) settings.showTerminator = showTerminatorEl.checked;

        const showRegulatoryEl = modal.querySelector('#sequenceShowRegulatory');
        if (showRegulatoryEl) settings.showRegulatory = showRegulatoryEl.checked;

        const showTooltipsEl = modal.querySelector('#sequenceShowTooltips');
        if (showTooltipsEl) settings.showTooltips = showTooltipsEl.checked;

        const showHoverEffectsEl = modal.querySelector('#sequenceShowHoverEffects');
        if (showHoverEffectsEl) settings.showHoverEffects = showHoverEffectsEl.checked;

        // Cursor Settings
        const cursorColorEl = modal.querySelector('#sequenceCursorColor');
        if (cursorColorEl) settings.cursorColor = cursorColorEl.value;

        // Position & Size Corrections
        const horizontalOffsetEl = modal.querySelector('#sequenceHorizontalOffset');
        if (horizontalOffsetEl) settings.horizontalOffset = parseFloat(horizontalOffsetEl.value) || 0;

        const verticalOffsetEl = modal.querySelector('#sequenceVerticalOffset');
        if (verticalOffsetEl) settings.verticalOffset = parseFloat(verticalOffsetEl.value) || 0;

        const heightCorrectionEl = modal.querySelector('#sequenceHeightCorrection');
        if (heightCorrectionEl) settings.heightCorrection = parseInt(heightCorrectionEl.value) || 100;

        const widthCorrectionEl = modal.querySelector('#sequenceWidthCorrection');
        if (widthCorrectionEl) settings.widthCorrection = parseInt(widthCorrectionEl.value) || 100;

        // DNA Base Colors (View Mode)
        const colorModeEl = modal.querySelector('#sequenceColorMode');
        if (colorModeEl) settings.colorMode = colorModeEl.value;

        const uniformColorEl = modal.querySelector('#sequenceUniformColor');
        if (uniformColorEl) settings.uniformColor = uniformColorEl.value;

        const intergenicColorEl = modal.querySelector('#sequenceIntergenicColor');
        if (intergenicColorEl) settings.intergenicColor = intergenicColorEl.value;

        const geneColorOpacityEl = modal.querySelector('#sequenceGeneColorOpacity');
        if (geneColorOpacityEl) settings.geneColorOpacity = parseFloat(geneColorOpacityEl.value) || 0.8;

        const colorAEl = modal.querySelector('#sequenceColorA');
        if (colorAEl) settings.colorA = colorAEl.value;

        const colorTEl = modal.querySelector('#sequenceColorT');
        if (colorTEl) settings.colorT = colorTEl.value;

        const colorGEl = modal.querySelector('#sequenceColorG');
        if (colorGEl) settings.colorG = colorGEl.value;

        const colorCEl = modal.querySelector('#sequenceColorC');
        if (colorCEl) settings.colorC = colorCEl.value;

        const colorNEl = modal.querySelector('#sequenceColorN');
        if (colorNEl) settings.colorN = colorNEl.value;

        // Edit Mode settings removed - only using view mode
        break;
      }

      case 'wigTracks': {
        // Collect track spacing
        const trackSpacingEl = modal.querySelector('#wigTrackSpacing');
        if (trackSpacingEl) {
          settings.trackSpacing = parseInt(trackSpacingEl.value) || 5;
        }

        // Collect individual track heights
        const heightInputs = modal.querySelectorAll('.wig-track-height-input');
        if (heightInputs.length > 0) {
          settings.trackHeights = {};
          heightInputs.forEach(input => {
            const trackName = input.dataset.trackName;
            const height = parseInt(input.value) || 30;
            settings.trackHeights[trackName] = height;
          });
        }

        // Collect default track height if no tracks are present
        const defaultHeightEl = modal.querySelector('#wigDefaultTrackHeight');
        if (defaultHeightEl) {
          settings.defaultTrackHeight = parseInt(defaultHeightEl.value) || 30;
        }
        break;
      }

      case 'sequenceLine': {
        // Basic display settings
        settings.fontSize = parseInt(modal.querySelector('#sequenceLineFontSize').value) || 14;
        settings.fontFamily = modal.querySelector('#sequenceLineFontFamily').value || 'Courier New, monospace';

        // Protein translation settings
        settings.showProteinTranslation = modal.querySelector('#sequenceLineShowProteinTranslation').checked;
        settings.proteinTranslationMode =
          modal.querySelector('#sequenceLineProteinTranslationMode').value || 'all_frames';

        // Reading frames selection
        const frame1 = modal.querySelector('#sequenceLineFrame1').checked;
        const frame2 = modal.querySelector('#sequenceLineFrame2').checked;
        const frame3 = modal.querySelector('#sequenceLineFrame3').checked;
        settings.proteinFramesToShow = [];
        if (frame1) settings.proteinFramesToShow.push(1);
        if (frame2) settings.proteinFramesToShow.push(2);
        if (frame3) settings.proteinFramesToShow.push(3);

        settings.proteinFontSize = parseInt(modal.querySelector('#sequenceLineProteinFontSize').value) || 12;

        // Height settings
        settings.maxHeight = parseInt(modal.querySelector('#sequenceLineMaxHeight').value) || 50;
        settings.adaptiveHeight = modal.querySelector('#sequenceLineAdaptiveHeight').checked;
        break;
      }

      case 'blast':
        // BLAST-specific settings collection
        settings.height = parseInt(modal.querySelector('#blastTrackHeight').value) || 120;
        settings.showRuler = modal.querySelector('#blastShowRuler').checked;
        settings.resultHeight = parseInt(modal.querySelector('#blastResultHeight').value) || 12;
        settings.resultSpacing = parseInt(modal.querySelector('#blastResultSpacing').value) || 14;
        break;

      case 'actions':
        // Actions track settings collection
        settings.height = parseInt(modal.querySelector('#actionsTrackHeight')?.value) || 120;
        settings.actionHeight = parseInt(modal.querySelector('#actionsActionHeight')?.value) || 10;
        settings.rowSpacing = parseInt(modal.querySelector('#actionsRowSpacing')?.value) || 2;
        settings.topPadding = parseInt(modal.querySelector('#actionsTopPadding')?.value) || 5;
        settings.bottomPadding = parseInt(modal.querySelector('#actionsBottomPadding')?.value) || 5;
        settings.fontSize = parseInt(modal.querySelector('#actionsFontSize')?.value) || 10;
        settings.fontFamily = modal.querySelector('#actionsFontFamily')?.value || 'Arial, sans-serif';
        break;

      case 'primers':
        Object.assign(settings, PrimerTrackSettingsPanel.collect(this, modal));
        break;

      case 'variants':
        // Display options
        settings.height = parseInt(modal.querySelector('#variantsHeight').value) || 80;
        settings.elementHeight = parseInt(modal.querySelector('#variantsElementHeight').value) || 12;
        settings.rowSpacing = parseInt(modal.querySelector('#variantsRowSpacing').value) || 8;

        // Color scheme
        settings.colorMode = modal.querySelector('#variantsColorMode').value || 'type';
        settings.customColor = modal.querySelector('#variantsCustomColor')?.value || '#e74c3c';

        // Type colors
        settings.snpColor = modal.querySelector('#variantsSNPColor').value || '#e74c3c';
        settings.indelColor = modal.querySelector('#variantsINDELColor').value || '#3498db';
        settings.svColor = modal.querySelector('#variantsSVColor').value || '#9b59b6';

        // Impact colors
        settings.highImpactColor = modal.querySelector('#variantsHighImpactColor').value || '#e74c3c';
        settings.moderateImpactColor = modal.querySelector('#variantsModerateImpactColor').value || '#f39c12';
        settings.lowImpactColor = modal.querySelector('#variantsLowImpactColor').value || '#2ecc71';
        settings.modifierImpactColor = modal.querySelector('#variantsModifierImpactColor').value || '#95a5a6';

        // Filtering options
        settings.minQuality = parseInt(modal.querySelector('#variantsMinQuality').value) || 0;
        settings.maxDisplayCount = parseInt(modal.querySelector('#variantsMaxDisplayCount').value) || 200;

        // Label options
        settings.showLabels = modal.querySelector('#variantsShowLabels').checked;
        settings.labelFontSize = parseInt(modal.querySelector('#variantsLabelFontSize').value) || 10;

        // Multi-VCF options
        settings.groupByFile = modal.querySelector('#variantsGroupByFile').checked;
        settings.fileSpacing = parseInt(modal.querySelector('#variantsFileSpacing').value) || 10;
        break;

      default: {
        // For other track types that use the default track height input
        const defaultHeightInput = modal.querySelector('#defaultTrackHeight');
        settings.height = defaultHeightInput ? parseInt(defaultHeightInput.value) : 80;
        break;
      }
    }

    return settings;
  }

  /**
   * Create settings content for sequence line track
   */
  createSequenceLineSettingsContent(settings) {
    return `
            <div class="seqline-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="seqline-display" data-i18n-copy>
                        <i class="fas fa-desktop"></i> Display
                    </button>
                    <button class="tab-button" data-tab="seqline-translation" data-i18n-copy>
                        <i class="fas fa-language"></i> Translation
                    </button>
                </div>
                
                <div class="llm-provider-config">
                    <!-- DISPLAY TAB -->
                    <div class="tab-content active" id="seqline-display-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Display Settings</h4>
                            <div class="form-group">
                                <label for="sequenceLineFontSize" data-i18n-copy>Font size (px):</label>
                                <input type="number" id="sequenceLineFontSize" class="form-input" min="10" max="20" value="${settings.fontSize || 14}">
                                <div class="help-text" data-i18n-copy>Size of the DNA sequence text.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceLineFontFamily" data-i18n-copy>Font family:</label>
                                <select id="sequenceLineFontFamily" class="form-select">
                                    <option value="Courier New, monospace" ${(settings.fontFamily || 'Courier New, monospace') === 'Courier New, monospace' ? 'selected' : ''}>Courier New</option>
                                    <option value="Monaco, monospace" ${settings.fontFamily === 'Monaco, monospace' ? 'selected' : ''}>Monaco</option>
                                    <option value="Consolas, monospace" ${settings.fontFamily === 'Consolas, monospace' ? 'selected' : ''}>Consolas</option>
                                </select>
                            </div>
                            <div class="form-group">
                                <label for="sequenceLineMaxHeight" data-i18n-copy>Maximum height (px):</label>
                                <input type="number" id="sequenceLineMaxHeight" class="form-input" min="30" max="200" value="${settings.maxHeight || 50}">
                                <div class="help-text" data-i18n-copy>Maximum height of the sequence track.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceLineAdaptiveHeight" ${settings.adaptiveHeight !== false ? 'checked' : ''}>
                                    Adaptive height based on content
                                </label>
                                <div class="help-text" data-i18n-copy>Automatically adjust height based on displayed content.</div>
                            </div>
                        </div>
                    </div>
                    
                    <!-- TRANSLATION TAB -->
                    <div class="tab-content" id="seqline-translation-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Protein Translation Settings</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceLineShowProteinTranslation" ${settings.showProteinTranslation ? 'checked' : ''}>
                                    Show protein translation sequences
                                </label>
                                <div class="help-text" data-i18n-copy>Display amino acid translations below the DNA sequence.</div>
                            </div>
                            
                            <div class="form-group" id="sequenceLineTranslationModeGroup" style="display: ${settings.showProteinTranslation ? 'block' : 'none'}">
                                <label for="sequenceLineProteinTranslationMode" data-i18n-copy>Translation mode:</label>
                                <select id="sequenceLineProteinTranslationMode" class="form-select">
                                    <option value="all_frames" ${(settings.proteinTranslationMode || 'all_frames') === 'all_frames' ? 'selected' : ''} data-i18n-copy>All frames (ignore CDS)</option>
                                    <option value="cds_only" ${settings.proteinTranslationMode === 'cds_only' ? 'selected' : ''} data-i18n-copy>CDS regions only</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Choose whether to show translation for all DNA or only CDS regions.</div>
                            </div>
                            
                            <div class="form-group" id="sequenceLineFramesGroup" style="display: ${settings.showProteinTranslation ? 'block' : 'none'}">
                                <label data-i18n-copy>Reading frames to display:</label>
                                <div class="checkbox-group">
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="sequenceLineFrame1" ${!settings.proteinFramesToShow || settings.proteinFramesToShow.includes(1) ? 'checked' : ''}>
                                        Frame 1
                                    </label>
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="sequenceLineFrame2" ${!settings.proteinFramesToShow || settings.proteinFramesToShow.includes(2) ? 'checked' : ''}>
                                        Frame 2
                                    </label>
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="sequenceLineFrame3" ${!settings.proteinFramesToShow || settings.proteinFramesToShow.includes(3) ? 'checked' : ''}>
                                        Frame 3
                                    </label>
                                </div>
                                <div class="help-text" data-i18n-copy>Select which reading frames to display. Each frame shows translation starting from a different position.</div>
                            </div>
                            
                            <div class="form-group" id="sequenceLineProteinFontSizeGroup" style="display: ${settings.showProteinTranslation ? 'block' : 'none'}">
                                <label for="sequenceLineProteinFontSize" data-i18n-copy>Protein font size (px):</label>
                                <input type="number" id="sequenceLineProteinFontSize" class="form-input" min="8" max="16" value="${settings.proteinFontSize || 12}">
                                <div class="help-text" data-i18n-copy>Size of the amino acid text.</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
  }

  /**
   * Update the sequence track container height to match the canvas height
   */
  updateSequenceTrackHeight(seqDisplay, canvasHeight) {
    const trackElement = seqDisplay.closest('.sequence-line-track');
    if (trackElement) {
      const trackContent = trackElement.querySelector('.track-content');
      if (trackContent) {
        const newHeight = Math.max(canvasHeight, 20); // Ensure minimum height
        trackContent.style.height = newHeight + 'px';
        console.log('🔧 [updateSequenceTrackHeight] Updated track content height to:', newHeight + 'px');
      }
    }
  }

  /**
   * Setup event listeners for sequence line settings
   */
  setupSequenceLineSettingsEventListeners(bodyElement) {
    this.setupSettingsTabs(bodyElement, '.seqline-settings-tabs');

    const showProteinTranslationCheckbox = bodyElement.querySelector('#sequenceLineShowProteinTranslation');
    const translationModeGroup = bodyElement.querySelector('#sequenceLineTranslationModeGroup');
    const framesGroup = bodyElement.querySelector('#sequenceLineFramesGroup');
    const proteinFontSizeGroup = bodyElement.querySelector('#sequenceLineProteinFontSizeGroup');

    if (showProteinTranslationCheckbox && translationModeGroup && framesGroup && proteinFontSizeGroup) {
      const toggleProteinSettings = () => {
        const isVisible = showProteinTranslationCheckbox.checked;
        translationModeGroup.style.display = isVisible ? 'block' : 'none';
        framesGroup.style.display = isVisible ? 'block' : 'none';
        proteinFontSizeGroup.style.display = isVisible ? 'block' : 'none';
      };

      showProteinTranslationCheckbox.addEventListener('change', toggleProteinSettings);

      // Initialize visibility
      toggleProteinSettings();
    }
  }

  /**
   * Save track settings
   */
  saveTrackSettings(trackType, settings, fileId = null) {
    const instanceKey = this._instanceSettingsKey(trackType, fileId);
    console.log(`🔧 [TrackRenderer] Saving settings for ${instanceKey}:`, settings);

    // CRITICAL: Update in-memory trackSettings so refreshViewAfterSettingsChange preserves them
    if (!this.trackSettings) {
      this.trackSettings = {};
    }
    if (fileId) {
      this.trackSettings[instanceKey] = { ...settings };
    } else {
      this.trackSettings[trackType] = { ...settings };
    }

    // Always save type-level settings (the base defaults)
    if (!fileId) {
      if (this.genomeBrowser.configManager) {
        this.genomeBrowser.configManager.set(`tracks.${trackType}.settings`, settings);
        this.genomeBrowser.configManager.saveConfig();
        console.log(`🔧 [TrackRenderer] Settings saved via ConfigManager for ${trackType}`);
      } else {
        localStorage.setItem(`trackSettings_${trackType}`, JSON.stringify(settings));
        console.log(`🔧 [TrackRenderer] Settings saved via localStorage for ${trackType}`);
      }
    } else {
      // For instance-level settings, save with fileId qualifier
      if (this.genomeBrowser.configManager) {
        this.genomeBrowser.configManager.set(`tracks.${instanceKey}.settings`, settings);
        this.genomeBrowser.configManager.saveConfig();
        console.log(`🔧 [TrackRenderer] Instance settings saved via ConfigManager for ${instanceKey}`);
      } else {
        localStorage.setItem(`trackSettings_${instanceKey}`, JSON.stringify(settings));
        console.log(`🔧 [TrackRenderer] Instance settings saved via localStorage for ${instanceKey}`);
      }
    }

    // Verify the settings were saved
    const savedSettings = this.getTrackSettings(trackType, fileId);
    console.log(`🔧 [TrackRenderer] Verified saved settings for ${instanceKey}:`, savedSettings);
  }

  /**
   * Apply settings to track immediately
   */
  applySettingsToTrack(trackType, settings, fileId = null) {
    const instanceKey = this._instanceSettingsKey(trackType, fileId);
    console.log(`🔧 [applySettingsToTrack] Called for ${instanceKey} with settings:`, settings);
    console.log(`🔧 [applySettingsToTrack] Settings renderingMode: ${settings.renderingMode}`);

    // Store settings for use during rendering
    if (!this.trackSettings) {
      this.trackSettings = {};
    }
    this.trackSettings[instanceKey] = settings;

    console.log(`🔧 [applySettingsToTrack] Stored settings for ${trackType}:`, this.trackSettings[trackType]);
    console.log(`🔧 [applySettingsToTrack] Stored renderingMode: ${this.trackSettings[trackType].renderingMode}`);

    // Sync UI Buttons (specifically for Reads track)
    if (trackType === 'reads') {
      this.syncReadsToggleButtons(settings, fileId);

      // Sync sampling header UI when sampling settings change
      if (settings.samplingPercentage !== undefined) {
        this.syncSamplingHeaderUI(settings.samplingPercentage);
      }
    }

    // Sync UI Buttons (specifically for Genes track layout button)
    if (trackType === 'genes') {
      this.syncGenesLayoutButton();
    }

    // Special handling for sequence track settings
    if (trackType === 'sequence' && this.genomeBrowser.sequenceUtils) {
      console.log('🔧 [TrackRenderer] Applying sequence settings...');
      console.log('🔧 [TrackRenderer] Settings to apply:', settings);

      // Apply cursor color to SequenceUtils (View Mode)
      if (settings.cursorColor) {
        this.genomeBrowser.sequenceUtils.setCursorColor(settings.cursorColor);
      }

      // Apply line height / spacing (moved here from the header controls). Push
      // the new values into SequenceUtils and refresh its CSS variables so the
      // full redraw below renders with the updated line metrics.
      const seqUtils = this.genomeBrowser.sequenceUtils;
      if (Number(settings.lineHeight) > 0) seqUtils.lineHeight = Number(settings.lineHeight);
      if (Number.isFinite(Number(settings.lineSpacing)) && Number(settings.lineSpacing) >= 0) {
        seqUtils.lineSpacing = Number(settings.lineSpacing);
      }
      seqUtils.clearRenderCache?.();
      seqUtils.updateSequenceLineHeightCSS?.();

      this.genomeBrowser.sequenceUtils.syncSequenceHeaderToggleButtons(settings);

      // VSCodeSequenceEditor settings removed - only using view mode
    }

    // Special handling for sequence line track settings
    if (trackType === 'sequenceLine') {
      console.log('🔧 [TrackRenderer] Applying sequence line settings...');
      console.log('🔧 [TrackRenderer] Settings to apply:', settings);

      // Update existing canvas renderers with new settings
      this.canvasRenderers.forEach((renderer, trackId) => {
        if (renderer.container && renderer.container.classList.contains('sequence-canvas-container')) {
          console.log('🔧 [TrackRenderer] Updating canvas renderer with new settings:', trackId);

          // Update renderer options
          renderer.options = {
            ...renderer.options,
            fontSize: settings.fontSize || 14,
            fontFamily: settings.fontFamily || 'Courier New, monospace',
            maxHeight: settings.maxHeight || 50,
            adaptiveHeight: settings.adaptiveHeight !== false,
            showProteinTranslation: settings.showProteinTranslation || false,
            proteinTranslationMode: settings.proteinTranslationMode || 'all_frames',
            proteinFramesToShow: settings.proteinFramesToShow || [1, 2, 3],
            proteinFontSize: settings.proteinFontSize || 12,
          };

          // Force recalculation and re-render
          renderer.calculateMetrics();
          renderer.setupCanvas();
          renderer.render();

          // Update the track container height to match the new canvas height
          const trackElement = renderer.container.closest('.sequence-line-track');
          if (trackElement) {
            const trackContent = trackElement.querySelector('.track-content');
            if (trackContent) {
              trackContent.style.height = renderer.canvasHeight + 'px';
              console.log('🔧 [TrackRenderer] Updated track content height to:', renderer.canvasHeight + 'px');
            }
          }
        }
      });
    }

    // Store settings - the complete redraw will handle applying all settings including height
    console.log(`Settings stored for ${trackType}, will be applied during complete redraw`);

    // Notify TabManager about track settings change to preserve settings
    if (this.genomeBrowser.tabManager) {
      console.log('🔍 [applySettingsToTrack] Notifying TabManager about settings change');
      this.genomeBrowser.tabManager.onTrackSettingsChanged();
    }

    // The full redraw below re-derives each track's height from settings, but
    // displayGenomeView() also captures the CURRENT live DOM height of every
    // track just before tearing it down and restores that same value onto the
    // freshly-created track right after - a manual splitter/resize-handle drag
    // stays sticky across pans/zooms. That restore step runs unconditionally,
    // so it would silently overwrite a track-height SETTING the user just
    // applied with whatever height happened to be live a moment ago. Update
    // the live DOM height (and the persisted size used when nothing is
    // captured live) to the new setting first, so the redraw's restore step
    // carries the new value forward instead of the stale one.
    if ((trackType === 'reads' || trackType === 'gc') && settings.height) {
      this.applyExplicitTrackHeight(trackType, `${parseInt(settings.height)}px`, fileId);
    }

    // Trigger the same complete redraw that drag-end uses for consistency
    console.log('Calling complete view redraw after applying settings (same as drag-end)...');
    this.refreshViewAfterSettingsChange(true); // Force full redraw for consistency
  }

  /**
   * Make an explicit, settings-driven track height win over the generic
   * live-DOM height preservation that runs on every full redraw (see
   * applySettingsToTrack above). Updates both the currently-rendered
   * track-content element(s) and the persisted/tab-specific saved size, so
   * every path that could restore a stale height instead restores this one.
   */
  applyExplicitTrackHeight(trackType, heightCss, fileId = null) {
    const selector = fileId
      ? `.${trackType}-track[data-file-id="${fileId}"] .track-content`
      : `.${trackType}-track:not([data-file-id]) .track-content`;

    document.querySelectorAll(selector).forEach(trackContent => {
      trackContent.style.height = heightCss;
    });

    if (this.genomeBrowser.trackStateManager) {
      this.genomeBrowser.trackStateManager.saveTrackSize(trackType, heightCss);
    }
  }

  // VSCodeSequenceEditor settings method removed - only using view mode

  /**
   * Update sampling percentage for reads track
   */
  updateSamplingPercentage(percentage, fileId = null) {
    // Validate and clamp percentage to valid range [1, 100]
    percentage = Math.min(100, Math.max(1, parseInt(percentage) || 20));

    console.log(
      `🎲 [TrackRenderer] Updating sampling percentage to ${percentage}%${fileId ? ` for file ${fileId}` : ''}`
    );

    try {
      // Get current settings (instance-specific if fileId provided)
      const currentSettings = this.getTrackSettings('reads', fileId);

      // Update sampling settings
      currentSettings.samplingPercentage = percentage;
      currentSettings.enableSampling = true; // Ensure sampling is enabled
      currentSettings.samplingMode = 'percentage'; // Set to percentage mode

      // Save the updated settings
      this.saveTrackSettings('reads', currentSettings, fileId);

      // Sync the header UI (input and preset buttons)
      this.syncSamplingHeaderUI(percentage);

      // Check if reads track is currently visible
      const readsTrack = document.querySelector('.reads-track');
      if (readsTrack) {
        // Refresh the reads track immediately
        console.log(`🎲 [TrackRenderer] Refreshing reads track with new sampling: ${percentage}%`);
        this.refreshViewAfterSettingsChange(true); // Force full redraw for reads track

        // Show a brief feedback message
        this.showSamplingUpdateFeedback(percentage);
      }
    } catch (error) {
      console.error('Error updating sampling percentage:', error);
    }
  }

  /**
   * Sync the sampling header UI (input and preset buttons) with the current percentage
   */
  syncSamplingHeaderUI(percentage, trackElement = null) {
    // During a full track rebuild the new track is not yet in the DOM, so the caller
    // passes it explicitly; otherwise fall back to the mounted track in the document.
    const readsTrack = trackElement || document.querySelector('.reads-track');
    if (!readsTrack) return;

    const trackHeader = readsTrack.querySelector('.track-header');
    if (!trackHeader) return;

    // Update select value
    const samplingInput = trackHeader.querySelector('.track-sampling-input');
    if (samplingInput && samplingInput.tagName === 'SELECT') {
      // Check if the percentage exists as an option
      const existingOption = samplingInput.querySelector(`option[value="${percentage}"]`);
      if (existingOption) {
        samplingInput.value = percentage;
      } else {
        // Remove any previous custom option
        const prevCustom = samplingInput.querySelector('option[data-custom="true"]');
        if (prevCustom) prevCustom.remove();
        // Add custom option for this percentage
        const customOption = document.createElement('option');
        customOption.value = percentage;
        customOption.textContent = percentage + '%';
        customOption.dataset.custom = 'true';
        customOption.selected = true;
        samplingInput.insertBefore(customOption, samplingInput.firstChild);
      }
    }

    console.log(`🎲 [TrackRenderer] Synced sampling header UI to ${percentage}%`);
  }

  /**
   * Show brief feedback when sampling percentage is updated
   */
  showSamplingUpdateFeedback(percentage) {
    // Remove any existing feedback
    const existingFeedback = document.querySelector('.sampling-feedback');
    if (existingFeedback) {
      existingFeedback.remove();
    }

    // Create feedback element
    const feedback = document.createElement('div');
    feedback.className = 'sampling-feedback';
    feedback.textContent = `Sampling updated to ${percentage}%`;
    feedback.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background: #4CAF50;
            color: white;
            padding: 8px 16px;
            border-radius: 4px;
            font-size: 12px;
            z-index: 10000;
            box-shadow: 0 2px 4px rgba(0,0,0,0.2);
            animation: fadeInOut 2s ease-in-out;
        `;

    // Add CSS animation
    if (!document.querySelector('#sampling-feedback-styles')) {
      const style = document.createElement('style');
      style.id = 'sampling-feedback-styles';
      style.textContent = `
                @keyframes fadeInOut {
                    0% { opacity: 0; transform: translateY(-10px); }
                    20%, 80% { opacity: 1; transform: translateY(0); }
                    100% { opacity: 0; transform: translateY(-10px); }
                }
            `;
      document.head.appendChild(style);
    }

    document.body.appendChild(feedback);

    // Remove after animation
    setTimeout(() => {
      if (feedback.parentNode) {
        feedback.remove();
      }
    }, 2000);
  }

  /**
   * Unified view refresh function for settings changes and window resize
   */
  refreshViewAfterSettingsChange(forceFullRedraw = false) {
    const currentChr = document.getElementById('chromosomeSelect').value;
    console.log(
      '🔄 [refreshViewAfterSettingsChange] Called for chromosome:',
      currentChr,
      'forceFullRedraw:',
      forceFullRedraw
    );

    // CRITICAL: Preserve trackSettings before redraw
    const preservedTrackSettings = this.trackSettings ? JSON.parse(JSON.stringify(this.trackSettings)) : {};
    console.log('🔄 [refreshViewAfterSettingsChange] Preserving trackSettings:', preservedTrackSettings);

    // Clean up all Canvas renderers before redraw to ensure proper switching between rendering modes
    if (forceFullRedraw) {
      console.log('🧹 [refreshViewAfterSettingsChange] Cleaning up Canvas renderers before full redraw');
      this.cleanupAllCanvasRenderers();
    }

    if (currentChr && this.genomeBrowser.currentSequence && this.genomeBrowser.currentSequence[currentChr]) {
      if (forceFullRedraw) {
        console.log('🔄 [refreshViewAfterSettingsChange] Performing full view redraw...');

        // CRITICAL FIX: Apply preserved settings BEFORE redraw, not after
        this.trackSettings = preservedTrackSettings;
        console.log('🔄 [refreshViewAfterSettingsChange] Applied trackSettings BEFORE redraw:', this.trackSettings);
        console.log(
          '🔧 [DEBUG] [refreshViewAfterSettingsChange] Reads renderingMode BEFORE redraw:',
          this.trackSettings?.reads?.renderingMode
        );

        // Perform complete redraw of all tracks
        this.genomeBrowser.displayGenomeView(currentChr, this.genomeBrowser.currentSequence[currentChr]);
      } else {
        console.log('Triggering optimized view refresh...');

        // Update navigation bar canvas if it exists
        if (this.genomeBrowser.genomeNavigationBar) {
          this.genomeBrowser.genomeNavigationBar.resizeCanvas();
          this.genomeBrowser.genomeNavigationBar.draw();
        }

        // Force recalculation of container widths and SVG dimensions
        this.updateAllSVGTracks();

        // Update sequence display if visible
        if (this.genomeBrowser.visibleTracks.has('sequence')) {
          this.genomeBrowser.displayEnhancedSequence(currentChr, this.genomeBrowser.currentSequence[currentChr]);
        }

        console.log('✅ Optimized view refresh completed');
      }
    }
  }

  /**
   * Update all SVG-based tracks with proper dimensions
   */
  updateAllSVGTracks() {
    const currentChr = document.getElementById('chromosomeSelect').value;
    if (!currentChr || !this.genomeBrowser.currentSequence || !this.genomeBrowser.currentSequence[currentChr]) {
      console.log('⚠️ No current chromosome/sequence, skipping SVG update');
      return;
    }

    const sequence = this.genomeBrowser.currentSequence[currentChr];

    // 🔒 CRITICAL: Validate sequence is a string before using
    if (typeof sequence !== 'string') {
      console.error('❌ [updateAllSVGTracks] Invalid sequence type:', typeof sequence);
      console.error('Expected string, got:', sequence);
      console.error(
        'This indicates currentSequence was corrupted - possibly stored as length instead of actual sequence'
      );
      return;
    }

    const annotations = this.genomeBrowser.currentAnnotations[currentChr] || [];
    const operons = this.genomeBrowser.detectOperons(annotations, currentChr);

    console.log('🔄 Updating all SVG tracks for chromosome:', currentChr);

    // Update gene track SVG
    if (this.genomeBrowser.visibleTracks.has('genes') && annotations.length > 0) {
      this.updateGeneTrackSVG(currentChr, sequence, annotations, operons);
    }

    if (this.genomeBrowser.visibleTracks.has('primers')) {
      this.updatePrimerTrackSVG(currentChr);
    }

    // Update reads track SVG
    if (this.genomeBrowser.visibleTracks.has('reads')) {
      this.updateReadsTrackSVG(currentChr);
    }

    // Update GC track if needed
    if (this.genomeBrowser.visibleTracks.has('gc') && sequence) {
      this.updateGCTrackSVG(currentChr, sequence);
    }

    // Update other tracks
    this.updateOtherTracksSVG(currentChr, sequence);

    console.log('✅ All SVG tracks updated');
  }

  /**
   * Update gene track SVG with proper dimensions
   */
  updateGeneTrackSVG(chromosome, sequence, annotations, operons) {
    const geneTrack = document.querySelector('.gene-track');
    if (!geneTrack) return;

    const trackContent = geneTrack.querySelector('.track-content');
    if (!trackContent) return;

    // Update operons panel when gene track is updated
    const viewport = this.getCurrentViewport();
    const visibleGenes = this.filterGeneAnnotations(annotations, viewport);
    if (visibleGenes.length > 0) {
      this.addGeneTrackStatistics(trackContent, visibleGenes, operons, this.getTrackSettings('genes'));
    }
  }

  updatePrimerTrackSVG(chromosome) {
    const primerTrack = document.querySelector('.primer-track');
    if (!primerTrack) return;

    const trackContent = primerTrack.querySelector('.track-content');
    if (!trackContent) return;

    const primerTrackElement = this.createPrimerTrack(chromosome);
    const primerContent = primerTrackElement?.querySelector('.track-content');
    if (!primerContent) return;

    this.adoptPrimerTrackContent(trackContent, primerContent);

    console.log('🧬 Primer track SVG updated');
  }

  /**
   * Update reads track SVG with proper dimensions
   */
  updateReadsTrackSVG(chromosome) {
    const readsTrack = document.querySelector('.reads-track');
    if (!readsTrack) return;

    const trackContent = readsTrack.querySelector('.track-content');
    if (!trackContent) return;

    // Coverage is also an SVG and appears before the reads SVG. Target the
    // reads layer explicitly so resize handling does not replace coverage's
    // normalized 0-100 viewBox with a pixel-width viewBox.
    const svgContainer = trackContent.querySelector('.reads-svg-container');
    if (svgContainer) {
      // Force layout recalculation
      trackContent.style.width = '100%';
      const containerWidth = trackContent.getBoundingClientRect().width || trackContent.offsetWidth || 800;

      // Update SVG dimensions - get numeric height value
      const svgHeight = svgContainer.getBoundingClientRect().height || svgContainer.offsetHeight || 150;
      svgContainer.setAttribute('width', '100%');
      svgContainer.setAttribute('viewBox', `0 0 ${containerWidth} ${svgHeight}`);
      console.log('📊 Reads track SVG updated with container width:', containerWidth);
    }
  }

  /**
   * Update GC track SVG with proper dimensions
   *
   * @param {string} chromosome - Chromosome identifier
   * @param {string|number} sequence - Sequence string or length
   */
  updateGCTrackSVG(chromosome, sequence) {
    const gcTrack = document.querySelector('.gc-track');
    if (!gcTrack) return;

    const trackContent = gcTrack.querySelector('.track-content');
    if (!trackContent) return;

    // 🔒 CRITICAL: Validate sequence is a string, not a number
    if (typeof sequence !== 'string') {
      console.warn(
        '⚠️ [updateGCTrackSVG] Sequence is not a string (type:',
        typeof sequence,
        '), skipping GC track update'
      );
      console.warn('This might happen if sequence was stored as length instead of actual sequence data');
      return;
    }

    if (!sequence || sequence.length === 0) {
      console.warn('⚠️ [updateGCTrackSVG] Empty sequence, skipping GC track update');
      return;
    }

    // Clear existing content first
    trackContent.innerHTML = '';

    // Regenerate GC visualization with current viewport and sequence
    const viewport = this.getCurrentViewport();
    const subsequence = this.getWrappedSequence(sequence, viewport.start, viewport.end, chromosome);

    // Create new enhanced GC content and skew visualization
    const gcDisplay = this.createEnhancedGCVisualization(subsequence, viewport.start, viewport.end);
    trackContent.appendChild(gcDisplay);

    console.log('📈 GC track fully regenerated for window resize with viewport:', viewport);
  }

  /**
   * Update other tracks' SVG elements
   */
  updateOtherTracksSVG(chromosome, sequence) {
    // Update WIG tracks if present
    const wigTracks = document.querySelectorAll('.wig-track');
    wigTracks.forEach(wigTrack => {
      const trackContent = wigTrack.querySelector('.track-content');
      if (trackContent) {
        const svgContainer = trackContent.querySelector('svg');
        if (svgContainer) {
          trackContent.style.width = '100%';
          const containerWidth = trackContent.getBoundingClientRect().width || trackContent.offsetWidth || 800;
          const svgHeight = svgContainer.getBoundingClientRect().height || svgContainer.offsetHeight || 30;
          svgContainer.setAttribute('width', '100%');
          svgContainer.setAttribute('viewBox', `0 0 ${containerWidth} ${svgHeight}`);
        }
      }
    });

    // Update variant tracks if present
    const variantTracks = document.querySelectorAll('.variant-track');
    variantTracks.forEach(variantTrack => {
      const trackContent = variantTrack.querySelector('.track-content');
      if (trackContent) {
        const svgContainer = trackContent.querySelector('svg');
        if (svgContainer) {
          trackContent.style.width = '100%';
          const containerWidth = trackContent.getBoundingClientRect().width || trackContent.offsetWidth || 800;
          const svgHeight = svgContainer.getBoundingClientRect().height || svgContainer.offsetHeight || 30;
          svgContainer.setAttribute('width', '100%');
          svgContainer.setAttribute('viewBox', `0 0 ${containerWidth} ${svgHeight}`);
        }
      }
    });
  }

  createSequenceSettingsContent(settings) {
    console.log('🔧 createSequenceSettingsContent called with settings:', settings);
    return `
            <div class="sequence-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="sequence-indicators" data-i18n-copy>
                        <i class="fas fa-desktop"></i> Indicators
                    </button>
                    <button class="tab-button" data-tab="sequence-filters" data-i18n-copy>
                        <i class="fas fa-filter"></i> Filters
                    </button>
                    <button class="tab-button" data-tab="sequence-colors" data-i18n-copy>
                        <i class="fas fa-palette"></i> Colors & Cursor
                    </button>
                </div>
                
                <div class="llm-provider-config">
                    <!-- INDICATORS TAB -->
                    <div class="tab-content active" id="sequence-indicators-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Gene Indicator Bar Settings</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowProteinSequence" ${settings.showProteinSequence ? 'checked' : ''}>
                                    Show protein sequence below CDS bases
                                </label>
                                <div class="help-text" data-i18n-copy>Display translated amino acids aligned under the DNA codons for each visible CDS.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowPrimers" ${settings.showPrimers ? 'checked' : ''}>
                                    Show primers below sequence lines
                                </label>
                                <div class="help-text" data-i18n-copy>Display primer binding footprints aligned with the DNA sequence.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceCopyFormat" data-i18n-copy>Copy format:</label>
                                <select id="sequenceCopyFormat" class="form-select">
                                    <option value="clean" ${(settings.copyFormat || 'clean') !== 'fasta' ? 'selected' : ''} data-i18n-copy>Clean sequence</option>
                                    <option value="fasta" ${settings.copyFormat === 'fasta' ? 'selected' : ''}>FASTA</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Choose whether the Bottom Sequence Track copy button copies only bases or includes a FASTA header.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowIndicators" ${settings.showIndicators !== false ? 'checked' : ''}>
                                    Show gene indicator bars below sequence lines
                                </label>
                                <div class="help-text" data-i18n-copy>Display colored bars below each sequence line showing gene locations and types.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceIndicatorHeight" data-i18n-copy>Indicator bar height (px):</label>
                                <input type="number" id="sequenceIndicatorHeight" class="form-input" min="6" max="20" value="${settings.indicatorHeight || 8}">
                                <div class="help-text" data-i18n-copy>Height of the gene indicator bars below sequence lines.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceIndicatorOpacity" data-i18n-copy>Indicator opacity (0-1):</label>
                                <input type="number" id="sequenceIndicatorOpacity" class="form-input" min="0.3" max="1" step="0.1" value="${settings.indicatorOpacity || 0.7}">
                                <div class="help-text" data-i18n-copy>Transparency level of gene indicator bars.</div>
                            </div>
                            
                            <h5 style="margin-top: 20px; margin-bottom: 10px; color: #495057; font-size: 14px;" data-i18n-copy>Position & Size Corrections</h5>
                            <div class="form-group">
                                <label for="sequenceHorizontalOffset" data-i18n-copy>Horizontal offset (px):</label>
                                <input type="number" id="sequenceHorizontalOffset" class="form-input" min="-50" max="50" step="0.5" value="${settings.horizontalOffset || 0}">
                                <div class="help-text" data-i18n-copy>Horizontal position adjustment for gene indicators (positive = right, negative = left).</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceVerticalOffset" data-i18n-copy>Vertical offset (px):</label>
                                <input type="number" id="sequenceVerticalOffset" class="form-input" min="-20" max="20" step="0.5" value="${settings.verticalOffset || 0}">
                                <div class="help-text" data-i18n-copy>Vertical position adjustment for gene indicators (positive = down, negative = up).</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceHeightCorrection" data-i18n-copy>Height correction (%):</label>
                                <input type="number" id="sequenceHeightCorrection" class="form-input" min="50" max="200" step="5" value="${settings.heightCorrection || 100}">
                                <div class="help-text" data-i18n-copy>Height scaling for gene indicators (100% = normal, 150% = 1.5x height, 75% = 0.75x height).</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceWidthCorrection" data-i18n-copy>Width correction (%):</label>
                                <input type="number" id="sequenceWidthCorrection" class="form-input" min="50" max="200" step="5" value="${settings.widthCorrection || 100}">
                                <div class="help-text" data-i18n-copy>Width scaling for gene indicators (100% = normal, 120% = 1.2x width, 80% = 0.8x width).</div>
                            </div>
                        </div>
                        
                        <div class="settings-section">
                            <h4 data-i18n-copy>Line Layout</h4>
                            <div class="form-group">
                                <label for="sequenceLineHeight" data-i18n-copy>Line height:</label>
                                <select id="sequenceLineHeight" class="form-select">
                                    <option value="20" data-i18n-copy>Compact (20px)</option>
                                    <option value="24" data-i18n-copy>Normal (24px)</option>
                                    <option value="28" data-i18n-copy>Comfortable (28px)</option>
                                    <option value="32" data-i18n-copy>Spacious (32px)</option>
                                    <option value="36" data-i18n-copy>Extra Large (36px)</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Vertical height of each sequence line.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceLineSpacing" data-i18n-copy>Line spacing:</label>
                                <select id="sequenceLineSpacing" class="form-select">
                                    <option value="2" data-i18n-copy>Tight (2px)</option>
                                    <option value="4" data-i18n-copy>Close (4px)</option>
                                    <option value="6" data-i18n-copy>Normal (6px)</option>
                                    <option value="8" data-i18n-copy>Relaxed (8px)</option>
                                    <option value="12" data-i18n-copy>Loose (12px)</option>
                                    <option value="16" data-i18n-copy>Wide (16px)</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Vertical gap between adjacent sequence lines.</div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Gene Markers</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowStartMarkers" ${settings.showStartMarkers ? 'checked' : ''}>
                                    Show gene start markers (vertical lines)
                                </label>
                                <div class="help-text" data-i18n-copy>Display vertical lines at gene start positions.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowEndArrows" ${settings.showEndArrows !== false ? 'checked' : ''}>
                                    Show gene end arrows
                                </label>
                                <div class="help-text" data-i18n-copy>Display directional arrows at gene end positions showing strand direction.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceStartMarkerWidth" data-i18n-copy>Start marker width (px):</label>
                                <input type="number" id="sequenceStartMarkerWidth" class="form-input" min="1" max="6" step="0.5" value="${settings.startMarkerWidth || 3}">
                                <div class="help-text" data-i18n-copy>Width of the vertical start marker lines.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceStartMarkerHeight" data-i18n-copy>Start marker height (% of bar):</label>
                                <input type="number" id="sequenceStartMarkerHeight" class="form-input" min="50" max="100" value="${settings.startMarkerHeight || 85}">
                                <div class="help-text" data-i18n-copy>Height of start markers as percentage of indicator bar height (50-100%).</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceArrowSize" data-i18n-copy>End arrow size (px):</label>
                                <input type="number" id="sequenceArrowSize" class="form-input" min="3" max="12" value="${settings.arrowSize || 12}">
                                <div class="help-text" data-i18n-copy>Size of the directional arrows at gene ends.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceArrowHeight" data-i18n-copy>End arrow height (% of bar):</label>
                                <input type="number" id="sequenceArrowHeight" class="form-input" min="50" max="100" value="${settings.arrowHeight || 85}">
                                <div class="help-text" data-i18n-copy>Height of end arrows as percentage of indicator bar height (50-100%).</div>
                            </div>
                        </div>
                    </div>
                    
                    <!-- FILTERS TAB -->
                    <div class="tab-content" id="sequence-filters-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Gene Type Filters</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowCDS" ${settings.showCDS !== false ? 'checked' : ''}>
                                    Show CDS genes
                                </label>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowRNA" ${settings.showRNA !== false ? 'checked' : ''}>
                                    Show RNA genes (tRNA, rRNA, mRNA)
                                </label>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowPromoter" ${settings.showPromoter !== false ? 'checked' : ''}>
                                    Show promoters
                                </label>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowTerminator" ${settings.showTerminator !== false ? 'checked' : ''}>
                                    Show terminators
                                </label>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowRegulatory" ${settings.showRegulatory !== false ? 'checked' : ''}>
                                    Show regulatory elements
                                </label>
                            </div>
                        </div>
                    </div>
                    
                    <!-- COLORS & CURSOR TAB -->
                    <div class="tab-content" id="sequence-colors-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>DNA Base Colors</h4>
                            <div class="form-group">
                                <label for="sequenceColorMode" data-i18n-copy>Color mode:</label>
                                <select id="sequenceColorMode" class="form-select">
                                    <option value="uniform" ${(settings.colorMode || 'uniform') === 'uniform' ? 'selected' : ''} data-i18n-copy>Uniform color (single color for all bases)</option>
                                    <option value="geneColors" ${(settings.colorMode || 'uniform') === 'geneColors' ? 'selected' : ''} data-i18n-copy>Gene colors (use colors from Genes & Features Track)</option>
                                    <option value="baseColors" ${(settings.colorMode || 'uniform') === 'baseColors' ? 'selected' : ''} data-i18n-copy>Individual base colors (ATGCN)</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Choose how DNA bases are colored in the sequence view.</div>
                            </div>
                            
                            <!-- Uniform Color Settings -->
                            <div id="uniformColorSettings" class="color-mode-settings" style="display: ${(settings.colorMode || 'uniform') === 'uniform' ? 'block' : 'none'};">
                                <div class="form-group">
                                    <label for="sequenceUniformColor" data-i18n-copy>Base color:</label>
                                    <input type="color" id="sequenceUniformColor" value="${settings.uniformColor || '#000000'}">
                                    <div class="help-text" data-i18n-copy>Single color used for all DNA bases (default: black).</div>
                                </div>
                            </div>
                            
                            <!-- Gene Colors Settings -->
                            <div id="geneColorSettings" class="color-mode-settings" style="display: ${(settings.colorMode || 'uniform') === 'geneColors' ? 'block' : 'none'};">
                                <div class="form-group">
                                    <div class="help-text" data-i18n-copy>
                                        <i class="fas fa-info-circle"></i>
                                        DNA bases will be colored according to the gene they belong to, using the same colors as the Genes & Features Track. 
                                        Non-coding regions will use the uniform color below.
                                    </div>
                                </div>
                                <div class="form-group">
                                    <label for="sequenceIntergenicColor" data-i18n-copy>Intergenic region color:</label>
                                    <input type="color" id="sequenceIntergenicColor" value="${settings.intergenicColor || '#666666'}">
                                    <div class="help-text" data-i18n-copy>Color for bases in intergenic regions (between genes).</div>
                                </div>
                                <div class="form-group">
                                    <label for="sequenceGeneColorOpacity" data-i18n-copy>Gene color opacity:</label>
                                    <input type="number" id="sequenceGeneColorOpacity" class="form-input" min="0.3" max="1" step="0.1" value="${settings.geneColorOpacity || 0.8}">
                                    <div class="help-text" data-i18n-copy>Transparency level for gene-based colors (0.3 = very transparent, 1.0 = opaque).</div>
                                </div>
                            </div>
                            
                            <!-- Individual Base Colors Settings -->
                            <div id="baseColorSettings" class="color-mode-settings" style="display: ${(settings.colorMode || 'uniform') === 'baseColors' ? 'block' : 'none'};">
                                <div class="form-group">
                                    <label for="sequenceColorA" data-i18n-copy>Adenine (A) color:</label>
                                    <input type="color" id="sequenceColorA" value="${settings.colorA || '#FF0000'}">
                                    <div class="help-text" data-i18n-copy>Color for adenine bases.</div>
                                </div>
                                <div class="form-group">
                                    <label for="sequenceColorT" data-i18n-copy>Thymine (T) color:</label>
                                    <input type="color" id="sequenceColorT" value="${settings.colorT || '#0000FF'}">
                                    <div class="help-text" data-i18n-copy>Color for thymine bases.</div>
                                </div>
                                <div class="form-group">
                                    <label for="sequenceColorG" data-i18n-copy>Guanine (G) color:</label>
                                    <input type="color" id="sequenceColorG" value="${settings.colorG || '#00FF00'}">
                                    <div class="help-text" data-i18n-copy>Color for guanine bases.</div>
                                </div>
                                <div class="form-group">
                                    <label for="sequenceColorC" data-i18n-copy>Cytosine (C) color:</label>
                                    <input type="color" id="sequenceColorC" value="${settings.colorC || '#FFFF00'}">
                                    <div class="help-text" data-i18n-copy>Color for cytosine bases.</div>
                                </div>
                                <div class="form-group">
                                    <label for="sequenceColorN" data-i18n-copy>Unknown (N) color:</label>
                                    <input type="color" id="sequenceColorN" value="${settings.colorN || '#888888'}">
                                    <div class="help-text" data-i18n-copy>Color for unknown or ambiguous bases.</div>
                                </div>
                            </div>
                        </div>
                        
                        <div class="settings-section">
                            <h4 data-i18n-copy>Cursor Settings</h4>
                            <div class="form-group">
                                <label for="sequenceCursorColor" data-i18n-copy>Cursor color:</label>
                                <input type="color" id="sequenceCursorColor" value="${settings.cursorColor || '#000000'}">
                                <div class="help-text" data-i18n-copy>Color of the blinking cursor when clicking on sequence positions.</div>
                            </div>
                        </div>
                        
                        <div class="settings-section">
                            <h4 data-i18n-copy>Tooltips & Interaction</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowTooltips" ${settings.showTooltips !== false ? 'checked' : ''}>
                                    Show tooltips on hover
                                </label>
                                <div class="help-text" data-i18n-copy>Display gene information when hovering over indicator elements.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowHoverEffects" ${settings.showHoverEffects !== false ? 'checked' : ''}>
                                    Enable hover effects
                                </label>
                                <div class="help-text" data-i18n-copy>Highlight indicator elements when hovering over them.</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
  }

  /**
   * Create reference sequence visualization above reads (fixed position like coverage)
   * Using Single-line sequence track renderer for better performance and display quality
   */
  createReferenceVisualization(trackContent, viewport, referenceHeight, settings) {
    if (settings.showReference === false) return 0;

    console.log(
      `🔍 [createReferenceVisualization] Creating reference for viewport: ${viewport.start}-${viewport.end}, height: ${referenceHeight}`
    );

    // Get reference sequence from genome browser
    const referenceSequence = this.getReferenceSequence(viewport.start, viewport.end);
    console.log(
      `🔍 [createReferenceVisualization] Got reference sequence: ${referenceSequence ? referenceSequence.length + ' bases' : 'null'}`
    );

    // Check if coverage exists to position reference below it
    const coverageElement = trackContent.querySelector('.coverage-visualization');
    const coverageHeight = coverageElement ? parseInt(coverageElement.style.height) || 0 : 0;

    // Create reference container (fixed position like coverage)
    const referenceContainer = document.createElement('div');
    referenceContainer.className = 'reference-sequence-visualization';
    referenceContainer.style.cssText = `
            position: absolute;
            top: ${coverageHeight}px;
            left: 0;
            right: 0;
            height: ${referenceHeight}px;
            background: linear-gradient(to bottom, #f1f3f4 0%, #e8eaed 100%);
            border-bottom: 1px solid #dadce0;
            margin-bottom: 0;
            z-index: 2;
            overflow: hidden;
        `;

    if (!referenceSequence) {
      console.warn(`🔍 [createReferenceVisualization] No reference sequence available, creating placeholder`);

      // Create placeholder text when no reference sequence is available
      // Do not create placeholder text when no reference sequence is available
      // Just return early to collapse the section
      console.warn(`🔍 [createReferenceVisualization] No reference sequence available, skipping (clean view)`);
      return 0; // Return 0 height
    } else {
      // The reference band switches between letters and color blocks using the
      // SAME unified rule as the reads (see shouldShowSequences /
      // CanvasSequenceRenderer.render): letters iff forceSequences OR a base is
      // wide enough, gated by showSequences. Those flags are stable (not
      // zoom-dependent), so we pass them through and let CanvasSequenceRenderer
      // apply the per-base-width test from its own measured width at render
      // time - which keeps it in lockstep with the reads across resizes.
      const referenceDisplay = this.createReferenceSequenceDisplay(
        referenceSequence,
        viewport,
        referenceHeight,
        settings
      );
      referenceContainer.appendChild(referenceDisplay);
    }

    this.setupReferenceSequenceSelection(referenceContainer, viewport);
    trackContent.appendChild(referenceContainer);

    return referenceHeight;
  }

  /**
   * Allow direct drag selection of a partial sequence in the reads reference band.
   */
  setupReferenceSequenceSelection(referenceContainer, viewport) {
    const range = viewport.end - viewport.start;
    if (range <= 0) return;

    referenceContainer.classList.add('reference-sequence-selectable');
    referenceContainer.title = 'Drag to select part of the reference sequence';

    const getPosition = clientX => {
      const rect = referenceContainer.getBoundingClientRect();
      if (rect.width <= 0) return viewport.start;

      const relativeX = Math.min(Math.max(clientX - rect.left, 0), rect.width);
      const offset = Math.min(Math.floor((relativeX / rect.width) * range), range - 1);
      return viewport.start + offset;
    };

    const updateIndicator = (indicator, start, end) => {
      const selectionStart = Math.min(start, end);
      const selectionEnd = Math.max(start, end);
      const left = ((selectionStart - viewport.start) / range) * 100;
      const right = ((selectionEnd - viewport.start + 1) / range) * 100;

      indicator.style.left = `${left}%`;
      indicator.style.width = `${Math.max(0, right - left)}%`;
    };

    referenceContainer.addEventListener('mousedown', e => {
      if (e.button !== 0) return;

      e.preventDefault();
      e.stopPropagation();

      this.genomeBrowser.clearSequenceSelection();

      const indicator = document.createElement('div');
      indicator.className = 'reads-reference-selection';
      referenceContainer.appendChild(indicator);

      const selectionStart = getPosition(e.clientX);
      let selectionEnd = selectionStart;
      updateIndicator(indicator, selectionStart, selectionEnd);

      const handleMouseMove = moveEvent => {
        selectionEnd = getPosition(moveEvent.clientX);
        updateIndicator(indicator, selectionStart, selectionEnd);
      };

      const handleMouseUp = upEvent => {
        selectionEnd = getPosition(upEvent.clientX);
        updateIndicator(indicator, selectionStart, selectionEnd);
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
        this.applyReferenceSequenceSelection(
          Math.min(selectionStart, selectionEnd),
          Math.max(selectionStart, selectionEnd),
          { clearExisting: false }
        );
      };

      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    });
  }

  /**
   * Publish a reads-reference selection through the shared sequence selection state.
   */
  applyReferenceSequenceSelection(start, end, options = {}) {
    if (options.clearExisting !== false) {
      this.genomeBrowser.clearSequenceSelection();
    }

    const selection = this.createManualSelectionFromDisplayRange(start, end, 'aligned-reads-reference');
    this.genomeBrowser.currentSequenceSelection = selection;
    this.genomeBrowser.sequenceSelection = { ...selection };

    this.highlightSelectedRegion(selection.start, selection.end, selection.segments);
    this.genomeBrowser.updateCopyButtonState();

    const rangeLabel = this.formatManualSelectionRange(selection);
    this.genomeBrowser.showNotification(
      `Reference selected: ${selection.chromosome}:${rangeLabel} (${selection.length} bp)`,
      'success'
    );

    const statusMessage = `🔵 Aligned Reads Reference Selection: ${selection.chromosome}:${rangeLabel} (${selection.length.toLocaleString()} bp)`;
    if (this.genomeBrowser.uiManager) {
      this.genomeBrowser.uiManager.updateStatus(statusMessage);
    } else {
      const statusElement = document.getElementById('statusText');
      if (statusElement) statusElement.textContent = statusMessage;
    }
  }

  /**
   * Create reference sequence display using the shared CanvasSequenceRenderer.
   *
   * Passes the reads track's own sequence-display flags (showSequences ->
   * lettersAllowed, forceSequences -> forceLetters) plus the unified per-base
   * width threshold, so the reference band flips between letters and color
   * blocks at the exact same zoom as the reads themselves.
   */
  createReferenceSequenceDisplay(subsequence, viewport, referenceHeight, settings) {
    console.log(
      `🔍 [createReferenceSequenceDisplay] Creating high-quality reference display for ${subsequence.length} bases`
    );

    // Create container for the reference sequence display
    const seqDisplay = document.createElement('div');
    seqDisplay.className = 'reference-sequence-display reference-canvas-container';
    seqDisplay.style.cssText = `
            position: relative;
            width: 100%;
            height: 100%;
            overflow: hidden;
        `;

    // Generate unique ID for this reference display instance
    const displayId = `reference-display-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    seqDisplay.setAttribute('data-display-id', displayId);

    // Check if CanvasSequenceRenderer is available
    if (typeof CanvasSequenceRenderer === 'undefined') {
      console.warn(
        '⚠️ [createReferenceSequenceDisplay] CanvasSequenceRenderer not available, falling back to DOM rendering'
      );
      return this.createReferenceSequenceDisplayFallback(subsequence, viewport, referenceHeight);
    }

    // Create Canvas renderer with optimized options for reference display
    const canvasOptions = {
      fontSize: 12, // Slightly smaller for reference
      fontFamily: 'Courier New, monospace',
      fontWeight: 'bold',
      backgroundColor: 'transparent',
      adaptiveHeight: true,
      minHeight: referenceHeight,
      maxHeight: referenceHeight,
      padding: 1, // Minimal padding for reference
      // Unified letters-vs-blocks behavior, mirroring the reads' own toggles so
      // the reference band and the reads switch at the same zoom.
      lettersAllowed: settings.showSequences !== false,
      forceLetters: settings.forceSequences || false,
      letterMinPxPerBase: TrackRenderer.SEQUENCE_LETTER_MIN_PX_PER_BP,
    };

    try {
      const canvasRenderer = new CanvasSequenceRenderer(seqDisplay, subsequence, viewport, canvasOptions);

      // Store renderer for cleanup and updates (use WeakMap to avoid circular references)
      if (!this.referenceCanvasRenderers) {
        this.referenceCanvasRenderers = new Map();
      }
      this.referenceCanvasRenderers.set(displayId, canvasRenderer);

      console.log('✅ [createReferenceSequenceDisplay] Canvas reference renderer created successfully');

      return seqDisplay;
    } catch (error) {
      console.error('❌ [createReferenceSequenceDisplay] Failed to create Canvas renderer:', error);
      // Fall back to DOM rendering if Canvas fails
      return this.createReferenceSequenceDisplayFallback(subsequence, viewport, referenceHeight);
    }
  }

  /**
   * Fallback DOM-based reference sequence display for compatibility
   */
  createReferenceSequenceDisplayFallback(subsequence, viewport, referenceHeight) {
    console.log('🔄 [createReferenceSequenceDisplayFallback] Using DOM fallback for reference display');

    const seqDisplay = document.createElement('div');
    seqDisplay.className = 'reference-sequence-display reference-dom-fallback';
    seqDisplay.style.cssText = `
            position: relative;
            width: 100%;
            height: 100%;
            overflow: hidden;
            white-space: nowrap;
            display: flex;
            align-items: center;
        `;

    // Use simplified DOM rendering with adaptive sizing
    const sequenceLength = subsequence.length;

    // Create sequence bases with positioning
    for (let i = 0; i < subsequence.length; i++) {
      const baseElement = this.createReferenceBaseElement(subsequence[i], i, viewport, sequenceLength, referenceHeight);
      seqDisplay.appendChild(baseElement);
    }

    // Apply adaptive sizing after DOM is rendered
    setTimeout(() => {
      this.adjustReferenceSequenceDisplay(seqDisplay, subsequence, viewport, referenceHeight);
    }, 50);

    return seqDisplay;
  }

  /**
   * Create individual base element for reference sequence
   */
  createReferenceBaseElement(base, index, viewport, sequenceLength, height) {
    const baseElement = document.createElement('span');
    baseElement.className = `base-${base.toLowerCase()} reference-base-inline`;
    baseElement.textContent = base;

    // Calculate exact positioning to fill entire container
    const exactCharWidth = 100 / sequenceLength; // Use percentage-based width
    const leftPosition = index * exactCharWidth;

    baseElement.style.cssText = `
            position: absolute;
            left: ${leftPosition}%;
            width: ${exactCharWidth}%;
            height: 100%;
            font-size: 12px;
            font-family: 'Courier New', monospace;
            font-weight: bold;
            color: ${this.getBaseColor(base)};
            display: flex;
            align-items: center;
            justify-content: center;
            box-sizing: border-box;
        `;

    // Add tooltip with position info
    // Source positions are 0-based; user-facing coordinates are 1-based.
    const circularSequenceLength = this.getSequenceLength();
    const position =
      this.isCircularModeEnabled() && circularSequenceLength > 0
        ? this.normalizeCircularPosition(viewport.start + index, circularSequenceLength)
        : viewport.start + index;
    baseElement.title = `Position: ${position + 1}, Base: ${base}`;

    return baseElement;
  }

  /**
   * Adjust reference sequence display after DOM is rendered
   */
  adjustReferenceSequenceDisplay(seqDisplay, subsequence, viewport, height) {
    if (!seqDisplay.parentElement) return;

    // Get actual container width
    const containerWidth = seqDisplay.parentElement.getBoundingClientRect().width || 800;
    const sequenceLength = subsequence.length;

    // Calculate optimal font size for reference display
    const availableWidth = containerWidth;
    const maxCharWidth = availableWidth / sequenceLength;

    // Reference sequence should be slightly smaller than main sequence
    const maxFontSize = Math.min(height * 0.7, 14); // 70% of height, max 14px
    const minFontSize = 6;

    let fontSize = maxFontSize;
    let estimatedCharWidth = fontSize * 0.6;

    // Adjust font size to fit
    while (estimatedCharWidth > maxCharWidth && fontSize > minFontSize) {
      fontSize -= 0.25;
      estimatedCharWidth = fontSize * 0.6;
    }

    const finalFontSize = Math.max(minFontSize, Math.min(maxFontSize, fontSize));

    console.log('🔧 [adjustReferenceSequenceDisplay] Adjusted reference display:', {
      containerWidth,
      sequenceLength,
      finalFontSize,
      maxCharWidth: maxCharWidth.toFixed(2),
    });

    // Update all base elements with new font size
    const baseElements = seqDisplay.querySelectorAll('.reference-base-inline');
    const exactCharWidth = 100 / baseElements.length;

    baseElements.forEach((element, index) => {
      const leftPosition = index * exactCharWidth;
      element.style.left = `${leftPosition}%`;
      element.style.width = `${exactCharWidth}%`;
      element.style.fontSize = `${finalFontSize}px`;
    });
  }

  /**
   * Get base color for reference sequence display
   */

  /**
   * Create sequence visualization for Genes & Features track
   * Positioned between secondary ruler and gene elements
   */
  createGenesSequenceVisualization(trackContent, viewport, sequenceHeight, settings) {
    console.log(
      `🧬 [createGenesSequenceVisualization] Creating sequence display for genes track: ${viewport.start}-${viewport.end}, height: ${sequenceHeight}`
    );

    // Get reference sequence from genome browser
    const referenceSequence = this.getReferenceSequence(viewport.start, viewport.end);
    console.log(
      `🧬 [createGenesSequenceVisualization] Got reference sequence: ${referenceSequence ? referenceSequence.length + ' bases' : 'null'}`
    );

    // Check if detailed ruler exists to position sequence below it
    const detailedRulerElement = trackContent.querySelector('.detailed-ruler-container');
    let topOffset = 0;
    if (detailedRulerElement) {
      const rulerHeight = parseInt(getComputedStyle(detailedRulerElement).height) || 35;
      topOffset = rulerHeight;
    }

    // Create sequence container
    const sequenceContainer = document.createElement('div');
    sequenceContainer.className = 'genes-sequence-visualization';
    sequenceContainer.style.cssText = `
            position: absolute;
            top: ${topOffset}px;
            left: 0;
            right: 0;
            height: ${sequenceHeight}px;
            background: linear-gradient(to bottom, #f8f9fa 0%, #e9ecef 100%);
            border-bottom: 1px solid #ced4da;
            margin-bottom: 2px;
            z-index: 5;
            overflow: hidden;
        `;

    if (!referenceSequence) {
      console.warn(`🧬 [createGenesSequenceVisualization] No reference sequence available, creating placeholder`);

      // Create placeholder text when no reference sequence is available
      // Do not create placeholder text when no reference sequence is available
      console.warn(`🧬 [createGenesSequenceVisualization] No reference sequence available, skipping (clean view)`);
      return 0; // Return 0 height
    } else {
      // Use the same high-quality renderer as Single-line sequence track
      const sequenceDisplay = this.createReferenceSequenceDisplay(
        referenceSequence,
        viewport,
        sequenceHeight,
        settings
      );
      sequenceContainer.appendChild(sequenceDisplay);
    }

    trackContent.appendChild(sequenceContainer);

    console.log(
      `✅ [createGenesSequenceVisualization] Genes sequence visualization created with height: ${sequenceHeight}px`
    );

    return sequenceHeight;
  }

  /**
   * Render reference sequence text in SVG
   */
  renderReferenceSequenceInSVG(svg, referenceSequence, viewport, height, settings) {
    console.log(
      `🔍 [renderReferenceSequenceInSVG] Rendering ${referenceSequence.length} bases, viewport: ${viewport.start}-${viewport.end}`
    );

    // Calculate optimal font size based on available space for each base
    const availableWidth = 100; // SVG viewBox width
    const availableHeight = height;

    // Calculate space per base and determine optimal font size
    const spacePerBase = availableWidth / referenceSequence.length;

    // Font size calculation: balance between height constraint and width constraint
    const heightBasedFontSize = availableHeight * 0.6; // 60% of available height
    const widthBasedFontSize = spacePerBase * 0.8; // 80% of available width per base

    // Use the smaller of the two constraints, with reasonable min/max limits
    const optimalFontSize = Math.min(
      heightBasedFontSize,
      widthBasedFontSize,
      14 // max font size
    );
    const fontSize = Math.max(optimalFontSize, 4); // min font size

    // Determine if font is readable (not too small)
    const isReadable = fontSize >= 6;

    console.log(
      `🔍 [renderReferenceSequenceInSVG] spacePerBase: ${spacePerBase.toFixed(2)}, fontSize: ${fontSize.toFixed(1)}, isReadable: ${isReadable}`
    );

    if (isReadable) {
      // Font is readable - show actual sequence bases
      if (spacePerBase >= 8) {
        // Enough space per base - show all bases
        console.log(`🔍 [renderReferenceSequenceInSVG] Showing all ${referenceSequence.length} bases`);
        for (let i = 0; i < referenceSequence.length; i++) {
          const base = referenceSequence[i];
          const x = ((i + 0.5) / referenceSequence.length) * 100; // Center each base
          this.createBaseElement(svg, base, x, height / 2, fontSize, settings);
        }
      } else {
        // Limited space - show sampled bases with intelligent spacing
        const minSpacePerBase = 6; // Minimum 6px per base for visibility
        const maxBases = Math.max(1, Math.floor(availableWidth / minSpacePerBase));
        const sampleStep = Math.ceil(referenceSequence.length / maxBases);
        console.log(
          `🔍 [renderReferenceSequenceInSVG] Showing sampled bases: ${maxBases} of ${referenceSequence.length} (step: ${sampleStep})`
        );

        for (let i = 0; i < referenceSequence.length && Math.floor(i / sampleStep) < maxBases; i += sampleStep) {
          const base = referenceSequence[i];
          const sampleIndex = Math.floor(i / sampleStep);
          const x = ((sampleIndex + 0.5) / maxBases) * 100;
          this.createBaseElement(svg, base, x, height / 2, fontSize, settings);
        }
      }
    } else {
      // Font too small to be readable - show background pattern only
      console.log(
        `🔍 [renderReferenceSequenceInSVG] Font too small (${fontSize.toFixed(1)}px), showing background pattern`
      );

      // Create subtle background pattern to indicate reference sequence presence
      const backgroundRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      backgroundRect.setAttribute('x', '0');
      backgroundRect.setAttribute('y', '0');
      backgroundRect.setAttribute('width', '100');
      backgroundRect.setAttribute('height', height);
      backgroundRect.setAttribute('fill', '#f8f9fa');
      backgroundRect.setAttribute('stroke', '#dee2e6');
      backgroundRect.setAttribute('stroke-width', '0.5');
      svg.appendChild(backgroundRect);

      // Add subtle pattern to indicate this is reference sequence area
      const pattern = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
      const patternDef = document.createElementNS('http://www.w3.org/2000/svg', 'pattern');
      patternDef.setAttribute('id', 'refPattern');
      patternDef.setAttribute('x', '0');
      patternDef.setAttribute('y', '0');
      patternDef.setAttribute('width', '4');
      patternDef.setAttribute('height', '4');
      patternDef.setAttribute('patternUnits', 'userSpaceOnUse');

      const patternRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      patternRect.setAttribute('width', '2');
      patternRect.setAttribute('height', '2');
      patternRect.setAttribute('fill', '#e9ecef');

      patternDef.appendChild(patternRect);
      pattern.appendChild(patternDef);
      svg.appendChild(pattern);

      const patternOverlay = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      patternOverlay.setAttribute('x', '0');
      patternOverlay.setAttribute('y', '0');
      patternOverlay.setAttribute('width', '100');
      patternOverlay.setAttribute('height', height);
      patternOverlay.setAttribute('fill', 'url(#refPattern)');
      svg.appendChild(patternOverlay);
    }
  }

  /**
   * Create a single base element for reference sequence display with optimal positioning
   */
  createBaseElement(svg, base, x, y, fontSize, settings) {
    const textElement = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    textElement.setAttribute('x', x);
    textElement.setAttribute('y', y);
    textElement.setAttribute('font-size', `${fontSize}px`);
    textElement.setAttribute('font-family', settings.referenceFontFamily || 'Monaco, "Courier New", monospace');
    textElement.setAttribute('font-weight', '600'); // Slightly bold for better visibility
    textElement.setAttribute('text-anchor', 'middle');
    textElement.setAttribute('dominant-baseline', 'central');
    textElement.setAttribute('fill', this.getBaseColor(base));
    textElement.textContent = base.toUpperCase();

    svg.appendChild(textElement);
  }

  /**
   * Get color for DNA base - using standard biochemical color scheme
   */

  /**
   * Create reference sequence visualization between coverage and reads
   */
  createReferenceSequenceVisualization(trackContent, chromosome, viewport, referenceHeight, coverageHeight, settings) {
    // Get reference sequence for current viewport
    const sequence = this.getReferenceSequence(viewport.start, viewport.end, chromosome);
    if (!sequence || sequence.length === 0) {
      console.warn('No reference sequence available for viewport:', viewport);
      return;
    }

    // Calculate how many bases can fit in the current view
    // Use the viewport width calculation that matches the main tracks
    const containerWidth =
      this.getCurrentViewport().pixelWidth ||
      trackContent.getBoundingClientRect().width ||
      trackContent.offsetWidth ||
      800;

    // Create reference container
    const referenceContainer = document.createElement('div');
    referenceContainer.className = 'reference-sequence-visualization';
    referenceContainer.style.cssText = `
            position: absolute;
            top: ${coverageHeight}px;
            left: 0;
            width: ${containerWidth}px;
            height: ${referenceHeight}px;
            background: linear-gradient(to bottom, #f0f8ff 0%, #e6f3ff 100%);
            border-bottom: 1px solid #b3d9ff;
            border-top: 1px solid #b3d9ff;
            overflow: hidden;
            z-index: 2;
            font-family: 'Courier New', 'Monaco', 'Consolas', monospace;
        `;
    const viewRange = viewport.end - viewport.start;
    const basesPerPixel = viewRange / containerWidth;

    // Determine display mode based on zoom level
    if (basesPerPixel <= 1) {
      // High zoom - show individual bases
      this.renderIndividualBases(referenceContainer, sequence, viewport, referenceHeight, containerWidth);
    } else if (basesPerPixel <= 10) {
      // Medium zoom - show bases with reduced detail
      this.renderReducedBases(referenceContainer, sequence, viewport, referenceHeight, containerWidth);
    } else {
      // Low zoom - show summary information
      this.renderSequenceSummary(referenceContainer, sequence, viewport, referenceHeight);
    }

    // Add position labels
    this.addReferencePositionLabels(referenceContainer, viewport, referenceHeight);

    trackContent.appendChild(referenceContainer);

    console.log(
      `🧬 Reference sequence visualization created: ${sequence.length} bases, zoom level: ${basesPerPixel.toFixed(2)} bp/px`
    );
  }

  /**
   * Render individual bases for high zoom levels
   */
  renderIndividualBases(container, sequence, viewport, height, containerWidth) {
    const basesContainer = document.createElement('div');
    basesContainer.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            height: 100%;
            display: flex;
            align-items: center;
            padding: 0 2px;
            box-sizing: border-box;
        `;

    const baseWidth = containerWidth / sequence.length;
    const fontSize = Math.min(12, Math.max(8, baseWidth * 0.8));

    for (let i = 0; i < sequence.length; i++) {
      const base = sequence[i].toUpperCase();
      const baseElement = document.createElement('div');
      baseElement.textContent = base;
      baseElement.style.cssText = `
                width: ${baseWidth}px;
                height: ${height - 4}px;
                display: flex;
                align-items: center;
                justify-content: center;
                font-size: ${fontSize}px;
                font-weight: bold;
                color: ${this.getBaseColor(base)};
                background: ${this.getBaseBackground(base)};
                border: 1px solid rgba(0,0,0,0.1);
                box-sizing: border-box;
                text-align: center;
                line-height: 1;
                flex-shrink: 0;
            `;
      basesContainer.appendChild(baseElement);
    }

    container.appendChild(basesContainer);
  }

  /**
   * Render bases with reduced detail for medium zoom levels
   */
  renderReducedBases(container, sequence, viewport, height, containerWidth) {
    const basesContainer = document.createElement('div');
    basesContainer.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            height: 100%;
            display: flex;
            align-items: center;
            padding: 0 2px;
            box-sizing: border-box;
        `;

    // Group bases into chunks for better visibility
    const chunkSize = Math.max(1, Math.floor(sequence.length / 100));
    const chunks = [];

    for (let i = 0; i < sequence.length; i += chunkSize) {
      const chunk = sequence.substring(i, Math.min(i + chunkSize, sequence.length));
      chunks.push(chunk);
    }

    const chunkWidth = containerWidth / chunks.length;

    chunks.forEach((chunk, index) => {
      const chunkElement = document.createElement('div');
      const dominantBase = this.getDominantBase(chunk);
      chunkElement.textContent = dominantBase;
      chunkElement.style.cssText = `
                width: ${chunkWidth}px;
                height: ${height - 4}px;
                display: flex;
                align-items: center;
                justify-content: center;
                font-size: 10px;
                font-weight: bold;
                color: ${this.getBaseColor(dominantBase)};
                background: ${this.getBaseBackground(dominantBase)};
                border: 1px solid rgba(0,0,0,0.1);
                box-sizing: border-box;
                flex-shrink: 0;
            `;
      basesContainer.appendChild(chunkElement);
    });

    container.appendChild(basesContainer);
  }

  /**
   * Render sequence summary for low zoom levels
   */
  renderSequenceSummary(container, sequence, viewport, height) {
    const summaryDiv = document.createElement('div');
    const gcContent = this.calculateGCContent(sequence);
    const length = sequence.length;

    summaryDiv.style.cssText = `
            position: absolute;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            background: rgba(255,255,255,0.9);
            padding: 2px 8px;
            border-radius: 4px;
            font-size: 10px;
            font-weight: 600;
            color: #495057;
            text-align: center;
            box-shadow: 0 1px 3px rgba(0,0,0,0.1);
        `;
    summaryDiv.textContent = `${length.toLocaleString()} bp | GC: ${gcContent.toFixed(1)}%`;

    container.appendChild(summaryDiv);
  }

  /**
   * Add position labels to reference sequence
   */
  addReferencePositionLabels(container, viewport, height) {
    const labelsDiv = document.createElement('div');
    labelsDiv.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            height: 10px;
            font-size: 8px;
            color: #6c757d;
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 0 2px;
            pointer-events: none;
        `;

    const startLabel = document.createElement('span');
    startLabel.textContent = viewport.start.toLocaleString();
    const endLabel = document.createElement('span');
    endLabel.textContent = viewport.end.toLocaleString();

    labelsDiv.appendChild(startLabel);
    labelsDiv.appendChild(endLabel);

    container.appendChild(labelsDiv);
  }

  /**
   * Get color for DNA base
   */
  getBaseColor(base) {
    const colors = {
      A: '#e74c3c',
      T: '#3498db',
      G: '#2ecc71',
      C: '#f39c12',
      N: '#95a5a6',
    };
    return colors[base] || '#95a5a6';
  }

  /**
   * Get background color for DNA base
   */
  getBaseBackground(base) {
    const backgrounds = {
      A: 'rgba(231, 76, 60, 0.1)',
      T: 'rgba(52, 152, 219, 0.1)',
      G: 'rgba(46, 204, 113, 0.1)',
      C: 'rgba(243, 156, 18, 0.1)',
      N: 'rgba(149, 165, 166, 0.1)',
    };
    return backgrounds[base] || 'rgba(149, 165, 166, 0.1)';
  }

  /**
   * Get dominant base in a sequence chunk
   */
  getDominantBase(sequence) {
    const counts = { A: 0, T: 0, G: 0, C: 0, N: 0 };
    for (const base of sequence.toUpperCase()) {
      if (counts[base] !== undefined) counts[base]++;
    }
    return Object.keys(counts).reduce((a, b) => (counts[a] > counts[b] ? a : b));
  }

  /**
   * Calculate GC content percentage
   */
  calculateGCContent(sequence) {
    const gc = (sequence.match(/[GC]/gi) || []).length;
    return (gc / sequence.length) * 100;
  }

  /**
   * Setup event listeners for reads settings
   */
  setupGenesSettingsEventListeners(bodyElement) {
    // Set up tabs switching
    const tabButtons = bodyElement.querySelectorAll('.llm-provider-tabs .tab-button');
    const tabPanels = bodyElement.querySelectorAll('.llm-provider-config .tab-content');

    tabButtons.forEach(button => {
      button.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();

        const targetTab = button.getAttribute('data-tab');

        // Remove active class from all buttons and panels
        tabButtons.forEach(btn => btn.classList.remove('active'));
        tabPanels.forEach(panel => panel.classList.remove('active'));

        // Add active class to clicked button
        button.classList.add('active');

        // Show corresponding panel
        const targetPanel = bodyElement.querySelector(`#${targetTab}-tab`);
        if (targetPanel) {
          targetPanel.classList.add('active');
        }
      });
    });

    // Wheel zoom sensitivity slider
    const zoomSensitivitySlider = bodyElement.querySelector('#genesWheelZoomSensitivity');
    const zoomSensitivityValue = bodyElement.querySelector('#genesWheelZoomSensitivityValue');

    if (zoomSensitivitySlider && zoomSensitivityValue) {
      // Update display value in real-time as user drags slider
      zoomSensitivitySlider.addEventListener('input', e => {
        zoomSensitivityValue.textContent = e.target.value;
      });

      // Note: Setting will be applied when Apply button is clicked
      zoomSensitivitySlider.addEventListener('change', e => {
        console.log(
          `🔧 [setupGenesSettingsEventListeners] Zoom sensitivity changed to: ${e.target.value} (will apply on Apply button)`
        );
      });
    }

    // Override global zoom checkbox - setting will be applied when Apply button is clicked
    const overrideGlobalZoomCheckbox = bodyElement.querySelector('#genesOverrideGlobalZoom');
    if (overrideGlobalZoomCheckbox) {
      overrideGlobalZoomCheckbox.addEventListener('change', e => {
        console.log(
          `🔧 [setupGenesSettingsEventListeners] Override global zoom changed to: ${e.target.checked} (will apply on Apply button)`
        );
      });
    }

    // Sequence display checkbox - enables/disables sequence height input
    const showSequenceCheckbox = bodyElement.querySelector('#genesShowSequence');
    const sequenceHeightInput = bodyElement.querySelector('#genesSequenceHeight');

    if (showSequenceCheckbox && sequenceHeightInput) {
      showSequenceCheckbox.addEventListener('change', e => {
        sequenceHeightInput.disabled = !e.target.checked;
        console.log(
          `🔧 [setupGenesSettingsEventListeners] Show sequence changed to: ${e.target.checked} (will apply on Apply button)`
        );
      });
    }

    // Highlight effect selection - setting will be applied when Apply button is clicked
    const highlightEffectSelect = bodyElement.querySelector('#genesHighlightEffect');
    if (highlightEffectSelect) {
      highlightEffectSelect.addEventListener('change', e => {
        console.log(
          `🔧 [setupGenesSettingsEventListeners] Highlight effect changed to: ${e.target.value} (will apply on Apply button)`
        );
      });
    }

    // Auto-highlight sequence checkbox - setting will be applied when Apply button is clicked
    const autoHighlightSequenceCheckbox = bodyElement.querySelector('#genesAutoHighlightSequence');
    if (autoHighlightSequenceCheckbox) {
      autoHighlightSequenceCheckbox.addEventListener('change', e => {
        console.log(
          `🔧 [setupGenesSettingsEventListeners] Auto-highlight sequence changed to: ${e.target.checked} (will apply on Apply button)`
        );
      });
    }
  }

  setupReadsSettingsEventListeners(bodyElement) {
    this.setupSettingsTabs(bodyElement, '.reads-settings-tabs');

    // Sampling mode toggle
    const samplingModeSelect = bodyElement.querySelector('#readsSamplingMode');
    if (samplingModeSelect) {
      samplingModeSelect.addEventListener('change', () => {
        const mode = samplingModeSelect.value;
        const percentageGroup = bodyElement.querySelector('#readsSamplingPercentageGroup');
        const countGroup = bodyElement.querySelector('#readsSamplingCountGroup');
        if (percentageGroup && countGroup) {
          if (mode === 'percentage') {
            percentageGroup.style.display = 'block';
            countGroup.style.display = 'none';
          } else {
            percentageGroup.style.display = 'none';
            countGroup.style.display = 'block';
          }
        }
      });
    }

    // Rendering mode selection - no immediate application, only on Apply button
    const renderingModeSelect = bodyElement.querySelector('#readsRenderingMode');
    if (renderingModeSelect) {
      // Only add visual feedback, actual application happens on Apply button
      renderingModeSelect.addEventListener('change', () => {
        console.log(
          `🔧 [setupReadsSettingsEventListeners] Rendering mode selection changed to: ${renderingModeSelect.value} (will apply on Apply button)`
        );
      });
    }

    // Coverage visualization toggle
    const coverageCheckbox = bodyElement.querySelector('#readsShowCoverage');
    const coverageHeightGroup = bodyElement.querySelector('#coverageHeightGroup');
    const coverageColorGroup = bodyElement.querySelector('#coverageColorGroup');
    const coverageStrokeColorGroup = bodyElement.querySelector('#coverageStrokeColorGroup');

    if (coverageCheckbox) {
      const toggleCoverageSettings = () => {
        const isChecked = coverageCheckbox.checked;
        if (coverageHeightGroup) coverageHeightGroup.style.display = isChecked ? 'block' : 'none';
        if (coverageColorGroup) coverageColorGroup.style.display = isChecked ? 'block' : 'none';
        if (coverageStrokeColorGroup) coverageStrokeColorGroup.style.display = isChecked ? 'block' : 'none';
      };

      coverageCheckbox.addEventListener('change', toggleCoverageSettings);
      toggleCoverageSettings(); // Initial state
    }

    // Reference sequence visualization toggle
    const referenceCheckbox = bodyElement.querySelector('#readsShowReference');
    const referenceHeightGroup = bodyElement.querySelector('#referenceHeightGroup');
    const referenceFontSizeGroup = bodyElement.querySelector('#referenceFontSizeGroup');
    const referenceFontFamilyGroup = bodyElement.querySelector('#referenceFontFamilyGroup');

    if (referenceCheckbox) {
      const toggleReferenceSettings = () => {
        const isChecked = referenceCheckbox.checked;
        if (referenceHeightGroup) referenceHeightGroup.style.display = isChecked ? 'block' : 'none';
        if (referenceFontSizeGroup) referenceFontSizeGroup.style.display = isChecked ? 'block' : 'none';
        if (referenceFontFamilyGroup) referenceFontFamilyGroup.style.display = isChecked ? 'block' : 'none';
      };

      referenceCheckbox.addEventListener('change', toggleReferenceSettings);
      toggleReferenceSettings(); // Initial state
    }

    // Sequence display toggle
    const sequenceCheckbox = bodyElement.querySelector('#readsShowSequences');
    const forceSequencesGroup = bodyElement.querySelector('#readsForceSequencesGroup');
    const autoFontSizeGroup = bodyElement.querySelector('#readsAutoFontSizeGroup');
    const sequenceThresholdGroup = bodyElement.querySelector('#readsSequenceThresholdGroup');
    const referenceFontGroup = bodyElement.querySelector('#readsReferenceFontGroup');
    const sequenceFontGroup = bodyElement.querySelector('#readsSequenceFontGroup');
    const mismatchColorGroup = bodyElement.querySelector('#readsMismatchColorGroup');
    const sequenceFontSizeGroup = bodyElement.querySelector('#readsSequenceFontSizeGroup');
    const sequenceHeightGroup = bodyElement.querySelector('#readsSequenceHeightGroup');

    // Force sequences toggle - define first so it can be used by main toggle
    const forceSequenceCheckbox = bodyElement.querySelector('#readsForceSequences');
    let updateForceSequenceSettings = () => {}; // Default empty function

    if (forceSequenceCheckbox) {
      updateForceSequenceSettings = () => {
        const isSequenceEnabled = sequenceCheckbox ? sequenceCheckbox.checked : false;
        const isForceEnabled = forceSequenceCheckbox.checked;

        if (sequenceThresholdGroup) {
          sequenceThresholdGroup.style.display = isSequenceEnabled && !isForceEnabled ? 'block' : 'none';
        }
        if (autoFontSizeGroup) {
          autoFontSizeGroup.style.display = isSequenceEnabled && isForceEnabled ? 'block' : 'none';
        }
        if (sequenceFontGroup) {
          // Hide manual font size when auto font size is enabled
          const autoFontCheckbox = bodyElement.querySelector('#readsAutoFontSize');
          const isAutoFont = autoFontCheckbox ? autoFontCheckbox.checked : true;
          const shouldShowFontGroup = isSequenceEnabled && (!isForceEnabled || !isAutoFont);
          sequenceFontGroup.style.display = shouldShowFontGroup ? 'block' : 'none';
        }
      };

      forceSequenceCheckbox.addEventListener('change', updateForceSequenceSettings);
      updateForceSequenceSettings(); // Initial state
    }

    if (sequenceCheckbox) {
      const toggleSequenceSettings = () => {
        const isChecked = sequenceCheckbox.checked;
        if (forceSequencesGroup) forceSequencesGroup.style.display = isChecked ? 'block' : 'none';
        if (sequenceFontGroup) sequenceFontGroup.style.display = isChecked ? 'block' : 'none';
        if (sequenceFontSizeGroup) sequenceFontSizeGroup.style.display = isChecked ? 'block' : 'none';
        if (sequenceHeightGroup) sequenceHeightGroup.style.display = isChecked ? 'block' : 'none';
        // Mismatch highlighting is independent of sequence display (visible
        // at every zoom level, matching Canvas), so its controls stay
        // visible regardless of the sequence-display toggle.

        // Update force sequences dependent controls
        updateForceSequenceSettings();
      };

      sequenceCheckbox.addEventListener('change', toggleSequenceSettings);
      toggleSequenceSettings(); // Initial state
    }

    // Auto font size toggle
    const autoFontCheckbox = bodyElement.querySelector('#readsAutoFontSize');
    if (autoFontCheckbox) {
      const updateAutoFontSettings = () => {
        const isAutoEnabled = autoFontCheckbox.checked;
        if (sequenceFontGroup) {
          const sequenceEnabled = sequenceCheckbox ? sequenceCheckbox.checked : false;
          const forceEnabled = forceSequenceCheckbox ? forceSequenceCheckbox.checked : false;
          const shouldShowFontGroup = sequenceEnabled && (!forceEnabled || !isAutoEnabled);
          sequenceFontGroup.style.display = shouldShowFontGroup ? 'block' : 'none';
        }
      };

      autoFontCheckbox.addEventListener('change', updateAutoFontSettings);
      updateAutoFontSettings(); // Initial state
    }

    // Highlight mismatches toggle
    const highlightMismatchesCheckbox = bodyElement.querySelector('#readsHighlightMismatches');
    if (highlightMismatchesCheckbox && mismatchColorGroup) {
      const toggleMismatchColorSettings = () => {
        mismatchColorGroup.style.display = highlightMismatchesCheckbox.checked ? 'block' : 'none';
      };

      highlightMismatchesCheckbox.addEventListener('change', toggleMismatchColorSettings);
      toggleMismatchColorSettings(); // Initial state
    }

    // Reference sequence font toggle
    const referenceFontCheckbox = bodyElement.querySelector('#readsShowReference');
    if (referenceFontCheckbox && referenceFontGroup) {
      const toggleReferenceFontSettings = () => {
        const isChecked = referenceFontCheckbox.checked;
        referenceFontGroup.style.display = isChecked ? 'block' : 'none';
      };

      referenceFontCheckbox.addEventListener('change', toggleReferenceFontSettings);
      toggleReferenceFontSettings(); // Initial state
    }
  }

  /**
   * Setup event listeners for variants track settings
   */
  setupVariantsSettingsEventListeners(bodyElement) {
    this.setupSettingsTabs(bodyElement, '.variants-settings-tabs');

    // Color mode selection - show/hide custom color group
    const colorModeSelect = bodyElement.querySelector('#variantsColorMode');
    const customColorGroup = bodyElement.querySelector('#customColorGroup');

    if (colorModeSelect && customColorGroup) {
      const toggleCustomColor = () => {
        const isCustom = colorModeSelect.value === 'custom';
        customColorGroup.style.display = isCustom ? 'block' : 'none';
      };

      colorModeSelect.addEventListener('change', toggleCustomColor);
      toggleCustomColor(); // Initial state
    }
  }

  /**
   * Setup event listeners for sequence track settings
   */
  setupSequenceSettingsEventListeners(bodyElement) {
    // Reflect the current line height / spacing in the selects (static options).
    const seqSettings = this.getTrackSettings('sequence') || {};
    const seqUtils = this.genomeBrowser?.sequenceUtils;
    const lineHeightSelect = bodyElement.querySelector('#sequenceLineHeight');
    if (lineHeightSelect) lineHeightSelect.value = String(seqSettings.lineHeight ?? seqUtils?.lineHeight ?? 28);
    const lineSpacingSelect = bodyElement.querySelector('#sequenceLineSpacing');
    if (lineSpacingSelect) lineSpacingSelect.value = String(seqSettings.lineSpacing ?? seqUtils?.lineSpacing ?? 8);
    this.setupSettingsTabs(bodyElement, '.sequence-settings-tabs');

    const colorModeSelect = bodyElement.querySelector('#sequenceColorMode');
    const uniformColorSettings = bodyElement.querySelector('#uniformColorSettings');
    const geneColorSettings = bodyElement.querySelector('#geneColorSettings');
    const baseColorSettings = bodyElement.querySelector('#baseColorSettings');

    if (colorModeSelect) {
      colorModeSelect.addEventListener('change', () => {
        const value = colorModeSelect.value;
        if (uniformColorSettings) uniformColorSettings.style.display = value === 'uniform' ? 'block' : 'none';
        if (geneColorSettings) geneColorSettings.style.display = value === 'geneColors' ? 'block' : 'none';
        if (baseColorSettings) baseColorSettings.style.display = value === 'baseColors' ? 'block' : 'none';
      });
    }
  }

  /**
   * Setup event listeners for GC track settings
   */
  setupGCSettingsEventListeners(bodyElement) {
    this.setupSettingsTabs(bodyElement, '.gc-settings-tabs');
  }

  /**
   * Setup event listeners for WIG tracks settings
   */
  setupWIGTracksSettingsEventListeners(bodyElement) {
    this.setupSettingsTabs(bodyElement, '.wig-settings-tabs');
  }

  /**
   * Setup event listeners for Actions track settings
   */
  setupActionsSettingsEventListeners(bodyElement) {
    this.setupSettingsTabs(bodyElement, '.actions-settings-tabs');
  }

  /**
   * Setup event listeners for Primers track settings
   */
  setupPrimersSettingsEventListeners(bodyElement) {
    this.setupSettingsTabs(bodyElement, '.primers-settings-tabs');
  }

  /**
   * Wire the tab strip shared by the track settings panels: clicking a button
   * activates its button and the matching `#<data-tab>-tab` panel.
   */
  setupSettingsTabs(bodyElement, containerSelector) {
    const tabButtons = bodyElement.querySelectorAll(`${containerSelector} .tab-button`);
    const tabPanels = bodyElement.querySelectorAll(`${containerSelector} .tab-content`);

    tabButtons.forEach(button => {
      button.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();

        tabButtons.forEach(btn => btn.classList.remove('active'));
        tabPanels.forEach(panel => panel.classList.remove('active'));

        button.classList.add('active');
        bodyElement.querySelector(`#${button.getAttribute('data-tab')}-tab`)?.classList.add('active');
      });
    });
  }

  /**
   * Setup event listeners for default / BLAST track settings
   */
  setupDefaultSettingsEventListeners(bodyElement) {
    this.setupSettingsTabs(bodyElement, '.default-settings-tabs');
  }

  /**
   * Show context menu for gene elements
   */
  showGeneContextMenu(event, gene) {
    // Remove any existing context menu
    const existingMenu = document.querySelector('.gene-context-menu');
    if (existingMenu) {
      existingMenu.remove();
    }

    // Create context menu
    const menu = document.createElement('div');
    menu.className = 'gene-context-menu';
    menu.style.cssText = `
            position: fixed;
            left: ${event.clientX}px;
            top: ${event.clientY}px;
            background: white;
            border: 1px solid #ccc;
            border-radius: 4px;
            box-shadow: 0 2px 10px rgba(0,0,0,0.2);
            z-index: 10000;
            min-width: 180px;
            font-size: 14px;
        `;

    // Create menu items
    const menuItems = [
      {
        text: 'View Details',
        icon: 'fas fa-info-circle',
        action: () => this.showGeneDetails(gene),
      },
      {
        text: 'Open in New Tab',
        icon: 'fas fa-external-link-alt',
        action: () => {
          if (this.genomeBrowser.tabManager) {
            this.genomeBrowser.tabManager.createTabForGene(gene);
          }
        },
      },
      {
        text: 'Copy Gene Info',
        icon: 'fas fa-copy',
        action: () => {
          const geneInfo = `Gene: ${gene.name || gene.id || 'Unknown'}\nPosition: ${gene.start}-${gene.end}\nStrand: ${gene.strand}\nType: ${gene.type}`;
          navigator.clipboard.writeText(geneInfo);
        },
      },
    ];

    menuItems.forEach((item, index) => {
      const menuItem = document.createElement('div');
      menuItem.className = 'context-menu-item';
      menuItem.style.cssText = `
                padding: 8px 12px;
                cursor: pointer;
                display: flex;
                align-items: center;
                gap: 8px;
                border-bottom: ${index < menuItems.length - 1 ? '1px solid #eee' : 'none'};
            `;

      menuItem.innerHTML = `
                <i class="${item.icon}" style="color: #666; width: 14px;"></i>
                <span>${item.text}</span>
            `;

      menuItem.addEventListener('mouseenter', () => {
        menuItem.style.backgroundColor = '#f5f5f5';
      });

      menuItem.addEventListener('mouseleave', () => {
        menuItem.style.backgroundColor = 'transparent';
      });

      menuItem.addEventListener('click', () => {
        item.action();
        menu.remove();
      });

      menu.appendChild(menuItem);
    });

    // Add to document
    document.body.appendChild(menu);

    // Remove menu when clicking elsewhere
    const removeMenu = e => {
      if (!menu.contains(e.target)) {
        menu.remove();
        document.removeEventListener('click', removeMenu);
      }
    };

    setTimeout(() => {
      document.addEventListener('click', removeMenu);
    }, 0);

    // Adjust menu position if it goes off screen
    const rect = menu.getBoundingClientRect();
    if (rect.right > window.innerWidth) {
      menu.style.left = event.clientX - rect.width + 'px';
    }
    if (rect.bottom > window.innerHeight) {
      menu.style.top = event.clientY - rect.height + 'px';
    }
  }

  /**
   * Make modal resizable
   */
  makeModalResizable(modal) {
    const content = modal.querySelector('.resizable-modal-content');
    if (!content) return;

    const handles = modal.querySelectorAll('.resize-handle');
    let isResizing = false;
    let currentHandle = null;
    let startX;
    let startY;
    let startWidth;
    let startHeight;
    let startLeft;
    let startTop;

    handles.forEach(handle => {
      handle.addEventListener('mousedown', e => {
        isResizing = true;
        currentHandle = handle;
        startX = e.clientX;
        startY = e.clientY;

        const rect = content.getBoundingClientRect();
        startWidth = rect.width;
        startHeight = rect.height;
        startLeft = rect.left;
        startTop = rect.top;

        e.preventDefault();
        e.stopPropagation();
      });
    });

    document.addEventListener('mousemove', e => {
      if (!isResizing || !currentHandle) return;

      const deltaX = e.clientX - startX;
      const deltaY = e.clientY - startY;

      const handleClass = currentHandle.className;
      let newWidth = startWidth;
      let newHeight = startHeight;
      let newLeft = startLeft;
      let newTop = startTop;

      // Handle different resize directions
      if (handleClass.includes('e')) {
        newWidth = Math.max(400, startWidth + deltaX);
      }
      if (handleClass.includes('w')) {
        const widthChange = Math.min(deltaX, startWidth - 400);
        newWidth = startWidth - widthChange;
        newLeft = startLeft + widthChange;
      }
      if (handleClass.includes('s')) {
        newHeight = Math.max(300, startHeight + deltaY);
      }
      if (handleClass.includes('n')) {
        const heightChange = Math.min(deltaY, startHeight - 300);
        newHeight = startHeight - heightChange;
        newTop = startTop + heightChange;
      }

      // Apply new dimensions
      content.style.width = newWidth + 'px';
      content.style.height = newHeight + 'px';

      // Update modal dimensions to match content
      modal.style.width = newWidth + 'px';
      modal.style.height = newHeight + 'px';

      // Adjust position if resizing from left or top
      if (handleClass.includes('w') || handleClass.includes('n')) {
        modal.style.left = newLeft + 'px';
        modal.style.top = newTop + 'px';
      }
    });

    document.addEventListener('mouseup', () => {
      if (isResizing) {
        isResizing = false;
        currentHandle = null;
      }
    });
  }

  /**
   * Reset track settings to default values
   */
  resetTrackSettingsToDefaults() {
    const modal = document.getElementById('trackSettingsModal');
    const trackType = modal?.dataset.trackType;

    if (!trackType) {
      console.warn('No track type specified for reset');
      return;
    }

    if (
      confirm(
        `Are you sure you want to reset ${trackType} track settings to their default values? This action cannot be undone.`
      )
    ) {
      // Get settings from central defaults
      const settings = this._getDefaultTrackSettings(trackType) || {};

      // Apply default settings to form
      Object.keys(settings).forEach(key => {
        const capitalizedKey = key.charAt(0).toUpperCase() + key.slice(1);
        const element = modal.querySelector(
          `[name="${key}"], #${key}, #${trackType}${capitalizedKey}, #${trackType}${key}`
        );
        if (element) {
          if (element.type === 'checkbox') {
            element.checked = settings[key];
          } else {
            element.value = settings[key];
          }
          // Dispatch change event to trigger interactive dependencies (e.g. show sequence toggle)
          element.dispatchEvent(new Event('change'));
        }
      });

      // Show notification
      if (this.genomeBrowser && this.genomeBrowser.showNotification) {
        this.genomeBrowser.showNotification(`${trackType} track settings reset to defaults successfully!`, 'success');
      }
    }
  }

  /**
   * Canvas renderer management methods
   */

  /**
   * Apply drag transform to Canvas-based sequence tracks
   */
  applyCanvasDragTransform(deltaX, deltaY = 0, targetTrackType = null) {
    this.canvasRenderers.forEach((renderer, trackId) => {
      try {
        // If targetTrackType is specified, only apply to that track type
        if (targetTrackType) {
          const trackElement = document.querySelector(`[data-track-id="${trackId}"]`);
          const trackContainer = trackElement ? trackElement.closest(`[data-track-type]`) : null;
          const trackType = trackContainer ? trackContainer.getAttribute('data-track-type') : null;

          if (trackType !== targetTrackType) {
            return; // Skip this renderer
          }
        }

        renderer.applyDragTransform(deltaX, deltaY);
      } catch (error) {
        console.error(`Failed to apply drag transform to Canvas renderer ${trackId}:`, error);
      }
    });
  }

  /**
   * Reset drag transforms for all Canvas renderers
   */
  resetCanvasDragTransforms() {
    this.canvasRenderers.forEach((renderer, trackId) => {
      try {
        renderer.resetDragTransform();
      } catch (error) {
        console.error(`Failed to reset drag transform for Canvas renderer ${trackId}:`, error);
      }
    });
  }

  /**
   * Update Canvas renderers with new sequence data
   */
  updateCanvasSequence(newSequence, newViewport) {
    this.canvasRenderers.forEach((renderer, trackId) => {
      try {
        renderer.updateSequence(newSequence, newViewport);
      } catch (error) {
        console.error(`Failed to update Canvas renderer ${trackId}:`, error);
      }
    });
  }

  /**
   * Get performance statistics from all Canvas renderers
   */
  getCanvasPerformanceStats() {
    const stats = {};
    this.canvasRenderers.forEach((renderer, trackId) => {
      try {
        stats[trackId] = renderer.getPerformanceStats();
      } catch (error) {
        console.error(`Failed to get performance stats from Canvas renderer ${trackId}:`, error);
        stats[trackId] = { error: error.message };
      }
    });
    return stats;
  }

  /**
   * Clean up Canvas renderers when tracks are removed
   */
  cleanupCanvasRenderer(trackId) {
    const renderer = this.canvasRenderers.get(trackId);
    if (renderer) {
      try {
        renderer.destroy();
        this.canvasRenderers.delete(trackId);
        console.log(`✅ [TrackRenderer] Canvas renderer ${trackId} cleaned up successfully`);
      } catch (error) {
        console.error(`❌ [TrackRenderer] Failed to cleanup Canvas renderer ${trackId}:`, error);
      }
    }
  }

  /**
   * Clean up all Canvas renderers
   */
  cleanupAllCanvasRenderers() {
    console.log(`🧹 [TrackRenderer] Cleaning up ${this.canvasRenderers.size} Canvas renderers`);

    const trackIds = Array.from(this.canvasRenderers.keys());
    trackIds.forEach(trackId => {
      this.cleanupCanvasRenderer(trackId);
    });

    console.log('✅ [TrackRenderer] All Canvas renderers cleaned up');
  }

  /**
   * Clean up Canvas renderers for removed tracks
   */
  cleanupRemovedCanvasRenderers() {
    const existingTrackIds = new Set();

    // Check which Canvas containers still exist in DOM
    document.querySelectorAll('[data-track-id]').forEach(element => {
      const trackId = element.getAttribute('data-track-id');
      if (trackId) {
        existingTrackIds.add(trackId);
      }
    });

    // Clean up renderers for tracks that no longer exist
    const renderersToCleanup = [];
    this.canvasRenderers.forEach((renderer, trackId) => {
      if (!existingTrackIds.has(trackId)) {
        renderersToCleanup.push(trackId);
      }
    });

    renderersToCleanup.forEach(trackId => {
      this.cleanupCanvasRenderer(trackId);
    });

    if (renderersToCleanup.length > 0) {
      console.log(`🧹 [TrackRenderer] Cleaned up ${renderersToCleanup.length} orphaned Canvas renderers`);
    }
  }

  /**
   * Refresh a specific track to apply new settings
   */
  /**
   * Update a specific setting for a track and optionally refresh it
   */
  updateTrackSetting(trackType, settingKey, settingValue, applyImmediately = false) {
    console.log(`🔧 [updateTrackSetting] Updating ${trackType}.${settingKey} = ${settingValue}`);

    // Ensure trackSettings exists
    if (!this.trackSettings) {
      this.trackSettings = {};
    }

    // Ensure track settings exist
    if (!this.trackSettings[trackType]) {
      this.trackSettings[trackType] = this.getTrackSettings(trackType);
    }

    // Update the specific setting
    this.trackSettings[trackType][settingKey] = settingValue;

    console.log(`🔧 [updateTrackSetting] Updated ${trackType} settings:`, this.trackSettings[trackType]);

    // Save the updated settings
    this.saveTrackSettings(trackType, this.trackSettings[trackType]);

    // Apply settings immediately if requested
    if (applyImmediately) {
      console.log(`🔧 [updateTrackSetting] Applying settings immediately for ${trackType}`);
      this.applySettingsToTrack(trackType, this.trackSettings[trackType]);
    }
  }

  /**
   * Sync header toggle buttons with current settings
   */
  syncReadsToggleButtons(settings, fileId = null) {
    // Map settings keys to toggle types
    const settingToToggle = {
      showCoverage: 'readsCoverage',
      showReference: 'readsReference',
      showReads: 'readsReads',
    };

    Object.keys(settingToToggle).forEach(settingKey => {
      const toggleType = settingToToggle[settingKey];
      // Find buttons with this toggle type, then scope instance settings to the
      // matching file-backed track instead of changing every BAM header.
      const buttons = document.querySelectorAll(`.track-reads-toggle-btn[data-toggle-type="${toggleType}"]`);

      buttons.forEach(btn => {
        const buttonFileId = btn.closest('.reads-track')?.dataset?.fileId || null;
        if ((fileId || null) !== buttonFileId) return;

        const isActive = this.isReadsComponentVisible(settings, settingKey, toggleType);

        if (!fileId) {
          this.elementVisibilityStates[toggleType] = isActive;
        }

        const labels = {
          readsCoverage: 'Coverage',
          readsReference: 'Reference',
          readsReads: 'Reads',
        };
        this.updateReadsToggleButtonAppearance(btn, labels[toggleType], toggleType, isActive);
      });
    });

    const targetTracks = Array.from(document.querySelectorAll('.reads-track')).filter(
      track => (track.dataset.fileId || null) === (fileId || null)
    );
    targetTracks.forEach(track => {
      track.querySelectorAll('.reads-canvas-container[data-track-id]').forEach(container => {
        const renderer = this.canvasRenderers?.get(container.dataset.trackId);
        renderer?.updateOptions?.(settings);
      });
    });
  }

  refreshTrack(trackType) {
    console.log(`🔄 [TrackRenderer] Refreshing ${trackType} track`);

    const currentChr = document.getElementById('chromosomeSelect')?.value;
    if (!currentChr) {
      console.warn('No chromosome selected for track refresh');
      return;
    }

    // Find and remove existing track
    const existingTrack = document.querySelector(`[data-track-type="${trackType}"]`);
    if (existingTrack) {
      // Clean up any Canvas renderers for this track
      const trackId = existingTrack.querySelector('[data-track-id]')?.getAttribute('data-track-id');
      if (trackId) {
        this.cleanupCanvasRenderer(trackId);
      }
      existingTrack.remove();
    }

    // Recreate the track with new settings
    this.genomeBrowser.displayGenomeView(currentChr, this.genomeBrowser.currentSequence[currentChr]);
  }
}

// Unified base-letter zoom threshold (CSS pixels per base pair): at/above this
// a monospace base letter is legible and non-overlapping, below it sequences
// collapse to solid color blocks. This single value governs BOTH the aligned
// reads and their reference band (via shouldShowSequences and, in lockstep,
// CanvasSequenceRenderer's letterMinPxPerBase / CanvasReadsRenderer's row
// growth), so the two never switch between letters and blocks at different
// zooms. Keep the fallbacks in those two renderers equal to this.
TrackRenderer.SEQUENCE_LETTER_MIN_PX_PER_BP = 8;

// Geometry of the Primers track, in CSS pixels. A primer is ~20 bp, i.e. a
// fraction of a pixel at anything but base-level zoom, so the glyph has a floor
// size in screen space and the arrow head is capped in length independently of
// it. Both matter: the head used to be an SVG marker scaled by stroke-width,
// which turned every zoomed-out primer into a triangle the height of the track.
TrackRenderer.PRIMER_TRACK_STYLE = {
  glyphHeight: 11, // full arrow height before shaft thinning and barb overhang
  minGlyphWidth: 8, // smallest legible arrow; sub-pixel sites are inflated to this
  shaftHeightReduction: 0.2, // maximum height reduction for wide arrows
  minHeadLength: 4,
  maxHeadLength: 9,
  headFraction: 0.45, // head length as a share of the glyph, before the cap
  barbFlare: 5, // how far a half-arrow's single barb overhangs the body, at most
  rowSpacing: 11, // >= 2 * barbFlare + 1: opposing barbs on adjacent rows stay apart
  rowGutter: 8, // horizontal breathing room required between two sites on a row
  topPadding: 12,
  bottomPadding: 6,
  legendLaneHeight: 16,
  ampliconLaneHeight: 20,
  minTrackHeight: 46,
  emptyTrackHeight: 44,
  maxRows: 4,
  fontSize: 11,
  maxLabelChars: 22,
  labelGap: 6, // gap between an arrow and a label placed beside it
  labelInsetPadding: 5, // padding required before a label may sit inside an arrow
  phosphateRadius: 5.5, // 5'-phosphate marker at the oligo's tail
  phosphateOffset: 4,
  mismatchTickMinWidth: 24, // below this the red outline replaces per-base ticks
  ampliconMinSpan: 36,
  ampliconMaxBp: 50000, // guards against joining unrelated off-target sites
  defaultColor: '#7c3aed',
  mismatchColor: '#dc2626',
  labelColor: '#334155',
};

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

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = TrackRenderer;
}

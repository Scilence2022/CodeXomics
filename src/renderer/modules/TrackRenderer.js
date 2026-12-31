const trackModules =
  typeof module !== 'undefined' && module.exports
    ? {
        GeneRestrictionOverlay: require('./tracks/GeneRestrictionOverlay'),
        GeneTrackRenderer: require('./tracks/GeneTrackRenderer'),
        PrimerTrackRenderer: require('./tracks/PrimerTrackRenderer'),
        BlastTrackRenderer: require('./tracks/BlastTrackRenderer'),
        SequenceTrackRenderer: require('./tracks/SequenceTrackRenderer'),
        GCTrackRenderer: require('./tracks/GCTrackRenderer'),
        VariantTrackRenderer: require('./tracks/VariantTrackRenderer'),
        ReadsTrackRenderer: require('./tracks/ReadsTrackRenderer'),
        ReadsLayout: require('./tracks/ReadsLayout'),
        ReadsVisualization: require('./tracks/ReadsVisualization'),
        ProteinTrackRenderer: require('./tracks/ProteinTrackRenderer'),
        OperonPanel: require('./tracks/OperonPanel'),
        TrackRuler: require('./tracks/TrackRuler'),
        WigTrackRenderer: require('./tracks/WigTrackRenderer'),
        ActionsTrackRenderer: require('./tracks/ActionsTrackRenderer'),
        TrackSettingsDialog: require('./tracks/TrackSettingsDialog'),
        TrackSettingsTemplates: require('./tracks/TrackSettingsTemplates'),
        TrackSettingsRefresh: require('./tracks/TrackSettingsRefresh'),
      }
    : window;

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
                color: var(--canvas-muted, #666);
                font-style: italic;
                font-size: 12px;
            `,
      statsElement: `
                position: absolute;
                top: 5px;
                right: 10px;
                background: var(--canvas-surface, rgba(255,255,255,0.9));
                padding: 2px 6px;
                border-radius: 3px;
                font-size: 10px;
                color: var(--canvas-muted, #666);
                border: 1px solid var(--canvas-border, #ddd);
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
                color: var(--text-secondary, #666);
            `;

      const samplingLabel = document.createElement('span');
      samplingLabel.textContent = 'Sample:';
      samplingLabel.style.cssText = 'font-size: 11px; color: var(--text-muted, #888);';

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
                border: 1px solid var(--border-color, #ddd);
                border-radius: 3px;
                font-size: 11px;
                background: var(--bg-primary, white);
                color: var(--text-primary, #333);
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

      const presets = this.genomeBrowser.chatManager?.pluginManager?.trackPresets;
      if (presets?.items.size) {
        const palette = document.createElement('button');
        palette.type = 'button';
        palette.className = 'track-btn track-plugin-palette';
        palette.innerHTML = '<i class="fas fa-palette" aria-hidden="true"></i>';
        this.setTrackControlHint(palette, 'Annotation colors for this view');
        palette.onclick = event => {
          event.stopPropagation();
          presets.open();
        };
        buttonsContainer.appendChild(palette);
      }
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

      if (!fileId) {
        const geneSettings = this.getTrackSettings('genes');
        const referenceBtn = document.createElement('button');
        referenceBtn.type = 'button';
        referenceBtn.className = 'track-btn track-reference-sequence-btn';
        referenceBtn.innerHTML = '<i class="fas fa-dna" aria-hidden="true"></i>';
        const showSequence = Boolean(geneSettings.showSequence);
        referenceBtn.classList.toggle('active', showSequence);
        referenceBtn.setAttribute('aria-pressed', String(showSequence));
        this.setTrackControlHint(referenceBtn, showSequence ? 'Hide reference sequence' : 'Show reference sequence');
        referenceBtn.addEventListener('click', e => {
          e.stopPropagation();
          const current = this.getTrackSettings('genes');
          const next = { ...current, showSequence: !current.showSequence };
          this.saveTrackSettings('genes', next);
          this.applySettingsToTrack('genes', next);
        });
        buttonsContainer.appendChild(referenceBtn);

        const restrictionGroup = document.createElement('div');
        restrictionGroup.className = 'track-restriction-group';

        const restrictionBtn = document.createElement('button');
        restrictionBtn.type = 'button';
        restrictionBtn.className = 'track-btn track-restriction-btn';
        restrictionBtn.innerHTML = '<i class="fas fa-cut"></i>';
        const isRestrictionOn = Boolean(geneSettings.showRestrictionSites);
        restrictionBtn.classList.toggle('active', isRestrictionOn);
        restrictionBtn.setAttribute('aria-pressed', String(isRestrictionOn));
        this.setTrackControlHint(
          restrictionBtn,
          isRestrictionOn
            ? 'Restriction sites are shown. Click to hide or right-click to choose enzyme set.'
            : 'Show restriction enzyme sites on Gene Track (right-click to choose enzyme set).'
        );

        const restrictionMenuBtn = document.createElement('button');
        restrictionMenuBtn.type = 'button';
        restrictionMenuBtn.className = 'track-btn track-restriction-menu-btn';
        restrictionMenuBtn.innerHTML = '<i class="fas fa-chevron-down"></i>';
        restrictionMenuBtn.setAttribute('aria-haspopup', 'menu');
        this.setTrackControlHint(restrictionMenuBtn, 'Choose restriction enzyme set & settings');

        restrictionBtn.addEventListener('click', e => {
          e.stopPropagation();
          const current = this.getTrackSettings('genes');
          trackModules.GeneRestrictionOverlay?.applySettingsPatch(this, {
            showRestrictionSites: !current.showRestrictionSites,
          });
        });
        restrictionBtn.addEventListener('contextmenu', e => {
          e.preventDefault();
          e.stopPropagation();
          trackModules.GeneRestrictionOverlay?.openHeaderMenu(this, restrictionMenuBtn);
        });
        restrictionMenuBtn.addEventListener('click', e => {
          e.stopPropagation();
          trackModules.GeneRestrictionOverlay?.openHeaderMenu(this, restrictionMenuBtn);
        });

        restrictionGroup.append(restrictionBtn, restrictionMenuBtn);
        buttonsContainer.appendChild(restrictionGroup);
      }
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
    hideHeaderBtn.innerHTML = '<i class="fas fa-chevron-up"></i>';
    this.setTrackControlHint(hideHeaderBtn, 'Hide the track header');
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
  createManualSelectionFromDisplayRange(start, end, source, chromosome = null, options = {}) {
    const selectedChromosome = chromosome || this.genomeBrowser.currentChromosome;
    const displayStart = Math.min(start, end);
    const displayEnd = Math.max(start, end);
    const sourceSegments = this.getViewportSegments(
      { start: displayStart, end: displayEnd + 1 },
      selectedChromosome,
      options
    );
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
  getViewportSegments(viewport, chromosome = null, { circular = this.isCircularModeEnabled() } = {}) {
    const sequenceLength = this.getSequenceLength(chromosome);
    const range = viewport.end - viewport.start;

    if (!circular || sequenceLength <= 0 || range <= 0) {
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
      hideHeaderBtn.innerHTML = '<i class="fas fa-chevron-down"></i>';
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
  filterFeaturesByViewport(features, viewport, options = {}) {
    if (!Array.isArray(features)) return [];

    const circularViewport = this.getCircularFeatureViewport(viewport);
    if (!circularViewport) {
      return features.filter(
        feature =>
          feature &&
          this.overlapsLinearViewport(Number(feature.start), Number(feature.end), viewport, options.includeZeroLength)
      );
    }

    return features.flatMap(feature =>
      feature ? this.getFeatureDisplaySegments(feature, viewport, options, circularViewport) : []
    );
  }

  createGeneTrack(chromosome) {
    return trackModules.GeneTrackRenderer.createGeneTrack(this, chromosome);
  }

  createAnnotationTrack(chromosome, annotationTrack) {
    return trackModules.GeneTrackRenderer.createAnnotationTrack(this, chromosome, annotationTrack);
  }

  createPrimerTrack(chromosome) {
    return trackModules.PrimerTrackRenderer.createPrimerTrack(this, TrackRenderer.PRIMER_TRACK_STYLE, chromosome);
  }

  getVisiblePrimerBindings(chromosome, viewport, settings) {
    return trackModules.PrimerTrackRenderer.getVisiblePrimerBindings(this, chromosome, viewport, settings);
  }

  renderPrimerElements(trackContent, visiblePrimers, viewport, settings) {
    return trackModules.PrimerTrackRenderer.renderPrimerElements(
      this,
      trackContent,
      visiblePrimers,
      viewport,
      settings
    );
  }

  setPrimerTrackHeight(trackContent, height) {
    return trackModules.PrimerTrackRenderer.setPrimerTrackHeight(trackContent, height);
  }

  adoptPrimerTrackContent(mountedContent, freshContent) {
    return trackModules.PrimerTrackRenderer.adoptPrimerTrackContent(mountedContent, freshContent);
  }

  createPrimerSVGNode(tag, attributes) {
    return trackModules.PrimerTrackRenderer.createPrimerSVGNode(tag, attributes);
  }

  getPrimerTrackRenderableWidth(trackContent) {
    return trackModules.PrimerTrackRenderer.getPrimerTrackRenderableWidth(trackContent);
  }

  computePrimerPlacement(primer, viewport, containerWidth, settings) {
    return trackModules.PrimerTrackRenderer.computePrimerPlacement(
      this,
      TrackRenderer.PRIMER_TRACK_STYLE,
      primer,
      viewport,
      containerWidth,
      settings
    );
  }

  resolvePrimerColor(primer) {
    return trackModules.PrimerTrackRenderer.resolvePrimerColor(this, TrackRenderer.PRIMER_TRACK_STYLE, primer);
  }

  getPrimerSiteMismatches(primer, oligoSequence) {
    return trackModules.PrimerTrackRenderer.getPrimerSiteMismatches(this, primer, oligoSequence);
  }

  arrangePrimersInRows(placements, settings) {
    return trackModules.PrimerTrackRenderer.arrangePrimersInRows(
      this,
      TrackRenderer.PRIMER_TRACK_STYLE,
      placements,
      settings
    );
  }

  collectPrimerAmplicons(placements, settings) {
    return trackModules.PrimerTrackRenderer.collectPrimerAmplicons(
      this,
      TrackRenderer.PRIMER_TRACK_STYLE,
      placements,
      settings
    );
  }

  getPrimerPairName(pairId) {
    return trackModules.PrimerTrackRenderer.getPrimerPairName(this, pairId);
  }

  calculatePrimerTrackLayout(primerRows, settings, options) {
    return trackModules.PrimerTrackRenderer.calculatePrimerTrackLayout(
      this,
      TrackRenderer.PRIMER_TRACK_STYLE,
      primerRows,
      settings,
      options
    );
  }

  getPrimerRowCenterY(rowIndex, layout) {
    return trackModules.PrimerTrackRenderer.getPrimerRowCenterY(rowIndex, layout);
  }

  getPrimerShaftHeight(width, height) {
    return trackModules.PrimerTrackRenderer.getPrimerShaftHeight(this, TrackRenderer.PRIMER_TRACK_STYLE, width, height);
  }

  buildPrimerArrowPath(x, y, width, height, headLength, isReverse, shaftHeight) {
    return trackModules.PrimerTrackRenderer.buildPrimerArrowPath(
      this,
      TrackRenderer.PRIMER_TRACK_STYLE,
      x,
      y,
      width,
      height,
      headLength,
      isReverse,
      shaftHeight
    );
  }

  ensurePrimerGradient(defs, color, isPredicted) {
    return trackModules.PrimerTrackRenderer.ensurePrimerGradient(this, defs, color, isPredicted);
  }

  createSVGPrimerElement(placement, rowIndex, layout, settings, defs) {
    return trackModules.PrimerTrackRenderer.createSVGPrimerElement(
      this,
      TrackRenderer.PRIMER_TRACK_STYLE,
      placement,
      rowIndex,
      layout,
      settings,
      defs
    );
  }

  getPrimerSiteSelectionKey(primer) {
    return trackModules.PrimerTrackRenderer.getPrimerSiteSelectionKey(primer);
  }

  isSelectedPrimerSite(placement) {
    return trackModules.PrimerTrackRenderer.isSelectedPrimerSite(this, placement);
  }

  highlightSelectedPrimerElement(primer) {
    return trackModules.PrimerTrackRenderer.highlightSelectedPrimerElement(this, primer);
  }

  createPrimerTooltip(placement) {
    return trackModules.PrimerTrackRenderer.createPrimerTooltip(this, placement);
  }

  createPrimerAmpliconElement(amplicon, layout, settings) {
    return trackModules.PrimerTrackRenderer.createPrimerAmpliconElement(
      this,
      TrackRenderer.PRIMER_TRACK_STYLE,
      amplicon,
      layout,
      settings
    );
  }

  addPrimerTrackLegend(trackContent, placements, layout, context) {
    return trackModules.PrimerTrackRenderer.addPrimerTrackLegend(
      this,
      TrackRenderer.PRIMER_TRACK_STYLE,
      trackContent,
      placements,
      layout,
      context
    );
  }

  getPrimerQualifier(primer, key) {
    return trackModules.PrimerTrackRenderer.getPrimerQualifier(this, primer, key);
  }

  getPrimerOligoSequence(primer) {
    return trackModules.PrimerTrackRenderer.getPrimerOligoSequence(this, primer);
  }

  getPrimerGenomeBindingSequence(primer) {
    return trackModules.PrimerTrackRenderer.getPrimerGenomeBindingSequence(this, primer);
  }

  getPrimerMismatchSummary(oligoSequence, genomeSequence) {
    return trackModules.PrimerTrackRenderer.getPrimerMismatchSummary(oligoSequence, genomeSequence);
  }

  reverseComplementSequence(sequence) {
    return trackModules.PrimerTrackRenderer.reverseComplementSequence(sequence);
  }

  createBlastTrack(chromosome) {
    return trackModules.BlastTrackRenderer.createBlastTrack(this, chromosome);
  }

  createOutOfViewBlastSection(outOfViewResults, viewport, chromosome, settings) {
    return trackModules.BlastTrackRenderer.createOutOfViewBlastSection(
      this,
      outOfViewResults,
      viewport,
      chromosome,
      settings
    );
  }

  createOutOfViewBlastItem(result, viewport, chromosome, settings) {
    return trackModules.BlastTrackRenderer.createOutOfViewBlastItem(this, result, viewport, chromosome, settings);
  }

  filterBlastResultsByViewport(results, viewport) {
    return trackModules.BlastTrackRenderer.filterBlastResultsByViewport(this, results, viewport);
  }

  renderBlastElements(trackContent, visibleResults, viewport, settings) {
    return trackModules.BlastTrackRenderer.renderBlastElements(this, trackContent, visibleResults, viewport, settings);
  }

  adoptBlastTrackContent(mountedContent, freshContent) {
    return trackModules.BlastTrackRenderer.adoptBlastTrackContent(mountedContent, freshContent);
  }

  filterGeneAnnotations(annotations, viewport) {
    return trackModules.GeneTrackRenderer.filterGeneAnnotations(this, annotations, viewport);
  }

  projectLocalGenBankFeature(feature) {
    return trackModules.GeneTrackRenderer.projectLocalGenBankFeature(feature);
  }

  filterPrimerAnnotations(annotations, viewport, settings) {
    return trackModules.GeneTrackRenderer.filterPrimerAnnotations(this, annotations, viewport, settings);
  }

  isFeatureVisibleCircular(gene, viewport) {
    return trackModules.GeneTrackRenderer.isFeatureVisibleCircular(this, gene, viewport);
  }

  renderGeneElements(trackContent, visibleGenes, viewport, operons, settings) {
    return trackModules.GeneTrackRenderer.renderGeneElements(
      this,
      trackContent,
      visibleGenes,
      viewport,
      operons,
      settings
    );
  }

  renderGeneElementsCanvas(container, geneRows, viewport, layout, operons, settings) {
    return trackModules.GeneTrackRenderer.renderGeneElementsCanvas(
      this,
      container,
      geneRows,
      viewport,
      layout,
      operons,
      settings
    );
  }

  projectGeneRows(geneRows, viewport, settings) {
    return trackModules.GeneTrackRenderer.projectGeneRows(this, geneRows, viewport, settings);
  }

  renderGeneElementsSVG(trackContent, geneRows, viewport, operons, layout, settings) {
    return trackModules.GeneTrackRenderer.renderGeneElementsSVG(
      this,
      trackContent,
      geneRows,
      viewport,
      operons,
      layout,
      settings
    );
  }

  createSVGGeneElement(gene, viewport, operons, rowIndex, layout, settings, defs, containerWidth, gradientPrefix) {
    return trackModules.GeneTrackRenderer.createSVGGeneElement(
      this,
      gene,
      viewport,
      operons,
      rowIndex,
      layout,
      settings,
      defs,
      containerWidth,
      gradientPrefix
    );
  }

  toggleTrackLayout(trackType, buttonElement) {
    return trackModules.GeneTrackRenderer.toggleTrackLayout(this, trackType, buttonElement);
  }

  normalizeLayoutMode(mode) {
    return trackModules.GeneTrackRenderer.normalizeLayoutMode(mode);
  }

  getLayoutModeInfo(mode) {
    return trackModules.GeneTrackRenderer.getLayoutModeInfo(this, mode);
  }

  toggleCircularMode(button) {
    return trackModules.GeneTrackRenderer.toggleCircularMode(this, button);
  }

  updateCircularModeButton() {
    return trackModules.GeneTrackRenderer.updateCircularModeButton(this);
  }

  updateLayoutButtonAppearance(buttonElement, mode) {
    return trackModules.GeneTrackRenderer.updateLayoutButtonAppearance(this, buttonElement, mode);
  }

  syncGenesLayoutButton() {
    return trackModules.GeneTrackRenderer.syncGenesLayoutButton(this);
  }

  calculateGeneTrackLayout(geneRows, settings) {
    return trackModules.GeneTrackRenderer.calculateGeneTrackLayout(this, geneRows, settings);
  }

  getGeneTrackSettings() {
    return trackModules.GeneTrackRenderer.getGeneTrackSettings(this);
  }

  createGeneElement(gene, viewport, operons, rowIndex, layout, settings) {
    return trackModules.GeneTrackRenderer.createGeneElement(this, gene, viewport, operons, rowIndex, layout, settings);
  }

  configureGeneElementAppearance(geneElement, gene, viewport, operons, settings) {
    return trackModules.GeneTrackRenderer.configureGeneElementAppearance(
      this,
      geneElement,
      gene,
      viewport,
      operons,
      settings
    );
  }

  setGeneElementPosition(geneElement, gene, viewport, rowIndex, layout, settings) {
    return trackModules.GeneTrackRenderer.setGeneElementPosition(
      this,
      geneElement,
      gene,
      viewport,
      rowIndex,
      layout,
      settings
    );
  }

  setGeneElementTooltip(geneElement, gene, geneName, rowIndex) {
    return trackModules.GeneTrackRenderer.setGeneElementTooltip(this, geneElement, gene, geneName, rowIndex);
  }

  addGeneElementHandlers(geneElement, gene, operons) {
    return trackModules.GeneTrackRenderer.addGeneElementHandlers(this, geneElement, gene, operons);
  }

  addGeneTrackStatistics(container, visibleGenes, operons, settings, layout, rowsForRender) {
    return trackModules.GeneTrackRenderer.addGeneTrackStatistics(
      this,
      container,
      visibleGenes,
      operons,
      settings,
      layout,
      rowsForRender
    );
  }

  createSequenceLineTrack(chromosome, sequence) {
    return trackModules.SequenceTrackRenderer.createSequenceLineTrack(this, chromosome, sequence);
  }

  createSequenceDisplay(subsequence, viewport, settings) {
    return trackModules.SequenceTrackRenderer.createSequenceDisplay(this, subsequence, viewport, settings);
  }

  createSequenceDisplayFallback(subsequence, viewport) {
    return trackModules.SequenceTrackRenderer.createSequenceDisplayFallback(this, subsequence, viewport);
  }

  adjustSequenceDisplay(seqDisplay, subsequence, viewport) {
    return trackModules.SequenceTrackRenderer.adjustSequenceDisplay(seqDisplay, subsequence, viewport);
  }

  createGCTrack(chromosome, sequence) {
    return trackModules.GCTrackRenderer.createGCTrack(this, chromosome, sequence);
  }

  createVariantTrack(chromosome) {
    return trackModules.VariantTrackRenderer.createVariantTrack(this, chromosome);
  }

  createLegacyVariantTrack(chromosome) {
    return trackModules.VariantTrackRenderer.createLegacyVariantTrack(this, chromosome);
  }

  renderVariantElements(trackContent, visibleVariants, viewport, settings) {
    return trackModules.VariantTrackRenderer.renderVariantElements(
      this,
      trackContent,
      visibleVariants,
      viewport,
      settings
    );
  }

  assignVariantRowIndices(variants, viewport) {
    return trackModules.VariantTrackRenderer.assignVariantRowIndices(variants, viewport);
  }

  createVariantElement(variant, viewport, settings) {
    return trackModules.VariantTrackRenderer.createVariantElement(this, variant, viewport, settings);
  }

  getVariantColor(variant, settings) {
    return trackModules.VariantTrackRenderer.getVariantColor(this, variant, settings);
  }

  getVariantColorByType(variant, settings) {
    return trackModules.VariantTrackRenderer.getVariantColorByType(this, variant, settings);
  }

  getVariantColorByImpact(variant, settings) {
    return trackModules.VariantTrackRenderer.getVariantColorByImpact(variant, settings);
  }

  getVariantColorByQuality(variant, settings) {
    return trackModules.VariantTrackRenderer.getVariantColorByQuality(variant, settings);
  }

  classifyVariantType(variant) {
    return trackModules.VariantTrackRenderer.classifyVariantType(variant);
  }

  addVariantInteraction(variantElement, variant) {
    return trackModules.VariantTrackRenderer.addVariantInteraction(this, variantElement, variant);
  }

  showVariantAnalysisLoading() {
    return trackModules.VariantTrackRenderer.showVariantAnalysisLoading(this);
  }

  displayVariantAnalysis(analysis) {
    return trackModules.VariantTrackRenderer.displayVariantAnalysis(this, analysis);
  }

  showVariantAnalysisError(errorMessage) {
    return trackModules.VariantTrackRenderer.showVariantAnalysisError(errorMessage);
  }

  createMultipleVariantTracks(chromosome, vcfFiles) {
    return trackModules.VariantTrackRenderer.createMultipleVariantTracks(this, chromosome, vcfFiles);
  }

  createSingleVariantTrack(chromosome, vcfFile) {
    return trackModules.VariantTrackRenderer.createSingleVariantTrack(this, chromosome, vcfFile);
  }

  createVariantTrackContent(chromosome, vcfFile, viewport) {
    return trackModules.VariantTrackRenderer.createVariantTrackContent(this, chromosome, vcfFile, viewport);
  }

  createLegacyVariantTrackContent(chromosome, viewport) {
    return trackModules.VariantTrackRenderer.createLegacyVariantTrackContent(this, chromosome, viewport);
  }

  createReadsTrack(chromosome, signal) {
    return trackModules.ReadsTrackRenderer.createReadsTrack(this, chromosome, signal);
  }

  createLegacyReadsTrackContent(chromosome, viewport, signal) {
    return trackModules.ReadsTrackRenderer.createLegacyReadsTrackContent(this, chromosome, viewport, signal);
  }

  createLegacyReadsTrack(chromosome, signal) {
    return trackModules.ReadsTrackRenderer.createLegacyReadsTrack(this, chromosome, signal);
  }

  createMultipleReadsTracks(chromosome, bamFiles, signal) {
    return trackModules.ReadsTrackRenderer.createMultipleReadsTracks(this, chromosome, bamFiles, signal);
  }

  describeEmptyBamViewport(chromosome, viewport, references) {
    return trackModules.ReadsTrackRenderer.describeEmptyBamViewport(chromosome, viewport, references);
  }

  createSingleReadsTrackContent(chromosome, bamFile, viewport, signal) {
    return trackModules.ReadsTrackRenderer.createSingleReadsTrackContent(this, chromosome, bamFile, viewport, signal);
  }

  createSingleReadsTrack(chromosome, bamFile, signal, viewport) {
    return trackModules.ReadsTrackRenderer.createSingleReadsTrack(this, chromosome, bamFile, signal, viewport);
  }

  ensureReadsScrollDragHandlers() {
    return trackModules.ReadsLayout.ensureReadsScrollDragHandlers(this);
  }

  createScrollableReadsTrack(trackContent, readRows, viewport, layout, settings) {
    return trackModules.ReadsLayout.createScrollableReadsTrack(
      this,
      trackContent,
      readRows,
      viewport,
      layout,
      settings
    );
  }

  createVerticalScrollbar(...args) {
    return trackModules.ReadsLayout.createVerticalScrollbar(this, ...args);
  }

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
    layoutWidth
  ) {
    return trackModules.ReadsLayout.renderVisibleRows(
      this,
      container,
      readRows,
      viewport,
      readHeight,
      rowSpacing,
      topPadding,
      startRow,
      endRow,
      settings,
      layoutWidth
    );
  }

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
    return trackModules.ReadsLayout.renderVisibleRowsCanvas(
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
  }

  arrangeReadsInRows(reads) {
    return trackModules.ReadsLayout.arrangeReadsInRows(this, reads);
  }

  readsOverlap(read1, read2) {
    return trackModules.ReadsLayout.readsOverlap(read1, read2);
  }

  getReadsTrackRenderableWidth(trackContent) {
    return trackModules.ReadsLayout.getReadsTrackRenderableWidth(trackContent);
  }

  getEffectiveReadsRowHeight(settings, viewport, containerWidth, isCanvasMode) {
    return trackModules.ReadsLayout.getEffectiveReadsRowHeight(this, settings, viewport, containerWidth, isCanvasMode);
  }

  computeReadsTrackLayout(readRows, settings, opts) {
    return trackModules.ReadsLayout.computeReadsTrackLayout(this, readRows, settings, opts);
  }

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
    settings
  ) {
    return trackModules.ReadsVisualization.renderReadsElementsSVG(
      this,
      trackContent,
      readRows,
      start,
      end,
      range,
      readHeight,
      rowSpacing,
      topPadding,
      trackHeight,
      settings
    );
  }

  renderReadsElementsCanvas(
    trackContent,
    readRows,
    viewport,
    readHeight,
    rowSpacing,
    topPadding,
    trackHeight,
    settings,
    referenceSequence
  ) {
    return trackModules.ReadsVisualization.renderReadsElementsCanvas(
      this,
      trackContent,
      readRows,
      viewport,
      readHeight,
      rowSpacing,
      topPadding,
      trackHeight,
      settings,
      referenceSequence
    );
  }

  createReadGradients(defs, settings) {
    return trackModules.ReadsVisualization.createReadGradients(this, defs, settings);
  }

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
    settings
  ) {
    return trackModules.ReadsVisualization.createSVGReadElement(
      this,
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
  }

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
    settings
  ) {
    return trackModules.ReadsVisualization.createSVGSequenceElement(
      this,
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
  }

  getVisibleSequencePortion(read, visibleStart, visibleEnd) {
    return trackModules.ReadsVisualization.getVisibleSequencePortion(read, visibleStart, visibleEnd);
  }

  createSVGSequenceText(sequence, width, height, settings) {
    return trackModules.ReadsVisualization.createSVGSequenceText(this, sequence, width, height, settings);
  }

  createSVGReferenceSequence(start, end, range, readHeight, topPadding, containerWidth, settings) {
    return trackModules.ReadsVisualization.createSVGReferenceSequence(
      this,
      start,
      end,
      range,
      readHeight,
      topPadding,
      containerWidth,
      settings
    );
  }

  getReferenceSequence(start, end, chromosome) {
    return trackModules.ReadsVisualization.getReferenceSequence(this, start, end, chromosome);
  }

  getDNABaseColors(settings) {
    return trackModules.ReadsVisualization.getDNABaseColors(settings);
  }

  createSVGReferenceText(sequence, width, height, settings) {
    return trackModules.ReadsVisualization.createSVGReferenceText(this, sequence, width, height, settings);
  }

  getReadFillColor(read, settings) {
    return trackModules.ReadsVisualization.getReadFillColor(read, settings);
  }

  createSVGReadShape(read, width, height, settings) {
    return trackModules.ReadsVisualization.createSVGReadShape(this, read, width, height, settings);
  }

  createSVGMutations(read, readWidth, readHeight, viewStart, viewEnd, range, containerWidth, settings) {
    return trackModules.ReadsVisualization.createSVGMutations(
      this,
      read,
      readWidth,
      readHeight,
      viewStart,
      viewEnd,
      range,
      containerWidth,
      settings
    );
  }

  getMutationLineWidth(mutation, settings) {
    return trackModules.ReadsVisualization.getMutationLineWidth(mutation, settings);
  }

  formatMutationTooltip(mutation) {
    return trackModules.ReadsVisualization.formatMutationTooltip(mutation);
  }

  shouldShowSequences(start, end, containerWidth, settings) {
    return trackModules.ReadsVisualization.shouldShowSequences(
      this,
      TrackRenderer.SEQUENCE_LETTER_MIN_PX_PER_BP,
      start,
      end,
      containerWidth,
      settings
    );
  }

  calculateAdaptiveSequenceThreshold(range, containerWidth, settings) {
    return trackModules.ReadsVisualization.calculateAdaptiveSequenceThreshold(this, range, containerWidth, settings);
  }

  calculateOptimalFontSize(range, containerWidth, readHeight, settings) {
    return trackModules.ReadsVisualization.calculateOptimalFontSize(range, containerWidth, readHeight, settings);
  }

  canRenderSequencesInForceMode(range, containerWidth, readHeight) {
    return trackModules.ReadsVisualization.canRenderSequencesInForceMode(range, containerWidth, readHeight);
  }

  addSVGReadInteraction(readGroup, read, rowIndex) {
    return trackModules.ReadsVisualization.addSVGReadInteraction(this, readGroup, read, rowIndex);
  }

  showReadDetails(read, readInfo) {
    return trackModules.ReadsVisualization.showReadDetails(this, read, readInfo);
  }

  createProteinTrack(chromosome) {
    return trackModules.ProteinTrackRenderer.createProteinTrack(this, chromosome);
  }

  filterProteinAnnotations(annotations, viewport) {
    return trackModules.ProteinTrackRenderer.filterProteinAnnotations(this, annotations, viewport);
  }

  renderProteinElements(trackContent, proteins, viewport) {
    return trackModules.ProteinTrackRenderer.renderProteinElements(this, trackContent, proteins, viewport);
  }

  createProteinElement(protein, viewport) {
    return trackModules.ProteinTrackRenderer.createProteinElement(this, protein, viewport);
  }

  setProteinElementContent(proteinElement, protein, width) {
    return trackModules.ProteinTrackRenderer.setProteinElementContent(this, proteinElement, protein, width);
  }

  addProteinElementHandlers(proteinElement, protein) {
    return trackModules.ProteinTrackRenderer.addProteinElementHandlers(this, proteinElement, protein);
  }

  createGCVisualizationForViewport(chromosome, sequence, viewport) {
    return trackModules.GCTrackRenderer.createGCVisualizationForViewport(this, chromosome, sequence, viewport);
  }

  createEnhancedGCVisualization(sequence, viewStart, viewEnd, countWindow) {
    return trackModules.GCTrackRenderer.createEnhancedGCVisualization(this, sequence, viewStart, viewEnd, countWindow);
  }

  estimateGCDrawingSize(settings) {
    return trackModules.GCTrackRenderer.estimateGCDrawingSize(settings);
  }

  observeGCVisualizationSize(container, svg, data, initialWidth, initialHeight, settings) {
    return trackModules.GCTrackRenderer.observeGCVisualizationSize(
      this,
      container,
      svg,
      data,
      initialWidth,
      initialHeight,
      settings
    );
  }

  calculateDynamicGCData(sequence, windowSize, stepSize, domainLength, countWindow) {
    return trackModules.GCTrackRenderer.calculateDynamicGCData(
      this,
      sequence,
      windowSize,
      stepSize,
      domainLength,
      countWindow
    );
  }

  analyzeGCWindow(window) {
    return trackModules.GCTrackRenderer.analyzeGCWindow(this, window);
  }

  summarizeGCWindow(gCount, cCount, aCount, tCount, nCount) {
    return trackModules.GCTrackRenderer.summarizeGCWindow(gCount, cCount, aCount, tCount, nCount);
  }

  computeGCSkewLayout(data, viewWidth, viewHeight) {
    return trackModules.GCTrackRenderer.computeGCSkewLayout(data, viewWidth, viewHeight);
  }

  createGCSVGElement(tag, attributes) {
    return trackModules.GCTrackRenderer.createGCSVGElement(tag, attributes);
  }

  renderSVGGCVisualization(svg, data, containerWidth, settings, trackHeight) {
    return trackModules.GCTrackRenderer.renderSVGGCVisualization(
      this,
      svg,
      data,
      containerWidth,
      settings,
      trackHeight
    );
  }

  drawSVGGrid(svg, geometry) {
    return trackModules.GCTrackRenderer.drawSVGGrid(this, svg, geometry);
  }

  drawSVGGCContent(svg, layout, ids, colors, lineWidth) {
    return trackModules.GCTrackRenderer.drawSVGGCContent(this, svg, layout, ids, colors, lineWidth);
  }

  drawSVGGCSkew(svg, layout, ids, colors, lineWidth) {
    return trackModules.GCTrackRenderer.drawSVGGCSkew(this, svg, layout, ids, colors, lineWidth);
  }

  createGCAxisLabels(data) {
    return trackModules.GCTrackRenderer.createGCAxisLabels(data);
  }

  addSVGGCTooltip(container, svg, data, viewStart, windowSize) {
    return trackModules.GCTrackRenderer.addSVGGCTooltip(this, container, svg, data, viewStart, windowSize);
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
    if (!options.exactFeature) gene = this._canonicalGeneDetailsFeature(gene);

    // Update the lightweight selection visuals immediately. Building the Gene
    // Details sidebar is substantially more expensive, so the real app queues
    // that work until after the selection has had a chance to paint. Test and
    // embedding callers without the scheduler retain the synchronous fallback.
    this.genomeBrowser.selectGene(gene, operonInfo);

    if (options.deferDetails !== false && typeof this.genomeBrowser.scheduleGeneDetailsPanelUpdate === 'function') {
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
    return trackModules.ProteinTrackRenderer.showProteinDetails(this, protein, chromosome);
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

  updateOperonsPanel(operons, visibleOperons) {
    return trackModules.OperonPanel.updateOperonsPanel(this, operons, visibleOperons);
  }

  buildOperonPanelEntries(operons, visibleOperons) {
    return trackModules.OperonPanel.buildOperonPanelEntries(operons, visibleOperons);
  }

  renderOperonsPanel(entries) {
    return trackModules.OperonPanel.renderOperonsPanel(this, entries);
  }

  navigateToOperon(operonData) {
    return trackModules.OperonPanel.navigateToOperon(this, operonData);
  }

  arrangeGenesInRows(genes, viewStart, viewEnd, operons, settings) {
    return trackModules.GeneTrackRenderer.arrangeGenesInRows(this, genes, viewStart, viewEnd, operons, settings);
  }

  arrangeGenesSingleRow(genes) {
    return trackModules.GeneTrackRenderer.arrangeGenesSingleRow(genes);
  }

  arrangeGenesByType(genes, settings) {
    return trackModules.GeneTrackRenderer.arrangeGenesByType(genes, settings);
  }

  arrangeGenesCompactly(genes, operons, settings) {
    return trackModules.GeneTrackRenderer.arrangeGenesCompactly(this, genes, operons, settings);
  }

  arrangeGenesInRows_legacy(genes, viewStart, viewEnd, operons, settings) {
    return trackModules.GeneTrackRenderer.arrangeGenesInRows_legacy(this, genes, viewStart, viewEnd, operons, settings);
  }

  createReadsToggleButton(iconName, labelText, stateKey, fileId) {
    return trackModules.ReadsTrackRenderer.createReadsToggleButton(this, iconName, labelText, stateKey, fileId);
  }

  isReadsComponentVisible(settings, optionKey, legacyStateKey) {
    return trackModules.ReadsTrackRenderer.isReadsComponentVisible(this, settings, optionKey, legacyStateKey);
  }

  updateReadsToggleButtonAppearance(button, labelText, stateKey, isVisible) {
    return trackModules.ReadsTrackRenderer.updateReadsToggleButtonAppearance(
      this,
      button,
      labelText,
      stateKey,
      isVisible
    );
  }

  genesOverlap(gene1, gene2) {
    return trackModules.GeneTrackRenderer.genesOverlap(gene1, gene2);
  }

  createCoordinateRulerBar(chromosome) {
    return trackModules.TrackRuler.createCoordinateRulerBar(this, chromosome);
  }

  createDetailedRuler(chromosome) {
    return trackModules.TrackRuler.createDetailedRuler(this, chromosome);
  }

  drawDetailedRuler(ctx, width, chromosome) {
    return trackModules.TrackRuler.drawDetailedRuler(this, ctx, width, chromosome);
  }

  drawDetailedRulerWithPosition(ctx, width, chromosome, position) {
    return trackModules.TrackRuler.drawDetailedRulerWithPosition(this, ctx, width, chromosome, position);
  }

  calculateDetailedTickSpacing(range, width) {
    return trackModules.TrackRuler.calculateDetailedTickSpacing(range, width);
  }

  formatDetailedPosition(position, majorInterval) {
    return trackModules.TrackRuler.formatDetailedPosition(position, majorInterval);
  }

  createGCLegend(settings) {
    return trackModules.GCTrackRenderer.createGCLegend(settings);
  }

  createWIGTrack(chromosome) {
    return trackModules.WigTrackRenderer.createWIGTrack(this, chromosome);
  }

  createActionsTrack(chromosome) {
    return trackModules.ActionsTrackRenderer.createActionsTrack(this, chromosome);
  }

  createOutOfViewActionsSection(outOfViewActions, viewport, chromosome) {
    return trackModules.ActionsTrackRenderer.createOutOfViewActionsSection(
      this,
      outOfViewActions,
      viewport,
      chromosome
    );
  }

  createOutOfViewActionItem(action, viewport, chromosome) {
    return trackModules.ActionsTrackRenderer.createOutOfViewActionItem(this, action, viewport, chromosome);
  }

  navigateToAction(action, chromosome) {
    return trackModules.ActionsTrackRenderer.navigateToAction(this, action, chromosome);
  }

  getActionTypeColor(actionType) {
    return trackModules.ActionsTrackRenderer.getActionTypeColor(actionType);
  }

  renderActionElementsSVG(trackContent, actionRows, viewport, layout, settings) {
    return trackModules.ActionsTrackRenderer.renderActionElementsSVG(
      this,
      trackContent,
      actionRows,
      viewport,
      layout,
      settings
    );
  }

  createSVGActionElement(action, viewport, rowIndex, layout, settings, defs, containerWidth) {
    return trackModules.ActionsTrackRenderer.createSVGActionElement(
      this,
      action,
      viewport,
      rowIndex,
      layout,
      settings,
      defs,
      containerWidth
    );
  }

  createActionGradients(defs) {
    return trackModules.ActionsTrackRenderer.createActionGradients(this, defs);
  }

  createSVGActionGradient(defs, gradientId, baseColor) {
    return trackModules.ActionsTrackRenderer.createSVGActionGradient(this, defs, gradientId, baseColor);
  }

  createSVGActionShape(action, width, height, gradientId) {
    return trackModules.ActionsTrackRenderer.createSVGActionShape(this, action, width, height, gradientId);
  }

  createActionSymbol(actionType, containerWidth, containerHeight) {
    return trackModules.ActionsTrackRenderer.createActionSymbol(actionType, containerWidth, containerHeight);
  }

  createSVGActionText(action, width, height, settings, xOffset) {
    return trackModules.ActionsTrackRenderer.createSVGActionText(this, action, width, height, settings, xOffset);
  }

  addSVGActionInteraction(actionGroup, action, rowIndex) {
    return trackModules.ActionsTrackRenderer.addSVGActionInteraction(this, actionGroup, action, rowIndex);
  }

  getActionColor(action) {
    return trackModules.ActionsTrackRenderer.getActionColor(action);
  }

  getActionDisplayName(action) {
    return trackModules.ActionsTrackRenderer.getActionDisplayName(action);
  }

  getActionTooltip(action) {
    return trackModules.ActionsTrackRenderer.getActionTooltip(this, action);
  }

  showActionDetails(action) {
    return trackModules.ActionsTrackRenderer.showActionDetails(this, action);
  }

  arrangeActionsInRows(actions) {
    return trackModules.ActionsTrackRenderer.arrangeActionsInRows(actions);
  }

  calculateActionTrackLayout(actionRows, settings) {
    return trackModules.ActionsTrackRenderer.calculateActionTrackLayout(actionRows, settings);
  }

  updateActionsTrack() {
    return trackModules.ActionsTrackRenderer.updateActionsTrack(this);
  }

  getActionTrackSettings() {
    return trackModules.ActionsTrackRenderer.getActionTrackSettings(this);
  }

  createWIGAreaChart(svg, data, viewport, minValue, maxValue, color) {
    return trackModules.WigTrackRenderer.createWIGAreaChart(svg, data, viewport, minValue, maxValue, color);
  }

  createWIGBarChart(svg, data, viewport, minValue, maxValue, color) {
    return trackModules.WigTrackRenderer.createWIGBarChart(svg, data, viewport, minValue, maxValue, color);
  }

  parseWIGColor(colorString) {
    return trackModules.WigTrackRenderer.parseWIGColor(colorString);
  }

  addWIGTrackInteraction(trackElement, wigTrack, visibleData, trackName) {
    return trackModules.WigTrackRenderer.addWIGTrackInteraction(this, trackElement, wigTrack, visibleData, trackName);
  }

  createWIGManagementHeader(wigTracks) {
    return trackModules.WigTrackRenderer.createWIGManagementHeader(this, wigTracks);
  }

  toggleWIGTrack(trackName) {
    return trackModules.WigTrackRenderer.toggleWIGTrack(this, trackName);
  }

  toggleBlastTrack(visible) {
    return trackModules.BlastTrackRenderer.toggleBlastTrack(this, visible);
  }

  removeWIGTrack(trackName) {
    return trackModules.WigTrackRenderer.removeWIGTrack(this, trackName);
  }

  handleWIGTrackDragStart(e) {
    return trackModules.WigTrackRenderer.handleWIGTrackDragStart(this, e);
  }

  handleWIGTrackDragOver(e) {
    return trackModules.WigTrackRenderer.handleWIGTrackDragOver(e);
  }

  handleWIGTrackDragEnter(e) {
    return trackModules.WigTrackRenderer.handleWIGTrackDragEnter(this, e);
  }

  handleWIGTrackDragLeave(e) {
    return trackModules.WigTrackRenderer.handleWIGTrackDragLeave(e);
  }

  handleWIGTrackDrop(e) {
    return trackModules.WigTrackRenderer.handleWIGTrackDrop(this, e);
  }

  handleWIGTrackDragEnd(e) {
    return trackModules.WigTrackRenderer.handleWIGTrackDragEnd(this, e);
  }

  reorderWIGTracks(draggedName, targetName) {
    return trackModules.WigTrackRenderer.reorderWIGTracks(this, draggedName, targetName);
  }

  clearAllWIGTracks() {
    return trackModules.WigTrackRenderer.clearAllWIGTracks(this);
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
      button.innerHTML = '<i class="fas fa-chevron-up"></i>';
      this.setTrackControlHint(button, 'Hide the track header');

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
      button.innerHTML = '<i class="fas fa-chevron-down"></i>';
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

  toggleSecondaryRulerSelection() {
    return trackModules.TrackRuler.toggleSecondaryRulerSelection(this);
  }

  applyCoordinateRulerVisibility() {
    return trackModules.TrackRuler.applyCoordinateRulerVisibility(this);
  }

  disableTrackDragging(trackContent) {
    return trackModules.TrackRuler.disableTrackDragging(trackContent);
  }

  enableTrackDragging(trackContent) {
    return trackModules.TrackRuler.enableTrackDragging(this, trackContent);
  }

  setupSecondaryRulerSelection(detailedRuler) {
    return trackModules.TrackRuler.setupSecondaryRulerSelection(this, detailedRuler);
  }

  handleSecondaryRulerMouseDown(e) {
    return trackModules.TrackRuler.handleSecondaryRulerMouseDown(this, e);
  }

  handleSecondaryRulerMouseMove(e) {
    return trackModules.TrackRuler.handleSecondaryRulerMouseMove(this, e);
  }

  handleSecondaryRulerMouseUp(e) {
    return trackModules.TrackRuler.handleSecondaryRulerMouseUp(this, e);
  }

  createSecondaryRulerSelectionIndicator(canvas) {
    return trackModules.TrackRuler.createSecondaryRulerSelectionIndicator(canvas);
  }

  updateSecondaryRulerSelectionIndicator() {
    return trackModules.TrackRuler.updateSecondaryRulerSelectionIndicator(this);
  }

  applySecondaryRulerSelection(start, end) {
    return trackModules.TrackRuler.applySecondaryRulerSelection(this, start, end);
  }

  clearSecondaryRulerSelection() {
    return trackModules.TrackRuler.clearSecondaryRulerSelection(this);
  }

  highlightSelectedRegion(start, end, segments) {
    return trackModules.TrackRuler.highlightSelectedRegion(this, start, end, segments);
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
    floatingBtn.innerHTML = '<i class="fas fa-chevron-down"></i>';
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
          hideHeaderBtn.innerHTML = '<i class="fas fa-chevron-up"></i>';
          this.setTrackControlHint(hideHeaderBtn, 'Hide the track header');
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

    // Notify GenomeViewManager
    if (this.genomeBrowser.viewManager) {
      this.genomeBrowser.viewManager.onTrackVisibilityChanged();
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

        // Notify GenomeViewManager to synchronize state
        if (this.genomeBrowser.viewManager) {
          this.genomeBrowser.viewManager.onTrackVisibilityChanged();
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

  createTrackSettingsModal() {
    return trackModules.TrackSettingsDialog.createTrackSettingsModal(this);
  }

  loadTrackSpecificSettings(trackType, modal, fileId) {
    return trackModules.TrackSettingsDialog.loadTrackSpecificSettings(this, trackType, modal, fileId);
  }

  createGenesSettingsContent(settings) {
    return trackModules.TrackSettingsTemplates.createGenesSettingsContent(this, settings);
  }

  createGCSettingsContent(settings) {
    return trackModules.TrackSettingsTemplates.createGCSettingsContent(settings);
  }

  createActionsSettingsContent(settings) {
    return trackModules.TrackSettingsTemplates.createActionsSettingsContent(settings);
  }

  createPrimersSettingsContent(settings) {
    return trackModules.TrackSettingsTemplates.createPrimersSettingsContent(this, settings);
  }

  createWIGTracksSettingsContent(settings) {
    return trackModules.TrackSettingsTemplates.createWIGTracksSettingsContent(this, settings);
  }

  createVariantsSettingsContent(settings) {
    return trackModules.TrackSettingsTemplates.createVariantsSettingsContent(settings);
  }

  createReadsSettingsContent(settings) {
    return trackModules.TrackSettingsTemplates.createReadsSettingsContent(settings);
  }

  createDefaultSettingsContent(trackType, settings) {
    return trackModules.TrackSettingsTemplates.createDefaultSettingsContent(trackType, settings);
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
        showRestrictionSites: false, // Restriction enzyme overlay (off by default for large genomes)
        restrictionEnzymeSet: 'unique-six-plus', // Active enzyme set for Gene Track
        restrictionMaxWindowBp: 50000, // Large-genome guard: skip scan above 50 kb
        restrictionMaxSites: 80, // Density cap for rendered cut sites
        restrictionMinLength: 6, // Default 6+ bp recognition sites
        restrictionShowLabels: true, // Show enzyme names above ticks
        restrictionHideDegenerate: false, // Hide IUPAC ambiguous motifs
        restrictionCustomEnzymes: [], // Custom chosen enzyme list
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
        primerMismatchStyle: 'stepped',
        showRestrictionSites: false,
        restrictionEnzymeSet: 'unique-six-plus',
        restrictionMaxWindowBp: 50000,
        restrictionMaxSites: 120,
        restrictionMinLength: 6,
        restrictionHideDegenerate: false,
        restrictionCustomEnzymes: [],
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
        // Blast result layout & display settings
        resultHeight: 14,
        resultSpacing: 8,
        maxRows: 8,
        colorScheme: 'score',
        sortBy: 'score',
        showLabels: true,
        showMismatches: true,
        showLegend: true,
        minIdentity: 0,
        maxEvalue: 0,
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

  applyTrackSettings() {
    return trackModules.TrackSettingsDialog.applyTrackSettings(this);
  }

  openFeatureGlyphLegend() {
    return trackModules.TrackSettingsDialog.openFeatureGlyphLegend(this);
  }

  collectSettingsFromModal(trackType, modal) {
    return trackModules.TrackSettingsDialog.collectSettingsFromModal(this, trackType, modal);
  }

  createSequenceLineSettingsContent(settings) {
    return trackModules.TrackSettingsTemplates.createSequenceLineSettingsContent(settings);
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

  setupSequenceLineSettingsEventListeners(bodyElement) {
    return trackModules.TrackSettingsDialog.setupSequenceLineSettingsEventListeners(this, bodyElement);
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

    // Keep the immediate in-memory update for UI callers. Tool callers also
    // await the persistence receipt before reporting success.
    const key = fileId ? instanceKey : trackType;
    const config = this.genomeBrowser.configManager;
    if (config) {
      return Promise.resolve(config.set(`tracks.${key}.settings`, settings))
        .then(() => config.saveConfig())
        .catch(error => ({ success: false, error: error.message }));
    }
    localStorage.setItem(`trackSettings_${key}`, JSON.stringify(settings));
    return { success: true };
  }

  applySettingsToTrack(trackType, settings, fileId) {
    return trackModules.TrackSettingsRefresh.applySettingsToTrack(this, trackType, settings, fileId);
  }

  applyExplicitTrackHeight(trackType, heightCss, fileId) {
    return trackModules.TrackSettingsRefresh.applyExplicitTrackHeight(this, trackType, heightCss, fileId);
  }

  updateSamplingPercentage(percentage, fileId) {
    return trackModules.TrackSettingsRefresh.updateSamplingPercentage(this, percentage, fileId);
  }

  syncSamplingHeaderUI(percentage, trackElement) {
    return trackModules.TrackSettingsRefresh.syncSamplingHeaderUI(percentage, trackElement);
  }

  showSamplingUpdateFeedback(percentage) {
    return trackModules.TrackSettingsRefresh.showSamplingUpdateFeedback(percentage);
  }

  refreshViewAfterSettingsChange(forceFullRedraw) {
    return trackModules.TrackSettingsRefresh.refreshViewAfterSettingsChange(this, forceFullRedraw);
  }

  updateAllSVGTracks() {
    return trackModules.TrackSettingsRefresh.updateAllSVGTracks(this);
  }

  updateGeneTrackSVG(chromosome, sequence, annotations, operons) {
    return trackModules.TrackSettingsRefresh.updateGeneTrackSVG(this, chromosome, sequence, annotations, operons);
  }

  updatePrimerTrackSVG(chromosome) {
    return trackModules.TrackSettingsRefresh.updatePrimerTrackSVG(this, chromosome);
  }

  updateBlastTrackSVG(chromosome) {
    return trackModules.TrackSettingsRefresh.updateBlastTrackSVG(this, chromosome);
  }

  updateReadsTrackSVG(chromosome) {
    return trackModules.TrackSettingsRefresh.updateReadsTrackSVG(chromosome);
  }

  updateGCTrackSVG(chromosome, sequence) {
    return trackModules.TrackSettingsRefresh.updateGCTrackSVG(this, chromosome, sequence);
  }

  updateOtherTracksSVG(chromosome, sequence) {
    return trackModules.TrackSettingsRefresh.updateOtherTracksSVG(chromosome, sequence);
  }

  createSequenceSettingsContent(settings) {
    return trackModules.TrackSettingsTemplates.createSequenceSettingsContent(settings);
  }

  createReferenceVisualization(trackContent, viewport, referenceHeight, settings) {
    return trackModules.SequenceTrackRenderer.createReferenceVisualization(
      this,
      trackContent,
      viewport,
      referenceHeight,
      settings
    );
  }

  setupReferenceSequenceSelection(referenceContainer, viewport) {
    return trackModules.SequenceTrackRenderer.setupReferenceSequenceSelection(this, referenceContainer, viewport);
  }

  applyReferenceSequenceSelection(start, end, options) {
    return trackModules.SequenceTrackRenderer.applyReferenceSequenceSelection(this, start, end, options);
  }

  createReferenceSequenceDisplay(subsequence, viewport, referenceHeight, settings) {
    return trackModules.SequenceTrackRenderer.createReferenceSequenceDisplay(
      this,
      TrackRenderer.SEQUENCE_LETTER_MIN_PX_PER_BP,
      subsequence,
      viewport,
      referenceHeight,
      settings
    );
  }

  createReferenceSequenceDisplayFallback(subsequence, viewport, referenceHeight) {
    return trackModules.SequenceTrackRenderer.createReferenceSequenceDisplayFallback(
      this,
      subsequence,
      viewport,
      referenceHeight
    );
  }

  createReferenceBaseElement(base, index, viewport, sequenceLength, height) {
    return trackModules.SequenceTrackRenderer.createReferenceBaseElement(
      this,
      base,
      index,
      viewport,
      sequenceLength,
      height
    );
  }

  adjustReferenceSequenceDisplay(seqDisplay, subsequence, viewport, height) {
    return trackModules.SequenceTrackRenderer.adjustReferenceSequenceDisplay(seqDisplay, subsequence, viewport, height);
  }

  createGenesSequenceVisualization(trackContent, viewport, sequenceHeight, settings) {
    return trackModules.SequenceTrackRenderer.createGenesSequenceVisualization(
      this,
      trackContent,
      viewport,
      sequenceHeight,
      settings
    );
  }

  renderReferenceSequenceInSVG(svg, referenceSequence, viewport, height, settings) {
    return trackModules.SequenceTrackRenderer.renderReferenceSequenceInSVG(
      this,
      svg,
      referenceSequence,
      viewport,
      height,
      settings
    );
  }

  createBaseElement(svg, base, x, y, fontSize, settings) {
    return trackModules.SequenceTrackRenderer.createBaseElement(this, svg, base, x, y, fontSize, settings);
  }

  createReferenceSequenceVisualization(trackContent, chromosome, viewport, referenceHeight, coverageHeight, settings) {
    return trackModules.SequenceTrackRenderer.createReferenceSequenceVisualization(
      this,
      trackContent,
      chromosome,
      viewport,
      referenceHeight,
      coverageHeight,
      settings
    );
  }

  renderIndividualBases(container, sequence, viewport, height, containerWidth) {
    return trackModules.SequenceTrackRenderer.renderIndividualBases(
      this,
      container,
      sequence,
      viewport,
      height,
      containerWidth
    );
  }

  renderReducedBases(container, sequence, viewport, height, containerWidth) {
    return trackModules.SequenceTrackRenderer.renderReducedBases(
      this,
      container,
      sequence,
      viewport,
      height,
      containerWidth
    );
  }

  renderSequenceSummary(container, sequence, viewport, height) {
    return trackModules.SequenceTrackRenderer.renderSequenceSummary(this, container, sequence, viewport, height);
  }

  addReferencePositionLabels(container, viewport, height) {
    return trackModules.SequenceTrackRenderer.addReferencePositionLabels(container, viewport, height);
  }

  getBaseColor(base) {
    return trackModules.SequenceTrackRenderer.getBaseColor(base);
  }

  getBaseBackground(base) {
    return trackModules.SequenceTrackRenderer.getBaseBackground(base);
  }

  getDominantBase(sequence) {
    return trackModules.SequenceTrackRenderer.getDominantBase(sequence);
  }

  calculateGCContent(sequence) {
    return trackModules.SequenceTrackRenderer.calculateGCContent(sequence);
  }

  setupGenesSettingsEventListeners(bodyElement) {
    return trackModules.TrackSettingsDialog.setupGenesSettingsEventListeners(bodyElement);
  }

  setupReadsSettingsEventListeners(bodyElement) {
    return trackModules.TrackSettingsDialog.setupReadsSettingsEventListeners(this, bodyElement);
  }

  setupVariantsSettingsEventListeners(bodyElement) {
    return trackModules.TrackSettingsDialog.setupVariantsSettingsEventListeners(this, bodyElement);
  }

  setupSequenceSettingsEventListeners(bodyElement) {
    return trackModules.TrackSettingsDialog.setupSequenceSettingsEventListeners(this, bodyElement);
  }

  setupGCSettingsEventListeners(bodyElement) {
    return trackModules.TrackSettingsDialog.setupGCSettingsEventListeners(this, bodyElement);
  }

  setupWIGTracksSettingsEventListeners(bodyElement) {
    return trackModules.TrackSettingsDialog.setupWIGTracksSettingsEventListeners(this, bodyElement);
  }

  setupActionsSettingsEventListeners(bodyElement) {
    return trackModules.TrackSettingsDialog.setupActionsSettingsEventListeners(this, bodyElement);
  }

  setupPrimersSettingsEventListeners(bodyElement) {
    return trackModules.TrackSettingsDialog.setupPrimersSettingsEventListeners(this, bodyElement);
  }

  setupSettingsTabs(bodyElement, containerSelector) {
    return trackModules.TrackSettingsDialog.setupSettingsTabs(bodyElement, containerSelector);
  }

  setupDefaultSettingsEventListeners(bodyElement) {
    return trackModules.TrackSettingsDialog.setupDefaultSettingsEventListeners(this, bodyElement);
  }

  showGeneContextMenu(event, gene) {
    return trackModules.GeneTrackRenderer.showGeneContextMenu(this, event, gene);
  }

  makeModalResizable(modal) {
    return trackModules.TrackSettingsDialog.makeModalResizable(modal);
  }

  resetTrackSettingsToDefaults() {
    return trackModules.TrackSettingsDialog.resetTrackSettingsToDefaults(this);
  }

  /**
   * Canvas renderer management methods
   */

  /**
   * Redraw all active Canvas renderers (e.g., when the Data Canvas palette changes)
   */
  redrawCanvasRenderers() {
    const redraw = map => {
      map?.forEach((renderer, id) => {
        try {
          renderer?.render?.();
        } catch (error) {
          console.error(`Failed to redraw Canvas renderer ${id}:`, error);
        }
      });
    };
    redraw(this.canvasRenderers);
    redraw(this.referenceCanvasRenderers);
  }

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

  syncReadsToggleButtons(settings, fileId) {
    return trackModules.ReadsTrackRenderer.syncReadsToggleButtons(this, settings, fileId);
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

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = TrackRenderer;
}

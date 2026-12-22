class TrackSettingsRefresh {
  /**
   * Apply settings to track immediately
   */
  static applySettingsToTrack(trackRenderer, trackType, settings, fileId = null) {
    const instanceKey = trackRenderer._instanceSettingsKey(trackType, fileId);
    console.log(`🔧 [applySettingsToTrack] Called for ${instanceKey} with settings:`, settings);
    console.log(`🔧 [applySettingsToTrack] Settings renderingMode: ${settings.renderingMode}`);

    // Store settings for use during rendering
    if (!trackRenderer.trackSettings) {
      trackRenderer.trackSettings = {};
    }
    trackRenderer.trackSettings[instanceKey] = settings;

    console.log(`🔧 [applySettingsToTrack] Stored settings for ${trackType}:`, trackRenderer.trackSettings[trackType]);
    console.log(
      `🔧 [applySettingsToTrack] Stored renderingMode: ${trackRenderer.trackSettings[trackType].renderingMode}`
    );

    // Sync UI Buttons (specifically for Reads track)
    if (trackType === 'reads') {
      trackRenderer.syncReadsToggleButtons(settings, fileId);

      // Sync sampling header UI when sampling settings change
      if (settings.samplingPercentage !== undefined) {
        trackRenderer.syncSamplingHeaderUI(settings.samplingPercentage);
      }
    }

    // Sync UI Buttons (specifically for Genes track layout button)
    if (trackType === 'genes') {
      trackRenderer.syncGenesLayoutButton();
    }

    // Special handling for sequence track settings
    if (trackType === 'sequence' && trackRenderer.genomeBrowser.sequenceUtils) {
      console.log('🔧 [TrackRenderer] Applying sequence settings...');
      console.log('🔧 [TrackRenderer] Settings to apply:', settings);

      // Apply cursor color to SequenceUtils (View Mode)
      if (settings.cursorColor) {
        trackRenderer.genomeBrowser.sequenceUtils.setCursorColor(settings.cursorColor);
      }

      // Apply line height / spacing (moved here from the header controls). Push
      // the new values into SequenceUtils and refresh its CSS variables so the
      // full redraw below renders with the updated line metrics.
      const seqUtils = trackRenderer.genomeBrowser.sequenceUtils;
      if (Number(settings.lineHeight) > 0) seqUtils.lineHeight = Number(settings.lineHeight);
      if (Number.isFinite(Number(settings.lineSpacing)) && Number(settings.lineSpacing) >= 0) {
        seqUtils.lineSpacing = Number(settings.lineSpacing);
      }
      seqUtils.clearRenderCache?.();
      seqUtils.updateSequenceLineHeightCSS?.();

      trackRenderer.genomeBrowser.sequenceUtils.syncSequenceHeaderToggleButtons(settings);

      // VSCodeSequenceEditor settings removed - only using view mode
    }

    // Special handling for sequence line track settings
    if (trackType === 'sequenceLine') {
      console.log('🔧 [TrackRenderer] Applying sequence line settings...');
      console.log('🔧 [TrackRenderer] Settings to apply:', settings);

      // Update existing canvas renderers with new settings
      trackRenderer.canvasRenderers.forEach((renderer, trackId) => {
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

    // Notify GenomeViewManager about track settings change to preserve settings
    if (trackRenderer.genomeBrowser.viewManager) {
      console.log('🔍 [applySettingsToTrack] Notifying GenomeViewManager about settings change');
      trackRenderer.genomeBrowser.viewManager.onTrackSettingsChanged();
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
      trackRenderer.applyExplicitTrackHeight(trackType, `${parseInt(settings.height)}px`, fileId);
    }

    // Trigger the same complete redraw that drag-end uses for consistency
    console.log('Calling complete view redraw after applying settings (same as drag-end)...');
    trackRenderer.refreshViewAfterSettingsChange(true); // Force full redraw for consistency
  }

  /**
   * Make an explicit, settings-driven track height win over the generic
   * live-DOM height preservation that runs on every full redraw (see
   * applySettingsToTrack above). Updates both the currently-rendered
   * track-content element(s) and the persisted/view-specific saved size, so
   * every path that could restore a stale height instead restores this one.
   */
  static applyExplicitTrackHeight(trackRenderer, trackType, heightCss, fileId = null) {
    const selector = fileId
      ? `.${trackType}-track[data-file-id="${fileId}"] .track-content`
      : `.${trackType}-track:not([data-file-id]) .track-content`;

    document.querySelectorAll(selector).forEach(trackContent => {
      trackContent.style.height = heightCss;
    });

    if (trackRenderer.genomeBrowser.trackStateManager) {
      trackRenderer.genomeBrowser.trackStateManager.saveTrackSize(trackType, heightCss);
    }
  }

  // VSCodeSequenceEditor settings method removed - only using view mode

  /**
   * Update sampling percentage for reads track
   */
  static updateSamplingPercentage(trackRenderer, percentage, fileId = null) {
    // Validate and clamp percentage to valid range [1, 100]
    percentage = Math.min(100, Math.max(1, parseInt(percentage) || 20));

    console.log(
      `🎲 [TrackRenderer] Updating sampling percentage to ${percentage}%${fileId ? ` for file ${fileId}` : ''}`
    );

    try {
      // Get current settings (instance-specific if fileId provided)
      const currentSettings = trackRenderer.getTrackSettings('reads', fileId);

      // Update sampling settings
      currentSettings.samplingPercentage = percentage;
      currentSettings.enableSampling = true; // Ensure sampling is enabled
      currentSettings.samplingMode = 'percentage'; // Set to percentage mode

      // Save the updated settings
      trackRenderer.saveTrackSettings('reads', currentSettings, fileId);

      // Sync the header UI (input and preset buttons)
      trackRenderer.syncSamplingHeaderUI(percentage);

      // Check if reads track is currently visible
      const readsTrack = document.querySelector('.reads-track');
      if (readsTrack) {
        // Refresh the reads track immediately
        console.log(`🎲 [TrackRenderer] Refreshing reads track with new sampling: ${percentage}%`);
        trackRenderer.refreshViewAfterSettingsChange(true); // Force full redraw for reads track

        // Show a brief feedback message
        trackRenderer.showSamplingUpdateFeedback(percentage);
      }
    } catch (error) {
      console.error('Error updating sampling percentage:', error);
    }
  }

  /**
   * Sync the sampling header UI (input and preset buttons) with the current percentage
   */
  static syncSamplingHeaderUI(percentage, trackElement = null) {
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
  static showSamplingUpdateFeedback(percentage) {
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
  static refreshViewAfterSettingsChange(trackRenderer, forceFullRedraw = false) {
    const currentChr = document.getElementById('chromosomeSelect').value;
    console.log(
      '🔄 [refreshViewAfterSettingsChange] Called for chromosome:',
      currentChr,
      'forceFullRedraw:',
      forceFullRedraw
    );

    // CRITICAL: Preserve trackSettings before redraw
    const preservedTrackSettings = trackRenderer.trackSettings
      ? JSON.parse(JSON.stringify(trackRenderer.trackSettings))
      : {};
    console.log('🔄 [refreshViewAfterSettingsChange] Preserving trackSettings:', preservedTrackSettings);

    // Clean up all Canvas renderers before redraw to ensure proper switching between rendering modes
    if (forceFullRedraw) {
      console.log('🧹 [refreshViewAfterSettingsChange] Cleaning up Canvas renderers before full redraw');
      trackRenderer.cleanupAllCanvasRenderers();
    }

    if (
      currentChr &&
      trackRenderer.genomeBrowser.currentSequence &&
      trackRenderer.genomeBrowser.currentSequence[currentChr]
    ) {
      if (forceFullRedraw) {
        console.log('🔄 [refreshViewAfterSettingsChange] Performing full view redraw...');

        // CRITICAL FIX: Apply preserved settings BEFORE redraw, not after
        trackRenderer.trackSettings = preservedTrackSettings;
        console.log(
          '🔄 [refreshViewAfterSettingsChange] Applied trackSettings BEFORE redraw:',
          trackRenderer.trackSettings
        );
        console.log(
          '🔧 [DEBUG] [refreshViewAfterSettingsChange] Reads renderingMode BEFORE redraw:',
          trackRenderer.trackSettings?.reads?.renderingMode
        );

        // Perform complete redraw of all tracks
        trackRenderer.genomeBrowser.displayGenomeView(
          currentChr,
          trackRenderer.genomeBrowser.currentSequence[currentChr]
        );
      } else {
        console.log('Triggering optimized view refresh...');

        if (!trackRenderer.genomeBrowser.plasmidView?.active) {
          trackRenderer.genomeBrowser.genomeNavigationBar?.resizeCanvas();
          trackRenderer.genomeBrowser.genomeNavigationBar?.draw();
          trackRenderer.updateAllSVGTracks();
        }

        trackRenderer.genomeBrowser.handleBottomSequencePanel(
          currentChr,
          trackRenderer.genomeBrowser.currentSequence[currentChr]
        );

        console.log('✅ Optimized view refresh completed');
      }
    }
  }

  /**
   * Update all SVG-based tracks with proper dimensions
   */
  static updateAllSVGTracks(trackRenderer) {
    const currentChr = document.getElementById('chromosomeSelect').value;
    if (
      !currentChr ||
      !trackRenderer.genomeBrowser.currentSequence ||
      !trackRenderer.genomeBrowser.currentSequence[currentChr]
    ) {
      console.log('⚠️ No current chromosome/sequence, skipping SVG update');
      return;
    }

    const sequence = trackRenderer.genomeBrowser.currentSequence[currentChr];

    // 🔒 CRITICAL: Validate sequence is a string before using
    if (typeof sequence !== 'string') {
      console.error('❌ [updateAllSVGTracks] Invalid sequence type:', typeof sequence);
      console.error('Expected string, got:', sequence);
      console.error(
        'This indicates currentSequence was corrupted - possibly stored as length instead of actual sequence'
      );
      return;
    }

    const annotations = trackRenderer.genomeBrowser.currentAnnotations[currentChr] || [];
    const operons = trackRenderer.genomeBrowser.detectOperons(annotations, currentChr);

    console.log('🔄 Updating all SVG tracks for chromosome:', currentChr);

    // Update gene track SVG
    if (trackRenderer.genomeBrowser.visibleTracks.has('genes') && annotations.length > 0) {
      trackRenderer.updateGeneTrackSVG(currentChr, sequence, annotations, operons);
    }

    if (trackRenderer.genomeBrowser.visibleTracks.has('primers')) {
      trackRenderer.updatePrimerTrackSVG(currentChr);
    }

    if (trackRenderer.genomeBrowser.visibleTracks.has('blast')) {
      trackRenderer.updateBlastTrackSVG(currentChr);
    }

    // Update reads track SVG
    if (trackRenderer.genomeBrowser.visibleTracks.has('reads')) {
      trackRenderer.updateReadsTrackSVG(currentChr);
    }

    // Update GC track if needed
    if (trackRenderer.genomeBrowser.visibleTracks.has('gc') && sequence) {
      trackRenderer.updateGCTrackSVG(currentChr, sequence);
    }

    // Update other tracks
    trackRenderer.updateOtherTracksSVG(currentChr, sequence);

    console.log('✅ All SVG tracks updated');
  }

  /**
   * Update gene track SVG with proper dimensions
   */
  static updateGeneTrackSVG(trackRenderer, chromosome, sequence, annotations, operons) {
    const geneTrack = document.querySelector('.gene-track');
    if (!geneTrack) return;

    const trackContent = geneTrack.querySelector('.track-content');
    if (!trackContent) return;

    // Update operons panel when gene track is updated
    const viewport = trackRenderer.getCurrentViewport();
    const visibleGenes = trackRenderer.filterGeneAnnotations(annotations, viewport);
    if (visibleGenes.length > 0) {
      trackRenderer.addGeneTrackStatistics(
        trackContent,
        visibleGenes,
        operons,
        trackRenderer.getTrackSettings('genes')
      );
    }
  }
  static updatePrimerTrackSVG(trackRenderer, chromosome) {
    const primerTrack = document.querySelector('.primer-track');
    if (!primerTrack) return;

    const trackContent = primerTrack.querySelector('.track-content');
    if (!trackContent) return;

    const primerTrackElement = trackRenderer.createPrimerTrack(chromosome);
    const primerContent = primerTrackElement?.querySelector('.track-content');
    if (!primerContent) return;

    trackRenderer.adoptPrimerTrackContent(trackContent, primerContent);

    console.log('🧬 Primer track SVG updated');
  }
  static updateBlastTrackSVG(trackRenderer, chromosome) {
    const blastTrack = document.querySelector('.blast-track');
    if (!blastTrack) return;

    const trackContent = blastTrack.querySelector('.track-content');
    if (!trackContent) return;

    const blastTrackElement = trackRenderer.createBlastTrack(chromosome);
    const blastContent = blastTrackElement?.querySelector('.track-content');
    if (!blastContent) return;

    trackRenderer.adoptBlastTrackContent(trackContent, blastContent);
  }

  /**
   * Update reads track SVG with proper dimensions
   */
  static updateReadsTrackSVG(chromosome) {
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
  static updateGCTrackSVG(trackRenderer, chromosome, sequence) {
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
    const viewport = trackRenderer.getCurrentViewport();
    const subsequence = trackRenderer.getWrappedSequence(sequence, viewport.start, viewport.end, chromosome);

    // Create new enhanced GC content and skew visualization
    const gcDisplay = trackRenderer.createEnhancedGCVisualization(subsequence, viewport.start, viewport.end);
    trackContent.appendChild(gcDisplay);

    console.log('📈 GC track fully regenerated for window resize with viewport:', viewport);
  }

  /**
   * Update other tracks' SVG elements
   */
  static updateOtherTracksSVG(chromosome, sequence) {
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
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TrackSettingsRefresh;
} else {
  window.TrackSettingsRefresh = TrackSettingsRefresh;
}

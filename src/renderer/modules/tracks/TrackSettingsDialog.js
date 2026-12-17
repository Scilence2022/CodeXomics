class TrackSettingsDialog {
  /**
   * Create track settings modal
   */
  static createTrackSettingsModal(trackRenderer) {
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
        trackRenderer.applyTrackSettings();
      });
      console.log('🔧 [DEBUG] Apply button event listener attached');
    } else {
      console.error('🔧 [DEBUG] Apply button not found in modal!');
    }

    // Add reset to defaults button handler
    const resetDefaultsBtn = modal.querySelector('.reset-defaults-btn');
    if (resetDefaultsBtn) {
      resetDefaultsBtn.addEventListener('click', () => {
        trackRenderer.resetTrackSettingsToDefaults();
      });
    }

    return modal;
  }

  /**
   * Load track-specific settings content
   */
  static loadTrackSpecificSettings(trackRenderer, trackType, modal, fileId = null) {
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
    const currentSettings = trackRenderer.getTrackSettings(trackType, fileId);
    console.log('⚙️ Current settings for', trackType, ':', currentSettings);

    switch (trackType) {
      case 'genes':
        titleElement.textContent = 'Genes & Features Track Settings';
        bodyElement.innerHTML = trackRenderer.createGenesSettingsContent(currentSettings);

        // Add event listeners for genes settings
        setTimeout(() => {
          trackRenderer.setupGenesSettingsEventListeners(bodyElement);
        }, 100);
        break;

      case 'gc':
        titleElement.textContent = 'GC Content & Skew Track Settings';
        bodyElement.innerHTML = trackRenderer.createGCSettingsContent(currentSettings);
        setTimeout(() => {
          trackRenderer.setupGCSettingsEventListeners(bodyElement);
        }, 100);
        break;

      case 'reads':
        titleElement.textContent = 'Aligned Reads Track Settings';
        bodyElement.innerHTML = trackRenderer.createReadsSettingsContent(currentSettings);

        // Add event listeners for reads settings
        setTimeout(() => {
          trackRenderer.setupReadsSettingsEventListeners(bodyElement);
        }, 100);
        break;

      case 'sequence':
        console.log('⚙️ Loading sequence track settings...');
        titleElement.textContent = 'Sequence Track Settings';
        bodyElement.innerHTML = trackRenderer.createSequenceSettingsContent(currentSettings);
        console.log('⚙️ Sequence settings loaded into modal body');

        setTimeout(() => {
          trackRenderer.setupSequenceSettingsEventListeners(bodyElement);
        }, 100);
        break;

      case 'sequenceLine':
        console.log('⚙️ Loading sequence line track settings...');
        titleElement.textContent = 'Single-line Sequence Track Settings';
        bodyElement.innerHTML = trackRenderer.createSequenceLineSettingsContent(currentSettings);

        // Setup event listeners for sequence line settings
        setTimeout(() => {
          trackRenderer.setupSequenceLineSettingsEventListeners(bodyElement);
        }, 100);
        break;

      case 'wigTracks':
        titleElement.textContent = 'WIG Tracks Settings';
        bodyElement.innerHTML = trackRenderer.createWIGTracksSettingsContent(currentSettings);
        setTimeout(() => {
          trackRenderer.setupWIGTracksSettingsEventListeners(bodyElement);
        }, 100);
        break;

      case 'variants':
        titleElement.textContent = 'Variants Track Settings';
        bodyElement.innerHTML = trackRenderer.createVariantsSettingsContent(currentSettings);

        // Add event listeners for variants settings
        setTimeout(() => {
          trackRenderer.setupVariantsSettingsEventListeners(bodyElement);
        }, 100);
        break;

      case 'actions':
        titleElement.textContent = 'Sequence Edits Track Settings';
        bodyElement.innerHTML = trackRenderer.createActionsSettingsContent(currentSettings);
        setTimeout(() => {
          trackRenderer.setupActionsSettingsEventListeners(bodyElement);
        }, 100);
        break;

      case 'primers':
        titleElement.textContent = 'Primers Track Settings';
        bodyElement.innerHTML = trackRenderer.createPrimersSettingsContent(currentSettings);
        setTimeout(() => {
          trackRenderer.setupPrimersSettingsEventListeners(bodyElement);
        }, 100);
        break;

      default:
        titleElement.textContent = `${trackType} Track Settings`;
        bodyElement.innerHTML = trackRenderer.createDefaultSettingsContent(trackType, currentSettings);
        setTimeout(() => {
          trackRenderer.setupDefaultSettingsEventListeners(bodyElement);
        }, 100);
        break;
    }

    // Store current track type and file ID for applying settings
    modal.dataset.trackType = trackType;
    modal.dataset.fileId = fileId || '';
  }

  /**
   * Apply track settings
   */
  static applyTrackSettings(trackRenderer) {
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

    const settings = trackRenderer.collectSettingsFromModal(trackType, modal);
    console.log('🔧 [DEBUG] Collected settings:', settings);
    console.log('🔧 [DEBUG] renderingMode in settings:', settings.renderingMode);

    if (trackType === 'genes' && trackRenderer.genomeBrowser.navigationManager) {
      trackRenderer.genomeBrowser.navigationManager.setCircularMode(Boolean(settings.circularMode));
    }

    trackRenderer.saveTrackSettings(trackType, settings, fileId);

    if ((trackType === 'genes' || trackType === 'sequence') && !fileId) {
      const Overlay =
        (typeof window !== 'undefined' && window.GeneRestrictionOverlay) ||
        (typeof require === 'function' ? require('./GeneRestrictionOverlay') : null);
      Overlay?.syncSharedEnzymeConfig?.(trackRenderer, {
        source: trackType,
        ...(settings.restrictionEnzymeSet !== undefined ? { enzymeSet: settings.restrictionEnzymeSet } : {}),
        ...(settings.restrictionMinLength !== undefined ? { minRecognitionLength: settings.restrictionMinLength } : {}),
        ...(settings.restrictionHideDegenerate !== undefined
          ? { hideDegenerate: settings.restrictionHideDegenerate }
          : {}),
        ...(settings.restrictionMaxWindowBp !== undefined ? { maxWindowBp: settings.restrictionMaxWindowBp } : {}),
      });
    }

    // Apply settings immediately
    trackRenderer.applySettingsToTrack(trackType, settings, fileId);

    // Close modal
    modal.classList.remove('show');
  }

  /**
   * Open the Feature Glyph Legend modal.
   * The legend itself lives in tracks/FeatureGlyphLegend.js so it can draw its
   * previews with the same renderers and settings this track uses.
   */
  static openFeatureGlyphLegend(trackRenderer) {
    FeatureGlyphLegend.open(trackRenderer);
  }

  /**
   * Collect settings from modal inputs
   */
  static collectSettingsFromModal(trackRenderer, trackType, modal) {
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
        settings.layoutMode = trackRenderer.normalizeLayoutMode(layoutModeElement?.value);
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

        const showRestrictionElement = modal.querySelector('#genesShowRestrictionSites');
        if (showRestrictionElement) {
          settings.showRestrictionSites = showRestrictionElement.checked;
        }
        const restrictionSetElement = modal.querySelector('#genesRestrictionEnzymeSet');
        if (restrictionSetElement) {
          settings.restrictionEnzymeSet = restrictionSetElement.value || 'unique-six-plus';
        }
        const restrictionMaxWindowElement = modal.querySelector('#genesRestrictionMaxWindowBp');
        if (restrictionMaxWindowElement) {
          settings.restrictionMaxWindowBp = parseInt(restrictionMaxWindowElement.value, 10) || 50000;
        }
        const restrictionMaxSitesElement = modal.querySelector('#genesRestrictionMaxSites');
        if (restrictionMaxSitesElement) {
          settings.restrictionMaxSites = parseInt(restrictionMaxSitesElement.value, 10) || 80;
        }
        const restrictionMinLengthElement = modal.querySelector('#genesRestrictionMinLength');
        if (restrictionMinLengthElement) {
          settings.restrictionMinLength = parseInt(restrictionMinLengthElement.value, 10) || 6;
        }
        const restrictionShowLabelsElement = modal.querySelector('#genesRestrictionShowLabels');
        if (restrictionShowLabelsElement) {
          settings.restrictionShowLabels = restrictionShowLabelsElement.checked;
        }
        const restrictionHideDegenerateElement = modal.querySelector('#genesRestrictionHideDegenerate');
        if (restrictionHideDegenerateElement) {
          settings.restrictionHideDegenerate = restrictionHideDegenerateElement.checked;
        }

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
          const currentSequenceSettings = trackRenderer.getTrackSettings('sequence') || {};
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

        const primerMismatchStyleEl = modal.querySelector('#sequencePrimerMismatchStyle');
        if (primerMismatchStyleEl) {
          settings.primerMismatchStyle = primerMismatchStyleEl.value === 'offset' ? 'offset' : 'stepped';
        }

        const showRestrictionEl = modal.querySelector('#sequenceShowRestrictionSites');
        if (showRestrictionEl) settings.showRestrictionSites = showRestrictionEl.checked;

        const seqRestrictionSetEl = modal.querySelector('#sequenceRestrictionEnzymeSet');
        if (seqRestrictionSetEl) settings.restrictionEnzymeSet = seqRestrictionSetEl.value || 'unique-six-plus';

        const seqRestrictionMaxWinEl = modal.querySelector('#sequenceRestrictionMaxWindowBp');
        if (seqRestrictionMaxWinEl) {
          settings.restrictionMaxWindowBp = parseInt(seqRestrictionMaxWinEl.value, 10) || 50000;
        }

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
        if (arrowHeightEl) settings.arrowHeight = parseInt(arrowHeightEl.value) || 100;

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
        Object.assign(settings, PrimerTrackSettingsPanel.collect(trackRenderer, modal));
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
   * Setup event listeners for sequence line settings
   */
  static setupSequenceLineSettingsEventListeners(trackRenderer, bodyElement) {
    trackRenderer.setupSettingsTabs(bodyElement, '.seqline-settings-tabs');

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
   * Setup event listeners for reads settings
   */
  static setupGenesSettingsEventListeners(bodyElement) {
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
  static setupReadsSettingsEventListeners(trackRenderer, bodyElement) {
    trackRenderer.setupSettingsTabs(bodyElement, '.reads-settings-tabs');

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
  static setupVariantsSettingsEventListeners(trackRenderer, bodyElement) {
    trackRenderer.setupSettingsTabs(bodyElement, '.variants-settings-tabs');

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
  static setupSequenceSettingsEventListeners(trackRenderer, bodyElement) {
    // Reflect the current line height / spacing in the selects (static options).
    const seqSettings = trackRenderer.getTrackSettings('sequence') || {};
    const seqUtils = trackRenderer.genomeBrowser?.sequenceUtils;
    const lineHeightSelect = bodyElement.querySelector('#sequenceLineHeight');
    if (lineHeightSelect) lineHeightSelect.value = String(seqSettings.lineHeight ?? seqUtils?.lineHeight ?? 28);
    const lineSpacingSelect = bodyElement.querySelector('#sequenceLineSpacing');
    if (lineSpacingSelect) lineSpacingSelect.value = String(seqSettings.lineSpacing ?? seqUtils?.lineSpacing ?? 8);
    trackRenderer.setupSettingsTabs(bodyElement, '.sequence-settings-tabs');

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
  static setupGCSettingsEventListeners(trackRenderer, bodyElement) {
    trackRenderer.setupSettingsTabs(bodyElement, '.gc-settings-tabs');
  }

  /**
   * Setup event listeners for WIG tracks settings
   */
  static setupWIGTracksSettingsEventListeners(trackRenderer, bodyElement) {
    trackRenderer.setupSettingsTabs(bodyElement, '.wig-settings-tabs');
  }

  /**
   * Setup event listeners for Actions track settings
   */
  static setupActionsSettingsEventListeners(trackRenderer, bodyElement) {
    trackRenderer.setupSettingsTabs(bodyElement, '.actions-settings-tabs');
  }

  /**
   * Setup event listeners for Primers track settings
   */
  static setupPrimersSettingsEventListeners(trackRenderer, bodyElement) {
    trackRenderer.setupSettingsTabs(bodyElement, '.primers-settings-tabs');
  }

  /**
   * Wire the tab strip shared by the track settings panels: clicking a button
   * activates its button and the matching `#<data-tab>-tab` panel.
   */
  static setupSettingsTabs(bodyElement, containerSelector) {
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
  static setupDefaultSettingsEventListeners(trackRenderer, bodyElement) {
    trackRenderer.setupSettingsTabs(bodyElement, '.default-settings-tabs');
  }

  /**
   * Make modal resizable
   */
  static makeModalResizable(modal) {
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
  static resetTrackSettingsToDefaults(trackRenderer) {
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
      const settings = trackRenderer._getDefaultTrackSettings(trackType) || {};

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
      if (trackRenderer.genomeBrowser && trackRenderer.genomeBrowser.showNotification) {
        trackRenderer.genomeBrowser.showNotification(
          `${trackType} track settings reset to defaults successfully!`,
          'success'
        );
      }
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TrackSettingsDialog;
} else {
  window.TrackSettingsDialog = TrackSettingsDialog;
}
